import { type CptRouter, errorResponses, guard, jsonResponse } from '@cpt/core';
import { createRoute, z } from '@hono/zod-openapi';
import type { StoryService } from './stories.js';

const productParams = z.object({ id: z.string().openapi({ param: { name: 'id', in: 'path' } }) });
const StorySchema = z
  .record(z.string(), z.unknown())
  .openapi('ProductStory', { description: 'A product-story content entry (draft view).' });

/** Admin helpers for the product detail "Story" tab. */
export function registerBridgeRoutes(router: CptRouter, stories: StoryService): void {
  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/bridge/products/{id}/story',
      tags: ['2cMS bridge'],
      summary: "A product's story (draft view), or null",
      ...guard('content.entries.read'),
      request: { params: productParams },
      responses: {
        200: jsonResponse(z.object({ data: StorySchema.nullable() }), 'The story'),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => c.json({ data: await stories.get(c.req.valid('param').id) }, 200),
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/admin/bridge/products/{id}/story',
      tags: ['2cMS bridge'],
      summary: "Create the product's story if it has none (idempotent)",
      ...guard('content.entries.write'),
      request: { params: productParams },
      responses: {
        200: jsonResponse(z.object({ data: StorySchema, created: z.boolean() }), 'The story'),
        ...errorResponses(401, 403, 404),
      },
    }),
    async (c) => {
      const { story, created } = await stories.ensure(c.req.valid('param').id);
      return c.json({ data: story, created }, 200);
    },
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/admin/bridge/stories/sync',
      tags: ['2cMS bridge'],
      summary: 'Create stories for every product that has none (after enabling the bridge)',
      ...guard('content.entries.write'),
      responses: {
        200: jsonResponse(z.object({ created: z.number().int() }), 'Created'),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => c.json({ created: await stories.sync() }, 200),
  );
}
