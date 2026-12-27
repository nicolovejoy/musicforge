// Chart import Phase 2 (Task 8): the list for many PDFs at once. Each file's title, composer, key on the page and
// "written for" are filled from what was read on the device and marked with where they came from; the person corrects
// them or leaves a file out, then imports. The saving view then shows the queue's progress and stays open until the
// batch ends (Decision 11). The logic lives in utils/importReviewLogic.ts and utils/importQueueLogic.ts; chrome comes
// from the shared Modal, as AddChartDialog's does.
// MusicXML import (Task 5): a .musicxml, .xml or .mxl file in the batch is a score row. It is read by importMusicXml,
// asks no "written for" (a score is in concert), shows what it becomes and its reading notes, and is saved as a BarStock
// chart with the file kept beside it (ChartStore.saveScoreWithSource). The sources already kept are listed once, before
// any score is read, so a file imported before is left out.
// A PDF with many songs (books Task 11): its row lists the songs its outline gives, each with a title and its pages, a
// switch to import it as one chart instead, and the offer of a setlist in the PDF's order. The queue saves it; once the
// queue ends, App's `makeSetlist` makes each setlist asked for, and a failure marks its saved row.
// A PDF with no bookmarks (contents editor, Task 5): its row offers "Mark the songs in this PDF". The editor opens over
// the list on a blob URL made here from the row's file (revoked when it closes) and the songs it hands back become the
// row's songs (MARK_SONGS), saved as a PDF with many songs. `markSongsOnRead` opens it on the one file as soon as that
// file is read (the one-file dialog's button), once.
// A file titled like a held PDF with many songs (same title, other bytes), imported as its songs or as one chart, is left
// out with a note and the button "Remove the older one": it asks (removeBookConfirmText), App removes the older PDF
// (`onRemoveBook`), and the row is included. A file that only looks like one (a copy mark on its title, or most of its
// songs) gets the same button and "Keep both anyway"; turning a row into one chart frees neither (ruled 2026-12-22).
// The owner's setlist lines on the older PDF's songs are kept (ruled 2026-12-21): only the viewer's remove deletes them.
// Once that row's new file is saved as its songs in this same list, App points the kept lines at the new PDF's songs
// of the same title (`onFollowBook`, ruled 2026-12-22). A list closed before that import leaves them missing.
// A removed PDF is dropped from `heldBooks` here at once; the shelf catches up when it lists again.
import { useCallback, useEffect, useId, useMemo, useReducer, useRef, useState } from 'react';
import copy from '@/content/pdfDetails.json';
import scoreCopy from '@/content/musicXmlImport.json';
import manySongsCopy from '@/content/manySongsPdf.json';
import removeBookCopy from '@/content/removeBook.json';
import { useStorage } from '@/contexts/StorageContext';
import { useImportQueue } from '@/hooks/useImportQueue';
import { useImportReading, useScoreReading } from '@/hooks/useImportReading';
import { usePublisher } from '@/hooks/usePublisher';
import { scoreLines } from '@/lib/musicXml/musicXmlImportLogic';
import type { ReadResult } from '@/services/importGuess';
import type { ScoreReadResult } from '@/services/scoreImportReading';
import { notConnectedReason } from '@/services/removeBook';
import { driveFailureReason } from '@/storage/driveFailureReason';
import type { CollectionEntry, StoredCollection, StoredSource } from '@/storage/driveTypes';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { CatalogStatus } from '@/hooks/catalogStatusLogic';
import { catalogReadiness, leftOutLine } from '@/utils/catalogSkipLogic';
import { collectionSetlistOffer, makesSetlist } from '@/utils/collectionSetlistLogic';
import { queueProgress, type QueueItem } from '@/utils/importQueueLogic';
import {
  catalogTitleIndex,
  entryNoteLine,
  droppedLine,
  entryNotes,
  everySongInCatalog,
  heldChartsOfShelf,
  importItemsOf,
  importColumns,
  importListHeading,
  importSourceLine,
  importSummaryLine,
  initialReview,
  isBlockingNote,
  linesFateOfRow,
  markSeeds,
  noteLine,
  pageKeyLabel,
  pagesLabel,
  reviewReducer,
  reviewSummary,
  rowNotes,
  rowsOfferingMarkSongs,
  songsCountLine,
  type CollectionEntryDraft,
  type DraftField,
  type EntryNote,
  type GuessMark,
  type ReviewRow,
  type RowNote,
} from '@/utils/importReviewLogic';
import { PAGE_KEY_CHOICES, WRITTEN_FOR_VALUES, writtenForDefault } from '@/utils/pdfDetailsLogic';
import { entriesOfBook, removeBookConfirmText, removeBookFailedLine, type HeldBook } from '@/utils/removeBookLogic';
import { ContentsEditorDialog } from './ContentsEditorDialog';
import { Modal } from './Modal';
import { ToggleSwitch } from './ToggleSwitch';

const NOOP = () => {};
const NO_SOURCES: readonly StoredSource[] = [];
const NO_BOOKS: readonly HeldBook[] = [];
const NO_PDF_ROWS: readonly ReviewRow[] = [];

/** A PDF with many songs removed from the list, with its songs as the shelf held them, and the new PDF saved in its place. */
export interface BookFollow {
  oldCollectionId: string;
  oldEntries: readonly CollectionEntry[];
  saved: StoredCollection;
}

// One template for the column headers and every row, from md up; the file column is at least 14rem, so a file name
// wraps at its breaks (fileNameWithBreaks), not inside a word. Below md a row stacks on two columns: the file line
// beside its button, Title, Composer, then Key and Written for side by side.
const ROW_GRID =
  'grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-[minmax(14rem,1.4fr)_minmax(0,1.6fr)_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_6rem] md:items-start';

