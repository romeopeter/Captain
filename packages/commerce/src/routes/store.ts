import {
  type CptRouter,
  errorResponses,
  jsonBody,
  jsonResponse,
  pageSchema,
  paginationQuerySchema,
} from '@cpt/core';
import { createRoute, z } from '@hono/zod-openapi';
import {
  AddressSchema,
  CartSchema,
  currencyCode,
  OrderSchema,
  PaymentSchema,
  StoreProductSchema,
  StoreShippingOptionSchema,
} from '../dto.js';
import { CartUpdateSchema } from '../inputs.js';
import type { CommerceServices } from '../services/index.js';

const cartParams = z.object({ id: z.string().openapi({ param: { name: 'id', in: 'path' } }) });
const lineParams = cartParams.extend({
  lineId: z.string().openapi({ param: { name: 'lineId', in: 'path' } }),
});
const orderHeaders = z.object({
  'x-order-token': z
    .string()
    .optional()
    .openapi({ description: 'The accessToken returned by checkout.' }),
});

const CheckoutBodySchema = z
  .object({
    cartId: z.string(),
    provider: z.string().optional().openapi({ example: 'paystack' }),
    email: z.email().max(254).optional(),
    shippingAddress: AddressSchema.optional(),
    billingAddress: AddressSchema.optional(),
    callbackUrl: z
      .url({ protocol: /^https?$/ })
      .max(2048)
      .optional(),
  })
  .openapi('CheckoutInput');

const CheckoutResultSchema = z
  .object({ order: OrderSchema, payment: PaymentSchema.nullable(), accessToken: z.string() })
  .openapi('CheckoutResult');

const expansionQuery = {
  expand: z.string().max(200).optional().openapi({
    description: 'Comma-separated expansions contributed by other modules, e.g. `content`.',
  }),
  locale: z
    .string()
    .max(35)
    .optional()
    .openapi({ description: 'Locale for localized expansions.' }),
};

function splitList(value: string | undefined): string[] {
  return value === undefined
    ? []
    : value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part !== '');
}

