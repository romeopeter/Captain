import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CoreTables,
  coreSchema,
  DatabaseManager,
  isForeignKeyViolation,
  isUniqueViolation,
  newId,
  runMigrations,
} from '../src/index.js';
import { createTempDir, type TestDatabase, testDatabaseTargets } from '../src/testing/index.js';
import { silentLogger } from './helpers.js';

describe.each(testDatabaseTargets())('database on $name', (target) => {
  let database: TestDatabase;
  let db: DatabaseManager;
  let t: CoreTables;
  const root = createTempDir();

  beforeAll(async () => {
    database = await target.create();
    db = await DatabaseManager.connect({ url: database.url, root: root.path }, silentLogger);
    await runMigrations(db, []);
    t = db.schema(coreSchema);
  });

  afterAll(async () => {
    await db.close();
    await database.cleanup();
    root.cleanup();
  });

  const role = (name: string) => ({
    id: newId('role'),
    name,
    permissions: ['core.media.read'],
    isSystem: false,
  });

  it('materializes the schema once per manager', () => {
    expect(db.schema(coreSchema)).toBe(t);
  });

  it('is idempotent when migrating again', async () => {
    await expect(runMigrations(db, [])).resolves.toBeUndefined();
  });

  it('round-trips JSON, booleans and timestamps with identical TypeScript types', async () => {
    const values = role('round-trip');
    await db.current.insert(t.roles).values(values);
    const [row] = await db.current.select().from(t.roles).where(eq(t.roles.id, values.id));
    expect(row?.permissions).toEqual(['core.media.read']);
    expect(row?.isSystem).toBe(false);
    expect(row?.createdAt).toBeInstanceOf(Date);
    expect(Math.abs((row?.createdAt.getTime() ?? 0) - Date.now())).toBeLessThan(10_000);
  });

  it('rolls back failed transactions', async () => {
    const values = role('rolled-back');
    await expect(
      db.transaction(async (tx) => {
        await tx.insert(t.roles).values(values);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const rows = await db.current.select().from(t.roles).where(eq(t.roles.id, values.id));
    expect(rows).toHaveLength(0);
  });

  it('exposes the ambient transaction through `current`', async () => {
    const values = role('ambient');
    await db.transaction(async (tx) => {
      expect(db.inTransaction).toBe(true);
      expect(db.current).toBe(tx);
      await tx.insert(t.roles).values(values);
      // A "service" that knows nothing about the transaction still sees the uncommitted row.
      const seen = await db.current.select().from(t.roles).where(eq(t.roles.id, values.id));
      expect(seen).toHaveLength(1);
    });
    expect(db.inTransaction).toBe(false);
  });

  it('runs after-commit hooks only for committed work', async () => {
    const calls: string[] = [];
    await db.transaction(async () => {
      await db.afterCommit(() => {
        calls.push('outer');
      });
      expect(calls).toEqual([]);
      await expect(
        db.transaction(async () => {
          await db.afterCommit(() => {
            calls.push('rolled-back-savepoint');
          });
          throw new Error('inner failure');
        }),
      ).rejects.toThrow('inner failure');
      await db.transaction(async () => {
        await db.afterCommit(() => {
          calls.push('released-savepoint');
        });
      });
    });
    expect(calls).toEqual(['outer', 'released-savepoint']);

    await expect(
      db.transaction(async () => {
        await db.afterCommit(() => {
          calls.push('never');
        });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(calls).not.toContain('never');
  });

  it('adds FOR UPDATE row locks on PostgreSQL only', async () => {
    const query = db.forUpdate(
      db.current.select().from(t.roles).where(eq(t.roles.name, 'super_admin')),
    );
    const { sql: text } = query.toSQL();
    if (db.dialect === 'postgres') expect(text.toLowerCase()).toContain('for update');
    else expect(text.toLowerCase()).not.toContain('for update');
    await db.transaction(async () => {
      await expect(db.forUpdate(db.current.select().from(t.roles).limit(1))).resolves.toBeDefined();
    });
  });

  it('normalizes unique and foreign-key violations across drivers', async () => {
    await db.current.insert(t.roles).values(role('unique-name'));
    const duplicate = await db.current
      .insert(t.roles)
      .values(role('unique-name'))
      .catch((error: unknown) => error);
    expect(isUniqueViolation(duplicate)).toBe(true);

    const orphan = await db.current
      .insert(t.users)
      .values({
        id: newId('usr'),
        email: 'orphan@example.com',
        passwordHash: 'x',
        roleId: 'role_missing',
      })
      .catch((error: unknown) => error);
    expect(isForeignKeyViolation(orphan)).toBe(true);
  });

  it('searches case-insensitively and escapes LIKE wildcards', async () => {
    for (const name of ['alpha-search', 'beta-search', '100%-search'])
      await db.current.insert(t.roles).values(role(name));
    const byCase = await db.current.select().from(t.roles).where(db.ilike(t.roles.name, 'ALPHA'));
    expect(byCase.map((r) => r.name)).toEqual(['alpha-search']);
    const literalPercent = await db.current
      .select()
      .from(t.roles)
      .where(db.ilike(t.roles.name, '%-'));
    expect(literalPercent.map((r) => r.name)).toEqual(['100%-search']);
  });

  it('serializes concurrent write transactions without errors', async () => {
    const names = Array.from({ length: 25 }, (_, i) => `concurrent-${i}`);
    await Promise.all(
      names.map((name) =>
        db.transaction(async (tx) => {
          await tx.insert(t.roles).values(role(name));
        }),
      ),
    );
    const [row] = await db.current
      .select({ value: sql<number>`count(*)` })
      .from(t.roles)
      .where(db.ilike(t.roles.name, 'concurrent-', 'prefix'));
    expect(Number(row?.value)).toBe(25);
  });

  it('applies module migrations into their own ledger', async () => {
    const folder = fileURLToPath(new URL(`./fixtures/migrations/${db.dialect}`, import.meta.url));
    await db.migrate('fixture-notes', folder);
    await db.migrate('fixture-notes', folder);
    const ledger = sql.raw('cpt_migrations_fixture_notes');
    const rows =
      db.dialect === 'sqlite'
        ? await db.current.all<{ hash: string }>(sql`SELECT hash FROM ${ledger}`)
        : ((
            await (
              db.current as unknown as { execute(q: unknown): Promise<{ rows: unknown[] }> }
            ).execute(sql`SELECT hash FROM ${ledger}`)
          ).rows as { hash: string }[]);
    expect(rows).toHaveLength(1);
  });
});
