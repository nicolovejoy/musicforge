import type { SongSummary } from '@/types/catalog';
import type { SetlistItem } from '@/types/setlist';
import { resolveCatalogEntry } from './catalogResolve';
import { normalizeForSearch, stripLeadingArticle, stripLeadingParenthetical } from './textNormalize';

export type SetlistSortMode = 'manual' | 'alpha';

/** A setlist row in display order, carrying its ORIGINAL index in the items
 *  array. Prefetch/cache/load state in SetlistViewer is keyed by that index,
 *  so sorting must never renumber it — only reorder the rows. */
export interface OrderedSetlistEntry {
  item: SetlistItem;
  index: number;
}

/**
 * Full normalized sort key for a title — mirrors the retired iOS app's A-Z sort and the
 * `sortLetter` grouping helper: drop a single leading parenthetical, then a
 * leading article, strip diacritics, lowercase.
 * "The Sun Rises Every Day" → "sun rises every day"; "(Je Suis) Seul ce Soir"
 * → "seul ce soir"; "Água de Beber" → "agua de beber".
 */
export function setlistSortKey(title: string): string {
  return normalizeForSearch(stripLeadingArticle(stripLeadingParenthetical(title)));
}

/**
 * Produce the display order for setlist rows.
 *
 * - `manual`: original order, set breaks left inline.
 * - `alpha`: songs A-Z by their resolved catalog title (rename-tolerant via
 *   #88 songID resolution); set breaks are dropped because they're positional
 *   and have no title to sort by. Ties break on original index for stability.
 *
 * Every entry keeps its original index so the caller's index-keyed state stays
 * valid regardless of mode.
 */
export function orderSetlistItems(
  items: SetlistItem[],
  catalog: readonly SongSummary[],
  mode: SetlistSortMode,
): OrderedSetlistEntry[] {
  const entries: OrderedSetlistEntry[] = items.map((item, index) => ({ item, index }));
  if (mode !== 'alpha') return entries;

  return entries
    .filter((e) => !e.item.isSetBreak)
    .map((entry) => {
      const title = resolveCatalogEntry(catalog, entry.item)?.title ?? entry.item.songTitle;
      return { entry, key: setlistSortKey(title) };
    })
    .sort((a, b) => a.key.localeCompare(b.key) || a.entry.index - b.entry.index)
    .map((x) => x.entry);
}
