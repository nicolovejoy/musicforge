import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * `copySetlist` writes `copiedFrom` in the SAME `setDoc` that creates the copy
 * (review item 11). It used to be a follow-up `updateDoc`, so a failure between
 * the two left a copy with no `copiedFrom`. The emulator suite checks the field
 * lands; this pins that it lands in the create, not a second write.
 *
 * Firebase is mocked with a FACTORY so the module graph never reaches
 * `src/firebase` (CI blanks VITE_FIREBASE_*).
 */

const h = vi.hoisted(() => ({
  setDoc: vi.fn(async () => {}),
  updateDoc: vi.fn(async () => {}),
  getDoc: vi.fn(),
}));

vi.mock('../firebase', () => ({ db: { __db: true } }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({ __collection: true })),
  doc: vi.fn(() => ({ id: 'copy-id' })),
  getDoc: h.getDoc,
  getDocs: vi.fn(),
  setDoc: h.setDoc,
  updateDoc: h.updateDoc,
  deleteDoc: vi.fn(),
  deleteField: vi.fn(() => '__deleteField__'),
  arrayUnion: vi.fn((...args: unknown[]) => ({ __arrayUnion: args })),
  onSnapshot: vi.fn(),
  runTransaction: vi.fn(),
  serverTimestamp: () => '__ts__',
  query: vi.fn(),
  orderBy: vi.fn(),
  where: vi.fn(),
  Timestamp: { fromDate: vi.fn((d: Date) => ({ __ts: d.toISOString() })) },
}));

const { copySetlist } = await import('./setlistFirestoreService');

const SOURCE_UPDATED = new Date('2026-09-01T12:00:00Z');

beforeEach(() => {
  vi.clearAllMocks();
  h.getDoc.mockResolvedValue({
    id: 'src',
    exists: () => true,
    data: () => ({
      name: 'Source',
      ownerId: 'someone-else',
      groupId: 'g1',
      shares: [{ kind: 'group', id: 'g1' }],
      items: [],
      sourceBook: { id: 'book1' },
      updatedAt: { toDate: () => SOURCE_UPDATED },
    }),
  });
});

