import commerceModule, { type CommerceServices } from '@cpt/commerce';
import contentModule, { contentSchema } from '@cpt/content';
import type { DatabaseManager } from '@cpt/core';
import { type CptConfig, type CptModule, NotFoundError, ValidationError } from '@cpt/core';
import { createTestCaptain, type TestCaptain, testDatabaseTargets } from '@cpt/core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import bridgeModule, { contentExpander, STORY_RELATION, STORY_TYPE } from '../src/index.js';

const sources = {
  content: contentModule as unknown as CptModule,
  commerce: commerceModule as unknown as CptModule,
  'bridge-2cms': bridgeModule as unknown as CptModule,
};

const baseConfig: CptConfig = {
  modules: {
    content: { defaultLocale: 'en', locales: ['en', 'fr'] },
    commerce: { currencies: ['NGN', 'USD'], sweepIntervalSeconds: 0 },
  },
};

async function pngBytes(): Promise<Uint8Array> {
  const sharp = (await import('sharp')).default;
  return new Uint8Array(
    await sharp({ create: { width: 40, height: 30, channels: 3, background: '#c0392b' } })
      .png()
      .toBuffer(),
  );
}

function services(t: TestCaptain) {
  const s = t.captain.ctx.services;
  return {
    catalog: s.resolve('commerce.catalog') as CommerceServices['catalog'],
    entries: s.resolve('content.entries'),
    schema: s.resolve('content.schema'),
    stories: s.resolve('bridge.stories'),
    links: t.captain.ctx.links,
    drain: () => t.captain.ctx.events.drain(),
  };
}

