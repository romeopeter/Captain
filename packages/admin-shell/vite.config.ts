import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/** Where the Captain API runs during `npm run dev` (the admin dev server proxies to it). */
const api = process.env.CPT_API_URL ?? `http://localhost:${process.env.PORT ?? 9000}`;
const proxied = ['/admin', '/api', '/store', '/uploads', '/health', '/openapi.json', '/docs'];

export default defineConfig(({ command }) => ({
  // Production builds use relative asset URLs: Captain serves them under any `admin.path` and
  // injects a matching <base href>. The dev server mirrors the default mount path.
  base: command === 'build' ? './' : '/app/',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: Number(process.env.CPT_ADMIN_DEV_PORT ?? 5173),
    proxy: Object.fromEntries(proxied.map((path) => [path, { target: api, changeOrigin: true }])),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    chunkSizeWarningLimit: 900,
  },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['test/setup.ts'],
    // Real Captain servers (CMS-only, commerce-only, full 2cMS) boot once in Node, outside jsdom;
    // the UI under test talks to them over HTTP exactly as it does in production.
    globalSetup: ['test/global-setup.ts'],
    // Full UI workflows against real servers; generous for runs alongside the whole monorepo's tests.
    testTimeout: 60_000,
    // Turborepo runs all packages' tests at once: see TEST_WORKERS in vitest.shared.ts.
    maxWorkers: Math.max(2, Math.floor(availableParallelism() / 4)),
    hookTimeout: 60_000,
  },
  ssr: { resolve: { conditions: ['@cpt/source', 'node', 'development|production'] } },
}));
