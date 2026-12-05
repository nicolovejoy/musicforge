// Drives the import's upload queue (utils/importQueueLogic.ts): one loop at a time saves the waiting files to Drive in
// list order. Drive is listed once when a loop starts (a batch, or a retry after it ended); each upload gets that
// listing plus what the batch saved, so the duplicate check and the minted chart ids see the batch's own files.
// While a file waits or saves, leaving the page asks first. After unmount the loop dispatches nothing and starts no
// further upload; an upload already sent still completes in Drive.
import { useCallback, useEffect, useRef, useState } from 'react';
import { readPdfFacts } from '@/services/pdfFacts';
import type {
  ImportWriteOptions,
  PdfUploadInput,
  ScoreWithSourceInput,
  ScoreWithSourceSaved,
} from '@/storage/chartStore';
import { sha256Hex } from '@/utils/bundleHash';
import type { StoredChart } from '@/storage/driveTypes';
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
  upload: (title: string, file: File, input: PdfUploadInput, opts: ImportWriteOptions) => Promise<StoredChart>;
  readFacts?: typeof readPdfFacts;
  /** A score item (MusicXML import): saves the chart and keeps its source beside it. */
  saveScore?: (input: ScoreWithSourceInput, opts: ImportWriteOptions) => Promise<ScoreWithSourceSaved>;
  /** A score's source bytes as picked; the file's own bytes when absent. */
  readBytes?: (file: File) => Promise<Uint8Array>;
  hash?: (bytes: Uint8Array) => Promise<string>;
  publisherSlug?: string;
  takenChartIds: ReadonlySet<string>;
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
} {
  const [state, setState] = useState<QueueState>(EMPTY_QUEUE);
  // The loop reads and writes the state through this ref, so it never sees a stale render's state.
  const stateRef = useRef<QueueState>(EMPTY_QUEUE);
  const mountedRef = useRef(true);
  const loopingRef = useRef(false);
  // The listing the current loop holds; null means the next loop lists Drive again.
  const listedRef = useRef<StoredChart[] | null>(null);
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
          listed = [...(await depsRef.current.listCharts())];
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
              takenChartIds: d.takenChartIds,
            };
            const saved = await d.saveScore(input, { listed });
            listed.push(saved.chart);
            apply({ type: 'SAVED', rowId: item.rowId, ...(saved.sourceKept ? {} : { sourceNotKept: true as const }) });
            continue;
          }
          const facts = await (d.readFacts ?? readPdfFacts)(file, { countPages: async () => item.pages });
          if (!mountedRef.current) return; // no upload starts after unmount
          const input: PdfUploadInput = {
            ...item.details,
            takenChartIds: d.takenChartIds,
            ...(facts.sha256 !== null ? { sha256: facts.sha256 } : {}),
            ...(facts.pages !== null ? { pages: facts.pages } : {}),
            ...(d.publisherSlug ? { publisherSlug: d.publisherSlug } : {}),
          };
          const saved = await d.upload(item.title, file, input, { listed });
          listed.push(saved);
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

  return { state, running, start, stop, retry, retryAll };
}
