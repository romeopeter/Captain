# Captain starter

The deployable Captain application: every first-party module, three presets, and a demo seed.

```bash
npm run dev             # full 2cMS on http://localhost:9000 (admin at /app)
npm run dev:cms         # headless CMS only
npm run dev:commerce    # headless commerce only
npm run seed -- --preset cms-only   # demo data (idempotent; refuses production without --force)
```

| File                             | Purpose                                                                             |
| -------------------------------- | ----------------------------------------------------------------------------------- |
| [`cpt.config.ts`](cpt.config.ts) | Picks the preset (`CPT_PRESET`) and applies `CPT_CONTENT` / `CPT_COMMERCE` switches |
| [`presets/`](presets)            | `cms-only`, `commerce-only`, `full-2cms`, plus the environment mapping they share   |
| [`seed/`](seed)                  | Demo content model, articles, products with generated images, stories (2cMS)        |
| [`test/`](test)                  | Every preset on SQLite, PGlite and (with `CPT_TEST_POSTGRES_URL`) PostgreSQL        |
| [`.env.example`](.env.example)   | Every supported variable                                                            |

The presets are plain functions of the environment (`(env) => CptConfig`), so they can be
unit-tested and composed. To customise, edit a preset or replace `cpt.config.ts` with your own
`defineConfig({...})`. Production runs `npx cpt start` (Node.js 22.18+ loads `cpt.config.ts`
natively). See the root README for deployment.
