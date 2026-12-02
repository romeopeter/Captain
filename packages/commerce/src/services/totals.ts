import type { DiscountRow } from '../db/schema.js';
import type { TotalsDto } from '../dto.js';
import { percentOf } from '../money.js';

/** Discount amount for a subtotal: percent rounded half up, fixed capped at the subtotal. */
export function discountAmount(
  discount: Pick<DiscountRow, 'type' | 'value'> | null,
  subtotal: number,
): number {
  if (discount === null) return 0;
  const amount =
    discount.type === 'percentage' ? percentOf(subtotal, discount.value) : discount.value;
  return Math.min(amount, subtotal);
}

/**
 * Order arithmetic, in integer minor units. Discounts apply to merchandise (not shipping); tax is
 * not computed by this phase (taxTotal = 0, see the learning notes).
 */
export function computeTotals(
  lines: ReadonlyArray<{ unitPrice: number; quantity: number }>,
  discount: Pick<DiscountRow, 'type' | 'value'> | null,
  shippingTotal: number,
): TotalsDto {
  const subtotal = lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
  const discountTotal = discountAmount(discount, subtotal);
  const taxTotal = 0;
  return {
    subtotal,
    discountTotal,
    shippingTotal,
    taxTotal,
    total: subtotal - discountTotal + shippingTotal + taxTotal,
  };
}
