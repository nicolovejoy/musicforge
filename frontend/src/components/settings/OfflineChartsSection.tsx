// #528: what this device holds of the chart PDF cache, and a way to clear it.
// Logic and copy live in offlineChartsLogic.ts; the store is pdfCacheStorage.ts.
// The confirm uses the shared Modal (useDialogChrome), like Disconnect in
// StorageSection.tsx.
import { useCallback, useEffect, useId, useState } from 'react';
import { deletePdfCacheEntries, listPdfCacheEntries, type PdfCacheEntry } from '../pdfCacheStorage';
import { Modal } from '../Modal';
import {
  OFFLINE_CHARTS_COPY as COPY,
  clearConfirmText,
  clearPlan,
  offlineChartsSummaryText,
  summarizeOfflineCharts,
  type OfflineChartsSummary,
} from './offlineChartsLogic';

type Listing =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'ready'; entries: PdfCacheEntry[] };

function ClearConfirmDialog({ summary, busy, onCancel, onConfirm }: {
  summary: OfflineChartsSummary;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (includePinned: boolean) => void;
}) {
  const titleId = useId();
  // Ruling 6: off by default, so a plain Clear never takes a gig's saved charts.
  const [includePinned, setIncludePinned] = useState(false);
  const nothingToClear = !includePinned && summary.unpinned === 0;
  return (
    <Modal onClose={onCancel} titleId={titleId}
      panelClassName="bg-panel border-2 border-line rounded-none w-full max-w-md shadow-2xl">
      <div className="p-4 border-b border-line">
        <h3 id={titleId} className="text-lg font-bold text-ink-strong">{COPY.confirmTitle}</h3>
      </div>
      <div className="p-4 space-y-3">
        <p className="text-sm text-ink-muted">{clearConfirmText(summary, includePinned)}</p>
        {summary.pinned > 0 && (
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
  const [listing, setListing] = useState<Listing>({ status: 'loading' });
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);

  const reload = useCallback(async () => {
    const entries = await listPdfCacheEntries();
    setListing(entries ? { status: 'ready', entries } : { status: 'unavailable' });
    return entries;
  }, []);

  useEffect(() => {
    let live = true;
    void listPdfCacheEntries().then((entries) => {
      if (live) setListing(entries ? { status: 'ready', entries } : { status: 'unavailable' });
    });
    return () => { live = false; };
  }, []);

  const entries = listing.status === 'ready' ? listing.entries : [];
  const summary = summarizeOfflineCharts(entries);

  // The list read at mount can be stale by now (Save offline keeps running
  // after the setlist page unmounts; another tab can pin a chart), so Clear
  // re-reads it before the confirm states any count. The store also re-checks
  // each entry's pinned header at delete time.
  const openConfirm = () => {
    void reload().then((entries) => { if (entries) setConfirming(true); });
  };

  const confirmClear = (includePinned: boolean) => {
    if (clearing) return;
    setClearing(true);
    void deletePdfCacheEntries(clearPlan(entries, includePinned), { includePinned })
      .then(() => reload())
      .finally(() => {
        setClearing(false);
        setConfirming(false);
      });
  };

  return (
    <section aria-labelledby={headingId} className="p-4 bg-surface rounded-none border-2 border-line space-y-2">
      <h3 id={headingId} className="text-ink-hover">{COPY.heading}</h3>
      {listing.status === 'unavailable' ? (
        <p className="text-xs text-ink-muted">{COPY.unavailable}</p>
      ) : (
        <>
          <p className="text-xs text-ink-muted">{COPY.covers}</p>
          <p className="text-sm text-ink-strong">
            {listing.status === 'loading' ? COPY.loading : offlineChartsSummaryText(summary)}
          </p>
          <button
            type="button"
            disabled={listing.status !== 'ready' || summary.total === 0}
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
          busy={clearing}
          onCancel={() => setConfirming(false)}
          onConfirm={confirmClear}
        />
      )}
    </section>
  );
}
