import { describe, expect, it } from 'vitest';
import type { SongSummary } from '@/types/catalog';
import type { TitleClashCandidate } from '@/storage/chartStore';
import copy from '@/content/manySongsPdf.json';
import { entryNotes, heldChartsOfShelf, importItemsOf, initialReview, isBlockingNote, noteLine, reviewReducer, reviewSummary, rowNotes, type CatalogTitleIndex, type ReviewAction, type ReviewState } from './importReviewLogic';
import type { OutlineNode } from './pdfOutlineLogic';
import type { ImportGuess } from './importGuessLogic';

const EMPTY: CatalogTitleIndex = new Map();
const SHA = 'a'.repeat(64);

function pdf(name: string): File {
  return new File(['%PDF'], name, { type: 'application/pdf' });
}

/** The manySongs fixture's outline (Task 3): A > [All of Me - C p2, Autumn Leaves - Gm p4], Blue Bossa p4, Wave p7. */
const MANY_SONGS: OutlineNode[] = [
  {
    title: 'A',
    page: 2,
    children: [
      { title: 'All of Me - C', page: 2, children: [] },
      { title: 'Autumn Leaves - Gm', page: 4, children: [] },
    ],
  },
  { title: 'Blue Bossa', page: 4, children: [] },
  { title: 'Wave', page: 7, children: [] },
];

function read(
  state: ReviewState,
  extra: Partial<Extract<ReviewAction, { type: 'READ' }>> = {},
  held: readonly TitleClashCandidate[] = [],
): ReviewState {
  return reviewReducer(state, {
    type: 'READ',
    id: 'row-0',
    pages: 12,
    hasText: true,
    guess: {},
    sha256: SHA,
    held,
    outline: MANY_SONGS,
    ...extra,
  });
}

const start = (writtenFor: 'C' | 'Bb' = 'C') => initialReview([pdf('Standards Vol 1.pdf')], writtenFor);
const collectionState = (writtenFor: 'C' | 'Bb' = 'C') => read(start(writtenFor));
const notesOf = (s: ReviewState) => rowNotes(s, [], EMPTY);
const summaryOf = (s: ReviewState) => reviewSummary(s, notesOf(s));

