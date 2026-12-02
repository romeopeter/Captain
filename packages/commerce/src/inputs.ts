import { ValidationError } from '@cpt/core';
import { z } from '@hono/zod-openapi';
import { AddressSchema, currencyCode, moneyAmount } from './dto.js';

const SKU_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
const HANDLE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const record = z.record(z.string(), z.unknown());

export const PriceInputSchema = z
  .object({
    currency: currencyCode,
    amount: moneyAmount,
    compareAtAmount: moneyAmount.nullable().optional(),
  })
  .openapi('PriceInput');

export const VariantInputSchema = z
  .object({
    sku: z.string().trim().regex(SKU_PATTERN, 'SKUs use letters, digits, ".", "_" or "-".'),
    title: z.string().trim().min(1).max(200).optional(),
    options: z.record(z.string(), z.string()).optional(),
    manageInventory: z.boolean().optional(),
    allowBackorder: z.boolean().optional(),
    prices: z.array(PriceInputSchema).max(50).optional(),
    stockedQuantity: z.int().min(0).max(100_000_000).optional(),
    metadata: record.optional(),
  })
  .openapi('VariantInput');

export const VariantUpdateSchema = VariantInputSchema.omit({ stockedQuantity: true })
  .partial()
  .openapi('VariantUpdate');

const productFields = {
  handle: z.string().regex(HANDLE_PATTERN, 'Use lowercase letters, digits and hyphens.').max(120),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(20_000).nullable(),
  status: z.enum(['draft', 'published', 'archived']),
  options: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(50),
        values: z.array(z.string().trim().min(1).max(100)).min(1).max(100),
      }),
    )
    .max(5),
  thumbnailId: z.string().nullable(),
  imageIds: z.array(z.string()).max(50),
  metadata: record,
};

export const ProductInputSchema = z
  .object({
    ...productFields,
    handle: productFields.handle.optional(),
    description: productFields.description.optional(),
    status: productFields.status.optional(),
    options: productFields.options.optional(),
    thumbnailId: productFields.thumbnailId.optional(),
    imageIds: productFields.imageIds.optional(),
    metadata: productFields.metadata.optional(),
    variants: z.array(VariantInputSchema).min(1).max(100),
  })
  .openapi('ProductInput');

export const ProductUpdateSchema = z.object(productFields).partial().openapi('ProductUpdate');

export const DiscountInputSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{3,40}$/, 'Codes are 3-40 letters, digits, "_" or "-".')
      .transform((code) => code.toUpperCase()),
    type: z.enum(['percentage', 'fixed']),
    value: z.int().min(1).max(Number.MAX_SAFE_INTEGER),
    currency: currencyCode.nullable().optional(),
    minSubtotal: moneyAmount.nullable().optional(),
    usageLimit: z.int().min(1).nullable().optional(),
    startsAt: z.iso.datetime({ offset: true }).nullable().optional(),
    endsAt: z.iso.datetime({ offset: true }).nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .openapi('DiscountInput');

export const ShippingOptionInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    provider: z.string().min(1).max(50).optional(),
    prices: z.record(z.string(), moneyAmount),
    enabled: z.boolean().optional(),
    metadata: record.optional(),
  })
  .openapi('ShippingOptionInput');

export const CartUpdateSchema = z
  .object({
    email: z.email().max(254).nullable().optional(),
    shippingAddress: AddressSchema.nullable().optional(),
    billingAddress: AddressSchema.nullable().optional(),
    shippingOptionId: z.string().nullable().optional(),
    metadata: record.optional(),
  })
  .openapi('CartUpdate');

export type PriceInput = z.input<typeof PriceInputSchema>;
export type VariantInput = z.input<typeof VariantInputSchema>;
export type VariantUpdate = z.input<typeof VariantUpdateSchema>;
export type ProductInput = z.input<typeof ProductInputSchema>;
export type ProductUpdate = z.input<typeof ProductUpdateSchema>;
export type DiscountInput = z.input<typeof DiscountInputSchema>;
export type ShippingOptionInput = z.input<typeof ShippingOptionInputSchema>;
export type CartUpdate = z.input<typeof CartUpdateSchema>;

/** Parses service input, turning Zod issues into a ValidationError. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw ValidationError.fromZod(result.error);
  return result.data;
}
