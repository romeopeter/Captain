import { fileURLToPath } from 'node:url';
import { commerceSchema } from '@cpt/commerce';
import { contentSchema } from '@cpt/content';
import { createTestCaptain, type TestCaptain, testDatabaseTargets } from '@cpt/core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRESET_MODULES, PRESET_NAMES, PRESETS, type PresetName } from '../presets/index.ts';
import { seedDemo } from '../seed/demo.ts';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const ENV = { CPT_LOCALES: 'en,fr', CPT_CURRENCIES: 'NGN,USD' };
const ADDRESS = {
  firstName: 'Ada',
  lastName: 'Obi',
  line1: '12 Marina Road',
  city: 'Lagos',
  country: 'NG',
};

type Json = Record<string, unknown>;

/**
 * Phase 6: each starter preset on each database (SQLite file, PGlite, plus a real PostgreSQL server
 * when CPT_TEST_POSTGRES_URL is set), booted with the real module packages resolved from this
 * app's dependencies, exactly as `cpt start` does, and driven over HTTP.
 */
describe.each(PRESET_NAMES)('%s preset', (preset: PresetName) => {
  const modules = PRESET_MODULES[preset];
  const content = modules.includes('content');
  const commerce = modules.includes('commerce');
  const bridge = modules.includes('bridge-2cms');

  describe.each(testDatabaseTargets())('on $name', (target) => {
    let t: TestCaptain;
    let token: string;
    let cleanupDb: () => Promise<void>;
    const call = async <T = Json>(
      method: string,
      path: string,
      body?: unknown,
      auth = true,
    ): Promise<{ status: number; body: T }> => {
      const response = await t.request(path, {
        method,
        ...(auth ? { token } : {}),
        ...(body === undefined ? {} : { json: body }),
      });
      const text = await response.text();
      return { status: response.status, body: (text ? JSON.parse(text) : undefined) as T };
    };

    beforeAll(async () => {
      const database = await target.create();
      cleanupDb = database.cleanup;
      t = await createTestCaptain(PRESETS[preset](ENV), {
        databaseUrl: database.url,
        moduleRoot: appRoot,
      });
      token = await t.superAdminToken();
    });
    afterAll(async () => {
      await t?.cleanup();
      await cleanupDb?.();
    });

    it('activates exactly the preset modules: routes, tables, permissions, manifest', async () => {
      expect(t.captain.modules).toEqual(modules);
      const health = await call<{
        status: string;
        database: { dialect: string };
        modules: string[];
      }>('GET', '/health', undefined, false);
      expect(health.body).toMatchObject({ status: 'ok', modules });
      expect(health.body.database.dialect).toBe(target.name === 'sqlite' ? 'sqlite' : 'postgres');

      const manifest = await call<{
        modules: Array<{ name: string }>;
        navigation: Array<{ id: string }>;
        slots: Record<string, Array<{ id: string }>>;
      }>('GET', '/admin/manifest');
      expect(manifest.body.modules.map((m) => m.name)).toEqual(modules);
      const nav = manifest.body.navigation.map((item) => item.id);
      expect(nav.includes('content.manager')).toBe(content);
      expect(nav.includes('commerce.orders')).toBe(commerce);
      expect(
        (manifest.body.slots['product.detail.tabs'] ?? [])
          .map((slot) => slot.id)
          .includes('bridge.story'),
      ).toBe(bridge);

      const openapi = await call<{ paths: Record<string, unknown> }>(
        'GET',
        '/openapi.json',
        undefined,
        false,
      );
      expect('/api/content/{type}' in openapi.body.paths).toBe(content);
      expect('/store/checkout' in openapi.body.paths).toBe(commerce);
      expect('/admin/bridge/products/{id}/story' in openapi.body.paths).toBe(bridge);

      const permissions = (
        await call<Array<{ key: string }>>('GET', '/admin/permissions')
      ).body.map((p) => p.key);
      expect(permissions.some((key) => key.startsWith('content.'))).toBe(content);
      expect(permissions.some((key) => key.startsWith('commerce.'))).toBe(commerce);

      // A disabled module's tables are never created (its migrations never run).
      const db = t.captain.ctx.db;
      const exists = (query: Promise<unknown>) =>
        query.then(
          () => true,
          () => false,
        );
      expect(
        await exists(
          db.current
            .select({ id: db.schema(contentSchema).types.id })
            .from(db.schema(contentSchema).types)
            .limit(1),
        ),
      ).toBe(content);
      expect(
        await exists(
          db.current
            .select({ id: db.schema(commerceSchema).products.id })
            .from(db.schema(commerceSchema).products)
            .limit(1),
        ),
      ).toBe(commerce);

      expect((await call('GET', '/api/content/_locales', undefined, false)).status).toBe(
        content ? 200 : 404,
      );
      expect((await call('GET', '/store/products', undefined, false)).status).toBe(
        commerce ? 200 : 404,
      );
    });

    it.runIf(content)('models, writes, localizes and publishes content', async () => {
      expect(
        (
          await call('POST', '/admin/content/components', {
            uid: 'blocks.quote',
            displayName: 'Quote',
            fields: [{ name: 'text', type: 'text', required: true }],
          })
        ).status,
      ).toBe(201);
      const type = await call('POST', '/admin/content/types', {
        apiId: 'post',
        pluralApiId: 'posts',
        displayName: 'Post',
        options: { draftAndPublish: true, localized: true },
        fields: [
          { name: 'title', type: 'text', required: true },
          { name: 'views', type: 'number', integer: true },
          { name: 'body', type: 'richtext' },
          { name: 'blocks', type: 'dynamiczone', components: ['blocks.quote'] },
        ],
      });
      expect(type.status).toBe(201);
      const created = await call<{ data: { id: string; status: string } }>(
        'POST',
        '/api/content/posts',
        {
          data: {
            title: 'Hello',
            views: 42,
            body: '<p>Hi <script>alert(1)</script></p>',
            blocks: [{ __component: 'blocks.quote', text: 'Indigo is patience.' }],
          },
        },
      );
      expect(created.status).toBe(201);
      const id = created.body.data.id;
      expect(
        (
          await call('PUT', `/api/content/posts/${id}?locale=fr`, {
            data: { title: 'Bonjour', views: 7 },
          })
        ).status,
      ).toBe(200);
      expect((await call('GET', '/api/content/posts', undefined, false)).body).toMatchObject({
        meta: { pagination: { total: 0 } },
      });

      expect((await call('POST', `/api/content/posts/${id}/publish`)).status).toBe(200);
      const published = await call<{
        data: Array<{ title: string; body: string; blocks: Array<{ text: string }> }>;
      }>('GET', '/api/content/posts?filter[views][gte]=10', undefined, false);
      expect(published.body.data).toHaveLength(1);
      expect(published.body.data[0]).toMatchObject({
        title: 'Hello',
        blocks: [{ text: 'Indigo is patience.' }],
      });
      expect(published.body.data[0]?.body).not.toContain('<script>');
      // The French version was never published.
      expect(
        (await call('GET', `/api/content/posts/${id}?locale=fr`, undefined, false)).status,
      ).toBe(404);
      expect(
        (
          await call<{ data: { title: string } }>(
            'GET',
            `/api/content/posts/${id}?locale=fr&status=draft`,
          )
        ).body.data.title,
      ).toBe('Bonjour');
    });

    it.runIf(commerce)('sells: catalogue, cart, checkout, capture and stock', async () => {
      const product = await call<{ id: string; handle: string; variants: Array<{ id: string }> }>(
        'POST',
        '/admin/commerce/products',
        {
          title: 'Indigo Scarf',
          status: 'published',
          variants: [
            {
              sku: 'SCARF-1',
              stockedQuantity: 5,
              prices: [
                { currency: 'NGN', amount: 1_500_000 },
                { currency: 'USD', amount: 2_000 },
              ],
            },
          ],
        },
      );
      expect(product.status).toBe(201);
      const variantId = product.body.variants[0]?.id;
      const shipping = await call<{ id: string }>('POST', '/admin/commerce/shipping-options', {
        name: 'Standard',
        prices: { NGN: 250_000, USD: 500 },
      });

      const cart = await call<{ id: string }>(
        'POST',
        '/store/carts',
        { currency: 'NGN', email: 'ada@example.com' },
        false,
      );
      await call(
        'POST',
        `/store/carts/${cart.body.id}/line-items`,
        { variantId, quantity: 2 },
        false,
      );
      const priced = await call<{ totals: { total: number } }>(
        'PATCH',
        `/store/carts/${cart.body.id}`,
        { shippingAddress: ADDRESS, shippingOptionId: shipping.body.id },
        false,
      );
      expect(priced.body.totals.total).toBe(3_250_000);

      const placed = await call<{ order: { id: string; status: string; paymentStatus: string } }>(
        'POST',
        '/store/checkout',
        { cartId: cart.body.id, provider: 'manual' },
        false,
      );
      expect(placed.status).toBe(201);
      expect(placed.body.order).toMatchObject({ status: 'confirmed', paymentStatus: 'authorized' });
      const captured = await call<{ paymentStatus: string }>(
        'POST',
        `/admin/commerce/orders/${placed.body.order.id}/capture`,
      );
      expect(captured.body.paymentStatus).toBe('captured');

      const stock = await call<{
        items: Array<{ sku: string; stockedQuantity: number; availableQuantity: number }>;
      }>('GET', '/admin/commerce/inventory?q=SCARF-1');
      expect(stock.body.items[0]).toMatchObject({ stockedQuantity: 3, availableQuantity: 3 });
      expect(
        (await call<{ items: unknown[] }>('GET', '/store/products?currency=USD', undefined, false))
          .body.items,
      ).toHaveLength(1);
    });

    it.runIf(bridge)('links products to stories and expands them in one request', async () => {
      const product = await call<{ id: string; handle: string }>(
        'POST',
        '/admin/commerce/products',
        {
          title: 'Kente Tee',
          status: 'published',
          variants: [
            { sku: 'TEE-1', stockedQuantity: 1, prices: [{ currency: 'NGN', amount: 1_000_000 }] },
          ],
        },
      );
      await t.captain.ctx.events.drain();
      const story = await call<{ data: { id: string } }>(
        'GET',
        `/admin/bridge/products/${product.body.id}/story`,
      );
      expect(story.body.data).not.toBeNull();
      await call('PUT', `/api/content/product-stories/${story.body.data.id}`, {
        data: { summary: 'Woven in Bonwire.' },
      });
      await call('POST', `/api/content/product-stories/${story.body.data.id}/publish`);
      const expanded = await call<{ expanded: { content: { summary: string } } }>(
        'GET',
        `/store/products/${product.body.handle}?expand=content`,
        undefined,
        false,
      );
      expect(expanded.body.expanded.content.summary).toBe('Woven in Bonwire.');

      const fieldTypes = await call<Array<{ type: string }>>('GET', '/admin/content/field-types');
      expect(fieldTypes.body.map((f) => f.type)).toContain('product-picker');

      expect((await call('DELETE', `/admin/commerce/products/${product.body.id}`)).status).toBe(
        204,
      );
      await t.captain.ctx.events.drain();
      expect(
        (await call('GET', `/api/content/product-stories/${story.body.data.id}?status=draft`))
          .status,
      ).toBe(404);
    });

    it('seeds the demo idempotently', async () => {
      const first = await seedDemo(t.captain);
      expect(first).toMatchObject({
        content: content ? 'seeded' : 'inactive',
        commerce: commerce ? 'seeded' : 'inactive',
        stories: bridge ? 2 : 0,
      });
      expect(await seedDemo(t.captain)).toMatchObject({
        content: content ? 'skipped' : 'inactive',
        commerce: commerce ? 'skipped' : 'inactive',
      });
      if (content) {
        const articles = await call<{ data: Array<{ title: string }> }>(
          'GET',
          '/api/content/articles',
          undefined,
          false,
        );
        expect(articles.body.data.map((a) => a.title).sort()).toEqual([
          'Caring for hand-dyed fabric',
          'The craft of adire',
        ]);
        expect(
          (
            await call<{ data: { headline: string } }>(
              'GET',
              '/api/content/home-page',
              undefined,
              false,
            )
          ).body.data.headline,
        ).toContain('Captain');
      }
      if (commerce) {
        const store = await call<{ items: Array<{ handle: string }> }>(
          'GET',
          '/store/products?q=adire',
          undefined,
          false,
        );
        expect(store.body.items.map((p) => p.handle)).toContain('adire-indigo-scarf');
      }
      if (bridge) {
        const expanded = await call<{ items: Array<{ expanded: { content: unknown } }> }>(
          'GET',
          '/store/products?expand=content&pageSize=50',
          undefined,
          false,
        );
        expect(expanded.body.items.filter((p) => p.expanded.content !== null)).toHaveLength(2);
      }
    }, 120_000); // uploads and optimizes the demo images (several WebP renditions each)
  });
});