describe('copySetlist (review item 11)', () => {
  it('writes copiedFrom in the creating setDoc and makes no follow-up update for an empty source', async () => {
    const id = await copySetlist('src', 'Source (Copy)', 'me');

    expect(id).toBe('copy-id');
    expect(h.setDoc).toHaveBeenCalledTimes(1);
    const [, data] = h.setDoc.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(data.copiedFrom).toEqual({ id: 'src', updatedAt: { __ts: SOURCE_UPDATED.toISOString() } });
    expect(data.ownerId).toBe('me');
    expect(data.shares).toEqual([]);
    expect(data).not.toHaveProperty('groupId');
    expect(data).not.toHaveProperty('sourceBook');
    expect(h.updateDoc).not.toHaveBeenCalled();
  });

  it('writes the copied items in the same setDoc, never a follow-up update', async () => {
    h.getDoc.mockResolvedValueOnce({
      id: 'src',
      exists: () => true,
      data: () => ({
        name: 'Source',
        ownerId: 'someone-else',
        shares: [],
        items: [
          { id: 'i1', songTitle: 'Autumn Leaves', position: 0, notes: 'slow', rendition: { concertKey: 'g' } },
          { id: 'i2', songTitle: 'Set break', position: 1, notes: null, isSetBreak: true, rendition: {} },
        ],
        updatedAt: { toDate: () => SOURCE_UPDATED },
      }),
    });

    await copySetlist('src', 'Source (Copy)', 'me');

    expect(h.setDoc).toHaveBeenCalledTimes(1);
    expect(h.updateDoc).not.toHaveBeenCalled();
    const [, data] = h.setDoc.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    const items = data.items as Array<Record<string, unknown>>;
    expect(items.map((i) => i.songTitle)).toEqual(['Autumn Leaves', 'Set break']);
    expect(items.map((i) => i.position)).toEqual([0, 1]);
    expect(items[0].notes).toBe('slow');
    expect(items[1].isSetBreak).toBe(true);
    expect(items[0].id).not.toBe('i1');
    expect(data.copiedFrom).toEqual({ id: 'src', updatedAt: { __ts: SOURCE_UPDATED.toISOString() } });
  });

  it('keeps each item\'s songID, including a Drive chart id (#566 re-review 3)', async () => {
    h.getDoc.mockResolvedValueOnce({
      id: 'src',
      exists: () => true,
      data: () => ({
        name: 'Source',
        ownerId: 'someone-else',
        shares: [],
        items: [
          { id: 'i1', songTitle: 'All of Me', songID: 'drv:1AbCdEfGhIjKlMnOp', position: 0, notes: null, rendition: { concertKey: 'f' } },
          { id: 'i2', songTitle: 'Autumn Leaves', songID: 'autumn-leaves', position: 1, notes: null, rendition: { concertKey: 'g' } },
          { id: 'i3', songTitle: 'No Id Song', position: 2, notes: null, rendition: {} },
        ],
        updatedAt: { toDate: () => SOURCE_UPDATED },
      }),
    });

    await copySetlist('src', 'Source (Copy)', 'me');

    const [, data] = h.setDoc.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    const items = data.items as Array<Record<string, unknown>>;
    expect(items[0].songID).toBe('drv:1AbCdEfGhIjKlMnOp');
    expect(items[1].songID).toBe('autumn-leaves');
    expect(items[2]).not.toHaveProperty('songID');
  });

  it('keeps each item\'s chartId: a held chart keeps both pointers, a missing-chart row stays missing (chart library stage 1)', async () => {
    h.getDoc.mockResolvedValueOnce({
      id: 'src',
      exists: () => true,
      data: () => ({
        name: 'Source',
        ownerId: 'someone-else',
        shares: [],
        items: [
          { id: 'i1', songTitle: 'Blue', songID: 'drv:f1', chartId: 'nico/blue', position: 0, notes: null, rendition: { concertKey: 'f' } },
          { id: 'i2', songTitle: 'Ghost', chartId: 'eric/ghost', position: 1, notes: null, rendition: { concertKey: 'g' } },
        ],
        updatedAt: { toDate: () => SOURCE_UPDATED },
      }),
    });

    await copySetlist('src', 'Source (Copy)', 'me');

    const [, data] = h.setDoc.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    const items = data.items as Array<Record<string, unknown>>;
    expect(items[0]).toMatchObject({ songTitle: 'Blue', songID: 'drv:f1', chartId: 'nico/blue' });
    expect(items[1]).toMatchObject({ songTitle: 'Ghost', chartId: 'eric/ghost' });
    expect(items[1]).not.toHaveProperty('songID');
  });

  it('keeps a PDF row\'s file hash, and a song\'s page range of a PDF with many songs (chart import Phase 3, Part B)', async () => {
    h.getDoc.mockResolvedValueOnce({
      id: 'src',
      exists: () => true,
      data: () => ({
        name: 'Source',
        ownerId: 'someone-else',
        shares: [],
        items: [
          { id: 'i1', songTitle: 'Wave', songID: 'drv:p1#p7-12', pdfSha256: 'x', pdfKey: 'gm', pdfPages: '7-12', position: 0, notes: null, rendition: { concertKey: 'f' } },
          { id: 'i2', songTitle: 'Blue', songID: 'drv:f1', position: 1, notes: null, rendition: { concertKey: 'g' } },
        ],
        updatedAt: { toDate: () => SOURCE_UPDATED },
      }),
    });

    await copySetlist('src', 'Source (Copy)', 'me');

    const [, data] = h.setDoc.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    const items = data.items as Array<Record<string, unknown>>;
    expect(items[0]).toMatchObject({ songTitle: 'Wave', songID: 'drv:p1#p7-12', pdfSha256: 'x', pdfKey: 'gm', pdfPages: '7-12' });
    expect(items[1]).not.toHaveProperty('pdfSha256');
    expect(items[1]).not.toHaveProperty('pdfPages');
    expect(items[1]).not.toHaveProperty('pdfKey');
  });
});
