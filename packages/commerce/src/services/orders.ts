import { createHash, timingSafeEqual } from 'node:crypto';
import {
  ConflictError,
  type DatabaseManager,
  type EventBus,
  type Logger,
  ModuleError,
  NotFoundError,
  newId,
  offsetOf,
  type Page,
  type PageRequest,
  pageOf,
} from '@cpt/core';
import { and, asc, desc, eq, inArray, or, type SQL } from 'drizzle-orm';
import type {
  CommerceTables,
  FulfillmentRow,
  OrderPaymentStatus,
  OrderRow,
  OrderStatus,
  PaymentRow,
} from '../db/schema.js';
import type { FulfillmentDto, OrderDto, PaymentDto } from '../dto.js';
import type { FulfillmentProvider, ProviderRegistry } from '../providers/types.js';
import { iso } from '../util.js';
import type { InventoryService } from './inventory.js';
import type { PaymentService } from './payments.js';

export interface OrderListRequest extends PageRequest {
  status?: OrderStatus | undefined;
  paymentStatus?: OrderPaymentStatus | undefined;
  customerId?: string | undefined;
  q?: string | undefined;
}

export function hashAccessToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Order lifecycle:
 *
 *   pending --(payment authorized/captured)--> confirmed --(captured + shipped)--> completed
 *      |                                          |
 *      +--(payment failed / window expired)--> canceled <--(admin, before fulfillment)
 */
export class OrderService {
  readonly #db: DatabaseManager;
  readonly #t: CommerceTables;
  readonly #events: EventBus;
  readonly #inventory: InventoryService;
  readonly #fulfillment: ProviderRegistry<FulfillmentProvider>;
  readonly #logger: Logger;
  #payments: PaymentService | undefined;

