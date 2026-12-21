import { describe, expect, it } from 'vitest';
import {
  keptSongs,
  type LeftOut,
  anchoredScrollTop,
  firstRowInView,
  contextPages,
  thumbHeight,
  windowRows,
  stripPage,
  stripScrollTop,
  type RowPiece,
  canFinishEditor,
  canSaveEditor,
  canUndo,
  contentsEditorReducer,
  draftPage,
  editorNotes,
  editorSongs,
  fill,
  filterSongs,
  firstSongNeedingFix,
  fixCount,
  guessCount,
  historyReducer,
  initialEditor,
  initialHistory,
  isEditorDirty,
  movedSongTitle,
  offersEditSongs,
  pageDraftAction,
  removedSeedCount,
  type ContentsEditorAction,
  type ContentsEditorState,
  type EditorHistory,
  type HistoryAction,
} from './contentsEditorLogic';

const run = (state: ContentsEditorState, ...actions: ContentsEditorAction[]): ContentsEditorState =>
  actions.reduce(contentsEditorReducer, state);

const twoSongs = run(
  initialEditor(12),
  { type: 'TAP_PAGE', page: 2 }, { type: 'SET_TITLE', key: 'm1', title: 'All of Me' },
  { type: 'TAP_PAGE', page: 7 }, { type: 'SET_TITLE', key: 'm2', title: 'Wave' },
  { type: 'CLOSE' },
);

describe('contentsEditorReducer and editorSongs', () => {
  it('a tap marks a start and opens it; a second tap on that page opens it and adds nothing', () => {
    let s = run(initialEditor(12), { type: 'TAP_PAGE', page: 2 });
    expect(s.marks).toEqual([{ key: 'm1', page: 2, title: '' }]);
    expect(s.openKey).toBe('m1');
    s = run(s, { type: 'SET_TITLE', key: 'm1', title: 'All of Me' }, { type: 'TAP_PAGE', page: 7 },
      { type: 'SET_TITLE', key: 'm2', title: 'Wave' }, { type: 'TAP_PAGE', page: 2 });
    expect(s.marks).toHaveLength(2);
    expect(s.openKey).toBe('m1');
    expect(editorSongs(s)).toEqual([
      { key: 'm1', title: 'All of Me', first: 2, last: 6 }, // page 1 belongs to no song
      { key: 'm2', title: 'Wave', first: 7, last: 12 },
    ]);
  });
  it('two starts on one page: the first is that page alone, the second runs on', () => {
    const s = run(twoSongs, { type: 'ADD_ON_PAGE', page: 2 }, { type: 'SET_TITLE', key: 'm3', title: 'Avalon' });
    expect(editorSongs(s).map((x) => [x.key, x.first, x.last])).toEqual([['m1', 2, 2], ['m3', 2, 6], ['m2', 7, 12]]);
  });
  it('seeded songs keep their stored pages until the person changes what bounds them', () => {
    const seeds = [
      { entryId: 'e1', title: 'A', first: 2, last: 3 },
      { entryId: 'e2', title: 'B', first: 4, last: 6 }, // pages 7-8 belong to no song (one was deleted)
      { entryId: 'e3', title: 'C', first: 9, last: 12 },
    ];
    const open = initialEditor(12, seeds);
    expect(editorSongs(open).map((s) => ({ entryId: s.entryId, title: s.title, first: s.first, last: s.last }))).toEqual(seeds);
    expect(isEditorDirty(open)).toBe(false);
    const cKey = open.marks.find((m) => m.entryId === 'e3')!.key;
    const moved = run(open, { type: 'SET_PAGE', key: cKey, page: 8 });
    expect(editorSongs(moved).map((x) => [x.entryId, x.first, x.last])).toEqual([['e1', 2, 3], ['e2', 4, 7], ['e3', 8, 12]]);
    expect(isEditorDirty(moved)).toBe(true);
    const bKey = open.marks.find((m) => m.entryId === 'e2')!.key;
    const gone = run(open, { type: 'REMOVE', key: bKey });
    expect(editorSongs(gone).map((x) => [x.entryId, x.first, x.last])).toEqual([['e1', 2, 8], ['e3', 9, 12]]);
    expect(removedSeedCount(gone)).toBe(1);
  });
  it('a seed whose first page is not in the PDF gets no mark and counts as removed', () => {
    expect(removedSeedCount(initialEditor(5, [{ entryId: 'e1', title: 'A', first: 6, last: 7 }]))).toBe(1);
  });
  it('SET_PAGE outside the PDF, and any action on an unknown key, return the same state object', () => {
    expect(contentsEditorReducer(twoSongs, { type: 'SET_PAGE', key: 'm1', page: 0 })).toBe(twoSongs);
    expect(contentsEditorReducer(twoSongs, { type: 'SET_PAGE', key: 'm1', page: 13 })).toBe(twoSongs);
    expect(contentsEditorReducer(twoSongs, { type: 'REMOVE', key: 'nope' })).toBe(twoSongs);
  });
  it('removing the open mark closes the title box', () => {
    const open = run(twoSongs, { type: 'OPEN', key: 'm2' });
    expect(open.openKey).toBe('m2');
    const s = run(open, { type: 'REMOVE', key: 'm2' });
    expect(s.openKey).toBeNull();
    expect(s.marks.map((m) => m.key)).toEqual(['m1']);
    expect(run(open, { type: 'REMOVE', key: 'm1' }).openKey).toBe('m2');
  });
  it('holds 400 songs on 400 pages', () => {
    let s = initialEditor(400);
    for (let p = 1; p <= 400; p++) s = run(s, { type: 'TAP_PAGE', page: p }, { type: 'SET_TITLE', key: `m${p}`, title: `Song ${p}` });
    const songs = editorSongs(s);
    expect(songs).toHaveLength(400);
    expect(songs[399]).toEqual({ key: 'm400', title: 'Song 400', first: 400, last: 400 });
    expect(canSaveEditor(s)).toBe(true);
  });
});

