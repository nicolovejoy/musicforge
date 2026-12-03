import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SetlistItem } from '@/types/setlist';

/**
 * `reorderItems` (#292) — the transactional drag-reorder write.
 *
 * The close gate for the issue is the first test here: a band gig note written
 * between the dragger's snapshot and the drop must survive the reorder. Before
 * this change the function wrote the caller's array verbatim, so it didn't.
 *
 * Firebase is mocked with a FACTORY so the module graph never reaches
 * `src/firebase`, which calls `initializeApp` at load and throws wherever there
 * is no `.env` — i.e. on CI. Same shape as the `updateItemNotes` spec.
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

const { reorderItems, BookBoundSetlistError } = await import('./setlistFirestoreService');

class FakeFirestoreError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.name = 'FirebaseError';
    this.code = code;
  }
}

type Row = SetlistItem;

function row(id: string, position: number, notes: string | null = null): Row {
  return {
    id,
    songTitle: `Song ${id}`,
    position,
    notes,
    rendition: { title: `Song ${id}`, concertKey: '', octaveOffset: 0 },
  };
}

/** What the DRAGGER was holding — a snapshot with no note on item-2. */
const STALE = [row('item-1', 0), row('item-2', 1), row('item-3', 2)];
/** What is actually on the server — a bandmate typed a note a second ago. */
const FRESH = [row('item-1', 0), row('item-2', 1, 'Eric takes the bridge'), row('item-3', 2)];