/** A file name with a line break allowed after each "_", "." and "-" (spaces allow one already), so
 *  "after_youve_gone_Bb_tenor.pdf" wraps between its words; `break-words` stays the last resort. */
function fileNameWithBreaks(name: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  let start = 0;
  for (let i = 0; i < name.length - 1; i += 1) {
    if (name[i] === '_' || name[i] === '.' || name[i] === '-') {
      parts.push(name.slice(start, i + 1), <wbr key={i} />);
      start = i + 1;
    }
  }
  parts.push(name.slice(start));
  return parts;
}

const FIELD_BASE = 'w-full min-h-11 px-2 py-2 border-2 text-ink-strong rounded-none';
const FIELD_MARKED = 'bg-accent-tint border-accent';
const FIELD_NOT_FOUND = 'bg-surface border-line-strong border-dashed';
const FIELD_PLAIN = 'bg-surface border-line';

const BUTTON_SECONDARY =
  'min-h-11 px-4 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none font-medium';
const BUTTON_PRIMARY =
  'min-h-11 px-4 bg-accent-tint text-ink-strong border-2 border-line rounded-none font-medium disabled:opacity-50';

/** What a collection row's songs and choices send back to the review reducer. */
interface CollectionHandlers {
  onEntryEdit: (entryKey: string, field: 'title' | 'first' | 'last', value: string) => void;
  onEntrySkip: (entryKey: string) => void;
  onEntryInclude: (entryKey: string) => void;
  onAsOne: (asOne: boolean) => void;
  onMakeSetlist: (on: boolean) => void;
  onMarkSongs: () => void;
}