describe('editorNotes and canSaveEditor', () => {
  it('notes: a blank title, and one title twice on the same pages', () => {
    const blank = run(initialEditor(12), { type: 'TAP_PAGE', page: 3 });
    expect(editorNotes(blank).get('m1')).toEqual(['noTitle']);
    expect(canSaveEditor(blank)).toBe(false);
    const twice = run(initialEditor(12), { type: 'TAP_PAGE', page: 12 }, { type: 'SET_TITLE', key: 'm1', title: 'Wave' },
      { type: 'ADD_ON_PAGE', page: 12 }, { type: 'SET_TITLE', key: 'm2', title: ' wave ' });
    expect(editorNotes(twice).get('m2')).toEqual(['sameSong']); // both are 12-12
    expect(editorNotes(twice).has('m1')).toBe(false);
    expect(canSaveEditor(initialEditor(12))).toBe(false); // no mark at all
  });
});

describe('draftPage and pageDraftAction', () => {
  it('reads a typed page of the PDF, and nothing else', () => {
    expect(draftPage('7', 12)).toBe(7);
    expect(draftPage('12', 12)).toBe(12);
    for (const bad of ['', '0', '13', '7a', '-1', '1.5', ' 7', '1234567'])expect(draftPage(bad, 12)).toBeNull();
  });

  it('is the move Enter would make, or null when there is nothing to move', () => {
    expect(pageDraftAction(twoSongs, { key: 'm2', text: '9' })).toEqual({ type: 'SET_PAGE', key: 'm2', page: 9 });
    expect(pageDraftAction(twoSongs, null)).toBeNull();
    expect(pageDraftAction(twoSongs, { key: 'm2', text: '7' })).toBeNull();
    expect(pageDraftAction(twoSongs, { key: 'm2', text: '13' })).toBeNull();
    expect(pageDraftAction(twoSongs, { key: 'gone', text: '9' })).toBeNull();
  });
});

describe('canFinishEditor', () => {
  // Two songs titled Wave that both run over page 12 alone: m2 carries sameSong.
  const twice = run(initialEditor(12), { type: 'TAP_PAGE', page: 12 }, { type: 'SET_TITLE', key: 'm1', title: 'Wave' },
    { type: 'ADD_ON_PAGE', page: 12 }, { type: 'SET_TITLE', key: 'm2', title: 'wave' });
  // Two songs titled Wave on pages 11 and 12: nothing to fix.
  const apart = run(initialEditor(12), { type: 'TAP_PAGE', page: 12 }, { type: 'SET_TITLE', key: 'm1', title: 'Wave' },
    { type: 'TAP_PAGE', page: 11 }, { type: 'SET_TITLE', key: 'm2', title: 'Wave' });

  it('with no page typed, or a typed text that moves nothing, is canSaveEditor', () => {
    expect(canFinishEditor(twoSongs, null)).toBe(true);
    expect(canFinishEditor(twice, null)).toBe(false);
    expect(canFinishEditor(initialEditor(12), null)).toBe(false);
    expect(canFinishEditor(twice, { key: 'm2', text: '13' })).toBe(false);
    expect(canFinishEditor(twice, { key: 'm2', text: '' })).toBe(false);
    expect(canFinishEditor(twice, { key: 'm2', text: '12' })).toBe(false);
    expect(canFinishEditor(twoSongs, { key: 'm2', text: 'x' })).toBe(true);
  });
  it('is true when the typed page, once applied, clears the note on screen', () => {
    expect(canSaveEditor(twice)).toBe(false);
    expect(canFinishEditor(twice, { key: 'm2', text: '11' })).toBe(true);
  });
  it('is false when the typed page would not clear the note', () => {
    const blank = run(twoSongs, { type: 'TAP_PAGE', page: 9 });
    expect(canFinishEditor(blank, { key: 'm3', text: '10' })).toBe(false);
    expect(canFinishEditor(blank, { key: 'm2', text: '8' })).toBe(false);
  });
  it('stays true when nothing is to fix and the typed page would make a note: done applies it and shows the note', () => {
    expect(canSaveEditor(apart)).toBe(true);
    expect(canFinishEditor(apart, { key: 'm2', text: '12' })).toBe(true);
    expect(canSaveEditor(contentsEditorReducer(apart, { type: 'SET_PAGE', key: 'm2', page: 12 }))).toBe(false);
  });
});

describe('fill', () => {
  it('fills each named place, every time it appears, and leaves an unnamed one', () => {
    expect(fill('{first}–{last} of {last} {other}', { first: 2, last: 6 })).toBe('2–6 of 6 {other}');
  });
  it('puts a value in as it is: replacement patterns and braces are not read', () => {
    expect(fill('Failed: {reason}', { reason: "$& $1 $$ $` $'" })).toBe("Failed: $& $1 $$ $` $'");
    expect(fill('{a} {b}', { a: '{b}', b: 'x' })).toBe('{b} x');
  });
});

