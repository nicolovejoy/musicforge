/**
 * Band gig notes — pure logic (#290).
 *
 * A gig note is "what we're doing with this song at THIS gig": skip the second
 * chorus, Eric takes the bridge solo. It belongs to a song *in a setlist*, not
 * to the song — which is why it does not follow the tune into Browse or
 * history, and why the same tune in two setlists carries two different notes.
 *
 * There is no new storage. `SetlistItem.notes` has existed
 * since the setlist model was written: it round-trips Firestore, appears in the
 * interchange format and prints on the setlist print view. It simply never had
 * a live UI. v1 is surfacing it.
 *
 * Sharing comes free with the field. The setlist owner writes the note, and
 * everyone the setlist is shared with can read it. No new collection or
 * audience machinery is needed because the note stays on the setlist item.
 *
 * See docs/archive.md for the three-tier model this sits in, and
 * tests/fixtures/gig-notes-contract.json for the shared cases (the retired iOS app agreed with them).
 */

import { isSetlistOwner } from '@/components/rethink2bLogic';
import type { SetlistItem } from '@/types/setlist';

/**
 * Longest gig note stored. Deliberately shorter than a private annotation's
 * 4000, for a structural reason rather than a stylistic one: setlist items live
 * in ONE array on ONE Firestore document with a hard 1MB ceiling, shared with
 * every item's rendition. A 125-song book setlist at 4000 characters a note
 * would be half the budget in notes alone.
 */
export const MAX_GIG_NOTE_LENGTH = 1000;

/** The two note tiers that can appear together on a song. */
export type NoteTier = 'band' | 'mine';

/**
 * Setlist above Mine, everywhere both appear, with both always labelled.
 *
 * The setlist owner's note is an instruction for the performance about to happen; the
 * private note is a standing personal reminder. The urgent one reads first, and
 * the order is fixed so a player glancing down at the stand never has to work
 * out which block is which. Pinned in the shared fixture because a reader who
 * learns the order on the iPad must not relearn it on the laptop.
 */
export const NOTE_TIER_ORDER: readonly NoteTier[] = ['band', 'mine'];
export const NOTE_TIER_LABELS: Record<NoteTier, string> = { band: 'Setlist', mine: 'Mine' };

/**
 * Which setlist item a gig-note write lands on.
 *
 * Both viewers reuse ONE note surface across a setlist page-through, and a
 * write is debounced ~1s after a keystroke — so by the time it fires the viewer
 * may be showing the next song. Everything about a gig note is therefore
 * addressed by this pair, captured when the text was typed, and never by
 * "whatever setlist item is on screen now".
 */
export interface GigNoteTarget {
  setlistId: string;
  itemId: string;
}

/**
 * The scheduler's identity for a target, and the value the editor's
 * render-phase reset compares on.
 *
 * A plain join is safe here in a way it would not be for a Firestore document
 * ID: this string is never a path. Setlist IDs are Firestore auto-IDs and item
 * IDs are UUIDs, neither of which can contain a `/`, and even if one did the
 * only consequence would be two targets colliding in memory — not a write
 * landing in the wrong place.
 *
 * Returns null when there is no setlist context at all. Both halves are
 * required: `setlistNav` is also populated in catalog-browse mode, where it
 * carries navigation but no setlist, and a note surface must not appear there.
 */
export function gigNoteTargetKey(
  setlistId: string | null | undefined,
  itemId: string | null | undefined
): string | null {
  if (!setlistId || !itemId) return null;
  return `${setlistId}/${itemId}`;
}

/** Convenience: the target itself, or null when we are not in a setlist. */
export function resolveGigNoteTarget(
  setlistId: string | null | undefined,
  itemId: string | null | undefined
): GigNoteTarget | null {
  if (!setlistId || !itemId) return null;
  return { setlistId, itemId };
}

/** `text` cut to the cap. `String.slice` counts UTF-16 code units — the same
 *  convention the retired iOS app matched deliberately, since its own `prefix` would count
 *  grapheme clusters and clamp an emoji-bearing note differently. */
export function clampGigNote(text: string): string {
  return text.slice(0, MAX_GIG_NOTE_LENGTH);
}

/**
 * The note text an item actually carries.
 *
 * Trimmed AND clamped on the way out, not just on the way in. `notes` predates
 * this feature by years and is written by the interchange importer, the book
 * projector and `tools/book_to_setlist.py` as well as by this editor, so both a
 * blank string and an over-long one are reachable stored values. A blank must
 * not read as a note; an over-long one must not seed an editor with text the
 * write path would silently truncate on the first keystroke — the reader would
 * be looking at one note and about to save another. The stored value is left
 * alone until the reader actually edits, at which point it is written back
 * clamped.
 */
export function resolveGigNote(item: Pick<SetlistItem, 'notes'> | null | undefined): string {
  return clampGigNote((item?.notes ?? '').trim());
}

/** Whether a row should show the has-a-note indicator. Presence of CONTENT. */
export function hasGigNote(item: Pick<SetlistItem, 'notes'> | null | undefined): boolean {
  return resolveGigNote(item) !== '';
}

/**
 * Whether the current viewer may edit this setlist's gig notes.
 *
 * The owner is the only writer, including for book-bound setlists. Unknown
 * ownership or authentication state is read-only so the UI never accepts text
 * that cannot be saved. This remains the single decision point for every note
 * surface.
 */
export function canEditGigNote(
  setlist: { ownerId?: string } | null | undefined,
  uid: string | null | undefined,
): boolean {
  if (!setlist) return false;
  return isSetlistOwner(setlist, uid);
}

export type GigNoteInputResult =
  | { kind: 'set'; value: string }
  | { kind: 'clear' }
  | { kind: 'unchanged' };

/**
 * Interpret the editor's contents against what is stored.
 *
 * Mirrors `parseAnnotationInput` (#288) deliberately — one editor behaviour
 * across every note surface was Nico's call — with one difference that matters
 * at the storage layer: `clear` here means writing `null` onto the item, not
 * deleting a document. `unchanged` is what makes opening the editor and tabbing
 * away write nothing at all, which under autosave is the common case.
 */
export function parseGigNoteInput(
  raw: string,
  current: string | null | undefined
): GigNoteInputResult {
  const v = clampGigNote(raw.trim());
  // BOTH sides clamped, not just the draft. An over-long stored value is
  // reachable, and comparing a clamped draft against an unclamped store would
  // call an untouched note "changed" — an Undo that does nothing, and a write
  // on open.
  const stored = clampGigNote((current ?? '').trim());
  if (v === stored) return { kind: 'unchanged' };
  if (v === '') return { kind: 'clear' };
  return { kind: 'set', value: v };
}

/**
 * What `parseGigNoteInput` should be persisted as: the text, or null to clear.
 * Returns undefined for `unchanged`, which callers read as "do not write".
 */
export function gigNoteWriteValue(result: GigNoteInputResult): string | null | undefined {
  if (result.kind === 'unchanged') return undefined;
  return result.kind === 'clear' ? null : result.value;
}
