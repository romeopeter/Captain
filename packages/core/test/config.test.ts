import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, defineConfig, loadConfig, resolveConfig } from '../src/index.js';

const cwd = join(tmpdir(), 'cpt-config-test');

describe('resolveConfig', () => {
  it('applies zero-config defaults', () => {
    const config = resolveConfig({}, { env: {}, cwd });
    expect(config.env).toBe('development');
    expect(config.server).toMatchObject({
      port: 9000,
      host: '0.0.0.0',
      publicUrl: 'http://localhost:9000',
    });
    expect(config.database).toMatchObject({
      dialect: 'sqlite',
      driver: 'libsql',
      autoMigrate: true,
    });
    expect(config.database.url).toBe(`file://${join(cwd, '.cpt', 'captain.db')}`);
    expect(config.events).toEqual({ driver: 'memory' });
    expect(config.storage).toMatchObject({
      driver: 'local',
      root: join(cwd, 'uploads'),
      publicUrl: 'http://localhost:9000/uploads',
    });
    expect(config.auth.ephemeralSecret).toBe(true);
    expect(config.auth.jwtSecret.length).toBeGreaterThanOrEqual(32);
    expect(config.modules).toEqual({});
    expect(config.webhooks.allowPrivateNetworks).toBe(true);
  });

  it('layers explicit config over environment over defaults', () => {
    expect(resolveConfig({}, { env: { PORT: '8080' }, cwd }).server.port).toBe(8080);
    expect(
      resolveConfig({ server: { port: 7000 } }, { env: { PORT: '8080' }, cwd }).server.port,
    ).toBe(7000);
    expect(resolveConfig({}, { env: { LOG_LEVEL: 'debug' }, cwd }).logger.level).toBe('debug');
  });

  it('detects the database dialect from the URL', () => {
    const pg = resolveConfig(
      {},
      { env: { DATABASE_URL: 'postgres://u:p@localhost:5432/cpt' }, cwd },
    );
    expect(pg.database).toMatchObject({ dialect: 'postgres', driver: 'node-postgres' });
    const pglite = resolveConfig({ database: { url: 'pglite:memory' } }, { env: {}, cwd });
    expect(pglite.database).toMatchObject({ dialect: 'postgres', driver: 'pglite' });
    expect(() => resolveConfig({ database: { url: 'mysql://x' } }, { env: {}, cwd })).toThrow(
      ConfigError,
    );
  });

  it('normalizes module toggles', () => {
    const config = resolveConfig(
      { modules: { content: true, commerce: false, reviews: { stars: 5 } } },
      { env: {}, cwd },
    );
    expect(config.modules).toEqual({ content: {}, commerce: false, reviews: { stars: 5 } });
  });

  it('requires a strong JWT secret in production', () => {
    expect(() => resolveConfig({}, { env: { NODE_ENV: 'production' }, cwd })).toThrow(
      /required in production/,
    );
    expect(() => resolveConfig({}, { env: { CPT_JWT_SECRET: 'short' }, cwd })).toThrow(
      /at least 32/,
    );
    const config = resolveConfig(
      {},
      { env: { NODE_ENV: 'production', CPT_JWT_SECRET: 'x'.repeat(40) }, cwd },
    );
    expect(config.auth).toMatchObject({ ephemeralSecret: false });
    expect(config.webhooks.allowPrivateNetworks).toBe(false);
  });

  it('rejects unknown keys and invalid values with readable issues', () => {
    try {
      resolveConfig({ server: { port: 70000 }, unknownKey: true } as never, { env: {}, cwd });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const paths = (error as ConfigError).issues?.map((issue) => issue.path) ?? [];
      expect(paths).toContain('server.port');
      expect((error as Error).message).toContain('cpt.config.ts is invalid');
    }
  });

  it('validates cross-field rules', () => {
    expect(() =>
      resolveConfig({ server: { cors: { origins: '*', credentials: true } } }, { env: {}, cwd }),
    ).toThrow(ConfigError);
    expect(() => resolveConfig({ events: { driver: 'bullmq' } }, { env: {}, cwd })).toThrow(
      /REDIS_URL/,
    );
    const bull = resolveConfig(
      { events: { driver: 'bullmq' } },
      { env: { REDIS_URL: 'redis://localhost:6379' }, cwd },
    );
    expect(bull.events).toMatchObject({
      driver: 'bullmq',
      redisUrl: 'redis://localhost:6379',
      queueName: 'cpt-events',
    });
    expect(() =>
      resolveConfig(
        { storage: { driver: 'r2', accountId: 'a', bucket: 'b', accessKeyId: 'k' } as never },
        { env: {}, cwd },
      ),
    ).toThrow(ConfigError);
  });

  it('defineConfig is a typed identity function', () => {
    const config = { modules: { content: true } };
    expect(defineConfig(config)).toBe(config);
  });
});

describe('loadConfig', () => {
  it('imports cpt.config.* from the working directory', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cpt-load-'));
    try {
      writeFileSync(
        join(dir, 'cpt.config.mjs'),
        'export default { modules: { content: true } };\n',
      );
      const loaded = await loadConfig({ cwd: dir });
      expect(loaded.config).toEqual({ modules: { content: true } });
      expect(loaded.path).toBe(join(dir, 'cpt.config.mjs'));
      await expect(loadConfig({ cwd: tmpdir(), path: 'missing.config.ts' })).rejects.toThrow(
        ConfigError,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
