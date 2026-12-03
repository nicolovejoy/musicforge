// Web Share Level 2 for the PDF viewer's download button (#252 Gap 1, Task 3
// of docs/superpowers/sdd/2026-08-24-pre-freeze-b-builds): sharing a chart
// today means download -> Files app -> ~5 taps to AirDrop it. Chrome 151
// against prod verified `navigator.share`/`navigator.canShare` present and
// `canShare({files:[pdf]})` -> true for a real PDF blob.
//
// Kept pure and separate from PDFViewer.tsx so the availability gate (and
// its "any throw -> not shareable" rule) is unit-testable without rendering
// a component, and so a browser with neither API — every desktop browser
// today — provably takes the exact same path as before this feature landed.

/**
 * The slice of `Navigator` this module needs. Typed narrower than the real
 * DOM `Navigator` (whose `.share`/`.canShare` are declared non-optional,
 * even though most browsers don't implement them) so both a real
 * `navigator` and a partial test double satisfy it.
 */
export interface ShareCapableNavigator {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data: ShareData) => boolean;
}

/**
 * True iff the platform can share `file` via the Web Share API: both
 * `navigator.share` and `navigator.canShare` must exist, and `canShare`
 * must say yes for this exact file. Any throw from `canShare` (some
 * implementations reject unsupported MIME types by throwing rather than
 * returning false) is treated as "not shareable", never as a crash.
 */
export function canSharePdfFile(nav: ShareCapableNavigator, file: File): boolean {
  if (typeof nav.share !== 'function' || typeof nav.canShare !== 'function') {
    return false;
  }
  try {
    return nav.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/** Wrap a fetched PDF blob as a `File` for `navigator.share({ files: [...] })`. */
export function buildPdfShareFile(blob: Blob, filename: string): File {
  return new File([blob], filename, { type: 'application/pdf' });
}

/**
 * True iff `error` is the share sheet being dismissed by the user
 * (`AbortError` — the only spec-defined cancel signal). Every other
 * rejection, including `NotAllowedError`, falls through to the anchor
 * download instead of a silent no-op: on iOS Safari, transient activation
 * can expire during the pre-share network fetch (fetching the PDF blob
 * before calling `share()`), and `share()` then rejects with
 * `NotAllowedError` even though the user never touched a cancel button —
 * exactly the camp/offline path this feature exists for. Treating that as
 * "user cancelled" would make the share button silently do nothing.
 * Duck-typed on `.name` rather than `instanceof Error`/`DOMException`,
 * since `DOMException` does not reliably extend `Error` across engines.
 */
export function isUserCancelledShare(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === 'AbortError';
}
