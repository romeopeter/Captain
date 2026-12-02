import { CptApiError, type ProblemDetails } from './errors.js';

export type QueryValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | ReadonlyArray<string | number>;
export type Query = Readonly<Record<string, QueryValue>>;
export type TokenSource =
  | string
  | undefined
  | (() => string | undefined | Promise<string | undefined>);

export interface HttpOptions {
  /** e.g. `https://api.example.com` (a path prefix such as `/captain` is allowed). */
  baseUrl: string;
  /** Admin access token (or a function returning one): sent as `Authorization: Bearer`. */
  token?: TokenSource;
  /** Defaults to the global fetch (browsers, Node 18+, Deno, Bun, edge runtimes). */
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  headers?: Readonly<Record<string, string>>;
}

export interface RequestOptions {
  query?: Query;
  body?: unknown;
  headers?: Readonly<Record<string, string>>;
  /** Send the configured token (default true). */
  auth?: boolean;
}

/** Serializes query values: arrays become comma lists, undefined/null are omitted. */
export function toSearchParams(query: Query | undefined): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null) continue;
    params.set(key, Array.isArray(value) ? value.join(',') : String(value));
  }
  return params;
}

export class HttpClient {
  readonly #baseUrl: string;
  readonly #fetch: (input: string, init: RequestInit) => Promise<Response>;
  readonly #headers: Readonly<Record<string, string>>;
  #token: TokenSource;

  constructor(options: HttpOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#headers = options.headers ?? {};
    this.#token = options.token;
  }

  setToken(token: TokenSource): void {
    this.#token = token;
  }

  async request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    options: RequestOptions = {},
  ): Promise<T> {
    const search = toSearchParams(options.query).toString();
    const url = `${this.#baseUrl}${path}${search === '' ? '' : `?${search}`}`;
    const headers: Record<string, string> = {
      accept: 'application/json',
      ...this.#headers,
      ...options.headers,
    };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (options.auth !== false) {
      const token = typeof this.#token === 'function' ? await this.#token() : this.#token;
      if (token !== undefined && token !== '') headers.authorization = `Bearer ${token}`;
    }
    const response = await this.#fetch(url, {
      method,
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    let data: unknown;
    try {
      data = text === '' ? undefined : JSON.parse(text);
    } catch {
      data = undefined;
    }
    if (!response.ok) throw new CptApiError(response.status, data as ProblemDetails | undefined);
    return data as T;
  }
}
