import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ContentEntry, CptApiError, isCptApiError, type StoreProduct } from '../src/index.js';
import type { ProductStory } from './fixtures/content-types.generated.js';
import { ADDRESS, ADMIN, bootStack, type Stack } from './helpers.js';

async function failure(promise: Promise<unknown>): Promise<CptApiError> {
  try {
    await promise;
  } catch (error) {
    if (isCptApiError(error)) return error;
    throw error;
  }
  throw new Error('Expected the request to fail.');
}

describe('@cpt/sdk against a live Captain (content + commerce + bridge)', () => {
  let stack: Stack;

  beforeAll(async () => {
    stack = await bootStack();
  });
  afterAll(() => stack.cleanup());

  it('runs a storefront purchase', async () => {
    const shop = stack.client();
    const page = await shop.store.products.list({ currency: 'NGN', q: 'adire' });
    expect(page).toMatchObject({ total: 1, page: 1 });
    const product = page.items[0];
    expect(product?.variants[0]).toMatchObject({
      id: stack.variantId,
      price: { currency: 'NGN', amount: 1_200_000 },
      inStock: true,
    });
    expect(
      (await shop.store.products.get(stack.productHandle, { currency: 'USD' })).priceRange,
    ).toEqual({ min: 1_500, max: 1_500, currency: 'USD' });

    let cart = await shop.store.carts.create({ currency: 'NGN' });
    cart = await shop.store.carts.addItem(cart.id, stack.variantId, 2);
    expect(cart.totals.subtotal).toBe(2_400_000);
    const line = cart.items[0]?.id as string;
    cart = await shop.store.carts.updateItem(cart.id, line, 1);
    expect(cart.itemCount).toBe(1);

    expect(await shop.store.carts.shippingOptions(cart.id)).toEqual([
      { id: stack.shippingId, name: 'Standard delivery', amount: 250_000, currency: 'NGN' },
    ]);
    cart = await shop.store.carts.update(cart.id, {
      email: 'ada@example.com',
      shippingAddress: ADDRESS,
      shippingOptionId: stack.shippingId,
    });
    expect(cart.totals.total).toBe(1_450_000);
    expect(
      (await shop.store.carts.paymentProviders(cart.id)).map((provider) => provider.id),
    ).toEqual(['manual']);

    const coupon = await failure(shop.store.carts.applyDiscount(cart.id, 'NOPE'));
    expect(coupon).toMatchObject({
      status: 400,
      code: 'validation_failed',
      message: 'This discount code does not exist.',
    });
    expect(coupon.fieldErrors()).toEqual({ discount: 'This discount code does not exist.' });

    const placed = await shop.store.checkout({ cartId: cart.id, provider: 'manual' });
    expect(placed.order).toMatchObject({
      status: 'confirmed',
      paymentStatus: 'authorized',
      email: 'ada@example.com',
    });
    expect(placed.payment).toMatchObject({
      provider: 'manual',
      status: 'authorized',
      amount: 1_450_000,
    });

    const order = await shop.store.orders.get(placed.order.id, placed.accessToken);
    expect(order.items).toHaveLength(1);
    expect((await failure(shop.store.orders.get(placed.order.id, 'wrong-token'))).status).toBe(404);

    const again = await failure(shop.store.checkout({ cartId: cart.id, provider: 'manual' }));
    expect(again).toBeInstanceOf(CptApiError);
    expect(again.status).toBe(409);
  });

  it('manages typed content and reads it publicly', async () => {
    const admin = stack.client();
    const session = await admin.auth.login(ADMIN.email, ADMIN.password);
    expect(session.user.email).toBe(ADMIN.email);

    const author = await admin.content.create('authors', { name: 'Chinua' });
    const draft = await admin.content.create('articles', {
      title: 'Indigo dyeing',
      slug: 'indigo-dyeing',
      views: 42,
      category: 'guide',
      author: author.id,
      blocks: [{ __component: 'blocks.hero', heading: 'Deep blue' }],
      products: [stack.productId],
    });
    expect(draft).toMatchObject({
      status: 'draft',
      publicationState: 'draft',
      locale: 'en',
      views: 42,
    });
    await admin.content.create('articles', {
      title: 'Market day',
      slug: 'market-day',
      views: 3,
      category: 'news',
    });
    await admin.content.update(
      'articles',
      draft.id,
      { title: 'Teinture indigo' },
      { locale: 'fr' },
    );
    expect(
      (await admin.content.localizations('articles', draft.id)).map((l) => l.locale).sort(),
    ).toEqual(['en', 'fr']);
    await admin.content.publish('articles', draft.id);

    const visitor = stack.client();
    const published = await visitor.content.list('articles', {
      filter: { views: { gte: 10 }, category: 'guide' },
      sort: [['title', 'asc']],
      populate: ['author', 'products'],
      params: { currency: 'USD' },
    });
    expect(published.meta.pagination.total).toBe(1);
    const article = published.data[0];
    expect(article?.title).toBe('Indigo dyeing');
    expect(article?.author).toMatchObject({ id: author.id, name: 'Chinua' });
    expect(article?.products).toMatchObject([
      { id: stack.productId, priceRange: { currency: 'USD' } },
    ]);
    expect(article?.blocks?.[0]).toMatchObject({
      __component: 'blocks.hero',
      heading: 'Deep blue',
      __id: expect.any(String),
    });

    // Drafts need a token; the French localization was never published.
    expect((await failure(visitor.content.list('articles', { status: 'draft' }))).status).toBe(401);
    expect(
      (await failure(visitor.content.get('articles', draft.id, { locale: 'fr' }))).status,
    ).toBe(404);
    expect(
      (await admin.content.get('articles', draft.id, { locale: 'fr', status: 'draft' })).title,
    ).toBe('Teinture indigo');

    await admin.content.saveSingle('home-page', { headline: 'Welcome' });
    expect((await visitor.content.single('home-page')).headline).toBe('Welcome');
    expect(await visitor.content.locales()).toEqual({ defaultLocale: 'en', locales: ['en', 'fr'] });

    await admin.content.delete('articles', draft.id);
    const gone = await failure(admin.content.get('articles', draft.id, { status: 'draft' }));
    expect(gone).toMatchObject({ status: 404, code: 'not_found' });
  });

  it('surfaces validation problems with field paths', async () => {
    const admin = stack.client({ token: () => stack.t.superAdminToken() });
    const error = await failure(
      admin.content.create('articles', { title: 'x'.repeat(201), category: 'opinion' as 'news' }),
    );
    expect(error).toMatchObject({ status: 400, code: 'validation_failed' });
    expect(Object.keys(error.fieldErrors()).sort()).toEqual(['category', 'title']);
    const unknownProduct = await failure(
      admin.content.create('articles', {
        title: 'Ghost',
        products: ['prod_00000000000000000000000000'],
      }),
    );
    expect(unknownProduct.issues.map((issue) => issue.path)).toEqual(['products']);
  });

  it('expands storefront products with their product story', async () => {
    const editor = stack.client({ token: () => stack.t.superAdminToken() });
    const stories = await editor.content.list('product-stories', {
      status: 'draft',
      filter: { headline: 'Adire Scarf' },
    });
    const story = stories.data[0] as ContentEntry<ProductStory>;
    await editor.content.update('product-stories', story.id, { summary: 'Hand-dyed in Abeokuta.' });
    await editor.content.publish('product-stories', story.id);

    const shop = stack.client();
    const product: StoreProduct<{ content: ContentEntry<ProductStory> | null }> =
      await shop.store.products.get(stack.productHandle, {
        expand: ['content'],
      });
    expect(product.expanded?.content).toMatchObject({
      id: story.id,
      headline: 'Adire Scarf',
      summary: 'Hand-dyed in Abeokuta.',
    });
    const unknown = await failure(shop.store.products.list({ expand: ['nope'] }));
    expect(unknown.issues.map((issue) => issue.path)).toEqual(['expand']);
  });
});