describe('page pictures', () => {
  it('thumbHeight keeps the page\'s proportions', () => {
    expect(thumbHeight(120, 612, 792)).toBe(155);
    expect(thumbHeight(104, 792, 612)).toBe(80);
  });
  it('contextPages is the page before the start, the start and the page after, those in the PDF', () => {
    expect(contextPages(6, 12)).toEqual([5, 6, 7]);
    expect(contextPages(1, 12)).toEqual([1, 2]);
    expect(contextPages(12, 12)).toEqual([11, 12]);
    expect(contextPages(1, 1)).toEqual([1]);
  });
});

describe('the page strip follows the song', () => {
  const songs = initialEditor(12, [
    { entryId: 'e1', title: 'A', first: 3, last: 6 },
    { entryId: 'e2', title: 'B', first: 7, last: 12 },
  ]);
  it('stripPage is the song\'s start, or a page typed in its own box', () => {
    expect(stripPage(songs, 'm2')).toBe(7);
    expect(stripPage(songs, 'm2', { key: 'm2', text: '10' })).toBe(10);
    expect(stripPage(songs, 'm2', { key: 'm2', text: '13' })).toBe(7);
    expect(stripPage(songs, 'm2', { key: 'm1', text: '10' })).toBe(7);
    expect(stripPage(songs, 'nope')).toBeNull();
  });
  it('stripScrollTop leaves a page in view alone', () => {
    expect(stripScrollTop(1000, 600, 1100, 200)).toBe(1000);
    expect(stripScrollTop(1000, 600, 1000, 600)).toBe(1000);
  });
  it('stripScrollTop puts a page above at the top, and a page below at the bottom', () => {
    expect(stripScrollTop(1000, 600, 400, 200)).toBe(400);
    expect(stripScrollTop(1000, 600, 950, 200)).toBe(950);
    expect(stripScrollTop(1000, 600, 9000, 200)).toBe(8600);
    expect(stripScrollTop(0, 600, 500, 200)).toBe(100);
  });
  it('stripScrollTop puts a page taller than the strip at the top', () => {
    expect(stripScrollTop(0, 300, 900, 400)).toBe(900);
  });
});

describe('windowRows', () => {
  const rows = (pieces: RowPiece[]) => pieces.filter((p) => p.kind === 'row').map((p) => (p.kind === 'row' ? p.index : -1));
  const total = (pieces: RowPiece[], heights: number[]) => pieces.reduce((sum, p) => sum + (p.kind === 'gap' ? p.height : heights[p.index]), 0);

  it('before the table is measured, mounts the first rows and one gap for the rest', () => {
    const heights = Array.from({ length: 246 }, () => 60);
    const pieces = windowRows(heights, { top: 0, height: 0 }, 300, 40);
    expect(rows(pieces)).toEqual(Array.from({ length: 40 }, (_, i) => i));
    expect(pieces[40]).toEqual({ kind: 'gap', from: 40, height: 206 * 60 });
    expect(total(pieces, heights)).toBe(246 * 60);
  });
  it('mounts the rows on screen and within the overscan, with a gap above and below', () => {
    const heights = Array.from({ length: 246 }, () => 60);
    const pieces = windowRows(heights, { top: 6000, height: 600 }, 120, 40);
    // Rows whose bottom is past 5880 and whose top is before 6720: 98 to 111.
    expect(rows(pieces)).toEqual(Array.from({ length: 14 }, (_, i) => 98 + i));
    expect(pieces[0]).toEqual({ kind: 'gap', from: 0, height: 98 * 60 });
    expect(total(pieces, heights)).toBe(246 * 60);
  });
  it('uses each row\'s own height', () => {
    const heights = [60, 300, 60, 60, 60];
    expect(rows(windowRows(heights, { top: 370, height: 50 }, 0, 40))).toEqual([2]);
  });
  it('also mounts a pinned row far from the screen, between two gaps', () => {
    const heights = Array.from({ length: 246 }, () => 60);
    const pieces = windowRows(heights, { top: 0, height: 600 }, 0, 40, [200, 999, -1]);
    expect(rows(pieces)).toEqual([...Array.from({ length: 10 }, (_, i) => i), 200]);
    expect(pieces.slice(-3)).toEqual([
      { kind: 'gap', from: 10, height: 190 * 60 }, { kind: 'row', index: 200 }, { kind: 'gap', from: 201, height: 45 * 60 },
    ]);
  });
  it('has nothing for no rows', () => {
    expect(windowRows([], { top: 0, height: 600 }, 100, 40)).toEqual([]);
  });
});

describe('keeping the list still when the guesses fill in', () => {
  it('firstRowInView is the first row whose bottom edge is below the list\'s top edge', () => {
    const bottoms = [-300, -40, 0, 120, 480];
    expect(firstRowInView(bottoms.length, (i) => bottoms[i], 0)).toBe(3);
    expect(firstRowInView(bottoms.length, (i) => bottoms[i], -100)).toBe(1);
    expect(firstRowInView(bottoms.length, (i) => bottoms[i], 500)).toBeNull();
    expect(firstRowInView(0, () => 0, 0)).toBeNull();
  });

  it('firstRowInView stops measuring at the row it finds', () => {
    const measured: number[] = [];
    firstRowInView(400, (i) => { measured.push(i); return i * 100 - 250; }, 0);
    expect(measured).toEqual([0, 1, 2, 3]);
  });

  it('anchoredScrollTop scrolls by as much as the row moved, so it is back where it was', () => {
    // Three songs filled in above and a taller header: the row went from 200 to 392.
    expect(anchoredScrollTop(5000, 200, 392)).toBe(5192);
    expect(anchoredScrollTop(5000, 200, 200)).toBe(5000);
    expect(anchoredScrollTop(5000, 200, 150)).toBe(4950);
  });

  it('anchoredScrollTop leaves a list at its top alone, and never goes above it', () => {
    expect(anchoredScrollTop(0, 200, 392)).toBe(0);
    expect(anchoredScrollTop(30, 200, 100)).toBe(0);
  });
});

