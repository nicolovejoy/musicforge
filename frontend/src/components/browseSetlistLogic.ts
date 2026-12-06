// #943 — Browse: a new setlist from the songs shown. Pure logic; the shell is
// BrowseNewSetlist.tsx and the strings are in utils/browseSetlistCopy.ts.

import type { SongSummary } from '@/types/catalog';
import type { SetlistItem } from '@/types/setlist';
import { rowPointerForEntry } from '@/utils/chartRowPointer';
import { newSetlistFromShown } from '@/utils/browseSetlistCopy';

/** The most rows one press may turn into a setlist. Above it the button hides. */
export const BROWSE_SETLIST_MAX = 200;

/**
 * Whether Browse offers the button, and its label. The list must be narrowed:
 * search text that is not blank, or the public-domain filter on. Sort order
 * alone is not narrowing. `count` is the number of songs on screen (one per
 * `groupSongs` group, however many versions it has), and the button hides at 0
 * and above `BROWSE_SETLIST_MAX`.
 */
export function browseSetlistOffer(args: {
  searchQuery: string;
  publicDomainOnly: boolean;
  count: number;
}): { label: string } | null {
  const narrowed = args.searchQuery.trim() !== '' || args.publicDomainOnly;
  if (!narrowed) return null;
  if (args.count < 1 || args.count > BROWSE_SETLIST_MAX) return null;
  return { label: newSetlistFromShown(args.count) };
}

/** What the name field starts with: the search text when there is one. */
export function initialSetlistName(searchQuery: string): string {
  return searchQuery.trim();
}

/**
 * The shown rows as setlist items, in the shown order. The same shape
 * `buildItem` (setlistFirestoreService.ts) gives: the pointer from
 * `rowPointerForEntry`, so `songID` and `chartId` are present only when the row
 * has them (a row with neither gives a title-only item, which is valid), and
 * the plain rendition of the row's title: no key override (`''` reads as the
 * chart's own key) and concert octave. `position` is the array index, the
 * invariant `reindex` keeps for `addItem`.
 */
export function itemsFromBrowseRows(rows: readonly SongSummary[]): SetlistItem[] {
  return rows.map((row, index) => {
    const pointer = rowPointerForEntry(row);
    return {
      id: crypto.randomUUID(),
      songTitle: pointer.songTitle,
      ...(pointer.songID ? { songID: pointer.songID } : {}),
      ...(pointer.chartId ? { chartId: pointer.chartId } : {}),
      ...(pointer.pdfSha256 ? { pdfSha256: pointer.pdfSha256 } : {}),
      ...(pointer.pdfKey ? { pdfKey: pointer.pdfKey } : {}),
      ...(pointer.pdfPages ? { pdfPages: pointer.pdfPages } : {}),
      position: index,
      notes: null,
      rendition: { title: pointer.songTitle, concertKey: '', octaveOffset: 0 },
    };
  });
}
