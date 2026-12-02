import { and, asc, eq, inArray, or, type SQL } from 'drizzle-orm';
import { newId } from '../db/ids.js';
import type { DatabaseManager } from '../db/manager.js';
import type { CoreTables, EntityLinkRow } from '../db/schema/core.js';
import type { EventBus, LinkEventPayload } from '../events/types.js';
import { ConflictError, isUniqueViolation, ModuleError } from '../kernel/errors.js';
import type { Logger } from '../kernel/logger.js';
import type { LinkRegistry } from './registry.js';

export interface CreateLinkInput {
  relation: string;
  sourceId: string;
  targetId: string;
  position?: number;
  metadata?: Record<string, unknown>;
}

export interface LinkQuery {
  relation?: string;
  sourceType?: string;
  sourceId?: string;
  targetType?: string;
  targetId?: string;
  limit?: number;
}

/** SQLite caps bound parameters per statement; chunk large IN (...) lists. */
const IN_CHUNK = 500;

/**
 * Reads and writes `cpt_entity_links`, the pivot that connects entities across modules.
 *
 * Why a pivot instead of foreign keys: a FK from `products.story_id` to a content table would make
 * commerce's schema depend on content's schema, so neither module could be disabled or migrated
 * independently. The pivot keeps both schemas self-contained; integrity across the boundary is
 * maintained by events (deleting either side removes its links).
 */
export class LinkService {
  readonly #db: DatabaseManager;
  readonly #t: CoreTables;
  readonly #events: EventBus;
  readonly #registry: LinkRegistry;
  readonly #logger: Logger;

  constructor(deps: {
    db: DatabaseManager;
    tables: CoreTables;
    events: EventBus;
    registry: LinkRegistry;
    logger: Logger;
  }) {
    this.#db = deps.db;
    this.#t = deps.tables;
    this.#events = deps.events;
    this.#registry = deps.registry;
    this.#logger = deps.logger;
  }

