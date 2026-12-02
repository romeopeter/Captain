import bridgeModule from '@cpt/bridge-2cms';
import commerceModule from '@cpt/commerce';
import contentModule from '@cpt/content';
import type { CptConfig, CptModule } from '@cpt/core';
import { createTestCaptain, type TestCaptain } from '@cpt/core/testing';
import { manualPayments } from '@cpt/payment-manual';
import type { TestProject } from 'vitest/node';
import type { Mode, Seed } from './shared';

const sources = {
  content: contentModule as unknown as CptModule,
  commerce: commerceModule as unknown as CptModule,
  'bridge-2cms': bridgeModule as unknown as CptModule,
};

const content = { defaultLocale: 'en', locales: ['en', 'fr'] };
const commerce = { currencies: ['NGN', 'USD'], defaultCurrency: 'NGN', sweepIntervalSeconds: 0 };
const CONFIGS: Record<Mode, CptConfig> = {
  cms: { modules: { content } },
  commerce: { modules: { commerce }, plugins: [manualPayments()] },
  full: { modules: { content, commerce }, plugins: [manualPayments()] },
  fresh: { modules: { content } },
};

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  return (await response.json()) as T;
}

/** Real servers, one per module mode, each with its own SQLite database. */
export default async function setup(project: TestProject) {
  const running: TestCaptain[] = [];
  const urls = {} as Record<Mode, string>;
  const seed: Seed = {
    productId: '',
    productTitle: 'Adire Scarf',
    orderId: '',
    orderNumber: 0,
    articleId: '',
    storyProductId: '',
  };

  for (const mode of Object.keys(CONFIGS) as Mode[]) {
    const t = await createTestCaptain(CONFIGS[mode], { moduleSources: sources });
    running.push(t);
    urls[mode] = (await t.captain.listen({ port: 0, host: '127.0.0.1' })).url;
    if (mode === 'fresh') continue;
    const token = await t.superAdminToken();
    const call = <T>(method: string, path: string, body?: unknown) =>
      t
        .request(path, { method, token, ...(body === undefined ? {} : { json: body }) })
        .then((r) => json<T>(r));

    if (mode === 'cms' || mode === 'full') {
      await call('POST', '/admin/content/components', {
        uid: 'blocks.hero',
        displayName: 'Hero',
        fields: [
          { name: 'heading', type: 'text', required: true },
          { name: 'subheading', type: 'text' },
        ],
      });
      await call('POST', '/admin/content/types', {
        apiId: 'article',
        pluralApiId: 'articles',
        displayName: 'Article',
        options: { draftAndPublish: true, localized: true },
        fields: [
          { name: 'title', type: 'text', required: true },
          { name: 'body', type: 'richtext' },
          { name: 'category', type: 'enumeration', values: ['news', 'guide'] },
          { name: 'blocks', type: 'dynamiczone', components: ['blocks.hero'] },
          ...(mode === 'full'
            ? [{ name: 'products', type: 'product-picker', multiple: true }]
            : []),
        ],
      });
      const article = await call<{ data: { id: string } }>('POST', '/api/content/articles', {
        data: { title: 'Indigo dyeing basics', category: 'guide' },
      });
      if (mode === 'cms') seed.articleId = article.data.id;
    }

    if (mode === 'commerce' || mode === 'full') {
      const product = await call<{ id: string; variants: Array<{ id: string }> }>(
        'POST',
        '/admin/commerce/products',
        {
          title: seed.productTitle,
          status: 'published',
          variants: [
            {
              sku: 'SCARF-1',
              stockedQuantity: 8,
              prices: [
                { currency: 'NGN', amount: 1_200_000 },
                { currency: 'USD', amount: 1_500 },
              ],
            },
          ],
        },
      );
      await t.captain.ctx.events.drain();
      if (mode === 'full') {
        seed.storyProductId = product.id;
        continue;
      }
      seed.productId = product.id;
      await call('POST', '/admin/commerce/shipping-options', {
        name: 'Standard delivery',
        prices: { NGN: 250_000, USD: 500 },
      });
      const cart = await json<{ id: string }>(
        await t.request('/store/carts', {
          method: 'POST',
          json: { currency: 'NGN', email: 'ada@example.com' },
        }),
      );
      await t.request(`/store/carts/${cart.id}/line-items`, {
        method: 'POST',
        json: { variantId: product.variants[0]?.id, quantity: 2 },
      });
      const placed = await json<{ order: { id: string; displayId: number } }>(
        await t.request('/store/checkout', {
          method: 'POST',
          json: {
            cartId: cart.id,
            provider: 'manual',
            shippingAddress: {
              firstName: 'Ada',
              lastName: 'Obi',
              line1: '12 Marina',
              city: 'Lagos',
              country: 'NG',
            },
          },
        }),
      );
      seed.orderId = placed.order.id;
      seed.orderNumber = placed.order.displayId;
    }
  }

  project.provide('servers', urls);
  project.provide('seed', seed);
  return async () => {
    for (const t of running) await t.cleanup();
  };
}
