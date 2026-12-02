import { z } from '@hono/zod-openapi';
import type { WebhookRow } from '../db/schema/core.js';
import { EVENT_PATTERN } from '../events/types.js';

export const eventPatternSchema = z
  .string()
  .regex(EVENT_PATTERN, 'Use an event name ("media.uploaded"), a namespace ("product.*") or "*".');

const RESERVED_HEADERS = new Set([
  'content-type',
  'content-length',
  'host',
  'user-agent',
  'x-cpt-signature',
  'x-cpt-event',
  'x-cpt-delivery',
]);

export const webhookHeadersSchema = z
  .record(z.string().regex(/^[A-Za-z0-9-]{1,64}$/, 'Invalid header name.'), z.string().max(2048))
  .refine(
    (headers) => Object.keys(headers).every((name) => !RESERVED_HEADERS.has(name.toLowerCase())),
    {
      message: 'Custom headers cannot override Content-Type, Host, User-Agent or X-CPT-* headers.',
    },
  );

export const WebhookSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    url: z.string(),
    events: z.array(z.string()),
    headers: z.record(z.string(), z.string()),
    enabled: z.boolean(),
    lastStatus: z.number().int().nullable(),
    lastError: z.string().nullable(),
    lastDeliveredAt: z.string().nullable(),
    failureCount: z.number().int(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Webhook');

export const WebhookWithSecretSchema = WebhookSchema.extend({
  secret: z
    .string()
    .openapi({ description: 'Signing secret. Returned only on create and rotate.' }),
}).openapi('WebhookWithSecret');

export type PublicWebhook = z.infer<typeof WebhookSchema>;
export type PublicWebhookWithSecret = z.infer<typeof WebhookWithSecretSchema>;

/** The signing secret is never returned by list/get endpoints. */
export function toPublicWebhook(row: WebhookRow): PublicWebhook {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    events: row.events,
    headers: row.headers,
    enabled: row.enabled,
    lastStatus: row.lastStatus,
    lastError: row.lastError,
    lastDeliveredAt: row.lastDeliveredAt?.toISOString() ?? null,
    failureCount: row.failureCount,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
