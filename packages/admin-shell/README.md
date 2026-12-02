# @cpt/admin-shell

Captain's unified admin: a React 19 + Vite single-page app (TanStack Router and Query, Tailwind CSS
v4, shadcn/ui, Lucide, Tiptap, dnd-kit) that **adapts to the modules enabled in `cpt.config.ts`**.

It is built to static files that `@cpt/core` serves at `/app` (configurable). There is no admin
server and no SSR: the admin talks to the same REST API as everything else.

## Run it

```bash
npm run build -w @cpt/admin-shell   # once; Captain then serves it at http://localhost:9000/app
npm run dev                         # from the repo root: API on :9000 + admin with HMR on :5173/app/
```

The dev server proxies `/admin`, `/api`, `/store`, `/uploads` and `/health` to `CPT_API_URL`
(default `http://localhost:9000`). On a fresh database the admin opens the first-run setup page.

| Setting (`cpt.config.ts`) | Env              | Default                   |                                                      |
| ------------------------- | ---------------- | ------------------------- | ---------------------------------------------------- |
| `admin.enabled`           | `CPT_ADMIN`      | `true` (`false` in tests) | Serve the admin when `@cpt/admin-shell` is installed |
| `admin.path`              | `CPT_ADMIN_PATH` | `/app`                    | Mount path (`/admin` is the API's)                   |
| `admin.distDir`           |                  | `@cpt/admin-shell/dist`   | Serve a custom build                                 |

## How it adapts

Everything module-specific comes from `GET /admin/manifest`, which lists only **active** modules
and the navigation items and UI slot contributions **the signed-in user may see**:

- **Sidebar and ⌘K palette**: built from `manifest.navigation`.
- **Routes**: each page declares `staticData: { module, permission }`; pages of a disabled module show
  "This module is not enabled" instead of breaking bookmarks.
- **UI extension slots**: a contribution renders when the manifest lists it _and_ the shell has a
  component registered under its id.

| Slot                  | Contributions                                                                                       | Context                                     |
| --------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `dashboard.widgets`   | `commerce.sales` (order KPIs, latest orders), `content.recent-entries`                              | none                                        |
| `product.detail.tabs` | `commerce.variants` (variants and prices, sheets), `commerce.inventory`, `bridge.story` (2cMS only) | `{ product }`                               |
| `content.field.types` | `bridge.product-picker` (the editor for `product-picker` fields)                                    | `{ field, value, onChange, locale, error }` |

```tsx
// Registering a component for a contribution your module declares in its manifest:
import { slotRegistry } from '@/slots/registry';
slotRegistry.register('product.detail.tabs', 'reviews.tab', ({ context }) => (
  <Reviews product={context.product} />
));
```

## Views

- **Commerce**:
  - High-density orders table (status tabs, payment filter, search) and an order page with lifecycle actions: capture, fulfil, ship with tracking, deliver, refund, cancel.
  - Product editor with slide-over sheets for variants, prices per currency and stock adjustments.
  - Inventory, customers, discounts, shipping options and providers.
- **Content**:
  - Content Manager: entries per type, with locale switch and search.
  - Two-column editor (70% fields, 30% publishing and metadata), with Tiptap rich text, sortable dynamic-zone blocks and repeatable components (dnd-kit, keyboard accessible), and media, relation and product pickers.
  - Draft, publish and discard, and per-locale versions.
  - Content-Type Builder: types and components, a field-type picker, and option forms rendered from each field type's JSON Schema (so plugin field types work out of the box), with drag-to-reorder fields.
- **Core**: Media Library (grid, drag-and-drop upload, picker modal), users, roles and permissions (grouped by active module), and webhooks (test delivery, secret rotation).
- **Shell**:
  - Collapsible sidebar, breadcrumbs, light/dark/system theme and the ⌘K command palette (navigation, creation shortcuts, live product and order search).
  - Toasts, confirm dialogs, and unsaved-changes protection.

## Testing

`npm test -w @cpt/admin-shell` boots **real Captain servers** (CMS-only, commerce-only, full 2cMS and a
fresh install) in Vitest's global setup and renders the whole app in jsdom against them over HTTP.
The tests check that navigation, widgets, tabs and route gates follow the configuration, and they
run the main workflows (setup, sign-in, capture a payment, edit a variant, adjust stock, edit and
publish an entry with blocks, add a field, pick products).

Server DTO types are imported with `import type` only: nothing from the server packages reaches the
bundle.
