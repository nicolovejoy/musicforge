import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * `updateItemNotes` (#290) — the transactional gig-note write.
 *
 * The most consequential new code path in this feature and, until this spec,
 * the least covered: it is the one place that decides between a
 * concurrency-safe write, a refusal, and a whole-array fallback that a
 * bandmate's concurrent edit is lost to. All three branches, plus the exact
 * error codes that separate them, are pinned here.
 *
 * Firebase is mocked with a FACTORY so the module graph never reaches
 * `src/firebase`, which calls `initializeApp` at load and throws wherever there
 * is no `.env` — i.e. on CI.
 */

const h = vi.hoisted(() => ({
  runTransaction: vi.fn(),
  getDoc: vi.fn(),
  updateDoc: vi.fn(),
  doc: vi.fn((_db: unknown, _c: string, id: string) => ({ __id: id })),
}));

vi.mock('../firebase', () => ({ db: { __db: true } }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: h.doc,
  getDoc: h.getDoc,
  setDoc: vi.fn(),
  updateDoc: h.updateDoc,
  deleteDoc: vi.fn(),
  onSnapshot: vi.fn(),
  serverTimestamp: () => '__ts__',
  query: vi.fn(),
  orderBy: vi.fn(),
  where: vi.fn(),
  runTransaction: h.runTransaction,
}));

const { updateItemNotes, isOfflineShapedError } = await import(
  './setlistFirestoreService'
);

/** A Firestore-shaped rejection: what the SDK actually throws. */
class FakeFirestoreError extends Error {
  // Declared rather than a constructor parameter property: `erasableSyntaxOnly`
  // is on, and parameter properties are not type-erasable.
  code: string;
  constructor(code: string) {
    super(code);
    this.name = 'FirebaseError';
    this.code = code;
  }
}

const ITEMS = [
  { id: 'item-1', songTitle: 'One', position: 0, notes: null, rendition: { title: 'One' } },
  { id: 'item-2', songTitle: 'Two', position: 1, notes: 'two stays put', rendition: { title: 'Two' } },
];

/** Drive the real transaction callback against a snapshot we control. */
function transactionOver(data: Record<string, unknown>) {
  const update = vi.fn();
  h.runTransaction.mockImplementation(async (_db: unknown, fn: (tx: unknown) => Promise<void>) => {
    await fn({
      get: async () => ({ exists: () => data !== null, data: () => data }),
      update,
    });
  });
  return update;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('updateItemNotes — the transaction path', () => {
  it('touches ONLY the addressed item, and only its notes', () => {
    const update = transactionOver({ items: ITEMS });
    return updateItemNotes('sl-1', 'item-1', 'skip the second chorus').then(() => {
      expect(update).toHaveBeenCalledTimes(1);
      const [, payload] = update.mock.calls[0];
      // MUTATION GUARD: write the whole array from an earlier snapshot and
      // item-2's note is what a concurrent editor loses.
      expect(payload.items).toEqual([
        { ...ITEMS[0], notes: 'skip the second chorus' },
        ITEMS[1],
      ]);
      expect(payload.updatedAt).toBe('__ts__');
    });
  });

  it('re-reads inside the transaction rather than trusting an earlier snapshot', async () => {
    // The whole reason this is a transaction: the fresh copy is what gets
    // written, so a bandmate's concurrent edit to another item survives.
    const fresh = [
      ITEMS[0],
      { ...ITEMS[1], notes: 'written by someone else a moment ago' },
    ];
    const update = transactionOver({ items: fresh });
    await updateItemNotes('sl-1', 'item-1', 'mine');
    expect(update.mock.calls[0][1].items[1].notes).toBe('written by someone else a moment ago');
    expect(h.getDoc).not.toHaveBeenCalled();
  });

  it('clears a note with null', async () => {
    const update = transactionOver({ items: ITEMS });
    await updateItemNotes('sl-1', 'item-2', null);
    expect(update.mock.calls[0][1].items[1].notes).toBeNull();
  });

  it('rejects when the item is not on the setlist', async () => {
    transactionOver({ items: ITEMS });
    await expect(updateItemNotes('sl-1', 'ghost', 'x')).rejects.toThrow(/item not found/i);
  });
});

describe('updateItemNotes — book-bound setlists accept notes (#329)', () => {
  // The exclusion existed while note survival across a book re-projection was
  // unresolved; book_projection.project_items now carries notes by songID and
  // reports orphans, so notes are an Overlay aspect like rendition patches.
  it('writes on a book-bound setlist', async () => {
    const update = transactionOver({ items: ITEMS, sourceBook: 'Manine Book' });
    await updateItemNotes('sl-1', 'item-1', 'head twice');
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][1].items[0].notes).toBe('head twice');
  });
});

