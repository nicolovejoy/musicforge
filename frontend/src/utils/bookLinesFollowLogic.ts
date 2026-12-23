// The import list's "Remove the older one" keeps the owner's setlist lines on the removed PDF's songs. When the newer
// file of that row is then imported as its songs in the same dialog, each kept line follows the new PDF's song of the
// same title (chartTitleKey; a title the PDF holds several times pairs by page order). A line is a pointer: only what
// names the song changes (`songID`, `pdfPages`, `songTitle`, `chartId`, `pdfSha256`), never what the person set on it. Pure logic;
// the write goes through `mutateItems` (setlistFirestoreService).

import type { ItemsMutation } from '@/services/setlistItemsLogic';
import { chartTitleKey } from '@/storage/chartStore';
import type { CollectionEntry } from '@/storage/driveTypes';
import { collectionEntrySongId, formatPageRange } from '@/types/chartRef';
import type { Setlist, SetlistItem } from '@/types/setlist';
import { compareEntryIds } from './chartHolding';
import { entryOfLine } from './contentsLineRewriteLogic';

/** Page order: first page, then last page, then entry id by number. */
function byPages(a: CollectionEntry, b: CollectionEntry): number {
  return a.first - b.first || a.last - b.last || compareEntryIds(a.id, b.id);
}

/** The entries of each non-empty title key, in page order. */
function byTitle(entries: readonly CollectionEntry[]): Map<string, CollectionEntry[]> {
  const groups = new Map<string, CollectionEntry[]>();
  for (const entry of entries) {
    const key = chartTitleKey(entry.title);
    if (key === '') continue;
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  for (const group of groups.values()) group.sort(byPages);
  return groups;
}

/**
 * Old entry id to the new entry it follows. Titles match by `chartTitleKey`; an empty title never matches. A title the
 * old PDF holds k times pairs by page order: its i-th song goes to the new PDF's i-th song of that title. An old song
 * with no i-th new song is absent.
 */
export function pairEntriesByTitle(
  oldEntries: readonly CollectionEntry[],
  newEntries: readonly CollectionEntry[],
): Map<string, CollectionEntry> {
  const fresh = byTitle(newEntries);
  const pairs = new Map<string, CollectionEntry>();
  for (const [key, olds] of byTitle(oldEntries)) {
    const news = fresh.get(key) ?? [];
    olds.forEach((old, i) => {
      if (i < news.length) pairs.set(old.id, news[i]);
    });
  }
  return pairs;
}

/**
 * The mutation that points every line on a song of the old PDF (entryOfLine: by entry id, or by pages for a line
 * written before entry ids) at the paired song of the new PDF: its song id, pages and title are the new entry's, its
 * chart id is the new entry's or gone, as `repointWholePdfLines` does, and its file hash is `newSha256` or gone (the old
 * bytes would let a reader holding them open the new pages). Its `pdfKey` stays. A line with no paired song, on another
 * file or opening a whole PDF stays the same object. Applied by `mutateItems` to the items it reads itself, so a line
 * added or a note typed since the caller's snapshot is never lost. Null when no line changes.
 */
export function followBookLines(
  oldCollectionId: string,
  oldEntries: readonly CollectionEntry[],
  newCollectionId: string,
  newEntries: readonly CollectionEntry[],
  newSha256?: string | null,
): ItemsMutation {
  const pairs = pairEntriesByTitle(oldEntries, newEntries);
  return (fresh) => {
    let changed = false;
    const next = fresh.map((item) => {
      const oldId = entryOfLine(item, oldCollectionId, oldEntries);
      const entry = oldId === null ? undefined : pairs.get(oldId);
      if (!entry) return item;
      changed = true;
      const range = { first: entry.first, last: entry.last };
      const followed: SetlistItem = {
        ...item,
        songID: collectionEntrySongId(newCollectionId, range, entry.id),
        pdfPages: formatPageRange(range),
        songTitle: entry.title,
      };
      if (entry.chartId) followed.chartId = entry.chartId;
      else delete followed.chartId;
      if (newSha256) followed.pdfSha256 = newSha256;
      else delete followed.pdfSha256;
      return followed;
    });
    return changed ? next : null;
  };
}

/** Ids of the setlists `uid` owns in which `followBookLines` would change a line. No uid, none. */
export function setlistsToFollow(
  setlists: readonly Pick<Setlist, 'id' | 'ownerId' | 'items'>[],
  uid: string | null | undefined,
  oldCollectionId: string,
  oldEntries: readonly CollectionEntry[],
  newCollectionId: string,
  newEntries: readonly CollectionEntry[],
  newSha256?: string | null,
): string[] {
  if (!uid) return [];
  const follow = followBookLines(oldCollectionId, oldEntries, newCollectionId, newEntries, newSha256);
  return setlists.filter((s) => s.ownerId === uid && follow(s.items) !== null).map((s) => s.id);
}
