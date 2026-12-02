import type { ContentTypeInput } from '@cpt/content';

/** API id of the content type the bridge owns. */
export const STORY_TYPE = 'product-story';
/** Link relation between a commerce product and its story entry. */
export const STORY_RELATION = 'product-story';

/**
 * The ProductStory content type: editorial content for a product (copy, imagery, related
 * products). Declared in code and owned by bridge-2cms, so it cannot be edited (or broken) in the
 * Content-Type Builder, and it is re-applied idempotently on every boot.
 */
export const productStoryType: ContentTypeInput = {
  apiId: STORY_TYPE,
  pluralApiId: 'product-stories',
  displayName: 'Product story',
  description: 'Rich editorial content attached to a commerce product.',
  kind: 'collection',
  options: { draftAndPublish: true, localized: true, public: true },
  fields: [
    { name: 'headline', type: 'text', required: true, maxLength: 200 },
    { name: 'summary', type: 'text', multiline: true, maxLength: 1000 },
    { name: 'body', type: 'richtext', format: 'html' },
    { name: 'gallery', type: 'media', multiple: true, allowedTypes: ['image', 'video'] },
    { name: 'related', type: 'product-picker', multiple: true, max: 12, label: 'Related products' },
  ],
};
