import type { PermissionRegistry } from '../auth/permissions.js';
import type { AuthService } from '../auth/service.js';
import type { ResolvedCptConfig } from '../config/types.js';
import type { DatabaseManager } from '../db/manager.js';
import type { CoreTables } from '../db/schema/core.js';
import type { EventBus } from '../events/types.js';
import type { LinkRegistry } from '../links/registry.js';
import type { LinkService } from '../links/service.js';
import type { MediaService } from '../media/service.js';
import type { StorageDriver } from '../media/storage.js';
import type { WebhookService } from '../webhooks/service.js';
import type { ServiceContainer } from './container.js';
import type { Logger } from './logger.js';
import type { CptModule } from './module.js';

export interface ModuleInfo {
  name: string;
  version: string | undefined;
  description: string | undefined;
}

/** Read-only view of which modules are active in this process. */
export class ModuleDirectory {
  readonly #modules: readonly CptModule[];
  readonly #names: ReadonlySet<string>;

  constructor(modules: readonly CptModule[]) {
    this.#modules = modules;
    this.#names = new Set(modules.map((module) => module.name));
  }

  isEnabled(name: string): boolean {
    return this.#names.has(name);
  }

  names(): string[] {
    return this.#modules.map((module) => module.name);
  }

  list(): ModuleInfo[] {
    return this.#modules.map((module) => ({
      name: module.name,
      version: module.version,
      description: module.description,
    }));
  }

  all(): readonly CptModule[] {
    return this.#modules;
  }
}

/** Everything the kernel offers to modules and HTTP handlers. */
export interface CptContext {
  readonly config: ResolvedCptConfig;
  readonly logger: Logger;
  readonly db: DatabaseManager;
  readonly tables: CoreTables;
  readonly events: EventBus;
  readonly services: ServiceContainer;
  readonly modules: ModuleDirectory;
  readonly permissions: PermissionRegistry;
  readonly auth: AuthService;
  readonly linkRegistry: LinkRegistry;
  readonly links: LinkService;
  readonly storage: StorageDriver;
  readonly media: MediaService;
  readonly webhooks: WebhookService;
}

/** The context a module's lifecycle hooks receive: the kernel context plus its own identity. */
export interface ModuleContext<TOptions = Record<string, unknown>> extends CptContext {
  readonly module: { readonly name: string; readonly options: TOptions };
}
