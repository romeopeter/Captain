import { randomBytes } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { detectDatabase } from '../db/dialect.js';
import { ConfigError, ValidationError } from '../kernel/errors.js';
import type { LogLevel } from '../kernel/logger.js';
import { configSchema, logLevelSchema } from './schema.js';
import type {
  CptConfig,
  Environment,
  ResolvedCptConfig,
  ResolvedEventsConfig,
  ResolvedStorageConfig,
} from './types.js';

export interface ResolveConfigOptions {
  /** Environment variables to read defaults from. Defaults to `process.env`. */
  env?: Record<string, string | undefined>;
  /** Directory relative paths are resolved against. Defaults to `process.cwd()`. */
  cwd?: string;
}

/**
 * Validates a `cpt.config.ts` object and produces the configuration the kernel runs with.
 *
 * Precedence for every setting: explicit config value > environment variable > built-in default.
 *
 * | Setting               | Environment variable |
 * |-----------------------|----------------------|
 * | server.port           | PORT                 |
 * | server.host           | HOST                 |
 * | server.publicUrl      | CPT_PUBLIC_URL       |
 * | database.url          | DATABASE_URL         |
 * | auth.jwtSecret        | CPT_JWT_SECRET       |
 * | events.redisUrl       | REDIS_URL            |
 * | logger.level          | LOG_LEVEL            |
 * | admin.enabled         | CPT_ADMIN            |
 * | admin.path            | CPT_ADMIN_PATH       |
 * | env                   | NODE_ENV             |
 */
