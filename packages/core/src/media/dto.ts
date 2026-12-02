import { z } from '@hono/zod-openapi';
import type { MediaRow } from '../db/schema/core.js';

export const MediaVariantSchema = z
  .object({
    name: z.string(),
    key: z.string(),
    url: z.string(),
    mimeType: z.string(),
    format: z.string(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    size: z.number().int().nullable(),
  })
  .openapi('MediaVariant');

export const MediaSchema = z
  .object({
    id: z.string().openapi({ example: 'med_01JF3Q4Z7W8X9Y0ABCDEFGHJKM' }),
    driver: z.string(),
    key: z.string(),
    url: z.string(),
    filename: z.string(),
    mimeType: z.string(),
    size: z.number().int(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    alt: z.string().nullable(),
    caption: z.string().nullable(),
    variants: z.array(MediaVariantSchema),
    metadata: z.record(z.string(), z.unknown()),
    uploadedBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Media');

export type PublicMedia = z.infer<typeof MediaSchema>;

export function toPublicMedia(row: MediaRow): PublicMedia {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
