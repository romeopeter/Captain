import { defineModule, type ServiceContainer } from '@cpt/core';
import { commerceSchema } from './db/schema.js';
import { type CommerceOptions, commerceOptionsSchema } from './options.js';
import { COMMERCE_MIGRATIONS } from './paths.js';
import { COMMERCE_PERMISSIONS } from './permissions.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerStoreRoutes } from './routes/store.js';
import { type CommerceServices, createCommerceServices } from './services/index.js';

/** One expiry sweeper per running Captain instance (tests may run several in one process). */
const sweepers = new WeakMap<ServiceContainer, NodeJS.Timeout>();

function commerceServices(services: ServiceContainer): CommerceServices {
  return {
    options: services.resolve('commerce.catalog').options,
    catalog: services.resolve('commerce.catalog'),
    inventory: services.resolve('commerce.inventory'),
    customers: services.resolve('commerce.customers'),
    discounts: services.resolve('commerce.discounts'),
    shipping: services.resolve('commerce.shipping'),
    carts: services.resolve('commerce.carts'),
    orders: services.resolve('commerce.orders'),
    payments: services.resolve('commerce.payments'),
    checkout: services.resolve('commerce.checkout'),
  };
}

/**
 * @cpt/commerce: the opt-in headless commerce engine.
 *
 * Enabled with `modules: { commerce: true }` (or an options object). Payment providers are plugins
 * (see @cpt/payment-manual and @cpt/payment-paystack) that register into `commerce.payments`.
 */
export const commerceModule = defineModule<CommerceOptions>({
  name: 'commerce',
  version: '0.1.0',
  description:
    'Headless commerce: products, multi-currency pricing, inventory, carts, checkout, orders and discounts.',
  options: commerceOptionsSchema,
  migrations: COMMERCE_MIGRATIONS,
  permissions: COMMERCE_PERMISSIONS,
  admin: {
    navigation: [
      {
        id: 'commerce.orders',
        label: 'Orders',
        path: '/commerce/orders',
        icon: 'shopping-bag',
        group: 'main',
        order: 200,
        permission: 'commerce.orders.read',
      },
      {
        id: 'commerce.products',
        label: 'Products',
        path: '/commerce/products',
        icon: 'package',
        group: 'main',
        order: 210,
        permission: 'commerce.products.read',
      },
      {
        id: 'commerce.inventory',
        label: 'Inventory',
        path: '/commerce/inventory',
        icon: 'warehouse',
        group: 'main',
        order: 220,
        permission: 'commerce.inventory.read',
      },
      {
        id: 'commerce.customers',
        label: 'Customers',
        path: '/commerce/customers',
        icon: 'users-round',
        group: 'main',
        order: 230,
        permission: 'commerce.customers.read',
      },
      {
        id: 'commerce.discounts',
        label: 'Discounts',
        path: '/commerce/discounts',
        icon: 'ticket-percent',
        group: 'main',
        order: 240,
        permission: 'commerce.discounts.read',
      },
      {
        id: 'commerce.shipping',
        label: 'Shipping & payments',
        path: '/settings/commerce',
        icon: 'truck',
        group: 'settings',
        order: 40,
        permission: 'commerce.settings.read',
      },
    ],
    slots: [
      {
        slot: 'dashboard.widgets',
        id: 'commerce.sales',
        label: 'Sales overview',
        order: 10,
        permission: 'commerce.orders.read',
      },
      {
        slot: 'product.detail.tabs',
        id: 'commerce.variants',
        label: 'Variants & pricing',
        order: 10,
        permission: 'commerce.products.read',
      },
      {
        slot: 'product.detail.tabs',
        id: 'commerce.inventory',
        label: 'Inventory',
        order: 20,
        permission: 'commerce.inventory.read',
      },
    ],
  },

  async register(ctx) {
    const services = await createCommerceServices({
      db: ctx.db,
      tables: ctx.db.schema(commerceSchema),
      core: ctx.tables,
      events: ctx.events,
      options: ctx.module.options,
      logger: ctx.logger,
    });
    ctx.services.register('commerce.catalog', services.catalog, 'commerce');
    ctx.services.register('commerce.inventory', services.inventory, 'commerce');
    ctx.services.register('commerce.customers', services.customers, 'commerce');
    ctx.services.register('commerce.discounts', services.discounts, 'commerce');
    ctx.services.register('commerce.shipping', services.shipping, 'commerce');
    ctx.services.register('commerce.carts', services.carts, 'commerce');
    ctx.services.register('commerce.orders', services.orders, 'commerce');
    ctx.services.register('commerce.payments', services.payments, 'commerce');
    ctx.services.register('commerce.checkout', services.checkout, 'commerce');
  },

  boot(ctx) {
    const seconds = ctx.module.options.sweepIntervalSeconds;
    if (seconds === 0) return;
    const payments = ctx.services.resolve('commerce.payments');
    const timer = setInterval(() => {
      payments
        .releaseExpired()
        .catch((error: unknown) => ctx.logger.error({ err: error }, 'expiry sweep failed'));
    }, seconds * 1000);
    timer.unref();
    sweepers.set(ctx.services, timer);
  },

  shutdown(ctx) {
    clearInterval(sweepers.get(ctx.services));
    sweepers.delete(ctx.services);
  },

  routes(router, ctx) {
    const services = commerceServices(ctx.services);
    registerStoreRoutes(router, services);
    registerAdminRoutes(router, services);
  },
});

export default commerceModule;

export type { PaymentEvent, ProductEvent } from './augment.js';
export * from './db/schema.js';
export * from './dto.js';
export * from './inputs.js';
export { formatMoney, isKnownCurrency, minorUnits, percentOf } from './money.js';
export {
  type CommerceOptions,
  type CommerceOptionsInput,
  commerceOptionsSchema,
} from './options.js';
export { COMMERCE_PERMISSIONS } from './permissions.js';
export * from './providers/types.js';
export { CartService, type CartView } from './services/carts.js';
export { CatalogService, type StoreReadOptions } from './services/catalog.js';
export { type CheckoutInput, type CheckoutResult, CheckoutService } from './services/checkout.js';
export { CustomerService } from './services/customers.js';
export { DiscountService } from './services/discounts.js';
export {
  type ProductExpander,
  type ProductExpansionContext,
  ProductExpansions,
} from './services/expansions.js';
export { type CommerceServices, createCommerceServices } from './services/index.js';
export { type InventoryDto, InventoryService, type StockLine } from './services/inventory.js';
export { OrderService } from './services/orders.js';
export { PaymentService } from './services/payments.js';
export { ShippingService } from './services/shipping.js';
export { computeTotals, discountAmount } from './services/totals.js';
