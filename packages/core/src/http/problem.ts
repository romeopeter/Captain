import { z } from '@hono/zod-openapi';

/** RFC 9457 Problem Details, the body of every error response. */
export const ProblemSchema = z
  .object({
    type: z.string().openapi({ example: 'urn:cpt:problem:validation_failed' }),
    title: z.string().openapi({ example: 'Validation failed' }),
    status: z.number().int().openapi({ example: 400 }),
    code: z.string().openapi({ example: 'validation_failed' }),
    detail: z.string().optional(),
    instance: z.string().optional(),
    issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  })
  .openapi('Problem');

const DESCRIPTIONS = {
  400: 'Invalid request',
  401: 'Missing or invalid access token',
  403: 'Insufficient permissions',
  404: 'Resource not found',
  405: 'Method not allowed for this resource',
  409: 'Conflict with the current state',
  413: 'Payload too large',
  415: 'Unsupported media type',
  429: 'Too many requests',
} as const;

type ErrorStatus = keyof typeof DESCRIPTIONS;

/** OpenAPI response entries for the listed error statuses. */
export function errorResponses<const S extends ErrorStatus>(...statuses: S[]) {
  const responses = {} as Record<
    S,
    {
      description: string;
      content: { 'application/problem+json': { schema: typeof ProblemSchema } };
    }
  >;
  for (const status of statuses) {
    responses[status] = {
      description: DESCRIPTIONS[status],
      content: { 'application/problem+json': { schema: ProblemSchema } },
    };
  }
  return responses;
}

/** Shorthand for a JSON response entry. */
export function jsonResponse<T extends z.ZodType>(schema: T, description: string) {
  return { description, content: { 'application/json': { schema } } };
}

/** Shorthand for a JSON request body. */
export function jsonBody<T extends z.ZodType>(schema: T) {
  return { required: true, content: { 'application/json': { schema } } };
}
