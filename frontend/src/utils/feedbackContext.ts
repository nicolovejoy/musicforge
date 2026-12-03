// frontend/src/utils/feedbackContext.ts
//
// #391: rolling window of the last 20 telemetry events, ridden along with a
// feedback submission inside capture.outline (see feedbackPayload.ts and the
// "wire contract" section of docs/archive.md
// — there is no separate `context` field). Fed from usageBeacon.ts's
// sendTelemetry, from its own `fields` parameter — BEFORE anonId
// is merged into the beacon body. That ordering only keeps out the identity
// fields usageBeacon itself adds later (anonId) — several call
// sites already pass identity-shaped fields (leaderId, bandCode, groupId) in
// `fields` directly (GrooveSyncContext.tsx, GroupsSection.tsx,
// JoinBandModal.tsx), so PII exclusion here is enforced by an explicit
// ALLOWLIST of field keys (below), not "by construction". Anything not on
// the list is dropped, key and value both. recordTelemetryEvent never throws
// (same contract as telemetry.ts and usageBeacon.ts).

const MAX_EVENTS = 20;

// Content/performance fields every current call site sends (song_open,
// pdf_load_ok/failed/retried, groove_lead/follow's non-identity field;
// `path` came with the page_view beacon #542 removed and stays listed
// because it is harmless). Deliberately excludes anything identity-shaped — leaderId,
// bandCode, groupId — even though today's call sites are trusted: a future
// call site adding a new identity-carrying field fails closed (dropped),
// not open (leaked), until someone deliberately adds it here.
const ALLOWED_FIELD_KEYS = new Set([
  'songTitle',
  'key',
  'concertKey',
  'source',
  'cached',
  'ms',
  'serverMs',
  'generateMs',
  'downloadMs',
  'renderMs',
  'stage',
  'kind',
  'status',
  'attempt',
  'path',
  'instrumentId',
  'format',
]);

export interface FeedbackContextEvent {
  name: string;
  timestamp: number;
  route: string;
  fields: Record<string, string>;
}

let events: FeedbackContextEvent[] = [];

export function recordTelemetryEvent(name: string, fields: Record<string, string> = {}): void {
  try {
    // Spread rather than hold the caller's live object — this also means a
    // throwing property getter on a hostile `fields` is caught right here.
    // Filtered through ALLOWED_FIELD_KEYS before the spread ever completes:
    // an unlisted key (leaderId, bandCode, groupId, ...) never reaches the
    // buffer, key or value.
    const snapshot: Record<string, string> = {};
    for (const [k, v] of Object.entries(fields)) {
      if (ALLOWED_FIELD_KEYS.has(k)) snapshot[k] = v;
    }
    events.push({
      name,
      timestamp: Date.now(),
      route: window.location.pathname,
      fields: snapshot,
    });
    if (events.length > MAX_EVENTS) {
      events = events.slice(events.length - MAX_EVENTS);
    }
  } catch {
    /* never throw — a feedback-context miss must not break telemetry */
  }
}

export function getRecentFeedbackContext(): FeedbackContextEvent[] {
  return events.slice();
}

export function formatFeedbackContext(contextEvents: readonly FeedbackContextEvent[]): string {
  return contextEvents
    .map((e) => {
      const time = new Date(e.timestamp).toLocaleTimeString('en-US', { hour12: false });
      const fieldsStr = Object.entries(e.fields)
        .map(([k, v]) => `${k}=${v}`)
        .join(' ');
      return fieldsStr ? `${time} ${e.route} ${e.name} ${fieldsStr}` : `${time} ${e.route} ${e.name}`;
    })
    .join('\n');
}

/** Test-only reset — the buffer is module-level state that otherwise leaks
 *  across tests in the same file. */
export function clearFeedbackContext(): void {
  events = [];
}
