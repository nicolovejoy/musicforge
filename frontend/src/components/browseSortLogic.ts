/** Browse's sort control (#882): Title (the catalog's own order) or Recently
 *  added, newest `first_published_at` first. The stamp is a 24-char ISO UTC
 *  string, so plain string comparison orders it. Drive-held rows and docs not
 *  stamped yet carry none; they sort last, by title. */

import type { SongSummary } from '@/types/catalog';
import { titleSortKey } from '@/storage/catalogMergeLogic';

export type BrowseSortMode = 'title' | 'recent';

/** Per-device preference, the same shape as the setlist sort (`musicforge-setlist-sort`). */
export const BROWSE_SORT_STORAGE_KEY = 'musicforge-browse-sort';

type Sortable = Pick<SongSummary, 'title' | 'first_published_at'>;

const byTitle = (a: Sortable, b: Sortable) => titleSortKey(a.title).localeCompare(titleSortKey(b.title));

/** The Browse pool in `mode` order. Title returns the input as is: the merged
 *  catalog is already in title order (`mergeCatalog`). Never mutates the input. */
export function sortCatalogRows<T extends Sortable>(rows: T[], mode: BrowseSortMode): T[] {
  if (mode === 'title') return rows;
  return [...rows].sort((a, b) => {
    const at = a.first_published_at;
    const bt = b.first_published_at;
    if (at && bt && at !== bt) return at < bt ? 1 : -1;
    if (at && !bt) return -1;
    if (!at && bt) return 1;
    return byTitle(a, b);
  });
}

/** The stored choice, read on mount. Unknown, missing or unreadable reads as Title. */
export function readBrowseSortMode(storage: Storage = localStorage): BrowseSortMode {
  try {
    return storage.getItem(BROWSE_SORT_STORAGE_KEY) === 'recent' ? 'recent' : 'title';
  } catch {
    return 'title';
  }
}

export function writeBrowseSortMode(mode: BrowseSortMode, storage: Storage = localStorage): void {
  try { storage.setItem(BROWSE_SORT_STORAGE_KEY, mode); } catch { /* private mode / quota */ }
}
