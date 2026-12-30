// Fail-safe GA4 event reporting.
//
// Firebase Analytics has been initialized since #252 but nothing ever called
// logEvent, so a chart that failed to open in production left no durable
// trace anywhere — only a console line in a browser nobody was watching. The
// events here are the minimum needed to answer "did that happen to anyone
// else, and how often": stage, status, elapsed time, and whether a human was
// waiting on it.
//
// Two rules this module exists to enforce:
//
//  1. Telemetry NEVER throws. Analytics is absent in e2e and the emulator,
//     blocked by ad blockers for a real slice of users, and unavailable in
//     private/insecure contexts. A reporting failure must not become a
//     user-visible failure on a path that is already an error path.
//  2. No dependency on firebase.ts. The sink is injected (firebase.ts calls
//     `setTelemetrySink` once Analytics reports supported), which keeps this
//     unit-testable and keeps every consumer free of Firebase imports.
//
// Payloads stay small and carry no PII: a song title is catalog content, and
// nothing here touches user identity, email, or setlist membership.

import type { PdfLoadOutcomeKind, PdfLoadStage, PdfLoadSource } from '@/utils/pdfRetryLogic';
import { pdfLoadOkEvent, takePdfLoadTiming, type PdfLoadOkEvent } from '@/utils/pdfLoadTiming';
import type { EngraveFallbackEvent } from '@/utils/renderCrumbLogic';
import type { ImportDoneEvent, ImportFailedEvent } from '@/utils/importCrumbLogic';
import type { LibraryFillEvent } from '@/utils/deviceLibraryLogic';
import { sendTelemetry } from './usageBeacon';

export type TelemetryParams = Record<string, string | number>;
export type TelemetrySink = (event: string, params: TelemetryParams) => void;

let sink: TelemetrySink | null = null;

/** Wire the real logger (firebase.ts) or clear it (tests). */
export function setTelemetrySink(next: TelemetrySink | null): void {
  sink = next;
}

// GA4 caps string parameter values at 100 characters; longer values are
// rejected silently, which would drop the event's most useful field.
const MAX_VALUE_LEN = 100;

function clean(params: Record<string, string | number | undefined | null>): TelemetryParams {
  const out: TelemetryParams = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    out[key] = typeof value === 'string' ? value.slice(0, MAX_VALUE_LEN) : value;
  }
  return out;
}

/** Send one event. Swallows everything — see rule 1 above. */
export function trackEvent(
  event: string,
  params: Record<string, string | number | undefined | null> = {},
): void {
  try {
    sink?.(event, clean(params));
  } catch {
    /* Analytics blocked/unavailable — never surface this to the user. */
  }
}

export interface PdfLoadFailedEvent {
  title: string;
  stage: PdfLoadStage;
  /** Coarse http/network/timeout kind — see PdfLoadOutcomeKind. */
  kind: PdfLoadOutcomeKind;
  /** HTTP status when there was one; omitted for network/timeout failures. */
  status?: number;
  /** Wall time from the start of the failed stage, ms. */
  ms?: number;
  source: PdfLoadSource;
}

/**
 * A chart did not open. One event per failure — see PdfLoadFailure.reported.
 * Reaches both sinks: GA4 and the usage beacon (#363; `status`/`ms`
 * pre-stringified, see usageBeacon's string-only field type). `source` goes
 * to both so the dashboard's failures panel can tell a follower's failed
 * load from a tap's, the way its "Chart load times" panel already can.
 *
 * Known blind spot, by construction: the beacon is itself an HTTP POST to the
 * same Fly app, so a `kind: 'network'` failure — the device was offline, or
 * never reached Fly — usually cannot report itself either. The dashboard
 * therefore under-counts exactly the connectivity case, and an `http` row is
 * proof Fly was reached and erred while the ABSENCE of rows proves nothing.
 * GA4 keeps its own queue-and-retry, so that sink stays the fuller record.
 */
