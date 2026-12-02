import { ModuleError, NotFoundError } from '../kernel/errors.js';
import type { LinkDefinition } from './define-link.js';

export interface RegisteredLink extends LinkDefinition {
  /** Module that declared the link (usually a bridge module). */
  owner: string;
}

/**
 * Catalogue of link definitions declared by active modules.
 *
 * A link is accepted only if both endpoint modules are active: if `commerce` is disabled, no link
 * can point at products, so there is never a half-connected relation in the running system.
 */
export class LinkRegistry {
  readonly #links = new Map<string, RegisteredLink>();
  readonly #isActive: (module: string) => boolean;

  constructor(isModuleActive: (module: string) => boolean) {
    this.#isActive = (module) => module === 'core' || isModuleActive(module);
  }

  define(owner: string, definition: LinkDefinition): void {
    const existing = this.#links.get(definition.name);
    if (existing !== undefined) {
      throw new ModuleError(
        `Link "${definition.name}" is declared by both "${existing.owner}" and "${owner}".`,
      );
    }
    for (const endpoint of [definition.source, definition.target]) {
      if (!this.#isActive(endpoint.module)) {
        throw new ModuleError(
          `Module "${owner}" declares link "${definition.name}" to module "${endpoint.module}", which is not active.`,
        );
      }
    }
    this.#links.set(definition.name, { ...definition, owner });
  }

  get(name: string): RegisteredLink | undefined {
    return this.#links.get(name);
  }

  require(name: string): RegisteredLink {
    const link = this.#links.get(name);
    if (link === undefined)
      throw new NotFoundError(`Link relation "${name}" is not defined by any active module.`);
    return link;
  }

  list(): RegisteredLink[] {
    return [...this.#links.values()];
  }

  /** Entity types that participate in at least one link (cascade candidates). */
  linkedTypes(): Set<string> {
    const types = new Set<string>();
    for (const link of this.#links.values()) {
      types.add(link.source.type);
      types.add(link.target.type);
    }
    return types;
  }
}
