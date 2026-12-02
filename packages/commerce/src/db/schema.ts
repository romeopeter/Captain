import { type ColumnKit, defineSchema, timestamps } from '@cpt/core';

export type ProductStatus = 'draft' | 'published' | 'archived';
export type CartStatus = 'active' | 'completed';
export type OrderStatus = 'pending' | 'confirmed' | 'completed' | 'canceled';
export type OrderPaymentStatus =
  | 'awaiting'
  | 'authorized'
  | 'captured'
  | 'failed'
  | 'canceled'
  | 'refunded';
export type FulfillmentStatus = 'not_fulfilled' | 'fulfilled' | 'shipped' | 'delivered';
export type PaymentStatus =
  | 'pending'
  | 'requires_action'
  | 'authorized'
  | 'captured'
  | 'failed'
  | 'canceled'
  | 'refunded';
export type DiscountType = 'percentage' | 'fixed';

export interface ProductOption {
  name: string;
  values: string[];
}

export interface Address {
  firstName: string;
  lastName: string;
  line1: string;
  line2?: string | null;
  city: string;
  state?: string | null;
  postalCode?: string | null;
  /** ISO 3166-1 alpha-2. */
  country: string;
  phone?: string | null;
}

/** What the customer chose at checkout, frozen on the order. */
export interface ShippingMethodSnapshot {
  optionId: string;
  name: string;
  provider: string;
  amount: number;
}

export interface DiscountSnapshot {
  id: string;
  code: string;
  type: DiscountType;
  value: number;
}

/**
 * Commerce tables. Money columns are integer minor units (`bigint`), quantities are integers, and
 * every order keeps snapshots (titles, SKUs, prices, addresses) so history never changes when the
 * catalogue does.
 */
