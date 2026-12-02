import {
  ConflictError,
  type DatabaseManager,
  isUniqueViolation,
  ModuleError,
  NotFoundError,
  newId,
  offsetOf,
  type Page,
  type PageRequest,
  type ProblemIssue,
  pageOf,
  ValidationError,
} from '@cpt/core';
import { desc, eq, sql } from 'drizzle-orm';
import type { CommerceTables, DiscountRow } from '../db/schema.js';
import type { DiscountDto } from '../dto.js';
import { type DiscountInput, DiscountInputSchema, parse } from '../inputs.js';
import { formatMoney } from '../money.js';
import type { CommerceOptions } from '../options.js';
import { iso } from '../util.js';

export interface DiscountContext {
  currency: string;
  subtotal: number;
  now?: Date;
}

/** Discount codes: percentage or fixed amount, with windows, minimums and usage limits. */
export class DiscountService {
  readonly #db: DatabaseManager;
  readonly #t: CommerceTables;
  readonly #options: CommerceOptions;

  constructor(deps: { db: DatabaseManager; tables: CommerceTables; options: CommerceOptions }) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#options = deps.options;
  }

  async list(request: PageRequest): Promise<Page<DiscountDto>> {
    const { discounts } = this.#t;
    const [rows, total] = await Promise.all([
      this.#db.current
        .select()
        .from(discounts)
        .orderBy(desc(discounts.createdAt))
        .limit(request.pageSize)
        .offset(offsetOf(request)),
      this.#db.current.$count(discounts),
    ]);
    return pageOf(rows.map(toDto), total, request);
  }

  async get(id: string): Promise<DiscountDto> {
    return toDto(await this.#row(id));
  }

  async create(input: DiscountInput): Promise<DiscountDto> {
    const parsed = parse(DiscountInputSchema, input);
    this.#assertDefinition(parsed);
    try {
      const [row] = await this.#db.current
        .insert(this.#t.discounts)
        .values({
          id: newId('dsc'),
          code: parsed.code,
          type: parsed.type,
          value: parsed.value,
          currency: parsed.currency ?? null,
          minSubtotal: parsed.minSubtotal ?? null,
          usageLimit: parsed.usageLimit ?? null,
          startsAt: parsed.startsAt ? new Date(parsed.startsAt) : null,
          endsAt: parsed.endsAt ? new Date(parsed.endsAt) : null,
          enabled: parsed.enabled ?? true,
        })
        .returning();
      if (row === undefined) throw new ModuleError('Discount insert returned no row.');
      return toDto(row);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictError(`Discount code "${parsed.code}" already exists.`);
      throw error;
    }
  }

  async update(id: string, input: Partial<DiscountInput>): Promise<DiscountDto> {
    const existing = await this.#row(id);
    const merged = parse(DiscountInputSchema, {
      ...toDto(existing),
      ...input,
    });
    this.#assertDefinition(merged);
    const [row] = await this.#db.current
      .update(this.#t.discounts)
      .set({
        code: merged.code,
        type: merged.type,
        value: merged.value,
        currency: merged.currency ?? null,
        minSubtotal: merged.minSubtotal ?? null,
        usageLimit: merged.usageLimit ?? null,
        startsAt: merged.startsAt ? new Date(merged.startsAt) : null,
        endsAt: merged.endsAt ? new Date(merged.endsAt) : null,
        enabled: merged.enabled ?? existing.enabled,
      })
      .where(eq(this.#t.discounts.id, id))
      .returning();
    if (row === undefined) throw new NotFoundError('Discount not found.');
    return toDto(row);
  }

  async delete(id: string): Promise<void> {
    const removed = await this.#db.current
      .delete(this.#t.discounts)
      .where(eq(this.#t.discounts.id, id))
      .returning();
    if (removed.length === 0) throw new NotFoundError('Discount not found.');
  }

  /** The enabled discount for a code, if it applies to the given cart context. */
  async findApplicable(code: string, context: DiscountContext): Promise<DiscountRow> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.discounts)
      .where(eq(this.#t.discounts.code, code.trim().toUpperCase()));
    if (row === undefined) throw invalidCode('This discount code does not exist.');
    this.assertApplicable(row, context);
    return row;
  }

  /** Throws a ValidationError (path `discount`) when the discount cannot be used. */
  assertApplicable(row: DiscountRow, context: DiscountContext): void {
    const now = context.now ?? new Date();
    if (!row.enabled) throw invalidCode('This discount code is not active.');
    if (row.startsAt !== null && row.startsAt > now)
      throw invalidCode('This discount code is not active yet.');
    if (row.endsAt !== null && row.endsAt <= now)
      throw invalidCode('This discount code has expired.');
    if (row.usageLimit !== null && row.usageCount >= row.usageLimit)
      throw invalidCode('This discount code has been fully used.');
    if (row.type === 'fixed' && row.currency !== context.currency) {
      throw invalidCode(`This discount code only applies to ${row.currency} carts.`);
    }
    if (row.minSubtotal !== null && context.subtotal < row.minSubtotal) {
      throw invalidCode(
        `Spend at least ${formatMoney(row.minSubtotal, context.currency)} to use this code.`,
      );
    }
  }

  /**
   * Uses one redemption of a discount inside the checkout transaction. The row is locked first, so
   * the last redemption of a limited code cannot be claimed twice.
   */
  async claim(id: string, context: DiscountContext): Promise<DiscountRow> {
    if (!this.#db.inTransaction)
      throw new ModuleError('discounts.claim() must run inside a transaction.');
    const { discounts } = this.#t;
    const [row] = await this.#db.forUpdate(
      this.#db.current.select().from(discounts).where(eq(discounts.id, id)),
    );
    if (row === undefined) throw invalidCode('This discount code no longer exists.');
    this.assertApplicable(row, context);
    await this.#db.current
      .update(discounts)
      .set({ usageCount: sql`${discounts.usageCount} + 1` })
      .where(eq(discounts.id, id));
    return row;
  }

  #assertDefinition(parsed: {
    type: string;
    value: number;
    currency?: string | null | undefined;
    startsAt?: string | null | undefined;
    endsAt?: string | null | undefined;
  }): void {
    const issues: ProblemIssue[] = [];
    if (parsed.type === 'percentage') {
      if (parsed.value > 100)
        issues.push({ path: 'value', message: 'Percentages are at most 100.' });
      if (parsed.currency)
        issues.push({ path: 'currency', message: 'Percentage discounts apply to any currency.' });
    } else if (!parsed.currency) {
      issues.push({ path: 'currency', message: 'Fixed discounts need a currency.' });
    } else if (!this.#options.currencies.includes(parsed.currency)) {
      issues.push({ path: 'currency', message: `Currency "${parsed.currency}" is not enabled.` });
    }
    if (parsed.startsAt && parsed.endsAt && new Date(parsed.endsAt) <= new Date(parsed.startsAt)) {
      issues.push({ path: 'endsAt', message: 'endsAt must be after startsAt.' });
    }
    if (issues.length > 0) throw new ValidationError('Invalid discount.', issues);
  }

  async #row(id: string): Promise<DiscountRow> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.discounts)
      .where(eq(this.#t.discounts.id, id));
    if (row === undefined) throw new NotFoundError('Discount not found.');
    return row;
  }
}

function invalidCode(message: string): ValidationError {
  return new ValidationError(message, [{ path: 'discount', message }]);
}

function toDto(row: DiscountRow): DiscountDto {
  return {
    id: row.id,
    code: row.code,
    type: row.type,
    value: row.value,
    currency: row.currency,
    minSubtotal: row.minSubtotal,
    usageLimit: row.usageLimit,
    usageCount: row.usageCount,
    startsAt: iso(row.startsAt),
    endsAt: iso(row.endsAt),
    enabled: row.enabled,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
