import { formatKey, isUploadedPdfSong, type SongSummary } from '@/types/catalog';
import { pdfKeyLabel } from '@/utils/pdfKeyLogic';
import { foldForMatch, normalizeForSearch } from '@/utils/textNormalize';
import { CATALOG_ADDRESS } from '@/utils/catalogAddress';
import { driveFileIdOf, pageRangeOfSongId, plainEntrySongId, type RowPointer } from '@/types/chartRef';

export type SearchContext = 'browse' | 'setlist' | 'songforge' | 'other';

export interface SearchAction {
  type: 'open' | 'add-to-setlist' | 'edit-draft';
  label: string;
  primary: boolean;
}

export interface SearchResult {
  song: SongSummary;
  catalogIndex: number;
}

export interface LoadedSetlistSearchAccess {
  setlistId: string;
  userId: string;
  items: RowPointer[];
  groupId: string | null;
  canWrite: boolean;
}

export interface SetlistSearchLoad {
  setlistId: string;
  ownerId: string;
  items: RowPointer[];
  groupId: string | null;
}

export interface SetlistSearchAccess {
  items: RowPointer[] | null;
  groupId: string | null;
  canWrite: boolean;
}

const NO_SETLIST_SEARCH_ACCESS: SetlistSearchAccess = {
  items: null,
  groupId: null,
  canWrite: false,
};

/** Use loaded setlist facts only while they still describe this route and user. */
export function resolveSetlistSearchAccess(
  activeSetlistId: string | null,
  currentUserId: string | null,
  loaded: LoadedSetlistSearchAccess | null,
): SetlistSearchAccess {
  if (!activeSetlistId || !currentUserId || !loaded) return NO_SETLIST_SEARCH_ACCESS;
  if (loaded.setlistId !== activeSetlistId || loaded.userId !== currentUserId) {
    return NO_SETLIST_SEARCH_ACCESS;
  }
  return loaded;
}

type AddSetlistItem = (
  setlistId: string,
  item: { songTitle: string; songID: string | null; chartId?: string; pdfSha256?: string; pdfKey?: string; pdfPages?: string },
) => Promise<unknown>;

/** The fields of a row pointer the search write takes, each present only when the pointer has it. */
export interface SetlistSearchAddFields {
  songTitle: string;
  songID: string | null;
  chartId?: string;
  pdfSha256?: string;
  pdfKey?: string;
  pdfPages?: string;
}

/**
 * A row pointer (`rowPointerForEntry`) as `performSetlistSearchAdd`'s fields,
 * so App's search and the setlist's own catalog add hand on every field the
 * pointer has, the page range of a song of a PDF with many songs included.
 */
export function searchAddFields(pointer: RowPointer): SetlistSearchAddFields {
  return {
    songTitle: pointer.songTitle,
    songID: pointer.songID ?? null,
    ...(pointer.chartId ? { chartId: pointer.chartId } : {}),
    ...(pointer.pdfSha256 ? { pdfSha256: pointer.pdfSha256 } : {}),
    ...(pointer.pdfKey ? { pdfKey: pointer.pdfKey } : {}),
    ...(pointer.pdfPages ? { pdfPages: pointer.pdfPages } : {}),
  };
}

export type SetlistSearchAddResult =
  | { status: 'added' }
  | { status: 'blocked'; message: string }
  | { status: 'failed'; message: string };

/** Guard the app-level search write at execution time and preserve failures for UI. */
export async function performSetlistSearchAdd(input: {
  canWrite: boolean;
  setlistId: string | null;
  songTitle: string;
  songID: string | null;
  chartId?: string;
  /** An uploaded PDF's file hash (chart import Phase 3, Part B). */
  pdfSha256?: string;
  /** An uploaded PDF's own key, API form. */
  pdfKey?: string;
  /** A song's pages of a PDF with many songs (`7-12`). */
  pdfPages?: string;
  addItem: AddSetlistItem;
}): Promise<SetlistSearchAddResult> {
  if (!input.canWrite || !input.setlistId) {
    return { status: 'blocked', message: 'Only the setlist owner can add songs.' };
  }
  try {
    await input.addItem(input.setlistId, {
      songTitle: input.songTitle,
      songID: input.songID,
      ...(input.chartId ? { chartId: input.chartId } : {}),
      ...(input.pdfSha256 ? { pdfSha256: input.pdfSha256 } : {}),
      ...(input.pdfKey ? { pdfKey: input.pdfKey } : {}),
      ...(input.pdfPages ? { pdfPages: input.pdfPages } : {}),
    });
    return { status: 'added' };
  } catch {
    return { status: 'failed', message: 'Could not add song to this setlist.' };
  }
}

