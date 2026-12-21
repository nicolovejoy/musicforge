import type { SongStartsSource } from '../services/pdfSongStartsReading';
import { sameSongOnPages } from '../storage/collectionLogic';
import { isUploadedPdfSong, type SongSummary } from '../types/catalog';
import type { PageRange } from '../types/chartRef';
import { rangesFromStarts } from './pdfOutlineLogic';

/** A song already in the contents file. */
export interface EditorSeed { entryId: string; title: string; first: number; last: number }
/** One "a song starts here". `key` is 'm1', 'm2', … in creation order. `guessed`: as the text guesser left it; a
 *  change of title or page by the person makes it an ordinary mark. */
export interface SongMark { key: string; page: number; title: string; entryId?: string; guessed?: true }

export interface ContentsEditorState {
  numPages: number;
  /** Sorted by page; a tie keeps the order the marks were made in. */
  marks: readonly SongMark[];
  seeds: readonly EditorSeed[];
  openKey: string | null;
  nextKey: number;
  /** How many marks FILL_GUESSES added; absent until it adds one. */
  guessesFilled?: number;
  /** Where the starts FILL_GUESSES added came from; absent until it adds one. */
  guessesFrom?: SongStartsSource;
}

export type ContentsEditorAction =
  | { type: 'TAP_PAGE'; page: number } // no mark on the page: add one and open it; else open the page's first mark
  | { type: 'ADD_ON_PAGE'; page: number } // a further start on a page that has one
  | { type: 'ADD_SONG'; title: string; page: number } // a titled start on a page, in one dispatch; as ADD_ON_PAGE on a taken page
  | { type: 'SET_TITLE'; key: string; title: string }
  | { type: 'SET_PAGE'; key: string; page: number } // move a start; keeps the mark's entryId
  | { type: 'REMOVE'; key: string }
  | { type: 'OPEN'; key: string }
  | { type: 'CLOSE' }
  // the guesser's starts, once, onto a PDF with no songs; `from` absent means the page text
  | { type: 'FILL_GUESSES'; guesses: readonly { page: number; title: string }[]; from?: SongStartsSource }
  | { type: 'CLEAR_GUESSES' };

export interface EditorSong { key: string; entryId?: string; title: string; first: number; last: number }
export type EditorNote = 'noTitle' | 'sameSong';

function pageInPdf(page: number, numPages: number): boolean {
  return Number.isInteger(page) && page >= 1 && page <= numPages;
}

/** One mark per seed whose first page is in the PDF, in first-page order, then seed order. Keys from m1. */
function seedMarks(numPages: number, seeds: readonly EditorSeed[]): SongMark[] {
  const kept = seeds.filter((s) => pageInPdf(s.first, numPages));
  // Array.prototype.sort is stable: a tie keeps seed order.
  kept.sort((a, b) => a.first - b.first);
  return kept.map((s, i): SongMark => ({ key: `m${i + 1}`, page: s.first, title: s.title, entryId: s.entryId }));
}

export function initialEditor(numPages: number, seeds: readonly EditorSeed[] = []): ContentsEditorState {
  const marks = seedMarks(numPages, seeds);
  return { numPages, marks, seeds, openKey: null, nextKey: marks.length + 1 };
}

/** The marks with `mark` placed after every mark on pages up to its own. */
function insertMark(marks: readonly SongMark[], mark: SongMark): SongMark[] {
  let at = marks.length;
  while (at > 0 && marks[at - 1].page > mark.page) at -= 1;
  return [...marks.slice(0, at), mark, ...marks.slice(at)];
}

function addMark(state: ContentsEditorState, page: number, title = ''): ContentsEditorState {
  const mark: SongMark = { key: `m${state.nextKey}`, page, title };
  return { ...state, marks: insertMark(state.marks, mark), openKey: mark.key, nextKey: state.nextKey + 1 };
}

