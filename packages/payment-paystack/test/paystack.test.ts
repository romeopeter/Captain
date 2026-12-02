import commerceModule, { type CommerceServices } from '@cpt/commerce';
import type { CptModule } from '@cpt/core';
import { createTestCaptain, type TestCaptain } from '@cpt/core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PAYSTACK_SIGNATURE_HEADER,
  paystackPayments,
  paystackReference,
  signPaystackPayload,
} from '../src/index.js';

const SECRET = 'sk_test_captain_0123456789';

interface FakeTransaction {
  reference: string;
  amount: number;
  currency: string;
  email: string;
  status: string;
}

/** An in-memory stand-in for api.paystack.co with the real request/response shapes. */
function fakePaystack() {
  const transactions = new Map<string, FakeTransaction>();
  const refunds: Array<{ transaction: string; amount: number }> = [];
  let failInitialize = false;
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (new Headers(init?.headers).get('authorization') !== `Bearer ${SECRET}`) {
      return reply(401, { status: false, message: 'Invalid key' });
    }
    const body =
      init?.body === undefined ? {} : (JSON.parse(String(init.body)) as Record<string, unknown>);
    if (url.pathname === '/transaction/initialize') {
      if (failInitialize)
        return reply(400, { status: false, message: 'Currency not supported by merchant' });
      const reference = String(body.reference);
      transactions.set(reference, {
        reference,
        amount: Number(body.amount),
        currency: String(body.currency),
        email: String(body.email),
        status: 'abandoned',
      });
      return reply(200, {
        status: true,
        message: 'Authorization URL created',
        data: {
          authorization_url: `https://checkout.paystack.com/${reference}`,
          access_code: `ac_${reference}`,
          reference,
        },
      });
    }
    if (url.pathname.startsWith('/transaction/verify/')) {
      const transaction = transactions.get(
        decodeURIComponent(url.pathname.split('/').at(-1) ?? ''),
      );
      if (transaction === undefined)
        return reply(404, { status: false, message: 'Transaction reference not found' });
      return reply(200, {
        status: true,
        message: 'Verification successful',
        data: { ...transaction, channel: 'card', gateway_response: 'Successful' },
      });
    }
    if (url.pathname === '/refund') {
      refunds.push({ transaction: String(body.transaction), amount: Number(body.amount) });
      return reply(200, {
        status: true,
        message: 'Refund has been queued for processing',
        data: { id: refunds.length, status: 'pending' },
      });
    }
    return reply(404, { status: false, message: 'Not found' });
  };

  return {
    fetch,
    transactions,
    refunds,
    setFailInitialize(value: boolean) {
      failInitialize = value;
    },
    pay(reference: string) {
      const transaction = transactions.get(reference);
      if (transaction !== undefined) transaction.status = 'success';
      return transaction;
    },
  };
}