describe('offersEditSongs', () => {
  const ctx = { following: false, connected: true };
  const entry = {
    format: 'pdf-upload' as const, pdf_file_id: 'abc', pdf_pages: { first: 7, last: 12 }, collection_id: 'abc', collection_entry_id: 'e2',
  };
  const oneChart = { format: 'pdf-upload' as const, pdf_file_id: 'f1' };

  it('is offered for a song of a PDF with many songs and for an uploaded one-chart PDF', () => {
    expect(offersEditSongs(entry, ctx)).toBe(true);
    expect(offersEditSongs(oneChart, ctx)).toBe(true);
  });

  it('is not offered for a song of a PDF with many songs that has no entry id', () => {
    expect(offersEditSongs({ ...entry, collection_entry_id: undefined }, ctx)).toBe(false);
  });

  it('is not offered for a row that is not an uploaded PDF, or for no row', () => {
    expect(offersEditSongs({ format: 'lilypond', pdf_file_id: null }, ctx)).toBe(false);
    expect(offersEditSongs({ format: 'pdf-upload', pdf_file_id: undefined }, ctx)).toBe(false);
    expect(offersEditSongs(undefined, ctx)).toBe(false);
  });

  it('is not offered while following or without a connected store', () => {
    expect(offersEditSongs(entry, { ...ctx, following: true })).toBe(false);
    expect(offersEditSongs(oneChart, { ...ctx, connected: false })).toBe(false);
  });
});

