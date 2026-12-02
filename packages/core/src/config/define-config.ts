import type { CptConfig } from './types.js';

/**
 * Declares a Captain configuration with full type-checking and editor autocompletion.
 *
 * ```ts
 * // cpt.config.ts
 * import { defineConfig } from '@cpt/core';
 *
 * export default defineConfig({
 *   modules: { content: true, commerce: false },
 * });
 * ```
 *
 * `defineConfig` is an identity function on purpose: it adds types without adding behaviour, so a
 * config file stays plain data that the kernel validates once, at boot, in `resolveConfig()`.
 */
export function defineConfig(config: CptConfig): CptConfig {
  return config;
}
