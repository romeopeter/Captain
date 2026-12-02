import {
  CptError,
  type DatabaseManager,
  type EventBus,
  ModuleError,
  NotFoundError,
  newId,
  offsetOf,
  type Page,
  type PageRequest,
  type ProblemIssue,
  pageOf,
  ValidationError,
} from '@cpt/core';
import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { CommerceTables } from '../db/schema.js';
import { inChunks } from '../util.js';

export interface StockLine {
  variantId: string;
  quantity: number;
}

export interface InventoryDto {
  variantId: string;
  productId: string;
  sku: string;
  productTitle: string;
  variantTitle: string;
  manageInventory: boolean;
  allowBackorder: boolean;
  stockedQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
}

export interface Availability {
  available: number;
  manageInventory: boolean;
  allowBackorder: boolean;
}

/** 409 with one issue per line that cannot be satisfied. */
export function insufficientStock(issues: ProblemIssue[]): CptError {
  return new CptError('Some items do not have enough stock.', {
    status: 409,
    code: 'insufficient_stock',
    title: 'Insufficient stock',
    issues,
  });
}

/**
 * Stock levels and the reservation ledger.
 *
 * available = stocked - reserved. Checkout *reserves* (reserved += n) inside its transaction;
 * a successful payment *commits* (stocked -= n, reserved -= n); a failed or expired payment
 * *releases* (reserved -= n). Concurrency:
 *  - PostgreSQL: inventory rows are locked with SELECT ... FOR UPDATE, always in variant-id order,
 *    so two checkouts that share items lock them in the same order and cannot deadlock;
 *  - SQLite: the transaction already holds the database write lock (BEGIN IMMEDIATE + the
 *    kernel's write mutex), so read-check-update sequences cannot interleave.
 */
export class InventoryService {
  readonly #db: DatabaseManager;
  readonly #t: CommerceTables;
  readonly #events: EventBus;

