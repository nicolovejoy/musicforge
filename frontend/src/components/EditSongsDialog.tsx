// Chart import's contents editor, opened from the PDF viewer's ⋯ menu ("Edit songs in this PDF"). On a song of a PDF
// with many songs it edits that PDF's songs; on a PDF imported as one chart it splits it into songs. A thin shell: the
// editor draws the pages, `saveContentsEdit` writes the store and then the owner's setlist lines. The whole PDF's blob
// URL is the viewer's own: nothing is downloaded again and it is never revoked here. Splitting a one-chart PDF that
// setlist lines open whole adds a step between the editor's done and the save: the person names one song for those
// lines to point at, or leaves them. The editor stays mounted, hidden, while the step shows, so its marks survive "Back".
import { useEffect, useId, useMemo, useState } from 'react';
import copy from '@/content/manySongsPdf.json';
import { useAuth } from '@/contexts/AuthContext';
import { useSetlists } from '@/contexts/SetlistContext';
import { useStorage } from '@/contexts/StorageContext';
import { usePublisher } from '@/hooks/usePublisher';
import { repointWholeLines, rewriteMovedLines, saveContentsEdit, type ContentsEditSaved } from '@/services/contentsEditSave';
import { repointCollectionLines, rewriteCollectionLines } from '@/services/setlistFirestoreService';
import type { StoredCollection } from '@/storage/driveTypes';
import type { SongSummary } from '@/types/catalog';
import { fill, type EditorSeed, type EditorSong } from '@/utils/contentsEditorLogic';
import { heldRowsOfChart, wholePdfLines, type ChartIdMatch, type WholePdfLine } from '@/utils/contentsLineRewriteLogic';
import { catalogTitleIndex } from '@/utils/importReviewLogic';
import { ContentsEditorDialog } from './ContentsEditorDialog';
import { Modal } from './Modal';

const text = copy.editor;

type Load =
  | { status: 'loading' }
  | { status: 'ready'; collection: StoredCollection | null }
  | { status: 'failed'; message: string };

/** What a save that stopped half way leaves: the songs saved, these setlists not rewritten. */
interface PartialSave { saved: ContentsEditSaved; failed: string[] }

function pagesLine(song: Pick<EditorSong, 'first' | 'last'>): string {
  return fill(song.first === song.last ? copy.versionPages.one : copy.versionPages.many, { first: song.first, last: song.last });
}

function reasonOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : String(e);
}

/** What the person chose in the step: a song of the split (by its editor key), or to leave the lines. */
type Choice = { song: string } | 'leave' | null;

const PANEL = 'bg-panel border-2 border-line rounded-none w-full max-w-md shadow-2xl';
const BUTTON = 'min-h-11 flex-1 px-3 border-2 border-line text-ink-strong disabled:opacity-50';

