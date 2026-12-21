// Chart import's contents editor: the songs of a PDF as a table, one row per song with its title and the page it
// starts on, and the PDF's pages beside it from 1024 px. A thin shell over contentsEditorLogic: the history reducer
// holds the marks and the steps Undo goes back through, this draws them. Thumbnails are drawn on the device from the
// blob URL the caller passes (the caller owns and revokes it).
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import copy from '@/content/manySongsPdf.json';
import { useSongStartGuesses } from '@/hooks/useSongStartGuesses';
import { useWideLayout } from '@/hooks/useWideLayout';
import { drawPageThumb, loadThumbDoc, type ThumbDoc } from '@/services/pdfPageThumb';
import type { SongStartsFound } from '@/services/pdfSongStartsReading';
import {
  anchoredScrollTop, canFinishEditor, canSaveEditor, canUndo, contentsEditorReducer, editorNotes, editorSongs, fill,
  filterSongs, firstRowInView, firstSongNeedingFix, fixCount, guessCount, guessSource, historyReducer, initialHistory,
  isEditorDirty, movedSongTitle, pageDraftAction, removedSeedCount, stripPage,
  type ContentsEditorAction, type ContentsEditorState, type EditorSeed, type EditorSong, type LeftOut, type PageDraft,
} from '@/utils/contentsEditorLogic';
import { catalogLeftOut, leftOutLine } from '@/utils/catalogSkipLogic';
import type { CatalogTitleIndex } from '@/utils/importReviewLogic';
import { AddSongRow, type AddSongFields } from './ContentsEditorAddSongRow';
import { ContentsEditorClearGuesses, ContentsEditorGuessBar, ContentsEditorGuessLine } from './ContentsEditorGuessBar';
import { PageStrip, type PageSize } from './ContentsEditorPageStrip';
import { BUTTON, INPUT, type RowField, type SongRowHandlers } from './ContentsEditorSongRow';
import { SongsTable, type TableRow } from './ContentsEditorSongsTable';
import { Modal } from './Modal';

const text = copy.editor;

export interface ContentsEditorDialogProps {
  /** A blob: URL of the whole PDF. The caller owns it; the dialog never revokes it. */
  pdfUrl: string;
  pdfTitle: string;
  /** The songs already in the contents file, `[]` for a PDF with none. Read once, when the PDF has opened. */
  seeds: readonly EditorSeed[];
  /** `editor.use` or `editor.save`. */
  doneLabel: string;
  /** The caller's lines above the buttons: warnings, a save error. */
  notice?: ReactNode;
  /** The caller is saving: every control is disabled. */
  busy?: boolean;
  /** The hosted catalog by title. A newly marked song it already has is shown left out and is not handed to `onDone`
   *  as a song. Absent: nothing is left out. */
  catalog?: CatalogTitleIndex;
  /** The seeds are not saved anywhere yet (the import list's own marks): one the catalog has is left out too. */
  skipSeeds?: boolean;
  onCancel: () => void;
  /** `songs`: the songs to save or import. `marked`: every song in page order, the left-out ones flagged. */
  onDone: (songs: EditorSong[], numPages: number, marked: MarkedSong[]) => void;
  /** Seams for tests. */
  loadDoc?: typeof loadThumbDoc;
  drawThumb?: typeof drawPageThumb;
}

/** A song as marked: `leftOut` when the catalog already has it, so it is not saved or imported. */
export type MarkedSong = EditorSong & { leftOut?: true };

/** Letter, for a PDF whose first page will not give its size. */
const LETTER: PageSize = { widthPt: 612, heightPt: 792 };

/** Where to put the focus after a change: a control of a song's row (scrolled to first when `scroll`), or an element. */
type FocusWant = { key: string; field: RowField; scroll?: boolean } | { element: Element };

function release(doc: ThumbDoc): void {
  void doc.destroy().catch(() => {});
}

type Opened = { url: string; status: 'ready'; doc: ThumbDoc; base: PageSize } | { url: string; status: 'failed' };

