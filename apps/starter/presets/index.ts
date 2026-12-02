import type { CptConfig } from '@cpt/core';
import { cmsOnly } from './cms-only.ts';
import { commerceOnly } from './commerce-only.ts';
import { type Env, EnvError, flag } from './env.ts';
import { full2cms } from './full-2cms.ts';
import { commerceOptions, contentOptions } from './modules.ts';

export const PRESETS = {
  'cms-only': cmsOnly,
  'commerce-only': commerceOnly,
  'full-2cms': full2cms,
} as const satisfies Record<string, (env: Env) => CptConfig>;

export type PresetName = keyof typeof PRESETS;
export const PRESET_NAMES = Object.keys(PRESETS) as PresetName[];
export const DEFAULT_PRESET: PresetName = 'full-2cms';

/** The modules each preset activates (bridge-2cms joins automatically when both are on). */
export const PRESET_MODULES: Record<PresetName, string[]> = {
  'cms-only': ['content'],
  'commerce-only': ['commerce', 'payment-manual'],
  'full-2cms': ['content', 'commerce', 'bridge-2cms', 'payment-manual'],
};

export function isPresetName(name: string): name is PresetName {
  return Object.hasOwn(PRESETS, name);
}

/**
 * The starter's configuration: the preset named by CPT_PRESET (default `full-2cms`), then the
 * optional CPT_CONTENT / CPT_COMMERCE switches for one-off experiments.
 */
export function configFromEnv(env: Env): CptConfig {
  const name = env.CPT_PRESET?.trim() || DEFAULT_PRESET;
  if (!isPresetName(name))
    throw new EnvError([`CPT_PRESET must be one of ${PRESET_NAMES.join(', ')} (got "${name}").`]);
  const config = PRESETS[name](env);
  const modules = { ...config.modules };
  const content = flag(env, 'CPT_CONTENT');
  const commerce = flag(env, 'CPT_COMMERCE');
  if (content !== undefined)
    modules.content = content ? modules.content || contentOptions(env) : false;
  if (commerce !== undefined)
    modules.commerce = commerce ? modules.commerce || commerceOptions(env) : false;
  return { ...config, modules };
}

export type { Env };
export { cmsOnly, commerceOnly, full2cms };