/** Determine the search context from the current route. */
export function getSearchContext(pathname: string, activeSetlistId: string | null): SearchContext {
  if (pathname === '/' || pathname === CATALOG_ADDRESS || pathname.startsWith('/song/')) return 'browse';
  if (pathname.startsWith('/setlist/') && activeSetlistId) return 'setlist';
  if (pathname.startsWith('/songforge')) return 'songforge';
  return 'other';
}

/** The key text of a search row: a score's formatKey(default_key) (concert); an uploaded PDF's key on the page, for
 *  every reader, then its written-for label (pdfKeyLabel). Null when there is nothing to show. */
export function searchRowKeyText(song: SongSummary): string | null {
  if (isUploadedPdfSong(song)) return pdfKeyLabel(song, formatKey);
  return song.default_key ? formatKey(song.default_key) : null;
}

/** Whether the catalog search is open, and the text its box starts with (#940). */
export interface SearchOpening {
  open: boolean;
  initialQuery: string;
}

/** Closed holds no text: what one opening carried never reaches the next. */
export const SEARCH_CLOSED: SearchOpening = { open: false, initialQuery: '' };

/** One opening of the catalog search. Only a string is text to open with, so
 *  an opener wired straight to `onClick` (called with the event) opens empty. */
export function searchOpening(query?: unknown): SearchOpening {
  return { open: true, initialQuery: typeof query === 'string' ? query.trim() : '' };
}

/** Return context-aware actions for a search result.
 *
 *  `inSetlist` (#42) only means anything in setlist context: a song already on
 *  the setlist opens, it does not offer to be added a second time. Defaults to
 *  false so callers outside a setlist need not pass it. */
export function getActions(
  context: SearchContext,
  songTitle: string,
  draftTitles: string[],
  inSetlist: boolean = false,
  canWriteSetlist: boolean = false,
): SearchAction[] {
  if (context === 'setlist') {
    if (inSetlist || !canWriteSetlist) {
      return [{ type: 'open', label: 'Open', primary: true }];
    }
    return [
      { type: 'add-to-setlist', label: 'Add', primary: true },
      { type: 'open', label: 'Open', primary: false },
    ];
  }

  if (context === 'songforge') {
    const match = draftTitles.some(
      (t) => t.toLowerCase() === songTitle.toLowerCase(),
    );
    if (match) {
      return [
        { type: 'edit-draft', label: 'Edit', primary: true },
        { type: 'open', label: 'Open', primary: false },
      ];
    }
  }

  return [{ type: 'open', label: 'Open', primary: true }];
}

/** The catalog search's one matcher: title or composer substring against a
 *  query already passed through `foldForMatch`, so punctuation need not be
 *  typed ("st louis" finds St. Louis Blues). Shared with the setlist
 *  filter's catalog results (#884). */
export function songMatchesSearch(song: SongSummary, foldedQuery: string): boolean {
  return foldForMatch(song.title).includes(foldedQuery) ||
    (!!song.composer && foldForMatch(song.composer).includes(foldedQuery));
}

/** How many catalog matches a search shows. */
export const CATALOG_SEARCH_LIMIT = 20;

/** Filter catalog by title/composer substring, capped at 20 results.
 *  Diacritic-insensitive: "agua" matches "Água de Beber". */
export function filterSongs(catalog: SongSummary[], query: string): SearchResult[] {
  if (!query) return [];
  const q = foldForMatch(query);
  return catalog
    .map((song, index) => ({ song, catalogIndex: index }))
    .filter(({ song }) => songMatchesSearch(song, q))
    .slice(0, CATALOG_SEARCH_LIMIT);
}

/** A search inside a setlist, split in two (see partitionSetlistResults). */
export interface SetlistSearchGroups {
  /** Matches already on the setlist. */
  inSetlist: SearchResult[];
  /** Matches found only in the wider catalog — the fall-through. */
  fromCatalog: SearchResult[];
}

/** Who a setlist's items name, compiled once for a catalog: the returned test is a few set lookups per row.
 *  An item that carries a song id or a chart id names a chart: the same song id (a suffixed `drv:<file>#<title>` id
 *  by its file), the hosted id a Drive-won row stands in for, or the same chart id; only the named version is a member.
 *  An item with neither id (written before ids) matches every version of its normalised title. An item whose ids match
 *  no row of the whole catalog is stale (the setlist itself still resolves such a row by title), so it falls back to its
 *  title like an item with no id. Compile once per (items, catalog): the scan is the cost, the test is set lookups. */
export type SetlistMembership = (song: SongSummary) => boolean;

