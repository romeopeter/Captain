/**
 * @cpt/core: the Captain micro-kernel.
 *
 * Everything a module or application needs is exported from here; module packages must import
 * from '@cpt/core' only (never from another module), which is what keeps domains isolated.
 */

// Auth
export type { Principal, PublicRole, PublicUser } from './auth/dto.js';
export { authenticate, currentPrincipal, guard, requirePermission } from './auth/middleware.js';
export { hashPassword, needsRehash, verifyPassword } from './auth/password.js';
export {
  CORE_PERMISSIONS,
  grantMatches,
  isGranted,
  type PermissionDefinition,
  PermissionRegistry,
  type RegisteredPermission,
} from './auth/permissions.js';
export { AuthService, SUPER_ADMIN_ROLE } from './auth/service.js';
export { type AccessTokenClaims, TokenService } from './auth/tokens.js';
// Configuration
export { defineConfig } from './config/define-config.js';
export {
  CONFIG_FILE_NAMES,
  findConfigFile,
  type LoadedConfig,
  loadConfig,
} from './config/load-config.js';
export { type ResolveConfigOptions, resolveConfig } from './config/resolve-config.js';
export type {
  CptConfig,
  CptModuleOptions,
  Environment,
  ModulesConfig,
  ResolvedCptConfig,
  ResolvedStorageConfig,
  StorageConfig,
} from './config/types.js';
// Database
export { type DatabaseDriver, type Dialect, detectDatabase } from './db/dialect.js';
export { idTimestamp, newId, ulid } from './db/ids.js';
export {
  type ColumnKit,
  defineSchema,
  kitFor,
  pgKit,
  type SchemaDefinition,
  sqliteKit,
  timestamps,
} from './db/kit.js';
export { type AfterCommitHook, DatabaseManager, type DatabaseOptions } from './db/manager.js';
export {
  type CoreTables,
  coreSchema,
  type EntityLinkRow,
  type MediaRow,
  type MediaVariant,
  type RoleRow,
  type UserRow,
  type WebhookRow,
} from './db/schema/core.js';
export type { CptDb } from './db/types.js';
// Events
export { createBullMQEventBus } from './events/bullmq-bus.js';
export { MemoryEventBus } from './events/memory-bus.js';
export { TransactionalEventBus } from './events/transactional-bus.js';
export {
  type AnyEventHandler,
  type CptEventMap,
  type EventBus,
  type EventEnvelope,
  type EventHandler,
  type EventName,
  type LinkEventPayload,
  matchesEventPattern,
  type SubscribeOptions,
} from './events/types.js';
export {
  ADMIN_SHELL_PACKAGE,
  type AdminAssets,
  loadAdminAssets,
  locateAdminDist,
} from './http/admin-ui.js';
// HTTP
export { createRouter } from './http/app.js';
export {
  offsetOf,
  type Page,
  type PageRequest,
  pageOf,
  pageSchema,
  paginationQuerySchema,
} from './http/pagination.js';
export { errorResponses, jsonBody, jsonResponse, ProblemSchema } from './http/problem.js';
export type { AdminManifest } from './http/system-routes.js';
export type { AppEnv, CptRouter } from './http/types.js';
// Kernel
export {
  type Captain,
  type CaptainOptions,
  createCaptain,
  migrateDatabase,
  type RunningServer,
} from './kernel/captain.js';
export { type CptServices, ServiceContainer } from './kernel/container.js';
export {
  type CptContext,
  type ModuleContext,
  ModuleDirectory,
  type ModuleInfo,
} from './kernel/context.js';
export * from './kernel/errors.js';
export { createLogger, createSilentLogger, type Logger, type LogLevel } from './kernel/logger.js';
export { runMigrations } from './kernel/migrations.js';
export {
  type AdminNavItem,
  type AdminSlotContribution,
  type AdminSlotName,
  type CptModule,
  type CptModuleDefinition,
  defineModule,
  isCptModule,
  type ModuleActivationContext,
  type ModuleAdminManifest,
  type ModuleMigrations,
} from './kernel/module.js';
export { BUILTIN_MODULES, sortModules } from './kernel/module-resolver.js';
// Links
export {
  defineLink,
  type LinkCardinality,
  type LinkDefinition,
  type LinkEndpoint,
} from './links/define-link.js';
export { LinkRegistry, type RegisteredLink } from './links/registry.js';
export { type CreateLinkInput, type LinkQuery, LinkService } from './links/service.js';
// Media
export { createStorage } from './media/create-storage.js';
export { type CloudinaryApiLike, createCloudinaryDriver } from './media/drivers/cloudinary.js';
export { LocalStorageDriver } from './media/drivers/local.js';
export { createS3Driver, type S3ClientLike, type S3DriverOptions } from './media/drivers/s3.js';
export { type PublicMedia, toPublicMedia } from './media/dto.js';
export { type MediaKind, MediaService, type UploadInput } from './media/service.js';
export type {
  ImageTransform,
  PutObjectInput,
  StorageCapabilities,
  StorageDriver,
  StorageObject,
  StoredObject,
} from './media/storage.js';
export { CPT_VERSION } from './version.js';
// Webhooks
export { type DeliveryResult, WebhookDispatcher } from './webhooks/dispatcher.js';
export type { PublicWebhook, PublicWebhookWithSecret } from './webhooks/dto.js';
export { WebhookService } from './webhooks/service.js';
export { signWebhookPayload, verifyWebhookSignature } from './webhooks/signature.js';
