import { ModuleError, ValidationError } from '@cpt/core';
import type { StoreProductDto } from '../dto.js';

export interface ProductExpansionContext {
  currency: string;
  /** Requested locale, if any (expanders that serve localized data decide the default). */
  locale: string | undefined;
}

/**
 * Augments a page of storefront products, keyed by product id. Expanders receive the whole page so
 * they can resolve it with a constant number of queries.
 */
export type ProductExpander = (
  products: readonly StoreProductDto[],
  context: ProductExpansionContext,
) => Promise<ReadonlyMap<string, unknown>>;

const NAME = /^[a-z][a-z0-9-]*$/;

/**
 * `?expand=<name>` on storefront product routes. Commerce does not know what any expansion means:
 * other modules register them (bridge-2cms registers `content`), which keeps commerce independent
 * of every module that enriches products.
 */
export class ProductExpansions {
  readonly #expanders = new Map<string, { expander: ProductExpander; owner: string }>();

  register(name: string, expander: ProductExpander, owner: string): void {
    if (!NAME.test(name)) throw new ModuleError(`Invalid product expansion name "${name}".`);
    const existing = this.#expanders.get(name);
    if (existing !== undefined) {
      throw new ModuleError(
        `Product expansion "${name}" is already registered by "${existing.owner}".`,
      );
    }
    this.#expanders.set(name, { expander, owner });
  }

  names(): string[] {
    return [...this.#expanders.keys()].sort();
  }

  /** Validates requested names up front: an unknown expansion is a 400, not a silent no-op. */
  assertKnown(names: readonly string[]): void {
    const unknown = names.filter((name) => !this.#expanders.has(name));
    if (unknown.length > 0) {
      const available = this.names();
      throw new ValidationError(
        'Unknown expansion.',
        unknown.map((name) => ({
          path: 'expand',
          message: `"${name}" is not available${available.length > 0 ? `; use ${available.join(', ')}` : ''}.`,
        })),
      );
    }
  }

  async apply(
    products: StoreProductDto[],
    names: readonly string[],
    context: ProductExpansionContext,
  ): Promise<StoreProductDto[]> {
    if (names.length === 0 || products.length === 0) return products;
    this.assertKnown(names);
    const results = new Map<string, ReadonlyMap<string, unknown>>();
    for (const name of new Set(names)) {
      const entry = this.#expanders.get(name);
      if (entry !== undefined) results.set(name, await entry.expander(products, context));
    }
    return products.map((product) => {
      const expanded: Record<string, unknown> = {};
      for (const [name, values] of results) expanded[name] = values.get(product.id) ?? null;
      return { ...product, expanded };
    });
  }
}
