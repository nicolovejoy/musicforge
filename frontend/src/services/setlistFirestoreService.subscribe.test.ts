import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * `subscribeToSetlists` error wiring (review item 2).
 *
 * The pure merge/markFailed behavior is pinned in setlistSubscriptionLogic.test.ts;
 * this file pins that the THREE `onSnapshot` calls are actually wired with an
 * error callback that reaches `markFailed` and the caller's `onError`, so one
 * failing listener can never leave the merged callback stuck forever.
 *
 * Firebase is mocked with a FACTORY so the module graph never reaches
 * `src/firebase` (same shape as the #292/#294 specs).
 */

const h = vi.hoisted(() => ({
  onSnapshot: vi.fn(),
}));

vi.mock('../firebase', () => ({ db: { __db: true } }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({ __collection: true })),
  doc: vi.fn(() => ({ id: 'new-doc' })),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  deleteField: vi.fn(() => '__deleteField__'),
  arrayUnion: vi.fn((...args: unknown[]) => ({ __arrayUnion: args })),
  onSnapshot: h.onSnapshot,
  serverTimestamp: () => '__ts__',
  query: vi.fn((...args: unknown[]) => ({ __query: args })),
  orderBy: vi.fn((...args: unknown[]) => ({ __orderBy: args })),
  where: vi.fn((...args: unknown[]) => ({ __where: args })),
  Timestamp: { fromDate: vi.fn((d: Date) => ({ __ts: d })) },
}));

const { subscribeToSetlists } = await import('./setlistFirestoreService');

function emptySnapshot() {
  return { docs: [] };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('subscribeToSetlists (review item 2 — error callbacks never stall the merge)', () => {
  it('registers an error callback on all three listeners when the reader has groups', () => {
    subscribeToSetlists(vi.fn(), 'u1', ['g1']);

    expect(h.onSnapshot).toHaveBeenCalledTimes(3);
    for (const call of h.onSnapshot.mock.calls) {
      expect(typeof call[2]).toBe('function'); // [query, next, error]
    }
  });

  it('still emits when the OWNED listener errors, and reports the slice', () => {
    const callback = vi.fn();
    const onError = vi.fn();
    subscribeToSetlists(callback, 'u1', ['g1'], onError);

    const [, , ownedError] = h.onSnapshot.mock.calls[0];
    const [, groupNext] = h.onSnapshot.mock.calls[1];
    const [, userNext] = h.onSnapshot.mock.calls[2];

    const err = new Error('permission-denied');
    ownedError(err);
    groupNext(emptySnapshot());
    userNext(emptySnapshot());

    expect(callback).toHaveBeenCalledWith([]);
    expect(onError).toHaveBeenCalledWith(err, 'owned');
  });

  it('still emits when the GROUP listener errors, and reports the slice', () => {
    const callback = vi.fn();
    const onError = vi.fn();
    subscribeToSetlists(callback, 'u1', ['g1'], onError);

    const [, ownedNext] = h.onSnapshot.mock.calls[0];
    const [, , groupError] = h.onSnapshot.mock.calls[1];
    const [, userNext] = h.onSnapshot.mock.calls[2];

    const err = new Error('unavailable');
    ownedNext(emptySnapshot());
    groupError(err);
    userNext(emptySnapshot());

    expect(callback).toHaveBeenCalledWith([]);
    expect(onError).toHaveBeenCalledWith(err, 'group');
  });

  it('still emits when the USER-SHARED listener errors, and reports the slice', () => {
    const callback = vi.fn();
    const onError = vi.fn();
    subscribeToSetlists(callback, 'u1', ['g1'], onError);

    const [, ownedNext] = h.onSnapshot.mock.calls[0];
    const [, groupNext] = h.onSnapshot.mock.calls[1];
    const [, , userError] = h.onSnapshot.mock.calls[2];

    const err = new Error('unavailable');
    ownedNext(emptySnapshot());
    groupNext(emptySnapshot());
    userError(err);

    expect(callback).toHaveBeenCalledWith([]);
    expect(onError).toHaveBeenCalledWith(err, 'user');
  });

  it('does not require onError to be passed at all', () => {
    const callback = vi.fn();
    subscribeToSetlists(callback, 'u1', []);

    // No groups: only owned + user listeners are opened.
    expect(h.onSnapshot).toHaveBeenCalledTimes(2);
    const [, , ownedError] = h.onSnapshot.mock.calls[0];
    expect(() => ownedError(new Error('boom'))).not.toThrow();
  });
});
