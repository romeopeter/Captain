import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ResolvedCptConfig } from '../config/types.js';
import { ModuleError } from './errors.js';
import type { Logger } from './logger.js';
import { type CptModule, isCptModule } from './module.js';

/**
 * First-party modules, resolved by convention from their npm package name.
 *
 * The kernel never imports a domain package statically: `@cpt/core` has no dependency on
 * `@cpt/content` or `@cpt/commerce`. A module's code is loaded only if the config enables it, so a
 * disabled module contributes nothing to the running process: no tables, routes, or listeners.
 */
export const BUILTIN_MODULES: Readonly<Record<string, { specifier: string; auto?: boolean }>> = {
  content: { specifier: '@cpt/content' },
  commerce: { specifier: '@cpt/commerce' },
  'bridge-2cms': { specifier: '@cpt/bridge-2cms', auto: true },
};

export interface ResolveModulesOptions {
  config: ResolvedCptConfig;
  logger: Logger;
  /** Pre-loaded modules keyed by name; bypasses package resolution (tests, bundled deployments). */
  sources?: Readonly<Record<string, CptModule>>;
  /** Directory module packages are resolved from. Defaults to `config.root`. */
  moduleRoot?: string;
}

/** Decides which modules are active and returns them in dependency order. */
export async function resolveActiveModules(options: ResolveModulesOptions): Promise<CptModule[]> {
  const { config, logger } = options;
  const active = new Map<string, CptModule>();
  const pluginNames = new Set(config.plugins.map((plugin) => plugin.name));

  // 1. Modules switched on in cpt.config.ts.
  for (const [name, toggle] of Object.entries(config.modules)) {
    if (toggle === false || pluginNames.has(name)) continue;
    const builtin = BUILTIN_MODULES[name];
    if (builtin === undefined && options.sources?.[name] === undefined) {
      throw new ModuleError(
        `Unknown module "${name}" in cpt.config.ts. Built-in modules are: ${Object.keys(BUILTIN_MODULES).join(', ')}. ` +
          'Register custom modules through `plugins: [...]`.',
      );
    }
    const loaded = await loadModule(name, options);
    if (loaded === null) {
      throw new ModuleError(
        `Module "${name}" is enabled in cpt.config.ts but its package "${builtin?.specifier}" is not installed. ` +
          `Run: npm install ${builtin?.specifier}`,
      );
    }
    active.set(name, loaded);
  }

  // 2. Plugins are active unless explicitly switched off.
  for (const plugin of config.plugins) {
    if (config.modules[plugin.name] === false) continue;
    if (active.has(plugin.name)) {
      throw new ModuleError(
        `Plugin "${plugin.name}" clashes with an enabled module of the same name.`,
      );
    }
    if (plugin.activation !== undefined && !(plugin.name in config.modules)) {
      continue; // evaluated with the auto modules below
    }
    active.set(plugin.name, plugin);
  }

  // 3. Auto-activated modules (bridge-2cms, conditional plugins). An explicit toggle always wins.
  const activationContext = { isEnabled: (name: string) => active.has(name), config };
  for (const [name, builtin] of Object.entries(BUILTIN_MODULES)) {
    if (builtin.auto !== true || name in config.modules) continue;
    const loaded = await loadModule(name, options);
    if (loaded === null) {
      logger.debug({ module: name }, 'auto module not installed; skipping');
      continue;
    }
    if (loaded.activation?.(activationContext) === true) {
      active.set(name, loaded);
      logger.info({ module: name }, 'module auto-activated');
    }
  }
  for (const plugin of config.plugins) {
    if (plugin.activation === undefined || plugin.name in config.modules) continue;
    if (plugin.activation(activationContext)) active.set(plugin.name, plugin);
  }

  return sortModules([...active.values()]);
}

async function loadModule(name: string, options: ResolveModulesOptions): Promise<CptModule | null> {
  const preloaded = options.sources?.[name];
  if (preloaded !== undefined) return assertModule(preloaded, name, 'module source');
  const builtin = BUILTIN_MODULES[name];
  if (builtin === undefined) return null;
  return loadModulePackage(builtin.specifier, name, options.moduleRoot ?? options.config.root);
}

/**
 * Resolves a module package from the *application's* root (not from @cpt/core's location), so the
 * app's own dependency tree decides what is installed. Returns null when the package is absent.
 */
export async function loadModulePackage(
  specifier: string,
  expectedName: string,
  root: string,
): Promise<CptModule | null> {
  const require = createRequire(join(root, 'package.json'));
  let resolved: string;
  try {
    resolved = require.resolve(specifier);
  } catch (error) {
    if ((error as { code?: unknown }).code === 'MODULE_NOT_FOUND') return null;
    throw error;
  }
  let imported: Record<string, unknown>;
  try {
    imported = (await import(pathToFileURL(resolved).href)) as Record<string, unknown>;
  } catch (error) {
    throw new ModuleError(`Failed to load module package "${specifier}" from ${resolved}.`, error);
  }
  return assertModule(imported.default, expectedName, specifier);
}

function assertModule(candidate: unknown, expectedName: string, origin: string): CptModule {
  if (!isCptModule(candidate)) {
    throw new ModuleError(`"${origin}" must default-export a module created with defineModule().`);
  }
  if (candidate.name !== expectedName) {
    throw new ModuleError(
      `"${origin}" declares module name "${candidate.name}", expected "${expectedName}".`,
    );
  }
  return candidate;
}

/**
 * Orders modules so every module comes after its dependencies (depth-first topological sort).
 * Ties keep configuration order, so boot order is deterministic. Fails on missing dependencies and
 * reports the full path of any cycle.
 */
export function sortModules(modules: readonly CptModule[]): CptModule[] {
  const byName = new Map(modules.map((module) => [module.name, module]));
  for (const module of modules) {
    for (const dependency of module.dependsOn ?? []) {
      if (!byName.has(dependency)) {
        throw new ModuleError(
          `Module "${module.name}" depends on "${dependency}", which is not enabled. ` +
            `Enable "${dependency}" in cpt.config.ts or disable "${module.name}".`,
        );
      }
    }
  }

  const ordered: CptModule[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (module: CptModule, path: string[]): void => {
    const current = state.get(module.name);
    if (current === 'done') return;
    if (current === 'visiting') {
      const cycle = [...path.slice(path.indexOf(module.name)), module.name].join(' -> ');
      throw new ModuleError(`Circular module dependency: ${cycle}`);
    }
    state.set(module.name, 'visiting');
    for (const dependency of module.dependsOn ?? []) {
      const next = byName.get(dependency);
      if (next !== undefined) visit(next, [...path, module.name]);
    }
    state.set(module.name, 'done');
    ordered.push(module);
  };
  for (const module of modules) visit(module, []);
  return ordered;
}
