import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestCaptain, type TestCaptain } from '../src/testing/index.js';
import { json } from './helpers.js';

describe('HTTP layer', () => {
  let t: TestCaptain;

  beforeAll(async () => {
    t = await createTestCaptain({ server: { cors: { origins: ['https://admin.example.com'] } } });
  });
  afterAll(() => t.cleanup());

  it('publishes an OpenAPI 3.1 document generated from the route schemas', async () => {
    const doc = await json<{
      openapi: string;
      paths: Record<string, unknown>;
      components: { securitySchemes: Record<string, unknown>; schemas: Record<string, unknown> };
    }>(await t.request('/openapi.json'));
    expect(doc.openapi).toBe('3.1.0');
    for (const path of [
      '/admin/auth/login',
      '/admin/users',
      '/admin/media',
      '/admin/webhooks',
      '/admin/manifest',
      '/health',
    ]) {
      expect(doc.paths, path).toHaveProperty([path]);
    }
    expect(doc.components.securitySchemes).toHaveProperty('bearerAuth');
    expect(doc.components.schemas).toHaveProperty('Problem');
    const docs = await t.request('/docs');
    expect(docs.status).toBe(200);
    expect(docs.headers.get('content-type')).toContain('text/html');
  });

  it('answers unknown routes and invalid input with RFC 9457 problems', async () => {
    const missing = await t.request('/nope');
    expect(missing.status).toBe(404);
    expect(missing.headers.get('content-type')).toContain('application/problem+json');
    expect(await json(missing)).toMatchObject({ code: 'not_found', status: 404 });

    const invalid = await t.request('/admin/auth/login', {
      method: 'POST',
      json: { email: 'not-an-email' },
    });
    expect(invalid.status).toBe(400);
    const problem = await json<{ code: string; issues: { path: string }[]; instance: string }>(
      invalid,
    );
    expect(problem.code).toBe('validation_failed');
    expect(problem.issues.map((issue) => issue.path).sort()).toEqual(['email', 'password']);
    expect(problem.instance).toMatch(/^urn:cpt:request:/);
  });

  it('tags responses with a request id and security headers', async () => {
    const response = await t.request('/health');
    expect(response.headers.get('x-request-id')).toBeTruthy();
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN');
  });

  it('applies the configured CORS policy', async () => {
    const preflight = await t.request('/admin/auth/me', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://admin.example.com',
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization',
      },
    });
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://admin.example.com');
    const foreign = await t.request('/health', { headers: { origin: 'https://evil.example.com' } });
    expect(foreign.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('limits request bodies', async () => {
    const response = await t.request('/admin/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(2 * 1024 * 1024) },
      body: JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(2 * 1024 * 1024) }),
    });
    expect(response.status).toBe(413);
  });

  it('reports liveness and readiness', async () => {
    expect((await t.request('/health/live')).status).toBe(200);
    expect(await json(await t.request('/health'))).toMatchObject({
      status: 'ok',
      database: { dialect: 'sqlite', ok: true },
      events: { driver: 'memory' },
      modules: [],
    });
  });

  it('listens on a real socket and shuts down gracefully', async () => {
    const server = await t.captain.listen({ port: 0, host: '127.0.0.1' });
    const response = await fetch(`${server.url}/health/live`);
    expect(response.status).toBe(200);
    await server.close();
  });
});
