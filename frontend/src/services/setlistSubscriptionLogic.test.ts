import { describe, it, expect } from 'vitest';
import { buildShareKeys, createSetlistMerger } from './setlistSubscriptionLogic';
import type { Setlist } from '@/types/setlist';

function sl(id: string, name: string, updatedAt: string, extra: Partial<Setlist> = {}): Setlist {
  return {
    id,
    name,
    ownerId: 'owner',
    createdAt: new Date(updatedAt),
    updatedAt: new Date(updatedAt),
    items: [],
    shares: [],
    ...extra,
  };
}

describe('buildShareKeys', () => {
  it('is the user share and nothing else', () => {
    expect(buildShareKeys('u1')).toEqual([{ kind: 'user', id: 'u1' }]);
  });

  it('never mixes group keys in — the rules cannot evaluate a mixed list', () => {
    const keys = buildShareKeys('u1');
    expect(keys.some((k) => k.kind === 'group')).toBe(false);
    expect(keys).toHaveLength(1);
  });

  it('returns no keys for an empty uid', () => {
    expect(buildShareKeys('')).toEqual([]);
  });
});

describe('createSetlistMerger', () => {
  it('is null until ALL THREE listeners have delivered at least once', () => {
    const m = createSetlistMerger();
    expect(m.merged()).toBeNull();
    m.setOwned([sl('a', 'A', '2026-09-01')]);
    expect(m.merged()).toBeNull();
    m.setGroupShared([]);
    expect(m.merged()).toBeNull();
    m.setUserShared([]);
    expect(m.merged()).toEqual([sl('a', 'A', '2026-09-01')]);
  });

  it('a skipped group listener counts as delivered-empty', () => {
    const m = createSetlistMerger();
    m.setOwned([sl('a', 'A', '2026-09-01')]);
    m.setUserShared([]);
    expect(m.merged()).toBeNull();
    m.setGroupShared([]); // what the caller does when the user has no groups
    expect(m.merged()).toHaveLength(1);
  });

  it('is an empty list — not null — when all three deliver nothing', () => {
    const m = createSetlistMerger();
    m.setUserShared([]);
    m.setGroupShared([]);
    m.setOwned([]);
    expect(m.merged()).toEqual([]);
  });

  it('dedupes a setlist that arrives from more than one listener, owned wins', () => {
    const m = createSetlistMerger();
    m.setOwned([sl('a', 'Owned copy', '2026-09-02', { ownerId: 'me' })]);
    m.setGroupShared([sl('a', 'Group copy', '2026-09-02', { ownerId: 'someone-else' })]);
    m.setUserShared([sl('a', 'User copy', '2026-09-02', { ownerId: 'someone-else' })]);
    const merged = m.merged();
    expect(merged).toHaveLength(1);
    expect(merged![0].ownerId).toBe('me');
    expect(merged![0].name).toBe('Owned copy');
  });

  it('dedupes across the two share listeners', () => {
    const m = createSetlistMerger();
    m.setOwned([]);
    m.setGroupShared([sl('a', 'Shared', '2026-09-02')]);
    m.setUserShared([sl('a', 'Shared', '2026-09-02')]);
    expect(m.merged()).toHaveLength(1);
  });

  it('sorts by updatedAt desc, then by name', () => {
    const m = createSetlistMerger();
    m.setOwned([sl('a', 'Zulu', '2026-09-01'), sl('b', 'Bravo', '2026-09-03')]);
    m.setGroupShared([sl('c', 'Alpha', '2026-09-01')]);
    m.setUserShared([sl('d', 'Mike', '2026-09-05')]);
    expect(m.merged()!.map((s) => s.id)).toEqual(['d', 'b', 'c', 'a']);
  });

  it('reflects a later emission from one listener', () => {
    const m = createSetlistMerger();
    m.setOwned([sl('a', 'A', '2026-09-01')]);
    m.setGroupShared([]);
    m.setUserShared([]);
    expect(m.merged()).toHaveLength(1);
    m.setUserShared([sl('b', 'B', '2026-09-02')]);
    expect(m.merged()!.map((s) => s.id)).toEqual(['b', 'a']);
    m.setOwned([]);
    expect(m.merged()!.map((s) => s.id)).toEqual(['b']);
  });

  // Review item 2: a listener that errors (permission-denied, unavailable, …)
  // must not leave the merge stuck at null forever — the caller marks that
  // slice failed, which counts as delivered-empty, same as a skipped group
  // listener above.
  describe('markFailed', () => {
    it('counts as delivered-empty, unblocking the merge', () => {
      const m = createSetlistMerger();
      m.setOwned([sl('a', 'A', '2026-09-01')]);
      m.markFailed('group');
      m.markFailed('user');
      expect(m.merged()).toEqual([sl('a', 'A', '2026-09-01')]);
    });

    it('works for every slice, not just group/user', () => {
      const m = createSetlistMerger();
      m.markFailed('owned');
      m.markFailed('group');
      m.markFailed('user');
      expect(m.merged()).toEqual([]);
    });

    it('a failed owned listener still lets the share slices show through', () => {
      const m = createSetlistMerger();
      m.markFailed('owned');
      m.setGroupShared([sl('a', 'Shared', '2026-09-02')]);
      m.setUserShared([]);
      expect(m.merged()).toEqual([sl('a', 'Shared', '2026-09-02')]);
    });
  });
});