export function ImportPdfsDialog({ files, instrument, shelf, hostedRows, catalogStatus = 'live', takenChartIds, makeSetlist, markSongsOnRead, heldBooks = NO_BOOKS, onRemoveBook, onFollowBook, onClose }: {
  files: readonly File[];
  instrument: Instrument | null;
  /** App's merged catalog: the person's Drive rows are the duplicate check's held charts. */
  shelf: readonly SongSummary[];
  hostedRows: readonly SongSummary[];
  /** How the catalog's load stands (App's useCatalog status). The PDFs are not read until the catalog can skip its songs. */
  catalogStatus?: CatalogStatus;
  takenChartIds: ReadonlySet<string>;
  /** Makes the setlist of a saved PDF with many songs, in its page order (App, through the setlist context); rejects
   *  when it could not. */
  makeSetlist: (collection: StoredCollection) => Promise<void>;
  /** The one-file dialog's "Mark the songs" button sent this file: open the contents editor on it once it is read. */
  markSongsOnRead?: boolean;
  /** The PDFs with many songs the person holds (App, heldBooksOfShelf): a new one of a held title is left out. */
  heldBooks?: readonly HeldBook[];
  /** Removes a held PDF with many songs, songs and all (App); rejects when it could not. Without it the note on a
   *  newer file has no "Remove the older one" button. */
  onRemoveBook?: (book: HeldBook) => Promise<void>;
  /** The new file of a row whose older PDF was removed here is saved as its songs: App points the person's kept
   *  setlist lines at it. Called once a removed PDF; nothing is awaited or shown. */
  onFollowBook?: (follow: BookFollow) => void;
  onClose: () => void;
}) {
  const { store, mutate } = useStorage();
  const { publisher, loading: publisherLoading } = usePublisher();
  const headingId = useId();

  const [state, dispatch] = useReducer(reviewReducer, undefined, () =>
    initialReview(files, writtenForDefault(instrument)),
  );
  const catalog = useMemo(() => catalogTitleIndex(hostedRows), [hostedRows]);
  const held = useMemo(() => heldChartsOfShelf(shelf), [shelf]);
  // The shelf changes as files save; each READ takes the held charts of that moment.
  const heldRef = useRef(held);
  useEffect(() => {
    heldRef.current = held;
  }, [held]);

  // The held PDFs with many songs, less the ones removed from this list (the shelf lists again a moment later).
  const [removedBooks, setRemovedBooks] = useState<ReadonlySet<string>>(() => new Set());
  const books = useMemo(
    () => (removedBooks.size === 0 ? heldBooks : heldBooks.filter((b) => !removedBooks.has(b.id))),
    [heldBooks, removedBooks],
  );
  const booksRef = useRef(books);
  useEffect(() => {
    booksRef.current = books;
  }, [books]);

  const catalogRef = useRef(catalog);
  useEffect(() => {
    catalogRef.current = catalog;
  }, [catalog]);

  const onRead = useCallback(
    (id: string, r: ReadResult) =>
      dispatch({ type: 'READ', id, ...r, held: heldRef.current, books: booksRef.current, catalog: catalogRef.current }),
    [],
  );
  const pdfRows = useMemo(() => state.rows.filter((r) => r.kind === 'pdf'), [state.rows]);
  // The PDFs wait for the catalog: the skip is applied as each is read. Once released it stays released, so a later
  // reload of the catalog starts no second read; a load that ended with no rows releases them with a line saying so.
  const readiness = catalogReadiness(catalogStatus, hostedRows.length);
  const [released, setReleased] = useState(readiness);
  if (released === 'wait' && readiness !== 'wait') setReleased(readiness);
  useImportReading(released === 'wait' ? NO_PDF_ROWS : pdfRows, catalog, onRead);

  // The sources already kept, listed once when the batch has a score; until then no score is read, so each score row
  // stays "reading" and holds up Import. A listing that fails counts as none kept.
  const hasScores = useMemo(() => state.rows.some((r) => r.kind === 'score'), [state.rows]);
  const [listedSources, setListedSources] = useState<readonly StoredSource[] | null>(null);
  const heldSources = useMemo(
    () => (hasScores && store ? listedSources : NO_SOURCES),
    [hasScores, store, listedSources],
  );
  useEffect(() => {
    if (!hasScores || !store) return;
    let live = true;
    store.listSources().then(
      (sources) => { if (live) setListedSources(sources); },
      () => {
        if (!live) return;
        console.warn('MusicXML import: could not list the kept source files');
        setListedSources([]);
      },
    );
    return () => { live = false; };
  }, [hasScores, store]);
  const heldSourcesRef = useRef(heldSources);
  useEffect(() => {
    heldSourcesRef.current = heldSources;
  }, [heldSources]);
  const onScoreRead = useCallback(
    (id: string, r: ScoreReadResult) =>
      dispatch({ type: 'READ_SCORE', id, ...r, heldSources: heldSourcesRef.current ?? NO_SOURCES }),
    [],
  );
  const scoreRows = useMemo(
    () => (heldSources === null ? [] : state.rows.filter((r) => r.kind === 'score')),
    [state.rows, heldSources],
  );
  useScoreReading(scoreRows, onScoreRead);

  const notes = useMemo(
    () => rowNotes(state, held, catalog, heldSources ?? NO_SOURCES, books),
    [state, held, catalog, heldSources, books],
  );
  const summary = reviewSummary(state, notes);
  const markable = useMemo(() => rowsOfferingMarkSongs(state, held), [state, held]);

  const filesByRow = useMemo(() => new Map(state.rows.map((r) => [r.id, r.file])), [state.rows]);
  const queue = useImportQueue(filesByRow, {
    listCharts: () => (store ? store.listCharts() : Promise.reject(new Error('Storage is not connected'))),
    listCollections: () => (store ? store.listCollections() : Promise.reject(new Error('Storage is not connected'))),
    upload: (t, f, i, o) => mutate((s) => s.uploadPdf(t, f, i, o)),
    saveScore: (input, o) => mutate((s) => s.saveScoreWithSource(input, o)),
    saveCollection: (input) => mutate((s) => s.saveCollection(input)),
    ...(publisher && !publisherLoading ? { publisherSlug: publisher.slug } : {}),
    takenChartIds,
  });
  const running = queue.running;
  const [phase, setPhase] = useState<'review' | 'saving'>('review');

  // When the queue ends, each saved PDF with many songs whose setlist is asked for (and within the cap) gets it, once;
  // a retry that saves one later makes its setlist when that run ends.
  const setlistsAskedRef = useRef(new Set<string>());
  const makeSetlistRef = useRef(makeSetlist);
  useEffect(() => {
    makeSetlistRef.current = makeSetlist;
  }, [makeSetlist]);
  const { setlistNotMade } = queue;
  useEffect(() => {
    if (running) return;
    for (const item of queue.state.items) {
      const saved = item.savedCollection;
      if (item.status !== 'saved' || !item.collection || !saved || !makesSetlist(item.collection)) continue;
      if (setlistsAskedRef.current.has(item.rowId)) continue;
      setlistsAskedRef.current.add(item.rowId);
      makeSetlistRef.current(saved).catch(() => setlistNotMade(item.rowId));
    }
  }, [running, queue.state.items, setlistNotMade]);

  // The PDFs removed by "Remove the older one", by row, each with its songs as the shelf held them before the remove.
  // When the queue ends, a row saved as its songs hands each of them to App with the saved PDF, once; a row saved as
  // one chart has no saved PDF with many songs, so its lines stay as they are.
  const removedOlderRef = useRef(new Map<string, Omit<BookFollow, 'saved'>[]>());
  const onFollowBookRef = useRef(onFollowBook);
  useEffect(() => {
    onFollowBookRef.current = onFollowBook;
  }, [onFollowBook]);
  useEffect(() => {
    if (running) return;
    for (const item of queue.state.items) {
      const saved = item.savedCollection;
      const removed = removedOlderRef.current.get(item.rowId);
      if (item.status !== 'saved' || !saved || !removed) continue;
      removedOlderRef.current.delete(item.rowId);
      for (const old of removed) onFollowBookRef.current?.({ ...old, saved });
    }
  }, [running, queue.state.items]);

  // The row whose songs are being marked, with the blob URL of its file (made on the device, revoked when it closes).
  const [marking, setMarking] = useState<{ rowId: string; url: string } | null>(null);
  const markingUrlRef = useRef<string | null>(null);
  const openMarking = useCallback((row: ReviewRow) => {
    markingUrlRef.current = URL.createObjectURL(row.file);
    setMarking({ rowId: row.id, url: markingUrlRef.current });
  }, []);
  const closeMarking = useCallback(() => {
    if (markingUrlRef.current !== null) URL.revokeObjectURL(markingUrlRef.current);
    markingUrlRef.current = null;
    setMarking(null);
  }, []);
  useEffect(() => () => {
    if (markingUrlRef.current !== null) URL.revokeObjectURL(markingUrlRef.current);
  }, []);
  // The file sent by the one-file dialog: the editor opens by itself the first time its row is read and offers it.
  const autoMarkedRef = useRef(false);
  useEffect(() => {
    if (!markSongsOnRead || autoMarkedRef.current) return;
    const first = state.rows[0];
    if (!first || !markable.has(first.id)) return;
    autoMarkedRef.current = true;
    openMarking(first);
  }, [markSongsOnRead, state.rows, markable, openMarking]);
  const markingRow = marking ? state.rows.find((r) => r.id === marking.rowId) : undefined;

  // "Remove the older one" on a row: ask, remove, then the row is in, and any row only that PDF held. A failure stays on
  // the row, which stays out.
  const [removingBook, setRemovingBook] = useState<string | null>(null);
  const [removeFailure, setRemoveFailure] = useState<{ rowId: string; text: string } | null>(null);
  const removeOlder = async (rowId: string, book: HeldBook) => {
    if (!onRemoveBook || removingBook !== null) return;
    // Its lines follow the new PDF as its songs; a row imported as one chart cannot be followed, so they show as missing.
    const row = state.rows.find((r) => r.id === rowId);
    if (!confirm(removeBookConfirmText(book, row ? linesFateOfRow(row) : 'kept'))) return;
    setRemoveFailure(null);
    setRemovingBook(book.id);
    // Read before the remove: the shelf lists again once the PDF is gone.
    const oldEntries = entriesOfBook(shelf, book.id);
    try {
      await onRemoveBook(book);
    } catch (err) {
      console.error('Remove failed:', err);
      setRemoveFailure({ rowId, text: removeBookFailedLine(notConnectedReason(err) ?? driveFailureReason(err)) });
      return;
    } finally {
      setRemovingBook(null);
    }
    setRemovedBooks((prev) => new Set(prev).add(book.id));
    removedOlderRef.current.set(rowId, [...(removedOlderRef.current.get(rowId) ?? []), { oldCollectionId: book.id, oldEntries }]);
    // The reducer puts this row in, and every other row that only that PDF held; `books` is the list before the remove.
    dispatch({ type: 'BOOK_REMOVED', id: rowId, books: books.filter((b) => b.id !== book.id) });
  };

  const startImport = () => {
    if (!summary.canImport) return;
    queue.start(importItemsOf(state, notes));
    setPhase('saving');
  };

  return (
    <>
    <Modal
      onClose={running ? NOOP : onClose}
      closeOnBackdropClick={!running}
      titleId={headingId}
      backdropTestId="import-pdfs-backdrop"
      panelClassName="bg-panel border-2 border-line rounded-none w-full max-w-6xl max-h-[90vh] flex flex-col shadow-2xl"
    >
      {phase === 'review' ? (
        <ReviewView
          headingId={headingId}
          heading={importListHeading(state.rows.length, hasScores)}
          catalogNote={released === 'without' && pdfRows.length > 0 ? manySongsCopy.catalogUnavailable : null}
          rows={state.rows}
          notes={notes}
          markable={markable}
          summary={summary}
          onEdit={(id, field, value) => dispatch({ type: 'EDIT', id, field, value })}
          onSkip={(id) => dispatch({ type: 'SKIP', id })}
          onInclude={(id) => dispatch({ type: 'INCLUDE', id })}
          collectionHandlers={(id) => ({
            onEntryEdit: (entryKey, field, value) => dispatch({ type: 'ENTRY_EDIT', id, entryKey, field, value }),
            onEntrySkip: (entryKey) => dispatch({ type: 'ENTRY_SKIP', id, entryKey }),
            onEntryInclude: (entryKey) => dispatch({ type: 'ENTRY_INCLUDE', id, entryKey }),
            onAsOne: (asOne) => dispatch({ type: 'AS_ONE', id, asOne, books }),
            onMakeSetlist: (on) => dispatch({ type: 'MAKE_SETLIST', id, on }),
            onMarkSongs: () => {
              const target = state.rows.find((r) => r.id === id);
              if (target) openMarking(target);
            },
          })}
          olderBook={{
            onRemove: onRemoveBook ? (id, book) => { void removeOlder(id, book); } : null,
            onKeepBoth: (id) => dispatch({ type: 'KEEP_BOTH', id, books }),
            removing: removingBook,
            failure: removeFailure,
          }}
          onCancel={onClose}
          onImport={startImport}
        />
      ) : (
        <SavingView
          headingId={headingId}
          items={queue.state.items}
          stopping={queue.state.stopping}
          running={running}
          onStop={queue.stop}
          onRetry={queue.retry}
          onRetryAll={queue.retryAll}
          onDone={onClose}
        />
      )}
    </Modal>
    {marking && markingRow && (
      <ContentsEditorDialog
        pdfUrl={marking.url}
        pdfTitle={markingRow.draft.title.trim() !== '' ? markingRow.draft.title : markingRow.fileName}
        seeds={markSeeds(markingRow)}
        doneLabel={manySongsCopy.editor.use}
        // A marked song the catalog already has is left out. The row's songs are saved nowhere yet, so one that comes
        // back to the editor as a seed is still new: it stays left out.
        catalog={catalog}
        skipSeeds
        onCancel={closeMarking}
        onDone={(_kept, _numPages, marked) => {
          dispatch({
            type: 'MARK_SONGS',
            id: markingRow.id,
            songs: marked.map(({ title, first, last, leftOut }) => ({ title, first, last, ...(leftOut ? { leftOut } : {}) })),
            held: heldRef.current,
            books,
          });
          closeMarking();
        }}
      />
    )}
    </>
  );
}