export function EditSongsDialog({ chart, pdfUrl, shelf, hostedRows, takenChartIds, onClose, onSaved }: {
  /** The shelf row of the open chart: one song of a PDF with many songs (`collection_id`), or an uploaded one-chart PDF. */
  chart: SongSummary;
  /** The shelf: read for the rows under this PDF's chart id. A setlist line that opens another of them is left alone by a split. */
  shelf: readonly SongSummary[];
  /** The hosted catalog's rows, as the import list takes them (not the shelf, where a person's own chart may stand in
   *  for a catalog song): a newly marked song the catalog already has is left out of the save. */
  hostedRows: readonly SongSummary[];
  /** A blob: URL of the whole PDF, the viewer's own. */
  pdfUrl: string;
  /** Chart ids the shelf already shows: a new song's id is minted clear of them. */
  takenChartIds: ReadonlySet<string>;
  onClose: () => void;
  /** The songs are saved (and every line that followed them): the viewer that opened this closes. */
  onSaved: () => void;
}) {
  const { store, mutate } = useStorage();
  const { user } = useAuth();
  const { setlists } = useSetlists();
  const { publisher, loading: publisherLoading } = usePublisher();
  const headingId = useId();
  const uid = user?.uid ?? '';
  const collectionId = chart.collection_id;
  const fileId = chart.pdf_file_id ?? '';

  const [load, setLoad] = useState<Load>(() => (collectionId ? { status: 'loading' } : { status: 'ready', collection: null }));
  useEffect(() => {
    if (!collectionId) return;
    let live = true;
    const fail = (message: string) => { if (live) setLoad({ status: 'failed', message }); };
    const failWith = (reason: string) => fail(fill(text.loadFailed, { reason }));
    if (!store) { failWith(copy.driveNotConnected); return; }
    store.listCollections().then(
      (all) => {
        const found = all.find((c) => c.id === collectionId);
        if (!live) return;
        if (found) setLoad({ status: 'ready', collection: found });
        else fail(text.pdfNotFound);
      },
      (e) => failWith(reasonOf(e)),
    );
    return () => { live = false; };
  }, [collectionId, store]);

  const catalog = useMemo(() => catalogTitleIndex(hostedRows), [hostedRows]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [partial, setPartial] = useState<PartialSave | null>(null);

  const collection = load.status === 'ready' ? load.collection : null;
  const seeds = useMemo<EditorSeed[]>(
    () => (collection ? collection.entries.map((e) => ({ entryId: e.id, title: e.title, first: e.first, last: e.last })) : []),
    [collection],
  );
  // A line may name a one-chart PDF by its chart id alone (a bundle import's line carries no Drive id). When the person
  // holds another file under that chart id, a line opens whichever of the shelf's rows `findShelfEntry` picks for it.
  const lineChartId = chart.chart_id || undefined;
  const byChart = useMemo<ChartIdMatch | undefined>(
    () => (lineChartId ? { chartId: lineChartId, rows: heldRowsOfChart(shelf, chart) } : undefined),
    [shelf, chart, lineChartId],
  );
  const wholeLines = useMemo(
    () => (collectionId ? [] : wholePdfLines(setlists, uid, fileId, byChart)),
    [collectionId, setlists, uid, fileId, byChart],
  );
  /** The editor's songs, held while the person chooses what the whole-PDF lines do. Null: the editor shows. */
  const [step, setStep] = useState<{ songs: EditorSong[]; numPages: number } | null>(null);
  const [choice, setChoice] = useState<Choice>(null);

  const deps = () => ({
    mutate,
    rewriteLines: rewriteCollectionLines,
    repointLines: repointCollectionLines,
    setlists,
    uid,
    ...(publisher && !publisherLoading ? { publisherSlug: publisher.slug } : {}),
    takenChartIds,
  });

  const save = async (songs: EditorSong[], numPages: number, pointAt?: { title: string; first: number; last: number }) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const target = collection
        ? { kind: 'collection' as const, collection }
        : {
          kind: 'chart' as const, chartId: fileId, pages: numPages,
          ...(pointAt ? { pointWholeLinesAt: pointAt } : {}),
          ...(byChart ? { linesByChart: byChart } : {}),
        };
      // A split's songs are all new: the store rejects one that carries an entry id, so none is sent.
      const contents = songs.map(({ entryId, title, first, last }) => (
        collection && entryId !== undefined ? { entryId, title, first, last } : { title, first, last }
      ));
      const saved = await saveContentsEdit(target, contents, deps());
      if (saved.failedSetlists.length === 0) { onSaved(); return; }
      setPartial({ saved, failed: saved.failedSetlists });
    } catch (e) {
      setError(fill(text.saveFailed, { reason: reasonOf(e) }));
    }
    setBusy(false);
  };

  /** The editor's done: a split with whole-PDF lines first asks what they do; anything else saves at once. */
  const done = (songs: EditorSong[], numPages: number) => {
    if (wholeLines.length === 0) { void save(songs, numPages); return; }
    setError(null);
    setChoice(null);
    setStep({ songs, numPages });
  };

  const saveFromStep = () => {
    if (!step || choice === null) return;
    const song = choice === 'leave' ? undefined : step.songs.find((s) => s.key === choice.song);
    void save(step.songs, step.numPages, song ? { title: song.title, first: song.first, last: song.last } : undefined);
  };

  const retry = async () => {
    if (!partial || busy) return;
    setBusy(true);
    const { saved, failed } = partial;
    const still = saved.repointedTo
      ? await repointWholeLines(saved.collection.id, saved.repointedTo, failed, repointCollectionLines, saved.repointedByChart)
      : await rewriteMovedLines(saved.collection.id, saved.before, saved.moves, failed, rewriteCollectionLines);
    if (still.length === 0) { onSaved(); return; }
    setPartial({ saved, failed: still });
    setBusy(false);
  };

  if (load.status === 'loading') {
    // The viewer underneath is covered and inert from the start: this is the one control until the listing settles.
    return (
      <Modal onClose={onClose} titleId={headingId} panelClassName={PANEL}>
        <p id={headingId} role="status" className="p-4 text-sm text-ink-strong">{text.loading}</p>
        <div className="flex gap-2 border-t border-line p-4">
          <button type="button" onClick={onClose} className={BUTTON}>{text.cancel}</button>
        </div>
      </Modal>
    );
  }

  if (load.status === 'failed') {
    return (
      <Modal onClose={onClose} titleId={headingId} panelClassName={PANEL}>
        <p id={headingId} role="alert" className="p-4 text-sm text-danger">{load.message}</p>
        <div className="flex gap-2 border-t border-line p-4">
          <button type="button" onClick={onClose} className={BUTTON}>{text.close}</button>
        </div>
      </Modal>
    );
  }

  if (partial) {
    const n = partial.failed.length;
    return (
      <Modal onClose={busy ? () => {} : onSaved} titleId={headingId} panelClassName={PANEL}>
        <p id={headingId} role="status" className="p-4 text-sm text-ink-strong">
          {fill(n === 1 ? text.linesNotUpdated.one : text.linesNotUpdated.many, { count: n })}
        </p>
        <div className="flex gap-2 border-t border-line p-4">
          <button type="button" onClick={retry} disabled={busy} className={`${BUTTON} bg-accent-tint font-medium`}>{text.retryLines}</button>
          <button type="button" onClick={onSaved} disabled={busy} className={BUTTON}>{text.close}</button>
        </div>
      </Modal>
    );
  }

  const notice = (
    <>
      {!collection && <p role="status" className="text-sm text-ink-muted">{text.splitNote}</p>}
      {!collection && wholeLines.length > 0 && (
        <p role="status" className="text-sm text-danger">
          {fill(wholeLines.length === 1 ? text.splitWarning.one : text.splitWarning.many, { count: wholeLines.length })}
        </p>
      )}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </>
  );

  return (
    <>
      <div hidden={step !== null}>
        <ContentsEditorDialog
          pdfUrl={pdfUrl}
          pdfTitle={collection ? collection.title : chart.title}
          seeds={seeds}
          doneLabel={text.save}
          notice={notice}
          busy={busy}
          // The editor hands `done` the songs to save only: one it left out is never sent to the store or the step.
          catalog={catalog}
          onCancel={onClose}
          onDone={done}
        />
      </div>
      {step && (
        <WholeLinesStep
          lines={wholeLines} songs={step.songs} choice={choice} error={error} busy={busy}
          onChoose={setChoice} onBack={() => { setStep(null); setChoice(null); setError(null); }} onSave={saveFromStep}
        />
      )}
    </>
  );
}

