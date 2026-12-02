/**
 * Test utilities for Captain and its modules (`@cpt/core/testing`).
 *
 * The dual-dialect matrix is the backbone of Captain's test strategy: every database-facing test
 * runs against SQLite (libSQL, temp file) and PostgreSQL (PGlite in-process), plus a real
 * PostgreSQL server when CPT_TEST_POSTGRES_URL is set.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { CptConfig } from '../config/types.js';
import { type Captain, type CaptainOptions, createCaptain } from '../kernel/captain.js';
import { createSilentLogger } from '../kernel/logger.js';

export type TestDatabaseName = 'sqlite' | 'pglite' | 'postgres';

export interface TestDatabase {
  name: TestDatabaseName;
  url: string;
  cleanup(): Promise<void>;
}

export interface TestDatabaseTarget {
  name: TestDatabaseName;
  create(): Promise<TestDatabase>;
}

/** Creates a throwaway temp directory, removed by the returned cleanup function. */
export function createTempDir(prefix = 'cpt-test-'): { path: string; cleanup(): void } {
  const path = mkdtempSync(join(tmpdir(), prefix));
  return { path, cleanup: () => rmSync(path, { recursive: true, force: true }) };
}

/** The databases every dialect-sensitive test should run against. */
export function testDatabaseTargets(
  env: Record<string, string | undefined> = process.env,
): TestDatabaseTarget[] {
  const targets: TestDatabaseTarget[] = [
    {
      name: 'sqlite',
      async create() {
        // A temp *file* rather than :memory: (an in-memory libSQL database is single-connection).
        const dir = createTempDir('cpt-sqlite-');
        return {
          name: 'sqlite',
          url: pathToFileURL(join(dir.path, 'test.db')).href,
          cleanup: async () => dir.cleanup(),
        };
      },
    },
    {
      name: 'pglite',
      async create() {
        return { name: 'pglite', url: 'pglite:memory', cleanup: async () => undefined };
      },
    },
  ];
  const adminUrl = env.CPT_TEST_POSTGRES_URL;
  if (adminUrl !== undefined && adminUrl !== '') {
    targets.push({ name: 'postgres', create: () => createPostgresTestDatabase(adminUrl) });
  }
  return targets;
}

/** Creates an isolated database on a real server and drops it on cleanup. */
async function createPostgresTestDatabase(adminUrl: string): Promise<TestDatabase> {
  const pg = (await import('pg')).default;
  const name = `cpt_test_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return {
    name: 'postgres',
    url: url.href,
    async cleanup() {
      const client = new pg.Client({ connectionString: adminUrl });
      await client.connect();
      try {
        await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      } finally {
        await client.end();
      }
    },
  };
}

export const TEST_JWT_SECRET = 'cpt-test-secret-0123456789abcdefghijklmnop';

export interface TestCaptain {
  captain: Captain;
  /** Temp directory used as project root (uploads live here). */
  root: string;
  /** Sends an in-process request; JSON bodies are serialized and the token, if given, is attached. */
  request(path: string, init?: TestRequestInit): Promise<Response>;
  /** Bootstraps the first super admin (once) and returns its access token. */
  superAdminToken(): Promise<string>;
  cleanup(): Promise<void>;
}

export interface TestRequestInit extends Omit<RequestInit, 'body'> {
  token?: string;
  json?: unknown;
  body?: RequestInit['body'];
}

/** Boots a fully isolated Captain (own database, temp root, silent logs) for integration tests. */
export async function createTestCaptain(
  config: CptConfig = {},
  options: CaptainOptions & { databaseUrl?: string } = {},
): Promise<TestCaptain> {
  const dir = createTempDir();
  const { databaseUrl, ...captainOptions } = options;
  let database: TestDatabase | undefined;
  if (databaseUrl === undefined) {
    const [sqlite] = testDatabaseTargets({});
    database = await sqlite?.create();
  }
  const captain = await createCaptain(
    {
      ...config,
      env: 'test',
      root: dir.path,
      database: { ...config.database, url: databaseUrl ?? database?.url },
      auth: { jwtSecret: TEST_JWT_SECRET, ...config.auth },
    },
    { env: {}, logger: createSilentLogger(), ...captainOptions },
  );

  let token: string | undefined;
  const request = (path: string, init: TestRequestInit = {}) => {
    const { token: bearer, json, headers, ...rest } = init;
    const merged = new Headers(headers);
    if (bearer !== undefined) merged.set('authorization', `Bearer ${bearer}`);
    if (json !== undefined) merged.set('content-type', 'application/json');
    return Promise.resolve(
      captain.app.request(path, {
        ...rest,
        headers: merged,
        ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
      }),
    );
  };

  return {
    captain,
    root: dir.path,
    request,
    async superAdminToken() {
      if (token !== undefined) return token;
      const response = await request('/admin/auth/bootstrap', {
        method: 'POST',
        json: { email: 'admin@example.com', password: 'correct horse battery staple' },
      });
      if (response.status !== 201)
        throw new Error(`bootstrap failed: ${response.status} ${await response.text()}`);
      token = ((await response.json()) as { token: string }).token;
      return token;
    },
    async cleanup() {
      await captain.close();
      await database?.cleanup();
      dir.cleanup();
    },
  };
}
