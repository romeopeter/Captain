import {
  type CoreTables,
  CptError,
  type DatabaseManager,
  ModuleError,
  NotFoundError,
  newId,
  ValidationError,
} from '@cpt/core';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { CartRow, CommerceTables, DiscountRow, ShippingOptionRow } from '../db/schema.js';
import type { CartDto, CartItemDto, StoreShippingOptionDto, TotalsDto } from '../dto.js';
import { type CartUpdate, CartUpdateSchema, parse } from '../inputs.js';
import type { CommerceOptions } from '../options.js';
import { iso, loadMedia } from '../util.js';
import type { CatalogService } from './catalog.js';
import type { DiscountService } from './discounts.js';
import { type InventoryService, insufficientStock } from './inventory.js';
import type { ShippingService } from './shipping.js';
import { computeTotals } from './totals.js';

export const MAX_LINE_QUANTITY = 1000;

/** A cart line resolved against the live catalogue. */
export interface ResolvedLine {
  lineId: string;
  variantId: string;
  productId: string;
  title: string;
  variantTitle: string;
  sku: string;
  quantity: number;
  unitPrice: number | null;
  problem: string | null;
  /** True when the only problem is a (possibly temporary) stock shortage. */
  shortage: boolean;
}

/** Everything checkout needs to know about a cart, computed from live data. */
export interface CartView {
  row: CartRow;
  lines: ResolvedLine[];
  discount: DiscountRow | null;
  shipping: { option: ShippingOptionRow; amount: number } | null;
  totals: TotalsDto;
  dto: CartDto;
}

/**
 * Carts never store prices: totals are recomputed from the current catalogue on every read, so a
 * price change is reflected immediately and the only frozen prices are those on placed orders.
 */
export class CartService {
  readonly #db: DatabaseManager;
  readonly #t: CommerceTables;
  readonly #core: CoreTables;
  readonly #options: CommerceOptions;
  readonly #catalog: CatalogService;
  readonly #inventory: InventoryService;
  readonly #discounts: DiscountService;
  readonly #shipping: ShippingService;

