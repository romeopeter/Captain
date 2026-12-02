import bridgeModule from '@cpt/bridge-2cms';
import commerceModule, { type CommerceServices } from '@cpt/commerce';
import contentModule, { type ContentSchemaService } from '@cpt/content';
import type { CptModule } from '@cpt/core';
import { createTestCaptain, type TestCaptain } from '@cpt/core/testing';
import { manualPayments } from '@cpt/payment-manual';
import { type ClientOptions, createClient } from '../src/index.js';
import type { ContentTypes } from './fixtures/content-types.generated.js';

export const ADMIN = { email: 'admin@example.com', password: 'correct horse battery staple' };

export const ADDRESS = {
  firstName: 'Ada',
  lastName: 'Obi',
  line1: '12 Marina Road',
  city: 'Lagos',
  country: 'NG',
};

export interface Stack {
  t: TestCaptain;
  productId: string;
  productHandle: string;
  variantId: string;
  shippingId: string;
  /** A client whose requests go to the in-process server (no network, no port). */
  client(options?: Partial<ClientOptions>): ReturnType<typeof createClient<ContentTypes>>;
  cleanup(): Promise<void>;
}

/** Content + commerce + bridge + manual payments, with the schema the golden types come from. */
export async function bootStack(): Promise<Stack> {
  const t = await createTestCaptain(
    {
      modules: {
        content: { defaultLocale: 'en', locales: ['en', 'fr'] },
        commerce: { currencies: ['NGN', 'USD'], defaultCurrency: 'NGN', sweepIntervalSeconds: 0 },
      },
      plugins: [manualPayments()],
    },
    {
      moduleSources: {
        content: contentModule as unknown as CptModule,
        commerce: commerceModule as unknown as CptModule,
        'bridge-2cms': bridgeModule as unknown as CptModule,
      },
    },
  );
  await t.superAdminToken();
  await seedSchema(t.captain.ctx.services.resolve('content.schema'));

  const services = t.captain.ctx.services;
  const catalog: CommerceServices['catalog'] = services.resolve('commerce.catalog');
  const product = await catalog.create({
    title: 'Adire Scarf',
    status: 'published',
    variants: [
      {
        sku: 'SCARF-1',
        stockedQuantity: 4,
        prices: [
          { currency: 'NGN', amount: 1_200_000 },
          { currency: 'USD', amount: 1_500 },
        ],
      },
    ],
  });
  const shipping = await services.resolve('commerce.shipping').create({
    name: 'Standard delivery',
    prices: { NGN: 250_000, USD: 500 },
  });
  await t.captain.ctx.events.drain();

  return {
    t,
    productId: product.id,
    productHandle: product.handle,
    variantId: product.variants[0]?.id as string,
    shippingId: shipping.id,
    client: (options = {}) =>
      createClient<ContentTypes>({
        baseUrl: 'http://captain.test',
        fetch: (input, init) => Promise.resolve(t.captain.app.request(input, init)),
        ...options,
      }),
    cleanup: () => t.cleanup(),
  };
}

async function seedSchema(schema: ContentSchemaService): Promise<void> {
  await schema.createComponent({
    uid: 'shared.seo',
    displayName: 'SEO',
    fields: [
      { name: 'metaTitle', type: 'text', maxLength: 70 },
      { name: 'image', type: 'media', allowedTypes: ['image'] },
    ],
  });
  await schema.createComponent({
    uid: 'blocks.hero',
    displayName: 'Hero',
    fields: [
      { name: 'heading', type: 'text', required: true },
      { name: 'seo', type: 'component', component: 'shared.seo' },
    ],
  });
  await schema.createType({
    apiId: 'author',
    pluralApiId: 'authors',
    displayName: 'Author',
    options: { draftAndPublish: false },
    fields: [
      { name: 'name', type: 'text', required: true, unique: true, maxLength: 100 },
      { name: 'bio', type: 'richtext', format: 'json' },
    ],
  });
  await schema.createType({
    apiId: 'article',
    pluralApiId: 'articles',
    displayName: 'Article',
    options: { draftAndPublish: true, localized: true },
    fields: [
      { name: 'title', type: 'text', required: true, maxLength: 200 },
      { name: 'slug', type: 'text', format: 'slug', unique: true, maxLength: 100 },
      { name: 'views', type: 'number', integer: true, min: 0 },
      { name: 'featured', type: 'boolean', default: false },
      { name: 'publishDate', type: 'date', mode: 'date' },
      { name: 'category', type: 'enumeration', values: ['news', 'guide'] },
      { name: 'body', type: 'richtext' },
      { name: 'author', type: 'relation', target: 'author' },
      { name: 'tags', type: 'json' },
      { name: 'seo', type: 'component', component: 'shared.seo' },
      { name: 'blocks', type: 'dynamiczone', components: ['blocks.hero'] },
      { name: 'products', type: 'product-picker', multiple: true, max: 4 },
    ],
  });
  await schema.createType({
    apiId: 'home-page',
    displayName: 'Home page',
    kind: 'single',
    options: { draftAndPublish: false },
    fields: [{ name: 'headline', type: 'text', required: true }],
  });
  await schema.createType({
    apiId: 'memo',
    pluralApiId: 'memos',
    displayName: 'Internal memo',
    options: { draftAndPublish: false, public: false },
    fields: [{ name: 'subject', type: 'text' }],
  });
}
