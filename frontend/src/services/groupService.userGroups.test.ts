/**
 * `getUserGroups` reads each group the profile points at separately and settled
 * (B14).
 *
 * The bug this prevents: once #429 step 5 closes group reads to members-only, a
 * stale `users/{uid}.groups` pointer — a group the user was evicted from, or
 * one that was deleted — starts rejecting. Under the previous `Promise.all`
 * that one rejection discarded every healthy group with it, so Share ended up
 * with no targets and the user looked band-less. Same shape as the fix #581
 * shipped for `getUserDisplayNames`.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((...args: unknown[]) => ({ __collection: args })),
  doc: vi.fn((...args: unknown[]) => ({ __doc: args })),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  setDoc: vi.fn().mockResolvedValue(undefined),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  deleteDoc: vi.fn().mockResolvedValue(undefined),
  onSnapshot: vi.fn(),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  query: vi.fn((...args: unknown[]) => ({ __query: args })),
  where: vi.fn((...args: unknown[]) => ({ __where: args })),
  arrayUnion: vi.fn((v: unknown) => ({ __arrayUnion: v })),
  arrayRemove: vi.fn((v: unknown) => ({ __arrayRemove: v })),
}));

import { getDoc } from 'firebase/firestore';
import { getUserGroups } from './groupService';

const USER = 'user_uid';

function profileWith(groups: unknown) {
  return { id: USER, exists: () => true, data: () => ({ groups }) };
}

function groupDoc(id: string) {
  return {
    id,
    exists: () => true,
    data: () => ({ name: `Band ${id}`, code: `code-${id}`, ownerId: 'someone' }),
  };
}

const missingDoc = (id: string) => ({ id, exists: () => false, data: () => undefined });

/** A denied read: what a closed group rule produces for a stale pointer. */
const denied = () =>
  Object.assign(new Error('Missing or insufficient permissions.'), {
    code: 'permission-denied',
  });

/** Queue the profile read, then one result per group id, in order. */
function queue(profileGroups: unknown, groupResults: Array<'ok' | 'missing' | 'denied'>, ids: string[]) {
  vi.mocked(getDoc).mockReset();
  vi.mocked(getDoc).mockResolvedValueOnce(profileWith(profileGroups) as never);
  groupResults.forEach((outcome, i) => {
    if (outcome === 'denied') {
      vi.mocked(getDoc).mockRejectedValueOnce(denied());
    } else if (outcome === 'missing') {
      vi.mocked(getDoc).mockResolvedValueOnce(missingDoc(ids[i]) as never);
    } else {
      vi.mocked(getDoc).mockResolvedValueOnce(groupDoc(ids[i]) as never);
    }
  });
}

describe('getUserGroups keeps the healthy groups when one read fails', () => {
  beforeEach(() => {
    vi.mocked(getDoc).mockReset();
  });

  it('one denied group does not discard the others', async () => {
    queue(['a', 'b', 'c'], ['ok', 'denied', 'ok'], ['a', 'b', 'c']);

    const { groups, failedIds } = await getUserGroups(USER);

    expect(groups.map((g) => g.id)).toEqual(['a', 'c']);
    expect(failedIds).toEqual(['b']);
  });

  it('a partial failure is logged with the id and the reason — not silently discarded', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    queue(['a', 'b', 'c'], ['ok', 'denied', 'ok'], ['a', 'b', 'c']);

    const { failures } = await getUserGroups(USER);

    // The reason each failed read produced, parallel to failedIds, so a
    // caller (or this log) can say *why* a group is missing, not just which.
    expect(failures).toHaveLength(1);
    expect((failures[0] as { code?: string }).code).toBe('permission-denied');

    expect(consoleError).toHaveBeenCalled();
    const loggedText = consoleError.mock.calls.map((call) => call.join(' ')).join('\n');
    expect(loggedText).toContain('b');
    expect(loggedText).toContain('permission-denied');
    consoleError.mockRestore();
  });

  it('reports every failed id when several reject', async () => {
    queue(['a', 'b', 'c'], ['denied', 'ok', 'denied'], ['a', 'b', 'c']);

    const { groups, failedIds } = await getUserGroups(USER);

    expect(groups.map((g) => g.id)).toEqual(['b']);
    expect(failedIds).toEqual(['a', 'c']);
  });

  it('returns no groups and every id when all reads are denied', async () => {
    queue(['a', 'b'], ['denied', 'denied'], ['a', 'b']);

    const { groups, failedIds } = await getUserGroups(USER);

    expect(groups).toEqual([]);
    expect(failedIds).toEqual(['a', 'b']);
  });

  it('a deleted group is not a failure — nothing to show, nothing wrong', async () => {
    queue(['a', 'gone'], ['ok', 'missing'], ['a', 'gone']);

    const { groups, failedIds } = await getUserGroups(USER);

    expect(groups.map((g) => g.id)).toEqual(['a']);
    expect(failedIds).toEqual([]);
  });

  it('reads a duplicated pointer once and lists the group once', async () => {
    queue(['a', 'a', 'b'], ['ok', 'ok'], ['a', 'b']);

    const { groups, failedIds } = await getUserGroups(USER);

    expect(groups.map((g) => g.id)).toEqual(['a', 'b']);
    expect(failedIds).toEqual([]);
    // profile read + two group reads, not three.
    expect(vi.mocked(getDoc)).toHaveBeenCalledTimes(3);
  });

  it('returns empty for a profile with no groups array', async () => {
    vi.mocked(getDoc).mockResolvedValueOnce(profileWith(undefined) as never);
    await expect(getUserGroups(USER)).resolves.toEqual({ groups: [], failedIds: [], failures: [] });
  });

  it('returns empty for a profile that does not exist', async () => {
    vi.mocked(getDoc).mockResolvedValueOnce({
      id: USER,
      exists: () => false,
      data: () => undefined,
    } as never);
    await expect(getUserGroups(USER)).resolves.toEqual({ groups: [], failedIds: [], failures: [] });
  });

  it('still propagates a failed profile read — that is not partial, it is nothing', async () => {
    vi.mocked(getDoc).mockRejectedValueOnce(denied());
    await expect(getUserGroups(USER)).rejects.toThrow('Missing or insufficient permissions.');
  });
});
