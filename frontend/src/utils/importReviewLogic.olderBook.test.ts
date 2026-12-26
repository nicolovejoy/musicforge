// The import list and a held PDF with many songs: a PDF row (imported as its songs or as one chart: ruled 2026-12-22)
// under the title of a held one, with other bytes, is left out and blocked until the older one is removed or the row is
// retitled; one that only looks like a held one (a copy mark on the title, or most of its songs) asks, and "Keep both"
// lets it in; a second file of one title in the batch is the same as the first.
import { describe, expect, it } from 'vitest';
import {
  combineGuesses,
  importItemsOf,
  initialReview,
  isBlockingNote,
  linesFateOfRow,
  noteLine,
  olderBookOf,
  reviewReducer,
  reviewSummary,
  rowNotes,
  type CatalogTitleIndex,
  type ReviewAction,
  type ReviewState,
} from './importReviewLogic';
import type { OutlineNode } from './pdfOutlineLogic';
import type { HeldBook } from './removeBookLogic';

const EMPTY: CatalogTitleIndex = new Map();
const NEW_SHA = 'b'.repeat(64);
const OLD_SHA = 'a'.repeat(64);
/** The older Gig Book the person holds. */
const OLDER: HeldBook = { id: 'old', title: 'Gig Book', sha256: OLD_SHA, songCount: 246, lineCount: 3 };
const BOOKS = [OLDER];

function pdf(name: string): File {
  return new File(['%PDF'], name, { type: 'application/pdf' });
}

const OUTLINE: OutlineNode[] = [
  { title: 'All of Me - C', page: 2, children: [] },
  { title: 'Blue Bossa', page: 4, children: [] },
];
const SONGS = [
  { title: 'Wave', first: 2, last: 3 },
  { title: 'Corcovado', first: 4, last: 6 },
];

/** A 6-page PDF: page 1 reads "Wave", the file's own title is "Gig Book". No bookmarks unless `outline` is given. */
function read(state: ReviewState, extra: Partial<Extract<ReviewAction, { type: 'READ' }>> = {}): ReviewState {
  return reviewReducer(state, {
    type: 'READ', id: 'row-0', pages: 6, hasText: true,
    guess: { title: { value: 'Wave', source: 'pageCredit' } },
    sha256: NEW_SHA, held: [], outline: null,
    fileTitle: { value: 'Gig Book', source: 'fileName' },
    books: BOOKS,
    ...extra,
  });
}
const start = () => initialReview([pdf('Gig Book.pdf')], 'C');
const mark = (state: ReviewState, songs = SONGS, books: readonly HeldBook[] = BOOKS) =>
  reviewReducer(state, { type: 'MARK_SONGS', id: 'row-0', songs, held: [], books });
const row = (state: ReviewState) => state.rows[0];
const notesOf = (state: ReviewState, books: readonly HeldBook[] = BOOKS) =>
  rowNotes(state, [], EMPTY, [], books).get('row-0') ?? [];

