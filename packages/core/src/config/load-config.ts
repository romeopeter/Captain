import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ConfigError } from '../kernel/errors.js';
import type { CptConfig } from './types.js';

export const CONFIG_FILE_NAMES = [
  'cpt.config.ts',
  'cpt.config.mts',
  'cpt.config.js',
  'cpt.config.mjs',
];

export interface LoadedConfig {
  config: CptConfig;
  path: string;
}

/**
 * Finds and imports `cpt.config.*` from `cwd` (or loads an explicit path).
 *
 * TypeScript config files are imported directly: Node.js >= 22.18 strips types natively, and `tsx`
 * handles them in development. Config files must therefore use erasable TypeScript syntax only
 * (no enums or namespaces), which is all a config file needs.
 */
export async function loadConfig(
  options: { cwd?: string; path?: string } = {},
): Promise<LoadedConfig> {
  const cwd = options.cwd ?? process.cwd();
  const path = options.path !== undefined ? resolve(cwd, options.path) : findConfigFile(cwd);
  if (path === undefined) {
    throw new ConfigError(
      `No Captain config found in ${cwd}. Create one of: ${CONFIG_FILE_NAMES.join(', ')}.`,
    );
  }
  if (!existsSync(path)) throw new ConfigError(`Config file not found: ${path}`);

  let imported: unknown;
  try {
    imported = await import(pathToFileURL(path).href);
  } catch (cause) {
    throw new ConfigError(
      `Failed to load ${path}: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
  const config = (imported as { default?: unknown }).default;
  if (typeof config !== 'object' || config === null) {
    throw new ConfigError(
      `${path} must default-export a config object, e.g. export default defineConfig({...}).`,
    );
  }
  return { config: config as CptConfig, path };
}

export function findConfigFile(cwd: string): string | undefined {
  for (const name of CONFIG_FILE_NAMES) {
    const candidate = resolve(cwd, name);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}