export function contentsEditorReducer(state: ContentsEditorState, action: ContentsEditorAction): ContentsEditorState {
  switch (action.type) {
    case 'TAP_PAGE': {
      if (!pageInPdf(action.page, state.numPages)) return state;
      const first = state.marks.find((m) => m.page === action.page);
      if (!first) return addMark(state, action.page);
      return state.openKey === first.key ? state : { ...state, openKey: first.key };
    }
    case 'ADD_ON_PAGE':
      return pageInPdf(action.page, state.numPages) ? addMark(state, action.page) : state;
    case 'ADD_SONG':
      return pageInPdf(action.page, state.numPages) ? addMark(state, action.page, action.title) : state;
    case 'SET_TITLE': {
      const mark = state.marks.find((m) => m.key === action.key);
      if (!mark || mark.title === action.title) return state;
      return { ...state, marks: state.marks.map((m) => (m === mark ? { ...ordinary(m), title: action.title } : m)) };
    }
    case 'SET_PAGE': {
      const mark = state.marks.find((m) => m.key === action.key);
      if (!mark || mark.page === action.page || !pageInPdf(action.page, state.numPages)) return state;
      const others = state.marks.filter((m) => m !== mark);
      return { ...state, marks: insertMark(others, { ...ordinary(mark), page: action.page }) };
    }
    case 'REMOVE': {
      if (!state.marks.some((m) => m.key === action.key)) return state;
      return {
        ...state,
        marks: state.marks.filter((m) => m.key !== action.key),
        openKey: state.openKey === action.key ? null : state.openKey,
      };
    }
    case 'OPEN':
      if (state.openKey === action.key || !state.marks.some((m) => m.key === action.key)) return state;
      return { ...state, openKey: action.key };
    case 'CLOSE':
      return state.openKey === null ? state : { ...state, openKey: null };
    case 'FILL_GUESSES': {
      // Never onto a PDF that has songs (even with every one removed here), and only once per editor: not again
      // after the guesses were cleared, edited or removed.
      if (state.seeds.length > 0 || state.guessesFilled !== undefined) return state;
      let marks = state.marks;
      let nextKey = state.nextKey;
      for (const guess of action.guesses) {
        const title = tidyTitle(guess.title);
        if (!pageInPdf(guess.page, state.numPages) || title === '' || marks.some((m) => m.page === guess.page)) continue;
        marks = insertMark(marks, { key: `m${nextKey}`, page: guess.page, title, guessed: true });
        nextKey += 1;
      }
      if (nextKey === state.nextKey) return state;
      return { ...state, marks, nextKey, guessesFilled: nextKey - state.nextKey, guessesFrom: action.from ?? 'pageText' };
    }
    case 'CLEAR_GUESSES': {
      if (!state.marks.some((m) => m.guessed)) return state;
      const marks = state.marks.filter((m) => !m.guessed);
      return { ...state, marks, openKey: marks.some((m) => m.key === state.openKey) ? state.openKey : null };
    }
  }
}

/** The editor's state with the steps that led to it, for Undo. */
export interface EditorHistory {
  /** Every earlier state worth going back to, oldest first; the first is the opening state. */
  past: readonly ContentsEditorState[];
  present: ContentsEditorState;
  /** The song whose title the last step edited, while a run of title edits goes on; null once anything else is done. */
  titleRun: string | null;
}

export type HistoryAction = ContentsEditorAction | { type: 'UNDO' };

export function initialHistory(numPages: number, seeds: readonly EditorSeed[] = []): EditorHistory {
  return { past: [], present: initialEditor(numPages, seeds), titleRun: null };
}

export function canUndo(history: EditorHistory): boolean {
  return history.past.length > 0;
}

function sameMarks(a: ContentsEditorState, b: ContentsEditorState): boolean {
  return a.marks.length === b.marks.length && a.marks.every((m, i) => m === b.marks[i]);
}

