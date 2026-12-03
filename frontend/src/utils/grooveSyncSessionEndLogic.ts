/** Groove Sync session end (#55) — pure logic.
 *
 *  Two ways a session ends besides the leader's own Stop Sharing:
 *  1. Leader timeout. A follower's client checks the leader's liveness (the
 *     later of lastActivityAt and the leader's own heartbeat, #229). Past
 *     LEADER_STALE_MS it reads "Leader offline"; past LEADER_AUTO_END_MS the
 *     first follower to see it ends the session for everyone.
 *  2. A follower's "End for everyone", at any time.
 *  Both are the same write: delete the leader's session doc, which
 *  firestore.rules allows any band member (#165).
 */

import type { GrooveSyncSession, SessionLiveness } from '@/services/grooveSyncService';
import { LEADER_STALE_MS, leaderLivenessAt } from './grooveSyncHelpers';

export { LEADER_STALE_MS };

/** No leader signal for longer than this ends the session for everyone. */
export const LEADER_AUTO_END_MS = 5 * 60 * 1000;

export type LeaderTimeoutPhase = 'live' | 'stale' | 'ended';

/** Where a session stands, `now - livenessAt` against the two thresholds.
 *  Both are strict: exactly 120 s is still live, exactly 300 s still stale. */
export function leaderTimeoutPhase(livenessAt: Date, now: number = Date.now()): LeaderTimeoutPhase {
  const silent = now - livenessAt.getTime();
  if (silent > LEADER_AUTO_END_MS) return 'ended';
  if (silent > LEADER_STALE_MS) return 'stale';
  return 'live';
}

/** The leader's latest liveness signal, preferring the registry (heartbeat-
 *  only writes are gated out of snapshot delivery, so the session object's
 *  own fields lag by design, #229) and falling back to the delivered fields. */
export function sessionLeaderLivenessAt(
  session: GrooveSyncSession,
  liveness: SessionLiveness | null | undefined,
): Date {
  return leaderLivenessAt(
    liveness?.lastActivityAt ?? session.lastActivityAt,
    liveness?.leaderHeartbeatAt ?? session.participants[session.leaderId]?.lastHeartbeatAt ?? null,
  );
}

/** Who the End for everyone confirmation names: the leader first (by the
 *  session's leaderName, so an offline leader whose entry was swept as stale
 *  is still there), then every other participant by display name, A to Z. */
export function endConfirmNames(session: GrooveSyncSession): string[] {
  const others = Object.entries(session.participants)
    .filter(([uid]) => uid !== session.leaderId)
    .map(([, p]) => p.name)
    .sort((a, b) => a.localeCompare(b));
  return [session.leaderName, ...others];
}

/** How recent this client's own look at the leader's liveness must be for a
 *  vanished session to be read as a leader-timeout end. The follower checks
 *  every 10 s; a background tab may be throttled to once a minute. */
export const LIVENESS_CHECK_FRESH_MS = 75_000;

/** Whether a followed session that just vanished gets the "leader offline"
 *  toast: only when this client last saw the leader past the stale threshold
 *  AND that look is recent (`checkedAt`, this client's clock). After a sleep
 *  or a long throttle the last look is old, the leader may have come back
 *  and pressed Stop Sharing, so it closes silently, as it always did. */
export function toastOnVanish(
  livenessAt: Date | null,
  checkedAt: number | null,
  now: number = Date.now(),
): boolean {
  if (!livenessAt || checkedAt === null) return false;
  if (now - checkedAt > LIVENESS_CHECK_FRESH_MS) return false;
  return leaderTimeoutPhase(livenessAt, checkedAt) !== 'live';
}
