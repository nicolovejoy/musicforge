// Retry / timeout / failure-classification policy for the PDF generate stage.
//
// Background: a transient backend 500 (cold-cache compile race) made a song
// fail to open once in production; a manual retry worked. The web client had
// no timeout, no retry, and told the user the song was missing from the
// catalog — three separate ways to turn a blip into a lost chart at a gig.
//
// Everything here is pure so the policy can be pinned by tests without a
// network: `api.generatePDF` is the only place that executes it, and
// SetlistViewer reuses `pdfLoadFailureMessage` for what the user is told.
//
// Policy, stated once:
//   - network error  → retry (the request may never have reached Fly)
//   - timeout        → retry
//   - 5xx            → retry (transient compile/infra failure)
//   - 4xx            → NEVER retry. A 400 is deterministic — the same request
//                      produces the same rejection, so a retry only doubles
//                      the wait and hides a real client bug (see #277, where
//                      an orphaned param 400'd every attempt).
//   - 401, signed in → one attempt with a new ID token, at once
//                      (shouldRetryWithFreshToken); it is the one retry.
//   - at most ONE retry, so a hard outage costs ~21s, not a stacked minute.

export const PDF_GENERATE_TIMEOUT_MS = 20_000;
export const PDF_RETRY_DELAY_MS = 1_000;
export const PDF_MAX_RETRIES = 1;

/** Where in the open path a chart died. */
export type PdfLoadStage = 'generate' | 'download' | 'render';

/** 'tap' (human waiting) | 'prefetch' (fetched ahead, nobody waiting) |
 *  'follow' (Groove Sync follower) | 'switch' (app regenerated the sheet
 *  itself after a key moved on the derived chart — #240 PR 4). */
export type PdfLoadSource = 'tap' | 'prefetch' | 'follow' | 'switch';

/** What one attempt produced. `status` is only meaningful for `http`. */
export type AttemptOutcome =
  | { kind: 'http'; status: number }
  | { kind: 'network' }
  | { kind: 'timeout' };

/**
 * Coarse three-way failure kind for telemetry (#363) — distinct from
 * `PdfFailureKind` below, which further splits `http` by status for the
 * user-facing message. `AttemptOutcome['kind']` already has exactly these
 * three values; this alias just names it for call sites that don't have an
 * `AttemptOutcome` in hand (they derive it from `status`/`PdfFailureKind`
 * instead — see `pdfLoadBeaconKind`).
 */
export type PdfLoadOutcomeKind = AttemptOutcome['kind'];

/**
 * Derive the coarse `http`/`network`/`timeout` kind from a caught error's
 * classified failure — for the catch-site callers of `trackPdfLoadFailed`
 * that only have `err` (via `failureStatusOf`/`failureKindOf`), not the
 * original `AttemptOutcome`. `status` defined implies the request reached
 * the server, i.e. `http`; otherwise fall back to `timeout` when that's what
 * was classified, else `network` (the safe default — includes `unknown`,
 * e.g. a failure from something other than a classified PdfLoadError, such
 * as a getCachedKeys rejection, which never reached the server either).
 */
export function pdfLoadBeaconKind(
  status: number | undefined,
  failureKind: PdfFailureKind,
): PdfLoadOutcomeKind {
  if (status !== undefined) return 'http';
  return failureKind === 'timeout' ? 'timeout' : 'network';
}

/**
 * Retryable outcomes, capped at `maxRetries` total retries.
 * `attempt` is 0-based: 0 = the original request just failed.
 */
export function shouldRetryGenerate(
  outcome: AttemptOutcome,
  attempt: number,
  maxRetries: number = PDF_MAX_RETRIES,
): boolean {
  if (attempt >= maxRetries) return false;
  switch (outcome.kind) {
    case 'network':
    case 'timeout':
      return true;
    case 'http':
      // 5xx only. 4xx — including 408/429 — is deliberately not retried:
      // the backend does not rate-limit and a client-side rejection is
      // reproducible by definition.
      return outcome.status >= 500;
  }
}

/**
 * The generate route needs a signed-in user. A 401 while someone is signed in
 * means the token sent did not verify (the device clock runs behind, so a
 * token the client took for current had expired) or none was attached (the
 * token fetch failed). That is not the deterministic 4xx of the policy above:
 * one more attempt with a token fetched fresh usually clears it. Signed out
 * there is nothing to refresh, and a second 401 is final.
 */
