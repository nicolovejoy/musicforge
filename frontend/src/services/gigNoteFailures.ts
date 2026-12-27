/**
 * Refused gig-note text, held per setlist item and OUTLIVING the editor (#290).
 *
 * THE HOLE THIS CLOSES. A rejected write's text lived only in `GigNote`'s
 * component state, and that component is REUSED across a setlist page-through —
 * so its render-phase reset, the very guard that stops the previous song's
 * draft leaking onto the next one, also destroyed the only copy of text the
 * store had refused. Type a note, have the write rejected, page to the next
 * song and back, and the sentence is gone with no error and nothing to retry.
 *
 * The retired iOS app never had it, because `AutosaveQueue` holds failures in a per-target map
 * owned by the modifier rather than by the sheet. This is that map: keyed
 * identically (`setlistId/itemId`), same lifetime intent (the app session — a
 * safety net, not durable storage), same rule that newer text supersedes a held
 * failure.
 *
 * THE SECOND HOLE, which holding text alone opened. A band note is SHARED, so
 * "the world moved on" is the ordinary case here in a way it never was for a
 * private note: while your write sat refused, a bandmate wrote a good one. A
 * held failure with no expiry masks theirs for the whole session — the row
 * shows only your retry affordance, never their note — and Retry then writes
 * your refused text straight over it. So each entry records the note it was
 * written AGAINST, and a reader whose stored note no longer matches that
 * baseline is looking at a different world: the hold is void. Same supersession
 * principle as `AutosaveQueue`'s sequence numbers, one layer out.
 *
 * SINCE N3 the storage itself is shared with the private tier — see
 * `noteFailures.ts`, which is this module generalized, keyed by tier so the two
 * cannot collide. Decision N3 needed the held-failure fact to be readable by
 * chrome outside the editor (the badge, the toolbar icon), and the private tier
 * needed the same holder for the same page-through reason. This file survives as
 * the band tier's vocabulary: every caller here speaks in bare target keys, and
 * putting the namespacing in one place keeps it that way.
 */

import {
  clearNoteFailure,
  holdNoteFailure,
  noteFailureKey,
  pruneNoteFailure,
  resetNoteFailures,
  resolveNoteFailure,
} from './noteFailures';

/** The band tier's registry key for one setlist item. */
export function gigNoteFailureKey(targetKey: string): string {
  return noteFailureKey('band', targetKey);
}

/**
 * Remember text the store refused for this target, against the stored note it
 * was written over.
 *
 * Called for EVERY rejection, including one that settles after the reader has
 * paged away — surfacing it is gated on being the current target, but keeping
 * it never is. That asymmetry is the point: the message is about a song they
 * are no longer looking at, the text is still theirs.
 */
export function holdGigNoteFailure(targetKey: string, text: string, baseline: string): void {
  holdNoteFailure(gigNoteFailureKey(targetKey), text, baseline);
}

/**
 * The refused text for this target, or undefined when there is none — or when
 * the stored note has moved on from what the failure was written against, which
 * means a bandmate has written since and their note wins.
 *
 * Pure: a superseded entry is reported as absent but not deleted here, so this
 * is safe to call during render. `pruneGigNoteFailure` does the deleting.
 */
export function resolveGigNoteFailure(
  targetKey: string,
  /**
   * Omitted means "the caller cannot say" — a setlist that has not answered yet
   * — which reads as never superseded. Passing the '' a loading setlist reports
   * would void every hold written against a real note, at exactly the moment a
   * remounting editor needs to find one.
   */
  currentNote?: string
): string | undefined {
  return resolveNoteFailure(gigNoteFailureKey(targetKey), currentNote);
}

/** Delete a hold that `resolveGigNoteFailure` would now report as absent. */
export function pruneGigNoteFailure(targetKey: string, currentNote: string): void {
  pruneNoteFailure(gigNoteFailureKey(targetKey), currentNote);
}

/**
 * Forget the failure — a write for this target has landed, or the reader's
 * newer text has superseded it.
 */
export function clearGigNoteFailure(targetKey: string): void {
  clearNoteFailure(gigNoteFailureKey(targetKey));
}

/** Tests only: start from nothing. Clears BOTH tiers — it is one registry. */
export function resetGigNoteFailures(): void {
  resetNoteFailures();
}
