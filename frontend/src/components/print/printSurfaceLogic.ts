/**
 * #753: the shared print surface, pure half (no React).
 *
 * Print goes straight to the browser's print dialog. The viewer's Print
 * mounts the surface (`PrintSurface.tsx`) in a hidden same-origin iframe
 * (`createPrintFrame`) holding exactly what should print and calls that
 * frame's `print()`. The frame is kept after it prints, past its
 * `afterprint` (#852), until the next Print or the viewer closing. Nothing
 * opens a new tab, and a `blob:` URL never goes to `window.open`.
 *
 * Why a frame (#775): WebKit defers `window.print()` while the calling
 * document has any request in flight (Firestore always has one) and runs it
 * later, with no user gesture, from `finishedLoading()`; on the iPad that is
 * a 30 to 45 s wait and Safari's "blocked from automatically printing"
 * prompt. The deferral reads the calling frame's own loader, and the frame
 * starts almost no loads (its stylesheets are copied in as text). One it
 * does start: the copied fontsource `@font-face` rules fetch one Instrument
 * Sans woff2 (the body's inherited family); measured 2026-10-31, it has
 * finished before print() (`onReady` awaits `fonts.ready`), and no printed
 * text uses it.
 *
 * A print the browser started itself (Cmd+P, BarStock only) prints the top
 * document, so that path still portals the surface into <body> and adds
 * `body.print-surface-open`, which, under `@media print` only, hides `#root`
 * and shows `.print-surface` (index.css).
 *
 * This file holds the parts that can be tested without a browser: the pdf.js
 * scale for a print dpi, the frame's setup, the body-class lifecycle with its
 * object-URL revocation, image decoding, the afterprint cleanup and the
 * lifecycle state machine (never a timer: see printThenClose).
 */

import { PRINT_PAGE_MARGIN_IN } from './printPageConstants';
import type { PrintOrientation } from '@/lib/songbookGeometry';

/** Body class that switches print output from the app to the surface. */
export const PRINT_SURFACE_BODY_CLASS = 'print-surface-open';
/** Class on the surface root (in the top document, shown only in print, only while the body class is on). */
export const PRINT_SURFACE_CLASS = 'print-surface';
/** Class on one printed sheet inside the surface (one per page image). */
export const PRINT_SURFACE_PAGE_CLASS = 'print-surface-page';
/** Added to each sheet of a landscape BarStock print (#856): a 10 x 7.5in box (index.css). */
export const PRINT_SURFACE_PAGE_LANDSCAPE_CLASS = 'print-surface-page-landscape';

/** Class on the hidden iframe the app's own Print prints from. */
export const PRINT_FRAME_CLASS = 'print-frame';

/** Raster resolution for printing a PDF chart: ~1700 x 2200 px per letter page. */
export const PRINT_DPI = 200;

/** PDF user space is 72 points to the inch. */
const PDF_POINTS_PER_INCH = 72;

/**
 * Scoped page rule the surface renders while mounted (later in the document
 * than index.css's `@page`, so it wins without editing the shared rule).
 * Letter, with the print margin (PRINT_PAGE_MARGIN_IN): every printed box is
 * sized to the area inside it, so a browser that substitutes its own margin
 * (iPad Safari) still prints one page per sheet.
 */
export const PRINT_PAGE_RULE = `@page { size: letter; margin: ${PRINT_PAGE_MARGIN_IN}in; }`;

/**
 * The `@page` size rule a landscape BarStock print adds (#786), rendered in
 * the surface after PRINT_PAGE_RULE so it wins; portrait keeps the letter
 * rule. Used by the HTML sheet (`BarstockPrintSheet`, a browser-started
 * print) and by the page images (`PrintImagePages`, the Print button, #856).
 */
export const LANDSCAPE_PAGE_RULE = '@page { size: letter landscape; }';

/**
 * Class of one printed page image's sheet: the PDF path passes no
 * orientation (its pages are contained on portrait paper); a landscape
 * BarStock print's sheets are landscape boxes (#856).
 */
