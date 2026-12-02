import type { Logger } from '../../kernel/logger.js';
import type { CptDb, DriverConnection } from '../types.js';
import { optionalImport } from './optional-import.js';

export interface PostgresOptions {
  url: string;
  poolMax: number;
}

/** Arbitrary, stable key for the session-level advisory lock that serializes migrations. */
const MIGRATION_LOCK_KEY = 72_627_264;

/**
 * PostgreSQL through node-postgres (`pg`), for high-concurrency production deployments.
 *
 * Migrations run on a single dedicated session that holds `pg_advisory_lock`, so several
 * instances booting at once (rolling deploys, autoscaling) never apply the same migration twice.
 */
export async function connectPostgres(
  options: PostgresOptions,
  logger: Logger,
): Promise<DriverConnection> {
  const pgModule = await optionalImport(() => import('pg'), 'pg', 'A postgres:// DATABASE_URL');
  const [{ drizzle }, { migrate }] = await Promise.all([
    import('drizzle-orm/node-postgres'),
    import('drizzle-orm/node-postgres/migrator'),
  ]);

  const pool = new pgModule.default.Pool({ connectionString: options.url, max: options.poolMax });
  // An idle client can be dropped by the server (failover, idle timeout). Without a listener the
  // 'error' event would crash the process; the pool already discards the broken client.
  pool.on('error', (error) => logger.error({ err: error }, 'idle PostgreSQL client error'));

  const db = drizzle({ client: pool }) as unknown as CptDb;

  return {
    db,
    async ping() {
      await pool.query('SELECT 1');
    },
    async migrate({ migrationsFolder, migrationsTable }) {
      const session = await pool.connect();
      try {
        await session.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
        await migrate(drizzle({ client: session }), {
          migrationsFolder,
          migrationsTable,
          migrationsSchema: 'public',
        });
      } finally {
        await session
          .query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY])
          .catch(() => undefined);
        session.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}
