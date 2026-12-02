import { type CptConfig, defineConfig } from '@cpt/core';
import { type Env, infrastructureFromEnv } from './env.ts';
import { commerceOptions, contentOptions, paymentPlugins } from './modules.ts';

/**
 * The unified 2cMS: content and commerce, plus `bridge-2cms`, which activates automatically
 * (product stories, `/store/products?expand=content`, the Product Picker field).
 */
export function full2cms(env: Env): CptConfig {
  return defineConfig({
    ...infrastructureFromEnv(env),
    modules: { content: contentOptions(env), commerce: commerceOptions(env) },
    plugins: paymentPlugins(env),
  });
}