describe('HttpClient edge cases', () => {
  it('serializes queries, keeps base paths and reports non-JSON errors', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const { createClient } = await import('../src/index.js');
    const cpt = createClient({
      baseUrl: 'https://api.example.com/captain/',
      headers: { 'x-tenant': 'demo' },
      fetch: async (url, init) => {
        calls.push({ url, init });
        return new Response('<html>Bad gateway</html>', { status: 502 });
      },
    });
    const error = await failure(
      cpt.store.products.list({ currency: 'NGN', expand: ['content', 'reviews'], q: undefined }),
    );
    expect(error).toMatchObject({
      status: 502,
      code: 'http_502',
      message: 'Request failed with status 502.',
    });
    expect(calls[0]?.url).toBe(
      'https://api.example.com/captain/store/products?currency=NGN&expand=content%2Creviews',
    );
    expect(new Headers(calls[0]?.init.headers).get('x-tenant')).toBe('demo');
  });

  it('serializes typed filters', async () => {
    const { serializeFilter } = await import('../src/index.js');
    expect(
      serializeFilter({
        views: { gte: 10, in: [1, 2] },
        slug: 'a',
        title: undefined,
        publishedAt: { notNull: true },
      }),
    ).toEqual({
      'filter[views][gte]': '10',
      'filter[views][in]': '1,2',
      'filter[slug]': 'a',
      'filter[publishedAt][notNull]': 'true',
    });
  });
});
