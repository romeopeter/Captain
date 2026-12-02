import {
  ConflictError,
  CptError,
  type DatabaseManager,
  type EventBus,
  type Logger,
  ModuleError,
  NotFoundError,
} from '@cpt/core';
import { and, desc, eq } from 'drizzle-orm';
import type { CommerceTables, OrderRow, PaymentRow, PaymentStatus } from '../db/schema.js';
import { formatMoney } from '../money.js';
import type {
  PaymentProvider,
  PaymentResult,
  PaymentSession,
  ProviderRegistry,
  WebhookRequest,
} from '../providers/types.js';
import type { InventoryService } from './inventory.js';
import type { OrderService } from './orders.js';

/** Legal payment transitions; anything else is ignored (late or duplicate notifications). */
const TRANSITIONS: Readonly<Record<PaymentStatus, readonly PaymentStatus[]>> = {
  pending: ['requires_action', 'authorized', 'captured', 'failed', 'canceled'],
  requires_action: ['requires_action', 'authorized', 'captured', 'failed', 'canceled'],
  authorized: ['captured', 'canceled', 'failed'],
  captured: ['refunded'],
  failed: [],
  canceled: [],
  refunded: [],
};

const OPEN: ReadonlySet<PaymentStatus> = new Set(['pending', 'requires_action']);

/**
 * 502 for shoppers. The gateway's own message (possibly technical or sensitive, e.g. "Invalid
 * key") is logged and stored on the payment for the merchant, never sent to the client.
 */
export function paymentProviderError(): CptError {
  return new CptError(
    'The payment could not be started. Please try again or choose another payment method.',
    {
      status: 502,
      code: 'payment_provider_error',
      title: 'Payment provider error',
      expose: true,
    },
  );
}

/**
 * The payment state machine. Every outcome (from `initiate`, a shopper returning from an
 * off-site page, a webhook, the expiry sweeper or an admin action) goes through `apply()`, which:
 *  - locks the payment and its order;
 *  - rejects amount/currency mismatches (a tampered or partial payment fails instead of
 *    confirming the order);
 *  - ignores illegal transitions, which makes duplicate webhooks and races harmless;
 *  - drives the order: confirm on authorized/captured, release stock on failed/canceled.
 */
export class PaymentService {
  readonly providers: ProviderRegistry<PaymentProvider>;
  readonly #db: DatabaseManager;
  readonly #t: CommerceTables;
  readonly #events: EventBus;
  readonly #orders: OrderService;
  readonly #inventory: InventoryService;
  readonly #logger: Logger;
  #sweeping = false;

