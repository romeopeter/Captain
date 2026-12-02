import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  grantMatches,
  hashPassword,
  isGranted,
  ModuleError,
  needsRehash,
  PermissionRegistry,
  TokenService,
  UnauthorizedError,
  verifyPassword,
} from '../src/index.js';
import { createTestCaptain, type TestCaptain } from '../src/testing/index.js';
import { json } from './helpers.js';

describe('passwords', () => {
  it('hashes with scrypt and verifies in constant time', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(hash).toMatch(/^scrypt\$32768\$8\$1\$/);
    await expect(verifyPassword('correct horse battery staple', hash)).resolves.toBe(true);
    await expect(verifyPassword('wrong', hash)).resolves.toBe(false);
    await expect(verifyPassword('anything', 'not-a-hash')).resolves.toBe(false);
  });

  it('flags hashes made with weaker parameters for upgrade', async () => {
    const weak = await hashPassword('pw-pw-pw-pw', { N: 2 ** 10, r: 8, p: 1, keyLength: 64 });
    expect(needsRehash(weak)).toBe(true);
    expect(needsRehash(await hashPassword('pw-pw-pw-pw'))).toBe(false);
    await expect(verifyPassword('pw-pw-pw-pw', weak)).resolves.toBe(true);
  });
});

describe('TokenService', () => {
  const tokens = new TokenService({ secret: 's'.repeat(40), ttl: '1h', issuer: 'captain' });

  it('issues and verifies identity-only tokens', async () => {
    const { token, expiresAt } = await tokens.issue('usr_123');
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
    await expect(tokens.verify(token)).resolves.toMatchObject({ sub: 'usr_123' });
  });

  it('rejects tokens signed with another secret or already expired', async () => {
    const other = new TokenService({ secret: 'o'.repeat(40), ttl: '1h', issuer: 'captain' });
    const { token } = await other.issue('usr_123');
    await expect(tokens.verify(token)).rejects.toBeInstanceOf(UnauthorizedError);
    const expired = await new TokenService({
      secret: 's'.repeat(40),
      ttl: '0s',
      issuer: 'captain',
    }).issue('usr_1');
    await expect(tokens.verify(expired.token)).rejects.toBeInstanceOf(UnauthorizedError);
  });
});

describe('RBAC grants', () => {
  it('matches exact keys, namespace wildcards and *', () => {
    expect(grantMatches('*', 'commerce.products.write')).toBe(true);
    expect(grantMatches('commerce.*', 'commerce.products.write')).toBe(true);
    expect(grantMatches('commerce.products.*', 'commerce.products.write')).toBe(true);
    expect(grantMatches('commerce.*', 'content.entries.read')).toBe(false);
    expect(grantMatches('core.media.read', 'core.media.write')).toBe(false);
    expect(isGranted(['core.media.read', 'content.*'], 'content.entries.publish')).toBe(true);
  });

  it('validates grants against the registered catalogue', () => {
    const registry = new PermissionRegistry();
    registry.register('core', [{ key: 'core.media.read', description: '' }]);
    expect(registry.invalidGrants(['*', 'core.*', 'core.media.read'])).toEqual([]);
    expect(registry.invalidGrants(['commerce.*', 'core.media.delete', 'NOT VALID'])).toEqual([
      'commerce.*',
      'core.media.delete',
      'NOT VALID',
    ]);
    expect(() => registry.register('other', [{ key: 'core.media.read', description: '' }])).toThrow(
      ModuleError,
    );
    expect(() => registry.register('bad', [{ key: 'nodots', description: '' }])).toThrow(
      ModuleError,
    );
  });
});

