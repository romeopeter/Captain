import type { CoreTables, DatabaseManager } from '@cpt/core';
import type { z } from 'zod';
import type { ContentTables } from '../../db/schema.js';

/** Typed column of `content_entry_values` a field is indexed into (for filtering and sorting). */
export type IndexKind = 'text' | 'number' | 'date' | 'bool';
export type IndexValue = string | number | Date | boolean;

export type ValidationMode = 'draft' | 'publish';

export interface CompileContext {
  /** Drafts may be incomplete; `required` is only enforced in publish mode. */
  readonly mode: ValidationMode;
  /** Whether this field must hold a non-empty value in the current mode. */
  readonly required: boolean;
  /** Object schema of a component (used by structural field types). */
  component(uid: string): z.ZodObject;
}

export interface DefinitionContext {
  hasComponent(uid: string): boolean;
  hasType(apiId: string): boolean;
  /** Whether the field belongs to a content type (top level) or to a component. */
  readonly owner: 'type' | 'component';
}

export interface ReferenceValidationContext {
  readonly db: DatabaseManager;
  readonly core: CoreTables;
  readonly content: ContentTables;
  /** Resolves a content type's internal id from its API id. */
  typeId(apiId: string): string | undefined;
}

/**
 * Declares that a field's value points at other entities (entries, media, products, ...).
 * The engine indexes these ids, validates them on write, populates them on read, and removes them
 * when `deletedEvent` reports that a target was deleted.
 */
export interface ReferenceSpec<TOptions> {
  /** `entry`, `media`, or a custom kind such as `product`. */
  readonly kind: string;
  /** Event whose payload `id` identifies a deleted target (e.g. `media.deleted`). */
  readonly deletedEvent?: string;
  extract(value: unknown): string[];
  /** Returns the value without the given ids (`null` when nothing remains of a single reference). */
  remove(value: unknown, ids: ReadonlySet<string>): unknown;
  /** Returns the ids that are invalid (missing, wrong type...). */
  validate?(
    ids: readonly string[],
    options: TOptions,
    ctx: ReferenceValidationContext,
  ): Promise<ReadonlySet<string>>;
}

/** Maps nested component objects; `key` is the array index for lists, null for a single object. */
export type ChildMapper = (
  child: Record<string, unknown>,
  componentUid: string,
  key: string | null,
) => Record<string, unknown>;

/**
 * A field type: the unit of extension of the content engine. Built-in types and plugin types
 * (e.g. Phase 4's product picker) implement the same interface.
 */
export interface FieldTypeHandler<TOptions = Record<string, unknown>> {
  /** Identifier used in field definitions: `text`, `relation`, `product-picker`. */
  readonly type: string;
  readonly label: string;
  readonly description: string;
  /** Type-specific options of a field definition (an object schema). */
  readonly options: z.ZodObject;
  /** Validator for a present (non-null) value. */
  value(options: TOptions, ctx: CompileContext): z.ZodType;
  /** Makes the field filterable and sortable. Only applies to top-level fields. */
  readonly index?: {
    readonly kind: IndexKind;
    extract(value: unknown, options: TOptions): IndexValue | null;
  };
  readonly references?: ReferenceSpec<TOptions>;
  /** Structural types (components, dynamic zones) expose their nested objects to the engine. */
  mapChildren?(value: unknown, options: TOptions, mapper: ChildMapper): unknown;
  /** Cross-checks a definition against the rest of the schema; returns an error message. */
  validateDefinition?(options: TOptions, ctx: DefinitionContext): string | undefined;
  /** Allowed only at the top level of a content type. */
  readonly topLevelOnly?: boolean;
  /** Supports `unique: true` (requires `index`). */
  readonly supportsUnique?: boolean;
}

// biome-ignore lint/suspicious/noExplicitAny: handlers are stored heterogeneously; options are validated at runtime.
export type AnyFieldTypeHandler = FieldTypeHandler<any>;

/** Declares a field type with options inferred from its option schema. */
export function defineFieldType<S extends z.ZodObject>(
  handler: Omit<FieldTypeHandler<z.output<S>>, 'options'> & { options: S },
): FieldTypeHandler<z.output<S>> {
  return Object.freeze(handler);
}