describe('a PDF with many songs in the import list', () => {
  it('gets its songs in page order, all included, with the keys the bookmarks name', () => {
    const state = collectionState();
    const row = state.rows[0];
    expect(row.skipped).toBe(false);
    expect(row.collection).toEqual({
      entries: [
        { key: 'e0', title: 'All of Me', first: '2', last: '3', pageKey: 'c', included: true },
        { key: 'e1', title: 'Autumn Leaves', first: '4', last: '4', pageKey: 'gm', included: true },
        { key: 'e2', title: 'Blue Bossa', first: '4', last: '6', pageKey: '', included: true },
        { key: 'e3', title: 'Wave', first: '7', last: '12', pageKey: '', included: true },
      ],
      asOne: false,
      makeSetlist: false,
      dropped: 0,
      marked: false,
    });
  });

  it('every other row carries collection: null', () => {
    expect(start().rows[0].collection).toBeNull();
    expect(initialReview([new File(['<x/>'], 'a.musicxml')], 'C').rows[0].collection).toBeNull();
  });

  it('one usable leaf, no outline or an unknown page count is an ordinary PDF row', () => {
    expect(read(start(), { outline: [{ title: 'Only', page: 1, children: [] }] }).rows[0].collection).toBeNull();
    expect(read(start(), { outline: null }).rows[0].collection).toBeNull();
    expect(read(start(), { outline: undefined }).rows[0].collection).toBeNull();
    expect(read(start(), { pages: null }).rows[0].collection).toBeNull();
  });

  it('counts the bookmarks that point at no page', () => {
    const outline: OutlineNode[] = [...MANY_SONGS, { title: 'Gone', page: null, children: [] }];
    expect(read(start(), { outline }).rows[0].collection?.dropped).toBe(1);
  });

  it('a 400-bookmark outline on a 400-page file gives 400 included songs', () => {
    const outline: OutlineNode[] = Array.from({ length: 400 }, (_, i) => ({ title: `Song ${i + 1}`, page: i + 1, children: [] }));
    const entries = read(start(), { pages: 400, outline }).rows[0].collection?.entries ?? [];
    expect(entries).toHaveLength(400);
    expect(entries.every((e) => e.included)).toBe(true);
  });

  it('is titled by the PDF itself, never by what page 1 says', () => {
    // The guess the importer hands over: page 1's title won.
    const guess: ImportGuess = {
      title: { value: 'Moonlight Serenade', source: 'pageTop' },
      composer: { value: 'Glenn Miller', source: 'pageCredit', label: 'Music by' },
      pageKey: { value: 'g', source: 'pageChords' },
    };
    // With the properties' title as the file's own title:
    const withInfo = read(start(), { guess, fileTitle: { value: 'Real Book Vol 1', source: 'properties' } }).rows[0];
    expect(withInfo.draft.title).toBe('Real Book Vol 1');
    expect(withInfo.marks.title).toEqual({ source: 'properties' });
    // With none: the file-name stem, even though the guess says otherwise.
    const noFileTitle = read(start(), { guess }).rows[0];
    expect(noFileTitle.draft.title).toBe('Standards Vol 1');
    // A single PDF of the same text keeps page 1's title.
    expect(read(start(), { guess, outline: null }).rows[0].draft.title).toBe('Moonlight Serenade');
  });

  it('is left out when its bytes are held already, and has no title rule otherwise', () => {
    const heldWave: TitleClashCandidate = { id: 'drv:x#p7-12', title: 'Standards Vol 1', format: 'pdf-upload', writtenFor: 'C', sha256: SHA, inCollection: true };
    expect(read(start(), {}, [heldWave]).rows[0].skipped).toBe(true);
    const sameTitle: TitleClashCandidate = { id: 'p1', title: 'Standards Vol 1', format: 'pdf-upload', writtenFor: 'C' };
    expect(read(start(), {}, [sameTitle]).rows[0].skipped).toBe(false);
    const state = read(start(), {}, [sameTitle]);
    expect(rowNotes(state, [sameTitle], EMPTY).get('row-0')).toEqual([]);
  });

  it('a blank file title blocks with its own line, and keeps it out of the queue', () => {
    const cleared = reviewReducer(collectionState(), { type: 'EDIT', id: 'row-0', field: 'title', value: '   ' });
    const notes = notesOf(cleared);
    expect(notes.get('row-0')).toEqual([{ kind: 'noCollectionTitle' }]);
    expect(isBlockingNote({ kind: 'noCollectionTitle' })).toBe(true);
    expect(noteLine({ kind: 'noCollectionTitle' })).toBe(copy.notes.noFileTitle);
    expect(summaryOf(cleared).canImport).toBe(false);
    expect(importItemsOf(cleared, notes)).toEqual([]);
    // Turned back into one chart, the ordinary title rule applies instead.
    const asOne = reviewReducer(cleared, { type: 'AS_ONE', id: 'row-0', asOne: true });
    expect(notesOf(asOne).get('row-0')?.map((n) => n.kind)).not.toContain('noCollectionTitle');
  });

  it('gives same bytes as a held song of a PDF with many songs as alreadyHeld', () => {
    const shelf: SongSummary[] = [
      {
        title: 'Wave', song_id: 'drv:file1#p7-12', owner_id: 'u', available_params: [], has_lyrics: false, format: 'pdf-upload',
        pdf_file_id: 'file1', default_key: '', chart_sha256: SHA, pdf_pages: { first: 7, last: 12 }, collection_id: 'file1', collection_title: 'Standards Vol 1', collection_entry_id: 'e1',
      } as SongSummary,
    ];
    const held = heldChartsOfShelf(shelf);
    expect(held[0].inCollection).toBe(true);
    const state = read(start(), {}, held);
    expect(state.rows[0].skipped).toBe(true);
    expect(rowNotes(state, held, EMPTY).get('row-0')).toEqual([{ kind: 'alreadyHeld' }]);
  });

  it('does not hold an ordinary PDF of a held song title and labels to a clash', () => {
    const shelf: SongSummary[] = [
      {
        title: 'Wave', song_id: 'drv:file1#p7-12', owner_id: 'u', available_params: [], has_lyrics: false, format: 'pdf-upload',
        pdf_file_id: 'file1', default_key: '', chart_sha256: 'b'.repeat(64), pdf_pages: { first: 7, last: 12 }, collection_id: 'file1', collection_title: 'Standards Vol 1', collection_entry_id: 'e1',
      } as SongSummary,
    ];
    const held = heldChartsOfShelf(shelf);
    const state = reviewReducer(initialReview([pdf('Wave.pdf')], 'C'), {
      type: 'READ', id: 'row-0', pages: 1, hasText: true, guess: {}, sha256: SHA, held, outline: null,
    });
    expect(state.rows[0].skipped).toBe(false);
    expect(rowNotes(state, held, EMPTY).get('row-0')?.some(isBlockingNote)).toBe(false);
  });

  it('is a title clash for a later PDF row of the same title: it shows "Same as" and is left out (ruled 2026-12-22)', () => {
    const files = [pdf('Standards Vol 1.pdf'), pdf('Standards Vol 1.pdf')];
    let state = initialReview(files, 'C');
    state = read(state);
    state = reviewReducer(state, { type: 'READ', id: 'row-1', pages: 1, hasText: true, guess: {}, sha256: 'c'.repeat(64), held: [], outline: null });
    expect(state.rows[1].skipped).toBe(true);
    expect(rowNotes(state, [], EMPTY).get('row-1')).toEqual([{ kind: 'sameAsRow', fileName: 'Standards Vol 1.pdf' }]);
  });
});