  constructor(deps: {
    db: DatabaseManager;
    tables: CommerceTables;
    core: CoreTables;
    options: CommerceOptions;
    catalog: CatalogService;
    inventory: InventoryService;
    discounts: DiscountService;
    shipping: ShippingService;
  }) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#core = deps.core;
    this.#options = deps.options;
    this.#catalog = deps.catalog;
    this.#inventory = deps.inventory;
    this.#discounts = deps.discounts;
    this.#shipping = deps.shipping;
  }

  async create(
    input: { currency?: string | undefined; email?: string | null | undefined } = {},
  ): Promise<CartDto> {
    const currency = this.#catalog.assertCurrency(input.currency ?? this.#options.defaultCurrency);
    const id = newId('cart');
    await this.#db.current.insert(this.#t.carts).values({
      id,
      currency,
      status: 'active',
      email: input.email?.trim().toLowerCase() ?? null,
      metadata: {},
    });
    return this.get(id);
  }

  async get(id: string): Promise<CartDto> {
    return (await this.view(id)).dto;
  }

  async addItem(cartId: string, variantId: string, quantity: number): Promise<CartDto> {
    assertQuantity(quantity, 1);
    await this.#db.transaction(async () => {
      const cart = await this.#activeCart(cartId);
      const [existing] = await this.#db.current
        .select()
        .from(this.#t.lineItems)
        .where(
          and(eq(this.#t.lineItems.cartId, cartId), eq(this.#t.lineItems.variantId, variantId)),
        );
      const total = (existing?.quantity ?? 0) + quantity;
      assertQuantity(total, 1);
      await this.#assertPurchasable(cart.currency, variantId, total);
      await this.#db.current
        .insert(this.#t.lineItems)
        .values({ id: newId('line'), cartId, variantId, quantity })
        .onConflictDoUpdate({
          target: [this.#t.lineItems.cartId, this.#t.lineItems.variantId],
          set: {
            quantity: sql`${this.#t.lineItems.quantity} + ${quantity}`,
            updatedAt: new Date(),
          },
        });
      await this.#touch(cartId);
    });
    return this.get(cartId);
  }

  /** Sets a line's quantity; 0 removes it. */
  async updateItem(cartId: string, lineId: string, quantity: number): Promise<CartDto> {
    assertQuantity(quantity, 0);
    await this.#db.transaction(async () => {
      const cart = await this.#activeCart(cartId);
      const [line] = await this.#db.current
        .select()
        .from(this.#t.lineItems)
        .where(and(eq(this.#t.lineItems.id, lineId), eq(this.#t.lineItems.cartId, cartId)));
      if (line === undefined) throw new NotFoundError('Line item not found.');
      if (quantity === 0) {
        await this.#db.current.delete(this.#t.lineItems).where(eq(this.#t.lineItems.id, lineId));
      } else {
        await this.#assertPurchasable(cart.currency, line.variantId, quantity);
        await this.#db.current
          .update(this.#t.lineItems)
          .set({ quantity })
          .where(eq(this.#t.lineItems.id, lineId));
      }
      await this.#touch(cartId);
    });
    return this.get(cartId);
  }

  async removeItem(cartId: string, lineId: string): Promise<CartDto> {
    return this.updateItem(cartId, lineId, 0);
  }

  async update(cartId: string, input: CartUpdate): Promise<CartDto> {
    const parsed = parse(CartUpdateSchema, input);
    await this.#db.transaction(async () => {
      const cart = await this.#activeCart(cartId);
      const values: Partial<CartRow> = {};
      if (parsed.email !== undefined) values.email = parsed.email?.toLowerCase() ?? null;
      if (parsed.shippingAddress !== undefined) values.shippingAddress = parsed.shippingAddress;
      if (parsed.billingAddress !== undefined) values.billingAddress = parsed.billingAddress;
      if (parsed.metadata !== undefined) values.metadata = parsed.metadata;
      if (parsed.shippingOptionId !== undefined) {
        if (parsed.shippingOptionId !== null) {
          const view = await this.view(cartId);
          const priced = await this.#shipping.priceFor(parsed.shippingOptionId, {
            currency: cart.currency,
            subtotal: view.totals.subtotal,
            itemCount: view.dto.itemCount,
          });
          if (priced === null) {
            throw new ValidationError('This shipping option is not available for the cart.', [
              { path: 'shippingOptionId', message: 'Not available for this cart or currency.' },
            ]);
          }
        }
        values.shippingOptionId = parsed.shippingOptionId;
      }
      if (Object.keys(values).length > 0) {
        await this.#db.current
          .update(this.#t.carts)
          .set(values)
          .where(eq(this.#t.carts.id, cartId));
      }
    });
    return this.get(cartId);
  }

  async applyDiscount(cartId: string, code: string): Promise<CartDto> {
    await this.#db.transaction(async () => {
      const cart = await this.#activeCart(cartId);
      const view = await this.view(cartId);
      const discount = await this.#discounts.findApplicable(code, {
        currency: cart.currency,
        subtotal: view.totals.subtotal,
      });
      await this.#db.current
        .update(this.#t.carts)
        .set({ discountId: discount.id })
        .where(eq(this.#t.carts.id, cartId));
    });
    return this.get(cartId);
  }

  async removeDiscount(cartId: string): Promise<CartDto> {
    await this.#activeCart(cartId);
    await this.#db.current
      .update(this.#t.carts)
      .set({ discountId: null })
      .where(eq(this.#t.carts.id, cartId));
    return this.get(cartId);
  }

  async shippingOptions(cartId: string): Promise<StoreShippingOptionDto[]> {
    const view = await this.view(cartId);
    return this.#shipping.optionsFor({
      currency: view.row.currency,
      subtotal: view.totals.subtotal,
      itemCount: view.dto.itemCount,
    });
  }

  /** Resolves a cart against live prices, stock, discount rules and shipping. */
  async view(cartId: string): Promise<CartView> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.carts)
      .where(eq(this.#t.carts.id, cartId));
    if (row === undefined) throw new NotFoundError('Cart not found.');
    const { lineItems, variants, products } = this.#t;
    const items = await this.#db.current
      .select({ line: lineItems, variant: variants, product: products })
      .from(lineItems)
      .innerJoin(variants, eq(variants.id, lineItems.variantId))
      .innerJoin(products, eq(products.id, variants.productId))
      .where(eq(lineItems.cartId, cartId))
      .orderBy(lineItems.createdAt, lineItems.id);
    const variantIds = items.map((item) => item.variant.id);
    const [prices, stock, media] = await Promise.all([
      this.#catalog.pricesFor(variantIds, row.currency),
      this.#inventory.availability(variantIds),
      loadMedia(
        this.#db,
        this.#core,
        items.map((item) => item.product.thumbnailId ?? ''),
      ),
    ]);

    const lines: ResolvedLine[] = [];
    const itemDtos: CartItemDto[] = [];
    for (const { line, variant, product } of items) {
      const price = prices.get(variant.id);
      const level = stock.get(variant.id);
      let problem: string | null = null;
      let shortage = false;
      if (product.status !== 'published') problem = 'This product is no longer available.';
      else if (price === undefined) problem = `This item is not sold in ${row.currency}.`;
      else if (level?.manageInventory && !level.allowBackorder && level.available < line.quantity) {
        problem = `Only ${Math.max(level.available, 0)} left in stock.`;
        shortage = true;
      }
      const unitPrice = price?.amount ?? null;
      lines.push({
        lineId: line.id,
        variantId: variant.id,
        productId: product.id,
        title: product.title,
        variantTitle: variant.title,
        sku: variant.sku,
        quantity: line.quantity,
        unitPrice,
        problem,
        shortage,
      });
      itemDtos.push({
        id: line.id,
        variantId: variant.id,
        productId: product.id,
        title: product.title,
        variantTitle: variant.title,
        sku: variant.sku,
        thumbnail: product.thumbnailId === null ? null : (media.get(product.thumbnailId) ?? null),
        quantity: line.quantity,
        unitPrice,
        total: unitPrice === null ? null : unitPrice * line.quantity,
        available: problem === null,
        problem,
      });
    }

    const priced = lines.filter(
      (line): line is ResolvedLine & { unitPrice: number } => line.unitPrice !== null,
    );
    const merchandise = computeTotals(priced, null, 0);
    const itemCount = lines.reduce((sum, line) => sum + line.quantity, 0);

    let discount: DiscountRow | null = null;
    if (row.discountId !== null) {
      const [candidate] = await this.#db.current
        .select()
        .from(this.#t.discounts)
        .where(eq(this.#t.discounts.id, row.discountId));
      if (candidate !== undefined) {
        try {
          this.#discounts.assertApplicable(candidate, {
            currency: row.currency,
            subtotal: merchandise.subtotal,
          });
          discount = candidate;
        } catch {
          discount = null;
        }
      }
    }
    const shipping =
      row.shippingOptionId === null
        ? null
        : await this.#shipping.priceFor(row.shippingOptionId, {
            currency: row.currency,
            subtotal: merchandise.subtotal,
            itemCount,
          });
    const totals = computeTotals(priced, discount, shipping?.amount ?? 0);

    const dto: CartDto = {
      id: row.id,
      currency: row.currency,
      status: row.status,
      email: row.email,
      customerId: row.customerId,
      shippingAddress: row.shippingAddress,
      billingAddress: row.billingAddress,
      shippingOption:
        shipping === null
          ? null
          : { id: shipping.option.id, name: shipping.option.name, amount: shipping.amount },
      discount:
        discount === null
          ? null
          : { code: discount.code, type: discount.type, value: discount.value },
      items: itemDtos,
      itemCount,
      totals,
      completedAt: iso(row.completedAt),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
    return { row, lines, discount, shipping, totals, dto };
  }

  /** Locks the cart row for the rest of the transaction (checkout). */
  async lock(cartId: string): Promise<CartRow> {
    if (!this.#db.inTransaction)
      throw new ModuleError('carts.lock() must run inside a transaction.');
    const [row] = await this.#db.forUpdate(
      this.#db.current.select().from(this.#t.carts).where(eq(this.#t.carts.id, cartId)),
    );
    if (row === undefined) throw new NotFoundError('Cart not found.');
    return row;
  }

  async #activeCart(cartId: string): Promise<CartRow> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.carts)
      .where(eq(this.#t.carts.id, cartId));
    if (row === undefined) throw new NotFoundError('Cart not found.');
    if (row.status !== 'active') throw cartCompleted();
    return row;
  }

  async #touch(cartId: string): Promise<void> {
    await this.#db.current
      .update(this.#t.carts)
      .set({ updatedAt: new Date() })
      .where(eq(this.#t.carts.id, cartId));
  }

  /** Early, friendly validation when adding to the cart; checkout re-checks under locks. */
  async #assertPurchasable(currency: string, variantId: string, quantity: number): Promise<void> {
    const { variants, products } = this.#t;
    const [row] = await this.#db.current
      .select({ variant: variants, product: products })
      .from(variants)
      .innerJoin(products, eq(products.id, variants.productId))
      .where(inArray(variants.id, [variantId]));
    if (row === undefined || row.product.status !== 'published')
      throw new NotFoundError('This product is not available.');
    const prices = await this.#catalog.pricesFor([variantId], currency);
    if (!prices.has(variantId)) {
      throw new ValidationError(`This item is not sold in ${currency}.`, [
        { path: 'variantId', message: `No ${currency} price.` },
      ]);
    }
    const level = (await this.#inventory.availability([variantId])).get(variantId);
    if (level?.manageInventory && !level.allowBackorder && level.available < quantity) {
      throw insufficientStock([
        {
          path: variantId,
          message: `Only ${Math.max(level.available, 0)} of ${row.variant.sku} left.`,
        },
      ]);
    }
  }
}

export function cartCompleted(): CptError {
  return new CptError('This cart has already been checked out.', {
    status: 409,
    code: 'cart_completed',
    title: 'Cart completed',
  });
}

function assertQuantity(quantity: number, min: number): void {
  if (!Number.isInteger(quantity) || quantity < min || quantity > MAX_LINE_QUANTITY) {
    throw new ValidationError('Invalid quantity.', [
      { path: 'quantity', message: `Use a whole number between ${min} and ${MAX_LINE_QUANTITY}.` },
    ]);
  }
}
