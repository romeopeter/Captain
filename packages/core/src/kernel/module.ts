import type { z } from 'zod';
import type { PermissionDefinition } from '../auth/permissions.js';
import type { ResolvedCptConfig } from '../config/types.js';
import type { CptRouter } from '../http/types.js';
import type { LinkDefinition } from '../links/define-link.js';
import type { ModuleContext } from './context.js';

export const MODULE_NAME_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

const MODULE_BRAND: unique symbol = Symbol.for('cpt.module');

/** Well-known admin UI extension slots. Modules may also declare their own. */
export type AdminSlotName =
  | 'dashboard.widgets'
  | 'product.detail.tabs'
  | 'content.field.types'
  | (string & {});

export interface AdminNavItem {
  id: string;
  label: string;
  /** Client-side route in the admin SPA, e.g. `/commerce/orders`. */
  path: string;
  /** Lucide icon name, e.g. `shopping-cart`. */
  icon?: string;
  group?: string;
  order?: number;
  /** Hidden from users who lack this permission. */
  permission?: string;
}

export interface AdminSlotContribution {
  slot: AdminSlotName;
  id: string;
  label: string;
  order?: number;
  permission?: string;
  /** Free-form data the admin shell passes to the slot's component. */
  meta?: Record<string, unknown>;
}

export interface ModuleAdminManifest {
  navigation?: AdminNavItem[];
  slots?: AdminSlotContribution[];
}

export interface ModuleActivationContext {
  /** Whether a module is active (explicitly enabled or already auto-activated). */
  isEnabled(name: string): boolean;
  config: ResolvedCptConfig;
}

export interface ModuleMigrations {
  /** Absolute path to drizzle-kit SQLite migrations. */
  sqlite?: string;
  /** Absolute path to drizzle-kit PostgreSQL migrations. */
  postgres?: string;
}

type Hook<TOptions> = (ctx: ModuleContext<TOptions>) => void | Promise<void>;

/**
 * The contract between the kernel and a module.
 *
 * Lifecycle, in order, for active modules only:
 *   1. migrations   applied in dependency order (kernel)
 *   2. register()   register services, event subscriptions; nothing may assume other modules booted
 *   3. boot()       every module is registered; safe to resolve other modules' services
 *   4. routes()     mount HTTP routes on a dedicated router
 *   5. shutdown()   reverse dependency order, on graceful stop
 */
export interface CptModuleDefinition<TOptions = Record<string, unknown>> {
  /** Lowercase kebab-case, unique. Also the key under `modules` in cpt.config.ts. */
  name: string;
  version?: string;
  description?: string;
  /** Modules that must be active (and are booted first). */
  dependsOn?: readonly string[];
  /**
   * Auto-activation predicate for modules that are not toggled explicitly (e.g. bridge-2cms is
   * active exactly when both content and commerce are). An explicit `modules.<name>: false` wins.
   */
  activation?: (ctx: ModuleActivationContext) => boolean;
  /** Validates `modules.<name>` options from cpt.config.ts. */
  options?: z.ZodType<TOptions>;
  migrations?: ModuleMigrations;
  permissions?: readonly PermissionDefinition[];
  links?: readonly LinkDefinition[];
  admin?: ModuleAdminManifest;
  register?: Hook<TOptions>;
  boot?: Hook<TOptions>;
  routes?: (router: CptRouter, ctx: ModuleContext<TOptions>) => void | Promise<void>;
  shutdown?: Hook<TOptions>;
}

export type CptModule<TOptions = Record<string, unknown>> = Readonly<
  CptModuleDefinition<TOptions>
> & {
  readonly [MODULE_BRAND]: true;
};

/**
 * Declares a Captain module (or plugin).
 *
 * ```ts
 * export default defineModule({
 *   name: 'reviews',
 *   dependsOn: ['commerce'],
 *   permissions: [{ key: 'reviews.moderate', description: 'Approve or reject reviews' }],
 *   routes(router, ctx) { ... },
 * });
 * ```
 */
export function defineModule<TOptions = Record<string, unknown>>(
  definition: CptModuleDefinition<TOptions>,
): CptModule<TOptions> {
  if (!MODULE_NAME_PATTERN.test(definition.name)) {
    throw new TypeError(
      `Invalid module name "${definition.name}": use lowercase kebab-case, e.g. "bridge-2cms".`,
    );
  }
  for (const dependency of definition.dependsOn ?? []) {
    if (dependency === definition.name) {
      throw new TypeError(`Module "${definition.name}" cannot depend on itself.`);
    }
  }
  return Object.freeze({ ...definition, [MODULE_BRAND]: true as const });
}

export function isCptModule(value: unknown): value is CptModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<symbol, unknown>)[MODULE_BRAND] === true
  );
}
