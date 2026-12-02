import { type DatabaseManager, type ProblemIssue, ValidationError } from '@cpt/core';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  not,
  or,
  type SQL,
  type SQLWrapper,
  sql,
} from 'drizzle-orm';
import type { ContentTables } from '../db/schema.js';
import type { CompiledType } from '../schema/compiler.js';
import type { IndexKind } from '../schema/field-types/types.js';

export type FilterOperator =
  | 'eq'
  | 'ne'
  | 'lt'
  | 'lte'
  | 'gt'
  | 'gte'
  | 'in'
  | 'contains'
  | 'startsWith'
  | 'null'
  | 'notNull';

type Scalar = string | number | boolean | Date;

export type FilterSpec =
  | { target: 'id'; field: 'id'; operator: FilterOperator; values: string[] }
  | { target: 'system'; field: SystemDateField; operator: FilterOperator; values: Date[] }
  | { target: 'value'; field: string; kind: IndexKind; operator: FilterOperator; values: Scalar[] }
  | { target: 'reference'; field: string; operator: FilterOperator; values: string[] };

export type SortSpec =
  | { target: 'system'; field: SystemDateField; direction: 'asc' | 'desc' }
  | { target: 'value'; field: string; kind: IndexKind; direction: 'asc' | 'desc' };

/** `all` or the top-level fields whose references should be expanded. */
export type PopulateSpec = { all: true } | { all: false; fields: ReadonlySet<string> };

type SystemDateField = 'createdAt' | 'updatedAt' | 'publishedAt';
const SYSTEM_DATE_FIELDS: ReadonlySet<string> = new Set(['createdAt', 'updatedAt', 'publishedAt']);

const OPERATORS: Record<IndexKind | 'reference' | 'id', readonly FilterOperator[]> = {
  text: ['eq', 'ne', 'in', 'contains', 'startsWith', 'null', 'notNull'],
  number: ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'in', 'null', 'notNull'],
  date: ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'null', 'notNull'],
  bool: ['eq', 'ne', 'null', 'notNull'],
  reference: ['eq', 'in', 'null', 'notNull'],
  id: ['eq', 'in'],
};

const FILTER_KEY = /^filter\[([A-Za-z][A-Za-z0-9_]*)\](?:\[([A-Za-z]+)\])?$/;
const MAX_IN_VALUES = 100;

/**
 * Parses `filter[field][op]=value` query parameters (`filter[field]=value` means `eq`).
 * Only indexed scalar fields, top-level reference fields, `id` and the system dates are
 * filterable; private fields are filterable only by authorized callers (no probing).
 */
export function parseFilters(
  query: Record<string, string>,
  type: CompiledType,
  options: { authorized: boolean },
): FilterSpec[] {
  const filters: FilterSpec[] = [];
  const issues: ProblemIssue[] = [];
  for (const [key, raw] of Object.entries(query)) {
    const match = FILTER_KEY.exec(key);
    if (match === null) {
      if (key.startsWith('filter'))
        issues.push({ path: key, message: 'Use filter[field] or filter[field][operator].' });
      continue;
    }
    const field = match[1] as string;
    const operator = (match[2] ?? 'eq') as FilterOperator;
    const path = `filter.${field}`;

    let target: IndexKind | 'reference' | 'id';
    if (field === 'id') target = 'id';
    else if (SYSTEM_DATE_FIELDS.has(field)) target = 'date';
    else {
      const indexed = type.indexed.get(field);
      const reference = type.referenceFields.get(field);
      const compiled = indexed ?? reference;
      if (compiled === undefined || (compiled.private && !options.authorized)) {
        issues.push({ path, message: `Field "${field}" is not filterable.` });
        continue;
      }
      target = indexed?.handler?.index?.kind ?? 'reference';
    }
    if (!OPERATORS[target].includes(operator)) {
      issues.push({
        path,
        message: `Operator "${operator}" is not supported here. Use: ${OPERATORS[target].join(', ')}.`,
      });
      continue;
    }

    const rawValues =
      operator === 'null' || operator === 'notNull'
        ? []
        : operator === 'in'
          ? raw.split(',').slice(0, MAX_IN_VALUES + 1)
          : [raw];
    if (rawValues.length > MAX_IN_VALUES) {
      issues.push({ path, message: `At most ${MAX_IN_VALUES} values are allowed.` });
      continue;
    }
    const values: Scalar[] = [];
    let valid = true;
    for (const value of rawValues) {
      const coerced = coerce(value, target);
      if (coerced === undefined) {
        issues.push({
          path,
          message: `"${value}" is not a valid ${target === 'bool' ? 'boolean' : target} value.`,
        });
        valid = false;
        break;
      }
      values.push(coerced);
    }
    if (!valid) continue;

    if (target === 'id')
      filters.push({ target: 'id', field: 'id', operator, values: values as string[] });
    else if (SYSTEM_DATE_FIELDS.has(field)) {
      filters.push({
        target: 'system',
        field: field as SystemDateField,
        operator,
        values: values as Date[],
      });
    } else if (target === 'reference') {
      filters.push({ target: 'reference', field, operator, values: values as string[] });
    } else filters.push({ target: 'value', field, kind: target, operator, values });
  }
  if (issues.length > 0) throw new ValidationError('Invalid filters.', issues);
  return filters;
}

