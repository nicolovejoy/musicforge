// Chart import's contents editor: a PDF's pages as a vertical list of thumbnails where a tap says "a song starts
// here" and opens a title box. A thin shell over contentsEditorLogic: the reducer holds the marks, this draws them.
// Thumbnails are drawn on the device from the blob URL the caller passes (the caller owns and revokes it); only the
// rows near the viewport hold a canvas, so a 400-page PDF holds a handful.
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { MouseEvent, ReactNode, RefObject } from 'react';
import copy from '@/content/manySongsPdf.json';
import { useNearViewport } from '@/hooks/useNearViewport';
import { useSongStartGuesses } from '@/hooks/useSongStartGuesses';
import { drawPageThumb, loadThumbDoc, type ThumbDoc } from '@/services/pdfPageThumb';
import type { SongStartsFound, SongStartsSource } from '@/services/pdfSongStartsReading';
import {
  anchoredScrollTop, firstRowInView,
  canFinishEditor, canSaveEditor, contentsEditorReducer, draftPage, editorNotes, editorSongs, fill, guessCount, guessSource, initialEditor, isEditorDirty,
  pageDraftAction,
  removedSeedCount, thumbBox,
  type ContentsEditorAction, type EditorNote, type EditorSeed, type EditorSong, type LeftOut, type PageDraft, type SongMark,
} from '@/utils/contentsEditorLogic';
import { catalogLeftOut, leftOutLine } from '@/utils/catalogSkipLogic';
import type { CatalogTitleIndex } from '@/utils/importReviewLogic';
import { ContentsEditorGuessBar } from './ContentsEditorGuessBar';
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

interface PageSize { widthPt: number; heightPt: number }
/** Letter, for a PDF whose first page will not give its size. */
const LETTER: PageSize = { widthPt: 612, heightPt: 792 };
/** Wide enough for a 360 px thumbnail before the list has been measured. */
const FIRST_LIST_WIDTH = 392;

type Focus = 'title' | 'page' | null;
type Send = (action: ContentsEditorAction, focus: Focus) => void;
/** The open block's uncommitted "Starts on page", held by the body so the done button and Cancel can see it. `write`
 *  also redraws the body: whether done is offered depends on the page typed. */
interface DraftBox { read: () => PageDraft | null; write: (draft: PageDraft | null) => void }
/** The actions that change which song is open, or may remove the open one: a pending page draft is applied before
 *  them (before CLEAR_GUESSES, so a guess whose page was just corrected is an ordinary song and stays). */
const OPENS_ANOTHER: ReadonlySet<ContentsEditorAction['type']> = new Set(['TAP_PAGE', 'OPEN', 'CLOSE', 'ADD_ON_PAGE', 'CLEAR_GUESSES']);

interface Block {
  mark: SongMark; song: EditorSong; notes: readonly EditorNote[]; open: boolean; guessFrom: SongStartsSource;
  /** The catalog already has it: shown with its note, not saved. */
  leftOut: boolean;
}
const NO_BLOCKS: readonly Block[] = [];

const BUTTON = 'min-h-11 min-w-11 px-3 border-2 border-line text-ink-strong disabled:opacity-50';
const INPUT = 'min-h-11 w-full px-3 bg-surface border-2 border-line text-ink-strong rounded-none disabled:opacity-50';

