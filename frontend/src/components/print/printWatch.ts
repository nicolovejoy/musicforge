/**
 * The print watch: where a print spent its time, reported in one line.
 *
 * A print that is slow, or that Safari refuses to start without a gesture,
 * throws no error, so errorCapture.ts never hears of it: on 2026-10-17 the
 * iPad home-screen app took about a minute from the Print tap to the print
 * sheet, with Safari's "blocked from automatically printing" prompt on the
 * way, and nothing recorded it. This module turns a print job into one
 * report naming the slow phase.
 *
 * Same shape as services/chartOpenWatch.ts: the deciding logic is pure and
 * driven by printWatch.test.ts through injected deps; the browser wiring
 * (`browserPrintWatch`) is a thin shell. The admin Errors panel groups
 * reports by message and shows nothing else, so the whole finding is in the
 * message. Nothing here may throw into a print.
 *
 * Phases, marked by usePdfPrint / useBarstockPrint and the surface:
 *   begin (the tap) → frame (first rAF after the tap; a late one means the
 *   main thread was blocked) → doc (page count known) → page n → decoded
 *   (surface ready) → print-called (activation read here) → print-returned
 *   → beforeprint → afterprint; or fail / abort.
 *
 * One report per job, at the first of afterprint, fail, or a fallback timer
 * after print-called when afterprint has not come. The timer only reports;
 * it never touches the surface (the no-teardown-timer ruling stands). The
 * one exception: an `adopted` over the job's kept printed frame, after the
 * job's afterprint report, sends one more report (#856). iPad Safari fires
 * the frame's afterprint while its print sheet is still up, so a takeover
 * there is part of the same print, and it used to land on a finished job
 * and vanish. Only an adopt that kept that frame counts (`overKeptFrame`):
 * one that mounted fresh (the viewer closed and reopened) is a new print,
 * and the kept frame's teardown (`released`) ends the window. A deliberate
 * Share → Print later in the same viewer, over the same kept frame, looks
 * exactly like the late mirror and is reported as one: no event tells them
 * apart.
 */
import { reportHandledError, MAX_MESSAGE_LEN } from '@/services/errorCapture';
import { isStandaloneDisplayMode } from '@/utils/displayMode';

/** A phase this long (tap → print(), or print() → beforeprint) is a finding. */
export const PRINT_WATCH_SLOW_MS = 3000;
/** Report this long after print() if afterprint has not come. */
export const PRINT_WATCH_REPORT_AFTER_MS = 60_000;

export type PrintWatchPhase =
  | 'frame' | 'doc' | 'page' | 'decoded' | 'print-called' | 'print-returned'
  | 'beforeprint' | 'adopted' | 'afterprint' | 'fail' | 'abort'
  /** The job's kept printed frame was torn down (the next Print, the viewer closing). */
  | 'released';

export interface PrintWatchExtra {
  pages?: number;
  n?: number;
  reason?: string;
  /** At print-called: the surface's page boxes, text length and <img> count, and whether its root is still in a document. */
  chars?: number;
  images?: number;
  attached?: boolean;
  /** At adopted: the browser print mounted over the last job's kept printed frame (#856). */
  overKeptFrame?: boolean;
}

/** Milliseconds since the tap for each phase seen; absent means not seen. */
export interface PrintWatchTimes {
  frame?: number;
  doc?: number;
  pages?: number;
  lastPage?: number;
  decoded?: number;
  printCalled?: number;
  /** navigator.userActivation.isActive at print-called; null where unsupported. */
  activation?: boolean | null;
  /** The surface at print-called: page boxes, text length, root still in its document. */
  printedPages?: number;
  printedChars?: number;
  /** <img> elements in the surface: a PDF chart prints as page images, with no text (#852). */
  printedImages?: number;
  printedAttached?: boolean;
  printReturned?: number;
  beforeprint?: number;
  /** A top-window beforeprint took the frame job over as a browser-started print (#777). */
  adopted?: number;
  afterprint?: number;
  /** The fallback timer fired before afterprint. */
  afterprintPending?: boolean;
  failed?: string;
}

