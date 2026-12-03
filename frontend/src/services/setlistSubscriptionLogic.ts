/**
 * Setlist subscription — pure logic (#560).
 *
 * Ownership moved off the band: a reader sees the setlists they OWN plus the
 * setlists SHARED with them, and Firestore has no OR across fields, so that is
 * more than one listener. This file holds everything about merging them that
 * does not need Firestore.
 *
 * THREE listeners, not two, and the reason is a rules-engine limit proved in
 * the emulator: the engine refuses any method call on the field named by an
 * `array-contains-any` filter, so a read rule cannot be evaluated under a query
 * whose key list MIXES group and user shares. The rule that shipped is
 * `owner OR (groupId != null && member of groupId) OR shares.hasAny([user key])`,
 * which the client matches exactly:
 *   Q1  ownerId == uid
 *   Q2a groupId in groupIds      (skipped when the user has no groups)
 *   Q2b shares array-contains-any [ the USER key only ]
 *
 * The merge is deliberately withheld until all three slices have arrived.
 * Emitting after the first would flash a partial list — typically "your own
 * setlists only" for a beat, which reads as the shared ones having vanished.
 */

import type { Setlist, SetlistShare } from '@/types/setlist';

/**
 * The `shares` entries the shared-with-me query matches on: the reader's own
 * user share, and ONLY that. Group reach is carried by the `groupId` listener
 * instead — see the file header for why a mixed key list cannot be authorized.
 */
export function buildShareKeys(uid: string): SetlistShare[] {
  if (!uid) return [];
  return [{ kind: 'user', id: uid }];
}

/** Which of the three listeners a slice came from — used by `markFailed`. */
export type SetlistSubscriptionSlice = 'owned' | 'group' | 'user';

export interface SetlistMerger {
  setOwned(list: Setlist[]): void;
  /** Q2a's slice. Pass `[]` when the listener is skipped for having no groups. */
  setGroupShared(list: Setlist[]): void;
  setUserShared(list: Setlist[]): void;
  /**
   * A listener errored (permission-denied, unavailable, …) rather than
   * delivering a snapshot. `onSnapshot`'s error callback is terminal — this
   * listener will never call its success callback again — so the slice is
   * marked delivered-empty, exactly like a group listener the caller never
   * opened for having no groups. Without this, one failing listener would
   * leave `merged()` returning `null` forever and the callback would never
   * fire again.
   */
  markFailed(slice: SetlistSubscriptionSlice): void;
  /** `null` until ALL THREE slices have been delivered at least once. */
  merged(): Setlist[] | null;
}

function byUpdatedAtThenName(a: Setlist, b: Setlist): number {
  const delta = b.updatedAt.getTime() - a.updatedAt.getTime();
  if (delta !== 0) return delta;
  return a.name.localeCompare(b.name);
}

export function createSetlistMerger(): SetlistMerger {
  let owned: Setlist[] | null = null;
  let groupShared: Setlist[] | null = null;
  let userShared: Setlist[] | null = null;

  return {
    setOwned(list) {
      owned = list;
    },
    setGroupShared(list) {
      groupShared = list;
    },
    setUserShared(list) {
      userShared = list;
    },
    markFailed(slice) {
      if (slice === 'owned') owned = [];
      else if (slice === 'group') groupShared = [];
      else userShared = [];
    },
    merged() {
      if (owned === null || groupShared === null || userShared === null) return null;
      // Owned wins: a setlist shared with a group the owner is also in comes
      // back from more than one query, and the owner's copy is the one with the
      // edit affordances.
      const byId = new Map<string, Setlist>();
      for (const s of groupShared) byId.set(s.id, s);
      for (const s of userShared) byId.set(s.id, s);
      for (const s of owned) byId.set(s.id, s);
      return [...byId.values()].sort(byUpdatedAtThenName);
    },
  };
}
