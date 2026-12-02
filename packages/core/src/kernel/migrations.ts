import type { DatabaseManager } from '../db/manager.js';
import { CORE_MIGRATIONS } from '../paths.js';
import { ModuleError } from './errors.js';
import type { CptModule } from './module.js';

/**
 * Applies core migrations, then each active module's migrations in dependency order. Every module
 * keeps its own ledger table (`cpt_migrations_<module>`), so enabling a module later simply applies
 * its migrations on the next boot, and a disabled module's tables are never created.
 */
export async function runMigrations(
  db: DatabaseManager,
  modules: readonly CptModule[],
): Promise<void> {
  await db.migrate('core', CORE_MIGRATIONS[db.dialect]);
  for (const module of modules) {
    if (module.migrations === undefined) continue;
    const folder = module.migrations[db.dialect];
    if (folder === undefined) {
      throw new ModuleError(
        `Module "${module.name}" ships no ${db.dialect} migrations, so it cannot run on ${db.dialect}.`,
      );
    }
    await db.migrate(module.name, folder);
  }
}
