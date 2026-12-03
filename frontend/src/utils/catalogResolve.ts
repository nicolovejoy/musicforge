import type { SongSummary } from '@/types/catalog';
import { refFromRow, type RowPointer } from '@/types/chartRef';
import { findShelfEntry } from './chartHolding';

export { chartPublisher } from '@/types/chartRef';

/**
 * The pointer fields of a saved row (setlist item, history entry). Kept under
 * its old name for its importers; it is `RowPointer` (types/chartRef.ts).
 */
export type ResolvableRef = RowPointer;

/**
 * Resolve a saved row to its shelf entry. A thin wrapper over the chart
 * library resolver: songID-first (#88) with an exact-title fallback for
 * catalog and title-only rows; a `chartId` row or a `drv:` row is never
 * matched by title.
 */
export function resolveCatalogEntry(
  catalog: readonly SongSummary[],
  ref: ResolvableRef,
): SongSummary | undefined {
  return findShelfEntry(refFromRow(ref), catalog);
}
