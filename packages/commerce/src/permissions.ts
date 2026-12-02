import type { PermissionDefinition } from '@cpt/core';

export const COMMERCE_PERMISSIONS: readonly PermissionDefinition[] = [
  { key: 'commerce.products.read', description: 'View products, variants and prices' },
  {
    key: 'commerce.products.write',
    description: 'Create, edit and delete products, variants and prices',
  },
  { key: 'commerce.inventory.read', description: 'View stock levels and reservations' },
  { key: 'commerce.inventory.write', description: 'Adjust stock levels' },
  { key: 'commerce.orders.read', description: 'View orders and payments' },
  { key: 'commerce.orders.write', description: 'Cancel, capture, refund and fulfil orders' },
  { key: 'commerce.customers.read', description: 'View customers' },
  { key: 'commerce.discounts.read', description: 'View discounts' },
  { key: 'commerce.discounts.write', description: 'Create, edit and delete discounts' },
  { key: 'commerce.settings.read', description: 'View shipping options and providers' },
  { key: 'commerce.settings.write', description: 'Manage shipping options' },
];
