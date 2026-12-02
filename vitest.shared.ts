import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

/**
 * Shared Vitest setup.
 *
 * The `@cpt/source` export condition makes workspace packages resolve to their TypeScript sources,
 * so tests never depend on a prior build. `execArgv` applies the same condition to Node's own
 * resolver (the kernel uses it to load module packages at runtime). The `module` condition is
 * deliberately absent: some packages (e.g. the AWS SDK) point it at bundler-only builds that Node
 * cannot execute.
 */
const conditions = ['@cpt/source', 'node', 'development|production'];

/**
 * Workers per package. Turborepo runs every package's tests (and builds) in parallel, so letting
 * each Vitest take every core oversubscribes the machine many times over: memory-hard scrypt
 * hashes and database boots then crawl past their timeouts. A quarter of the cores per package
 * keeps the whole pipeline within the machine, on laptops and 4-vCPU CI runners alike.
 */
export const TEST_WORKERS = Math.max(2, Math.floor(availableParallelism() / 4));

export function cptVitestConfig() {
  return defineConfig({
    ssr: { resolve: { conditions } },
    test: {
      include: ['test/**/*.test.ts'],
      // Safety nets, not performance assertions: generous enough for the whole monorepo's tests
      // running in parallel (including database boots and migrations on a real PostgreSQL).
      testTimeout: 60_000,
      hookTimeout: 120_000,
      pool: 'forks',
      maxWorkers: TEST_WORKERS,
      execArgv: ['--conditions=@cpt/source'],
    },
  });
}
