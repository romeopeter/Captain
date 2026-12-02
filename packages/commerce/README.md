# @cpt/commerce

Opt-in headless commerce module for Captain.

```ts
// cpt.config.ts
export default defineConfig({ modules: { commerce: true } });
```

| Phase                                                                                                                      | Status  |
| -------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1. Module manifest, toggle and lifecycle wiring                                                                            | Done    |
| 3. Products, variants, price sets, inventory reservation, carts, checkout, orders, discounts, payment/fulfilment providers | Planned |

Domain rule: this package imports `@cpt/core` only, never `@cpt/content`.
