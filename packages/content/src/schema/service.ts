import {
  ConflictError,
  type DatabaseManager,
  type EventBus,
  isUniqueViolation,
  type Logger,
  ModuleError,
  NotFoundError,
  newId,
  type ProblemIssue,
  ValidationError,
} from '@cpt/core';
import { asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { ComponentRow, ContentTables, ContentTypeRow } from '../db/schema.js';
import { type CompiledType, componentRefs, SchemaSnapshot } from './compiler.js';
import {
  baseFieldShape,
  type ComponentInput,
  type ContentTypeInput,
  componentInputSchema,
  contentTypeInputSchema,
  type FieldDefinition,
  type ParsedComponentInput,
  type ParsedContentTypeInput,
} from './definitions.js';
import type { FieldTypeRegistry } from './field-types/registry.js';
import type { CompileContext } from './field-types/types.js';

export interface ContentTypeDto {
  id: string;
  apiId: string;
  pluralApiId: string;
  kind: 'collection' | 'single';
  displayName: string;
  description: string | null;
  options: { draftAndPublish: boolean; localized: boolean; public: boolean };
  fields: FieldDefinition[];
  owner: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ComponentDto {
  id: string;
  uid: string;
  category: string;
  displayName: string;
  description: string | null;
  icon: string | null;
  fields: FieldDefinition[];
  createdAt: string;
  updatedAt: string;
}

/** Called after a type's fields change so entry indexes match the new definition. */
export type ReindexHook = (type: CompiledType, snapshot: SchemaSnapshot) => Promise<void>;

interface Candidate {
  types: Map<
    string,
    { apiId: string; pluralApiId: string; kind: string; fields: FieldDefinition[] }
  >;
  components: Map<string, FieldDefinition[]>;
}

/**
 * The Dynamic Schema Engine: stores content-type and component definitions, validates them as a
 * whole (references, cycles, routes), and serves compiled snapshots.
 *
 * Caching: a single-row `content_schema_state.revision` is incremented in the same transaction as
 * every definition change. Readers compare it with their cached snapshot (one primary-key lookup)
 * and recompile only when it moved, so every instance of a multi-node deployment sees schema
 * changes on its very next request without any cross-node messaging.
 */
export class ContentSchemaService {
  readonly #db: DatabaseManager;
  readonly #t: ContentTables;
  readonly #events: EventBus;
  readonly #registry: FieldTypeRegistry;
  readonly #logger: Logger;
  #snapshot: SchemaSnapshot | undefined;
  #reindex: ReindexHook | undefined;

  constructor(deps: {
    db: DatabaseManager;
    tables: ContentTables;
    events: EventBus;
    fieldTypes: FieldTypeRegistry;
    logger: Logger;
  }) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#events = deps.events;
    this.#registry = deps.fieldTypes;
    this.#logger = deps.logger;
  }

  async init(): Promise<void> {
    await this.#db.current
      .insert(this.#t.schemaState)
      .values({ id: 1, revision: 1 })
      .onConflictDoNothing();
  }

  /** Lets the entry engine rebuild indexes when a schema change affects stored entries. */
  onReindex(hook: ReindexHook): void {
    this.#reindex = hook;
  }

  // ---- compiled snapshots -----------------------------------------------------------------------

  async snapshot(): Promise<SchemaSnapshot> {
    const [state] = await this.#db.current
      .select({ revision: this.#t.schemaState.revision })
      .from(this.#t.schemaState)
      .where(eq(this.#t.schemaState.id, 1));
    const revision = state?.revision ?? 0;
    if (
      this.#snapshot !== undefined &&
      this.#snapshot.revision === revision &&
      !this.#db.inTransaction
    ) {
      return this.#snapshot;
    }
    const [typeRows, componentRows] = await Promise.all([
      this.#db.current.select().from(this.#t.types),
      this.#db.current.select().from(this.#t.components),
    ]);
    const snapshot = new SchemaSnapshot(revision, typeRows, componentRows, this.#registry);
    // A snapshot read inside a transaction may contain uncommitted changes: never cache it.
    if (!this.#db.inTransaction) this.#snapshot = snapshot;
    return snapshot;
  }

  async compiledType(apiId: string): Promise<CompiledType> {
    const type = (await this.snapshot()).types.get(apiId);
    if (type === undefined) throw new NotFoundError(`Content type "${apiId}" does not exist.`);
    return type;
  }

  // ---- content types ----------------------------------------------------------------------------

  async listTypes(): Promise<ContentTypeDto[]> {
    const rows = await this.#db.current
      .select()
      .from(this.#t.types)
      .orderBy(asc(this.#t.types.apiId));
    return rows.map(toTypeDto);
  }

  async getType(apiId: string): Promise<ContentTypeDto> {
    return toTypeDto(await this.#typeRow(apiId));
  }

  async createType(
    input: ContentTypeInput,
    options: { owner?: string | null } = {},
  ): Promise<ContentTypeDto> {
    const parsed = parseInput(contentTypeInputSchema, input);
    const pluralApiId = this.#pluralFor(parsed);
    return this.#db.transaction(async () => {
      const candidate = await this.#candidate();
      if (candidate.types.has(parsed.apiId)) {
        throw new ConflictError(`A content type "${parsed.apiId}" already exists.`);
      }
      candidate.types.set(parsed.apiId, { ...parsed, pluralApiId });
      this.#assertValid(this.#validateType(parsed.apiId, candidate));
      try {
        const [row] = await this.#db.current
          .insert(this.#t.types)
          .values({
            id: newId('ctp'),
            apiId: parsed.apiId,
            pluralApiId,
            kind: parsed.kind,
            displayName: parsed.displayName,
            description: parsed.description ?? null,
            fields: parsed.fields as FieldDefinition[],
            options: parsed.options,
            owner: options.owner ?? null,
          })
          .returning();
        if (row === undefined) throw new ModuleError('Content type insert returned no row.');
        await this.#bumpRevision();
        await this.#events.emit('content.type.created', { id: row.id, apiId: row.apiId });
        return toTypeDto(row);
      } catch (error) {
        if (isUniqueViolation(error))
          throw new ConflictError(`A content type "${parsed.apiId}" already exists.`);
        throw error;
      }
    });
  }

  async updateType(
    apiId: string,
    input: ContentTypeInput,
    options: { owner?: string | null } = {},
  ): Promise<ContentTypeDto> {
    const parsed = parseInput(contentTypeInputSchema, input);
    return this.#db.transaction(async () => {
      const existing = await this.#typeRow(apiId);
      this.#assertOwner(existing, options.owner ?? null);
      if (parsed.apiId !== existing.apiId)
        throw new ConflictError('The API id of a content type cannot change.');
      if (parsed.kind !== existing.kind)
        throw new ConflictError('The kind of a content type cannot change.');
      const entryCount = await this.#db.current.$count(
        this.#t.entries,
        eq(this.#t.entries.typeId, existing.id),
      );
      if (entryCount > 0) {
        for (const option of ['localized', 'draftAndPublish'] as const) {
          if (parsed.options[option] !== existing.options[option]) {
            throw new ConflictError(
              `"${option}" cannot change while the type has entries (${entryCount}).`,
            );
          }
        }
      }
      const pluralApiId = this.#pluralFor(parsed);
      const candidate = await this.#candidate();
      candidate.types.set(apiId, { ...parsed, pluralApiId });
      this.#assertValid(this.#validateType(apiId, candidate));

      const fieldsChanged = JSON.stringify(existing.fields) !== JSON.stringify(parsed.fields);
      const [row] = await this.#db.current
        .update(this.#t.types)
        .set({
          pluralApiId,
          displayName: parsed.displayName,
          description: parsed.description ?? null,
          fields: parsed.fields as FieldDefinition[],
          options: parsed.options,
          version: existing.version + 1,
        })
        .where(eq(this.#t.types.id, existing.id))
        .returning();
      if (row === undefined) throw new NotFoundError(`Content type "${apiId}" does not exist.`);
      await this.#bumpRevision();
      if (fieldsChanged && entryCount > 0) await this.#reindexTypes([apiId]);
      await this.#events.emit('content.type.updated', { id: row.id, apiId: row.apiId });
      return toTypeDto(row);
    });
  }

  /**
   * Deletes a content type. Refuses while other types relate to it, and while it has entries
   * unless `purge` is set (entries are then deleted with it).
   */
  async deleteType(
    apiId: string,
    options: { purge?: boolean; owner?: string | null } = {},
  ): Promise<void> {
    await this.#db.transaction(async () => {
      const existing = await this.#typeRow(apiId);
      this.#assertOwner(existing, options.owner ?? null);
      const candidate = await this.#candidate();
      const referencing = [...candidate.types.values()]
        .filter(
          (type) =>
            type.apiId !== apiId &&
            type.fields.some((f) => f.type === 'relation' && f.target === apiId),
        )
        .map((type) => type.apiId);
      if (referencing.length > 0) {
        throw new ConflictError(
          `Content types ${referencing.join(', ')} have relations to "${apiId}". Remove them first.`,
        );
      }
      const documents = await this.#db.current
        .selectDistinct({ documentId: this.#t.entries.documentId })
        .from(this.#t.entries)
        .where(eq(this.#t.entries.typeId, existing.id));
      if (documents.length > 0 && options.purge !== true) {
        throw new ConflictError(
          `Content type "${apiId}" has ${documents.length} entries. Delete them first or pass purge=true.`,
        );
      }
      await this.#db.current.delete(this.#t.types).where(eq(this.#t.types.id, existing.id));
      await this.#bumpRevision();
      await this.#events.emit('content.type.deleted', { id: existing.id, apiId });
      for (const { documentId } of documents) {
        await this.#events.emit('content.entry.deleted', {
          id: documentId,
          contentType: apiId,
          locale: null,
        });
      }
    });
  }

  /**
   * Declares a content type from code (idempotent): creates it, updates it when the definition
   * changed, and refuses to touch a type owned by someone else. Used by modules such as
   * bridge-2cms to ship content types (ProductStory) alongside their code.
   */
  async ensureType(input: ContentTypeInput, owner: string): Promise<ContentTypeDto> {
    const parsed = parseInput(contentTypeInputSchema, input);
    const [existing] = await this.#db.current
      .select()
      .from(this.#t.types)
      .where(eq(this.#t.types.apiId, parsed.apiId))
      .limit(1);
    if (existing === undefined) return this.createType(input, { owner });
    if (existing.owner !== owner) {
      throw new ModuleError(
        `Content type "${parsed.apiId}" exists and is not owned by "${owner}".`,
      );
    }
    const unchanged =
      existing.displayName === parsed.displayName &&
      (existing.description ?? null) === (parsed.description ?? null) &&
      existing.pluralApiId === this.#pluralFor(parsed) &&
      JSON.stringify(existing.fields) === JSON.stringify(parsed.fields) &&
      JSON.stringify(existing.options) === JSON.stringify(parsed.options);
    return unchanged ? toTypeDto(existing) : this.updateType(parsed.apiId, input, { owner });
  }

  // ---- components -------------------------------------------------------------------------------

  async listComponents(): Promise<ComponentDto[]> {
    const rows = await this.#db.current
      .select()
      .from(this.#t.components)
      .orderBy(asc(this.#t.components.uid));
    return rows.map(toComponentDto);
  }

  async getComponent(uid: string): Promise<ComponentDto> {
    return toComponentDto(await this.#componentRow(uid));
  }

  async createComponent(input: ComponentInput): Promise<ComponentDto> {
    const parsed = parseInput(componentInputSchema, input);
    return this.#db.transaction(async () => {
      const candidate = await this.#candidate();
      if (candidate.components.has(parsed.uid))
        throw new ConflictError(`Component "${parsed.uid}" already exists.`);
      candidate.components.set(parsed.uid, parsed.fields as FieldDefinition[]);
      this.#assertValid(this.#validateComponent(parsed.uid, candidate));
      const [row] = await this.#db.current
        .insert(this.#t.components)
        .values(componentValues(parsed))
        .returning();
      if (row === undefined) throw new ModuleError('Component insert returned no row.');
      await this.#bumpRevision();
      await this.#events.emit('content.component.created', { id: row.id, uid: row.uid });
      return toComponentDto(row);
    });
  }

  async updateComponent(uid: string, input: ComponentInput): Promise<ComponentDto> {
    const parsed = parseInput(componentInputSchema, input);
    return this.#db.transaction(async () => {
      const existing = await this.#componentRow(uid);
      if (parsed.uid !== uid) throw new ConflictError('The uid of a component cannot change.');
      const candidate = await this.#candidate();
      candidate.components.set(uid, parsed.fields as FieldDefinition[]);
      // A component change can invalidate every type (and component) that embeds it.
      const issues = this.#validateComponent(uid, candidate);
      for (const apiId of candidate.types.keys())
        issues.push(...this.#validateType(apiId, candidate));
      this.#assertValid(issues);
      const [row] = await this.#db.current
        .update(this.#t.components)
        .set({
          displayName: parsed.displayName,
          description: parsed.description ?? null,
          icon: parsed.icon ?? null,
          fields: parsed.fields as FieldDefinition[],
        })
        .where(eq(this.#t.components.id, existing.id))
        .returning();
      if (row === undefined) throw new NotFoundError(`Component "${uid}" does not exist.`);
      await this.#bumpRevision();
      if (JSON.stringify(existing.fields) !== JSON.stringify(parsed.fields)) {
        await this.#reindexTypes(typesUsingComponent(uid, candidate));
      }
      await this.#events.emit('content.component.updated', { id: row.id, uid });
      return toComponentDto(row);
    });
  }

  async deleteComponent(uid: string): Promise<void> {
    await this.#db.transaction(async () => {
      const existing = await this.#componentRow(uid);
      const candidate = await this.#candidate();
      const users = [
        ...[...candidate.types.values()]
          .filter((t) => t.fields.some((f) => componentRefs(f).includes(uid)))
          .map((t) => t.apiId),
        ...[...candidate.components]
          .filter(([, fields]) => fields.some((f) => componentRefs(f).includes(uid)))
          .map(([u]) => u),
      ];
      if (users.length > 0)
        throw new ConflictError(`Component "${uid}" is used by ${users.join(', ')}.`);
      await this.#db.current
        .delete(this.#t.components)
        .where(eq(this.#t.components.id, existing.id));
      await this.#bumpRevision();
      await this.#events.emit('content.component.deleted', { id: existing.id, uid });
    });
  }

  // ---- validation -------------------------------------------------------------------------------

  #validateType(apiId: string, candidate: Candidate): ProblemIssue[] {
    const type = candidate.types.get(apiId);
    if (type === undefined) return [];
    const issues: ProblemIssue[] = [];
    if (type.kind === 'collection' && type.pluralApiId === type.apiId) {
      issues.push({
        path: 'pluralApiId',
        message: 'The plural API id must differ from the API id.',
      });
    }
    const routes = new Map<string, string>();
    for (const other of candidate.types.values()) {
      if (other.apiId === apiId) continue;
      routes.set(other.apiId, other.apiId);
      routes.set(other.pluralApiId, other.apiId);
    }
    for (const [key, value] of [
      ['apiId', type.apiId],
      ['pluralApiId', type.pluralApiId],
    ] as const) {
      const clash = routes.get(value);
      if (clash !== undefined)
        issues.push({
          path: key,
          message: `"${value}" is already used by content type "${clash}".`,
        });
    }
    issues.push(...this.#validateFields(type.fields, 'type', 'fields', candidate));
    return issues;
  }

  #validateComponent(uid: string, candidate: Candidate): ProblemIssue[] {
    const fields = candidate.components.get(uid) ?? [];
    const issues = this.#validateFields(fields, 'component', 'fields', candidate);
    const cycle = findComponentCycle(uid, candidate.components);
    if (cycle !== undefined)
      issues.push({
        path: 'fields',
        message: `Components cannot contain themselves: ${cycle.join(' -> ')}.`,
      });
    return issues;
  }

  #validateFields(
    fields: readonly FieldDefinition[],
    owner: 'type' | 'component',
    basePath: string,
    candidate: Candidate,
  ): ProblemIssue[] {
    const issues: ProblemIssue[] = [];
    const names = new Set<string>();
    const definitionContext = {
      owner,
      hasComponent: (uid: string) => candidate.components.has(uid),
      hasType: (apiId: string) => candidate.types.has(apiId),
    };
    fields.forEach((field, index) => {
      const path = `${basePath}.${index}`;
      if (names.has(field.name))
        issues.push({ path: `${path}.name`, message: `Duplicate field name "${field.name}".` });
      names.add(field.name);

      const handler = this.#registry.get(field.type);
      if (handler === undefined) {
        issues.push({ path: `${path}.type`, message: `Unknown field type "${field.type}".` });
        return;
      }
      const parsed = z
        .strictObject({ ...baseFieldShape, ...handler.options.shape })
        .safeParse(field);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          issues.push({
            path: [path, ...issue.path.map(String)].join('.'),
            message: issue.message,
          });
        }
        return;
      }
      const options = parsed.data as Record<string, unknown>;
      if (handler.topLevelOnly && owner === 'component') {
        issues.push({
          path: `${path}.type`,
          message: `"${handler.type}" fields are only allowed at the top level of a content type.`,
        });
      }
      if (options.unique === true && !handler.supportsUnique) {
        issues.push({
          path: `${path}.unique`,
          message: `"${handler.type}" fields cannot be unique.`,
        });
      }
      if (options.unique === true && owner === 'component') {
        issues.push({
          path: `${path}.unique`,
          message: 'Fields inside components cannot be unique.',
        });
      }
      const message = handler.validateDefinition?.(options, definitionContext);
      if (message !== undefined) issues.push({ path, message });
      if (options.default !== undefined && handler.mapChildren === undefined) {
        const context: CompileContext = {
          mode: 'draft',
          required: false,
          component: () => {
            throw new Error('Defaults are not supported for structural fields.');
          },
        };
        const result = handler.value(options, context).safeParse(options.default);
        if (!result.success) {
          issues.push({
            path: `${path}.default`,
            message: result.error.issues[0]?.message ?? 'Invalid default value.',
          });
        }
      }
    });
    return issues;
  }

  #assertValid(issues: ProblemIssue[]): void {
    if (issues.length > 0) throw new ValidationError('The schema definition is invalid.', issues);
  }

  // ---- internals --------------------------------------------------------------------------------

  async #candidate(): Promise<Candidate> {
    const [types, components] = await Promise.all([
      this.#db.current.select().from(this.#t.types),
      this.#db.current.select().from(this.#t.components),
    ]);
    return {
      types: new Map(
        types.map((row) => [
          row.apiId,
          { apiId: row.apiId, pluralApiId: row.pluralApiId, kind: row.kind, fields: row.fields },
        ]),
      ),
      components: new Map(components.map((row) => [row.uid, row.fields])),
    };
  }

  async #bumpRevision(): Promise<void> {
    await this.#db.current
      .update(this.#t.schemaState)
      .set({ revision: sql`${this.#t.schemaState.revision} + 1` })
      .where(eq(this.#t.schemaState.id, 1));
  }

  async #reindexTypes(apiIds: readonly string[]): Promise<void> {
    if (this.#reindex === undefined || apiIds.length === 0) return;
    const snapshot = await this.snapshot();
    for (const apiId of apiIds) {
      const type = snapshot.types.get(apiId);
      if (type === undefined) continue;
      await this.#reindex(type, snapshot);
      this.#logger.debug({ contentType: apiId }, 'reindexed entries after schema change');
    }
  }

  async #typeRow(apiId: string): Promise<ContentTypeRow> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.types)
      .where(eq(this.#t.types.apiId, apiId))
      .limit(1);
    if (row === undefined) throw new NotFoundError(`Content type "${apiId}" does not exist.`);
    return row;
  }

  async #componentRow(uid: string): Promise<ComponentRow> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.components)
      .where(eq(this.#t.components.uid, uid))
      .limit(1);
    if (row === undefined) throw new NotFoundError(`Component "${uid}" does not exist.`);
    return row;
  }

  #assertOwner(row: ContentTypeRow, owner: string | null): void {
    if (row.owner !== null && row.owner !== owner) {
      throw new ConflictError(
        `Content type "${row.apiId}" is managed by the "${row.owner}" module.`,
      );
    }
  }

  #pluralFor(parsed: ParsedContentTypeInput): string {
    if (parsed.kind === 'single') return parsed.apiId;
    if (parsed.pluralApiId === undefined) {
      throw new ValidationError('Collection types need a plural API id.', [
        { path: 'pluralApiId', message: 'Required for collection types, e.g. "articles".' },
      ]);
    }
    return parsed.pluralApiId;
  }
}

function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success)
    throw ValidationError.fromZod(result.error, 'The schema definition is invalid.');
  return result.data;
}

function componentValues(parsed: ParsedComponentInput) {
  return {
    id: newId('cmp'),
    uid: parsed.uid,
    category: parsed.uid.split('.', 1)[0] ?? parsed.uid,
    displayName: parsed.displayName,
    description: parsed.description ?? null,
    icon: parsed.icon ?? null,
    fields: parsed.fields as FieldDefinition[],
  };
}

/** Depth-first search for a path from `start` back to itself through component fields. */
function findComponentCycle(
  start: string,
  components: ReadonlyMap<string, FieldDefinition[]>,
): string[] | undefined {
  const visit = (uid: string, path: string[]): string[] | undefined => {
    for (const field of components.get(uid) ?? []) {
      for (const next of componentRefs(field)) {
        if (next === start) return [...path, next];
        if (path.includes(next)) continue;
        const found = visit(next, [...path, next]);
        if (found !== undefined) return found;
      }
    }
    return undefined;
  };
  return visit(start, [start]);
}

/** Content types that embed `uid`, directly or through other components. */
function typesUsingComponent(uid: string, candidate: Candidate): string[] {
  const containing = new Set<string>([uid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [componentUid, fields] of candidate.components) {
      if (containing.has(componentUid)) continue;
      if (fields.some((f) => componentRefs(f).some((ref) => containing.has(ref)))) {
        containing.add(componentUid);
        grew = true;
      }
    }
  }
  return [...candidate.types.values()]
    .filter((type) => type.fields.some((f) => componentRefs(f).some((ref) => containing.has(ref))))
    .map((type) => type.apiId);
}

function toTypeDto(row: ContentTypeRow): ContentTypeDto {
  return {
    id: row.id,
    apiId: row.apiId,
    pluralApiId: row.pluralApiId,
    kind: row.kind,
    displayName: row.displayName,
    description: row.description,
    options: row.options,
    fields: row.fields,
    owner: row.owner,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toComponentDto(row: ComponentRow): ComponentDto {
  return {
    id: row.id,
    uid: row.uid,
    category: row.category,
    displayName: row.displayName,
    description: row.description,
    icon: row.icon,
    fields: row.fields,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