describe('guesses', () => {
  const guesses = [
    { page: 1, title: 'Autumn Leaves' },
    { page: 3, title: 'Wave' },
    { page: 5, title: 'Desafinado' },
  ];
  const fill: ContentsEditorAction = { type: 'FILL_GUESSES', guesses };
  const filled = run(initialEditor(6), fill);
  const seed = { entryId: 'e1', title: 'All of Me', first: 1, last: 6 };

  it('FILL_GUESSES on an empty editor adds one guessed mark per guess, in page order, and opens none', () => {
    expect(filled.marks).toEqual([
      { key: 'm1', page: 1, title: 'Autumn Leaves', guessed: true },
      { key: 'm2', page: 3, title: 'Wave', guessed: true },
      { key: 'm3', page: 5, title: 'Desafinado', guessed: true },
    ]);
    expect(filled.openKey).toBeNull();
    expect(filled.nextKey).toBe(4);
    expect(editorSongs(filled)).toEqual([
      { key: 'm1', title: 'Autumn Leaves', first: 1, last: 2 },
      { key: 'm2', title: 'Wave', first: 3, last: 4 },
      { key: 'm3', title: 'Desafinado', first: 5, last: 6 },
    ]);
  });

  it('FILL_GUESSES records where the starts came from: pageText when it says nothing, contents when told', () => {
    expect(filled.guessesFrom).toBe('pageText');
    expect(run(initialEditor(6), { type: 'FILL_GUESSES', guesses, from: 'pageText' }).guessesFrom).toBe('pageText');
    const fromContents = run(initialEditor(6), { type: 'FILL_GUESSES', guesses, from: 'contents' });
    expect(fromContents.guessesFrom).toBe('contents');
    // A table start is a guess like any other.
    expect(fromContents.marks.map((m) => m.guessed)).toEqual([true, true, true]);
    expect(guessCount(fromContents)).toBe(3);
    expect(isEditorDirty(fromContents)).toBe(false);
    expect(guessCount(run(fromContents, { type: 'CLEAR_GUESSES' }))).toBe(0);
  });

  it('FILL_GUESSES that adds nothing records no source, and a second fill keeps the first one\'s', () => {
    expect(initialEditor(6).guessesFrom).toBeUndefined();
    const none = run(initialEditor(6), { type: 'FILL_GUESSES', guesses: [{ page: 9, title: 'x' }], from: 'contents' });
    expect(none.guessesFrom).toBeUndefined();
    const fromContents = run(initialEditor(6), { type: 'FILL_GUESSES', guesses, from: 'contents' });
    expect(run(fromContents, { type: 'FILL_GUESSES', guesses: [{ page: 2, title: 'Other' }], from: 'pageText' }).guessesFrom).toBe('contents');
  });

  it('FILL_GUESSES never fills a PDF that has songs, even with every seed mark removed', () => {
    const seeded = initialEditor(6, [seed]);
    expect(contentsEditorReducer(seeded, fill)).toBe(seeded);
    const emptied = run(seeded, { type: 'REMOVE', key: 'm1' });
    expect(emptied.marks).toEqual([]);
    expect(contentsEditorReducer(emptied, fill)).toBe(emptied);
  });

  it('FILL_GUESSES skips a marked page, a page outside the PDF and a blank title', () => {
    const tapped = run(initialEditor(6), { type: 'TAP_PAGE', page: 3 });
    const s = run(tapped, {
      type: 'FILL_GUESSES',
      guesses: [...guesses, { page: 7, title: 'Past the end' }, { page: 0, title: 'Before' }, { page: 2, title: '   ' }],
    });
    expect(s.marks).toEqual([
      { key: 'm2', page: 1, title: 'Autumn Leaves', guessed: true },
      { key: 'm1', page: 3, title: '' },
      { key: 'm3', page: 5, title: 'Desafinado', guessed: true },
    ]);
    expect(s.openKey).toBe('m1');

    const nothing: ContentsEditorAction = { type: 'FILL_GUESSES', guesses: [{ page: 3, title: 'Wave' }, { page: 9, title: 'x' }] };
    expect(contentsEditorReducer(tapped, nothing)).toBe(tapped);
    expect(contentsEditorReducer(tapped, { type: 'FILL_GUESSES', guesses: [] })).toBe(tapped);
  });

  it('FILL_GUESSES a second time changes nothing', () => {
    expect(contentsEditorReducer(filled, { type: 'FILL_GUESSES', guesses: [{ page: 2, title: 'Other' }] })).toBe(filled);
  });

  it('FILL_GUESSES fills once per editor: not again after CLEAR_GUESSES', () => {
    const cleared = run(filled, { type: 'CLEAR_GUESSES' });
    expect(cleared.marks).toEqual([]);
    expect(contentsEditorReducer(cleared, fill)).toBe(cleared);
  });

  it('FILL_GUESSES fills once per editor: not again once every guess is edited or removed', () => {
    const touched = run(
      filled,
      { type: 'SET_TITLE', key: 'm1', title: 'Les Feuilles Mortes' },
      { type: 'SET_PAGE', key: 'm2', page: 4 },
      { type: 'REMOVE', key: 'm3' },
    );
    expect(guessCount(touched)).toBe(0);
    expect(contentsEditorReducer(touched, fill)).toBe(touched);
    const removed = run(filled, { type: 'REMOVE', key: 'm1' }, { type: 'REMOVE', key: 'm2' }, { type: 'REMOVE', key: 'm3' });
    expect(contentsEditorReducer(removed, fill)).toBe(removed);
  });

  it('SET_TITLE with a new title makes a guess ordinary; the same title keeps the state and the flag', () => {
    const s = run(filled, { type: 'SET_TITLE', key: 'm2', title: 'Wave (Vou Te Contar)' });
    expect(s.marks[1]).toEqual({ key: 'm2', page: 3, title: 'Wave (Vou Te Contar)' });
    expect('guessed' in s.marks[1]).toBe(false);
    expect(s.marks[0].guessed).toBe(true);
    expect(contentsEditorReducer(filled, { type: 'SET_TITLE', key: 'm2', title: 'Wave' })).toBe(filled);
  });

  it('SET_PAGE makes a guess ordinary', () => {
    const s = run(filled, { type: 'SET_PAGE', key: 'm2', page: 4 });
    expect(s.marks[1]).toEqual({ key: 'm2', page: 4, title: 'Wave' });
    expect('guessed' in s.marks[1]).toBe(false);
  });

  it('SET_TITLE and SET_PAGE keep a seeded mark\'s entry id', () => {
    const s = run(initialEditor(6, [seed]), { type: 'SET_TITLE', key: 'm1', title: 'All Of Me' }, { type: 'SET_PAGE', key: 'm1', page: 2 });
    expect(s.marks).toEqual([{ key: 'm1', page: 2, title: 'All Of Me', entryId: 'e1' }]);
  });

  it('OPEN and CLOSE keep the flag', () => {
    const s = run(filled, { type: 'OPEN', key: 'm2' }, { type: 'CLOSE' }, { type: 'TAP_PAGE', page: 5 });
    expect(s.marks.every((m) => m.guessed)).toBe(true);
    expect(guessCount(s)).toBe(3);
  });

  it('CLEAR_GUESSES removes every guessed mark and keeps hand marks and edited guesses', () => {
    const s = run(
      filled,
      { type: 'SET_TITLE', key: 'm2', title: 'Wave (Vou Te Contar)' },
      { type: 'TAP_PAGE', page: 6 },
      { type: 'SET_TITLE', key: 'm4', title: 'By hand' },
      { type: 'CLEAR_GUESSES' },
    );
    expect(s.marks).toEqual([
      { key: 'm2', page: 3, title: 'Wave (Vou Te Contar)' },
      { key: 'm4', page: 6, title: 'By hand' },
    ]);
    expect(s.openKey).toBe('m4');
    expect(contentsEditorReducer(s, { type: 'CLEAR_GUESSES' })).toBe(s);
  });

  it('CLEAR_GUESSES closes the open mark when it was a guess', () => {
    const s = run(filled, { type: 'OPEN', key: 'm3' }, { type: 'CLEAR_GUESSES' });
    expect(s.marks).toEqual([]);
    expect(s.openKey).toBeNull();
    const none = initialEditor(6);
    expect(contentsEditorReducer(none, { type: 'CLEAR_GUESSES' })).toBe(none);
  });

  it('guessCount counts the marks still as the guesser left them', () => {
    expect(guessCount(initialEditor(6))).toBe(0);
    expect(guessCount(filled)).toBe(3);
    expect(guessCount(run(filled, { type: 'SET_PAGE', key: 'm1', page: 2 }))).toBe(2);
    expect(guessCount(twoSongs)).toBe(0);
  });

  it('untouched guesses alone are not dirty; an edit, a removal or a hand mark is', () => {
    expect(isEditorDirty(filled)).toBe(false);
    expect(isEditorDirty(run(filled, { type: 'OPEN', key: 'm1' }, { type: 'CLOSE' }))).toBe(false);
    expect(isEditorDirty(run(filled, { type: 'SET_TITLE', key: 'm1', title: 'Les Feuilles Mortes' }))).toBe(true);
    expect(isEditorDirty(run(filled, { type: 'SET_PAGE', key: 'm2', page: 4 }))).toBe(true);
    expect(isEditorDirty(run(filled, { type: 'REMOVE', key: 'm2' }))).toBe(true);
    expect(isEditorDirty(run(filled, { type: 'TAP_PAGE', page: 2 }))).toBe(true);
    expect(isEditorDirty(run(filled, { type: 'CLEAR_GUESSES' }))).toBe(false);
  });

  it('can be saved with only guesses', () => {
    expect(canSaveEditor(filled)).toBe(true);
  });

  it('REMOVE takes a guessed mark away like any other', () => {
    const s = run(filled, { type: 'OPEN', key: 'm2' }, { type: 'REMOVE', key: 'm2' });
    expect(s.marks.map((m) => m.key)).toEqual(['m1', 'm3']);
    expect(s.openKey).toBeNull();
    expect(editorSongs(s).map((song) => [song.first, song.last])).toEqual([[1, 4], [5, 6]]);
  });
});

