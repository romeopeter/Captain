import commerceModule, { type CommerceServices } from '@cpt/commerce';
import type { CptModule } from '@cpt/core';
import { createTestCaptain, type TestCaptain } from '@cpt/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { manualPaymentProvider, manualPayments } from '../src/index.js';

const open: TestCaptain[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((t) => t.cleanup()));
});

async function boot(plugin: CptModule, commerce = true) {
  const t = await createTestCaptain(
    {
      modules: { commerce: commerce ? { currencies: ['NGN'], sweepIntervalSeconds: 0 } : false },
      plugins: [plugin],
    },
    { moduleSources: { commerce: commerceModule as unknown as CptModule } },
  );
  open.push(t);
  return t;
}

async function buy(
  t: TestCaptain,
): Promise<{ orderId: string; status: string; paymentStatus: string }> {
  const services = t.captain.ctx.services;
  const catalog = services.resolve('commerce.catalog') as CommerceServices['catalog'];
  const carts = services.resolve('commerce.carts') as CommerceServices['carts'];
  const product = await catalog.create({
    title: `Item ${Math.random()}`,
    status: 'published',
    variants: [
      {
        sku: `SKU-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
        stockedQuantity: 5,
        prices: [{ currency: 'NGN', amount: 120_000 }],
      },
    ],
  });
  const cart = await carts.create({ email: 'cod@example.com' });
  await carts.addItem(cart.id, product.variants[0]?.id as string, 1);
  const { order } = await services
    .resolve('commerce.checkout')
    .checkout({ cartId: cart.id, provider: 'manual' });
  return { orderId: order.id, status: order.status, paymentStatus: order.paymentStatus };
}

describe('@cpt/payment-manual', () => {
  it('confirms orders at checkout and captures when the money arrives', async () => {
    const t = await boot(manualPayments());
    const placed = await buy(t);
    expect(placed).toMatchObject({ status: 'confirmed', paymentStatus: 'authorized' });
    const payments = t.captain.ctx.services.resolve('commerce.payments');
    expect((await payments.capture(placed.orderId)).status).toBe('captured');
    expect((await payments.refund(placed.orderId)).status).toBe('refunded');
  });

  it('can treat payments as collected at checkout', async () => {
    const t = await boot(manualPayments({ autoCapture: true }));
    expect((await buy(t)).paymentStatus).toBe('captured');
  });

  it('stays inactive when commerce is disabled', async () => {
    const t = await boot(manualPayments(), false);
    expect(t.captain.modules).toEqual([]);
  });

  it('describes itself as a provider', () => {
    const provider = manualPaymentProvider({ currencies: ['ngn'] });
    expect(provider).toMatchObject({ id: 'manual', currencies: ['NGN'] });
  });
});
