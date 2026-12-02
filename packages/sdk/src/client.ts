import { ContentApi, type ContentTypeMap } from './content.js';
import { HttpClient, type HttpOptions, type TokenSource } from './http.js';
import { StoreApi } from './store.js';
import type { AccessToken } from './types.js';

export type ClientOptions = HttpOptions;

export interface CaptainClient<Types extends ContentTypeMap> {
  /** Storefront: products, carts, checkout, orders. */
  readonly store: StoreApi;
  /** Content: entries of every content type, typed by `Types`. */
  readonly content: ContentApi<Types>;
  readonly auth: {
    /** Signs an admin in and (by default) uses the token for subsequent requests. */
    login(email: string, password: string, options?: { remember?: boolean }): Promise<AccessToken>;
  };
  setToken(token: TokenSource): void;
}

/**
 * Creates a Captain client.
 *
 * ```ts
 * import { createClient } from '@cpt/sdk';
 * import type { ContentTypes } from './cpt-types'; // generated: npx cpt-sdk generate --url ...
 *
 * const cpt = createClient<ContentTypes>({ baseUrl: 'https://api.example.com' });
 * const { data } = await cpt.content.list('articles', { filter: { views: { gte: 10 } }, sort: [['title', 'asc']] });
 * const products = await cpt.store.products.list({ currency: 'NGN', expand: ['content'] });
 * ```
 */
export function createClient<
  Types extends ContentTypeMap = Record<string, Record<string, unknown>>,
>(options: ClientOptions): CaptainClient<Types> {
  const http = new HttpClient(options);
  return {
    store: new StoreApi(http),
    content: new ContentApi<Types>(http),
    auth: {
      async login(email, password, loginOptions = {}) {
        const result = await http.request<AccessToken>('POST', '/admin/auth/login', {
          body: { email, password },
          auth: false,
        });
        if (loginOptions.remember !== false) http.setToken(result.token);
        return result;
      },
    },
    setToken: (token) => http.setToken(token),
  };
}
