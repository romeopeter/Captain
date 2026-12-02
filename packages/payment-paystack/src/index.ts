import { createHmac, timingSafeEqual } from 'node:crypto';
import { definePaymentProvider, type PaymentProvider, type PaymentResult } from '@cpt/commerce';
import { ConfigError, type CptModule, defineModule, UnauthorizedError } from '@cpt/core';

export interface PaystackOptions {
  /** `sk_live_...` or `sk_test_...`. Required. */
  secretKey: string | undefined;
  /** Default https://api.paystack.co */
  baseUrl?: string;
  /** Currencies enabled on your Paystack account (default NGN, USD, GHS, ZAR, KES). */
  currencies?: string[];
  /** Where Paystack returns shoppers when the checkout request does not give a callbackUrl. */
  callbackUrl?: string;
  timeoutMs?: number;
  /** Replaceable for tests. */
  fetch?: typeof fetch;
}

export const PAYSTACK_SIGNATURE_HEADER = 'x-paystack-signature';

interface PaystackEnvelope<T> {
  status: boolean;
  message: string;
  data: T;
}

interface PaystackTransaction {
  reference: string;
  status: string;
  amount: number;
  currency: string;
  gateway_response?: string | null;
  channel?: string | null;
  paid_at?: string | null;
}

export class PaystackError extends Error {
  readonly httpStatus: number;

  constructor(message: string, httpStatus: number) {
    super(message);
    this.name = 'PaystackError';
    this.httpStatus = httpStatus;
  }
}

/**
 * Paystack references allow only letters, digits, "-", "." and "=". Captain payment ids
 * (`pay_01J...`) map to `pay-01J...`.
 */
export function paystackReference(paymentId: string): string {
  return paymentId.replace(/[^A-Za-z0-9.=-]/g, '-');
}

/** HMAC-SHA512 of the raw body with the secret key, as Paystack signs its webhooks. */
export function signPaystackPayload(secretKey: string, rawBody: string): string {
  return createHmac('sha512', secretKey).update(rawBody).digest('hex');
}

/**
 * Paystack (https://paystack.com/docs/api): hosted checkout via `transaction/initialize`,
 * confirmation via `transaction/verify` and signed `charge.success` webhooks, refunds via
 * `refund`. Paystack charges are captured immediately, so success maps to `captured`. Amounts are
 * in the currency's subunit (kobo for NGN), which is exactly Captain's money representation.
 */
export function paystackProvider(
  options: PaystackOptions & { secretKey: string },
): PaymentProvider {
  const baseUrl = (options.baseUrl ?? 'https://api.paystack.co').replace(/\/$/, '');
  const doFetch = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;

  async function request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const response = await doFetch(`${baseUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${options.secretKey}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    let envelope: PaystackEnvelope<T> | undefined;
    try {
      envelope = (await response.json()) as PaystackEnvelope<T>;
    } catch {
      envelope = undefined;
    }
    if (!response.ok || envelope === undefined || !envelope.status) {
      throw new PaystackError(
        envelope?.message ?? `Paystack responded with HTTP ${response.status}.`,
        response.status,
      );
    }
    return envelope.data;
  }

  return definePaymentProvider({
    id: 'paystack',
    name: 'Paystack',
    currencies: (options.currencies ?? ['NGN', 'USD', 'GHS', 'ZAR', 'KES']).map((c) =>
      c.toUpperCase(),
    ),

    async initiate(input) {
      const data = await request<{
        authorization_url: string;
        access_code: string;
        reference: string;
      }>('POST', '/transaction/initialize', {
        email: input.email,
        amount: input.amount,
        currency: input.currency,
        reference: paystackReference(input.paymentId),
        ...((input.callbackUrl ?? options.callbackUrl) === undefined
          ? {}
          : { callback_url: input.callbackUrl ?? options.callbackUrl }),
        metadata: input.metadata,
      });
      return {
        status: 'requires_action',
        reference: data.reference,
        redirectUrl: data.authorization_url,
        data: { accessCode: data.access_code },
      };
    },

    async verify(payment) {
      const data = await request<PaystackTransaction>(
        'GET',
        `/transaction/verify/${encodeURIComponent(payment.reference)}`,
      );
      return mapTransaction(data);
    },

    async refund(payment, amount) {
      const data = await request<{ status?: string; id?: number }>('POST', '/refund', {
        transaction: payment.reference,
        amount,
      });
      return {
        status: 'refunded',
        data: { refundId: data.id ?? null, refundStatus: data.status ?? null },
      };
    },

    async webhook(webhook) {
      const signature = webhook.headers[PAYSTACK_SIGNATURE_HEADER];
      const expected = signPaystackPayload(options.secretKey, webhook.rawBody);
      if (signature === undefined || !sameHex(signature, expected)) {
        throw new UnauthorizedError('Invalid Paystack webhook signature.');
      }
      const event = JSON.parse(webhook.rawBody) as {
        event?: string;
        data?: PaystackTransaction & { transaction_reference?: string };
      };
      if (event.event === 'charge.success' && event.data?.reference !== undefined) {
        return { reference: event.data.reference, result: mapTransaction(event.data) };
      }
      if (event.event === 'refund.processed' && event.data?.transaction_reference !== undefined) {
        return { reference: event.data.transaction_reference, result: { status: 'refunded' } };
      }
      return null;
    },
  });
}

function mapTransaction(data: PaystackTransaction): PaymentResult {
  const details = {
    channel: data.channel ?? null,
    paidAt: data.paid_at ?? null,
    gatewayResponse: data.gateway_response ?? null,
  };
  switch (data.status) {
    case 'success':
      return { status: 'captured', amount: data.amount, currency: data.currency, data: details };
    case 'failed':
      return {
        status: 'failed',
        error: data.gateway_response ?? 'The payment failed.',
        data: details,
      };
    case 'reversed':
      return { status: 'refunded', data: details };
    default:
      // abandoned, ongoing, pending, processing, queued: the shopper may still complete it.
      return { status: 'requires_action', data: details };
  }
}

function sameHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

/**
 * Module that registers Paystack. Add it to `plugins` (it activates only when commerce is
 * enabled):
 *
 * ```ts
 * plugins: [paystackPayments({ secretKey: process.env.PAYSTACK_SECRET_KEY })]
 * ```
 *
 * Point the Paystack dashboard's webhook URL at `/store/payment-providers/paystack/webhook`.
 */
export function paystackPayments(options: PaystackOptions): CptModule {
  return defineModule({
    name: 'payment-paystack',
    version: '0.1.0',
    description: 'Paystack payments: hosted checkout, verification, refunds and signed webhooks.',
    dependsOn: ['commerce'],
    activation: ({ isEnabled }) => isEnabled('commerce'),
    register(ctx) {
      const secretKey = options.secretKey?.trim();
      if (secretKey === undefined || secretKey === '') {
        throw new ConfigError('payment-paystack needs a secret key (PAYSTACK_SECRET_KEY).');
      }
      ctx.services
        .resolve('commerce.payments')
        .providers.register(paystackProvider({ ...options, secretKey }), 'payment-paystack');
    },
  });
}

export default paystackPayments;