  async create(input: CreateLinkInput): Promise<EntityLinkRow> {
    const link = this.#registry.require(input.relation);
    const { entityLinks } = this.#t;
    return this.#db.transaction(async (tx) => {
      if (link.cardinality === 'one-to-one') {
        const [taken] = await tx
          .select({ id: entityLinks.id })
          .from(entityLinks)
          .where(and(eq(entityLinks.relation, link.name), eq(entityLinks.sourceId, input.sourceId)))
          .limit(1);
        if (taken !== undefined) {
          throw new ConflictError(
            `${link.source.type} "${input.sourceId}" already has a "${link.name}" link.`,
          );
        }
      }
      if (link.cardinality === 'one-to-one' || link.cardinality === 'one-to-many') {
        const [taken] = await tx
          .select({ id: entityLinks.id })
          .from(entityLinks)
          .where(and(eq(entityLinks.relation, link.name), eq(entityLinks.targetId, input.targetId)))
          .limit(1);
        if (taken !== undefined) {
          throw new ConflictError(
            `${link.target.type} "${input.targetId}" is already linked through "${link.name}".`,
          );
        }
      }
      try {
        const [row] = await tx
          .insert(entityLinks)
          .values({
            id: newId('lnk'),
            relation: link.name,
            sourceModule: link.source.module,
            sourceType: link.source.type,
            sourceId: input.sourceId,
            targetModule: link.target.module,
            targetType: link.target.type,
            targetId: input.targetId,
            position: input.position ?? 0,
            metadata: input.metadata ?? {},
          })
          .returning();
        if (row === undefined) throw new ModuleError('Link insert returned no row.');
        await this.#events.emit('link.created', toPayload(row));
        return row;
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictError(`These entities are already linked through "${link.name}".`);
        }
        throw error;
      }
    });
  }

  /** Removes one link. Returns whether a link existed. */
  async remove(relation: string, sourceId: string, targetId: string): Promise<boolean> {
    const { entityLinks } = this.#t;
    return this.#db.transaction(async (tx) => {
      const rows = await tx
        .delete(entityLinks)
        .where(
          and(
            eq(entityLinks.relation, relation),
            eq(entityLinks.sourceId, sourceId),
            eq(entityLinks.targetId, targetId),
          ),
        )
        .returning();
      for (const row of rows) await this.#events.emit('link.removed', toPayload(row));
      return rows.length > 0;
    });
  }

  async list(query: LinkQuery = {}): Promise<EntityLinkRow[]> {
    const { entityLinks } = this.#t;
    const conditions: SQL[] = [];
    if (query.relation !== undefined) conditions.push(eq(entityLinks.relation, query.relation));
    if (query.sourceType !== undefined)
      conditions.push(eq(entityLinks.sourceType, query.sourceType));
    if (query.sourceId !== undefined) conditions.push(eq(entityLinks.sourceId, query.sourceId));
    if (query.targetType !== undefined)
      conditions.push(eq(entityLinks.targetType, query.targetType));
    if (query.targetId !== undefined) conditions.push(eq(entityLinks.targetId, query.targetId));
    return this.#db.current
      .select()
      .from(entityLinks)
      .where(conditions.length === 0 ? undefined : and(...conditions))
      .orderBy(asc(entityLinks.position), asc(entityLinks.id))
      .limit(Math.min(query.limit ?? 100, 1000));
  }

  async targetsOf(relation: string, sourceId: string): Promise<EntityLinkRow[]> {
    return this.list({ relation, sourceId, limit: 1000 });
  }

  async sourcesOf(relation: string, targetId: string): Promise<EntityLinkRow[]> {
    return this.list({ relation, targetId, limit: 1000 });
  }

  /**
   * Batched lookup for many sources in one query per 500 ids: no N+1 when a storefront lists 50
   * products and expands each product's linked content.
   */
  async targetsOfMany(
    relation: string,
    sourceIds: readonly string[],
  ): Promise<Map<string, EntityLinkRow[]>> {
    const { entityLinks } = this.#t;
    const result = new Map<string, EntityLinkRow[]>();
    const unique = [...new Set(sourceIds)];
    for (let i = 0; i < unique.length; i += IN_CHUNK) {
      const chunk = unique.slice(i, i + IN_CHUNK);
      const rows = await this.#db.current
        .select()
        .from(entityLinks)
        .where(and(eq(entityLinks.relation, relation), inArray(entityLinks.sourceId, chunk)))
        .orderBy(asc(entityLinks.position), asc(entityLinks.id));
      for (const row of rows) {
        const list = result.get(row.sourceId) ?? [];
        list.push(row);
        result.set(row.sourceId, list);
      }
    }
    return result;
  }

  /** Removes every link touching an entity (either side). Returns the number removed. */
  async removeAllFor(type: string, id: string): Promise<number> {
    const { entityLinks } = this.#t;
    return this.#db.transaction(async (tx) => {
      const rows = await tx
        .delete(entityLinks)
        .where(
          or(
            and(eq(entityLinks.sourceType, type), eq(entityLinks.sourceId, id)),
            and(eq(entityLinks.targetType, type), eq(entityLinks.targetId, id)),
          ),
        )
        .returning();
      for (const row of rows) await this.#events.emit('link.removed', toPayload(row));
      return rows.length;
    });
  }

  /**
   * Subscribes to `<type>.deleted` events for every linked entity type, so links never outlive the
   * entities they connect, no matter which module deleted them.
   */
  listen(events: EventBus): void {
    events.onAny(
      async (event) => {
        if (!event.name.endsWith('.deleted')) return;
        const type = event.name.slice(0, -'.deleted'.length);
        if (!this.#registry.linkedTypes().has(type)) return;
        const id = (event.payload as { id?: unknown }).id;
        if (typeof id !== 'string') return;
        const removed = await this.removeAllFor(type, id);
        if (removed > 0) this.#logger.debug({ type, id, removed }, 'cascaded link removal');
      },
      { id: 'core.links.cascade' },
    );
  }
}

function toPayload(row: EntityLinkRow): LinkEventPayload {
  return {
    id: row.id,
    relation: row.relation,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    targetType: row.targetType,
    targetId: row.targetId,
  };
}
