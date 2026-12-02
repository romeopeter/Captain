/**
 * Development entry point for the `cpt` CLI. Run through tsx with the `@cpt/source` condition so
 * workspace packages execute from their TypeScript sources (no build step while developing).
 * In production use the compiled binary instead: `npx cpt start`.
 */
import { runCli } from '@cpt/core/cli';

process.exitCode = await runCli(process.argv.slice(2));
