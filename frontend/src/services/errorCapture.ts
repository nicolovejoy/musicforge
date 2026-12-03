// Self-rolled client error capture (#289, Web).
//
// Uncaught JS errors, unhandled promise rejections, and React ErrorBoundary
// catches are POSTed to the backend (/api/client-errors), which writes them to
// Firestore `clientErrors` via the Admin SDK. No third-party service — the
// ecosystem policy is measurement minimalism, and the reader is
// tools/client_errors_report.py.
//
// Rules this module exists to enforce (mirrors services/telemetry.ts):
//
//  1. Capture NEVER throws and NEVER recurses. An error inside the reporter
//     must not report itself — a reentrancy flag drops anything raised while a
//     capture is in flight, and every public entry point is try/caught.
//  2. No import of firebase.ts. The uid getter is injected at init (main.tsx),
//     keeping this module cycle-free and unit-testable.
//  3. Bounded everywhere: dedupe by message+stack per session, max reports per
//     session, minimum interval between reports, and a bounded localStorage
//     queue for offline capture (camp wifi is the exact scenario — the error
//     survives the outage and flushes on the `online` event / next app start).
//
// Extract-and-test pattern: all decision logic is pure (evaluateReport,
// buildReport, boundQueue) and driven by errorCapture.test.ts; the DOM/window
// wiring at the bottom is a thin shell over createErrorCapture().

import { trackEvent } from './telemetry';

// Baked in at build time (vite.config.ts's `define`) — see usageBeacon.ts's
// __BUILD_ID__ comment for the format and why (#547, 2026-09-16).
declare const __BUILD_ID__: string;

// ---------------------------------------------------------------------------
// Pure logic
// ---------------------------------------------------------------------------

export const MAX_MESSAGE_LEN = 500;
export const MAX_STACK_LEN = 4096;
export const MAX_REPORTS_PER_SESSION = 10;
export const MIN_INTERVAL_MS = 5000;
export const MAX_QUEUE_ENTRIES = 20;
export const QUEUE_STORAGE_KEY = 'mf_client_error_queue_v1';

export interface ErrorReport {
  message: string;
  stack?: string;
  /** Which capture path produced this — window.onerror / unhandledrejection / boundary. */
  source: string;
  url: string;
  userAgent: string;
  appVersion?: string;
  /** Web build id (#547) — `<sha7>@<UTC minute>`, see usageBeacon.ts. */
  build?: string;
  uid?: string;
  /** Client wall clock, ISO-8601 UTC. The server stamps its own receivedAt. */
  clientTimestamp: string;
}

export interface CaptureState {
  /** Dedupe keys already reported this session. */
  seen: ReadonlySet<string>;
  /** Reports allowed so far this session (dedupe-dropped ones don't count). */
  count: number;
  /** Epoch ms of the last allowed report, or null. */
  lastSentAt: number | null;
}

export function initialCaptureState(): CaptureState {
  return { seen: new Set(), count: 0, lastSentAt: null };
}

export function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

/** Identical message+stack → one report per session. */
export function dedupeKey(message: string, stack: string | undefined): string {
  return `${message} ${stack ?? ''}`;
}

export type ReportDecision =
  | { allowed: true; next: CaptureState }
  | { allowed: false; reason: 'duplicate' | 'session-cap' | 'too-soon'; next: CaptureState };

/**
 * Pure gate: dedupe → session cap → min interval. State only advances when the
 * report is allowed, so a burst of drops can't consume the session budget.
 */
export function evaluateReport(state: CaptureState, key: string, now: number): ReportDecision {
  if (state.seen.has(key)) {
    return { allowed: false, reason: 'duplicate', next: state };
  }
  if (state.count >= MAX_REPORTS_PER_SESSION) {
    return { allowed: false, reason: 'session-cap', next: state };
  }
  if (state.lastSentAt !== null && now - state.lastSentAt < MIN_INTERVAL_MS) {
    return { allowed: false, reason: 'too-soon', next: state };
  }
  const seen = new Set(state.seen);
  seen.add(key);
  return { allowed: true, next: { seen, count: state.count + 1, lastSentAt: now } };
}

export interface BuildReportInput {
  message: unknown;
  stack?: string | undefined;
  source: string;
  url: string;
  userAgent: string;
  appVersion?: string | undefined;
  build?: string | undefined;
  uid?: string | null | undefined;
  now: Date;
}

/** Normalize + truncate into the wire shape. Never throws on weird inputs. */
export function buildReport(input: BuildReportInput): ErrorReport {
  let message: string;
  try {
    message = typeof input.message === 'string' ? input.message : String(input.message);
  } catch {
    message = '(unstringifiable error)';
  }
  const report: ErrorReport = {
    message: truncate(message || '(empty message)', MAX_MESSAGE_LEN),
    source: input.source,
    url: truncate(input.url, MAX_MESSAGE_LEN),
    userAgent: truncate(input.userAgent, MAX_MESSAGE_LEN),
    clientTimestamp: input.now.toISOString(),
  };
  if (input.stack) report.stack = truncate(input.stack, MAX_STACK_LEN);
  if (input.appVersion) report.appVersion = truncate(input.appVersion, 100);
  if (input.build) report.build = truncate(input.build, 40);
  if (input.uid) report.uid = input.uid;
  return report;
}

