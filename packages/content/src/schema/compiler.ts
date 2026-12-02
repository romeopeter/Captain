import { z } from 'zod';
import type { ComponentRow, ContentKind, ContentTypeRow } from '../db/schema.js';
import { baseFieldShape, type ContentTypeOptions, type FieldDefinition } from './definitions.js';
import type { FieldTypeRegistry } from './field-types/registry.js';
import type { AnyFieldTypeHandler, CompileContext, ValidationMode } from './field-types/types.js';

/** Ids of blocks inside repeatable components and dynamic zones (stable keys for reordering). */
export const BLOCK_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export interface CompiledField {
  readonly name: string;
  readonly definition: FieldDefinition;
  /** The parsed definition: common keys plus the type's options. */
  readonly options: Record<string, unknown>;
  /**
   * Undefined when the field's type is not registered (for example its plugin was disabled) or
   * its stored options no longer parse. Such fields are *unavailable*: hidden from the API and
   * never validated, but their stored values are preserved untouched.
   */
  readonly handler: AnyFieldTypeHandler | undefined;
  readonly required: boolean;
  readonly private: boolean;
  readonly unique: boolean;
}

export interface CompiledFieldSet {
  readonly fields: readonly CompiledField[];
  readonly byName: ReadonlyMap<string, CompiledField>;
}

export interface CompiledComponent extends CompiledFieldSet {
  readonly id: string;
  readonly uid: string;
  readonly category: string;
  readonly displayName: string;
}

export interface CompiledType extends CompiledFieldSet {
  readonly id: string;
  readonly apiId: string;
  readonly pluralApiId: string;
  readonly kind: ContentKind;
  readonly displayName: string;
  readonly options: ContentTypeOptions;
  readonly owner: string | null;
  readonly version: number;
  /** Top-level fields copied into the value index (filterable and sortable). */
  readonly indexed: ReadonlyMap<string, CompiledField>;
  /** Top-level fields holding references (filterable by id). */
  readonly referenceFields: ReadonlyMap<string, CompiledField>;
  validator(mode: ValidationMode): z.ZodObject;
  /** JSON Schema of the writable data, for SDKs and form generators. */
  jsonSchema(): unknown;
}

/** Compiles stored field definitions leniently: problems make a field unavailable, never fatal. */
export function compileFieldSet(
  definitions: readonly FieldDefinition[],
  registry: FieldTypeRegistry,
): CompiledFieldSet {
  const fields = definitions.map((definition): CompiledField => {
    const handler = registry.get(definition.type);
    const parsed =
      handler === undefined
        ? undefined
        : z.object({ ...baseFieldShape, ...handler.options.shape }).safeParse(definition);
    const options = parsed?.success ? (parsed.data as Record<string, unknown>) : { ...definition };
    return {
      name: definition.name,
      definition,
      options,
      handler: parsed?.success ? handler : undefined,
      required: options.required === true,
      private: options.private === true,
      unique: options.unique === true && handler?.supportsUnique === true,
    };
  });
  return { fields, byName: new Map(fields.map((field) => [field.name, field])) };
}

/**
 * Builds Zod validators for field sets. Component object schemas are memoized per mode, so a
 * component used by many fields is compiled once.
 */
export class ValidatorFactory {
  readonly #components: ReadonlyMap<string, CompiledComponent>;
  readonly #memo = new Map<string, z.ZodObject>();
  readonly #building = new Set<string>();

  constructor(components: ReadonlyMap<string, CompiledComponent>) {
    this.#components = components;
  }

  object(set: CompiledFieldSet, mode: ValidationMode, extra: z.ZodRawShape = {}): z.ZodObject {
    const shape: Record<string, z.ZodType> = {};
    for (const field of set.fields) {
      if (field.handler === undefined) continue;
      const required = field.required && mode === 'publish';
      const ctx: CompileContext = { mode, required, component: (uid) => this.component(uid, mode) };
      const schema = field.handler.value(field.options, ctx);
      shape[field.name] = required ? schema : schema.nullable().optional();
    }
    return z.strictObject({ ...shape, ...extra });
  }

