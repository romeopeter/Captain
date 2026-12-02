# @cpt/bridge-2cms

The glue that turns Captain's CMS and commerce engine into one 2cMS. It **auto-activates when both
`content` and `commerce` are enabled** and does nothing otherwise. The two domain packages never
import each other: everything here goes through their public extension points and the core link
registry.

```ts
// cpt.config.ts: nothing to add, enabling both modules is enough
export default defineConfig({ modules: { content: true, commerce: true } });

// opt out, or tune it
export default defineConfig({
  modules: {
    content: true,
    commerce: true,
    'bridge-2cms': { autoCreateStories: true, deleteStoriesWithProducts: true }, // or false
  },
});
```

## What it adds

| Feature             | How                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Product stories** | A code-owned content type, `product-story` (`/api/content/product-stories`): headline, summary, rich-text body, image/video gallery, related products. Localized, draft & publish.                                                                                                                                                                                                                     |
| Story lifecycle     | On `product.created` a draft story is created and linked (`product-story` link, one-to-one, in `cpt_entity_links`), idempotently. When a product is deleted the core link registry removes the link; the bridge then deletes the story. A story unlinked by hand is kept.                                                                                                                              |
| `?expand=content`   | `GET /store/products?expand=content&locale=fr` and `GET /store/products/{handle}?expand=content` return each product's **published** story under `expanded.content` (`null` when none), with gallery media populated. The data for the whole page comes from **one SQL query** (links ⋈ entries ⋈ media references ⋈ media).                                                                           |
| **Product Picker**  | A content field type, `product-picker` (`{ multiple?, max? }`), usable in any content type. Ids are validated against the catalog on save, `?populate=` returns live storefront products priced in `?currency=`, and ids are removed from content when a product is deleted. If the bridge is later disabled, such fields become _unavailable_ (hidden, values kept) and come back when it is enabled. |
| Admin               | `GET/POST /admin/bridge/products/{id}/story` (read / create-if-missing), `POST /admin/bridge/stories/sync` (backfill stories for existing products). Admin slots: `product.detail.tabs` and `content.field.types`.                                                                                                                                                                                     |

```bash
curl "localhost:9000/store/products/adire-scarf?expand=content&locale=fr&currency=NGN"
curl "localhost:9000/api/content/landing-pages?populate=featuredProducts&currency=USD"
```

## Options

| Option                      | Default |                                                      |
| --------------------------- | ------- | ---------------------------------------------------- |
| `autoCreateStories`         | `true`  | Create a draft story for every new product           |
| `deleteStoriesWithProducts` | `true`  | Delete a product's story when the product is deleted |

With `autoCreateStories: false`, create stories on demand (`POST /admin/bridge/products/{id}/story`)
or backfill them all with `POST /admin/bridge/stories/sync`.

## Extension points it uses

- `commerce.catalog.expansions.register('content', expander, 'bridge-2cms')`: any module can add
  its own `?expand=` key the same way.
- `content.fieldTypes.register(productPickerField(...))` and
  `content.entries.loaders.register('product', loader)`: the generic reference machinery of the
  content engine (validation, reverse index, populate, cleanup on `product.deleted`).
- `content.schema.ensureType(productStoryType, 'bridge-2cms')`: a code-owned content type.
- `defineLink(...)` and the `link.removed` event of the core link registry.