/** What the notes "You have an older ..." and "This looks like ..." need: the remove (null: no button), "Keep both
 *  anyway", the PDF being removed, the last failure. */
interface OlderBookControls {
  onRemove: ((rowId: string, book: HeldBook) => void) | null;
  onKeepBoth: (rowId: string) => void;
  removing: string | null;
  failure: { rowId: string; text: string } | null;
}

function ReviewView({ headingId, heading, catalogNote, rows, notes, markable, summary, onEdit, onSkip, onInclude, collectionHandlers, olderBook, onCancel, onImport }: {
  headingId: string;
  heading: string;
  /** Said once, calmly, when the PDFs were read without the catalog skip; null for nothing to say. */
  catalogNote: string | null;
  rows: readonly ReviewRow[];
  notes: ReadonlyMap<string, readonly RowNote[]>;
  /** The rows that offer "Mark the songs in this PDF" (rowsOfferingMarkSongs). */
  markable: ReadonlySet<string>;
  summary: ReturnType<typeof reviewSummary>;
  onEdit: (id: string, field: DraftField, value: string) => void;
  onSkip: (id: string) => void;
  onInclude: (id: string) => void;
  collectionHandlers: (id: string) => CollectionHandlers;
  olderBook: OlderBookControls;
  onCancel: () => void;
  onImport: () => void;
}) {
  const fieldIdBase = useId();
  // The legend's "Not found" also describes every field drawn dashed.
  const notFoundId = useId();
  // Invalid files are never read, so the count is of the files that are, left out or not (summary.reading counts only
  // the included ones, which hold up Import).
  const readable = rows.filter((r) => r.invalid === null);
  const readDone = readable.filter((r) => r.read === 'done').length;
  // summary.included counts the files kept in, not the rows listed (a left-out or invalid file is a row too).
  const summaryLine = importSummaryLine(summary.included, summary.pages);
  // The headers follow the rows that draw fields, worked out on every render: a refused file draws none, so it does not
  // count; a file the person left out does (its fields stay drawn).
  const columns = importColumns(readable);
  // PDFs and scores together: a score row fills the written for column with "Concert".
  const concertCell = columns.writtenFor && columns.key === 'plain';

  return (
    <>
      <div className="p-4 border-b border-line space-y-2">
        <h3 id={headingId} className="text-lg font-bold text-ink-strong">
          {heading}
        </h3>
        <p className="text-sm text-ink-muted">{copy.import.intro}</p>
        {catalogNote !== null && <p className="text-sm text-ink-muted">{catalogNote}</p>}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-ink-muted">
          <span className="flex items-center gap-2">
            <span aria-hidden="true" className="inline-block w-5 h-4 bg-accent-tint border-2 border-accent" />
            {copy.import.legendRead}
          </span>
          <span className="flex items-center gap-2">
            <span aria-hidden="true" className="inline-block w-5 h-4 bg-surface border-2 border-dashed border-line-strong" />
            <span id={notFoundId}>{copy.import.legendNotFound}</span>
          </span>
          <span role="status" className="text-ink-strong">
            {readDone < readable.length
              ? copy.import.readingProgress
                .replace('{done}', String(readDone))
                .replace('{total}', String(readable.length))
              : ''}
          </span>
        </div>
      </div>

      <div data-testid="import-columns"
        className={`hidden md:grid ${ROW_GRID} px-4 py-2 border-b border-line text-xs font-medium text-ink-muted`}>
        <span>{copy.import.columns.file}</span>
        <span>{copy.import.columns.title}</span>
        <span>{copy.import.columns.composer}</span>
        <span>{columns.key === 'page' ? copy.import.columns.key : copy.import.labels.key}</span>
        {/* An empty cell when no row is written for: the button column keeps its place (col-start-6). */}
        <span>{columns.writtenFor ? copy.import.columns.writtenFor : ''}</span>
        <span />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        {rows.map((row) => (
          <ReviewRowView
            key={row.id}
            row={row}
            concertCell={concertCell}
            notes={notes.get(row.id) ?? []}
            offersMark={markable.has(row.id)}
            idBase={`${fieldIdBase}-${row.id}`}
            notFoundId={notFoundId}
            onEdit={(field, value) => onEdit(row.id, field, value)}
            onSkip={() => onSkip(row.id)}
            onInclude={() => onInclude(row.id)}
            collection={collectionHandlers(row.id)}
            olderBook={olderBook}
          />
        ))}
      </div>

      <div className="p-4 border-t border-line flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1 text-sm">
          <p className="text-ink-muted">{summaryLine}</p>
          <p role="status" className="text-danger">{summary.blocked > 0 ? copy.import.needsChange : ''}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onCancel} className={`flex-1 md:flex-none ${BUTTON_SECONDARY}`}>
            {copy.import.cancel}
          </button>
          <button type="button" onClick={onImport} disabled={!summary.canImport}
            className={`flex-1 md:flex-none ${BUTTON_PRIMARY}`}>
            {copy.import.importCount.replace('{count}', String(summary.included))}
          </button>
        </div>
      </div>
    </>
  );
}

