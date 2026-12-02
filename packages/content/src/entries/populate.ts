import { ModuleError } from '@cpt/core';
import type { EntryStatus } from '../db/schema.js';
import type { CompiledType, SchemaSnapshot } from '../schema/compiler.js';
import { transformDocument } from '../schema/walker.js';
import type { EntryDto } from './format.js';
import type { PopulateSpec } from './query.js';

export interface LoadContext {
  /** Locale of the entries being read ('' when the type is not localized). */
  locale: string;
  status: EntryStatus;
  /** Caller may read private fields and non-public types. */
  authorized: boolean;
  /**
   * The request's query parameters, for loaders that need context the content engine does not
   * know about (e.g. the product loader reads `currency`).
   */
  query: Readonly<Record<string, string>>;
}

/** Loads referenced targets by id; missing or forbidden ids are simply absent from the map. */
export type ReferenceLoader = (
  ids: readonly string[],
  ctx: LoadContext,
) => Promise<ReadonlyMap<string, unknown>>;

/**
 * Loaders per reference kind. The content module registers `entry` and `media`; other modules
 * register theirs (bridge-2cms registers `product` so product pickers populate product data).
 */
export class ReferenceLoaders {
  readonly #loaders = new Map<string, { loader: ReferenceLoader; owner: string }>();

  register(kind: string, loader: ReferenceLoader, owner: string): void {
    const existing = this.#loaders.get(kind);
    if (existing !== undefined) {
      throw new ModuleError(
        `A loader for "${kind}" references is already registered by "${existing.owner}".`,
      );
    }
    this.#loaders.set(kind, { loader, owner });
  }

  get(kind: string): ReferenceLoader | undefined {
    return this.#loaders.get(kind)?.loader;
  }
}

/**
 * Replaces reference ids with the referenced objects, one batched load per reference kind (no N+1
 * however many entries and fields are involved). Single references become an object or null;
 * lists keep their order and drop targets that are missing or not visible to the caller.
 */
export async function populate(
  dtos: EntryDto[],
  type: CompiledType,
  snapshot: SchemaSnapshot,
  spec: PopulateSpec,
  loaders: ReferenceLoaders,
  ctx: LoadContext,
): Promise<EntryDto[]> {
  if (!spec.all && spec.fields.size === 0) return dtos;
  const selected = (path: string) => spec.all || spec.fields.has(path.split('.', 1)[0] ?? path);

  const wanted = new Map<string, Set<string>>();
  for (const dto of dtos) {
    transformDocument(
      type,
      dto,
      snapshot.components,
      (field, value, path) => {
        const references = field.handler?.references;
        if (references !== undefined && value !== null && value !== undefined && selected(path)) {
          const ids = wanted.get(references.kind) ?? new Set<string>();
          for (const id of references.extract(value)) ids.add(id);
          wanted.set(references.kind, ids);
        }
        return value;
      },
      { unknownKeys: 'all' },
    );
  }
  if (wanted.size === 0) return dtos;

  const loaded = new Map<string, ReadonlyMap<string, unknown>>();
  for (const [kind, ids] of wanted) {
    const loader = loaders.get(kind);
    if (loader !== undefined) loaded.set(kind, await loader([...ids], ctx));
  }

  return dtos.map(
    (dto) =>
      transformDocument(
        type,
        dto,
        snapshot.components,
        (field, value, path) => {
          const references = field.handler?.references;
          if (references === undefined || value === null || value === undefined || !selected(path))
            return value;
          const targets = loaded.get(references.kind);
          if (targets === undefined) return value;
          if (Array.isArray(value)) {
            return value
              .filter((id) => typeof id === 'string' && targets.has(id))
              .map((id) => targets.get(id as string));
          }
          return typeof value === 'string' ? (targets.get(value) ?? null) : value;
        },
        { unknownKeys: 'all' },
      ) as EntryDto,
  );
}
