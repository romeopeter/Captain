import { randomBytes } from 'node:crypto';
import {
  type DatabaseManager,
  type EventBus,
  newId,
  type ProblemIssue,
  ValidationError,
} from '@cpt/core';
import { eq } from 'drizzle-orm';
import type { Address, CommerceTables } from '../db/schema.js';
import type { OrderDto, PaymentDto } from '../dto.js';
import type { CommerceOptions } from '../options.js';
import { type CartService, cartCompleted, type ResolvedLine } from './carts.js';
import type { Counters } from './counters.js';
import type { CustomerService } from './customers.js';
import type { DiscountService } from './discounts.js';
import type { InventoryService } from './inventory.js';
import { hashAccessToken, type OrderService, toPaymentDto } from './orders.js';
import type { PaymentService } from './payments.js';
import { computeTotals } from './totals.js';

export interface CheckoutInput {
  cartId: string;
  /** Payment provider id; optional when the total is zero. */
  provider?: string | undefined;
  email?: string | undefined;
  shippingAddress?: Address | undefined;
  billingAddress?: Address | undefined;
  /** Where off-site providers send the shopper back. */
  callbackUrl?: string | undefined;
}

export interface CheckoutResult {
  order: OrderDto;
  payment: PaymentDto | null;
  /** Lets the shopper read this order (`x-order-token`). Shown once; only its hash is stored. */
  accessToken: string;
}

/**
 * Turns a cart into an order.
 *
 * 1. One transaction: lock the cart, re-price it, claim the discount, upsert the customer,
 *    allocate an order number, create the order and its line snapshots, reserve stock (row locks),
 *    record a pending payment, and close the cart. Any failure rolls all of it back.
 * 2. After commit, call the payment provider. Network calls never happen inside a database
 *    transaction (they would hold locks for seconds). If the provider fails, a compensating
 *    transaction cancels the order, releases the stock and reopens the cart.
 */
export class CheckoutService {
  readonly #db: DatabaseManager;
  readonly #t: CommerceTables;
  readonly #events: EventBus;
  readonly #options: CommerceOptions;
  readonly #carts: CartService;
  readonly #inventory: InventoryService;
  readonly #discounts: DiscountService;
  readonly #customers: CustomerService;
  readonly #counters: Counters;
  readonly #orders: OrderService;
  readonly #payments: PaymentService;

