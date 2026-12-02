import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CptDb, DriverConnection } from '../types.js';

export interface LibsqlOptions {
  url: string;
  authToken?: string;
  busyTimeoutMs: number;
}

/**
 * SQLite through libSQL.
 *
 * Why libSQL and not better-sqlite3: libSQL's API is asynchronous, so Drizzle transactions take an
 * `async` callback exactly like on PostgreSQL. better-sqlite3 transactions must be synchronous,
 * which would force two styles of repository code. libSQL also speaks to remote libSQL/Turso
 * databases with the same client.
 *
 * Connection behaviour (verified against @libsql/client 0.18):
 *  - The client keeps a small pool of connections; `foreign_keys` is ON for every connection.
 *  - `timeout` sets `busy_timeout` on every pooled connection.
 *  - WAL journal mode is persistent in the database file, so it is set once at connect time.
 *  - Drizzle opens libSQL transactions with BEGIN IMMEDIATE (the write lock is taken up front).
 */
export async function connectLibsql(options: LibsqlOptions): Promise<DriverConnection> {
  const [{ createClient }, { drizzle }, { migrate }] = await Promise.all([
    import('@libsql/client'),
    import('drizzle-orm/libsql'),
    import('drizzle-orm/libsql/migrator'),
  ]);

  const local = localFilePath(options.url);
  if (local !== undefined && local !== ':memory:') {
    await mkdir(dirname(local), { recursive: true });
  }

  const client = createClient({
    url: options.url,
    timeout: options.busyTimeoutMs,
    ...(options.authToken === undefined ? {} : { authToken: options.authToken }),
  });

  if (local !== undefined && local !== ':memory:') {
    await client.execute('PRAGMA journal_mode = WAL');
  }

  const db = drizzle({ client }) as unknown as CptDb;

  return {
    db,
    async ping() {
      await client.execute('SELECT 1');
    },
    async migrate({ migrationsFolder, migrationsTable }) {
      await migrate(drizzle({ client }), { migrationsFolder, migrationsTable });
    },
    async close() {
      client.close();
    },
  };
}

/** Returns the filesystem path of a local `file:` URL, `:memory:`, or undefined for remote URLs. */
export function localFilePath(url: string): string | undefined {
  if (!url.startsWith('file:')) return undefined;
  const withoutQuery = url.split('?', 1)[0] ?? url;
  if (withoutQuery === 'file::memory:' || url.includes('mode=memory')) return ':memory:';
  if (withoutQuery.startsWith('file://')) return fileURLToPath(withoutQuery);
  return withoutQuery.slice('file:'.length);
}