/** Drive the real transaction callback against a snapshot we control. */
function transactionOver(data: Record<string, unknown> | null) {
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

describe('reorderItems — the write is built from the FRESH array', () => {
  it('a note written between the snapshot and the drop SURVIVES the reorder', async () => {
    // THE CLOSE GATE for #292. The dragger drops item-3 to the top holding a
    // snapshot in which item-2 has no note.
    const update = transactionOver({ items: FRESH });
    await reorderItems('sl-1', [STALE[2], STALE[0], STALE[1]]);

    expect(update).toHaveBeenCalledTimes(1);
    const [, payload] = update.mock.calls[0];
    expect(payload.items.map((i: Row) => i.id)).toEqual(['item-3', 'item-1', 'item-2']);
    // MUTATION GUARD: write the caller's array (the old behaviour) and this is
    // null — the bandmate's note erased, silently, by a drag.
    expect(payload.items[2].notes).toBe('Eric takes the bridge');
    expect(payload.updatedAt).toBe('__ts__');
  });

  it('re-reads inside the transaction rather than fetching beforehand', async () => {
    transactionOver({ items: FRESH });
    await reorderItems('sl-1', STALE);
    expect(h.getDoc).not.toHaveBeenCalled();
    expect(h.updateDoc).not.toHaveBeenCalled();
  });

  it('rewrites position from the new index', async () => {
    const update = transactionOver({ items: FRESH });
    await reorderItems('sl-1', [STALE[2], STALE[0], STALE[1]]);
    expect(update.mock.calls[0][1].items.map((i: Row) => i.position)).toEqual([0, 1, 2]);
  });

  it('keeps a song added on the server since the snapshot', async () => {
    const update = transactionOver({ items: [...FRESH, row('item-4', 3)] });
    await reorderItems('sl-1', [STALE[1], STALE[0], STALE[2]]);
    expect(update.mock.calls[0][1].items.map((i: Row) => i.id)).toEqual([
      'item-2', 'item-1', 'item-3', 'item-4',
    ]);
  });

  it('does not resurrect a song deleted on the server since the snapshot', async () => {
    const update = transactionOver({ items: [FRESH[0], FRESH[2]] });
    await reorderItems('sl-1', [STALE[2], STALE[1], STALE[0]]);
    expect(update.mock.calls[0][1].items.map((i: Row) => i.id)).toEqual(['item-3', 'item-1']);
  });

  it('rejects when the setlist is gone', async () => {
    transactionOver(null);
    await expect(reorderItems('sl-1', STALE)).rejects.toThrow(/Setlist not found/i);
  });

  it('tolerates a document with no items field', async () => {
    const update = transactionOver({ name: 'Empty' });
    await reorderItems('sl-1', STALE);
    expect(update.mock.calls[0][1].items).toEqual([]);
  });
});

describe('reorderItems — the book-bound refusal', () => {
  it('refuses and writes nothing', async () => {
    // The viewer disables dragging on a book-bound setlist; this is the
    // enforcement. A UI-only gate is not a gate — the #42 shape.
    const update = transactionOver({ items: FRESH, sourceBook: 'Happy Campers Book' });
    await expect(reorderItems('sl-1', STALE)).rejects.toBeInstanceOf(BookBoundSetlistError);
    expect(update).not.toHaveBeenCalled();
    expect(h.updateDoc).not.toHaveBeenCalled();
  });

  it('is never retried through the offline path', async () => {
    transactionOver({ items: FRESH, sourceBook: 'Manine Book' });
    await expect(reorderItems('sl-1', STALE)).rejects.toBeInstanceOf(BookBoundSetlistError);
    expect(h.getDoc).not.toHaveBeenCalled();
  });
});

describe('reorderItems — the fallback is POSITIVELY gated', () => {
  function offlineRead(items: Row[] = FRESH, extra: Record<string, unknown> = {}) {
    h.getDoc.mockResolvedValue({
      exists: () => true,
      id: 'sl-1',
      data: () => ({ name: 'Friday', ownerId: 'u', groupId: 'g', items, ...extra }),
    });
  }

  it.each(['unavailable', 'deadline-exceeded', 'cancelled'])(
    'falls back on `%s` — the camp case, where a transaction cannot run at all',
    async (code) => {
      h.runTransaction.mockRejectedValue(new FakeFirestoreError(code));
      offlineRead();
      await reorderItems('sl-1', [STALE[2], STALE[0], STALE[1]]);
      expect(h.updateDoc).toHaveBeenCalledTimes(1);
      const [, payload] = h.updateDoc.mock.calls[0];
      expect(payload.items.map((i: Row) => i.id)).toEqual(['item-3', 'item-1', 'item-2']);
      // Even the queued write applies the permutation to the freshest array it
      // can read, so the cached note survives too.
      expect(payload.items[2].notes).toBe('Eric takes the bridge');
    }
  );

  it('does NOT fall back on `aborted` — that is contention, not absence', async () => {
    // THE REGRESSION #290 already paid for: `aborted` is what runTransaction
    // rejects with after exhausting its retries under write contention, so a
    // negative gate brings the clobber back exactly when it matters most.
    const err = new FakeFirestoreError('aborted');
    h.runTransaction.mockRejectedValue(err);
    await expect(reorderItems('sl-1', STALE)).rejects.toBe(err);
    expect(h.updateDoc).not.toHaveBeenCalled();
    expect(h.getDoc).not.toHaveBeenCalled();
  });

  it.each(['permission-denied', 'not-found'])(
    'does NOT fall back on `%s`, and surfaces the REAL error',
    async (code) => {
      const err = new FakeFirestoreError(code);
      h.runTransaction.mockRejectedValue(err);
      await expect(reorderItems('sl-1', STALE)).rejects.toBe(err);
      expect(h.updateDoc).not.toHaveBeenCalled();
    }
  );

  it('does NOT fall back on an error with no code at all', async () => {
    const err = new Error('something unexpected');
    h.runTransaction.mockRejectedValue(err);
    await expect(reorderItems('sl-1', STALE)).rejects.toBe(err);
    expect(h.updateDoc).not.toHaveBeenCalled();
  });

  it('still refuses a book-bound setlist on the fallback path', async () => {
    h.runTransaction.mockRejectedValue(new FakeFirestoreError('unavailable'));
    offlineRead(FRESH, { sourceBook: 'B' });
    await expect(reorderItems('sl-1', STALE)).rejects.toBeInstanceOf(BookBoundSetlistError);
    expect(h.updateDoc).not.toHaveBeenCalled();
  });

  it('rejects on the fallback path when the setlist is gone', async () => {
    h.runTransaction.mockRejectedValue(new FakeFirestoreError('unavailable'));
    h.getDoc.mockResolvedValue({ exists: () => false });
    await expect(reorderItems('sl-1', STALE)).rejects.toThrow(/Setlist not found/i);
    expect(h.updateDoc).not.toHaveBeenCalled();
  });
});
