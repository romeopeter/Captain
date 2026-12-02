import { fileURLToPath } from 'node:url';
import { loadConfig } from '@cpt/core';
import { createTestCaptain } from '@cpt/core/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

const appRoot = fileURLToPath(new URL('..', import.meta.url));

/**
 * The same kernel, four products: these tests boot Captain with the *real* module packages
 * resolved from this app's dependencies, exactly as `cpt start` does.
 */
describe.each([
  { mode: 'core-only', modules: { content: false, commerce: false }, active: [] },
  { mode: 'cms-only', modules: { content: true, commerce: false }, active: ['content'] },
  { mode: 'commerce-only', modules: { content: false, commerce: true }, active: ['commerce'] },
  {
    mode: 'full-2cms',
    modules: { content: true, commerce: true },
    active: ['content', 'commerce', 'bridge-2cms'],
  },
])('$mode', ({ modules, active }) => {
  it('activates exactly the configured modules', async () => {
    const t = await createTestCaptain({ modules }, { moduleRoot: appRoot });
    try {
      expect(t.captain.modules).toEqual(active);
      const manifest = (await (
        await t.request('/admin/manifest', { token: await t.superAdminToken() })
      ).json()) as { modules: { name: string }[] };
      expect(manifest.modules.map((module) => module.name)).toEqual(active);
      expect((await t.request('/health')).status).toBe(200);

      // Phase 2 acceptance: a disabled content module leaves no routes, tables or permissions.
      const contentOn = active.includes('content');
      expect((await t.request('/api/content/_locales')).status).toBe(contentOn ? 200 : 404);
      expect((await t.request('/api/content/articles')).status).toBe(404);
      const tables = await t.captain.ctx.db.current.all<{ name: string }>(
        sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'content_%'`,
      );
      expect(tables.length > 0).toBe(contentOn);
      const permissions = t.captain.ctx.permissions.list().map((permission) => permission.key);
      expect(permissions.some((key) => key.startsWith('content.'))).toBe(contentOn);

      // Phase 3 acceptance: the same holds for commerce, and its payment plugin follows it.
      const commerceOn = active.includes('commerce');
      expect((await t.request('/store/products')).status).toBe(commerceOn ? 200 : 404);
      expect((await t.request('/store/checkout', { method: 'POST', json: {} })).status).toBe(
        commerceOn ? 400 : 404,
      );
      const commerceTables = await t.captain.ctx.db.current.all<{ name: string }>(
        sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'commerce_%'`,
      );
      expect(commerceTables.length > 0).toBe(commerceOn);
      expect(permissions.some((key) => key.startsWith('commerce.'))).toBe(commerceOn);
    } finally {
      await t.cleanup();
    }
  });
});

describe('cpt.config.ts', () => {
  it('enables content and multi-currency commerce, with manual payments, by default', async () => {
    const { config } = await loadConfig({ cwd: appRoot });
    if (process.env.CPT_CONTENT === undefined) expect(config.modules?.content).toBe(true);
    if (process.env.CPT_COMMERCE === undefined) {
      expect(config.modules?.commerce).toEqual({ currencies: ['NGN', 'USD', 'GBP'] });
    }
    expect(config.plugins?.map((plugin) => plugin.name)).toContain('payment-manual');
  });
});
