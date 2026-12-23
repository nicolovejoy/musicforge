import { describe, expect, it } from 'vitest';
import type { TitleClashCandidate } from '@/storage/chartStore';
import {
  entryNotes,
  importItemsOf,
  initialReview,
  markSeeds,
  offersMarkSongs,
  reviewReducer,
  reviewSummary,
  rowNotes,
  rowsOfferingMarkSongs,
  type CatalogTitleIndex,
  type ReviewAction,
  type ReviewState,
} from './importReviewLogic';
import type { OutlineNode } from './pdfOutlineLogic';

const EMPTY: CatalogTitleIndex = new Map();
const SHA = 'b'.repeat(64);
/** A PDF already in the person's charts with the same bytes as the file read. */
const HELD_SAME_BYTES: TitleClashCandidate = { id: 'drv:h', title: 'Something Else', format: 'pdf-upload', sha256: SHA };
/** A PDF already in the person's charts titled as page 1 of the file read reads, other bytes. */
const HELD_SAME_TITLE: TitleClashCandidate = { id: 'drv:w', title: 'Wave', format: 'pdf-upload', sha256: 'f'.repeat(64) };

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
const mark = (
  state: ReviewState,
  songs: readonly { title: string; first: number; last: number }[] = SONGS,
  held: readonly TitleClashCandidate[] = [],
  id = 'row-0',
) => reviewReducer(state, { type: 'MARK_SONGS', id, songs, held });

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

  it('stays offered on a row that is left out', () => {
    const skipped = reviewReducer(readRow(), { type: 'SKIP', id: 'row-0' });
    expect(offersMarkSongs(skipped.rows[0])).toBe(true);
  });
});

describe('rowsOfferingMarkSongs', () => {
  it('is the rows offersMarkSongs allows', () => {
    expect(rowsOfferingMarkSongs(readRow(), [])).toEqual(new Set(['row-0']));
    expect(rowsOfferingMarkSongs(start(), [])).toEqual(new Set());
  });

  it('leaves out a PDF whose bytes are held already, left out by the read or included again', () => {
    const state = read(start(), { held: [HELD_SAME_BYTES] });
    expect(state.rows[0].skipped).toBe(true);
    expect(rowsOfferingMarkSongs(state, [HELD_SAME_BYTES])).toEqual(new Set());
    const included = reviewReducer(state, { type: 'INCLUDE', id: 'row-0' });
    expect(rowNotes(included, [HELD_SAME_BYTES], EMPTY).get('row-0')).toEqual([{ kind: 'alreadyHeld' }]);
    expect(rowsOfferingMarkSongs(included, [HELD_SAME_BYTES])).toEqual(new Set());
  });

  it('leaves out the second of two copies of one file, and keeps the first', () => {
    const two = initialReview([pdf('Gig Book.pdf'), pdf('Gig Book copy.pdf')], 'C');
    const state = reviewReducer(read(two), {
      type: 'READ', id: 'row-1', pages: 6, hasText: true, guess: {}, sha256: SHA, held: [], outline: null,
    });
    expect(rowNotes(state, [], EMPTY).get('row-1')).toEqual([{ kind: 'sameFile', fileName: 'Gig Book.pdf' }]);
    expect(rowsOfferingMarkSongs(state, [])).toEqual(new Set(['row-0']));
  });

  it('keeps a plain row whose guessed title is held: only the title clashes, and marking clears it', () => {
    const state = read(start(), { held: [HELD_SAME_TITLE] });
    expect(state.rows[0].skipped).toBe(true);
    expect(rowNotes(state, [HELD_SAME_TITLE], EMPTY).get('row-0')).toEqual([{ kind: 'alreadyHeld' }]);
    expect(rowsOfferingMarkSongs(state, [HELD_SAME_TITLE])).toEqual(new Set(['row-0']));
    const marked = mark(state, SONGS, [HELD_SAME_TITLE]);
    expect(marked.rows[0].collection?.marked).toBe(true);
    expect(rowNotes(marked, [HELD_SAME_TITLE], EMPTY).get('row-0')).toEqual([]);
  });
});