  constructor(deps: {
    db: DatabaseManager;
    tables: CommerceTables;
    events: EventBus;
    orders: OrderService;
    inventory: InventoryService;
    providers: ProviderRegistry<PaymentProvider>;
    logger: Logger;
  }) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#events = deps.events;
    this.#orders = deps.orders;
    this.#inventory = deps.inventory;
    this.providers = deps.providers;
    this.#logger = deps.logger;
  }

  /** Providers usable for a currency (for the storefront's payment step). */
  availableFor(currency: string): Array<{ id: string; name: string }> {
    return this.providers
      .list()
      .filter(
        ({ provider }) =>
          provider.currencies === undefined || provider.currencies.includes(currency),
      )
      .map(({ id, name }) => ({ id, name }));
  }

  async latestFor(orderId: string): Promise<PaymentRow | undefined> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.payments)
      .where(eq(this.#t.payments.orderId, orderId))
      .orderBy(desc(this.#t.payments.createdAt), desc(this.#t.payments.id))
      .limit(1);
    return row;
  }

  /** Starts a payment created by checkout. Provider errors cancel the order and are rethrown. */
  async initiate(
    paymentId: string,
    context: { callbackUrl?: string | undefined; email: string; orderNumber: number },
  ): Promise<PaymentRow> {
    const payment = await this.#row(paymentId);
    const provider = this.providers.require(payment.provider);
    let result: PaymentResult;
    try {
      result = await provider.initiate({
        paymentId,
        orderId: payment.orderId,
        orderNumber: context.orderNumber,
        amount: payment.amount,
        currency: payment.currency,
        email: context.email,
        callbackUrl: context.callbackUrl,
        metadata: { orderId: payment.orderId, orderNumber: context.orderNumber, paymentId },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.#logger.error(
        { err: error, provider: provider.id, paymentId },
        'payment initiation failed',
      );
      await this.apply(
        paymentId,
        { status: 'failed', error: message },
        { cancelReason: 'payment_failed' },
      );
      throw paymentProviderError();
    }
    return this.apply(paymentId, result, { initial: true });
  }

  /**
   * Applies a provider outcome to a payment and its order (see the class comment). Returns the
   * payment as stored after the call.
   */
  async apply(
    paymentId: string,
    input: PaymentResult,
    options: { initial?: boolean; cancelReason?: string } = {},
  ): Promise<PaymentRow> {
    return this.#db.transaction(async () => {
      const { payments } = this.#t;
      const [payment] = await this.#db.forUpdate(
        this.#db.current.select().from(payments).where(eq(payments.id, paymentId)),
      );
      if (payment === undefined) throw new NotFoundError('Payment not found.');
      const order = await this.#orders.row(payment.orderId);

      let result = input;
      if (
        (result.status === 'authorized' || result.status === 'captured') &&
        ((result.amount !== undefined && result.amount !== payment.amount) ||
          (result.currency !== undefined && result.currency.toUpperCase() !== payment.currency))
      ) {
        const paid =
          result.amount === undefined
            ? 'an unknown amount'
            : formatMoney(result.amount, result.currency ?? payment.currency);
        this.#logger.warn(
          { paymentId, expected: payment.amount, received: result.amount },
          'payment amount mismatch',
        );
        result = {
          status: 'failed',
          error: `The provider reported ${paid}, but the order total is ${formatMoney(payment.amount, payment.currency)}.`,
          ...(result.data === undefined ? {} : { data: result.data }),
        };
      }

      const statusChanges = result.status !== payment.status;
      if (statusChanges && !TRANSITIONS[payment.status].includes(result.status)) {
        this.#logger.debug(
          { paymentId, from: payment.status, to: result.status },
          'ignored illegal payment transition',
        );
        return payment;
      }

      const [updated] = await this.#db.current
        .update(payments)
        .set({
          status: result.status,
          ...(options.initial && result.reference !== undefined
            ? { reference: result.reference }
            : {}),
          ...(result.redirectUrl !== undefined ? { redirectUrl: result.redirectUrl } : {}),
          error: result.error ?? (result.status === 'failed' ? payment.error : null),
          data: { ...payment.data, ...result.data },
          ...(result.status === 'captured' && payment.capturedAt === null
            ? { capturedAt: new Date() }
            : {}),
        })
        .where(eq(payments.id, paymentId))
        .returning();
      if (updated === undefined) throw new ModuleError('Payment update returned no row.');
      if (statusChanges) await this.#effects(order, updated, options.cancelReason);
      return updated;
    });
  }

  /** Re-checks a payment with its provider (shopper back from an off-site page). */
  async verify(orderId: string): Promise<PaymentRow> {
    const payment = await this.latestFor(orderId);
    if (payment === undefined) throw new NotFoundError('This order has no payment.');
    const provider = this.providers.get(payment.provider);
    if (!OPEN.has(payment.status) || provider?.verify === undefined) return payment;
    return this.apply(payment.id, await provider.verify(session(payment)));
  }

  /** Authenticates and applies a provider webhook. */
  async handleWebhook(
    providerId: string,
    request: WebhookRequest,
  ): Promise<{ handled: boolean; paymentId: string | null }> {
    const provider = this.providers.require(providerId);
    if (provider.webhook === undefined)
      throw new NotFoundError(`Provider "${providerId}" does not accept webhooks.`);
    const outcome = await provider.webhook(request);
    if (outcome === null) return { handled: false, paymentId: null };
    const [payment] = await this.#db.current
      .select()
      .from(this.#t.payments)
      .where(
        and(
          eq(this.#t.payments.provider, providerId),
          eq(this.#t.payments.reference, outcome.reference),
        ),
      );
    if (payment === undefined) {
      this.#logger.warn(
        { provider: providerId, reference: outcome.reference },
        'webhook for an unknown payment',
      );
      return { handled: false, paymentId: null };
    }
    await this.apply(payment.id, outcome.result);
    return { handled: true, paymentId: payment.id };
  }

  async capture(orderId: string): Promise<PaymentRow> {
    const payment = await this.latestFor(orderId);
    if (payment?.status !== 'authorized')
      throw new ConflictError('Only authorized payments can be captured.');
    const provider = this.providers.require(payment.provider);
    const result =
      provider.capture === undefined
        ? { status: 'captured' as const }
        : await provider.capture(session(payment));
    return this.apply(payment.id, result);
  }

  async refund(orderId: string): Promise<PaymentRow> {
    const payment = await this.latestFor(orderId);
    if (payment?.status !== 'captured')
      throw new ConflictError('Only captured payments can be refunded.');
    const provider = this.providers.require(payment.provider);
    if (provider.refund === undefined) {
      throw new ConflictError(
        `"${provider.name}" cannot refund through Captain; refund it in the provider's dashboard.`,
      );
    }
    return this.apply(payment.id, await provider.refund(session(payment), payment.amount));
  }

  async cancelPayment(paymentId: string, reason: string): Promise<PaymentRow> {
    const payment = await this.#row(paymentId);
    const provider = this.providers.get(payment.provider);
    let result: PaymentResult = { status: 'canceled', error: reason };
    if (provider?.cancel !== undefined) {
      try {
        result = await provider.cancel(session(payment));
      } catch (error) {
        this.#logger.warn({ err: error, paymentId }, 'provider cancel failed; canceling locally');
      }
    }
    return this.apply(paymentId, result, { cancelReason: reason });
  }

  /**
   * Releases checkouts whose payment window closed. Each payment is verified with its provider
   * first: a payment that succeeded but whose webhook never arrived confirms the order instead of
   * losing it. Safe to run concurrently on several instances (every step is locked and idempotent).
   */
  async releaseExpired(now: Date = new Date()): Promise<number> {
    if (this.#sweeping) return 0;
    this.#sweeping = true;
    let released = 0;
    try {
      for (const orderId of await this.#inventory.expiredOrderIds(now)) {
        const payment = await this.latestFor(orderId);
        if (payment !== undefined && OPEN.has(payment.status)) {
          const provider = this.providers.get(payment.provider);
          if (provider?.verify !== undefined) {
            try {
              const result = await provider.verify(session(payment));
              if (!OPEN.has(result.status)) await this.apply(payment.id, result);
            } catch (error) {
              this.#logger.warn(
                { err: error, orderId },
                'payment verification failed during expiry',
              );
            }
          }
          const order = await this.#orders.row(orderId);
          if (order.status === 'pending') {
            await this.apply(
              payment.id,
              { status: 'canceled', error: 'The payment window expired.' },
              { cancelReason: 'payment_expired' },
            );
            released++;
          }
        } else {
          await this.#db.transaction(() => this.#orders.releasePending(orderId, 'payment_expired'));
          released++;
        }
      }
    } finally {
      this.#sweeping = false;
    }
    return released;
  }

  async #effects(
    order: OrderRow,
    payment: PaymentRow,
    cancelReason: string | undefined,
  ): Promise<void> {
    const event = {
      id: payment.id,
      orderId: order.id,
      provider: payment.provider,
      amount: payment.amount,
      currency: payment.currency,
    };
    switch (payment.status) {
      case 'authorized':
      case 'captured': {
        await this.#orders.setPaymentStatus(order.id, payment.status);
        if (order.status === 'pending') {
          await this.#orders.confirm(order.id);
        } else if (order.status === 'canceled') {
          this.#logger.warn(
            { orderId: order.id, paymentId: payment.id },
            'payment succeeded for a canceled order',
          );
          await this.#events.emit('order.payment_requires_refund', {
            id: order.id,
            paymentId: payment.id,
            amount: payment.amount,
            currency: payment.currency,
          });
        }
        if (payment.status === 'captured') {
          await this.#events.emit('payment.captured', event);
          await this.#orders.maybeComplete(order.id);
        }
        return;
      }
      case 'failed':
      case 'canceled':
        await this.#orders.setPaymentStatus(order.id, payment.status);
        if (order.status === 'pending') {
          await this.#orders.releasePending(
            order.id,
            cancelReason ?? (payment.status === 'failed' ? 'payment_failed' : 'payment_canceled'),
          );
        }
        if (payment.status === 'failed') await this.#events.emit('payment.failed', event);
        return;
      case 'refunded':
        await this.#orders.setPaymentStatus(order.id, 'refunded');
        await this.#events.emit('payment.refunded', event);
        return;
      default:
        return;
    }
  }

  async #row(id: string): Promise<PaymentRow> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.payments)
      .where(eq(this.#t.payments.id, id));
    if (row === undefined) throw new NotFoundError('Payment not found.');
    return row;
  }
}

export function session(payment: PaymentRow): PaymentSession {
  return {
    id: payment.id,
    orderId: payment.orderId,
    amount: payment.amount,
    currency: payment.currency,
    reference: payment.reference,
    status: payment.status,
    data: payment.data,
  };
}
