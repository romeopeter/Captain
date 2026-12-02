import { z } from 'zod';

/** Options for `modules['bridge-2cms']` (the bridge is auto-activated with these defaults). */
export const bridgeOptionsSchema = z.strictObject({
  /** Create a draft ProductStory whenever a product is created. */
  autoCreateStories: z.boolean().default(true),
  /** Delete a product's story when the product is deleted. */
  deleteStoriesWithProducts: z.boolean().default(true),
});

export type BridgeOptionsInput = z.input<typeof bridgeOptionsSchema>;
export type BridgeOptions = z.output<typeof bridgeOptionsSchema>;