export function ContentsEditorDialog({
  pdfUrl, pdfTitle, seeds, doneLabel, notice, busy = false, catalog, skipSeeds = false, onCancel, onDone,
  loadDoc = loadThumbDoc, drawThumb = drawPageThumb,
}: ContentsEditorDialogProps) {
  const [opened, setOpened] = useState<Opened | null>(null);

  useEffect(() => {
    let cancelled = false;
    let held: ThumbDoc | null = null;
    loadDoc(pdfUrl)
      .then(async (doc) => {
        held = doc;
        if (cancelled) { release(doc); held = null; return; }
        if (!(doc.numPages >= 1)) { release(doc); held = null; setOpened({ url: pdfUrl, status: 'failed' }); return; }
        const base = await doc.pageSize(1).catch(() => LETTER);
        if (!cancelled) setOpened({ url: pdfUrl, status: 'ready', doc, base });
      })
      .catch(() => { if (!cancelled) setOpened({ url: pdfUrl, status: 'failed' }); });
    return () => {
      cancelled = true;
      if (held) release(held);
    };
  }, [pdfUrl, loadDoc]);

  const current = opened && opened.url === pdfUrl ? opened : null;
  if (current && current.status === 'ready') {
    return (
      <EditorBody
        doc={current.doc} base={current.base} pdfTitle={pdfTitle} seeds={seeds} doneLabel={doneLabel} notice={notice}
        busy={busy} catalog={catalog} skipSeeds={skipSeeds} onCancel={onCancel} onDone={onDone} drawThumb={drawThumb}
      />
    );
  }
  return <PlainView pdfTitle={pdfTitle} message={current ? text.openFailed : text.loading} onCancel={onCancel} />;
}

function Frame({ titleId, onClose, children }: { titleId: string; onClose: () => void; children: ReactNode }) {
  return (
    <Modal
      onClose={onClose} titleId={titleId} closeOnBackdropClick={false}
      backdropClassName="fixed inset-0 z-50 bg-panel"
      panelClassName="flex h-full w-full flex-col overflow-hidden text-ink-strong"
    >
      {children}
    </Modal>
  );
}

/** The dialog while the PDF opens, or when it cannot be opened: a heading, one line and Cancel. */
function PlainView({ pdfTitle, message, onCancel }: { pdfTitle: string; message: string; onCancel: () => void }) {
  const headingId = useId();
  return (
    <Frame titleId={headingId} onClose={onCancel}>
      <div className="shrink-0 border-b-2 border-line p-3">
        <h2 id={headingId} className="text-lg font-bold">{fill(text.heading, { pdf: pdfTitle })}</h2>
      </div>
      <div className="min-h-0 flex-1 p-3" role="status">{message}</div>
      <div className="shrink-0 border-t-2 border-line p-3">
        <button type="button" onClick={onCancel} className={`${BUTTON} w-full`}>{text.cancel}</button>
      </div>
    </Frame>
  );
}

interface EditorBodyProps {
  doc: ThumbDoc;
  base: PageSize;
  pdfTitle: string;
  seeds: readonly EditorSeed[];
  doneLabel: string;
  notice?: ReactNode;
  busy: boolean;
  catalog?: CatalogTitleIndex;
  skipSeeds: boolean;
  onCancel: () => void;
  onDone: ContentsEditorDialogProps['onDone'];
  drawThumb: typeof drawPageThumb;
}

/** Every song with the left-out ones flagged, and the ones to hand on. */
function sortSongs(songs: readonly EditorSong[], leftOut: LeftOut | undefined): { kept: EditorSong[]; marked: MarkedSong[] } {
  const marked = songs.map((song): MarkedSong => (leftOut?.(song) ? { ...song, leftOut: true } : song));
  return { kept: songs.filter((_, i) => !marked[i].leftOut), marked };
}

