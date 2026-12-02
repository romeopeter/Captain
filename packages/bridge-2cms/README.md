# @cpt/bridge-2cms

Auto-activated when **both** `content` and `commerce` are enabled; inert otherwise.

| Phase                                                                                                               | Status  |
| ------------------------------------------------------------------------------------------------------------------- | ------- |
| 1. Activation rule (`content && commerce`) and dependency ordering                                                  | Done    |
| 4. `product-story` link, `product.created`/`product.deleted` subscriptions, `?expand=content`, Product Picker field | Planned |

Opt out explicitly with `modules: { 'bridge-2cms': false }`.
