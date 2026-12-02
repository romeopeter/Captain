# @cpt/sdk

Typed TypeScript client for Captain's storefront (`/store`) and content (`/api/content`) APIs, plus
a generator that turns your content types into TypeScript types.

- **Zero dependencies**, runtime-agnostic: only `fetch` and `URLSearchParams` (browsers, Node 20+,
  Deno, Bun, edge runtimes). Inject `fetch` for tests or custom transports.
- Wire types are **contract-tested** against the server's DTOs at compile time, so they cannot drift.
- Errors are `CptApiError` instances carrying the RFC 9457 problem: `status`, stable `code`, and
  `issues` with field paths (`error.fieldErrors()` for forms).

```bash
npm install @cpt/sdk
npx cpt-sdk generate --url http://localhost:9000 --out src/cpt-types.ts            # public types
npx cpt-sdk generate --url http://localhost:9000 --token "$CPT_TOKEN" --out src/cpt-types.ts  # all types
```

```ts
import { createClient, isCptApiError, type ContentEntry, type StoreProduct } from '@cpt/sdk';
import type { ContentTypes, ProductStory } from './cpt-types';

const cpt = createClient<ContentTypes>({ baseUrl: 'https://api.example.com' });

// Content: route segments, fields, filters and sort keys are all typed.
const { data, meta } = await cpt.content.list('articles', {
  locale: 'fr',
  filter: { views: { gte: 10 }, category: 'guide' },
  sort: [['publishDate', 'desc']],
  populate: ['author'],
});
const home = await cpt.content.single('home-page');

// Storefront
const products = await cpt.store.products.list({ currency: 'NGN', q: 'scarf' });
let cart = await cpt.store.carts.create({ currency: 'NGN' });
cart = await cpt.store.carts.addItem(cart.id, products.items[0].variants[0].id, 2);
cart = await cpt.store.carts.update(cart.id, { email, shippingAddress, shippingOptionId });
const { order, payment, accessToken } = await cpt.store.checkout({
  cartId: cart.id,
  provider: 'paystack',
  callbackUrl,
});
if (payment?.redirectUrl) location.assign(payment.redirectUrl);

// With content + commerce (bridge-2cms): products with their story, in one request
const scarf: StoreProduct<{ content: ContentEntry<ProductStory> | null }> =
  await cpt.store.products.get('adire-scarf', { expand: ['content'], locale: 'fr' });

// Admin writes
await cpt.auth.login(email, password); // or createClient({ token: () => getToken() })
await cpt.content.create('articles', { title: 'Indigo dyeing', category: 'guide' });

try {
  await cpt.store.carts.applyDiscount(cart.id, code);
} catch (error) {
  if (isCptApiError(error)) showErrors(error.fieldErrors()); // { discount: 'This discount code does not exist.' }
}
```

## API

| Namespace          | Methods                                                                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `store.products`   | `list({ currency, q, page, pageSize, expand, locale })`, `get(handleOrId, { currency, expand, locale })`                                     |
| `store.carts`      | `create`, `get`, `update`, `addItem`, `updateItem`, `removeItem`, `applyDiscount`, `removeDiscount`, `shippingOptions`, `paymentProviders`   |
| `store`            | `checkout(input)`, `orders.get(id, accessToken)`, `orders.verifyPayment(id, accessToken)`                                                    |
| `content`          | `list`, `get`, `single`, `create`, `update`, `saveSingle`, `delete`, `publish`, `unpublish`, `discard`, `localizations`, `locales`, `schema` |
| `auth`, `setToken` | `login(email, password)` stores the token for later requests; `setToken(token \| () => token)`                                               |

`content` reads accept `locale`, `status` (`draft` needs a token), `populate` (`'*'` or fields)
and `params` (extra query parameters for reference loaders, e.g. `{ currency: 'USD' }` for product
pickers). Lists add `page`, `pageSize`, `q`, `sort` and a typed `filter`.

## Generated types

`generateContentTypes(await cpt.content.schema())` (what the CLI runs) emits one interface per
content type and a `ContentTypes` map keyed by route segment. Top-level fields are always present in
responses (`null` when empty); relations, media and product pickers are typed as ids, which is what
responses contain unless they are populated. Regenerate after changing content types.
