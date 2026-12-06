// Drives the import's upload queue (utils/importQueueLogic.ts): one loop at a time saves the waiting files to Drive in
// list order. Drive is listed once when a loop starts (a batch, or a retry after it ended); each upload gets that
// listing plus what the batch saved, so the duplicate check and the minted chart ids see the batch's own files. The
// chart ids the batch has minted (a PDF with many songs mints one per song, which no chart listing shows) ride to every
// later save beside the shelf's, from start to the batch's last retry.
// While a file waits or saves, leaving the page asks first. After unmount the loop dispatches nothing and starts no
// further upload; an upload already sent still completes in Drive.
import { useCallback, useEffect, useRef, useState } from 'react';
import { readPdfFacts } from '@/services/pdfFacts';
import type {
  CollectionSaveInput,
  ImportWriteOptions,
  PdfUploadInput,
  ScoreWithSourceInput,
  ScoreWithSourceSaved,
} from '@/storage/chartStore';
import { sha256Hex } from '@/utils/bundleHash';
import type { StoredChart, StoredCollection } from '@/storage/driveTypes';
import {
  EMPTY_QUEUE,
  importFailureOf,
  nextWaiting,
  queueProgress,
  queueReducer,
  type QueueAction,
  type QueueState,
} from '@/utils/importQueueLogic';
import type { ImportItem } from '@/utils/importReviewLogic';

export interface ImportQueueDeps {
  listCharts: () => Promise<StoredChart[]>;
  /** The PDFs with many songs, listed with the charts: their songs' chart ids are never minted again, whatever
   *  Browse has listed so far. A failed listing fails the waiting items, as a failed chart listing does. */
  listCollections: () => Promise<StoredCollection[]>;
  upload: (title: string, file: File, input: PdfUploadInput, opts: ImportWriteOptions) => Promise<StoredChart>;
  readFacts?: typeof readPdfFacts;
  /** A score item (MusicXML import): saves the chart and keeps its source beside it. */
  saveScore?: (input: ScoreWithSourceInput, opts: ImportWriteOptions) => Promise<ScoreWithSourceSaved>;
  /** A PDF with many songs (an item with `collection`): saves the PDF and its songs as page ranges. */
  saveCollection?: (input: CollectionSaveInput) => Promise<StoredCollection>;
  /** A score's source bytes as picked; the file's own bytes when absent. */
  readBytes?: (file: File) => Promise<Uint8Array>;
  hash?: (bytes: Uint8Array) => Promise<string>;
  publisherSlug?: string;
  takenChartIds: ReadonlySet<string>;
}

/** The shelf's chart ids, the listed collections' song ids and the ones this batch has minted so far; the shelf's own
 *  set when there are none of the others. */
function takenWith(shelf: ReadonlySet<string>, listed: ReadonlySet<string>, batch: ReadonlySet<string>): ReadonlySet<string> {
  return listed.size === 0 && batch.size === 0 ? shelf : new Set([...shelf, ...listed, ...batch]);
}

/** Every chart id a song of these PDFs with many songs holds. */
function entryChartIds(collections: readonly StoredCollection[]): Set<string> {
  const ids = new Set<string>();
  for (const c of collections) for (const e of c.entries) if (e.chartId) ids.add(e.chartId);
  return ids;
}

async function fileBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

