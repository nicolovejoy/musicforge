// #427: owner-only band actions on Web — disband, and the per-row
// remove/make-owner buttons in MembersModal. Pure logic split out of
// GroupsSection so it can be tested without rendering anything.
import type { Group, GroupMember } from '../types/group';
import type { BandUnsharePreview } from '../services/bandApi';
import { isBandOwner } from '../services/bandOwnershipLogic';
import { isTimeout } from '../services/fetchWithTimeout';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// #822: a band mutation that times out may have finished on the server, so
// its line says what happens next rather than that it failed.
const TIMED_OUT = 'The server took too long to answer.';
const MEMBERS_TIMED_OUT = `${TIMED_OUT} Close the members list and open it again to check.`;

// #818: reader-facing words for the band actions. The disband body stays
// `disbandConfirmText` (unchanged); the transfer and remove sentences moved
// here from inline JSX, unchanged, when the native confirm() went.
export const BAND_ACTIONS_COPY = {
  /** The row button's label while a preflight call (members, unshare
   *  preview) is still in flight. */
  checking: 'Checking…',
  deleteTitle: 'Delete band',
  deleteConfirm: 'Delete',
  deleteFailed: 'Failed to delete band',
  /** The disband timed out; the bands list is being refetched under it. */
  deleteTimedOut: `${TIMED_OUT} Refreshing the list…`,
  /** #829: the delete finished server-side; the refetch no longer lists the band. */
  deleted: 'Band deleted',
  leaveFailed: 'Failed to leave band',
  transferTitle: 'Make owner',
  transferBody: (memberName: string, bandName: string) =>
    `Make ${memberName} the owner of ${bandName}? You will become a regular member.`,
  transferConfirm: 'Make owner',
  transferFailed: 'Failed to transfer ownership',
  /** The members modal holds the band as it was opened, so it cannot show a
   *  new owner by itself: the line sends the reader back through the list. */
  transferTimedOut: MEMBERS_TIMED_OUT,
  removeTitle: 'Remove member',
  removeBody: (memberName: string, bandName: string) => `Remove ${memberName} from ${bandName}?`,
  removeConfirm: 'Remove',
  removeFailed: 'Failed to remove member',
  removeTimedOut: MEMBERS_TIMED_OUT,
} as const;

/** #822: a band mutation's rejection as its confirmation dialog shows it. A
 *  timeout becomes an Error carrying `timedOut` (one of the `*TimedOut`
 *  lines), so the dialog never shows fetchWithTimeout's bare "Request timed
 *  out"; anything else passes through untouched. */
export function timedOutAs(err: unknown, timedOut: string): unknown {
  return isTimeout(err) ? new Error(timedOut) : err;
}

/** #829: a delete that timed out may still have gone through. Once the list
 *  has loaded cleanly, is not mid-refetch, and no longer holds the band, the open
 *  Delete dialog is over a band that is gone and should close. */
export function shouldCloseDeleteDialog(args: {
  openId: string | null;
  loaded: boolean;
  refreshing: boolean;
  /** The context's load error; a partial read sets it while the band that
   *  failed to read is merely absent, not deleted. */
  error: string | null;
  groups: ReadonlyArray<{ id: string }>;
}): boolean {
  const { openId, loaded, refreshing, error, groups } = args;
  return openId !== null && loaded && !refreshing && error === null && !groups.some((g) => g.id === openId);
}

export function disbandConfirmText(
  name: string,
  memberCount: number,
  preview: BandUnsharePreview,
): string {
  const lead = `Delete band "${name}"? This deletes the band and removes ${plural(memberCount, 'member')}.`;
  if (preview.count === 0) {
    return `${lead} No setlists are shared with this band, and no setlist will be deleted.`;
  }

  const shown = preview.setlists.slice(0, 8).map(({ title }) => `"${title}"`);
  const remaining = Math.max(0, preview.count - shown.length);
  const named = remaining > 0
    ? `${shown.join(', ')}, and ${remaining} more.`
    : `${shown.join(', ')}.`;
  return `${lead} These setlists will stop being shared with the band: ${named} No setlist will be deleted; each will stay with its owner.`;
}

export function memberRowActions(
  group: Pick<Group, 'ownerId'>, member: GroupMember, currentUid: string,
): Array<'remove' | 'makeOwner'> {
  if (!isBandOwner(group, currentUid) || member.userId === currentUid) return [];
  return ['makeOwner', 'remove'];
}
