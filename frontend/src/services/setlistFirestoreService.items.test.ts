import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SetlistItem } from '@/types/setlist';
import type { SongSummary } from '@/types/catalog';

/**
 * `mutateItems` and its callers (#294) — the transactional item writes.
 *
 * The close gate for the issue is the first describe block: a band gig note
 * written between the caller's snapshot and an add / remove / update must
 * survive. Before this change each of those functions did `getSetlist` → build a
 * whole new `items` array → write it, so it didn't.
 *
 * Firebase is mocked with a FACTORY so the module graph never reaches
 * `src/firebase`, which calls `initializeApp` at load and throws wherever there
 * is no `.env` — i.e. on CI. Same shape as the #292 reorder spec.
 */

const h = vi.hoisted(() => ({
  runTransaction: vi.fn(),
  getDoc: vi.fn(),
  updateDoc: vi.fn(),
  setDoc: vi.fn(),
  getDocs: vi.fn(),
  doc: vi.fn((_db: unknown, _c: string, id?: string) => ({ __id: id ?? 'new-doc' })),
}));

vi.mock('../firebase', () => ({ db: { __db: true } }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({ __collection: true })),
  doc: h.doc,
  getDoc: h.getDoc,
  getDocs: h.getDocs,
  setDoc: h.setDoc,
  updateDoc: h.updateDoc,
  deleteDoc: vi.fn(),
  onSnapshot: vi.fn(),
  serverTimestamp: () => '__ts__',
  query: vi.fn(),
  orderBy: vi.fn(),
  where: vi.fn(),
  runTransaction: h.runTransaction,
}));

const {
  addItem,
  removeItem,
  updateItem,
  updateItemNotes,
  upsertMyCompositions,
  mutateItems,
  rewriteCollectionLines,
  repointCollectionLines,
  removeCollectionLines,
  followCollectionLines,
  BookBoundSetlistError,
} = await import('./setlistFirestoreService');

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
    rendition: { title: `Song ${id}`, concertKey: 'c', octaveOffset: 0 },
  };
}

/** What is actually on the server: a bandmate typed a note a second ago. */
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