export function shouldRetryWithFreshToken(
  outcome: AttemptOutcome,
  attempt: number,
  signedIn: boolean,
): boolean {
  return signedIn && attempt === 0 && outcome.kind === 'http' && outcome.status === 401;
}

/** Backoff before retry `attempt` (0-based). Doubling, though today's cap is one retry. */
export function retryDelayMs(attempt: number, base: number = PDF_RETRY_DELAY_MS): number {
  return base * 2 ** Math.max(0, attempt);
}

/** HTTP status of an outcome, or undefined for network/timeout. */
export function outcomeStatus(outcome: AttemptOutcome): number | undefined {
  return outcome.kind === 'http' ? outcome.status : undefined;
}

/**
 * `server`  — 5xx: the backend broke; a retry genuinely often works.
 * `timeout` — no answer in time; same user advice as `server`.
 * `network` — never reached the server (offline, DNS, CORS).
 * `missing` — 404: this really is "not in the catalog".
 * `client`  — other 4xx: the request itself is wrong; retrying is waste.
 * `unknown` — anything that isn't a classified PDF failure.
 */
export type PdfFailureKind = 'server' | 'timeout' | 'network' | 'missing' | 'client' | 'unknown';

export function classifyStatus(status: number): PdfFailureKind {
  if (status === 404) return 'missing';
  if (status >= 500) return 'server';
  if (status >= 400) return 'client';
  return 'unknown';
}

export function classifyOutcome(outcome: AttemptOutcome): PdfFailureKind {
  switch (outcome.kind) {
    case 'timeout':
      return 'timeout';
    case 'network':
      return 'network';
    case 'http':
      return classifyStatus(outcome.status);
  }
}

/**
 * What the user is told. The old copy blamed the catalog for every failure —
 * a 500 from the render service is not a missing song, and telling a player
 * mid-set to go check the catalog sends them looking in the wrong place.
 */
export function pdfLoadFailureMessage(title: string, kind: PdfFailureKind): string {
  switch (kind) {
    case 'server':
      return `The server had a problem generating "${title}" — it usually works on retry.`;
    case 'timeout':
      return `"${title}" took too long to generate — it usually works on retry.`;
    case 'network':
      return `Couldn't reach the server to load "${title}". Check your connection and try again.`;
    case 'client':
      return `Could not load "${title}". The server rejected the request, so retrying won't help.`;
    case 'missing':
    case 'unknown':
    default:
      return `Could not load "${title}". Check if it exists in the catalog.`;
  }
}

// --- Error carrier -------------------------------------------------------
// A plain Error with a `pdfLoad` payload rather than a subclass: the repo
// compiles with `erasableSyntaxOnly`, and a branded object survives bundling
// and cross-module identity where `instanceof Error` subclasses can surprise.

export interface PdfLoadFailure {
  stage: PdfLoadStage;
  kind: PdfFailureKind;
  status?: number;
  elapsedMs: number;
  /**
   * True when telemetry for this failure was already sent at the point of
   * throw. Catch sites check it so one failure produces exactly one event.
   */
  reported: boolean;
}

export type PdfLoadError = Error & { pdfLoad: PdfLoadFailure };

export function pdfLoadError(message: string, failure: PdfLoadFailure): PdfLoadError {
  return Object.assign(new Error(message), { pdfLoad: failure });
}

export function isPdfLoadError(err: unknown): err is PdfLoadError {
  return (
    err instanceof Error &&
    typeof (err as Partial<PdfLoadError>).pdfLoad === 'object' &&
    (err as PdfLoadError).pdfLoad !== null
  );
}

/** Failure kind of any thrown value — unclassified errors read as `unknown`. */
export function failureKindOf(err: unknown): PdfFailureKind {
  return isPdfLoadError(err) ? err.pdfLoad.kind : 'unknown';
}

/** HTTP status of any thrown value, when it carries one. */
export function failureStatusOf(err: unknown): number | undefined {
  return isPdfLoadError(err) ? err.pdfLoad.status : undefined;
}

/** True when this failure still owes a telemetry event. */
export function needsTelemetry(err: unknown): boolean {
  return !isPdfLoadError(err) || !err.pdfLoad.reported;
}
