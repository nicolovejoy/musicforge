import { describe, expect, it } from 'vitest';
import manySongsCopy from '@/content/manySongsPdf.json';
import { BROWSE_SETLIST_MAX } from '@/components/browseSetlistLogic';
import type { StoredCollection } from '@/storage/driveTypes';
import { collectionSetlistOffer, makesSetlist, setlistItemsOfCollection } from './collectionSetlistLogic';

function collection(entries: StoredCollection['entries']): StoredCollection {
  return {
    id: 'abc',
    title: 'Standards Vol 1',
    sha256: 'h',
    pages: 12,
    contentsId: 'contents-1',
    entries,
    nextEntry: entries.length + 1,
    createdAt: '2026-12-05T00:00:00Z',
    updatedAt: '2026-12-05T00:00:00Z',
  };
}

describe('setlistItemsOfCollection', () => {
  it('gives one item per entry in page order, each pointing at its pages of the PDF', () => {
    const c = collection([
      { id: 'e2', title: 'Wave', first: 7, last: 12, chartId: 'nico/wave', writtenFor: 'C' },
      { id: 'e1', title: 'All of Me', first: 2, last: 3, chartId: 'nico/all-of-me', writtenFor: 'C' },
    ]);
    const items = setlistItemsOfCollection(c, 'uid-1');
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      songTitle: 'All of Me',
      songID: 'drv:abc#p2-3.e1',
      chartId: 'nico/all-of-me',
      pdfSha256: 'h',
      pdfPages: '2-3',
      position: 0,
      notes: null,
      rendition: { title: 'All of Me', concertKey: '', octaveOffset: 0 },
    });
    expect(items[1]).toMatchObject({
      songTitle: 'Wave',
      songID: 'drv:abc#p7-12.e2',
      chartId: 'nico/wave',
      pdfSha256: 'h',
      pdfPages: '7-12',
      position: 1,
      rendition: { title: 'Wave', concertKey: '', octaveOffset: 0 },
    });
    expect(items[0].id).not.toBe(items[1].id);
  });

  it('keeps entry order between two entries that start on the same page', () => {
    const c = collection([
      { id: 'e1', title: 'First', first: 4, last: 4 },
      { id: 'e2', title: 'Second', first: 4, last: 5 },
      { id: 'e3', title: 'Earlier', first: 1, last: 3 },
    ]);
    expect(setlistItemsOfCollection(c, 'uid-1').map((i) => i.songTitle)).toEqual(['Earlier', 'First', 'Second']);
  });
});

describe('the setlist offer (R16)', () => {
  it('is open up to the most a setlist holds, and closed with a line above it', () => {
    expect(collectionSetlistOffer(BROWSE_SETLIST_MAX)).toEqual({ available: true, line: null });
    const over = collectionSetlistOffer(BROWSE_SETLIST_MAX + 1);
    expect(over.available).toBe(false);
    expect(over.line).toBe(manySongsCopy.setlistTooMany.replace('{max}', String(BROWSE_SETLIST_MAX)));
    expect(over.line).toContain(String(BROWSE_SETLIST_MAX));
  });

  it('makes a setlist only when asked and the songs fit in one', () => {
    const entries = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `S${i}`, first: i + 1, last: i + 1 }));
    expect(makesSetlist({ makeSetlist: true, entries: entries(3) })).toBe(true);
    expect(makesSetlist({ makeSetlist: false, entries: entries(3) })).toBe(false);
    expect(makesSetlist({ makeSetlist: true, entries: entries(BROWSE_SETLIST_MAX + 1) })).toBe(false);
  });
});
