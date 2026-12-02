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

export function cptVitestConfig() {
  return defineConfig({
    ssr: { resolve: { conditions } },
    test: {
      include: ['test/**/*.test.ts'],
      testTimeout: 30_000,
      hookTimeout: 60_000,
      pool: 'forks',
      execArgv: ['--conditions=@cpt/source'],
    },
  });
}
