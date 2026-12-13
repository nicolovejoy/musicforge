import { describe, expect, it } from 'vitest';
import {
  canFinishEditor,
  canSaveEditor,
  contentsEditorReducer,
  draftPage,
  editorNotes,
  editorSongs,
  fill,
  initialEditor,
  isEditorDirty,
  offersEditSongs,
  pageDraftAction,
  removedSeedCount,
  thumbBox,
  type ContentsEditorAction,
  type ContentsEditorState,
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

describe('thumbBox', () => {
  it('sizes a thumbnail to the list, never wider than 360', () => {
    expect(thumbBox(390, 612, 792)).toEqual({ width: 358, height: 463 });
    expect(thumbBox(1024, 612, 792)).toEqual({ width: 360, height: 466 });
    expect(thumbBox(100, 612, 792).width).toBe(120);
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
