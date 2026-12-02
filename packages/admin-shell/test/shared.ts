/** Shared by the Node-side global setup and the jsdom tests: keep it free of server imports. */
export type Mode = 'cms' | 'commerce' | 'full' | 'fresh';

export const ADMIN = { email: 'admin@example.com', password: 'correct horse battery staple' };

export interface Seed {
  productId: string;
  productTitle: string;
  orderId: string;
  orderNumber: number;
  articleId: string;
  storyProductId: string;
}

declare module 'vitest' {
  export interface ProvidedContext {
    servers: Record<Mode, string>;
    seed: Seed;
  }
}
