import { type DatabaseManager, ModuleError } from '@cpt/core';
import { eq, sql } from 'drizzle-orm';
import type { CommerceTables } from '../db/schema.js';

/**
 * Gap-free-ish sequential numbers (order #1000, #1001, ...) that work on both dialects. The UPDATE
 * takes the row lock, so concurrent checkouts get distinct numbers; a rolled-back checkout leaves no
 * gap because its increment rolls back too.
 */
export class Counters {
  readonly #db: DatabaseManager;
  readonly #t: CommerceTables;

  constructor(db: DatabaseManager, tables: CommerceTables) {
    this.#db = db;
    this.#t = tables;
  }

  async ensure(name: string, start: number): Promise<void> {
    await this.#db.current
      .insert(this.#t.counters)
      .values({ name, value: start - 1 })
      .onConflictDoNothing();
  }

  async next(name: string): Promise<number> {
    const { counters } = this.#t;
    const [row] = await this.#db.current
      .update(counters)
      .set({ value: sql`${counters.value} + 1` })
      .where(eq(counters.name, name))
      .returning({ value: counters.value });
    if (row === undefined) throw new ModuleError(`Counter "${name}" is not initialized.`);
    return row.value;
  }
}
