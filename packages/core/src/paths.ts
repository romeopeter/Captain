import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Absolute path of the @cpt/core package root. This file sits one level below the root in both
 * `src/` (development) and `dist/` (published), so the same relative hop works in either layout.
 */
export const CORE_PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url));

export const CORE_MIGRATIONS = {
  sqlite: join(CORE_PACKAGE_ROOT, 'migrations', 'sqlite'),
  postgres: join(CORE_PACKAGE_ROOT, 'migrations', 'postgres'),
} as const;
