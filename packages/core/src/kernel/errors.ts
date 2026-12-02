/**
 * Captain's error hierarchy.
 *
 * Every error the kernel or a module raises on purpose is a `CptError`. Each subclass carries an
 * HTTP status and a stable machine-readable `code`, so the HTTP layer can turn any of them into an
 * RFC 9457 `application/problem+json` response without knowing about individual subclasses.
 */

export interface ProblemIssue {
  path: string;
  message: string;
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  instance?: string;
  issues?: ProblemIssue[];
}

export interface CptErrorOptions {
  status: number;
  code: string;
  title: string;
  cause?: unknown;
  issues?: ProblemIssue[];
  /** Show `message` to clients. Defaults to true below 500 and false for server errors. */
  expose?: boolean;
}

export class CptError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly issues: ProblemIssue[] | undefined;
  readonly #expose: boolean | undefined;

  constructor(message: string, options: CptErrorOptions) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.status = options.status;
    this.code = options.code;
    this.title = options.title;
    this.issues = options.issues;
    this.#expose = options.expose;
  }

  /** Server errors (5xx) do not show their message to clients unless explicitly marked safe. */
  get expose(): boolean {
    return this.#expose ?? this.status < 500;
  }

  toProblem(instance?: string): ProblemDetails {
    const problem: ProblemDetails = {
      type: `urn:cpt:problem:${this.code}`,
      title: this.title,
      status: this.status,
      code: this.code,
    };
    if (this.expose) problem.detail = this.message;
    if (instance !== undefined) problem.instance = instance;
    if (this.issues !== undefined && this.issues.length > 0) problem.issues = this.issues;
    return problem;
  }
}

export class ConfigError extends CptError {
  constructor(message: string, issues?: ProblemIssue[]) {
    super(message, {
      status: 500,
      code: 'config_invalid',
      title: 'Invalid configuration',
      ...(issues ? { issues } : {}),
    });
  }
}

export class ModuleError extends CptError {
  constructor(message: string, cause?: unknown) {
    super(message, { status: 500, code: 'module_error', title: 'Module error', cause });
  }
}

export class ValidationError extends CptError {
  constructor(message: string, issues: ProblemIssue[] = []) {
    super(message, { status: 400, code: 'validation_failed', title: 'Validation failed', issues });
  }

  /** Builds a ValidationError from any Zod-like error (anything with `issues[].path/message`). */
  static fromZod(
    error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }> },
    message = 'The request did not pass validation.',
  ): ValidationError {
    return new ValidationError(
      message,
      error.issues.map((issue) => ({
        path: issue.path.map((segment) => String(segment)).join('.'),
        message: issue.message,
      })),
    );
  }
}

export class UnauthorizedError extends CptError {
  constructor(message = 'Authentication is required.') {
    super(message, { status: 401, code: 'unauthorized', title: 'Unauthorized' });
  }
}

export class ForbiddenError extends CptError {
  constructor(message = 'You do not have permission to perform this action.') {
    super(message, { status: 403, code: 'forbidden', title: 'Forbidden' });
  }
}

export class NotFoundError extends CptError {
  constructor(message = 'The requested resource was not found.') {
    super(message, { status: 404, code: 'not_found', title: 'Not found' });
  }
}

export class ConflictError extends CptError {
  constructor(message: string) {
    super(message, { status: 409, code: 'conflict', title: 'Conflict' });
  }
}

export class PayloadTooLargeError extends CptError {
  constructor(message = 'The request body is too large.') {
    super(message, { status: 413, code: 'payload_too_large', title: 'Payload too large' });
  }
}

export class UnsupportedMediaTypeError extends CptError {
  constructor(message: string) {
    super(message, {
      status: 415,
      code: 'unsupported_media_type',
      title: 'Unsupported media type',
    });
  }
}

export class TooManyRequestsError extends CptError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, message = 'Too many requests. Try again later.') {
    super(message, { status: 429, code: 'rate_limited', title: 'Too many requests' });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function isCptError(error: unknown): error is CptError {
  return error instanceof CptError;
}

/** Detects a unique-constraint violation across SQLite (libSQL) and PostgreSQL drivers. */
export function isUniqueViolation(error: unknown): boolean {
  for (let current: unknown = error; current instanceof Error || isRecord(current); ) {
    const record = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (record.code === '23505') return true; // PostgreSQL unique_violation
    if (typeof record.code === 'string' && record.code.startsWith('SQLITE_CONSTRAINT')) {
      if (typeof record.message === 'string' && /UNIQUE/i.test(record.message)) return true;
    }
    if (typeof record.message === 'string' && /UNIQUE constraint failed/i.test(record.message)) {
      return true;
    }
    if (record.cause === undefined || record.cause === current) break;
    current = record.cause;
  }
  return false;
}

/** Detects a foreign-key violation across SQLite (libSQL) and PostgreSQL drivers. */
export function isForeignKeyViolation(error: unknown): boolean {
  for (let current: unknown = error; current instanceof Error || isRecord(current); ) {
    const record = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (record.code === '23503') return true; // PostgreSQL foreign_key_violation
    if (
      typeof record.message === 'string' &&
      /FOREIGN KEY constraint failed/i.test(record.message)
    ) {
      return true;
    }
    if (record.cause === undefined || record.cause === current) break;
    current = record.cause;
  }
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
