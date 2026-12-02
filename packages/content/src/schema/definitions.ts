import { z } from 'zod';

/** API ids name content types in URLs: `article` / `articles`, `home-page`. */
export const API_ID_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
/** Field names are JSON keys: `title`, `heroImage`, `seo_title`. */
export const FIELD_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]*$/;
/** Component uids are `<category>.<name>`: `blocks.hero`, `shared.seo`. */
export const COMPONENT_UID_PATTERN = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

/** Keys the API puts next to field values; fields cannot use them. */
export const RESERVED_FIELD_NAMES: ReadonlySet<string> = new Set([
  'id',
  'documentId',
  'locale',
  'status',
  'publicationState',
  'publishedAt',
  'createdAt',
  'updatedAt',
  'createdBy',
  'updatedBy',
]);

/**
 * A field in a content type or component. Common keys are listed; type-specific options
 * (`maxLength`, `target`, `components`, ...) are validated by the field type's own schema.
 */
export interface FieldDefinition {
  name: string;
  type: string;
  label?: string;
  description?: string;
  /** Enforced when publishing (and on every write for types without draft & publish). */
  required?: boolean;
  /** Hidden from unauthenticated API responses. */
  private?: boolean;
  [option: string]: unknown;
}

export interface ContentTypeOptions {
  /** Edits go to a draft; readers see the published version until it is published again. */
  draftAndPublish: boolean;
  /** One version per configured locale. */
  localized: boolean;
  /** Published entries are readable without authentication. */
  public: boolean;
}

export const baseFieldShape = {
  name: z
    .string()
    .regex(
      FIELD_NAME_PATTERN,
      'Field names start with a letter and contain letters, digits or "_".',
    )
    .max(64)
    .refine((name) => !RESERVED_FIELD_NAMES.has(name) && !name.startsWith('__'), {
      message: 'This field name is reserved.',
    }),
  type: z.string().min(1),
  label: z.string().trim().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
  required: z.boolean().optional(),
  private: z.boolean().optional(),
};

/** First-pass shape check; type-specific options are validated by the compiler. */
export const fieldInputSchema = z.looseObject(baseFieldShape);

/**
 * Read-only keys of the API representation. Accepted and ignored on input, so a definition fetched
 * with GET can be edited and sent back with PUT unchanged, while typos are still rejected.
 */
const readOnlyKeys = {
  id: z.unknown().optional(),
  owner: z.unknown().optional(),
  version: z.unknown().optional(),
  category: z.unknown().optional(),
  createdAt: z.unknown().optional(),
  updatedAt: z.unknown().optional(),
};

export const contentTypeInputSchema = z.strictObject({
  ...readOnlyKeys,
  apiId: z.string().regex(API_ID_PATTERN, 'Use lowercase kebab-case, e.g. "article".').max(60),
  pluralApiId: z
    .string()
    .regex(API_ID_PATTERN, 'Use lowercase kebab-case, e.g. "articles".')
    .max(60)
    .optional(),
  kind: z.enum(['collection', 'single']).default('collection'),
  displayName: z.string().trim().min(1).max(100),
  description: z.string().max(500).nullable().optional(),
  options: z
    .strictObject({
      draftAndPublish: z.boolean().default(true),
      localized: z.boolean().default(false),
      public: z.boolean().default(true),
    })
    .prefault({}),
  fields: z.array(fieldInputSchema).max(200),
});

export const componentInputSchema = z.strictObject({
  ...readOnlyKeys,
  uid: z
    .string()
    .regex(COMPONENT_UID_PATTERN, 'Use "<category>.<name>", e.g. "blocks.hero".')
    .max(100),
  displayName: z.string().trim().min(1).max(100),
  description: z.string().max(500).nullable().optional(),
  icon: z.string().max(64).nullable().optional(),
  fields: z.array(fieldInputSchema).max(100),
});

export type ContentTypeInput = z.input<typeof contentTypeInputSchema>;
export type ParsedContentTypeInput = z.output<typeof contentTypeInputSchema>;
export type ComponentInput = z.input<typeof componentInputSchema>;
export type ParsedComponentInput = z.output<typeof componentInputSchema>;