describe('a bookmarked PDF read under the title of a held PDF with many songs', () => {
  it('arrives left out, with the note, and nothing is imported', () => {
    const state = read(start(), { outline: OUTLINE });
    expect(row(state)).toMatchObject({ skipped: true, outForBook: true, outForTitle: false });
    const notes = rowNotes(state, [], EMPTY, [], BOOKS);
    expect(notes.get('row-0')).toEqual([{ kind: 'olderBookHeld', book: OLDER }]);
    expect(noteLine(notes.get('row-0')![0])).toBe('You have an older Gig Book with 246 songs. Remove it to import this one.');
    expect(isBlockingNote(notes.get('row-0')![0])).toBe(true);
    expect(reviewSummary(state, notes).canImport).toBe(false);
    expect(importItemsOf(state, notes)).toEqual([]);
  });

  it('blocks the import when it is included all the same', () => {
    const state = reviewReducer(read(start(), { outline: OUTLINE }), { type: 'INCLUDE', id: 'row-0' });
    const notes = rowNotes(state, [], EMPTY, [], BOOKS);
    expect(reviewSummary(state, notes)).toMatchObject({ included: 1, blocked: 1, canImport: false });
    expect(importItemsOf(state, notes)).toEqual([]);
  });

  it('is not a clash with the same bytes, another title, or no held PDF', () => {
    expect(row(read(start(), { outline: OUTLINE, books: [{ ...OLDER, title: 'Other Book' }] })).skipped).toBe(false);
    expect(row(read(start(), { outline: OUTLINE, books: [] })).skipped).toBe(false);
    expect(row(read(start(), { outline: OUTLINE })).skipped).toBe(true);
    // The same bytes: the list's own same-bytes rule, through the held charts, is what speaks; no older-PDF note.
    const same = read(start(), { outline: OUTLINE, sha256: OLD_SHA });
    expect(olderBookOf(row(same), BOOKS)).toBeUndefined();
    expect(row(same)).toMatchObject({ skipped: false, outForBook: false });
  });

  it('a row the person left out while it was reading is out by hand', () => {
    const state = read(reviewReducer(start(), { type: 'SKIP', id: 'row-0' }), { outline: OUTLINE });
    expect(row(state)).toMatchObject({ skipped: true, outForBook: false });
  });

  it('the note clears when the row is given another title, and the row can then be included and imported', () => {
    let state = read(start(), { outline: OUTLINE });
    state = reviewReducer(state, { type: 'EDIT', id: 'row-0', field: 'title', value: 'Gig Book 2026' });
    expect(notesOf(state)).toEqual([]);
    expect(row(state).skipped).toBe(true);
    state = reviewReducer(state, { type: 'INCLUDE', id: 'row-0' });
    expect(row(state)).toMatchObject({ skipped: false, outForBook: false });
    expect(importItemsOf(state, rowNotes(state, [], EMPTY, [], BOOKS))).toHaveLength(1);
  });

  it('the note clears once the older PDF is gone from the held ones', () => {
    const state = read(start(), { outline: OUTLINE });
    expect(notesOf(state, [])).toEqual([]);
  });

  it('as one chart it is still held back for the older PDF, with the note; Leave out and Include end it', () => {
    let state = read(start(), { outline: OUTLINE });
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: true, books: BOOKS });
    expect(row(state)).toMatchObject({ skipped: true, outForBook: true });
    expect(notesOf(state).map((n) => n.kind)).toEqual(['olderBookHeld']);
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: false, books: BOOKS });
    expect(row(state)).toMatchObject({ skipped: true, outForBook: true });
    expect(notesOf(state).map((n) => n.kind)).toEqual(['olderBookHeld']);
  });

  it('a plain one-chart row of the title is held back too, and never imported while the older PDF is held', () => {
    const state = read(start(), { guess: { title: { value: 'Gig Book', source: 'properties' } } });
    expect(row(state).collection).toBeNull();
    expect(row(state)).toMatchObject({ skipped: true, outForBook: true });
    const notes = rowNotes(state, [], EMPTY, [], BOOKS);
    expect(notes.get('row-0')!.map((n) => n.kind)).toEqual(['olderBookHeld']);
    const included = reviewReducer(state, { type: 'INCLUDE', id: 'row-0' });
    expect(importItemsOf(included, rowNotes(included, [], EMPTY, [], BOOKS))).toEqual([]);
  });

  it('a row imported as one chart is told the title is held and given both ways out; as its songs it is told to remove', () => {
    const asSongs = read(start(), { outline: OUTLINE });
    const asOne = reviewReducer(asSongs, { type: 'AS_ONE', id: 'row-0', asOne: true, books: BOOKS });
    expect(noteLine(notesOf(asSongs)[0])).toBe('You have an older Gig Book with 246 songs. Remove it to import this one.');
    expect(noteLine(notesOf(asOne)[0])).toBe(
      'You have a PDF called Gig Book with 246 songs. Give this one another title, or remove that PDF first.',
    );
    const plain = read(start(), { guess: { title: { value: 'Gig Book', source: 'properties' } } });
    expect(noteLine(notesOf(plain)[0])).toBe(
      'You have a PDF called Gig Book with 246 songs. Give this one another title, or remove that PDF first.',
    );
    // Still the same hold, whichever sentence: the note kind and the book do not change.
    expect(notesOf(asOne)).toEqual([expect.objectContaining({ kind: 'olderBookHeld', book: OLDER })]);
  });

  it('a row left out by hand stays out through "Import as one chart"', () => {
    let state = read(start(), { outline: OUTLINE, books: [] });
    state = reviewReducer(state, { type: 'SKIP', id: 'row-0' });
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: true, books: BOOKS });
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: false, books: BOOKS });
    expect(row(state)).toMatchObject({ skipped: true, outForBook: false });
  });
});

