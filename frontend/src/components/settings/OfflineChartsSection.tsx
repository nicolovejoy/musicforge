// #528: what this device holds of the chart PDF cache, and a way to clear it.
// Logic and copy live in offlineChartsLogic.ts; the store is pdfCacheStorage.ts.
// The confirm uses the shared Modal (useDialogChrome), like Disconnect in
// StorageSection.tsx.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { deletePdfCacheEntries, listPdfCacheEntries, type PdfCacheEntry } from '../pdfCacheStorage';
import { Modal } from '../Modal';
import copy from '@/content/offlinePdfs.json';
import { useScoreMirror } from '@/contexts/MirrorContext';
import { useKeptPdfs } from '@/contexts/KeptPdfsContext';
import type { PdfHead } from '@/storage/scoreMirrorLogic';
import {
  OFFLINE_CHARTS_COPY as COPY,
  clearConfirmText,
  clearPlan,
  keptPdfLines,
  keptPdfsSummaryText,
  offlineChartsSummaryText,
  pdfClearPlan,
  summarizeKeptPdfs,
  summarizeOfflineCharts,
  type KeptPdfsSummary,
  type OfflineChartsSummary,
} from './offlineChartsLogic';

type Listing =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'ready'; entries: PdfCacheEntry[] };

function ClearConfirmDialog({ summary, pdfs, busy, onCancel, onConfirm }: {
  summary: OfflineChartsSummary;
  /** The kept PDFs as just read; undefined when there is no mirror or the read failed. */
  pdfs: KeptPdfsSummary | undefined;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (includePinned: boolean) => void;
}) {
  const titleId = useId();
  // Ruling 6: off by default, so a plain Clear never takes a gig's saved charts.
  const [includePinned, setIncludePinned] = useState(false);
  const goes = includePinned
    ? summary.total + (pdfs?.total ?? 0)
    : summary.unpinned + (pdfs?.unpinned ?? 0);
  const nothingToClear = goes === 0;
  return (
    <Modal onClose={onCancel} titleId={titleId}
      panelClassName="bg-panel border-2 border-line rounded-none w-full max-w-md shadow-2xl">
      <div className="p-4 border-b border-line">
        <h3 id={titleId} className="text-lg font-bold text-ink-strong">{COPY.confirmTitle}</h3>
      </div>
      <div className="p-4 space-y-3">
        <p className="text-sm text-ink-muted">{clearConfirmText(summary, includePinned, pdfs)}</p>
        {summary.pinned + (pdfs?.pinned ?? 0) > 0 && (
          <label className="flex items-center gap-2 text-sm text-ink-strong cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includePinned}
              onChange={(event) => setIncludePinned(event.target.checked)}
              className="h-4 w-4 accent-[var(--mf-accent)]"
            />
            <span>{COPY.includePinned}</span>
          </label>
        )}
      </div>
      <div className="p-4 border-t border-line flex gap-2">
        <button type="button" onClick={onCancel} className="flex-1 py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none font-medium transition-colors">{COPY.cancel}</button>
        <button type="button" disabled={busy || nothingToClear} onClick={() => onConfirm(includePinned)}
          aria-label={COPY.confirm}
          className="flex-1 py-2 bg-accent-tint hover:bg-accent-tint/80 border-2 border-line text-ink-strong rounded-none font-medium transition-colors disabled:opacity-50">
          {busy ? COPY.clearing : COPY.confirm}
        </button>
      </div>
    </Modal>
  );
}

