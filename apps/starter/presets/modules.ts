import type { CptModule } from '@cpt/core';
import { manualPayments } from '@cpt/payment-manual';
import { paystackPayments } from '@cpt/payment-paystack';
import { type Env, list } from './env.ts';

/** `modules.content` options: CPT_LOCALES=en,fr and CPT_DEFAULT_LOCALE=en. */
export function contentOptions(env: Env) {
  const locales = list(env, 'CPT_LOCALES') ?? ['en'];
  const defaultLocale = env.CPT_DEFAULT_LOCALE?.trim() || locales[0] || 'en';
  return {
    defaultLocale,
    locales: locales.includes(defaultLocale) ? locales : [defaultLocale, ...locales],
  };
}

/** `modules.commerce` options: CPT_CURRENCIES=NGN,USD,GBP (the first is the default). */
export function commerceOptions(env: Env) {
  return {
    currencies: list(env, 'CPT_CURRENCIES')?.map((code) => code.toUpperCase()) ?? [
      'NGN',
      'USD',
      'GBP',
    ],
  };
}

/**
 * Payment providers. Manual payments (bank transfer, cash on delivery) are always available;
 * Paystack is added when PAYSTACK_SECRET_KEY is set. Both stay inactive without commerce.
 */
export function paymentPlugins(env: Env): CptModule[] {
  const paystackKey = env.PAYSTACK_SECRET_KEY?.trim();
  return [
    manualPayments(),
    ...(paystackKey
      ? [
          paystackPayments({
            secretKey: paystackKey,
            ...(env.PAYSTACK_CALLBACK_URL ? { callbackUrl: env.PAYSTACK_CALLBACK_URL } : {}),
          }),
        ]
      : []),
  ];
}