/**
 * The reducer with Undo. A step is a change to the songs; each UNDO goes back one, as far as the opening state. A run
 * of title edits on one song is one step. Opening or closing a song, or an action that changes nothing, adds no step.
 * The guesses are part of the opening state: they fill in every earlier state too, so no Undo takes them away.
 */
export function historyReducer(history: EditorHistory, action: HistoryAction): EditorHistory {
  if (action.type === 'UNDO') {
    const back = history.past[history.past.length - 1];
    if (!back) return history;
    const openKey = back.marks.some((m) => m.key === history.present.openKey) ? history.present.openKey : null;
    return { past: history.past.slice(0, -1), present: { ...back, openKey }, titleRun: null };
  }
  const present = contentsEditorReducer(history.present, action);
  if (action.type === 'FILL_GUESSES') {
    if (present === history.present) return history;
    // The same marks, under the same keys, go into every earlier state: a row or an open song named by its key is
    // the same song after an Undo.
    const had = new Set(history.present.marks);
    const added = present.marks.filter((m) => !had.has(m));
    return { past: history.past.map((state) => withGuesses(state, added, present)), present, titleRun: history.titleRun };
  }
  const titleRun = action.type === 'SET_TITLE' ? action.key : null;
  if (sameMarks(present, history.present)) {
    // Nothing changed in the songs. A title edit that changed nothing keeps its run; any other action ends it.
    if (present === history.present && action.type === 'SET_TITLE') return history;
    return { ...history, present, titleRun };
  }
  if (action.type === 'SET_TITLE' && history.titleRun === action.key) return { ...history, present, titleRun };
  return { past: [...history.past, history.present], present, titleRun };
}

/** An earlier state with the guessed marks `filled` gained, by FILL_GUESSES's rules: never onto a PDF with songs or
 *  twice, and never onto a page that has a mark. */
function withGuesses(state: ContentsEditorState, added: readonly SongMark[], filled: ContentsEditorState): ContentsEditorState {
  if (state.seeds.length > 0 || state.guessesFilled !== undefined) return state;
  let marks = state.marks;
  let count = 0;
  for (const mark of added) {
    if (marks.some((m) => m.page === mark.page)) continue;
    marks = insertMark(marks, mark);
    count += 1;
  }
  if (count === 0) return state;
  return { ...state, marks, nextKey: Math.max(state.nextKey, filled.nextKey), guessesFilled: count, guessesFrom: filled.guessesFrom };
}

/** The songs whose title holds the query, ignoring case and the query's outer spaces; every song for an empty query. */
export function filterSongs<T extends EditorSong>(songs: readonly T[], query: string): T[] {
  const wanted = query.trim().toLowerCase();
  return songs.filter((song) => song.title.toLowerCase().includes(wanted));
}

/** How many kept songs have something to fix. Zero also when there are no kept songs, which still cannot be saved. */
export function fixCount(state: ContentsEditorState, leftOut?: LeftOut): number {
  return editorNotes(state, leftOut).size;
}

/** The key of the first kept song, in table order, that has something to fix; null when none does. */
export function firstSongNeedingFix(state: ContentsEditorState, leftOut?: LeftOut): string | null {
  const notes = editorNotes(state, leftOut);
  return keptSongs(state, leftOut).find((song) => notes.has(song.key))?.key ?? null;
}

/** The song's title if its place in the table differs between the two states; null if not, or it is in neither. */
export function movedSongTitle(before: ContentsEditorState, after: ContentsEditorState, key: string): string | null {
  const was = editorSongs(before);
  const now = editorSongs(after);
  const from = was.findIndex((song) => song.key === key);
  const to = now.findIndex((song) => song.key === key);
  return from < 0 || to < 0 || from === to ? null : now[to].title;
}

/** The mark without its guess flag. */
function ordinary(mark: SongMark): SongMark {
  const plain: SongMark = { key: mark.key, page: mark.page, title: mark.title };
  if (mark.entryId !== undefined) plain.entryId = mark.entryId;
  return plain;
}

