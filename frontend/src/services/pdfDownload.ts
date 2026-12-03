// Stage 2 of opening a chart: fetching the rendered PDF that /v2/generate
// pointed at, into a blob.
//
// This existed inline as `await fetch(result.url); await response.blob()` with
// no status check. A presigned S3 URL that has expired answers 403 with an XML
// body — `.blob()` succeeds, so the error document was handed to the viewer
// AND written into the persistent cache under a key that looks like a valid
// chart. One expired URL could poison an offline setlist until its signature
// changed. Checking `ok` is the fix; doing it here means both call sites get
// it and the behavior is testable without rendering the viewer.

import {
  classifyStatus,
  pdfLoadError,
  type PdfLoadSource,
} from '@/utils/pdfRetryLogic';
import { trackPdfLoadFailed } from './telemetry';
import { notePdfDownloaded } from '@/utils/pdfLoadTiming';

export interface PdfDownloadContext {
  /** Song title, for the failure event. */
  title: string;
  source: PdfLoadSource;
  /** Start of the whole open attempt, so `ms` measures user-visible latency. */
  startedAt?: number;
}

/**
 * Fetch a rendered PDF as a blob. Throws a reported PdfLoadError (stage
 * `download`) on a non-ok response; network failures propagate as-is and are
 * reported by the caller's catch.
 */
export async function downloadPdfBlob(url: string, ctx: PdfDownloadContext): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) {
    const elapsedMs = Date.now() - (ctx.startedAt ?? Date.now());
    trackPdfLoadFailed({
      title: ctx.title,
      stage: 'download',
      kind: 'http',
      status: response.status,
      ms: elapsedMs,
      source: ctx.source,
    });
    throw pdfLoadError(`Could not download the rendered chart (HTTP ${response.status}).`, {
      stage: 'download',
      kind: classifyStatus(response.status),
      status: response.status,
      elapsedMs,
      reported: true,
    });
  }
  const blob = await response.blob();
  // Stamp the download stage on the open's timing entry (no-op when the
  // URL was never timed, e.g. the viewer's share/download button).
  notePdfDownloaded(url);
  return blob;
}
