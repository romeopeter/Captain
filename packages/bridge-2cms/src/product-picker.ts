import type { CatalogService, CommerceTables } from '@cpt/commerce';
import { defineFieldType, type ReferenceLoader } from '@cpt/content';
import type { DatabaseManager } from '@cpt/core';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';

const PRODUCT_ID = /^prod_[0-9A-HJKMNP-TV-Z]{26}$/;

function ids(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/**
 * The Product Picker field type: lets editors embed buyable products in any content type (landing
 * pages, blog posts, product stories).
 *
 * It is an ordinary content field type with reference kind `product`, so the content engine
 * handles everything generically: ids are validated against the commerce catalog on save, indexed
 * for reverse lookups, populated with live storefront data (`?populate=`), and removed from content
 * when commerce emits `product.deleted`. When the bridge is disabled the type is unregistered and
 * such fields become *unavailable* (hidden, values preserved) instead of breaking content.
 */
export function productPickerField(deps: { db: DatabaseManager; tables: CommerceTables }) {
  return defineFieldType({
    type: 'product-picker',
    label: 'Product picker',
    description: 'Buyable products from the commerce catalog, single or multiple.',
    options: z.object({
      multiple: z.boolean().optional(),
      max: z.int().min(1).max(100).optional(),
    }),
    value(options, ctx) {
      const id = z.string().regex(PRODUCT_ID, 'Not a product id.');
      if (!options.multiple) return id;
      let list = z
        .array(id)
        .max(options.max ?? 50)
        .refine((values) => new Set(values).size === values.length, 'Products must be unique.');
      if (ctx.required) list = list.min(1);
      return list;
    },
    references: {
      kind: 'product',
      deletedEvent: 'product.deleted',
      extract: ids,
      remove(value, removed) {
        if (typeof value === 'string') return removed.has(value) ? null : value;
        return Array.isArray(value)
          ? value.filter((item) => !(typeof item === 'string' && removed.has(item)))
          : value;
      },
      async validate(candidates) {
        const { products } = deps.tables;
        const rows = await deps.db.current
          .select({ id: products.id })
          .from(products)
          .where(inArray(products.id, [...candidates]));
        const found = new Set(rows.map((row) => row.id));
        return new Set(candidates.filter((id) => !found.has(id)));
      },
    },
  });
}

/**
 * Populates product references with storefront data (published products only), priced in the
 * request's `?currency=` (default: the store's default currency).
 */
export function productLoader(catalog: CatalogService): ReferenceLoader {
  return (productIds, context) =>
    catalog.storeByIds(productIds, context.query.currency ?? catalog.options.defaultCurrency);
}
