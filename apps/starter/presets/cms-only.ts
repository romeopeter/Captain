import { type CptConfig, defineConfig } from '@cpt/core';
import { type Env, infrastructureFromEnv } from './env.ts';
import { contentOptions } from './modules.ts';

/**
 * Headless CMS: content types, components, dynamic zones, i18n, draft & publish.
 * No commerce tables, routes, permissions or admin pages exist in this mode.
 */
export function cmsOnly(env: Env): CptConfig {
  return defineConfig({
    ...infrastructureFromEnv(env),
    modules: { content: contentOptions(env), commerce: false },
  });
}
