import { slotRegistry } from '@/slots/registry';
import { InventoryTab, VariantsTab } from './variants';
import { SalesWidget } from './widgets';

/** UI components for the slot contributions commerce declares in its module manifest. */
export function registerCommerceSlots(): void {
  slotRegistry.register('dashboard.widgets', 'commerce.sales', SalesWidget);
  slotRegistry.register('product.detail.tabs', 'commerce.variants', VariantsTab);
  slotRegistry.register('product.detail.tabs', 'commerce.inventory', InventoryTab);
}
