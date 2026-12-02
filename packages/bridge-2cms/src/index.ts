import { commerceSchema } from '@cpt/commerce';
import { contentSchema } from '@cpt/content';
import { defineLink, defineModule } from '@cpt/core';
import { contentExpander } from './expansion.js';
import { type BridgeOptions, bridgeOptionsSchema } from './options.js';
import { productLoader, productPickerField } from './product-picker.js';
import { registerBridgeRoutes } from './routes.js';
import { StoryService } from './stories.js';
import { productStoryType, STORY_RELATION } from './story-type.js';
// Type augmentations (module options, services) for consumers of this package.
import './augment.js';

/** commerce product -> content entry, at most one story per product and vice versa. */
export const productStoryLink = defineLink({
  name: STORY_RELATION,
  source: { module: 'commerce', type: 'product' },
  target: { module: 'content', type: 'content.entry' },
  cardinality: 'one-to-one',
  description: "A product's editorial story.",
});

/**
 * @cpt/bridge-2cms: the only package that knows both commerce and content.
 *
 * The kernel activates it automatically when both modules are enabled. It:
 *  - registers the Product Picker field type and its `product` loader into content;
 *  - owns the ProductStory content type and keeps one story per product (via the link registry);
 *  - registers the `content` product expansion (`/store/products?expand=content`).
 * Content and commerce never import each other; everything flows through extension points.
 */
export const bridge2cmsModule = defineModule<BridgeOptions>({
  name: 'bridge-2cms',
  version: '0.1.0',
  description:
    'Links commerce products to rich content: product stories, ?expand=content, and the Product Picker field.',
  dependsOn: ['content', 'commerce'],
  activation: ({ isEnabled }) => isEnabled('content') && isEnabled('commerce'),
  options: bridgeOptionsSchema,
  links: [productStoryLink],
  admin: {
    slots: [
      {
        slot: 'product.detail.tabs',
        id: 'bridge.story',
        label: 'Story',
        order: 30,
        permission: 'content.entries.read',
      },
      {
        slot: 'content.field.types',
        id: 'bridge.product-picker',
        label: 'Product picker',
        permission: 'content.types.read',
        meta: { fieldType: 'product-picker' },
      },
    ],
  },

  async register(ctx) {
    const commerceTables = ctx.db.schema(commerceSchema);
    const contentTables = ctx.db.schema(contentSchema);
    const schema = ctx.services.resolve('content.schema');
    const entries = ctx.services.resolve('content.entries');
    const catalog = ctx.services.resolve('commerce.catalog');

    ctx.services
      .resolve('content.fieldTypes')
      .register(productPickerField({ db: ctx.db, tables: commerceTables }), 'bridge-2cms');
    entries.loaders.register('product', productLoader(catalog), 'bridge-2cms');
    await schema.ensureType(productStoryType, 'bridge-2cms');

    const stories = new StoryService({
      db: ctx.db,
      core: ctx.tables,
      commerce: commerceTables,
      links: ctx.links,
      entries,
      options: ctx.module.options,
      logger: ctx.logger,
    });
    stories.listen(ctx.events);
    ctx.services.register('bridge.stories', stories, 'bridge-2cms');

    catalog.expansions.register(
      'content',
      contentExpander({ db: ctx.db, core: ctx.tables, content: contentTables, schema, entries }),
      'bridge-2cms',
    );
  },

  routes(router, ctx) {
    registerBridgeRoutes(router, ctx.services.resolve('bridge.stories'));
  },
});

export default bridge2cmsModule;

export { contentExpander } from './expansion.js';
export { type BridgeOptions, type BridgeOptionsInput, bridgeOptionsSchema } from './options.js';
export { productLoader, productPickerField } from './product-picker.js';
export { StoryService } from './stories.js';
export { productStoryType, STORY_RELATION, STORY_TYPE } from './story-type.js';
