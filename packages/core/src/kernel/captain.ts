import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { CORE_PERMISSIONS, PermissionRegistry } from '../auth/permissions.js';
import { registerAuthRoutes } from '../auth/routes.js';
import { AuthService } from '../auth/service.js';
import { TokenService } from '../auth/tokens.js';
import { resolveConfig } from '../config/resolve-config.js';
import type { CptConfig, ResolvedCptConfig } from '../config/types.js';
import { DatabaseManager } from '../db/manager.js';
import { coreSchema } from '../db/schema/core.js';
import { createBullMQEventBus } from '../events/bullmq-bus.js';
import { MemoryEventBus } from '../events/memory-bus.js';
import { TransactionalEventBus } from '../events/transactional-bus.js';
import type { EventBus } from '../events/types.js';
import {
  loadAdminAssets,
  locateAdminDist,
  registerAdminUi,
  registerAdminUnavailable,
} from '../http/admin-ui.js';
import { createHttpApp, createRouter, finalizeHttpApp } from '../http/app.js';
import {
  CORE_ADMIN_MANIFEST,
  registerApiDocs,
  registerSystemRoutes,
} from '../http/system-routes.js';
import type { CptRouter } from '../http/types.js';
import { LinkRegistry } from '../links/registry.js';
import { registerLinkRoutes } from '../links/routes.js';
import { LinkService } from '../links/service.js';
import { createStorage } from '../media/create-storage.js';
import { registerLocalFileRoute, registerMediaRoutes } from '../media/routes.js';
import { MediaService } from '../media/service.js';
import type { StorageDriver } from '../media/storage.js';
import { WebhookDispatcher } from '../webhooks/dispatcher.js';
import { registerWebhookRoutes } from '../webhooks/routes.js';
import { WebhookService } from '../webhooks/service.js';
import { ServiceContainer } from './container.js';
import { type CptContext, type ModuleContext, ModuleDirectory } from './context.js';
import { ConfigError } from './errors.js';
import { createLogger, type Logger } from './logger.js';
import { runMigrations } from './migrations.js';
import type { CptModule, ModuleAdminManifest } from './module.js';
import { resolveActiveModules } from './module-resolver.js';

export interface CaptainOptions {
  /** Environment variables (defaults to process.env). */
  env?: Record<string, string | undefined>;
  /** Base directory for relative paths (defaults to process.cwd()). */
  cwd?: string;
  logger?: Logger;
  /** Pre-loaded modules by name, bypassing npm resolution (tests, bundled deployments). */
  moduleSources?: Record<string, CptModule>;
  /** Directory module packages are resolved from (defaults to the config root). */
  moduleRoot?: string;
  /** Replaces the configured storage driver (tests). */
  storage?: StorageDriver;
  /** Replaces global fetch for outbound webhooks (tests). */
  fetch?: typeof fetch;
}

export interface RunningServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

export interface Captain {
  /** The Hono application; `app.request()` serves requests in-process (great for tests). */
  readonly app: CptRouter;
  readonly ctx: CptContext;
  readonly config: ResolvedCptConfig;
  /** Active modules in boot order. */
  readonly modules: readonly string[];
  listen(options?: { port?: number; host?: string }): Promise<RunningServer>;
  /** Graceful shutdown: HTTP server, modules (reverse order), event bus (drained), database. */
  close(): Promise<void>;
}

/**
 * Boots a Captain instance (the composition root).
 *
 *   config  -> resolve modules -> connect DB -> migrate -> core services
 *           -> module.register() -> subscriptions -> module.boot() -> HTTP routes -> events.start()
 */
