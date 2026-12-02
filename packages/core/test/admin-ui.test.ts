import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveConfig } from '../src/config/resolve-config.js';
import { createTempDir, createTestCaptain, type TestCaptain } from '../src/testing/index.js';

const INDEX = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <script type="module" crossorigin src="./assets/index-abc123.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>`;

function fakeBuild(): { path: string; cleanup(): void } {
  const dir = createTempDir('cpt-admin-');
  mkdirSync(join(dir.path, 'assets'));
  writeFileSync(join(dir.path, 'index.html'), INDEX);
  writeFileSync(
    join(dir.path, 'assets', 'index-abc123.js'),
    `console.log(${JSON.stringify('x'.repeat(4000))});`,
  );
  writeFileSync(join(dir.path, 'assets', 'index-abc123.js.map'), '{}');
  writeFileSync(join(dir.path, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  return dir;
}

describe('admin UI serving', () => {
  let t: TestCaptain;
  let build: ReturnType<typeof fakeBuild>;

  beforeAll(async () => {
    build = fakeBuild();
    t = await createTestCaptain({
      admin: { enabled: true, path: '/console', distDir: build.path },
    });
  });
  afterAll(async () => {
    await t.cleanup();
    build.cleanup();
  });

  it('serves index.html for client-side routes with the mount path injected', async () => {
    for (const path of [
      '/console/',
      '/console/commerce/orders/ord_123',
      '/console/content/builder',
    ]) {
      const response = await t.request(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/html');
      expect(response.headers.get('cache-control')).toBe('no-cache');
      const html = await response.text();
      expect(html).toContain('<base href="/console/" />');
      expect(html).toContain('<meta name="cpt-admin-path" content="/console" />');
    }
  });

  it('redirects the bare mount path and the site root to the admin', async () => {
    expect((await t.request('/console')).headers.get('location')).toBe('/console/');
    const root = await t.request('/');
    expect(root.status).toBe(302);
    expect(root.headers.get('location')).toBe('/console/');
  });

  it('serves hashed assets immutably, gzipped on request, with ETags', async () => {
    const response = await t.request('/console/assets/index-abc123.js', {
      headers: { 'accept-encoding': 'gzip, br' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(response.headers.get('content-encoding')).toBe('gzip');
    expect(gunzipSync(new Uint8Array(await response.arrayBuffer())).toString()).toContain(
      'console.log',
    );

    const etag = response.headers.get('etag') as string;
    const cached = await t.request('/console/assets/index-abc123.js', {
      headers: { 'if-none-match': etag },
    });
    expect(cached.status).toBe(304);

    const favicon = await t.request('/console/favicon.svg');
    expect(favicon.headers.get('content-type')).toBe('image/svg+xml');
    expect(favicon.headers.get('cache-control')).toBe('public, max-age=300');
  });

  it('never serves source maps, missing assets or files outside the build', async () => {
    expect((await t.request('/console/assets/index-abc123.js.map')).status).toBe(404);
    expect((await t.request('/console/assets/index-old999.js')).status).toBe(404);
    const traversal = await t.request('/console/..%2F..%2Fpackage.json');
    expect(await traversal.text()).not.toContain('"name"');
  });

  it('leaves the API untouched', async () => {
    expect((await t.request('/health')).status).toBe(200);
    expect((await t.request('/admin/nope')).headers.get('content-type')).toContain('problem+json');
  });
});

describe('admin UI configuration', () => {
  it('defaults to /app, honours env vars, and is off in tests unless enabled', () => {
    expect(resolveConfig({}, { env: {} }).admin).toEqual({
      enabled: true,
      path: '/app',
      distDir: undefined,
    });
    expect(resolveConfig({ env: 'test' }, { env: {} }).admin.enabled).toBe(false);
    expect(
      resolveConfig({}, { env: { CPT_ADMIN: 'false', CPT_ADMIN_PATH: '/studio' } }).admin,
    ).toMatchObject({
      enabled: false,
      path: '/studio',
    });
  });

  it('rejects mount paths that collide with the API', () => {
    expect(() => resolveConfig({ admin: { path: '/admin' } }, { env: {} })).toThrow(/API prefixes/);
    expect(() => resolveConfig({}, { env: { CPT_ADMIN_PATH: '/store/admin' } })).toThrow(
      /CPT_ADMIN_PATH/,
    );
  });

  it('explains how to build the admin when it is installed but not built', async () => {
    const empty = createTempDir('cpt-admin-empty-');
    const t = await createTestCaptain({ admin: { enabled: true, distDir: empty.path } });
    try {
      const response = await t.request('/app/settings');
      expect(response.status).toBe(503);
      expect(await response.text()).toContain('npm run build -w @cpt/admin-shell');
      expect((await t.request('/')).status).toBe(404);
    } finally {
      await t.cleanup();
      empty.cleanup();
    }
  });
});
