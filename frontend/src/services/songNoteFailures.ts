/**
 * Refused private-note text, held per song document and OUTLIVING the editor
 * (#288, decision N3).
 *
 * The band tier learned this in #290 review 8; the private tier had the same
 * hole and one more. `SongNote`'s `failed` flag and its draft are component
 * state, and that component is both REUSED across a setlist page-through and
 * UNMOUNTED every time the note popover closes — so either event destroyed the
 * only copy of text the store had refused, with no error and nothing to retry.
 * Holding here means paging away and back, or reopening the panel, brings the
 * text back with its Retry affordance.
 *
 * It is also what makes N3 possible at all: the badge and the toolbar icon are
 * not descendants of the editor and outlive it, so the fact "this song is
 * holding text the store refused" has to live somewhere they can read. See
 * `noteFailures.ts` for the shared holder and its two supersession rules.
 *
 * Keyed on the ANNOTATION DOCUMENT ID (`annotationDocId`), not the title and not
 * the songID: that is what a write actually lands on, and it is what the editor
 * already compares song identity with. Under #223 dual-write a write touches two
 * documents; the canonical one is the identity, exactly as `AutosaveQueue` keys
 * on `SongAnnotations.docID`.
 */

import {
  clearNoteFailure,
  holdNoteFailure,
  noteFailureKey,
  pruneNoteFailure,
  resolveNoteFailure,
} from './noteFailures';

/** The private tier's registry key for one song's note document. */
export function songNoteFailureKey(docId: string): string {
  return noteFailureKey('mine', docId);
}

/**
 * Remember text the store refused for this song, against the value it was
 * written over.
 *
 * Called for EVERY rejection, including one that settles after the reader paged
 * away or closed the panel — surfacing it is gated on still being the current
 * song, keeping it never is.
 */
export function holdSongNoteFailure(docId: string, text: string, baseline: string): void {
  holdNoteFailure(songNoteFailureKey(docId), text, baseline);
}

/**
 * The refused text for this song, or undefined when there is none — or when the
 * stored note has moved on from what the failure was written against, which for
 * a private note means the reader's OTHER device wrote since.
 *
 * Pure: a superseded entry is reported as absent but not deleted, so this is
 * safe to call during render. `pruneSongNoteFailure` does the deleting.
 */
export function resolveSongNoteFailure(
  docId: string,
  /**
   * Omitted means "the caller cannot say" — the annotation collection has not
   * answered yet — which reads as never superseded. Passing the '' a loading
   * store reports would void every hold written against a real note, at exactly
   * the moment a remounting editor needs to find one.
   */
  currentNote?: string
): string | undefined {
  return resolveNoteFailure(songNoteFailureKey(docId), currentNote);
}

/** Delete a hold that `resolveSongNoteFailure` would now report as absent. */
export function pruneSongNoteFailure(docId: string, currentNote: string): void {
  pruneNoteFailure(songNoteFailureKey(docId), currentNote);
}

/**
 * Forget the failure — a write for this song has landed, or the reader's newer
 * text has superseded it.
 */
export function clearSongNoteFailure(docId: string): void {
  clearNoteFailure(songNoteFailureKey(docId));
}
