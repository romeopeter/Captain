import {
  ConflictError,
  type CoreTables,
  type DatabaseManager,
  type EventBus,
  isUniqueViolation,
  NotFoundError,
  newId,
  offsetOf,
  type Page,
  type PageRequest,
  type ProblemIssue,
  pageOf,
  ValidationError,
} from '@cpt/core';
import { and, asc, desc, eq, inArray, or, type SQL } from 'drizzle-orm';
import type {
  CommerceTables,
  ProductOption,
  ProductRow,
  ProductStatus,
  VariantRow,
} from '../db/schema.js';
import type {
  InventoryLevelDto,
  MediaRef,
  PriceDto,
  ProductDto,
  StoreProductDto,
  VariantDto,
} from '../dto.js';
import {
  type PriceInput,
  type ProductInput,
  ProductInputSchema,
  type ProductUpdate,
  ProductUpdateSchema,
  parse,
  type VariantInput,
  VariantInputSchema,
  type VariantUpdate,
  VariantUpdateSchema,
} from '../inputs.js';
import type { CommerceOptions } from '../options.js';
import { inChunks, loadMedia, slugify } from '../util.js';
import { ProductExpansions } from './expansions.js';

export interface StoreReadOptions {
  currency: string;
  /** Names of registered product expansions to apply (e.g. `content`). */
  expand?: readonly string[] | undefined;
  locale?: string | undefined;
}

export interface CatalogDeps {
  db: DatabaseManager;
  tables: CommerceTables;
  core: CoreTables;
  events: EventBus;
  options: CommerceOptions;
}

export interface ProductListRequest extends PageRequest {
  q?: string | undefined;
  status?: ProductStatus | undefined;
}

interface PriceRecord {
  variantId: string;
  currency: string;
  amount: number;
  compareAtAmount: number | null;
}

interface Graph {
  variants: Map<string, VariantRow[]>;
  prices: Map<string, PriceRecord[]>;
  inventory: Map<string, InventoryLevelDto>;
  media: Map<string, MediaRef>;
}

/**
 * The catalogue: products, variants, multi-currency price sets and their inventory items.
 * Reads hydrate whole pages with one query per table (never one per product).
 */
export class CatalogService {
  readonly #db: DatabaseManager;
  readonly #t: CommerceTables;
  readonly #core: CoreTables;
  readonly #events: EventBus;
  readonly #options: CommerceOptions;
  /** `?expand=` handlers contributed by other modules (see ProductExpansions). */
  readonly expansions = new ProductExpansions();

