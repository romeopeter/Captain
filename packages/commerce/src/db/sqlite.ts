/** Materialization of the commerce schema read by drizzle-kit. */
import { sqliteKit } from '@cpt/core';
import { commerceSchema } from './schema.js';

export const {
  products,
  variants,
  priceSets,
  prices,
  inventoryItems,
  customers,
  shippingOptions,
  discounts,
  carts,
  lineItems,
  orders,
  orderLineItems,
  reservations,
  payments,
  fulfillments,
  counters,
} = commerceSchema.build(sqliteKit);
