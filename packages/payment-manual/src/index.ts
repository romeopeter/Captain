import { definePaymentProvider, type PaymentProvider } from '@cpt/commerce';
import { type CptModule, defineModule } from '@cpt/core';

export interface ManualPaymentsOptions {
  /** Provider id shown to storefronts (default `manual`). */
  id?: string;
  name?: string;
  /** Currencies accepted (default: every enabled currency). */
  currencies?: string[];
  /**
   * `false` (default): checkout authorizes the payment and the order is confirmed; an admin captures
   * it once the money arrives (bank transfer, cash on delivery, invoice).
   * `true`: payments are considered collected at checkout (in-person point of sale, tests).
   */
  autoCapture?: boolean;
}

/**
 * Manual payments: no gateway, no network. The order is confirmed and stock committed at
 * checkout; money is collected offline and recorded by an admin ("Capture payment").
 */
export function manualPaymentProvider(options: ManualPaymentsOptions = {}): PaymentProvider {
  return definePaymentProvider({
    id: options.id ?? 'manual',
    name: options.name ?? 'Manual payment (bank transfer, cash on delivery)',
    ...(options.currencies === undefined
      ? {}
      : { currencies: options.currencies.map((c) => c.toUpperCase()) }),
    async initiate(input) {
      return {
        status: options.autoCapture ? 'captured' : 'authorized',
        reference: `manual-${input.paymentId}`,
        amount: input.amount,
        currency: input.currency,
      };
    },
    async capture() {
      return { status: 'captured' };
    },
    async cancel() {
      return { status: 'canceled' };
    },
    async refund() {
      // The merchant returns the money offline; Captain records the refund.
      return { status: 'refunded' };
    },
  });
}

/** Module that registers the manual provider. Inactive unless commerce is enabled. */
export function manualPayments(options: ManualPaymentsOptions = {}): CptModule {
  return defineModule({
    name: 'payment-manual',
    version: '0.1.0',
    description: 'Manual payments: bank transfer, cash on delivery, invoices.',
    dependsOn: ['commerce'],
    activation: ({ isEnabled }) => isEnabled('commerce'),
    register(ctx) {
      ctx.services
        .resolve('commerce.payments')
        .providers.register(manualPaymentProvider(options), 'payment-manual');
    },
  });
}

export default manualPayments();
