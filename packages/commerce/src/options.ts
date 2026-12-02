import { z } from 'zod';
import { isKnownCurrency } from './money.js';

const currency = z
  .string()
  .transform((value) => value.toUpperCase())
  .refine(isKnownCurrency, 'Use an ISO 4217 currency code such as "NGN", "USD" or "GBP".');

/** Options for `modules.commerce` in cpt.config.ts. */
export const commerceOptionsSchema = z
  .strictObject({
    /** Currencies products are priced in and carts can use. */
    currencies: z.array(currency).min(1).default(['USD']),
    defaultCurrency: currency.optional(),
    /** How long checkout holds stock while a payment is pending. */
    reservationTtlMinutes: z
      .int()
      .min(1)
      .max(7 * 24 * 60)
      .default(30),
    /** How often expired reservations are released (0 disables the background sweeper). */
    sweepIntervalSeconds: z.int().min(0).max(3600).default(60),
    /** First order number. */
    orderNumberStart: z.int().min(1).default(1000),
  })
  .transform((options) => {
    const currencies = [...new Set(options.currencies)];
    return {
      ...options,
      currencies,
      defaultCurrency: options.defaultCurrency ?? (currencies[0] as string),
    };
  })
  .refine((options) => options.currencies.includes(options.defaultCurrency), {
    message: 'defaultCurrency must be one of currencies.',
    path: ['defaultCurrency'],
  });

export type CommerceOptionsInput = z.input<typeof commerceOptionsSchema>;
export type CommerceOptions = z.output<typeof commerceOptionsSchema>;
