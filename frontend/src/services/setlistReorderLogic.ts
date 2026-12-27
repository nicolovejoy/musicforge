/**
 * Setlist reorder — pure logic (#292).
 *
 * A drag-reorder used to write the `items` array the dragging client last saw,
 * with no re-read. Anything that had landed on the server since that snapshot
 * was silently erased: another member's edit, or — now that band gig notes
 * (#290) autosave on a ~1s duty cycle — a note typed seconds ago, with no error
 * on either side. One member types while another drags, and the note is gone.
 *
 * The fix is the transaction pattern `updateItemNotes` established, plus this:
 * a reorder is a PERMUTATION OF IDS, not an array of rows. The permutation is
 * the only part of the caller's snapshot that is intent; every field of every
 * item comes from the FRESH server copy, which is exactly what makes a
 * meanwhile-written note survive.
 *
 * Cases are pinned in tests/fixtures/setlist-reorder-contract.json, which
 * the retired iOS suite (SetlistReorderContractTests.swift) read too.
 */

import type { SetlistItem } from '@/types/setlist';

/**
 * Apply an id permutation to a fresh server array.
 *
 * - Ids present in both are placed in permutation order, carrying the FRESH
 *   item — field-level content always wins over the caller's stale copy.
 * - Ids in the permutation but absent from `fresh` were deleted meanwhile and
 *   stay deleted.
 * - Items in `fresh` but absent from the permutation were added meanwhile and
 *   survive, APPENDED in their existing relative order. Appending rather than
 *   splicing them back where they sat is the deliberate choice: items are only
 *   ever appended to a setlist, so in practice a newcomer already IS at the
 *   tail and the two rules agree — and where they don't, "the song I just added
 *   is at the end" beats having it dragged into the middle of someone else's
 *   reorder.
 * - `position` is rewritten from the array index, as before.
 */
export function applyReorder(fresh: SetlistItem[], orderedIds: string[]): SetlistItem[] {
  const byId = new Map(fresh.map((item) => [item.id, item]));

  const placed: SetlistItem[] = [];
  const taken = new Set<string>();
  for (const id of orderedIds) {
    if (taken.has(id)) continue; // a malformed permutation must not duplicate a row
    const item = byId.get(id);
    if (!item) continue; // deleted on the server since the snapshot
    taken.add(id);
    placed.push(item);
  }

  const newcomers = fresh.filter((item) => !taken.has(item.id));

  return [...placed, ...newcomers].map((item, index) => ({ ...item, position: index }));
}
