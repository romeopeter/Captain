import type { BridgeOptionsInput } from './options.js';
import type { StoryService } from './stories.js';

declare module '@cpt/core' {
  interface CptModuleOptions {
    'bridge-2cms': BridgeOptionsInput;
  }

  interface CptServices {
    'bridge.stories': StoryService;
  }
}
