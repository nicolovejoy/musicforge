// Chart import's contents editor, the save. The store is written first (the PDF's contents file, or the split of a
// one-chart PDF into a PDF with many songs); only then are the owner's setlist lines whose song moved rewritten, one
// setlist at a time, each inside its own transaction (`rewriteCollectionLines`). A save that half-fails leaves a whole
// thing behind: the songs saved and a setlist not rewritten is reported, and `rewriteMovedLines` retries those
// setlists without writing the store again.

import type { ChartStore, ContentsEditOptions, ContentsEditSong } from '@/storage/chartStore';
import type { CollectionEntry, StoredCollection } from '@/storage/driveTypes';
import type { Setlist } from '@/types/setlist';
import { entryMoves, setlistsToRewrite, type EntryMove } from '@/utils/contentsLineRewriteLogic';
import type { rewriteCollectionLines } from './setlistFirestoreService';

export type ContentsEditTarget =
  | { kind: 'collection'; collection: StoredCollection }
  | { kind: 'chart'; chartId: string; pages: number };

export interface ContentsEditDeps {
  mutate: <T>(fn: (s: ChartStore) => Promise<T>) => Promise<T>;
  rewriteLines: typeof rewriteCollectionLines;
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
    return { collection, before: [], moves: [], failedSetlists: [] };
  }
  const before = target.collection.entries.map((e) => ({ ...e }));
  const collection = await deps.mutate((s) => s.replaceCollectionEntries(target.collection.id, songs, opts));
  const moves = entryMoves(before, collection.entries);
  const ids = setlistsToRewrite(deps.setlists, deps.uid, collection.id, before, moves);
  const failedSetlists = await rewriteMovedLines(collection.id, before, moves, ids, deps.rewriteLines);
  return { collection, before, moves, failedSetlists };
}
