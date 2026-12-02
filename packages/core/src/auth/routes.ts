import { getConnInfo } from '@hono/node-server/conninfo';
import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { pageSchema, paginationQuerySchema } from '../http/pagination.js';
import { errorResponses, jsonBody, jsonResponse } from '../http/problem.js';
import type { AppEnv, CptRouter } from '../http/types.js';
import { emailSchema, PrincipalSchema, passwordSchema, RoleSchema, UserSchema } from './dto.js';
import { currentPrincipal, guard } from './middleware.js';
import { FixedWindowRateLimiter } from './rate-limit.js';

const TokenResponseSchema = z
  .object({
    token: z.string(),
    expiresAt: z.string(),
    user: UserSchema,
  })
  .openapi('AccessToken');

const idParams = z.object({
  id: z
    .string()
    .min(1)
    .openapi({ param: { name: 'id', in: 'path' } }),
});

const roleNameSchema = z
  .string()
  .regex(
    /^[a-z][a-z0-9_-]{1,63}$/,
    'Role names are lowercase letters, digits, "_" or "-" (2-64 chars).',
  );

const CreateUserSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    displayName: z.string().trim().min(1).max(120).nullable().optional(),
    roleId: z.string().min(1),
  })
  .openapi('CreateUser');

const UpdateUserSchema = z
  .object({
    email: emailSchema.optional(),
    password: passwordSchema.optional(),
    displayName: z.string().trim().min(1).max(120).nullable().optional(),
    roleId: z.string().min(1).optional(),
    isActive: z.boolean().optional(),
  })
  .openapi('UpdateUser');

const RoleInputSchema = z
  .object({
    name: roleNameSchema,
    description: z.string().trim().max(500).nullable().optional(),
    permissions: z.array(z.string()).max(500),
  })
  .openapi('RoleInput');

const PermissionSchema = z
  .object({ key: z.string(), description: z.string(), module: z.string() })
  .openapi('Permission');

