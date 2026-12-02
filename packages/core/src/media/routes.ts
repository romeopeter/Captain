import { createRoute, z } from '@hono/zod-openapi';
import { currentPrincipal, guard } from '../auth/middleware.js';
import { pageSchema, paginationQuerySchema } from '../http/pagination.js';
import { errorResponses, jsonBody, jsonResponse } from '../http/problem.js';
import type { CptRouter } from '../http/types.js';
import { MediaSchema } from './dto.js';
import { isValidStorageKey } from './storage.js';

const idParams = z.object({
  id: z
    .string()
    .min(1)
    .openapi({ param: { name: 'id', in: 'path' } }),
});

const UploadSchema = z.object({
  file: z
    .custom<File>((value) => value instanceof File, {
      message: 'Attach the file in the "file" form field.',
    })
    .openapi({ type: 'string', format: 'binary' }),
  alt: z.string().max(1000).optional(),
  caption: z.string().max(2000).optional(),
});

/** Mounts the media library API and, for the local driver, the public file route. */
export function registerMediaRoutes(app: CptRouter): void {
  app.openapi(
    createRoute({
      method: 'post',
      path: '/admin/media',
      tags: ['Media'],
      summary: 'Upload a file (multipart/form-data)',
      ...guard('core.media.write'),
      request: {
        body: { required: true, content: { 'multipart/form-data': { schema: UploadSchema } } },
      },
      responses: {
        201: jsonResponse(MediaSchema, 'Uploaded'),
        ...errorResponses(400, 401, 403, 413, 415),
      },
    }),
    async (c) => {
      const form = c.req.valid('form');
      const media = await c.get('cpt').media.upload({
        filename: form.file.name,
        body: new Uint8Array(await form.file.arrayBuffer()),
        contentType: form.file.type,
        alt: form.alt,
        caption: form.caption,
        uploadedBy: currentPrincipal(c).user.id,
      });
      return c.json(media, 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/admin/media',
      tags: ['Media'],
      summary: 'Browse the media library',
      ...guard('core.media.read'),
      request: {
        query: paginationQuerySchema.extend({
          kind: z.enum(['image', 'video', 'audio', 'document']).optional(),
          search: z.string().max(200).optional(),
        }),
      },
      responses: {
        200: jsonResponse(pageSchema(MediaSchema, 'MediaPage'), 'A page of media'),
        ...errorResponses(400, 401, 403),
      },
    }),
    async (c) => c.json(await c.get('cpt').media.list(c.req.valid('query')), 200),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/admin/media/{id}',
      tags: ['Media'],
      summary: 'Get one media item',
      ...guard('core.media.read'),
      request: { params: idParams },
      responses: {
        200: jsonResponse(MediaSchema, 'The media item'),
        ...errorResponses(401, 403, 404),
      },
    }),
    async (c) => c.json(await c.get('cpt').media.get(c.req.valid('param').id), 200),
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/admin/media/{id}',
      tags: ['Media'],
      summary: 'Edit alt text, caption or display filename',
      ...guard('core.media.write'),
      request: {
        params: idParams,
        body: jsonBody(
          z.object({
            filename: z.string().min(1).max(255).optional(),
            alt: z.string().max(1000).nullable().optional(),
            caption: z.string().max(2000).nullable().optional(),
          }),
        ),
      },
      responses: {
        200: jsonResponse(MediaSchema, 'Updated'),
        ...errorResponses(400, 401, 403, 404),
      },
    }),
    async (c) =>
      c.json(await c.get('cpt').media.update(c.req.valid('param').id, c.req.valid('json')), 200),
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/admin/media/{id}',
      tags: ['Media'],
      summary: 'Delete a media item and its stored files',
      ...guard('core.media.write'),
      request: { params: idParams },
      responses: { 204: { description: 'Deleted' }, ...errorResponses(401, 403, 404) },
    }),
    async (c) => {
      await c.get('cpt').media.delete(c.req.valid('param').id);
      return c.body(null, 204);
    },
  );
}

/**
 * Serves files stored by the local driver. Keys embed a unique id, so responses are immutable and
 * cached for a year. `nosniff` + a fixed content type stop browsers from executing uploaded content.
 */
export function registerLocalFileRoute(app: CptRouter, publicPath: string): void {
  const prefix = `${publicPath}/`;
  app.on(['GET', 'HEAD'], `${publicPath}/*`, async (c) => {
    const key = decodeURIComponent(c.req.path.slice(prefix.length));
    if (!isValidStorageKey(key)) return c.notFound();
    const object = await c.get('cpt').storage.get(key);
    if (object === null) return c.notFound();
    const headers: Record<string, string> = {
      'content-type': object.contentType,
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    };
    if (object.size !== undefined) headers['content-length'] = String(object.size);
    if (c.req.method === 'HEAD') {
      await object.body.cancel();
      return c.body(null, 200, headers);
    }
    return c.body(object.body, 200, headers);
  });
}