/** Marks still as the text guesser left them. */
export function guessCount(state: ContentsEditorState): number {
  return state.marks.filter((m) => m.guessed).length;
}

/** Where the guessed marks came from, for the lines that say so: the page text unless the table of contents gave them. */
export function guessSource(state: ContentsEditorState): SongStartsSource {
  return state.guessesFrom ?? 'pageText';
}

/** What the person has typed in a mark's "Starts on page" box and not yet committed. */
export interface PageDraft { key: string; text: string }

/** The page a typed "Starts on page" names, if it is a page of the PDF; null for anything else. */
export function draftPage(text: string, numPages: number): number | null {
  if (!/^\d{1,6}$/.test(text)) return null;
  const page = Number(text);
  return pageInPdf(page, numPages) ? page : null;
}

/**
 * The move a pending page draft stands for, as Enter would commit it: null when there is no draft, the draft is not a
 * page of the PDF, its mark is gone, or the mark is on that page already.
 */
export function pageDraftAction(state: ContentsEditorState, draft: PageDraft | null): ContentsEditorAction | null {
  if (!draft) return null;
  const page = draftPage(draft.text, state.numPages);
  const mark = state.marks.find((m) => m.key === draft.key);
  if (page === null || !mark || mark.page === page) return null;
  return { type: 'SET_PAGE', key: mark.key, page };
}

/**
 * A copy line with its `{name}` places filled, in one pass. A value goes in as it is: a failure's own message may hold
 * `$&` or `{reason}`, which a string replacement would read as a pattern.
 */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (place: string, name: string) => (
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : place
  ));
}

function tidyTitle(title: string): string {
  return title.replace(/\s+/g, ' ').trim();
}

function samePages(a: PageRange, b: PageRange): boolean {
  return a.first === b.first && a.last === b.last;
}

/**
 * The songs the marks describe, in page order. Each runs to the page before the next start. A seeded song whose
 * range is the one `initialEditor` gave it keeps the pages stored in the contents file; once the person changes
 * what bounds it, it takes the derived range.
 */
export function editorSongs(state: ContentsEditorState): EditorSong[] {
  const derived = rangesFromStarts(state.marks.map((m) => m.page), state.numPages);
  const baselineMarks = seedMarks(state.numPages, state.seeds);
  const baselineRanges = rangesFromStarts(baselineMarks.map((m) => m.page), state.numPages);
  const baseline = new Map<string, PageRange>();
  baselineMarks.forEach((m, i) => { if (m.entryId !== undefined) baseline.set(m.entryId, baselineRanges[i]); });
  const stored = new Map(state.seeds.map((s) => [s.entryId, s]));

  return state.marks.map((m, i): EditorSong => {
    const title = tidyTitle(m.title);
    const seed = m.entryId === undefined ? undefined : stored.get(m.entryId);
    const was = m.entryId === undefined ? undefined : baseline.get(m.entryId);
    if (m.entryId !== undefined && seed && was && samePages(was, derived[i])) {
      return { key: m.key, entryId: m.entryId, title, first: seed.first, last: seed.last };
    }
    const song: EditorSong = { key: m.key, title, first: derived[i].first, last: derived[i].last };
    if (m.entryId !== undefined) song.entryId = m.entryId;
    return song;
  });
}

/** The caller's test of a song the done button leaves out (catalogSkipLogic). A left-out song stays a mark, so it still
 *  bounds the song before it; it is not handed on as a song to save and nothing about it blocks the save. */
export type LeftOut = (song: EditorSong) => boolean;

/** The songs the done button hands on: every song, less the ones left out. */
export function keptSongs(state: ContentsEditorState, leftOut?: LeftOut): EditorSong[] {
  const songs = editorSongs(state);
  return leftOut ? songs.filter((song) => !leftOut(song)) : songs;
}

