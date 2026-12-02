import type { CoreTables, DatabaseManager, EventBus, Logger } from '@cpt/core';
import type { CommerceTables } from '../db/schema.js';
import type { CommerceOptions } from '../options.js';
import {
  type FulfillmentProvider,
  manualFulfillmentProvider,
  type PaymentProvider,
  ProviderRegistry,
} from '../providers/types.js';
import { CartService } from './carts.js';
import { CatalogService } from './catalog.js';
import { CheckoutService } from './checkout.js';
import { Counters } from './counters.js';
import { CustomerService } from './customers.js';
import { DiscountService } from './discounts.js';
import { InventoryService } from './inventory.js';
import { OrderService } from './orders.js';
import { PaymentService } from './payments.js';
import { ShippingService } from './shipping.js';

export interface CommerceServices {
  options: CommerceOptions;
  catalog: CatalogService;
  inventory: InventoryService;
  customers: CustomerService;
  discounts: DiscountService;
  shipping: ShippingService;
  carts: CartService;
  orders: OrderService;
  payments: PaymentService;
  checkout: CheckoutService;
}

/** Wires the commerce services together (the module's composition root). */
export async function createCommerceServices(deps: {
  db: DatabaseManager;
  tables: CommerceTables;
  core: CoreTables;
  events: EventBus;
  options: CommerceOptions;
  logger: Logger;
}): Promise<CommerceServices> {
  const { db, tables, core, events, options, logger } = deps;
  const paymentProviders = new ProviderRegistry<PaymentProvider>('payment');
  const fulfillmentProviders = new ProviderRegistry<FulfillmentProvider>('fulfillment');
  fulfillmentProviders.register(manualFulfillmentProvider, 'commerce');

  const counters = new Counters(db, tables);
  await counters.ensure('order', options.orderNumberStart);

  const catalog = new CatalogService({ db, tables, core, events, options });
  const inventory = new InventoryService({ db, tables, events });
  const customers = new CustomerService({ db, tables, events });
  const discounts = new DiscountService({ db, tables, options });
  const shipping = new ShippingService({ db, tables, options, providers: fulfillmentProviders });
  const carts = new CartService({
    db,
    tables,
    core,
    options,
    catalog,
    inventory,
    discounts,
    shipping,
  });
  const orders = new OrderService({ db, tables, events, inventory, fulfillmentProviders, logger });
  const payments = new PaymentService({
    db,
    tables,
    events,
    orders,
    inventory,
    providers: paymentProviders,
    logger,
  });
  orders.attachPayments(payments);
  const checkout = new CheckoutService({
    db,
    tables,
    events,
    options,
    carts,
    inventory,
    discounts,
    customers,
    counters,
    orders,
    payments,
  });
  return {
    options,
    catalog,
    inventory,
    customers,
    discounts,
    shipping,
    carts,
    orders,
    payments,
    checkout,
  };
}
