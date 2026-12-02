import {
  ConflictError,
  type CoreTables,
  type DatabaseManager,
  type EventBus,
  type Logger,
  ModuleError,
  NotFoundError,
  newId,
  type ProblemIssue,
  toPublicMedia,
  ValidationError,
} from '@cpt/core';
import { and, eq, inArray, ne, type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import type { ContentTables, EntryRow, EntryStatus } from '../db/schema.js';
import type { ContentOptions } from '../options.js';
import { type CompiledType, entryErrorMap, type SchemaSnapshot } from '../schema/compiler.js';
import type { FieldTypeRegistry } from '../schema/field-types/registry.js';
import type { ReferenceValidationContext, ValidationMode } from '../schema/field-types/types.js';
import type { ContentSchemaService } from '../schema/service.js';
import { assignBlockIds, collectReferences, transformDocument } from '../schema/walker.js';
import { type EntryDto, formatEntry } from './format.js';
import { EntryIndexer } from './indexer.js';
import { type LoadContext, populate, ReferenceLoaders } from './populate.js';
import { EntryQueryBuilder, type FilterSpec, type PopulateSpec, type SortSpec } from './query.js';

export interface ReadOptions {
  locale?: string | undefined;
  /** `published` (default) or `draft` (types with draft & publish only). */
  status?: EntryStatus | undefined;
  populate?: PopulateSpec | undefined;
  /** The caller may read drafts, private fields and non-public types. */
  authorized?: boolean | undefined;
  /** Request query parameters handed to reference loaders (see LoadContext.query). */
  query?: Readonly<Record<string, string>> | undefined;
}

export interface ListOptions extends ReadOptions {
  page?: number | undefined;
  pageSize?: number | undefined;
  sort?: SortSpec[] | undefined;
  filters?: FilterSpec[] | undefined;
  q?: string | undefined;
}

export interface WriteOptions {
  locale?: string | undefined;
  actorId?: string | null | undefined;
}

export interface EntryPage {
  data: EntryDto[];
  meta: { pagination: { page: number; pageSize: number; total: number; totalPages: number } };
}

export interface LocalizationInfo {
  locale: string;
  status: EntryStatus;
  publicationState: string | null;
  updatedAt: string;
}

/**
 * Entries of every content type: CRUD, draft/publish, localization, querying and integrity.
 *
 * Storage model: one row per (document, locale, status). A document of a draft-and-publish type
 * has a `draft` row that editors change, and a `published` row that readers see, created by
 * `publish()` as a validated copy of the draft.
 */
export class EntryService {
  readonly loaders = new ReferenceLoaders();
  readonly #db: DatabaseManager;
  readonly #t: ContentTables;
  readonly #core: CoreTables;
  readonly #schema: ContentSchemaService;
  readonly #fieldTypes: FieldTypeRegistry;
  readonly #events: EventBus;
  readonly #options: ContentOptions;
  readonly #logger: Logger;
  readonly #indexer: EntryIndexer;
  readonly #query: EntryQueryBuilder;

  constructor(deps: {
    db: DatabaseManager;
    tables: ContentTables;
    core: CoreTables;
    schema: ContentSchemaService;
    fieldTypes: FieldTypeRegistry;
    events: EventBus;
    options: ContentOptions;
    logger: Logger;
  }) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#core = deps.core;
    this.#schema = deps.schema;
    this.#fieldTypes = deps.fieldTypes;
    this.#events = deps.events;
    this.#options = deps.options;
    this.#logger = deps.logger;
    this.#indexer = new EntryIndexer(deps.db, deps.tables);
    this.#query = new EntryQueryBuilder(deps.db, deps.tables);
    this.#schema.onReindex((type, snapshot) => this.#indexer.reindexType(type, snapshot));
    this.loaders.register('entry', (ids, ctx) => this.#loadEntries(ids, ctx), 'content');
    this.loaders.register('media', (ids) => this.#loadMedia(ids), 'content');
  }

  get options(): ContentOptions {
    return this.#options;
  }

  // ---- reads ------------------------------------------------------------------------------------

  async list(apiId: string, options: ListOptions = {}): Promise<EntryPage> {
    const snapshot = await this.#schema.snapshot();
    const type = this.#type(snapshot, apiId);
    const locale = this.#locale(type, options.locale);
    const status = this.#readStatus(type, options);
    const authorized = options.authorized === true;
    const page = options.page ?? 1;
    const pageSize = Math.min(
      options.pageSize ?? this.#options.defaultPageSize,
      this.#options.maxPageSize,
    );

    const { entries } = this.#t;
    const conditions: (SQL | undefined)[] = [
      eq(entries.typeId, type.id),
      eq(entries.status, status),
      eq(entries.locale, locale),
      ...(options.filters ?? []).map((filter) => this.#query.filter(filter)),
    ];
    if (options.q !== undefined && options.q.trim() !== '') {
      const searchable = [...type.indexed.values()]
        .filter((f) => f.handler?.index?.kind === 'text' && (authorized || !f.private))
        .map((f) => f.name);
      conditions.push(this.#query.search(options.q.trim(), searchable) ?? sql`1 = 0`);
    }
    const where = and(...conditions);
    const [rows, total] = await Promise.all([
      this.#db.current
        .select()
        .from(entries)
        .where(where)
        .orderBy(
          ...this.#query.orderBy(
            options.sort ?? [{ target: 'system', field: 'createdAt', direction: 'desc' }],
          ),
        )
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.#db.current.$count(entries, where),
    ]);
    const data = await this.#present(
      rows,
      type,
      snapshot,
      { locale, status, authorized, query: options.query ?? {} },
      options.populate,
    );
    return {
      data,
      meta: {
        pagination: {
          page,
          pageSize,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
        },
      },
    };
  }

  async get(apiId: string, documentId: string, options: ReadOptions = {}): Promise<EntryDto> {
    const snapshot = await this.#schema.snapshot();
    const type = this.#type(snapshot, apiId);
    const locale = this.#locale(type, options.locale);
    const status = this.#readStatus(type, options);
    const row = await this.#row(type, documentId, locale, status);
    if (row === undefined)
      throw new NotFoundError(
        `No ${status} "${apiId}" entry "${documentId}"${localeSuffix(locale)}.`,
      );
    const [dto] = await this.#present(
      [row],
      type,
      snapshot,
      { locale, status, authorized: options.authorized === true, query: options.query ?? {} },
      options.populate,
    );
    return dto as EntryDto;
  }

  /** The entry of a single type (e.g. the home page). */
  async getSingle(apiId: string, options: ReadOptions = {}): Promise<EntryDto> {
    const documentId = await this.#singleDocumentId(apiId);
    if (documentId === undefined) throw new NotFoundError(`"${apiId}" has no content yet.`);
    return this.get(apiId, documentId, options);
  }

  /** Every locale/status version of a document (for editors). */
  async localizations(apiId: string, documentId: string): Promise<LocalizationInfo[]> {
    const snapshot = await this.#schema.snapshot();
    const type = this.#type(snapshot, apiId);
    const rows = await this.#db.current
      .select()
      .from(this.#t.entries)
      .where(and(eq(this.#t.entries.typeId, type.id), eq(this.#t.entries.documentId, documentId)));
    if (rows.length === 0)
      throw new NotFoundError(`"${apiId}" entry "${documentId}" does not exist.`);
    return rows
      .map((row) => {
        const dto = formatEntry(row, type, snapshot, { authorized: true });
        return {
          locale: row.locale,
          status: row.status,
          publicationState: dto.publicationState ?? null,
          updatedAt: dto.updatedAt,
        };
      })
      .sort((a, b) => a.locale.localeCompare(b.locale) || a.status.localeCompare(b.status));
  }

  // ---- writes -----------------------------------------------------------------------------------

  async create(
    apiId: string,
    input: Record<string, unknown>,
    options: WriteOptions = {},
  ): Promise<EntryDto> {
    return this.#db.transaction(async () => {
      const snapshot = await this.#schema.snapshot();
      const type = this.#type(snapshot, apiId);
      if (type.kind === 'single' && (await this.#singleDocumentId(apiId)) !== undefined) {
        throw new ConflictError(
          `"${apiId}" is a single type that already has an entry; update it instead.`,
        );
      }
      return this.#insert(
        type,
        snapshot,
        newId('doc'),
        input,
        this.#locale(type, options.locale),
        options.actorId ?? null,
      );
    });
  }

  /**
   * Updates the editable version of a document (draft, or published for types without draft &
   * publish). Top-level keys in `input` replace stored values; `null` clears a field. For a
   * localized type, updating a locale that does not exist yet creates that localization.
   */
  async update(
    apiId: string,
    documentId: string,
    input: Record<string, unknown>,
    options: WriteOptions = {},
  ): Promise<EntryDto> {
    return this.#db.transaction(async () => {
      const snapshot = await this.#schema.snapshot();
      const type = this.#type(snapshot, apiId);
      const locale = this.#locale(type, options.locale);
      const status = writeStatus(type);
      const existing = await this.#row(type, documentId, locale, status, { lock: true });
      if (existing === undefined) {
        const exists = await this.#documentExists(type, documentId);
        if (!exists || !type.options.localized) {
          throw new NotFoundError(
            `"${apiId}" entry "${documentId}"${localeSuffix(locale)} does not exist.`,
          );
        }
        return this.#insert(type, snapshot, documentId, input, locale, options.actorId ?? null);
      }

      const data = await this.#prepare(type, snapshot, input, existing.data, modeFor(status));
      await this.#lockType(type);
      await this.#assertUnique(type, data, { documentId, locale, status });
      const [row] = await this.#db.current
        .update(this.#t.entries)
        .set({ data, updatedBy: options.actorId ?? null })
        .where(eq(this.#t.entries.id, existing.id))
        .returning();
      if (row === undefined)
        throw new NotFoundError(`"${apiId}" entry "${documentId}" does not exist.`);
      await this.#indexer.write(row, data, type, snapshot);
      await this.#emit('content.entry.updated', type, row);
      if (status === 'published') await this.#emit('content.entry.published', type, row);
      return formatEntry(row, type, snapshot, { authorized: true });
    });
  }

  /** Creates or updates the entry of a single type. */
  async upsertSingle(
    apiId: string,
    input: Record<string, unknown>,
    options: WriteOptions = {},
  ): Promise<EntryDto> {
    const documentId = await this.#singleDocumentId(apiId);
    return documentId === undefined
      ? this.create(apiId, input, options)
      : this.update(apiId, documentId, input, options);
  }

  /** Deletes one localization (when `locale` is given for a localized type) or the whole document. */
  async delete(
    apiId: string,
    documentId: string,
    options: { locale?: string | undefined } = {},
  ): Promise<void> {
    await this.#db.transaction(async () => {
      const snapshot = await this.#schema.snapshot();
      const type = this.#type(snapshot, apiId);
      const { entries } = this.#t;
      const scope = and(eq(entries.typeId, type.id), eq(entries.documentId, documentId));
      if (type.options.localized && options.locale !== undefined) {
        const locale = this.#locale(type, options.locale);
        const removed = await this.#db.current
          .delete(entries)
          .where(and(scope, eq(entries.locale, locale)))
          .returning({ id: entries.id });
        if (removed.length === 0)
          throw new NotFoundError(
            `"${apiId}" entry "${documentId}"${localeSuffix(locale)} does not exist.`,
          );
        const remaining = await this.#db.current.$count(entries, scope);
        if (remaining > 0) {
          await this.#events.emit('content.entry.localization.deleted', {
            id: documentId,
            contentType: apiId,
            locale,
          });
          return;
        }
      } else {
        const removed = await this.#db.current
          .delete(entries)
          .where(scope)
          .returning({ id: entries.id });
        if (removed.length === 0)
          throw new NotFoundError(`"${apiId}" entry "${documentId}" does not exist.`);
      }
      await this.#events.emit('content.entry.deleted', {
        id: documentId,
        contentType: apiId,
        locale: null,
      });
    });
  }

  async deleteSingle(apiId: string, options: { locale?: string | undefined } = {}): Promise<void> {
    const documentId = await this.#singleDocumentId(apiId);
    if (documentId === undefined) throw new NotFoundError(`"${apiId}" has no content yet.`);
    await this.delete(apiId, documentId, options);
  }

  /** Validates the draft in publish mode (required fields enforced) and copies it to `published`. */
  async publish(apiId: string, documentId: string, options: WriteOptions = {}): Promise<EntryDto> {
    return this.#db.transaction(async () => {
      const snapshot = await this.#schema.snapshot();
      const type = this.#draftType(snapshot, apiId);
      const locale = this.#locale(type, options.locale);
      const draft = await this.#row(type, documentId, locale, 'draft', { lock: true });
      if (draft === undefined)
        throw new NotFoundError(
          `"${apiId}" entry "${documentId}"${localeSuffix(locale)} has no draft.`,
        );
      const data = await this.#prepare(type, snapshot, {}, draft.data, 'publish');
      await this.#lockType(type);
      await this.#assertUnique(type, data, { documentId, locale, status: 'published' });

      const now = new Date();
      const existing = await this.#row(type, documentId, locale, 'published', { lock: true });
      const [published] = existing
        ? await this.#db.current
            .update(this.#t.entries)
            .set({ data, publishedAt: now, updatedAt: now, updatedBy: options.actorId ?? null })
            .where(eq(this.#t.entries.id, existing.id))
            .returning()
        : await this.#db.current
            .insert(this.#t.entries)
            .values({
              id: newId('ent'),
              documentId,
              typeId: type.id,
              locale,
              status: 'published',
              data,
              publishedAt: now,
              createdBy: draft.createdBy,
              updatedBy: options.actorId ?? null,
              createdAt: draft.createdAt,
              updatedAt: now,
            })
            .returning();
      if (published === undefined) throw new ModuleError('Publishing returned no row.');
      // The draft now matches the published version: same timestamps -> "published" state.
      await this.#db.current
        .update(this.#t.entries)
        .set({ publishedAt: now, updatedAt: now })
        .where(eq(this.#t.entries.id, draft.id));
      await this.#indexer.write(published, data, type, snapshot);
      await this.#emit('content.entry.published', type, published);
      return formatEntry(published, type, snapshot, { authorized: true });
    });
  }

  /** Removes the published version; the draft is kept. */
  async unpublish(
    apiId: string,
    documentId: string,
    options: WriteOptions = {},
  ): Promise<EntryDto> {
    return this.#db.transaction(async () => {
      const snapshot = await this.#schema.snapshot();
      const type = this.#draftType(snapshot, apiId);
      const locale = this.#locale(type, options.locale);
      const published = await this.#row(type, documentId, locale, 'published', { lock: true });
      if (published === undefined)
        throw new NotFoundError(
          `"${apiId}" entry "${documentId}"${localeSuffix(locale)} is not published.`,
        );
      await this.#db.current.delete(this.#t.entries).where(eq(this.#t.entries.id, published.id));
      const draft = await this.#row(type, documentId, locale, 'draft', { lock: true });
      if (draft === undefined)
        throw new ModuleError(`Published entry "${documentId}" has no draft.`);
      const [updated] = await this.#db.current
        .update(this.#t.entries)
        .set({ publishedAt: null, updatedAt: draft.updatedAt })
        .where(eq(this.#t.entries.id, draft.id))
        .returning();
      await this.#emit('content.entry.unpublished', type, published);
      return formatEntry(updated ?? draft, type, snapshot, { authorized: true });
    });
  }

  /** Resets the draft to the published version, discarding unpublished changes. */
  async discardDraft(
    apiId: string,
    documentId: string,
    options: WriteOptions = {},
  ): Promise<EntryDto> {
    return this.#db.transaction(async () => {
      const snapshot = await this.#schema.snapshot();
      const type = this.#draftType(snapshot, apiId);
      const locale = this.#locale(type, options.locale);
      const published = await this.#row(type, documentId, locale, 'published', { lock: true });
      if (published === undefined || published.publishedAt === null) {
        throw new ConflictError('Only published entries have a version to go back to.');
      }
      const draft = await this.#row(type, documentId, locale, 'draft', { lock: true });
      if (draft === undefined)
        throw new ModuleError(`Published entry "${documentId}" has no draft.`);
      const [updated] = await this.#db.current
        .update(this.#t.entries)
        .set({
          data: published.data,
          publishedAt: published.publishedAt,
          updatedAt: published.publishedAt,
        })
        .where(eq(this.#t.entries.id, draft.id))
        .returning();
      if (updated === undefined) throw new ModuleError('Discarding the draft returned no row.');
      await this.#indexer.write(updated, updated.data, type, snapshot);
      await this.#emit('content.entry.updated', type, updated);
      return formatEntry(updated, type, snapshot, { authorized: true });
    });
  }

  // ---- integrity --------------------------------------------------------------------------------

  /**
   * Keeps documents free of dangling references: when a referenced target is deleted (an entry,
   * a media file, or a custom kind such as a product), its id is removed wherever it is used.
   */
  listen(events: EventBus): void {
    events.onAny(
      async (event) => {
        const id = (event.payload as { id?: unknown }).id;
        if (typeof id !== 'string') return;
        for (const [kind, deletedEvent] of this.#fieldTypes.referenceKinds()) {
          if (deletedEvent === event.name) await this.removeReferences(kind, id);
        }
      },
      { id: 'content.references.cleanup' },
    );
  }

  /** Removes every reference of `kind` to `targetId`. Returns the number of entry rows changed. */
  async removeReferences(kind: string, targetId: string): Promise<number> {
    return this.#db.transaction(async () => {
      const { references, entries } = this.#t;
      const referencing = await this.#db.current
        .selectDistinct({ entryId: references.entryId })
        .from(references)
        .where(and(eq(references.kind, kind), eq(references.targetId, targetId)));
      if (referencing.length === 0) return 0;
      const snapshot = await this.#schema.snapshot();
      // Locked in id order: concurrent cleanups (an entry and a media file deleted together) touch
      // the same rows; each must see the other's committed result, and a fixed order avoids deadlocks.
      const rows = await this.#db.forUpdate(
        this.#db.current
          .select()
          .from(entries)
          .where(
            inArray(
              entries.id,
              referencing.map((r) => r.entryId),
            ),
          )
          .orderBy(entries.id),
      );
      const ids = new Set([targetId]);
      for (const row of rows) {
        const type = snapshot.byId(row.typeId);
        if (type === undefined) continue;
        const data = transformDocument(
          type,
          row.data,
          snapshot.components,
          (field, value) => {
            const spec = field.handler?.references;
            return spec?.kind === kind && value !== null && value !== undefined
              ? spec.remove(value, ids)
              : value;
          },
          { unknownKeys: 'all' },
        );
        // A system repair, not an edit: keep updatedAt so publication state is unaffected.
        await this.#db.current
          .update(entries)
          .set({ data, updatedAt: row.updatedAt })
          .where(eq(entries.id, row.id));
        await this.#indexer.write(row, data, type, snapshot);
      }
      this.#logger.debug({ kind, targetId, entries: rows.length }, 'removed dangling references');
      return rows.length;
    });
  }

  // ---- internals --------------------------------------------------------------------------------

  async #insert(
    type: CompiledType,
    snapshot: SchemaSnapshot,
    documentId: string,
    input: Record<string, unknown>,
    locale: string,
    actorId: string | null,
  ): Promise<EntryDto> {
    const status = writeStatus(type);
    const data = await this.#prepare(type, snapshot, input, undefined, modeFor(status));
    await this.#lockType(type);
    await this.#assertUnique(type, data, { documentId, locale, status });
    const now = new Date();
    const [row] = await this.#db.current
      .insert(this.#t.entries)
      .values({
        id: newId('ent'),
        documentId,
        typeId: type.id,
        locale,
        status,
        data,
        publishedAt: status === 'published' ? now : null,
        createdBy: actorId,
        updatedBy: actorId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (row === undefined) throw new ModuleError('Entry insert returned no row.');
    await this.#indexer.write(row, data, type, snapshot);
    await this.#emit('content.entry.created', type, row);
    if (status === 'published') await this.#emit('content.entry.published', type, row);
    return formatEntry(row, type, snapshot, { authorized: true });
  }

  /**
   * Turns API input into a storable document: rejects unknown keys, merges with the stored
   * version, validates (draft or publish mode), assigns block ids, and verifies references.
   * Values of unavailable fields are carried over untouched.
   */
  async #prepare(
    type: CompiledType,
    snapshot: SchemaSnapshot,
    input: Record<string, unknown>,
    base: Record<string, unknown> | undefined,
    mode: ValidationMode,
  ): Promise<Record<string, unknown>> {
    const unknown = Object.keys(input).filter((key) => type.byName.get(key)?.handler === undefined);
    if (unknown.length > 0) {
      throw new ValidationError(
        'The entry contains unknown fields.',
        unknown.map((key) => ({ path: key, message: `"${type.apiId}" has no field "${key}".` })),
      );
    }
    const merged: Record<string, unknown> =
      base === undefined ? { ...this.#defaults(type), ...input } : { ...base, ...input };
    const known: Record<string, unknown> = {};
    const preserved: Record<string, unknown> = {};
    for (const field of type.fields) {
      if (!(field.name in merged)) continue;
      if (field.handler === undefined) preserved[field.name] = merged[field.name];
      else known[field.name] = merged[field.name];
    }

    const parsed = type.validator(mode).safeParse(known, { error: entryErrorMap });
    if (!parsed.success) throw ValidationError.fromZod(parsed.error, 'The entry is invalid.');
    const data = assignBlockIds(
      type,
      parsed.data as Record<string, unknown>,
      snapshot.components,
      () => newId('blk'),
    );
    await this.#validateReferences(type, snapshot, data);
    return { ...preserved, ...data };
  }

  #defaults(type: CompiledType): Record<string, unknown> {
    const defaults: Record<string, unknown> = {};
    for (const field of type.fields) {
      if (field.handler !== undefined && field.options.default !== undefined)
        defaults[field.name] = field.options.default;
    }
    return defaults;
  }

  async #validateReferences(
    type: CompiledType,
    snapshot: SchemaSnapshot,
    data: Record<string, unknown>,
  ): Promise<void> {
    const context: ReferenceValidationContext = {
      db: this.#db,
      core: this.#core,
      content: this.#t,
      typeId: (apiId) => snapshot.types.get(apiId)?.id,
    };
    const issues: ProblemIssue[] = [];
    for (const found of collectReferences(type, data, snapshot.components)) {
      const validate = found.field.handler?.references?.validate;
      if (validate === undefined) continue;
      const invalid = await validate(found.ids, found.field.options, context);
      for (const id of invalid)
        issues.push({
          path: found.path,
          message: `"${id}" does not exist or is not allowed here.`,
        });
    }
    if (issues.length > 0)
      throw new ValidationError('The entry references missing or invalid items.', issues);
  }

  /** Serializes writers of a type on PostgreSQL so uniqueness checks cannot race. */
  async #lockType(type: CompiledType): Promise<void> {
    if (!type.fields.some((field) => field.unique)) return;
    await this.#db.forUpdate(
      this.#db.current
        .select({ id: this.#t.types.id })
        .from(this.#t.types)
        .where(eq(this.#t.types.id, type.id)),
    );
  }

  async #assertUnique(
    type: CompiledType,
    data: Record<string, unknown>,
    scope: { documentId: string; locale: string; status: EntryStatus },
  ): Promise<void> {
    const { values, entries } = this.#t;
    const issues: ProblemIssue[] = [];
    for (const field of type.fields) {
      const index = field.handler?.index;
      if (
        !field.unique ||
        index === undefined ||
        data[field.name] === null ||
        data[field.name] === undefined
      )
        continue;
      const extracted = index.extract(data[field.name], field.options);
      if (extracted === null) continue;
      const column: SQLWrapper = index.kind === 'number' ? values.valueNumber : values.valueText;
      const [clash] = await this.#db.current
        .select({ documentId: entries.documentId })
        .from(values)
        .innerJoin(entries, eq(entries.id, values.entryId))
        .where(
          and(
            eq(values.typeId, type.id),
            eq(values.field, field.name),
            eq(column, extracted),
            eq(entries.locale, scope.locale),
            eq(entries.status, scope.status),
            ne(entries.documentId, scope.documentId),
          ),
        )
        .limit(1);
      if (clash !== undefined)
        issues.push({ path: field.name, message: 'This value is already used by another entry.' });
    }
    if (issues.length > 0) throw new ValidationError('Some values must be unique.', issues);
  }

  async #present(
    rows: readonly EntryRow[],
    type: CompiledType,
    snapshot: SchemaSnapshot,
    ctx: LoadContext,
    spec: PopulateSpec | undefined,
  ): Promise<EntryDto[]> {
    const dtos = rows.map((row) =>
      formatEntry(row, type, snapshot, { authorized: ctx.authorized }),
    );
    return spec === undefined ? dtos : populate(dtos, type, snapshot, spec, this.loaders, ctx);
  }

  /** Loader for relations: same locale (or unlocalized), preferring the requested status. */
  async #loadEntries(
    ids: readonly string[],
    ctx: LoadContext,
  ): Promise<ReadonlyMap<string, unknown>> {
    const snapshot = await this.#schema.snapshot();
    const { entries } = this.#t;
    const statuses: EntryStatus[] = ctx.status === 'draft' ? ['draft', 'published'] : ['published'];
    const rows = await this.#db.current
      .select()
      .from(entries)
      .where(
        and(
          inArray(entries.documentId, [...ids]),
          inArray(entries.status, statuses),
          inArray(entries.locale, [ctx.locale, '']),
        ),
      );
    const score = (row: EntryRow) =>
      (row.locale === ctx.locale ? 2 : 0) + (row.status === ctx.status ? 1 : 0);
    const best = new Map<string, EntryRow>();
    for (const row of rows) {
      const type = snapshot.byId(row.typeId);
      if (type === undefined || (!type.options.public && !ctx.authorized)) continue;
      if (row.status === 'draft' && !type.options.draftAndPublish) continue;
      const current = best.get(row.documentId);
      if (current === undefined || score(row) > score(current)) best.set(row.documentId, row);
    }
    const result = new Map<string, unknown>();
    for (const [documentId, row] of best) {
      const type = snapshot.byId(row.typeId);
      if (type !== undefined)
        result.set(documentId, formatEntry(row, type, snapshot, { authorized: ctx.authorized }));
    }
    return result;
  }

  async #loadMedia(ids: readonly string[]): Promise<ReadonlyMap<string, unknown>> {
    const rows = await this.#db.current
      .select()
      .from(this.#core.media)
      .where(inArray(this.#core.media.id, [...ids]));
    return new Map(rows.map((row) => [row.id, toPublicMedia(row)]));
  }

  /**
   * One version of a document. Write paths pass `lock: true`: the row is read `FOR UPDATE`, so a
   * concurrent writer of the same row (another editor, a reference cleanup) waits and then reads
   * the committed result instead of overwriting it (no lost updates on PostgreSQL; SQLite already
   * serializes writers).
   */
  async #row(
    type: CompiledType,
    documentId: string,
    locale: string,
    status: EntryStatus,
    options: { lock?: boolean } = {},
  ): Promise<EntryRow | undefined> {
    const { entries } = this.#t;
    const query = this.#db.current
      .select()
      .from(entries)
      .where(
        and(
          eq(entries.typeId, type.id),
          eq(entries.documentId, documentId),
          eq(entries.locale, locale),
          eq(entries.status, status),
        ),
      )
      .limit(1);
    const [row] = options.lock ? await this.#db.forUpdate(query) : await query;
    return row;
  }

  async #documentExists(type: CompiledType, documentId: string): Promise<boolean> {
    const { entries } = this.#t;
    const count = await this.#db.current.$count(
      entries,
      and(eq(entries.typeId, type.id), eq(entries.documentId, documentId)),
    );
    return count > 0;
  }

  async #singleDocumentId(apiId: string): Promise<string | undefined> {
    const type = this.#type(await this.#schema.snapshot(), apiId);
    if (type.kind !== 'single') throw new ConflictError(`"${apiId}" is a collection type.`);
    const [row] = await this.#db.current
      .select({ documentId: this.#t.entries.documentId })
      .from(this.#t.entries)
      .where(eq(this.#t.entries.typeId, type.id))
      .limit(1);
    return row?.documentId;
  }

  #type(snapshot: SchemaSnapshot, apiId: string): CompiledType {
    const type = snapshot.types.get(apiId);
    if (type === undefined) throw new NotFoundError(`Content type "${apiId}" does not exist.`);
    return type;
  }

  #draftType(snapshot: SchemaSnapshot, apiId: string): CompiledType {
    const type = this.#type(snapshot, apiId);
    if (!type.options.draftAndPublish) {
      throw new ConflictError(
        `"${apiId}" does not use draft & publish: changes are live as soon as they are saved.`,
      );
    }
    return type;
  }

  #locale(type: CompiledType, requested: string | undefined): string {
    if (!type.options.localized) return '';
    const locale = requested ?? this.#options.defaultLocale;
    if (!this.#options.locales.includes(locale)) {
      throw new ValidationError(`Unknown locale "${locale}".`, [
        { path: 'locale', message: `Use one of: ${this.#options.locales.join(', ')}.` },
      ]);
    }
    return locale;
  }

  #readStatus(type: CompiledType, options: ReadOptions): EntryStatus {
    if (!type.options.draftAndPublish || options.status !== 'draft') return 'published';
    return 'draft';
  }

  async #emit(
    name:
      | 'content.entry.created'
      | 'content.entry.updated'
      | 'content.entry.published'
      | 'content.entry.unpublished',
    type: CompiledType,
    row: EntryRow,
  ): Promise<void> {
    await this.#events.emit(name, {
      id: row.documentId,
      contentType: type.apiId,
      locale: type.options.localized ? row.locale : null,
      status: row.status,
    });
  }
}

function writeStatus(type: CompiledType): EntryStatus {
  return type.options.draftAndPublish ? 'draft' : 'published';
}

function modeFor(status: EntryStatus): ValidationMode {
  return status === 'published' ? 'publish' : 'draft';
}

function localeSuffix(locale: string): string {
  return locale === '' ? '' : ` in locale "${locale}"`;
}
