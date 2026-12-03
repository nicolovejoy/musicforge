/**
 * The Share control's rules invariant (#560, rethink wave 2a) — pure logic.
 *
 * `groupId` mirrors `shares[0]` for the duration of the migration (see
 * `setlistSubscriptionLogic.ts` and `firestore.rules` for why group reads go
 * through the scalar mirror rather than walking `shares`). Whatever writes
 * `groupId` must keep that invariant true in the same write: when a group
 * share is set, it is `shares[0]`; when it is cleared, no group share may
 * remain anywhere in the array (group share #2+ would otherwise be
 * "decoration" a reader's read access does not actually follow — see the
 * rules comment on `hasUserShare`).
 */

import type { SetlistShare } from '@/types/setlist';

/**
 * The most shares a setlist may carry. `firestore.rules` unrolls its share
 * validation over indexes 0..4 and rejects `shares.size() > 5`, so a sixth
 * share would come back as a bare permission error. Checking here first turns
 * that into a message the UI can show (#566 re-review 4).
 */
export const MAX_SETLIST_SHARES = 5;

/** Throw a readable error if `shares` is over the cap the rules enforce. */
export function assertWithinShareCap(shares: readonly SetlistShare[]): void {
  if (shares.length > MAX_SETLIST_SHARES) {
    throw new Error(
      `A setlist can have at most ${MAX_SETLIST_SHARES} shares; this change would make ${shares.length}. Remove a share first.`
    );
  }
}

/**
 * The `shares` array after adding a user share for `uid` (what
 * `transferSetlist` writes): unchanged when that exact share
 * is already present, otherwise appended. Throws if the result is over the cap.
 */
export function withUserShare(shares: readonly SetlistShare[], uid: string): SetlistShare[] {
  const present = shares.some((s) => s.kind === 'user' && s.id === uid);
  const next: SetlistShare[] = present ? [...shares] : [...shares, { kind: 'user', id: uid }];
  assertWithinShareCap(next);
  return next;
}

/**
 * Compute the next `shares` array for attaching (`groupId` a string) or
 * detaching (`groupId` null) a group share, preserving every non-group share
 * (`user`, `link`) untouched and in order. Attaching REPLACES any existing
 * group share(s) rather than appending a second one, and puts the group
 * share first so it lines up with the `shares[0]` mirror invariant above.
 * Throws if the result would exceed `MAX_SETLIST_SHARES`.
 */
export function withGroupShare(
  shares: SetlistShare[],
  groupId: string | null
): SetlistShare[] {
  const nonGroup = shares.filter((s) => s.kind !== 'group');
  const next: SetlistShare[] =
    groupId === null ? nonGroup : [{ kind: 'group', id: groupId }, ...nonGroup];
  assertWithinShareCap(next);
  return next;
}
