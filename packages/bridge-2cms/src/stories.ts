import type { CommerceTables } from '@cpt/commerce';
import type { EntryDto, EntryService } from '@cpt/content';
import {
  type CoreTables,
  type DatabaseManager,
  type EventBus,
  type LinkService,
  type Logger,
  NotFoundError,
} from '@cpt/core';
import { and, asc, eq, notExists, sql } from 'drizzle-orm';
import type { BridgeOptions } from './options.js';
import { STORY_RELATION, STORY_TYPE } from './story-type.js';

/**
 * Keeps one ProductStory per product, connected through the core link registry
 * (`cpt_entity_links`, relation `product-story`): neither commerce nor content stores the other's
 * ids in its own tables.
 */
export class StoryService {
  readonly #db: DatabaseManager;
  readonly #core: CoreTables;
  readonly #commerce: CommerceTables;
  readonly #links: LinkService;
  readonly #entries: EntryService;
  readonly #options: BridgeOptions;
  readonly #logger: Logger;

  constructor(deps: {
    db: DatabaseManager;
    core: CoreTables;
    commerce: CommerceTables;
    links: LinkService;
    entries: EntryService;
    options: BridgeOptions;
    logger: Logger;
  }) {
    this.#db = deps.db;
    this.#core = deps.core;
    this.#commerce = deps.commerce;
    this.#links = deps.links;
    this.#entries = deps.entries;
    this.#options = deps.options;
    this.#logger = deps.logger;
  }

  /** The story document id linked to a product, or null. */
  async storyIdFor(productId: string): Promise<string | null> {
    const [link] = await this.#links.targetsOf(STORY_RELATION, productId);
    return link?.targetId ?? null;
  }

  /** The editable (draft) story of a product, or null when it has none. */
  async get(productId: string): Promise<EntryDto | null> {
    const storyId = await this.storyIdFor(productId);
    if (storyId === null) return null;
    return this.#entries.get(STORY_TYPE, storyId, { status: 'draft', authorized: true });
  }

  /**
   * Creates the product's story (a draft headed with the product title) unless one exists.
   * Idempotent and race-safe: the product row is locked (FOR UPDATE on PostgreSQL, the write lock on
   * SQLite) while the link is checked and created, so duplicate `product.created` deliveries cannot
   * produce two stories.
   */
  async ensure(productId: string): Promise<{ story: EntryDto; created: boolean }> {
    const result = await this.#db.transaction(async () => {
      const { products } = this.#commerce;
      const [product] = await this.#db.forUpdate(
        this.#db.current.select().from(products).where(eq(products.id, productId)),
      );
      if (product === undefined) throw new NotFoundError('Product not found.');
      const existing = await this.storyIdFor(productId);
      if (existing !== null) return { storyId: existing, created: false };
      const story = await this.#entries.create(STORY_TYPE, {
        headline: product.title.slice(0, 200),
      });
      await this.#links.create({
        relation: STORY_RELATION,
        sourceId: productId,
        targetId: story.id,
      });
      return { storyId: story.id, created: true };
    });
    const story = await this.#entries.get(STORY_TYPE, result.storyId, {
      status: 'draft',
      authorized: true,
    });
    return { story, created: result.created };
  }

  /** Creates stories for products that existed before the bridge was enabled. */
  async sync(): Promise<number> {
    const { products } = this.#commerce;
    const { entityLinks } = this.#core;
    const missing = await this.#db.current
      .select({ id: products.id })
      .from(products)
      .where(
        notExists(
          this.#db.current
            .select({ one: sql`1` })
            .from(entityLinks)
            .where(
              and(eq(entityLinks.relation, STORY_RELATION), eq(entityLinks.sourceId, products.id)),
            ),
        ),
      )
      .orderBy(asc(products.createdAt));
    let created = 0;
    for (const { id } of missing) {
      if ((await this.ensure(id)).created) created++;
    }
    return created;
  }

  /**
   * - `product.created` -> create the story (when `autoCreateStories`).
   * - `link.removed` for a deleted product -> delete its story (when `deleteStoriesWithProducts`).
   *
   * Deletion listens to `link.removed` rather than `product.deleted`: the core link registry removes
   * the link when the product is deleted and then emits `link.removed`, so the story id is never lost
   * to a race between two subscribers of the same event. A link removed while the product still
   * exists (an editor unlinking manually) keeps the story.
   */
  listen(events: EventBus): void {
    events.on(
      'product.created',
      async (event) => {
        if (!this.#options.autoCreateStories) return;
        await this.ensure(event.payload.id);
      },
      { id: 'bridge-2cms.stories.create' },
    );
    events.on(
      'link.removed',
      async (event) => {
        if (event.payload.relation !== STORY_RELATION || !this.#options.deleteStoriesWithProducts)
          return;
        const { products } = this.#commerce;
        const [stillThere] = await this.#db.current
          .select({ id: products.id })
          .from(products)
          .where(eq(products.id, event.payload.sourceId));
        if (stillThere !== undefined) return;
        try {
          await this.#entries.delete(STORY_TYPE, event.payload.targetId);
          this.#logger.debug(
            { productId: event.payload.sourceId, storyId: event.payload.targetId },
            'deleted product story',
          );
        } catch (error) {
          if (!(error instanceof NotFoundError)) throw error;
        }
      },
      { id: 'bridge-2cms.stories.cleanup' },
    );
  }
}