export function OfflineChartsSection() {
  const headingId = useId();
  const keptHeadingId = useId();
  const mirror = useScoreMirror();
  const { refresh: refreshKeptPdfs } = useKeptPdfs();
  const [listing, setListing] = useState<Listing>({ status: 'loading' });
  // The PDF store's heads: null until a read has landed (and for good if none does).
  // A later failed read keeps the last good list on screen.
  const [heads, setHeads] = useState<readonly PdfHead[] | null>(null);
  // The heads the open confirm acts on: its own fresh read, or null when that read failed.
  const [confirming, setConfirming] = useState<{ heads: readonly PdfHead[] | null } | null>(null);
  const [clearing, setClearing] = useState(false);
  // The mirror the panel is mounted on now: null after unmount, so a read that lands late is dropped.
  const liveMirror = useRef(mirror);

  const reload = useCallback(async () => {
    const entries = await listPdfCacheEntries();
    setListing(entries ? { status: 'ready', entries } : { status: 'unavailable' });
    return entries;
  }, []);

  // Null on a storage failure (the IndexedDB mirror rejects): the part then shows
  // what was last read, or nothing, never a false "none kept".
  const reloadHeads = useCallback(async (): Promise<readonly PdfHead[] | null> => {
    if (!mirror) return null;
    try {
      const read = await mirror.listPdfHeads();
      if (liveMirror.current !== mirror) return null;
      setHeads(read);
      return read;
    } catch (err) {
      console.warn('Failed to read the PDFs kept on this device:', err);
      return null;
    }
  }, [mirror]);

  useEffect(() => {
    let live = true;
    void listPdfCacheEntries().then((entries) => {
      if (live) setListing(entries ? { status: 'ready', entries } : { status: 'unavailable' });
    });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    liveMirror.current = mirror;
    // A new mirror is a new account's store: nothing read, no confirm of the old one open.
    setHeads(null);
    setConfirming(null);
    if (!mirror) return () => { liveMirror.current = null; };
    let live = true;
    mirror.listPdfHeads()
      .then((read) => { if (live) setHeads(read); })
      .catch((err: unknown) => { console.warn('Failed to read the PDFs kept on this device:', err); });
    return () => { live = false; liveMirror.current = null; };
  }, [mirror]);

  const entries = listing.status === 'ready' ? listing.entries : [];
  const summary = summarizeOfflineCharts(entries);
  const keptHeads = mirror ? heads : null;
  const keptSummary = keptHeads ? summarizeKeptPdfs(keptHeads) : null;

  // The list read at mount can be stale by now (Save offline keeps running
  // after the setlist page unmounts; another tab can pin a chart), so Clear
  // re-reads it before the confirm states any count. The store also re-checks
  // each entry's pinned header at delete time.
  const openConfirm = () => {
    void Promise.all([reload(), reloadHeads()]).then(([entries, read]) => {
      if (entries) setConfirming({ heads: read });
    });
  };

  const confirmClear = (includePinned: boolean) => {
    if (clearing || !confirming) return;
    setClearing(true);
    const pdfHeads = confirming.heads;
    void (async () => {
      try {
        await deletePdfCacheEntries(clearPlan(entries, includePinned), { includePinned });
        if (mirror && pdfHeads) await mirror.deletePdfs(pdfClearPlan(pdfHeads, includePinned), { keepSaved: !includePinned });
      } finally {
        // Whatever was removed, show what the device holds now, and tell the rows elsewhere.
        await Promise.all([reload(), reloadHeads()]);
        await refreshKeptPdfs().catch(() => {});
      }
    })().catch((err: unknown) => {
      console.warn('Failed to clear the charts kept on this device:', err);
    }).finally(() => {
      setClearing(false);
      setConfirming(null);
    });
  };

  const keptPart = keptHeads && keptSummary && (
    <div className="space-y-1">
      <h4 id={keptHeadingId} className="text-ink-hover">{copy.settings.heading}</h4>
      <p className="text-sm text-ink-strong">{keptPdfsSummaryText(keptSummary)}</p>
      {keptHeads.length > 0 && (
        <ul aria-labelledby={keptHeadingId} className="text-xs text-ink-muted space-y-0.5">
          {keptPdfLines(keptHeads).map((line) => (
            <li key={line.fileId} className="flex flex-wrap gap-x-2">
              <span className="text-ink-strong">{line.title}</span>
              <span>{line.size}</span>
              {line.saved && <span>{copy.settings.savedMark}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <section aria-labelledby={headingId} className="p-4 bg-surface rounded-none border-2 border-line space-y-2">
      <h3 id={headingId} className="text-ink-hover">{COPY.heading}</h3>
      {listing.status === 'unavailable' ? (
        <>
          <p className="text-xs text-ink-muted">{COPY.unavailable}</p>
          {keptPart}
        </>
      ) : (
        <>
          <p className="text-xs text-ink-muted">{COPY.covers}</p>
          <p className="text-sm text-ink-strong">
            {listing.status === 'loading' ? COPY.loading : offlineChartsSummaryText(summary)}
          </p>
          {keptPart}
          <button
            type="button"
            disabled={listing.status !== 'ready' || summary.total + (keptSummary?.total ?? 0) === 0}
            onClick={openConfirm}
            className="w-full py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none border border-line font-medium transition-colors disabled:opacity-50"
          >
            {COPY.clear}
          </button>
        </>
      )}
      {confirming && listing.status === 'ready' && (
        <ClearConfirmDialog
          summary={summary}
          pdfs={confirming.heads ? summarizeKeptPdfs(confirming.heads) : undefined}
          busy={clearing}
          onCancel={() => setConfirming(null)}
          onConfirm={confirmClear}
        />
      )}
    </section>
  );
}
