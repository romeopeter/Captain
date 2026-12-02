import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { type CliIo, runCli } from '../src/cli.js';
import { createTempDir } from '../src/testing/index.js';

function io(cwd: string, env: Record<string, string | undefined> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const value: CliIo = {
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    cwd,
    env,
  };
  return { io: value, out, err };
}

describe('cpt CLI', () => {
  const dir = createTempDir('cpt-cli-');
  const dbUrl = pathToFileURL(join(dir.path, 'cli.db')).href;
  writeFileSync(
    join(dir.path, 'cpt.config.mjs'),
    `export default { env: 'test', database: { url: ${JSON.stringify(dbUrl)} }, auth: { jwtSecret: '${'k'.repeat(40)}' } };\n`,
  );
  afterAll(() => dir.cleanup());

  it('prints help and version', async () => {
    const help = io(dir.path);
    expect(await runCli(['help'], help.io)).toBe(0);
    expect(help.out.join('\n')).toContain('Usage: cpt <command>');
    const version = io(dir.path);
    expect(await runCli(['--version'], version.io)).toBe(0);
    expect(version.out).toEqual(['0.1.0']);
  });

  it('rejects unknown commands and flags', async () => {
    expect(await runCli(['launch'], io(dir.path).io)).toBe(2);
    const badFlag = io(dir.path);
    expect(await runCli(['migrate', '--nope'], badFlag.io)).toBe(1);
  });

  it('migrates the configured database', async () => {
    const run = io(dir.path);
    expect(await runCli(['migrate'], run.io)).toBe(0);
    expect(run.out.join('')).toContain('Migrations up to date for: core');
  });

  it('creates admin users', async () => {
    const missing = io(dir.path);
    expect(await runCli(['user:create', '--email', 'ops@example.com'], missing.io)).toBe(2);

    const created = io(dir.path, { CPT_ADMIN_PASSWORD: 'a strong password' });
    expect(
      await runCli(['user:create', '--email', 'ops@example.com', '--name', 'Ops'], created.io),
    ).toBe(0);
    expect(created.out.join('')).toMatch(
      /Created ops@example.com \(usr_\w+\) with role super_admin/,
    );

    const duplicate = io(dir.path, { CPT_ADMIN_PASSWORD: 'a strong password' });
    expect(await runCli(['user:create', '--email', 'ops@example.com'], duplicate.io)).toBe(1);
    expect(duplicate.err.join('')).toContain('already exists');

    const badRole = io(dir.path, { CPT_ADMIN_PASSWORD: 'a strong password' });
    expect(
      await runCli(['user:create', '--email', 'x@example.com', '--role', 'ghost'], badRole.io),
    ).toBe(2);
  });
});
