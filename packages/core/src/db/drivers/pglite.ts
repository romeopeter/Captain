import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { CptDb, DriverConnection } from '../types.js';
import { optionalImport } from './optional-import.js';

/**
 * PGlite: real PostgreSQL compiled to WASM, running in-process.
 *
 * Captain uses it to run the PostgreSQL code path (jsonb, timestamptz, SELECT ... FOR UPDATE,
 * PostgreSQL error codes) in tests and demos without Docker or a database server.
 *
 *   pglite:memory      -> ephemeral in-memory database
 *   pglite:./data/pg   -> persisted to a directory
 */
export async function connectPglite(url: string, root: string): Promise<DriverConnection> {
  const { PGlite } = await optionalImport(
    () => import('@electric-sql/pglite'),
    '@electric-sql/pglite',
    'A pglite: DATABASE_URL',
  );
  const [{ drizzle }, { migrate }] = await Promise.all([
    import('drizzle-orm/pglite'),
    import('drizzle-orm/pglite/migrator'),
  ]);

  const location = url.slice('pglite:'.length);
  const inMemory = location === '' || location === 'memory' || location === '//memory';
  let client: InstanceType<typeof PGlite>;
  if (inMemory) {
    client = new PGlite();
  } else {
    const dataDir = resolve(root, location);
    await mkdir(dataDir, { recursive: true });
    client = new PGlite(dataDir);
  }
  await client.waitReady;

  const drizzleDb = drizzle({ client });

  return {
    db: drizzleDb as unknown as CptDb,
    async ping() {
      await client.query('SELECT 1');
    },
    async migrate({ migrationsFolder, migrationsTable }) {
      await migrate(drizzleDb, { migrationsFolder, migrationsTable, migrationsSchema: 'public' });
    },
    async close() {
      await client.close();
    },
  };
}
