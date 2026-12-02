import * as pg from 'drizzle-orm/pg-core';
import * as sqlite from 'drizzle-orm/sqlite-core';
import type { Dialect } from './dialect.js';

/**
 * ColumnKit: one schema definition, two SQL dialects.
 *
 * Drizzle tables are dialect-specific (`sqliteTable` vs `pgTable`). Instead of writing every table
 * twice, Captain modules describe tables once against a `ColumnKit` and the kit materializes them
 * for the active dialect. Each kit method maps a *logical* column type to the best physical type:
 *
 * | Kit method    | SQLite                          | PostgreSQL                  | TS type  |
 * |---------------|---------------------------------|-----------------------------|----------|
 * | `id()`        | TEXT PRIMARY KEY                | text PRIMARY KEY            | string   |
 * | `text()`      | TEXT                            | text                        | string   |
 * | `integer()`   | INTEGER                         | integer                     | number   |
 * | `bigint()`    | INTEGER (64-bit)                | bigint (number mode)        | number   |
 * | `double()`    | REAL                            | double precision            | number   |
 * | `boolean()`   | INTEGER (0/1)                   | boolean                     | boolean  |
 * | `timestamp()` | INTEGER (epoch milliseconds)    | timestamptz(3)              | Date     |
 * | `json<T>()`   | TEXT (JSON-encoded)             | jsonb                       | T        |
 *
 * The *type facade*: `ColumnKit` is typed with the SQLite builders, and the PostgreSQL kit is cast
 * to it. Both kits produce identical TypeScript row types (enforced by
 * `test/types/kit-parity.test.ts`), and Drizzle's query-builder API is structurally identical across
 * dialects, so repository code is written once and runs on both.
 */

const sqliteKit = {
  dialect: 'sqlite' as Dialect,
  table: sqlite.sqliteTable,
  index: sqlite.index,
  uniqueIndex: sqlite.uniqueIndex,
  primaryKey: sqlite.primaryKey,
  id: (name = 'id') => sqlite.text(name).primaryKey(),
  text: (name: string) => sqlite.text(name),
  integer: (name: string) => sqlite.integer(name, { mode: 'number' }),
  bigint: (name: string) => sqlite.integer(name, { mode: 'number' }),
  double: (name: string) => sqlite.real(name),
  boolean: (name: string) => sqlite.integer(name, { mode: 'boolean' }),
  timestamp: (name: string) => sqlite.integer(name, { mode: 'timestamp_ms' }),
  json: <T>(name: string) => sqlite.text(name, { mode: 'json' }).$type<T>(),
};

/** PostgreSQL kit with its real (pg-core) types; exported for the parity type-test. */
export const pgKitTyped = {
  dialect: 'postgres' as Dialect,
  table: pg.pgTable,
  index: pg.index,
  uniqueIndex: pg.uniqueIndex,
  primaryKey: pg.primaryKey,
  id: (name = 'id') => pg.text(name).primaryKey(),
  text: (name: string) => pg.text(name),
  integer: (name: string) => pg.integer(name),
  bigint: (name: string) => pg.bigint(name, { mode: 'number' }),
  double: (name: string) => pg.doublePrecision(name),
  boolean: (name: string) => pg.boolean(name),
  timestamp: (name: string) =>
    pg.timestamp(name, { withTimezone: true, mode: 'date', precision: 3 }),
  json: <T>(name: string) => pg.jsonb(name).$type<T>(),
};

export type ColumnKit = typeof sqliteKit;

export { sqliteKit };
export const pgKit = pgKitTyped as unknown as ColumnKit;

export function kitFor(dialect: Dialect): ColumnKit {
  return dialect === 'sqlite' ? sqliteKit : pgKit;
}

/** A schema described once and materialized per dialect. */
export interface SchemaDefinition<T> {
  readonly name: string;
  build(kit: ColumnKit): T;
}

/**
 * Declares a module schema.
 *
 * ```ts
 * export const blogSchema = defineSchema('blog', (k) => {
 *   const posts = k.table('blog_posts', { id: k.id(), title: k.text('title').notNull() });
 *   return { posts };
 * });
 * ```
 */
export function defineSchema<T>(name: string, build: (kit: ColumnKit) => T): SchemaDefinition<T> {
  return Object.freeze({ name, build });
}

/** Shared `created_at` / `updated_at` columns. Call per table: builders must not be shared. */
export function timestamps(k: ColumnKit) {
  return {
    createdAt: k
      .timestamp('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: k
      .timestamp('updated_at')
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  };
}
