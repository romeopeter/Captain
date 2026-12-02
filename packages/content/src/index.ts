import { defineModule } from '@cpt/core';

/**
 * @cpt/content: the opt-in headless CMS engine.
 *
 * Enabled with `modules: { content: true }` in cpt.config.ts. The kernel loads this package only
 * when the module is enabled; when it is disabled, none of its code, tables, routes or admin UI
 * exist in the running process.
 *
 * Phase 1 ships the module manifest so the kernel's toggle and lifecycle machinery is exercised
 * end-to-end. Phase 2 adds the dynamic content-type engine, dynamic zones, i18n and draft/publish.
 */
export const contentModule = defineModule({
  name: 'content',
  version: '0.1.0',
  description:
    'Headless CMS: dynamic content types, dynamic zones, localization and draft/publish workflows.',
});

export default contentModule;