describe('a row not read yet', () => {
  it('is held back by nothing: its title is only its file name\'s guess', () => {
    const state = start();
    expect(row(state)).toMatchObject({ read: 'pending', skipped: false });
    expect(notesOf(state)).toEqual([]);
    expect(olderBookOf(row(state), BOOKS)).toBeUndefined();
  });
});

describe('what the setlist lines on a removed older PDF become', () => {
  it('they follow a row imported as its songs, and show as missing for one imported as one chart', () => {
    const state = read(start(), { outline: OUTLINE });
    expect(linesFateOfRow(row(state))).toBe('kept');
    expect(linesFateOfRow(row(reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: true, books: BOOKS })))).toBe('keptMissing');
    expect(linesFateOfRow(row(read(start())))).toBe('keptMissing');
  });
});

describe('a PDF with no bookmarks whose songs are marked', () => {
  it('before its songs are marked it is one chart: included, no note', () => {
    const state = read(start());
    expect(row(state)).toMatchObject({ skipped: false, outForBook: false });
    expect(notesOf(state)).toEqual([]);
  });

  it('marking its songs titles it by the file and leaves it out for the older PDF', () => {
    const state = mark(read(start()));
    expect(row(state).draft.title).toBe('Gig Book');
    expect(row(state)).toMatchObject({ skipped: true, outForBook: true });
    expect(notesOf(state).map((n) => n.kind)).toEqual(['olderBookHeld']);
  });

  it('taking the songs away leaves it one chart, still out for the older PDF while its title is held', () => {
    const state = mark(mark(read(start())), []);
    expect(row(state)).toMatchObject({ collection: null, skipped: true, outForBook: true });
    expect(row(mark(mark(read(start())), [], []))).toMatchObject({ collection: null, skipped: false, outForBook: false });
  });

  it('marking again keeps it out while the older PDF is held, and lets it in once that is gone', () => {
    const marked = mark(read(start()));
    expect(row(mark(marked))).toMatchObject({ skipped: true, outForBook: true });
    expect(row(mark(marked, SONGS, []))).toMatchObject({ skipped: false, outForBook: false });
  });

  it('Leave out and Include end "out for the older PDF"', () => {
    const marked = mark(read(start()));
    expect(row(reviewReducer(marked, { type: 'INCLUDE', id: 'row-0' }))).toMatchObject({ skipped: false, outForBook: false });
    const included = reviewReducer(marked, { type: 'INCLUDE', id: 'row-0' });
    expect(row(reviewReducer(included, { type: 'SKIP', id: 'row-0' }))).toMatchObject({ skipped: true, outForBook: false });
  });

  it('a row out for a chart title and then for the older PDF stays out when its songs are taken away', () => {
    const heldWave = { id: 'drv:w', title: 'Wave', format: 'pdf-upload' as const, sha256: 'f'.repeat(64) };
    let state = read(start(), { held: [heldWave] });
    expect(row(state)).toMatchObject({ skipped: true, outForTitle: true });
    state = reviewReducer(state, { type: 'MARK_SONGS', id: 'row-0', songs: SONGS, held: [heldWave], books: BOOKS });
    expect(row(state)).toMatchObject({ skipped: true, outForTitle: true, outForBook: true });
    state = reviewReducer(state, { type: 'MARK_SONGS', id: 'row-0', songs: [], held: [heldWave], books: BOOKS });
    expect(row(state)).toMatchObject({ skipped: true, outForBook: false });
  });
});