export type PrintWatchVerdict =
  | 'failed' | 'blank' | 'adopted mid-print' | 'adopted after afterprint'
  | 'without user activation' | 'slow preparation' | 'slow start' | 'ok';

export interface PrintWatchDeps {
  report: (message: string) => void;
  /** Milliseconds, any monotonic origin. */
  now: () => number;
  /** navigator.userActivation.isActive, or null where unsupported. */
  activation: () => boolean | null;
  /** Installed (home-screen) app: a good job is reported too. */
  standalone: boolean;
  viewport: () => string;
  setTimer: (fn: () => void, ms: number) => number;
  clearTimer: (handle: number) => void;
}

export interface PrintWatch {
  /** The Print tap. Replaces any unfinished job silently. */
  begin: () => void;
  mark: (phase: PrintWatchPhase, extra?: PrintWatchExtra) => void;
}

export function printWatchVerdict(t: PrintWatchTimes): PrintWatchVerdict {
  if (t.failed !== undefined) return 'failed';
  // An image-only surface (a PDF chart's pages) has no text and is not blank (#852).
  const noContent = t.printedChars === 0 && !(t.printedImages !== undefined && t.printedImages > 0);
  if (t.printedPages === 0 || noContent || t.printedAttached === false) return 'blank';
  if (t.adopted !== undefined) return t.afterprint !== undefined && t.adopted > t.afterprint ? 'adopted after afterprint' : 'adopted mid-print';
  if (t.activation === false) return 'without user activation';
  if (t.printCalled !== undefined && t.printCalled >= PRINT_WATCH_SLOW_MS) return 'slow preparation';
  if (t.printCalled !== undefined && (t.beforeprint === undefined || t.beforeprint - t.printCalled >= PRINT_WATCH_SLOW_MS)) return 'slow start';
  return 'ok';
}

