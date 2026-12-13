// Chart import's contents editor, the save. The store is written first (the PDF's contents file, or the split of a
// one-chart PDF into a PDF with many songs); only then are the owner's setlist lines whose song moved rewritten, one
// setlist at a time, each inside its own transaction (`rewriteCollectionLines`). A save that half-fails leaves a whole
// thing behind: the songs saved and a setlist not rewritten is reported, and `rewriteMovedLines` retries those
// setlists without writing the store again. A split of a one-chart PDF may also point the lines that opened it whole at
// one of the new songs (`pointWholeLinesAt`); those go the same way through `repointWholeLines`.

import type { ChartStore, ContentsEditOptions, ContentsEditSong } from '@/storage/chartStore';
import type { CollectionEntry, StoredCollection } from '@/storage/driveTypes';
import type { Setlist } from '@/types/setlist';
import { entryMoves, setlistsToRewrite, wholePdfLines, type ChartIdMatch, type EntryMove } from '@/utils/contentsLineRewriteLogic';
import type { repointCollectionLines, rewriteCollectionLines } from './setlistFirestoreService';

export type ContentsEditTarget =
  | { kind: 'collection'; collection: StoredCollection }
  | {
    kind: 'chart'; chartId: string; pages: number;
    /** The song of the split the owner's whole-PDF lines are pointed at, by its title and pages. Absent: they are left. */
    pointWholeLinesAt?: { title: string; first: number; last: number };
    /**
     * The PDF's own chart id (`publisher/song-id`, the shelf row's `chart_id`), when it has one, with the person's other
     * held files under it. `chartId` above is its Drive file id. A setlist line may name the PDF by its chart id alone;
     * such lines are pointed at the song with the rest, except one whose Drive id names another of those files.
     */
    linesByChart?: ChartIdMatch;
  };

export interface ContentsEditDeps {
  mutate: <T>(fn: (s: ChartStore) => Promise<T>) => Promise<T>;
  rewriteLines: typeof rewriteCollectionLines;
  repointLines: typeof repointCollectionLines;
  setlists: readonly Setlist[];
  uid: string;
  publisherSlug?: string;
  takenChartIds?: ReadonlySet<string>;
}

export interface ContentsEditSaved {
  collection: StoredCollection;
  /** The collection's entries as they were before the save; `[]` for a split. */
  before: readonly CollectionEntry[];
  moves: readonly EntryMove[];
  /** Ids of the setlists whose lines could not be rewritten. */
  failedSetlists: string[];
  /** The entry the whole-PDF lines were pointed at, when the save did. */
  repointedTo?: CollectionEntry;
  /** How the repoint also matched lines by the whole PDF's chart id (`linesByChart`), for a retry. */
  repointedByChart?: ChartIdMatch;
}

/**
 * Rewrites the lines of `setlistIds` for `moves`, one setlist after another. Resolves with the ids that failed; never
 * rejects, so one setlist's failure does not stop the next.
 */
export async function rewriteMovedLines(
  collectionId: string,
  before: readonly CollectionEntry[],
  moves: readonly EntryMove[],
  setlistIds: readonly string[],
  rewriteLines: typeof rewriteCollectionLines,
): Promise<string[]> {
  const failed: string[] = [];
  for (const id of setlistIds) {
    try {
      await rewriteLines(id, collectionId, before, moves);
    } catch (e) {
      console.warn('Contents edit: could not rewrite the lines of setlist', id, e);
      failed.push(id);
    }
  }
  return failed;
}

/**
 * Points the lines of `setlistIds` that open `fileId` whole at `entry`, one setlist after another. Resolves with the
 * ids that failed; never rejects. `byChart` carries the whole PDF's chart id, when lines are also found by it.
 */
export async function repointWholeLines(
  fileId: string,
  entry: CollectionEntry,
  setlistIds: readonly string[],
  repointLines: typeof repointCollectionLines,
  byChart?: ChartIdMatch,
): Promise<string[]> {
  const failed: string[] = [];
  for (const id of setlistIds) {
    try {
      if (byChart) await repointLines(id, fileId, entry, byChart);
      else await repointLines(id, fileId, entry);
    } catch (e) {
      console.warn('Contents edit: could not repoint the lines of setlist', id, e);
      failed.push(id);
    }
  }
  return failed;
}

function storeOptions(deps: ContentsEditDeps): ContentsEditOptions {
  return {
    ...(deps.publisherSlug ? { publisherSlug: deps.publisherSlug } : {}),
    ...(deps.takenChartIds ? { takenChartIds: deps.takenChartIds } : {}),
  };
}

export async function saveContentsEdit(
  target: ContentsEditTarget,
  songs: readonly ContentsEditSong[],
  deps: ContentsEditDeps,
): Promise<ContentsEditSaved> {
  const opts = storeOptions(deps);
  if (target.kind === 'chart') {
    const collection = await deps.mutate((s) => s.splitPdfIntoCollection(target.chartId, songs, { ...opts, pages: target.pages }));
    const at = target.pointWholeLinesAt;
    const entry = at && collection.entries.find((e) => e.title.trim() === at.title.trim() && e.first === at.first && e.last === at.last);
    if (!entry) return { collection, before: [], moves: [], failedSetlists: [] };
    const byChart = target.linesByChart?.chartId ? target.linesByChart : undefined;
    const ids = [...new Set(wholePdfLines(deps.setlists, deps.uid, target.chartId, byChart).map((l) => l.setlistId))];
    const failedSetlists = await repointWholeLines(target.chartId, entry, ids, deps.repointLines, byChart);
    return {
      collection, before: [], moves: [], failedSetlists, repointedTo: entry,
      ...(byChart ? { repointedByChart: byChart } : {}),
    };
  }
  const before = target.collection.entries.map((e) => ({ ...e }));
  const collection = await deps.mutate((s) => s.replaceCollectionEntries(target.collection.id, songs, opts));
  const moves = entryMoves(before, collection.entries);
  const ids = setlistsToRewrite(deps.setlists, deps.uid, collection.id, before, moves);
  const failedSetlists = await rewriteMovedLines(collection.id, before, moves, ids, deps.rewriteLines);
  return { collection, before, moves, failedSetlists };
}