describe('songs left out (LeftOut)', () => {
  // Three songs on pages 1, 5 and 9 of 12; the middle one is left out by its title.
  const three = run(
    initialEditor(12),
    { type: 'TAP_PAGE', page: 1 }, { type: 'SET_TITLE', key: 'm1', title: 'Wave' },
    { type: 'TAP_PAGE', page: 5 }, { type: 'SET_TITLE', key: 'm2', title: 'Out' },
    { type: 'TAP_PAGE', page: 9 }, { type: 'SET_TITLE', key: 'm3', title: 'Desafinado' },
  );
  const out: LeftOut = (song) => song.title === 'Out';

  it('a left-out song still bounds its neighbour: the song before it ends on the page before its start', () => {
    expect(keptSongs(three, out).map((s) => [s.title, s.first, s.last])).toEqual([['Wave', 1, 4], ['Desafinado', 9, 12]]);
    expect(editorSongs(three)).toHaveLength(3);
  });

  it('with no test, every song is kept', () => {
    expect(keptSongs(three)).toEqual(editorSongs(three));
  });

  it('a left-out song blocks nothing: it takes no note and gives none to a kept song', () => {
    // Three "Out" on page 5: the first two share page 5 alone, so the second is sameSong when they are kept.
    const twice = run(
      three,
      { type: 'ADD_ON_PAGE', page: 5 }, { type: 'SET_TITLE', key: 'm4', title: 'Out' },
      { type: 'ADD_ON_PAGE', page: 5 }, { type: 'SET_TITLE', key: 'm5', title: 'Out' },
    );
    expect(editorNotes(twice).size).toBe(1);
    expect(editorNotes(twice, out).size).toBe(0);
    expect(canSaveEditor(twice, out)).toBe(true);
  });

  it('a kept song with nothing typed still blocks', () => {
    const untitled = run(three, { type: 'TAP_PAGE', page: 11 });
    expect(canSaveEditor(untitled, out)).toBe(false);
  });

  it('with every song left out, the done button is not offered, whatever page is typed', () => {
    const all: LeftOut = () => true;
    expect(canSaveEditor(three, all)).toBe(false);
    expect(canFinishEditor(three, null, all)).toBe(false);
    expect(canFinishEditor(three, { key: 'm2', text: '6' }, all)).toBe(false);
  });

  it('canFinishEditor applies the typed page with the same test', () => {
    const untitled = run(three, { type: 'TAP_PAGE', page: 11 });
    expect(canFinishEditor(untitled, null, out)).toBe(false);
    expect(canFinishEditor(three, { key: 'm2', text: '6' }, out)).toBe(true);
  });
});

describe('ADD_SONG', () => {
  it('adds a titled song on a page in one dispatch', () => {
    const s = run(twoSongs, { type: 'ADD_SONG', title: 'Avalon', page: 4 });
    expect(editorSongs(s).map((x) => [x.title, x.first, x.last])).toEqual([
      ['All of Me', 2, 3], ['Avalon', 4, 6], ['Wave', 7, 12],
    ]);
    expect(s.marks[1].key).toBe('m3');
  });
  it('on a page where a song starts, it adds a further start there, as ADD_ON_PAGE does', () => {
    const added = run(twoSongs, { type: 'ADD_SONG', title: 'Avalon', page: 2 });
    const viaAddOnPage = run(twoSongs, { type: 'ADD_ON_PAGE', page: 2 }, { type: 'SET_TITLE', key: 'm3', title: 'Avalon' });
    expect(editorSongs(added)).toEqual(editorSongs(viaAddOnPage));
    expect(added.marks.filter((m) => m.page === 2)).toHaveLength(2);
  });
  it('on a page outside the PDF, it changes nothing, as ADD_ON_PAGE does', () => {
    expect(run(twoSongs, { type: 'ADD_SONG', title: 'X', page: 0 })).toBe(twoSongs);
    expect(run(twoSongs, { type: 'ADD_SONG', title: 'X', page: 13 })).toBe(twoSongs);
    expect(run(twoSongs, { type: 'ADD_SONG', title: 'X', page: 2.5 })).toBe(twoSongs);
  });
});

