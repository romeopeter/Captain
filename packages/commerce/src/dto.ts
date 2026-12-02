import { z } from '@hono/zod-openapi';

/**
 * Data-transfer objects of the commerce API. Money is always `{ amount, currency }`-style integers
 * in minor units (150000 NGN = ₦1,500.00).
 */

export const moneyAmount = z.int().min(0).max(Number.MAX_SAFE_INTEGER);
export const currencyCode = z
  .string()
  .regex(/^[A-Za-z]{3}$/, 'Use an ISO 4217 currency code.')
  .transform((value) => value.toUpperCase());

export const AddressSchema = z
  .object({
    firstName: z.string().trim().min(1).max(100),
    lastName: z.string().trim().min(1).max(100),
    line1: z.string().trim().min(1).max(200),
    line2: z.string().trim().max(200).nullable().optional(),
    city: z.string().trim().min(1).max(100),
    state: z.string().trim().max(100).nullable().optional(),
    postalCode: z.string().trim().max(20).nullable().optional(),
    country: z
      .string()
      .regex(/^[A-Za-z]{2}$/, 'Use an ISO 3166-1 alpha-2 country code.')
      .transform((value) => value.toUpperCase()),
    phone: z.string().trim().max(30).nullable().optional(),
  })
  .openapi('Address');

export const MediaRefSchema = z
  .object({
    id: z.string(),
    url: z.string(),
    alt: z.string().nullable(),
    width: z.number().nullable(),
    height: z.number().nullable(),
  })
  .openapi('CommerceMediaRef');

export const PriceSchema = z
  .object({
    currency: z.string(),
    amount: z.number().int(),
    compareAtAmount: z.number().int().nullable(),
  })
  .openapi('Price');

export const InventoryLevelSchema = z
  .object({
    stockedQuantity: z.number().int(),
    reservedQuantity: z.number().int(),
    availableQuantity: z.number().int(),
  })
  .openapi('InventoryLevel');