describe('a PDF that looks like a held PDF with many songs', () => {
  const NEAR_TITLE = { fileTitle: { value: 'Gig Book (1)', source: 'fileName' as const } };
  const TEN = ['Jolene', 'Crazy', 'Wagon Wheel', 'Wave', 'Corcovado', 'Blue Bossa', 'All of Me', 'Misty', 'Girl from Ipanema', 'Autumn Leaves'];
  const BIG: HeldBook = {
    id: 'big', title: 'Real Book', sha256: OLD_SHA, songCount: 10, lineCount: 0,
    songTitleKeys: TEN.map((t) => t.toLowerCase()),
  };
  const songsOf = (titles: string[]) => titles.map((title, i) => ({ title, first: i + 2, last: i + 2 }));
  const kinds = (state: ReviewState, books: readonly HeldBook[]) => notesOf(state, books).map((n) => n.kind);

  it('a copy mark on the title leaves it out with the "looks like" note, blocking, and nothing is imported', () => {
    const state = read(start(), { outline: OUTLINE, ...NEAR_TITLE });
    expect(row(state)).toMatchObject({ skipped: true, outForBook: true, keepBoth: false });
    const notes = rowNotes(state, [], EMPTY, [], BOOKS);
    expect(notes.get('row-0')).toEqual([{ kind: 'looksLikeBook', book: OLDER }]);
    expect(noteLine(notes.get('row-0')![0])).toBe(
      'This looks like Gig Book, which you already have with 246 songs. Remove the older one to import this one.',
    );
    expect(isBlockingNote(notes.get('row-0')![0])).toBe(true);
    expect(reviewSummary(state, notes).canImport).toBe(false);
    expect(importItemsOf(state, notes)).toEqual([]);
  });

  it('it holds back a one-chart row of a near title too', () => {
    const state = read(start(), { guess: { title: { value: 'Gig Book copy', source: 'properties' } } });
    expect(row(state).collection).toBeNull();
    expect(row(state)).toMatchObject({ skipped: true, outForBook: true });
    expect(kinds(state, BOOKS)).toEqual(['looksLikeBook']);
  });

  it('most of the same songs, under another title, asks too', () => {
    const state = mark(read(start(), { fileTitle: { value: 'My Fakes', source: 'fileName' } }), songsOf(TEN.slice(0, 8)), [BIG]);
    expect(row(state)).toMatchObject({ skipped: true, outForBook: true });
    expect(kinds(state, [BIG])).toEqual(['looksLikeBook']);
    const fewer = mark(read(start(), { fileTitle: { value: 'My Fakes', source: 'fileName' } }), songsOf(TEN.slice(0, 7)), [BIG]);
    expect(row(fewer)).toMatchObject({ skipped: false, outForBook: false });
    expect(kinds(fewer, [BIG])).toEqual([]);
  });

  it('Keep both includes the row, clears the note, and it imports', () => {
    let state = read(start(), { outline: OUTLINE, ...NEAR_TITLE });
    state = reviewReducer(state, { type: 'KEEP_BOTH', id: 'row-0' });
    expect(row(state)).toMatchObject({ skipped: false, outForBook: false, keepBoth: true });
    const notes = rowNotes(state, [], EMPTY, [], BOOKS);
    expect(notes.get('row-0')).toEqual([]);
    expect(importItemsOf(state, notes)).toHaveLength(1);
  });

  it('Keep both does not free an exact title: the older PDF still has to go', () => {
    let state = read(start(), { outline: OUTLINE });
    state = reviewReducer(state, { type: 'KEEP_BOTH', id: 'row-0' });
    expect(kinds(state, BOOKS)).toEqual(['olderBookHeld']);
    expect(importItemsOf(state, rowNotes(state, [], EMPTY, [], BOOKS))).toEqual([]);
  });

  it('the note clears when the title is edited to an unlike one, or when the older PDF is gone', () => {
    let state = read(start(), { outline: OUTLINE, ...NEAR_TITLE });
    expect(kinds(state, [])).toEqual([]);
    state = reviewReducer(state, { type: 'EDIT', id: 'row-0', field: 'title', value: 'Gig Book 2026' });
    expect(kinds(state, BOOKS)).toEqual([]);
    state = reviewReducer(state, { type: 'INCLUDE', id: 'row-0' });
    expect(importItemsOf(state, rowNotes(state, [], EMPTY, [], BOOKS))).toHaveLength(1);
  });

  it('as one chart the songs no longer count; as its songs again an included row is left out again by them', () => {
    const fakes = { fileTitle: { value: 'My Fakes', source: 'fileName' as const } };
    let state = mark(read(start(), fakes), songsOf(TEN.slice(0, 8)), [BIG]);
    state = reviewReducer(state, { type: 'INCLUDE', id: 'row-0' });
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: true, books: [BIG] });
    expect(kinds(state, [BIG])).toEqual([]);
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: false, books: [BIG] });
    expect(row(state)).toMatchObject({ skipped: true, outForBook: true });
    expect(kinds(state, [BIG])).toEqual(['looksLikeBook']);
  });

  it('held only by its songs, a row turned into one chart is put back in; as its songs again it is held again', () => {
    const fakes = { fileTitle: { value: 'My Fakes', source: 'fileName' as const } };
    let state = mark(read(start(), fakes), songsOf(TEN.slice(0, 8)), [BIG]);
    expect(row(state)).toMatchObject({ skipped: true, outForBook: true });
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: true, books: [BIG] });
    expect(row(state)).toMatchObject({ skipped: false, outForBook: false });
    const notes = rowNotes(state, [], EMPTY, [], [BIG]);
    expect(notes.get('row-0')).toEqual([]);
    expect(importItemsOf(state, notes)).toHaveLength(1);
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: false, books: [BIG] });
    expect(row(state)).toMatchObject({ skipped: true, outForBook: true });
    expect(kinds(state, [BIG])).toEqual(['looksLikeBook']);
  });

  it('a row held by a near title stays held as one chart, and so does one held by an exact title', () => {
    for (const title of ['Gig Book (1)', 'Gig Book']) {
      let state = read(start(), { outline: OUTLINE, fileTitle: { value: title, source: 'fileName' as const } });
      expect(row(state)).toMatchObject({ skipped: true, outForBook: true });
      state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: true, books: BOOKS });
      expect(row(state)).toMatchObject({ skipped: true, outForBook: true });
      expect(importItemsOf(state, rowNotes(state, [], EMPTY, [], BOOKS))).toEqual([]);
    }
  });

  it('a row also out for its chart title stays out when its song hold ends as one chart, and is held again as songs', () => {
    const heldWave = { id: 'drv:w', title: 'Wave', format: 'pdf-upload' as const, sha256: 'f'.repeat(64) };
    const fakes = { fileTitle: { value: 'My Fakes', source: 'fileName' as const } };
    let state = read(start(), { ...fakes, held: [heldWave], books: [BIG] });
    expect(row(state)).toMatchObject({ skipped: true, outForTitle: true });
    state = reviewReducer(state, { type: 'MARK_SONGS', id: 'row-0', songs: songsOf(TEN.slice(0, 8)), held: [heldWave], books: [BIG] });
    expect(row(state)).toMatchObject({ skipped: true, outForTitle: true, outForBook: true });
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: true, books: [BIG] });
    expect(row(state)).toMatchObject({ skipped: true, outForTitle: true, outForBook: false });
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: false, books: [BIG] });
    expect(row(state)).toMatchObject({ skipped: true, outForBook: true });
  });

  it('a row whose Keep both was pressed stays in when its songs come back', () => {
    let state = mark(read(start(), { fileTitle: { value: 'My Fakes', source: 'fileName' } }), songsOf(TEN.slice(0, 8)), [BIG]);
    state = reviewReducer(state, { type: 'KEEP_BOTH', id: 'row-0' });
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: true, books: [BIG] });
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: false, books: [BIG] });
    expect(row(state)).toMatchObject({ skipped: false, keepBoth: true });
    expect(kinds(state, [BIG])).toEqual([]);
  });
});