  component(uid: string, mode: ValidationMode): z.ZodObject {
    const key = `${mode}:${uid}`;
    const cached = this.#memo.get(key);
    if (cached !== undefined) return cached;
    if (this.#building.has(key)) throw new Error(`Component "${uid}" contains itself.`);
    const component = this.#components.get(uid);
    if (component === undefined) throw new Error(`Component "${uid}" does not exist.`);
    this.#building.add(key);
    try {
      const schema = this.object(component, mode, {
        __id: z.string().regex(BLOCK_ID_PATTERN).optional(),
      });
      this.#memo.set(key, schema);
      return schema;
    } finally {
      this.#building.delete(key);
    }
  }
}

/**
 * An immutable, compiled view of every content type and component at one schema revision.
 * Validators are compiled lazily and memoized for the snapshot's lifetime.
 */
export class SchemaSnapshot {
  readonly revision: number;
  readonly components: ReadonlyMap<string, CompiledComponent>;
  readonly types: ReadonlyMap<string, CompiledType>;
  readonly #byId: ReadonlyMap<string, CompiledType>;
  readonly #byRoute: ReadonlyMap<string, CompiledType>;

  constructor(
    revision: number,
    typeRows: readonly ContentTypeRow[],
    componentRows: readonly ComponentRow[],
    registry: FieldTypeRegistry,
  ) {
    this.revision = revision;
    const components = new Map<string, CompiledComponent>();
    for (const row of componentRows) {
      components.set(row.uid, {
        id: row.id,
        uid: row.uid,
        category: row.category,
        displayName: row.displayName,
        ...compileFieldSet(row.fields, registry),
      });
    }
    this.components = components;
    const factory = new ValidatorFactory(components);

    const types = new Map<string, CompiledType>();
    for (const row of typeRows) types.set(row.apiId, compileType(row, registry, factory));
    this.types = types;
    this.#byId = new Map([...types.values()].map((type) => [type.id, type]));
    this.#byRoute = new Map(
      [...types.values()].map((type) => [
        type.kind === 'single' ? type.apiId : type.pluralApiId,
        type,
      ]),
    );
  }

  byId(id: string): CompiledType | undefined {
    return this.#byId.get(id);
  }

  /** Resolves `/api/content/{segment}`: a collection's plural API id or a single type's API id. */
  byRoute(segment: string): CompiledType | undefined {
    return this.#byRoute.get(segment);
  }
}

function compileType(
  row: ContentTypeRow,
  registry: FieldTypeRegistry,
  factory: ValidatorFactory,
): CompiledType {
  const set = compileFieldSet(row.fields, registry);
  const validators = new Map<ValidationMode, z.ZodObject>();
  const validator = (mode: ValidationMode): z.ZodObject => {
    let schema = validators.get(mode);
    if (schema === undefined) {
      schema = factory.object(set, mode);
      validators.set(mode, schema);
    }
    return schema;
  };
  return {
    ...set,
    id: row.id,
    apiId: row.apiId,
    pluralApiId: row.pluralApiId,
    kind: row.kind,
    displayName: row.displayName,
    options: row.options,
    owner: row.owner,
    version: row.version,
    indexed: new Map(
      set.fields.filter((f) => f.handler?.index !== undefined).map((f) => [f.name, f]),
    ),
    referenceFields: new Map(
      set.fields.filter((f) => f.handler?.references !== undefined).map((f) => [f.name, f]),
    ),
    validator,
    jsonSchema: () => z.toJSONSchema(validator('publish'), { io: 'input', unrepresentable: 'any' }),
  };
}

/** Component uids a field definition points at (component and dynamic zone fields). */
export function componentRefs(definition: FieldDefinition): string[] {
  const refs: string[] = [];
  if (typeof definition.component === 'string') refs.push(definition.component);
  if (Array.isArray(definition.components)) {
    for (const uid of definition.components) if (typeof uid === 'string') refs.push(uid);
  }
  return refs;
}

/** Error customizer passed to every entry parse: friendlier "required" messages. */
export function entryErrorMap(issue: { code?: string; input?: unknown }): string | undefined {
  if (issue.code === 'invalid_type' && (issue.input === undefined || issue.input === null)) {
    return 'This field is required.';
  }
  return undefined;
}