/** How a field is drawn: tinted when a guess filled it, dashed when nothing was found for it. */
function fieldLook(mark: GuessMark | undefined, notFound: boolean): string {
  if (mark) return `${FIELD_BASE} ${FIELD_MARKED}`;
  if (notFound) return `${FIELD_BASE} ${FIELD_NOT_FOUND}`;
  return `${FIELD_BASE} ${FIELD_PLAIN}`;
}

function ReviewRowView({ row, concertCell, notes, offersMark, idBase, notFoundId, onEdit, onSkip, onInclude, collection, olderBook }: {
  row: ReviewRow;
  /** A score row shows "Concert" in the written for column (the list has PDF rows too). */
  concertCell: boolean;
  notes: readonly RowNote[];
  offersMark: boolean;
  idBase: string;
  notFoundId: string;
  onEdit: (field: DraftField, value: string) => void;
  onSkip: () => void;
  onInclude: () => void;
  collection: CollectionHandlers;
  olderBook: OlderBookControls;
}) {
  // A held PDF holds the row back: it stays out until that one is removed, this one is retitled, or (for a PDF it only
  // looks like) both are kept.
  const heldByOlderBook = notes.some((n) => n.kind === 'olderBookHeld' || n.kind === 'looksLikeBook');
  const meta =
    row.read === 'pending'
      ? copy.import.reading
      : [pagesLabel(row.pages), row.hasText === false ? copy.import.noText : '']
        .filter((part) => part !== '')
        .join(', ');

  /** One field's look, tooltip and description: a guess's source line when marked, "Not found" when dashed. A field
   *  the person changed is never drawn as not found. */
  const look = (field: DraftField, empty: boolean) => {
    const mark = row.marks[field];
    const notFound = !mark && !row.edited.includes(field) && empty;
    const sourceId = `${idBase}-${field}`;
    return {
      className: fieldLook(mark, notFound),
      title: mark ? importSourceLine(mark) : undefined,
      'aria-describedby': mark ? sourceId : notFound ? notFoundId : undefined,
      source: mark ? <span id={sourceId} className="sr-only">{importSourceLine(mark)}</span> : null,
    };
  };
  const title = look('title', row.draft.title === '');
  const composer = look('composer', row.draft.composer === '');
  const pageKey = look('pageKey', row.draft.pageKey === '');
  const writtenFor = look('writtenFor', true);
  const isScore = row.kind === 'score';
  // Imported as its songs: the file line asks only Title and Written for (nothing stores a composer or key per file).
  const asSongs = row.collection !== null && !row.collection.asOne;
  // What a score becomes and what its file said, under its fields; a PDF has none.
  const lines = row.score && row.invalid === null ? scoreLines(row.score) : [];

  const fileLine = (
    <div className={`flex-1 min-w-0 md:pt-2 ${row.skipped ? 'opacity-60' : ''}`}>
      <p className="text-sm font-medium text-ink-strong break-words">{fileNameWithBreaks(row.fileName)}</p>
      {meta !== '' && <p className="text-xs text-ink-muted">{meta}</p>}
    </div>
  );

  return (
    <div role="group" aria-label={row.fileName} className={`${ROW_GRID} px-4 py-3 border-b border-line`}>
      {/* Below md the file line and its button share a row, the name wrapping beside the button. From md up the
          wrapper dissolves into the grid and the button takes the last column. */}
      <div className="col-span-2 flex items-start gap-2 md:contents">
        {fileLine}
        {row.invalid === null && (
          <div className="shrink-0 md:col-start-6 md:row-start-1 md:flex md:justify-end">
            {row.skipped ? (
              <button type="button" aria-label={copy.import.include} onClick={onInclude} disabled={heldByOlderBook || everySongInCatalog(row)}
                className="min-h-11 px-3 bg-surface-raised hover:bg-surface-active text-ink-strong border-2 border-line rounded-none text-sm font-medium disabled:opacity-50">
                {copy.import.includeShort}
              </button>
            ) : (
              <button type="button" aria-label={copy.import.leaveOut} onClick={onSkip}
                className="min-h-11 min-w-11 flex items-center justify-center text-ink-muted hover:text-ink-strong hover:bg-surface-hover rounded-none">
                <svg aria-hidden="true" viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M3 3l10 10M13 3L3 13" />
                </svg>
              </button>
            )}
          </div>
        )}
      </div>

      {row.invalid === null && (
        <>
          <div className="col-span-2 md:col-span-1 min-w-0">
            <label className="block">
              <span aria-hidden="true" className="md:hidden block text-xs text-ink-muted mb-1">{copy.import.labels.title}</span>
              <input aria-label={copy.import.labels.title} value={row.draft.title} title={title.title}
                aria-describedby={title['aria-describedby']} className={title.className}
                onChange={(e) => onEdit('title', e.target.value)} />
            </label>
            {title.source}
          </div>

          {asSongs && <div aria-hidden="true" className="hidden md:block md:col-span-2" />}

          {!asSongs && <div className="col-span-2 md:col-span-1 min-w-0">
            <label className="block">
              <span aria-hidden="true" className="md:hidden block text-xs text-ink-muted mb-1">{copy.import.labels.composer}</span>
              <input aria-label={copy.import.labels.composer} value={row.draft.composer} title={composer.title}
                placeholder={copy.import.composerPlaceholder}
                aria-describedby={composer['aria-describedby']} className={composer.className}
                onChange={(e) => onEdit('composer', e.target.value)} />
            </label>
            {composer.source}
          </div>}

          {!asSongs && <div className="col-span-1 min-w-0">
            <label className="block">
              <span aria-hidden="true" className="md:hidden block text-xs text-ink-muted mb-1">{copy.import.labels.key}</span>
              <select aria-label={copy.import.labels.key} value={row.draft.pageKey} title={pageKey.title}
                aria-describedby={pageKey['aria-describedby']} className={pageKey.className}
                onChange={(e) => onEdit('pageKey', e.target.value)}>
                {/* A score always names a key: "Not set" shows only until its file is read. */}
                {(!isScore || row.draft.pageKey === '') && <option value="">{copy.fields.keyNotSet}</option>}
                {PAGE_KEY_CHOICES.map((k) => <option key={k} value={k}>{pageKeyLabel(k)}</option>)}
              </select>
            </label>
            {pageKey.source}
          </div>}

          {!isScore && <div className="col-span-1 min-w-0">
            <label className="block">
              <span aria-hidden="true" className="md:hidden block text-xs text-ink-muted mb-1">{copy.import.labels.writtenFor}</span>
              <select aria-label={copy.import.labels.writtenFor} value={row.draft.writtenFor} title={writtenFor.title}
                aria-describedby={writtenFor['aria-describedby']} className={writtenFor.className}
                onChange={(e) => onEdit('writtenFor', e.target.value)}>
                {WRITTEN_FOR_VALUES.map((w) => <option key={w} value={w}>{copy.writtenFor[w]}</option>)}
              </select>
            </label>
            {writtenFor.source}
          </div>}

          {isScore && concertCell && (
            <div className="hidden md:flex min-h-11 items-center text-sm text-ink-muted">
              <span className="sr-only">{copy.import.labels.writtenFor}</span>
              {scoreCopy.writtenForScore}
            </div>
          )}
        </>
      )}

      {(lines.length > 0 || notes.length > 0 || olderBook.failure?.rowId === row.id) && (
        <div className="col-span-2 md:col-start-2 md:col-span-5 space-y-1 text-sm">
          {lines.map((line, i) => (
            <p key={`line-${i}`} className="text-ink-muted">{line}</p>
          ))}
          {notes.map((note, i) => (
            <p key={`${note.kind}-${i}`} className={isBlockingNote(note) ? 'text-danger' : 'text-ink-muted'}>
              {noteLine(note)}
            </p>
          ))}
          {notes.map((note) => (note.kind === 'looksLikeBook' || (note.kind === 'olderBookHeld' && olderBook.onRemove)) && (
            <div key={`remove-${note.book.id}`} className="pt-1 flex flex-wrap gap-2">
              {olderBook.onRemove && (
                <button type="button" disabled={olderBook.removing !== null} className={`${BUTTON_SECONDARY} disabled:opacity-50`}
                  onClick={() => olderBook.onRemove?.(row.id, note.book)}>
                  {olderBook.removing === note.book.id ? removeBookCopy.removingOlder : removeBookCopy.removeOlder}
                </button>
              )}
              {note.kind === 'looksLikeBook' && (
                <button type="button" disabled={olderBook.removing !== null} className={`${BUTTON_SECONDARY} disabled:opacity-50`}
                  onClick={() => olderBook.onKeepBoth(row.id)}>
                  {removeBookCopy.keepBoth}
                </button>
              )}
            </div>
          ))}
          {olderBook.failure?.rowId === row.id && (
            <p role="alert" className="text-danger">{olderBook.failure.text}</p>
          )}
        </div>
      )}

      {offersMark && (
        <div className="col-span-2 md:col-start-2 md:col-span-5">
          <button type="button" onClick={collection.onMarkSongs} className={BUTTON_SECONDARY}>
            {manySongsCopy.markSongs}
          </button>
        </div>
      )}

      {row.invalid === null && row.collection && (
        <CollectionView row={row} idBase={idBase} handlers={collection} />
      )}
    </div>
  );
}

