import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADDRESS, bootCommerce, type CommerceHarness, WEBHOOK_SECRET } from './helpers.js';

type Json = Record<string, unknown>;

async function json<T = Json>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

describe('commerce HTTP API', () => {
  let h: CommerceHarness;

  beforeAll(async () => {
    h = await bootCommerce({ mode: 'redirect' });
  });
  afterAll(() => h.t.cleanup());

  it('runs a storefront purchase end to end over HTTP', async () => {
    const products = await json<{
      items: Array<{ handle: string; variants: Array<{ id: string; sku: string }> }>;
    }>(await h.t.request('/store/products?currency=NGN'));
    const tee = products.items.find((p) => p.handle === 'classic-tee');
    const small = tee?.variants.find((v) => v.sku === 'TEE-S');
    expect(small).toBeDefined();

    const cart = await json<{ id: string; currency: string }>(
      await h.t.request('/store/carts', { method: 'POST', json: { currency: 'NGN' } }),
    );
    expect(cart.currency).toBe('NGN');
    await h.t.request(`/store/carts/${cart.id}/line-items`, {
      method: 'POST',
      json: { variantId: small?.id, quantity: 2 },
    });
    const options = await json<Array<{ id: string; amount: number }>>(
      await h.t.request(`/store/carts/${cart.id}/shipping-options`),
    );
    expect(options).toEqual([
      { id: h.fixtures.shippingId, name: 'Standard delivery', amount: 250_000, currency: 'NGN' },
    ]);
    const updated = await json<{ totals: { total: number } }>(
      await h.t.request(`/store/carts/${cart.id}`, {
        method: 'PATCH',
        json: {
          email: 'buyer@example.com',
          shippingAddress: ADDRESS,
          shippingOptionId: h.fixtures.shippingId,
        },
      }),
    );
    expect(updated.totals.total).toBe(3_250_000);
    expect(await json(await h.t.request(`/store/carts/${cart.id}/payment-providers`))).toEqual([
      { id: 'fake-pay', name: 'Fake gateway' },
    ]);

    const checkout = await h.t.request('/store/checkout', {
      method: 'POST',
      json: { cartId: cart.id, provider: 'fake-pay', callbackUrl: 'https://shop.example/thanks' },
    });
    expect(checkout.status).toBe(201);
    const placed = await json<{
      order: { id: string; status: string };
      payment: { reference: string; redirectUrl: string };
      accessToken: string;
    }>(checkout);
    expect(placed.order.status).toBe('pending');
    expect(h.gateway.initiated.at(-1)?.callbackUrl).toBe('https://shop.example/thanks');

    const unsigned = await h.t.request('/store/payment-providers/fake-pay/webhook', {
      method: 'POST',
      json: { reference: placed.payment.reference, status: 'captured' },
    });
    expect(unsigned.status).toBe(401);
    const signed = await h.t.request('/store/payment-providers/fake-pay/webhook', {
      method: 'POST',
      headers: { 'x-fake-signature': WEBHOOK_SECRET, 'content-type': 'application/json' },
      body: JSON.stringify({
        reference: placed.payment.reference,
        status: 'captured',
        amount: 3_250_000,
        currency: 'NGN',
      }),
    });
    expect(await json(signed)).toEqual({ received: true, handled: true });

    const anonymous = await h.t.request(`/store/orders/${placed.order.id}`);
    expect(anonymous.status).toBe(404);
    const order = await json<{ status: string; paymentStatus: string }>(
      await h.t.request(`/store/orders/${placed.order.id}`, {
        headers: { 'x-order-token': placed.accessToken },
      }),
    );
    expect(order).toMatchObject({ status: 'confirmed', paymentStatus: 'captured' });
  });

  it('lets shoppers re-verify after returning from the payment page', async () => {
    const cart = await json<{ id: string }>(
      await h.t.request('/store/carts', { method: 'POST', json: { email: 'x@example.com' } }),
    );
    await h.t.request(`/store/carts/${cart.id}/line-items`, {
      method: 'POST',
      json: { variantId: h.fixtures.ebook },
    });
    const placed = await json<{
      order: { id: string; totals: { total: number } };
      accessToken: string;
    }>(
      await h.t.request('/store/checkout', {
        method: 'POST',
        json: { cartId: cart.id, provider: 'fake-pay' },
      }),
    );
    h.gateway.verifyResult = {
      status: 'captured',
      amount: placed.order.totals.total,
      currency: 'NGN',
    };
    const verified = await json<{ status: string }>(
      await h.t.request(`/store/orders/${placed.order.id}/payment/verify`, {
        method: 'POST',
        headers: { 'x-order-token': placed.accessToken },
      }),
    );
    expect(verified.status).toBe('confirmed');
    h.gateway.verifyResult = { status: 'requires_action' };
  });

  it('reports cart and checkout problems as problem documents', async () => {
    const cart = await json<{ id: string }>(
      await h.t.request('/store/carts', { method: 'POST', json: {} }),
    );
    const stock = await h.t.request(`/store/carts/${cart.id}/line-items`, {
      method: 'POST',
      json: { variantId: h.fixtures.teeMedium, quantity: 50 },
    });
    expect(stock.status).toBe(409);
    expect(await json(stock)).toMatchObject({ code: 'insufficient_stock' });
    const currency = await h.t.request('/store/carts', {
      method: 'POST',
      json: { currency: 'JPY' },
    });
    expect(currency.status).toBe(400);
    expect((await h.t.request('/store/carts/cart_missing')).status).toBe(404);
  });

  it('protects the admin API with commerce permissions', async () => {
    const { auth } = h.t.captain.ctx;
    const role = await auth.createRole({
      name: 'catalog-editor',
      permissions: ['commerce.products.*'],
    });
    await auth.createUser({
      email: 'catalog@example.com',
      password: 'catalog password!',
      roleId: role.id,
    });
    const token = (await auth.login('catalog@example.com', 'catalog password!')).token.token;

    expect((await h.t.request('/admin/commerce/products', { token })).status).toBe(200);
    expect((await h.t.request('/admin/commerce/orders', { token })).status).toBe(403);
    expect((await h.t.request('/admin/commerce/products')).status).toBe(401);

    const created = await h.t.request('/admin/commerce/products', {
      method: 'POST',
      token,
      json: {
        title: 'Admin Hoodie',
        variants: [{ sku: 'HOODIE', prices: [{ currency: 'GBP', amount: 4500 }] }],
      },
    });
    expect(created.status).toBe(201);
    const product = await json<{ id: string; status: string; variants: Array<{ id: string }> }>(
      created,
    );
    expect(product.status).toBe('draft');

    const adjusted = await h.t.request(`/admin/commerce/inventory/${product.variants[0]?.id}`, {
      method: 'POST',
      token: h.token,
      json: { stockedQuantity: 7 },
    });
    expect(await json(adjusted)).toMatchObject({ stockedQuantity: 7, availableQuantity: 7 });

    const orders = await json<{ items: Array<{ id: string }>; total: number }>(
      await h.t.request('/admin/commerce/orders?status=confirmed', { token: h.token }),
    );
    expect(orders.total).toBeGreaterThanOrEqual(1);
    const providers = await json<{
      payment: Array<{ id: string }>;
      fulfillment: Array<{ id: string }>;
    }>(await h.t.request('/admin/commerce/providers', { token: h.token }));
    expect(providers.payment.map((p) => p.id)).toEqual(['fake-pay']);
    expect(providers.fulfillment.map((p) => p.id)).toEqual(['manual']);
  });

  it('reads optional action bodies and rejects malformed ones', async () => {
    h.gateway.mode = 'authorize';
    const cart = await json<{ id: string }>(
      await h.t.request('/store/carts', { method: 'POST', json: { email: 'a@example.com' } }),
    );
    await h.t.request(`/store/carts/${cart.id}/line-items`, {
      method: 'POST',
      json: { variantId: h.fixtures.ebook },
    });
    const placed = await json<{ order: { id: string } }>(
      await h.t.request('/store/checkout', {
        method: 'POST',
        json: { cartId: cart.id, provider: 'fake-pay' },
      }),
    );
    const action = (path: string, body: string) =>
      h.t.request(`/admin/commerce/orders/${placed.order.id}/${path}`, {
        method: 'POST',
        token: h.token,
        headers: { 'content-type': 'application/json' },
        body,
      });
    expect((await action('fulfillments', '{not json')).status).toBe(400);
    expect(
      (await action('fulfillments', JSON.stringify({ trackingUrl: 'not a url' }))).status,
    ).toBe(400);
    const captured = await action('capture', '');
    expect(captured.status).toBe(200);
    expect((await json<{ paymentStatus: string }>(captured)).paymentStatus).toBe('captured');
    const fulfilled = await action('fulfillments', JSON.stringify({ trackingNumber: 'TRK-9' }));
    expect(
      (await json<{ fulfillments: Array<{ trackingNumber: string }> }>(fulfilled)).fulfillments[0]
        ?.trackingNumber,
    ).toBe('TRK-9');
    const withoutBody = await h.t.request(`/admin/commerce/orders/${placed.order.id}/ship`, {
      method: 'POST',
      token: h.token,
    });
    expect((await json<{ status: string }>(withoutBody)).status).toBe('completed');
    h.gateway.mode = 'redirect';
  });

  it('publishes the store and admin routes in OpenAPI and the admin manifest', async () => {
    const doc = await json<{ paths: Record<string, unknown> }>(await h.t.request('/openapi.json'));
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/store/products',
        '/store/carts/{id}',
        '/store/checkout',
        '/admin/commerce/orders/{id}/cancel',
      ]),
    );
    const manifest = await json<{
      navigation: Array<{ id: string }>;
      slots: Record<string, Array<{ id: string }>>;
    }>(await h.t.request('/admin/manifest', { token: h.token }));
    expect(manifest.navigation.map((n) => n.id)).toEqual(
      expect.arrayContaining(['commerce.orders', 'commerce.products']),
    );
    expect(manifest.slots['product.detail.tabs']?.map((s) => s.id)).toEqual([
      'commerce.variants',
      'commerce.inventory',
    ]);
  });
});