function EditorBody({ doc, base, pdfTitle, seeds, doneLabel, notice, busy, catalog, skipSeeds, onCancel, onDone, drawThumb }: EditorBodyProps) {
  const headingId = useId();
  const numPages = doc.numPages;
  const wide = useWideLayout();
  const [history, dispatch] = useReducer(historyReducer, undefined, () => initialHistory(numPages, seeds));
  const state = history.present;
  // What the handlers read: the state as last drawn. A handler that sends several actions works on its own copy.
  const current = useRef(state);
  useLayoutEffect(() => { current.current = state; }, [state]);
  const scrollRef = useRef<HTMLDivElement>(null);

  // A PDF with no songs yet is read for song titles. The fill adds songs above what the person is looking at and a
  // taller header: one row's place on screen is taken before it and put back after it (Safari does not anchor the
  // scroll itself). The row with the focus, else the first in view.
  const scrollAnchor = useRef<{ row: Element; top: number } | null>(null);
  const fillGuesses = useCallback((found: SongStartsFound) => {
    const scroller = scrollRef.current;
    if (scroller) {
      const rows = scroller.querySelectorAll('[data-song-key]');
      const inView = firstRowInView(rows.length, (i) => rows[i].getBoundingClientRect().bottom, scroller.getBoundingClientRect().top);
      const focused = document.activeElement?.closest('[data-song-key]');
      const row = focused && scroller.contains(focused) ? focused : inView === null ? null : rows[inView];
      scrollAnchor.current = row ? { row, top: row.getBoundingClientRect().top } : null;
    }
    dispatch({ type: 'FILL_GUESSES', guesses: found.starts, from: found.from });
  }, []);
  const lookingForTitles = useSongStartGuesses(doc, seeds.length === 0, fillGuesses);
  // Runs in the commit that shows the filled guesses, and in no other: the reducer fills once.
  useLayoutEffect(() => {
    const anchor = scrollAnchor.current;
    scrollAnchor.current = null;
    const scroller = scrollRef.current;
    if (!anchor || !scroller || !anchor.row.isConnected) return;
    const next = anchoredScrollTop(scroller.scrollTop, anchor.top, anchor.row.getBoundingClientRect().top);
    if (next !== scroller.scrollTop) scroller.scrollTop = next;
  }, [state.guessesFilled]);

  // The page typed in one row's box and not committed: the ref is what a handler reads at once, the state is what the
  // row and the done button are drawn from. Only `writeDraft` sets them.
  const draftRef = useRef<PageDraft | null>(null);
  const [draft, setDraft] = useState<PageDraft | null>(null);
  const writeDraft = useCallback((next: PageDraft | null) => { draftRef.current = next; setDraft(next); }, []);
  const [query, setQuery] = useState('');
  // The add row's text, held here so it survives the row moving when the width crosses 1024 px.
  const [addFields, setAddFields] = useState<AddSongFields>({ title: '', page: '', focused: null });
  const [moved, setMoved] = useState('');
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [want, setWant] = useState<FocusWant | null>(null);
  // The page the strip (from 1024 px) is asked to bring into view.
  const [stripShow, setStripShow] = useState<{ page: number; n: number } | null>(null);
  const wideNow = useRef(wide);
  useLayoutEffect(() => { wideNow.current = wide; }, [wide]);
  const startPages = useMemo(() => new Set(state.marks.map((m) => m.page)), [state]);

  // Derived once per state, never per row.
  const leftOut = useMemo(() => (catalog ? catalogLeftOut(catalog, { unsavedSeeds: skipSeeds }) : undefined), [catalog, skipSeeds]);
  const songs = useMemo(() => editorSongs(state), [state]);
  const sorted = useMemo(() => sortSongs(songs, leftOut), [songs, leftOut]);
  const notes = useMemo(() => editorNotes(state, leftOut), [state, leftOut]);
  const rows = useMemo<TableRow[]>(() => {
    const shown = new Set(filterSongs(sorted.marked, query).map((song) => song.key));
    return state.marks.flatMap((mark, i) => (shown.has(mark.key)
      ? [{ mark, song: sorted.marked[i], leftOut: sorted.marked[i].leftOut === true }]
      : []));
  }, [state, sorted, query]);
  const shownRows = useRef(rows);
  useLayoutEffect(() => { shownRows.current = rows; }, [rows]);
  // Nothing to fix on screen: offered, and a typed page that would make a note is applied and shown by `finish`. A note
  // on screen: offered only when the typed page, applied, would clear it (canFinishEditor).
  // Never with every song left out: there is nothing to hand on.
  const canSave = (sorted.kept.length > 0 && notes.size === 0) || (draft !== null && canFinishEditor(state, draft, leftOut));
  const toFix = fixCount(state, leftOut);

  /**
   * Sends `actions` in order, after the page typed in a row's box and not committed (a phone does not leave the box
   * when a button is tapped), unless that row is `dropDraftOf`. True when the song `movedKey` changed place in the
   * table, which the status line then says.
   */
  const apply = useCallback((actions: readonly ContentsEditorAction[], movedKey?: string, dropDraftOf?: string): boolean => {
    const before = current.current;
    let after: ContentsEditorState = before;
    const pending = draftRef.current;
    const all = [...actions];
    if (pending) {
      writeDraft(null);
      const flush = pending.key === dropDraftOf ? null : pageDraftAction(before, pending);
      if (flush) all.unshift(flush);
    }
    for (const action of all) {
      after = contentsEditorReducer(after, action);
      dispatch(action);
    }
    current.current = after;
    const title = movedKey === undefined ? null : movedSongTitle(before, after, movedKey);
    setMoved(title ? fill(copy.editor.moved, { title }) : '');
    return title !== null;
  }, [writeDraft]);

  /** From 1024 px, scrolls the strip to the song's page. */
  const follow = useCallback((key: string) => {
    if (!wideNow.current) return;
    const page = stripPage(current.current, key, draftRef.current);
    if (page !== null) setStripShow((was) => ({ page, n: (was?.n ?? 0) + 1 }));
  }, []);

  /**
   * Adds a song with `action` (one step). From 1024 px the strip shows its pages, so its own pages do not open under
   * it: the song whose pages were shown stays so, and the strip scrolls to the new song. Returns its key.
   */
  const addWith = useCallback((action: ContentsEditorAction): string | null => {
    const shownBefore = current.current.openKey;
    apply([action]);
    const key = current.current.openKey;
    if (!key || key === shownBefore) return null;
    if (wideNow.current) {
      apply([shownBefore ? { type: 'OPEN', key: shownBefore } : { type: 'CLOSE' }]);
      follow(key);
    }
    return key;
  }, [apply, follow]);

  const on = useMemo<SongRowHandlers>(() => ({
    setTitle: (key, title) => { apply([{ type: 'SET_TITLE', key, title }]); },
    typePage: (key, value) => {
      const pending = draftRef.current;
      if (pending && pending.key !== key) apply([]);
      writeDraft({ key, text: value });
    },
    commitPage: (key, enter, to) => {
      const pending = draftRef.current;
      if (!pending || pending.key !== key) return;
      // The row moves only now, when the person is done typing, never on each digit. A draft that is not a page of
      // this PDF is dropped, and the box shows the song's page again.
      const movedRow = apply([], key);
      // A row that changed place keeps the focus where the person put it: in its page box after Enter or a tap on
      // nothing, else on the control they went to.
      if (movedRow) setWant(enter || !to ? { key, field: 'page' } : { element: to });
    },
    stepPage: (key, delta) => {
      // From the page typed in its box, if one is: the step applies it.
      const pending = draftRef.current;
      const typed = pending?.key === key ? pageDraftAction(current.current, pending) : null;
      const page = typed?.type === 'SET_PAGE' ? typed.page : current.current.marks.find((m) => m.key === key)?.page;
      if (page === undefined) return;
      apply([{ type: 'SET_PAGE', key, page: page + delta }], key, key);
      setWant({ key, field: delta < 0 ? 'earlier' : 'later' });
    },
    togglePages: (key) => {
      apply([current.current.openKey === key ? { type: 'CLOSE' } : { type: 'OPEN', key }]);
      follow(key);
    },
    remove: (key) => {
      const shown = shownRows.current;
      const at = shown.findIndex((r) => r.mark.key === key);
      const next = shown[at + 1] ?? shown[at - 1];
      apply([{ type: 'REMOVE', key }], undefined, key);
      // The row goes with the focus in it: the focus moves to the row that takes its place.
      setWant(next ? { key: next.mark.key, field: 'title' } : { element: document.getElementById(headingId)! });
    },
    focusIn: (key) => setFocusKey(key),
    follow,
    startHere: (page) => {
      const key = addWith({ type: 'ADD_ON_PAGE', page });
      if (!key) return;
      // The new song has no title yet: a filter would hide it.
      setQuery('');
      setWant({ key, field: 'title', scroll: true });
    },
    focusOut: (key) => {
      setFocusKey((was) => (was === key ? null : was));
      setWant((was) => (was && 'key' in was && was.key === key && wantDone.current === was ? null : was));
    },
  }), [apply, writeDraft, headingId, follow, addWith]);

  // After a change, put the focus where `want` says, once the row is drawn (a wanted row is always mounted).
  // A want stays set (it pins its row) until the row loses the focus; it is acted on once.
  const wantDone = useRef<FocusWant | null>(null);
  useLayoutEffect(() => {
    if (!want || wantDone.current === want) return;
    wantDone.current = want;
    let target: Element | null = null;
    if ('element' in want) {
      target = want.element.isConnected ? want.element : null;
    } else {
      const row = scrollRef.current?.querySelector(`[data-song-key="${want.key}"]`);
      const field = row?.querySelector<HTMLElement>(`[data-field="${want.field}"]`);
      // A step to the first or last page disables its own button: the page box takes the focus.
      target = field && !(field as HTMLButtonElement).disabled ? field : row?.querySelector('[data-field="page"]') ?? null;
      if (target && want.scroll) target.scrollIntoView({ block: 'center' });
    }
    if (target instanceof HTMLElement && document.activeElement !== target) target.focus();
  }, [want]);

  const pinned = useMemo(() => {
    const keys: string[] = [];
    if (focusKey) keys.push(focusKey);
    if (want && 'key' in want) keys.push(want.key);
    return keys;
  }, [focusKey, want]);

  const requestCancel = () => {
    if (busy) return;
    const move = pageDraftAction(state, draftRef.current);
    if ((move !== null || isEditorDirty(state)) && !confirm(text.discard)) return;
    onCancel();
  };

  const finish = () => {
    const move = pageDraftAction(state, draftRef.current);
    if (!move) { onDone(sorted.kept, numPages, sorted.marked); return; }
    const flushed = contentsEditorReducer(state, move);
    apply([]);
    // The button is offered only when the move leaves nothing to fix (canFinishEditor); checked again here, so a move
    // that does leave something shows its notes and saves nothing.
    if (canSaveEditor(flushed, leftOut)) {
      const after = sortSongs(editorSongs(flushed), leftOut);
      onDone(after.kept, numPages, after.marked);
    }
  };

  const clearGuesses = () => {
    apply([{ type: 'CLEAR_GUESSES' }]);
    // The button goes with the last guess: the focus moves to the heading, not to the page behind the dialog.
    document.getElementById(headingId)?.focus();
  };

  const addSong = (title: string, page: number) => {
    // A filter the new song does not match would hide it.
    if (filterSongs([{ key: '', title, first: page, last: page }], query).length === 0) setQuery('');
    addWith({ type: 'ADD_SONG', title, page });
  };

  const undo = () => {
    setMoved('');
    // A page typed and not committed is the last change: Undo takes only it away.
    const lastStep = draftRef.current ? !canUndo(history) : history.past.length === 1;
    if (draftRef.current) writeDraft(null); else dispatch({ type: 'UNDO' });
    // With nothing left to undo the button goes off with the focus in it: the focus moves to the heading.
    if (lastStep) document.getElementById(headingId)?.focus();
  };

  const showFix = () => {
    const key = firstSongNeedingFix(state, leftOut);
    if (!key) return;
    if (!rows.some((r) => r.mark.key === key)) setQuery('');
    setWant({ key, field: 'title', scroll: true });
  };

  const count = songs.length === 0 ? text.count.none : songs.length === 1 ? text.count.one : fill(text.count.many, { count: songs.length });
  const leftOutCountLine = leftOutLine(sorted.marked.length - sorted.kept.length);
  const removed = removedSeedCount(state);
  const removedLine = removed === 0 ? null : removed === 1 ? text.removedWarning.one : fill(text.removedWarning.many, { count: removed });

  const guessCountNow = guessCount(state);
  // Mounted from the start, so a screen reader announces each move. It sits in a row whose height other things set
  // and is cut to one line, so nothing moves when it fills.
  const movedLine = <p role="status" data-moved className="min-w-0 truncate text-sm text-ink-muted">{moved}</p>;
  const countLine = <p role="status" className="shrink-0 text-sm font-medium">{count}</p>;
  const leftOutStatus = leftOutCountLine && <p role="status" className="text-sm text-ink-muted">{leftOutCountLine}</p>;
  const findBox = (
    <input
      type="search" value={query} disabled={busy} aria-label={text.find} placeholder={text.find}
      onChange={(e) => setQuery(e.target.value)} className={`${INPUT} ${wide ? 'max-w-sm' : ''}`}
    />
  );
  const undoButton = (
    <button
      type="button" onClick={undo} disabled={busy || (!canUndo(history) && draft === null)} className={`${BUTTON} shrink-0 whitespace-nowrap`}
    >
      {text.undo}
    </button>
  );
  const cancelButton = (width: string) => (
    <button type="button" onClick={requestCancel} disabled={busy} className={`${BUTTON} shrink-0 whitespace-nowrap ${width}`}>{text.cancel}</button>
  );
  const doneButton = (width: string) => (
    <button
      type="button" onClick={finish} disabled={busy || !canSave || lookingForTitles}
      className={`${BUTTON} whitespace-nowrap bg-accent-tint font-medium ${width}`}
    >
      {doneLabel}
    </button>
  );
  const addRow = <AddSongRow numPages={numPages} busy={busy} fields={addFields} onFields={setAddFields} onAdd={addSong} />;

  return (
    <Frame titleId={headingId} onClose={requestCancel}>
      <div className="shrink-0 space-y-2 border-b-2 border-line p-3">
        {/* The first thing to take focus when the dialog opens, so a phone's keyboard does not. */}
        <h2 id={headingId} tabIndex={0} className="text-lg font-bold">{fill(text.heading, { pdf: pdfTitle })}</h2>
        {wide ? (
          <>
            <p className="text-sm text-ink-muted">{text.hintTable}</p>
            <div data-status-lines className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              {countLine}
              {leftOutStatus}
              <ContentsEditorGuessLine looking={lookingForTitles} count={guessCountNow} from={guessSource(state)} />
            </div>
            <div data-find-row className="flex items-center gap-2">
              {findBox}
              <ContentsEditorClearGuesses count={guessCountNow} busy={busy} onClear={clearGuesses} className="shrink-0" />
              {movedLine}
            </div>
          </>
        ) : (
          <>
            {/* The count stays; the lines below scroll away with the table. */}
            <div className="flex min-w-0 items-baseline gap-x-4">{countLine}{movedLine}</div>
            {findBox}
          </>
        )}
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
            {!wide && (
              <div className="space-y-2 p-3">
                <p className="text-sm text-ink-muted">{text.hintTable}</p>
                {leftOutStatus}
                <ContentsEditorGuessBar looking={lookingForTitles} count={guessCountNow} from={guessSource(state)} busy={busy} onClear={clearGuesses} />
              </div>
            )}
            <SongsTable
              rows={rows} notes={notes} guessFrom={guessSource(state)} openKey={state.openKey} draft={draft} startPages={startPages} pinned={pinned}
              numPages={numPages} busy={busy} wide={wide} doc={doc} base={base} drawThumb={drawThumb} scrollRef={scrollRef} on={on}
            />
            {!wide && addRow}
          </div>
          {wide && <div className="shrink-0 border-t-2 border-line">{addRow}</div>}
        </div>
        {wide && (
          <PageStrip
            doc={doc} base={base} numPages={numPages} songs={sorted.marked} drawThumb={drawThumb} busy={busy}
            onStartHere={on.startHere} show={stripShow}
          />
        )}
      </div>
      <div className="shrink-0 space-y-2 border-t-2 border-line p-3">
        {state.marks.length === 0 && <p role="status" className="text-sm text-ink-muted">{text.notes.noSongs}</p>}
        {state.marks.length > 0 && sorted.kept.length === 0 && <p role="status" className="text-sm text-ink-muted">{text.leftOut.all}</p>}
        {/* The status line is mounted from the start and only its text changes, so its first line is announced.
            With nothing to fix it and its row take no room. */}
        <div data-fix-row className={toFix > 0 ? 'flex items-center justify-between gap-2' : 'contents'}>
          <p role="status" className={toFix > 0 ? 'text-sm text-danger' : 'sr-only'}>
            {toFix === 0 ? '' : toFix === 1 ? text.needsFix.one : fill(text.needsFix.many, { count: toFix })}
          </p>
          {toFix > 0 && <button type="button" disabled={busy} onClick={showFix} className={`${BUTTON} shrink-0`}>{text.needsFix.show}</button>}
        </div>
        {removedLine && <p role="status" className="text-sm text-danger">{removedLine}</p>}
        {notice}
        {wide ? (
          <div data-done-row className="flex justify-end gap-2">
            {cancelButton('w-56')}
            {undoButton}
            {doneButton('w-56')}
          </div>
        ) : (
          // One line: Undo and Cancel at their own width, done taking the rest. Only if the labels cannot fit
          // does the Cancel and done pair wrap under Undo.
          <div data-done-row className="flex flex-wrap gap-2">
            {undoButton}
            <div className="flex min-w-0 flex-[1_1_auto] gap-2">
              {cancelButton('')}
              {doneButton('flex-1')}
            </div>
          </div>
        )}
      </div>
    </Frame>
  );
}
