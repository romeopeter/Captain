import { ConfigError } from '../kernel/errors.js';

/** The SQL dialect a schema is materialized for. */
export type Dialect = 'sqlite' | 'postgres';

/** The concrete client library used to talk to the database. */
export type DatabaseDriver = 'libsql' | 'node-postgres' | 'pglite';

export interface DatabaseTarget {
  dialect: Dialect;
  driver: DatabaseDriver;
}

/**
 * Infers dialect + driver from a connection URL.
 *
 *   file:./.cpt/captain.db        -> sqlite   / libsql   (local file, zero config)
 *   libsql://my-db.turso.io       -> sqlite   / libsql   (remote libSQL / Turso)
 *   postgres://user:pw@host/db    -> postgres / node-postgres
 *   pglite:memory | pglite:./dir  -> postgres / pglite   (in-process Postgres; tests & demos)
 */
export function detectDatabase(url: string): DatabaseTarget {
  const scheme = url.slice(0, url.indexOf(':') + 1).toLowerCase();
  switch (scheme) {
    case 'file:':
    case 'libsql:':
    case 'wss:':
    case 'ws:':
    case 'http:':
    case 'https:':
      return { dialect: 'sqlite', driver: 'libsql' };
    case 'postgres:':
    case 'postgresql:':
      return { dialect: 'postgres', driver: 'node-postgres' };
    case 'pglite:':
      return { dialect: 'postgres', driver: 'pglite' };
    default:
      throw new ConfigError(
        `Unsupported database URL "${redactUrl(url)}". Use file:, libsql:, postgres:, postgresql: or pglite:.`,
      );
  }
}

/** Removes credentials from a connection URL so it can be logged safely. */
export function redactUrl(url: string): string {
  return url.replace(/\/\/([^:@/]+)(:[^@/]*)?@/, '//***@');
}
