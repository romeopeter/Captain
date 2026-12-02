import {
  type DatabaseManager,
  ModuleError,
  NotFoundError,
  newId,
  type ProblemIssue,
  ValidationError,
} from '@cpt/core';
import { asc, eq } from 'drizzle-orm';
import type { CommerceTables, ShippingOptionRow } from '../db/schema.js';
import type { ShippingOptionDto, StoreShippingOptionDto } from '../dto.js';
import { parse, type ShippingOptionInput, ShippingOptionInputSchema } from '../inputs.js';
import type { CommerceOptions } from '../options.js';
import type { FulfillmentProvider, ProviderRegistry, ShippingContext } from '../providers/types.js';

/** Shipping options and their prices, computed by each option's fulfillment provider. */
export class ShippingService {
  readonly providers: ProviderRegistry<FulfillmentProvider>;
  readonly #db: DatabaseManager;
  readonly #t: CommerceTables;
  readonly #options: CommerceOptions;

  constructor(deps: {
    db: DatabaseManager;
    tables: CommerceTables;
    options: CommerceOptions;
    providers: ProviderRegistry<FulfillmentProvider>;
  }) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#options = deps.options;
    this.providers = deps.providers;
  }

  async list(): Promise<ShippingOptionDto[]> {
    const rows = await this.#db.current
      .select()
      .from(this.#t.shippingOptions)
      .orderBy(asc(this.#t.shippingOptions.name));
    return rows.map(toDto);
  }

  async get(id: string): Promise<ShippingOptionDto> {
    return toDto(await this.#row(id));
  }

  async create(input: ShippingOptionInput): Promise<ShippingOptionDto> {
    const parsed = this.#validate(parse(ShippingOptionInputSchema, input));
    const [row] = await this.#db.current
      .insert(this.#t.shippingOptions)
      .values({
        id: newId('ship'),
        name: parsed.name,
        provider: parsed.provider,
        prices: parsed.prices,
        enabled: parsed.enabled ?? true,
        metadata: parsed.metadata ?? {},
      })
      .returning();
    if (row === undefined) throw new ModuleError('Shipping option insert returned no row.');
    return toDto(row);
  }

  async update(id: string, input: Partial<ShippingOptionInput>): Promise<ShippingOptionDto> {
    const existing = await this.#row(id);
    const parsed = this.#validate(
      parse(ShippingOptionInputSchema, { ...toDto(existing), ...input }),
    );
    const [row] = await this.#db.current
      .update(this.#t.shippingOptions)
      .set({
        name: parsed.name,
        provider: parsed.provider,
        prices: parsed.prices,
        enabled: parsed.enabled ?? existing.enabled,
        metadata: parsed.metadata ?? existing.metadata,
      })
      .where(eq(this.#t.shippingOptions.id, id))
      .returning();
    if (row === undefined) throw new NotFoundError('Shipping option not found.');
    return toDto(row);
  }

  async delete(id: string): Promise<void> {
    const removed = await this.#db.current
      .delete(this.#t.shippingOptions)
      .where(eq(this.#t.shippingOptions.id, id))
      .returning();
    if (removed.length === 0) throw new NotFoundError('Shipping option not found.');
  }

  /** Enabled options that can serve a cart, with their prices. */
  async optionsFor(context: ShippingContext): Promise<StoreShippingOptionDto[]> {
    const rows = await this.#db.current
      .select()
      .from(this.#t.shippingOptions)
      .where(eq(this.#t.shippingOptions.enabled, true))
      .orderBy(asc(this.#t.shippingOptions.name));
    const priced: StoreShippingOptionDto[] = [];
    for (const row of rows) {
      const amount = await this.#price(row, context);
      if (amount !== null)
        priced.push({ id: row.id, name: row.name, amount, currency: context.currency });
    }
    return priced.sort((a, b) => a.amount - b.amount);
  }

  /** The option and its price for a cart, or null when it cannot serve the cart. */
  async priceFor(
    id: string,
    context: ShippingContext,
  ): Promise<{ option: ShippingOptionRow; amount: number } | null> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.shippingOptions)
      .where(eq(this.#t.shippingOptions.id, id));
    if (row === undefined || !row.enabled) return null;
    const amount = await this.#price(row, context);
    return amount === null ? null : { option: row, amount };
  }

  async #price(row: ShippingOptionRow, context: ShippingContext): Promise<number | null> {
    const provider = this.providers.get(row.provider);
    if (provider === undefined) return null;
    return provider.calculatePrice(
      { id: row.id, name: row.name, prices: row.prices, metadata: row.metadata },
      context,
    );
  }

  #validate(parsed: ReturnType<typeof parse<typeof ShippingOptionInputSchema>>) {
    const provider = parsed.provider ?? 'manual';
    const issues: ProblemIssue[] = [];
    if (this.providers.get(provider) === undefined)
      issues.push({ path: 'provider', message: `No fulfillment provider "${provider}".` });
    const prices: Record<string, number> = {};
    for (const [currency, amount] of Object.entries(parsed.prices)) {
      const code = currency.toUpperCase();
      if (!this.#options.currencies.includes(code))
        issues.push({
          path: `prices.${currency}`,
          message: `Currency "${currency}" is not enabled.`,
        });
      prices[code] = amount;
    }
    if (issues.length > 0) throw new ValidationError('Invalid shipping option.', issues);
    return { ...parsed, provider, prices };
  }

  async #row(id: string): Promise<ShippingOptionRow> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.shippingOptions)
      .where(eq(this.#t.shippingOptions.id, id));
    if (row === undefined) throw new NotFoundError('Shipping option not found.');
    return row;
  }
}

function toDto(row: ShippingOptionRow): ShippingOptionDto {
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    prices: row.prices,
    enabled: row.enabled,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