export async function createCaptain(
  input: CptConfig = {},
  options: CaptainOptions = {},
): Promise<Captain> {
  const config = resolveConfig(input, {
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
  });
  const logger = options.logger ?? createLogger({ level: config.logger.level });
  if (config.auth.ephemeralSecret) {
    logger.warn(
      'CPT_JWT_SECRET is not set: using a temporary secret. Admin sessions will not survive a restart.',
    );
  }

  const modules = await resolveActiveModules({
    config,
    logger,
    ...(options.moduleSources === undefined ? {} : { sources: options.moduleSources }),
    ...(options.moduleRoot === undefined ? {} : { moduleRoot: options.moduleRoot }),
  });
  const moduleOptions = validateModuleOptions(modules, config);

  const db = await DatabaseManager.connect(
    {
      url: config.database.url,
      root: config.root,
      poolMax: config.database.pool.max,
      busyTimeoutMs: config.database.busyTimeoutMs,
    },
    logger,
  );

  let bus: EventBus | undefined;
  try {
    if (config.database.autoMigrate) await runMigrations(db, modules);

    bus =
      config.events.driver === 'bullmq'
        ? await createBullMQEventBus(config.events, logger)
        : new MemoryEventBus(logger);
    const events = new TransactionalEventBus(bus, db);
    const tables = db.schema(coreSchema);
    const directory = new ModuleDirectory(modules);

    const permissions = new PermissionRegistry();
    permissions.register('core', CORE_PERMISSIONS);
    for (const module of modules) permissions.register(module.name, module.permissions ?? []);

    const tokens = new TokenService({
      secret: config.auth.jwtSecret,
      ttl: config.auth.tokenTtl,
      issuer: config.auth.issuer,
    });
    const auth = new AuthService({ db, tables, events, permissions, tokens });
    await auth.ensureSystemRoles();

    const linkRegistry = new LinkRegistry((name) => directory.isEnabled(name));
    for (const module of modules) {
      for (const link of module.links ?? []) linkRegistry.define(module.name, link);
    }
    const links = new LinkService({ db, tables, events, registry: linkRegistry, logger });

    const storage = options.storage ?? (await createStorage(config.storage));
    const media = new MediaService({ db, tables, storage, events, config: config.media, logger });
    const webhooks = new WebhookService({
      db,
      tables,
      policy: { allowPrivateNetworks: config.webhooks.allowPrivateNetworks },
    });
    const dispatcher = new WebhookDispatcher({
      service: webhooks,
      events,
      config: config.webhooks,
      logger,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });

    const services = new ServiceContainer();
    const ctx: CptContext = {
      config,
      logger,
      db,
      tables,
      events,
      services,
      modules: directory,
      permissions,
      auth,
      linkRegistry,
      links,
      storage,
      media,
      webhooks,
    };
    services.register('core.auth', auth);
    services.register('core.links', links);
    services.register('core.media', media);
    services.register('core.storage', storage);
    services.register('core.webhooks', webhooks);

    const moduleContexts = new Map<string, ModuleContext>(
      modules.map((module) => [
        module.name,
        {
          ...ctx,
          logger: logger.child({ module: module.name }),
          module: { name: module.name, options: moduleOptions.get(module.name) ?? {} },
        },
      ]),
    );
    const contextOf = (module: CptModule): ModuleContext =>
      moduleContexts.get(module.name) as ModuleContext;

    for (const module of modules) await module.register?.(contextOf(module));
    links.listen(events);
    dispatcher.listen();
    for (const module of modules) await module.boot?.(contextOf(module));

    // ---- HTTP -------------------------------------------------------------------------------------
    const app = createHttpApp(ctx, [
      { method: 'POST', path: '/admin/media', maxBytes: config.media.maxUploadBytes + 1024 * 1024 },
    ]);
    const manifests = new Map<string, ModuleAdminManifest>([['core', CORE_ADMIN_MANIFEST]]);
    for (const module of modules)
      if (module.admin !== undefined) manifests.set(module.name, module.admin);

    registerSystemRoutes(app, manifests);
    registerAuthRoutes(app);
    registerMediaRoutes(app);
    registerWebhookRoutes(app, dispatcher);
    registerLinkRoutes(app);
    if (storage.capabilities.servedByCaptain) {
      registerLocalFileRoute(
        app,
        config.storage.driver === 'local' ? config.storage.publicPath : '/uploads',
      );
    }
    for (const module of modules) {
      if (module.routes === undefined) continue;
      const router = createRouter();
      await module.routes(router, contextOf(module));
      app.route('/', router);
    }
    registerApiDocs(app, config);
    if (config.admin.enabled) {
      const dist = locateAdminDist({ distDir: config.admin.distDir, root: config.root });
      const assets =
        dist === undefined ? undefined : await loadAdminAssets(dist, config.admin.path);
      if (assets !== undefined) registerAdminUi(app, config.admin.path, assets);
      // Installed but not built: explain how to build it. Not installed at all: a headless install.
      else if (dist !== undefined) registerAdminUnavailable(app, config.admin.path, logger);
    }
    finalizeHttpApp(app);

    await events.start();
    await events.emit('cpt.ready', { modules: directory.names() });
    logger.info(
      {
        modules: directory.names(),
        database: db.dialect,
        events: events.driver,
        storage: storage.name,
      },
      'Captain booted',
    );

    let server: RunningServer | undefined;
    let closing: Promise<void> | undefined;
    const activeBus = bus;

    return {
      app,
      ctx,
      config,
      modules: directory.names(),
      async listen(listenOptions = {}) {
        if (server !== undefined) return server;
        server = await startServer(app, {
          port: listenOptions.port ?? config.server.port,
          host: listenOptions.host ?? config.server.host,
        });
        logger.info({ url: server.url }, 'Captain is listening');
        return server;
      },
      close() {
        closing ??= (async () => {
          await server?.close();
          for (const module of [...modules].reverse()) {
            try {
              await module.shutdown?.(contextOf(module));
            } catch (error) {
              logger.error({ err: error, module: module.name }, 'module shutdown failed');
            }
          }
          await activeBus.close();
          await db.close();
          logger.info('Captain stopped');
        })();
        return closing;
      },
    };
  } catch (error) {
    await bus?.close().catch(() => undefined);
    await db.close().catch(() => undefined);
    throw error;
  }
}

