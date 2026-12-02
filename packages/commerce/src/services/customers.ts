import {
  type DatabaseManager,
  type EventBus,
  ModuleError,
  NotFoundError,
  newId,
  offsetOf,
  type Page,
  type PageRequest,
  pageOf,
} from '@cpt/core';
import { desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { CommerceTables, CustomerRow } from '../db/schema.js';
import type { CustomerDto } from '../dto.js';

/** Customers are created (or matched by email) when they check out. */
export class CustomerService {
  readonly #db: DatabaseManager;
  readonly #t: CommerceTables;
  readonly #events: EventBus;

  constructor(deps: { db: DatabaseManager; tables: CommerceTables; events: EventBus }) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#events = deps.events;
  }

  /** Finds the customer for an email, creating it (and emitting customer.created) if needed. */
  async upsert(
    email: string,
    profile: { firstName?: string | null; lastName?: string | null; phone?: string | null },
  ): Promise<CustomerRow> {
    const normalized = email.trim().toLowerCase();
    const { customers } = this.#t;
    const inserted = await this.#db.current
      .insert(customers)
      .values({
        id: newId('cus'),
        email: normalized,
        firstName: profile.firstName ?? null,
        lastName: profile.lastName ?? null,
        phone: profile.phone ?? null,
        metadata: {},
      })
      .onConflictDoNothing()
      .returning();
    const created = inserted[0];
    if (created !== undefined) {
      await this.#events.emit('customer.created', { id: created.id, email: created.email });
      return created;
    }
    const [existing] = await this.#db.current
      .select()
      .from(customers)
      .where(eq(customers.email, normalized));
    if (existing === undefined) throw new ModuleError('Customer upsert found no row.');
    return existing;
  }

  async list(request: PageRequest & { q?: string | undefined }): Promise<Page<CustomerDto>> {
    const { customers } = this.#t;
    const term = request.q?.trim();
    const where =
      term === undefined || term === ''
        ? undefined
        : or(
            this.#db.ilike(customers.email, term),
            this.#db.ilike(customers.firstName, term),
            this.#db.ilike(customers.lastName, term),
          );
    const [rows, total] = await Promise.all([
      this.#db.current
        .select()
        .from(customers)
        .where(where)
        .orderBy(desc(customers.createdAt), desc(customers.id))
        .limit(request.pageSize)
        .offset(offsetOf(request)),
      this.#db.current.$count(customers, where),
    ]);
    return pageOf(await this.#withOrderCounts(rows), total, request);
  }

  async get(id: string): Promise<CustomerDto> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.customers)
      .where(eq(this.#t.customers.id, id));
    if (row === undefined) throw new NotFoundError('Customer not found.');
    const [dto] = await this.#withOrderCounts([row]);
    return dto as CustomerDto;
  }

  async #withOrderCounts(rows: readonly CustomerRow[]): Promise<CustomerDto[]> {
    const { orders } = this.#t;
    const counts =
      rows.length === 0
        ? []
        : await this.#db.current
            .select({ customerId: orders.customerId, count: sql<number>`count(*)` })
            .from(orders)
            .where(
              inArray(
                orders.customerId,
                rows.map((row) => row.id),
              ),
            )
            .groupBy(orders.customerId);
    const byCustomer = new Map(counts.map((row) => [row.customerId, Number(row.count)]));
    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      firstName: row.firstName,
      lastName: row.lastName,
      phone: row.phone,
      orderCount: byCustomer.get(row.id) ?? 0,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }
}
