import type { DatabaseManager } from '@cpt/core';
import { and, asc, eq, gt } from 'drizzle-orm';
import type { ContentTables } from '../db/schema.js';
import type { CompiledType, SchemaSnapshot } from '../schema/compiler.js';
import { collectReferences } from '../schema/walker.js';

const INSERT_CHUNK = 200;
const REINDEX_BATCH = 500;

/**
 * Maintains the two side indexes of an entry row:
 *  - `content_entry_values`: typed copies of top-level scalar fields (filter / sort);
 *  - `content_references`: every referenced id at any depth (populate / reverse lookup / cleanup).
 *
 * Indexes are rebuilt wholesale on every write of the row ("delete + insert"), inside the same
 * transaction as the write, so they can never disagree with the stored document.
 */
export class EntryIndexer {
  readonly #db: DatabaseManager;
  readonly #t: ContentTables;

  constructor(db: DatabaseManager, tables: ContentTables) {
    this.#db = db;
    this.#t = tables;
  }

  async write(
    row: { id: string; typeId: string },
    data: Record<string, unknown>,
    type: CompiledType,
    snapshot: SchemaSnapshot,
  ): Promise<void> {
    const { values, references } = this.#t;
    await this.#db.current.delete(values).where(eq(values.entryId, row.id));
    await this.#db.current.delete(references).where(eq(references.entryId, row.id));

    const valueRows: (typeof values.$inferInsert)[] = [];
    for (const field of type.indexed.values()) {
      const index = field.handler?.index;
      const raw = data[field.name];
      if (index === undefined || raw === null || raw === undefined) continue;
      const extracted = index.extract(raw, field.options);
      if (extracted === null) continue;
      valueRows.push({
        entryId: row.id,
        typeId: row.typeId,
        field: field.name,
        valueText: index.kind === 'text' ? (extracted as string) : null,
        valueNumber: index.kind === 'number' ? (extracted as number) : null,
        valueDate: index.kind === 'date' ? (extracted as Date) : null,
        valueBool: index.kind === 'bool' ? (extracted as boolean) : null,
      });
    }

    const referenceRows: (typeof references.$inferInsert)[] = [];
    for (const found of collectReferences(type, data, snapshot.components)) {
      const kind = found.field.handler?.references?.kind;
      if (kind === undefined) continue;
      found.ids.forEach((targetId, position) => {
        referenceRows.push({
          entryId: row.id,
          typeId: row.typeId,
          field: found.topField,
          path: found.path,
          position,
          kind,
          targetId,
        });
      });
    }

    for (let i = 0; i < valueRows.length; i += INSERT_CHUNK) {
      await this.#db.current.insert(values).values(valueRows.slice(i, i + INSERT_CHUNK));
    }
    for (let i = 0; i < referenceRows.length; i += INSERT_CHUNK) {
      await this.#db.current.insert(references).values(referenceRows.slice(i, i + INSERT_CHUNK));
    }
  }

  /** Rebuilds the indexes of every entry of a type (after its fields changed), in batches. */
  async reindexType(type: CompiledType, snapshot: SchemaSnapshot): Promise<void> {
    const { entries } = this.#t;
    let cursor = '';
    for (;;) {
      const batch = await this.#db.current
        .select({ id: entries.id, typeId: entries.typeId, data: entries.data })
        .from(entries)
        .where(and(eq(entries.typeId, type.id), gt(entries.id, cursor)))
        .orderBy(asc(entries.id))
        .limit(REINDEX_BATCH);
      for (const row of batch) await this.write(row, row.data, type, snapshot);
      const last = batch.at(-1);
      if (last === undefined || batch.length < REINDEX_BATCH) return;
      cursor = last.id;
    }
  }
}
