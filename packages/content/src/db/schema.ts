import { type ColumnKit, defineSchema, timestamps } from '@cpt/core';
import type { ContentTypeOptions, FieldDefinition } from '../schema/definitions.js';

export type EntryStatus = 'draft' | 'published';
export type ContentKind = 'collection' | 'single';

/**
 * Tables of the content module.
 *
 * Entries are stored as validated JSON documents (`content_entries.data`). Two side tables are
 * maintained on every write so documents stay queryable with ordinary indexes on both dialects:
 *
 *  - `content_entry_values`: one typed row per filterable top-level scalar field (text, number,
 *    date, boolean) -> filtering and sorting.
 *  - `content_references`: one row per referenced id (relations, media, custom kinds), at any
 *    depth -> populate, reverse lookups, and cleanup when a target is deleted.
 */
export const contentSchema = defineSchema('content', (k: ColumnKit) => {
  /** Single row whose revision increments on every schema change (cache coherence). */
  const schemaState = k.table('content_schema_state', {
    id: k.integer('id').primaryKey(),
    revision: k.integer('revision').notNull(),
  });

  const components = k.table(
    'content_components',
    {
      id: k.id(),
      uid: k.text('uid').notNull(),
      category: k.text('category').notNull(),
      displayName: k.text('display_name').notNull(),
      description: k.text('description'),
      icon: k.text('icon'),
      fields: k.json<FieldDefinition[]>('fields').notNull(),
      ...timestamps(k),
    },
    (t) => [k.uniqueIndex('content_components_uid_uq').on(t.uid)],
  );

  const types = k.table(
    'content_types',
    {
      id: k.id(),
      apiId: k.text('api_id').notNull(),
      pluralApiId: k.text('plural_api_id').notNull(),
      kind: k.text('kind').$type<ContentKind>().notNull(),
      displayName: k.text('display_name').notNull(),
      description: k.text('description'),
      fields: k.json<FieldDefinition[]>('fields').notNull(),
      options: k.json<ContentTypeOptions>('options').notNull(),
      /** Module that manages this type in code (null = created in the Content-Type Builder). */
      owner: k.text('owner'),
      version: k.integer('version').notNull().default(1),
      ...timestamps(k),
    },
    (t) => [
      k.uniqueIndex('content_types_api_id_uq').on(t.apiId),
      k.uniqueIndex('content_types_plural_api_id_uq').on(t.pluralApiId),
    ],
  );

  const entries = k.table(
    'content_entries',
    {
      id: k.id(),
      /** Stable id shared by every locale and status of one document. */
      documentId: k.text('document_id').notNull(),
      typeId: k
        .text('type_id')
        .notNull()
        .references(() => types.id, { onDelete: 'cascade' }),
      /** Locale code, or '' for types that are not localized. */
      locale: k.text('locale').notNull(),
      status: k.text('status').$type<EntryStatus>().notNull(),
      data: k.json<Record<string, unknown>>('data').notNull(),
      /** Published rows: when published. Draft rows: when last published (null = never). */
      publishedAt: k.timestamp('published_at'),
      createdBy: k.text('created_by'),
      updatedBy: k.text('updated_by'),
      ...timestamps(k),
    },
    (t) => [
      k
        .uniqueIndex('content_entries_document_locale_status_uq')
        .on(t.documentId, t.locale, t.status),
      k.index('content_entries_listing_idx').on(t.typeId, t.status, t.locale, t.createdAt),
    ],
  );

  const values = k.table(
    'content_entry_values',
    {
      entryId: k
        .text('entry_id')
        .notNull()
        .references(() => entries.id, { onDelete: 'cascade' }),
      typeId: k.text('type_id').notNull(),
      field: k.text('field').notNull(),
      valueText: k.text('value_text'),
      valueNumber: k.double('value_number'),
      valueDate: k.timestamp('value_date'),
      valueBool: k.boolean('value_bool'),
    },
    (t) => [
      k.primaryKey({ columns: [t.entryId, t.field] }),
      k.index('content_values_text_idx').on(t.typeId, t.field, t.valueText),
      k.index('content_values_number_idx').on(t.typeId, t.field, t.valueNumber),
      k.index('content_values_date_idx').on(t.typeId, t.field, t.valueDate),
    ],
  );

  const references = k.table(
    'content_references',
    {
      entryId: k
        .text('entry_id')
        .notNull()
        .references(() => entries.id, { onDelete: 'cascade' }),
      typeId: k.text('type_id').notNull(),
      /** Top-level field the reference lives under. */
      field: k.text('field').notNull(),
      /** Full path, e.g. `author`, `gallery`, `blocks.2.image`. */
      path: k.text('path').notNull(),
      position: k.integer('position').notNull(),
      /** Reference kind: `entry`, `media`, or a custom kind registered by a field type. */
      kind: k.text('kind').notNull(),
      targetId: k.text('target_id').notNull(),
    },
    (t) => [
      k.primaryKey({ columns: [t.entryId, t.path, t.position] }),
      k.index('content_references_target_idx').on(t.kind, t.targetId),
      k.index('content_references_field_idx').on(t.typeId, t.field, t.targetId),
    ],
  );

  return { schemaState, components, types, entries, values, references };
});

export type ContentTables = ReturnType<typeof contentSchema.build>;
export type ContentTypeRow = ContentTables['types']['$inferSelect'];
export type ComponentRow = ContentTables['components']['$inferSelect'];
export type EntryRow = ContentTables['entries']['$inferSelect'];
