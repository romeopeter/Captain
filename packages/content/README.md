# @cpt/content

Opt-in headless CMS module for Captain.

```ts
// cpt.config.ts
export default defineConfig({ modules: { content: true } });
```

| Phase                                                                                                | Status  |
| ---------------------------------------------------------------------------------------------------- | ------- |
| 1. Module manifest, toggle and lifecycle wiring                                                      | Done    |
| 2. Content-type builder, field types, dynamic zones, i18n, draft/publish, `/api/content/:collection` | Planned |

Domain rule: this package imports `@cpt/core` only, never `@cpt/commerce`.