describe('editing the songs of a PDF with many songs', () => {
  const edit = (state: ReviewState, entryKey: string, field: 'title' | 'first' | 'last', value: string) =>
    reviewReducer(state, { type: 'ENTRY_EDIT', id: 'row-0', entryKey, field, value });

  it('edits the title and the pages', () => {
    let state = edit(collectionState(), 'e0', 'title', 'All of Me (swing)');
    state = edit(state, 'e0', 'first', '3');
    state = edit(state, 'e0', 'last', '5');
    expect(state.rows[0].collection?.entries[0]).toMatchObject({ title: 'All of Me (swing)', first: '3', last: '5' });
  });

  it('refuses anything but the title and the pages, and an unknown song', () => {
    const state = collectionState();
    expect(reviewReducer(state, { type: 'ENTRY_EDIT', id: 'row-0', entryKey: 'e1', field: 'pageKey' as never, value: 'c' })).toBe(state);
    expect(edit(state, 'e9', 'title', 'x')).toBe(state);
    expect(reviewReducer(start(), { type: 'ENTRY_EDIT', id: 'row-0', entryKey: 'e0', field: 'title', value: 'x' })).toEqual(start());
  });

  it.each([
    ['first 0', 'first', '0'],
    ['last past the end', 'last', '13'],
    ['not a number', 'first', 'x'],
    ['a fraction', 'first', '2.5'],
    ['an empty box', 'last', ''],
  ] as const)('%s is a badPages note and blocks the import', (_name, field, value) => {
    const state = edit(collectionState(), 'e0', field, value);
    expect(entryNotes(state.rows[0]).get('e0')).toEqual([{ kind: 'badPages' }]);
    expect(entryNotes(state.rows[0]).has('e1')).toBe(false);
    expect(summaryOf(state).canImport).toBe(false);
    expect(summaryOf(state).blocked).toBe(1);
  });

  it('first after last is badPages', () => {
    const state = edit(collectionState(), 'e0', 'first', '5');
    expect(state.rows[0].collection?.entries[0].last).toBe('3');
    expect(entryNotes(state.rows[0]).get('e0')).toEqual([{ kind: 'badPages' }]);
  });

  it('a blank title is noTitle', () => {
    const state = edit(collectionState(), 'e2', 'title', '  ');
    expect(entryNotes(state.rows[0]).get('e2')).toEqual([{ kind: 'noTitle' }]);
    expect(summaryOf(state).canImport).toBe(false);
  });

  it('a second song with the title and the pages of an earlier one is sameSong, and blocks', () => {
    // Blue Bossa (4-6) given Autumn Leaves' pages and then its title: the second of the two is noted.
    let state = edit(collectionState(), 'e2', 'last', '4');
    expect(entryNotes(state.rows[0]).size).toBe(0); // one page, two titles: told apart
    state = edit(state, 'e2', 'title', ' autumn leaves! ');
    expect(entryNotes(state.rows[0]).get('e2')).toEqual([{ kind: 'sameSong' }]);
    expect(entryNotes(state.rows[0]).has('e1')).toBe(false);
    expect(summaryOf(state).canImport).toBe(false);
    // Leaving out the first frees the second.
    expect(entryNotes(reviewReducer(state, { type: 'ENTRY_SKIP', id: 'row-0', entryKey: 'e1' }).rows[0]).size).toBe(0);
  });

  it('the same title on other pages is not sameSong', () => {
    const state = edit(collectionState(), 'e3', 'title', 'Autumn Leaves');
    expect(entryNotes(state.rows[0]).size).toBe(0);
  });

  it('leaving the song out frees the import, and including it blocks again', () => {
    let state = edit(collectionState(), 'e0', 'first', '0');
    state = reviewReducer(state, { type: 'ENTRY_SKIP', id: 'row-0', entryKey: 'e0' });
    expect(entryNotes(state.rows[0]).size).toBe(0);
    expect(summaryOf(state).canImport).toBe(true);
    state = reviewReducer(state, { type: 'ENTRY_INCLUDE', id: 'row-0', entryKey: 'e0' });
    expect(summaryOf(state).canImport).toBe(false);
  });

  it('skipping every song leaves noEntries, which blocks', () => {
    let state = collectionState();
    for (const key of ['e0', 'e1', 'e2', 'e3']) state = reviewReducer(state, { type: 'ENTRY_SKIP', id: 'row-0', entryKey: key });
    expect(notesOf(state).get('row-0')).toEqual([{ kind: 'noEntries' }]);
    expect(summaryOf(state).canImport).toBe(false);
    expect(importItemsOf(state, notesOf(state))).toEqual([]);
  });

  it('noEntries is a blocking note with its own line', () => {
    expect(isBlockingNote({ kind: 'noEntries' })).toBe(true);
    expect(noteLine({ kind: 'noEntries' })).toBe(copy.notes.noEntries);
    expect(noteLine({ kind: 'noEntries' })).toBe('Include at least one song, or import it as one chart');
  });

  it('skip and include of a song change nothing when it is already so', () => {
    const state = collectionState();
    expect(reviewReducer(state, { type: 'ENTRY_INCLUDE', id: 'row-0', entryKey: 'e0' })).toBe(state);
    const skipped = reviewReducer(state, { type: 'ENTRY_SKIP', id: 'row-0', entryKey: 'e0' });
    expect(reviewReducer(skipped, { type: 'ENTRY_SKIP', id: 'row-0', entryKey: 'e0' })).toBe(skipped);
  });
});

