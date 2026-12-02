# @cpt/commerce

Opt-in headless commerce for Captain: products and variants, multi-currency price sets, inventory
with checkout reservations, carts, discounts, shipping, checkout, orders, and pluggable payment and
fulfillment providers.

```ts
// cpt.config.ts
import { manualPayments } from '@cpt/payment-manual';
import { paystackPayments } from '@cpt/payment-paystack';

export default defineConfig({
  modules: { commerce: { currencies: ['NGN', 'USD', 'GBP'] } },
  plugins: [manualPayments(), paystackPayments({ secretKey: process.env.PAYSTACK_SECRET_KEY })],
});
```

When the module is disabled the kernel never loads it: no `commerce_*` tables, no `/store` or
`/admin/commerce` routes, no `commerce.*` permissions, and payment plugins stay inactive.

## Options

| Option                  | Default        |                                                        |
| ----------------------- | -------------- | ------------------------------------------------------ |
| `currencies`            | `['USD']`      | ISO 4217 codes products are priced in                  |
| `defaultCurrency`       | first currency | Used when a cart or store request names none           |
| `reservationTtlMinutes` | `30`           | How long checkout holds stock while payment is pending |
| `sweepIntervalSeconds`  | `60`           | Expiry sweeper interval (`0` disables it)              |
| `orderNumberStart`      | `1000`         | First order number                                     |

**Money is integer minor units** everywhere: `150000` with `NGN` is ₦1,500.00.

## Storefront API

| Endpoint                                                                           |                                                            |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `GET /store/products?currency=&q=&expand=&locale=`, `GET /store/products/{handle}` | Published catalogue priced in one currency                 |
| `POST /store/carts`, `GET/PATCH /store/carts/{id}`                                 | Carts (the id is the shopper's capability)                 |
| `POST /store/carts/{id}/line-items`, `PATCH/DELETE …/line-items/{lineId}`          | Items                                                      |
| `POST/DELETE /store/carts/{id}/discounts`                                          | Discount code                                              |
| `GET /store/carts/{id}/shipping-options`, `…/payment-providers`                    | Checkout choices                                           |
| `POST /store/checkout`                                                             | Place the order; returns `{ order, payment, accessToken }` |
| `GET /store/orders/{id}`, `POST /store/orders/{id}/payment/verify`                 | With header `x-order-token`                                |
| `POST /store/payment-providers/{provider}/webhook`                                 | Signed provider webhooks                                   |

### Product expansions

Other modules can attach data to storefront products without commerce knowing about them:

```ts
ctx.services
  .resolve('commerce.catalog')
  .expansions.register(
    'reviews',
    async (products, { currency, locale }) =>
      new Map(/* productId -> data, one query for the page */),
    'my-module',
  );
```

`?expand=reviews` then adds `expanded.reviews` to every product (`null` when the map has no entry);
unknown names are rejected with a 400. `@cpt/bridge-2cms` registers `content` this way.

## Admin API (`/admin/commerce`)

Products and variants, inventory (`POST /inventory/{variantId}` with `stockedQuantity` or `delta`),
orders (`cancel`, `capture`, `refund`, `fulfillments`, `ship`, `deliver`), customers, discounts,
shipping options, and installed providers. Permissions: `commerce.products.*`,
`commerce.inventory.*`, `commerce.orders.*`, `commerce.customers.read`, `commerce.discounts.*`,
`commerce.settings.*`.

## Writing a provider

```ts
import { definePaymentProvider } from '@cpt/commerce';

const myGateway = definePaymentProvider({
  id: 'my-gateway',
  name: 'My Gateway',
  currencies: ['NGN'],
  async initiate(input) {
    /* call the API */ return { status: 'requires_action', reference, redirectUrl };
  },
  async verify(payment) {
    /* ... */ return { status: 'captured', amount, currency };
  },
  async webhook({ rawBody, headers }) {
    /* verify signature, translate */ return { reference, result };
  },
});
```

Register it from a module's `register()` hook:
`ctx.services.resolve('commerce.payments').providers.register(myGateway, 'my-module')`.

## Events

`product.created|updated|deleted`, `inventory.adjusted`, `customer.created`,
`order.created|placed|canceled|fulfilled|shipped|delivered|completed`,
`order.payment_requires_refund`, `payment.captured|failed|refunded`.

Domain rule: this package imports `@cpt/core` only, never `@cpt/content`.