export const VariantSchema = z
  .object({
    id: z.string(),
    productId: z.string(),
    sku: z.string(),
    title: z.string(),
    options: z.record(z.string(), z.string()),
    position: z.number().int(),
    manageInventory: z.boolean(),
    allowBackorder: z.boolean(),
    prices: z.array(PriceSchema),
    inventory: InventoryLevelSchema.nullable(),
    metadata: z.record(z.string(), z.unknown()),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('ProductVariant');

export const ProductSchema = z
  .object({
    id: z.string(),
    handle: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    status: z.enum(['draft', 'published', 'archived']),
    options: z.array(z.object({ name: z.string(), values: z.array(z.string()) })),
    thumbnail: MediaRefSchema.nullable(),
    images: z.array(MediaRefSchema),
    variants: z.array(VariantSchema),
    metadata: z.record(z.string(), z.unknown()),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Product');

export const StoreVariantSchema = z
  .object({
    id: z.string(),
    sku: z.string(),
    title: z.string(),
    options: z.record(z.string(), z.string()),
    price: PriceSchema.nullable(),
    inStock: z.boolean(),
  })
  .openapi('StoreProductVariant');

export const StoreProductSchema = z
  .object({
    id: z.string(),
    handle: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    options: z.array(z.object({ name: z.string(), values: z.array(z.string()) })),
    thumbnail: MediaRefSchema.nullable(),
    images: z.array(MediaRefSchema),
    variants: z.array(StoreVariantSchema),
    priceRange: z
      .object({ min: z.number().int(), max: z.number().int(), currency: z.string() })
      .nullable(),
    /** Present when `?expand=` was requested: one key per expansion (null when nothing applies). */
    expanded: z.record(z.string(), z.unknown()).optional(),
  })
  .openapi('StoreProduct');

export const TotalsSchema = z
  .object({
    subtotal: z.number().int(),
    discountTotal: z.number().int(),
    shippingTotal: z.number().int(),
    taxTotal: z.number().int(),
    total: z.number().int(),
  })
  .openapi('Totals');

export const CartItemSchema = z
  .object({
    id: z.string(),
    variantId: z.string(),
    productId: z.string(),
    title: z.string(),
    variantTitle: z.string(),
    sku: z.string(),
    thumbnail: MediaRefSchema.nullable(),
    quantity: z.number().int(),
    unitPrice: z.number().int().nullable(),
    total: z.number().int().nullable(),
    /** False when the item cannot be bought (no price in the cart currency, unpublished, out of stock). */
    available: z.boolean(),
    problem: z.string().nullable(),
  })
  .openapi('CartItem');

export const CartSchema = z
  .object({
    id: z.string(),
    currency: z.string(),
    status: z.enum(['active', 'completed']),
    email: z.string().nullable(),
    customerId: z.string().nullable(),
    shippingAddress: AddressSchema.nullable(),
    billingAddress: AddressSchema.nullable(),
    shippingOption: z
      .object({ id: z.string(), name: z.string(), amount: z.number().int().nullable() })
      .nullable(),
    discount: z
      .object({ code: z.string(), type: z.enum(['percentage', 'fixed']), value: z.number().int() })
      .nullable(),
    items: z.array(CartItemSchema),
    itemCount: z.number().int(),
    totals: TotalsSchema,
    completedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Cart');

export const ShippingOptionSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    provider: z.string(),
    prices: z.record(z.string(), z.number().int()),
    enabled: z.boolean(),
    metadata: z.record(z.string(), z.unknown()),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('ShippingOption');

export const StoreShippingOptionSchema = z
  .object({ id: z.string(), name: z.string(), amount: z.number().int(), currency: z.string() })
  .openapi('StoreShippingOption');

export const DiscountSchema = z
  .object({
    id: z.string(),
    code: z.string(),
    type: z.enum(['percentage', 'fixed']),
    value: z.number().int(),
    currency: z.string().nullable(),
    minSubtotal: z.number().int().nullable(),
    usageLimit: z.number().int().nullable(),
    usageCount: z.number().int(),
    startsAt: z.string().nullable(),
    endsAt: z.string().nullable(),
    enabled: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Discount');

export const PaymentSchema = z
  .object({
    id: z.string(),
    provider: z.string(),
    amount: z.number().int(),
    currency: z.string(),
    status: z.enum([
      'pending',
      'requires_action',
      'authorized',
      'captured',
      'failed',
      'canceled',
      'refunded',
    ]),
    reference: z.string(),
    redirectUrl: z.string().nullable(),
    error: z.string().nullable(),
    capturedAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi('Payment');

export const FulfillmentSchema = z
  .object({
    id: z.string(),
    provider: z.string(),
    status: z.enum(['fulfilled', 'shipped', 'delivered', 'canceled']),
    trackingNumber: z.string().nullable(),
    trackingUrl: z.string().nullable(),
    shippedAt: z.string().nullable(),
    deliveredAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi('Fulfillment');

export const OrderItemSchema = z
  .object({
    id: z.string(),
    variantId: z.string().nullable(),
    productId: z.string().nullable(),
    title: z.string(),
    variantTitle: z.string(),
    sku: z.string(),
    quantity: z.number().int(),
    unitPrice: z.number().int(),
    total: z.number().int(),
  })
  .openapi('OrderItem');

export const OrderSchema = z
  .object({
    id: z.string(),
    displayId: z.number().int(),
    email: z.string(),
    customerId: z.string().nullable(),
    currency: z.string(),
    status: z.enum(['pending', 'confirmed', 'completed', 'canceled']),
    paymentStatus: z.enum(['awaiting', 'authorized', 'captured', 'failed', 'canceled', 'refunded']),
    fulfillmentStatus: z.enum(['not_fulfilled', 'fulfilled', 'shipped', 'delivered']),
    items: z.array(OrderItemSchema),
    totals: TotalsSchema,
    shippingAddress: AddressSchema.nullable(),
    billingAddress: AddressSchema.nullable(),
    shippingMethod: z
      .object({
        optionId: z.string(),
        name: z.string(),
        provider: z.string(),
        amount: z.number().int(),
      })
      .nullable(),
    discount: z
      .object({
        id: z.string(),
        code: z.string(),
        type: z.enum(['percentage', 'fixed']),
        value: z.number().int(),
      })
      .nullable(),
    payments: z.array(PaymentSchema),
    fulfillments: z.array(FulfillmentSchema),
    placedAt: z.string().nullable(),
    canceledAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    cancelReason: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Order');

export const CustomerSchema = z
  .object({
    id: z.string(),
    email: z.string(),
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    phone: z.string().nullable(),
    orderCount: z.number().int(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Customer');

export type MediaRef = z.infer<typeof MediaRefSchema>;
export type PriceDto = z.infer<typeof PriceSchema>;
export type InventoryLevelDto = z.infer<typeof InventoryLevelSchema>;
export type VariantDto = z.infer<typeof VariantSchema>;
export type ProductDto = z.infer<typeof ProductSchema>;
export type StoreVariantDto = z.infer<typeof StoreVariantSchema>;
export type StoreProductDto = z.infer<typeof StoreProductSchema>;
export type TotalsDto = z.infer<typeof TotalsSchema>;
export type CartItemDto = z.infer<typeof CartItemSchema>;
export type CartDto = z.infer<typeof CartSchema>;
export type ShippingOptionDto = z.infer<typeof ShippingOptionSchema>;
export type StoreShippingOptionDto = z.infer<typeof StoreShippingOptionSchema>;
export type DiscountDto = z.infer<typeof DiscountSchema>;
export type PaymentDto = z.infer<typeof PaymentSchema>;
export type FulfillmentDto = z.infer<typeof FulfillmentSchema>;
export type OrderItemDto = z.infer<typeof OrderItemSchema>;
export type OrderDto = z.infer<typeof OrderSchema>;
export type CustomerDto = z.infer<typeof CustomerSchema>;
