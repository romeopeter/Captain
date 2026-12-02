import { ModuleError, NotFoundError } from '@cpt/core';
import type { PaymentStatus } from '../db/schema.js';

// ---- payments ---------------------------------------------------------------------------------

export interface PaymentInitiateInput {
  /** Captain's payment id: stable and unique, suitable as the provider's reference/idempotency key. */
  paymentId: string;
  orderId: string;
  orderNumber: number;
  /** Minor units. */
  amount: number;
  currency: string;
  email: string;
  /** Where the provider should send the shopper back after an off-site payment. */
  callbackUrl?: string | undefined;
  metadata: Record<string, unknown>;
}

/** A payment as providers see it after initiation. */
export interface PaymentSession {
  id: string;
  orderId: string;
  amount: number;
  currency: string;
  reference: string;
  status: PaymentStatus;
  data: Record<string, unknown>;
}

export interface PaymentResult {
  status: PaymentStatus;
  /** The provider's reference. Required from `initiate`. */
  reference?: string;
  /** Off-site checkout page (status `requires_action`). */
  redirectUrl?: string | null;
  /**
   * Amount and currency the provider confirms were paid. When present they are checked against the
   * order: a mismatch (tampering, partial payment) fails the payment instead of confirming it.
   */
  amount?: number;
  currency?: string;
  data?: Record<string, unknown>;
  error?: string;
}

export interface WebhookRequest {
  /** The exact bytes received; signatures are computed over these. */
  rawBody: string;
  headers: Readonly<Record<string, string>>;
}

export interface WebhookOutcome {
  reference: string;
  result: PaymentResult;
}

/**
 * A payment provider plugin. Every outcome (immediate, verified, or reported by webhook) flows
 * through the same idempotent payment state machine, so providers only translate their API.
 */
export interface PaymentProvider {
  readonly id: string;
  readonly name: string;
  /** ISO 4217 codes the provider accepts; undefined means any. */
  readonly currencies?: readonly string[];
  initiate(input: PaymentInitiateInput): Promise<PaymentResult>;
  /** Asks the provider for the current status (after a redirect, or before expiring a checkout). */
  verify?(payment: PaymentSession): Promise<PaymentResult>;
  capture?(payment: PaymentSession): Promise<PaymentResult>;
  cancel?(payment: PaymentSession): Promise<PaymentResult>;
  refund?(payment: PaymentSession, amount: number): Promise<PaymentResult>;
  /**
   * Authenticates a webhook (throw `UnauthorizedError` on a bad signature) and translates it.
   * Returns null for events that do not concern a payment.
   */
  webhook?(request: WebhookRequest): Promise<WebhookOutcome | null>;
}

export function definePaymentProvider(provider: PaymentProvider): PaymentProvider {
  return Object.freeze(provider);
}

// ---- fulfillment ------------------------------------------------------------------------------

export interface ShippingContext {
  currency: string;
  subtotal: number;
  itemCount: number;
}

export interface ShippingOptionInfo {
  id: string;
  name: string;
  prices: Readonly<Record<string, number>>;
  metadata: Readonly<Record<string, unknown>>;
}

export interface FulfillmentRequest {
  orderId: string;
  orderNumber: number;
  shippingAddress: unknown;
  items: ReadonlyArray<{ sku: string; title: string; quantity: number }>;
  trackingNumber?: string | undefined;
  trackingUrl?: string | undefined;
}

export interface FulfillmentResult {
  trackingNumber?: string | null;
  trackingUrl?: string | null;
  data?: Record<string, unknown>;
}

/** A shipping/fulfillment provider plugin (carrier integration, 3PL, pickup...). */
export interface FulfillmentProvider {
  readonly id: string;
  readonly name: string;
  /** Price of an option for a cart, in minor units; null when the option cannot serve it. */
  calculatePrice(option: ShippingOptionInfo, context: ShippingContext): Promise<number | null>;
  createFulfillment(request: FulfillmentRequest): Promise<FulfillmentResult>;
  cancelFulfillment?(fulfillment: { id: string; data: Record<string, unknown> }): Promise<void>;
}

export function defineFulfillmentProvider(provider: FulfillmentProvider): FulfillmentProvider {
  return Object.freeze(provider);
}

// ---- registry ---------------------------------------------------------------------------------

const PROVIDER_ID = /^[a-z][a-z0-9-]*$/;

/** Named providers contributed by modules. */
export class ProviderRegistry<T extends { readonly id: string; readonly name: string }> {
  readonly #kind: string;
  readonly #providers = new Map<string, { provider: T; owner: string }>();

  constructor(kind: string) {
    this.#kind = kind;
  }

  register(provider: T, owner: string): void {
    if (!PROVIDER_ID.test(provider.id)) {
      throw new ModuleError(
        `Invalid ${this.#kind} provider id "${provider.id}": use lowercase kebab-case.`,
      );
    }
    const existing = this.#providers.get(provider.id);
    if (existing !== undefined) {
      throw new ModuleError(
        `${this.#kind} provider "${provider.id}" is already registered by "${existing.owner}".`,
      );
    }
    this.#providers.set(provider.id, { provider, owner });
  }

  get(id: string): T | undefined {
    return this.#providers.get(id)?.provider;
  }

  require(id: string): T {
    const provider = this.get(id);
    if (provider === undefined)
      throw new NotFoundError(`No ${this.#kind} provider "${id}" is installed.`);
    return provider;
  }

  list(): Array<{ id: string; name: string; owner: string; provider: T }> {
    return [...this.#providers.values()].map(({ provider, owner }) => ({
      id: provider.id,
      name: provider.name,
      owner,
      provider,
    }));
  }
}

/** Built-in flat-rate shipping: the option's price for the cart currency, fulfilled by hand. */
export const manualFulfillmentProvider = defineFulfillmentProvider({
  id: 'manual',
  name: 'Manual (flat rate)',
  async calculatePrice(option, context) {
    const price = option.prices[context.currency];
    return typeof price === 'number' ? price : null;
  },
  async createFulfillment(request) {
    return {
      trackingNumber: request.trackingNumber ?? null,
      trackingUrl: request.trackingUrl ?? null,
      data: {},
    };
  },
});