describe('MARK_SONGS on a row whose bytes clash', () => {
  it('changes nothing when the same bytes are held already, left out or included again', () => {
    const state = read(start(), { held: [HELD_SAME_BYTES] });
    expect(mark(state, SONGS, [HELD_SAME_BYTES])).toBe(state);
    const included = reviewReducer(state, { type: 'INCLUDE', id: 'row-0' });
    expect(mark(included, SONGS, [HELD_SAME_BYTES])).toBe(included);
  });

  /** Two files picked together; the second is read with `sha256` and page 1 reading "Wave", as the first does. */
  const twoRead = (sha256: string): ReviewState =>
    reviewReducer(read(initialReview([pdf('Gig Book.pdf'), pdf('Second.pdf')], 'C')), {
      type: 'READ', id: 'row-1', pages: 6, hasText: true,
      guess: { title: { value: 'Wave', source: 'pageCredit' } }, sha256, held: [], outline: null,
    });

  it('a row that is only the same file as an earlier row is not offered and is not marked', () => {
    const state = twoRead(SHA);
    expect(rowNotes(state, [], EMPTY).get('row-1')).toEqual([{ kind: 'sameFile', fileName: 'Gig Book.pdf' }]);
    expect(rowsOfferingMarkSongs(state, []).has('row-1')).toBe(false);
    expect(mark(state, SONGS, [], 'row-1')).toBe(state);
    // Included again by hand, it is still the same file.
    const included = reviewReducer(state, { type: 'INCLUDE', id: 'row-1' });
    expect(rowsOfferingMarkSongs(included, []).has('row-1')).toBe(false);
    expect(mark(included, SONGS, [], 'row-1')).toBe(included);
  });

  it('the second copy is offered and marked once the first is left out', () => {
    const freed = reviewReducer(twoRead(SHA), { type: 'SKIP', id: 'row-0' });
    expect(rowsOfferingMarkSongs(freed, []).has('row-1')).toBe(true);
    expect(mark(freed, SONGS, [], 'row-1').rows[1].collection?.marked).toBe(true);
  });

  it('a row that only has the title of an earlier row (sameAsRow), other bytes, is offered and marked; its songs do not free the title', () => {
    const state = twoRead('c'.repeat(64));
    expect(state.rows[1].skipped).toBe(true);
    expect(rowNotes(state, [], EMPTY).get('row-1')).toEqual([{ kind: 'sameAsRow', fileName: 'Gig Book.pdf' }]);
    expect(rowsOfferingMarkSongs(state, [])).toEqual(new Set(['row-0', 'row-1']));
    const marked = mark(state, SONGS, [], 'row-1');
    expect(marked.rows[1].collection?.marked).toBe(true);
    // A PDF with many songs is held to the title rule too (ruled 2026-12-22): marking does not free the title.
    expect(rowNotes(marked, [], EMPTY).get('row-1')).toEqual([{ kind: 'sameAsRow', fileName: 'Gig Book.pdf' }]);
  });

  describe('a row left out only for its title is included once its songs are marked', () => {
    const items = (state: ReviewState, held: readonly TitleClashCandidate[] = []) =>
      importItemsOf(state, rowNotes(state, held, EMPTY));

    it('a title held already: the marked songs are in the import', () => {
      const state = read(start(), { held: [HELD_SAME_TITLE] });
      expect(state.rows[0].skipped).toBe(true);
      expect(items(state, [HELD_SAME_TITLE])).toEqual([]);
      const marked = mark(state, SONGS, [HELD_SAME_TITLE]);
      expect(marked.rows[0].collection?.marked).toBe(true);
      expect(marked.rows[0].skipped).toBe(false);
      const queued = items(marked, [HELD_SAME_TITLE]);
      expect(queued).toHaveLength(1);
      expect(queued[0].collection!.entries).toEqual([
        { title: 'Wave', first: 2, last: 3 },
        { title: 'Corcovado', first: 4, last: 6 },
      ]);
    });

    it('the title of an earlier row: the marked songs are in, but "Same as" holds them back until the title changes (ruled 2026-12-22)', () => {
      const state = twoRead('c'.repeat(64));
      expect(state.rows[1].skipped).toBe(true);
      const marked = mark(state, SONGS, [], 'row-1');
      expect(marked.rows[1].skipped).toBe(false);
      expect(items(marked).map((i) => i.rowId)).toEqual(['row-0']);
      const retitled = reviewReducer(marked, { type: 'EDIT', id: 'row-1', field: 'title', value: 'Second Book' });
      expect(items(retitled).map((i) => i.rowId)).toEqual(['row-0', 'row-1']);
    });

    it('a row the person left out stays out', () => {
      const byHand = reviewReducer(readRow(), { type: 'SKIP', id: 'row-0' });
      const marked = mark(byHand);
      expect(marked.rows[0].collection?.marked).toBe(true);
      expect(marked.rows[0].skipped).toBe(true);
    });

    it('a row the person left out while it was still reading stays out, though its title turns out to clash', () => {
      const early = reviewReducer(start(), { type: 'SKIP', id: 'row-0' });
      const state = read(early, { held: [HELD_SAME_TITLE] });
      expect(state.rows[0].skipped).toBe(true);
      expect(rowNotes(state, [HELD_SAME_TITLE], EMPTY).get('row-0')).toEqual([{ kind: 'alreadyHeld' }]);
      const marked = mark(state, SONGS, [HELD_SAME_TITLE]);
      expect(marked.rows[0].collection?.marked).toBe(true);
      expect(marked.rows[0].skipped).toBe(true);
      expect(items(marked, [HELD_SAME_TITLE])).toEqual([]);
    });

    it('a title-clash row the person included and then left out stays out', () => {
      const state = read(start(), { held: [HELD_SAME_TITLE] });
      const included = reviewReducer(state, { type: 'INCLUDE', id: 'row-0' });
      const byHand = reviewReducer(included, { type: 'SKIP', id: 'row-0' });
      expect(mark(byHand, SONGS, [HELD_SAME_TITLE]).rows[0].skipped).toBe(true);
    });

    it('a marked row the person leaves out stays out when its songs are marked again', () => {
      const marked = mark(read(start(), { held: [HELD_SAME_TITLE] }), SONGS, [HELD_SAME_TITLE]);
      const byHand = reviewReducer(marked, { type: 'SKIP', id: 'row-0' });
      expect(mark(byHand, [{ title: 'Wave', first: 2, last: 6 }], [HELD_SAME_TITLE]).rows[0].skipped).toBe(true);
    });

    it('each marked song is still checked on its own title', () => {
      const state = read(start(), { held: [HELD_SAME_TITLE] });
      const marked = mark(state, [{ title: '', first: 2, last: 3 }, { title: 'Corcovado', first: 4, last: 6 }], [HELD_SAME_TITLE]);
      expect(marked.rows[0].skipped).toBe(false);
      expect(entryNotes(marked.rows[0]).get('e0')).toEqual([{ kind: 'noTitle' }]);
      expect(items(marked, [HELD_SAME_TITLE])).toEqual([]);
    });

    it('turned back into one chart, the row is left out again; turned back into its songs, it is included again', () => {
      const marked = mark(read(start(), { held: [HELD_SAME_TITLE] }), SONGS, [HELD_SAME_TITLE]);
      const asOne = reviewReducer(marked, { type: 'AS_ONE', id: 'row-0', asOne: true });
      expect(asOne.rows[0].skipped).toBe(true);
      // Nothing held up: the other files of the batch still import.
      expect(reviewSummary(asOne, rowNotes(asOne, [HELD_SAME_TITLE], EMPTY)).blocked).toBe(0);
      const songsAgain = reviewReducer(asOne, { type: 'AS_ONE', id: 'row-0', asOne: false });
      expect(songsAgain.rows[0].skipped).toBe(false);
      expect(items(songsAgain, [HELD_SAME_TITLE])).toHaveLength(1);
    });

    it('turned back into one chart and included by hand, the row stays as the person set it', () => {
      const marked = mark(read(start(), { held: [HELD_SAME_TITLE] }), SONGS, [HELD_SAME_TITLE]);
      const asOne = reviewReducer(marked, { type: 'AS_ONE', id: 'row-0', asOne: true });
      const byHand = reviewReducer(asOne, { type: 'INCLUDE', id: 'row-0' });
      expect(byHand.rows[0].skipped).toBe(false);
      const out = reviewReducer(reviewReducer(byHand, { type: 'AS_ONE', id: 'row-0', asOne: false }), { type: 'SKIP', id: 'row-0' });
      expect(reviewReducer(out, { type: 'AS_ONE', id: 'row-0', asOne: true }).rows[0].skipped).toBe(true);
      expect(reviewReducer(out, { type: 'AS_ONE', id: 'row-0', asOne: true }).rows[0].outForTitle).toBe(false);
    });

    it('one chart or its songs changes nothing of a row never left out for its title', () => {
      const asOne = reviewReducer(mark(readRow()), { type: 'AS_ONE', id: 'row-0', asOne: true });
      expect(asOne.rows[0].skipped).toBe(false);
      const out = reviewReducer(asOne, { type: 'SKIP', id: 'row-0' });
      expect(reviewReducer(out, { type: 'AS_ONE', id: 'row-0', asOne: false }).rows[0].skipped).toBe(true);
    });

    it('unmarked, the row is left out again', () => {
      const state = read(start(), { held: [HELD_SAME_TITLE] });
      const unmarked = mark(mark(state, SONGS, [HELD_SAME_TITLE]), [], [HELD_SAME_TITLE]);
      expect(unmarked.rows[0].collection).toBeNull();
      expect(unmarked.rows[0].skipped).toBe(true);
      expect(items(unmarked, [HELD_SAME_TITLE])).toEqual([]);
      // And marked once more, it is included once more.
      expect(mark(unmarked, SONGS, [HELD_SAME_TITLE]).rows[0].skipped).toBe(false);
    });

    it('unmarked, a row the person included by hand stays included', () => {
      const state = read(start(), { held: [HELD_SAME_TITLE] });
      const included = reviewReducer(state, { type: 'INCLUDE', id: 'row-0' });
      const unmarked = mark(mark(included, SONGS, [HELD_SAME_TITLE]), [], [HELD_SAME_TITLE]);
      expect(unmarked.rows[0].skipped).toBe(false);
    });

    it('unmarked, a row that was never left out stays included', () => {
      expect(mark(mark(readRow()), []).rows[0].skipped).toBe(false);
    });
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

describe('MARK_SONGS with a song the catalog already has', () => {
  const WITH_LEFT_OUT = [
    { title: 'Lush Life - Db Chords', first: 1, last: 2, leftOut: true as const },
    { title: 'Wave', first: 3, last: 4 },
    { title: 'Corcovado', first: 5, last: 6 },
  ];
  const marked = () => mark(readRow(), WITH_LEFT_OUT);

  it('arrives left out, flagged, with its pages', () => {
    expect(marked().rows[0].collection!.entries).toEqual([
      { key: 'e0', title: 'Lush Life - Db Chords', first: '1', last: '2', pageKey: '', included: false, inCatalog: true },
      { key: 'e1', title: 'Wave', first: '3', last: '4', pageKey: '', included: true },
      { key: 'e2', title: 'Corcovado', first: '5', last: '6', pageKey: '', included: true },
    ]);
  });

  it('cannot be included or edited in the list', () => {
    const state = marked();
    expect(reviewReducer(state, { type: 'ENTRY_INCLUDE', id: 'row-0', entryKey: 'e0' })).toBe(state);
    expect(reviewReducer(state, { type: 'ENTRY_EDIT', id: 'row-0', entryKey: 'e0', field: 'title', value: 'Other' })).toBe(state);
  });

  it('is not imported: Import writes only the kept songs, with their own pages', () => {
    const state = marked();
    const items = importItemsOf(state, rowNotes(state, [], EMPTY));
    expect(items[0].collection!.entries).toEqual([
      { title: 'Wave', first: 3, last: 4 },
      { title: 'Corcovado', first: 5, last: 6 },
    ]);
    expect(reviewSummary(state, rowNotes(state, [], EMPTY)).canImport).toBe(true);
  });

  it('takes no note of its own and gives none to a kept song', () => {
    expect(entryNotes(marked().rows[0]).size).toBe(0);
  });

  it('goes back to the editor as a seed, so it still bounds the song before it', () => {
    expect(markSeeds(marked().rows[0])).toEqual([
      { entryId: 'e0', title: 'Lush Life - Db Chords', first: 1, last: 2 },
      { entryId: 'e1', title: 'Wave', first: 3, last: 4 },
      { entryId: 'e2', title: 'Corcovado', first: 5, last: 6 },
    ]);
  });

  it('marked again without the flag, is an ordinary song', () => {
    const again = mark(marked(), SONGS);
    expect(again.rows[0].collection!.entries.every((e) => e.included && e.inCatalog === undefined)).toBe(true);
  });
});