function fmt(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

export function printWatchMessage(
  verdict: PrintWatchVerdict,
  t: PrintWatchTimes,
  env: { standalone: boolean; viewport: string },
): string {
  const parts: string[] = [];
  if (t.frame !== undefined) parts.push(`frame ${fmt(t.frame)}`);
  if (t.doc !== undefined) parts.push(`doc ${fmt(t.doc)}`);
  if (t.pages !== undefined && t.lastPage !== undefined) parts.push(`${t.pages} ${t.pages === 1 ? 'page' : 'pages'} ${fmt(t.lastPage)}`);
  if (t.decoded !== undefined) parts.push(`decoded ${fmt(t.decoded)}`);
  if (t.printCalled !== undefined) {
    const act = t.activation === null || t.activation === undefined ? '?' : t.activation ? 'yes' : 'no';
    parts.push(`print() ${fmt(t.printCalled)} act=${act}`);
  }
  if (t.printedPages !== undefined || t.printedChars !== undefined) {
    const images = t.printedImages !== undefined ? `/${t.printedImages}img` : '';
    parts.push(`content ${t.printedPages ?? '?'}p/${t.printedChars ?? '?'}c${images}${t.printedAttached === false ? ' detached' : ''}`);
  }
  if (t.printReturned !== undefined) parts.push(`returned ${fmt(t.printReturned)}`);
  if (t.beforeprint !== undefined) parts.push(`beforeprint ${fmt(t.beforeprint)}`);
  // A takeover after afterprint is told after it, as its delay (#856).
  const adoptedLate = t.adopted !== undefined && t.afterprint !== undefined && t.adopted > t.afterprint;
  if (t.adopted !== undefined && !adoptedLate) parts.push(`adopted ${fmt(t.adopted)}`);
  if (t.afterprint !== undefined) parts.push(`afterprint ${fmt(t.afterprint)}`);
  else if (t.afterprintPending) parts.push('afterprint: not yet');
  if (adoptedLate) parts.push(`adopted +${fmt(t.adopted! - t.afterprint!)} after afterprint`);
  if (t.failed !== undefined) parts.push(`error: ${t.failed}`);
  if (env.standalone) parts.push('standalone');
  parts.push(env.viewport);
  const message = `Print: ${verdict} — ${parts.join(' · ')}`;
  return message.length > MAX_MESSAGE_LEN ? `${message.slice(0, MAX_MESSAGE_LEN - 1)}…` : message;
}

interface Job {
  startedAt: number;
  times: PrintWatchTimes;
  timer: number | null;
  reported: boolean;
}

export function createPrintWatch(deps: PrintWatchDeps): PrintWatch {
  let job: Job | null = null;
  // The last job that reported at afterprint, until the next begin or its
  // kept frame's teardown: a late `adopted` over that frame is pinned on it,
  // once (#856).
  let afterprinted: Job | null = null;

  function clearTimer(j: Job): void {
    if (j.timer !== null) deps.clearTimer(j.timer);
    j.timer = null;
  }

  function finish(j: Job): void {
    clearTimer(j);
    if (j.reported) return;
    j.reported = true;
    const verdict = printWatchVerdict(j.times);
    if (verdict === 'ok' && !deps.standalone) return;
    deps.report(printWatchMessage(verdict, j.times, { standalone: deps.standalone, viewport: deps.viewport() }));
  }

  return {
    begin() {
      try {
        if (job) clearTimer(job);
        afterprinted = null;
        job = { startedAt: deps.now(), times: {}, timer: null, reported: false };
      } catch {
        /* never throw */
      }
    },
    mark(phase, extra = {}) {
      try {
        const j = job;
        if (!j) {
          const late = afterprinted;
          if (phase === 'released') afterprinted = null;
          if (phase === 'adopted' && extra.overKeptFrame && late) {
            afterprinted = null;
            late.times.adopted = deps.now() - late.startedAt;
            deps.report(printWatchMessage(printWatchVerdict(late.times), late.times, { standalone: deps.standalone, viewport: deps.viewport() }));
          }
          return;
        }
        const at = deps.now() - j.startedAt;
        const t = j.times;
        switch (phase) {
          case 'frame': t.frame = at; break;
          case 'doc': t.doc = at; t.pages = extra.pages; break;
          case 'page': t.lastPage = at; break;
          case 'decoded': t.decoded = at; break;
          case 'print-called':
            t.printCalled = at;
            t.activation = deps.activation();
            t.printedPages = extra.pages;
            t.printedChars = extra.chars;
            t.printedImages = extra.images;
            t.printedAttached = extra.attached;
            j.timer = deps.setTimer(() => {
              try {
                j.timer = null;
                if (job !== j || j.reported) return;
                t.afterprintPending = true;
                finish(j);
              } catch {
                /* never throw */
              }
            }, PRINT_WATCH_REPORT_AFTER_MS);
            break;
          case 'print-returned': t.printReturned = at; break;
          case 'beforeprint': t.beforeprint = at; break;
          case 'adopted': t.adopted = at; break;
          case 'afterprint':
            t.afterprint = at;
            finish(j);
            job = null;
            afterprinted = j;
            break;
          case 'fail':
            t.failed = extra.reason ?? 'unknown';
            finish(j);
            job = null;
            break;
          case 'abort':
            clearTimer(j);
            job = null;
            break;
          case 'released': break; // an older job's frame, replaced by this one
        }
      } catch {
        /* never throw */
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Browser wiring (thin shell — not unit-tested)
// ---------------------------------------------------------------------------

function activation(): boolean | null {
  const nav = navigator as Navigator & { userActivation?: { isActive: boolean } };
  return nav.userActivation ? nav.userActivation.isActive : null;
}

let browserWatch: PrintWatch | null = null;

/** The app's one watch, created on first use (needs `window`). */
export function browserPrintWatch(): PrintWatch {
  if (!browserWatch) {
    browserWatch = createPrintWatch({
      report: message => reportHandledError(message),
      now: () => performance.now(),
      activation,
      standalone: isStandaloneDisplayMode(),
      viewport: () => `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}`,
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: handle => window.clearTimeout(handle),
    });
    // beforeprint is the browser starting its snapshot: the one mark that
    // places a delay after print() (Safari's prompt, the sheet's build).
    const watch = browserWatch;
    window.addEventListener('beforeprint', () => watch.mark('beforeprint'));
  }
  return browserWatch;
}