describe('two files of one title in the batch', () => {
  const two = () => initialReview([pdf('Gig Book.pdf'), pdf('Gig Book (copy).pdf')], 'C');
  const readRow = (state: ReviewState, id: string, extra: Partial<Extract<ReviewAction, { type: 'READ' }>> = {}) =>
    reviewReducer(state, {
      type: 'READ', id, pages: 6, hasText: true,
      guess: { title: { value: 'Wave', source: 'pageCredit' } },
      sha256: id === 'row-0' ? NEW_SHA : 'c'.repeat(64), held: [], outline: OUTLINE,
      fileTitle: { value: 'Gig Book', source: 'fileName' }, books: [], ...extra,
    });
  const notesFor = (state: ReviewState, id: string) => rowNotes(state, [], EMPTY, [], []).get(id) ?? [];
  const both = () => readRow(readRow(two(), 'row-0'), 'row-1');

  it('the second shows "Same as {file}" and is left out; the first is untouched', () => {
    const state = both();
    expect(state.rows[0]).toMatchObject({ skipped: false });
    expect(state.rows[1]).toMatchObject({ skipped: true });
    expect(notesFor(state, 'row-0')).toEqual([]);
    expect(notesFor(state, 'row-1')).toEqual([{ kind: 'sameAsRow', fileName: 'Gig Book.pdf' }]);
    expect(noteLine(notesFor(state, 'row-1')[0])).toContain('Gig Book.pdf');
    const notes = rowNotes(state, [], EMPTY, [], []);
    expect(importItemsOf(state, notes).map((i) => i.rowId)).toEqual(['row-0']);
  });

  it('leaving out the first frees the second', () => {
    const state = reviewReducer(
      reviewReducer(both(), { type: 'SKIP', id: 'row-0' }),
      { type: 'INCLUDE', id: 'row-1' },
    );
    expect(notesFor(state, 'row-1')).toEqual([]);
    expect(importItemsOf(state, rowNotes(state, [], EMPTY, [], [])).map((i) => i.rowId)).toEqual(['row-1']);
  });

  it('editing the second title clears the note', () => {
    const state = reviewReducer(both(), { type: 'EDIT', id: 'row-1', field: 'title', value: 'Gig Book Two' });
    expect(notesFor(state, 'row-1')).toEqual([]);
  });

  it('the second is out for the earlier file alone, not for its own title: the flag a toggle or marking would clear stays off', () => {
    const state = both();
    expect(state.rows[1]).toMatchObject({ skipped: true, outForTitle: false, outForBook: false });
  });

  it('"Import as one chart" on and off, and marking its songs, leave the second out with "Same as" showing', () => {
    let state = both();
    const stillOut = () => {
      expect(state.rows[1].skipped).toBe(true);
      expect(notesFor(state, 'row-1')).toEqual([{ kind: 'sameAsRow', fileName: 'Gig Book.pdf' }]);
      expect(importItemsOf(state, rowNotes(state, [], EMPTY, [], [])).map((i) => i.rowId)).toEqual(['row-0']);
    };
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-1', asOne: true, books: [] });
    stillOut();
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-1', asOne: false, books: [] });
    stillOut();
    state = reviewReducer(state, { type: 'MARK_SONGS', id: 'row-1', songs: SONGS, held: [], books: [] });
    stillOut();
    state = reviewReducer(state, { type: 'MARK_SONGS', id: 'row-1', songs: [], held: [], books: [] });
    expect(state.rows[1].skipped).toBe(true);
  });

  it('a one-chart row out for a held chart of its title is still put in by marking its songs (the chart rule goes)', () => {
    const heldGig = { id: 'drv:g', title: 'Gig Book', format: 'pdf-upload' as const, sha256: 'f'.repeat(64) };
    let state = readRow(two(), 'row-0', { outline: null, guess: { title: { value: 'Gig Book', source: 'properties' } }, held: [heldGig] });
    expect(state.rows[0]).toMatchObject({ skipped: true, outForTitle: true });
    state = reviewReducer(state, { type: 'MARK_SONGS', id: 'row-0', songs: SONGS, held: [heldGig], books: [] });
    expect(state.rows[0]).toMatchObject({ skipped: false, outForTitle: true });
  });

  it('a one-chart file of the title, with a different key, still clashes with a PDF with many songs', () => {
    const state = readRow(readRow(two(), 'row-0'), 'row-1', {
      outline: null, guess: { title: { value: 'Gig Book', source: 'properties' } },
    });
    expect(notesFor(state, 'row-1').map((n) => n.kind)).toEqual(['sameAsRow']);
    expect(state.rows[1].skipped).toBe(true);
  });
});

