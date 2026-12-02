import { describe, expect, it } from 'vitest';
import { idTimestamp, newId, ulid } from '../src/index.js';

describe('ids', () => {
  it('generates prefixed Crockford base32 ULIDs', () => {
    expect(newId('usr')).toMatch(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('is monotonic within the same millisecond', () => {
    const now = Date.now();
    const ids = Array.from({ length: 1000 }, () => ulid(now));
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('encodes the creation time', () => {
    const before = Date.now();
    const id = newId('med');
    expect(idTimestamp(id).getTime()).toBeGreaterThanOrEqual(before - 1);
    expect(idTimestamp(id).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('rejects invalid prefixes', () => {
    expect(() => newId('User')).toThrow(/Invalid id prefix/);
    expect(() => newId('x')).toThrow(/Invalid id prefix/);
  });
});