const CHECK = 'w-5 h-5 shrink-0';

/** A PDF with many songs: the switch back to one chart and, while it is off, its songs and the setlist offer. */
function CollectionView({ row, idBase, handlers }: { row: ReviewRow; idBase: string; handlers: CollectionHandlers }) {
  const c = row.collection!;
  const countId = `${idBase}-songs`;
  const included = c.entries.filter((e) => e.included).length;
  const offer = collectionSetlistOffer(included);
  const notes = entryNotes(row);
  const leftOut = leftOutLine(c.entries.filter((e) => e.inCatalog).length);
  return (
    <div className="col-span-2 md:col-start-2 md:col-span-5 space-y-2 text-sm">
      <label className="flex items-center gap-2 min-h-11 text-ink-strong">
        <ToggleSwitch checked={c.asOne} onChange={handlers.onAsOne} />
        {manySongsCopy.asOne}
      </label>
      {!c.asOne && (
        <>
          <p id={countId} className="font-medium text-ink-strong">
            {songsCountLine(c)}
          </p>
          {!c.marked && leftOut !== null && <p className="text-ink-muted">{leftOut}</p>}
          {c.dropped > 0 && (
            <p className="text-ink-muted">{droppedLine(c.dropped)}</p>
          )}
          <label className="flex items-center gap-2 min-h-11 text-ink-strong">
            <input type="checkbox" checked={c.makeSetlist && offer.available} disabled={!offer.available}
              className={`${CHECK} disabled:opacity-50`} onChange={(e) => handlers.onMakeSetlist(e.target.checked)} />
            {manySongsCopy.makeSetlist}
          </label>
          {offer.line && <p className="text-ink-muted">{offer.line}</p>}
          {/* A plain list, no windowing: 400 songs of three fields each draw fine. */}
          <ul aria-labelledby={countId} className="border-t border-line">
            {c.entries.map((entry) => (
              <EntryRowView key={entry.key} entry={entry} pages={row.pages}
                notes={notes.get(entry.key) ?? []} handlers={handlers} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

const ENTRY_GRID = 'grid grid-cols-[minmax(0,1fr)_5rem_5rem_auto] gap-x-2 gap-y-1 items-end py-2 border-b border-line';

function EntryRowView({ entry, pages, notes, handlers }: {
  entry: CollectionEntryDraft;
  pages: number | null;
  notes: readonly EntryNote[];
  handlers: CollectionHandlers;
}) {
  const cols = manySongsCopy.entryColumns;
  const fieldClass = `${FIELD_BASE} ${FIELD_PLAIN}`;
  // The catalog already has it: left out by the contents editor, with no way back in from here.
  const inCatalog = entry.inCatalog === true;
  return (
    <li className={ENTRY_GRID}>
      <label className={`block min-w-0 ${entry.included ? '' : 'opacity-60'}`}>
        <span aria-hidden="true" className="block text-xs text-ink-muted mb-1">{cols.title}</span>
        <input aria-label={cols.title} value={entry.title} className={fieldClass}
          disabled={inCatalog} onChange={(e) => handlers.onEntryEdit(entry.key, 'title', e.target.value)} />
      </label>
      <label className={`block ${entry.included ? '' : 'opacity-60'}`}>
        <span aria-hidden="true" className="block text-xs text-ink-muted mb-1">{cols.first}</span>
        <input type="number" inputMode="numeric" min={1} max={pages ?? undefined} aria-label={cols.first}
          value={entry.first} className={fieldClass}
          disabled={inCatalog} onChange={(e) => handlers.onEntryEdit(entry.key, 'first', e.target.value)} />
      </label>
      <label className={`block ${entry.included ? '' : 'opacity-60'}`}>
        <span aria-hidden="true" className="block text-xs text-ink-muted mb-1">{cols.last}</span>
        <input type="number" inputMode="numeric" min={1} max={pages ?? undefined} aria-label={cols.last}
          value={entry.last} className={fieldClass}
          disabled={inCatalog} onChange={(e) => handlers.onEntryEdit(entry.key, 'last', e.target.value)} />
      </label>
      {inCatalog ? (
        <span aria-hidden="true" />
      ) : entry.included ? (
        <button type="button" aria-label={manySongsCopy.leaveOutEntry} onClick={() => handlers.onEntrySkip(entry.key)}
          className="min-h-11 min-w-11 flex items-center justify-center text-ink-muted hover:text-ink-strong hover:bg-surface-hover rounded-none">
          <svg aria-hidden="true" viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 3l10 10M13 3L3 13" />
          </svg>
        </button>
      ) : (
        <button type="button" aria-label={manySongsCopy.includeEntry} onClick={() => handlers.onEntryInclude(entry.key)}
          className="min-h-11 px-3 bg-surface-raised hover:bg-surface-active text-ink-strong border-2 border-line rounded-none text-sm font-medium">
          {copy.import.includeShort}
        </button>
      )}
      {inCatalog && <p className="col-span-4 text-ink-muted">{manySongsCopy.editor.leftOut.note}</p>}
      {notes.map((note) => (
        <p key={note.kind} className="col-span-4 text-danger">{entryNoteLine(note, pages)}</p>
      ))}
    </li>
  );
}

function SavingView({ headingId, items, stopping, running, onStop, onRetry, onRetryAll, onDone }: {
  headingId: string;
  items: readonly QueueItem[];
  stopping: boolean;
  running: boolean;
  onStop: () => void;
  onRetry: (rowId: string) => void;
  onRetryAll: () => void;
  onDone: () => void;
}) {
  const { saved, failed, total } = queueProgress({ items, stopping });
  const fill = (text: string) => text.replace('{saved}', String(saved)).replace('{total}', String(total));
  const percent = total === 0 ? 0 : Math.round((saved / total) * 100);

  // The Import button that had focus is gone: focus the heading. A retry's button goes as the batch runs again: the
  // heading too. When the batch ends and the Stop button goes, focus Done.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  useEffect(() => {
    if (running) return;
    const active = document.activeElement;
    if (!active || active === document.body) doneRef.current?.focus();
  }, [running]);
  const retry = (rowId: string) => {
    headingRef.current?.focus();
    onRetry(rowId);
  };
  const retryAll = () => {
    headingRef.current?.focus();
    onRetryAll();
  };

  return (
    <>
      <div className="p-4 border-b border-line space-y-2">
        <h3 id={headingId} ref={headingRef} tabIndex={-1} className="text-lg font-bold text-ink-strong outline-none">
          {copy.import.saving.heading}
        </h3>
        <p className="text-sm text-ink-strong">
          <span aria-live="polite">{fill(copy.import.saving.finished)}</span>
          {running && <> <span className="text-ink-muted">{copy.import.saving.inLibrary}</span></>}
        </p>
        {running && <p className="text-sm text-ink-muted">{copy.import.saving.keepOpen}</p>}
        <div role="progressbar" aria-valuenow={saved} aria-valuemin={0} aria-valuemax={total}
          aria-valuetext={fill(copy.import.saving.count)} aria-labelledby={headingId}
          className="h-2 bg-surface-raised border border-line">
          <div className="h-full bg-accent" style={{ width: `${percent}%` }} />
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        {items.map((item) => {
          const details = [
            item.details.composer ?? '',
            pageKeyLabel(item.pageKey),
            item.score ? '' : copy.writtenFor[item.details.writtenFor],
          ].filter((part) => part !== '');
          return (
            <div key={item.rowId} role="group" aria-label={item.fileName}
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-3 border-b border-line">
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink-strong break-words">{item.title}</p>
                <p className="text-xs text-ink-muted">{details.join(' · ')}</p>
              </div>
              <p className={`text-sm ${item.status === 'failed' ? 'text-danger' : item.status === 'saved' ? 'text-ink-strong' : 'text-ink-muted'}`}>
                {copy.import.saving.status[item.status]}
              </p>
              {item.status === 'saved' && item.sourceNotKept && (
                <p className="col-span-2 text-sm text-ink-muted">{scoreCopy.saving.sourceNotKept}</p>
              )}
              {item.status === 'saved' && item.setlistNotMade && (
                <p className="col-span-2 text-sm text-danger">{manySongsCopy.setlistNotMade}</p>
              )}
              {item.status === 'failed' && (
                <div className="col-span-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-danger">
                    {`${item.fileName}: ${copy.import.saving.failure[item.failure ?? 'other']}`}
                  </p>
                  {!running && (
                    <button type="button" onClick={() => retry(item.rowId)}
                      className="min-h-11 px-3 bg-surface-raised hover:bg-surface-active text-ink-strong border-2 border-line rounded-none text-sm font-medium">
                      {copy.import.saving.retry}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="p-4 border-t border-line flex flex-col gap-2 md:flex-row md:justify-end">
        {running ? (
          <button type="button" onClick={onStop} disabled={stopping} className={`${BUTTON_SECONDARY} disabled:opacity-50`}>
            {stopping ? copy.import.saving.stopping : copy.import.saving.stop}
          </button>
        ) : (
          <>
            {failed >= 2 && (
              <button type="button" onClick={retryAll} className={BUTTON_SECONDARY}>
                {copy.import.saving.retryAll.replace('{count}', String(failed))}
              </button>
            )}
            <button type="button" ref={doneRef} onClick={onDone} className={BUTTON_PRIMARY}>
              {copy.import.saving.done}
            </button>
          </>
        )}
      </div>
    </>
  );
}
