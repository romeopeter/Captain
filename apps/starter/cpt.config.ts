import { defineConfig } from '@cpt/core';
import { configFromEnv } from './presets/index.ts';

/**
 * Captain configuration. Pick a preset with CPT_PRESET (or `npm run dev -- --preset cms-only`):
 *
 *   cms-only       headless CMS
 *   commerce-only  headless commerce with manual (and optionally Paystack) payments
 *   full-2cms      both, plus the bridge (default)
 *
 * Everything else comes from the environment (see .env.example): SQLite in ./.cpt, local uploads and
 * in-memory events by default; PostgreSQL, S3/R2/Cloudinary and Redis for production.
 * Prefer code? Replace this with `defineConfig({ modules: { content: true, commerce: true } })`.
 */
export default defineConfig(configFromEnv(process.env));
