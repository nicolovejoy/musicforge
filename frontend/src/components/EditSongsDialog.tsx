// Chart import's contents editor, opened from the PDF viewer's ⋯ menu ("Edit songs in this PDF"). On a song of a PDF
// with many songs it edits that PDF's songs; on a PDF imported as one chart it splits it into songs. A thin shell: the
// editor draws the pages, `saveContentsEdit` writes the store and then the owner's setlist lines. The whole PDF's blob
// URL is the viewer's own: nothing is downloaded again and it is never revoked here.
import { useEffect, useId, useMemo, useState } from 'react';
import copy from '@/content/manySongsPdf.json';
import { useAuth } from '@/contexts/AuthContext';
import { useSetlists } from '@/contexts/SetlistContext';
import { useStorage } from '@/contexts/StorageContext';
import { usePublisher } from '@/hooks/usePublisher';
import { rewriteMovedLines, saveContentsEdit, type ContentsEditSaved } from '@/services/contentsEditSave';
import { rewriteCollectionLines } from '@/services/setlistFirestoreService';
import type { StoredCollection } from '@/storage/driveTypes';
import type { SongSummary } from '@/types/catalog';
import type { EditorSeed, EditorSong } from '@/utils/contentsEditorLogic';
import { linesNamingWholePdf } from '@/utils/contentsLineRewriteLogic';
import { ContentsEditorDialog } from './ContentsEditorDialog';
import { Modal } from './Modal';

const text = copy.editor;

type Load =
  | { status: 'loading' }
  | { status: 'ready'; collection: StoredCollection | null }
  | { status: 'failed'; reason: string };

/** What a save that stopped half way leaves: the songs saved, these setlists not rewritten. */
interface PartialSave { saved: ContentsEditSaved; failed: string[] }

function fill(template: string, count: number): string {
  return template.replaceAll('{count}', String(count));
}

function reasonOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : String(e);
}

const PANEL = 'bg-panel border-2 border-line rounded-none w-full max-w-md shadow-2xl';
const BUTTON = 'min-h-11 flex-1 px-3 border-2 border-line text-ink-strong disabled:opacity-50';

export function EditSongsDialog({ chart, pdfUrl, takenChartIds, onClose, onSaved }: {
  /** The shelf row of the open chart: one song of a PDF with many songs (`collection_id`), or an uploaded one-chart PDF. */
  chart: SongSummary;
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
    const fail = (reason: string) => { if (live) setLoad({ status: 'failed', reason }); };
    if (!store) { fail(copy.driveNotConnected); return; }
    store.listCollections().then(
      (all) => {
        const found = all.find((c) => c.id === collectionId);
        if (!live) return;
        if (found) setLoad({ status: 'ready', collection: found });
        else fail('not found');
      },
      (e) => fail(reasonOf(e)),
    );
    return () => { live = false; };
  }, [collectionId, store]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [partial, setPartial] = useState<PartialSave | null>(null);

  const collection = load.status === 'ready' ? load.collection : null;
  const seeds = useMemo<EditorSeed[]>(
    () => (collection ? collection.entries.map((e) => ({ entryId: e.id, title: e.title, first: e.first, last: e.last })) : []),
    [collection],
  );
  const wholeLines = useMemo(
    () => (collectionId ? 0 : linesNamingWholePdf(setlists, uid, fileId)),
    [collectionId, setlists, uid, fileId],
  );

  const deps = () => ({
    mutate,
    rewriteLines: rewriteCollectionLines,
    setlists,
    uid,
    ...(publisher && !publisherLoading ? { publisherSlug: publisher.slug } : {}),
    takenChartIds,
  });

  const save = async (songs: EditorSong[], numPages: number) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const target = collection
        ? { kind: 'collection' as const, collection }
        : { kind: 'chart' as const, chartId: fileId, pages: numPages };
      const contents = songs.map(({ entryId, title, first, last }) => ({ ...(entryId !== undefined ? { entryId } : {}), title, first, last }));
      const saved = await saveContentsEdit(target, contents, deps());
      if (saved.failedSetlists.length === 0) { onSaved(); return; }
      setPartial({ saved, failed: saved.failedSetlists });
    } catch (e) {
      setError(text.saveFailed.replace('{reason}', reasonOf(e)));
    }
    setBusy(false);
  };

  const retry = async () => {
    if (!partial || busy) return;
    setBusy(true);
    const { saved, failed } = partial;
    const still = await rewriteMovedLines(saved.collection.id, saved.before, saved.moves, failed, rewriteCollectionLines);
    if (still.length === 0) { onSaved(); return; }
    setPartial({ saved, failed: still });
    setBusy(false);
  };

  if (load.status === 'loading') return null;

  if (load.status === 'failed') {
    return (
      <Modal onClose={onClose} titleId={headingId} panelClassName={PANEL}>
        <p id={headingId} role="alert" className="p-4 text-sm text-danger">{text.saveFailed.replace('{reason}', load.reason)}</p>
        <div className="flex gap-2 border-t border-line p-4">
          <button type="button" onClick={onClose} className={BUTTON}>{text.close}</button>
        </div>
      </Modal>
    );
  }

  if (partial) {
    const n = partial.failed.length;
    return (
      <Modal onClose={onSaved} titleId={headingId} panelClassName={PANEL}>
        <p id={headingId} role="status" className="p-4 text-sm text-ink-strong">
          {fill(n === 1 ? text.linesNotUpdated.one : text.linesNotUpdated.many, n)}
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
      {!collection && wholeLines > 0 && (
        <p role="status" className="text-sm text-danger">
          {fill(wholeLines === 1 ? text.splitWarning.one : text.splitWarning.many, wholeLines)}
        </p>
      )}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </>
  );

  return (
    <ContentsEditorDialog
      pdfUrl={pdfUrl}
      pdfTitle={collection ? collection.title : chart.title}
      seeds={seeds}
      doneLabel={text.save}
      notice={notice}
      busy={busy}
      onCancel={onClose}
      onDone={save}
    />
  );
}
