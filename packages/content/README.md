# @cpt/content

Opt-in headless CMS module for Captain: dynamic content types, components and dynamic zones,
localization, draft & publish, and a generated REST API.

```ts
// cpt.config.ts
export default defineConfig({
  modules: { content: { defaultLocale: 'en', locales: ['en', 'fr'] } }, // or simply `content: true`
});
```

When the module is disabled the kernel never loads this package: no `content_*` tables, no
`/api/content` or `/admin/content` routes, no `content.*` permissions, no admin navigation.

## Options

| Option                            | Default           |                                              |
| --------------------------------- | ----------------- | -------------------------------------------- |
| `defaultLocale`                   | `en`              | Locale used when a request has no `?locale`  |
| `locales`                         | `[defaultLocale]` | Supported locales (`en`, `fr`, `en-US`, ...) |
| `defaultPageSize` / `maxPageSize` | `25` / `100`      | List pagination                              |

## Field types

`text` (email/url/slug formats, pattern, unique), `richtext` (sanitized HTML or Tiptap JSON),
`number`, `boolean`, `date` (date or UTC date-time), `enumeration`, `json`, `media` (single or
multiple, allowed kinds), `relation` (to any content type, single or multiple), `component`
(single or repeatable), `dynamiczone` (ordered blocks of allowed components).

Plugins add field types through the `content.fieldTypes` service:

```ts
defineModule({
  name: 'palette',
  dependsOn: ['content'],
  register(ctx) {
    ctx.services.resolve('content.fieldTypes').register(colorField, 'palette');
  },
});
```

A field type that stores references declares a `references` kind (`extract`, `remove`, `validate`,
and the `deletedEvent` that triggers cleanup); a loader for that kind
(`content.entries.loaders.register(kind, loader)`) makes it populatable. Loaders receive the request's
query string (`ctx.query`), e.g. `?currency=` for `@cpt/bridge-2cms`'s Product Picker.

## Schema API (Content-Type Builder)

| Endpoint                                                                                       | Permission                     |
| ---------------------------------------------------------------------------------------------- | ------------------------------ |
| `GET/POST /admin/content/types`, `GET/PUT/DELETE /admin/content/types/{apiId}` (`?purge=true`) | `content.types.read` / `write` |
| `GET /admin/content/types/{apiId}/schema` (JSON Schema)                                        | `content.types.read`           |
| `GET/POST /admin/content/components`, `GET/PUT/DELETE /admin/content/components/{uid}`         | `content.types.read` / `write` |
| `GET /admin/content/field-types` (with option JSON Schemas)                                    | `content.types.read`           |

Modules can own content types in code with `ctx.services.resolve('content.schema').ensureType(def, owner)`.

## Content API

`{type}` is a collection's plural API id (`articles`) or a single type's API id (`home-page`).

| Endpoint                                                                                          | Access                                                                                                                  |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `GET /api/content/{type}` (list or single), `GET /api/content/{type}/{id}`                        | public types: anonymous (published); drafts (`?status=draft`), private fields, non-public types: `content.entries.read` |
| `POST /api/content/{type}`, `PUT /api/content/{type}[/{id}]`, `DELETE /api/content/{type}[/{id}]` | `content.entries.write`                                                                                                 |
| `POST /api/content/{type}[/{id}]/{publish\|unpublish\|discard}`                                   | `content.entries.publish`                                                                                               |
| `GET /api/content/{type}/{id}/localizations`                                                      | `content.entries.read`                                                                                                  |
| `GET /api/content/_schema`, `GET /api/content/_locales`                                           | anonymous                                                                                                               |

Query parameters: `locale`, `status`, `page`, `pageSize`, `sort=field:asc,field:desc`, `q`,
`populate=*|field,field`, and `filter[field][operator]=value` with operators `eq ne lt lte gt gte in
contains startsWith null notNull`.

## Events

`content.type.created|updated|deleted`, `content.component.created|updated|deleted`,
`content.entry.created|updated|published|unpublished|deleted`, `content.entry.localization.deleted`.

Domain rule: this package imports `@cpt/core` only, never `@cpt/commerce`.