export const commerceSchema = defineSchema('commerce', (k: ColumnKit) => {
  const products = k.table(
    'commerce_products',
    {
      id: k.id(),
      handle: k.text('handle').notNull(),
      title: k.text('title').notNull(),
      description: k.text('description'),
      status: k.text('status').$type<ProductStatus>().notNull(),
      options: k.json<ProductOption[]>('options').notNull(),
      /** Core media library ids. */
      thumbnailId: k.text('thumbnail_id'),
      imageIds: k.json<string[]>('image_ids').notNull(),
      metadata: k.json<Record<string, unknown>>('metadata').notNull(),
      ...timestamps(k),
    },
    (t) => [
      k.uniqueIndex('commerce_products_handle_uq').on(t.handle),
      k.index('commerce_products_status_idx').on(t.status, t.createdAt),
    ],
  );

  const variants = k.table(
    'commerce_product_variants',
    {
      id: k.id(),
      productId: k
        .text('product_id')
        .notNull()
        .references(() => products.id, { onDelete: 'cascade' }),
      sku: k.text('sku').notNull(),
      title: k.text('title').notNull(),
      /** Option name -> value, e.g. { Size: 'M', Color: 'Blue' }. */
      options: k.json<Record<string, string>>('options').notNull(),
      position: k.integer('position').notNull().default(0),
      /** When false, stock is not tracked (digital goods, services). */
      manageInventory: k.boolean('manage_inventory').notNull().default(true),
      allowBackorder: k.boolean('allow_backorder').notNull().default(false),
      metadata: k.json<Record<string, unknown>>('metadata').notNull(),
      ...timestamps(k),
    },
    (t) => [
      k.uniqueIndex('commerce_variants_sku_uq').on(t.sku),
      k.index('commerce_variants_product_idx').on(t.productId, t.position),
    ],
  );

  /** A variant's price container; future price lists and rules attach here. */
  const priceSets = k.table(
    'commerce_price_sets',
    {
      id: k.id(),
      variantId: k
        .text('variant_id')
        .notNull()
        .references(() => variants.id, { onDelete: 'cascade' }),
      ...timestamps(k),
    },
    (t) => [k.uniqueIndex('commerce_price_sets_variant_uq').on(t.variantId)],
  );

  const prices = k.table(
    'commerce_prices',
    {
      id: k.id(),
      priceSetId: k
        .text('price_set_id')
        .notNull()
        .references(() => priceSets.id, { onDelete: 'cascade' }),
      currency: k.text('currency').notNull(),
      amount: k.bigint('amount').notNull(),
      /** Optional "was" price for strike-through display. */
      compareAtAmount: k.bigint('compare_at_amount'),
      ...timestamps(k),
    },
    (t) => [k.uniqueIndex('commerce_prices_set_currency_uq').on(t.priceSetId, t.currency)],
  );

  const inventoryItems = k.table(
    'commerce_inventory_items',
    {
      id: k.id(),
      variantId: k
        .text('variant_id')
        .notNull()
        .references(() => variants.id, { onDelete: 'cascade' }),
      /** Units physically on hand. */
      stockedQuantity: k.integer('stocked_quantity').notNull().default(0),
      /** Units held by pending checkouts. Available = stocked - reserved. */
      reservedQuantity: k.integer('reserved_quantity').notNull().default(0),
      ...timestamps(k),
    },
    (t) => [k.uniqueIndex('commerce_inventory_variant_uq').on(t.variantId)],
  );

  const customers = k.table(
    'commerce_customers',
    {
      id: k.id(),
      /** Lower-cased. */
      email: k.text('email').notNull(),
      firstName: k.text('first_name'),
      lastName: k.text('last_name'),
      phone: k.text('phone'),
      metadata: k.json<Record<string, unknown>>('metadata').notNull(),
      ...timestamps(k),
    },
    (t) => [k.uniqueIndex('commerce_customers_email_uq').on(t.email)],
  );

  const shippingOptions = k.table('commerce_shipping_options', {
    id: k.id(),
    name: k.text('name').notNull(),
    /** Fulfillment provider id (`manual` is built in). */
    provider: k.text('provider').notNull(),
    /** Flat price per currency, in minor units. */
    prices: k.json<Record<string, number>>('prices').notNull(),
    enabled: k.boolean('enabled').notNull().default(true),
    metadata: k.json<Record<string, unknown>>('metadata').notNull(),
    ...timestamps(k),
  });

  const discounts = k.table(
    'commerce_discounts',
    {
      id: k.id(),
      /** Upper-cased. */
      code: k.text('code').notNull(),
      type: k.text('type').$type<DiscountType>().notNull(),
      /** Percent (1-100) or a fixed amount in minor units of `currency`. */
      value: k.bigint('value').notNull(),
      currency: k.text('currency'),
      minSubtotal: k.bigint('min_subtotal'),
      usageLimit: k.integer('usage_limit'),
      usageCount: k.integer('usage_count').notNull().default(0),
      startsAt: k.timestamp('starts_at'),
      endsAt: k.timestamp('ends_at'),
      enabled: k.boolean('enabled').notNull().default(true),
      ...timestamps(k),
    },
    (t) => [k.uniqueIndex('commerce_discounts_code_uq').on(t.code)],
  );

  const carts = k.table(
    'commerce_carts',
    {
      id: k.id(),
      currency: k.text('currency').notNull(),
      status: k.text('status').$type<CartStatus>().notNull(),
      email: k.text('email'),
      customerId: k.text('customer_id').references(() => customers.id, { onDelete: 'set null' }),
      shippingAddress: k.json<Address>('shipping_address'),
      billingAddress: k.json<Address>('billing_address'),
      shippingOptionId: k
        .text('shipping_option_id')
        .references(() => shippingOptions.id, { onDelete: 'set null' }),
      discountId: k.text('discount_id').references(() => discounts.id, { onDelete: 'set null' }),
      completedAt: k.timestamp('completed_at'),
      metadata: k.json<Record<string, unknown>>('metadata').notNull(),
      ...timestamps(k),
    },
    (t) => [k.index('commerce_carts_status_idx').on(t.status, t.updatedAt)],
  );

  const lineItems = k.table(
    'commerce_cart_line_items',
    {
      id: k.id(),
      cartId: k
        .text('cart_id')
        .notNull()
        .references(() => carts.id, { onDelete: 'cascade' }),
      variantId: k
        .text('variant_id')
        .notNull()
        .references(() => variants.id, { onDelete: 'cascade' }),
      quantity: k.integer('quantity').notNull(),
      ...timestamps(k),
    },
    (t) => [k.uniqueIndex('commerce_line_items_cart_variant_uq').on(t.cartId, t.variantId)],
  );

  const orders = k.table(
    'commerce_orders',
    {
      id: k.id(),
      /** Human-friendly sequential number (#1000, #1001, ...). */
      displayId: k.integer('display_id').notNull(),
      cartId: k.text('cart_id').notNull(),
      customerId: k.text('customer_id').references(() => customers.id, { onDelete: 'set null' }),
      email: k.text('email').notNull(),
      currency: k.text('currency').notNull(),
      status: k.text('status').$type<OrderStatus>().notNull(),
      paymentStatus: k.text('payment_status').$type<OrderPaymentStatus>().notNull(),
      fulfillmentStatus: k.text('fulfillment_status').$type<FulfillmentStatus>().notNull(),
      subtotal: k.bigint('subtotal').notNull(),
      discountTotal: k.bigint('discount_total').notNull(),
      shippingTotal: k.bigint('shipping_total').notNull(),
      taxTotal: k.bigint('tax_total').notNull(),
      total: k.bigint('total').notNull(),
      shippingAddress: k.json<Address>('shipping_address'),
      billingAddress: k.json<Address>('billing_address'),
      shippingMethod: k.json<ShippingMethodSnapshot>('shipping_method'),
      discount: k.json<DiscountSnapshot>('discount'),
      /** SHA-256 of the token that lets a guest shopper read this order. */
      accessTokenHash: k.text('access_token_hash').notNull(),
      placedAt: k.timestamp('placed_at'),
      canceledAt: k.timestamp('canceled_at'),
      completedAt: k.timestamp('completed_at'),
      /** Pending orders only: when the payment window closes and held stock is released. */
      expiresAt: k.timestamp('expires_at'),
      cancelReason: k.text('cancel_reason'),
      metadata: k.json<Record<string, unknown>>('metadata').notNull(),
      ...timestamps(k),
    },
    (t) => [
      k.uniqueIndex('commerce_orders_display_id_uq').on(t.displayId),
      k.index('commerce_orders_cart_idx').on(t.cartId),
      k.index('commerce_orders_status_idx').on(t.status, t.createdAt),
      k.index('commerce_orders_expiry_idx').on(t.status, t.expiresAt),
      k.index('commerce_orders_customer_idx').on(t.customerId, t.createdAt),
    ],
  );

  const orderLineItems = k.table(
    'commerce_order_line_items',
    {
      id: k.id(),
      orderId: k
        .text('order_id')
        .notNull()
        .references(() => orders.id, { onDelete: 'cascade' }),
      /** Null once the variant is deleted; the snapshot below remains. */
      variantId: k.text('variant_id').references(() => variants.id, { onDelete: 'set null' }),
      productId: k.text('product_id'),
      title: k.text('title').notNull(),
      variantTitle: k.text('variant_title').notNull(),
      sku: k.text('sku').notNull(),
      quantity: k.integer('quantity').notNull(),
      unitPrice: k.bigint('unit_price').notNull(),
      total: k.bigint('total').notNull(),
    },
    (t) => [
      k.index('commerce_order_lines_order_idx').on(t.orderId),
      k.index('commerce_order_lines_variant_idx').on(t.variantId),
    ],
  );

  /** Stock held for a pending order, released on expiry or committed on payment. */
  const reservations = k.table(
    'commerce_reservations',
    {
      id: k.id(),
      inventoryItemId: k
        .text('inventory_item_id')
        .notNull()
        .references(() => inventoryItems.id, { onDelete: 'cascade' }),
      orderId: k
        .text('order_id')
        .notNull()
        .references(() => orders.id, { onDelete: 'cascade' }),
      quantity: k.integer('quantity').notNull(),
      expiresAt: k.timestamp('expires_at').notNull(),
      createdAt: k
        .timestamp('created_at')
        .notNull()
        .$defaultFn(() => new Date()),
    },
    (t) => [
      k.index('commerce_reservations_order_idx').on(t.orderId),
      k.index('commerce_reservations_expiry_idx').on(t.expiresAt),
    ],
  );

  const payments = k.table(
    'commerce_payments',
    {
      id: k.id(),
      orderId: k
        .text('order_id')
        .notNull()
        .references(() => orders.id, { onDelete: 'cascade' }),
      provider: k.text('provider').notNull(),
      amount: k.bigint('amount').notNull(),
      currency: k.text('currency').notNull(),
      status: k.text('status').$type<PaymentStatus>().notNull(),
      /** The provider's id for this payment (e.g. a Paystack reference). */
      reference: k.text('reference').notNull(),
      redirectUrl: k.text('redirect_url'),
      error: k.text('error'),
      data: k.json<Record<string, unknown>>('data').notNull(),
      capturedAt: k.timestamp('captured_at'),
      ...timestamps(k),
    },
    (t) => [
      k.uniqueIndex('commerce_payments_provider_reference_uq').on(t.provider, t.reference),
      k.index('commerce_payments_order_idx').on(t.orderId),
    ],
  );

  const fulfillments = k.table(
    'commerce_fulfillments',
    {
      id: k.id(),
      orderId: k
        .text('order_id')
        .notNull()
        .references(() => orders.id, { onDelete: 'cascade' }),
      provider: k.text('provider').notNull(),
      status: k
        .text('status')
        .$type<'fulfilled' | 'shipped' | 'delivered' | 'canceled'>()
        .notNull(),
      trackingNumber: k.text('tracking_number'),
      trackingUrl: k.text('tracking_url'),
      data: k.json<Record<string, unknown>>('data').notNull(),
      shippedAt: k.timestamp('shipped_at'),
      deliveredAt: k.timestamp('delivered_at'),
      ...timestamps(k),
    },
    (t) => [k.index('commerce_fulfillments_order_idx').on(t.orderId)],
  );

  /** Named counters (order numbers), incremented under the row lock of an UPDATE. */
  const counters = k.table('commerce_counters', {
    name: k.text('name').primaryKey(),
    value: k.integer('value').notNull(),
  });

  return {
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
  };
});

export type CommerceTables = ReturnType<typeof commerceSchema.build>;
export type ProductRow = CommerceTables['products']['$inferSelect'];
export type VariantRow = CommerceTables['variants']['$inferSelect'];
export type PriceRow = CommerceTables['prices']['$inferSelect'];
export type InventoryItemRow = CommerceTables['inventoryItems']['$inferSelect'];
export type CustomerRow = CommerceTables['customers']['$inferSelect'];
export type ShippingOptionRow = CommerceTables['shippingOptions']['$inferSelect'];
export type DiscountRow = CommerceTables['discounts']['$inferSelect'];
export type CartRow = CommerceTables['carts']['$inferSelect'];
export type LineItemRow = CommerceTables['lineItems']['$inferSelect'];
export type OrderRow = CommerceTables['orders']['$inferSelect'];
export type OrderLineItemRow = CommerceTables['orderLineItems']['$inferSelect'];
export type PaymentRow = CommerceTables['payments']['$inferSelect'];
export type FulfillmentRow = CommerceTables['fulfillments']['$inferSelect'];
