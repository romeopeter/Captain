import { createRoute, z } from '@hono/zod-openapi';
import { guard } from '../auth/middleware.js';
import type { EntityLinkRow } from '../db/schema/core.js';
import { errorResponses, jsonResponse } from '../http/problem.js';
import type { CptRouter } from '../http/types.js';

const LinkSchema = z
  .object({
    id: z.string(),
    relation: z.string(),
    sourceModule: z.string(),
    sourceType: z.string(),
    sourceId: z.string(),
    targetModule: z.string(),
    targetType: z.string(),
    targetId: z.string(),
    position: z.number().int(),
    metadata: z.record(z.string(), z.unknown()),
    createdAt: z.string(),
  })
  .openapi('EntityLink');

const LinkDefinitionSchema = z
  .object({
    name: z.string(),
    owner: z.string(),
    cardinality: z.enum(['one-to-one', 'one-to-many', 'many-to-many']),
    description: z.string().optional(),
    source: z.object({ module: z.string(), type: z.string() }),
    target: z.object({ module: z.string(), type: z.string() }),
  })
  .openapi('LinkDefinition');

function toDto(row: EntityLinkRow): z.infer<typeof LinkSchema> {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

/** Read-only inspection of the link registry (definitions and instances). */
export function registerLinkRoutes(app: CptRouter): void {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/admin/links/definitions',
      tags: ['Links'],
      summary: 'Link relations declared by active modules',
      ...guard('core.links.read'),
      responses: {
        200: jsonResponse(z.array(LinkDefinitionSchema), 'Definitions'),
        ...errorResponses(401, 403),
      },
    }),
    (c) => c.json(c.get('cpt').linkRegistry.list(), 200),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/admin/links',
      tags: ['Links'],
      summary: 'Query entity links',
      ...guard('core.links.read'),
      request: {
        query: z.object({
          relation: z.string().optional(),
          sourceType: z.string().optional(),
          sourceId: z.string().optional(),
          targetType: z.string().optional(),
          targetId: z.string().optional(),
          limit: z.coerce.number().int().min(1).max(1000).default(100),
        }),
      },
      responses: {
        200: jsonResponse(z.array(LinkSchema), 'Links'),
        ...errorResponses(400, 401, 403),
      },
    }),
    async (c) => {
      const rows = await c.get('cpt').links.list(c.req.valid('query'));
      return c.json(rows.map(toDto), 200);
    },
  );
}
