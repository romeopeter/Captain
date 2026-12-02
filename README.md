# Captain (CPT)

**Composable, opt-in Content & Commerce (2cMS) for TypeScript.**

Captain is a headless, event-driven modular monolith. One kernel, three products, one config file:

| `cpt.config.ts`                              | You get                                       |
| -------------------------------------------- | --------------------------------------------- |
| `modules: { content: true }`                 | A headless CMS                                |
| `modules: { commerce: true }`                | A headless commerce engine                    |
| `modules: { content: true, commerce: true }` | A unified 2cMS (`bridge-2cms` auto-activates) |

A disabled module contributes **nothing** to the running process: its package is never loaded, its tables are never migrated, its routes never mount, and its admin UI entries never appear.

> **Status: Phase 5 of 6 complete.** The kernel (`@cpt/core`), the headless CMS (`@cpt/content`), the headless commerce engine (`@cpt/commerce`, with Paystack and manual payment plugins), the 2cMS bridge (`@cpt/bridge-2cms`), the typed client (`@cpt/sdk`) and the adaptive admin (`@cpt/admin-shell`) are production-grade and tested on SQLite and PostgreSQL. See the [roadmap](#roadmap).

## Quickstart

Requirements: Node.js >= 22.12 (22.18+ recommended), npm 10+.

```bash
npm install
npm run build -w @cpt/admin-shell   # build the admin once
npm run dev                         # API on http://localhost:9000, admin on http://localhost:9000/app
                                    # (plus the admin dev server with hot reload on :5173/app/)
```

Open http://localhost:9000/app and create the first administrator, or use the API directly:

```bash
curl http://localhost:9000/health
open http://localhost:9000/docs     # interactive API reference (OpenAPI 3.1 at /openapi.json)

# create the first admin (only allowed while no users exist)
curl -X POST http://localhost:9000/admin/auth/bootstrap \
  -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"a long passphrase"}'
```

Toggle modules without editing code (the starter reads these):

```bash
CPT_COMMERCE=false npm run dev      # CMS only
CPT_CONTENT=false  npm run dev      # commerce only
```

## Monorepo

npm workspaces + Turborepo.

| Package                                              | Purpose                                                                                                                                              | Phase           |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| [`@cpt/core`](packages/core)                         | Micro-kernel: config, dual-dialect DB, typed events, auth/RBAC, link registry, media storage, webhooks, module lifecycle, HTTP/OpenAPI, CLI          | 1 (done)        |
| [`@cpt/content`](packages/content)                   | Opt-in headless CMS: content types, components, dynamic zones, i18n, draft/publish, generated REST API                                               | 2 (done)        |
| [`@cpt/commerce`](packages/commerce)                 | Opt-in headless commerce: products, multi-currency prices, inventory reservations, carts, discounts, checkout, orders, payment/fulfillment providers | 3 (done)        |
| [`@cpt/payment-manual`](packages/payment-manual)     | Manual payments (bank transfer, cash on delivery)                                                                                                    | 3 (done)        |
| [`@cpt/payment-paystack`](packages/payment-paystack) | Paystack payments (hosted checkout, verify, refunds, signed webhooks)                                                                                | 3 (done)        |
| [`@cpt/bridge-2cms`](packages/bridge-2cms)           | Auto-activates with both: product stories, `?expand=content`, Product Picker field                                                                   | 4 (done)        |
| [`@cpt/sdk`](packages/sdk)                           | Zero-dependency typed client for the storefront and content APIs, with content type codegen (`cpt-sdk generate`)                                     | 4 (done)        |
| [`@cpt/admin-shell`](packages/admin-shell)           | React + shadcn/ui admin served at `/app`; navigation, pages, tabs and widgets follow the enabled modules                                             | 5 (done)        |
| [`apps/starter`](apps/starter)                       | Ready-to-run application                                                                                                                             | 1, presets in 6 |

```bash
npm run build        # turbo: build every package (dependency order, cached)
npm run typecheck    # turbo: tsc --noEmit everywhere
npm test             # turbo: vitest everywhere
npm run lint         # biome
npm run verify       # all of the above
```

Workspace packages resolve to their TypeScript sources during development and tests (custom `@cpt/source` export condition), so no build step is needed until you deploy.

## Configuration

```ts
// cpt.config.ts
import { defineConfig } from '@cpt/core';

export default defineConfig({
  modules: { content: true, commerce: true },
  // Everything below is optional:
  database: { url: process.env.DATABASE_URL }, // file:, libsql:, postgres://, pglite:
  events: { driver: 'memory' }, // or { driver: 'bullmq' } + REDIS_URL
  storage: { driver: 'local' }, // or s3 | r2 | cloudinary
  media: { formats: ['webp'], breakpoints: [320, 768, 1280] },
});
```

Precedence: explicit config > environment variable > default.

| Variable                       | Default                       | Notes                                                       |
| ------------------------------ | ----------------------------- | ----------------------------------------------------------- |
| `PORT` / `HOST`                | `9000` / `0.0.0.0`            |                                                             |
| `CPT_PUBLIC_URL`               | `http://localhost:$PORT`      | Used for absolute media URLs and OpenAPI servers            |
| `DATABASE_URL`                 | `file:./.cpt/captain.db`      | SQLite via libSQL; `postgres://...` for PostgreSQL          |
| `CPT_JWT_SECRET`               | random per process (dev only) | **Required in production**, at least 32 characters          |
| `REDIS_URL`                    | (none)                        | Required when `events.driver` is `bullmq`                   |
| `LOG_LEVEL`                    | `info`                        | pino levels                                                 |
| `PAYSTACK_SECRET_KEY`          | (none)                        | Enables Paystack in the starter (`sk_test_…` / `sk_live_…`) |
| `CPT_CONTENT` / `CPT_COMMERCE` | `true`                        | Starter module toggles                                      |
| `CPT_ADMIN` / `CPT_ADMIN_PATH` | `true` / `/app`               | Serve the admin UI, and where                               |

Optional infrastructure for production-like local runs: `docker compose up -d` (PostgreSQL 17 + Redis 7).

## CLI

```bash
npx cpt start                       # boot and serve (applies pending migrations by default)
npx cpt migrate                     # apply migrations for core + enabled modules, then exit
npx cpt user:create --email ops@example.com --role super_admin   # password via CPT_ADMIN_PASSWORD
```

## Core API surface (Phase 1)

| Area          | Endpoints                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| System        | `GET /health`, `GET /health/live`, `GET /openapi.json`, `GET /docs`, `GET /admin/manifest`             |
| Auth          | `GET /admin/auth/status`, `POST /admin/auth/bootstrap`, `POST /admin/auth/login`, `GET /admin/auth/me` |
| Users & roles | `/admin/users`, `/admin/roles`, `GET /admin/permissions`                                               |
| Media         | `/admin/media` (multipart upload, list, edit, delete), `GET /uploads/*` (local driver)                 |
| Webhooks      | `/admin/webhooks`, `POST /admin/webhooks/{id}/rotate-secret`, `POST /admin/webhooks/{id}/test`         |
| Links         | `GET /admin/links`, `GET /admin/links/definitions`                                                     |

### Content API (Phase 2, when `modules.content` is enabled)

| Area                 | Endpoints                                                                                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content-Type Builder | `/admin/content/types`, `/admin/content/components`, `GET /admin/content/field-types`                                                                                              |
| Generated API        | `/api/content/{type}` and `/api/content/{type}/{id}`: list/filter/sort/search/populate, create, update, delete, `.../publish`, `.../unpublish`, `.../discard`, `.../localizations` |
| Discovery            | `GET /api/content/_schema` (JSON Schema per type), `GET /api/content/_locales`                                                                                                     |

```bash
curl "localhost:9000/api/content/articles?filter[views][gte]=10&sort=title:asc&populate=author&locale=fr"
```

See [`packages/content`](packages/content) for field types, permissions and query syntax.

### Commerce API (Phase 3, when `modules.commerce` is enabled)

| Area       | Endpoints                                                                                                                                                                                            |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Storefront | `/store/products`, `/store/carts` (+ line items, discounts, shipping options, payment providers), `POST /store/checkout`, `/store/orders/{id}` (`x-order-token`)                                     |
| Payments   | `POST /store/payment-providers/{provider}/webhook`, `POST /store/orders/{id}/payment/verify`                                                                                                         |
| Admin      | `/admin/commerce/products`, `/variants`, `/inventory`, `/orders` (+ `cancel`, `capture`, `refund`, `fulfillments`, `ship`, `deliver`), `/customers`, `/discounts`, `/shipping-options`, `/providers` |

Money is integer minor units (`150000` NGN = ₦1,500.00). See [`packages/commerce`](packages/commerce).

### Admin (Phase 5, `@cpt/admin-shell`)

Captain serves the admin at `/app`. It reads `GET /admin/manifest`, so its sidebar, pages, product tabs, dashboard widgets and field editors follow `cpt.config.ts`: turn commerce off and the Orders page, the Variants tab and the sales widget disappear; turn both modules on and the bridge's Story tab and Product Picker appear. See [`packages/admin-shell`](packages/admin-shell).

### Content + commerce (Phase 4, `@cpt/bridge-2cms`, automatic when both are enabled)

Every product gets a linked, localized **product story** (`/api/content/product-stories`), created on
`product.created` and removed with the product. Storefront reads can include it in the same request,
fetched with one SQL query per page:

```bash
curl "localhost:9000/store/products?currency=NGN&expand=content&locale=fr"
```

Content types can embed products with the **Product Picker** field (`type: 'product-picker'`), populated with live prices (`?populate=products&currency=USD`). See [`packages/bridge-2cms`](packages/bridge-2cms).

### Typed client (`@cpt/sdk`)

```ts
import { createClient } from '@cpt/sdk';
import type { ContentTypes } from './cpt-types'; // npx cpt-sdk generate --url http://localhost:9000 --out src/cpt-types.ts

const cpt = createClient<ContentTypes>({ baseUrl: 'http://localhost:9000' });
const { data } = await cpt.content.list('articles', {
  filter: { views: { gte: 10 } },
  populate: ['author'],
});
const products = await cpt.store.products.list({ currency: 'NGN', expand: ['content'] });
```

See [`packages/sdk`](packages/sdk).

Errors are RFC 9457 `application/problem+json`. Webhooks are signed: `X-CPT-Signature: t=<unix>,v1=<hex HMAC-SHA256>`; verify with `verifyWebhookSignature()` from `@cpt/core`.

## Roadmap

1. **Monorepo & `@cpt/core` micro-kernel** (done)
2. **`@cpt/content`: dynamic content types, field types, components & dynamic zones, i18n, draft/publish, generated REST API** (done)
3. **`@cpt/commerce`: products, multi-currency pricing, inventory reservation, carts, checkout, orders, payment/fulfillment providers, Paystack & manual payments** (done)
4. **`@cpt/bridge-2cms` (product stories, `?expand=content`, Product Picker) and `@cpt/sdk` (typed client + codegen)** (done)
5. **`@cpt/admin-shell`: adaptive React 19 + shadcn/ui admin (orders table, product sheets, content editor with Tiptap and dnd-kit blocks, Content-Type Builder, media library, ⌘K palette, UI slots)** (done)
6. Starter presets, cross-mode integration tests, deployment guides (Docker, Railway, Fly.io, VPS)

## License

MIT
