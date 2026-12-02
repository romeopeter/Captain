import { z } from 'zod';
import { type CptModule, isCptModule, MODULE_NAME_PATTERN } from '../kernel/module.js';

/**
 * Zod schema for `cpt.config.ts`.
 *
 * The schema describes what a developer may write. Values that depend on the environment (port,
 * database URL, secrets, ...) are optional here and filled in by `resolveConfig()`, which layers
 * explicit config > environment variables > built-in defaults.
 */

export const logLevelSchema = z.enum([
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
]);
export const imageFormatSchema = z.enum(['webp', 'avif', 'jpeg', 'png']);

const corsSchema = z
  .strictObject({
    origins: z.union([z.literal('*'), z.array(z.string().min(1)).min(1)]).default('*'),
    credentials: z.boolean().default(false),
  })
  .refine((cors) => !(cors.origins === '*' && cors.credentials), {
    message: 'server.cors.credentials cannot be true when origins is "*".',
    path: ['credentials'],
  });

const serverSchema = z.strictObject({
  port: z.int().min(0).max(65535).optional(),
  host: z.string().min(1).optional(),
  publicUrl: z.url().optional(),
  cors: corsSchema.prefault({}),
  bodyLimitBytes: z
    .int()
    .positive()
    .default(1024 * 1024),
  docs: z.boolean().default(true),
});

const databaseSchema = z.strictObject({
  url: z.string().min(1).optional(),
  pool: z.strictObject({ max: z.int().positive().default(10) }).prefault({}),
  autoMigrate: z.boolean().default(true),
  busyTimeoutMs: z.int().min(0).default(5000),
});

const authSchema = z.strictObject({
  jwtSecret: z.string().min(32, 'auth.jwtSecret must be at least 32 characters long.').optional(),
  tokenTtl: z
    .string()
    .regex(/^\d+\s*(s|m|h|d|w)$/, 'auth.tokenTtl must look like "15m", "12h" or "7d".')
    .default('12h'),
  issuer: z.string().min(1).default('captain'),
  loginRateLimit: z
    .strictObject({
      max: z.int().positive().default(10),
      windowSeconds: z
        .int()
        .positive()
        .default(15 * 60),
    })
    .prefault({}),
});

const memoryEventsSchema = z.strictObject({ driver: z.literal('memory') });
const bullmqEventsSchema = z.strictObject({
  driver: z.literal('bullmq'),
  redisUrl: z.string().min(1).optional(),
  queueName: z.string().min(1).default('cpt-events'),
  concurrency: z.int().positive().default(10),
  attempts: z.int().positive().default(5),
  backoffMs: z.int().min(0).default(1000),
});
const eventsSchema = z.discriminatedUnion('driver', [memoryEventsSchema, bullmqEventsSchema]);

const cacheControlDefault = 'public, max-age=31536000, immutable';

const localStorageSchema = z.strictObject({
  driver: z.literal('local'),
  root: z.string().min(1).default('uploads'),
  publicPath: z
    .string()
    .regex(/^\/[A-Za-z0-9/_-]*[A-Za-z0-9_-]$/, 'storage.publicPath must look like "/uploads".')
    .default('/uploads'),
  publicUrl: z.url().optional(),
});

const s3StorageSchema = z
  .strictObject({
    driver: z.literal('s3'),
    bucket: z.string().min(1),
    region: z.string().min(1),
    endpoint: z.url().optional(),
    forcePathStyle: z.boolean().default(false),
    accessKeyId: z.string().min(1).optional(),
    secretAccessKey: z.string().min(1).optional(),
    publicUrl: z.url().optional(),
    prefix: z.string().default(''),
    cacheControl: z.string().default(cacheControlDefault),
  })
  .refine((s3) => (s3.accessKeyId === undefined) === (s3.secretAccessKey === undefined), {
    message: 'Provide both storage.accessKeyId and storage.secretAccessKey, or neither.',
    path: ['accessKeyId'],
  });

const r2StorageSchema = z.strictObject({
  driver: z.literal('r2'),
  accountId: z.string().min(1),
  bucket: z.string().min(1),
  accessKeyId: z.string().min(1),
  secretAccessKey: z.string().min(1),
  publicUrl: z.url(),
  prefix: z.string().default(''),
  cacheControl: z.string().default(cacheControlDefault),
});

