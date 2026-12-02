/**
 * Loads demo data for the active preset: `npm run seed -w @cpt/starter [-- --preset cms-only]`.
 * Idempotent (safe to run twice). Refuses to run in production unless `--force` is given.
 */
import { fileURLToPath } from 'node:url';
import { createCaptain, loadConfig } from '@cpt/core';
import { seedDemo } from '../seed/demo.ts';

const args = process.argv.slice(2);
const at = args.indexOf('--preset');
if (at !== -1 && args[at + 1]) process.env.CPT_PRESET = args[at + 1];

const root = fileURLToPath(new URL('..', import.meta.url));
const { config } = await loadConfig({ cwd: root });
const captain = await createCaptain({
  ...config,
  root: config.root ?? root,
  admin: { ...config.admin, enabled: false },
});
try {
  if (captain.config.env === 'production' && !args.includes('--force')) {
    process.stderr.write(
      'Refusing to seed demo data in production. Pass --force if you really mean it.\n',
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `Seeding demo data (modules: ${captain.modules.join(', ') || 'core only'})\n`,
    );
    const report = await seedDemo(captain, (message) => process.stdout.write(`  ${message}\n`));
    if (report.content === 'skipped' || report.commerce === 'skipped')
      process.stdout.write('  (already seeded parts were skipped)\n');
    process.stdout.write('Done. Open http://localhost:9000/app\n');
  }
} finally {
  await captain.close();
}