describe('undo history', () => {
  const start = initialHistory(12, [
    { entryId: 'e1', title: 'A', first: 2, last: 5 },
    { entryId: 'e2', title: 'B', first: 6, last: 12 },
  ]);
  const step = (h: EditorHistory, ...actions: HistoryAction[]): EditorHistory => actions.reduce(historyReducer, h);
  const titles = (h: EditorHistory) => editorSongs(h.present).map((s) => [s.title, s.first, s.last]);

  it('starts with nothing to undo, and the present is the opening state', () => {
    expect(canUndo(start)).toBe(false);
    expect(start.present).toEqual(initialEditor(12, [
      { entryId: 'e1', title: 'A', first: 2, last: 5 },
      { entryId: 'e2', title: 'B', first: 6, last: 12 },
    ]));
  });
  it('a remove, a page move, an added song and Clear the guesses are one step each', () => {
    let h = step(start, { type: 'REMOVE', key: 'm1' });
    expect(canUndo(h)).toBe(true);
    h = step(h, { type: 'SET_PAGE', key: 'm2', page: 8 });
    h = step(h, { type: 'ADD_SONG', title: 'C', page: 3 });
    expect(h.past).toHaveLength(3);
    h = step(h, { type: 'UNDO' });
    expect(titles(h)).toEqual([['B', 8, 12]]);
    h = step(h, { type: 'UNDO' });
    expect(titles(h)).toEqual([['B', 6, 12]]);
    h = step(h, { type: 'UNDO' });
    expect(titles(h)).toEqual([['A', 2, 5], ['B', 6, 12]]);
    expect(canUndo(h)).toBe(false);
  });
  it('never goes past the opening state, and Undo with nothing to undo changes nothing', () => {
    expect(step(start, { type: 'UNDO' })).toBe(start);
    const once = step(start, { type: 'REMOVE', key: 'm1' }, { type: 'UNDO' }, { type: 'UNDO' });
    expect(once.present.marks).toEqual(start.present.marks);
    expect(canUndo(once)).toBe(false);
  });
  it('a run of title edits on one song is one step; another action or another song ends the run', () => {
    let h = step(start,
      { type: 'SET_TITLE', key: 'm1', title: 'Al' },
      { type: 'SET_TITLE', key: 'm1', title: 'All' },
      { type: 'SET_TITLE', key: 'm1', title: 'All of Me' });
    expect(h.past).toHaveLength(1);
    h = step(h, { type: 'SET_TITLE', key: 'm2', title: 'Bl' }, { type: 'SET_TITLE', key: 'm2', title: 'Blue' });
    expect(h.past).toHaveLength(2);
    h = step(h, { type: 'SET_PAGE', key: 'm2', page: 7 }, { type: 'SET_TITLE', key: 'm2', title: 'Blue Bossa' });
    expect(h.past).toHaveLength(4);
    h = step(h, { type: 'UNDO' });
    expect(titles(h)).toEqual([['All of Me', 2, 6], ['Blue', 7, 12]]); // A's range follows the move
    h = step(h, { type: 'UNDO' }, { type: 'UNDO' });
    expect(titles(h)).toEqual([['All of Me', 2, 5], ['B', 6, 12]]);
    h = step(h, { type: 'UNDO' });
    expect(titles(h)).toEqual([['A', 2, 5], ['B', 6, 12]]);
  });
  it('an open, a close or a no-op adds no step, and ends a title run', () => {
    let h = step(start, { type: 'SET_TITLE', key: 'm1', title: 'Al' }, { type: 'SET_TITLE', key: 'm1', title: 'Al' });
    expect(h.past).toHaveLength(1);
    h = step(h, { type: 'OPEN', key: 'm2' }, { type: 'CLOSE' }, { type: 'REMOVE', key: 'nope' }, { type: 'SET_PAGE', key: 'm2', page: 6 });
    expect(h.past).toHaveLength(1);
    expect(h.titleRun).toBeNull();
    h = step(h, { type: 'SET_TITLE', key: 'm1', title: 'All' });
    expect(h.past).toHaveLength(2);
    expect(h.present.openKey).toBeNull();
    h = step(start, { type: 'OPEN', key: 'm1' });
    expect(canUndo(h)).toBe(false);
    expect(h.present.openKey).toBe('m1');
  });
  it('after an undo the open song is one that still exists', () => {
    let h = step(start, { type: 'ADD_SONG', title: 'C', page: 3 });
    expect(h.present.openKey).toBe('m3');
    h = step(h, { type: 'UNDO' });
    expect(h.present.openKey).toBeNull();
  });
  it('an edit after an Undo is a new step, even a title edit on the song of the undone run', () => {
    let h = step(start, { type: 'SET_TITLE', key: 'm1', title: 'Al' }, { type: 'SET_TITLE', key: 'm1', title: 'All' });
    h = step(h, { type: 'UNDO' });
    expect(canUndo(h)).toBe(false);
    h = step(h, { type: 'SET_TITLE', key: 'm1', title: 'Ax' });
    expect(h.past).toHaveLength(1);
    h = step(h, { type: 'UNDO' });
    expect(titles(h)).toEqual([['A', 2, 5], ['B', 6, 12]]);
  });
  it('Clear the guesses is one step and undoing it brings the guesses back', () => {
    let h = initialHistory(9);
    h = step(h, { type: 'FILL_GUESSES', guesses: [{ page: 1, title: 'Wave' }, { page: 5, title: 'Lush Life' }] });
    expect(canUndo(h)).toBe(false); // the guesses are part of the opening state
    h = step(h, { type: 'CLEAR_GUESSES' });
    expect(h.present.marks).toHaveLength(0);
    h = step(h, { type: 'UNDO' });
    expect(h.present.marks.map((m) => m.title)).toEqual(['Wave', 'Lush Life']);
    expect(canUndo(h)).toBe(false);
  });
  it('guesses that arrive after an edit keep their keys in every earlier state, so a key names the same song after Undo', () => {
    let h = step(initialHistory(9), { type: 'ADD_SONG', title: 'Mine', page: 3 }, { type: 'SET_TITLE', key: 'm1', title: 'Mine!' });
    h = step(h, { type: 'FILL_GUESSES', guesses: [{ page: 1, title: 'Wave' }, { page: 3, title: 'Taken' }, { page: 6, title: 'Lush Life' }] });
    const keyed = (state: ContentsEditorState) => state.marks.map((m) => [m.key, m.title]);
    expect(keyed(h.present)).toEqual([['m2', 'Wave'], ['m1', 'Mine!'], ['m3', 'Lush Life']]);
    h = step(h, { type: 'UNDO' });
    expect(keyed(h.present)).toEqual([['m2', 'Wave'], ['m1', 'Mine'], ['m3', 'Lush Life']]);
    expect(h.present.guessesFilled).toBe(2);
    h = step(h, { type: 'ADD_SONG', title: 'Next', page: 8 });
    expect(h.present.marks.map((m) => m.key)).toEqual(['m2', 'm1', 'm3', 'm4']);
  });
  it('guesses that arrive after an edit stay in every earlier state', () => {
    let h = step(initialHistory(9), { type: 'ADD_SONG', title: 'Mine', page: 3 });
    h = step(h, { type: 'FILL_GUESSES', guesses: [{ page: 1, title: 'Wave' }] });
    expect(h.past).toHaveLength(1);
    h = step(h, { type: 'UNDO' });
    expect(h.present.marks.map((m) => m.title)).toEqual(['Wave']);
  });
});