export function printSurfacePageClassName(orientation?: PrintOrientation): string {
  return orientation === 'landscape'
    ? `${PRINT_SURFACE_PAGE_CLASS} ${PRINT_SURFACE_PAGE_LANDSCAPE_CLASS}`
    : PRINT_SURFACE_PAGE_CLASS;
}

/**
 * Cap on a canvas's total pixel count (width x height, any aspect ratio):
 * iOS Safari refuses a canvas over 16,777,216 px in all and draws it blank.
 * A letter page at 200 dpi is ~3.7M px, so only an unusually large page is
 * ever shrunk, keeping its aspect ratio.
 */
export const MAX_PRINT_CANVAS_PIXELS = 16_777_216;

/** How long the "Couldn't prepare the print" toast stays up. */
export const PRINT_ERROR_TOAST_MS = 6000;

/** What a viewer's print status toast shows while pages are drawn, or when that fails. */
export interface PrintStatus {
  kind: 'preparing' | 'error';
  text: string;
}

/** Reader-facing copy for the viewers' print status toast (PDF, and BarStock since #856). */
export const PRINT_COPY = {
  failed: "Couldn't prepare the print",
} as const;

/** pdf.js render scale for a print dpi (`dpi / 72`). */
export function printDpiScale(dpi: number = PRINT_DPI): number {
  return dpi / PDF_POINTS_PER_INCH;
}

/**
 * pdf.js render scale for one page: the dpi scale, shrunk only if the page
 * would exceed `maxPixels` (see MAX_PRINT_CANVAS_PIXELS).
 */
export function printRenderScale(
  widthPt: number,
  heightPt: number,
  dpi: number = PRINT_DPI,
  maxPixels: number = MAX_PRINT_CANVAS_PIXELS,
): number {
  const scale = printDpiScale(dpi);
  const pixels = widthPt * scale * heightPt * scale;
  if (pixels <= maxPixels) return scale;
  return scale * Math.sqrt(maxPixels / pixels);
}

/** "Preparing 3 pages…" once the page count is known; a count-free form before. */
export function preparingPrintLabel(totalPages: number | null): string {
  if (totalPages === null) return 'Preparing the print…';
  return `Preparing ${totalPages} ${totalPages === 1 ? 'page' : 'pages'}…`;
}

/**
 * Base styles inside the print frame. The frame's document is the whole
 * printed document, so it needs no hiding of the app: only the page rule,
 * white paper and exact colours, and an undo of the app shell's
 * `html, body { height: 100%; overflow: hidden }` and fixed body (copied in
 * with the app's styles), which would clip the print to its first sheet.
 */
export const PRINT_FRAME_BASE_CSS = `${PRINT_PAGE_RULE}
html, body { margin: 0; padding: 0; background: white; color: black; height: auto !important; min-height: 0 !important; overflow: visible !important; }
body { position: static !important; width: auto !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }`;

/**
 * The text of every stylesheet the host document can read, each with its
 * media. A cross-origin sheet (a web font's) is skipped: the frame prints
 * page images only, and copying a <link> would start a load in the frame,
 * which is exactly what #775 avoids.
 */
export function readableStyleSheets(host: Document): { css: string; media: string }[] {
  const out: { css: string; media: string }[] = [];
  for (const sheet of Array.from(host.styleSheets)) {
    if (sheet.disabled) continue;
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    out.push({ css: Array.from(rules, r => r.cssText).join('\n'), media: sheet.media?.mediaText ?? '' });
  }
  return out;
}

export interface PrintFrame {
  readonly win: Window;
  readonly doc: Document;
}

const preparedFrames = new WeakMap<HTMLIFrameElement, PrintFrame>();

/**
 * Writes a standards-mode document into a same-origin about:blank iframe
 * already in `host`, carrying the host's stylesheets (as text), the host
 * <html>'s attributes (theme, font scale) and the base print styles. The
 * surface is portalled into `doc.body`. A second call for the same iframe
 * returns the first result (React may attach a ref twice).
 */
