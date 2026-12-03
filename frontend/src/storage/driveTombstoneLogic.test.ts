import { describe, it, expect } from 'vitest';
import {
  TOMBSTONE_TTL_MS, addTombstone, pruneTombstones, filterTombstoned, readTombstones, writeTombstones, TOMBSTONE_KEY,
} from './driveTombstoneLogic';

const T0 = 1_000_000;

describe('driveTombstoneLogic', () => {
  it('a trashed id is filtered out; other ids survive', () => {
    const t = addTombstone({}, 'a', T0);
    expect(filterTombstoned([{ id: 'a' }, { id: 'b' }], t, T0 + 1000)).toEqual([{ id: 'b' }]);
  });

  it('addTombstone does not mutate its input', () => {
    const before = {};
    addTombstone(before, 'a', T0);
    expect(before).toEqual({});
  });

  it('an entry older than the TTL is pruned and stops filtering', () => {
    const t = addTombstone(addTombstone({}, 'old', T0), 'fresh', T0 + TOMBSTONE_TTL_MS - 1);
    const pruned = pruneTombstones(t, T0 + TOMBSTONE_TTL_MS);
    expect(Object.keys(pruned)).toEqual(['fresh']);
    expect(filterTombstoned([{ id: 'old' }, { id: 'fresh' }], t, T0 + TOMBSTONE_TTL_MS)).toEqual([{ id: 'old' }]);
  });

  it('readTombstones tolerates a missing key and malformed JSON', () => {
    expect(readTombstones({ getItem: () => null })).toEqual({});
    expect(readTombstones({ getItem: () => '{not json' })).toEqual({});
    expect(readTombstones({ getItem: () => '[1,2]' })).toEqual({});
    expect(readTombstones({ getItem: () => '{"a": 5, "b": "x"}' })).toEqual({ a: 5 });
  });

  it('read/write round-trip under the tombstone key', () => {
    const bag: Record<string, string> = {};
    const storage = { getItem: (k: string) => bag[k] ?? null, setItem: (k: string, v: string) => { bag[k] = v; } };
    writeTombstones(storage, { a: T0 });
    expect(Object.keys(bag)).toEqual([TOMBSTONE_KEY]);
    expect(readTombstones(storage)).toEqual({ a: T0 });
  });

  it('writeTombstones swallows a throwing storage (private mode, quota)', () => {
    expect(() => writeTombstones({ setItem: () => { throw new Error('QuotaExceeded'); } }, { a: T0 })).not.toThrow();
    expect(readTombstones({ getItem: () => { throw new Error('SecurityError'); } })).toEqual({});
  });
});
