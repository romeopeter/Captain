import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ConflictError,
  defineLink,
  LinkRegistry,
  ModuleError,
  NotFoundError,
} from '../src/index.js';
import { createTestCaptain, type TestCaptain, testDatabaseTargets } from '../src/testing/index.js';
import { fixtureModules } from './fixtures/modules.js';
import { json } from './helpers.js';

// Modules extend the global event catalogue through declaration merging; this proves it works
// through the public '@cpt/core' entry point (here: its source barrel).
declare module '../src/index.js' {
  interface CptEventMap {
    'product.deleted': { id: string };
  }
}

describe('LinkRegistry', () => {
  it('only accepts links whose endpoint modules are active', () => {
    const registry = new LinkRegistry((name) => name === 'commerce');
    const link = defineLink({
      name: 'product-story',
      source: { module: 'commerce', type: 'product' },
      target: { module: 'content', type: 'content.entry' },
      cardinality: 'one-to-one',
    });
    expect(() => registry.define('bridge-2cms', link)).toThrow(ModuleError);
    expect(() => registry.require('product-story')).toThrow(NotFoundError);
    expect(() => defineLink({ ...link, name: 'Bad Name' })).toThrow(/Invalid link name/);
  });
});

describe.each(testDatabaseTargets())('LinkService on $name', (target) => {
  let t: TestCaptain;
  let cleanupDb: () => Promise<void>;

  beforeAll(async () => {
    const database = await target.create();
    cleanupDb = database.cleanup;
    t = await createTestCaptain(
      { modules: { content: true, commerce: true } },
      { databaseUrl: database.url, moduleSources: fixtureModules().sources },
    );
  });
  afterAll(async () => {
    await t.cleanup();
    await cleanupDb();
  });

  it('creates links and enforces one-to-one cardinality', async () => {
    const { links } = t.captain.ctx;
    const link = await links.create({
      relation: 'product-story',
      sourceId: 'prod_1',
      targetId: 'ent_1',
    });
    expect(link).toMatchObject({
      sourceModule: 'commerce',
      targetType: 'content.entry',
      position: 0,
    });
    await expect(
      links.create({ relation: 'product-story', sourceId: 'prod_1', targetId: 'ent_2' }),
    ).rejects.toThrow(ConflictError);
    await expect(
      links.create({ relation: 'product-story', sourceId: 'prod_2', targetId: 'ent_1' }),
    ).rejects.toThrow(ConflictError);
    await expect(
      links.create({ relation: 'missing', sourceId: 'a', targetId: 'b' }),
    ).rejects.toThrow(NotFoundError);
  });

  it('resolves targets for many sources in one batched query', async () => {
    const { links } = t.captain.ctx;
    await links.create({ relation: 'product-story', sourceId: 'prod_10', targetId: 'ent_10' });
    await links.create({ relation: 'product-story', sourceId: 'prod_11', targetId: 'ent_11' });
    const map = await links.targetsOfMany('product-story', ['prod_10', 'prod_11', 'prod_unlinked']);
    expect(map.get('prod_10')?.map((l) => l.targetId)).toEqual(['ent_10']);
    expect(map.get('prod_11')?.map((l) => l.targetId)).toEqual(['ent_11']);
    expect(map.has('prod_unlinked')).toBe(false);
  });

  it('cascades link removal when either entity is deleted', async () => {
    const { links, events } = t.captain.ctx;
    await links.create({ relation: 'product-story', sourceId: 'prod_20', targetId: 'ent_20' });
    await events.emit('product.deleted', { id: 'prod_20' });
    await events.drain();
    expect(await links.targetsOf('product-story', 'prod_20')).toEqual([]);
  });

  it('exposes definitions and instances to administrators', async () => {
    const token = await t.superAdminToken();
    const definitions = await json<{ name: string }[]>(
      await t.request('/admin/links/definitions', { token }),
    );
    expect(definitions.map((d) => d.name)).toEqual(['product-story']);
    const rows = await json<{ sourceId: string }[]>(
      await t.request('/admin/links?relation=product-story&sourceId=prod_1', { token }),
    );
    expect(rows.map((r) => r.sourceId)).toEqual(['prod_1']);
    expect(await t.captain.ctx.links.remove('product-story', 'prod_1', 'ent_1')).toBe(true);
  });
});
