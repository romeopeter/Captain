/**
 * Development entry point for the `cpt` CLI. Run through tsx with the `@cpt/source` condition so
 * workspace packages execute from their TypeScript sources (no build step while developing).
 * In production use the compiled binary instead: `npx cpt start` (preset via CPT_PRESET).
 *
 * Accepts `--preset <cms-only|commerce-only|full-2cms>` anywhere in the arguments, a portable
 * alternative to setting CPT_PRESET (works the same on Windows).
 */
import { runCli } from '@cpt/core/cli';

const args = process.argv.slice(2);
const at = args.indexOf('--preset');
if (at !== -1) {
  const preset = args[at + 1];
  if (preset === undefined) {
    process.stderr.write('--preset needs a value: cms-only, commerce-only or full-2cms\n');
    process.exit(2);
  }
  process.env.CPT_PRESET = preset;
  args.splice(at, 2);
}

process.exitCode = await runCli(args);
