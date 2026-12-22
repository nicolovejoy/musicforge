import { describe, it, expect } from 'vitest';
import { collectionEntryToSummary } from '@/storage/catalogMergeLogic';
import type { StoredCollection } from '@/storage/driveTypes';
import type { SongSummary } from '@/types/catalog';
import type { Setlist, SetlistItem } from '@/types/setlist';
import {
  findOlderBook,
  heldBooksOfShelf,
  linesOpeningBook,
  olderBookLine,
  removeBookConfirmText,
  removeBookFailedLine,
  removeBookOffer,
  removedBookNotice,
  type HeldBook,
} from './removeBookLogic';

const SHA = 'a'.repeat(64);
const book: StoredCollection = {
  id: 'abc', title: 'Country Book', sha256: SHA, contentsId: 'abc-contents', nextEntry: 4, createdAt: '', updatedAt: '',
  entries: [
    { id: 'e1', title: 'Jolene', first: 2, last: 3 },
    { id: 'e2', title: 'Crazy', first: 4, last: 4 },
    { id: 'e3', title: 'Wagon Wheel', first: 5, last: 6 },
  ],
};
const other: StoredCollection = {
  id: 'xyz', title: 'Gig Book', contentsId: 'xyz-contents', nextEntry: 2, createdAt: '', updatedAt: '',
  entries: [{ id: 'e1', title: 'Wave', first: 1, last: 2 }],
};
const rowsOf = (c: StoredCollection) => c.entries.map((e) => collectionEntryToSummary(c, e, 'me'));
const oneChart = { title: 'Solo', format: 'pdf-upload', song_id: 'drv:solo', pdf_file_id: 'solo' } as SongSummary;
const hosted = { title: 'All of Me', format: 'standard', song_id: 'all-of-me' } as SongSummary;
const shelf: SongSummary[] = [hosted, ...rowsOf(book), oneChart, ...rowsOf(other)];

let n = 0;
const line = (songID: string, songTitle = 'x'): SetlistItem => ({ id: `i${(n += 1)}`, songTitle, songID, position: n, notes: null });
const setlist = (ownerId: string, items: SetlistItem[]): Setlist =>
  ({ id: `s${(n += 1)}`, name: 'Set', ownerId, shares: [], createdAt: new Date(0), updatedAt: new Date(0), items });

describe('linesOpeningBook', () => {
  it('counts the lines on its songs in setlists the person owns, and no others', () => {
    const setlists = [
      setlist('me', [line('drv:abc#p2-3.e1'), line('drv:abc#p4-4.e2'), line('drv:xyz#p1-2.e1'), line('all-of-me')]),
      setlist('me', [line('drv:abc#p2-3.e1')]),
      setlist('someone-else', [line('drv:abc#p2-3.e1')]),
    ];
    expect(linesOpeningBook(setlists, 'me', 'abc', book.entries)).toBe(3);
    expect(linesOpeningBook(setlists, 'me', 'xyz', other.entries)).toBe(1);
  });

  it('counts a plain page-range line from before entry ids, by its pages', () => {
    expect(linesOpeningBook([setlist('me', [line('drv:abc#p4-4')])], 'me', 'abc', book.entries)).toBe(1);
  });

  it('leaves out a line on a song that already left the PDF, a whole-PDF line, and everything when signed out', () => {
    const setlists = [setlist('me', [line('drv:abc#p9-9.e9'), line('drv:abc'), line('drv:abc#p2-3.e1')])];
    expect(linesOpeningBook(setlists, 'me', 'abc', book.entries)).toBe(1);
    expect(linesOpeningBook(setlists, null, 'abc', book.entries)).toBe(0);
  });
});

describe('heldBooksOfShelf', () => {
  it('lists each PDF with many songs once, in shelf order, with its title, hash, song count and line count', () => {
    const setlists = [setlist('me', [line('drv:abc#p2-3.e1'), line('drv:abc#p5-6.e3')])];
    expect(heldBooksOfShelf(shelf, setlists, 'me')).toEqual<HeldBook[]>([
      { id: 'abc', title: 'Country Book', sha256: SHA, songCount: 3, lineCount: 2 },
      { id: 'xyz', title: 'Gig Book', songCount: 1, lineCount: 0 },
    ]);
  });

  it('is empty for a shelf of single charts', () => {
    expect(heldBooksOfShelf([hosted, oneChart], [], 'me')).toEqual([]);
  });
});

