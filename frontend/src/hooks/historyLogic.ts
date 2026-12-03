// Pure logic extracted from useHistory.ts for testability

import type { HistoryEntry } from '@/types/history';
import type { SongSummary } from '@/types/catalog';
import { resolveCatalogEntry } from '@/utils/catalogResolve';

export const MAX_HISTORY_ITEMS = 100;

/** Append an entry to history: prepend (most recent first), cap at MAX_HISTORY_ITEMS.
 *  No dedupe — every view (open, key change, octave bump, options change) is its
 *  own row. See `docs/data-model.md`: history is a sequential log of
 *  (chart, rendition, timestamp). Collapse-by-title is a UI-layer concern. */
function newId(): string {
  // crypto.randomUUID is available in all modern browsers + Node 19+. The
  // try/catch is a belt-and-braces fallback for ancient environments and
  // older test runners that stub `crypto`.
  try {
    return crypto.randomUUID();
  } catch {
    return `h-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function addHistoryEntry(
  history: HistoryEntry[],
  entry: Omit<HistoryEntry, 'timestamp' | 'id'> & { id?: string },
  now: number = Date.now(),
): HistoryEntry[] {
  const newEntry: HistoryEntry = { ...entry, id: entry.id ?? newId(), timestamp: now };
  return [newEntry, ...history].slice(0, MAX_HISTORY_ITEMS);
}

/** Filter history to entries renderable from the current catalog. An entry is
 *  renderable when it resolves to a catalog song — songID-first (#88), so a row
 *  stays visible across a title rename, then exact-title fallback. When
 *  `catalog` is undefined (not yet loaded), return all entries unchanged so the
 *  user doesn't see flicker. */
export function visibleHistory(
  history: HistoryEntry[],
  catalog: readonly SongSummary[] | undefined,
): HistoryEntry[] {
  if (!catalog) return history;
  return history.filter((e) => resolveCatalogEntry(catalog, e) !== undefined);
}
