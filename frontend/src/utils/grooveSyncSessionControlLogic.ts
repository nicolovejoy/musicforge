import type { GrooveSyncSession } from '@/services/grooveSyncService';
import copy from '@/content/grooveSync.json';
import { RETURN_TO_SESSION_COPY } from './grooveSyncReturnLogic';

/**
 * #178, #179: the join offer's dismiss, and the one Groove Sync session
 * control (TopNav's pill on a page, rows in ⋯ over a chart). Pure; every word
 * is in content/grooveSync.json.
 */

/** One Share by one leader in one band. `leadId` is made at Share and never
 *  rewritten (#1081), so a new session by the same leader has a new key; a doc
 *  from a build without it falls back to its start time. */
export function offerKey(session: GrooveSyncSession): string {
  return `${session.groupId}:${session.leaderId}:${session.leadId ?? session.startedAt.getTime()}`;
}

export function undismissedOffers(
  joinable: readonly GrooveSyncSession[],
  dismissed: ReadonlySet<string>,
): GrooveSyncSession[] {
  return joinable.filter((s) => !dismissed.has(offerKey(s)));
}

export function withDismissed(
  dismissed: ReadonlySet<string>,
  sessions: readonly GrooveSyncSession[],
): ReadonlySet<string> {
  return new Set([...dismissed, ...sessions.map(offerKey)]);
}

const leaderOf = (s: GrooveSyncSession) => s.leaderName || copy.offer.someone;

export function dismissOfferLabel(offered: readonly GrooveSyncSession[]): string {
  return offered.length === 1 ? copy.offer.dismissOne.replace('{leader}', leaderOf(offered[0])) : copy.offer.dismissMany;
}

export type SessionControlRow =
  | { kind: 'stop' | 'return' | 'leave'; label: string }
  | { kind: 'follow'; label: string; session: GrooveSyncSession };

export interface SessionControlInput {
  /** Leading: the band's name when the groups list has it. */
  leading: { groupName: string | null } | null;
  /** Following: whether the follower view is up (it has its own Leave). */
  following: { viewUp: boolean } | null;
  /** Every session that can be followed, dismissed offers included. */
  joinable: readonly GrooveSyncSession[];
}

/** The control's rows. A viewer's toolbar already has Return (#825), so ⋯
 *  gets the rest. A leader gets Stop Sharing and no Follow. */
export function sessionControlRows(surface: 'nav' | 'viewer', input: SessionControlInput): SessionControlRow[] {
  const rows: SessionControlRow[] = [];
  if (input.leading) {
    const band = input.leading.groupName;
    rows.push({ kind: 'stop', label: band ? copy.control.stopBand.replace('{band}', band) : copy.control.stop });
  }
  if (input.following) {
    if (surface === 'nav' && !input.following.viewUp) rows.push({ kind: 'return', label: RETURN_TO_SESSION_COPY.menuText });
    rows.push({ kind: 'leave', label: copy.control.leave });
  } else if (!input.leading) {
    // No Follow while leading: following stops the leader's own heartbeat,
    // and their session goes stale for their followers.
    for (const session of input.joinable) {
      rows.push({ kind: 'follow', label: copy.control.follow.replace('{leader}', leaderOf(session)), session });
    }
  }
  return rows;
}

export type SessionControlState = 'leading' | 'following' | 'offer' | null;

/** What the nav pill says; null draws no pill. Leading comes first: a pill
 *  that lists Stop Sharing never reads "Following". */
export function sessionControlState(input: SessionControlInput): SessionControlState {
  if (input.leading) return 'leading';
  if (input.following) return 'following';
  return input.joinable.length > 0 ? 'offer' : null;
}

export const SESSION_CONTROL_COPY = copy.control;

/** What the nav pill reads. On a page with the nav the pill is the offer to
 *  follow (the floating capsule shows only over a chart), so an offer is
 *  drawn prominent and names its one leader; with two or more it reads
 *  Follow and the rows name them. Leading and following stay quiet. `name`
 *  is the accessible name: below 768px the pill is an icon alone. */
export function sessionPill(
  state: Exclude<SessionControlState, null>,
  rows: readonly SessionControlRow[],
): { text: string; name: string; prominent: boolean } {
  if (state !== 'offer') return { text: copy.control[state], name: copy.control.name, prominent: false };
  const follows = rows.filter((row) => row.kind === 'follow');
  if (follows.length === 1) return { text: follows[0].label, name: follows[0].label, prominent: true };
  return { text: copy.control.offer, name: copy.control.offerManyName, prominent: true };
}
