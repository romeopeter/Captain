import { type CptConfig, defineConfig } from '@cpt/core';
import { type Env, infrastructureFromEnv } from './env.ts';
import { commerceOptions, paymentPlugins } from './modules.ts';

/**
 * Headless commerce: catalogue, multi-currency prices, inventory, carts, checkout, orders and
 * payments. No content tables, routes, permissions or admin pages exist in this mode.
 */
export function commerceOnly(env: Env): CptConfig {
  return defineConfig({
    ...infrastructureFromEnv(env),
    modules: { content: false, commerce: commerceOptions(env) },
    plugins: paymentPlugins(env),
  });
}