describe('"Remove the older one" on one row frees every row that only that PDF held', () => {
  const NEAR_SHA = 'c'.repeat(64);
  const rows = () => initialReview([pdf('Gig Book.pdf'), pdf('Gig Book (1).pdf')], 'C');
  const readRow = (state: ReviewState, id: string, title: string, sha: string, books: readonly HeldBook[] = BOOKS) =>
    reviewReducer(state, {
      type: 'READ', id, pages: 6, hasText: true, guess: {}, sha256: sha, held: [], outline: OUTLINE,
      fileTitle: { value: title, source: 'fileName' }, books,
    });
  const held = () => readRow(readRow(rows(), 'row-0', 'Gig Book', NEW_SHA), 'row-1', 'Gig Book (1)', NEAR_SHA);
  const notesFor = (state: ReviewState, id: string, books: readonly HeldBook[]) =>
    rowNotes(state, [], EMPTY, [], books).get(id) ?? [];

  it('both rows arrive left out, held by the one PDF', () => {
    const state = held();
    expect(state.rows.map((r) => [r.skipped, r.outForBook])).toEqual([[true, true], [true, true]]);
    expect(notesFor(state, 'row-0', BOOKS).map((n) => n.kind)).toEqual(['olderBookHeld']);
    expect(notesFor(state, 'row-1', BOOKS).map((n) => n.kind)).toEqual(['looksLikeBook']);
  });

  it('the pressed row and the other are both in, and both import', () => {
    const state = reviewReducer(held(), { type: 'BOOK_REMOVED', id: 'row-0', books: [] });
    expect(state.rows.map((r) => [r.skipped, r.outForBook])).toEqual([[false, false], [false, false]]);
    expect(importItemsOf(state, rowNotes(state, [], EMPTY, [], [])).map((i) => i.rowId)).toEqual(['row-0', 'row-1']);
  });

  it('a row still held by another PDF stays out; a row left out by hand stays out', () => {
    const other: HeldBook = { id: 'other', title: 'Gig Book (1)', sha256: 'd'.repeat(64), songCount: 9, lineCount: 0 };
    const withOther = reviewReducer(held(), { type: 'BOOK_REMOVED', id: 'row-0', books: [other] });
    expect(withOther.rows.map((r) => r.skipped)).toEqual([false, true]);
    expect(withOther.rows[1].outForBook).toBe(true);
    const byHand = reviewReducer(reviewReducer(held(), { type: 'INCLUDE', id: 'row-1' }), { type: 'SKIP', id: 'row-1' });
    const freed = reviewReducer(byHand, { type: 'BOOK_REMOVED', id: 'row-0', books: [] });
    expect(freed.rows.map((r) => r.skipped)).toEqual([false, true]);
  });

  it('two rows of one exact title: the pressed one is in and the other is out for "Same as" it', () => {
    let state = readRow(readRow(rows(), 'row-0', 'Gig Book', NEW_SHA), 'row-1', 'Gig Book', NEAR_SHA);
    state = reviewReducer(state, { type: 'BOOK_REMOVED', id: 'row-0', books: [] });
    expect(state.rows.map((r) => r.skipped)).toEqual([false, true]);
    expect(notesFor(state, 'row-1', []).map((n) => n.kind)).toEqual(['sameAsRow']);
    expect(importItemsOf(state, rowNotes(state, [], EMPTY, [], [])).map((i) => i.rowId)).toEqual(['row-0']);
  });
});