describe('removeBookOffer', () => {
  const books = heldBooksOfShelf(shelf, [], 'me');
  const on = { following: false, connected: true };
  const song = rowsOf(book)[0];

  it('is the PDF of the open song', () => {
    expect(removeBookOffer(song, books, on)?.id).toBe('abc');
  });

  it('is null while following a Groove Sync session, and with Drive not connected', () => {
    expect(removeBookOffer(song, books, { ...on, following: true })).toBeNull();
    expect(removeBookOffer(song, books, { ...on, connected: false })).toBeNull();
  });

  it('is null for a one-chart PDF, a hosted chart, no row, and a song whose PDF is not on the shelf', () => {
    expect(removeBookOffer(oneChart, books, on)).toBeNull();
    expect(removeBookOffer(hosted, books, on)).toBeNull();
    expect(removeBookOffer(undefined, books, on)).toBeNull();
    expect(removeBookOffer(song, [], on)).toBeNull();
  });
});

describe('the confirm and the notices', () => {
  const b = (songCount: number, lineCount: number, title = 'Country Book') => ({ title, songCount, lineCount });

  it('asks with the song count, and names the setlist lines only when there are some', () => {
    expect(removeBookConfirmText(b(246, 0))).toBe('Remove Country Book and its 246 songs? The PDF moves to Drive Trash.');
    expect(removeBookConfirmText(b(246, 12))).toBe(
      'Remove Country Book and its 246 songs? The PDF moves to Drive Trash. 12 setlist lines that open its songs will show as missing.',
    );
  });

  it('has singular forms for one song and one setlist line', () => {
    expect(removeBookConfirmText(b(1, 1))).toBe(
      'Remove Country Book and its 1 song? The PDF moves to Drive Trash. 1 setlist line that opens its songs will show as missing.',
    );
  });

  it('says "this PDF" for a PDF with no title, and never reads a title as a pattern', () => {
    expect(removeBookConfirmText(b(2, 0, ' '))).toBe('Remove this PDF and its 2 songs? The PDF moves to Drive Trash.');
    expect(removeBookConfirmText(b(2, 0, '$& {count} {n}'))).toBe(
      'Remove $& {count} {n} and its 2 songs? The PDF moves to Drive Trash.',
    );
  });

  it('the notice once it is gone', () => {
    expect(removedBookNotice(b(246, 0))).toEqual({ text: 'Removed Country Book and its 246 songs.' });
    expect(removedBookNotice(b(1, 0))).toEqual({ text: 'Removed Country Book and its 1 song.' });
  });

  it('the import list\'s note', () => {
    expect(olderBookLine(b(246, 0))).toBe('You have an older Country Book with 246 songs. Remove it to import this one.');
    expect(olderBookLine(b(1, 0))).toBe('You have an older Country Book with 1 song. Remove it to import this one.');
  });

  it('the failure line', () => {
    expect(removeBookFailedLine('check your connection.')).toBe("Couldn't remove the PDF: check your connection.");
  });
});

describe('findOlderBook', () => {
  const books = [{ id: 'abc', title: 'Country Book', sha256: SHA }, { id: 'xyz', title: 'Gig Book' }];

  it('finds a held PDF of the same title with other bytes, case and outer spaces aside', () => {
    expect(findOlderBook(books, ' country book ', 'b'.repeat(64))?.id).toBe('abc');
  });

  it('is not a clash for the same bytes, another title or no title', () => {
    expect(findOlderBook(books, 'Country Book', SHA)).toBeUndefined();
    expect(findOlderBook(books, 'Country Book 2', 'b'.repeat(64))).toBeUndefined();
    expect(findOlderBook([{ id: 'n', title: '' }], ' ', null)).toBeUndefined();
  });

  it('the title decides when either side has no hash', () => {
    expect(findOlderBook(books, 'Country Book', null)?.id).toBe('abc');
    expect(findOlderBook(books, 'Gig Book', SHA)?.id).toBe('xyz');
  });
});
