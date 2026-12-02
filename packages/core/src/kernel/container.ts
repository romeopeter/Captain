import type { AuthService } from '../auth/service.js';
import type { LinkService } from '../links/service.js';
import type { MediaService } from '../media/service.js';
import type { StorageDriver } from '../media/storage.js';
import type { WebhookService } from '../webhooks/service.js';
import { ModuleError } from './errors.js';

/**
 * Typed service registry, extended by modules through declaration merging:
 *
 * ```ts
 * declare module '@cpt/core' {
 *   interface CptServices {
 *     'commerce.products': ProductService;
 *   }
 * }
 * ```
 *
 * The container is how a module offers capabilities to others *without* those others importing its
 * package: they resolve a service by key at boot time and depend only on the declared type.
 */
export interface CptServices {
  'core.auth': AuthService;
  'core.links': LinkService;
  'core.media': MediaService;
  'core.storage': StorageDriver;
  'core.webhooks': WebhookService;
}

type ServiceFor<K extends string> = K extends keyof CptServices ? CptServices[K] : unknown;

export class ServiceContainer {
  readonly #services = new Map<string, { owner: string; value: unknown }>();

  register<K extends string>(key: K, service: ServiceFor<K>, owner = 'core'): void {
    const existing = this.#services.get(key);
    if (existing !== undefined) {
      throw new ModuleError(`Service "${key}" is already registered by "${existing.owner}".`);
    }
    this.#services.set(key, { owner, value: service });
  }

  resolve<K extends string>(key: K): ServiceFor<K> {
    const entry = this.#services.get(key);
    if (entry === undefined) {
      throw new ModuleError(
        `Service "${key}" is not registered. Is the module that provides it enabled?`,
      );
    }
    return entry.value as ServiceFor<K>;
  }

  /** Returns the service, or undefined when its module is disabled. */
  tryResolve<K extends string>(key: K): ServiceFor<K> | undefined {
    return this.#services.get(key)?.value as ServiceFor<K> | undefined;
  }

  has(key: string): boolean {
    return this.#services.has(key);
  }

  keys(): string[] {
    return [...this.#services.keys()].sort();
  }
}
