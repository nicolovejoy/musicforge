// A PDF with many songs, saved from the import queue: the setlist its import may make, in the PDF's order. The items
// are built as Browse builds a new setlist (itemsFromBrowseRows), from the entries' shelf rows, so each carries its
// pages beside the file hash. The offer is capped at the most a setlist built at once may hold (R16).
import manySongsCopy from '@/content/manySongsPdf.json';
import { BROWSE_SETLIST_MAX, itemsFromBrowseRows } from '@/components/browseSetlistLogic';
import { collectionEntryToSummary } from '@/storage/catalogMergeLogic';
import type { StoredCollection } from '@/storage/driveTypes';
import type { SetlistItem } from '@/types/setlist';

/** The collection's entries as setlist items: ordered by first page, then entry order; positions 0, 1, ... */
export function setlistItemsOfCollection(c: StoredCollection, uid: string): SetlistItem[] {
  const ordered = c.entries
    .map((e, index) => ({ e, index }))
    .sort((a, b) => a.e.first - b.e.first || a.index - b.index)
    .map(({ e }) => collectionEntryToSummary(c, e, uid));
  return itemsFromBrowseRows(ordered);
}

/** Whether the import may offer a setlist for this many included songs; above the cap it is off, with its line. */
export function collectionSetlistOffer(included: number): { available: boolean; line: string | null } {
  if (included <= BROWSE_SETLIST_MAX) return { available: true, line: null };
  return { available: false, line: manySongsCopy.setlistTooMany.replace('{max}', String(BROWSE_SETLIST_MAX)) };
}

/** Whether a queued collection makes its setlist once saved: asked for, and within the cap. */
export function makesSetlist(c: { makeSetlist: boolean; entries: readonly unknown[] }): boolean {
  return c.makeSetlist && collectionSetlistOffer(c.entries.length).available;
}
