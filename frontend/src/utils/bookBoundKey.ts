/**
 * Book-bound key overrides (#300) — the per-user key on a shared book setlist.
 *
 * A setlist projected from one of Eric's `.book` files carries `sourceBook`
 * (`isBookBound`). Its items are the BOOK's — membership, order, and the
 * edition key — and every band member opens the SAME setlist document. A key
 * change written to `rendition.concertKey` there is global to the whole band,
 * so two players transposing the same song clobber each other. Eric's ruling on
 * #300: a book-bound setlist is immutable, and a key override is per-user.
 *
 * So on a book-bound setlist a key change goes to the reader's own
 * `preferredKeys` entry (the per-song prefs store, #223/#240) instead of the
 * shared item, and the effective key at open time is that preference when the
 * reader has one, else the item's edition key.
 *
 * On a NON-book setlist nothing changes: the shared override IS the band's
 * arranged key, deliberately.
 *
 * KEY ONLY. Octave, tempo, and chart options on a book item keep today's
 * behaviour — the octave semantics in particular are still an open question
 * with Eric on #300, and the setlist octave semantic (no override = concert
 * pitch, send 0) must not move.
 */

import { normalizeKeyToApi } from './keyConvert';
import { resolveEntry, type SongRef } from '@/services/perSongPrefsLogic';

/** Where a key change lands. Both targets on a normal setlist; only the reader's own pref on a book. */
export interface KeyWriteTargets {
  /** Write `rendition.concertKey` on the shared setlist item. */
  setlistItem: boolean;
  /** Write the reader's `preferredKeys` entry. Always — this is how a key change persists outside a setlist too. */
  userPreference: boolean;
}

export function keyWriteTargets(bookBound: boolean | undefined): KeyWriteTargets {
  return { setlistItem: !bookBound, userPreference: true };
}

/**
 * Whether a viewer change may write the current SetlistItem.
 *
 * Pass the real book-bound fact for key changes. Pass false for non-key
 * changes because book binding does not veto those writes. An absent
 * ownership fact preserves historical behavior for non-setlist callers.
 */
export function canPersistSetlistItem(
  bookBound: boolean | undefined,
  canWriteItem: boolean | undefined,
): boolean {
  return canWriteItem !== false && keyWriteTargets(bookBound).setlistItem;
}

/**
 * The key a setlist item actually renders in.
 *
 * Book-bound: the reader's stored preference wins over the edition key; with
 * no preference the edition key stands. Non-book: the item's key, untouched —
 * this deliberately does NOT go through the preference layer, which is why
 * `resolveItemKey` itself is left alone (#300 scope).
 *
 * `preferredKeys` is the raw map off the profile; entries are already decoded
 * to canonical API form (`perSongPrefsLogic.decodePreferredKeysMap`), and the
 * normalize here is a belt-and-braces idempotent pass so this function's output
 * form does not depend on who read the map.
 */
export function resolveEffectiveItemKey(args: {
  bookBound: boolean;
  /** `resolveItemKey(item)` — the book/edition key (or the band's override on a non-book setlist). */
  itemKey: string | null;
  preferredKeys?: Record<string, string> | null;
  /** songID-first ref for the pref lookup; omit when the song hasn't resolved against the catalog. */
  ref?: SongRef | null;
}): string | null {
  const { bookBound, itemKey, preferredKeys, ref } = args;
  if (!bookBound || !ref) return itemKey;
  const stored = resolveEntry(preferredKeys ?? undefined, ref);
  if (typeof stored !== 'string' || stored.trim() === '') return itemKey;
  return normalizeKeyToApi(stored);
}
