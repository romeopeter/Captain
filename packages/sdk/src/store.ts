import type { HttpClient } from './http.js';
import type {
  Address,
  Cart,
  CheckoutResult,
  Order,
  Page,
  ShippingQuote,
  StoreProduct,
} from './types.js';

export interface ProductListOptions {
  currency?: string;
  q?: string;
  page?: number;
  pageSize?: number;
  /** Expansions registered on the server, e.g. `['content']` (product stories). */
  expand?: readonly string[];
  /** Locale for localized expansions. */
  locale?: string;
}

export interface CartDetails {
  email?: string | null;
  shippingAddress?: Address | null;
  billingAddress?: Address | null;
  shippingOptionId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface CheckoutInput {
  cartId: string;
  /** Payment provider id (`manual`, `paystack`, ...); optional for zero-total orders. */
  provider?: string;
  email?: string;
  shippingAddress?: Address;
  billingAddress?: Address;
  /** Where off-site providers (e.g. Paystack) send the shopper back. */
  callbackUrl?: string;
}

const encode = encodeURIComponent;

/** Storefront API (`/store/*`). */
export class StoreApi {
  readonly #http: HttpClient;

  constructor(http: HttpClient) {
    this.#http = http;
  }

  readonly products = {
    list: <E extends Record<string, unknown> = Record<string, unknown>>(
      options: ProductListOptions = {},
    ) =>
      this.#http.request<Page<StoreProduct<E>>>('GET', '/store/products', {
        query: { ...options },
        auth: false,
      }),
    get: <E extends Record<string, unknown> = Record<string, unknown>>(
      handleOrId: string,
      options: Pick<ProductListOptions, 'currency' | 'expand' | 'locale'> = {},
    ) =>
      this.#http.request<StoreProduct<E>>('GET', `/store/products/${encode(handleOrId)}`, {
        query: { ...options },
        auth: false,
      }),
  };

  readonly carts = {
    create: (input: { currency?: string; email?: string } = {}) =>
      this.#http.request<Cart>('POST', '/store/carts', { body: input, auth: false }),
    get: (cartId: string) =>
      this.#http.request<Cart>('GET', `/store/carts/${encode(cartId)}`, { auth: false }),
    update: (cartId: string, details: CartDetails) =>
      this.#http.request<Cart>('PATCH', `/store/carts/${encode(cartId)}`, {
        body: details,
        auth: false,
      }),
    addItem: (cartId: string, variantId: string, quantity = 1) =>
      this.#http.request<Cart>('POST', `/store/carts/${encode(cartId)}/line-items`, {
        body: { variantId, quantity },
        auth: false,
      }),
    updateItem: (cartId: string, lineId: string, quantity: number) =>
      this.#http.request<Cart>(
        'PATCH',
        `/store/carts/${encode(cartId)}/line-items/${encode(lineId)}`,
        {
          body: { quantity },
          auth: false,
        },
      ),
    removeItem: (cartId: string, lineId: string) =>
      this.#http.request<Cart>(
        'DELETE',
        `/store/carts/${encode(cartId)}/line-items/${encode(lineId)}`,
        { auth: false },
      ),
    applyDiscount: (cartId: string, code: string) =>
      this.#http.request<Cart>('POST', `/store/carts/${encode(cartId)}/discounts`, {
        body: { code },
        auth: false,
      }),
    removeDiscount: (cartId: string) =>
      this.#http.request<Cart>('DELETE', `/store/carts/${encode(cartId)}/discounts`, {
        auth: false,
      }),
    shippingOptions: (cartId: string) =>
      this.#http.request<ShippingQuote[]>(
        'GET',
        `/store/carts/${encode(cartId)}/shipping-options`,
        { auth: false },
      ),
    paymentProviders: (cartId: string) =>
      this.#http.request<Array<{ id: string; name: string }>>(
        'GET',
        `/store/carts/${encode(cartId)}/payment-providers`,
        {
          auth: false,
        },
      ),
  };

  readonly orders = {
    /** Reads an order with the `accessToken` returned by checkout. */
    get: (orderId: string, accessToken: string) =>
      this.#http.request<Order>('GET', `/store/orders/${encode(orderId)}`, {
        headers: { 'x-order-token': accessToken },
        auth: false,
      }),
    /** Re-checks the payment after the shopper returns from an off-site payment page. */
    verifyPayment: (orderId: string, accessToken: string) =>
      this.#http.request<Order>('POST', `/store/orders/${encode(orderId)}/payment/verify`, {
        headers: { 'x-order-token': accessToken },
        auth: false,
      }),
  };

  /** Places the order. Redirect the shopper to `payment.redirectUrl` when it is set. */
  checkout(input: CheckoutInput): Promise<CheckoutResult> {
    return this.#http.request<CheckoutResult>('POST', '/store/checkout', {
      body: input,
      auth: false,
    });
  }
}
