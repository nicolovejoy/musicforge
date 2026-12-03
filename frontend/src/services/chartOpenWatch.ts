// A watch on every BarStock chart open (Web).
//
// A chart that opens and draws nothing throws no error, so errorCapture.ts
// never hears of it: on 2026-10-10 a new user waited on a blank viewer and
// neither clientErrors nor telemetry had a row to show for it. This module
// turns that silence into a report:
//
//  - nothing rendered within RENDER_TIMEOUT_MS of the open;
//  - the reader closed the viewer after waiting SLOW_RENDER_MS with nothing drawn;
//  - the chart did render, but only after SLOW_RENDER_MS;
//  - the last visit ended (tab closed, reloaded, or hung) while a chart was
//    still opening. A breadcrumb written to localStorage before the viewer
//    mounts survives a frozen main thread, which no timer can.
//
// Same shape as errorCapture.ts: the deciding logic is pure and driven by
// chartOpenWatch.test.ts through injected deps; the browser wiring at the
// bottom is a thin shell. Nothing here may throw into an open.

import { reportHandledError } from './errorCapture';

export const RENDER_TIMEOUT_MS = 8000;
export const SLOW_RENDER_MS = 3000;
export const PENDING_STORAGE_KEY = 'mf_chart_open_pending_v1';

export interface ChartOpenContext {
  format: 'barstock';
  /** Hosted charts only: a user-held chart's title never leaves the device (docs/user-held-data.md). */
  title?: string;
  /** Length of the chart text. */
  chars: number;
  viewport: string;
  screen: string;
  dpr: number;
}

export interface PendingOpen {
  /** Epoch ms. */
  startedAt: number;
  context: ChartOpenContext;
}

export type OpenOutcome = 'rendered' | 'closed' | 'timeout';

/** The report an open's ending earns, or null when it ended well. */
export function reportForOutcome(outcome: OpenOutcome, elapsedMs: number): string | null {
  if (outcome === 'timeout') return 'Chart open: nothing rendered in time';
  if (elapsedMs < SLOW_RENDER_MS) return null;
  return outcome === 'rendered' ? 'Chart open: slow render' : 'Chart open: closed before it rendered';
}

export function encodePending(pending: PendingOpen): string {
  return JSON.stringify(pending);
}

/** Tolerant decode of the breadcrumb: garbage in storage means nothing pending. */
export function decodePending(raw: string | null): PendingOpen | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingOpen> | null;
    if (!parsed || typeof parsed.startedAt !== 'number') return null;
    if (!parsed.context || typeof parsed.context.format !== 'string') return null;
    return { startedAt: parsed.startedAt, context: parsed.context };
  } catch {
    return null;
  }
}

/** The report's detail text, one field per line. */
export function describeOpen(context: ChartOpenContext, extra: Record<string, string | number>): string {
  const fields: [string, string | number | undefined][] = [
    ['format', context.format],
    ['title', context.title],
    ['chars', context.chars],
    ['viewport', context.viewport],
    ['screen', context.screen],
    ['dpr', context.dpr],
    ...Object.entries(extra),
  ];
  return fields.filter(([, value]) => value !== undefined).map(([key, value]) => `${key}: ${value}`).join('\n');
}

// ---------------------------------------------------------------------------
// Watch engine (injected deps → unit-testable)
// ---------------------------------------------------------------------------

export interface WatchDeps {
  report: (message: string, detail: string) => void;
  /** Epoch ms. */
  now: () => number;
  load: () => string | null;
  /** null removes the breadcrumb. */
  save: (raw: string | null) => void;
  setTimer: (fn: () => void, ms: number) => number;
  clearTimer: (handle: number) => void;
  /** What the page holds when the timeout fires, e.g. `pages=0 rows=0`. */
  probe: () => string;
}

export interface ChartOpenWatch {
  /** A chart is about to open. Call before the viewer mounts. */
  begin: (context: ChartOpenContext) => void;
  /** The viewer has drawn the chart. Safe to call on every later layout. */
  rendered: () => void;
  /** The viewer went away. */
  closed: () => void;
  /** Report a breadcrumb a previous visit left behind. Call once at app start. */
  reportStale: () => void;
}

