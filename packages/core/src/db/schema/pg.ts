/**
 * PostgreSQL materialization of the core schema. Used by drizzle-kit to generate
 * `migrations/postgres`; application code obtains tables via `db.schema(coreSchema)` instead.
 */
import { pgKitTyped } from '../kit.js';
import { coreSchema } from './core.js';

const tables = coreSchema.build(pgKitTyped as unknown as Parameters<typeof coreSchema.build>[0]);

export const { roles, users, media, entityLinks, webhooks } = tables;
