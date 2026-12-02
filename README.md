# Captain (CPT)

[![CI](https://github.com/romeopeter/Captain/actions/workflows/ci.yml/badge.svg)](https://github.com/romeopeter/Captain/actions/workflows/ci.yml)

**Composable, opt-in Content & Commerce (2cMS) for TypeScript.**

Captain is a headless, event-driven modular monolith. One kernel, three products, one config file:

| Preset (`CPT_PRESET`) | `cpt.config.ts`                              | You get                                                         |
| --------------------- | -------------------------------------------- | --------------------------------------------------------------- |
| `cms-only`            | `modules: { content: true }`                 | A headless CMS                                                  |
| `commerce-only`       | `modules: { commerce: true }`                | A headless commerce engine                                      |
| `full-2cms` (default) | `modules: { content: true, commerce: true }` | Both, joined by `bridge-2cms` (product stories, Product Picker) |

A disabled module contributes **nothing** to the running process: its package is never loaded, its
tables are never migrated, its routes never mount, its permissions never register and its admin
pages never appear.

- **Content**:
  - Content types defined at runtime, with components and dynamic zones (page builder).
  - i18n, draft & publish, and a generated REST API with filtering, sorting, search and population.
  - JSON Schemas for every type.
- **Commerce**:
  - Products and variants, with prices in several currencies.
  - Inventory reservations that never oversell.
  - Carts, discounts, shipping, checkout and orders.
  - Payment providers as plugins (Paystack, manual).
- **Platform**:
  - SQLite (zero-config) or PostgreSQL.
  - In-memory or Redis (BullMQ) events.
  - Local, S3, R2 or Cloudinary media with automatic image optimization.
  - RBAC, signed webhooks, and OpenAPI 3.1 at `/openapi.json` with a reference at `/docs`.
- **Admin**: a React + shadcn/ui admin served at `/app`. Navigation, pages, tabs and widgets follow
  the enabled modules.
- **SDK**: a zero-dependency typed client with content-type code generation.

## Quickstart

Requires Node.js **22.18+** and npm 10+.

```bash
git clone https://github.com/romeopeter/Captain.git && cd Captain
npm install
npm run build -w @cpt/admin-shell   # build the admin once
npm run seed                        # optional: demo content, products, images, stories
npm run dev                         # API on :9000, admin at http://localhost:9000/app (+ HMR on :5173/app/)
```

Open **http://localhost:9000/app** and create the first administrator. Then explore the API:

```bash
curl localhost:9000/health
open localhost:9000/docs                                         # interactive API reference
curl "localhost:9000/store/products?currency=USD&expand=content" # products with their stories
curl "localhost:9000/api/content/articles?populate=*&locale=en"  # published articles
```

Everything runs on SQLite in `apps/starter/.cpt/` with local uploads and in-memory events. Nothing
else needs installing.

### Presets

```bash
npm run dev:cms -w @cpt/starter         # headless CMS
npm run dev:commerce -w @cpt/starter    # headless commerce
npm run dev:full -w @cpt/starter        # unified 2cMS (the default preset)
npm run seed -w @cpt/starter -- --preset cms-only   # seed demo data for a preset
CPT_PRESET=commerce-only npm run dev    # or set the variable (macOS/Linux)
```

Use a separate `DATABASE_URL` per preset if you switch often. A database works across presets:
switching modules off hides their data, and switching them back on restores it.

## Packages

npm workspaces + Turborepo.

| Package                                              | Purpose                                                                                                                                                          |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@cpt/core`](packages/core)                         | Micro-kernel: config, dual-dialect database, typed events, auth/RBAC, link registry, media storage, webhooks, module lifecycle, HTTP/OpenAPI, CLI, admin hosting |
| [`@cpt/content`](packages/content)                   | Opt-in headless CMS                                                                                                                                              |
| [`@cpt/commerce`](packages/commerce)                 | Opt-in headless commerce                                                                                                                                         |
| [`@cpt/payment-manual`](packages/payment-manual)     | Manual payments (bank transfer, cash on delivery)                                                                                                                |
| [`@cpt/payment-paystack`](packages/payment-paystack) | Paystack (hosted checkout, verification, refunds, signed webhooks)                                                                                               |
| [`@cpt/bridge-2cms`](packages/bridge-2cms)           | Auto-activates with both modules: product stories, `?expand=content`, the Product Picker field                                                                   |
| [`@cpt/admin-shell`](packages/admin-shell)           | The admin SPA (React 19, Vite, TanStack, Tailwind, shadcn/ui)                                                                                                    |
| [`@cpt/sdk`](packages/sdk)                           | Typed storefront and content client, `cpt-sdk generate`                                                                                                          |
| [`apps/starter`](apps/starter)                       | The deployable application: presets, demo seed, `cpt.config.ts`                                                                                                  |

## Configuration

`apps/starter/cpt.config.ts` builds its configuration from a preset and the environment, so one
codebase deploys anywhere. A project of your own can also write the config directly:

```ts
// cpt.config.ts
import { defineConfig } from '@cpt/core';
import { manualPayments } from '@cpt/payment-manual';

export default defineConfig({
  modules: {
    content: { defaultLocale: 'en', locales: ['en', 'fr'] },
    commerce: { currencies: ['NGN', 'USD'] },
  },
  plugins: [manualPayments()],
  // Optional; defaults shown in the table below.
  database: { url: process.env.DATABASE_URL },
  events: { driver: 'memory' },
  storage: { driver: 'local' },
  media: { formats: ['webp'], breakpoints: [320, 768, 1280, 1920] },
});
```

Precedence: explicit config > environment variable > default.

### Environment variables

| Variable                                                                                                                                 | Default                  | Read by | Notes                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ------- | -------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                                                                                               | `development`            | kernel  | `production` enforces `CPT_JWT_SECRET`                                                 |
| `PORT` / `HOST`                                                                                                                          | `9000` / `0.0.0.0`       | kernel  |                                                                                        |
| `CPT_PUBLIC_URL`                                                                                                                         | `http://localhost:$PORT` | kernel  | Public base URL: absolute media URLs, OpenAPI servers                                  |
| `DATABASE_URL`                                                                                                                           | `file:./.cpt/captain.db` | kernel  | `file:` / `libsql:` (SQLite) or `postgres://` (PostgreSQL)                             |
| `CPT_JWT_SECRET`                                                                                                                         | random (dev only)        | kernel  | **Required in production**, ≥ 32 characters (`openssl rand -base64 48`)                |
| `REDIS_URL`                                                                                                                              | (none)                   | kernel  | With `CPT_EVENTS=bullmq`                                                               |
| `LOG_LEVEL`                                                                                                                              | `info`                   | kernel  | `trace` … `fatal`, `silent`                                                            |
| `CPT_ADMIN` / `CPT_ADMIN_PATH`                                                                                                           | `true` / `/app`          | kernel  | Serve the admin UI, and where                                                          |
| `CPT_PRESET`                                                                                                                             | `full-2cms`              | starter | `cms-only`, `commerce-only`, `full-2cms`                                               |
| `CPT_CONTENT` / `CPT_COMMERCE`                                                                                                           | (preset)                 | starter | `true`/`false`: switch one module on or off on top of the preset                       |
| `CPT_LOCALES`                                                                                                                            | `en`                     | starter | Content locales, e.g. `en,fr`; `CPT_DEFAULT_LOCALE` picks the default                  |
| `CPT_CURRENCIES`                                                                                                                         | `NGN,USD,GBP`            | starter | Commerce currencies (the first is the default)                                         |
| `CPT_CORS_ORIGINS`                                                                                                                       | `*`                      | starter | Comma-separated storefront origins                                                     |
| `CPT_EVENTS`                                                                                                                             | `memory`                 | starter | `bullmq` for multi-instance deployments (needs `REDIS_URL`)                            |
| `CPT_STORAGE`                                                                                                                            | `local`                  | starter | `local`, `s3`, `r2`, `cloudinary`                                                      |
| `CPT_UPLOADS_DIR`                                                                                                                        | `uploads`                | starter | Local storage directory                                                                |
| `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_URL`, `S3_PREFIX` |                          | starter | `CPT_STORAGE=s3` (AWS, MinIO, Tigris…); credentials fall back to the AWS default chain |
| `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_PUBLIC_URL`, `R2_PREFIX`                                   |                          | starter | `CPT_STORAGE=r2` (Cloudflare R2)                                                       |
| `CLOUDINARY_URL` or `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`                                               |                          | starter | `CPT_STORAGE=cloudinary`                                                               |
| `PAYSTACK_SECRET_KEY`, `PAYSTACK_CALLBACK_URL`                                                                                           | (none)                   | starter | Enables Paystack (manual payments are always available)                                |

Invalid combinations fail at startup with one message listing every missing variable. See
[`apps/starter/.env.example`](apps/starter/.env.example).

### CLI

```bash
npx cpt start                     # migrate (core + enabled modules) and serve
npx cpt migrate                   # apply migrations, then exit (release step)
npx cpt user:create --email ops@example.com --role super_admin   # password from CPT_ADMIN_PASSWORD
```

## APIs

Errors are RFC 9457 `application/problem+json` with field-level `issues`. The OpenAPI 3.1
document at `/openapi.json` always reflects the enabled modules.

| Area                    | Endpoints                                                                                                                                                                                                                        |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| System                  | `GET /health` (readiness), `GET /health/live` (liveness), `GET /openapi.json`, `GET /docs`, `GET /admin/manifest`                                                                                                                |
| Auth, users, roles      | `/admin/auth/*` (status, bootstrap, login, me), `/admin/users`, `/admin/roles`, `/admin/permissions`                                                                                                                             |
| Media, webhooks, links  | `/admin/media`, `/uploads/*` (local driver), `/admin/webhooks` (+ test, rotate-secret), `/admin/links`                                                                                                                           |
| Content (when enabled)  | `/admin/content/types`, `/admin/content/components`, `/admin/content/field-types`; generated `/api/content/{type}[/{id}]` (+ publish, unpublish, discard, localizations), `/api/content/_schema`, `/api/content/_locales`        |
| Commerce (when enabled) | Storefront `/store/products`, `/store/carts/*`, `POST /store/checkout`, `/store/orders/{id}`; admin `/admin/commerce/*` (products, variants, inventory, orders and lifecycle actions, customers, discounts, shipping, providers) |
| Bridge (both enabled)   | `/store/products?expand=content`, `/admin/bridge/products/{id}/story`, `POST /admin/bridge/stories/sync`, the `product-picker` field type                                                                                        |

```bash
curl "localhost:9000/api/content/articles?filter[views][gte]=10&sort=title:asc&populate=author&locale=fr"
curl "localhost:9000/store/products?currency=NGN&expand=content&locale=fr"
```

Money is integer minor units (`150000` NGN = ₦1,500.00). Webhooks are signed with
`X-CPT-Signature: t=<unix>,v1=<hex HMAC-SHA256>`; verify them with `verifyWebhookSignature()` from
`@cpt/core`. Module details: [`content`](packages/content), [`commerce`](packages/commerce),
[`bridge-2cms`](packages/bridge-2cms).

## Admin

Captain serves the admin at **`/app`** (`CPT_ADMIN_PATH`). It reads `GET /admin/manifest`, so its
navigation, pages, product tabs, dashboard widgets and field editors follow the configuration:

- **Commerce**: dense orders table and order actions, a product editor with slide-over sheets for
  variants, prices and stock, inventory, customers, discounts, shipping.
- **Content**: Content Manager, a two-column entry editor (Tiptap rich text, sortable dynamic-zone
  blocks, locales, draft & publish), the Content-Type Builder, the Media Library.
- **Shell**: ⌘K command palette, dark mode, users, roles and webhooks.

See [`packages/admin-shell`](packages/admin-shell).

## SDK

```ts
import { createClient } from '@cpt/sdk';
import type { ContentTypes } from './cpt-types'; // npx cpt-sdk generate --url https://api.example.com --out src/cpt-types.ts

const cpt = createClient<ContentTypes>({ baseUrl: 'https://api.example.com' });
const { data } = await cpt.content.list('articles', {
  filter: { category: 'guides' },
  populate: ['author'],
});
const products = await cpt.store.products.list({ currency: 'NGN', expand: ['content'] });
```

See [`packages/sdk`](packages/sdk).

## Deployment

Captain is one Node.js process serving the API and the admin. Every target below uses the
[`Dockerfile`](Dockerfile) (or the same build steps) and the environment variables above.

### Production checklist

- [ ] `NODE_ENV=production` and a random `CPT_JWT_SECRET` (≥ 32 characters; keep it stable, since rotating it signs everyone out).
- [ ] `CPT_PUBLIC_URL` set to the public `https://` address (media URLs and OpenAPI use it).
- [ ] PostgreSQL (`DATABASE_URL=postgres://…`). SQLite on a persistent volume is fine for a single instance.
- [ ] Media on persistent storage: a mounted volume (`/data` in the image) or `CPT_STORAGE=s3|r2|cloudinary`.
- [ ] TLS at the proxy or platform edge. Restrict `CPT_CORS_ORIGINS` to your storefronts.
- [ ] More than one instance needs all of: PostgreSQL, `CPT_EVENTS=bullmq` with `REDIS_URL`, and object storage.
      Migrations are safe to run concurrently (PostgreSQL advisory lock), or run `npx cpt migrate`
      as a release step.
- [ ] Health checks: `/health/live` (liveness), `/health` (readiness, including the database).
- [ ] Back up the database (and the upload volume when using local storage).

### Docker

```bash
docker build -t captain .
docker run -d --name captain -p 9000:9000 \
  -e CPT_JWT_SECRET="$(openssl rand -base64 48)" \
  -e CPT_PUBLIC_URL=http://localhost:9000 \
  -e CPT_PRESET=full-2cms \
  -v captain-data:/data captain
```

The image runs as an unprivileged user, keeps SQLite and uploads in `/data`, has a `HEALTHCHECK`,
and shuts down gracefully on `docker stop`. For PostgreSQL + Redis on one host:

```bash
export CPT_JWT_SECRET="$(openssl rand -base64 48)" POSTGRES_PASSWORD="$(openssl rand -hex 24)"
docker compose -f deploy/docker-compose.yml up -d --build
```

### Railway

1. Create a project from this repository. [`railway.json`](railway.json) selects the Dockerfile
   build and the `/health` check.
2. Add a **PostgreSQL** database. In the Captain service, set
   `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `CPT_JWT_SECRET`, `CPT_PRESET` and
   `CPT_PUBLIC_URL=https://${{RAILWAY_PUBLIC_DOMAIN}}`.
3. Media: attach a volume at `/data`, or use `CPT_STORAGE=r2` / `s3`. For several replicas, also add
   Redis (`REDIS_URL=${{Redis.REDIS_URL}}`, `CPT_EVENTS=bullmq`).
4. Generate a domain and open `https://<domain>/app`.

Railway injects `PORT`, which Captain reads.

### Fly.io

```bash
fly launch --no-deploy --copy-config --config deploy/fly.toml     # choose an app name
fly secrets set CPT_JWT_SECRET="$(openssl rand -base64 48)" --config deploy/fly.toml
fly volumes create captain_data --size 1 --config deploy/fly.toml
fly deploy --config deploy/fly.toml
```

[`deploy/fly.toml`](deploy/fly.toml) mounts the volume at `/data` (SQLite + uploads, single machine)
and checks `/health`. To scale out:

- `fly postgres create` and `fly postgres attach` (sets `DATABASE_URL`);
- Redis via `fly redis create`, with `REDIS_URL` and `CPT_EVENTS=bullmq`;
- object storage (`CPT_STORAGE=s3` with Tigris, or `r2`).

### VPS (Ubuntu/Debian)

```bash
# Node.js 22, PostgreSQL and Caddy installed; then as root:
useradd --system --home /opt/captain captain && mkdir -p /var/lib/captain /etc/captain
git clone https://github.com/romeopeter/Captain.git /opt/captain && cd /opt/captain
npm ci && npx turbo run build --filter=@cpt/starter... && npm prune --omit=dev
chown -R captain:captain /opt/captain /var/lib/captain
cp deploy/vps/captain.env.example /etc/captain/captain.env && chmod 600 /etc/captain/captain.env   # edit it
cp deploy/vps/captain.service /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now captain
cp deploy/vps/Caddyfile /etc/caddy/Caddyfile && systemctl reload caddy   # automatic HTTPS
```

To update, run `git pull`, then the same `npm ci` / build / prune commands, then
`systemctl restart captain`. Migrations apply on start. The unit file sandboxes the service:
read-only system, writable `/var/lib/captain` only.

## Development

```bash
npm run dev          # starter (tsx watch, sources, no build) + admin dev server
npm run build        # turbo: every package, dependency order, cached
npm run typecheck    # tsc --noEmit everywhere (TypeScript 7)
npm test             # vitest everywhere
npm run lint         # biome
npm run verify       # typecheck + build, then tests, then lint
```

Workspace packages resolve to their TypeScript sources in development and tests (the `@cpt/source`
export condition), so nothing needs building until you deploy.

**Tests**:

- Database tests run on SQLite and PGlite (in-process PostgreSQL) by default.
- Set `CPT_TEST_POSTGRES_URL` to also run every suite against a real PostgreSQL server, and
  `CPT_TEST_REDIS_URL` for the BullMQ event bus. For example, with `docker compose up -d`:
  `CPT_TEST_POSTGRES_URL=postgres://cpt:cpt@localhost:5432/captain CPT_TEST_REDIS_URL=redis://localhost:6379 npm test`.
- The starter's integration suite boots each preset on each database and runs the complete
  workflows: content, checkout, product stories and the demo seed.
- The admin is tested by rendering it against real servers.
- [CI](.github/workflows/ci.yml) runs everything against PostgreSQL 17 and Redis 7, then builds and
  smoke-tests the Docker image.

**Architecture**:

- A micro-kernel (`@cpt/core`) loads opt-in domain modules by convention.
- Modules never import each other. They meet through the typed event bus, the link registry
  (`cpt_entity_links`) and extension points; `bridge-2cms` is the only package that knows both
  content and commerce.
- Each module owns its migrations, which run only when the module is enabled.

## License

[MIT](LICENSE)