function pagesLine(song: EditorSong): string {
  return fill(song.first === song.last ? copy.versionPages.one : copy.versionPages.many, { first: song.first, last: song.last });
}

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
  const [state, dispatch] = useReducer(contentsEditorReducer, undefined, () => initialEditor(numPages, seeds));
  // A PDF with no songs yet is read for song titles. `dispatch`, not `send`: a fill moves no focus and flushes no page draft.
  // The fill adds songs above what the person is looking at and a taller header: one row's place on screen is taken
  // before it and put back after it (Safari does not anchor the scroll itself). The open song's row, else the first in view.
  const listRef = useRef<HTMLDivElement>(null);
  const scrollAnchor = useRef<{ row: Element; top: number } | null>(null);
  const fillGuesses = useCallback((found: SongStartsFound) => {
    const list = listRef.current;
    if (list) {
      const rows = list.querySelectorAll('[data-page]');
      const inView = firstRowInView(rows.length, (i) => rows[i].getBoundingClientRect().bottom, list.getBoundingClientRect().top);
      const row = list.querySelector('[data-open-input]')?.closest('[data-page]') ?? (inView === null ? null : rows[inView]);
      scrollAnchor.current = row ? { row, top: row.getBoundingClientRect().top } : null;
    }
    dispatch({ type: 'FILL_GUESSES', guesses: found.starts, from: found.from });
  }, []);
  const lookingForTitles = useSongStartGuesses(doc, seeds.length === 0, fillGuesses);
  // Runs in the commit that shows the filled guesses, and in no other: the reducer fills once.
  useLayoutEffect(() => {
    const anchor = scrollAnchor.current;
    scrollAnchor.current = null;
    const list = listRef.current;
    if (!anchor || !list || !anchor.row.isConnected) return;
    const next = anchoredScrollTop(list.scrollTop, anchor.top, anchor.row.getBoundingClientRect().top);
    if (next !== list.scrollTop) list.scrollTop = next;
  }, [state.guessesFilled]);
  const pendingFocus = useRef<Focus>(null);
  // The page typed and not committed, twice: the ref is what a handler reads at once, the state is what the done
  // button is drawn from. Only `draftBox.write` sets them.
  const pageDraft = useRef<PageDraft | null>(null);
  const [typedPage, setTypedPage] = useState<PageDraft | null>(null);
  const draftBox = useMemo<DraftBox>(() => ({
    read: () => pageDraft.current,
    write: (draft) => { pageDraft.current = draft; setTypedPage(draft); },
  }), []);
  const [listWidth, setListWidth] = useState(FIRST_LIST_WIDTH);
  const [goTo, setGoTo] = useState('');

  // Derived once per state, never per row.
  const leftOut = useMemo(() => (catalog ? catalogLeftOut(catalog, { unsavedSeeds: skipSeeds }) : undefined), [catalog, skipSeeds]);
  const songs = useMemo(() => editorSongs(state), [state]);
  const sorted = useMemo(() => sortSongs(songs, leftOut), [songs, leftOut]);
  const notes = useMemo(() => editorNotes(state, leftOut), [state, leftOut]);
  // Nothing to fix on screen: offered, and a typed page that would make a note is applied and shown by `finish`. A note
  // on screen: offered only when the typed page, applied, would clear it (canFinishEditor).
  // Never with every song left out: there is nothing to hand on.
  const canSave = (sorted.kept.length > 0 && notes.size === 0) || (typedPage !== null && canFinishEditor(state, typedPage, leftOut));
  const leftOutCount = sorted.marked.length - sorted.kept.length;
  const removed = removedSeedCount(state);
  const blocksByPage = useMemo(() => {
    const songByKey = new Map(sorted.marked.map((s) => [s.key, s]));
    const byPage = new Map<number, Block[]>();
    for (const mark of state.marks) {
      const song = songByKey.get(mark.key);
      if (!song) continue;
      const block: Block = {
        mark, song, notes: notes.get(mark.key) ?? [], open: state.openKey === mark.key, guessFrom: guessSource(state),
        leftOut: song.leftOut === true,
      };
      const onPage = byPage.get(mark.page);
      if (onPage) onPage.push(block); else byPage.set(mark.page, [block]);
    }
    return byPage;
  }, [state, sorted, notes]);

  const send = useCallback<Send>((action, focus) => {
    pendingFocus.current = focus;
    // Another song opened, or the open one closed, while a page was typed and not committed (a phone does not leave
    // the box when something else is tapped): the page is applied first, as leaving the box would have; a draft that
    // is not a page of the PDF is dropped. The open block's own commit, Remove and Another clear the draft before this.
    const pending = draftBox.read();
    if (pending && OPENS_ANOTHER.has(action.type)) {
      draftBox.write(null);
      const page = draftPage(pending.text, numPages);
      if (page !== null) dispatch({ type: 'SET_PAGE', key: pending.key, page });
    }
    dispatch(action);
  }, [numPages, draftBox]);

  // After a change that opens or moves a mark, put the cursor where the person is typing.
  useEffect(() => {
    const want = pendingFocus.current;
    if (!want) return;
    pendingFocus.current = null;
    const input = listRef.current?.querySelector<HTMLInputElement>(`[data-open-input="${want}"]`);
    if (!input) return;
    input.focus();
    if (want === 'page') input.setSelectionRange(input.value.length, input.value.length);
  }, [state]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => { if (list.clientWidth > 0) setListWidth(list.clientWidth); };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  // A page typed and not yet committed: a phone's number pad has no Return, and tapping a button does not leave the box.
  const draftMove = () => pageDraftAction(state, draftBox.read());

  const requestCancel = () => {
    if (busy) return;
    const move = draftMove();
    if ((move !== null || isEditorDirty(state)) && !confirm(text.discard)) return;
    onCancel();
  };

  const finish = () => {
    const move = draftMove();
    if (!move) { onDone(sorted.kept, numPages, sorted.marked); return; }
    const flushed = contentsEditorReducer(state, move);
    draftBox.write(null);
    send(move, null);
    // The button is offered only when the move leaves nothing to fix (canFinishEditor); checked again here, so a move
    // that does leave something shows its notes and saves nothing.
    if (canSaveEditor(flushed, leftOut)) {
      const after = sortSongs(editorSongs(flushed), leftOut);
      onDone(after.kept, numPages, after.marked);
    }
  };

  const clearGuesses = () => {
    send({ type: 'CLEAR_GUESSES' }, null);
    // The button goes with the last guess: the focus moves to the heading, not to the page behind the dialog.
    document.getElementById(headingId)?.focus();
  };

  const goToPage = () => {
    const page = /^\d+$/.test(goTo.trim()) ? Number(goTo.trim()) : NaN;
    if (!Number.isInteger(page) || page < 1 || page > numPages) return;
    listRef.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: 'start' });
  };

  const count = songs.length === 0 ? text.count.none : songs.length === 1 ? text.count.one : fill(text.count.many, { count: songs.length });
  const leftOutCountLine = leftOutLine(leftOutCount);
  const removedLine = removed === 0 ? null : removed === 1 ? text.removedWarning.one : fill(text.removedWarning.many, { count: removed });
  const pages = Array.from({ length: numPages }, (_, i) => i + 1);

  return (
    <Frame titleId={headingId} onClose={requestCancel}>
      <div className="shrink-0 space-y-2 border-b-2 border-line p-3">
        {/* The first thing to take focus when the dialog opens, so a phone's keyboard does not. */}
        <h2 id={headingId} tabIndex={0} className="text-lg font-bold">{fill(text.heading, { pdf: pdfTitle })}</h2>
        <p className="text-sm text-ink-muted">{text.hint}</p>
        <p role="status" className="text-sm font-medium">{count}</p>
        {leftOutCountLine && <p role="status" className="text-sm text-ink-muted">{leftOutCountLine}</p>}
        <ContentsEditorGuessBar looking={lookingForTitles} count={guessCount(state)} from={guessSource(state)} busy={busy} onClear={clearGuesses} />
        <label className="flex items-center gap-2 text-sm text-ink-muted">
          <span className="shrink-0">{text.goToPage}</span>
          <input
            type="number" min={1} max={numPages} value={goTo} disabled={busy}
            onChange={(e) => setGoTo(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') goToPage(); }}
            className={`${INPUT} w-28`}
          />
        </label>
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        {pages.map((page) => (
          <PageRow
            key={page} page={page} numPages={numPages} blocks={blocksByPage.get(page) ?? NO_BLOCKS} doc={doc} base={base}
            listWidth={listWidth} listRef={listRef} busy={busy} send={send} draftBox={draftBox} drawThumb={drawThumb}
          />
        ))}
      </div>
      <div className="shrink-0 space-y-2 border-t-2 border-line p-3">
        {state.marks.length === 0 && <p role="status" className="text-sm text-ink-muted">{text.notes.noSongs}</p>}
        {state.marks.length > 0 && sorted.kept.length === 0 && <p role="status" className="text-sm text-ink-muted">{text.leftOut.all}</p>}
        {removedLine && <p role="status" className="text-sm text-danger">{removedLine}</p>}
        {notice}
        <div className="flex gap-2">
          <button type="button" onClick={requestCancel} disabled={busy} className={`${BUTTON} flex-1`}>{text.cancel}</button>
          <button
            type="button" onClick={finish} disabled={busy || !canSave || lookingForTitles}
            className={`${BUTTON} flex-1 bg-accent-tint font-medium`}
          >
            {doneLabel}
          </button>
        </div>
      </div>
    </Frame>
  );
}

interface PageRowProps {
  page: number;
  numPages: number;
  blocks: readonly Block[];
  doc: ThumbDoc;
  base: PageSize;
  listWidth: number;
  listRef: RefObject<HTMLDivElement | null>;
  busy: boolean;
  send: Send;
  draftBox: DraftBox;
  drawThumb: typeof drawPageThumb;
}

const PageRow = memo(function PageRow({
  page, numPages, blocks, doc, base, listWidth, listRef, busy, send, draftBox, drawThumb,
}: PageRowProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const near = useNearViewport(rowRef, listRef);
  const [size, setSize] = useState<PageSize | null>(null);
  const [failed, setFailed] = useState(false);
  // Until this page's own size is known, it takes page 1's, so the scroll length is right before anything is drawn.
  const own = size ?? base;
  const box = thumbBox(listWidth, own.widthPt, own.heightPt);

  useEffect(() => {
    if (!near || size) return;
    let stale = false;
    doc.pageSize(page).then((s) => { if (!stale) setSize(s); }).catch(() => {});
    return () => { stale = true; };
  }, [near, size, doc, page]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!near || failed || !canvas) return;
    let stale = false;
    const draw = drawThumb(doc, page, canvas, box.width, Math.min(window.devicePixelRatio || 1, 2));
    draw.done.catch(() => { if (!stale) setFailed(true); });
    return () => {
      stale = true;
      draw.cancel();
      // Free the backing store now, not at garbage collection.
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [near, failed, doc, page, box.width, box.height, drawThumb]);

  const startName = fill(text.startHereName, { page });
  const tap = () => send({ type: 'TAP_PAGE', page }, 'title');

  return (
    <div ref={rowRef} data-page={page} className="space-y-2 border-b border-line px-3 py-2">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <span className="text-sm font-medium">{fill(text.pageLabel, { page })}</span>
        {blocks.length === 0 && (
          <button type="button" disabled={busy} onClick={tap} aria-label={startName} className={`${BUTTON} bg-accent-tint`}>
            {text.startHere}
          </button>
        )}
      </div>
      {blocks.map((block) => (
        <SongBlock key={block.mark.key} block={block} numPages={numPages} busy={busy} send={send} draftBox={draftBox} />
      ))}
      {failed && <p className="text-sm text-ink-muted">{text.pageFailed}</p>}
      <button
        type="button" data-thumb disabled={busy} onClick={tap} aria-label={startName}
        style={{ width: box.width, height: box.height }}
        className={`mx-auto block max-w-full overflow-hidden border-2 bg-surface ${blocks.length > 0 ? 'border-accent' : 'border-line'}`}
      >
        {near && !failed && <canvas ref={canvasRef} className="block" />}
      </button>
    </div>
  );
});

function SongBlock({ block, numPages, busy, send, draftBox }: {
  block: Block; numPages: number; busy: boolean; send: Send; draftBox: DraftBox;
}) {
  const { mark, song, open } = block;
  const guessLabel = block.guessFrom === 'contents' ? text.guess.labelFromContents : text.guess.label;
  const noteLines = [
    ...(mark.guessed ? [<p key="guess" className="text-sm text-ink-muted">{guessLabel}</p>] : []),
    ...(block.leftOut ? [<p key="leftOut" className="text-sm font-medium text-ink-strong">{text.leftOut.note}</p>] : []),
    ...block.notes.map((note) => (
      <p key={note} className="text-sm text-danger">{note === 'noTitle' ? copy.notes.noTitle : text.notes.sameSong}</p>
    )),
  ];

  if (!open) {
    return (
      <div className="space-y-1">
        <button
          type="button" disabled={busy} onClick={() => send({ type: 'OPEN', key: mark.key }, 'title')}
          data-left-out={block.leftOut ? '' : undefined}
          className={`${BUTTON} flex w-full items-center justify-between gap-2 text-left`}
        >
          <span className={`min-w-0 truncate ${block.leftOut ? 'text-ink-muted line-through' : ''}`}>{song.title}</span>
          <span className="shrink-0 text-sm text-ink-muted">{pagesLine(song)}</span>
        </button>
        {noteLines}
      </div>
    );
  }
  return <OpenSongBlock block={block} noteLines={noteLines} numPages={numPages} busy={busy} send={send} draftBox={draftBox} />;
}

/** The open song: its own component, so the page box's typed text goes when the block closes. */
function OpenSongBlock({ block, noteLines, numPages, busy, send, draftBox }: {
  block: Block; noteLines: ReactNode; numPages: number; busy: boolean; send: Send; draftBox: DraftBox;
}) {
  const { mark, song } = block;
  // What the person has typed in "Starts on page", until Enter or leaving the box; null shows the mark's own page.
  // The body's draftBox holds the same text, so the done button, Cancel and the opening of another song see it; it is
  // the one the commit reads.
  const [draft, setDraft] = useState<string | null>(null);

  // The mark moves once, when the person is done typing (Enter or leaving the box), never on each digit.
  // A draft that is not a page of this PDF is dropped, and the box shows the mark's page again.
  const dropDraft = (): PageDraft | null => {
    const pending = draftBox.read();
    if (pending?.key === mark.key) draftBox.write(null);
    setDraft(null);
    return pending?.key === mark.key ? pending : null;
  };
  const commitPage = (focus: Focus) => {
    const pending = dropDraft();
    const page = pending ? draftPage(pending.text, numPages) : null;
    if (page !== null && page !== mark.page) send({ type: 'SET_PAGE', key: mark.key, page }, focus);
  };
  const typePage = (value: string) => {
    setDraft(value);
    draftBox.write({ key: mark.key, text: value });
  };
  // Pressing these must not take the focus from the page box first: its blur would commit the draft, the block would
  // move rows, and the click would land on nothing.
  const keepFocus = (e: MouseEvent) => e.preventDefault();

  return (
    <div className="space-y-2 border-2 border-accent p-2" data-left-out={block.leftOut ? '' : undefined}>
      <input
        type="text" data-open-input="title" value={mark.title} disabled={busy}
        aria-label={fill(text.titleName, { page: mark.page })} placeholder={text.titlePlaceholder}
        onChange={(e) => send({ type: 'SET_TITLE', key: mark.key, title: e.target.value }, null)}
        className={INPUT}
      />
      <p className="text-sm text-ink-muted">{pagesLine(song)}</p>
      <label className="flex items-center gap-2 text-sm text-ink-muted">
        <span className="shrink-0">{text.startsOnPage}</span>
        <input
          type="text" inputMode="numeric" data-open-input="page" disabled={busy}
          value={draft ?? String(mark.page)}
          onChange={(e) => typePage(e.target.value)} onBlur={() => commitPage(null)}
          onKeyDown={(e) => { if (e.key === 'Enter') commitPage('page'); }}
          className={`${INPUT} w-24`}
        />
      </label>
      {noteLines}
      <button
        type="button" disabled={busy} onMouseDown={keepFocus}
        onClick={() => { dropDraft(); send({ type: 'REMOVE', key: mark.key }, null); }}
        className={`${BUTTON} w-full text-danger`}
      >
        {fill(text.removeStart, { page: mark.page })}
      </button>
      <button
        type="button" disabled={busy} onMouseDown={keepFocus}
        onClick={() => { dropDraft(); send({ type: 'ADD_ON_PAGE', page: mark.page }, 'title'); }}
        className={`${BUTTON} w-full`}
      >
        {text.anotherHere}
      </button>
    </div>
  );
}