/** What is wrong with each mark, by mark key; a mark with nothing wrong is absent, and so is a song left out. */
export function editorNotes(state: ContentsEditorState, leftOut?: LeftOut): ReadonlyMap<string, readonly EditorNote[]> {
  const songs = keptSongs(state, leftOut);
  const notes = new Map<string, readonly EditorNote[]>();
  songs.forEach((song, i) => {
    const found: EditorNote[] = [];
    if (!song.title) found.push('noTitle');
    if (sameSongOnPages(songs.slice(0, i), song)) found.push('sameSong');
    if (found.length > 0) notes.set(song.key, found);
  });
  return notes;
}

/** At least one song to hand on, and nothing to fix. */
export function canSaveEditor(state: ContentsEditorState, leftOut?: LeftOut): boolean {
  return keptSongs(state, leftOut).length > 0 && editorNotes(state, leftOut).size === 0;
}

/**
 * Whether the done button is offered. With nothing to fix on screen it is, whatever page is typed: if that page would
 * make a note, pressing done applies it, shows the note and saves nothing, so the person sees why. With a note on
 * screen it is offered only when a pending page draft, applied as done applies it, leaves nothing to fix; a draft that
 * moves nothing, or would leave a note, does not offer it. Never with every song left out.
 */
export function canFinishEditor(state: ContentsEditorState, draft: PageDraft | null, leftOut?: LeftOut): boolean {
  if (canSaveEditor(state, leftOut)) return true;
  const move = pageDraftAction(state, draft);
  return move !== null && canSaveEditor(contentsEditorReducer(state, move), leftOut);
}

/** Whether the songs differ from the seeds in id, title or pages. The guesser's marks, every one still as it left
 *  them, are not the person's work: nothing to discard. */
export function isEditorDirty(state: ContentsEditorState): boolean {
  if (
    state.seeds.length === 0 &&
    state.marks.length > 0 &&
    state.marks.length === state.guessesFilled &&
    state.marks.every((m) => m.guessed)
  ) {
    return false;
  }
  const songs = editorSongs(state);
  if (songs.length !== state.seeds.length) return true;
  const stored = new Map(state.seeds.map((s) => [s.entryId, s]));
  return songs.some((song) => {
    const seed = song.entryId === undefined ? undefined : stored.get(song.entryId);
    return !seed || tidyTitle(seed.title) !== song.title || seed.first !== song.first || seed.last !== song.last;
  });
}

/** Seeds with no mark left: removed by the person, or not in the PDF at all. */
export function removedSeedCount(state: ContentsEditorState): number {
  const marked = new Set<string>();
  for (const m of state.marks) if (m.entryId !== undefined) marked.add(m.entryId);
  return state.seeds.filter((s) => !marked.has(s.entryId)).length;
}

/** A page picture's height at a width, in the page's proportions. */
export function thumbHeight(width: number, pageWidthPt: number, pageHeightPt: number): number {
  return Math.round((width * pageHeightPt) / pageWidthPt);
}

/** The pages shown under a row: the one before the song's start, the start, and the one after, those in the PDF. */
export function contextPages(page: number, numPages: number): number[] {
  return [page - 1, page, page + 1].filter((p) => pageInPdf(p, numPages));
}

/** The page the strip shows for a song: its start, or the page typed in its box if that is a page of the PDF. Null
 *  for a song that is gone. */
export function stripPage(state: ContentsEditorState, key: string, draft: PageDraft | null = null): number | null {
  const mark = state.marks.find((m) => m.key === key);
  if (!mark) return null;
  return (draft?.key === key ? draftPage(draft.text, state.numPages) : null) ?? mark.page;
}

/**
 * The strip's scroll position that brings a page into view, moving as little as it can: unchanged when the page is
 * already wholly in view; else the page's top at the strip's top when it is above, or its bottom at the strip's bottom
 * when it is below (its top, if it is taller than the strip). All in strip pixels.
 */