describe('importing a PDF with many songs', () => {
  it('hands the queue the included songs only, in order, with concert keys and the setlist choice', () => {
    let state = collectionState('Bb');
    state = reviewReducer(state, { type: 'ENTRY_SKIP', id: 'row-0', entryKey: 'e2' });
    state = reviewReducer(state, { type: 'MAKE_SETLIST', id: 'row-0', on: true });
    const items = importItemsOf(state, notesOf(state));
    expect(items).toHaveLength(1);
    expect(items[0].collection).toEqual({
      writtenFor: 'Bb',
      makeSetlist: true,
      entries: [
        { title: 'All of Me', first: 2, last: 3, key: 'bf' },
        { title: 'Autumn Leaves', first: 4, last: 4, key: 'fm' },
        { title: 'Wave', first: 7, last: 12 },
      ],
    });
    expect(items[0]).toMatchObject({ rowId: 'row-0', title: 'Standards Vol 1', pageKey: '', details: { writtenFor: 'Bb' } });
    expect(items[0].details.composer).toBeUndefined();
    expect(items[0].details.key).toBeUndefined();
  });

  it('parses the edited numbers', () => {
    let state = collectionState();
    state = reviewReducer(state, { type: 'ENTRY_EDIT', id: 'row-0', entryKey: 'e3', field: 'first', value: ' 8 ' });
    expect(importItemsOf(state, notesOf(state))[0].collection?.entries[3]).toMatchObject({ first: 8, last: 12 });
  });

  it('a song with a bad page range keeps the whole file out of the queue', () => {
    const state = reviewReducer(collectionState(), { type: 'ENTRY_EDIT', id: 'row-0', entryKey: 'e0', field: 'last', value: '99' });
    expect(importItemsOf(state, notesOf(state))).toEqual([]);
  });

  it('as one chart: an ordinary row with the ordinary notes, and the songs come back when it is turned off', () => {
    const before = collectionState();
    let state = reviewReducer(before, { type: 'AS_ONE', id: 'row-0', asOne: true });
    const items = importItemsOf(state, notesOf(state));
    expect(items).toHaveLength(1);
    expect(items[0].collection).toBeUndefined();
    expect(entryNotes(state.rows[0]).size).toBe(0);
    // Ordinary notes: the title rule applies again.
    const clash: TitleClashCandidate = { id: 'p1', title: 'Standards Vol 1', format: 'pdf-upload', writtenFor: 'C' };
    expect(rowNotes(state, [clash], EMPTY).get('row-0')).toEqual([{ kind: 'alreadyHeld' }]);
    // Same bytes apply as for any PDF.
    const sameBytes: TitleClashCandidate = { id: 'p2', title: 'Other', format: 'pdf-upload', sha256: SHA };
    expect(rowNotes(state, [sameBytes], EMPTY).get('row-0')).toEqual([{ kind: 'alreadyHeld' }]);
    // Skipping every song does not block it while it is one chart.
    for (const key of ['e0', 'e1', 'e2', 'e3']) state = reviewReducer(state, { type: 'ENTRY_SKIP', id: 'row-0', entryKey: key });
    expect(notesOf(state).get('row-0')).toEqual([]);
    state = reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: false });
    expect(notesOf(state).get('row-0')).toEqual([{ kind: 'noEntries' }]);
    for (const key of ['e0', 'e1', 'e2', 'e3']) state = reviewReducer(state, { type: 'ENTRY_INCLUDE', id: 'row-0', entryKey: key });
    expect(state.rows[0].collection).toEqual(before.rows[0].collection);
  });

  it('AS_ONE and MAKE_SETLIST do nothing on a row that is not a PDF with many songs', () => {
    const state = start();
    expect(reviewReducer(state, { type: 'AS_ONE', id: 'row-0', asOne: true })).toBe(state);
    expect(reviewReducer(state, { type: 'MAKE_SETLIST', id: 'row-0', on: true })).toBe(state);
  });
});
