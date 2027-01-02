import {
  doc,
  collection,
  deleteDoc,
  setDoc,
  updateDoc,
  deleteField,
  serverTimestamp,
  getDocFromServer,
  onSnapshot,
  runTransaction,
  type Transaction,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase';
import { isParticipantStale, leaderLivenessAt, sessionContentEqual } from '@/utils/grooveSyncHelpers';
import { leaderTimeoutPhase } from '@/utils/grooveSyncSessionEndLogic';
import { IGNORED_SESSION_DOC_ID, compareSessions, sessionDocIdForLeader } from '@/utils/grooveSyncMultiLeader';
import { PLACEHOLDER_ORIGIN } from '@/utils/grooveSyncLeaderPlayhead';
import { normalizeKeyToApi } from '@/utils/keyConvert';
import { formatPageRange, parsePageRange } from '@/types/chartRef';
import type { ChartLayout } from '@/utils/chartLayout';
import type { LeaderWrite } from '@/utils/grooveSyncLeaderWriterLogic';

// Session timeout: 15 minutes in milliseconds
const SESSION_TIMEOUT_MS = 15 * 60 * 1000;
// The wait before listening again after a listener error, doubled after each
// failure in a row up to the maximum (#1073).
const RESUBSCRIBE_FIRST_MS = 1000;
const RESUBSCRIBE_MAX_MS = 30_000;

// Types for Groove Sync session
export interface SharedSong {
  title: string;
  concertKey: string;
  /** 'pdf' is an uploaded PDF: fixed pages, nothing to transpose (#683). */
  source: 'standard' | 'custom' | 'barstock' | 'pdf';
  octaveOffset?: number;
  currentPage?: number;   // 0-indexed page leader is viewing
  pageCount?: number;     // Total pages in PDF
  visiblePages?: number;  // How many pages leader displays at once (1 for portrait, 2 for landscape)
  lyricsLanguage?: string;  // e.g. "french", "portuguese"
  params?: Record<string, string | boolean>;  // LilyPond params (e.g. { useAlternateChords: true, whatClef: "alto" })
  /** Rendition tempo override (rendition propagation review, 2026-09-25).
   *  Top-level, not in `params`: follower params are forwarded to the PDF
   *  API and reserved keys do not belong there. Leaders on the retired iOS app wrote
   *  params.tempoBpm; decodeFromSharedSong reads both. */
  tempoBpm?: number;
  /** Rendition time-signature override; same placement rule as tempoBpm. */
  timeSignature?: string;
  /** The leader's resolved chart layout (#987): the level the leader's chart
   *  is drawn at, its explicit choice else the leader's preference. Top-level
   *  like tempoBpm, never inside `params`; LilyPond sources only. A follower
   *  renders with it while following (followerRenderParams) and stores it
   *  nowhere. Absent (an older leader, a BarStock or PDF chart): the follower's
   *  own preference applies. */
  layout?: ChartLayout;
  // The chart reference (#683): which chart, not how it renders. Never the
  // leader's `drv:` song id or Drive file id — a reference says nothing about
  // anyone's shelf.
  /** Canonical publisher/song-id of the leader's chart, when its holding has one. */
  chartId?: string;
  /** sha256 of the leader's copy, when its holding has one. */
  version?: string;
  /** The leader's copy is in their own Drive: there is no hosted copy to fall back to. */
  userHeld?: true;
  /** One song of a PDF with many songs: its pages in that PDF (`formatPageRange` form, `7-12`), so a follower with
   *  the same bytes (`version`) opens that song and no other. Written for a PDF share only; part of song identity.
   *  An older follower ignores it and matches the bytes alone. */
  pages?: string;
  /** The leader shows the chords view of this chart, projected from its form file (#1087). Absent: the chart itself,
   *  or an older leader. Not a rendition field and not part of song identity. */
  view?: 'chords';
  /** On the chords view only: the version whose form file is on the leader's screen, when it is not `version`'s
   *  (an older held copy shows the current catalog version's form). A follower reads the form by it; `version`
   *  still names the leader's copy for everything else. Absent: the form is `version`'s, or an older leader. An
   *  older follower ignores it. Not part of song identity. */
  formVersion?: string;
  /** The leader's song counter (#1073): a positive integer that changes with
   *  every song change in a session and not with a page turn or a rendition
   *  edit. Written by leaders since #1073; absent from an older leader. Never
   *  part of song identity or of the follower's load key. */
  songSeq?: number;
}

export interface Participant {
  name: string;
  joinedAt: Date;
  lastHeartbeatAt: Date;
}

/**
 * Leader's live playback origin for follower-side extrapolation (#186 A1).
 *
 * Written ONLY on start/stop/jump/tempo-change (not once per tick) — the
 * leader picks a fresh `originMeasure`/`originAt` pair whenever playback
 * starts, stops, jumps to a new measure, or the tempo changes. Followers
 * derive the currently-playing measure locally while `playing` is true via
 * `computeCurrentMeasure` (grooveSyncPlayhead.ts):
 *
 *   currentMeasure = originMeasure + (now - originAt) * bpm / 60 / beatsPerMeasure
 *
 * `playing: false` means the derivation freezes at `originMeasure` — no
 * metronome is advancing, but the session may still be paused mid-song.
 * A session with NO playhead at all (absent/null) means no metronome is
 * running for the shared song. Playhead is cleared (deleted or replaced) on
 * song change.
 */
export interface Playhead {
  bpm: number;               // > 0
  beatsPerMeasure: number;   // integer > 0
  playing: boolean;
  originMeasure: number;     // song measure at originAt (0-based; supports mid-song jump rebase)
  originAt: Date;            // when originMeasure's downbeat occurred
  /** The `songSeq` of the song this playhead was written for (#1073). Absent
   *  from an older leader. */
  songSeq?: number;
}

export interface GrooveSyncSession {
  groupId: string;
  leaderId: string;
  leaderName: string;
  startedAt: Date;
  lastActivityAt: Date;
  currentSong: SharedSong | null;
  participants: Record<string, Participant>;
  songStartedAt: Date | null;
  /**
   * Optional: absent or null when no metronome is running for the current
   * song. `toSession` always sets this key explicitly (to a value or null);
   * the `?` here is so callers building a GrooveSyncSession by hand (tests,
   * reducer fixtures) aren't forced to thread a field they don't exercise.
   */
  playhead?: Playhead | null;
  /**
   * The lead id the leading device made at Share (#1081), written at create
   * and never changed by a later write: it says which Share made this doc.
   * Absent from a doc an older build made. Read by the leader's own devices
   * only (resume, and noticing a Share on another device); followers ignore it.
   */
  leadId?: string;
  /**
   * CLIENT-SIDE ONLY (multi-leader, 2026-08-31): the Firestore doc ID this
   * session was read from, the leader's uid. Follower writes (join / leave /
   * heartbeat / end) target this doc. Required, so no write ever has to guess
   * which doc it belongs to (#1055).
   */
  docId: string;
}

interface ParticipantData {
  name: string;
  joinedAt?: { toDate: () => Date };
  lastHeartbeatAt?: { toDate: () => Date };
}

interface SessionData {
  leaderId: string;
  leaderName: string;
  // Loosely typed: only a non-empty string counts (#1081).
  leadId?: unknown;
  startedAt?: { toDate: () => Date };
  lastActivityAt?: { toDate: () => Date };
  songStartedAt?: { toDate: () => Date };
  participants?: Record<string, ParticipantData>;
  currentSong?: {
    title: string;
    concertKey: string;
    source?: string;
    octaveOffset?: number;
    currentPage?: number;
    pageCount?: number;
    visiblePages?: number;
    lyricsLanguage?: string;
    params?: Record<string, string | boolean>;
    tempoBpm?: number;
    timeSignature?: string;
    // Loosely typed: parseSharedSong keeps only well-formed values (#683, #987).
    layout?: unknown;
    chartId?: unknown;
    version?: unknown;
    userHeld?: unknown;
    pages?: unknown;
    view?: unknown;
    formVersion?: unknown;
    songSeq?: unknown;
  } | null;
  // Loosely typed: parsePlayhead validates every field before trusting it, so
  // malformed documents (old clients, partial writes, bad data) never throw —
  // they just decode to `null` (no playhead).
  playhead?: {
    bpm?: unknown;
    beatsPerMeasure?: unknown;
    playing?: unknown;
    originMeasure?: unknown;
    originAt?: { toDate: () => Date };
    songSeq?: unknown;
  } | null;
}

/**
 * Tolerant Playhead decode. Rejects (returns null, never throws) on: missing
 * fields, wrong types, non-positive bpm, non-integer or non-positive
 * beatsPerMeasure, negative originMeasure, or a missing/malformed originAt
 * timestamp. Old clients that don't know about `playhead` simply never read
 * this field, which already makes them tolerant by omission; this function is
 * what makes a NEWER client tolerant of a malformed or partially-written
 * value from a leader mid-write or a downlevel peer.
 */
export function parsePlayhead(raw: SessionData['playhead']): Playhead | null {
  if (!raw || typeof raw !== 'object') return null;
  const { bpm, beatsPerMeasure, playing, originMeasure, originAt } = raw;

  if (typeof bpm !== 'number' || !Number.isFinite(bpm) || bpm <= 0) return null;
  if (
    typeof beatsPerMeasure !== 'number' ||
    !Number.isInteger(beatsPerMeasure) ||
    beatsPerMeasure <= 0
  ) {
    return null;
  }
  if (typeof playing !== 'boolean') return null;
  if (typeof originMeasure !== 'number' || !Number.isFinite(originMeasure) || originMeasure < 0) {
    return null;
  }
  if (!originAt || typeof originAt.toDate !== 'function') return null;

  const playhead: Playhead = { bpm, beatsPerMeasure, playing, originMeasure, originAt: originAt.toDate() };
  // Tolerant read (#1073): a malformed songSeq is absent, never a rejection.
  const songSeq = raw.songSeq;
  if (typeof songSeq === 'number' && Number.isInteger(songSeq) && songSeq > 0) playhead.songSeq = songSeq;
  return playhead;
}

/**
 * Encode a Playhead back into the Firestore document shape. `originAt` is
 * carried through as a plain Date here — callers writing a fresh origin
 * (start/jump/tempo-change) replace it with `serverTimestamp()` before the
 * actual write, same as `currentSong`/`songStartedAt` elsewhere in this file.
 * Exists now for round-trip contract tests; the write path lands in #186 A4.
 */
export function serializePlayhead(playhead: Playhead): Record<string, unknown> {
  const out: Record<string, unknown> = {
    bpm: playhead.bpm,
    beatsPerMeasure: playhead.beatsPerMeasure,
    playing: playhead.playing,
    originMeasure: playhead.originMeasure,
    originAt: playhead.originAt,
  };
  if (playhead.songSeq !== undefined) out.songSeq = playhead.songSeq;
  return out;
}

function parseParticipants(raw?: Record<string, ParticipantData>): Record<string, Participant> {
  if (!raw) return {};
  const result: Record<string, Participant> = {};
  for (const [uid, p] of Object.entries(raw)) {
    result[uid] = {
      name: p.name,
      joinedAt: p.joinedAt?.toDate() ?? new Date(),
      lastHeartbeatAt: p.lastHeartbeatAt?.toDate() ?? new Date(),
    };
  }
  return result;
}

/** Firestore currentSong map → SharedSong. The ONE parser: toSession uses it,
 *  and the rendition codec contract test round-trips through it. */
export function parseSharedSong(raw: SessionData['currentSong'] | undefined): SharedSong | null {
  if (!raw) return null;
  const song: SharedSong = {
    title: raw.title,
    // Tolerant read (#240): a leader on a barstock or derived chart
    // broadcasts chart form; followers resolve keys in API form.
    concertKey: normalizeKeyToApi(raw.concertKey ?? ''),
    source: (raw.source as SharedSong['source']) ?? 'standard',
    octaveOffset: raw.octaveOffset,
    currentPage: raw.currentPage,
    pageCount: raw.pageCount,
    visiblePages: raw.visiblePages,
    lyricsLanguage: raw.lyricsLanguage,
    params: raw.params,
  };
  if (typeof raw.tempoBpm === 'number' && raw.tempoBpm > 0) song.tempoBpm = raw.tempoBpm;
  if (typeof raw.timeSignature === 'string' && raw.timeSignature.length > 0) song.timeSignature = raw.timeSignature;
  // Tolerant read (#987): only one of the three level names counts.
  if (raw.layout === 'spacious' || raw.layout === 'compact' || raw.layout === 'extraCompact') song.layout = raw.layout;
  // Tolerant read (#683): anything but a non-empty string / `true` is absent.
  if (typeof raw.chartId === 'string' && raw.chartId.length > 0) song.chartId = raw.chartId;
  if (typeof raw.version === 'string' && raw.version.length > 0) song.version = raw.version;
  if (raw.userHeld === true) song.userHeld = true;
  // Tolerant read: only two whole page numbers in order, on a PDF share, count; written back in one form.
  const pages = song.source === 'pdf' && typeof raw.pages === 'string' ? parsePageRange(raw.pages) : null;
  if (pages) song.pages = formatPageRange(pages);
  // Tolerant read (#1087): only the literal 'chords' counts.
  if (raw.view === 'chords') song.view = 'chords';
  // Tolerant read: a non-empty string, on a chords view only.
  if (song.view === 'chords' && typeof raw.formVersion === 'string' && raw.formVersion.length > 0) song.formVersion = raw.formVersion;
  // Tolerant read (#1073): only a positive integer counts.
  if (typeof raw.songSeq === 'number' && Number.isInteger(raw.songSeq) && raw.songSeq > 0) song.songSeq = raw.songSeq;
  return song;
}

function toSession(groupId: string, docId: string, data: SessionData): GrooveSyncSession {
  const session: GrooveSyncSession = {
    groupId,
    leaderId: data.leaderId,
    leaderName: data.leaderName,
    startedAt: data.startedAt?.toDate() ?? new Date(),
    lastActivityAt: data.lastActivityAt?.toDate() ?? new Date(),
    currentSong: parseSharedSong(data.currentSong),
    participants: parseParticipants(data.participants),
    songStartedAt: data.songStartedAt?.toDate() ?? null,
    playhead: parsePlayhead(data.playhead),
    docId,
  };
  // Tolerant read (#1081): anything but a non-empty string is absent.
  if (typeof data.leadId === 'string' && data.leadId.length > 0) session.leadId = data.leadId;
  return session;
}

/**
 * Check if a session is stale (no liveness signal for 15 minutes).
 * Liveness = max(lastActivityAt, the leader's own participant heartbeat) —
 * a leader parked on one page keeps the session alive via heartbeat (#229).
 */
function isSessionStale(session: GrooveSyncSession): boolean {
  const leaderHeartbeatAt = session.participants[session.leaderId]?.lastHeartbeatAt ?? null;
  const elapsed = Date.now() - leaderLivenessAt(session.lastActivityAt, leaderHeartbeatAt).getTime();
  return elapsed > SESSION_TIMEOUT_MS;
}

// --- Session liveness registry (#229) ---
// Heartbeat-only writes (lastActivityAt / participant lastHeartbeatAt) are
// gated out of snapshot delivery below so React keeps stable object
// references. Liveness must still flow, so every snapshot — gated or not —
// updates this registry, which UI timers poll instead of depending on
// per-snapshot Date identities.

export interface SessionLiveness {
  lastActivityAt: Date;
  leaderHeartbeatAt: Date | null;
}

// Keyed by `${groupId}/${leaderId}` — multi-leader (2026-08-31): a group can
// hold several concurrent sessions, so groupId alone no longer identifies one.
const livenessRegistry = new Map<string, SessionLiveness>();

function livenessKey(groupId: string, leaderId: string): string {
  return `${groupId}/${leaderId}`;
}

/**
 * Latest liveness timestamps for one leader's session in a group, updated on
 * EVERY snapshot regardless of delivery gating. Null when no active session
 * is known for that leader.
 */
export function getSessionLiveness(groupId: string, leaderId: string): SessionLiveness | null {
  return livenessRegistry.get(livenessKey(groupId, leaderId)) ?? null;
}

/** Sessions-list content equality (multi-leader delivery gate): same docs in
 *  the same order with equal content — heartbeat-only changes excluded, same
 *  rules as sessionContentEqual. Exported so the context can gate reducer
 *  dispatches too (each group's first snapshot delivers the combined list,
 *  which an empty group leaves unchanged). */
export function sessionListContentEqual(
  a: readonly GrooveSyncSession[] | undefined,
  b: readonly GrooveSyncSession[],
): boolean {
  if (!a || a.length !== b.length) return false;
  return a.every((s, i) => s.docId === b[i].docId && sessionContentEqual(s, b[i]));
}

/**
 * Subscribe to ALL Groove Sync sessions in one group (multi-leader,
 * 2026-08-31): a collection listener on `groups/{groupId}/session`, one
 * parsed GrooveSyncSession per per-leader doc. The retired `current` doc is
 * read past before anything below can act on it (#1055,
 * IGNORED_SESSION_DOC_ID): this is the one place session docs are read as a
 * list, so ignoring it here is ignoring it everywhere.
 *
 * Per doc:
 * - stale sessions (15-min leader-liveness timeout) are never delivered, and
 *   since #1073 never deleted here;
 * - stale participants (>2 min) are filtered locally; only the doc's own
 *   leader issues the cleanup writes (#229);
 * - the liveness registry is updated on every snapshot, keyed by
 *   (groupId, leaderId).
 *
 * Snapshots whose parsed list is content-equal to the previously delivered
 * one (ignoring heartbeat-only writes — see sessionListContentEqual) are NOT
 * re-delivered (#229).
 *
 * A listener error keeps the last list and listens again (#1073); only a
 * refusal delivers an empty list.
 *
 * @param groupId - The group ID to watch
 * @param callback - Called with the group's live sessions (possibly empty)
 * @param currentUserId - The subscribing user's uid; stale-participant cleanup
 *   writes are only issued for docs this user leads
 * @param leadsHere - Whether THIS device leads this doc now: the group, and
 *   the doc's lead id (#1081), absent from an older build's doc. A second
 *   device on the leader's account (#1073) is the doc's leader by uid but
 *   must not write to it: its clock, if fast, would delete every entry on
 *   each snapshot. Neither may a device whose session another device on the
 *   account replaced by its Share. Left out, the uid alone decides.
 * @param onRetriedError - Called on a listener error that delivers nothing
 *   and is retried (any error but a refusal), so a caller waiting on this
 *   group's first answer need not wait for the retry.
 */
export function subscribeToGroupSessions(
  groupId: string,
  callback: (sessions: GrooveSyncSession[]) => void,
  currentUserId?: string,
  leadsHere?: (groupId: string, leadId: string | undefined) => boolean,
  onRetriedError?: () => void
): Unsubscribe {
  const sessionsRef = collection(db, 'groups', groupId, 'session');

  // Previously delivered list for this subscription.
  // `undefined` = nothing delivered yet (first snapshot always delivers).
  let lastDelivered: GrooveSyncSession[] | undefined;

  const deliver = (sessions: GrooveSyncSession[]) => {
    if (sessionListContentEqual(lastDelivered, sessions)) return;
    lastDelivered = sessions;
    callback(sessions);
  };

  // #1073: a listener error ends that listener for good. It used to deliver
  // an empty list, which read as "every session ended" until a reload. Now
  // the last list stands and the listener is attached again, waiting longer
  // after each failure in a row. A refusal is the exception: this user is no
  // longer in the band, so the sessions are gone for them and nothing retries.
  let stopped = false;
  let unsubscribe: Unsubscribe | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryMs = RESUBSCRIBE_FIRST_MS;
  // Unreadable doc ids already logged: once each, not once per snapshot.
  const unreadableLogged = new Set<string>();

  const attach = () => {
    unsubscribe = onSnapshot(
    sessionsRef,
    (snapshot) => {
      retryMs = RESUBSCRIBE_FIRST_MS;
      const fromCache = snapshot.metadata?.fromCache === true;
      const sessions: GrooveSyncSession[] = [];
      // Rebuild this group's liveness entries from the snapshot.
      for (const key of Array.from(livenessRegistry.keys())) {
        if (key.startsWith(`${groupId}/`)) livenessRegistry.delete(key);
      }

      for (const docSnap of snapshot.docs) {
        if (docSnap.id === IGNORED_SESSION_DOC_ID) continue;
        const data = docSnap.data() as SessionData;
        if (!data.leaderId) continue;

        // A doc the parser cannot read (a timestamp field that is not a
        // Timestamp, a null participant entry) is left out alone. A throw
        // here would leave this group neither answered nor failed, holding
        // back every group's list in subscribeToSessions.
        let session: GrooveSyncSession;
        try {
          session = toSession(groupId, docSnap.id, data);
        } catch (err) {
          if (!unreadableLogged.has(docSnap.id)) {
            unreadableLogged.add(docSnap.id);
            console.error(`[GrooveSync] Unreadable session doc ${groupId}/${docSnap.id}, left out:`, err);
          }
          continue;
        }

        // A stale doc (15 min timeout) is hidden here, never deleted (#1073):
        // staleness is judged by this device's clock, and a clock running
        // fast used to delete every live session in the band. The doc is
        // replaced by its leader's next Share; a followed session ends on
        // server time (endSessionIfLeaderTimedOut).
        if (isSessionStale(session)) continue;

        // Liveness updates on EVERY snapshot, even when delivery is gated.
        // Set before stale filtering so the leader's heartbeat survives even
        // if its participant entry is about to be filtered.
        livenessRegistry.set(livenessKey(groupId, session.leaderId), {
          lastActivityAt: session.lastActivityAt,
          leaderHeartbeatAt: session.participants[session.leaderId]?.lastHeartbeatAt ?? null,
        });

        // Filter stale participants (>2 min without heartbeat) from the local
        // view. Only the doc's own leader issues the cleanup writes — N
        // followers all deleting the same entries was a write fight, and each
        // deleted client's next heartbeat resurrected its entry (#229).
        const staleUids = Object.entries(session.participants)
          .filter(([, p]) => isParticipantStale(p.lastHeartbeatAt))
          .map(([uid]) => uid);

        if (staleUids.length > 0) {
          for (const uid of staleUids) {
            delete session.participants[uid];
          }
          // Never on a snapshot from the local cache (#1081): its entries may
          // be minutes old, and its doc may have been replaced on the server.
          if (
            !fromCache &&
            currentUserId && currentUserId === session.leaderId && (leadsHere?.(groupId, session.leadId) ?? true)
          ) {
            const updates: Record<string, ReturnType<typeof deleteField>> = {};
            for (const uid of staleUids) {
              updates[`participants.${uid}`] = deleteField();
            }
            updateDoc(doc(db, 'groups', groupId, 'session', docSnap.id), updates).catch((err) => {
              console.error('[GrooveSync] Failed to clean stale participants:', err);
            });
          }
        }

        sessions.push(session);
      }

      deliver(sessions);
    },
    (error) => {
      console.error('Groove Sync listener error:', error);
      unsubscribe = null;
      if (stopped) return;
      if (error.code === 'permission-denied') {
        deliver([]);
        return;
      }
      onRetriedError?.();
      retryTimer = setTimeout(() => {
        retryTimer = null;
        attach();
      }, retryMs);
      retryMs = Math.min(retryMs * 2, RESUBSCRIBE_MAX_MS);
    }
    );
  };
  attach();

  return () => {
    stopped = true;
    if (retryTimer !== null) clearTimeout(retryTimer);
    unsubscribe?.();
  };
}

/**
 * Subscribe to sessions for multiple groups. Delivers the combined list in
 * `compareSessions` order. Returns combined unsubscribe function.
 *
 * The first callback waits until every group has answered: delivered a
 * list, or failed. One group's first snapshot alone would read as "the other
 * groups have no sessions", and a session absent from the list is one that
 * ended. A refusal delivers an empty list itself. Any other error is retried
 * by subscribeToGroupSessions; before that group's first delivery it stops
 * the wait for the group, which adds no sessions until its retry delivers.
 * A failure is never itself a callback: while no group has delivered, nothing
 * is said (the caller's last list stands), and the first callback comes with
 * the first delivery. There is no timeout. After the first callback every
 * group's delivery calls back as it comes.
 */
export function subscribeToSessions(
  groupIds: string[],
  callback: (sessions: GrooveSyncSession[]) => void,
  currentUserId?: string,
  leadsHere?: (groupId: string, leadId: string | undefined) => boolean
): Unsubscribe {
  if (!groupIds || groupIds.length === 0) {
    callback([]);
    return () => {};
  }

  const byGroup = new Map<string, GrooveSyncSession[]>();
  const unsubscribes: Unsubscribe[] = [];
  const awaited = new Set(groupIds);
  let stopped = false;
  // Whether any group has delivered a list: failures alone say nothing.
  let delivered = false;

  /** A group has a list (its own, or none after a failure): call back, unless
   *  another group's first answer is still awaited, or none has delivered. */
  const answered = (groupId: string) => {
    if (stopped) return;
    awaited.delete(groupId);
    if (awaited.size > 0 || !delivered) return;
    callback(Array.from(byGroup.values()).flat().sort(compareSessions));
  };

  for (const groupId of groupIds) {
    const unsubscribe = subscribeToGroupSessions(groupId, (sessions) => {
      byGroup.set(groupId, sessions);
      delivered = true;
      answered(groupId);
    }, currentUserId, leadsHere, () => {
      // Only a failure before the group's first answer says anything: later,
      // its last list stands, as before.
      if (!awaited.has(groupId)) return;
      byGroup.set(groupId, []);
      answered(groupId);
    });
    unsubscribes.push(unsubscribe);
  }

  return () => {
    stopped = true;
    unsubscribes.forEach((unsub) => unsub());
  };
}

/** SharedSong → Firestore map, omitting undefined optionals (Firestore throws
 *  on undefined values). */
export function serializeSharedSong(song: SharedSong): Record<string, unknown> {
  const out: Record<string, unknown> = {
    title: song.title,
    // #240 write-site normalization: a leader on a barstock or derived chart
    // holds chart form ('Ebm'); every follower resolves keys in API form. The
    // read half (toSession, line 303) has been tolerant since phase 1 — this
    // stops the bad form reaching Firestore at all.
    concertKey: normalizeKeyToApi(song.concertKey),
    source: song.source,
  };
  if (song.octaveOffset !== undefined) out.octaveOffset = song.octaveOffset;
  if (song.currentPage !== undefined) out.currentPage = song.currentPage;
  if (song.pageCount !== undefined) out.pageCount = song.pageCount;
  if (song.visiblePages !== undefined) out.visiblePages = song.visiblePages;
  if (song.lyricsLanguage !== undefined) out.lyricsLanguage = song.lyricsLanguage;
  if (song.params !== undefined) out.params = song.params;
  if (song.tempoBpm !== undefined) out.tempoBpm = song.tempoBpm;
  if (song.timeSignature !== undefined) out.timeSignature = song.timeSignature;
  if (song.layout !== undefined) out.layout = song.layout;
  if (song.chartId !== undefined) out.chartId = song.chartId;
  if (song.version !== undefined) out.version = song.version;
  if (song.userHeld !== undefined) out.userHeld = song.userHeld;
  if (song.pages !== undefined) out.pages = song.pages;
  if (song.view !== undefined) out.view = song.view;
  if (song.formVersion !== undefined) out.formVersion = song.formVersion;
  if (song.songSeq !== undefined) out.songSeq = song.songSeq;
  return out;
}

// --- Leader Functions (for sharing songs) ---

/** The `playhead` field value for a write: originAt is server-stamped for
 *  PLACEHOLDER_ORIGIN, written as-is otherwise (a count-in projection, #260). */
function playheadField(playhead: Playhead): Record<string, unknown> {
  const originAt = playhead.originAt.getTime() === PLACEHOLDER_ORIGIN.getTime()
    ? serverTimestamp()
    : playhead.originAt;
  return { ...serializePlayhead(playhead), originAt };
}

/** The updateDoc fields for a `song` or `update` write (#1073): lastActivityAt
 *  always; currentSong whole when written; songStartedAt for a song change;
 *  playhead set, or deleted for null, unless 'keep'. Exported for tests. */
export function leaderUpdateFields(write: Exclude<LeaderWrite, { kind: 'create' }>): Record<string, unknown> {
  const fields: Record<string, unknown> = { lastActivityAt: serverTimestamp() };
  if (write.song !== 'keep') fields.currentSong = serializeSharedSong(write.song);
  if (write.kind === 'song') fields.songStartedAt = serverTimestamp();
  if (write.playhead !== 'keep') {
    fields.playhead = write.playhead === null ? deleteField() : playheadField(write.playhead);
  }
  return fields;
}

/** Every leader write to the session doc (#1073): the one function the leader's
 *  writer calls. A create is a setDoc of the whole doc, plus the playhead when
 *  there is one, and the lead id when given (#1081); the others are one
 *  updateDoc of leaderUpdateFields, which leaves `leadId` as it is. */
export async function writeLeaderSession(
  groupId: string,
  leaderId: string,
  leaderName: string,
  write: LeaderWrite,
  leadId?: string,
): Promise<void> {
  const sessionRef = doc(db, 'groups', groupId, 'session', sessionDocIdForLeader(leaderId));
  if (write.kind !== 'create') {
    await updateDoc(sessionRef, leaderUpdateFields(write));
    return;
  }
  await setDoc(sessionRef, {
    leaderId,
    leaderName,
    ...(leadId ? { leadId } : {}),
    startedAt: serverTimestamp(),
    lastActivityAt: serverTimestamp(),
    songStartedAt: serverTimestamp(),
    // #240: normalized at the write site (serializeSharedSong).
    currentSong: serializeSharedSong(write.song),
    participants: {
      [leaderId]: {
        name: leaderName,
        device: 'web',
        joinedAt: serverTimestamp(),
        lastHeartbeatAt: serverTimestamp(),
      },
    },
    ...(write.playhead ? { playhead: playheadField(write.playhead) } : {}),
  });
}

/**
 * This leader's session doc in a group as the SERVER holds it (#1081), never
 * the local cache: the leader's reload decides its resume on it. Null when the
 * doc is not there. Rejects when the server cannot be reached (offline).
 */
export async function readSessionFromServer(groupId: string, leaderId: string): Promise<GrooveSyncSession | null> {
  const docId = sessionDocIdForLeader(leaderId);
  const snap = await getDocFromServer(doc(db, 'groups', groupId, 'session', docId));
  if (!snap.exists()) return null;
  const data = snap.data() as SessionData;
  if (!data.leaderId) return null;
  return toSession(groupId, docId, data);
}

/** Stop sharing - deletes this leader's session document. */
export async function stopSharing(
  groupId: string,
  userId: string,
): Promise<void> {
  const sessionRef = doc(db, 'groups', groupId, 'session', sessionDocIdForLeader(userId));
  await deleteDoc(sessionRef);
  console.log(`[GrooveSync] Stopped sharing with group ${groupId}`);
}

/**
 * End a session for everyone, as a follower (#55): the End for everyone
 * button. Deletes the leader's session doc. Idempotent: deleting a doc another
 * follower already deleted succeeds, so two followers ending at once is safe.
 * firestore.rules allows any band member to delete a session doc (#165).
 */
export async function endSessionForEveryone(groupId: string, docId: string): Promise<void> {
  await deleteDoc(doc(db, 'groups', groupId, 'session', docId));
  console.log(`[GrooveSync] Ended session ${docId} in group ${groupId} for everyone`);
}

export type TimedOutEndResult =
  | { kind: 'ended' }
  | { kind: 'gone' }
  | { kind: 'alive'; livenessAt: Date };

/**
 * The leader-timeout end (#55): end the session for everyone only if the
 * doc, read fresh from the server, still shows the leader silent past
 * LEADER_AUTO_END_MS. A follower's local view can be minutes old (a device
 * that slept, a tab offline), so the local check only proposes; this decides.
 *
 * The silence is measured in server time: from the leader's last signal to
 * THIS follower's own last heartbeat in the same doc, both serverTimestamps,
 * so a follower whose clock is wrong cannot end a live session. With no
 * heartbeat of its own in the doc, it does not end anything. A transaction
 * needs the server, so an offline follower cannot queue a delete either.
 */
export async function endSessionIfLeaderTimedOut(
  groupId: string,
  docId: string,
  leaderId: string,
  selfUid: string,
): Promise<TimedOutEndResult> {
  const ref = doc(db, 'groups', groupId, 'session', docId);
  const result = await runTransaction(db, async (tx: Transaction): Promise<TimedOutEndResult> => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return { kind: 'gone' };
    const data = snap.data() as SessionData;
    if (data.leaderId !== leaderId) return { kind: 'gone' };
    const leaderHeartbeat = data.participants?.[leaderId]?.lastHeartbeatAt?.toDate() ?? null;
    const lastActivity = data.lastActivityAt?.toDate();
    const ownHeartbeat = data.participants?.[selfUid]?.lastHeartbeatAt?.toDate();
    if (!lastActivity) return { kind: 'gone' };
    const livenessAt = leaderLivenessAt(lastActivity, leaderHeartbeat);
    if (!ownHeartbeat || leaderTimeoutPhase(livenessAt, ownHeartbeat.getTime()) !== 'ended') {
      return { kind: 'alive', livenessAt };
    }
    tx.delete(ref);
    return { kind: 'ended' };
  });
  if (result.kind === 'ended') {
    console.log(`[GrooveSync] Ended timed-out session ${docId} in group ${groupId}`);
  }
  return result;
}