/** Append with a hard cap; oldest entries drop first. Pure. */
export function boundQueue(queue: ErrorReport[], entry: ErrorReport): ErrorReport[] {
  const next = [...queue, entry];
  return next.length > MAX_QUEUE_ENTRIES ? next.slice(next.length - MAX_QUEUE_ENTRIES) : next;
}

/** Tolerant decode of the persisted queue — garbage in storage means empty. */
export function decodeQueue(raw: string | null): ErrorReport[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (e): e is ErrorReport =>
          !!e && typeof e === 'object' && typeof (e as ErrorReport).message === 'string',
      )
      .slice(-MAX_QUEUE_ENTRIES);
  } catch {
    return [];
  }
}

// Well-known benign browser noise. ResizeObserver emits this when layout
// settles a frame late; every browser fires it and nothing is wrong. It was
// 22 of 22 prod reports in the 2026-08-16 window — pure budget burn.
const IGNORED_MESSAGE_PATTERNS: readonly RegExp[] = [
  /^ResizeObserver loop completed with undelivered notifications/,
  /^ResizeObserver loop limit exceeded/,
];

/** Benign noise that must not consume the session report budget. */
export function isIgnorableError(message: string): boolean {
  return IGNORED_MESSAGE_PATTERNS.some((re) => re.test(message));
}

/**
 * Dev and e2e sessions (vite on localhost:5180) reach the same prod backend
 * through the dev proxy, so without this gate they write into prod
 * clientErrors (#313 dev-report scoping). Dev errors belong in the console.
 */
export function shouldReportFromHost(hostname: string): boolean {
  return hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '[::1]';
}

/** Extract message + stack from an unhandledrejection reason of any shape. */
export function describeRejectionReason(reason: unknown): { message: string; stack?: string } {
  if (reason instanceof Error) {
    return { message: reason.message || reason.name, stack: reason.stack };
  }
  if (typeof reason === 'string') return { message: reason };
  try {
    return { message: `Unhandled rejection: ${JSON.stringify(reason)}` };
  } catch {
    return { message: 'Unhandled rejection: (unserializable reason)' };
  }
}

// ---------------------------------------------------------------------------
// Capture engine (injected deps → unit-testable, incl. the reentrancy guard)
// ---------------------------------------------------------------------------

export interface CaptureDeps {
  /** POST one report. Resolves on 2xx, rejects otherwise (caller queues). */
  send: (report: ErrorReport) => Promise<void>;
  loadQueue: () => ErrorReport[];
  saveQueue: (queue: ErrorReport[]) => void;
  getUid: () => string | null;
  now: () => Date;
  url: () => string;
  userAgent: () => string;
  appVersion?: string;
  /** Web build id (#547) — `<sha7>@<UTC minute>`, see usageBeacon.ts. */
  build?: string;
  /** Coarse GA4 mirror; defaults to services/telemetry trackEvent. */
  track?: (event: string, params: Record<string, string>) => void;
}

export interface ErrorCapture {
  capture: (message: unknown, stack: string | undefined, source: string) => void;
  reportBoundaryError: (error: Error, componentStack: string | null | undefined) => void;
  handleWindowError: (event: ErrorEvent) => void;
  handleRejection: (event: PromiseRejectionEvent) => void;
  /** Retry queued reports (app start + `online` event). */
  flushQueue: () => Promise<void>;
  /** Test seam. */
  _getState: () => CaptureState;
}