  constructor(deps: {
    db: DatabaseManager;
    tables: CommerceTables;
    events: EventBus;
    options: CommerceOptions;
    carts: CartService;
    inventory: InventoryService;
    discounts: DiscountService;
    customers: CustomerService;
    counters: Counters;
    orders: OrderService;
    payments: PaymentService;
  }) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#events = deps.events;
    this.#options = deps.options;
    this.#carts = deps.carts;
    this.#inventory = deps.inventory;
    this.#discounts = deps.discounts;
    this.#customers = deps.customers;
    this.#counters = deps.counters;
    this.#orders = deps.orders;
    this.#payments = deps.payments;
  }

  async checkout(input: CheckoutInput): Promise<CheckoutResult> {
    const details: Parameters<CartService['update']>[1] = {};
    if (input.email !== undefined) details.email = input.email;
    if (input.shippingAddress !== undefined) details.shippingAddress = input.shippingAddress;
    if (input.billingAddress !== undefined) details.billingAddress = input.billingAddress;
    if (Object.keys(details).length > 0) await this.#carts.update(input.cartId, details);

    const accessToken = randomBytes(32).toString('base64url');
    const placed = await this.#db.transaction(async () => {
      const cart = await this.#carts.lock(input.cartId);
      if (cart.status !== 'active') throw cartCompleted();
      const view = await this.#carts.view(input.cartId);
      const issues: ProblemIssue[] = [];
      if (view.lines.length === 0) issues.push({ path: 'items', message: 'The cart is empty.' });
      for (const line of view.lines) {
        // Stock shortages are decided below, under row locks; every other problem fails now.
        if (line.problem !== null && !line.shortage)
          issues.push({ path: `items.${line.lineId}`, message: line.problem });
      }
      if (cart.email === null)
        issues.push({ path: 'email', message: 'An email address is required.' });
      if (cart.shippingOptionId !== null && view.shipping === null) {
        issues.push({
          path: 'shippingOptionId',
          message: 'The selected shipping option is no longer available.',
        });
      }
      if (view.shipping !== null && cart.shippingAddress === null) {
        issues.push({ path: 'shippingAddress', message: 'A shipping address is required.' });
      }
      if (issues.length > 0)
        throw new ValidationError('The cart cannot be checked out yet.', issues);

      const lines = view.lines as Array<ResolvedLine & { unitPrice: number }>;
      const merchandise = computeTotals(lines, null, 0);
      const discount =
        cart.discountId === null
          ? null
          : await this.#discounts.claim(cart.discountId, {
              currency: cart.currency,
              subtotal: merchandise.subtotal,
            });
      const totals = computeTotals(lines, discount, view.shipping?.amount ?? 0);

      const provider = totals.total > 0 ? this.#provider(input.provider, cart.currency) : undefined;
      const email = cart.email as string;
      const customer = await this.#customers.upsert(email, {
        firstName: cart.shippingAddress?.firstName ?? null,
        lastName: cart.shippingAddress?.lastName ?? null,
        phone: cart.shippingAddress?.phone ?? null,
      });
      const displayId = await this.#counters.next('order');
      const orderId = newId('ord');
      const expiresAt = new Date(Date.now() + this.#options.reservationTtlMinutes * 60_000);

      await this.#db.current.insert(this.#t.orders).values({
        id: orderId,
        displayId,
        cartId: cart.id,
        customerId: customer.id,
        email,
        currency: cart.currency,
        status: 'pending',
        paymentStatus: 'awaiting',
        fulfillmentStatus: 'not_fulfilled',
        ...totals,
        shippingAddress: cart.shippingAddress,
        billingAddress: cart.billingAddress ?? cart.shippingAddress,
        shippingMethod:
          view.shipping === null
            ? null
            : {
                optionId: view.shipping.option.id,
                name: view.shipping.option.name,
                provider: view.shipping.option.provider,
                amount: view.shipping.amount,
              },
        discount:
          discount === null
            ? null
            : { id: discount.id, code: discount.code, type: discount.type, value: discount.value },
        accessTokenHash: hashAccessToken(accessToken),
        expiresAt,
        metadata: {},
      });
      await this.#db.current.insert(this.#t.orderLineItems).values(
        lines.map((line) => ({
          id: newId('oli'),
          orderId,
          variantId: line.variantId,
          productId: line.productId,
          title: line.title,
          variantTitle: line.variantTitle,
          sku: line.sku,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          total: line.unitPrice * line.quantity,
        })),
      );
      await this.#inventory.reserve(
        orderId,
        lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity })),
        expiresAt,
      );
      await this.#db.current
        .update(this.#t.carts)
        .set({ status: 'completed', completedAt: new Date(), customerId: customer.id })
        .where(eq(this.#t.carts.id, cart.id));
      await this.#events.emit('order.created', {
        id: orderId,
        displayId,
        total: totals.total,
        currency: cart.currency,
      });

      if (provider === undefined) {
        // Nothing to pay (e.g. a 100% discount): the order is confirmed immediately.
        await this.#orders.setPaymentStatus(orderId, 'captured');
        await this.#orders.confirm(orderId);
        return { orderId, displayId, email, paymentId: null };
      }
      const paymentId = newId('pay');
      await this.#db.current.insert(this.#t.payments).values({
        id: paymentId,
        orderId,
        provider: provider.id,
        amount: totals.total,
        currency: cart.currency,
        status: 'pending',
        reference: paymentId,
        data: {},
      });
      return { orderId, displayId, email, paymentId };
    });

    let payment: PaymentDto | null = null;
    if (placed.paymentId !== null) {
      const row = await this.#payments.initiate(placed.paymentId, {
        callbackUrl: input.callbackUrl,
        email: placed.email,
        orderNumber: placed.displayId,
      });
      payment = toPaymentDto(row);
    }
    return { order: await this.#orders.get(placed.orderId), payment, accessToken };
  }

  #provider(id: string | undefined, currency: string) {
    if (id === undefined) {
      throw new ValidationError('Choose a payment provider.', [
        { path: 'provider', message: 'Required when there is something to pay.' },
      ]);
    }
    const provider = this.#payments.providers.get(id);
    if (provider === undefined) {
      throw new ValidationError(`Payment provider "${id}" is not installed.`, [
        { path: 'provider', message: 'Unknown provider.' },
      ]);
    }
    if (provider.currencies !== undefined && !provider.currencies.includes(currency)) {
      throw new ValidationError(`${provider.name} does not accept ${currency}.`, [
        { path: 'provider', message: `Not available for ${currency}.` },
      ]);
    }
    return provider;
  }
}
