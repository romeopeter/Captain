import type { z } from 'zod';
import type { DatabaseDriver, Dialect } from '../db/dialect.js';
import type { LogLevel } from '../kernel/logger.js';
import type { CptModule } from '../kernel/module.js';
import type { ConfigSchemaInput, ConfigSchemaOutput, storageSchema } from './schema.js';

/**
 * Typed options for each module, extended by module packages through declaration merging:
 *
 * ```ts
 * declare module '@cpt/core' {
 *   interface CptModuleOptions {
 *     content: { defaultLocale: string };
 *   }
 * }
 * ```
 *
 * Once a module augments this interface, `modules.content` in `cpt.config.ts` autocompletes and
 * type-checks its options. Modules that have not augmented it still accept `true | false | {}`.
 */
// biome-ignore lint/suspicious/noEmptyInterface: extended by module packages via declaration merging.
export interface CptModuleOptions {}

export type ModulesConfig = {
  [K in keyof CptModuleOptions]?: boolean | CptModuleOptions[K];
} & {
  [name: string]: boolean | object | undefined;
};

/** What a developer writes in `cpt.config.ts`. */
export type CptConfig = Omit<ConfigSchemaInput, 'modules' | 'plugins'> & {
  /**
   * Opt-in domain modules. `true` enables a module with default options, an object enables it with
   * options, `false` (or omission) disables it completely: no tables, no routes, no admin UI.
   */
  modules?: ModulesConfig;
  /** Third-party or project-local modules created with `defineModule()`. */
  plugins?: CptModule[];
};

export type Environment = 'development' | 'production' | 'test';

export type StorageConfig = z.output<typeof storageSchema>;
export type LocalStorageConfig = Extract<StorageConfig, { driver: 'local' }>;
export type S3StorageConfig = Extract<StorageConfig, { driver: 's3' }>;
export type R2StorageConfig = Extract<StorageConfig, { driver: 'r2' }>;
export type CloudinaryStorageConfig = Extract<StorageConfig, { driver: 'cloudinary' }>;

export type ResolvedLocalStorageConfig = LocalStorageConfig & {
  /** Absolute directory on disk. */
  root: string;
  /** Absolute base URL files are served from. */
  publicUrl: string;
};

export type ResolvedStorageConfig =
  | ResolvedLocalStorageConfig
  | S3StorageConfig
  | R2StorageConfig
  | CloudinaryStorageConfig;

export type ResolvedEventsConfig =
  | { driver: 'memory' }
  | {
      driver: 'bullmq';
      redisUrl: string;
      queueName: string;
      concurrency: number;
      attempts: number;
      backoffMs: number;
    };

/** The fully-resolved configuration the kernel runs with: every default applied, every path absolute. */
export interface ResolvedCptConfig {
  root: string;
  env: Environment;
  server: Omit<ConfigSchemaOutput['server'], 'port' | 'host' | 'publicUrl'> & {
    port: number;
    host: string;
    publicUrl: string;
  };
  database: Omit<ConfigSchemaOutput['database'], 'url'> & {
    url: string;
    dialect: Dialect;
    driver: DatabaseDriver;
  };
  auth: Omit<ConfigSchemaOutput['auth'], 'jwtSecret'> & {
    jwtSecret: string;
    /** True when no secret was configured and a random one was generated for this process. */
    ephemeralSecret: boolean;
  };
  events: ResolvedEventsConfig;
  storage: ResolvedStorageConfig;
  media: ConfigSchemaOutput['media'];
  webhooks: Omit<ConfigSchemaOutput['webhooks'], 'allowPrivateNetworks'> & {
    allowPrivateNetworks: boolean;
  };
  admin: {
    enabled: boolean;
    /** Mount path without a trailing slash, e.g. `/app`. */
    path: string;
    /** Absolute directory of the built admin, when configured explicitly. */
    distDir: string | undefined;
  };
  /** Normalized toggles: `false` = disabled, object = enabled with options. */
  modules: Record<string, false | Record<string, unknown>>;
  plugins: CptModule[];
  logger: { level: LogLevel };
}
