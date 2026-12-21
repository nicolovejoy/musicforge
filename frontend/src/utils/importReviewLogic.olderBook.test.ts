// The import list and a held PDF with many songs: a file that would be imported as its songs under the title of a held
// one, with other bytes, is left out and blocked until the older one is removed or the row is retitled.
import { describe, expect, it } from 'vitest';
import {
  importItemsOf,
  initialReview,
  isBlockingNote,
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

  it('as one chart it is a chart: back in, no note; as its songs again it is left out again', () => {
    let state = read(start(), { outline: OUTLINE });
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: true, books: BOOKS });
    expect(row(state)).toMatchObject({ skipped: false, outForBook: false });
    expect(notesOf(state)).toEqual([]);
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: false, books: BOOKS });
    expect(row(state)).toMatchObject({ skipped: true, outForBook: true });
    expect(notesOf(state).map((n) => n.kind)).toEqual(['olderBookHeld']);
  });

  it('a row left out by hand stays out through "Import as one chart"', () => {
    let state = read(start(), { outline: OUTLINE, books: [] });
    state = reviewReducer(state, { type: 'SKIP', id: 'row-0' });
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: true, books: BOOKS });
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: false, books: BOOKS });
    expect(row(state)).toMatchObject({ skipped: true, outForBook: false });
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

  it('taking the songs away puts it back in as one chart', () => {
    const state = mark(mark(read(start())), []);
    expect(row(state)).toMatchObject({ collection: null, skipped: false, outForBook: false });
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