export function createChartOpenWatch(deps: WatchDeps): ChartOpenWatch {
  let pending: PendingOpen | null = null;
  let timer: number | null = null;
  let timedOut = false;

  // The breadcrumb is best-effort: blocked storage (private mode, quota) must
  // not take the timer and the reports down with it.
  function saveCrumb(raw: string | null): void {
    try {
      deps.save(raw);
    } catch {
      /* no breadcrumb this time */
    }
  }

  function settle(): void {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
    pending = null;
    timedOut = false;
    saveCrumb(null);
  }

  function end(outcome: 'rendered' | 'closed'): void {
    try {
      if (!pending) return;
      const { startedAt, context } = pending;
      const elapsedMs = deps.now() - startedAt;
      const alreadyReported = timedOut && outcome === 'closed';
      settle();
      const message = alreadyReported ? null : reportForOutcome(outcome, elapsedMs);
      if (message) deps.report(message, describeOpen(context, { elapsedMs }));
    } catch {
      /* The watch must never throw into the viewer. */
    }
  }

  return {
    begin(context) {
      try {
        settle();
        const opened: PendingOpen = { startedAt: deps.now(), context };
        pending = opened;
        saveCrumb(encodePending(opened));
        timer = deps.setTimer(() => {
          try {
            timer = null;
            if (pending !== opened) return;
            timedOut = true;
            // Reported now, so the next visit must not report it again as stale.
            saveCrumb(null);
            const elapsedMs = deps.now() - opened.startedAt;
            deps.report(
              'Chart open: nothing rendered in time',
              describeOpen(context, { elapsedMs, dom: deps.probe() }),
            );
          } catch {
            /* never throw */
          }
        }, RENDER_TIMEOUT_MS);
      } catch {
        /* never throw */
      }
    },
    rendered: () => end('rendered'),
    closed: () => end('closed'),
    reportStale() {
      try {
        const stale = decodePending(deps.load());
        if (!stale) return;
        saveCrumb(null);
        deps.report(
          'Chart open: the last visit ended before the chart rendered',
          describeOpen(stale.context, {}),
        );
      } catch {
        /* never throw */
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Browser wiring (thin shell — not unit-tested)
// ---------------------------------------------------------------------------

function probeDom(): string {
  const count = (selector: string) => document.querySelectorAll(selector).length;
  const body = document.querySelector('[data-testid="barstock-paged-body"]')?.getBoundingClientRect();
  return [
    `pages=${count('.sbv-page')}`,
    `pagedRows=${count('.sbv-page .sb-line') + count('.sbv-page .sb-note')}`,
    `scrollRows=${count('.bs-chart-line')}`,
    `pagedBody=${body ? `${Math.round(body.width)}x${Math.round(body.height)}` : 'none'}`,
    `visibility=${document.visibilityState}`,
  ].join(' ');
}

const watch = createChartOpenWatch({
  report: reportHandledError,
  now: () => Date.now(),
  load: () => localStorage.getItem(PENDING_STORAGE_KEY),
  save: (raw) => {
    if (raw === null) localStorage.removeItem(PENDING_STORAGE_KEY);
    else localStorage.setItem(PENDING_STORAGE_KEY, raw);
  },
  setTimer: (fn, ms) => window.setTimeout(fn, ms),
  clearTimer: (handle) => window.clearTimeout(handle),
  probe: probeDom,
});

/** A BarStock chart is about to open. `title` only for a chart we host. */
export function beginBarstockOpen(chart: { title?: string; chars: number }): void {
  try {
    watch.begin({
      format: 'barstock',
      title: chart.title,
      chars: chart.chars,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      screen: `${window.screen.width}x${window.screen.height}`,
      dpr: window.devicePixelRatio,
    });
  } catch {
    /* never throw */
  }
}

export const markChartRendered = watch.rendered;
export const markChartClosed = watch.closed;
export const reportStaleChartOpen = watch.reportStale;
