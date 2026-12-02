import { fileURLToPath } from 'node:url';
import { z } from '@hono/zod-openapi';
import { type CptModule, defineLink, defineModule } from '../../src/index.js';

const migrations = {
  sqlite: fileURLToPath(new URL('./migrations/sqlite', import.meta.url)),
  postgres: fileURLToPath(new URL('./migrations/postgres', import.meta.url)),
};

/** Records lifecycle calls so tests can assert ordering. */
export function lifecycleRecorder() {
  const calls: string[] = [];
  const hooks = (name: string) => ({
    register: () => {
      calls.push(`${name}:register`);
    },
    boot: () => {
      calls.push(`${name}:boot`);
    },
    shutdown: () => {
      calls.push(`${name}:shutdown`);
    },
  });
  return { calls, hooks };
}

export function fixtureModules(recorder = lifecycleRecorder()) {
  const content = defineModule<{ defaultLocale: string }>({
    name: 'content',
    version: '0.0.0-test',
    description: 'Fixture content module',
    options: z.object({ defaultLocale: z.string().min(2).default('en') }),
    migrations,
    permissions: [{ key: 'content.entries.read', description: 'Read entries' }],
    admin: {
      navigation: [
        {
          id: 'content.entries',
          label: 'Content',
          path: '/content',
          permission: 'content.entries.read',
          order: 10,
        },
      ],
      slots: [{ slot: 'content.field.types', id: 'content.text', label: 'Text' }],
    },
    ...recorder.hooks('content'),
    routes(router, ctx) {
      router.get('/api/content/_ping', (c) =>
        c.json({ module: 'content', locale: ctx.module.options.defaultLocale }),
      );
    },
  });

  const commerce = defineModule({
    name: 'commerce',
    version: '0.0.0-test',
    permissions: [{ key: 'commerce.products.read', description: 'Read products' }],
    admin: {
      navigation: [
        { id: 'commerce.products', label: 'Products', path: '/commerce/products', order: 20 },
      ],
      slots: [{ slot: 'dashboard.widgets', id: 'commerce.sales', label: 'Sales' }],
    },
    ...recorder.hooks('commerce'),
    routes(router) {
      router.get('/store/_ping', (c) => c.json({ module: 'commerce' }));
    },
  });

  const bridge = defineModule({
    name: 'bridge-2cms',
    dependsOn: ['content', 'commerce'],
    activation: ({ isEnabled }) => isEnabled('content') && isEnabled('commerce'),
    links: [
      defineLink({
        name: 'product-story',
        source: { module: 'commerce', type: 'product' },
        target: { module: 'content', type: 'content.entry' },
        cardinality: 'one-to-one',
      }),
    ],
    admin: { slots: [{ slot: 'product.detail.tabs', id: 'bridge.story', label: 'Story' }] },
    ...recorder.hooks('bridge-2cms'),
  });

  const sources: Record<string, CptModule> = {
    content: content as unknown as CptModule,
    commerce,
    'bridge-2cms': bridge,
  };
  return { content, commerce, bridge, sources, recorder };
}
