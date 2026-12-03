/** Multi-leader Groove Sync — pure logic (2026-08-31).
 *
 *  Data model: one session doc per leader at `groups/{groupId}/session/{leaderId}`.
 *  Design record: docs/archive.md; the retired `current` doc: docs/GROOVE_SYNC.md.
 */

import type { GrooveSyncSession, SessionLiveness } from '@/services/grooveSyncService';
import { isLeaderStale } from './grooveSyncHelpers';

/** A doc id under `session/` that is never a session. Builds before #1055 kept
 *  a copy of one leader's session here for older clients, and such a tab may
 *  still write it or have left it behind. This client reads past it: never
 *  shown, followed, counted, cleaned up or written. */
export const IGNORED_SESSION_DOC_ID = 'current';

/** Doc ID a leader's session lives at: its own uid. Uids can never collide
 *  with the literal 'current'. */
export function sessionDocIdForLeader(leaderId: string): string {
  return leaderId;
}

/** Deterministic session order: startedAt ascending, ties by leaderId, so
 *  `activeSessions[0]` (the join popup) is stable across clients and
 *  snapshots. */
export function compareSessions(a: GrooveSyncSession, b: GrooveSyncSession): number {
  const d = a.startedAt.getTime() - b.startedAt.getTime();
  if (d !== 0) return d;
  return a.leaderId < b.leaderId ? -1 : a.leaderId > b.leaderId ? 1 : 0;
}

/**
 * Leader staleness for the UI, preferring the registry-fresh liveness
 * (heartbeat-only writes are gated out of snapshot delivery, so the session
 * object's own timestamps go stale by design — #229) and falling back to the
 * delivered fields.
 */
export function sessionLeaderStale(
  session: GrooveSyncSession,
  liveness: SessionLiveness | null | undefined,
  now: number = Date.now(),
): boolean {
  const lastActivityAt = liveness?.lastActivityAt ?? session.lastActivityAt;
  const leaderHeartbeatAt =
    liveness?.leaderHeartbeatAt ??
    session.participants[session.leaderId]?.lastHeartbeatAt ??
    null;
  return isLeaderStale(lastActivityAt, leaderHeartbeatAt, undefined, now);
}