  constructor(deps: { db: DatabaseManager; tables: CommerceTables; events: EventBus }) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#events = deps.events;
  }

  async list(request: PageRequest & { q?: string | undefined }): Promise<Page<InventoryDto>> {
    const { inventoryItems, variants, products } = this.#t;
    const where =
      request.q === undefined || request.q.trim() === ''
        ? undefined
        : this.#db.ilike(variants.sku, request.q.trim());
    const query = this.#db.current
      .select({ item: inventoryItems, variant: variants, product: products })
      .from(inventoryItems)
      .innerJoin(variants, eq(variants.id, inventoryItems.variantId))
      .innerJoin(products, eq(products.id, variants.productId))
      .where(where);
    const [rows, total] = await Promise.all([
      query
        .orderBy(desc(inventoryItems.updatedAt), asc(variants.sku))
        .limit(request.pageSize)
        .offset(offsetOf(request)),
      this.#db.current
        .select({ value: sql<number>`count(*)` })
        .from(inventoryItems)
        .innerJoin(variants, eq(variants.id, inventoryItems.variantId))
        .where(where),
    ]);
    return pageOf(
      rows.map(({ item, variant, product }) => ({
        variantId: variant.id,
        productId: product.id,
        sku: variant.sku,
        productTitle: product.title,
        variantTitle: variant.title,
        manageInventory: variant.manageInventory,
        allowBackorder: variant.allowBackorder,
        stockedQuantity: item.stockedQuantity,
        reservedQuantity: item.reservedQuantity,
        availableQuantity: item.stockedQuantity - item.reservedQuantity,
      })),
      Number(total[0]?.value ?? 0),
      request,
    );
  }

  /** Current availability (unlocked snapshot: for display and early checks, never for decisions). */
  async availability(variantIds: readonly string[]): Promise<Map<string, Availability>> {
    const { inventoryItems, variants } = this.#t;
    const rows = await inChunks(variantIds, (chunk) =>
      this.#db.current
        .select({ variant: variants, item: inventoryItems })
        .from(variants)
        .leftJoin(inventoryItems, eq(inventoryItems.variantId, variants.id))
        .where(inArray(variants.id, chunk)),
    );
    return new Map(
      rows.map(({ variant, item }) => [
        variant.id,
        {
          available: item === null ? 0 : item.stockedQuantity - item.reservedQuantity,
          manageInventory: variant.manageInventory,
          allowBackorder: variant.allowBackorder,
        },
      ]),
    );
  }

  /** Sets the on-hand quantity (`set`) or changes it by `delta`. Cannot go below what is reserved. */
  async adjust(
    variantId: string,
    change: { set: number } | { delta: number },
  ): Promise<InventoryDto> {
    await this.#db.transaction(async () => {
      const { inventoryItems } = this.#t;
      const [item] = await this.#db.forUpdate(
        this.#db.current
          .select()
          .from(inventoryItems)
          .where(eq(inventoryItems.variantId, variantId)),
      );
      if (item === undefined) throw new NotFoundError('Variant not found.');
      const next = 'set' in change ? change.set : item.stockedQuantity + change.delta;
      if (!Number.isInteger(next) || next < 0) {
        throw new ValidationError('Stock cannot be negative.', [
          { path: 'stockedQuantity', message: 'Must be >= 0.' },
        ]);
      }
      if (next < item.reservedQuantity) {
        throw insufficientStock([
          {
            path: variantId,
            message: `${item.reservedQuantity} units are held by pending checkouts; stock cannot drop below that.`,
          },
        ]);
      }
      await this.#db.current
        .update(inventoryItems)
        .set({ stockedQuantity: next })
        .where(eq(inventoryItems.id, item.id));
      await this.#events.emit('inventory.adjusted', {
        variantId,
        stockedQuantity: next,
        availableQuantity: next - item.reservedQuantity,
      });
    });
    return this.get(variantId);
  }

  async get(variantId: string): Promise<InventoryDto> {
    const { inventoryItems, variants, products } = this.#t;
    const [row] = await this.#db.current
      .select({ item: inventoryItems, variant: variants, product: products })
      .from(inventoryItems)
      .innerJoin(variants, eq(variants.id, inventoryItems.variantId))
      .innerJoin(products, eq(products.id, variants.productId))
      .where(eq(inventoryItems.variantId, variantId));
    if (row === undefined) throw new NotFoundError('Variant not found.');
    return {
      variantId,
      productId: row.product.id,
      sku: row.variant.sku,
      productTitle: row.product.title,
      variantTitle: row.variant.title,
      manageInventory: row.variant.manageInventory,
      allowBackorder: row.variant.allowBackorder,
      stockedQuantity: row.item.stockedQuantity,
      reservedQuantity: row.item.reservedQuantity,
      availableQuantity: row.item.stockedQuantity - row.item.reservedQuantity,
    };
  }

  /**
   * Holds stock for an order. Must run inside the checkout transaction: on any shortage it throws,
   * rolling back every reservation already made for the order.
   */
  async reserve(orderId: string, lines: readonly StockLine[], expiresAt: Date): Promise<void> {
    this.#assertTransaction('reserve');
    const { inventoryItems, variants, reservations } = this.#t;
    const variantRows = await this.#db.current
      .select()
      .from(variants)
      .where(
        inArray(
          variants.id,
          lines.map((line) => line.variantId),
        ),
      );
    const byId = new Map(variantRows.map((variant) => [variant.id, variant]));
    const issues: ProblemIssue[] = [];

    for (const line of [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
      const variant = byId.get(line.variantId);
      if (variant === undefined) {
        issues.push({ path: line.variantId, message: 'This item no longer exists.' });
        continue;
      }
      if (!variant.manageInventory) continue;
      const [item] = await this.#db.forUpdate(
        this.#db.current
          .select()
          .from(inventoryItems)
          .where(eq(inventoryItems.variantId, line.variantId)),
      );
      if (item === undefined) {
        issues.push({ path: line.variantId, message: 'This item no longer exists.' });
        continue;
      }
      const available = item.stockedQuantity - item.reservedQuantity;
      if (available < line.quantity && !variant.allowBackorder) {
        issues.push({
          path: line.variantId,
          message: `Only ${Math.max(available, 0)} of ${variant.sku} left.`,
        });
        continue;
      }
      await this.#db.current
        .update(inventoryItems)
        .set({ reservedQuantity: sql`${inventoryItems.reservedQuantity} + ${line.quantity}` })
        .where(eq(inventoryItems.id, item.id));
      await this.#db.current.insert(reservations).values({
        id: newId('rsv'),
        inventoryItemId: item.id,
        orderId,
        quantity: line.quantity,
        expiresAt,
      });
    }
    if (issues.length > 0) throw insufficientStock(issues);
  }

  /** Converts an order's reservations into sold stock. */
  async commit(orderId: string): Promise<void> {
    await this.#settle(orderId, 'commit');
  }

  /** Returns an order's reserved stock to the available pool. */
  async release(orderId: string): Promise<void> {
    await this.#settle(orderId, 'release');
  }

  /** Puts sold units back on hand (cancellation of a confirmed, unshipped order). */
  async restock(lines: readonly StockLine[]): Promise<void> {
    this.#assertTransaction('restock');
    const { inventoryItems, variants } = this.#t;
    for (const line of [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
      const [variant] = await this.#db.current
        .select()
        .from(variants)
        .where(eq(variants.id, line.variantId));
      if (variant === undefined || !variant.manageInventory) continue;
      await this.#db.current
        .update(inventoryItems)
        .set({ stockedQuantity: sql`${inventoryItems.stockedQuantity} + ${line.quantity}` })
        .where(eq(inventoryItems.variantId, line.variantId));
    }
  }

  /** Pending orders whose payment window has closed. */
  async expiredOrderIds(now: Date): Promise<string[]> {
    const { orders } = this.#t;
    const rows = await this.#db.current
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.status, 'pending'), lte(orders.expiresAt, now)))
      .orderBy(asc(orders.expiresAt))
      .limit(100);
    return rows.map((row) => row.id);
  }

  async #settle(orderId: string, mode: 'commit' | 'release'): Promise<void> {
    this.#assertTransaction(mode);
    const { inventoryItems, reservations } = this.#t;
    const held = await this.#db.current
      .select()
      .from(reservations)
      .where(eq(reservations.orderId, orderId))
      .orderBy(asc(reservations.inventoryItemId));
    for (const reservation of held) {
      await this.#db.current
        .update(inventoryItems)
        .set(
          mode === 'commit'
            ? {
                stockedQuantity: sql`${inventoryItems.stockedQuantity} - ${reservation.quantity}`,
                reservedQuantity: sql`${inventoryItems.reservedQuantity} - ${reservation.quantity}`,
              }
            : {
                reservedQuantity: sql`${inventoryItems.reservedQuantity} - ${reservation.quantity}`,
              },
        )
        .where(eq(inventoryItems.id, reservation.inventoryItemId));
    }
    await this.#db.current.delete(reservations).where(eq(reservations.orderId, orderId));
  }

  #assertTransaction(operation: string): void {
    if (!this.#db.inTransaction)
      throw new ModuleError(`inventory.${operation}() must run inside a transaction.`);
  }
}