describe('auth HTTP API', () => {
  let t: TestCaptain;
  let admin: string;

  beforeAll(async () => {
    t = await createTestCaptain({ auth: { loginRateLimit: { max: 3, windowSeconds: 60 } } });
  });
  afterAll(() => t.cleanup());

  it('bootstraps the first super admin exactly once', async () => {
    expect(await json(await t.request('/admin/auth/status'))).toEqual({ bootstrapped: false });
    admin = await t.superAdminToken();
    expect(await json(await t.request('/admin/auth/status'))).toEqual({ bootstrapped: true });
    const again = await t.request('/admin/auth/bootstrap', {
      method: 'POST',
      json: { email: 'second@example.com', password: 'another long password' },
    });
    expect(again.status).toBe(409);
    expect(again.headers.get('content-type')).toContain('application/problem+json');
  });

  it('signs in case-insensitively and rejects bad credentials uniformly', async () => {
    const ok = await t.request('/admin/auth/login', {
      method: 'POST',
      json: { email: 'ADMIN@example.com', password: 'correct horse battery staple' },
    });
    expect(ok.status).toBe(200);
    const body = await json<{ token: string; user: { email: string; lastLoginAt: string } }>(ok);
    expect(body.user.email).toBe('admin@example.com');
    expect(body.user.lastLoginAt).not.toBeNull();

    for (const credentials of [
      { email: 'admin@example.com', password: 'wrong password' },
      { email: 'nobody@example.com', password: 'whatever pw' },
    ]) {
      const response = await t.request('/admin/auth/login', { method: 'POST', json: credentials });
      expect(response.status).toBe(401);
      expect((await json<{ detail: string }>(response)).detail).toBe('Invalid email or password.');
    }
  });

  it('rate-limits repeated sign-in attempts', async () => {
    const attempt = () =>
      t.request('/admin/auth/login', {
        method: 'POST',
        json: { email: 'victim@example.com', password: 'guess' },
      });
    for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
    const limited = await attempt();
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('requires a valid bearer token', async () => {
    expect((await t.request('/admin/auth/me')).status).toBe(401);
    expect((await t.request('/admin/auth/me', { token: 'garbage' })).status).toBe(401);
    const me = await json<{ role: { name: string }; permissions: string[] }>(
      await t.request('/admin/auth/me', { token: admin }),
    );
    expect(me.role.name).toBe('super_admin');
    expect(me.permissions).toEqual(['*']);
  });

  it('enforces role permissions on every admin route', async () => {
    const role = await json<{ id: string }>(
      await t.request('/admin/roles', {
        method: 'POST',
        token: admin,
        json: { name: 'media-editor', description: 'Media only', permissions: ['core.media.*'] },
      }),
    );
    const created = await t.request('/admin/users', {
      method: 'POST',
      token: admin,
      json: { email: 'editor@example.com', password: 'editor password!', roleId: role.id },
    });
    expect(created.status).toBe(201);
    const editorId = (await json<{ id: string }>(created)).id;

    const login = await json<{ token: string }>(
      await t.request('/admin/auth/login', {
        method: 'POST',
        json: { email: 'editor@example.com', password: 'editor password!' },
      }),
    );
    expect((await t.request('/admin/media', { token: login.token })).status).toBe(200);
    const forbidden = await t.request('/admin/users', { token: login.token });
    expect(forbidden.status).toBe(403);
    expect((await json<{ detail: string }>(forbidden)).detail).toContain('core.users.read');

    const manifest = await json<{ navigation: { id: string }[] }>(
      await t.request('/admin/manifest', { token: login.token }),
    );
    expect(manifest.navigation.map((item) => item.id)).toEqual(['core.dashboard', 'core.media']);

    // Deactivation takes effect immediately, even for already-issued tokens.
    await t.request(`/admin/users/${editorId}`, {
      method: 'PATCH',
      token: admin,
      json: { isActive: false },
    });
    expect((await t.request('/admin/media', { token: login.token })).status).toBe(401);
  });

  it('protects the last super admin and the caller themselves', async () => {
    const me = await json<{ user: { id: string } }>(
      await t.request('/admin/auth/me', { token: admin }),
    );
    const self = await t.request(`/admin/users/${me.user.id}`, { method: 'DELETE', token: admin });
    expect(self.status).toBe(409);
    const roles = await json<{ id: string; name: string }[]>(
      await t.request('/admin/roles', { token: admin }),
    );
    const editorRole = roles.find((role) => role.name === 'media-editor');
    const demote = await t.request(`/admin/users/${me.user.id}`, {
      method: 'PATCH',
      token: admin,
      json: { roleId: editorRole?.id },
    });
    expect(demote.status).toBe(409);
    expect((await json<{ detail: string }>(demote)).detail).toContain(
      'at least one active super admin',
    );
  });

  it('validates roles and their grants', async () => {
    const unknown = await t.request('/admin/roles', {
      method: 'POST',
      token: admin,
      json: { name: 'bogus', permissions: ['commerce.*'] },
    });
    expect(unknown.status).toBe(400);
    expect((await json<{ issues: { message: string }[] }>(unknown)).issues[0]?.message).toContain(
      'commerce.*',
    );

    const roles = await json<{ id: string; name: string; isSystem: boolean }[]>(
      await t.request('/admin/roles', { token: admin }),
    );
    const system = roles.find((role) => role.isSystem);
    expect(
      (
        await t.request(`/admin/roles/${system?.id}`, {
          method: 'PATCH',
          token: admin,
          json: { permissions: [] },
        })
      ).status,
    ).toBe(409);
    const editorRole = roles.find((role) => role.name === 'media-editor');
    expect(
      (await t.request(`/admin/roles/${editorRole?.id}`, { method: 'DELETE', token: admin }))
        .status,
    ).toBe(409);

    const permissions = await json<{ key: string }[]>(
      await t.request('/admin/permissions', { token: admin }),
    );
    expect(permissions.map((p) => p.key)).toContain('core.webhooks.write');
  });

  it('rejects duplicate emails and lists users with search', async () => {
    const roles = await json<{ id: string }[]>(await t.request('/admin/roles', { token: admin }));
    const duplicate = await t.request('/admin/users', {
      method: 'POST',
      token: admin,
      json: { email: 'Editor@Example.com', password: 'some password!', roleId: roles[0]?.id },
    });
    expect(duplicate.status).toBe(409);
    const page = await json<{ items: { email: string }[]; total: number }>(
      await t.request('/admin/users?search=EDITOR&pageSize=10', { token: admin }),
    );
    expect(page.total).toBe(1);
    expect(page.items[0]?.email).toBe('editor@example.com');
  });
});