  constructor(deps: CatalogDeps) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#core = deps.core;
    this.#events = deps.events;
    this.#options = deps.options;
  }

  get options(): CommerceOptions {
    return this.#options;
  }

  // ---- admin reads ------------------------------------------------------------------------------

  async list(request: ProductListRequest): Promise<Page<ProductDto>> {
    const { products } = this.#t;
    const conditions: SQL[] = [];
    if (request.status !== undefined) conditions.push(eq(products.status, request.status));
    if (request.q !== undefined && request.q.trim() !== '') {
      const term = request.q.trim();
      const match = or(this.#db.ilike(products.title, term), this.#db.ilike(products.handle, term));
      if (match !== undefined) conditions.push(match);
    }
    const where = conditions.length === 0 ? undefined : and(...conditions);
    const [rows, total] = await Promise.all([
      this.#db.current
        .select()
        .from(products)
        .where(where)
        .orderBy(desc(products.createdAt), desc(products.id))
        .limit(request.pageSize)
        .offset(offsetOf(request)),
      this.#db.current.$count(products, where),
    ]);
    return pageOf(await this.#hydrate(rows), total, request);
  }

  async get(id: string): Promise<ProductDto> {
    const [dto] = await this.#hydrate([await this.#productRow(id)]);
    return dto as ProductDto;
  }

  // ---- storefront reads -------------------------------------------------------------------------

  async listStore(
    request: PageRequest & StoreReadOptions & { q?: string | undefined },
  ): Promise<Page<StoreProductDto>> {
    const currency = this.assertCurrency(request.currency);
    this.expansions.assertKnown(request.expand ?? []);
    const { products } = this.#t;
    const conditions: (SQL | undefined)[] = [eq(products.status, 'published')];
    if (request.q !== undefined && request.q.trim() !== '') {
      conditions.push(
        or(
          this.#db.ilike(products.title, request.q.trim()),
          this.#db.ilike(products.description, request.q.trim()),
        ),
      );
    }
    const where = and(...conditions);
    const [rows, total] = await Promise.all([
      this.#db.current
        .select()
        .from(products)
        .where(where)
        .orderBy(desc(products.createdAt), desc(products.id))
        .limit(request.pageSize)
        .offset(offsetOf(request)),
      this.#db.current.$count(products, where),
    ]);
    const items = await this.expansions.apply(
      await this.#hydrateStore(rows, currency),
      request.expand ?? [],
      {
        currency,
        locale: request.locale,
      },
    );
    return pageOf(items, total, request);
  }

  /** Published products by id, priced in one currency (unknown or unpublished ids are absent). */
  async storeByIds(
    ids: readonly string[],
    currency: string,
  ): Promise<Map<string, StoreProductDto>> {
    const code = this.assertCurrency(currency);
    const { products } = this.#t;
    const rows = await inChunks(ids, (chunk) =>
      this.#db.current
        .select()
        .from(products)
        .where(and(eq(products.status, 'published'), inArray(products.id, chunk))),
    );
    const dtos = await this.#hydrateStore(rows, code);
    return new Map(dtos.map((dto) => [dto.id, dto]));
  }

  /** A published product by id or handle. */
  async getStore(idOrHandle: string, options: StoreReadOptions): Promise<StoreProductDto> {
    const code = this.assertCurrency(options.currency);
    this.expansions.assertKnown(options.expand ?? []);
    const { products } = this.#t;
    const [row] = await this.#db.current
      .select()
      .from(products)
      .where(
        and(
          eq(products.status, 'published'),
          or(eq(products.id, idOrHandle), eq(products.handle, idOrHandle)),
        ),
      )
      .limit(1);
    if (row === undefined) throw new NotFoundError('Product not found.');
    const [dto] = await this.expansions.apply(
      await this.#hydrateStore([row], code),
      options.expand ?? [],
      {
        currency: code,
        locale: options.locale,
      },
    );
    return dto as StoreProductDto;
  }

  // ---- writes -----------------------------------------------------------------------------------

  async create(input: ProductInput): Promise<ProductDto> {
    const parsed = parse(ProductInputSchema, input);
    const options = parsed.options ?? [];
    this.#assertVariantOptions(
      options,
      parsed.variants.map((v) => v.options ?? {}),
      'variants',
    );
    for (const [index, variant] of parsed.variants.entries())
      this.#assertPrices(variant.prices ?? [], `variants.${index}.prices`);
    await this.#assertMedia([parsed.thumbnailId ?? null, ...(parsed.imageIds ?? [])]);

    const id = await this.#db.transaction(async () => {
      const productId = newId('prod');
      await this.#unique(
        () =>
          this.#db.current.insert(this.#t.products).values({
            id: productId,
            handle: parsed.handle ?? slugify(parsed.title),
            title: parsed.title,
            description: parsed.description ?? null,
            status: parsed.status ?? 'draft',
            options,
            thumbnailId: parsed.thumbnailId ?? null,
            imageIds: parsed.imageIds ?? [],
            metadata: parsed.metadata ?? {},
          }),
        'A product with this handle already exists.',
      );
      for (const [position, variant] of parsed.variants.entries()) {
        await this.#insertVariant(productId, parsed.title, variant, position);
      }
      return productId;
    });
    const product = await this.get(id);
    await this.#events.emit('product.created', {
      id,
      handle: product.handle,
      title: product.title,
    });
    return product;
  }

  async update(id: string, input: ProductUpdate): Promise<ProductDto> {
    const parsed = parse(ProductUpdateSchema, input);
    await this.#db.transaction(async () => {
      await this.#productRow(id);
      if (parsed.options !== undefined) {
        const variants = await this.#db.current
          .select()
          .from(this.#t.variants)
          .where(eq(this.#t.variants.productId, id));
        this.#assertVariantOptions(
          parsed.options,
          variants.map((v) => v.options),
          'options',
        );
      }
      await this.#assertMedia([parsed.thumbnailId ?? null, ...(parsed.imageIds ?? [])]);
      if (Object.keys(parsed).length === 0) return;
      await this.#unique(
        () =>
          this.#db.current.update(this.#t.products).set(parsed).where(eq(this.#t.products.id, id)),
        'A product with this handle already exists.',
      );
    });
    const product = await this.get(id);
    await this.#events.emit('product.updated', {
      id,
      handle: product.handle,
      title: product.title,
    });
    return product;
  }

  /**
   * Deletes a product with its variants, prices and inventory. Orders keep their line-item
   * snapshots. Archiving (`status: 'archived'`) is the reversible alternative.
   */
  async delete(id: string): Promise<void> {
    await this.#db.transaction(async () => {
      const row = await this.#productRow(id);
      await this.#db.current.delete(this.#t.products).where(eq(this.#t.products.id, row.id));
      await this.#events.emit('product.deleted', { id, handle: row.handle, title: row.title });
    });
  }

  async addVariant(productId: string, input: VariantInput): Promise<ProductDto> {
    const parsed = parse(VariantInputSchema, input);
    await this.#db.transaction(async () => {
      const product = await this.#productRow(productId);
      const siblings = await this.#db.current
        .select()
        .from(this.#t.variants)
        .where(eq(this.#t.variants.productId, productId));
      this.#assertVariantOptions(
        product.options,
        [...siblings.map((v) => v.options), parsed.options ?? {}],
        'options',
      );
      this.#assertPrices(parsed.prices ?? [], 'prices');
      await this.#insertVariant(productId, product.title, parsed, siblings.length);
    });
    return this.#changed(productId);
  }

  async updateVariant(variantId: string, input: VariantUpdate): Promise<ProductDto> {
    const parsed = parse(VariantUpdateSchema, input);
    const productId = await this.#db.transaction(async () => {
      const variant = await this.#variantRow(variantId);
      if (parsed.options !== undefined) {
        const product = await this.#productRow(variant.productId);
        const siblings = await this.#db.current
          .select()
          .from(this.#t.variants)
          .where(eq(this.#t.variants.productId, variant.productId));
        this.#assertVariantOptions(
          product.options,
          siblings.map((v) => (v.id === variantId ? (parsed.options ?? {}) : v.options)),
          'options',
        );
      }
      const { prices, ...fields } = parsed;
      if (Object.keys(fields).length > 0) {
        await this.#unique(
          () =>
            this.#db.current
              .update(this.#t.variants)
              .set(fields)
              .where(eq(this.#t.variants.id, variantId)),
          'A variant with this SKU already exists.',
        );
      }
      if (prices !== undefined) await this.setPrices(variantId, prices);
      return variant.productId;
    });
    return this.#changed(productId);
  }

  async deleteVariant(variantId: string): Promise<ProductDto> {
    const productId = await this.#db.transaction(async () => {
      const variant = await this.#variantRow(variantId);
      const count = await this.#db.current.$count(
        this.#t.variants,
        eq(this.#t.variants.productId, variant.productId),
      );
      if (count <= 1)
        throw new ConflictError(
          'A product needs at least one variant; delete the product instead.',
        );
      await this.#db.current.delete(this.#t.variants).where(eq(this.#t.variants.id, variantId));
      return variant.productId;
    });
    return this.#changed(productId);
  }

  /** Replaces every price of a variant (one per currency). */
  async setPrices(variantId: string, prices: readonly PriceInput[]): Promise<void> {
    const parsed = prices.map((price, index) => ({
      ...price,
      currency: price.currency.toUpperCase(),
      index,
    }));
    this.#assertPrices(parsed, 'prices');
    await this.#db.transaction(async () => {
      const [set] = await this.#db.current
        .select()
        .from(this.#t.priceSets)
        .where(eq(this.#t.priceSets.variantId, variantId));
      if (set === undefined) throw new NotFoundError('Variant not found.');
      await this.#db.current.delete(this.#t.prices).where(eq(this.#t.prices.priceSetId, set.id));
      if (parsed.length > 0) {
        await this.#db.current.insert(this.#t.prices).values(
          parsed.map((price) => ({
            id: newId('price'),
            priceSetId: set.id,
            currency: price.currency,
            amount: price.amount,
            compareAtAmount: price.compareAtAmount ?? null,
          })),
        );
      }
    });
  }

  /** Prices of variants in one currency (null when a variant has none). */
  async pricesFor(variantIds: readonly string[], currency: string): Promise<Map<string, PriceDto>> {
    const records = await this.#prices(variantIds);
    const result = new Map<string, PriceDto>();
    for (const [variantId, list] of records) {
      const price = list.find((p) => p.currency === currency);
      if (price !== undefined) {
        result.set(variantId, {
          currency,
          amount: price.amount,
          compareAtAmount: price.compareAtAmount,
        });
      }
    }
    return result;
  }

  assertCurrency(currency: string): string {
    const code = currency.toUpperCase();
    if (!this.#options.currencies.includes(code)) {
      throw new ValidationError(`Currency "${currency}" is not enabled.`, [
        { path: 'currency', message: `Use one of: ${this.#options.currencies.join(', ')}.` },
      ]);
    }
    return code;
  }

  // ---- internals --------------------------------------------------------------------------------

  async #insertVariant(
    productId: string,
    productTitle: string,
    input: VariantInput,
    position: number,
  ): Promise<void> {
    const variantId = newId('var');
    const options = input.options ?? {};
    const title = input.title ?? (Object.values(options).join(' / ') || productTitle);
    await this.#unique(
      () =>
        this.#db.current.insert(this.#t.variants).values({
          id: variantId,
          productId,
          sku: input.sku,
          title,
          options,
          position,
          manageInventory: input.manageInventory ?? true,
          allowBackorder: input.allowBackorder ?? false,
          metadata: input.metadata ?? {},
        }),
      `A variant with SKU "${input.sku}" already exists.`,
    );
    await this.#db.current.insert(this.#t.priceSets).values({ id: newId('pset'), variantId });
    await this.#db.current.insert(this.#t.inventoryItems).values({
      id: newId('inv'),
      variantId,
      stockedQuantity: input.stockedQuantity ?? 0,
      reservedQuantity: 0,
    });
    if (input.prices !== undefined) await this.setPrices(variantId, input.prices);
  }

  async #changed(productId: string): Promise<ProductDto> {
    const product = await this.get(productId);
    await this.#events.emit('product.updated', {
      id: productId,
      handle: product.handle,
      title: product.title,
    });
    return product;
  }

  /** Variants must use exactly the product's options, with allowed values, in unique combinations. */
  #assertVariantOptions(
    options: readonly ProductOption[],
    variants: ReadonlyArray<Record<string, string>>,
    path: string,
  ): void {
    const issues: ProblemIssue[] = [];
    const allowed = new Map(options.map((option) => [option.name, new Set(option.values)]));
    const seen = new Set<string>();
    variants.forEach((values, index) => {
      for (const [name, value] of Object.entries(values)) {
        const valuesFor = allowed.get(name);
        if (valuesFor === undefined)
          issues.push({ path: `${path}.${index}`, message: `Unknown option "${name}".` });
        else if (!valuesFor.has(value))
          issues.push({
            path: `${path}.${index}`,
            message: `"${value}" is not a value of "${name}".`,
          });
      }
      for (const name of allowed.keys()) {
        if (!(name in values))
          issues.push({
            path: `${path}.${index}`,
            message: `Missing a value for option "${name}".`,
          });
      }
      const key = JSON.stringify([...allowed.keys()].map((name) => values[name] ?? null));
      if (allowed.size > 0 && seen.has(key))
        issues.push({
          path: `${path}.${index}`,
          message: 'Another variant has the same option values.',
        });
      seen.add(key);
    });
    if (issues.length > 0)
      throw new ValidationError('Variant options do not match the product options.', issues);
  }

  #assertPrices(prices: ReadonlyArray<{ currency: string }>, path: string): void {
    const issues: ProblemIssue[] = [];
    const seen = new Set<string>();
    prices.forEach((price, index) => {
      const currency = price.currency.toUpperCase();
      if (!this.#options.currencies.includes(currency)) {
        issues.push({
          path: `${path}.${index}.currency`,
          message: `Currency "${currency}" is not enabled.`,
        });
      }
      if (seen.has(currency))
        issues.push({
          path: `${path}.${index}.currency`,
          message: `Duplicate price for ${currency}.`,
        });
      seen.add(currency);
    });
    if (issues.length > 0) throw new ValidationError('Invalid prices.', issues);
  }

  async #assertMedia(ids: ReadonlyArray<string | null>): Promise<void> {
    const wanted = ids.filter((id): id is string => id !== null);
    if (wanted.length === 0) return;
    const found = await loadMedia(this.#db, this.#core, wanted);
    const missing = wanted.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw new ValidationError(
        'Unknown media.',
        missing.map((id) => ({ path: 'media', message: `Media "${id}" does not exist.` })),
      );
    }
  }

  async #unique<T>(write: () => Promise<T>, message: string): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictError(message);
      throw error;
    }
  }

  async #productRow(id: string): Promise<ProductRow> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.products)
      .where(eq(this.#t.products.id, id))
      .limit(1);
    if (row === undefined) throw new NotFoundError('Product not found.');
    return row;
  }

  async #variantRow(id: string): Promise<VariantRow> {
    const [row] = await this.#db.current
      .select()
      .from(this.#t.variants)
      .where(eq(this.#t.variants.id, id))
      .limit(1);
    if (row === undefined) throw new NotFoundError('Variant not found.');
    return row;
  }

  async #prices(variantIds: readonly string[]): Promise<Map<string, PriceRecord[]>> {
    const { prices, priceSets } = this.#t;
    const rows = await inChunks(variantIds, (chunk) =>
      this.#db.current
        .select({
          variantId: priceSets.variantId,
          currency: prices.currency,
          amount: prices.amount,
          compareAtAmount: prices.compareAtAmount,
        })
        .from(prices)
        .innerJoin(priceSets, eq(priceSets.id, prices.priceSetId))
        .where(inArray(priceSets.variantId, chunk))
        .orderBy(asc(prices.currency)),
    );
    const grouped = new Map<string, PriceRecord[]>();
    for (const row of rows) {
      const list = grouped.get(row.variantId) ?? [];
      list.push(row);
      grouped.set(row.variantId, list);
    }
    return grouped;
  }

  async #graph(products: readonly ProductRow[]): Promise<Graph> {
    const { variants, inventoryItems } = this.#t;
    const variantRows = await inChunks(
      products.map((p) => p.id),
      (chunk) =>
        this.#db.current
          .select()
          .from(variants)
          .where(inArray(variants.productId, chunk))
          .orderBy(asc(variants.position), asc(variants.id)),
    );
    const variantIds = variantRows.map((v) => v.id);
    const [prices, inventoryRows, media] = await Promise.all([
      this.#prices(variantIds),
      inChunks(variantIds, (chunk) =>
        this.#db.current
          .select()
          .from(inventoryItems)
          .where(inArray(inventoryItems.variantId, chunk)),
      ),
      loadMedia(
        this.#db,
        this.#core,
        products.flatMap((p) => [p.thumbnailId ?? '', ...p.imageIds]),
      ),
    ]);
    const grouped = new Map<string, VariantRow[]>();
    for (const variant of variantRows) {
      const list = grouped.get(variant.productId) ?? [];
      list.push(variant);
      grouped.set(variant.productId, list);
    }
    return {
      variants: grouped,
      prices,
      media,
      inventory: new Map(
        inventoryRows.map((row) => [
          row.variantId,
          {
            stockedQuantity: row.stockedQuantity,
            reservedQuantity: row.reservedQuantity,
            availableQuantity: row.stockedQuantity - row.reservedQuantity,
          },
        ]),
      ),
    };
  }

  async #hydrate(products: readonly ProductRow[]): Promise<ProductDto[]> {
    const graph = await this.#graph(products);
    return products.map((product) => ({
      id: product.id,
      handle: product.handle,
      title: product.title,
      description: product.description,
      status: product.status,
      options: product.options,
      thumbnail:
        product.thumbnailId === null ? null : (graph.media.get(product.thumbnailId) ?? null),
      images: product.imageIds.flatMap((id) => graph.media.get(id) ?? []),
      metadata: product.metadata,
      createdAt: product.createdAt.toISOString(),
      updatedAt: product.updatedAt.toISOString(),
      variants: (graph.variants.get(product.id) ?? []).map(
        (variant): VariantDto => ({
          id: variant.id,
          productId: variant.productId,
          sku: variant.sku,
          title: variant.title,
          options: variant.options,
          position: variant.position,
          manageInventory: variant.manageInventory,
          allowBackorder: variant.allowBackorder,
          metadata: variant.metadata,
          prices: (graph.prices.get(variant.id) ?? []).map(
            ({ currency, amount, compareAtAmount }) => ({
              currency,
              amount,
              compareAtAmount,
            }),
          ),
          inventory: graph.inventory.get(variant.id) ?? null,
          createdAt: variant.createdAt.toISOString(),
          updatedAt: variant.updatedAt.toISOString(),
        }),
      ),
    }));
  }

  async #hydrateStore(
    products: readonly ProductRow[],
    currency: string,
  ): Promise<StoreProductDto[]> {
    const graph = await this.#graph(products);
    return products.map((product) => {
      const variants = (graph.variants.get(product.id) ?? []).map((variant) => {
        const price = graph.prices.get(variant.id)?.find((p) => p.currency === currency);
        const level = graph.inventory.get(variant.id);
        const inStock =
          !variant.manageInventory || variant.allowBackorder || (level?.availableQuantity ?? 0) > 0;
        return {
          id: variant.id,
          sku: variant.sku,
          title: variant.title,
          options: variant.options,
          price:
            price === undefined
              ? null
              : { currency, amount: price.amount, compareAtAmount: price.compareAtAmount },
          inStock,
        };
      });
      const amounts = variants.flatMap((v) => (v.price === null ? [] : [v.price.amount]));
      return {
        id: product.id,
        handle: product.handle,
        title: product.title,
        description: product.description,
        options: product.options,
        thumbnail:
          product.thumbnailId === null ? null : (graph.media.get(product.thumbnailId) ?? null),
        images: product.imageIds.flatMap((id) => graph.media.get(id) ?? []),
        variants,
        priceRange:
          amounts.length === 0
            ? null
            : { min: Math.min(...amounts), max: Math.max(...amounts), currency },
      };
    });
  }
}
