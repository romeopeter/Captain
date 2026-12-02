import { z } from '@hono/zod-openapi';
import type { RoleRow, UserRow } from '../db/schema/core.js';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from './password.js';

/**
 * Data-transfer objects for users and roles. The Zod schemas are the single source of truth: they
 * validate requests, shape responses, generate the OpenAPI document, and provide the TS types.
 */

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: 'Enter a valid email address.' }))
  .openapi({ example: 'admin@example.com' });

export const passwordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Passwords must be at least ${MIN_PASSWORD_LENGTH} characters.`)
  .max(MAX_PASSWORD_LENGTH, `Passwords must be at most ${MAX_PASSWORD_LENGTH} characters.`)
  .openapi({ example: 'correct horse battery staple' });

export const UserSchema = z
  .object({
    id: z.string().openapi({ example: 'usr_01JF3Q4Z7W8X9Y0ABCDEFGHJKM' }),
    email: z.string(),
    displayName: z.string().nullable(),
    roleId: z.string(),
    isActive: z.boolean(),
    lastLoginAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('User');

export const RoleSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    permissions: z.array(z.string()),
    isSystem: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Role');

export const PrincipalSchema = z
  .object({
    user: UserSchema,
    role: RoleSchema,
    permissions: z.array(z.string()),
  })
  .openapi('Principal');

export type PublicUser = z.infer<typeof UserSchema>;
export type PublicRole = z.infer<typeof RoleSchema>;
export type Principal = z.infer<typeof PrincipalSchema>;

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    roleId: row.roleId,
    isActive: row.isActive,
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toPublicRole(row: RoleRow): PublicRole {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    permissions: row.permissions,
    isSystem: row.isSystem,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
