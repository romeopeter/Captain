import { type CptModule, defineModule, UnauthorizedError } from '@cpt/core';
import { createTestCaptain, type TestCaptain } from '@cpt/core/testing';
import commerceModule, {
  type CommerceServices,
  definePaymentProvider,
  type PaymentInitiateInput,
  type PaymentResult,
} from '../src/index.js';

/** Scriptable payment provider: each test decides how the "gateway" behaves. */
export interface FakeGateway {
  mode: 'authorize' | 'capture' | 'redirect' | 'throw';
  /** What `verify()` reports (default: still waiting). */
  verifyResult: PaymentResult;
  initiated: PaymentInitiateInput[];
  refunds: number;
}

export function fakeGateway(mode: FakeGateway['mode'] = 'authorize'): FakeGateway {
  return { mode, verifyResult: { status: 'requires_action' }, initiated: [], refunds: 0 };
}

export const WEBHOOK_SECRET = 'fake-gateway-secret';

export function fakePaymentPlugin(gateway: FakeGateway): CptModule {
  const provider = definePaymentProvider({
    id: 'fake-pay',
    name: 'Fake gateway',
    currencies: ['NGN', 'USD', 'GBP'],
    async initiate(input) {
      gateway.initiated.push(input);
      const reference = `fp-${input.paymentId}`;
      switch (gateway.mode) {
        case 'authorize':
          return {
            status: 'authorized',
            reference,
            amount: input.amount,
            currency: input.currency,
          };
        case 'capture':
          return { status: 'captured', reference, amount: input.amount, currency: input.currency };
        case 'redirect':
          return {
            status: 'requires_action',
            reference,
            redirectUrl: `https://pay.example.test/${reference}`,
          };
        case 'throw':
          throw new Error('gateway unreachable');
      }
    },
    async verify() {
      return gateway.verifyResult;
    },
    async capture() {
      return { status: 'captured' };
    },
    async cancel() {
      return { status: 'canceled' };
    },
    async refund() {
      gateway.refunds++;
      return { status: 'refunded' };
    },
    async webhook(request) {
      if (request.headers['x-fake-signature'] !== WEBHOOK_SECRET)
        throw new UnauthorizedError('Bad signature.');
      const body = JSON.parse(request.rawBody) as { reference: string } & PaymentResult;
      const { reference, ...result } = body;
      return { reference, result };
    },
  });
  return defineModule({
    name: 'fake-payments',
    dependsOn: ['commerce'],
    register(ctx) {
      ctx.services.resolve('commerce.payments').providers.register(provider, 'fake-payments');
    },
  });
}

export interface CommerceHarness {
  t: TestCaptain;
  s: CommerceServices;
  gateway: FakeGateway;
  token: string;
  fixtures: Fixtures;
}

export interface Fixtures {
  teeId: string;
  teeSmall: string;
  teeMedium: string;
  ebook: string;
  shippingId: string;
}

export async function bootCommerce(
  options: { databaseUrl?: string; mode?: FakeGateway['mode'] } = {},
): Promise<CommerceHarness> {
  const gateway = fakeGateway(options.mode);
  const t = await createTestCaptain(
    {
      modules: {
        commerce: {
          currencies: ['NGN', 'USD', 'GBP'],
          defaultCurrency: 'NGN',
          sweepIntervalSeconds: 0,
          reservationTtlMinutes: 30,
        },
      },
      plugins: [fakePaymentPlugin(gateway)],
    },
    {
      moduleSources: { commerce: commerceModule as unknown as CptModule },
      ...(options.databaseUrl === undefined ? {} : { databaseUrl: options.databaseUrl }),
    },
  );
  const services = t.captain.ctx.services;
  const s: CommerceServices = {
    options: services.resolve('commerce.catalog').options,
    catalog: services.resolve('commerce.catalog'),
    inventory: services.resolve('commerce.inventory'),
    customers: services.resolve('commerce.customers'),
    discounts: services.resolve('commerce.discounts'),
    shipping: services.resolve('commerce.shipping'),
    carts: services.resolve('commerce.carts'),
    orders: services.resolve('commerce.orders'),
    payments: services.resolve('commerce.payments'),
    checkout: services.resolve('commerce.checkout'),
  };
  const fixtures = await seed(s);
  return { t, s, gateway, token: await t.superAdminToken(), fixtures };
}

async function seed(s: CommerceServices): Promise<Fixtures> {
  const tee = await s.catalog.create({
    title: 'Classic Tee',
    status: 'published',
    options: [{ name: 'Size', values: ['S', 'M'] }],
    variants: [
      {
        sku: 'TEE-S',
        options: { Size: 'S' },
        stockedQuantity: 10,
        prices: [
          { currency: 'NGN', amount: 1_500_000 },
          { currency: 'USD', amount: 2_000 },
        ],
      },
      {
        sku: 'TEE-M',
        options: { Size: 'M' },
        stockedQuantity: 3,
        prices: [{ currency: 'NGN', amount: 1_600_000 }],
      },
    ],
  });
  const ebook = await s.catalog.create({
    title: 'Field Guide (ebook)',
    status: 'published',
    variants: [
      {
        sku: 'EBOOK',
        manageInventory: false,
        prices: [
          { currency: 'NGN', amount: 500_000 },
          { currency: 'USD', amount: 900 },
        ],
      },
    ],
  });
  const shipping = await s.shipping.create({
    name: 'Standard delivery',
    prices: { NGN: 250_000, USD: 500 },
  });
  return {
    teeId: tee.id,
    teeSmall: tee.variants[0]?.id as string,
    teeMedium: tee.variants[1]?.id as string,
    ebook: ebook.variants[0]?.id as string,
    shippingId: shipping.id,
  };
}

export const ADDRESS = {
  firstName: 'Ada',
  lastName: 'Obi',
  line1: '12 Marina Road',
  city: 'Lagos',
  country: 'ng',
  phone: '+2348000000000',
};

/** A ready-to-pay cart. */
export async function filledCart(
  h: CommerceHarness,
  lines: Array<[string, number]>,
  currency = 'NGN',
): Promise<string> {
  const cart = await h.s.carts.create({ currency, email: 'shopper@example.com' });
  for (const [variantId, quantity] of lines) await h.s.carts.addItem(cart.id, variantId, quantity);
  return cart.id;
}
