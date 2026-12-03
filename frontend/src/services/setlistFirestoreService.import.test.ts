import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Bundle redesign, review round 2 (I1): an imported item that names a chart by
 * canonical `chartId` keeps that id in Firestore, so the row can say which
 * chart is missing instead of falling back to a same-titled catalog song.
 * Firebase is mocked with a factory so the module graph never reaches
 * `src/firebase` (CI blanks VITE_FIREBASE_*).
 */

const h = vi.hoisted(() => ({
  setDoc: vi.fn(async () => {}),
  updateDoc: vi.fn(async () => {}),
}));

vi.mock('../firebase', () => ({ db: { __db: true } }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({ __collection: true })),
  doc: vi.fn(() => ({ id: 'new-id' })),
  getDoc: vi.fn(),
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

const { importSetlist } = await import('./setlistFirestoreService');

beforeEach(() => { vi.clearAllMocks(); });

describe('importSetlist persists chartId (bundle redesign)', () => {
  it('writes chartId on the items that carry one and omits it elsewhere', async () => {
    await importSetlist('Gig', 'me', [
      { songTitle: 'Ghost', chartId: 'eric/ghost', concertKey: null, octaveOffset: 0, notes: null },
      { songTitle: 'Blue', songID: 'drv:f1', chartId: 'nico/blue', concertKey: null, octaveOffset: 0, notes: null },
      { songTitle: 'All of Me', songID: 'all-of-me', concertKey: null, octaveOffset: 0, notes: null },
    ]);

    const [, data] = h.updateDoc.mock.calls[0] as unknown as [unknown, { items: Record<string, unknown>[] }];
    expect(data.items[0]).toMatchObject({ songTitle: 'Ghost', chartId: 'eric/ghost' });
    expect(data.items[0]).not.toHaveProperty('songID');
    expect(data.items[1]).toMatchObject({ songID: 'drv:f1', chartId: 'nico/blue' });
    expect(data.items[2]).not.toHaveProperty('chartId');
  });

  it('never writes a file hash, even if an imported item carries one (chart import Phase 3, Part B)', async () => {
    const item = { songTitle: 'Wave', songID: 'drv:p1', concertKey: null, octaveOffset: 0, notes: null, pdfSha256: 'x', pdfKey: 'gm' };
    await importSetlist('Gig', 'me', [item]);
    const [, data] = h.updateDoc.mock.calls[0] as unknown as [unknown, { items: Record<string, unknown>[] }];
    expect(data.items[0]).toMatchObject({ songTitle: 'Wave', songID: 'drv:p1' });
    expect(data.items[0]).not.toHaveProperty('pdfSha256');
    expect(data.items[0]).not.toHaveProperty('pdfKey');
  });
});