export function useImportQueue(
  files: ReadonlyMap<string, File>,
  deps: ImportQueueDeps,
): {
  state: QueueState;
  /** True from start or a retry until no item is waiting or saving. */
  running: boolean;
  start: (items: readonly ImportItem[]) => void;
  stop: () => void;
  retry: (rowId: string) => void;
  retryAll: () => void;
  /** Marks a saved PDF with many songs whose setlist could not be made. */
  setlistNotMade: (rowId: string) => void;
} {
  const [state, setState] = useState<QueueState>(EMPTY_QUEUE);
  // The loop reads and writes the state through this ref, so it never sees a stale render's state.
  const stateRef = useRef<QueueState>(EMPTY_QUEUE);
  const mountedRef = useRef(true);
  const loopingRef = useRef(false);
  // The listing the current loop holds; null means the next loop lists Drive again.
  const listedRef = useRef<StoredChart[] | null>(null);
  // The chart ids of the songs of the PDFs with many songs, from the listing the current loop holds.
  const collectionIdsRef = useRef<ReadonlySet<string>>(new Set());
  // The chart ids this batch's saves were given; emptied only by start.
  const mintedRef = useRef<Set<string>>(new Set());
  const filesRef = useRef(files);
  const depsRef = useRef(deps);

  useEffect(() => {
    filesRef.current = files;
    depsRef.current = deps;
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const apply = useCallback((action: QueueAction) => {
    if (!mountedRef.current) return;
    stateRef.current = queueReducer(stateRef.current, action);
    setState(stateRef.current);
  }, []);

  const loop = useCallback(async () => {
    if (loopingRef.current) return;
    loopingRef.current = true;
    try {
      if (!nextWaiting(stateRef.current)) return;
      let listed = listedRef.current;
      if (!listed) {
        try {
          const [charts, collections] = await Promise.all([depsRef.current.listCharts(), depsRef.current.listCollections()]);
          listed = [...charts];
          collectionIdsRef.current = entryChartIds(collections);
        } catch (err) {
          const failure = importFailureOf(err);
          for (const i of stateRef.current.items) {
            if (i.status === 'waiting') apply({ type: 'FAILED', rowId: i.rowId, failure });
          }
          return;
        }
        listedRef.current = listed;
      }
      for (;;) {
        if (!mountedRef.current) return;
        const item = nextWaiting(stateRef.current);
        if (!item) break;
        apply({ type: 'SAVING', rowId: item.rowId });
        try {
          const file = filesRef.current.get(item.rowId);
          if (!file) throw new Error('No file for this row');
          const d = depsRef.current;
          const takenChartIds = takenWith(d.takenChartIds, collectionIdsRef.current, mintedRef.current);
          if (item.score) {
            if (!d.saveScore) throw new Error('No way to save a score');
            const bytes = await (d.readBytes ?? fileBytes)(file);
            const sha256 = await (d.hash ?? sha256Hex)(bytes);
            if (!mountedRef.current) return; // no save starts after unmount
            const input: ScoreWithSourceInput = {
              title: item.title,
              barstock: item.score.barstock,
              source: { fileName: item.fileName, bytes, sha256 },
              ...(d.publisherSlug ? { publisherSlug: d.publisherSlug } : {}),
              takenChartIds,
            };
            const saved = await d.saveScore(input, { listed });
            listed.push(saved.chart);
            if (saved.chart.chartId) mintedRef.current.add(saved.chart.chartId);
            apply({ type: 'SAVED', rowId: item.rowId, ...(saved.sourceKept ? {} : { sourceNotKept: true as const }) });
            continue;
          }
          if (item.collection && !d.saveCollection) throw new Error('No way to save a PDF with many songs');
          const facts = await (d.readFacts ?? readPdfFacts)(file, { countPages: async () => item.pages });
          if (!mountedRef.current) return; // no upload starts after unmount
          if (item.collection && d.saveCollection) {
            const input: CollectionSaveInput = {
              title: item.title,
              file,
              ...(facts.sha256 !== null ? { sha256: facts.sha256 } : {}),
              ...(facts.pages !== null ? { pages: facts.pages } : {}),
              writtenFor: item.collection.writtenFor,
              entries: item.collection.entries,
              ...(d.publisherSlug ? { publisherSlug: d.publisherSlug } : {}),
              takenChartIds,
            };
            const saved = await d.saveCollection(input);
            for (const e of saved.entries) if (e.chartId) mintedRef.current.add(e.chartId);
            apply({ type: 'SAVED', rowId: item.rowId, collection: saved });
            continue;
          }
          const input: PdfUploadInput = {
            ...item.details,
            takenChartIds,
            ...(facts.sha256 !== null ? { sha256: facts.sha256 } : {}),
            ...(facts.pages !== null ? { pages: facts.pages } : {}),
            ...(d.publisherSlug ? { publisherSlug: d.publisherSlug } : {}),
          };
          const saved = await d.upload(item.title, file, input, { listed });
          listed.push(saved);
          if (saved.chartId) mintedRef.current.add(saved.chartId);
          apply({ type: 'SAVED', rowId: item.rowId });
        } catch (err) {
          apply({ type: 'FAILED', rowId: item.rowId, failure: importFailureOf(err) });
        }
      }
    } finally {
      // Synchronous from the loop's last look at the state: a retry either lands before it (the loop takes the
      // item) or after it (the retry starts a new loop).
      if (stateRef.current.stopping) apply({ type: 'STOPPED' });
      loopingRef.current = false;
    }
  }, [apply]);

  const start = useCallback(
    (items: readonly ImportItem[]) => {
      if (loopingRef.current) return;
      listedRef.current = null;
      mintedRef.current = new Set();
      apply({ type: 'START', items });
      void loop();
    },
    [apply, loop],
  );

  const stop = useCallback(() => apply({ type: 'STOP' }), [apply]);

  const retry = useCallback(
    (rowId: string) => {
      listedRef.current = null;
      apply({ type: 'RETRY', rowId });
      void loop();
    },
    [apply, loop],
  );

  const retryAll = useCallback(() => {
    listedRef.current = null;
    apply({ type: 'RETRY_ALL' });
    void loop();
  }, [apply, loop]);

  const setlistNotMade = useCallback((rowId: string) => apply({ type: 'SETLIST_NOT_MADE', rowId }), [apply]);

  const running = queueProgress(state).active;

  useEffect(() => {
    if (!running) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [running]);

  return { state, running, start, stop, retry, retryAll, setlistNotMade };
}
