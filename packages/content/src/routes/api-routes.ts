import {
  type AppEnv,
  authenticate,
  CptError,
  type CptRouter,
  currentPrincipal,
  errorResponses,
  ForbiddenError,
  guard,
  isGranted,
  jsonBody,
  jsonResponse,
  NotFoundError,
  UnauthorizedError,
} from '@cpt/core';
import { createRoute, z } from '@hono/zod-openapi';
import type { Context, MiddlewareHandler } from 'hono';
import type { EntryStatus } from '../db/schema.js';
import { parseFilters, parsePopulate, parseSort } from '../entries/query.js';
import type { EntryService } from '../entries/service.js';
import type { CompiledType } from '../schema/compiler.js';
import type { ContentSchemaService } from '../schema/service.js';

const EntrySchema = z
  .object({
    id: z.string().openapi({ example: 'doc_01JF3Q4Z7W8X9Y0ABCDEFGHJKM' }),
    locale: z.string().nullable(),
    status: z.enum(['draft', 'published']),
    publicationState: z.enum(['draft', 'published', 'modified']).optional(),
    publishedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .catchall(z.unknown())
  .openapi('ContentEntry', { description: "System keys followed by the content type's fields." });

const EntryEnvelopeSchema = z.object({ data: EntrySchema }).openapi('ContentEntryResponse');
const EntryListSchema = z
  .object({
    data: z.array(EntrySchema),
    meta: z.object({
      pagination: z.object({
        page: z.number().int(),
        pageSize: z.number().int(),
        total: z.number().int(),
        totalPages: z.number().int(),
      }),
    }),
  })
  .openapi('ContentEntryList');

const WriteBodySchema = z
  .object({ data: z.record(z.string(), z.unknown()) })
  .openapi('ContentEntryInput', {
    description: 'Field values; omitted fields keep their stored value, null clears.',
  });

const typeParam = z.string().openapi({ param: { name: 'type', in: 'path' }, example: 'articles' });
const idParam = z.string().openapi({ param: { name: 'id', in: 'path' } });
const actionParam = z
  .enum(['publish', 'unpublish', 'discard'])
  .openapi({ param: { name: 'action', in: 'path' } });

const readQuery = z.object({
  locale: z.string().optional(),
  status: z
    .enum(['draft', 'published'])
    .optional()
    .openapi({ description: '`draft` requires content.entries.read.' }),
  populate: z
    .string()
    .optional()
    .openapi({ description: '`*` or comma-separated reference fields.' }),
});

const listQuery = readQuery.extend({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(1000).optional(),
  sort: z.string().optional().openapi({ example: 'title:asc,createdAt:desc' }),
  q: z
    .string()
    .max(200)
    .optional()
    .openapi({ description: 'Case-insensitive search across text fields.' }),
});

const LIST_DESCRIPTION = [
  'Entries of a collection type, or the entry of a single type.',
  '',
  'Filters: `filter[field][operator]=value` (operator defaults to `eq`). Operators: eq, ne, lt, lte,',
  'gt, gte, in (comma-separated), contains, startsWith, null, notNull. Filterable: indexed scalar',
  'fields, top-level relation/media fields, `id`, `createdAt`, `updatedAt`, `publishedAt`.',
].join('\n');

/** Authenticates when an Authorization header is present; anonymous otherwise. */
const optionalAuthenticate: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.header('authorization') === undefined) return next();
  return authenticate(c, next);
};

/** Spread into createRoute: documents the bearer token as optional and applies optional auth. */
const optionalAuth: {
  security: Record<string, string[]>[];
  middleware: MiddlewareHandler<AppEnv>[];
} = {
  security: [{}, { bearerAuth: [] }],
  middleware: [optionalAuthenticate],
};

const methodNotAllowed = (message: string) =>
  new CptError(message, { status: 405, code: 'method_not_allowed', title: 'Method not allowed' });

/**
 * The generated REST API: `/api/content/{type}` where `{type}` is a collection's plural API id
 * (`articles`) or a single type's API id (`home-page`). Routes are resolved against the schema at
 * request time, so content types created in the admin are served immediately, without a restart.
 */