describe('@cpt/payment-paystack', () => {
  const paystack = fakePaystack();
  let t: TestCaptain;
  let variantId: string;

  beforeAll(async () => {
    t = await createTestCaptain(
      {
        modules: { commerce: { currencies: ['NGN', 'GBP'], sweepIntervalSeconds: 0 } },
        plugins: [
          paystackPayments({ secretKey: SECRET, fetch: paystack.fetch, currencies: ['NGN'] }),
        ],
      },
      { moduleSources: { commerce: commerceModule as unknown as CptModule } },
    );
    const catalog = t.captain.ctx.services.resolve(
      'commerce.catalog',
    ) as CommerceServices['catalog'];
    const product = await catalog.create({
      title: 'Ankara Shirt',
      status: 'published',
      variants: [
        {
          sku: 'ANKARA',
          stockedQuantity: 10,
          prices: [
            { currency: 'NGN', amount: 2_500_000 },
            { currency: 'GBP', amount: 3000 },
          ],
        },
      ],
    });
    variantId = product.variants[0]?.id as string;
  });
  afterAll(() => t.cleanup());

  async function checkout(currency = 'NGN') {
    const cart = (await (
      await t.request('/store/carts', {
        method: 'POST',
        json: { currency, email: 'amaka@example.com' },
      })
    ).json()) as { id: string };
    await t.request(`/store/carts/${cart.id}/line-items`, { method: 'POST', json: { variantId } });
    return t.request('/store/checkout', {
      method: 'POST',
      json: {
        cartId: cart.id,
        provider: 'paystack',
        callbackUrl: 'https://shop.example/paystack/return',
      },
    });
  }

  const webhook = (body: unknown, signature?: string) => {
    const raw = JSON.stringify(body);
    return t.request('/store/payment-providers/paystack/webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [PAYSTACK_SIGNATURE_HEADER]: signature ?? signPaystackPayload(SECRET, raw),
      },
      body: raw,
    });
  };

  it('maps Captain payment ids to valid Paystack references', () => {
    expect(paystackReference('pay_01JF3Q4Z7W8X9Y0ABCDEFGHJKM')).toBe(
      'pay-01JF3Q4Z7W8X9Y0ABCDEFGHJKM',
    );
  });

  it('redirects to the hosted checkout and confirms on a signed charge.success webhook', async () => {
    const response = await checkout();
    expect(response.status).toBe(201);
    const placed = (await response.json()) as {
      order: { id: string; status: string; totals: { total: number } };
      payment: { status: string; reference: string; redirectUrl: string };
      accessToken: string;
    };
    expect(placed.order.status).toBe('pending');
    expect(placed.payment).toMatchObject({
      status: 'requires_action',
      redirectUrl: `https://checkout.paystack.com/${placed.payment.reference}`,
    });
    expect(paystack.transactions.get(placed.payment.reference)).toMatchObject({
      amount: 2_500_000,
      currency: 'NGN',
      email: 'amaka@example.com',
    });

    const transaction = paystack.pay(placed.payment.reference);
    const event = {
      event: 'charge.success',
      data: { ...transaction, channel: 'card', paid_at: '2026-12-02T10:00:00.000Z' },
    };
    expect((await webhook(event, 'deadbeef')).status).toBe(401);
    expect(await (await webhook(event)).json()).toEqual({ received: true, handled: true });
    expect(await (await webhook({ event: 'transfer.success', data: {} })).json()).toEqual({
      received: true,
      handled: false,
    });

    const order = (await (
      await t.request(`/store/orders/${placed.order.id}`, {
        headers: { 'x-order-token': placed.accessToken },
      })
    ).json()) as {
      status: string;
      paymentStatus: string;
    };
    expect(order).toMatchObject({ status: 'confirmed', paymentStatus: 'captured' });
  });

  it('confirms through transaction/verify when the shopper returns', async () => {
    const placed = (await (await checkout()).json()) as {
      order: { id: string };
      payment: { reference: string };
      accessToken: string;
    };
    paystack.pay(placed.payment.reference);
    const verified = (await (
      await t.request(`/store/orders/${placed.order.id}/payment/verify`, {
        method: 'POST',
        headers: { 'x-order-token': placed.accessToken },
      })
    ).json()) as { status: string };
    expect(verified.status).toBe('confirmed');
  });

  it('rejects an underpaid charge and refunds through the API', async () => {
    const underpaid = (await (await checkout()).json()) as {
      order: { id: string };
      payment: { reference: string };
    };
    const transaction = paystack.pay(underpaid.payment.reference);
    await webhook({ event: 'charge.success', data: { ...transaction, amount: 100 } });
    const services = t.captain.ctx.services;
    expect(await services.resolve('commerce.orders').get(underpaid.order.id)).toMatchObject({
      status: 'canceled',
      paymentStatus: 'failed',
    });

    const paid = (await (await checkout()).json()) as {
      order: { id: string };
      payment: { reference: string };
    };
    await webhook({ event: 'charge.success', data: paystack.pay(paid.payment.reference) });
    const payment = await services.resolve('commerce.payments').refund(paid.order.id);
    expect(payment.status).toBe('refunded');
    expect(paystack.refunds.at(-1)).toEqual({
      transaction: paid.payment.reference,
      amount: 2_500_000,
    });
  });

  it('only offers Paystack for its currencies and surfaces gateway errors', async () => {
    const gbp = await checkout('GBP');
    expect(gbp.status).toBe(400);
    paystack.setFailInitialize(true);
    const failed = await checkout();
    expect(failed.status).toBe(502);
    expect(((await failed.json()) as { detail: string }).detail).toBe(
      'The payment could not be started. Please try again or choose another payment method.',
    );
    const orders = t.captain.ctx.services.resolve('commerce.orders');
    const latest = (await orders.list({ page: 1, pageSize: 1 })).items[0];
    expect(latest).toMatchObject({ status: 'canceled', paymentStatus: 'failed' });
    expect(latest?.payments[0]?.error).toBe('Currency not supported by merchant');
    paystack.setFailInitialize(false);
  });

  it('refuses to start without a secret key', async () => {
    await expect(
      createTestCaptain(
        { modules: { commerce: true }, plugins: [paystackPayments({ secretKey: undefined })] },
        { moduleSources: { commerce: commerceModule as unknown as CptModule } },
      ),
    ).rejects.toThrow(/PAYSTACK_SECRET_KEY/);
  });
});