export function preparePrintFrame(frame: HTMLIFrameElement, host: Document): PrintFrame {
  const prepared = preparedFrames.get(frame);
  if (prepared) return prepared;
  const win = frame.contentWindow;
  const doc = frame.contentDocument;
  if (!win || !doc) throw new Error('Print frame has no document');
  doc.open();
  doc.write('<!doctype html><html><head><meta charset="utf-8"><title></title></head><body></body></html>');
  doc.close();
  for (const attr of Array.from(host.documentElement.attributes)) {
    doc.documentElement.setAttribute(attr.name, attr.value);
  }
  for (const { css, media } of readableStyleSheets(host)) {
    const style = doc.createElement('style');
    if (media) style.media = media;
    style.textContent = css;
    doc.head.appendChild(style);
  }
  const base = doc.createElement('style');
  base.textContent = PRINT_FRAME_BASE_CSS;
  doc.head.appendChild(base);
  const result = { win, doc };
  preparedFrames.set(frame, result);
  return result;
}

interface ClassListHost {
  classList: { add(c: string): void; remove(c: string): void };
}

export interface PrintSurfaceHandle {
  /** Removes the body class (if this is still the newest surface) and revokes every URL once. Idempotent. */
  close(): void;
  readonly closed: boolean;
}

/** The newest open surface per body: a stale handle's close must not strip a newer one's class. */
const currentSurface = new WeakMap<object, object>();

/**
 * Opens a print surface: takes ownership of `objectUrls`, which the returned
 * handle's `close()` revokes, and, for a surface in the top document (`body`
 * given: the browser-started print), adds `PRINT_SURFACE_BODY_CLASS` to it.
 * A surface in the print frame passes `null`: the frame is its own document.
 */
export function openPrintSurface(
  body: ClassListHost | null,
  objectUrls: readonly string[] = [],
  revoke: (url: string) => void = url => URL.revokeObjectURL(url),
): PrintSurfaceHandle {
  const token = {};
  if (body) {
    currentSurface.set(body, token);
    body.classList.add(PRINT_SURFACE_BODY_CLASS);
  }
  let closed = false;
  return {
    get closed() { return closed; },
    close() {
      if (closed) return;
      closed = true;
      if (body && currentSurface.get(body) === token) {
        currentSurface.delete(body);
        body.classList.remove(PRINT_SURFACE_BODY_CLASS);
      }
      for (const url of objectUrls) revoke(url);
    },
  };
}

/**
 * Resolves once every image has decoded. Printing before that prints blank
 * sheets in Safari. Rejects if any image fails.
 */
export async function decodeImages(images: Iterable<{ decode?: () => Promise<void> }>): Promise<void> {
  await Promise.all(Array.from(images, img => (img.decode ? img.decode() : Promise.resolve())));
}

/** The slice of `window` that printThenClose touches (a fake in tests). */
export interface PrintWindow {
  addEventListener(type: 'afterprint', fn: () => void): void;
  removeEventListener(type: 'afterprint', fn: () => void): void;
  print(): void;
}

/**
 * Calls `win.print()` and runs `close` exactly once, on `afterprint`. There
 * is deliberately no timer: on iOS `window.print()` returns before the print
 * sheet has built its preview, and a surface torn down then prints blank
 * (controller ruling, 2026-10-17). `close` is the caller's afterprint
 * signal, not necessarily a teardown: usePrintSurface keeps a printed frame
 * past it (#852). The returned cancel drops the listener and runs `close`
 * now (once). If print() throws, drops the listener and rethrows without
 * closing: the caller fails the job (a throw is not a finished print).
 */
