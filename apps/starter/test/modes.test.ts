import { fileURLToPath } from 'node:url';
import { loadConfig } from '@cpt/core';
import { createTestCaptain } from '@cpt/core/testing';
import { describe, expect, it } from 'vitest';

const appRoot = fileURLToPath(new URL('..', import.meta.url));

/**
 * The same kernel, four products: these tests boot Captain with the *real* module packages
 * resolved from this app's dependencies, exactly as `cpt start` does.
 */
describe.each([
  { mode: 'core-only', modules: { content: false, commerce: false }, active: [] },
  { mode: 'cms-only', modules: { content: true, commerce: false }, active: ['content'] },
  { mode: 'commerce-only', modules: { content: false, commerce: true }, active: ['commerce'] },
  {
    mode: 'full-2cms',
    modules: { content: true, commerce: true },
    active: ['content', 'commerce', 'bridge-2cms'],
  },
])('$mode', ({ modules, active }) => {
  it('activates exactly the configured modules', async () => {
    const t = await createTestCaptain({ modules }, { moduleRoot: appRoot });
    try {
      expect(t.captain.modules).toEqual(active);
      const manifest = (await (
        await t.request('/admin/manifest', { token: await t.superAdminToken() })
      ).json()) as { modules: { name: string }[] };
      expect(manifest.modules.map((module) => module.name)).toEqual(active);
      expect((await t.request('/health')).status).toBe(200);
    } finally {
      await t.cleanup();
    }
  });
});

describe('cpt.config.ts', () => {
  it('enables both modules by default', async () => {
    const { config } = await loadConfig({ cwd: appRoot });
    expect(config.modules).toMatchObject({
      content: process.env.CPT_CONTENT === undefined ? true : expect.any(Boolean),
      commerce: process.env.CPT_COMMERCE === undefined ? true : expect.any(Boolean),
    });
  });
});
