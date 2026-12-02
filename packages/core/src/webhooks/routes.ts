import { createRoute, z } from '@hono/zod-openapi';
import { currentPrincipal, guard } from '../auth/middleware.js';
import { errorResponses, jsonBody, jsonResponse } from '../http/problem.js';
import type { CptRouter } from '../http/types.js';
import type { WebhookDispatcher } from './dispatcher.js';
import {
  eventPatternSchema,
  WebhookSchema,
  WebhookWithSecretSchema,
  webhookHeadersSchema,
} from './dto.js';

const idParams = z.object({
  id: z
    .string()
    .min(1)
    .openapi({ param: { name: 'id', in: 'path' } }),
});

const WebhookInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    url: z.url().max(2048),
    events: z.array(eventPatternSchema).min(1).max(100),
    headers: webhookHeadersSchema.optional(),
    enabled: z.boolean().optional(),
  })
  .openapi('WebhookInput');

const DeliveryResultSchema = z
  .object({
    webhookId: z.string(),
    ok: z.boolean(),
    status: z.number().int().nullable(),
    error: z.string().nullable(),
    attempts: z.number().int(),
    durationMs: z.number().int(),
  })
  .openapi('WebhookDeliveryResult');

export function registerWebhookRoutes(app: CptRouter, dispatcher: WebhookDispatcher): void {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/admin/webhooks',
      tags: ['Webhooks'],
      summary: 'List webhooks',
      ...guard('core.webhooks.read'),
      responses: {
        200: jsonResponse(z.array(WebhookSchema), 'Webhooks'),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => c.json(await c.get('cpt').webhooks.list(), 200),
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/admin/webhooks',
      tags: ['Webhooks'],
      summary: 'Create a webhook (the response includes the signing secret, shown once)',
      ...guard('core.webhooks.write'),
      request: { body: jsonBody(WebhookInputSchema) },
      responses: {
        201: jsonResponse(WebhookWithSecretSchema, 'Created'),
        ...errorResponses(400, 401, 403),
      },
    }),
    async (c) => {
      const created = await c
        .get('cpt')
        .webhooks.create(c.req.valid('json'), currentPrincipal(c).user.id);
      return c.json(created, 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/admin/webhooks/{id}',
      tags: ['Webhooks'],
      summary: 'Get a webhook',
      ...guard('core.webhooks.read'),
      request: { params: idParams },
      responses: {
        200: jsonResponse(WebhookSchema, 'The webhook'),
        ...errorResponses(401, 403, 404),
      },
    }),
    async (c) => c.json(await c.get('cpt').webhooks.get(c.req.valid('param').id), 200),
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/admin/webhooks/{id}',
      tags: ['Webhooks'],
      summary: 'Update a webhook',
      ...guard('core.webhooks.write'),
      request: { params: idParams, body: jsonBody(WebhookInputSchema.partial()) },
      responses: {
        200: jsonResponse(WebhookSchema, 'Updated'),
        ...errorResponses(400, 401, 403, 404),
      },
    }),
    async (c) =>
      c.json(await c.get('cpt').webhooks.update(c.req.valid('param').id, c.req.valid('json')), 200),
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/admin/webhooks/{id}',
      tags: ['Webhooks'],
      summary: 'Delete a webhook',
      ...guard('core.webhooks.write'),
      request: { params: idParams },
      responses: { 204: { description: 'Deleted' }, ...errorResponses(401, 403, 404) },
    }),
    async (c) => {
      await c.get('cpt').webhooks.delete(c.req.valid('param').id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/admin/webhooks/{id}/rotate-secret',
      tags: ['Webhooks'],
      summary: 'Issue a new signing secret (the old one stops working immediately)',
      ...guard('core.webhooks.write'),
      request: { params: idParams },
      responses: {
        200: jsonResponse(WebhookWithSecretSchema, 'Rotated'),
        ...errorResponses(401, 403, 404),
      },
    }),
    async (c) => c.json(await c.get('cpt').webhooks.rotateSecret(c.req.valid('param').id), 200),
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/admin/webhooks/{id}/test',
      tags: ['Webhooks'],
      summary: 'Send a signed webhook.ping and report the outcome',
      ...guard('core.webhooks.write'),
      request: { params: idParams },
      responses: {
        200: jsonResponse(DeliveryResultSchema, 'Delivery result'),
        ...errorResponses(401, 403, 404),
      },
    }),
    async (c) => {
      const hook = await c.get('cpt').webhooks.row(c.req.valid('param').id);
      return c.json(await dispatcher.ping(hook), 200);
    },
  );
}
