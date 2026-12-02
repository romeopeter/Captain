import { defineModule } from '@cpt/core';

/**
 * @cpt/commerce: the opt-in headless commerce engine.
 *
 * Enabled with `modules: { commerce: true }` in cpt.config.ts. It never imports @cpt/content (and
 * vice versa): the two domains meet only through the kernel's event bus and link registry.
 *
 * Phase 1 ships the module manifest so the kernel's toggle and lifecycle machinery is exercised
 * end-to-end. Phase 3 adds products, pricing, inventory, carts, checkout, orders and providers.
 */
export const commerceModule = defineModule({
  name: 'commerce',
  version: '0.1.0',
  description:
    'Headless commerce: products, multi-currency pricing, inventory, carts, checkout and orders.',
});

export default commerceModule;
