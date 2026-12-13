import { describe, expect, it } from 'vitest';
import type { TitleClashCandidate } from '@/storage/chartStore';
import {
  importItemsOf,
  initialReview,
  markSeeds,
  offersMarkSongs,
  offersMarkSongsIn,
  reviewReducer,
  rowNotes,
  type CatalogTitleIndex,
  type ReviewAction,
  type ReviewState,
} from './importReviewLogic';
import type { OutlineNode } from './pdfOutlineLogic';

const EMPTY: CatalogTitleIndex = new Map();
const SHA = 'b'.repeat(64);
/** A PDF already in the person's charts with the same bytes as the file read. */
const HELD_SAME_BYTES: TitleClashCandidate = { id: 'drv:h', title: 'Something Else', format: 'pdf-upload', sha256: SHA };

function pdf(name: string): File {
  return new File(['%PDF'], name, { type: 'application/pdf' });
}

const OUTLINE: OutlineNode[] = [
  { title: 'All of Me - C', page: 2, children: [] },
  { title: 'Blue Bossa', page: 4, children: [] },
];

/** A 6-page PDF with no bookmarks: page 1 reads "Wave", the file's own title is "Gig Book". */
function read(
  state: ReviewState,
  extra: Partial<Extract<ReviewAction, { type: 'READ' }>> = {},
): ReviewState {
  return reviewReducer(state, {
    type: 'READ',
    id: 'row-0',
    pages: 6,
    hasText: true,
    guess: { title: { value: 'Wave', source: 'pageCredit' } },
    sha256: SHA,
    held: [],
    outline: null,
    fileTitle: { value: 'Gig Book', source: 'fileName' },
    ...extra,
  });
}

const start = () => initialReview([pdf('Gig Book.pdf')], 'C');
const readRow = () => read(start());
const SONGS = [
  { title: 'Wave', first: 2, last: 3 },
  { title: 'Corcovado', first: 4, last: 6 },
];
const mark = (state: ReviewState, songs: readonly { title: string; first: number; last: number }[] = SONGS) =>
  reviewReducer(state, { type: 'MARK_SONGS', id: 'row-0', songs });

describe('offersMarkSongs', () => {
  it('is true for a read PDF of two or more pages with no bookmarks', () => {
    const row = readRow().rows[0];
    expect(row.pages).toBe(6);
    expect(row.collection).toBeNull();
    expect(offersMarkSongs(row)).toBe(true);
  });

  it('is false before the read', () => {
    expect(offersMarkSongs(start().rows[0])).toBe(false);
  });

  it('is false for a score row', () => {
    const score = initialReview([new File(['<score-partwise/>'], 'Song.musicxml')], 'C').rows[0];
    expect(offersMarkSongs({ ...score, read: 'done', pages: 6 })).toBe(false);
  });

  it('is false for an invalid row', () => {
    const state = initialReview([pdf('Big.pdf')], 'C', 1);
    const row = { ...state.rows[0], pages: 6 };
    expect(row.invalid).toBe('tooBig');
    expect(offersMarkSongs(row)).toBe(false);
    const notPdf = initialReview([new File(['x'], 'notes.txt')], 'C').rows[0];
    expect(offersMarkSongs({ ...notPdf, pages: 6 })).toBe(false);
  });

  it('is false for a 1-page PDF and for one whose page count is unknown', () => {
    expect(offersMarkSongs(read(start(), { pages: 1 }).rows[0])).toBe(false);
    expect(offersMarkSongs(read(start(), { pages: null }).rows[0])).toBe(false);
  });

  it('is false for a row whose songs came from bookmarks', () => {
    const row = read(start(), { outline: OUTLINE }).rows[0];
    expect(row.collection).not.toBeNull();
    expect(row.collection!.marked).toBe(false);
    expect(offersMarkSongs(row)).toBe(false);
  });

  it('is false for a row that is left out, and true again once it is included', () => {
    const skipped = reviewReducer(readRow(), { type: 'SKIP', id: 'row-0' });
    expect(offersMarkSongs(skipped.rows[0])).toBe(false);
    expect(mark(skipped)).toBe(skipped);
    expect(offersMarkSongs(reviewReducer(skipped, { type: 'INCLUDE', id: 'row-0' }).rows[0])).toBe(true);
  });

  it('is false for a PDF already held: the read leaves it out', () => {
    const state = read(start(), { held: [HELD_SAME_BYTES] });
    expect(state.rows[0].skipped).toBe(true);
    expect(offersMarkSongs(state.rows[0])).toBe(false);
  });
});