describe('updateItemNotes — the fallback is POSITIVELY gated', () => {
  function offlineRead() {
    h.getDoc.mockResolvedValue({
      exists: () => true,
      id: 'sl-1',
      data: () => ({ name: 'Friday', ownerId: 'u', groupId: 'g', items: ITEMS }),
    });
  }

  it('falls back on `unavailable` — the ordinary offline case', async () => {
    h.runTransaction.mockRejectedValue(new FakeFirestoreError('unavailable'));
    offlineRead();
    await updateItemNotes('sl-1', 'item-1', 'typed at camp');
    expect(h.updateDoc).toHaveBeenCalledTimes(1);
    const [, payload] = h.updateDoc.mock.calls[0];
    expect(payload.items[0].notes).toBe('typed at camp');
  });

  it.each(['deadline-exceeded', 'cancelled'])(
    'falls back on `%s` — the same thing through a timeout',
    async (code) => {
      h.runTransaction.mockRejectedValue(new FakeFirestoreError(code));
      offlineRead();
      await updateItemNotes('sl-1', 'item-1', 'typed at camp');
      expect(h.updateDoc).toHaveBeenCalledTimes(1);
    }
  );

  it('does NOT fall back on `aborted` — that is contention, not absence', async () => {
    // THE REGRESSION. `aborted` is what runTransaction rejects with after
    // exhausting its retries under write contention, so a negative gate brought
    // the whole-array clobber back at exactly the moment contention proved the
    // transaction was needed.
    const err = new FakeFirestoreError('aborted');
    h.runTransaction.mockRejectedValue(err);
    await expect(updateItemNotes('sl-1', 'item-1', 'x')).rejects.toBe(err);
    expect(h.updateDoc).not.toHaveBeenCalled();
    expect(h.getDoc).not.toHaveBeenCalled();
  });

  it('does NOT fall back on `permission-denied`, and surfaces the REAL error', async () => {
    // Otherwise the caller — and #289's capture — sees the fallback's error
    // instead of the rules denial that actually happened.
    const err = new FakeFirestoreError('permission-denied');
    h.runTransaction.mockRejectedValue(err);
    await expect(updateItemNotes('sl-1', 'item-1', 'x')).rejects.toBe(err);
    expect(h.updateDoc).not.toHaveBeenCalled();
  });

  it('does NOT fall back on an error with no code at all', async () => {
    const err = new Error('something unexpected');
    h.runTransaction.mockRejectedValue(err);
    await expect(updateItemNotes('sl-1', 'item-1', 'x')).rejects.toBe(err);
    expect(h.updateDoc).not.toHaveBeenCalled();
  });

  it('accepts a book-bound setlist on the fallback path too (#329)', async () => {
    h.runTransaction.mockRejectedValue(new FakeFirestoreError('unavailable'));
    h.getDoc.mockResolvedValue({
      exists: () => true,
      id: 'sl-1',
      data: () => ({ name: 'Book', ownerId: 'u', groupId: 'g', items: ITEMS, sourceBook: 'B' }),
    });
    await updateItemNotes('sl-1', 'item-1', 'x');
    expect(h.updateDoc).toHaveBeenCalledTimes(1);
  });
});

describe('isOfflineShapedError', () => {
  it.each(['unavailable', 'deadline-exceeded', 'cancelled'])('%s is offline-shaped', (code) => {
    expect(isOfflineShapedError(new FakeFirestoreError(code))).toBe(true);
  });

  it.each(['aborted', 'permission-denied', 'not-found', 'failed-precondition'])(
    '%s is an ANSWER, not an absence',
    (code) => {
      expect(isOfflineShapedError(new FakeFirestoreError(code))).toBe(false);
    }
  );

  it('anything without a string code is not offline-shaped', () => {
    expect(isOfflineShapedError(new Error('plain'))).toBe(false);
    expect(isOfflineShapedError(null)).toBe(false);
    expect(isOfflineShapedError(undefined)).toBe(false);
    expect(isOfflineShapedError({ code: 42 })).toBe(false);
  });
});