  constructor(deps: {
    db: DatabaseManager;
    tables: CommerceTables;
    events: EventBus;
    inventory: InventoryService;
    fulfillmentProviders: ProviderRegistry<FulfillmentProvider>;
    logger: Logger;
  }) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#events = deps.events;
    this.#inventory = deps.inventory;
    this.#fulfillment = deps.fulfillmentProviders;
    this.#logger = deps.logger;
  }

  /** Orders and payments depend on each other; the payment service is attached after both exist. */
  attachPayments(payments: PaymentService): void {
    this.#payments = payments;
  }

  // ---- reads ------------------------------------------------------------------------------------

  async list(request: OrderListRequest): Promise<Page<OrderDto>> {
    const { orders } = this.#t;
    const conditions: (SQL | undefined)[] = [];
    if (request.status !== undefined) conditions.push(eq(orders.status, request.status));
    if (request.paymentStatus !== undefined)
      conditions.push(eq(orders.paymentStatus, request.paymentStatus));
    if (request.customerId !== undefined)
      conditions.push(eq(orders.customerId, request.customerId));
    const term = request.q?.trim();
    if (term !== undefined && term !== '') {
      const number = Number(term.replace(/^#/, ''));
      conditions.push(
        Number.isInteger(number)
          ? or(eq(orders.displayId, number), this.#db.ilike(orders.email, term))
          : this.#db.ilike(orders.email, term),
      );
    }
    const where = conditions.length === 0 ? undefined : and(...conditions);
    const [rows, total] = await Promise.all([
      this.#db.current
        .select()
        .from(orders)
        .where(where)
        .orderBy(desc(orders.createdAt), desc(orders.id))
        .limit(request.pageSize)
        .offset(offsetOf(request)),
      this.#db.current.$count(orders, where),
    ]);
    return pageOf(await this.#hydrate(rows), total, request);
  }

  async get(id: string): Promise<OrderDto> {
    const [dto] = await this.#hydrate([await this.row(id)]);
    return dto as OrderDto;
  }

  /**
   * A guest shopper's view of their order, authorized by the access token returned at checkout.
   * A wrong token reads as "not found" so order ids cannot be probed.
   */
  async getForShopper(id: string, token: string | undefined): Promise<OrderDto> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.orders)
      .where(eq(this.#t.orders.id, id));
    if (
      row === undefined ||
      token === undefined ||
      !sameHash(hashAccessToken(token), row.accessTokenHash)
    ) {
      throw new NotFoundError('Order not found.');
    }
    const [dto] = await this.#hydrate([row]);
    return dto as OrderDto;
  }

  async row(id: string): Promise<OrderRow> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.orders)
      .where(eq(this.#t.orders.id, id));
    if (row === undefined) throw new NotFoundError('Order not found.');
    return row;
  }

  // ---- transitions used by payments (inside a transaction) ---------------------------------------

  /** pending -> confirmed: reserved stock becomes sold stock. Idempotent. */
  async confirm(orderId: string): Promise<void> {
    this.#assertTransaction('confirm');
    const order = await this.#locked(orderId);
    if (order.status !== 'pending') return;
    await this.#inventory.commit(orderId);
    await this.#db.current
      .update(this.#t.orders)
      .set({ status: 'confirmed', placedAt: new Date(), expiresAt: null })
      .where(eq(this.#t.orders.id, orderId));
    await this.#events.emit('order.placed', {
      id: order.id,
      displayId: order.displayId,
      email: order.email,
      total: order.total,
      currency: order.currency,
    });
  }

  /** pending -> canceled: held stock is released and the cart reopens so the shopper can retry. */
  async releasePending(orderId: string, reason: string): Promise<void> {
    this.#assertTransaction('releasePending');
    const order = await this.#locked(orderId);
    if (order.status !== 'pending') return;
    await this.#inventory.release(orderId);
    await this.#db.current
      .update(this.#t.orders)
      .set({ status: 'canceled', canceledAt: new Date(), cancelReason: reason, expiresAt: null })
      .where(eq(this.#t.orders.id, orderId));
    await this.#db.current
      .update(this.#t.carts)
      .set({ status: 'active', completedAt: null })
      .where(and(eq(this.#t.carts.id, order.cartId), eq(this.#t.carts.status, 'completed')));
    await this.#events.emit('order.canceled', { id: order.id, displayId: order.displayId, reason });
  }

  async setPaymentStatus(orderId: string, paymentStatus: OrderPaymentStatus): Promise<void> {
    await this.#db.current
      .update(this.#t.orders)
      .set({ paymentStatus })
      .where(eq(this.#t.orders.id, orderId));
  }

  /** confirmed -> completed once the money is captured and the goods are on their way. */
  async maybeComplete(orderId: string): Promise<void> {
    const order = await this.#locked(orderId);
    const shipped =
      order.fulfillmentStatus === 'shipped' || order.fulfillmentStatus === 'delivered';
    if (order.status !== 'confirmed' || order.paymentStatus !== 'captured' || !shipped) return;
    await this.#db.current
      .update(this.#t.orders)
      .set({ status: 'completed', completedAt: new Date() })
      .where(eq(this.#t.orders.id, orderId));
    await this.#events.emit('order.completed', { id: order.id, displayId: order.displayId });
  }

  // ---- admin operations -------------------------------------------------------------------------

  /**
   * Cancels an order that has not been fulfilled. Pending orders release their stock; confirmed
   * orders are restocked, and their payment is voided (authorized) or refunded (captured).
   */
  async cancel(orderId: string, reason = 'canceled_by_admin'): Promise<OrderDto> {
    const payments = this.#requirePayments();
    const order = await this.row(orderId);
    if (order.status === 'canceled') return this.get(orderId);
    if (order.status === 'completed' || order.fulfillmentStatus !== 'not_fulfilled') {
      throw new ConflictError('Fulfilled orders cannot be canceled; refund them instead.');
    }
    const payment = await payments.latestFor(orderId);

    if (order.status === 'pending') {
      if (
        payment !== undefined &&
        (payment.status === 'pending' || payment.status === 'requires_action')
      ) {
        await payments.cancelPayment(payment.id, reason);
      }
      await this.#db.transaction(() => this.releasePending(orderId, reason));
      return this.get(orderId);
    }

    if (payment?.status === 'authorized') await payments.cancelPayment(payment.id, reason);
    if (payment?.status === 'captured') await payments.refund(orderId);
    await this.#db.transaction(async () => {
      const locked = await this.#locked(orderId);
      if (locked.status !== 'confirmed') return;
      const lines = await this.#db.current
        .select()
        .from(this.#t.orderLineItems)
        .where(eq(this.#t.orderLineItems.orderId, orderId));
      await this.#inventory.restock(
        lines.flatMap((line) =>
          line.variantId === null ? [] : [{ variantId: line.variantId, quantity: line.quantity }],
        ),
      );
      await this.#db.current
        .update(this.#t.orders)
        .set({ status: 'canceled', canceledAt: new Date(), cancelReason: reason })
        .where(eq(this.#t.orders.id, orderId));
      await this.#events.emit('order.canceled', {
        id: locked.id,
        displayId: locked.displayId,
        reason,
      });
    });
    return this.get(orderId);
  }

  /** Hands a confirmed order to its fulfillment provider. */
  async fulfill(
    orderId: string,
    input: { trackingNumber?: string | undefined; trackingUrl?: string | undefined } = {},
  ): Promise<OrderDto> {
    const order = await this.row(orderId);
    if (order.status !== 'confirmed')
      throw new ConflictError('Only confirmed orders can be fulfilled.');
    if (order.fulfillmentStatus !== 'not_fulfilled')
      throw new ConflictError('This order has already been fulfilled.');
    const providerId = order.shippingMethod?.provider ?? 'manual';
    const provider = this.#fulfillment.require(providerId);
    const lines = await this.#db.current
      .select()
      .from(this.#t.orderLineItems)
      .where(eq(this.#t.orderLineItems.orderId, orderId));
    const result = await provider.createFulfillment({
      orderId,
      orderNumber: order.displayId,
      shippingAddress: order.shippingAddress,
      items: lines.map((line) => ({ sku: line.sku, title: line.title, quantity: line.quantity })),
      trackingNumber: input.trackingNumber,
      trackingUrl: input.trackingUrl,
    });
    await this.#db.transaction(async () => {
      const locked = await this.#locked(orderId);
      if (locked.fulfillmentStatus !== 'not_fulfilled')
        throw new ConflictError('This order has already been fulfilled.');
      await this.#db.current.insert(this.#t.fulfillments).values({
        id: newId('ful'),
        orderId,
        provider: providerId,
        status: 'fulfilled',
        trackingNumber: result.trackingNumber ?? null,
        trackingUrl: result.trackingUrl ?? null,
        data: result.data ?? {},
      });
      await this.#db.current
        .update(this.#t.orders)
        .set({ fulfillmentStatus: 'fulfilled' })
        .where(eq(this.#t.orders.id, orderId));
      await this.#events.emit('order.fulfilled', { id: orderId, displayId: locked.displayId });
    });
    return this.get(orderId);
  }

  async ship(
    orderId: string,
    input: { trackingNumber?: string | undefined; trackingUrl?: string | undefined } = {},
  ): Promise<OrderDto> {
    return this.#advanceFulfillment(orderId, 'fulfilled', 'shipped', input);
  }

  async deliver(orderId: string): Promise<OrderDto> {
    return this.#advanceFulfillment(orderId, 'shipped', 'delivered', {});
  }

  // ---- internals --------------------------------------------------------------------------------

  async #advanceFulfillment(
    orderId: string,
    from: 'fulfilled' | 'shipped',
    to: 'shipped' | 'delivered',
    input: { trackingNumber?: string | undefined; trackingUrl?: string | undefined },
  ): Promise<OrderDto> {
    await this.#db.transaction(async () => {
      const order = await this.#locked(orderId);
      const [fulfillment] = await this.#db.current
        .select()
        .from(this.#t.fulfillments)
        .where(
          and(eq(this.#t.fulfillments.orderId, orderId), eq(this.#t.fulfillments.status, from)),
        )
        .orderBy(desc(this.#t.fulfillments.createdAt))
        .limit(1);
      if (fulfillment === undefined || order.fulfillmentStatus !== from) {
        throw new ConflictError(`The order must be "${from}" before it can be marked "${to}".`);
      }
      const now = new Date();
      await this.#db.current
        .update(this.#t.fulfillments)
        .set({
          status: to,
          ...(to === 'shipped' ? { shippedAt: now } : { deliveredAt: now }),
          ...(input.trackingNumber !== undefined ? { trackingNumber: input.trackingNumber } : {}),
          ...(input.trackingUrl !== undefined ? { trackingUrl: input.trackingUrl } : {}),
        })
        .where(eq(this.#t.fulfillments.id, fulfillment.id));
      await this.#db.current
        .update(this.#t.orders)
        .set({ fulfillmentStatus: to })
        .where(eq(this.#t.orders.id, orderId));
      await this.#events.emit(to === 'shipped' ? 'order.shipped' : 'order.delivered', {
        id: orderId,
        displayId: order.displayId,
      });
      await this.maybeComplete(orderId);
    });
    return this.get(orderId);
  }

  async #locked(orderId: string): Promise<OrderRow> {
    const [row] = await this.#db.forUpdate(
      this.#db.current.select().from(this.#t.orders).where(eq(this.#t.orders.id, orderId)),
    );
    if (row === undefined) throw new NotFoundError('Order not found.');
    return row;
  }

  #requirePayments(): PaymentService {
    if (this.#payments === undefined)
      throw new ModuleError('The payment service is not attached to orders.');
    return this.#payments;
  }

  #assertTransaction(operation: string): void {
    if (!this.#db.inTransaction)
      throw new ModuleError(`orders.${operation}() must run inside a transaction.`);
  }

  async #hydrate(rows: readonly OrderRow[]): Promise<OrderDto[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const { orderLineItems, payments, fulfillments } = this.#t;
    const [lines, paymentRows, fulfillmentRows] = await Promise.all([
      this.#db.current
        .select()
        .from(orderLineItems)
        .where(inArray(orderLineItems.orderId, ids))
        .orderBy(asc(orderLineItems.id)),
      this.#db.current
        .select()
        .from(payments)
        .where(inArray(payments.orderId, ids))
        .orderBy(asc(payments.createdAt)),
      this.#db.current
        .select()
        .from(fulfillments)
        .where(inArray(fulfillments.orderId, ids))
        .orderBy(asc(fulfillments.createdAt)),
    ]);
    return rows.map((row) => ({
      id: row.id,
      displayId: row.displayId,
      email: row.email,
      customerId: row.customerId,
      currency: row.currency,
      status: row.status,
      paymentStatus: row.paymentStatus,
      fulfillmentStatus: row.fulfillmentStatus,
      items: lines
        .filter((line) => line.orderId === row.id)
        .map((line) => ({
          id: line.id,
          variantId: line.variantId,
          productId: line.productId,
          title: line.title,
          variantTitle: line.variantTitle,
          sku: line.sku,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          total: line.total,
        })),
      totals: {
        subtotal: row.subtotal,
        discountTotal: row.discountTotal,
        shippingTotal: row.shippingTotal,
        taxTotal: row.taxTotal,
        total: row.total,
      },
      shippingAddress: row.shippingAddress,
      billingAddress: row.billingAddress,
      shippingMethod: row.shippingMethod,
      discount: row.discount,
      payments: paymentRows.filter((payment) => payment.orderId === row.id).map(toPaymentDto),
      fulfillments: fulfillmentRows
        .filter((fulfillment) => fulfillment.orderId === row.id)
        .map(toFulfillmentDto),
      placedAt: iso(row.placedAt),
      canceledAt: iso(row.canceledAt),
      completedAt: iso(row.completedAt),
      cancelReason: row.cancelReason,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }
}

export function toPaymentDto(row: PaymentRow): PaymentDto {
  return {
    id: row.id,
    provider: row.provider,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    reference: row.reference,
    redirectUrl: row.redirectUrl,
    error: row.error,
    capturedAt: iso(row.capturedAt),
    createdAt: row.createdAt.toISOString(),
  };
}

function toFulfillmentDto(row: FulfillmentRow): FulfillmentDto {
  return {
    id: row.id,
    provider: row.provider,
    status: row.status,
    trackingNumber: row.trackingNumber,
    trackingUrl: row.trackingUrl,
    shippedAt: iso(row.shippedAt),
    deliveredAt: iso(row.deliveredAt),
    createdAt: row.createdAt.toISOString(),
  };
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}
