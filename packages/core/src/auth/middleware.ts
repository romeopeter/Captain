import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../http/types.js';
import { ForbiddenError, UnauthorizedError } from '../kernel/errors.js';
import type { Principal } from './dto.js';
import { isGranted } from './permissions.js';

/** Verifies the `Authorization: Bearer <token>` header and loads the principal. */
export const authenticate: MiddlewareHandler<AppEnv> = async (c, next) => {
  const header = c.req.header('authorization');
  if (header === undefined || !/^Bearer\s+\S+$/i.test(header)) {
    throw new UnauthorizedError(
      'Send an access token in the Authorization header: "Bearer <token>".',
    );
  }
  const token = header.replace(/^Bearer\s+/i, '');
  const cpt = c.get('cpt');
  const claims = await cpt.auth.tokens.verify(token);
  const principal = await cpt.auth.principal(claims.sub);
  if (principal === null)
    throw new UnauthorizedError('This account is inactive or no longer exists.');
  c.set('principal', principal);
  await next();
};

/** Requires the authenticated principal to hold `permission` (directly or via a wildcard grant). */
export function requirePermission(permission: string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const principal = currentPrincipal(c);
    if (!isGranted(principal.permissions, permission)) {
      throw new ForbiddenError(`This action requires the "${permission}" permission.`);
    }
    await next();
  };
}

/** The principal set by `authenticate`; throws when the route was not authenticated. */
export function currentPrincipal(c: Context<AppEnv>): Principal {
  const principal = c.get('principal');
  if (principal === undefined) throw new UnauthorizedError();
  return principal;
}

/**
 * Spread into `createRoute({...})` to protect an admin route and document it in OpenAPI:
 *
 *   createRoute({ method: 'get', path: '/admin/users', ...guard('core.users.read'), ... })
 */
export function guard(permission?: string) {
  return {
    security: [{ bearerAuth: [] }],
    middleware:
      permission === undefined ? [authenticate] : [authenticate, requirePermission(permission)],
  };
}
