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

import copy from '@/content/offlinePdfs.json';
import type { PdfHead } from '@/storage/scoreMirrorLogic';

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
  covers: 'Charts you have opened in a setlist or saved offline, and PDFs you have opened or saved, kept on this device. The song list and the app itself are not counted here.',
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

/** What the device's PDF store holds: uploaded PDFs kept from Drive ("saved" is `pinnedAt` set). */
export interface KeptPdfsSummary {
  total: number;
  pinned: number;
  unpinned: number;
  bytes: number;
}

export function summarizeKeptPdfs(heads: readonly PdfHead[]): KeptPdfsSummary {
  let pinned = 0;
  let bytes = 0;
  for (const h of heads) {
    if (h.pinnedAt !== undefined) pinned += 1;
    bytes += validBytes(h.bytes);
  }
  return { total: heads.length, pinned, unpinned: heads.length - pinned, bytes };
}

/** The Kept PDFs part's one line: "3 PDFs kept · 2 saved offline · about 61 MB". */
export function keptPdfsSummaryText(s: KeptPdfsSummary): string {
  if (s.total === 0) return copy.settings.empty;
  const count = s.total === 1 ? copy.settings.pdfOne : copy.settings.pdfs.replace('{n}', String(s.total));
  return copy.settings.summary
    .replace('{count}', count)
    .replace('{saved}', String(s.pinned))
    .replace('{size}', approxSizeLabel(s.bytes));
}

export interface KeptPdfLine {
  fileId: string;
  title: string;
  size: string;
  saved: boolean;
}

/** One line per kept PDF, newest first by `pinnedAt ?? lastUsedAt`. */
export function keptPdfLines(heads: readonly PdfHead[]): KeptPdfLine[] {
  return [...heads]
    .sort((a, b) => (b.pinnedAt ?? b.lastUsedAt) - (a.pinnedAt ?? a.lastUsedAt))
    .map(h => ({
      fileId: h.fileId,
      title: h.title || copy.settings.untitled,
      size: approxSizeLabel(h.bytes),
      saved: h.pinnedAt !== undefined,
    }));
}

/** The file ids a Clear deletes from the PDF store: unsaved only, or every PDF when `includePinned`. */
export function pdfClearPlan(heads: readonly PdfHead[], includePinned: boolean): string[] {
  return heads.filter(h => includePinned || h.pinnedAt === undefined).map(h => h.fileId);
}

const pdfsGo = (n: number) => (n === 1 ? copy.settings.confirmPdfOne : copy.settings.confirmPdfs.replace('{count}', String(n)));
const onlyPdfsGo = (n: number) => (n === 1 ? copy.settings.confirmOnlyPdfOne : copy.settings.confirmOnlyPdfs.replace('{count}', String(n)));

const staysText = (n: number) => (n === 1 ? copy.settings.confirmStaysOne : copy.settings.confirmStays.replace('{count}', String(n)));

/** The confirm's body: how many go, and how many saved-offline charts and PDFs stay (ruling 6). */
export function clearConfirmText(s: OfflineChartsSummary, includePinned: boolean, pdfs?: KeptPdfsSummary): string {
  const p = pdfs ? (includePinned ? pdfs.total : pdfs.unpinned) : 0;
  const savedAll = s.pinned + (pdfs?.pinned ?? 0);
  if (includePinned && savedAll > 0) {
    const what = p === 0
      ? cachedCharts(s.total)
      : s.total === 0 ? onlyPdfsGo(p) : `${cachedCharts(s.total)} ${pdfsGo(p)}`;
    // "all 1 cached chart" reads wrong: no "all" when the first count named is 1.
    const all = (s.total === 0 ? p : s.total) === 1 ? '' : 'all ';
    return `Remove ${all}${what} from this device, including ${savedAll} saved offline? `
      + 'A saved-offline setlist will need Save offline again before it opens without a network.';
  }
  // Reaching here the tick is off or nothing is saved, so saved PDFs stay exactly when there are some.
  const pdfsStay = includePinned ? 0 : pdfs?.pinned ?? 0;
  const stay = (s.pinned === 0
    ? 'No charts are saved offline.'
    : `${s.pinned} saved-offline ${s.pinned === 1 ? 'chart stays' : 'charts stay'}.`)
    + (pdfsStay === 0 ? '' : ` ${staysText(pdfsStay)}`);
  const c = includePinned ? s.total : s.unpinned;
  if (p > 0) {
    const what = c === 0 ? onlyPdfsGo(p) : `${cachedCharts(c)} ${pdfsGo(p)}`;
    return `Remove ${what} from this device? ${stay}`;
  }
  if (s.unpinned === 0) return `No cached charts to remove. ${stay}`;
  return `Remove ${cachedCharts(s.unpinned)} from this device? ${stay}`;
}
