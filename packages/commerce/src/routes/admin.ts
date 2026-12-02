import {
  type CptRouter,
  errorResponses,
  guard,
  jsonBody,
  jsonResponse,
  pageSchema,
  paginationQuerySchema,
} from '@cpt/core';
import { createRoute, z } from '@hono/zod-openapi';
import {
  CustomerSchema,
  DiscountSchema,
  OrderSchema,
  ProductSchema,
  ShippingOptionSchema,
} from '../dto.js';
import {
  DiscountInputSchema,
  ProductInputSchema,
  ProductUpdateSchema,
  ShippingOptionInputSchema,
  VariantInputSchema,
  VariantUpdateSchema,
} from '../inputs.js';
import type { CommerceServices } from '../services/index.js';

const idParams = z.object({ id: z.string().openapi({ param: { name: 'id', in: 'path' } }) });
const variantParams = z.object({
  variantId: z.string().openapi({ param: { name: 'variantId', in: 'path' } }),
});

const InventorySchema = z
  .object({
    variantId: z.string(),
    productId: z.string(),
    sku: z.string(),
    productTitle: z.string(),
    variantTitle: z.string(),
    manageInventory: z.boolean(),
    allowBackorder: z.boolean(),
    stockedQuantity: z.number().int(),
    reservedQuantity: z.number().int(),
    availableQuantity: z.number().int(),
  })
  .openapi('InventoryItem');

const trackingSchema = z.object({
  trackingNumber: z.string().max(100).optional(),
  trackingUrl: z.url().max(2048).optional(),
});

