// A Groove Sync leader's reload resumes (#1073, ruled 2026-11-24). Leading is
// memory only, so a reload drops it while the session doc lives on. This
// device remembers that it was leading (a marker in local storage, set at
// Share, cleared when leading ends), and after a reload takes leading back up
// if its own doc is still there and the leader's last signal is recent.
//
// The marker is per device on purpose: the same account opened on a second
// device has no marker, so it never takes over the first device's session.
// A device that led once may still hold one (its tab was closed while it
// led), so the marker also says when this device last led, kept current
// while it leads: an old marker is dropped, and that device can follow a
// session the account now leads elsewhere instead of taking it over.
//
// The marker also names the session this device made (#1081): a lead id made
// at Share, written into the session doc at create and kept in the marker. A
// device resumes only a doc that carries its own lead id, read from the
// server (the list may come from the local cache), so a device that led
// minutes ago does not take over the session the account now leads from
// another device, whose Share wrote another id.
import type { GrooveSyncSession } from '@/services/grooveSyncService';
import { leaderTimeoutPhase, sessionLeaderLivenessAt } from './grooveSyncSessionEndLogic';

export const LEADING_MARKER_KEY = 'mf.grooveSync.leading';

/** How long after subscribing a marked session may still turn up. Past it the
 *  marker is dropped, so a session the account starts elsewhere later is not
 *  taken for this device's. */
export const RESUME_WAIT_MS = 15_000;

/** After a server read for the resume fails (offline), how long before it is
 *  asked again (#1081). The wait's deadline still ends it. */
export const RESUME_RETRY_MS = 2_000;

/** `at`: when this device last led (its own clock, ms), set at Share and on
 *  each leader heartbeat. `leadId`: the lead id this device made at Share
 *  (#1081), the one its session doc carries. A marker without either (a build
 *  before it) is no marker. */
export interface LeadingMarker { uid: string; groupId: string; at: number; leadId: string }

/** A new lead id, made on the device at Share (#1081). */
export function newLeadId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `l-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

type MarkerStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The device's storage, or null where it is blocked (a private window). */
function deviceStore(): MarkerStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readLeadingMarker(store: MarkerStore | null = deviceStore()): LeadingMarker | null {
  try {
    const raw = store?.getItem(LEADING_MARKER_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const { uid, groupId, at, leadId } = parsed as Record<string, unknown>;
    return typeof uid === 'string' && uid && typeof groupId === 'string' && groupId &&
      typeof at === 'number' && Number.isFinite(at) && typeof leadId === 'string' && leadId
      ? { uid, groupId, at, leadId }
      : null;
  } catch {
    return null;
  }
}

/** Set the marker, or clear it with null. Storage that throws is ignored:
 *  the cost is only that a reload does not resume. */
export function writeLeadingMarker(marker: LeadingMarker | null, store: MarkerStore | null = deviceStore()): void {
  try {
    if (marker) store?.setItem(LEADING_MARKER_KEY, JSON.stringify(marker));
    else store?.removeItem(LEADING_MARKER_KEY);
  } catch {
    // ignored
  }
}

export type LeaderResumeDecision =
  /** The account's doc for the marked band is in the list: read it from the
   *  server, and let confirmResume decide on what the server holds. */
  | { kind: 'check'; groupId: string }
  /** The marked session is not in the list yet: decide on a later delivery. */
  | { kind: 'wait' }
  /** Nothing to resume: clear the marker. */
  | { kind: 'drop' };

/**
 * What a freshly loaded app does with this device's marker, on a delivery of
 * the session list. `sinceSubscribedMs` is how long ago the list was first
 * asked for. The marker's age is held to the leader timeout (#55), by this
 * device's clock: a device that last led longer ago than that did not write
 * the live doc it now sees, another device on the account did.
 *
 * The list is never proof either way (#1081): the app's Firestore keeps a
 * local cache, so after a reload the first list can come from it, minutes old.
 * A cached doc with the marker's lead id may have been replaced on the server
 * by the account's Share on another device; a cached doc with another id, or
 * none, may be out of date the other way. So the list only says when to ask:
 * once the account's doc for the band is in it, whatever its lead id, the doc
 * is read from the server and confirmResume decides. Only the marker's own
 * facts (absent, another account, too old) drop it here.
 */
export function leaderResumeDecision(input: {
  marker: LeadingMarker | null;
  uid: string;
  sessions: readonly GrooveSyncSession[];
  sinceSubscribedMs: number;
  now?: number;
}): LeaderResumeDecision {
  const { marker, uid, sessions } = input;
  const now = input.now ?? Date.now();
  if (!marker || marker.uid !== uid) return { kind: 'drop' };
  if (leaderTimeoutPhase(new Date(marker.at), now) === 'ended') return { kind: 'drop' };
  const mine = sessions.find((s) => s.groupId === marker.groupId && s.leaderId === uid);
  if (!mine) return input.sinceSubscribedMs > RESUME_WAIT_MS ? { kind: 'drop' } : { kind: 'wait' };
  return { kind: 'check', groupId: marker.groupId };
}

export type ResumeConfirmation =
  /** `session`: the doc as the server holds it. `leadId`: the id it and the marker both carry. */
  | { kind: 'resume'; session: GrooveSyncSession; leadId: string }
  /** The server agrees, but the list does not show the doc under the marker's
   *  id yet: decide on a later delivery (another read). */
  | { kind: 'wait' }
  /** Not this device's session, or not live: clear the marker. */
  | { kind: 'drop' };

/**
 * The resume, decided on the server's copy of the doc (#1081). `server` is
 * the doc read from the server, null when it is not there. It must carry the
 * marker's lead id (another id: the account's Share on another device
 * replaced the session; none: an older build made it), and its leader must
 * have signalled within the leader timeout. The latest list must show the
 * doc under that id too, so the reducer does not end leading at once on a
 * stale list that lacks it.
 */
export function confirmResume(input: {
  marker: LeadingMarker;
  server: GrooveSyncSession | null;
  sessions: readonly GrooveSyncSession[];
  now?: number;
}): ResumeConfirmation {
  const { marker, server, sessions } = input;
  const now = input.now ?? Date.now();
  if (!server || server.leaderId !== marker.uid || server.leadId !== marker.leadId) return { kind: 'drop' };
  if (leaderTimeoutPhase(new Date(marker.at), now) === 'ended') return { kind: 'drop' };
  if (leaderTimeoutPhase(sessionLeaderLivenessAt(server, null), now) === 'ended') return { kind: 'drop' };
  const listed = sessions.find((s) => s.groupId === marker.groupId && s.leaderId === marker.uid);
  if (listed?.leadId !== marker.leadId) return { kind: 'wait' };
  return { kind: 'resume', session: server, leadId: marker.leadId };
}