/** The save step of a split with setlist lines that open the PDF whole: name the lines, choose one song for all, or leave them. */
function WholeLinesStep({ lines, songs, choice, error, busy, onChoose, onBack, onSave }: {
  lines: readonly WholePdfLine[];
  songs: readonly EditorSong[];
  choice: Choice;
  error: string | null;
  busy: boolean;
  onChoose: (c: Choice) => void;
  onBack: () => void;
  onSave: () => void;
}) {
  const headingId = useId();
  const groupId = useId();
  const words = text.wholeLines;
  const radio = 'flex min-h-11 items-center gap-3 border-2 border-line px-3';
  return (
    <Modal
      onClose={busy ? () => {} : onBack} titleId={headingId} closeOnBackdropClick={false}
      backdropClassName="fixed inset-0 z-50 bg-panel"
      panelClassName="flex h-full w-full flex-col overflow-hidden text-ink-strong"
    >
      <div className="shrink-0 border-b-2 border-line p-3">
        <h2 id={headingId} tabIndex={0} className="text-lg font-bold">{words.heading}</h2>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-3">
        <ul className="space-y-1 text-sm">
          {lines.map((l) => (
            <li key={`${l.setlistId}:${l.itemId}`} className="break-words">
              {fill(words.line, { title: l.songTitle, setlist: l.setlistName })}
            </li>
          ))}
        </ul>
        <div role="radiogroup" aria-labelledby={groupId} className="space-y-2">
          <p id={groupId} className="text-sm font-medium">{words.pointAt}</p>
          {songs.map((song) => (
            <label key={song.key} className={radio}>
              <input
                type="radio" name={groupId} disabled={busy}
                checked={choice !== null && choice !== 'leave' && choice.song === song.key}
                onChange={() => onChoose({ song: song.key })}
              />
              <span className="min-w-0 break-words">
                <span>{song.title}</span>{' '}<span className="text-sm text-ink-muted">{pagesLine(song)}</span>
              </span>
            </label>
          ))}
          <label className={radio}>
            <input type="radio" name={groupId} disabled={busy} checked={choice === 'leave'} onChange={() => onChoose('leave')} />
            <span className="min-w-0 break-words">{words.leave}</span>
          </label>
        </div>
      </div>
      <div className="shrink-0 space-y-2 border-t-2 border-line p-3">
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onBack} disabled={busy} className={BUTTON}>{words.back}</button>
          <button type="button" onClick={onSave} disabled={busy || choice === null} className={`${BUTTON} bg-accent-tint font-medium`}>
            {text.save}
          </button>
        </div>
      </div>
    </Modal>
  );
}