export function stripScrollTop(scrollTop: number, viewHeight: number, pageTop: number, pageHeight: number): number {
  const pageBottom = pageTop + pageHeight;
  if (pageTop >= scrollTop && pageBottom <= scrollTop + viewHeight) return scrollTop;
  if (pageTop < scrollTop || pageHeight >= viewHeight) return Math.max(0, pageTop);
  return Math.max(0, pageBottom - viewHeight);
}

/** A piece of the windowed songs table: a row that is mounted, or the room the rows between take, unmounted. */
export type RowPiece = { kind: 'row'; index: number } | { kind: 'gap'; from: number; height: number };

/**
 * Which rows of a long table to mount. `heights` is each row's height (measured, or a guess); `view` is the part of the
 * table on screen, in table pixels. The rows within `overscan` of it are mounted, and every `pinned` row (the one with
 * the focus, the one being shown); the rest collapse into gaps of their height, so the scroll length stays right.
 * Before the table has been measured (`view.height` 0) the first `firstRows` are mounted.
 */
export function windowRows(
  heights: readonly number[],
  view: { top: number; height: number },
  overscan: number,
  firstRows: number,
  pinned: Iterable<number> = [],
): RowPiece[] {
  const shown = heights.map(() => false);
  if (view.height <= 0) {
    for (let i = 0; i < Math.min(heights.length, firstRows); i += 1) shown[i] = true;
  } else {
    const from = view.top - overscan;
    const to = view.top + view.height + overscan;
    let top = 0;
    for (let i = 0; i < heights.length && top < to; i += 1) {
      const bottom = top + heights[i];
      if (bottom > from) shown[i] = true;
      top = bottom;
    }
  }
  for (const i of pinned) if (i >= 0 && i < heights.length) shown[i] = true;
  const pieces: RowPiece[] = [];
  heights.forEach((height, index) => {
    const last = pieces[pieces.length - 1];
    if (shown[index]) pieces.push({ kind: 'row', index });
    else if (last?.kind === 'gap') pieces[pieces.length - 1] = { ...last, height: last.height + height };
    else pieces.push({ kind: 'gap', from: index, height });
  });
  return pieces;
}

/**
 * The index of the first row in view: the first of `count` rows whose bottom edge (`bottomOf(i)`, in viewport
 * pixels) is below the list's top edge. Rows are in page order, so measuring stops at the row found. Null for none.
 */
export function firstRowInView(count: number, bottomOf: (index: number) => number, listTop: number): number | null {
  for (let i = 0; i < count; i += 1) {
    if (bottomOf(i) > listTop) return i;
  }
  return null;
}

/**
 * The list's scroll position that puts a row back where it was on screen after content was added above it (guessed
 * songs filling in, a taller header): `before` and `after` are the row's top edge in the viewport. A list at its top
 * stays there: the person is looking at page 1, and the new songs should show from the top.
 */
export function anchoredScrollTop(scrollTop: number, before: number, after: number): number {
  if (scrollTop <= 0) return 0;
  return Math.max(0, scrollTop + (after - before));
}

/**
 * Whether the PDF viewer's ⋯ menu may offer "Edit songs in this PDF" for the open chart's shelf row: an uploaded PDF on
 * a connected store, not while following. A song of a PDF with many songs needs its entry id (without it the editor
 * would not know which PDF's contents file to rewrite); a one-chart PDF is split into songs.
 */
export function offersEditSongs(
  row: Pick<SongSummary, 'format' | 'pdf_file_id' | 'pdf_pages' | 'collection_id' | 'collection_entry_id'> | undefined,
  ctx: { following: boolean; connected: boolean },
): boolean {
  if (!row || ctx.following || !ctx.connected || !isUploadedPdfSong(row)) return false;
  if (row.pdf_pages !== undefined || row.collection_id !== undefined) {
    return !!row.collection_id && !!row.collection_entry_id;
  }
  return true;
}
