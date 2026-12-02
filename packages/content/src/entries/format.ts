import type { EntryRow, EntryStatus } from '../db/schema.js';
import type { CompiledType, SchemaSnapshot } from '../schema/compiler.js';
import { OMIT, transformDocument } from '../schema/walker.js';

/**
 * Where a draft stands relative to its published version:
 *  - `draft`: never published;
 *  - `published`: the published version equals the draft;
 *  - `modified`: published, with unpublished changes in the draft.
 */
export type PublicationState = 'draft' | 'published' | 'modified';

/** API shape of an entry: system keys followed by the type's fields. */
export interface EntryDto {
  /** The document id: identical across locales and draft/published versions. */
  id: string;
  locale: string | null;
  status: EntryStatus;
  publicationState?: PublicationState;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  [field: string]: unknown;
}

export function publicationState(
  row: Pick<EntryRow, 'publishedAt' | 'updatedAt'>,
): PublicationState {
  if (row.publishedAt === null) return 'draft';
  return row.updatedAt.getTime() > row.publishedAt.getTime() ? 'modified' : 'published';
}

/**
 * Projects a stored document through the *current* schema: removed fields disappear, new fields
 * read as null, unavailable fields (unregistered type) and, for public callers, private fields
 * are omitted.
 */
export function formatEntry(
  row: EntryRow,
  type: CompiledType,
  snapshot: SchemaSnapshot,
  options: { authorized: boolean },
): EntryDto {
  const data = transformDocument(type, row.data, snapshot.components, (field, value) => {
    if (field.handler === undefined) return OMIT;
    if (field.private && !options.authorized) return OMIT;
    return value;
  });
  for (const field of type.fields) {
    if (field.handler === undefined || (field.private && !options.authorized)) continue;
    if (!(field.name in data)) data[field.name] = null;
  }
  return {
    id: row.documentId,
    locale: type.options.localized ? row.locale : null,
    status: row.status,
    ...(row.status === 'draft' && type.options.draftAndPublish
      ? { publicationState: publicationState(row) }
      : {}),
    publishedAt: row.publishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...data,
  };
}
