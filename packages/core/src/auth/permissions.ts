import { ModuleError } from '../kernel/errors.js';

export interface PermissionDefinition {
  /** Dotted key `<module>.<resource>.<action>`, e.g. `commerce.products.write`. */
  key: string;
  description: string;
}

export interface RegisteredPermission extends PermissionDefinition {
  module: string;
}

export const PERMISSION_KEY_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
export const PERMISSION_GRANT_PATTERN =
  /^(\*|[a-z0-9-]+(\.[a-z0-9-]+)*\.\*|[a-z0-9-]+(\.[a-z0-9-]+)+)$/;

export const CORE_PERMISSIONS: readonly PermissionDefinition[] = [
  { key: 'core.users.read', description: 'View admin users' },
  { key: 'core.users.write', description: 'Create, update and delete admin users' },
  { key: 'core.roles.read', description: 'View roles and the permission catalogue' },
  { key: 'core.roles.write', description: 'Create, update and delete roles' },
  { key: 'core.media.read', description: 'Browse the media library' },
  { key: 'core.media.write', description: 'Upload, edit and delete media' },
  { key: 'core.webhooks.read', description: 'View webhooks' },
  { key: 'core.webhooks.write', description: 'Create, update, test and delete webhooks' },
  { key: 'core.links.read', description: 'Inspect cross-module entity links' },
];

/**
 * Catalogue of every permission the active modules define.
 *
 * RBAC model: a role holds *grants*. A grant is an exact permission key, a namespace wildcard
 * (`commerce.*`), or `*`. Because a disabled module never registers its permissions, the
 * catalogue the admin UI shows always matches the running feature set.
 */
export class PermissionRegistry {
  readonly #permissions = new Map<string, RegisteredPermission>();

  register(module: string, definitions: readonly PermissionDefinition[]): void {
    for (const definition of definitions) {
      if (!PERMISSION_KEY_PATTERN.test(definition.key)) {
        throw new ModuleError(
          `Module "${module}" declares invalid permission "${definition.key}". Use "<module>.<resource>.<action>".`,
        );
      }
      const existing = this.#permissions.get(definition.key);
      if (existing !== undefined) {
        throw new ModuleError(
          `Permission "${definition.key}" is declared by both "${existing.module}" and "${module}".`,
        );
      }
      this.#permissions.set(definition.key, { ...definition, module });
    }
  }

  has(key: string): boolean {
    return this.#permissions.has(key);
  }

  list(): RegisteredPermission[] {
    return [...this.#permissions.values()].sort((a, b) => a.key.localeCompare(b.key));
  }

  /** Returns the grants that are malformed or match no registered permission. */
  invalidGrants(grants: readonly string[]): string[] {
    const keys = [...this.#permissions.keys()];
    return grants.filter((grant) => {
      if (!PERMISSION_GRANT_PATTERN.test(grant)) return true;
      if (grant === '*') return false;
      return !keys.some((key) => grantMatches(grant, key));
    });
  }
}

/** Whether a single grant covers a permission key. */
export function grantMatches(grant: string, permission: string): boolean {
  if (grant === '*') return true;
  if (grant.endsWith('.*')) return permission.startsWith(grant.slice(0, -1));
  return grant === permission;
}

/** Whether any of the grants covers the permission key. */
export function isGranted(grants: readonly string[], permission: string): boolean {
  return grants.some((grant) => grantMatches(grant, permission));
}