const cloudinaryStorageSchema = z.strictObject({
  driver: z.literal('cloudinary'),
  cloudName: z.string().min(1),
  apiKey: z.string().min(1),
  apiSecret: z.string().min(1),
  folder: z.string().default('captain'),
});

export const storageSchema = z.discriminatedUnion('driver', [
  localStorageSchema,
  s3StorageSchema,
  r2StorageSchema,
  cloudinaryStorageSchema,
]);

export const DEFAULT_ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'video/mp4',
  'video/webm',
  'audio/mpeg',
  'application/pdf',
  'text/plain',
  'text/csv',
] as const;

const mediaSchema = z.strictObject({
  optimize: z.boolean().default(true),
  formats: z.array(imageFormatSchema).min(1).default(['webp']),
  breakpoints: z.array(z.int().min(16).max(8192)).default([320, 768, 1280, 1920]),
  quality: z.int().min(1).max(100).default(80),
  maxUploadBytes: z
    .int()
    .positive()
    .default(25 * 1024 * 1024),
  allowedMimeTypes: z
    .array(
      z
        .string()
        .regex(
          /^[a-z]+\/([a-z0-9.+-]+|\*)$/,
          'Expected a MIME type such as "image/png" or "image/*".',
        ),
    )
    .default([...DEFAULT_ALLOWED_MIME_TYPES]),
});

const webhooksSchema = z.strictObject({
  timeoutMs: z.int().positive().default(10_000),
  maxAttempts: z.int().min(1).max(10).default(3),
  retryBaseDelayMs: z.int().min(0).default(1000),
  allowPrivateNetworks: z.boolean().optional(),
});

/** URL prefixes the API owns; the admin UI cannot be mounted on them. */
const RESERVED_ADMIN_PATHS = ['/admin', '/api', '/store', '/health', '/uploads', '/docs'];

const adminSchema = z.strictObject({
  /** Serve the admin UI (default: true, when `@cpt/admin-shell` is installed). Env: CPT_ADMIN. */
  enabled: z.boolean().optional(),
  /** Where the admin UI is served. Env: CPT_ADMIN_PATH. */
  path: z
    .string()
    .regex(/^\/[A-Za-z0-9/_-]*[A-Za-z0-9_-]$/, 'admin.path must look like "/app".')
    .refine(
      (path) =>
        !RESERVED_ADMIN_PATHS.some(
          (reserved) => path === reserved || path.startsWith(`${reserved}/`),
        ),
      {
        message: `admin.path cannot be one of the API prefixes (${RESERVED_ADMIN_PATHS.join(', ')}).`,
      },
    )
    .optional(),
  /** Directory holding the built admin (index.html + assets). Defaults to `@cpt/admin-shell/dist`. */
  distDir: z.string().min(1).optional(),
});

const moduleToggleSchema = z.union([z.boolean(), z.record(z.string(), z.unknown())]);

export const configSchema = z.strictObject({
  root: z.string().min(1).optional(),
  env: z.enum(['development', 'production', 'test']).optional(),
  server: serverSchema.prefault({}),
  database: databaseSchema.prefault({}),
  auth: authSchema.prefault({}),
  events: eventsSchema.prefault({ driver: 'memory' }),
  storage: storageSchema.prefault({ driver: 'local' }),
  media: mediaSchema.prefault({}),
  webhooks: webhooksSchema.prefault({}),
  admin: adminSchema.prefault({}),
  modules: z
    .record(
      z
        .string()
        .regex(MODULE_NAME_PATTERN, 'Module names are lowercase kebab-case, e.g. "bridge-2cms".'),
      moduleToggleSchema,
    )
    .default({}),
  plugins: z
    .array(
      z.custom<CptModule>(isCptModule, {
        message: 'Each plugin must be a module created with defineModule().',
      }),
    )
    .default([]),
  logger: z.strictObject({ level: logLevelSchema.optional() }).prefault({}),
});

export type ConfigSchemaInput = z.input<typeof configSchema>;
export type ConfigSchemaOutput = z.output<typeof configSchema>;