describe('offersMarkSongsIn', () => {
  it('is offersMarkSongs on a row with no note that the file is held or picked twice', () => {
    const row = readRow().rows[0];
    expect(offersMarkSongsIn(row, [])).toBe(true);
    expect(offersMarkSongsIn(row, [{ kind: 'noTitle' }, { kind: 'alsoInCatalog' }])).toBe(true);
    expect(offersMarkSongsIn(start().rows[0], [])).toBe(false);
  });

  it('is false on an included row whose file is held already', () => {
    const included = reviewReducer(read(start(), { held: [HELD_SAME_BYTES] }), { type: 'INCLUDE', id: 'row-0' });
    const notes = rowNotes(included, [HELD_SAME_BYTES], EMPTY).get('row-0')!;
    expect(notes).toEqual([{ kind: 'alreadyHeld' }]);
    expect(offersMarkSongs(included.rows[0])).toBe(true);
    expect(offersMarkSongsIn(included.rows[0], notes)).toBe(false);
  });

  it('is false on a row with the same file as an earlier row, or the same labels', () => {
    const row = readRow().rows[0];
    expect(offersMarkSongsIn(row, [{ kind: 'sameFile', fileName: 'A.pdf' }])).toBe(false);
    expect(offersMarkSongsIn(row, [{ kind: 'sameAsRow', fileName: 'A.pdf' }])).toBe(false);
  });
});

describe('MARK_SONGS', () => {
  it('makes a marked collection of the songs and titles the row by its file', () => {
    const state = mark(readRow());
    const row = state.rows[0];
    expect(row.collection).toEqual({
      entries: [
        { key: 'e0', title: 'Wave', first: '2', last: '3', pageKey: '', included: true },
        { key: 'e1', title: 'Corcovado', first: '4', last: '6', pageKey: '', included: true },
      ],
      asOne: false,
      makeSetlist: false,
      dropped: 0,
      marked: true,
    });
    expect(row.draft.title).toBe('Gig Book');
    expect(row.marks.title).toEqual({ source: 'fileName' });
  });

  it('leaves a title the person typed as typed', () => {
    const typed = reviewReducer(readRow(), { type: 'EDIT', id: 'row-0', field: 'title', value: 'My Book' });
    expect(typed.rows[0].edited).toContain('title');
    expect(mark(typed).rows[0].draft.title).toBe('My Book');
  });

  it('keeps offering itself, and gives its songs back as seeds for the editor', () => {
    const row = mark(readRow()).rows[0];
    expect(offersMarkSongs(row)).toBe(true);
    expect(markSeeds(row)).toEqual([
      { entryId: 'e0', title: 'Wave', first: 2, last: 3 },
      { entryId: 'e1', title: 'Corcovado', first: 4, last: 6 },
    ]);
  });

  it('leaves an entry whose page boxes no longer parse out of the seeds', () => {
    const marked = mark(readRow());
    const edited = reviewReducer(marked, { type: 'ENTRY_EDIT', id: 'row-0', entryKey: 'e0', field: 'first', value: '' });
    expect(markSeeds(edited.rows[0])).toEqual([{ entryId: 'e1', title: 'Corcovado', first: 4, last: 6 }]);
  });

  it('has no seeds for a row with no marked songs', () => {
    expect(markSeeds(readRow().rows[0])).toEqual([]);
    expect(markSeeds(read(start(), { outline: OUTLINE }).rows[0])).toEqual([]);
  });

  it('marked again replaces the entries and keeps the setlist choice', () => {
    const asked = reviewReducer(mark(readRow()), { type: 'MAKE_SETLIST', id: 'row-0', on: true });
    const again = mark(asked, [{ title: 'Autumn Leaves', first: 2, last: 6 }]);
    expect(again.rows[0].collection).toEqual({
      entries: [{ key: 'e0', title: 'Autumn Leaves', first: '2', last: '6', pageKey: '', included: true }],
      asOne: false,
      makeSetlist: true,
      dropped: 0,
      marked: true,
    });
  });

  it('an empty list takes the collection away', () => {
    const state = mark(mark(readRow()), []);
    expect(state.rows[0].collection).toBeNull();
    expect(offersMarkSongs(state.rows[0])).toBe(true);
  });

  it('changes nothing on a row with songs from bookmarks, or one not yet read', () => {
    const outlined = read(start(), { outline: OUTLINE });
    expect(mark(outlined)).toBe(outlined);
    const unread = start();
    expect(mark(unread)).toBe(unread);
  });

  it('gives the queue the same entries a bookmarked row would', () => {
    const state = mark(readRow());
    const item = importItemsOf(state, rowNotes(state, [], EMPTY))[0];
    expect(item.title).toBe('Gig Book');
    expect(item.collection!.entries).toEqual([
      { title: 'Wave', first: 2, last: 3 },
      { title: 'Corcovado', first: 4, last: 6 },
    ]);
  });

  it('one song only makes a collection of one song', () => {
    const state = mark(readRow(), [{ title: 'Wave', first: 2, last: 6 }]);
    const items = importItemsOf(state, rowNotes(state, [], EMPTY));
    expect(items).toHaveLength(1);
    expect(items[0].collection!.entries).toEqual([{ title: 'Wave', first: 2, last: 6 }]);
  });
});
