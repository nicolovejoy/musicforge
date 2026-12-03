import { describe, it, expect } from 'vitest';
import { MAX_SETLIST_SHARES, assertWithinShareCap, withGroupShare, withUserShare } from './setlistSharesLogic';
import type { SetlistShare } from '@/types/setlist';

const USER: SetlistShare = { kind: 'user', id: 'u1' };
const LINK: SetlistShare = { kind: 'link', id: 'link1' };
const GROUP_OLD: SetlistShare = { kind: 'group', id: 'old-group' };
const GROUP_NEW: SetlistShare = { kind: 'group', id: 'new-group' };

describe('withGroupShare (#560 rethink wave 2a — Share control invariant)', () => {
  it('attaching to no shares adds the group share', () => {
    expect(withGroupShare([], 'new-group')).toEqual([GROUP_NEW]);
  });

  it('attaching puts the group share first, ahead of existing shares', () => {
    expect(withGroupShare([USER], 'new-group')).toEqual([GROUP_NEW, USER]);
  });

  it('attaching REPLACES an existing group share rather than adding a second one', () => {
    expect(withGroupShare([GROUP_OLD, USER], 'new-group')).toEqual([GROUP_NEW, USER]);
  });

  it('attaching drops every existing group share, not just the first (decoration entries)', () => {
    const decorated: SetlistShare[] = [GROUP_OLD, USER, { kind: 'group', id: 'decoration' }];
    expect(withGroupShare(decorated, 'new-group')).toEqual([GROUP_NEW, USER]);
  });

  it('detaching (null) removes the group share and keeps the rest', () => {
    expect(withGroupShare([GROUP_OLD, USER, LINK], null)).toEqual([USER, LINK]);
  });

  it('detaching when there is no group share is a no-op on the non-group entries', () => {
    expect(withGroupShare([USER, LINK], null)).toEqual([USER, LINK]);
  });

  it('detaching an empty list stays empty', () => {
    expect(withGroupShare([], null)).toEqual([]);
  });

  it('never mutates the input array', () => {
    const input = [GROUP_OLD, USER];
    const result = withGroupShare(input, 'new-group');
    expect(input).toEqual([GROUP_OLD, USER]);
    expect(result).not.toBe(input);
  });
});

describe('five-share cap (#566 re-review 4 — same cap as firestore.rules)', () => {
  const users = (n: number): SetlistShare[] =>
    Array.from({ length: n }, (_, i) => ({ kind: 'user', id: `u${i}` }) as SetlistShare);

  it('the cap is five', () => {
    expect(MAX_SETLIST_SHARES).toBe(5);
  });

  it('assertWithinShareCap accepts five and throws a clear error at six', () => {
    expect(() => assertWithinShareCap(users(5))).not.toThrow();
    expect(() => assertWithinShareCap(users(6))).toThrow(/at most 5 shares/);
  });

  it('attaching a group to four non-group shares is fine (five total)', () => {
    expect(withGroupShare(users(4), 'g')).toHaveLength(5);
  });

  it('attaching a group to five non-group shares throws', () => {
    expect(() => withGroupShare(users(5), 'g')).toThrow(/at most 5 shares/);
  });

  it('replacing a group share at five total does not throw', () => {
    expect(withGroupShare([GROUP_OLD, ...users(4)], 'new-group')).toHaveLength(5);
  });

  it('detaching never throws on a legal array', () => {
    expect(withGroupShare([GROUP_OLD, ...users(4)], null)).toHaveLength(4);
  });

  it('withUserShare appends a new user share', () => {
    expect(withUserShare([GROUP_OLD], 'prev')).toEqual([GROUP_OLD, { kind: 'user', id: 'prev' }]);
  });

  it('withUserShare is a no-op when that user is already shared (arrayUnion semantics)', () => {
    expect(withUserShare(users(5), 'u2')).toEqual(users(5));
  });

  it('withUserShare throws when a new share would make six', () => {
    expect(() => withUserShare(users(5), 'prev')).toThrow(/at most 5 shares/);
  });
});