export function trackPdfLoadFailed(e: PdfLoadFailedEvent): void {
  trackEvent('pdf_load_failed', {
    title: e.title,
    stage: e.stage,
    kind: e.kind,
    status: e.status,
    ms: e.ms === undefined ? undefined : Math.round(e.ms),
    source: e.source,
  });
  sendTelemetry('pdf_load_failed', {
    songTitle: e.title,
    stage: e.stage,
    kind: e.kind,
    ...(e.status !== undefined ? { status: String(e.status) } : {}),
    ...(e.ms !== undefined ? { ms: String(Math.round(e.ms)) } : {}),
    source: e.source,
  });
}

/**
 * A chart opened successfully, with how long each stage took. The failure
 * events above can only say a chart died; this one says a chart that merely
 * took 12 seconds took 12 seconds — and whether that was a LilyPond compile
 * (`cached=false`, backend's own flag), the download, or the render on an
 * old iPad. See docs/archive.md. Both sinks; the beacon gets
 * everything stringified (usageBeacon's string-only field type, as #363).
 */
export function trackPdfLoadOk(e: PdfLoadOkEvent): void {
  trackEvent('pdf_load_ok', {
    title: e.title,
    source: e.source,
    cached: e.cached ? 'true' : 'false',
    server_ms: e.serverMs,
    generate_ms: e.generateMs,
    download_ms: e.downloadMs,
    render_ms: e.renderMs,
    ms: e.ms,
  });
  sendTelemetry('pdf_load_ok', {
    songTitle: e.title,
    source: e.source,
    cached: e.cached ? 'true' : 'false',
    serverMs: String(e.serverMs),
    generateMs: String(e.generateMs),
    ...(e.downloadMs !== undefined ? { downloadMs: String(e.downloadMs) } : {}),
    ...(e.renderMs !== undefined ? { renderMs: String(e.renderMs) } : {}),
    ms: String(e.ms),
  }, e.engravedHere ? { engravedHere: true } : {});
}

/**
 * Render on device handed a chart the device held to the server (#911): the
 * reason, the engine's exit code and log tail when it failed, the Include set
 * and engine build it ran with. Beacon only, numbers stringified; renderChart
 * sends at most one per (title, reason) per page session.
 */
export function trackEngraveFallback(e: EngraveFallbackEvent): void {
  sendTelemetry('engrave_fallback', {
    songTitle: e.title,
    reason: e.reason,
    ...(e.exitCode !== undefined ? { exitCode: String(e.exitCode) } : {}),
    ...(e.logTail ? { logTail: e.logTail } : {}),
    ...(e.includeVersion ? { includeVersion: e.includeVersion } : {}),
    engineBuild: e.engineBuild,
    ...(e.source ? { source: e.source } : {}),
    ms: String(Math.round(e.ms)),
  });
}

/**
 * The device library finished a first fill or an update that did something.
 * Beacon only, numbers stringified, `includeFetched` present only when true.
 * Counts and the Include version: no chart title, no file content.
 */
export function trackLibraryFill(e: LibraryFillEvent): void {
  sendTelemetry('library_fill', {
    mode: e.mode,
    fetched: String(e.fetched),
    changed: String(e.changed),
    restamped: String(e.restamped),
    removed: String(e.removed),
    missing: String(e.missing),
    includeVersion: e.includeVersion,
    ...(e.includeFetched ? { includeFetched: 'true' } : {}),
    ms: String(Math.round(e.ms)),
  });
}

/** The device library gave up on a pass. `message` is already one line, at most 160 characters. */
export function trackLibrarySkipped(e: { message: string }): void {
  sendTelemetry('library_skipped', { message: e.message });
}

/**
 * One held copy refresh pass finished. Beacon only. `fields` is
 * heldCopyRefreshFields' answer: counts as strings and the reason the pass
 * stopped early, nothing that names a chart or a file.
 */
export function trackHeldCopyRefresh(fields: Record<string, string>): void {
  sendTelemetry('held_copy_refresh', fields);
}

/** A bundle import finished (#911). Beacon only, numbers stringified, an empty release omitted. */
export function trackBundleImportDone(e: ImportDoneEvent): void {
  sendTelemetry('bundle_import_done', {
    ...(e.release ? { release: e.release } : {}),
    added: String(e.added),
    revised: String(e.revised),
    skipped: String(e.skipped),
    ms: String(Math.round(e.ms)),
  });
}