/** Storefront API: `/store/products`, `/store/carts`, `/store/checkout`, `/store/orders`. */
export function registerStoreRoutes(router: CptRouter, s: CommerceServices): void {
  router.openapi(
    createRoute({
      method: 'get',
      path: '/store/products',
      tags: ['Store'],
      summary: 'Published products with prices in one currency',
      request: {
        query: paginationQuerySchema.extend({
          currency: currencyCode.optional(),
          q: z.string().max(200).optional(),
          ...expansionQuery,
        }),
      },
      responses: {
        200: jsonResponse(pageSchema(StoreProductSchema, 'StoreProductPage'), 'Products'),
        ...errorResponses(400),
      },
    }),
    async (c) => {
      const query = c.req.valid('query');
      return c.json(
        await s.catalog.listStore({
          ...query,
          currency: query.currency ?? s.options.defaultCurrency,
          expand: splitList(query.expand),
        }),
        200,
      );
    },
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/store/products/{handle}',
      tags: ['Store'],
      summary: 'One published product, by handle or id',
      request: {
        params: z.object({ handle: z.string().openapi({ param: { name: 'handle', in: 'path' } }) }),
        query: z.object({ currency: currencyCode.optional(), ...expansionQuery }),
      },
      responses: {
        200: jsonResponse(StoreProductSchema, 'The product'),
        ...errorResponses(400, 404),
      },
    }),
    async (c) =>
      c.json(
        await s.catalog.getStore(c.req.valid('param').handle, {
          currency: c.req.valid('query').currency ?? s.options.defaultCurrency,
          expand: splitList(c.req.valid('query').expand),
          locale: c.req.valid('query').locale,
        }),
        200,
      ),
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/store/carts',
      tags: ['Store'],
      summary: "Create a cart (the cart id is the shopper's capability: keep it private)",
      request: {
        body: {
          required: false,
          content: {
            'application/json': {
              schema: z.object({ currency: currencyCode.optional(), email: z.email().optional() }),
            },
          },
        },
      },
      responses: { 201: jsonResponse(CartSchema, 'Created'), ...errorResponses(400) },
    }),
    async (c) => {
      const body = c.req.header('content-type')?.includes('application/json')
        ? c.req.valid('json')
        : {};
      return c.json(await s.carts.create(body), 201);
    },
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/store/carts/{id}',
      tags: ['Store'],
      summary: 'A cart, priced live',
      request: { params: cartParams },
      responses: { 200: jsonResponse(CartSchema, 'The cart'), ...errorResponses(404) },
    }),
    async (c) => c.json(await s.carts.get(c.req.valid('param').id), 200),
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/store/carts/{id}',
      tags: ['Store'],
      summary: 'Set email, addresses and shipping option',
      request: { params: cartParams, body: jsonBody(CartUpdateSchema) },
      responses: { 200: jsonResponse(CartSchema, 'Updated'), ...errorResponses(400, 404, 409) },
    }),
    async (c) => c.json(await s.carts.update(c.req.valid('param').id, c.req.valid('json')), 200),
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/store/carts/{id}/line-items',
      tags: ['Store'],
      summary: 'Add a variant (quantities of the same variant are merged)',
      request: {
        params: cartParams,
        body: jsonBody(
          z.object({ variantId: z.string(), quantity: z.int().min(1).max(1000).default(1) }),
        ),
      },
      responses: {
        200: jsonResponse(CartSchema, 'Updated cart'),
        ...errorResponses(400, 404, 409),
      },
    }),
    async (c) => {
      const { variantId, quantity } = c.req.valid('json');
      return c.json(await s.carts.addItem(c.req.valid('param').id, variantId, quantity), 200);
    },
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/store/carts/{id}/line-items/{lineId}',
      tags: ['Store'],
      summary: 'Change a quantity (0 removes the line)',
      request: {
        params: lineParams,
        body: jsonBody(z.object({ quantity: z.int().min(0).max(1000) })),
      },
      responses: {
        200: jsonResponse(CartSchema, 'Updated cart'),
        ...errorResponses(400, 404, 409),
      },
    }),
    async (c) => {
      const { id, lineId } = c.req.valid('param');
      return c.json(await s.carts.updateItem(id, lineId, c.req.valid('json').quantity), 200);
    },
  );

  router.openapi(
    createRoute({
      method: 'delete',
      path: '/store/carts/{id}/line-items/{lineId}',
      tags: ['Store'],
      summary: 'Remove a line',
      request: { params: lineParams },
      responses: { 200: jsonResponse(CartSchema, 'Updated cart'), ...errorResponses(404, 409) },
    }),
    async (c) => {
      const { id, lineId } = c.req.valid('param');
      return c.json(await s.carts.removeItem(id, lineId), 200);
    },
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/store/carts/{id}/discounts',
      tags: ['Store'],
      summary: 'Apply a discount code',
      request: {
        params: cartParams,
        body: jsonBody(z.object({ code: z.string().min(1).max(40) })),
      },
      responses: {
        200: jsonResponse(CartSchema, 'Updated cart'),
        ...errorResponses(400, 404, 409),
      },
    }),
    async (c) =>
      c.json(await s.carts.applyDiscount(c.req.valid('param').id, c.req.valid('json').code), 200),
  );

  router.openapi(
    createRoute({
      method: 'delete',
      path: '/store/carts/{id}/discounts',
      tags: ['Store'],
      summary: 'Remove the discount code',
      request: { params: cartParams },
      responses: { 200: jsonResponse(CartSchema, 'Updated cart'), ...errorResponses(404, 409) },
    }),
    async (c) => c.json(await s.carts.removeDiscount(c.req.valid('param').id), 200),
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/store/carts/{id}/shipping-options',
      tags: ['Store'],
      summary: 'Shipping options available for the cart, with prices',
      request: { params: cartParams },
      responses: {
        200: jsonResponse(z.array(StoreShippingOptionSchema), 'Options'),
        ...errorResponses(404),
      },
    }),
    async (c) => c.json(await s.carts.shippingOptions(c.req.valid('param').id), 200),
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/store/carts/{id}/payment-providers',
      tags: ['Store'],
      summary: 'Payment providers that accept the cart currency',
      request: { params: cartParams },
      responses: {
        200: jsonResponse(z.array(z.object({ id: z.string(), name: z.string() })), 'Providers'),
        ...errorResponses(404),
      },
    }),
    async (c) => {
      const cart = await s.carts.get(c.req.valid('param').id);
      return c.json(s.payments.availableFor(cart.currency), 200);
    },
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/store/checkout',
      tags: ['Store'],
      summary: 'Place an order: reserve stock and start the payment',
      description:
        'Returns the order, the payment (follow `payment.redirectUrl` when its status is `requires_action`) and an ' +
        '`accessToken` for reading the order later with the `x-order-token` header.',
      request: { body: jsonBody(CheckoutBodySchema) },
      responses: {
        201: jsonResponse(CheckoutResultSchema, 'Order placed'),
        ...errorResponses(400, 404, 409),
        502: { description: 'Payment provider error' },
      },
    }),
    async (c) => c.json(await s.checkout.checkout(c.req.valid('json')), 201),
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/store/orders/{id}',
      tags: ['Store'],
      summary: 'An order, for the shopper who placed it',
      request: { params: cartParams, headers: orderHeaders },
      responses: { 200: jsonResponse(OrderSchema, 'The order'), ...errorResponses(404) },
    }),
    async (c) =>
      c.json(
        await s.orders.getForShopper(
          c.req.valid('param').id,
          c.req.valid('header')['x-order-token'],
        ),
        200,
      ),
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/store/orders/{id}/payment/verify',
      tags: ['Store'],
      summary: 'Re-check the payment after returning from an off-site payment page',
      request: { params: cartParams, headers: orderHeaders },
      responses: { 200: jsonResponse(OrderSchema, 'The order'), ...errorResponses(404) },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const token = c.req.valid('header')['x-order-token'];
      await s.orders.getForShopper(id, token);
      await s.payments.verify(id);
      return c.json(await s.orders.getForShopper(id, token), 200);
    },
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/store/payment-providers/{provider}/webhook',
      tags: ['Store'],
      summary: "Provider webhooks (authenticated by the provider's signature)",
      request: {
        params: z.object({
          provider: z.string().openapi({ param: { name: 'provider', in: 'path' } }),
        }),
      },
      responses: {
        200: jsonResponse(
          z.object({ received: z.boolean(), handled: z.boolean() }),
          'Acknowledged',
        ),
        ...errorResponses(401, 404),
      },
    }),
    async (c) => {
      const headers: Record<string, string> = {};
      c.req.raw.headers.forEach((value, key) => {
        headers[key] = value;
      });
      const outcome = await s.payments.handleWebhook(c.req.valid('param').provider, {
        rawBody: await c.req.text(),
        headers,
      });
      return c.json({ received: true, handled: outcome.handled }, 200);
    },
  );
}
