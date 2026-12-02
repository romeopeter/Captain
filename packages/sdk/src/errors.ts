/** RFC 9457 problem details, as returned by every Captain error response. */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  instance?: string;
  issues?: Array<{ path: string; message: string }>;
}

/**
 * A non-2xx response. `code` is stable and machine-readable (`validation_failed`,
 * `insufficient_stock`, `cart_completed`, ...); `issues` carry field paths for forms.
 */
export class CptApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly issues: ReadonlyArray<{ path: string; message: string }>;
  readonly problem: ProblemDetails | undefined;

  constructor(status: number, problem: ProblemDetails | undefined) {
    super(problem?.detail ?? problem?.title ?? `Request failed with status ${status}.`);
    this.name = 'CptApiError';
    this.status = status;
    this.code = problem?.code ?? `http_${status}`;
    this.title = problem?.title ?? 'Request failed';
    this.issues = problem?.issues ?? [];
    this.problem = problem;
  }

  /** Issue messages keyed by field path, ready for form error display. */
  fieldErrors(): Record<string, string> {
    return Object.fromEntries(this.issues.map((issue) => [issue.path, issue.message]));
  }
}

export function isCptApiError(error: unknown): error is CptApiError {
  return error instanceof CptApiError;
}