function coerce(value: string, kind: IndexKind | 'reference' | 'id'): Scalar | undefined {
  switch (kind) {
    case 'number': {
      const number = Number(value);
      return value.trim() === '' || !Number.isFinite(number) ? undefined : number;
    }
    case 'date': {
      const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00.000Z` : value);
      return Number.isNaN(date.getTime()) ? undefined : date;
    }
    case 'bool':
      return value === 'true' ? true : value === 'false' ? false : undefined;
    default:
      return value;
  }
}

/** Parses `sort=title:asc,createdAt:desc` (at most 3 keys; default `createdAt:desc`). */
export function parseSort(
  raw: string | undefined,
  type: CompiledType,
  options: { authorized: boolean },
): SortSpec[] {
  if (raw === undefined || raw.trim() === '')
    return [{ target: 'system', field: 'createdAt', direction: 'desc' }];
  const issues: ProblemIssue[] = [];
  const specs: SortSpec[] = [];
  for (const part of raw.split(',').slice(0, 3)) {
    const [field = '', direction = 'asc'] = part.trim().split(':');
    if (direction !== 'asc' && direction !== 'desc') {
      issues.push({
        path: 'sort',
        message: `Sort direction must be "asc" or "desc", got "${direction}".`,
      });
      continue;
    }
    if (SYSTEM_DATE_FIELDS.has(field)) {
      specs.push({ target: 'system', field: field as SystemDateField, direction });
      continue;
    }
    const indexed = type.indexed.get(field);
    const kind = indexed?.handler?.index?.kind;
    if (indexed === undefined || kind === undefined || (indexed.private && !options.authorized)) {
      issues.push({ path: 'sort', message: `Cannot sort by "${field}".` });
      continue;
    }
    specs.push({ target: 'value', field, kind, direction });
  }
  if (issues.length > 0) throw new ValidationError('Invalid sort.', issues);
  return specs;
}

/** Parses `populate=*` or `populate=author,cover`. */
export function parsePopulate(raw: string | undefined, type: CompiledType): PopulateSpec {
  if (raw === undefined || raw.trim() === '') return { all: false, fields: new Set() };
  if (raw.trim() === '*') return { all: true };
  const fields = raw
    .split(',')
    .map((field) => field.trim())
    .filter((field) => field !== '');
  const unknown = fields.filter((field) => {
    const compiled = type.byName.get(field);
    return (
      compiled?.handler === undefined ||
      (compiled.handler.references === undefined && compiled.handler.mapChildren === undefined)
    );
  });
  if (unknown.length > 0) {
    throw new ValidationError(
      'Invalid populate.',
      unknown.map((field) => ({ path: 'populate', message: `Cannot populate "${field}".` })),
    );
  }
  return { all: false, fields: new Set(fields) };
}

/** Compiles filters, search and sort into SQL against the entry and index tables. */
export class EntryQueryBuilder {
  readonly #db: DatabaseManager;
  readonly #t: ContentTables;

  constructor(db: DatabaseManager, tables: ContentTables) {
    this.#db = db;
    this.#t = tables;
  }

  filter(spec: FilterSpec): SQL {
    const { entries } = this.#t;
    switch (spec.target) {
      case 'id':
        return spec.operator === 'in'
          ? inArray(entries.documentId, spec.values)
          : eq(entries.documentId, spec.values[0] as string);
      case 'system':
        return compare(entries[spec.field], spec.operator, spec.values) ?? sql`1 = 1`;
      case 'reference':
        return this.#referenceFilter(spec);
      case 'value':
        return this.#valueFilter(spec);
    }
  }

  /** Full-text-ish search: case-insensitive substring across the type's indexed text fields. */
  search(term: string, fields: readonly string[]): SQL | undefined {
    if (fields.length === 0) return undefined;
    const { values, entries } = this.#t;
    return exists(
      this.#db.current
        .select({ one: sql`1` })
        .from(values)
        .where(
          and(
            eq(values.entryId, entries.id),
            inArray(values.field, [...fields]),
            this.#db.ilike(values.valueText, term),
          ),
        ),
    );
  }

  /** ORDER BY expressions. NULLs always sort last, identically on SQLite and PostgreSQL. */
  orderBy(specs: readonly SortSpec[]): SQL[] {
    const { entries, values } = this.#t;
    const expressions: SQL[] = [];
    for (const spec of specs) {
      const expression: SQL =
        spec.target === 'system'
          ? sql`${entries[spec.field]}`
          : sql`(${this.#db.current
              .select({ value: valueColumn(values, spec.kind) })
              .from(values)
              .where(and(eq(values.entryId, entries.id), eq(values.field, spec.field)))
              .limit(1)})`;
      expressions.push(sql`CASE WHEN ${expression} IS NULL THEN 1 ELSE 0 END`);
      expressions.push(spec.direction === 'asc' ? asc(expression) : desc(expression));
    }
    expressions.push(asc(entries.documentId));
    return expressions;
  }

  #valueFilter(spec: Extract<FilterSpec, { target: 'value' }>): SQL {
    const { values, entries } = this.#t;
    const column: SQLWrapper = valueColumn(values, spec.kind);
    const probe = (condition?: SQL) =>
      exists(
        this.#db.current
          .select({ one: sql`1` })
          .from(values)
          .where(and(eq(values.entryId, entries.id), eq(values.field, spec.field), condition)),
      );
    const [first] = spec.values;
    switch (spec.operator) {
      case 'null':
        return not(probe());
      case 'notNull':
        return probe();
      case 'ne':
        return not(probe(eq(column, first)));
      case 'contains':
        return probe(this.#db.ilike(column, String(first)));
      case 'startsWith':
        return probe(this.#db.ilike(column, String(first), 'prefix'));
      default:
        return probe(compare(column, spec.operator, spec.values));
    }
  }

  #referenceFilter(spec: Extract<FilterSpec, { target: 'reference' }>): SQL {
    const { references, entries } = this.#t;
    const probe = (condition?: SQL) =>
      exists(
        this.#db.current
          .select({ one: sql`1` })
          .from(references)
          .where(
            and(eq(references.entryId, entries.id), eq(references.field, spec.field), condition),
          ),
      );
    switch (spec.operator) {
      case 'null':
        return not(probe());
      case 'notNull':
        return probe();
      case 'in':
        return probe(inArray(references.targetId, spec.values));
      default:
        return probe(eq(references.targetId, spec.values[0] as string));
    }
  }
}

function valueColumn(values: ContentTables['values'], kind: IndexKind) {
  switch (kind) {
    case 'text':
      return values.valueText;
    case 'number':
      return values.valueNumber;
    case 'date':
      return values.valueDate;
    case 'bool':
      return values.valueBool;
  }
}

function compare(
  column: SQLWrapper,
  operator: FilterOperator,
  values: readonly unknown[],
): SQL | undefined {
  const [first] = values;
  switch (operator) {
    case 'eq':
      return eq(column, first);
    case 'ne':
      return or(ne(column, first), isNull(column));
    case 'lt':
      return lt(column, first);
    case 'lte':
      return lte(column, first);
    case 'gt':
      return gt(column, first);
    case 'gte':
      return gte(column, first);
    case 'in':
      return inArray(column, [...values]);
    case 'null':
      return isNull(column);
    case 'notNull':
      return isNotNull(column);
    default:
      return undefined;
  }
}