// A file whose name ends in a copy mark the title guess leaves out ("Gig Book (1).pdf" is titled "Gig Book") is a near
// copy of the held Gig Book, not a newer file of it: it asks, and "Keep both anyway" puts the mark back on its title.
describe('a file name that ends in a copy mark, against a held PDF of the title without it', () => {
  /** The row as the import list reads the file: its title is what the file name alone gives (no properties' Title). */
  const readFile = (fileName: string, extra: Partial<Extract<ReviewAction, { type: 'READ' }>> = {}): ReviewState => {
    const title = combineGuesses({ fileName, info: {}, page: null, catalog: new Map() }).title!;
    return read(initialReview([pdf(fileName)], 'C'), { outline: OUTLINE, guess: { title }, fileTitle: title, ...extra });
  };
  const kinds = (state: ReviewState, books: readonly HeldBook[] = BOOKS) => notesOf(state, books).map((n) => n.kind);
  const keepBoth = (state: ReviewState, books: readonly HeldBook[] = BOOKS) =>
    reviewReducer(state, { type: 'KEEP_BOTH', id: 'row-0', books });

  it.each(['Gig Book (1).pdf', 'Gig Book (2).pdf', 'Gig Book copy.pdf', 'Gig Book - Copy.pdf', 'Gig Book - Copy (2).pdf'])(
    '%s reaches the near-copy question',
    (fileName) => {
      const state = readFile(fileName);
      expect(row(state)).toMatchObject({ skipped: true, outForBook: true });
      const notes = notesOf(state);
      expect(notes).toEqual([{ kind: 'looksLikeBook', book: OLDER }]);
      expect(noteLine(notes[0])).toBe(
        'This looks like Gig Book, which you already have with 246 songs. Remove the older one to import this one.',
      );
    },
  );

  it('a file truly titled Gig Book is still held back by the exact-title rule', () => {
    expect(kinds(readFile('Gig Book.pdf'))).toEqual(['olderBookHeld']);
  });

  it.each(['Gig Book (2019).pdf', 'Gig Book (Vol 2).pdf'])(
    '%s carries no copy mark: titled Gig Book as before, so the exact-title rule holds it back',
    (fileName) => {
      const state = readFile(fileName);
      expect(row(state).draft.title).toBe('Gig Book');
      expect(kinds(state)).toEqual(['olderBookHeld']);
      expect(kinds(keepBoth(state))).toEqual(['olderBookHeld']);
    },
  );

  it('the row keeps the title without the mark while the question stands', () => {
    expect(row(readFile('Gig Book (1).pdf')).draft.title).toBe('Gig Book');
  });

  it.each([
    ['Gig Book (1).pdf', 'Gig Book (1)'],
    ['Gig Book (2).pdf', 'Gig Book (2)'],
    ['Gig Book - Copy.pdf', 'Gig Book - Copy'],
    ['Gig Book - Copy (2).pdf', 'Gig Book - Copy (2)'],
    ['Gig Book copy.pdf', 'Gig Book copy'],
  ])('Keep both on %s titles the kept file "%s", and it imports', (fileName, title) => {
    const state = keepBoth(readFile(fileName));
    expect(row(state)).toMatchObject({ skipped: false, outForBook: false, keepBoth: true });
    expect(row(state).draft.title).toBe(title);
    const notes = rowNotes(state, [], EMPTY, [], BOOKS);
    expect(notes.get('row-0')).toEqual([]);
    expect(importItemsOf(state, notes).map((i) => i.title)).toEqual([title]);
  });

  it('the title Keep both gave stays when the songs are marked afterwards', () => {
    const state = mark(keepBoth(readFile('Gig Book (1).pdf')));
    expect(row(state).draft.title).toBe('Gig Book (1)');
    expect(kinds(state)).toEqual([]);
  });

  it('Keep both adds no mark when no held PDF has the title without it', () => {
    const other: HeldBook = { ...OLDER, title: 'Gig Book copy' };
    const state = readFile('Gig Book (1).pdf', { books: [other] });
    expect(kinds(state, [other])).toEqual(['looksLikeBook']);
    expect(row(keepBoth(state, [other])).draft.title).toBe('Gig Book');
  });

  it('a one-chart row asks too', () => {
    const state = readFile('Gig Book (1).pdf', { outline: null });
    expect(row(state).collection).toBeNull();
    expect(kinds(state)).toEqual(['looksLikeBook']);
    expect(row(keepBoth(state)).draft.title).toBe('Gig Book (1)');
  });

  it("the properties' Title decides: a file whose own Title is Gig Book is a newer Gig Book, whatever its name", () => {
    const title = { value: 'Gig Book', source: 'properties' as const };
    expect(kinds(readFile('Gig Book (1).pdf', { guess: { title }, fileTitle: title }))).toEqual(['olderBookHeld']);
  });

  it('a title typed to Gig Book is exact, and one typed to something else is free', () => {
    let state = readFile('Gig Book (1).pdf');
    state = reviewReducer(state, { type: 'EDIT', id: 'row-0', field: 'title', value: 'Gig Book' });
    expect(kinds(state)).toEqual(['olderBookHeld']);
    state = reviewReducer(state, { type: 'EDIT', id: 'row-0', field: 'title', value: 'Tuesday Book' });
    expect(kinds(state)).toEqual([]);
  });

  it('"Remove the older one" leaves the title without the mark', () => {
    const state = reviewReducer(readFile('Gig Book (1).pdf'), { type: 'BOOK_REMOVED', id: 'row-0', books: [] });
    expect(row(state)).toMatchObject({ skipped: false, outForBook: false });
    expect(row(state).draft.title).toBe('Gig Book');
    expect(kinds(state, [])).toEqual([]);
  });

  it('the same bytes are no near copy', () => {
    expect(kinds(readFile('Gig Book (1).pdf', { sha256: OLD_SHA }))).toEqual([]);
  });
});
