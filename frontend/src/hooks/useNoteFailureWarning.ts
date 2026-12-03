/**
 * "Is this song holding note text the store refused?" — for chrome OUTSIDE the
 * editor (decision N3).
 *
 * The editor says so itself, loudly, with a Retry. The problem N3 answers is
 * what happens after it closes: the badge and the toolbar note icon go on
 * showing the STORED note, which is precisely the one value that is definitely
 * not what the reader typed. This hook is how they find out, and it deliberately
 * asks about BOTH tiers at once — one icon stands for both notes, so either a
 * held private failure or a held band failure is enough to warn.
 *
 * `useSyncExternalStore` rather than a context: the holder is module-scoped
 * (it has to outlive the editor's component instance — see noteFailures.ts), so
 * a subscription is the only way a repaint happens in the frame the rejection
 * settles. The version counter is subscribed for the repaint; the answer itself
 * is recomputed from the registry each render, which is a Map lookup per tier.
 */
import { useSyncExternalStore } from 'react';
import {
  getNoteFailureVersion,
  hasNoteFailure,
  subscribeNoteFailures,
  type NoteFailureQuery,
} from '@/services/noteFailures';

/**
 * Repaint this component whenever any hold appears or clears, without asking
 * about a particular target.
 *
 * For a list: a setlist has one note affordance per row, and the rule of hooks
 * forbids one hook call per row inside a map. Subscribing once here and calling
 * the plain `hasNoteFailure` predicate per row is the same guarantee with a
 * legal shape.
 */
export function useNoteFailureRepaint(): void {
  useSyncExternalStore(subscribeNoteFailures, getNoteFailureVersion, getNoteFailureVersion);
}

export function useNoteFailureWarning(queries: readonly NoteFailureQuery[]): boolean {
  // Subscribed for the repaint, not for the value: the counter changes on every
  // hold/clear, which is exactly when the answer below can change. Reading the
  // registry directly afterwards keeps the query list from having to be
  // memoized by every caller (a fresh array per render is normal here).
  useSyncExternalStore(subscribeNoteFailures, getNoteFailureVersion, getNoteFailureVersion);
  return hasNoteFailure(queries);
}