export function printThenClose(win: PrintWindow, close: () => void): () => void {
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    win.removeEventListener('afterprint', finish);
    close();
  };
  // Listen before print(): Chrome fires afterprint inside the blocking call.
  win.addEventListener('afterprint', finish);
  try {
    win.print();
  } catch (err) {
    done = true;
    win.removeEventListener('afterprint', finish);
    throw err;
  }
  return finish;
}

/** Where a job's surface is mounted: the hidden print frame (our own Print) or the top document (a browser-started print). */
export type PrintSurfaceTarget = 'frame' | 'document';

/**
 * The surface's lifecycle. `preparing`: a job's surface is mounted and its
 * images are decoding. `printing`: print() has been called and the surface
 * stays mounted, hidden on screen, until afterprint. `printed`: a frame job
 * whose afterprint has come; its frame and object URLs are KEPT (#852).
 * iPad Safari fires the frame's afterprint about 130 ms after beforeprint,
 * while the print sheet is still drawing the page images, and a frame torn
 * down there (URLs revoked, frame removed) printed a blank page; text
 * survived, images did not. So a printed frame job ends only on the next
 * job (which replaces it) or `release` (the next Print, or the viewer
 * unmounting); never on a timer, never on its own afterprint, and never on
 * a browser-started print (#856, below). Cost accepted: one job's page
 * images held while the viewer is open.
 *
 * A print the browser started itself (`adopt`) mounts straight into
 * `printing` in the top document and ends on afterprint (the body class
 * must come off). It takes over a frame job still preparing (#777: the
 * browser is printing the top document, not a frame that has not printed),
 * and changes nothing while a job is `printing`, document or frame (a
 * printed frame's own beforeprint reaches the top window on iOS). Over a
 * `printed` frame job it mounts beside it and the frame is KEPT beneath
 * (`keptFrame`, #856): that beforeprint may be Cmd+P, which prints the top
 * document (#777), or iOS raising the frame's own print on the top window
 * again after the frame's afterprint, while Safari is still printing the
 * frame; the two cannot be told apart, and serving both costs nothing but
 * a second surface for one print. The document job's afterprint returns to
 * `printed`; the next job or `release` ends both. Cost accepted: a document
 * job whose top-window afterprint never comes (the iOS mirror may raise no
 * second one) keeps the body class and a stale sheet in the top document
 * until the next Print or the viewer unmounting, and a later Share → Print
 * in that window prints that stale sheet. A failed job (decode error,
 * print() threw) ends at once.
 */
export type PrintSurfaceState =
  | { phase: 'idle' }
  | { phase: 'preparing'; jobId: number; target: 'frame' }
  /** `keptFrame`: a document job over a printed frame job, which stays mounted beneath it (#856). */
  | { phase: 'printing'; jobId: number; target: PrintSurfaceTarget; keptFrame?: number }
  | { phase: 'printed'; jobId: number; target: 'frame' };

export type PrintSurfaceEvent =
  | { type: 'start'; jobId: number }
  /** A print the browser started (Cmd+P, its menu): mount straight into `printing`. */
  | { type: 'adopt'; jobId: number }
  | { type: 'ready'; jobId: number }
  | { type: 'afterprint'; jobId: number }
  | { type: 'fail'; jobId: number }
  /**
   * #867: the job's caller gave up on it (a song change mid-decode). Ends it
   * only while it is still preparing: never a job that has called print()
   * (its sheet may be up), and never a document job that took it over (#777).
   */
  | { type: 'cancel'; jobId: number }
  | { type: 'release' };

export const PRINT_SURFACE_IDLE: PrintSurfaceState = { phase: 'idle' };

export interface PrintSurfaceTransition {
  next: PrintSurfaceState;
  /** The job whose surface must be torn down (body class off, URLs revoked, unmounted), if any. */
  teardown: number | null;
  /** Set only when the printed frame kept beneath a document job goes with it (#856). */
  teardownKept?: number;
  /** True when a `ready` should go on to call print(). */
  print: boolean;
}

