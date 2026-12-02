export interface LinkEndpoint {
  /** Owning module (`core`, `content`, `commerce`, ...). */
  module: string;
  /** Entity type; its deletion event is `<type>.deleted` (e.g. `product` -> `product.deleted`). */
  type: string;
}

/**
 * - one-to-one:   a source links to at most one target, and a target to at most one source.
 * - one-to-many:  a source links to many targets; each target belongs to at most one source.
 * - many-to-many: no restriction beyond uniqueness of each (source, target) pair.
 */
export type LinkCardinality = 'one-to-one' | 'one-to-many' | 'many-to-many';

export interface LinkDefinition {
  /** Unique relation name, e.g. `product-story`. */
  name: string;
  source: LinkEndpoint;
  target: LinkEndpoint;
  cardinality: LinkCardinality;
  description?: string;
}

const LINK_NAME_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const ENTITY_TYPE_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/;

/**
 * Declares a named relation between entities owned by two (usually different) modules.
 *
 * ```ts
 * export const productStory = defineLink({
 *   name: 'product-story',
 *   source: { module: 'commerce', type: 'product' },
 *   target: { module: 'content', type: 'content.entry' },
 *   cardinality: 'one-to-one',
 * });
 * ```
 */
export function defineLink(definition: LinkDefinition): LinkDefinition {
  if (!LINK_NAME_PATTERN.test(definition.name)) {
    throw new TypeError(`Invalid link name "${definition.name}": use lowercase kebab-case.`);
  }
  for (const endpoint of [definition.source, definition.target]) {
    if (!ENTITY_TYPE_PATTERN.test(endpoint.type)) {
      throw new TypeError(`Invalid entity type "${endpoint.type}" in link "${definition.name}".`);
    }
  }
  return Object.freeze({
    ...definition,
    source: Object.freeze({ ...definition.source }),
    target: Object.freeze({ ...definition.target }),
  });
}
