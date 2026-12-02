import type { CompiledComponent, CompiledField, CompiledFieldSet } from './compiler.js';

/** Returned by a leaf callback to drop the key from the output. */
export const OMIT: unique symbol = Symbol('cpt.content.omit');

export type LeafCallback = (field: CompiledField, value: unknown, path: string) => unknown;

/**
 * What to do with keys that are not fields of the current schema:
 *  - `all`: keep them (storage-level rewrites must not lose anything);
 *  - `reserved`: keep only engine keys such as `__id` / `__component`;
 *  - `none`: drop them (top level of API output).
 * Nested objects use `all` under `all`, and `reserved` otherwise.
 */
export type UnknownKeys = 'all' | 'reserved' | 'none';

/**
 * Rebuilds an entry document field by field, descending into components and dynamic zones.
 *
 * `leaf` sees every field present in the data (structural fields included, before descent) and
 * returns the value to keep, or `OMIT`.
 */
export function transformDocument(
  set: CompiledFieldSet,
  data: Record<string, unknown>,
  components: ReadonlyMap<string, CompiledComponent>,
  leaf: LeafCallback,
  options: { unknownKeys: UnknownKeys; path?: string } = { unknownKeys: 'none' },
): Record<string, unknown> {
  const prefix = options.path ?? '';
  const output: Record<string, unknown> = {};
  if (options.unknownKeys !== 'none') {
    for (const [key, value] of Object.entries(data)) {
      if (set.byName.has(key)) continue;
      if (options.unknownKeys === 'all' || key.startsWith('__')) output[key] = value;
    }
  }
  const nestedUnknownKeys: UnknownKeys = options.unknownKeys === 'all' ? 'all' : 'reserved';
  for (const field of set.fields) {
    if (!(field.name in data)) continue;
    const path = prefix === '' ? field.name : `${prefix}.${field.name}`;
    const result = leaf(field, data[field.name], path);
    if (result === OMIT) continue;
    const handler = field.handler;
    if (handler?.mapChildren !== undefined && result !== null && result !== undefined) {
      output[field.name] = handler.mapChildren(result, field.options, (child, uid, key) => {
        const component = components.get(uid);
        if (component === undefined) return child;
        return transformDocument(component, child, components, leaf, {
          unknownKeys: nestedUnknownKeys,
          path: key === null ? path : `${path}.${key}`,
        });
      });
    } else {
      output[field.name] = result;
    }
  }
  return output;
}

export interface FoundReference {
  field: CompiledField;
  /** Top-level field name the reference lives under. */
  topField: string;
  path: string;
  ids: string[];
}

/** Lists every reference (relation, media, custom kinds) in a document, at any depth. */
export function collectReferences(
  set: CompiledFieldSet,
  data: Record<string, unknown>,
  components: ReadonlyMap<string, CompiledComponent>,
): FoundReference[] {
  const found: FoundReference[] = [];
  transformDocument(
    set,
    data,
    components,
    (field, value, path) => {
      const spec = field.handler?.references;
      if (spec !== undefined && value !== null && value !== undefined) {
        const ids = spec.extract(value);
        if (ids.length > 0)
          found.push({ field, topField: path.split('.', 1)[0] ?? path, path, ids });
      }
      return value;
    },
    { unknownKeys: 'all' },
  );
  return found;
}

/** Assigns a stable `__id` to every nested block that lacks one. */
export function assignBlockIds(
  set: CompiledFieldSet,
  data: Record<string, unknown>,
  components: ReadonlyMap<string, CompiledComponent>,
  generate: () => string,
): Record<string, unknown> {
  return transformDocument(
    set,
    data,
    components,
    (field, value) => {
      if (field.handler?.mapChildren === undefined || value === null || value === undefined)
        return value;
      return field.handler.mapChildren(value, field.options, (child) =>
        typeof child.__id === 'string' ? child : { __id: generate(), ...child },
      );
    },
    { unknownKeys: 'all' },
  );
}
