import type { ResultSet } from '@libsql/client';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';

/**
 * The database handle every repository is written against.
 *
 * It is typed as Drizzle's async SQLite database (the *type facade*, see `kit.ts`). At runtime it is
 * a libSQL, node-postgres or PGlite Drizzle instance: the query-builder surface (`select`,
 * `insert`, `update`, `delete`, `transaction`, operators) is identical across them, and the few
 * dialect differences are exposed as explicit helpers on `DatabaseManager`.
 */
export type CptDb = BaseSQLiteDatabase<'async', ResultSet>;

/** The live connection a driver hands to the manager. */
export interface DriverConnection {
  db: CptDb;
  ping(): Promise<void>;
  migrate(options: { migrationsFolder: string; migrationsTable: string }): Promise<void>;
  close(): Promise<void>;
}
