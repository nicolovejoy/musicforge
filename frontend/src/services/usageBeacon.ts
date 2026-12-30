// Usage beacon. Fire-and-forget POSTs to /api/v2/telemetry.
// Contract mirrors telemetry.ts: a reporting failure must never become a
// user-visible failure. No awaits at call sites, no throws out of this module.
// Names are resolved only for authorized dashboard reads.

// Import from apiBase.ts, not api.ts — api.ts imports firebase.ts, and this
// module must stay Firebase-free so a public landing page can call
// sendTelemetry without dragging Firebase into its bundle.
import { API_BASE } from './apiBase';
import { recordTelemetryEvent } from '@/utils/feedbackContext';

// Baked in at build time (vite.config.ts's `define`) — `<sha7>@<UTC minute>`,
// or 'dev' outside a build. Lets a beacon with neither uid nor name (an
// unauthenticated device, or a rehearsal blackout like 09-14) at least be
// pinned to a build. Not identity: it's the same for every visitor of one
// deploy.
declare const __BUILD_ID__: string;

const ANON_ID_KEY = 'mf_anon_id';

// Configured by AuthContext before authenticated children mount. This module
// stays Firebase-free; only the server-verified token establishes a UID.
let tokenProvider: (() => Promise<string>) | null = null;
export function setTelemetryTokenProvider(provider: (() => Promise<string>) | null): void {
  tokenProvider = provider;
}

export function getAnonId(): string | null {
  try {
    let id = localStorage.getItem(ANON_ID_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(ANON_ID_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

/**
 * Present-when-true flags: the one non-string value a beacon carries, sent
 * as the JSON boolean `true` and omitted otherwise (the backend's
 * TELEMETRY_TRUE_FLAGS keeps only a boolean true). `engravedHere`: a
 * pdf_load_ok chart engraved in the browser (render on device).
 */
export interface TelemetryFlags {
  engravedHere?: true;
}

// The events a client can still SEND. The dashboard's TelemetryDoc union
// (usageDashboardLogic.ts) is wider: historical rows are immutable and still
// carry page_view / landing_view / join_cta from the camp funnel (#542).
export function sendTelemetry(
  event:
    | 'song_open'
    | 'band_join'
    | 'groove_lead'
    | 'groove_follow'
    | 'app_open'
    | 'pdf_load_failed'
    | 'pdf_load_retried'
    | 'pdf_load_ok'
    | 'signin_done'
    | 'engrave_fallback'
    | 'bundle_import_done'
    | 'bundle_import_failed'
    | 'library_fill'
    | 'library_skipped'
    | 'held_copy_refresh',
  fields: Record<string, string> = {},
  flags: TelemetryFlags = {},
): void {
  // #391: feed the feedback-widget ring buffer with the RAW fields, before
  // anonId is merged into `body` below. recordTelemetryEvent
  // itself applies an explicit field-key allowlist (feedbackContext.ts) that
  // drops identity-shaped fields some call sites pass in `fields` directly
  // (leaderId, bandCode, groupId) — that allowlist, not this ordering alone,
  // is what keeps the buffer PII-free. Runs even in dev/test/e2e (the PROD
  // gate below only gates the network POST).
  recordTelemetryEvent(event, fields);
  // Only fire from real production builds. import.meta.env.PROD is true only
  // in `vite build` output — false in dev, test, and e2e (MODE === 'e2e', see
  // src/e2e/seam.ts). Both plain `npm run dev` and Playwright e2e proxy /api
  // straight to prod Fly (vite.config.ts server.proxy), so without this gate
  // every local dev session and every CI e2e run was posting real events
  // into the prod `telemetry` collection that the usage dashboard reads.
  if (!import.meta.env.PROD) return;
  try {
    const anonId = getAnonId();
    const body: Record<string, string | true> = { ...fields, event, build: __BUILD_ID__ };
    if (flags.engravedHere === true) body.engravedHere = true;
    // Defense in depth for older callers; the backend independently allowlists.
    for (const key of ['displayName', 'name', 'email', 'uid']) delete body[key];
    if (anonId) body.anonId = anonId;
    const post = (token?: string) => fetch(`${API_BASE}/v2/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      keepalive: true,
    });
    const provider = tokenProvider;
    if (provider) {
      void Promise.resolve().then(provider).then(token => {
        // Drop an in-flight beacon if the account changed while fetching auth.
        if (tokenProvider === provider) return post(token);
      }).catch(() => { /* token or network failure: drop the beacon */ });
    } else {
      void post().catch(() => { /* anonymous beacon lost */ });
    }
  } catch {
    /* never throw */
  }
}
