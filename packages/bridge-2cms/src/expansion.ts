import type { ProductExpander } from '@cpt/commerce';
import {
  type ContentSchemaService,
  type ContentTables,
  type EntryDto,
  type EntryRow,
  type EntryService,
  formatEntry,
  populate,
  ReferenceLoaders,
} from '@cpt/content';
import {
  type CoreTables,
  type DatabaseManager,
  type PublicMedia,
  toPublicMedia,
  ValidationError,
} from '@cpt/core';
import { and, eq, inArray } from 'drizzle-orm';
import { STORY_RELATION, STORY_TYPE } from './story-type.js';

/**
 * `GET /store/products?expand=content`: each product gets its published ProductStory (in the
 * requested locale) with media populated, resolved for the whole page in ONE database round-trip:
 *
 *   SELECT ...
 *   FROM cpt_entity_links l
 *   JOIN content_entries e          ON e.document_id = l.target_id AND e.status = 'published' AND e.locale = ?
 *   LEFT JOIN content_references r  ON r.entry_id = e.id AND r.kind = 'media'
 *   LEFT JOIN cpt_media m           ON m.id = r.target_id
 *   WHERE l.relation = 'product-story' AND l.source_id IN (...page product ids)
 *
 * The rows are then assembled in memory (formatting and population run against the prefetched
 * media). This works because every table involved is reachable through plain joins: the link
 * registry, the content reference index and the core media table, all portable SQL.
 */
export function contentExpander(deps: {
  db: DatabaseManager;
  core: CoreTables;
  content: ContentTables;
  schema: ContentSchemaService;
  entries: EntryService;
}): ProductExpander {
  return async (products, context) => {
    const result = new Map<string, EntryDto>();
    if (products.length === 0) return result;
    const snapshot = await deps.schema.snapshot();
    const type = snapshot.types.get(STORY_TYPE);
    if (type === undefined) return result;

    const contentOptions = deps.entries.options;
    const locale = type.options.localized ? (context.locale ?? contentOptions.defaultLocale) : '';
    if (type.options.localized && !contentOptions.locales.includes(locale)) {
      throw new ValidationError(`Unknown locale "${locale}".`, [
        { path: 'locale', message: `Use one of: ${contentOptions.locales.join(', ')}.` },
      ]);
    }

    const { entityLinks, media } = deps.core;
    const { entries, references } = deps.content;
    const rows = await deps.db.current
      .select({ productId: entityLinks.sourceId, entry: entries, reference: references, media })
      .from(entityLinks)
      .innerJoin(
        entries,
        and(
          eq(entries.documentId, entityLinks.targetId),
          eq(entries.typeId, type.id),
          eq(entries.status, 'published'),
          eq(entries.locale, locale),
        ),
      )
      .leftJoin(references, and(eq(references.entryId, entries.id), eq(references.kind, 'media')))
      .leftJoin(media, eq(media.id, references.targetId))
      .where(
        and(
          eq(entityLinks.relation, STORY_RELATION),
          inArray(
            entityLinks.sourceId,
            products.map((p) => p.id),
          ),
        ),
      );

    const storyByProduct = new Map<string, EntryRow>();
    const mediaById = new Map<string, PublicMedia>();
    for (const row of rows) {
      storyByProduct.set(row.productId, row.entry);
      if (row.media !== null) mediaById.set(row.media.id, toPublicMedia(row.media));
    }

    const loaders = new ReferenceLoaders();
    loaders.register('media', async () => mediaById, 'bridge-2cms');
    const productIds = [...storyByProduct.keys()];
    const dtos = productIds.map((id) =>
      formatEntry(storyByProduct.get(id) as EntryRow, type, snapshot, { authorized: false }),
    );
    const populated = await populate(dtos, type, snapshot, { all: true }, loaders, {
      locale,
      status: 'published',
      authorized: false,
      query: {},
    });
    productIds.forEach((id, index) => {
      const dto = populated[index];
      if (dto !== undefined) result.set(id, dto);
    });
    return result;
  };
}
