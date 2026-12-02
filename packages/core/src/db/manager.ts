import { AsyncLocalStorage } from 'node:async_hooks';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import type { Logger } from '../kernel/logger.js';
import { type DatabaseDriver, type Dialect, detectDatabase, redactUrl } from './dialect.js';
import { connectLibsql } from './drivers/libsql.js';
import { connectPglite } from './drivers/pglite.js';
import { connectPostgres } from './drivers/postgres.js';
import { kitFor, type SchemaDefinition } from './kit.js';
import { Mutex } from './mutex.js';
import type { CptDb, DriverConnection } from './types.js';

export type AfterCommitHook = () => void | Promise<void>;

interface TransactionFrame {
  tx: CptDb;
  hooks: AfterCommitHook[];
}

export interface DatabaseOptions {
  url: string;
  /** Directory relative `pglite:` paths resolve against. */
  root?: string;
  poolMax?: number;
  busyTimeoutMs?: number;
  authToken?: string;
}

/**
 * The single entry point to the database for the kernel and every module.
 *
 * Responsibilities:
 *  - Connect to SQLite (libSQL), PostgreSQL (node-postgres) or PGlite from one URL.
 *  - Materialize schema definitions for the active dialect (`schema()`).
 *  - Provide *ambient* transactions: inside `transaction()`, `current` resolves to the open
 *    transaction for the whole async call tree, so services compose without passing `tx` around.
 *  - Run `afterCommit` hooks only once the outermost transaction has committed (Captain uses this
 *    to publish domain events only for work that actually persisted).
 *  - Hide the handful of dialect differences behind explicit helpers (`forUpdate`, `ilike`).
 */
export class DatabaseManager {
  readonly dialect: Dialect;
  readonly driver: DatabaseDriver;
  readonly #connection: DriverConnection;
  readonly #logger: Logger;
  readonly #frames = new AsyncLocalStorage<TransactionFrame>();
  readonly #writeLock = new Mutex();
  readonly #schemas = new WeakMap<SchemaDefinition<unknown>, unknown>();
  #closed = false;

  private constructor(
    dialect: Dialect,
    driver: DatabaseDriver,
    connection: DriverConnection,
    logger: Logger,
  ) {
    this.dialect = dialect;
    this.driver = driver;
    this.#connection = connection;
    this.#logger = logger;
  }

  static async connect(options: DatabaseOptions, logger: Logger): Promise<DatabaseManager> {
    const { dialect, driver } = detectDatabase(options.url);
    let connection: DriverConnection;
    switch (driver) {
      case 'libsql':
        connection = await connectLibsql({
          url: options.url,
          busyTimeoutMs: options.busyTimeoutMs ?? 5000,
          ...(options.authToken === undefined ? {} : { authToken: options.authToken }),
        });
        break;
      case 'node-postgres':
        connection = await connectPostgres(
          { url: options.url, poolMax: options.poolMax ?? 10 },
          logger,
        );
        break;
      case 'pglite':
        connection = await connectPglite(options.url, options.root ?? process.cwd());
        break;
    }
    logger.debug({ dialect, driver, url: redactUrl(options.url) }, 'database connected');
    return new DatabaseManager(dialect, driver, connection, logger);
  }

  /** The root connection, outside any transaction. Services should prefer `current`. */
  get root(): CptDb {
    return this.#connection.db;
  }

  /** The ambient transaction when called inside `transaction()`, otherwise the root connection. */
  get current(): CptDb {
    return this.#frames.getStore()?.tx ?? this.#connection.db;
  }

  get inTransaction(): boolean {
    return this.#frames.getStore() !== undefined;
  }

  /** Materializes (once, then memoized) a schema definition for the active dialect. */
  schema<T>(definition: SchemaDefinition<T>): T {
    const cached = this.#schemas.get(definition as SchemaDefinition<unknown>);
    if (cached !== undefined) return cached as T;
    const tables = definition.build(kitFor(this.dialect));
    this.#schemas.set(definition as SchemaDefinition<unknown>, tables);
    return tables;
  }

  /**
   * Runs `work` in a transaction. Nested calls become savepoints of the enclosing transaction.
   *
   * On SQLite, top-level transactions are serialized through an in-process mutex (SQLite has a
   * single writer). On PostgreSQL they run concurrently; use `forUpdate()` for row locks.
   */
  async transaction<T>(work: (tx: CptDb) => Promise<T>): Promise<T> {
    const parent = this.#frames.getStore();
    if (parent !== undefined) {
      const hooks: AfterCommitHook[] = [];
      const result = await parent.tx.transaction((savepoint) =>
        this.#frames.run({ tx: savepoint, hooks }, () => work(savepoint)),
      );
      // The savepoint was released: its hooks now belong to the enclosing transaction. If it had
      // rolled back, the throw above would have skipped this line and the hooks are discarded.
      parent.hooks.push(...hooks);
      return result;
    }

    const run = async (): Promise<T> => {
      const hooks: AfterCommitHook[] = [];
      const result = await this.#connection.db.transaction((tx) =>
        this.#frames.run({ tx, hooks }, () => work(tx)),
      );
      await this.#runHooks(hooks);
      return result;
    };

    return this.dialect === 'sqlite' ? this.#writeLock.runExclusive(run) : run();
  }

  /**
   * Defers `hook` until the ambient transaction commits; runs it immediately when there is none.
   * Hook failures are logged, never thrown: the transaction they follow has already committed.
   */
  async afterCommit(hook: AfterCommitHook): Promise<void> {
    const frame = this.#frames.getStore();
    if (frame !== undefined) {
      frame.hooks.push(hook);
      return;
    }
    await this.#runHooks([hook]);
  }

  /**
   * Adds `FOR UPDATE` row locking on PostgreSQL. On SQLite this is a no-op: Captain's SQLite
   * transactions begin with `BEGIN IMMEDIATE`, which already holds the database-wide write lock.
   */
  forUpdate<Q>(query: Q): Q {
    if (this.dialect !== 'postgres') return query;
    return (query as unknown as { for(strength: 'update'): Q }).for('update');
  }

  /**
   * Case-insensitive `LIKE` that escapes user input. PostgreSQL uses `ILIKE`; SQLite's `LIKE` is
   * already case-insensitive for ASCII.
   */
  ilike(column: SQLWrapper, term: string, mode: 'contains' | 'prefix' = 'contains'): SQL {
    const escaped = term.replace(/[\\%_]/g, (char) => `\\${char}`);
    const pattern = mode === 'contains' ? `%${escaped}%` : `${escaped}%`;
    const operator = this.dialect === 'postgres' ? sql.raw('ILIKE') : sql.raw('LIKE');
    return sql`${column} ${operator} ${pattern} ESCAPE '\\'`;
  }

  /** Applies one module's migrations, tracked in its own ledger table `cpt_migrations_<module>`. */
  async migrate(moduleName: string, migrationsFolder: string): Promise<void> {
    const migrationsTable = `cpt_migrations_${moduleName.replace(/[^a-z0-9]/gi, '_')}`;
    await this.#connection.migrate({ migrationsFolder, migrationsTable });
    this.#logger.debug({ module: moduleName, migrationsTable }, 'migrations applied');
  }

  async ping(): Promise<void> {
    await this.#connection.ping();
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    await this.#connection.close();
  }

  async #runHooks(hooks: AfterCommitHook[]): Promise<void> {
    for (const hook of hooks) {
      try {
        await hook();
      } catch (error) {
        this.#logger.error({ err: error }, 'after-commit hook failed');
      }
    }
  }
}