/** Admin API under `/admin/commerce`. */
export function registerAdminRoutes(router: CptRouter, s: CommerceServices): void {
  // ---- products ---------------------------------------------------------------------------------
  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/commerce/products',
      tags: ['Commerce: catalog'],
      summary: 'List products',
      ...guard('commerce.products.read'),
      request: {
        query: paginationQuerySchema.extend({
          q: z.string().max(200).optional(),
          status: z.enum(['draft', 'published', 'archived']).optional(),
        }),
      },
      responses: {
        200: jsonResponse(pageSchema(ProductSchema, 'ProductPage'), 'Products'),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => c.json(await s.catalog.list(c.req.valid('query')), 200),
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/admin/commerce/products',
      tags: ['Commerce: catalog'],
      summary: 'Create a product with its variants, prices and opening stock',
      ...guard('commerce.products.write'),
      request: { body: jsonBody(ProductInputSchema) },
      responses: {
        201: jsonResponse(ProductSchema, 'Created'),
        ...errorResponses(400, 401, 403, 409),
      },
    }),
    async (c) => c.json(await s.catalog.create(c.req.valid('json')), 201),
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/commerce/products/{id}',
      tags: ['Commerce: catalog'],
      summary: 'Get a product',
      ...guard('commerce.products.read'),
      request: { params: idParams },
      responses: {
        200: jsonResponse(ProductSchema, 'The product'),
        ...errorResponses(401, 403, 404),
      },
    }),
    async (c) => c.json(await s.catalog.get(c.req.valid('param').id), 200),
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/admin/commerce/products/{id}',
      tags: ['Commerce: catalog'],
      summary: 'Update product fields',
      ...guard('commerce.products.write'),
      request: { params: idParams, body: jsonBody(ProductUpdateSchema) },
      responses: {
        200: jsonResponse(ProductSchema, 'Updated'),
        ...errorResponses(400, 401, 403, 404, 409),
      },
    }),
    async (c) => c.json(await s.catalog.update(c.req.valid('param').id, c.req.valid('json')), 200),
  );

  router.openapi(
    createRoute({
      method: 'delete',
      path: '/admin/commerce/products/{id}',
      tags: ['Commerce: catalog'],
      summary: 'Delete a product (orders keep their snapshots; prefer archiving)',
      ...guard('commerce.products.write'),
      request: { params: idParams },
      responses: { 204: { description: 'Deleted' }, ...errorResponses(401, 403, 404) },
    }),
    async (c) => {
      await s.catalog.delete(c.req.valid('param').id);
      return c.body(null, 204);
    },
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/admin/commerce/products/{id}/variants',
      tags: ['Commerce: catalog'],
      summary: 'Add a variant',
      ...guard('commerce.products.write'),
      request: { params: idParams, body: jsonBody(VariantInputSchema) },
      responses: {
        201: jsonResponse(ProductSchema, 'The product'),
        ...errorResponses(400, 401, 403, 404, 409),
      },
    }),
    async (c) =>
      c.json(await s.catalog.addVariant(c.req.valid('param').id, c.req.valid('json')), 201),
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/admin/commerce/variants/{variantId}',
      tags: ['Commerce: catalog'],
      summary: 'Update a variant (prices, when given, replace all prices)',
      ...guard('commerce.products.write'),
      request: { params: variantParams, body: jsonBody(VariantUpdateSchema) },
      responses: {
        200: jsonResponse(ProductSchema, 'The product'),
        ...errorResponses(400, 401, 403, 404, 409),
      },
    }),
    async (c) =>
      c.json(
        await s.catalog.updateVariant(c.req.valid('param').variantId, c.req.valid('json')),
        200,
      ),
  );

  router.openapi(
    createRoute({
      method: 'delete',
      path: '/admin/commerce/variants/{variantId}',
      tags: ['Commerce: catalog'],
      summary: 'Delete a variant (a product keeps at least one)',
      ...guard('commerce.products.write'),
      request: { params: variantParams },
      responses: {
        200: jsonResponse(ProductSchema, 'The product'),
        ...errorResponses(401, 403, 404, 409),
      },
    }),
    async (c) => c.json(await s.catalog.deleteVariant(c.req.valid('param').variantId), 200),
  );

  // ---- inventory --------------------------------------------------------------------------------
  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/commerce/inventory',
      tags: ['Commerce: inventory'],
      summary: 'Stock levels',
      ...guard('commerce.inventory.read'),
      request: { query: paginationQuerySchema.extend({ q: z.string().max(100).optional() }) },
      responses: {
        200: jsonResponse(pageSchema(InventorySchema, 'InventoryPage'), 'Inventory'),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => c.json(await s.inventory.list(c.req.valid('query')), 200),
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/admin/commerce/inventory/{variantId}',
      tags: ['Commerce: inventory'],
      summary: 'Set (`stockedQuantity`) or adjust (`delta`) the stock of a variant',
      ...guard('commerce.inventory.write'),
      request: {
        params: variantParams,
        body: jsonBody(
          z.union([
            z.object({ stockedQuantity: z.int().min(0).max(100_000_000) }),
            z.object({ delta: z.int().min(-100_000_000).max(100_000_000) }),
          ]),
        ),
      },
      responses: {
        200: jsonResponse(InventorySchema, 'The new level'),
        ...errorResponses(400, 401, 403, 404, 409),
      },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const change =
        'stockedQuantity' in body ? { set: body.stockedQuantity } : { delta: body.delta };
      return c.json(await s.inventory.adjust(c.req.valid('param').variantId, change), 200);
    },
  );

  // ---- orders -----------------------------------------------------------------------------------
  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/commerce/orders',
      tags: ['Commerce: orders'],
      summary: 'List orders',
      ...guard('commerce.orders.read'),
      request: {
        query: paginationQuerySchema.extend({
          status: z.enum(['pending', 'confirmed', 'completed', 'canceled']).optional(),
          paymentStatus: z
            .enum(['awaiting', 'authorized', 'captured', 'failed', 'canceled', 'refunded'])
            .optional(),
          customerId: z.string().optional(),
          q: z
            .string()
            .max(200)
            .optional()
            .openapi({ description: 'Email or order number (#1001).' }),
        }),
      },
      responses: {
        200: jsonResponse(pageSchema(OrderSchema, 'OrderPage'), 'Orders'),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => c.json(await s.orders.list(c.req.valid('query')), 200),
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/commerce/orders/{id}',
      tags: ['Commerce: orders'],
      summary: 'Get an order',
      ...guard('commerce.orders.read'),
      request: { params: idParams },
      responses: { 200: jsonResponse(OrderSchema, 'The order'), ...errorResponses(401, 403, 404) },
    }),
    async (c) => c.json(await s.orders.get(c.req.valid('param').id), 200),
  );

  const orderAction = (
    path: string,
    summary: string,
    body: z.ZodObject | undefined,
    run: (id: string, input: Record<string, unknown>) => Promise<unknown>,
  ) =>
    router.openapi(
      createRoute({
        method: 'post',
        path: `/admin/commerce/orders/{id}/${path}`,
        tags: ['Commerce: orders'],
        summary,
        ...guard('commerce.orders.write'),
        request:
          body === undefined
            ? { params: idParams }
            : {
                params: idParams,
                body: { required: false, content: { 'application/json': { schema: body } } },
              },
        responses: {
          200: jsonResponse(OrderSchema, 'The order'),
          ...errorResponses(400, 401, 403, 404, 409),
          502: { description: 'Provider error' },
        },
      }),
      async (c) => {
        const id = c.req.valid('param').id;
        // Bodies are optional: the validator yields {} when no JSON body is sent, and rejects
        // malformed or invalid JSON with a 400 before this handler runs.
        const input =
          body === undefined ? {} : (c.req.valid('json' as never) as Record<string, unknown>);
        await run(id, input);
        return c.json(await s.orders.get(id), 200);
      },
    );

  orderAction(
    'cancel',
    'Cancel (releases or restocks; voids or refunds the payment)',
    z.object({ reason: z.string().max(200).optional() }),
    (id, input) => s.orders.cancel(id, typeof input.reason === 'string' ? input.reason : undefined),
  );
  orderAction('capture', 'Capture an authorized payment', undefined, (id) =>
    s.payments.capture(id),
  );
  orderAction('refund', 'Refund the captured payment in full', undefined, (id) =>
    s.payments.refund(id),
  );
  orderAction(
    'fulfillments',
    'Create the fulfillment (hand to the fulfillment provider)',
    trackingSchema,
    (id, input) => s.orders.fulfill(id, trackingSchema.parse(input)),
  );
  orderAction('ship', 'Mark shipped (optionally with tracking)', trackingSchema, (id, input) =>
    s.orders.ship(id, trackingSchema.parse(input)),
  );
  orderAction('deliver', 'Mark delivered', undefined, (id) => s.orders.deliver(id));

  router.openapi(
    createRoute({
      method: 'post',
      path: '/admin/commerce/maintenance/release-expired',
      tags: ['Commerce: orders'],
      summary: 'Release checkouts whose payment window closed (runs automatically every minute)',
      ...guard('commerce.orders.write'),
      responses: {
        200: jsonResponse(z.object({ released: z.number().int() }), 'Released'),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => c.json({ released: await s.payments.releaseExpired() }, 200),
  );

  // ---- customers --------------------------------------------------------------------------------
  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/commerce/customers',
      tags: ['Commerce: customers'],
      summary: 'List customers',
      ...guard('commerce.customers.read'),
      request: { query: paginationQuerySchema.extend({ q: z.string().max(200).optional() }) },
      responses: {
        200: jsonResponse(pageSchema(CustomerSchema, 'CustomerPage'), 'Customers'),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => c.json(await s.customers.list(c.req.valid('query')), 200),
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/commerce/customers/{id}',
      tags: ['Commerce: customers'],
      summary: 'Get a customer',
      ...guard('commerce.customers.read'),
      request: { params: idParams },
      responses: {
        200: jsonResponse(CustomerSchema, 'The customer'),
        ...errorResponses(401, 403, 404),
      },
    }),
    async (c) => c.json(await s.customers.get(c.req.valid('param').id), 200),
  );

  // ---- discounts --------------------------------------------------------------------------------
  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/commerce/discounts',
      tags: ['Commerce: discounts'],
      summary: 'List discounts',
      ...guard('commerce.discounts.read'),
      request: { query: paginationQuerySchema },
      responses: {
        200: jsonResponse(pageSchema(DiscountSchema, 'DiscountPage'), 'Discounts'),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => c.json(await s.discounts.list(c.req.valid('query')), 200),
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/admin/commerce/discounts',
      tags: ['Commerce: discounts'],
      summary: 'Create a discount code',
      ...guard('commerce.discounts.write'),
      request: { body: jsonBody(DiscountInputSchema) },
      responses: {
        201: jsonResponse(DiscountSchema, 'Created'),
        ...errorResponses(400, 401, 403, 409),
      },
    }),
    async (c) => c.json(await s.discounts.create(c.req.valid('json')), 201),
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/admin/commerce/discounts/{id}',
      tags: ['Commerce: discounts'],
      summary: 'Update a discount',
      ...guard('commerce.discounts.write'),
      request: { params: idParams, body: jsonBody(DiscountInputSchema.partial()) },
      responses: {
        200: jsonResponse(DiscountSchema, 'Updated'),
        ...errorResponses(400, 401, 403, 404),
      },
    }),
    async (c) =>
      c.json(await s.discounts.update(c.req.valid('param').id, c.req.valid('json')), 200),
  );

  router.openapi(
    createRoute({
      method: 'delete',
      path: '/admin/commerce/discounts/{id}',
      tags: ['Commerce: discounts'],
      summary: 'Delete a discount',
      ...guard('commerce.discounts.write'),
      request: { params: idParams },
      responses: { 204: { description: 'Deleted' }, ...errorResponses(401, 403, 404) },
    }),
    async (c) => {
      await s.discounts.delete(c.req.valid('param').id);
      return c.body(null, 204);
    },
  );

  // ---- shipping & providers -----------------------------------------------------------------------
  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/commerce/shipping-options',
      tags: ['Commerce: settings'],
      summary: 'List shipping options',
      ...guard('commerce.settings.read'),
      responses: {
        200: jsonResponse(z.array(ShippingOptionSchema), 'Options'),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => c.json(await s.shipping.list(), 200),
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/admin/commerce/shipping-options',
      tags: ['Commerce: settings'],
      summary: 'Create a shipping option (prices per currency, in minor units)',
      ...guard('commerce.settings.write'),
      request: { body: jsonBody(ShippingOptionInputSchema) },
      responses: {
        201: jsonResponse(ShippingOptionSchema, 'Created'),
        ...errorResponses(400, 401, 403),
      },
    }),
    async (c) => c.json(await s.shipping.create(c.req.valid('json')), 201),
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/admin/commerce/shipping-options/{id}',
      tags: ['Commerce: settings'],
      summary: 'Update a shipping option',
      ...guard('commerce.settings.write'),
      request: { params: idParams, body: jsonBody(ShippingOptionInputSchema.partial()) },
      responses: {
        200: jsonResponse(ShippingOptionSchema, 'Updated'),
        ...errorResponses(400, 401, 403, 404),
      },
    }),
    async (c) => c.json(await s.shipping.update(c.req.valid('param').id, c.req.valid('json')), 200),
  );

  router.openapi(
    createRoute({
      method: 'delete',
      path: '/admin/commerce/shipping-options/{id}',
      tags: ['Commerce: settings'],
      summary: 'Delete a shipping option',
      ...guard('commerce.settings.write'),
      request: { params: idParams },
      responses: { 204: { description: 'Deleted' }, ...errorResponses(401, 403, 404) },
    }),
    async (c) => {
      await s.shipping.delete(c.req.valid('param').id);
      return c.body(null, 204);
    },
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/admin/commerce/providers',
      tags: ['Commerce: settings'],
      summary: 'Installed payment and fulfillment providers',
      ...guard('commerce.settings.read'),
      responses: {
        200: jsonResponse(
          z.object({
            payment: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
                owner: z.string(),
                currencies: z.array(z.string()).nullable(),
              }),
            ),
            fulfillment: z.array(z.object({ id: z.string(), name: z.string(), owner: z.string() })),
            currencies: z.array(z.string()),
          }),
          'Providers',
        ),
        ...errorResponses(401, 403),
      },
    }),
    (c) =>
      c.json(
        {
          payment: s.payments.providers.list().map(({ id, name, owner, provider }) => ({
            id,
            name,
            owner,
            currencies: provider.currencies === undefined ? null : [...provider.currencies],
          })),
          fulfillment: s.shipping.providers
            .list()
            .map(({ id, name, owner }) => ({ id, name, owner })),
          currencies: s.options.currencies,
        },
        200,
      ),
  );
}
