import type { CommerceOptionsInput } from './options.js';
import type { CartService } from './services/carts.js';
import type { CatalogService } from './services/catalog.js';
import type { CheckoutService } from './services/checkout.js';
import type { CustomerService } from './services/customers.js';
import type { DiscountService } from './services/discounts.js';
import type { InventoryService } from './services/inventory.js';
import type { OrderService } from './services/orders.js';
import type { PaymentService } from './services/payments.js';
import type { ShippingService } from './services/shipping.js';

export interface ProductEvent {
  id: string;
  handle: string;
  title: string;
}

export interface PaymentEvent {
  id: string;
  orderId: string;
  provider: string;
  amount: number;
  currency: string;
}

/** Declaration merging: commerce's options, events and services become part of the kernel's types. */
declare module '@cpt/core' {
  interface CptModuleOptions {
    commerce: CommerceOptionsInput;
  }

  interface CptEventMap {
    'product.created': ProductEvent;
    'product.updated': ProductEvent;
    'product.deleted': ProductEvent;
    'inventory.adjusted': { variantId: string; stockedQuantity: number; availableQuantity: number };
    'customer.created': { id: string; email: string };
    'order.created': { id: string; displayId: number; total: number; currency: string };
    /** Payment authorized or captured: the order is confirmed and stock is committed. */
    'order.placed': {
      id: string;
      displayId: number;
      email: string;
      total: number;
      currency: string;
    };
    'order.canceled': { id: string; displayId: number; reason: string };
    'order.fulfilled': { id: string; displayId: number };
    'order.shipped': { id: string; displayId: number };
    'order.delivered': { id: string; displayId: number };
    'order.completed': { id: string; displayId: number };
    /** Money arrived for an order that was already canceled (e.g. after its payment window). */
    'order.payment_requires_refund': {
      id: string;
      paymentId: string;
      amount: number;
      currency: string;
    };
    'payment.captured': PaymentEvent;
    'payment.failed': PaymentEvent;
    'payment.refunded': PaymentEvent;
  }

  interface CptServices {
    'commerce.catalog': CatalogService;
    'commerce.inventory': InventoryService;
    'commerce.carts': CartService;
    'commerce.checkout': CheckoutService;
    'commerce.orders': OrderService;
    'commerce.payments': PaymentService;
    'commerce.customers': CustomerService;
    'commerce.discounts': DiscountService;
    'commerce.shipping': ShippingService;
  }
}
