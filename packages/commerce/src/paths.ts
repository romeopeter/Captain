import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Package root; this file sits one level below it in both `src/` and `dist/`. */
export const COMMERCE_PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url));

export const COMMERCE_MIGRATIONS = {
  sqlite: join(COMMERCE_PACKAGE_ROOT, 'migrations', 'sqlite'),
  postgres: join(COMMERCE_PACKAGE_ROOT, 'migrations', 'postgres'),
} as const;
