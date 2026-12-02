/**
 * Compile-time proof of the "type facade": for every ColumnKit primitive, the SQLite and
 * PostgreSQL builders carry the same TypeScript data type. If someone maps a column differently
 * in one dialect, `npm run typecheck` fails here.
 */
import { describe, expect, it } from 'vitest';
import { pgKitTyped, sqliteKit } from '../../src/db/kit.js';

type DataOf<B> = B extends { _: { data: infer D } }
  ? D
  : B extends { _: { $type: infer D } }
    ? D
    : never;
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

type Json = { tags: string[] };

export type KitParity = [
  Expect<Equal<DataOf<ReturnType<typeof sqliteKit.id>>, DataOf<ReturnType<typeof pgKitTyped.id>>>>,
  Expect<
    Equal<DataOf<ReturnType<typeof sqliteKit.text>>, DataOf<ReturnType<typeof pgKitTyped.text>>>
  >,
  Expect<
    Equal<
      DataOf<ReturnType<typeof sqliteKit.integer>>,
      DataOf<ReturnType<typeof pgKitTyped.integer>>
    >
  >,
  Expect<
    Equal<DataOf<ReturnType<typeof sqliteKit.bigint>>, DataOf<ReturnType<typeof pgKitTyped.bigint>>>
  >,
  Expect<
    Equal<DataOf<ReturnType<typeof sqliteKit.double>>, DataOf<ReturnType<typeof pgKitTyped.double>>>
  >,
  Expect<
    Equal<
      DataOf<ReturnType<typeof sqliteKit.boolean>>,
      DataOf<ReturnType<typeof pgKitTyped.boolean>>
    >
  >,
  Expect<
    Equal<
      DataOf<ReturnType<typeof sqliteKit.timestamp>>,
      DataOf<ReturnType<typeof pgKitTyped.timestamp>>
    >
  >,
  Expect<
    Equal<
      DataOf<ReturnType<typeof sqliteKit.json<Json>>>,
      DataOf<ReturnType<typeof pgKitTyped.json<Json>>>
    >
  >,
  Expect<Equal<DataOf<ReturnType<typeof sqliteKit.timestamp>>, Date>>,
  Expect<Equal<DataOf<ReturnType<typeof sqliteKit.boolean>>, boolean>>,
];

describe('ColumnKit parity', () => {
  it('maps every logical type in both dialects', () => {
    expect(Object.keys(pgKitTyped).sort()).toEqual(Object.keys(sqliteKit).sort());
  });
});
