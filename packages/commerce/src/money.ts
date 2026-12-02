/**
 * Money is always an integer number of minor units (kobo, cents, pence) plus an ISO 4217 code.
 * Integers make arithmetic exact: 0.1 + 0.2 never happens in a cart total. Amounts stay well
 * inside Number.MAX_SAFE_INTEGER (about 90 trillion naira expressed in kobo).
 */

export const CURRENCY_PATTERN = /^[A-Z]{3}$/;

/** Minor-unit exponent of a currency: NGN/USD/GBP 2, JPY 0, KWD 3. */
export function minorUnits(currency: string): number {
  return (
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

/** Whether the runtime knows the currency code. */
export function isKnownCurrency(currency: string): boolean {
  if (!CURRENCY_PATTERN.test(currency)) return false;
  try {
    return Intl.supportedValuesOf('currency').includes(currency);
  } catch {
    return true;
  }
}

/** Human formatting for receipts, logs and admin displays: `formatMoney(150000, 'NGN')` -> `NGN 1,500.00`. */
export function formatMoney(amount: number, currency: string, locale = 'en'): string {
  const exponent = minorUnits(currency);
  // Intl separates code and number with a no-break space (U+00A0); API messages and logs use a
  // plain space so clients can match and display them predictably.
  return new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'code' })
    .format(amount / 10 ** exponent)
    .replace(/\u00a0/g, ' ');
}

/** Percentage of an amount in minor units, rounded half up. */
export function percentOf(amount: number, percent: number): number {
  return Math.round((amount * percent) / 100);
}
