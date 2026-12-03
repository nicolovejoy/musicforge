/** Browse's "Public domain" filter (#591). The catalog route marks each hosted
 *  song `public` by Eric's copyright rule (docs/decisions.md 2026-09-19 to
 *  09-23); Drive-held charts never carry the flag, so they drop out when the
 *  filter is on. */

import type { SongSummary } from '@/types/catalog';
import { normalizeForSearch } from '@/utils/textNormalize';
import { sortCatalogRows, type BrowseSortMode } from './browseSortLogic';

type Flagged = Pick<SongSummary, 'public'>;

/** True when the catalog carries at least one public-domain song. A backend
 *  that predates the flag serves none; Browse then hides the control rather
 *  than offer a filter that empties the list. */
export function publicDomainFilterAvailable<T extends Flagged>(songs: readonly T[]): boolean {
  return songs.some((s) => s.public === true);
}

/** The Browse pool with the filter applied. Off, or no flagged songs at all,
 *  returns the input unchanged. */
export function applyPublicDomainFilter<T extends Flagged>(songs: T[], publicOnly: boolean): T[] {
  if (!publicOnly || !publicDomainFilterAvailable(songs)) return songs;
  return songs.filter((s) => s.public === true);
}

/** Browse's list (#1019: also wide Home's pane): the public-domain filter, the sort,
 *  then the query on title or composer, folded by normalizeForSearch and trimmed
 *  (nothing but spaces filters nothing). */
export function filterCatalogRows(
  catalog: SongSummary[],
  opts: { query: string; publicDomainOnly: boolean; sortMode: BrowseSortMode },
): SongSummary[] {
  const pool = sortCatalogRows(applyPublicDomainFilter(catalog, opts.publicDomainOnly), opts.sortMode);
  const trimmed = opts.query.trim();
  if (!trimmed) return pool;
  const q = normalizeForSearch(trimmed);
  return pool.filter(
    (s) =>
      normalizeForSearch(s.title).includes(q) ||
      (s.composer && normalizeForSearch(s.composer).includes(q)),
  );
}
