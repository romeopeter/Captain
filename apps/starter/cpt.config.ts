import { defineConfig } from '@cpt/core';

/** Reads a boolean module toggle from the environment, e.g. CPT_COMMERCE=false. */
function toggle(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

/**
 * Captain configuration. Everything not set here falls back to environment variables
 * (see .env.example) and then to zero-config defaults: SQLite in ./.cpt, local uploads,
 * in-memory events.
 */
export default defineConfig({
  modules: {
    content: toggle(process.env.CPT_CONTENT, true),
    commerce: toggle(process.env.CPT_COMMERCE, true),
  },
});
