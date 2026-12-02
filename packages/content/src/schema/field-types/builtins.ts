import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { API_ID_PATTERN, COMPONENT_UID_PATTERN } from '../definitions.js';
import {
  hasHtmlContent,
  type RichTextNode,
  richJsonText,
  sanitizeRichHtml,
  sanitizeRichJson,
} from '../sanitize.js';
import { type AnyFieldTypeHandler, defineFieldType } from './types.js';

/** Max characters copied into the text index (keeps B-tree entries small on PostgreSQL). */
export const TEXT_INDEX_LENGTH = 512;

const ID_PATTERN = /^[a-z][a-z0-9]{1,7}_[0-9A-HJKMNP-TV-Z]{26}$/;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function bounded<T extends z.ZodArray>(
  schema: T,
  min: number | undefined,
  max: number | undefined,
  required: boolean,
): T {
  let result = schema;
  const lower = Math.max(min ?? 0, required ? 1 : 0);
  if (lower > 0) result = result.min(lower) as T;
  if (max !== undefined) result = result.max(max) as T;
  return result;
}

function uniqueStrings(message: string) {
  return (values: string[]) => new Set(values).size === values.length || message;
}

function isValidRegex(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

// ---- scalars ----------------------------------------------------------------------------------

export const textField = defineFieldType({
  type: 'text',
  label: 'Text',
  description: 'Short or long plain text; optionally an email, URL or slug.',
  options: z.object({
    minLength: z.int().min(0).optional(),
    maxLength: z.int().min(1).max(1_000_000).optional(),
    pattern: z.string().max(500).refine(isValidRegex, 'Not a valid regular expression.').optional(),
    format: z.enum(['email', 'url', 'slug']).optional(),
    multiline: z.boolean().optional(),
    unique: z.boolean().optional(),
    default: z.string().optional(),
  }),
  supportsUnique: true,
  value(options, ctx) {
    let schema =
      options.format === 'email'
        ? z.email()
        : options.format === 'url'
          ? z.url({ protocol: /^https?$/ })
          : options.format === 'slug'
            ? z.string().regex(SLUG_PATTERN, 'Use lowercase letters, digits and hyphens.')
            : z.string();
    const min = Math.max(options.minLength ?? 0, ctx.required ? 1 : 0);
    if (min > 0) schema = schema.min(min);
    schema = schema.max(options.maxLength ?? (options.multiline ? 100_000 : 2_000));
    if (options.pattern !== undefined) schema = schema.regex(new RegExp(options.pattern));
    return schema;
  },
  index: {
    kind: 'text',
    extract: (value) => (typeof value === 'string' ? value.slice(0, TEXT_INDEX_LENGTH) : null),
  },
  validateDefinition(options) {
    if (
      options.unique &&
      (options.maxLength === undefined || options.maxLength > TEXT_INDEX_LENGTH)
    ) {
      return `Unique text fields need maxLength <= ${TEXT_INDEX_LENGTH}.`;
    }
    if (
      options.minLength !== undefined &&
      options.maxLength !== undefined &&
      options.minLength > options.maxLength
    ) {
      return 'minLength cannot exceed maxLength.';
    }
    return undefined;
  },
});

const richTextNode: z.ZodType<RichTextNode> = z.lazy(() =>
  z.object({
    type: z.string().min(1).max(64),
    attrs: z.record(z.string(), z.unknown()).optional(),
    content: z.array(richTextNode).max(10_000).optional(),
    marks: z
      .array(
        z.object({
          type: z.string().min(1).max(64),
          attrs: z.record(z.string(), z.unknown()).optional(),
        }),
      )
      .max(50)
      .optional(),
    text: z.string().max(100_000).optional(),
  }),
);

export const richTextField = defineFieldType({
  type: 'richtext',
  label: 'Rich text',
  description: 'Formatted text as sanitized HTML or as a Tiptap/ProseMirror JSON document.',
  options: z.object({
    format: z.enum(['html', 'json']).default('html'),
    maxLength: z.int().min(1).max(5_000_000).optional(),
  }),
  value(options, ctx) {
    if (options.format === 'json') {
      const doc = richTextNode
        .refine(
          (node) => node.type === 'doc',
          'Rich text JSON must be a document node ({ "type": "doc" }).',
        )
        .transform(sanitizeRichJson);
      return ctx.required
        ? doc.refine((node) => richJsonText(node).trim() !== '', 'This field is required.')
        : doc;
    }
    const html = z
      .string()
      .max(options.maxLength ?? 1_000_000)
      .transform(sanitizeRichHtml);
    return ctx.required ? html.refine(hasHtmlContent, 'This field is required.') : html;
  },
});

export const numberField = defineFieldType({
  type: 'number',
  label: 'Number',
  description: 'Integer or decimal number with optional bounds.',
  options: z.object({
    integer: z.boolean().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    unique: z.boolean().optional(),
    default: z.number().optional(),
  }),
  supportsUnique: true,
  value(options) {
    let schema = options.integer ? z.int() : z.number();
    if (options.min !== undefined) schema = schema.min(options.min);
    if (options.max !== undefined) schema = schema.max(options.max);
    return schema;
  },
  index: { kind: 'number', extract: (value) => (typeof value === 'number' ? value : null) },
  validateDefinition(options) {
    return options.min !== undefined && options.max !== undefined && options.min > options.max
      ? 'min cannot exceed max.'
      : undefined;
  },
});

export const booleanField = defineFieldType({
  type: 'boolean',
  label: 'Boolean',
  description: 'True or false.',
  options: z.object({ default: z.boolean().optional() }),
  value: () => z.boolean(),
  index: { kind: 'bool', extract: (value) => (typeof value === 'boolean' ? value : null) },
});

export const dateField = defineFieldType({
  type: 'date',
  label: 'Date',
  description: 'A calendar date (YYYY-MM-DD) or a date-time (ISO 8601, normalized to UTC).',
  options: z.object({
    mode: z.enum(['date', 'datetime']).default('datetime'),
    default: z.string().optional(),
  }),
  value(options) {
    return options.mode === 'date'
      ? z.iso.date()
      : z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
  },
  index: {
    kind: 'date',
    extract(value, options) {
      if (typeof value !== 'string') return null;
      const date = new Date(options.mode === 'date' ? `${value}T00:00:00.000Z` : value);
      return Number.isNaN(date.getTime()) ? null : date;
    },
  },
});

export const enumerationField = defineFieldType({
  type: 'enumeration',
  label: 'Enumeration',
  description: 'One value from a fixed list.',
  options: z.object({
    values: z
      .array(z.string().min(1).max(100))
      .min(1)
      .max(500)
      .refine(uniqueStrings('Values must be unique.')),
    default: z.string().optional(),
  }),
  value: (options) => z.enum(options.values as [string, ...string[]]),
  index: { kind: 'text', extract: (value) => (typeof value === 'string' ? value : null) },
});

export const jsonField = defineFieldType({
  type: 'json',
  label: 'JSON',
  description: 'Any JSON value, stored as-is.',
  options: z.object({ maxBytes: z.int().min(1).max(5_000_000).optional() }),
  value(options) {
    const limit = options.maxBytes ?? 1_000_000;
    return z
      .json()
      .refine(
        (value) => JSON.stringify(value).length <= limit,
        `JSON values are limited to ${limit} bytes.`,
      );
  },
});

// ---- references -------------------------------------------------------------------------------

function referenceValue(
  prefix: string,
  multiple: boolean | undefined,
  required: boolean,
  max = 100,
) {
  const id = z
    .string()
    .regex(ID_PATTERN, 'Not a valid id.')
    .refine((v) => v.startsWith(`${prefix}_`), {
      message: `Expected a "${prefix}_" id.`,
    });
  return multiple
    ? bounded(z.array(id), undefined, max, required).refine(uniqueStrings('Ids must be unique.'))
    : id;
}

function extractIds(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  return [];
}

function removeIds(value: unknown, ids: ReadonlySet<string>): unknown {
  if (typeof value === 'string') return ids.has(value) ? null : value;
  if (Array.isArray(value))
    return value.filter((item) => !(typeof item === 'string' && ids.has(item)));
  return value;
}

/** MIME prefixes accepted by `allowedTypes` entries. */
const MEDIA_KINDS = {
  image: ['image/'],
  video: ['video/'],
  audio: ['audio/'],
  document: ['application/', 'text/'],
} as const;

export const mediaField = defineFieldType({
  type: 'media',
  label: 'Media',
  description: 'One or more files from the media library.',
  options: z.object({
    multiple: z.boolean().optional(),
    allowedTypes: z
      .array(z.enum(['image', 'video', 'audio', 'document']))
      .min(1)
      .optional(),
  }),
  value: (options, ctx) => referenceValue('med', options.multiple, ctx.required),
  references: {
    kind: 'media',
    deletedEvent: 'media.deleted',
    extract: extractIds,
    remove: removeIds,
    async validate(ids, options, ctx) {
      const { media } = ctx.core;
      const rows = await ctx.db.current
        .select({ id: media.id, mimeType: media.mimeType })
        .from(media)
        .where(inArray(media.id, [...ids]));
      const prefixes = options.allowedTypes?.flatMap((kind) => MEDIA_KINDS[kind]);
      const valid = new Set(
        rows
          .filter(
            (row) =>
              prefixes === undefined || prefixes.some((prefix) => row.mimeType.startsWith(prefix)),
          )
          .map((row) => row.id),
      );
      return new Set(ids.filter((id) => !valid.has(id)));
    },
  },
});

export const relationField = defineFieldType({
  type: 'relation',
  label: 'Relation',
  description: 'A link to one or more entries of another (or the same) content type.',
  options: z.object({
    target: z.string().regex(API_ID_PATTERN, 'Target must be a content type API id.'),
    multiple: z.boolean().optional(),
  }),
  value: (options, ctx) => referenceValue('doc', options.multiple, ctx.required),
  references: {
    kind: 'entry',
    deletedEvent: 'content.entry.deleted',
    extract: extractIds,
    remove: removeIds,
    async validate(ids, options, ctx) {
      const typeId = ctx.typeId(options.target);
      if (typeId === undefined) return new Set(ids);
      const { entries } = ctx.content;
      const rows = await ctx.db.current
        .selectDistinct({ documentId: entries.documentId })
        .from(entries)
        .where(and(eq(entries.typeId, typeId), inArray(entries.documentId, [...ids])));
      const found = new Set(rows.map((row) => row.documentId));
      return new Set(ids.filter((id) => !found.has(id)));
    },
  },
  validateDefinition(options, ctx) {
    return ctx.hasType(options.target)
      ? undefined
      : `Content type "${options.target}" does not exist.`;
  },
});

// ---- structure --------------------------------------------------------------------------------

export const componentField = defineFieldType({
  type: 'component',
  label: 'Component',
  description: 'A reusable group of fields, single or repeatable.',
  options: z.object({
    component: z.string().regex(COMPONENT_UID_PATTERN, 'Use a component uid such as "shared.seo".'),
    repeatable: z.boolean().optional(),
    min: z.int().min(0).optional(),
    max: z.int().min(1).max(500).optional(),
  }),
  value(options, ctx) {
    const item = ctx.component(options.component);
    return options.repeatable
      ? bounded(z.array(item), options.min, options.max ?? 100, ctx.required)
      : item;
  },
  mapChildren(value, options, mapper) {
    if (options.repeatable) {
      return Array.isArray(value)
        ? value.map((item, index) =>
            isRecord(item) ? mapper(item, options.component, String(index)) : item,
          )
        : value;
    }
    return isRecord(value) ? mapper(value, options.component, null) : value;
  },
  validateDefinition(options, ctx) {
    return ctx.hasComponent(options.component)
      ? undefined
      : `Component "${options.component}" does not exist.`;
  },
});

export const dynamicZoneField = defineFieldType({
  type: 'dynamiczone',
  label: 'Dynamic zone',
  description:
    'An ordered list of blocks, each one of several allowed components (a page builder).',
  options: z.object({
    components: z
      .array(z.string().regex(COMPONENT_UID_PATTERN))
      .min(1)
      .max(50)
      .refine(uniqueStrings('Components must be unique.')),
    min: z.int().min(0).optional(),
    max: z.int().min(1).max(500).optional(),
  }),
  topLevelOnly: true,
  value(options, ctx) {
    const members = options.components.map((uid) =>
      ctx.component(uid).extend({ __component: z.literal(uid) }),
    );
    const block = z.discriminatedUnion(
      '__component',
      members as [(typeof members)[number], ...(typeof members)[number][]],
    );
    return bounded(z.array(block), options.min, options.max ?? 200, ctx.required);
  },
  mapChildren(value, _options, mapper) {
    if (!Array.isArray(value)) return value;
    return value.map((item, index) =>
      isRecord(item) && typeof item.__component === 'string'
        ? mapper(item, item.__component, String(index))
        : item,
    );
  },
  validateDefinition(options, ctx) {
    const missing = options.components.filter((uid) => !ctx.hasComponent(uid));
    if (missing.length > 0) return `Unknown component(s): ${missing.join(', ')}.`;
    return ctx.owner === 'type'
      ? undefined
      : 'Dynamic zones are only allowed at the top level of a content type.';
  },
});

export const BUILTIN_FIELD_TYPES: readonly AnyFieldTypeHandler[] = [
  textField,
  richTextField,
  numberField,
  booleanField,
  dateField,
  enumerationField,
  jsonField,
  mediaField,
  relationField,
  componentField,
  dynamicZoneField,
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