/** A bundle import failed (#911); `release` only when the import was asked for one. */
export function trackBundleImportFailed(e: ImportFailedEvent): void {
  sendTelemetry('bundle_import_failed', {
    ...(e.release ? { release: e.release } : {}),
    errorKind: e.errorKind,
    ms: String(Math.round(e.ms)),
  });
}

/**
 * Complete a timed open: take the registry entry api.generatePDF recorded
 * under this URL (or the blob URL a call site aliased it to), derive the
 * stage durations, emit once. Silent when there is no entry — a react-pdf
 * remount of an already-reported document, an offline-cache hit that never
 * went through generate, a native barstock render. `rendered` is false for
 * a prefetch, which completes at download and has no render stage.
 * `onlySource` — see takePdfLoadTiming: a prefetch must not consume a tap's
 * record for the same URL.
 */
export function reportPdfLoadOk(
  key: string,
  opts: { completedAt?: number; rendered?: boolean; onlySource?: PdfLoadSource } = {},
): void {
  try {
    const rec = takePdfLoadTiming(key, opts.onlySource);
    if (!rec) return;
    trackPdfLoadOk(pdfLoadOkEvent(rec, opts.completedAt ?? Date.now(), opts.rendered ?? true));
  } catch {
    /* never throw — see rule 1 above */
  }
}

// --- Acquisition funnel (#252 / camp-sharing spec 2026-08-12) ---
//
// The join QR's observed failure was motivational, not mechanical: people hit
// the sign-in wall before seeing any music and gave up "somehow". These
// events make the funnel measurable — join link → sign-in → band joined — so
// usage queries can say where people actually drop. Names are load-bearing:
// they are what the GA4 queries will key on. The two top-of-funnel events
// (`landing_view`, `join_cta`) went with the camp teaser page in #507 and
// their senders were deleted in #542; historical beacon rows still carry
// the names, which is why usageDashboardLogic's TelemetryDoc keeps them.

/** A `/join/<code>` link was opened (any code, any auth state). */
export function trackJoinLinkOpened(code: string): void {
  trackEvent('join_link_opened', { code });
}

export type SignInProvider = 'apple' | 'google' | 'email';

/** A sign-in attempt started (popup opened / form submitted). */
export function trackSigninStart(provider: SignInProvider): void {
  trackEvent('signin_start', { provider });
}

/**
 * The same attempt completed successfully. start-without-done = drop. Both
 * sinks (#815): GA4, and the usage beacon, so the dashboard's newcomers list
 * can show how a person signed in. The beacon row carries the verified uid
 * like every other beacon, which is what joins it to the person's page views.
 */
export function trackSigninDone(provider: SignInProvider): void {
  trackEvent('signin_done', { provider });
  sendTelemetry('signin_done', { provider });
}

/** JoinBandModal actually joined the band (bottom of the funnel). */
export function trackBandJoined(code: string): void {
  trackEvent('band_joined', { code });
}

/** `/how-it-works` value-story page mounted (public product overview). */
export function trackHowItWorksView(): void {
  trackEvent('how_it_works_view');
}

export interface PdfLoadRetriedEvent {
  title: string;
  /** HTTP status that triggered the retry; omitted for network/timeout. */
  status?: number;
  /** 1-based: 1 = first retry. */
  attempt: number;
}

/**
 * An attempt failed and we are trying again. Fired even when the retry
 * succeeds — that is the whole point: a chart that silently needed two
 * attempts is the early warning for the one that needed three. Reaches both
 * sinks (#363), same stringify-numerics convention as trackPdfLoadFailed.
 */
export function trackPdfLoadRetried(e: PdfLoadRetriedEvent): void {
  trackEvent('pdf_load_retried', {
    title: e.title,
    status: e.status,
    attempt: e.attempt,
  });
  sendTelemetry('pdf_load_retried', {
    songTitle: e.title,
    ...(e.status !== undefined ? { status: String(e.status) } : {}),
    attempt: String(e.attempt),
  });
}
