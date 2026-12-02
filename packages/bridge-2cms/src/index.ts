import { defineModule } from '@cpt/core';

/**
 * @cpt/bridge-2cms: joins commerce and content into a 2cMS.
 *
 * Never enabled by hand: the kernel auto-activates it exactly when both `content` and `commerce`
 * are active (an explicit `modules: { 'bridge-2cms': false }` still wins). Because it is the only
 * package allowed to know about both domains, the domains themselves stay independent.
 *
 * Phase 1 ships the activation rule and dependency declaration. Phase 4 adds the ProductStory
 * link, event subscriptions, `?expand=content` and the Product Picker field type.
 */
export const bridge2cmsModule = defineModule({
  name: 'bridge-2cms',
  version: '0.1.0',
  description: 'Links commerce products to rich content entries when both modules are enabled.',
  dependsOn: ['content', 'commerce'],
  activation: ({ isEnabled }) => isEnabled('content') && isEnabled('commerce'),
});

export default bridge2cmsModule;
