/** RFC 9457 problem details, as returned by every Captain error response. */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  issues?: Array<{ path: string; message: string }>;
}

/** A non-2xx API response. `issues` carry field paths for inline form errors. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly issues: ReadonlyArray<{ path: string; message: string }>;

  constructor(status: number, problem: ProblemDetails | undefined) {
    super(problem?.detail ?? problem?.title ?? `Request failed with status ${status}.`);
    this.name = 'ApiError';
    this.status = status;
    this.code = problem?.code ?? `http_${status}`;
    this.issues = problem?.issues ?? [];
  }

  /** First message per field path (`title`, `variants.0.sku`, ...). */
  fieldErrors(): Record<string, string> {
    const errors: Record<string, string> = {};
    for (const issue of this.issues) errors[issue.path] ??= issue.message;
    return errors;
  }
}

export type QueryValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | ReadonlyArray<string | number>;
export type Query = Readonly<Record<string, QueryValue>>;
type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

interface ApiConfig {
  /** Empty in production: the admin is served by Captain itself (same origin). */
  baseUrl: string;
  fetch: Fetcher;
  getToken: () => string | null;
  /** Called when a signed-in request is rejected with 401 (expired or revoked session). */
  onUnauthorized: () => void;
}

const config: ApiConfig = {
  baseUrl: '',
  fetch: (input, init) => globalThis.fetch(input, init),
  getToken: () => null,
  onUnauthorized: () => undefined,
};

export function configureApi(partial: Partial<ApiConfig>): void {
  Object.assign(config, partial);
}

export function toSearch(query: Query | undefined): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, Array.isArray(value) ? value.join(',') : String(value));
  }
  const search = params.toString();
  return search === '' ? '' : `?${search}`;
}

export interface RequestOptions {
  query?: Query;
  /** JSON body. */
  body?: unknown;
  /** Multipart body (uploads). */
  form?: FormData;
  signal?: AbortSignal;
}

export async function request<T>(
  method: string,
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const token = config.getToken();
  if (token !== null) headers.authorization = `Bearer ${token}`;
  let body: RequestInit['body'];
  if (options.form !== undefined) body = options.form;
  else if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const response = await config.fetch(`${config.baseUrl}${path}${toSearch(options.query)}`, {
    method,
    headers,
    body,
    signal: options.signal,
  });
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let data: unknown;
  try {
    data = text === '' ? undefined : JSON.parse(text);
  } catch {
    data = undefined;
  }
  if (!response.ok) {
    if (response.status === 401 && token !== null) config.onUnauthorized();
    throw new ApiError(response.status, data as ProblemDetails | undefined);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, query?: Query, signal?: AbortSignal) =>
    request<T>('GET', path, { query, signal }),
  post: <T>(path: string, body?: unknown, query?: Query) =>
    request<T>('POST', path, { body: body ?? {}, query }),
  put: <T>(path: string, body: unknown, query?: Query) => request<T>('PUT', path, { body, query }),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, { body }),
  delete: <T = void>(path: string, query?: Query) => request<T>('DELETE', path, { query }),
  upload: <T>(path: string, form: FormData) => request<T>('POST', path, { form }),
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const [first] = error.issues;
    return first !== undefined && error.issues.length === 1 && first.path !== ''
      ? `${error.message} ${first.path}: ${first.message}`
      : error.message;
  }
  return error instanceof Error ? error.message : 'Something went wrong.';
}