describe.each(testDatabaseTargets())('bridge-2cms on $name', (target) => {
  let t: TestCaptain;
  let s: ReturnType<typeof services>;
  let cleanupDb: () => Promise<void>;
  let n = 0;

  const product = async (title: string, status: 'draft' | 'published' = 'published') => {
    const created = await s.catalog.create({
      title,
      status,
      variants: [
        {
          sku: `SKU-${++n}`,
          stockedQuantity: 5,
          prices: [
            { currency: 'NGN', amount: 990_000 },
            { currency: 'USD', amount: 1_200 },
          ],
        },
      ],
    });
    await s.drain();
    return created;
  };

  beforeAll(async () => {
    const database = await target.create();
    cleanupDb = database.cleanup;
    t = await createTestCaptain(baseConfig, { databaseUrl: database.url, moduleSources: sources });
    s = services(t);
  });

  afterAll(async () => {
    await t.cleanup();
    await cleanupDb();
  });

  it('is active and owns the ProductStory type', async () => {
    expect(t.captain.modules).toEqual(['content', 'commerce', 'bridge-2cms']);
    expect(await s.schema.getType(STORY_TYPE)).toMatchObject({
      owner: 'bridge-2cms',
      pluralApiId: 'product-stories',
    });
  });

  it('creates one draft story per new product, idempotently', async () => {
    const tee = await product('Kente Tee');
    const story = await s.stories.get(tee.id);
    expect(story).toMatchObject({
      headline: 'Kente Tee',
      status: 'draft',
      publicationState: 'draft',
    });
    const again = await s.stories.ensure(tee.id);
    expect(again).toMatchObject({ created: false, story: { id: story?.id } });
    expect((await s.links.targetsOf(STORY_RELATION, tee.id)).map((link) => link.targetId)).toEqual([
      story?.id,
    ]);
  });

  it('expands storefront products with their published, localized story in one query', async () => {
    const bag = await product('Aso-oke Bag');
    const plain = await product('Plain Bag');
    const image = await t.captain.ctx.media.upload({
      filename: 'bag.png',
      body: await pngBytes(),
      contentType: 'image/png',
    });
    const storyId = (await s.stories.get(bag.id))?.id as string;
    await s.entries.update(STORY_TYPE, storyId, {
      summary: 'Handwoven in Iseyin.',
      gallery: [image.id],
      related: [plain.id],
    });

    const before = await s.catalog.getStore(bag.id, { currency: 'NGN', expand: ['content'] });
    expect(before.expanded).toEqual({ content: null });

    await s.entries.publish(STORY_TYPE, storyId);
    const page = await s.catalog.listStore({
      currency: 'NGN',
      page: 1,
      pageSize: 50,
      expand: ['content'],
    });
    const expanded = page.items.find((p) => p.id === bag.id)?.expanded?.content as Record<
      string,
      unknown
    >;
    expect(expanded).toMatchObject({
      id: storyId,
      headline: 'Aso-oke Bag',
      summary: 'Handwoven in Iseyin.',
      locale: 'en',
    });
    expect((expanded.gallery as Array<{ id: string; url: string }>)[0]).toMatchObject({
      id: image.id,
      url: expect.stringContaining('/uploads/'),
    });
    expect(expanded.related).toEqual([plain.id]);
    expect(page.items.find((p) => p.id === plain.id)?.expanded).toEqual({ content: null });

    expect(
      (await s.catalog.getStore(bag.id, { currency: 'NGN', expand: ['content'], locale: 'fr' }))
        .expanded,
    ).toEqual({ content: null });
    await s.entries.update(STORY_TYPE, storyId, { headline: 'Sac en aso-oke' }, { locale: 'fr' });
    await s.entries.publish(STORY_TYPE, storyId, { locale: 'fr' });
    const fr = await s.catalog.getStore(bag.id, {
      currency: 'NGN',
      expand: ['content'],
      locale: 'fr',
    });
    expect((fr.expanded?.content as { headline: string } | undefined)?.headline).toBe(
      'Sac en aso-oke',
    );

    // The expansion reads its data for the whole page with a single query.
    let queries = 0;
    const db = t.captain.ctx.db;
    const counting = new Proxy(db, {
      get(target, property) {
        if (property === 'current') queries++;
        return Reflect.get(target, property, target);
      },
    }) as DatabaseManager;
    const expander = contentExpander({
      db: counting,
      core: t.captain.ctx.tables,
      content: db.schema(contentSchema),
      schema: s.schema,
      entries: s.entries,
    });
    const storefront = await s.catalog.listStore({ currency: 'NGN', page: 1, pageSize: 50 });
    const stories = await expander(storefront.items, { currency: 'NGN', locale: 'en' });
    expect(queries).toBe(1);
    expect(stories.get(bag.id)).toMatchObject({ headline: 'Aso-oke Bag' });

    await expect(
      s.catalog.getStore(bag.id, { currency: 'NGN', expand: ['reviews'] }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      s.catalog.getStore(bag.id, { currency: 'NGN', expand: ['content'], locale: 'de' }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('embeds buyable products in content with the Product Picker', async () => {
    await s.schema.createType({
      apiId: 'landing-page',
      pluralApiId: 'landing-pages',
      displayName: 'Landing page',
      options: { draftAndPublish: false },
      fields: [
        { name: 'title', type: 'text', required: true },
        { name: 'hero', type: 'product-picker' },
        { name: 'featured', type: 'product-picker', multiple: true, max: 4 },
      ],
    });
    const shoe = await product('Leather Sandals');
    const draftOnly = await product('Coming Soon', 'draft');
    const invalid = await s.entries
      .create('landing-page', { title: 'Sale', hero: 'prod_01AAAAAAAAAAAAAAAAAAAAAAAA' })
      .catch((e: unknown) => e);
    expect((invalid as ValidationError).issues?.[0]?.path).toBe('hero');

    const page = await s.entries.create('landing-page', {
      title: 'Sale',
      hero: shoe.id,
      featured: [shoe.id, draftOnly.id],
    });
    const populated = await s.entries.get('landing-page', page.id, {
      populate: { all: true },
      query: { currency: 'USD' },
    });
    expect(populated.hero).toMatchObject({
      id: shoe.id,
      title: 'Leather Sandals',
      priceRange: { min: 1_200, currency: 'USD' },
    });
    expect((populated.featured as Array<{ id: string }>).map((p) => p.id)).toEqual([shoe.id]);

    await s.catalog.delete(shoe.id);
    await s.drain();
    const cleaned = await s.entries.get('landing-page', page.id);
    expect(cleaned.hero).toBeNull();
    expect(cleaned.featured).toEqual([draftOnly.id]);
  });

  it("deletes a product's story with the product, and keeps it on a manual unlink", async () => {
    const doomed = await product('Discontinued Wrap');
    const doomedStory = (await s.stories.get(doomed.id))?.id as string;
    await s.catalog.delete(doomed.id);
    await s.drain();
    await expect(
      s.entries.get(STORY_TYPE, doomedStory, { status: 'draft', authorized: true }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(await s.links.targetsOf(STORY_RELATION, doomed.id)).toEqual([]);

    const kept = await product('Kept Wrap');
    const keptStory = (await s.stories.get(kept.id))?.id as string;
    await s.links.remove(STORY_RELATION, kept.id, keptStory);
    await s.drain();
    expect(
      (await s.entries.get(STORY_TYPE, keptStory, { status: 'draft', authorized: true })).id,
    ).toBe(keptStory);
    expect(await s.stories.get(kept.id)).toBeNull();
  });
});

describe('bridge-2cms lifecycle', () => {
  it('backfills stories for existing products when auto-creation is off', async () => {
    const t = await createTestCaptain(
      { modules: { ...baseConfig.modules, 'bridge-2cms': { autoCreateStories: false } } },
      { moduleSources: sources },
    );
    try {
      const s = services(t);
      for (const title of ['One', 'Two']) {
        await s.catalog.create({ title, variants: [{ sku: title.toUpperCase() }] });
      }
      await s.drain();
      expect(await s.stories.sync()).toBe(2);
      expect(await s.stories.sync()).toBe(0);
    } finally {
      await t.cleanup();
    }
  });

  it('degrades gracefully when the bridge is later disabled', async () => {
    const [sqlite] = testDatabaseTargets({});
    const database = await sqlite?.create();
    if (database === undefined) throw new Error('sqlite target missing');
    try {
      const full = await createTestCaptain(baseConfig, {
        databaseUrl: database.url,
        moduleSources: sources,
      });
      const s = services(full);
      const shirt = await s.catalog.create({
        title: 'Shirt',
        status: 'published',
        variants: [{ sku: 'SHIRT', prices: [{ currency: 'NGN', amount: 1 }] }],
      });
      await s.drain();
      await s.schema.createType({
        apiId: 'promo',
        pluralApiId: 'promos',
        displayName: 'Promo',
        options: { draftAndPublish: false },
        fields: [
          { name: 'title', type: 'text' },
          { name: 'product', type: 'product-picker' },
        ],
      });
      const promo = await s.entries.create('promo', { title: 'Big sale', product: shirt.id });
      await full.cleanup();

      const contentOnly = await createTestCaptain(
        { modules: { ...baseConfig.modules, 'bridge-2cms': false } },
        { databaseUrl: database.url, moduleSources: sources },
      );
      try {
        expect(contentOnly.captain.modules).toEqual(['content', 'commerce']);
        const entries = contentOnly.captain.ctx.services.resolve('content.entries');
        const read = await entries.get('promo', promo.id);
        expect(read.title).toBe('Big sale');
        expect(read).not.toHaveProperty('product');
        await entries.update('promo', promo.id, { title: 'Bigger sale' });
        const catalog = contentOnly.captain.ctx.services.resolve(
          'commerce.catalog',
        ) as CommerceServices['catalog'];
        await expect(
          catalog.getStore(shirt.id, { currency: 'NGN', expand: ['content'] }),
        ).rejects.toThrow('Unknown expansion.');
        const response = await contentOnly.request(`/api/content/promos/${promo.id}`);
        expect(((await response.json()) as { data: Record<string, unknown> }).data).toMatchObject({
          title: 'Bigger sale',
        });
      } finally {
        await contentOnly.cleanup();
      }

      const again = await createTestCaptain(baseConfig, {
        databaseUrl: database.url,
        moduleSources: sources,
      });
      try {
        const entries = again.captain.ctx.services.resolve('content.entries');
        expect((await entries.get('promo', promo.id)).product).toBe(shirt.id);
      } finally {
        await again.cleanup();
      }
    } finally {
      await database.cleanup();
    }
  });

  it('exposes ?expand=content and the admin story routes over HTTP', async () => {
    const t = await createTestCaptain(baseConfig, { moduleSources: sources });
    try {
      const s = services(t);
      const token = await t.superAdminToken();
      const created = await s.catalog.create({
        title: 'Head Wrap',
        status: 'published',
        variants: [{ sku: 'WRAP', prices: [{ currency: 'NGN', amount: 500_000 }] }],
      });
      await s.drain();
      const story = (await (
        await t.request(`/admin/bridge/products/${created.id}/story`, { token })
      ).json()) as { data: { id: string } };
      await t.request(`/api/content/product-stories/${story.data.id}/publish`, {
        method: 'POST',
        token,
      });

      const response = await t.request('/store/products/head-wrap?expand=content');
      const body = (await response.json()) as { expanded: { content: { headline: string } } };
      expect(body.expanded.content.headline).toBe('Head Wrap');
      expect((await t.request('/store/products?expand=nope')).status).toBe(400);
      expect((await t.request(`/admin/bridge/products/${created.id}/story`)).status).toBe(401);

      const doc = (await (await t.request('/openapi.json')).json()) as {
        paths: Record<string, unknown>;
      };
      expect(Object.keys(doc.paths)).toEqual(
        expect.arrayContaining(['/admin/bridge/products/{id}/story', '/admin/bridge/stories/sync']),
      );
      const manifest = (await (await t.request('/admin/manifest', { token })).json()) as {
        slots: Record<string, Array<{ id: string }>>;
      };
      expect(manifest.slots['product.detail.tabs']?.map((slot) => slot.id)).toEqual([
        'commerce.variants',
        'commerce.inventory',
        'bridge.story',
      ]);
      expect(manifest.slots['content.field.types']?.map((slot) => slot.id)).toEqual([
        'bridge.product-picker',
      ]);
    } finally {
      await t.cleanup();
    }
  });
});