export function printSurfaceTransition(state: PrintSurfaceState, event: PrintSurfaceEvent): PrintSurfaceTransition {
  const current = state.phase === 'idle' ? null : state.jobId;
  const kept = state.phase === 'printing' ? state.keptFrame : undefined;
  // Ending everything mounted: the current job, and a frame kept beneath it.
  const endAll = (next: PrintSurfaceState): PrintSurfaceTransition =>
    (kept === undefined ? { next, teardown: current, print: false } : { next, teardown: current, teardownKept: kept, print: false });
  switch (event.type) {
    case 'start':
      // A second job while one is mounted replaces it: the old one goes first.
      return endAll({ phase: 'preparing', jobId: event.jobId, target: 'frame' });
    case 'adopt':
      // The browser is already printing the top document, so print() is
      // never called; the surface ends on afterprint. A document job already
      // up is the one the browser is printing: keep it. A frame job still
      // preparing is torn down and taken over (#777): the browser is not
      // printing a frame that has not called print(). A frame job that HAS
      // called print() and awaits afterprint keeps its frame: on iOS the
      // frame's own print raises beforeprint on the top window, after
      // print() has returned, and taking the job over there removed the
      // frame under the print sheet, which printed one blank page
      // (2026-10-19, the #787 smoke; headless Chromium and WebKit never
      // raise that event, so #777 could not see it). A Share → Print over
      // a frame job that never saw afterprint prints the app: accepted.
      // A `printed` frame job (its afterprint has come) is kept beneath the
      // document job, not torn down (#856): iPad Safari fires the frame's
      // afterprint while its print sheet is still up, so a top-window
      // beforeprint after it can still be the frame's own print, and #854's
      // takeover there removed the frame Safari was printing (one blank
      // sheet). Cmd+P still gets the sheet in the top document (#777).
      // The danger is removing the frame during a print pass's beforeprint;
      // pre-#854 its removal at afterprint was tolerated (the job was idle
      // and the late beforeprint found nothing to remove). Next suspect if
      // the iPad still prints blank while the watch shows the late adopted
      // row: under top-document print media, index.css's
      // `body.print-surface-open > :not(.print-surface)` is display:none and
      // that covers the kept iframe, a direct child of <body>.
      if (state.phase === 'printing') return { next: state, teardown: null, print: false };
      if (state.phase === 'printed') {
        return { next: { phase: 'printing', jobId: event.jobId, target: 'document', keptFrame: state.jobId }, teardown: null, print: false };
      }
      return { next: { phase: 'printing', jobId: event.jobId, target: 'document' }, teardown: current, print: false };
    case 'ready':
      if (state.phase === 'preparing' && state.jobId === event.jobId) {
        return { next: { phase: 'printing', jobId: event.jobId, target: 'frame' }, teardown: null, print: true };
      }
      return { next: state, teardown: null, print: false };
    case 'afterprint':
      if (state.phase === 'printing' && state.jobId === event.jobId) {
        // #852: a frame job keeps its frame and URLs past afterprint.
        if (state.target === 'frame') return { next: { phase: 'printed', jobId: event.jobId, target: 'frame' }, teardown: null, print: false };
        return { next: afterDocumentJob(kept), teardown: event.jobId, print: false };
      }
      return { next: state, teardown: null, print: false };
    case 'fail':
      if (current === event.jobId) return { next: afterDocumentJob(kept), teardown: event.jobId, print: false };
      return { next: state, teardown: null, print: false };
    case 'cancel':
      if (state.phase === 'preparing' && state.jobId === event.jobId) return { next: PRINT_SURFACE_IDLE, teardown: event.jobId, print: false };
      return { next: state, teardown: null, print: false };
    case 'release':
      return endAll(PRINT_SURFACE_IDLE);
  }
}

/** What is left once a job ends: the printed frame kept beneath it (#856), or nothing. */
function afterDocumentJob(kept: number | undefined): PrintSurfaceState {
  return kept === undefined ? PRINT_SURFACE_IDLE : { phase: 'printed', jobId: kept, target: 'frame' };
}
