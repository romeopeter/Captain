import { type Hook, OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { requestId } from 'hono/request-id';
import { secureHeaders } from 'hono/secure-headers';
import type { CptContext } from '../kernel/context.js';
import {
  CptError,
  PayloadTooLargeError,
  TooManyRequestsError,
  ValidationError,
} from '../kernel/errors.js';
import type { AppEnv, CptRouter } from './types.js';

/** Turns Zod validation failures from route schemas into RFC 9457 problems. */
// biome-ignore lint/suspicious/noExplicitAny: matches @hono/zod-openapi's own Hook signature.
const validationHook: Hook<any, AppEnv, any, any> = (result) => {
  if (!result.success) throw ValidationError.fromZod(result.error);
};

/**
 * Creates a router for a module's routes. Modules always build on this factory so validation,
 * error format, and OpenAPI registration behave identically everywhere.
 */
export function createRouter(): CptRouter {
  return new OpenAPIHono<AppEnv>({ defaultHook: validationHook });
}

/** Paths whose request bodies may exceed `server.bodyLimitBytes`, with their own limit. */
export interface BodyLimitOverride {
  method: string;
  path: string;
  maxBytes: number;
}

/** Creates the root application with Captain's cross-cutting HTTP concerns. */
export function createHttpApp(ctx: CptContext, overrides: BodyLimitOverride[] = []): CptRouter {
  const app = createRouter();
  const { server } = ctx.config;

  app.use('*', requestId());
  app.use('*', async (c, next) => {
    c.set('cpt', ctx);
    await next();
  });
  app.use('*', secureHeaders({ crossOriginResourcePolicy: 'cross-origin' }));
  app.use(
    '*',
    cors({
      origin: server.cors.origins === '*' ? '*' : server.cors.origins,
      credentials: server.cors.credentials,
      allowHeaders: ['Authorization', 'Content-Type'],
      exposeHeaders: ['X-Request-Id', 'Retry-After'],
      maxAge: 600,
    }),
  );

  const onTooLarge = () => {
    throw new PayloadTooLargeError();
  };
  const defaultLimit = bodyLimit({ maxSize: server.bodyLimitBytes, onError: onTooLarge });
  const overrideLimits = overrides.map((override) => ({
    ...override,
    handler: bodyLimit({ maxSize: override.maxBytes, onError: onTooLarge }),
  }));
  app.use('*', async (c, next) => {
    const match = overrideLimits.find((o) => o.method === c.req.method && o.path === c.req.path);
    return (match?.handler ?? defaultLimit)(c, next);
  });

  app.use('*', async (c, next) => {
    const started = performance.now();
    await next();
    if (c.req.path.startsWith('/health')) return;
    ctx.logger.info(
      {
        requestId: c.get('requestId'),
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        durationMs: Math.round((performance.now() - started) * 10) / 10,
      },
      'request',
    );
  });

  app.onError((error, c) => problemResponse(c, error, ctx));
  return app;
}

/** Final touches once every route is mounted. */
export function finalizeHttpApp(app: CptRouter): void {
  app.notFound((c) =>
    c.json(
      {
        type: 'urn:cpt:problem:not_found',
        title: 'Not found',
        status: 404,
        code: 'not_found',
        detail: `No route matches ${c.req.method} ${c.req.path}.`,
      },
      404,
      { 'content-type': 'application/problem+json' },
    ),
  );
}

function problemResponse(c: Context<AppEnv>, error: Error, ctx: CptContext): Response {
  let problemError: CptError;
  if (error instanceof CptError) {
    problemError = error;
  } else if (error instanceof HTTPException) {
    problemError = new CptError(error.message || 'Request failed.', {
      status: error.status,
      code: `http_${error.status}`,
      title: error.message || 'Request failed',
    });
  } else {
    problemError = new CptError('An unexpected error occurred.', {
      status: 500,
      code: 'internal_error',
      title: 'Internal server error',
      cause: error,
    });
  }

  const requestIdValue = c.get('requestId');
  if (problemError.status >= 500) {
    ctx.logger.error({ err: error, requestId: requestIdValue, path: c.req.path }, 'request failed');
  }
  const headers: Record<string, string> = { 'content-type': 'application/problem+json' };
  if (problemError instanceof TooManyRequestsError)
    headers['retry-after'] = String(problemError.retryAfterSeconds);
  const problem = problemError.toProblem(
    requestIdValue === undefined ? undefined : `urn:cpt:request:${requestIdValue}`,
  );
  return c.body(JSON.stringify(problem), problemError.status as 400, headers);
}