export function resolveConfig(
  input: CptConfig,
  options: ResolveConfigOptions = {},
): ResolvedCptConfig {
  const env = options.env ?? process.env;
  const parsed = configSchema.safeParse(input);
  if (!parsed.success) {
    const issues = ValidationError.fromZod(parsed.error).issues ?? [];
    const summary = issues
      .map((issue) => `  - ${issue.path || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new ConfigError(`cpt.config.ts is invalid:\n${summary}`, issues);
  }
  const config = parsed.data;

  const root = resolve(options.cwd ?? process.cwd(), config.root ?? '.');
  const environment = resolveEnvironment(config.env, env.NODE_ENV);
  const isProduction = environment === 'production';

  // ---- server -----------------------------------------------------------------------------------
  const port = config.server.port ?? parsePort(env.PORT) ?? 9000;
  const host = config.server.host ?? env.HOST ?? '0.0.0.0';
  const publicUrl = stripTrailingSlash(
    config.server.publicUrl ?? env.CPT_PUBLIC_URL ?? `http://localhost:${port}`,
  );

  // ---- database ---------------------------------------------------------------------------------
  const rawDatabaseUrl = config.database.url ?? env.DATABASE_URL ?? 'file:./.cpt/captain.db';
  const databaseUrl = absolutizeFileUrl(rawDatabaseUrl, root);
  const target = detectDatabase(databaseUrl);

  // ---- auth -------------------------------------------------------------------------------------
  const configuredSecret = config.auth.jwtSecret ?? emptyToUndefined(env.CPT_JWT_SECRET);
  if (configuredSecret !== undefined && configuredSecret.length < 32) {
    throw new ConfigError('CPT_JWT_SECRET must be at least 32 characters long.');
  }
  if (configuredSecret === undefined && isProduction) {
    throw new ConfigError(
      'auth.jwtSecret (or CPT_JWT_SECRET) is required in production. Generate one with: ' +
        `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"`,
    );
  }
  const jwtSecret = configuredSecret ?? randomBytes(48).toString('base64url');

  // ---- events -----------------------------------------------------------------------------------
  let events: ResolvedEventsConfig;
  if (config.events.driver === 'bullmq') {
    const redisUrl = config.events.redisUrl ?? emptyToUndefined(env.REDIS_URL);
    if (redisUrl === undefined) {
      throw new ConfigError('events.driver "bullmq" requires events.redisUrl or REDIS_URL.');
    }
    events = { ...config.events, redisUrl };
  } else {
    events = { driver: 'memory' };
  }

  // ---- storage ----------------------------------------------------------------------------------
  let storage: ResolvedStorageConfig;
  if (config.storage.driver === 'local') {
    storage = {
      ...config.storage,
      root: isAbsolute(config.storage.root)
        ? config.storage.root
        : resolve(root, config.storage.root),
      publicUrl: stripTrailingSlash(
        config.storage.publicUrl ?? `${publicUrl}${config.storage.publicPath}`,
      ),
    };
  } else {
    storage = config.storage;
  }

  // ---- admin UI ---------------------------------------------------------------------------------
  const adminPath = config.admin.path ?? emptyToUndefined(env.CPT_ADMIN_PATH) ?? '/app';
  if (config.admin.path === undefined && adminPath !== '/app') {
    const checked = configSchema.shape.admin.safeParse({ path: adminPath });
    if (!checked.success) {
      throw new ConfigError(`CPT_ADMIN_PATH is invalid: ${checked.error.issues[0]?.message ?? ''}`);
    }
  }
  const adminFlag = emptyToUndefined(env.CPT_ADMIN)?.trim().toLowerCase();
  const admin = {
    // Off by default in tests, so test suites never depend on whether the admin has been built.
    enabled:
      config.admin.enabled ??
      (adminFlag === undefined
        ? environment !== 'test'
        : !['0', 'false', 'no', 'off'].includes(adminFlag)),
    path: adminPath,
    distDir:
      config.admin.distDir === undefined
        ? undefined
        : isAbsolute(config.admin.distDir)
          ? config.admin.distDir
          : resolve(root, config.admin.distDir),
  };

  // ---- modules ----------------------------------------------------------------------------------
  const modules: Record<string, false | Record<string, unknown>> = {};
  for (const [name, toggle] of Object.entries(config.modules)) {
    modules[name] = toggle === false ? false : toggle === true ? {} : toggle;
  }

  const logLevel =
    config.logger.level ??
    parseLogLevel(env.LOG_LEVEL) ??
    (environment === 'test' ? 'silent' : 'info');

  return {
    root,
    env: environment,
    server: { ...config.server, port, host, publicUrl },
    database: { ...config.database, url: databaseUrl, ...target },
    auth: { ...config.auth, jwtSecret, ephemeralSecret: configuredSecret === undefined },
    events,
    storage,
    media: config.media,
    webhooks: {
      ...config.webhooks,
      allowPrivateNetworks: config.webhooks.allowPrivateNetworks ?? !isProduction,
    },
    admin,
    modules,
    plugins: config.plugins,
    logger: { level: logLevel },
  };
}

function resolveEnvironment(
  explicit: Environment | undefined,
  nodeEnv: string | undefined,
): Environment {
  if (explicit !== undefined) return explicit;
  if (nodeEnv === 'production' || nodeEnv === 'test') return nodeEnv;
  return 'development';
}

function parsePort(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new ConfigError(`PORT must be an integer between 0 and 65535, received "${value}".`);
  }
  return port;
}

function parseLogLevel(value: string | undefined): LogLevel | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = logLevelSchema.safeParse(value);
  if (!parsed.success) throw new ConfigError(`LOG_LEVEL "${value}" is not a valid log level.`);
  return parsed.data;
}

/** Turns `file:./data.db` into an absolute `file:///abs/path/data.db` anchored at the project root. */
function absolutizeFileUrl(url: string, root: string): string {
  if (!url.startsWith('file:')) return url;
  const rest = url.slice('file:'.length);
  if (rest === ':memory:' || rest.startsWith('//')) return url;
  const [path = '', query] = rest.split('?', 2);
  const absolute = isAbsolute(path) ? path : resolve(root, path);
  return pathToFileURL(absolute).href + (query === undefined ? '' : `?${query}`);
}

function stripTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}

function emptyToUndefined(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === '' ? undefined : value;
}
