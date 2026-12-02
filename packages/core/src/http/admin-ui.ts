import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, join, relative, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Context } from 'hono';
import type { Logger } from '../kernel/logger.js';
import type { AppEnv, CptRouter } from './types.js';

/** The npm package that ships the built admin SPA. */
export const ADMIN_SHELL_PACKAGE = '@cpt/admin-shell';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.map', '.svg', '.txt']);

interface Asset {
  body: Uint8Array;
  gzip: Uint8Array | undefined;
  contentType: string;
  etag: string;
  /** Vite emits content-hashed names under `assets/`: cacheable forever. */
  immutable: boolean;
}

export interface AdminAssets {
  dir: string;
  files: ReadonlyMap<string, Asset>;
  /** index.html, prepared for one mount path. */
  index: Asset;
}

function toAsset(path: string, body: Uint8Array): Asset {
  const extension = extname(path).toLowerCase();
  return {
    body,
    gzip:
      COMPRESSIBLE.has(extension) && body.byteLength > 1024
        ? gzipSync(body, { level: 9 })
        : undefined,
    contentType: CONTENT_TYPES[extension] ?? 'application/octet-stream',
    etag: `"${createHash('sha1').update(body).digest('base64url')}"`,
    immutable: path.startsWith('assets/'),
  };
}

async function walk(dir: string, root = dir): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full, root)));
    else if (entry.isFile()) files.push(relative(root, full).split(sep).join('/'));
  }
  return files;
}

/**
 * Finds the built admin: an explicit `admin.distDir`, else `@cpt/admin-shell/dist` resolved from the
 * application root (then from core itself, which covers monorepo setups). Core never imports the admin
 * package; it only serves its static files, so the admin stays an optional install.
 */
export function locateAdminDist(options: { distDir?: string; root: string }): string | undefined {
  if (options.distDir !== undefined) return options.distDir;
  for (const base of [join(options.root, 'package.json'), import.meta.url]) {
    try {
      const manifest = createRequire(base).resolve(`${ADMIN_SHELL_PACKAGE}/package.json`);
      return join(dirname(manifest), 'dist');
    } catch {
      // not resolvable from here
    }
  }
  return undefined;
}

/**
 * Loads every file of the built admin into memory (a few hundred KB, gzipped once at boot).
 * Serving from a map means request paths are never joined onto the filesystem: no traversal.
 *
 * `index.html` gets the mount path injected (`<base href>` and a meta tag), so one build works at
 * any `admin.path`: Vite builds with relative asset URLs.
 */
export async function loadAdminAssets(
  dir: string,
  mountPath: string,
): Promise<AdminAssets | undefined> {
  if (!existsSync(join(dir, 'index.html'))) return undefined;
  const files = new Map<string, Asset>();
  for (const path of await walk(dir)) {
    if (path === 'index.html' || path.endsWith('.map')) continue;
    files.set(path, toAsset(path, new Uint8Array(await readFile(join(dir, path)))));
  }
  const html = await readFile(join(dir, 'index.html'), 'utf8');
  const base = `${mountPath}/`;
  const injected = html.replace(
    /<head>/i,
    `<head>\n    <base href="${base}" />\n    <meta name="cpt-admin-path" content="${mountPath}" />`,
  );
  return { dir, files, index: toAsset('index.html', new TextEncoder().encode(injected)) };
}

function send(c: Context<AppEnv>, asset: Asset, cacheControl: string): Response {
  const headers: Record<string, string> = {
    'content-type': asset.contentType,
    'cache-control': cacheControl,
    etag: asset.etag,
    vary: 'accept-encoding',
  };
  if (c.req.header('if-none-match') === asset.etag) return c.body(null, 304, headers);
  const acceptsGzip = /\bgzip\b/.test(c.req.header('accept-encoding') ?? '');
  if (asset.gzip !== undefined && acceptsGzip) {
    headers['content-encoding'] = 'gzip';
    return c.body(asset.gzip as Uint8Array<ArrayBuffer>, 200, headers);
  }
  return c.body(asset.body as Uint8Array<ArrayBuffer>, 200, headers);
}

/**
 * Serves the admin SPA at `mountPath`:
 *  - `/app` redirects to `/app/`, and `/` redirects to the admin;
 *  - hashed files under `assets/` are cached for a year;
 *  - any other GET under the mount path returns index.html (client-side routing), never cached.
 */
export function registerAdminUi(app: CptRouter, mountPath: string, assets: AdminAssets): void {
  app.get('/', (c) => c.redirect(`${mountPath}/`, 302));
  app.get(mountPath, (c) => c.redirect(`${mountPath}/`, 301));
  app.get(`${mountPath}/*`, (c) => {
    const path = decodeURIComponent(c.req.path.slice(mountPath.length + 1));
    const asset = assets.files.get(path);
    if (asset !== undefined) {
      return send(
        c,
        asset,
        asset.immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
      );
    }
    // A missing hashed asset is a stale tab after a deploy: a 404, not the HTML shell.
    if (path.startsWith('assets/')) return c.notFound();
    return send(c, assets.index, 'no-cache');
  });
}

/** Shown at the mount path when the admin is enabled but not built (development). */
export function registerAdminUnavailable(app: CptRouter, mountPath: string, logger: Logger): void {
  logger.info(
    { path: mountPath },
    `Admin UI assets not found. Build them with "npm run build -w ${ADMIN_SHELL_PACKAGE}", or run its dev server.`,
  );
  const page = (c: Context<AppEnv>) =>
    c.html(
      `<!doctype html><meta charset="utf-8"><title>Captain admin</title>` +
        `<body style="font:14px system-ui;max-width:36rem;margin:4rem auto;line-height:1.5">` +
        `<h1 style="font-size:18px">The Captain admin is not built</h1>` +
        `<p>Run <code>npm run build -w ${ADMIN_SHELL_PACKAGE}</code> and restart, or start the admin dev server with ` +
        `<code>npm run dev -w ${ADMIN_SHELL_PACKAGE}</code>. The API is available at <a href="/docs">/docs</a>.</p>`,
      503,
      { 'cache-control': 'no-store' },
    );
  app.get(mountPath, page);
  app.get(`${mountPath}/*`, page);
}
