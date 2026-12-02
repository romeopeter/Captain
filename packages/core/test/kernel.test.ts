import { afterEach, describe, expect, it } from 'vitest';
import {
  ConfigError,
  type CptConfig,
  defineModule,
  ModuleError,
  ServiceContainer,
  sortModules,
} from '../src/index.js';
import { createTestCaptain, type TestCaptain } from '../src/testing/index.js';
import { fixtureModules, lifecycleRecorder } from './fixtures/modules.js';
import { json } from './helpers.js';

const open: TestCaptain[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((t) => t.cleanup()));
});

async function boot(config: CptConfig, fixtures = fixtureModules()) {
  const t = await createTestCaptain(config, { moduleSources: fixtures.sources });
  open.push(t);
  return t;
}

async function tableExists(t: TestCaptain, table: string): Promise<boolean> {
  const { sql } = await import('drizzle-orm');
  const rows = await t.captain.ctx.db.current.all<{ name: string }>(
    sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${table}`,
  );
  return rows.length === 1;
}

type Manifest = {
  modules: { name: string }[];
  navigation: { id: string }[];
  slots: Record<string, { id: string }[]>;
};

describe('module toggles (cpt.config.ts -> running system)', () => {
  it('core only: no module routes, tables, permissions or admin entries', async () => {
    const t = await boot({});
    expect(t.captain.modules).toEqual([]);
    expect((await t.request('/api/content/_ping')).status).toBe(404);
    expect((await t.request('/store/_ping')).status).toBe(404);
    expect(await tableExists(t, 'fx_notes')).toBe(false);
    expect(t.captain.ctx.permissions.list().every((p) => p.module === 'core')).toBe(true);

    const manifest = await json<Manifest>(
      await t.request('/admin/manifest', { token: await t.superAdminToken() }),
    );
    expect(manifest.modules).toEqual([]);
    expect(manifest.navigation.map((n) => n.id)).not.toContain('content.entries');
    expect(manifest.slots).toEqual({});
  });

  it('content only: mounts content, applies its migrations, keeps the bridge off', async () => {
    const t = await boot({ modules: { content: true } });
    expect(t.captain.modules).toEqual(['content']);
    expect(await json(await t.request('/api/content/_ping'))).toEqual({
      module: 'content',
      locale: 'en',
    });
    expect((await t.request('/store/_ping')).status).toBe(404);
    expect(await tableExists(t, 'fx_notes')).toBe(true);
    expect(t.captain.ctx.permissions.has('content.entries.read')).toBe(true);

    const manifest = await json<Manifest>(
      await t.request('/admin/manifest', { token: await t.superAdminToken() }),
    );
    expect(manifest.modules.map((m) => m.name)).toEqual(['content']);
    expect(manifest.navigation.map((n) => n.id)).toContain('content.entries');
    expect(Object.keys(manifest.slots)).toEqual(['content.field.types']);
  });

  it('validates and passes module options', async () => {
    const t = await boot({ modules: { content: { defaultLocale: 'fr' } } });
    expect(await json(await t.request('/api/content/_ping'))).toMatchObject({ locale: 'fr' });
    await expect(boot({ modules: { content: { defaultLocale: 'x' } } })).rejects.toThrow(
      ConfigError,
    );
  });

  it('content + commerce: auto-activates bridge-2cms after its dependencies', async () => {
    const t = await boot({ modules: { content: true, commerce: true } });
    expect(t.captain.modules).toEqual(['content', 'commerce', 'bridge-2cms']);
    expect(t.captain.ctx.linkRegistry.get('product-story')).toMatchObject({ owner: 'bridge-2cms' });
    const manifest = await json<Manifest>(
      await t.request('/admin/manifest', { token: await t.superAdminToken() }),
    );
    expect(Object.keys(manifest.slots).sort()).toEqual([
      'content.field.types',
      'dashboard.widgets',
      'product.detail.tabs',
    ]);
  });

  it('an explicit toggle overrides auto-activation', async () => {
    const t = await boot({ modules: { content: true, commerce: true, 'bridge-2cms': false } });
    expect(t.captain.modules).toEqual(['content', 'commerce']);
  });

  it('fails fast on unsatisfiable or unknown modules', async () => {
    await expect(boot({ modules: { content: true, 'bridge-2cms': true } })).rejects.toThrow(
      /depends on "commerce", which is not enabled/,
    );
    await expect(boot({ modules: { blog: true } })).rejects.toThrow(/Unknown module "blog"/);
    // Enabled but not installed: no fixture sources and nothing resolvable from the temp root.
    await expect(createTestCaptain({ modules: { content: true } })).rejects.toThrow(
      /is not installed/,
    );
  });
});

describe('module lifecycle', () => {
  it('registers every module before booting any, and shuts down in reverse order', async () => {
    const recorder = lifecycleRecorder();
    const t = await createTestCaptain(
      { modules: { content: true, commerce: true } },
      { moduleSources: fixtureModules(recorder).sources },
    );
    await t.cleanup();
    expect(recorder.calls).toEqual([
      'content:register',
      'commerce:register',
      'bridge-2cms:register',
      'content:boot',
      'commerce:boot',
      'bridge-2cms:boot',
      'bridge-2cms:shutdown',
      'commerce:shutdown',
      'content:shutdown',
    ]);
  });

  it('activates plugins, honours explicit disables and activation predicates', async () => {
    const reviews = defineModule({
      name: 'reviews',
      routes(router) {
        router.get('/store/reviews', (c) => c.json([]));
      },
    });
    const conditional = defineModule({
      name: 'analytics',
      activation: ({ isEnabled }) => isEnabled('commerce'),
    });

    const t = await boot({ plugins: [reviews, conditional] });
    expect(t.captain.modules).toEqual(['reviews']);
    expect((await t.request('/store/reviews')).status).toBe(200);

    const withCommerce = await boot({
      modules: { commerce: true },
      plugins: [reviews, conditional],
    });
    expect(withCommerce.captain.modules).toEqual(['commerce', 'reviews', 'analytics']);

    const disabled = await boot({ modules: { reviews: false }, plugins: [reviews] });
    expect(disabled.captain.modules).toEqual([]);
  });

  it('sorts dependencies first and reports cycles', () => {
    const a = defineModule({ name: 'a', dependsOn: ['b'] });
    const b = defineModule({ name: 'b' });
    expect(sortModules([a, b]).map((m) => m.name)).toEqual(['b', 'a']);
    const x = defineModule({ name: 'x', dependsOn: ['y'] });
    const y = defineModule({ name: 'y', dependsOn: ['x'] });
    expect(() => sortModules([x, y])).toThrow(/Circular module dependency: x -> y -> x/);
  });

  it('validates module definitions eagerly', () => {
    expect(() => defineModule({ name: 'Bad Name' })).toThrow(/Invalid module name/);
    expect(() => defineModule({ name: 'loop', dependsOn: ['loop'] })).toThrow(
      /cannot depend on itself/,
    );
  });
});

describe('ServiceContainer', () => {
  it('registers and resolves services by key', () => {
    const container = new ServiceContainer();
    container.register('reviews.service', { ping: () => 'pong' }, 'reviews');
    expect((container.resolve('reviews.service') as { ping(): string }).ping()).toBe('pong');
    expect(container.has('reviews.service')).toBe(true);
    expect(container.tryResolve('missing')).toBeUndefined();
    expect(() => container.resolve('missing')).toThrow(ModuleError);
    expect(() => container.register('reviews.service', {})).toThrow(
      /already registered by "reviews"/,
    );
  });

  it('exposes core services to modules', async () => {
    const t = await boot({});
    expect(t.captain.ctx.services.resolve('core.media')).toBe(t.captain.ctx.media);
  });
});
