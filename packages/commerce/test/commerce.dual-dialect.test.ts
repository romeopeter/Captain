import { CptError, ValidationError } from '@cpt/core';
import { testDatabaseTargets } from '@cpt/core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ADDRESS,
  bootCommerce,
  type CommerceHarness,
  filledCart,
  WEBHOOK_SECRET,
} from './helpers.js';

async function failure(promise: Promise<unknown>): Promise<CptError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof CptError) return error;
    throw error;
  }
  throw new Error('expected the promise to reject');
}

describe.each(testDatabaseTargets())('commerce on $name', (target) => {
  let h: CommerceHarness;
  let cleanupDb: () => Promise<void>;

  beforeAll(async () => {
    const database = await target.create();
    cleanupDb = database.cleanup;
    h = await bootCommerce({ databaseUrl: database.url });
  });

  afterAll(async () => {
    await h.t.cleanup();
    await cleanupDb();
  });

  const stock = async (variantId: string) => {
    const level = await h.s.inventory.get(variantId);
    return { stocked: level.stockedQuantity, reserved: level.reservedQuantity };
  };

  describe('catalog', () => {
    it('validates options, currencies and uniqueness', async () => {
      const badOption = await failure(
        h.s.catalog.create({
          title: 'Cap',
          options: [{ name: 'Color', values: ['Red'] }],
          variants: [
            { sku: 'CAP-1', options: { Color: 'Blue' } },
            { sku: 'CAP-2', options: {} },
          ],
        }),
      );
      expect(badOption.issues?.map((i) => i.message)).toEqual([
        '"Blue" is not a value of "Color".',
        'Missing a value for option "Color".',
      ]);
      const badCurrency = await failure(
        h.s.catalog.create({
          title: 'Mug',
          variants: [{ sku: 'MUG', prices: [{ currency: 'EUR', amount: 1 }] }],
        }),
      );
      expect(badCurrency.issues?.[0]?.path).toBe('variants.0.prices.0.currency');
      expect(
        (await failure(h.s.catalog.create({ title: 'Classic Tee', variants: [{ sku: 'X-1' }] })))
          .status,
      ).toBe(409);
      expect(
        (await failure(h.s.catalog.create({ title: 'Other', variants: [{ sku: 'TEE-S' }] })))
          .status,
      ).toBe(409);
    });

    it('serves storefront prices per currency, with stock flags', async () => {
      const ngn = await h.s.catalog.getStore('classic-tee', { currency: 'NGN' });
      expect(ngn.priceRange).toEqual({ min: 1_500_000, max: 1_600_000, currency: 'NGN' });
      const usd = await h.s.catalog.getStore(h.fixtures.teeId, { currency: 'usd' });
      expect(usd.variants.map((v) => v.price?.amount ?? null)).toEqual([2_000, null]);
      expect(usd.variants.every((v) => v.inStock)).toBe(true);
      await expect(h.s.catalog.getStore('classic-tee', { currency: 'EUR' })).rejects.toBeInstanceOf(
        ValidationError,
      );

      const draft = await h.s.catalog.create({ title: 'Hidden', variants: [{ sku: 'HIDDEN' }] });
      await expect(h.s.catalog.getStore(draft.handle, { currency: 'NGN' })).rejects.toThrow(
        'Product not found.',
      );
      const page = await h.s.catalog.listStore({ currency: 'NGN', page: 1, pageSize: 50 });
      expect(page.items.map((p) => p.handle)).not.toContain('hidden');
    });
  });

  describe('carts', () => {
    it('prices carts live with shipping and discounts', async () => {
      await h.s.discounts.create({ code: 'save10', type: 'percentage', value: 10 });
      await h.s.discounts.create({
        code: 'FIVEDOLLARS',
        type: 'fixed',
        value: 500,
        currency: 'USD',
      });
      const cartId = await filledCart(h, [
        [h.fixtures.teeSmall, 1],
        [h.fixtures.teeSmall, 1],
        [h.fixtures.ebook, 1],
      ]);
      let cart = await h.s.carts.update(cartId, {
        shippingOptionId: h.fixtures.shippingId,
        shippingAddress: ADDRESS,
      });
      expect(cart.items.map((i) => [i.sku, i.quantity])).toEqual([
        ['TEE-S', 2],
        ['EBOOK', 1],
      ]);
      cart = await h.s.carts.applyDiscount(cartId, 'save10');
      expect(cart.totals).toEqual({
        subtotal: 3_500_000,
        discountTotal: 350_000,
        shippingTotal: 250_000,
        taxTotal: 0,
        total: 3_400_000,
      });
      const wrongCurrency = await failure(h.s.carts.applyDiscount(cartId, 'fivedollars'));
      expect(wrongCurrency.issues?.[0]).toEqual({
        path: 'discount',
        message: 'This discount code only applies to USD carts.',
      });

      cart = await h.s.carts.updateItem(cartId, cart.items[1]?.id as string, 0);
      expect(cart.items).toHaveLength(1);
      expect((await failure(h.s.carts.addItem(cartId, h.fixtures.teeMedium, 4))).code).toBe(
        'insufficient_stock',
      );
      const usdCart = await h.s.carts.create({ currency: 'USD' });
      expect((await failure(h.s.carts.addItem(usdCart.id, h.fixtures.teeMedium, 1))).status).toBe(
        400,
      );
    });
  });

  describe('checkout', () => {
    it('places an order, commits stock and closes the cart', async () => {
      h.gateway.mode = 'authorize';
      const before = await stock(h.fixtures.teeSmall);
      const cartId = await filledCart(h, [[h.fixtures.teeSmall, 2]]);
      const { order, payment, accessToken } = await h.s.checkout.checkout({
        cartId,
        provider: 'fake-pay',
        shippingAddress: ADDRESS,
      });

      expect(order).toMatchObject({
        status: 'confirmed',
        paymentStatus: 'authorized',
        currency: 'NGN',
        email: 'shopper@example.com',
      });
      expect(order.totals.total).toBe(3_000_000);
      expect(order.items[0]).toMatchObject({ sku: 'TEE-S', quantity: 2, unitPrice: 1_500_000 });
      expect(order.shippingAddress?.country).toBe('NG');
      expect(payment?.status).toBe('authorized');
      expect(await stock(h.fixtures.teeSmall)).toEqual({
        stocked: before.stocked - 2,
        reserved: 0,
      });

      expect((await failure(h.s.carts.addItem(cartId, h.fixtures.ebook, 1))).code).toBe(
        'cart_completed',
      );
      expect((await h.s.orders.getForShopper(order.id, accessToken)).id).toBe(order.id);
      await expect(h.s.orders.getForShopper(order.id, 'wrong-token')).rejects.toThrow(
        'Order not found.',
      );

      const next = await h.s.checkout.checkout({
        cartId: await filledCart(h, [[h.fixtures.ebook, 1]]),
        provider: 'fake-pay',
      });
      expect(next.order.displayId).toBe(order.displayId + 1);
      const customers = await h.s.customers.list({ page: 1, pageSize: 10, q: 'shopper' });
      expect(customers.items[0]?.orderCount).toBeGreaterThanOrEqual(2);
    });

    it('refuses incomplete carts with precise issues', async () => {
      const empty = await h.s.carts.create({});
      const problem = await failure(
        h.s.checkout.checkout({ cartId: empty.id, provider: 'fake-pay' }),
      );
      expect(problem.issues?.map((i) => i.path).sort()).toEqual(['email', 'items']);
      const cartId = await filledCart(h, [[h.fixtures.teeSmall, 1]]);
      await h.s.carts.update(cartId, { shippingOptionId: h.fixtures.shippingId });
      const noAddress = await failure(h.s.checkout.checkout({ cartId, provider: 'fake-pay' }));
      expect(noAddress.issues?.map((i) => i.path)).toEqual(['shippingAddress']);
      expect(
        (
          await failure(
            h.s.checkout.checkout({ cartId, provider: 'nope', shippingAddress: ADDRESS }),
          )
        ).issues?.[0]?.path,
      ).toBe('provider');
    });

    it('holds stock during an off-site payment and confirms on a verified webhook', async () => {
      h.gateway.mode = 'redirect';
      const before = await stock(h.fixtures.teeSmall);
      const cartId = await filledCart(h, [[h.fixtures.teeSmall, 1]]);
      const { order, payment } = await h.s.checkout.checkout({ cartId, provider: 'fake-pay' });
      expect(order.status).toBe('pending');
      expect(payment).toMatchObject({
        status: 'requires_action',
        redirectUrl: expect.stringContaining('https://pay.example.test/'),
      });
      expect(await stock(h.fixtures.teeSmall)).toEqual({
        stocked: before.stocked,
        reserved: before.reserved + 1,
      });

      const webhook = (body: Record<string, unknown>, signature = WEBHOOK_SECRET) =>
        h.s.payments.handleWebhook('fake-pay', {
          rawBody: JSON.stringify(body),
          headers: { 'x-fake-signature': signature },
        });
      await expect(
        webhook({ reference: payment?.reference, status: 'captured' }, 'forged'),
      ).rejects.toThrow('Bad signature.');
      expect(
        await webhook({
          reference: payment?.reference,
          status: 'captured',
          amount: order.totals.total,
          currency: 'NGN',
        }),
      ).toEqual({
        handled: true,
        paymentId: payment?.id,
      });
      // Duplicate deliveries are harmless.
      await webhook({
        reference: payment?.reference,
        status: 'captured',
        amount: order.totals.total,
        currency: 'NGN',
      });

      const confirmed = await h.s.orders.get(order.id);
      expect(confirmed).toMatchObject({ status: 'confirmed', paymentStatus: 'captured' });
      expect(await stock(h.fixtures.teeSmall)).toEqual({
        stocked: before.stocked - 1,
        reserved: before.reserved,
      });
    });

    it('fails tampered payments, releasing stock and reopening the cart', async () => {
      h.gateway.mode = 'redirect';
      const before = await stock(h.fixtures.teeSmall);
      const cartId = await filledCart(h, [[h.fixtures.teeSmall, 1]]);
      const { order, payment } = await h.s.checkout.checkout({ cartId, provider: 'fake-pay' });
      await h.s.payments.handleWebhook('fake-pay', {
        rawBody: JSON.stringify({
          reference: payment?.reference,
          status: 'captured',
          amount: 100,
          currency: 'NGN',
        }),
        headers: { 'x-fake-signature': WEBHOOK_SECRET },
      });
      const failed = await h.s.orders.get(order.id);
      expect(failed).toMatchObject({
        status: 'canceled',
        paymentStatus: 'failed',
        cancelReason: 'payment_failed',
      });
      expect(failed.payments[0]?.error).toBe(
        'The provider reported NGN 1.00, but the order total is NGN 15,000.00.',
      );
      expect(await stock(h.fixtures.teeSmall)).toEqual(before);
      expect((await h.s.carts.get(cartId)).status).toBe('active');
    });

    it('compensates when the payment provider is unreachable', async () => {
      h.gateway.mode = 'throw';
      const before = await stock(h.fixtures.teeSmall);
      const cartId = await filledCart(h, [[h.fixtures.teeSmall, 1]]);
      const error = await failure(h.s.checkout.checkout({ cartId, provider: 'fake-pay' }));
      expect(error).toMatchObject({ status: 502, code: 'payment_provider_error' });
      expect(await stock(h.fixtures.teeSmall)).toEqual(before);
      expect((await h.s.carts.get(cartId)).status).toBe('active');
    });

    it('expires abandoned payments, but first recovers payments whose webhook was missed', async () => {
      h.gateway.mode = 'redirect';
      const before = await stock(h.fixtures.teeSmall);
      const abandoned = await h.s.checkout.checkout({
        cartId: await filledCart(h, [[h.fixtures.teeSmall, 1]]),
        provider: 'fake-pay',
      });
      const later = new Date(Date.now() + 60 * 60_000);
      h.gateway.verifyResult = { status: 'requires_action' };
      expect(await h.s.payments.releaseExpired(later)).toBe(1);
      expect(await h.s.orders.get(abandoned.order.id)).toMatchObject({
        status: 'canceled',
        cancelReason: 'payment_expired',
      });
      expect(await stock(h.fixtures.teeSmall)).toEqual(before);

      const paidQuietly = await h.s.checkout.checkout({
        cartId: await filledCart(h, [[h.fixtures.teeSmall, 1]]),
        provider: 'fake-pay',
      });
      h.gateway.verifyResult = {
        status: 'captured',
        amount: paidQuietly.order.totals.total,
        currency: 'NGN',
      };
      expect(await h.s.payments.releaseExpired(later)).toBe(0);
      expect((await h.s.orders.get(paidQuietly.order.id)).status).toBe('confirmed');
      h.gateway.verifyResult = { status: 'requires_action' };
    });

    it('never oversells: concurrent checkouts for the last units', async () => {
      h.gateway.mode = 'authorize';
      const product = await h.s.catalog.create({
        title: 'Limited Print',
        status: 'published',
        variants: [
          { sku: 'PRINT', stockedQuantity: 3, prices: [{ currency: 'NGN', amount: 1_000_000 }] },
        ],
      });
      const variantId = product.variants[0]?.id as string;
      const carts = await Promise.all(
        Array.from({ length: 6 }, () => filledCart(h, [[variantId, 1]])),
      );
      const results = await Promise.allSettled(
        carts.map((cartId) => h.s.checkout.checkout({ cartId, provider: 'fake-pay' })),
      );
      const placed = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(placed).toHaveLength(3);
      expect(rejected.map((r) => (r.reason as CptError).code)).toEqual(
        Array(3).fill('insufficient_stock'),
      );
      expect(await stock(variantId)).toEqual({ stocked: 0, reserved: 0 });
    });

    it('redeems a limited discount code exactly once under concurrency', async () => {
      h.gateway.mode = 'authorize';
      await h.s.discounts.create({ code: 'ONLYONE', type: 'percentage', value: 50, usageLimit: 1 });
      const carts = await Promise.all([0, 1].map(() => filledCart(h, [[h.fixtures.ebook, 1]])));
      for (const cartId of carts) await h.s.carts.applyDiscount(cartId, 'ONLYONE');
      const results = await Promise.allSettled(
        carts.map((cartId) => h.s.checkout.checkout({ cartId, provider: 'fake-pay' })),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const discounts = await h.s.discounts.list({ page: 1, pageSize: 50 });
      expect(discounts.items.find((d) => d.code === 'ONLYONE')?.usageCount).toBe(1);
    });

    it('confirms free orders without a payment provider', async () => {
      await h.s.discounts.create({ code: 'FREEBIE', type: 'percentage', value: 100 });
      const cartId = await filledCart(h, [[h.fixtures.ebook, 1]]);
      await h.s.carts.applyDiscount(cartId, 'FREEBIE');
      const { order, payment } = await h.s.checkout.checkout({ cartId });
      expect(payment).toBeNull();
      expect(order).toMatchObject({
        status: 'confirmed',
        paymentStatus: 'captured',
        totals: { total: 0 },
      });
    });
  });

  describe('order lifecycle', () => {
    it('captures, fulfils, ships and completes', async () => {
      h.gateway.mode = 'authorize';
      const cartId = await filledCart(h, [[h.fixtures.teeSmall, 1]]);
      await h.s.carts.update(cartId, {
        shippingOptionId: h.fixtures.shippingId,
        shippingAddress: ADDRESS,
      });
      const { order } = await h.s.checkout.checkout({ cartId, provider: 'fake-pay' });
      expect(order.shippingMethod).toMatchObject({
        name: 'Standard delivery',
        provider: 'manual',
        amount: 250_000,
      });

      await h.s.payments.capture(order.id);
      await h.s.orders.fulfill(order.id);
      const shipped = await h.s.orders.ship(order.id, {
        trackingNumber: 'TRK-1',
        trackingUrl: 'https://track.example/TRK-1',
      });
      expect(shipped).toMatchObject({
        status: 'completed',
        paymentStatus: 'captured',
        fulfillmentStatus: 'shipped',
      });
      expect(shipped.fulfillments[0]).toMatchObject({ status: 'shipped', trackingNumber: 'TRK-1' });
      expect((await failure(h.s.orders.cancel(order.id))).status).toBe(409);
      expect((await h.s.orders.deliver(order.id)).fulfillmentStatus).toBe('delivered');
    });

    it('cancels confirmed orders: refunds the payment and restocks', async () => {
      h.gateway.mode = 'capture';
      const before = await stock(h.fixtures.teeMedium);
      const { order } = await h.s.checkout.checkout({
        cartId: await filledCart(h, [[h.fixtures.teeMedium, 2]]),
        provider: 'fake-pay',
      });
      expect(await stock(h.fixtures.teeMedium)).toEqual({
        stocked: before.stocked - 2,
        reserved: 0,
      });
      const refundsBefore = h.gateway.refunds;
      const canceled = await h.s.orders.cancel(order.id, 'customer_request');
      expect(canceled).toMatchObject({
        status: 'canceled',
        paymentStatus: 'refunded',
        cancelReason: 'customer_request',
      });
      expect(h.gateway.refunds).toBe(refundsBefore + 1);
      expect(await stock(h.fixtures.teeMedium)).toEqual(before);
    });

    it('keeps order history when products are deleted', async () => {
      h.gateway.mode = 'authorize';
      const product = await h.s.catalog.create({
        title: 'Discontinued',
        status: 'published',
        variants: [
          { sku: 'DISC', manageInventory: false, prices: [{ currency: 'NGN', amount: 100_000 }] },
        ],
      });
      const { order } = await h.s.checkout.checkout({
        cartId: await filledCart(h, [[product.variants[0]?.id as string, 1]]),
        provider: 'fake-pay',
      });
      await h.s.catalog.delete(product.id);
      const kept = await h.s.orders.get(order.id);
      expect(kept.items[0]).toMatchObject({
        sku: 'DISC',
        title: 'Discontinued',
        variantId: null,
        unitPrice: 100_000,
      });
    });
  });
});
