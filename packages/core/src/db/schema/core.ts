import { type ColumnKit, defineSchema, timestamps } from '../kit.js';

/** A derived rendition of an uploaded image (resized and/or re-encoded). */
export interface MediaVariant {
  /** e.g. `w768.webp` or `original.webp`. */
  name: string;
  key: string;
  url: string;
  mimeType: string;
  format: string;
  width: number | null;
  height: number | null;
  /** Bytes; null when the variant is rendered on demand by the storage provider (Cloudinary). */
  size: number | null;
}

/**
 * Core tables owned by the kernel. Every module may reference them; they never reference module
 * tables (the dependency arrow always points towards the core).
 */
export const coreSchema = defineSchema('core', (k: ColumnKit) => {
  const roles = k.table(
    'cpt_roles',
    {
      id: k.id(),
      name: k.text('name').notNull(),
      description: k.text('description'),
      /** Permission keys or patterns: `*`, `commerce.*`, `core.media.write`. */
      permissions: k.json<string[]>('permissions').notNull(),
      /** System roles (e.g. super_admin) cannot be edited or deleted. */
      isSystem: k.boolean('is_system').notNull().default(false),
      ...timestamps(k),
    },
    (t) => [k.uniqueIndex('cpt_roles_name_uq').on(t.name)],
  );

  const users = k.table(
    'cpt_users',
    {
      id: k.id(),
      /** Stored lower-cased; uniqueness is therefore case-insensitive. */
      email: k.text('email').notNull(),
      passwordHash: k.text('password_hash').notNull(),
      displayName: k.text('display_name'),
      roleId: k
        .text('role_id')
        .notNull()
        .references(() => roles.id, { onDelete: 'restrict' }),
      isActive: k.boolean('is_active').notNull().default(true),
      lastLoginAt: k.timestamp('last_login_at'),
      ...timestamps(k),
    },
    (t) => [
      k.uniqueIndex('cpt_users_email_uq').on(t.email),
      k.index('cpt_users_role_idx').on(t.roleId),
    ],
  );

  const media = k.table(
    'cpt_media',
    {
      id: k.id(),
      /** Storage driver that holds the object (`local`, `s3`, `r2`, `cloudinary`). */
      driver: k.text('driver').notNull(),
      key: k.text('key').notNull(),
      url: k.text('url').notNull(),
      filename: k.text('filename').notNull(),
      mimeType: k.text('mime_type').notNull(),
      size: k.bigint('size').notNull(),
      width: k.integer('width'),
      height: k.integer('height'),
      alt: k.text('alt'),
      caption: k.text('caption'),
      variants: k.json<MediaVariant[]>('variants').notNull(),
      metadata: k.json<Record<string, unknown>>('metadata').notNull(),
      uploadedBy: k.text('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
      ...timestamps(k),
    },
    (t) => [
      k.uniqueIndex('cpt_media_driver_key_uq').on(t.driver, t.key),
      k.index('cpt_media_created_idx').on(t.createdAt),
      k.index('cpt_media_mime_idx').on(t.mimeType),
    ],
  );

  /**
   * The Link Registry pivot. Modules never hold foreign keys into each other's tables; instead an
   * explicit, named relation ("product-story") links two entities owned by different modules.
   */
  const entityLinks = k.table(
    'cpt_entity_links',
    {
      id: k.id(),
      relation: k.text('relation').notNull(),
      sourceModule: k.text('source_module').notNull(),
      sourceType: k.text('source_type').notNull(),
      sourceId: k.text('source_id').notNull(),
      targetModule: k.text('target_module').notNull(),
      targetType: k.text('target_type').notNull(),
      targetId: k.text('target_id').notNull(),
      position: k.integer('position').notNull().default(0),
      metadata: k.json<Record<string, unknown>>('metadata').notNull(),
      createdAt: k
        .timestamp('created_at')
        .notNull()
        .$defaultFn(() => new Date()),
    },
    (t) => [
      k.uniqueIndex('cpt_entity_links_uq').on(t.relation, t.sourceId, t.targetId),
      k.index('cpt_entity_links_source_idx').on(t.sourceType, t.sourceId),
      k.index('cpt_entity_links_target_idx').on(t.targetType, t.targetId),
    ],
  );

  const webhooks = k.table(
    'cpt_webhooks',
    {
      id: k.id(),
      name: k.text('name').notNull(),
      url: k.text('url').notNull(),
      /** Event names or patterns: `*`, `product.*`, `media.uploaded`. */
      events: k.json<string[]>('events').notNull(),
      /** HMAC signing secret (`whsec_...`). */
      secret: k.text('secret').notNull(),
      headers: k.json<Record<string, string>>('headers').notNull(),
      enabled: k.boolean('enabled').notNull().default(true),
      lastStatus: k.integer('last_status'),
      lastError: k.text('last_error'),
      lastDeliveredAt: k.timestamp('last_delivered_at'),
      failureCount: k.integer('failure_count').notNull().default(0),
      createdBy: k.text('created_by').references(() => users.id, { onDelete: 'set null' }),
      ...timestamps(k),
    },
    (t) => [k.index('cpt_webhooks_enabled_idx').on(t.enabled)],
  );

  return { roles, users, media, entityLinks, webhooks };
});

export type CoreTables = ReturnType<typeof coreSchema.build>;
export type RoleRow = CoreTables['roles']['$inferSelect'];
export type UserRow = CoreTables['users']['$inferSelect'];
export type MediaRow = CoreTables['media']['$inferSelect'];
export type EntityLinkRow = CoreTables['entityLinks']['$inferSelect'];
export type WebhookRow = CoreTables['webhooks']['$inferSelect'];