/** Validates `modules.<name>` options against each module's schema. */
function validateModuleOptions(
  modules: readonly CptModule[],
  config: ResolvedCptConfig,
): Map<string, Record<string, unknown>> {
  const result = new Map<string, Record<string, unknown>>();
  for (const module of modules) {
    const raw = config.modules[module.name] || {};
    if (module.options === undefined) {
      result.set(module.name, raw);
      continue;
    }
    const parsed = module.options.safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({
        path: ['modules', module.name, ...issue.path.map(String)].join('.'),
        message: issue.message,
      }));
      throw new ConfigError(
        `Invalid options for module "${module.name}":\n${issues.map((i) => `  - ${i.path}: ${i.message}`).join('\n')}`,
        issues,
      );
    }
    result.set(module.name, parsed.data as Record<string, unknown>);
  }
  return result;
}

async function startServer(
  app: CptRouter,
  options: { port: number; host: string },
): Promise<RunningServer> {
  const server = serve({ fetch: app.fetch, port: options.port, hostname: options.host });
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const address = server.address() as AddressInfo;
  const displayHost =
    options.host === '0.0.0.0' || options.host === '::' ? 'localhost' : options.host;
  let closed: Promise<void> | undefined;
  return {
    url: `http://${displayHost}:${address.port}`,
    port: address.port,
    // Idempotent: the application and the kernel's own shutdown may both close the server.
    close: () =>
      (closed ??= new Promise<void>((resolve, reject) => {
        // Stop accepting connections; give in-flight requests 10s before forcing sockets closed.
        const force = setTimeout(() => {
          if ('closeAllConnections' in server) server.closeAllConnections();
        }, 10_000);
        force.unref();
        server.close((error) => {
          clearTimeout(force);
          if (error) reject(error);
          else resolve();
        });
      })),
  };
}

/**
 * Applies pending migrations for the core and every module enabled by `input`, then disconnects.
 * Used by `cpt migrate` in deployments that run migrations as a separate release step.
 */
export async function migrateDatabase(
  input: CptConfig = {},
  options: Pick<CaptainOptions, 'env' | 'cwd' | 'logger' | 'moduleSources' | 'moduleRoot'> = {},
): Promise<string[]> {
  const config = resolveConfig(input, {
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
  });
  const logger = options.logger ?? createLogger({ level: config.logger.level });
  const modules = await resolveActiveModules({
    config,
    logger,
    ...(options.moduleSources === undefined ? {} : { sources: options.moduleSources }),
    ...(options.moduleRoot === undefined ? {} : { moduleRoot: options.moduleRoot }),
  });
  const db = await DatabaseManager.connect(
    {
      url: config.database.url,
      root: config.root,
      poolMax: config.database.pool.max,
      busyTimeoutMs: config.database.busyTimeoutMs,
    },
    logger,
  );
  try {
    await runMigrations(db, modules);
    return [
      'core',
      ...modules.filter((module) => module.migrations !== undefined).map((module) => module.name),
    ];
  } finally {
    await db.close();
  }
}
