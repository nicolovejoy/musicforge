import type { OrderedSetlistEntry } from '@/utils/setlistOrdering';
import type { SongSummary } from '@/types/catalog';
import type { SetlistItem } from '@/types/setlist';
import { foldForMatch, normalizeForSearch } from '@/utils/textNormalize';
import { CATALOG_SEARCH_LIMIT, songMatchesSearch } from '@/components/searchOverlayLogic';

/** Rows below this count don't get the filter bar — small setlists don't
 *  need the chrome (#task-4). */
export const SETLIST_FILTER_MIN_SONGS = 10;

/**
 * Narrow the setlist's display rows to those matching `query` on title,
 * diacritic- and quote-fold-insensitive ("agua" matches "Água de Beber",
 * curly/straight apostrophes fold, punctuation need not be typed — the same
 * `foldForMatch` the catalog search uses, #251).
 *
 * A blank query is a no-op: every entry passes through unchanged, including
 * set-break dividers. A non-blank query drops set breaks entirely — a
 * divider is meaningless mid-filter, and it carries no title to match on
 * anyway. Every surviving entry keeps its ORIGINAL `index`, so row numbers
 * and `loadSong(index)` taps still point at the song's real position in the
 * book regardless of how many rows are hidden.
 */
export function filterSetlistEntries(
  entries: OrderedSetlistEntry[],
  query: string,
): OrderedSetlistEntry[] {
  const trimmed = query.trim();
  if (trimmed === '') return entries;

  const needle = foldForMatch(trimmed);
  return entries.filter((entry) => {
    if (entry.item.isSetBreak) return false;
    return foldForMatch(entry.item.songTitle ?? '').includes(needle);
  });
}

/**
 * #884: the setlist filter widens to the catalog. The catalog songs matching
 * `query` that the setlist does not already hold, in catalog order, capped at
 * the overlay's 20. Same matcher as the app-level search (`songMatchesSearch`),
 * so the two never disagree about what "blue" finds.
 *
 * A song counts as held when an item names its songID (or, on a Drive-won
 * row, its hosted twin's songID), or when an item's
 * title folds to the same string (`normalizeForSearch`): an older row with no
 * songID, or a book title folded differently from the catalog's (#251), must
 * not come back as something to add a second time. The cap applies after the
 * held songs are left out, so a setlist that holds most of the matches does
 * not starve the list.
 */
export function catalogMatchesOutsideSetlist(
  catalog: readonly SongSummary[],
  query: string,
  inSetlist: ReadonlyArray<Pick<SetlistItem, 'songTitle' | 'songID'>>,
): SongSummary[] {
  const trimmed = query.trim();
  if (trimmed === '') return [];
  const needle = foldForMatch(trimmed);
  const heldIds = new Set(inSetlist.map((item) => item.songID).filter((id): id is string => !!id));
  const heldTitles = new Set(inSetlist.map((item) => normalizeForSearch(item.songTitle ?? '')));
  const out: SongSummary[] = [];
  for (const song of catalog) {
    if (out.length >= CATALOG_SEARCH_LIMIT) break;
    if (!songMatchesSearch(song, needle)) continue;
    if (song.song_id && heldIds.has(song.song_id)) continue;
    // Under Drive-wins the shelf row is the Drive row, and an item added
    // before the switch names the hosted id (as findRowForOpenSong reads it).
    if (song.hosted_twin?.song_id && heldIds.has(song.hosted_twin.song_id)) continue;
    if (heldTitles.has(normalizeForSearch(song.title))) continue;
    out.push(song);
  }
  return out;
}