/** Mounts /admin/auth, /admin/users, /admin/roles and /admin/permissions. */
export function registerAuthRoutes(app: CptRouter): void {
  // ---- authentication ---------------------------------------------------------------------------

  app.openapi(
    createRoute({
      method: 'get',
      path: '/admin/auth/status',
      tags: ['Auth'],
      summary: 'Whether the first admin account has been created',
      responses: { 200: jsonResponse(z.object({ bootstrapped: z.boolean() }), 'Setup status') },
    }),
    async (c) => c.json({ bootstrapped: await c.get('cpt').auth.isBootstrapped() }, 200),
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/admin/auth/bootstrap',
      tags: ['Auth'],
      summary: 'Create the first super admin (only while no users exist)',
      request: {
        body: jsonBody(
          z.object({
            email: emailSchema,
            password: passwordSchema,
            displayName: z.string().trim().min(1).max(120).nullable().optional(),
          }),
        ),
      },
      responses: {
        201: jsonResponse(TokenResponseSchema, 'Super admin created and signed in'),
        ...errorResponses(400, 409),
      },
    }),
    async (c) => {
      const { user, token } = await c.get('cpt').auth.bootstrap(c.req.valid('json'));
      return c.json({ token: token.token, expiresAt: token.expiresAt.toISOString(), user }, 201);
    },
  );

  let limiter: FixedWindowRateLimiter | undefined;
  app.openapi(
    createRoute({
      method: 'post',
      path: '/admin/auth/login',
      tags: ['Auth'],
      summary: 'Sign in with email and password',
      request: {
        body: jsonBody(z.object({ email: emailSchema, password: z.string().min(1).max(1024) })),
      },
      responses: {
        200: jsonResponse(TokenResponseSchema, 'Signed in'),
        ...errorResponses(400, 401, 429),
      },
    }),
    async (c) => {
      const cpt = c.get('cpt');
      limiter ??= new FixedWindowRateLimiter(cpt.config.auth.loginRateLimit);
      const { email, password } = c.req.valid('json');
      const key = `${clientAddress(c)}|${email}`;
      limiter.hit(key);
      const { user, token } = await cpt.auth.login(email, password);
      limiter.reset(key);
      return c.json({ token: token.token, expiresAt: token.expiresAt.toISOString(), user }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/admin/auth/me',
      tags: ['Auth'],
      summary: 'The signed-in user, their role and effective permissions',
      ...guard(),
      responses: {
        200: jsonResponse(PrincipalSchema, 'Current principal'),
        ...errorResponses(401),
      },
    }),
    (c) => c.json(currentPrincipal(c), 200),
  );

  // ---- users ------------------------------------------------------------------------------------

  app.openapi(
    createRoute({
      method: 'get',
      path: '/admin/users',
      tags: ['Users'],
      summary: 'List admin users',
      ...guard('core.users.read'),
      request: { query: paginationQuerySchema.extend({ search: z.string().max(200).optional() }) },
      responses: {
        200: jsonResponse(pageSchema(UserSchema, 'UserPage'), 'A page of users'),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => c.json(await c.get('cpt').auth.listUsers(c.req.valid('query')), 200),
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/admin/users',
      tags: ['Users'],
      summary: 'Create an admin user',
      ...guard('core.users.write'),
      request: { body: jsonBody(CreateUserSchema) },
      responses: {
        201: jsonResponse(UserSchema, 'User created'),
        ...errorResponses(400, 401, 403, 404, 409),
      },
    }),
    async (c) => c.json(await c.get('cpt').auth.createUser(c.req.valid('json')), 201),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/admin/users/{id}',
      tags: ['Users'],
      summary: 'Get an admin user',
      ...guard('core.users.read'),
      request: { params: idParams },
      responses: { 200: jsonResponse(UserSchema, 'The user'), ...errorResponses(401, 403, 404) },
    }),
    async (c) => c.json(await c.get('cpt').auth.getUser(c.req.valid('param').id), 200),
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/admin/users/{id}',
      tags: ['Users'],
      summary: 'Update an admin user',
      ...guard('core.users.write'),
      request: { params: idParams, body: jsonBody(UpdateUserSchema) },
      responses: {
        200: jsonResponse(UserSchema, 'User updated'),
        ...errorResponses(400, 401, 403, 404, 409),
      },
    }),
    async (c) => {
      const actor = currentPrincipal(c);
      const user = await c
        .get('cpt')
        .auth.updateUser(c.req.valid('param').id, c.req.valid('json'), actor.user.id);
      return c.json(user, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/admin/users/{id}',
      tags: ['Users'],
      summary: 'Delete an admin user',
      ...guard('core.users.write'),
      request: { params: idParams },
      responses: { 204: { description: 'User deleted' }, ...errorResponses(401, 403, 404, 409) },
    }),
    async (c) => {
      await c.get('cpt').auth.deleteUser(c.req.valid('param').id, currentPrincipal(c).user.id);
      return c.body(null, 204);
    },
  );

  // ---- roles & permissions ----------------------------------------------------------------------

  app.openapi(
    createRoute({
      method: 'get',
      path: '/admin/permissions',
      tags: ['Roles'],
      summary: 'The permission catalogue of every active module',
      ...guard('core.roles.read'),
      responses: {
        200: jsonResponse(z.array(PermissionSchema), 'Permissions'),
        ...errorResponses(401, 403),
      },
    }),
    (c) => c.json(c.get('cpt').permissions.list(), 200),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/admin/roles',
      tags: ['Roles'],
      summary: 'List roles',
      ...guard('core.roles.read'),
      responses: { 200: jsonResponse(z.array(RoleSchema), 'Roles'), ...errorResponses(401, 403) },
    }),
    async (c) => c.json(await c.get('cpt').auth.listRoles(), 200),
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/admin/roles',
      tags: ['Roles'],
      summary: 'Create a role',
      ...guard('core.roles.write'),
      request: { body: jsonBody(RoleInputSchema) },
      responses: {
        201: jsonResponse(RoleSchema, 'Role created'),
        ...errorResponses(400, 401, 403, 409),
      },
    }),
    async (c) => c.json(await c.get('cpt').auth.createRole(c.req.valid('json')), 201),
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/admin/roles/{id}',
      tags: ['Roles'],
      summary: 'Update a role',
      ...guard('core.roles.write'),
      request: { params: idParams, body: jsonBody(RoleInputSchema.partial()) },
      responses: {
        200: jsonResponse(RoleSchema, 'Role updated'),
        ...errorResponses(400, 401, 403, 404, 409),
      },
    }),
    async (c) =>
      c.json(await c.get('cpt').auth.updateRole(c.req.valid('param').id, c.req.valid('json')), 200),
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/admin/roles/{id}',
      tags: ['Roles'],
      summary: 'Delete a role',
      ...guard('core.roles.write'),
      request: { params: idParams },
      responses: { 204: { description: 'Role deleted' }, ...errorResponses(401, 403, 404, 409) },
    }),
    async (c) => {
      await c.get('cpt').auth.deleteRole(c.req.valid('param').id);
      return c.body(null, 204);
    },
  );
}

/** Best-effort client address; falls back to a constant when not running on a Node socket. */
function clientAddress(c: Context<AppEnv>): string {
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown';
  }
}
