// Success-path timing for opening a chart (docs/archive.md,
// step 4; plan: docs/archive.md).
//
// A chart open is three stages in three modules: api.generatePDF (one
// chokepoint for a dozen call sites), downloadPdfBlob (only the follower and
// SetlistViewer download explicitly — the browse path hands the S3 URL to
// react-pdf), and Document.onLoadSuccess in the two viewers. The failure
// event already fires from each stage's own catch; a SUCCESS event can only
// fire at the end, with a clock that started at the beginning. Rather than
// thread a timer through every call site, the generate chokepoint records a
// timestamped entry under the PDF URL and whoever finishes rendering that
// URL takes the entry and emits. Call sites that turn the URL into a blob URL
// alias the entry; delete-on-take makes the event once-per-open.
//
// Everything here is pure bookkeeping — no telemetry import, no Date.now()
// except as a default argument — so it is unit-testable and the emit glue
// (services/telemetry.ts reportPdfLoadOk) stays a few lines.

import type { PdfLoadSource } from './pdfRetryLogic';

export interface PdfLoadTimingRecord {
  title: string;
  source: PdfLoadSource;
  /** Client wall clock when the generate POST began (before any retry). */
  startedAt: number;
  /** Client wall clock when /v2/generate answered 2xx. */
  generatedAt: number;
  /** Backend's own flag: false means a LilyPond compile ran for this open. */
  cached: boolean;
  /** Backend's own generation_time_ms. */
  serverMs: number;
  /** Set by downloadPdfBlob after the body is read; absent on the browse path. */
  downloadedAt?: number;
  /** Render on device: renderChart engraved this chart in the browser. */
  engravedHere?: boolean;
}

export interface PdfLoadOkEvent {
  title: string;
  source: PdfLoadSource;
  cached: boolean;
  serverMs: number;
  /** Wall time of the generate POST, retries included. */
  generateMs: number;
  /** generatedAt → downloadedAt. Absent when the viewer fetched the URL itself. */
  downloadMs?: number;
  /**
   * Last known stage end → onLoadSuccess. On the browse path (no explicit
   * download) this INCLUDES the download, since react-pdf does both. Absent
   * for a prefetch, which never renders.
   */
  renderMs?: number;
  /** Total: startedAt → completedAt. What a human actually waited. */
  ms: number;
  /** Present (true) only when the chart was engraved in the browser. */
  engravedHere?: true;
}

/**
 * Derive the event from a record and the completion time. `rendered` is
 * false for a prefetch, which completes at download and has no render stage.
 */
export function pdfLoadOkEvent(
  rec: PdfLoadTimingRecord,
  completedAt: number,
  rendered: boolean = true,
): PdfLoadOkEvent {
  const event: PdfLoadOkEvent = {
    title: rec.title,
    source: rec.source,
    cached: rec.cached,
    serverMs: Math.round(rec.serverMs),
    generateMs: Math.max(0, Math.round(rec.generatedAt - rec.startedAt)),
    ms: Math.max(0, Math.round(completedAt - rec.startedAt)),
  };
  if (rec.downloadedAt !== undefined) {
    event.downloadMs = Math.max(0, Math.round(rec.downloadedAt - rec.generatedAt));
  }
  if (rendered) {
    const renderFrom = rec.downloadedAt ?? rec.generatedAt;
    event.renderMs = Math.max(0, Math.round(completedAt - renderFrom));
  }
  if (rec.engravedHere) event.engravedHere = true;
  return event;
}

// --- Registry ---------------------------------------------------------------
//
// Bounded: an open that never completes (download 403'd, the follower went
// stale because the leader changed songs again, a tab closed) leaves its
// entry behind, so the oldest is evicted past the cap. Map preserves
// insertion order, which is all FIFO needs.

export const PDF_LOAD_TIMING_CAP = 32;

const registry = new Map<string, PdfLoadTimingRecord>();

/** Record the generate stage under the PDF URL. Empty keys are ignored. */
export function beginPdfLoadTiming(key: string | undefined | null, rec: PdfLoadTimingRecord): void {
  if (!key) return;
  registry.delete(key); // re-insert so a repeated URL counts as newest
  registry.set(key, rec);
  while (registry.size > PDF_LOAD_TIMING_CAP) {
    const oldest = registry.keys().next().value;
    if (oldest === undefined) break;
    registry.delete(oldest);
  }
}

/** Stamp the download stage. No-op when nothing was recorded for the key. */
export function notePdfDownloaded(key: string, at: number = Date.now()): void {
  const rec = registry.get(key);
  if (rec) rec.downloadedAt = at;
}

/**
 * Move a record to a new key — for call sites that hand the viewer a blob
 * URL instead of the S3 URL the generate stage was keyed on. No-op when
 * there is nothing to move or the keys are equal.
 */
export function aliasPdfLoadTiming(from: string, to: string): void {
  if (from === to || !to) return;
  const rec = registry.get(from);
  if (!rec) return;
  registry.delete(from);
  registry.set(to, rec);
}

/**
 * Remove and return the record — the once-only guarantee lives here.
 *
 * `onlySource`: leave the record in place (and return nothing) unless it
 * was recorded with that source. Guards the one known collision: a tap on a
 * setlist item whose window-prefetch is still in flight fires a second
 * identical generate, and S3 presigned URLs signed in the same second are
 * byte-identical — most likely on exactly the cold-compile opens this
 * exists to measure. Without the guard the prefetch's completion would take
 * the tap's record (or vice versa) and skew the row.
 */
export function takePdfLoadTiming(
  key: string,
  onlySource?: PdfLoadSource,
): PdfLoadTimingRecord | undefined {
  const rec = registry.get(key);
  if (!rec) return undefined;
  if (onlySource !== undefined && rec.source !== onlySource) return undefined;
  registry.delete(key);
  return rec;
}

/** Tests only. */
export function resetPdfLoadTiming(): void {
  registry.clear();
}

/** Tests only. */
export function pdfLoadTimingSize(): number {
  return registry.size;
}