describe('filterSongs', () => {
  const songs = editorSongs(twoSongs);
  it('matches a trimmed query anywhere in the title, ignoring case', () => {
    expect(filterSongs(songs, '  ALL ').map((s) => s.title)).toEqual(['All of Me']);
    expect(filterSongs(songs, 'av').map((s) => s.title)).toEqual(['Wave']);
    expect(filterSongs(songs, 'zzz')).toEqual([]);
  });
  it('an empty or blank query returns every song in order', () => {
    expect(filterSongs(songs, '')).toEqual(songs);
    expect(filterSongs(songs, '   ')).toEqual(songs);
  });
});

describe('fixCount and firstSongNeedingFix', () => {
  const base = run(twoSongs, { type: 'ADD_ON_PAGE', page: 4 }, { type: 'ADD_ON_PAGE', page: 9 });
  it('counts kept songs with a note and names the first in table order', () => {
    expect(fixCount(base)).toBe(2);
    expect(firstSongNeedingFix(base)).toBe('m3');
  });
  it('a song with a blanked title counts, and is the first to fix when it comes first', () => {
    const blank = run(twoSongs, { type: 'SET_TITLE', key: 'm1', title: '' });
    expect(fixCount(blank)).toBe(1);
    expect(firstSongNeedingFix(blank)).toBe('m1');
  });
  it('left-out songs never count', () => {
    const out: LeftOut = (song) => song.key === 'm3';
    expect(fixCount(base, out)).toBe(1);
    expect(firstSongNeedingFix(base, out)).toBe('m4');
    expect(firstSongNeedingFix(run(base, { type: 'REMOVE', key: 'm4' }), out)).toBeNull();
  });
  it('agrees with canSaveEditor: nothing to fix and something to save go together', () => {
    expect(canSaveEditor(twoSongs)).toBe(true);
    expect(fixCount(twoSongs)).toBe(0);
    expect(firstSongNeedingFix(twoSongs)).toBeNull();
    expect(canSaveEditor(base)).toBe(false);
    expect(fixCount(base)).toBeGreaterThan(0);
  });
  it('cannot agree when there is nothing to keep: no songs, or every song left out', () => {
    const none = initialEditor(12);
    expect(fixCount(none)).toBe(0);
    expect(canSaveEditor(none)).toBe(false);
    const all: LeftOut = () => true;
    expect(fixCount(twoSongs, all)).toBe(0);
    expect(canSaveEditor(twoSongs, all)).toBe(false);
  });
});

describe('movedSongTitle', () => {
  it('names the song whose place in the table changed', () => {
    const before = twoSongs; // m1 on 2, m2 on 7
    const after = run(before, { type: 'SET_PAGE', key: 'm1', page: 9 });
    expect(movedSongTitle(before, after, 'm1')).toBe('All of Me');
    expect(movedSongTitle(before, after, 'm2')).toBe('Wave'); // passed over, so its place changed too
  });
  it('is null when the page changed but the place did not, or nothing changed', () => {
    const after = run(twoSongs, { type: 'SET_PAGE', key: 'm1', page: 4 });
    expect(movedSongTitle(twoSongs, after, 'm1')).toBeNull();
    expect(movedSongTitle(twoSongs, twoSongs, 'm2')).toBeNull();
  });
  it('is null for a song missing from either state', () => {
    const removed = run(twoSongs, { type: 'REMOVE', key: 'm1' });
    expect(movedSongTitle(twoSongs, removed, 'm1')).toBeNull();
    expect(movedSongTitle(removed, twoSongs, 'm1')).toBeNull();
    expect(movedSongTitle(twoSongs, twoSongs, 'nope')).toBeNull();
  });
});