/** null when there are no items: nothing is a member, and a caller can tell "no setlist" from "no match". */
export function compileSetlistMembership(
  items: readonly RowPointer[],
  catalog: readonly SongSummary[],
): SetlistMembership | null {
  if (items.length === 0) return null;
  // The Drive file an id names, matched by file so a legacy `drv:<file>#<title>`
  // id still finds its row. One song of a PDF with many songs is matched by its
  // full song id only: every song of that PDF shares the file.
  const fileOf = (songID: string | null | undefined): string | null =>
    pageRangeOfSongId(songID) === null ? driveFileIdOf(songID) : null;
  const songIds = new Set<string>();
  const chartIds = new Set<string>();
  const driveFiles = new Set<string>();
  for (const item of items) {
    if (item.songID) {
      songIds.add(item.songID);
      const file = fileOf(item.songID);
      if (file !== null) driveFiles.add(file);
    }
    if (item.chartId) chartIds.add(item.chartId);
  }
  // An item written under a plain entry id (`drv:<file>#p7-12`, before the
  // entry id went into the song id) names the songs on those pages.
  const plainOf = (songID: string | null | undefined): string | null => {
    const plain = plainEntrySongId(songID);
    return plain !== null && plain !== songID ? plain : null;
  };
  const namesRow = (song: SongSummary): boolean => {
    const file = fileOf(song.song_id);
    const plain = plainOf(song.song_id);
    return (!!song.song_id && songIds.has(song.song_id))
      || (plain !== null && songIds.has(plain))
      || (!!song.hosted_twin?.song_id && songIds.has(song.hosted_twin.song_id))
      || (!!song.chart_id && chartIds.has(song.chart_id))
      || (file !== null && driveFiles.has(file));
  };
  const named = new Set<SongSummary>();
  for (const row of catalog) if (namesRow(row)) named.add(row);
  // Which ids found a row, so an item is stale only when none of its own ids did.
  const foundSongIds = new Set<string>();
  const foundChartIds = new Set<string>();
  const foundFiles = new Set<string>();
  for (const row of named) {
    if (row.song_id) foundSongIds.add(row.song_id);
    const plain = plainOf(row.song_id);
    if (plain !== null) foundSongIds.add(plain);
    if (row.hosted_twin?.song_id) foundSongIds.add(row.hosted_twin.song_id);
    if (row.chart_id) foundChartIds.add(row.chart_id);
    const file = fileOf(row.song_id);
    if (file !== null) foundFiles.add(file);
  }
  const titles = new Set<string>();
  for (const item of items) {
    const hasId = !!item.songID || !!item.chartId;
    const file = fileOf(item.songID);
    const found = (!!item.songID && foundSongIds.has(item.songID))
      || (!!item.chartId && foundChartIds.has(item.chartId))
      || (file !== null && foundFiles.has(file));
    if (!hasId || !found) titles.add(normalizeForSearch(item.songTitle));
  }
  return (song) => namesRow(song) || titles.has(normalizeForSearch(song.title));
}

/**
 * #42 — searching inside a setlist falls through to the catalog.
 *
 * `filterSongs` has always scanned the whole catalog, so the catalog matches
 * were technically already on screen; what was missing is the DISTINCTION. Flat
 * results make a song that is already on the setlist indistinguishable from one
 * that is not, and the setlist context offered "Add" on both — one tap from a
 * duplicate entry. Splitting the two answers the issue's actual ask: setlist
 * matches first, catalog matches after, visibly secondary, offering "Add".
 *
 * Order within each group is preserved from `filterSongs` (catalog order), and
 * the split is total — every result lands in exactly one group, so nothing the
 * search found can be dropped by the grouping.
 *
 * Membership is by chart where the item names one (see `compileSetlistMembership`), so
 * a song with two versions marks only the version the setlist holds. An item
 * written before ids compares NORMALIZED titles (`normalizeForSearch`) rather
 * than raw ones: a setlist projected from a book can hold a title whose
 * apostrophe or accent was folded differently from the catalog's (#251's class
 * of bug), and the failure mode of a raw comparison is the bad one: the song
 * shows up under "add from catalog" and a tap duplicates an entry the setlist
 * already has.
 */
export function partitionSetlistResults(
  results: SearchResult[],
  isMember: SetlistMembership | null,
): SetlistSearchGroups {
  const inSetlist: SearchResult[] = [];
  const fromCatalog: SearchResult[] = [];
  for (const result of results) {
    (isMember?.(result.song) ? inSetlist : fromCatalog).push(result);
  }
  return { inSetlist, fromCatalog };
}

/** Build the pool of songs for the spin (random pick) feature. */
export function getSpinPool(
  filteredResults: SearchResult[],
  isMember: SetlistMembership | null,
  catalog: SongSummary[],
): SongSummary[] {
  if (filteredResults.length > 0) {
    return filteredResults.map((r) => r.song);
  }
  if (isMember) {
    return catalog.filter(isMember);
  }
  return catalog;
}