// --- Participant Functions ---
// Followers address the session by ITS doc id (session.docId), the leader's
// uid.

/**
 * Join a session as a participant (follower).
 */
export async function joinSession(
  groupId: string,
  docId: string,
  userId: string,
  userName: string
): Promise<void> {
  const sessionRef = doc(db, 'groups', groupId, 'session', docId);
  await updateDoc(sessionRef, {
    [`participants.${userId}`]: {
      name: userName,
      device: 'web',
      joinedAt: serverTimestamp(),
      lastHeartbeatAt: serverTimestamp(),
    },
  });
  console.log(`[GrooveSync] ${userName} joined session ${docId} in group ${groupId}`);
}

/**
 * Leave a session (remove from participants map).
 */
export async function leaveSession(
  groupId: string,
  docId: string,
  userId: string
): Promise<void> {
  const sessionRef = doc(db, 'groups', groupId, 'session', docId);
  await updateDoc(sessionRef, {
    [`participants.${userId}`]: deleteField(),
  });
  console.log(`[GrooveSync] User ${userId} left session ${docId} in group ${groupId}`);
}

/**
 * Send a heartbeat to keep participant status fresh.
 *
 * Re-asserts the full participant entry (name, device, lastHeartbeatAt): a
 * stale-cleanup may have deleted the entry, and a lastHeartbeatAt-only write
 * would resurrect it as a nameless ghost. joinedAt is preserved when present
 * (dotted paths only touch the named fields); a resurrected entry gets the
 * read-side "now" default.
 *
 * When the caller is the session leader, the heartbeat also refreshes
 * lastActivityAt so it counts as session liveness (#229). Followers must
 * never touch lastActivityAt — they'd keep an abandoned session alive.
 */
export async function heartbeat(
  groupId: string,
  docId: string,
  userId: string,
  userName: string,
  isLeading: boolean,
): Promise<void> {
  const sessionRef = doc(db, 'groups', groupId, 'session', docId);
  const updates: Record<string, unknown> = {
    [`participants.${userId}.name`]: userName,
    [`participants.${userId}.device`]: 'web',
    [`participants.${userId}.lastHeartbeatAt`]: serverTimestamp(),
  };
  if (isLeading) {
    updates.lastActivityAt = serverTimestamp();
  }
  await updateDoc(sessionRef, updates);
}
