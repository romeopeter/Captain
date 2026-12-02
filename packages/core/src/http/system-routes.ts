import { createRoute, z } from '@hono/zod-openapi';
import { Scalar } from '@scalar/hono-api-reference';
import { currentPrincipal, guard } from '../auth/middleware.js';
import { isGranted } from '../auth/permissions.js';
import type { ResolvedCptConfig } from '../config/types.js';
import type { AdminNavItem, AdminSlotContribution, ModuleAdminManifest } from '../kernel/module.js';
import { CPT_VERSION } from '../version.js';
import { errorResponses, jsonResponse } from './problem.js';
import type { CptRouter } from './types.js';

/** Admin UI entries contributed by the kernel itself. */
export const CORE_ADMIN_MANIFEST: ModuleAdminManifest = {
  navigation: [
    {
      id: 'core.dashboard',
      label: 'Dashboard',
      path: '/',
      icon: 'layout-dashboard',
      group: 'main',
      order: 0,
    },
    {
      id: 'core.media',
      label: 'Media Library',
      path: '/media',
      icon: 'images',
      group: 'main',
      order: 900,
      permission: 'core.media.read',
    },
    {
      id: 'core.users',
      label: 'Users',
      path: '/settings/users',
      icon: 'users',
      group: 'settings',
      order: 10,
      permission: 'core.users.read',
    },
    {
      id: 'core.roles',
      label: 'Roles & Permissions',
      path: '/settings/roles',
      icon: 'shield-check',
      group: 'settings',
      order: 20,
      permission: 'core.roles.read',
    },
    {
      id: 'core.webhooks',
      label: 'Webhooks',
      path: '/settings/webhooks',
      icon: 'webhook',
      group: 'settings',
      order: 30,
      permission: 'core.webhooks.read',
    },
  ],
  slots: [],
};

const NavItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  path: z.string(),
  icon: z.string().optional(),
  group: z.string().optional(),
  order: z.number().optional(),
  permission: z.string().optional(),
  module: z.string(),
});

const SlotSchema = z.object({
  slot: z.string(),
  id: z.string(),
  label: z.string(),
  order: z.number().optional(),
  permission: z.string().optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
  module: z.string(),
});

const ManifestSchema = z
  .object({
    version: z.string(),
    modules: z.array(
      z.object({
        name: z.string(),
        version: z.string().optional(),
        description: z.string().optional(),
      }),
    ),
    navigation: z.array(NavItemSchema),
    slots: z.record(z.string(), z.array(SlotSchema)),
    permissions: z.array(z.string()),
  })
  .openapi('AdminManifest');

/** `GET /admin/manifest`: what the admin shell renders. */
export type AdminManifest = z.infer<typeof ManifestSchema>;

const HealthSchema = z
  .object({
    status: z.enum(['ok', 'degraded']),
    version: z.string(),
    uptimeSeconds: z.number(),
    database: z.object({ dialect: z.string(), driver: z.string(), ok: z.boolean() }),
    events: z.object({ driver: z.string() }),
    modules: z.array(z.string()),
  })
  .openapi('Health');

/**
 * Health checks and the admin manifest.
 *
 * The manifest is how the admin SPA adapts to cpt.config.ts: it lists active modules and the
 * navigation items / UI slots they contribute, already filtered by the viewer's permissions. A
 * disabled module contributes nothing, so its pages disappear from the UI with no client changes.
 */
export function registerSystemRoutes(
  app: CptRouter,
  manifests: ReadonlyMap<string, ModuleAdminManifest>,
): void {
  const startedAt = Date.now();

  app.get('/health/live', (c) => c.json({ status: 'ok' }));

  app.openapi(
    createRoute({
      method: 'get',
      path: '/health',
      tags: ['System'],
      summary: 'Readiness: database connectivity and active modules',
      responses: {
        200: jsonResponse(HealthSchema, 'Healthy'),
        503: jsonResponse(HealthSchema, 'Degraded'),
      },
    }),
    async (c) => {
      const cpt = c.get('cpt');
      let databaseOk = true;
      try {
        await cpt.db.ping();
      } catch (error) {
        databaseOk = false;
        cpt.logger.error({ err: error }, 'health check: database ping failed');
      }
      const body = {
        status: databaseOk ? ('ok' as const) : ('degraded' as const),
        version: CPT_VERSION,
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        database: { dialect: cpt.db.dialect, driver: cpt.db.driver, ok: databaseOk },
        events: { driver: cpt.events.driver },
        modules: cpt.modules.names(),
      };
      return databaseOk ? c.json(body, 200) : c.json(body, 503);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/admin/manifest',
      tags: ['System'],
      summary: 'Active modules, navigation and UI slots for the admin shell',
      ...guard(),
      responses: { 200: jsonResponse(ManifestSchema, 'Admin manifest'), ...errorResponses(401) },
    }),
    (c) => {
      const cpt = c.get('cpt');
      const { permissions } = currentPrincipal(c);
      const visible = (permission: string | undefined) =>
        permission === undefined || isGranted(permissions, permission);

      const navigation: Array<AdminNavItem & { module: string }> = [];
      const slots: Record<string, Array<AdminSlotContribution & { module: string }>> = {};
      for (const [module, manifest] of manifests) {
        for (const item of manifest.navigation ?? []) {
          if (visible(item.permission)) navigation.push({ ...item, module });
        }
        for (const contribution of manifest.slots ?? []) {
          if (!visible(contribution.permission)) continue;
          const list = slots[contribution.slot] ?? [];
          list.push({ ...contribution, module });
          slots[contribution.slot] = list;
        }
      }
      navigation.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      for (const list of Object.values(slots)) list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

      return c.json(
        {
          version: CPT_VERSION,
          modules: cpt.modules.list().map(({ name, version, description }) => ({
            name,
            ...(version === undefined ? {} : { version }),
            ...(description === undefined ? {} : { description }),
          })),
          navigation,
          slots,
          permissions,
        },
        200,
      );
    },
  );
}

/** Publishes the OpenAPI 3.1 document and (optionally) an interactive API reference. */
export function registerApiDocs(app: CptRouter, config: ResolvedCptConfig): void {
  app.openAPIRegistry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });
  app.doc31('/openapi.json', {
    openapi: '3.1.0',
    info: {
      title: 'Captain API',
      version: CPT_VERSION,
      description:
        'Headless Content & Commerce. Routes reflect the modules enabled in cpt.config.ts.',
    },
    servers: [{ url: config.server.publicUrl }],
  });
  if (config.server.docs) {
    app.get('/docs', Scalar({ url: '/openapi.json', pageTitle: 'Captain API Reference' }));
  }
}
