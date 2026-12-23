import { describe, it, expect } from 'vitest';
import { collectionEntryToSummary } from '@/storage/catalogMergeLogic';
import type { StoredCollection } from '@/storage/driveTypes';
import type { SongSummary } from '@/types/catalog';
import type { Setlist, SetlistItem } from '@/types/setlist';
import { DRIVE_TRASH_URL } from '@/components/draftDeleteCopyLogic';
import {
  bookLineRemovals,
  dropBookLines,
  entriesOfBook,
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

describe('entriesOfBook', () => {
  it('is the entries of one PDF with many songs as the shelf holds them, and empty for any other id', () => {
    expect(entriesOfBook(shelf, 'abc')).toEqual(book.entries);
    expect(entriesOfBook(shelf, 'xyz')).toEqual(other.entries);
    expect(entriesOfBook(shelf, 'solo')).toEqual([]);
  });
});

describe('dropBookLines', () => {
  it('drops the lines on the PDF\'s songs, keeps every other line as it is, and renumbers', () => {
    const kept1 = line('all-of-me');
    const kept2 = { ...line('drv:xyz#p1-2.e1'), notes: 'slow' };
    const fresh = [line('drv:abc#p2-3.e1'), kept1, line('drv:abc#p4-4'), kept2, line('drv:abc#p5-6.e3')];
    expect(dropBookLines('abc', book.entries)(fresh)).toEqual([{ ...kept1, position: 0 }, { ...kept2, position: 1 }]);
  });

  it('is null when no line opens a song of the PDF: a song that already left it and a whole-PDF line stay', () => {
    expect(dropBookLines('abc', book.entries)([line('drv:abc#p9-9.e9'), line('drv:abc'), line('all-of-me')])).toBeNull();
  });
});

describe('bookLineRemovals', () => {
  it('lists each setlist the person owns that has such a line, with the items that remain', () => {
    const stays = line('all-of-me');
    const mine = setlist('me', [line('drv:abc#p2-3.e1'), stays]);
    const allGone = setlist('me', [line('drv:abc#p4-4.e2')]);
    const untouched = setlist('me', [line('drv:xyz#p1-2.e1')]);
    const theirs = setlist('someone-else', [line('drv:abc#p2-3.e1')]);
    expect(bookLineRemovals([mine, allGone, untouched, theirs], 'me', 'abc', book.entries)).toEqual([
      { setlistId: mine.id, items: [{ ...stays, position: 0 }] },
      { setlistId: allGone.id, items: [] },
    ]);
  });

  it('is empty when signed out', () => {
    expect(bookLineRemovals([setlist('me', [line('drv:abc#p2-3.e1')])], null, 'abc', book.entries)).toEqual([]);
  });

  it('removes exactly the lines linesOpeningBook counts', () => {
    const setlists = [
      setlist('me', [line('drv:abc#p2-3.e1'), line('drv:abc#p4-4'), line('drv:abc'), line('all-of-me')]),
      setlist('someone-else', [line('drv:abc#p2-3.e1')]),
    ];
    const gone = setlists[0].items.length - bookLineRemovals(setlists, 'me', 'abc', book.entries)[0].items.length;
    expect(gone).toBe(linesOpeningBook(setlists, 'me', 'abc', book.entries));
  });
});

describe('heldBooksOfShelf', () => {
  it('lists each PDF with many songs once, in shelf order, with its title, hash, song count and line count', () => {
    const setlists = [setlist('me', [line('drv:abc#p2-3.e1'), line('drv:abc#p5-6.e3')])];
    expect(heldBooksOfShelf(shelf, setlists, 'me')).toEqual<HeldBook[]>([
      { id: 'abc', title: 'Country Book', sha256: SHA, songCount: 3, lineCount: 2, songTitleKeys: ['jolene', 'crazy', 'wagon wheel'] },
      { id: 'xyz', title: 'Gig Book', songCount: 1, lineCount: 0, songTitleKeys: ['wave'] },
    ]);
  });

  it('carries each PDF\'s distinct song title keys (trimmed, lower case), not repeats', () => {
    const twice: StoredCollection = {
      ...other,
      entries: [
        { id: 'e1', title: ' Wave ', first: 1, last: 1 },
        { id: 'e2', title: 'WAVE', first: 2, last: 2 },
        { id: 'e3', title: 'Fever', first: 3, last: 3 },
      ],
    };
    const [held] = heldBooksOfShelf(rowsOf(twice), [], 'me');
    expect(held!.songCount).toBe(3);
    expect(held!.songTitleKeys).toEqual(['wave', 'fever']);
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
    expect(removeBookConfirmText(b(246, 0), 'removed')).toBe('Remove Country Book and its 246 songs? The PDF moves to Drive Trash.');
    expect(removeBookConfirmText(b(246, 0), 'kept')).toBe('Remove Country Book and its 246 songs? The PDF moves to Drive Trash.');
  });

  it('from the viewer, says the setlist lines will be removed', () => {
    expect(removeBookConfirmText(b(246, 12), 'removed')).toBe(
      'Remove Country Book and its 246 songs? The PDF moves to Drive Trash. 12 setlist lines that open its songs will be removed.',
    );
    expect(removeBookConfirmText(b(1, 1), 'removed')).toBe(
      'Remove Country Book and its 1 song? The PDF moves to Drive Trash. 1 setlist line that opens its songs will be removed.',
    );
  });

  it('from the import list, says the setlist lines follow the new PDF if it is imported now', () => {
    expect(removeBookConfirmText(b(246, 12), 'kept')).toBe(
      'Remove Country Book and its 246 songs? The PDF moves to Drive Trash. 12 setlist lines that open its songs will follow the new PDF by song title if you import it now.',
    );
    expect(removeBookConfirmText(b(1, 1), 'kept')).toBe(
      'Remove Country Book and its 1 song? The PDF moves to Drive Trash. 1 setlist line that opens its songs will follow the new PDF by song title if you import it now.',
    );
  });

  it('when the PDF is imported as one chart, says the setlist lines will show as missing', () => {
    expect(removeBookConfirmText(b(246, 12), 'keptMissing')).toBe(
      'Remove Country Book and its 246 songs? The PDF moves to Drive Trash. 12 setlist lines that open its songs will show as missing.',
    );
    expect(removeBookConfirmText(b(1, 1), 'keptMissing')).toBe(
      'Remove Country Book and its 1 song? The PDF moves to Drive Trash. 1 setlist line that opens its songs will show as missing.',
    );
    expect(removeBookConfirmText(b(246, 0), 'keptMissing')).toBe('Remove Country Book and its 246 songs? The PDF moves to Drive Trash.');
  });

  it('says "this PDF" for a PDF with no title, and never reads a title as a pattern', () => {
    expect(removeBookConfirmText(b(2, 0, ' '), 'removed')).toBe('Remove this PDF and its 2 songs? The PDF moves to Drive Trash.');
    expect(removeBookConfirmText(b(2, 0, '$& {count} {n}'), 'removed')).toBe(
      'Remove $& {count} {n} and its 2 songs? The PDF moves to Drive Trash.',
    );
  });

  it('the notice once it is gone, with the link to Drive Trash', () => {
    expect(removedBookNotice(b(246, 0))).toEqual({ text: 'Removed Country Book and its 246 songs.', href: DRIVE_TRASH_URL });
    expect(removedBookNotice(b(1, 0))).toEqual({ text: 'Removed Country Book and its 1 song.', href: DRIVE_TRASH_URL });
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