export function createErrorCapture(deps: CaptureDeps): ErrorCapture {
  let state = initialCaptureState();
  // Reentrancy guard: true while a capture is being processed. Any error that
  // fires during that window (including one thrown by our own code) is dropped
  // instead of recursing.
  let capturing = false;
  let flushing = false;
  const track = deps.track ?? trackEvent;

  function capture(message: unknown, stack: string | undefined, source: string): void {
    if (capturing) return;
    capturing = true;
    try {
      const report = buildReport({
        message,
        stack,
        source,
        url: deps.url(),
        userAgent: deps.userAgent(),
        appVersion: deps.appVersion,
        build: deps.build,
        uid: safeGetUid(),
        now: deps.now(),
      });
      if (isIgnorableError(report.message)) return;

      const decision = evaluateReport(state, dedupeKey(report.message, report.stack), deps.now().getTime());
      state = decision.next;
      if (!decision.allowed) return;

      // Coarse GA4 mirror (telemetry truncates to its own 100-char cap).
      track('client_error', { message: report.message.slice(0, 100), source });

      void deps
        .send(report)
        .catch(() => {
          // Offline / backend down: persist for the `online` flush.
          try {
            deps.saveQueue(boundQueue(deps.loadQueue(), report));
          } catch {
            /* storage full/unavailable — drop. */
          }
        });
    } catch {
      /* Capture must never throw. */
    } finally {
      capturing = false;
    }
  }

  function safeGetUid(): string | null {
    try {
      return deps.getUid();
    } catch {
      return null;
    }
  }

  async function flushQueue(): Promise<void> {
    if (flushing) return;
    flushing = true;
    try {
      let queue = deps.loadQueue();
      while (queue.length > 0) {
        const [head, ...rest] = queue;
        try {
          await deps.send(head);
        } catch {
          // Still failing — keep the remainder (head included) and stop.
          deps.saveQueue(queue);
          return;
        }
        queue = rest;
        deps.saveQueue(queue);
      }
    } catch {
      /* Never throw. */
    } finally {
      flushing = false;
    }
  }

  return {
    capture,
    reportBoundaryError(error, componentStack) {
      try {
        const stack = componentStack
          ? `${error.stack ?? ''}\nComponent stack:${componentStack}`
          : error.stack;
        capture(error.message || error.name, stack ?? undefined, 'boundary');
      } catch {
        /* never throw */
      }
    },
    handleWindowError(event) {
      try {
        const err = event.error as Error | undefined;
        const message = err?.message || event.message || '(unknown error)';
        const stack =
          err?.stack ??
          (event.filename ? `at ${event.filename}:${event.lineno}:${event.colno}` : undefined);
        capture(message, stack, 'window.onerror');
      } catch {
        /* never throw */
      }
    },
    handleRejection(event) {
      try {
        const { message, stack } = describeRejectionReason(event.reason);
        capture(message, stack, 'unhandledrejection');
      } catch {
        /* never throw */
      }
    },
    flushQueue,
    _getState: () => state,
  };
}

// ---------------------------------------------------------------------------
// Browser wiring (thin shell — not unit-tested)
// ---------------------------------------------------------------------------

const ENDPOINT = `${import.meta.env.VITE_BACKEND_URL || ''}/api/client-errors`;

let singleton: ErrorCapture | null = null;

function browserDeps(getUid: () => string | null, getIdToken: () => Promise<string | null>): CaptureDeps {
  return {
    send: async (report) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      try {
        const token = await getIdToken();
        if (token) headers['Authorization'] = `Bearer ${token}`;
      } catch {
        /* Token unavailable — report goes out unauthenticated. */
      }
      const resp = await fetch(ENDPOINT, {
        method: 'POST',
        headers,
        body: JSON.stringify(report),
        keepalive: true,
      });
      if (!resp.ok) throw new Error(`client-errors POST ${resp.status}`);
    },
    loadQueue: () => decodeQueue(localStorage.getItem(QUEUE_STORAGE_KEY)),
    saveQueue: (queue) => {
      if (queue.length === 0) localStorage.removeItem(QUEUE_STORAGE_KEY);
      else localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
    },
    getUid,
    now: () => new Date(),
    url: () => window.location.href,
    userAgent: () => navigator.userAgent,
    build: __BUILD_ID__,
  };
}

export interface InitErrorCaptureOptions {
  /** Lazy uid lookup — injected so this module never imports firebase.ts. */
  getUid: () => string | null;
  /** Lazy ID-token lookup for the Authorization header; may resolve null. */
  getIdToken?: () => Promise<string | null>;
}

/**
 * Install window handlers + flush any queued reports. Call once from main.tsx.
 * Safe to call in any environment — failures are swallowed.
 */
export function initErrorCapture(options: InitErrorCaptureOptions): void {
  try {
    if (singleton) return;
    if (!shouldReportFromHost(window.location.hostname)) return;
    singleton = createErrorCapture(
      browserDeps(options.getUid, options.getIdToken ?? (() => Promise.resolve(null))),
    );
    window.addEventListener('error', (event) => singleton?.handleWindowError(event));
    window.addEventListener('unhandledrejection', (event) => singleton?.handleRejection(event));
    window.addEventListener('online', () => void singleton?.flushQueue());
    void singleton.flushQueue();
  } catch {
    /* Error capture is best-effort; never break app boot. */
  }
}

/**
 * A failure the app handled, or a wait it noticed, that throws nothing and so
 * reaches none of the handlers above (chartOpenWatch.ts, the open path's
 * bail-outs). Keep `message` constant per cause so the reader groups it; the
 * particulars go in `detail`. No-op until initErrorCapture has run.
 */
export function reportHandledError(message: string, detail?: string): void {
  try {
    singleton?.capture(message, detail, 'handled');
  } catch {
    /* never throw */
  }
}

/** ErrorBoundary hook — no-op until initErrorCapture has run. */
export function reportBoundaryError(error: Error, componentStack: string | null | undefined): void {
  try {
    singleton?.reportBoundaryError(error, componentStack);
  } catch {
    /* never throw */
  }
}
