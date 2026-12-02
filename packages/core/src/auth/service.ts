import { and, asc, count, desc, eq, ne, or, type SQL } from 'drizzle-orm';
import { newId } from '../db/ids.js';
import type { DatabaseManager } from '../db/manager.js';
import type { CoreTables, RoleRow, UserRow } from '../db/schema/core.js';
import type { EventBus } from '../events/types.js';
import { offsetOf, type Page, type PageRequest, pageOf } from '../http/pagination.js';
import {
  ConflictError,
  isUniqueViolation,
  ModuleError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../kernel/errors.js';
import {
  type Principal,
  type PublicRole,
  type PublicUser,
  toPublicRole,
  toPublicUser,
} from './dto.js';
import { hashPassword, needsRehash, verifyPassword } from './password.js';
import type { PermissionRegistry } from './permissions.js';
import type { IssuedToken, TokenService } from './tokens.js';

export const SUPER_ADMIN_ROLE = 'super_admin';

export interface CreateUserInput {
  email: string;
  password: string;
  displayName?: string | null;
  roleId: string;
}

export interface UpdateUserInput {
  email?: string;
  password?: string;
  displayName?: string | null;
  roleId?: string;
  isActive?: boolean;
}

export interface RoleInput {
  name: string;
  description?: string | null;
  permissions: string[];
}

export interface AuthServiceDeps {
  db: DatabaseManager;
  tables: CoreTables;
  events: EventBus;
  permissions: PermissionRegistry;
  tokens: TokenService;
}

/** Admin identity: users, roles, sign-in, and the first-run bootstrap. */
export class AuthService {
  readonly tokens: TokenService;
  readonly #db: DatabaseManager;
  readonly #t: CoreTables;
  readonly #events: EventBus;
  readonly #permissions: PermissionRegistry;
  #dummyHash: Promise<string> | undefined;

  constructor(deps: AuthServiceDeps) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#events = deps.events;
    this.#permissions = deps.permissions;
    this.tokens = deps.tokens;
  }

  /** Creates the built-in `super_admin` role if it does not exist yet (idempotent). */
  async ensureSystemRoles(): Promise<void> {
    await this.#db.current
      .insert(this.#t.roles)
      .values({
        id: newId('role'),
        name: SUPER_ADMIN_ROLE,
        description: 'Full access to every module and setting.',
        permissions: ['*'],
        isSystem: true,
      })
      .onConflictDoNothing();
  }

  async isBootstrapped(): Promise<boolean> {
    return (await this.#countUsers()) > 0;
  }

  /**
   * Creates the first super admin. Allowed exactly once: the super_admin role row is locked
   * (FOR UPDATE on PostgreSQL; the SQLite write lock is already held) while users are counted, so
   * two concurrent first-run requests cannot both succeed.
   */
  async bootstrap(
    input: Omit<CreateUserInput, 'roleId'>,
  ): Promise<{ user: PublicUser; token: IssuedToken }> {
    const passwordHash = await hashPassword(input.password);
    const user = await this.#db.transaction(async (tx) => {
      const [role] = await this.#db.forUpdate(
        tx.select().from(this.#t.roles).where(eq(this.#t.roles.name, SUPER_ADMIN_ROLE)),
      );
      if (role === undefined)
        throw new ModuleError('The super_admin role is missing; was the kernel booted?');
      if ((await this.#countUsers()) > 0) {
        throw new ConflictError('Captain has already been set up. Sign in instead.');
      }
      return this.#insertUser({ ...input, roleId: role.id }, passwordHash);
    });
    return { user, token: await this.tokens.issue(user.id) };
  }

  async login(email: string, password: string): Promise<{ user: PublicUser; token: IssuedToken }> {
    const { users } = this.#t;
    const [row] = await this.#db.current
      .select()
      .from(users)
      .where(eq(users.email, normalizeEmail(email)))
      .limit(1);
    if (row === undefined) {
      // Spend the same time as a real check so response timing does not reveal which emails exist.
      await verifyPassword(password, await this.#dummy());
      throw new UnauthorizedError('Invalid email or password.');
    }
    const valid = await verifyPassword(password, row.passwordHash);
    if (!valid || !row.isActive) throw new UnauthorizedError('Invalid email or password.');

    const patch: Partial<UserRow> = { lastLoginAt: new Date() };
    if (needsRehash(row.passwordHash)) patch.passwordHash = await hashPassword(password);
    const [updated] = await this.#db.current
      .update(users)
      .set(patch)
      .where(eq(users.id, row.id))
      .returning();
    return { user: toPublicUser(updated ?? row), token: await this.tokens.issue(row.id) };
  }

  /** Loads the user and role behind a token. Returns null for unknown or deactivated users. */
  async principal(userId: string): Promise<Principal | null> {
    const { users, roles } = this.#t;
    const [row] = await this.#db.current
      .select({ user: users, role: roles })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(eq(users.id, userId))
      .limit(1);
    if (row === undefined || !row.user.isActive) return null;
    return {
      user: toPublicUser(row.user),
      role: toPublicRole(row.role),
      permissions: row.role.permissions,
    };
  }

  // ---- users ------------------------------------------------------------------------------------

  async createUser(input: CreateUserInput): Promise<PublicUser> {
    await this.#requireRole(input.roleId);
    const passwordHash = await hashPassword(input.password);
    return this.#insertUser(input, passwordHash);
  }

  async listUsers(
    request: PageRequest & { search?: string | undefined },
  ): Promise<Page<PublicUser>> {
    const { users } = this.#t;
    const where: SQL | undefined =
      request.search === undefined || request.search === ''
        ? undefined
        : or(
            this.#db.ilike(users.email, request.search),
            this.#db.ilike(users.displayName, request.search),
          );
    const [rows, total] = await Promise.all([
      this.#db.current
        .select()
        .from(users)
        .where(where)
        .orderBy(desc(users.createdAt), desc(users.id))
        .limit(request.pageSize)
        .offset(offsetOf(request)),
      this.#count(users, where),
    ]);
    return pageOf(rows.map(toPublicUser), total, request);
  }

  async getUser(id: string): Promise<PublicUser> {
    return toPublicUser(await this.#userRow(id));
  }

  async updateUser(id: string, input: UpdateUserInput, actorId?: string): Promise<PublicUser> {
    const passwordHash =
      input.password === undefined ? undefined : await hashPassword(input.password);
    return this.#db.transaction(async () => {
      const existing = await this.#userRow(id);
      const superAdminId = await this.#superAdminRoleId();
      const losesSuperAdmin =
        existing.roleId === superAdminId &&
        existing.isActive &&
        ((input.roleId !== undefined && input.roleId !== superAdminId) || input.isActive === false);

      if (input.isActive === false && id === actorId) {
        throw new ConflictError('You cannot deactivate your own account.');
      }
      if (input.roleId !== undefined && input.roleId !== existing.roleId)
        await this.#requireRole(input.roleId);
      if (losesSuperAdmin) await this.#assertAnotherSuperAdmin(id, superAdminId);

      const values: Partial<UserRow> = {};
      if (input.email !== undefined) values.email = normalizeEmail(input.email);
      if (input.displayName !== undefined) values.displayName = input.displayName;
      if (input.roleId !== undefined) values.roleId = input.roleId;
      if (input.isActive !== undefined) values.isActive = input.isActive;
      if (passwordHash !== undefined) values.passwordHash = passwordHash;
      if (Object.keys(values).length === 0) return toPublicUser(existing);

      try {
        const [updated] = await this.#db.current
          .update(this.#t.users)
          .set(values)
          .where(eq(this.#t.users.id, id))
          .returning();
        if (updated === undefined) throw new NotFoundError('User not found.');
        await this.#events.emit('user.updated', { id });
        return toPublicUser(updated);
      } catch (error) {
        if (isUniqueViolation(error))
          throw new ConflictError('A user with this email already exists.');
        throw error;
      }
    });
  }

  async deleteUser(id: string, actorId?: string): Promise<void> {
    if (id === actorId) throw new ConflictError('You cannot delete your own account.');
    await this.#db.transaction(async () => {
      const existing = await this.#userRow(id);
      const superAdminId = await this.#superAdminRoleId();
      if (existing.roleId === superAdminId && existing.isActive)
        await this.#assertAnotherSuperAdmin(id, superAdminId);
      await this.#db.current.delete(this.#t.users).where(eq(this.#t.users.id, id));
      await this.#events.emit('user.deleted', { id });
    });
  }

  // ---- roles ------------------------------------------------------------------------------------

  async listRoles(): Promise<PublicRole[]> {
    const rows = await this.#db.current
      .select()
      .from(this.#t.roles)
      .orderBy(asc(this.#t.roles.name));
    return rows.map(toPublicRole);
  }

  async getRole(id: string): Promise<PublicRole> {
    return toPublicRole(await this.#requireRole(id));
  }

  async createRole(input: RoleInput): Promise<PublicRole> {
    this.#assertValidGrants(input.permissions);
    try {
      const [row] = await this.#db.current
        .insert(this.#t.roles)
        .values({
          id: newId('role'),
          name: input.name,
          description: input.description ?? null,
          permissions: dedupe(input.permissions),
          isSystem: false,
        })
        .returning();
      if (row === undefined) throw new ModuleError('Role insert returned no row.');
      await this.#events.emit('role.created', { id: row.id, name: row.name });
      return toPublicRole(row);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictError(`A role named "${input.name}" already exists.`);
      throw error;
    }
  }

  async updateRole(id: string, input: Partial<RoleInput>): Promise<PublicRole> {
    const existing = await this.#requireRole(id);
    if (existing.isSystem) throw new ConflictError('System roles cannot be modified.');
    if (input.permissions !== undefined) this.#assertValidGrants(input.permissions);
    const values: Partial<RoleRow> = {};
    if (input.name !== undefined) values.name = input.name;
    if (input.description !== undefined) values.description = input.description;
    if (input.permissions !== undefined) values.permissions = dedupe(input.permissions);
    if (Object.keys(values).length === 0) return toPublicRole(existing);
    try {
      const [row] = await this.#db.current
        .update(this.#t.roles)
        .set(values)
        .where(eq(this.#t.roles.id, id))
        .returning();
      if (row === undefined) throw new NotFoundError('Role not found.');
      await this.#events.emit('role.updated', { id });
      return toPublicRole(row);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictError(`A role named "${input.name}" already exists.`);
      throw error;
    }
  }

  async deleteRole(id: string): Promise<void> {
    await this.#db.transaction(async () => {
      const existing = await this.#requireRole(id);
      if (existing.isSystem) throw new ConflictError('System roles cannot be deleted.');
      const assigned = await this.#count(this.#t.users, eq(this.#t.users.roleId, id));
      if (assigned > 0) {
        throw new ConflictError(
          `Reassign the ${assigned} user(s) with this role before deleting it.`,
        );
      }
      await this.#db.current.delete(this.#t.roles).where(eq(this.#t.roles.id, id));
      await this.#events.emit('role.deleted', { id });
    });
  }

  // ---- internals --------------------------------------------------------------------------------

  async #insertUser(
    input: Omit<CreateUserInput, 'password'>,
    passwordHash: string,
  ): Promise<PublicUser> {
    try {
      const [row] = await this.#db.current
        .insert(this.#t.users)
        .values({
          id: newId('usr'),
          email: normalizeEmail(input.email),
          passwordHash,
          displayName: input.displayName ?? null,
          roleId: input.roleId,
        })
        .returning();
      if (row === undefined) throw new ModuleError('User insert returned no row.');
      await this.#events.emit('user.created', { id: row.id, email: row.email, roleId: row.roleId });
      return toPublicUser(row);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictError('A user with this email already exists.');
      throw error;
    }
  }

  async #userRow(id: string): Promise<UserRow> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.users)
      .where(eq(this.#t.users.id, id))
      .limit(1);
    if (row === undefined) throw new NotFoundError('User not found.');
    return row;
  }

  async #requireRole(id: string): Promise<RoleRow> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.roles)
      .where(eq(this.#t.roles.id, id))
      .limit(1);
    if (row === undefined) throw new NotFoundError(`Role "${id}" not found.`);
    return row;
  }

  async #superAdminRoleId(): Promise<string> {
    const [row] = await this.#db.current
      .select({ id: this.#t.roles.id })
      .from(this.#t.roles)
      .where(eq(this.#t.roles.name, SUPER_ADMIN_ROLE))
      .limit(1);
    if (row === undefined) throw new ModuleError('The super_admin role is missing.');
    return row.id;
  }

  async #assertAnotherSuperAdmin(excludingUserId: string, superAdminId: string): Promise<void> {
    const { users } = this.#t;
    const others = await this.#count(
      users,
      and(eq(users.roleId, superAdminId), eq(users.isActive, true), ne(users.id, excludingUserId)),
    );
    if (others === 0) throw new ConflictError('Captain needs at least one active super admin.');
  }

  #assertValidGrants(grants: string[]): void {
    const invalid = this.#permissions.invalidGrants(grants);
    if (invalid.length > 0) {
      throw new ValidationError(
        'Some permissions are unknown or malformed.',
        invalid.map((grant) => ({
          path: 'permissions',
          message: `Unknown permission "${grant}".`,
        })),
      );
    }
  }

  async #countUsers(): Promise<number> {
    return this.#count(this.#t.users);
  }

  async #count(table: CoreTables[keyof CoreTables], where?: SQL): Promise<number> {
    const [row] = await this.#db.current.select({ value: count() }).from(table).where(where);
    return Number(row?.value ?? 0);
  }

  #dummy(): Promise<string> {
    this.#dummyHash ??= hashPassword('captain-timing-equalizer');
    return this.#dummyHash;
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}
