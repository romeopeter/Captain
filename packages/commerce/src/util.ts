import type { CoreTables, DatabaseManager } from '@cpt/core';
import { inArray } from 'drizzle-orm';
import type { MediaRef } from './dto.js';

/** Runs `load` over `ids` in chunks, so IN (...) lists stay within driver parameter limits. */
export async function inChunks<T>(
  ids: readonly string[],
  load: (chunk: string[]) => Promise<T[]>,
  size = 500,
): Promise<T[]> {
  const unique = [...new Set(ids)];
  const results: T[] = [];
  for (let i = 0; i < unique.length; i += size)
    results.push(...(await load(unique.slice(i, i + size))));
  return results;
}

/** URL-friendly handle from a title: "Classic Tee (Blue)" -> "classic-tee-blue". */
export function slugify(value: string): string {
  return (
    value
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120) || 'product'
  );
}

export function iso(date: Date | null): string | null {
  return date === null ? null : date.toISOString();
}

/** Loads core media rows as compact references, keyed by id. */
export async function loadMedia(
  db: DatabaseManager,
  core: CoreTables,
  ids: readonly string[],
): Promise<Map<string, MediaRef>> {
  const rows = await inChunks(
    ids.filter((id) => id !== ''),
    (chunk) => db.current.select().from(core.media).where(inArray(core.media.id, chunk)),
  );
  return new Map(
    rows.map((row) => [
      row.id,
      { id: row.id, url: row.url, alt: row.alt, width: row.width, height: row.height },
    ]),
  );
}
