/**
 * #528: the Settings "Offline charts" panel, as pure functions. The panel
 * reads the chart PDF cache (`pdfCacheStorage.ts`, Cache API
 * `musicforge-pdf-v1`) and nothing else: the catalog snapshot
 * (`catalogCache.ts`) and the service worker's precache are not counted and
 * not cleared here.
 *
 * Ruling 6: Clear removes only the unpinned (opportunistic) entries unless the
 * user ticks "Also remove saved-offline charts", so a plain Clear can never
 * wipe a gig's saved setlist.
 */

/** One stored chart PDF: its cache URL, whether "Save offline" pinned it, its size. */
export interface OfflineChartEntry {
  url: string;
  pinned: boolean;
  /** Content-Length when the stored response carries one, else the body's size. */
  bytes: number;
}

export interface OfflineChartsSummary {
  total: number;
  pinned: number;
  unpinned: number;
  bytes: number;
}

/** Reader-facing text for the panel and its confirm. */
export const OFFLINE_CHARTS_COPY = {
  heading: 'Offline charts',
  covers: 'Charts you have opened in a setlist or saved offline, kept on this device. The song list and the app itself are not counted here.',
  empty: 'No charts are cached on this device.',
  loading: 'Checking this device…',
  unavailable: 'This browser does not let MusicForge keep charts on this device (a private window does this), so there is nothing to show or clear.',
  clear: 'Clear',
  confirmTitle: 'Clear offline charts?',
  includePinned: 'Also remove saved-offline charts',
  cancel: 'Cancel',
  confirm: 'Clear',
  clearing: 'Clearing…',
} as const;

const charts = (n: number) => `${n} ${n === 1 ? 'chart' : 'charts'}`;
const cachedCharts = (n: number) => `${n} cached ${n === 1 ? 'chart' : 'charts'}`;

const validBytes = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

export function summarizeOfflineCharts(entries: readonly OfflineChartEntry[]): OfflineChartsSummary {
  let pinned = 0;
  let bytes = 0;
  for (const e of entries) {
    if (e.pinned) pinned += 1;
    bytes += validBytes(e.bytes);
  }
  return { total: entries.length, pinned, unpinned: entries.length - pinned, bytes };
}

/** "about 150 KB", "about 3.5 MB", "about 87 MB", "about 1.3 GB". */
export function approxSizeLabel(bytes: number): string {
  const b = validBytes(bytes);
  const KB = 1024;
  const MB = KB * 1024;
  const GB = MB * 1024;
  if (b < MB) return `about ${Math.ceil(b / KB)} KB`;
  if (b < 1000 * MB) {
    const mb = b / MB;
    return `about ${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  }
  return `about ${(b / GB).toFixed(1)} GB`;
}

/** The panel's one line: "5 charts cached · 2 saved offline · about 1.0 MB". */
export function offlineChartsSummaryText(s: OfflineChartsSummary): string {
  if (s.total === 0) return OFFLINE_CHARTS_COPY.empty;
  return `${charts(s.total)} cached · ${s.pinned} saved offline · ${approxSizeLabel(s.bytes)}`;
}

/** The cache URLs a Clear deletes: unpinned only, or every entry when `includePinned`. */
export function clearPlan(entries: readonly OfflineChartEntry[], includePinned: boolean): string[] {
  return entries.filter(e => includePinned || !e.pinned).map(e => e.url);
}

/** The confirm's body: how many go, and how many saved-offline charts stay (ruling 6). */
export function clearConfirmText(s: OfflineChartsSummary, includePinned: boolean): string {
  if (includePinned && s.pinned > 0) {
    return `Remove all ${cachedCharts(s.total)} from this device, including ${s.pinned} saved offline? `
      + 'A saved-offline setlist will need Save offline again before it opens without a network.';
  }
  const stay = s.pinned === 0
    ? 'No charts are saved offline.'
    : `${s.pinned} saved-offline ${s.pinned === 1 ? 'chart stays' : 'charts stay'}.`;
  if (s.unpinned === 0) return `No cached charts to remove. ${stay}`;
  return `Remove ${cachedCharts(s.unpinned)} from this device? ${stay}`;
}
