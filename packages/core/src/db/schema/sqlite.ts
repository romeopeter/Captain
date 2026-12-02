/**
 * SQLite materialization of the core schema. Used by drizzle-kit to generate
 * `migrations/sqlite`; application code obtains tables via `db.schema(coreSchema)` instead.
 */
import { sqliteKit } from '../kit.js';
import { coreSchema } from './core.js';

export const { roles, users, media, entityLinks, webhooks } = coreSchema.build(sqliteKit);