function payloadOf(update: ReturnType<typeof vi.fn>) {
  return update.mock.calls[0][1] as { items: Row[]; updatedAt: string };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('#294 close gate — a note written since the snapshot survives every item write', () => {
  it('addItem', async () => {
    const update = transactionOver({ items: FRESH });
    await addItem('sl-1', { songTitle: 'Blue Bossa', concertKey: 'c' });

    const { items } = payloadOf(update);
    expect(items.map((i) => i.songTitle)).toEqual([
      'Song item-1', 'Song item-2', 'Song item-3', 'Blue Bossa',
    ]);
    // MUTATION GUARD: build the array from a pre-read snapshot (the old code) and
    // this is null — the bandmate's note erased by someone adding a song.
    expect(items[1].notes).toBe('Eric takes the bridge');
    // Position comes from the FRESH length, not the caller's stale count.
    expect(items[3].position).toBe(3);
  });

  it('addItem writes a PDF row\'s file hash when given, and no empty field otherwise (chart import Phase 3, Part B)', async () => {
    const update = transactionOver({ items: [] });
    await addItem('sl-1', { songTitle: 'Wave', songID: 'drv:p1', pdfSha256: 'x', pdfKey: 'gm' });
    expect(payloadOf(update).items[0]).toMatchObject({ songTitle: 'Wave', songID: 'drv:p1', pdfSha256: 'x', pdfKey: 'gm' });

    const again = transactionOver({ items: [] });
    await addItem('sl-1', { songTitle: 'Blue Bossa', songID: 'id-bb' });
    expect(payloadOf(again).items[0]).not.toHaveProperty('pdfSha256');
    expect(payloadOf(again).items[0]).not.toHaveProperty('pdfKey');
  });

  it('addItem writes a song\'s page range of a PDF with many songs when given, and no empty field otherwise', async () => {
    const update = transactionOver({ items: [] });
    await addItem('sl-1', { songTitle: 'Wave', songID: 'drv:abc#p7-12', pdfSha256: 'h', pdfPages: '7-12' });
    expect(payloadOf(update).items[0]).toMatchObject({ songTitle: 'Wave', songID: 'drv:abc#p7-12', pdfSha256: 'h', pdfPages: '7-12' });

    const again = transactionOver({ items: [] });
    await addItem('sl-1', { songTitle: 'Wave', songID: 'drv:p1', pdfSha256: 'x', pdfPages: '' });
    expect(payloadOf(again).items[0]).not.toHaveProperty('pdfPages');
  });

  it('removeItem', async () => {
    const update = transactionOver({ items: FRESH });
    await removeItem('sl-1', 'item-1');

    const { items } = payloadOf(update);
    expect(items.map((i) => i.id)).toEqual(['item-2', 'item-3']);
    expect(items[0].notes).toBe('Eric takes the bridge');
    expect(items.map((i) => i.position)).toEqual([0, 1]);
  });

  it('updateItem — the viewer surface where notes are being typed', async () => {
    const update = transactionOver({ items: FRESH });
    await updateItem('sl-1', 'item-1', { concertKey: 'Ebm', octaveOffset: 1 });

    const { items } = payloadOf(update);
    expect(items[0].rendition!.concertKey).toBe('efm'); // #240 normalization intact
    expect(items[0].rendition!.octaveOffset).toBe(1);
    expect(items[1].notes).toBe('Eric takes the bridge');
  });

  it('updateItemNotes on one item leaves another member\'s note alone', async () => {
    const update = transactionOver({ items: FRESH });
    await updateItemNotes('sl-1', 'item-3', 'brushes');

    const { items } = payloadOf(update);
    expect(items[2].notes).toBe('brushes');
    expect(items[1].notes).toBe('Eric takes the bridge');
  });
});

describe('the write goes through a transaction, not a read-then-write', () => {
  it.each([
    ['addItem', () => addItem('sl-1', { songTitle: 'X', concertKey: 'c' })],
    ['removeItem', () => removeItem('sl-1', 'item-1')],
    ['updateItem', () => updateItem('sl-1', 'item-1', { octaveOffset: 1 })],
  ])('%s never calls getDoc or updateDoc on the happy path', async (_name, run) => {
    transactionOver({ items: FRESH });
    await run();
    expect(h.runTransaction).toHaveBeenCalledTimes(1);
    expect(h.getDoc).not.toHaveBeenCalled();
    expect(h.updateDoc).not.toHaveBeenCalled();
  });

  it('stamps updatedAt', async () => {
    const update = transactionOver({ items: FRESH });
    await removeItem('sl-1', 'item-2');
    expect(payloadOf(update).updatedAt).toBe('__ts__');
  });

  it('rejects when the setlist is gone', async () => {
    transactionOver(null);
    await expect(addItem('sl-1', { songTitle: 'X', concertKey: 'c' })).rejects.toThrow(
      /Setlist not found/i
    );
  });

  it('tolerates a document with no items field', async () => {
    const update = transactionOver({ name: 'Empty' });
    await addItem('sl-1', { songTitle: 'X', concertKey: 'c' });
    expect(payloadOf(update).items.map((i) => i.songTitle)).toEqual(['X']);
  });
});

describe('a mutation with nothing to do writes NOTHING', () => {
  it('removeItem for a row another member already deleted', async () => {
    const update = transactionOver({ items: FRESH });
    await removeItem('sl-1', 'item-9');
    expect(update).not.toHaveBeenCalled();
  });

  it('updateItem for a row another member already deleted', async () => {
    const update = transactionOver({ items: FRESH });
    await updateItem('sl-1', 'item-9', { octaveOffset: 1 });
    expect(update).not.toHaveBeenCalled();
  });

  it('updateItemNotes REJECTS instead — the editor holds the only copy of the text', async () => {
    const update = transactionOver({ items: FRESH });
    await expect(updateItemNotes('sl-1', 'item-9', 'x')).rejects.toThrow(/item not found/i);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('the book-bound refusal is per-intent', () => {
  const BOOK = { items: FRESH, sourceBook: 'Happy Campers Book' };

  it.each([
    ['addItem', () => addItem('sl-1', { songTitle: 'X', concertKey: 'c' })],
    ['removeItem', () => removeItem('sl-1', 'item-1')],
  ])('%s refuses — membership and order belong to the book', async (_name, run) => {
    const update = transactionOver(BOOK);
    await expect(run()).rejects.toBeInstanceOf(BookBoundSetlistError);
    expect(update).not.toHaveBeenCalled();
    expect(h.updateDoc).not.toHaveBeenCalled();
    // Never retried through the offline path either — a refusal is an answer.
    expect(h.getDoc).not.toHaveBeenCalled();
  });

  it('updateItemNotes is ALLOWED — notes are the band\'s Overlay, carried by re-projection (#329)', async () => {
    const update = transactionOver(BOOK);
    await updateItemNotes('sl-1', 'item-1', 'x');
    expect(update).toHaveBeenCalledTimes(1);
    expect(payloadOf(update).items[0].notes).toBe('x');
  });

  it('updateItem is ALLOWED — a per-aspect override is the reader\'s Overlay', async () => {
    // docs/edition-overlay-model.md: overrides survive a book revision by
    // design, and transposing a song inside a book-bound setlist is the camp
    // use case. Refusing here would be a regression, not a fix.
    const update = transactionOver(BOOK);
    await updateItem('sl-1', 'item-1', { concertKey: 'g' });
    expect(update).toHaveBeenCalledTimes(1);
    expect(payloadOf(update).items[0].rendition!.concertKey).toBe('g');
  });
});

describe('upsertMyCompositions', () => {
  function existingSetlist(items: Row[]) {
    h.getDocs.mockResolvedValue({
      empty: false,
      docs: [{ id: 'my-comps', data: () => ({ items }) }],
    });
  }

  it('appends the published song', async () => {
    existingSetlist(FRESH);
    const update = transactionOver({ items: FRESH });
    await upsertMyCompositions('New Tune', 'u1', 'g1', 'C', true);
    expect(payloadOf(update).items.map((i) => i.songTitle)).toContain('New Tune');
  });

  it('#319: the row carries the composition key, normalized — NOT the old hardcoded ""', async () => {
    // The published song's authored `Key:` header is the key of record for this
    // row. It used to be written as '', which `resolveItemKey` reads as "no key":
    // the row held nothing, readers fell back to the catalog, and an interchange
    // export dropped the key entirely.
    existingSetlist(FRESH);
    const update = transactionOver({ items: FRESH });
    await upsertMyCompositions('Tempted to Use AI', 'u1', 'g1', 'Fm', true);

    const added = payloadOf(update).items.at(-1)!;
    expect(added.songTitle).toBe('Tempted to Use AI');
    expect(added.rendition!.concertKey).toBe('fm');
    expect(added.rendition!.octaveOffset).toBe(0);
  });

  it('writes nothing when the title is already there', async () => {
    existingSetlist(FRESH);
    const update = transactionOver({ items: FRESH });
    await upsertMyCompositions('Song item-2', 'u1', 'g1', 'C', true);
    expect(update).not.toHaveBeenCalled();
  });

  it('a re-save of a song already in the list cannot overwrite its key', async () => {
    // Every "Save to Catalog" click upserts. The uniqueness check skips the
    // write outright, so a reader's own transposition on that row survives a
    // republish — the key is seeded once, at first add.
    existingSetlist(FRESH);
    const update = transactionOver({ items: FRESH });
    await upsertMyCompositions('Song item-2', 'u1', 'g1', 'Ab', true);
    expect(update).not.toHaveBeenCalled();
  });

  it('the duplicate check reads the FRESH array, not the query snapshot', async () => {
    // The query result predates the write; a second publish in flight could add
    // the row in between. Checking the transaction's own read is what stops two
    // identical rows landing.
    existingSetlist([]);
    const update = transactionOver({ items: [row('r', 0)] });
    await upsertMyCompositions('Song r', 'u1', 'g1', 'C', true);
    expect(update).not.toHaveBeenCalled();
  });

  it('does nothing without a group — setlists are group-scoped', async () => {
    await upsertMyCompositions('New Tune', 'u1', undefined, 'C', true);
    expect(h.getDocs).not.toHaveBeenCalled();
    expect(h.runTransaction).not.toHaveBeenCalled();
  });

  // #1099: the rules refuse an unconfirmed email-and-password account a new
  // setlist in a band; the song goes into an unshared list instead.
  describe('an account that may not share with a band (#1099)', () => {
    const none = { empty: true, docs: [] };
    const mine = (...rows: Array<{ id: string; groupId?: string }>) => ({
      empty: rows.length === 0,
      docs: rows.map((r) => ({ id: r.id, data: () => ({ name: 'My Compositions', groupId: r.groupId }) })),
    });

    it('still adds to the list it already has in the band, with no second read', async () => {
      existingSetlist(FRESH);
      const update = transactionOver({ items: FRESH });
      await upsertMyCompositions('New Tune', 'u1', 'g1', 'C', false);
      expect(h.getDocs).toHaveBeenCalledTimes(1);
      expect(h.setDoc).not.toHaveBeenCalled();
      expect(h.runTransaction).toHaveBeenCalledTimes(1);
      expect(h.doc).toHaveBeenLastCalledWith(expect.anything(), 'setlists', 'my-comps');
      expect(payloadOf(update).items.map((i) => i.songTitle)).toContain('New Tune');
    });

    it('adds to its unshared list when the band has none, skipping one in another band', async () => {
      h.getDocs.mockResolvedValueOnce(none).mockResolvedValueOnce(mine({ id: 'other-band', groupId: 'g2' }, { id: 'unshared' }));
      const update = transactionOver({ items: [] });
      await upsertMyCompositions('New Tune', 'u1', 'g1', 'C', false);
      expect(h.getDocs).toHaveBeenCalledTimes(2);
      expect(h.setDoc).not.toHaveBeenCalled();
      expect(h.doc).toHaveBeenLastCalledWith(expect.anything(), 'setlists', 'unshared');
      expect(payloadOf(update).items.map((i) => i.songTitle)).toEqual(['New Tune']);
    });

    it('makes an unshared list when it has none at all', async () => {
      h.getDocs.mockResolvedValueOnce(none).mockResolvedValueOnce(mine({ id: 'other-band', groupId: 'g2' }));
      const update = transactionOver({ items: [] });
      await upsertMyCompositions('New Tune', 'u1', 'g1', 'C', false);
      expect(h.setDoc).toHaveBeenCalledTimes(1);
      const created = h.setDoc.mock.calls[0][1] as Record<string, unknown>;
      expect(created).toMatchObject({ name: 'My Compositions', ownerId: 'u1', shares: [] });
      expect('groupId' in created).toBe(false);
      expect(payloadOf(update).items.map((i) => i.songTitle)).toEqual(['New Tune']);
    });

    it('a confirmed account with no list in the band makes one in the band, as before', async () => {
      h.getDocs.mockResolvedValueOnce(none);
      transactionOver({ items: [] });
      await upsertMyCompositions('New Tune', 'u1', 'g1', 'C', true);
      expect(h.getDocs).toHaveBeenCalledTimes(1);
      expect(h.setDoc.mock.calls[0][1]).toMatchObject({ groupId: 'g1', shares: [{ kind: 'group', id: 'g1' }] });
    });
  });
});

describe('the offline fallback is POSITIVELY gated', () => {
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
      await removeItem('sl-1', 'item-1');
      expect(h.updateDoc).toHaveBeenCalledTimes(1);
      const [, payload] = h.updateDoc.mock.calls[0];
      expect(payload.items.map((i: Row) => i.id)).toEqual(['item-2', 'item-3']);
      // Even the queued write applies the mutation to the freshest array it can
      // read, so the cached note survives too.
      expect(payload.items[0].notes).toBe('Eric takes the bridge');
    }
  );

  it('does NOT fall back on `aborted` — that is contention, not absence', async () => {
    // THE REGRESSION #290 already paid for: `aborted` is what runTransaction
    // rejects with after exhausting its retries under write contention, so a
    // negative gate brings the clobber back exactly when it matters most.
    const err = new FakeFirestoreError('aborted');
    h.runTransaction.mockRejectedValue(err);
    await expect(removeItem('sl-1', 'item-1')).rejects.toBe(err);
    expect(h.updateDoc).not.toHaveBeenCalled();
    expect(h.getDoc).not.toHaveBeenCalled();
  });

  it.each(['permission-denied', 'not-found'])(
    'does NOT fall back on `%s`, and surfaces the REAL error',
    async (code) => {
      const err = new FakeFirestoreError(code);
      h.runTransaction.mockRejectedValue(err);
      await expect(addItem('sl-1', { songTitle: 'X', concertKey: 'c' })).rejects.toBe(err);
      expect(h.updateDoc).not.toHaveBeenCalled();
    }
  );

  it('does NOT fall back on an error with no code at all', async () => {
    const err = new Error('something unexpected');
    h.runTransaction.mockRejectedValue(err);
    await expect(updateItem('sl-1', 'item-1', { octaveOffset: 1 })).rejects.toBe(err);
    expect(h.updateDoc).not.toHaveBeenCalled();
  });

  it('still refuses a book-bound setlist on the fallback path', async () => {
    h.runTransaction.mockRejectedValue(new FakeFirestoreError('unavailable'));
    offlineRead(FRESH, { sourceBook: 'B' });
    await expect(removeItem('sl-1', 'item-1')).rejects.toBeInstanceOf(BookBoundSetlistError);
    expect(h.updateDoc).not.toHaveBeenCalled();
  });

  it('still ALLOWS an override on a book-bound setlist on the fallback path', async () => {
    h.runTransaction.mockRejectedValue(new FakeFirestoreError('unavailable'));
    offlineRead(FRESH, { sourceBook: 'B' });
    await updateItem('sl-1', 'item-1', { octaveOffset: 1 });
    expect(h.updateDoc).toHaveBeenCalledTimes(1);
  });

  it('rejects on the fallback path when the setlist is gone', async () => {
    h.runTransaction.mockRejectedValue(new FakeFirestoreError('unavailable'));
    h.getDoc.mockResolvedValue({ exists: () => false });
    await expect(removeItem('sl-1', 'item-1')).rejects.toThrow(/Setlist not found/i);
    expect(h.updateDoc).not.toHaveBeenCalled();
  });

  it('writes nothing on the fallback path when the mutation has nothing to do', async () => {
    h.runTransaction.mockRejectedValue(new FakeFirestoreError('unavailable'));
    offlineRead();
    await removeItem('sl-1', 'item-9');
    expect(h.updateDoc).not.toHaveBeenCalled();
  });
});

describe('mutateItems is the chokepoint', () => {
  it('is exported, so a new item writer has a transactional path to reach for', async () => {
    const update = transactionOver({ items: FRESH });
    await mutateItems('sl-1', (fresh) => fresh.slice(0, 1), { refuseBookBound: true });
    expect(payloadOf(update).items.map((i) => i.id)).toEqual(['item-1']);
  });

  it('hands the mutation the FRESH array', async () => {
    transactionOver({ items: FRESH });
    const seen: Row[][] = [];
    await mutateItems('sl-1', (fresh) => { seen.push(fresh); return fresh; }, {
      refuseBookBound: false,
    });
    expect(seen[0]).toEqual(FRESH);
  });
});

describe('addItem with a whole rendition (rendition propagation review, leak 4)', () => {
  it('writes the rendition it is handed, key normalized, instead of decoding flat fields', async () => {
    const update = transactionOver({ items: FRESH });
    await addItem('sl-1', {
      songTitle: 'Blue Bossa',
      rendition: { title: 'Blue Bossa', concertKey: 'Bb', octaveOffset: 1, tempoBpm: 150, lyricsLanguage: 'french', options: { alternateChords: 'dfb' } },
    });
    const { items } = payloadOf(update);
    expect(items[3].rendition).toEqual({
      title: 'Blue Bossa', concertKey: 'bf', octaveOffset: 1, tempoBpm: 150, lyricsLanguage: 'french', options: { alternateChords: 'dfb' },
    });
  });
});

describe('rewriteCollectionLines (chart import contents editor)', () => {
  const before = [
    { id: 'e1', title: 'All of Me', first: 2, last: 3 },
    { id: 'e4', title: 'Wave', first: 7, last: 12 },
  ];
  const moves = [{ entryId: 'e4', from: { first: 7, last: 12 }, to: { first: 8, last: 12 } }];
  const wave: Row = {
    id: 'w1', songTitle: 'Wave', songID: 'drv:abc#p7-12.e4', chartId: 'nico/wave',
    pdfSha256: 'h', pdfPages: '7-12', position: 0, notes: 'vamp',
  };
  // Added after the caller read the setlist: the transaction's own read has it.
  const late: Row = { id: 'late', songTitle: 'Late Song', position: 1, notes: 'a bandmate just typed this' };

  it('rewrites the moved line in the fresh array, keeps a line the caller never saw, and writes once', async () => {
    const update = transactionOver({ items: [wave, late] });
    await rewriteCollectionLines('s1', 'abc', before, moves);
    expect(update).toHaveBeenCalledTimes(1);
    const { items } = payloadOf(update);
    expect(items[0]).toEqual({ ...wave, songID: 'drv:abc#p8-12.e4', pdfPages: '8-12' });
    expect(items[1]).toEqual(late);
  });

  it('does not write a setlist with nothing to change', async () => {
    const update = transactionOver({ items: [late] });
    await rewriteCollectionLines('s1', 'abc', before, moves);
    expect(update).not.toHaveBeenCalled();
  });

  it('rewrites a setlist that has a sourceBook instead of refusing it', async () => {
    const update = transactionOver({ items: [wave, late], sourceBook: 'Happy Campers Book' });
    await rewriteCollectionLines('s1', 'abc', before, moves);
    expect(payloadOf(update).items[0].songID).toBe('drv:abc#p8-12.e4');
  });
});

describe('repointCollectionLines (a split one-chart PDF)', () => {
  const entry = { id: 'e2', title: 'Wave', first: 7, last: 12, chartId: 'nico/wave' };
  const whole: Row = {
    id: 'g1', songTitle: 'Gig Book', songID: 'drv:abc', chartId: 'nico/gig-book', pdfSha256: 'h', position: 0, notes: 'vamp',
  };
  // Added after the caller read the setlist: the transaction's own read has it.
  const late: Row = { id: 'late', songTitle: 'Late Song', position: 1, notes: 'a bandmate just typed this' };

  it('repoints the whole-PDF line in the fresh array, keeps a line the caller never saw, and writes once', async () => {
    const update = transactionOver({ items: [whole, late] });
    await repointCollectionLines('s1', 'abc', entry);
    expect(update).toHaveBeenCalledTimes(1);
    const { items } = payloadOf(update);
    expect(items[0]).toEqual({
      ...whole, songID: 'drv:abc#p7-12.e2', pdfPages: '7-12', songTitle: 'Wave', chartId: 'nico/wave',
    });
    expect(items[1]).toEqual(late);
  });

  it('does not write a setlist with nothing to change', async () => {
    const update = transactionOver({ items: [late] });
    await repointCollectionLines('s1', 'abc', entry);
    expect(update).not.toHaveBeenCalled();
  });

  it('repoints a setlist that has a sourceBook instead of refusing it', async () => {
    const update = transactionOver({ items: [whole, late], sourceBook: 'Happy Campers Book' });
    await repointCollectionLines('s1', 'abc', entry);
    expect(payloadOf(update).items[0].songID).toBe('drv:abc#p7-12.e2');
  });

  const heldPdf = (fileId: string, title: string) =>
    ({ title, format: 'pdf-upload', song_id: `drv:${fileId}`, pdf_file_id: fileId, chart_id: 'nico/gig-book' }) as SongSummary;
  const heldAbc = heldPdf('abc', 'Gig Book');
  const heldSecond = heldPdf('second', 'Gig Book, Sunday');

  it('repoints a line that names the PDF by its chart id only, when that chart id is given', async () => {
    const byChart: Row = { id: 'g2', songTitle: 'Gig Book', chartId: 'nico/gig-book', position: 0, notes: 'from a bundle' };
    const update = transactionOver({ items: [byChart, late] });
    await repointCollectionLines('s1', 'abc', entry);
    expect(update).not.toHaveBeenCalled();
    await repointCollectionLines('s1', 'abc', entry, { chartId: 'nico/gig-book', rows: [heldAbc] });
    expect(update).toHaveBeenCalledTimes(1);
    const { items } = payloadOf(update);
    expect(items[0]).toEqual({ ...byChart, songID: 'drv:abc#p7-12.e2', pdfPages: '7-12', songTitle: 'Wave', chartId: 'nico/wave' });
    expect(items[1]).toEqual(late);
  });

  it('does not write a setlist whose line of that chart id names another file the person holds', async () => {
    const second: Row = { id: 'g3', songTitle: 'Gig Book', songID: 'drv:second', chartId: 'nico/gig-book', position: 0, notes: null };
    const update = transactionOver({ items: [second, late] });
    await repointCollectionLines('s1', 'abc', entry, { chartId: 'nico/gig-book', rows: [heldAbc, heldSecond] });
    expect(update).not.toHaveBeenCalled();
  });

  it('does not write a setlist whose line of that chart id has no Drive id and the title of the other file held', async () => {
    const sunday: Row = { id: 'g4', songTitle: 'Gig Book, Sunday', chartId: 'nico/gig-book', position: 0, notes: null };
    const update = transactionOver({ items: [sunday, late] });
    await repointCollectionLines('s1', 'abc', entry, { chartId: 'nico/gig-book', rows: [heldAbc, heldSecond] });
    expect(update).not.toHaveBeenCalled();
  });
});

describe('removeCollectionLines (a PDF with many songs removed whole from its viewer)', () => {
  const entries = [
    { id: 'e1', title: 'All of Me', first: 2, last: 3 },
    { id: 'e4', title: 'Wave', first: 7, last: 12 },
  ];
  const wave: Row = { id: 'w1', songTitle: 'Wave', songID: 'drv:abc#p7-12.e4', pdfPages: '7-12', position: 0, notes: 'vamp' };
  const other: Row = { id: 'o1', songTitle: 'Blue Monk', songID: 'drv:xyz#p1-2.e1', position: 1, notes: null };
  // Added after the caller read the setlist: the transaction's own read has it.
  const late: Row = { id: 'late', songTitle: 'Late Song', position: 2, notes: 'a bandmate just typed this' };

  it('drops the lines on the PDF\'s songs from the fresh array, keeps a line the caller never saw, and writes once', async () => {
    const update = transactionOver({ items: [wave, other, late] });
    await removeCollectionLines('s1', 'abc', entries);
    expect(update).toHaveBeenCalledTimes(1);
    expect(payloadOf(update).items).toEqual([{ ...other, position: 0 }, { ...late, position: 1 }]);
  });

  it('does not write a setlist with no such line', async () => {
    const update = transactionOver({ items: [other, late] });
    await removeCollectionLines('s1', 'abc', entries);
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses a setlist that has a sourceBook, as removeItem does', async () => {
    const update = transactionOver({ items: [wave, late], sourceBook: 'Happy Campers Book' });
    await expect(removeCollectionLines('s1', 'abc', entries)).rejects.toBeInstanceOf(BookBoundSetlistError);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('followCollectionLines (kept lines follow the newer file of a removed PDF with many songs)', () => {
  const oldEntries = [
    { id: 'e1', title: 'All of Me', first: 2, last: 3 },
    { id: 'e4', title: 'Wave', first: 7, last: 12 },
  ];
  const newEntries = [
    { id: 'e1', title: 'Wave', first: 9, last: 13 },
    { id: 'e2', title: 'Triste', first: 14, last: 15 },
  ];
  const NEW_SHA = 'b'.repeat(64);
  const wave: Row = {
    id: 'w1', songTitle: 'Wave', songID: 'drv:abc#p7-12.e4', pdfPages: '7-12', pdfSha256: 'a'.repeat(64), position: 0,
    notes: 'vamp', rendition: { title: 'Wave', concertKey: 'd', octaveOffset: 1 },
  };
  const gone: Row = { id: 'g1', songTitle: 'All of Me', songID: 'drv:abc#p2-3.e1', pdfPages: '2-3', position: 1, notes: null };
  // Added after the caller read the setlist: the transaction's own read has it.
  const late: Row = { id: 'late', songTitle: 'Late Song', position: 2, notes: 'a bandmate just typed this' };
  const followed = { ...wave, songID: 'drv:new#p9-13.e1', pdfPages: '9-13', pdfSha256: NEW_SHA };

  it('points the line at the new PDF\'s song of the same title in the fresh array, and leaves every other line', async () => {
    const update = transactionOver({ items: [wave, gone, late] });
    await followCollectionLines('s1', 'abc', oldEntries, 'new', newEntries, NEW_SHA);
    expect(update).toHaveBeenCalledTimes(1);
    expect(payloadOf(update).items).toEqual([followed, gone, late]);
  });

  it('drops the old file hash when the new PDF has none', async () => {
    const update = transactionOver({ items: [wave] });
    await followCollectionLines('s1', 'abc', oldEntries, 'new', newEntries);
    const bare: Row = { ...followed };
    delete bare.pdfSha256;
    expect(payloadOf(update).items).toEqual([bare]);
  });

  it('does not write a setlist with no line that follows', async () => {
    const update = transactionOver({ items: [gone, late] });
    await followCollectionLines('s1', 'abc', oldEntries, 'new', newEntries, NEW_SHA);
    expect(update).not.toHaveBeenCalled();
  });

  it('repoints a setlist that has a sourceBook too, as rewriteCollectionLines does', async () => {
    const update = transactionOver({ items: [wave, late], sourceBook: 'Happy Campers Book' });
    await followCollectionLines('s1', 'abc', oldEntries, 'new', newEntries, NEW_SHA);
    expect(payloadOf(update).items).toEqual([followed, late]);
  });
});