export function registerContentApiRoutes(
  router: CptRouter,
  schema: ContentSchemaService,
  entries: EntryService,
): void {
  const resolve = async (segment: string): Promise<CompiledType> => {
    const type = (await schema.snapshot()).byRoute(segment);
    if (type === undefined)
      throw new NotFoundError(`No content type is served at /api/content/${segment}.`);
    return type;
  };

  /** Read access: published entries of public types are open; everything else needs a reader. */
  const readAccess = (
    c: Context<AppEnv>,
    type: CompiledType,
    status: EntryStatus | undefined,
  ): boolean => {
    const principal = c.get('principal');
    const reader =
      principal !== undefined && isGranted(principal.permissions, 'content.entries.read');
    if ((status === 'draft' && type.options.draftAndPublish) || !type.options.public) {
      if (principal === undefined) throw new UnauthorizedError();
      if (!reader)
        throw new ForbiddenError('This content requires the "content.entries.read" permission.');
    }
    return reader;
  };

  // ---- discovery ---------------------------------------------------------------------------------

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/content/_locales',
      tags: ['Content API'],
      summary: 'Configured locales',
      responses: {
        200: jsonResponse(
          z.object({ defaultLocale: z.string(), locales: z.array(z.string()) }),
          'Locales',
        ),
      },
    }),
    (c) =>
      c.json(
        { defaultLocale: entries.options.defaultLocale, locales: entries.options.locales },
        200,
      ),
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/content/_schema',
      tags: ['Content API'],
      summary: 'Routes and JSON Schemas of the content types visible to the caller',
      ...optionalAuth,
      responses: {
        200: jsonResponse(
          z.object({
            types: z.array(
              z.object({
                apiId: z.string(),
                kind: z.enum(['collection', 'single']),
                route: z.string(),
                displayName: z.string(),
                localized: z.boolean(),
                draftAndPublish: z.boolean(),
                schema: z.unknown(),
              }),
            ),
          }),
          'Content schema',
        ),
        ...errorResponses(401),
      },
    }),
    async (c) => {
      const principal = c.get('principal');
      const reader =
        principal !== undefined && isGranted(principal.permissions, 'content.entries.read');
      const snapshot = await schema.snapshot();
      const types = [...snapshot.types.values()]
        .filter((type) => type.options.public || reader)
        .map((type) => ({
          apiId: type.apiId,
          kind: type.kind,
          route: `/api/content/${type.kind === 'single' ? type.apiId : type.pluralApiId}`,
          displayName: type.displayName,
          localized: type.options.localized,
          draftAndPublish: type.options.draftAndPublish,
          schema: type.jsonSchema(),
        }));
      return c.json({ types }, 200);
    },
  );

  // ---- collection & single type root --------------------------------------------------------------

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/content/{type}',
      tags: ['Content API'],
      summary: 'List entries (collection) or get the entry (single type)',
      description: LIST_DESCRIPTION,
      ...optionalAuth,
      request: { params: z.object({ type: typeParam }), query: listQuery },
      responses: {
        200: jsonResponse(z.union([EntryListSchema, EntryEnvelopeSchema]), 'Entries'),
        ...errorResponses(400, 401, 403, 404),
      },
    }),
    async (c) => {
      const type = await resolve(c.req.valid('param').type);
      const query = c.req.valid('query');
      const authorized = readAccess(c, type, query.status);
      const populate = parsePopulate(query.populate, type);
      if (type.kind === 'single') {
        const data = await entries.getSingle(type.apiId, {
          locale: query.locale,
          status: query.status,
          populate,
          authorized,
          query: c.req.query(),
        });
        return c.json({ data }, 200);
      }
      const page = await entries.list(type.apiId, {
        locale: query.locale,
        status: query.status,
        populate,
        authorized,
        query: c.req.query(),
        page: query.page,
        pageSize: query.pageSize,
        q: query.q,
        sort: parseSort(query.sort, type, { authorized }),
        filters: parseFilters(c.req.query(), type, { authorized }),
      });
      return c.json(page, 200);
    },
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/content/{type}',
      tags: ['Content API'],
      summary: 'Create an entry (a draft for draft & publish types)',
      ...guard('content.entries.write'),
      request: {
        params: z.object({ type: typeParam }),
        query: z.object({ locale: z.string().optional() }),
        body: jsonBody(WriteBodySchema),
      },
      responses: {
        201: jsonResponse(EntryEnvelopeSchema, 'Created'),
        ...errorResponses(400, 401, 403, 404, 409),
      },
    }),
    async (c) => {
      const type = await resolve(c.req.valid('param').type);
      const data = await entries.create(type.apiId, c.req.valid('json').data, {
        locale: c.req.valid('query').locale,
        actorId: currentPrincipal(c).user.id,
      });
      return c.json({ data }, 201);
    },
  );

  router.openapi(
    createRoute({
      method: 'put',
      path: '/api/content/{type}',
      tags: ['Content API'],
      summary: 'Create or update the entry of a single type',
      ...guard('content.entries.write'),
      request: {
        params: z.object({ type: typeParam }),
        query: z.object({ locale: z.string().optional() }),
        body: jsonBody(WriteBodySchema),
      },
      responses: {
        200: jsonResponse(EntryEnvelopeSchema, 'Saved'),
        ...errorResponses(400, 401, 403, 404, 405),
      },
    }),
    async (c) => {
      const type = await resolve(c.req.valid('param').type);
      if (type.kind !== 'single')
        throw methodNotAllowed('Update collection entries at /api/content/{type}/{id}.');
      const data = await entries.upsertSingle(type.apiId, c.req.valid('json').data, {
        locale: c.req.valid('query').locale,
        actorId: currentPrincipal(c).user.id,
      });
      return c.json({ data }, 200);
    },
  );

  router.openapi(
    createRoute({
      method: 'delete',
      path: '/api/content/{type}',
      tags: ['Content API'],
      summary: 'Delete the entry of a single type (one locale with ?locale=)',
      ...guard('content.entries.write'),
      request: {
        params: z.object({ type: typeParam }),
        query: z.object({ locale: z.string().optional() }),
      },
      responses: { 204: { description: 'Deleted' }, ...errorResponses(401, 403, 404, 405) },
    }),
    async (c) => {
      const type = await resolve(c.req.valid('param').type);
      if (type.kind !== 'single')
        throw methodNotAllowed('Delete collection entries at /api/content/{type}/{id}.');
      await entries.deleteSingle(type.apiId, { locale: c.req.valid('query').locale });
      return c.body(null, 204);
    },
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/content/{type}/{action}',
      tags: ['Content API'],
      summary: 'Publish, unpublish or discard the draft of a single type',
      ...guard('content.entries.publish'),
      request: {
        params: z.object({ type: typeParam, action: actionParam }),
        query: z.object({ locale: z.string().optional() }),
      },
      responses: {
        200: jsonResponse(EntryEnvelopeSchema, 'Done'),
        ...errorResponses(400, 401, 403, 404, 405, 409),
      },
    }),
    async (c) => {
      const { type: segment, action } = c.req.valid('param');
      const type = await resolve(segment);
      if (type.kind !== 'single')
        throw methodNotAllowed(`Use /api/content/${segment}/{id}/${action}.`);
      const document = await entries.getSingle(type.apiId, {
        locale: c.req.valid('query').locale,
        status: 'draft',
        authorized: true,
      });
      const data = await runAction(
        entries,
        action,
        type.apiId,
        document.id,
        c.req.valid('query').locale,
        currentPrincipal(c).user.id,
      );
      return c.json({ data }, 200);
    },
  );

  // ---- collection documents ------------------------------------------------------------------------

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/content/{type}/{id}',
      tags: ['Content API'],
      summary: 'Get one entry of a collection',
      ...optionalAuth,
      request: { params: z.object({ type: typeParam, id: idParam }), query: readQuery },
      responses: {
        200: jsonResponse(EntryEnvelopeSchema, 'The entry'),
        ...errorResponses(400, 401, 403, 404),
      },
    }),
    async (c) => {
      const params = c.req.valid('param');
      const type = await resolve(params.type);
      if (type.kind === 'single')
        throw new NotFoundError(
          `"${params.type}" is a single type; GET /api/content/${params.type}.`,
        );
      const query = c.req.valid('query');
      const authorized = readAccess(c, type, query.status);
      const data = await entries.get(type.apiId, params.id, {
        locale: query.locale,
        status: query.status,
        populate: parsePopulate(query.populate, type),
        authorized,
        query: c.req.query(),
      });
      return c.json({ data }, 200);
    },
  );

  router.openapi(
    createRoute({
      method: 'put',
      path: '/api/content/{type}/{id}',
      tags: ['Content API'],
      summary: 'Update an entry (creates the localization when the locale does not exist yet)',
      ...guard('content.entries.write'),
      request: {
        params: z.object({ type: typeParam, id: idParam }),
        query: z.object({ locale: z.string().optional() }),
        body: jsonBody(WriteBodySchema),
      },
      responses: {
        200: jsonResponse(EntryEnvelopeSchema, 'Saved'),
        ...errorResponses(400, 401, 403, 404, 409),
      },
    }),
    async (c) => {
      const params = c.req.valid('param');
      const type = await resolve(params.type);
      const data = await entries.update(type.apiId, params.id, c.req.valid('json').data, {
        locale: c.req.valid('query').locale,
        actorId: currentPrincipal(c).user.id,
      });
      return c.json({ data }, 200);
    },
  );

  router.openapi(
    createRoute({
      method: 'delete',
      path: '/api/content/{type}/{id}',
      tags: ['Content API'],
      summary: 'Delete an entry (every locale), or one localization with ?locale=',
      ...guard('content.entries.write'),
      request: {
        params: z.object({ type: typeParam, id: idParam }),
        query: z.object({ locale: z.string().optional() }),
      },
      responses: { 204: { description: 'Deleted' }, ...errorResponses(401, 403, 404) },
    }),
    async (c) => {
      const params = c.req.valid('param');
      const type = await resolve(params.type);
      await entries.delete(type.apiId, params.id, { locale: c.req.valid('query').locale });
      return c.body(null, 204);
    },
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/content/{type}/{id}/localizations',
      tags: ['Content API'],
      summary: 'Every locale and status version of an entry',
      ...guard('content.entries.read'),
      request: { params: z.object({ type: typeParam, id: idParam }) },
      responses: {
        200: jsonResponse(
          z.object({
            data: z.array(
              z.object({
                locale: z.string(),
                status: z.enum(['draft', 'published']),
                publicationState: z.string().nullable(),
                updatedAt: z.string(),
              }),
            ),
          }),
          'Versions',
        ),
        ...errorResponses(401, 403, 404),
      },
    }),
    async (c) => {
      const params = c.req.valid('param');
      const type = await resolve(params.type);
      return c.json({ data: await entries.localizations(type.apiId, params.id) }, 200);
    },
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/content/{type}/{id}/{action}',
      tags: ['Content API'],
      summary: 'Publish, unpublish or discard the draft of an entry',
      ...guard('content.entries.publish'),
      request: {
        params: z.object({ type: typeParam, id: idParam, action: actionParam }),
        query: z.object({ locale: z.string().optional() }),
      },
      responses: {
        200: jsonResponse(EntryEnvelopeSchema, 'Done'),
        ...errorResponses(400, 401, 403, 404, 409),
      },
    }),
    async (c) => {
      const params = c.req.valid('param');
      const type = await resolve(params.type);
      const data = await runAction(
        entries,
        params.action,
        type.apiId,
        params.id,
        c.req.valid('query').locale,
        currentPrincipal(c).user.id,
      );
      return c.json({ data }, 200);
    },
  );
}

function runAction(
  entries: EntryService,
  action: 'publish' | 'unpublish' | 'discard',
  apiId: string,
  documentId: string,
  locale: string | undefined,
  actorId: string,
) {
  const options = { locale, actorId };
  switch (action) {
    case 'publish':
      return entries.publish(apiId, documentId, options);
    case 'unpublish':
      return entries.unpublish(apiId, documentId, options);
    case 'discard':
      return entries.discardDraft(apiId, documentId, options);
  }
}
