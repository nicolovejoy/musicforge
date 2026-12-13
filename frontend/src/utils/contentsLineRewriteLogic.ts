// Chart import's contents editor: when a save moves the pages of a song of a
// PDF with many songs, its song id changes (`drv:<file>#p<first>-<last>.<entry
// id>`), and the owner's setlist lines that name it follow. A line is a pointer:
// only its `songID` and `pdfPages` change, never what the person set on it.
// Pure logic; the one write goes through `mutateItems` (setlistFirestoreService).

import type { CollectionEntry } from '@/storage/driveTypes';
import {
  collectionEntrySongId, driveFileIdOf, entryIdOfSongId, formatPageRange, isPlainEntrySongId, pageRangeOfSongId,
  type PageRange,
} from '@/types/chartRef';
import type { Setlist, SetlistItem } from '@/types/setlist';
import type { ItemsMutation } from '@/services/setlistItemsLogic';
import { compareEntryIds } from './chartHolding';

export interface EntryMove { entryId: string; from: PageRange; to: PageRange }

/** Entries in both lists (by id) whose first or last page differs. */
export function entryMoves(before: readonly CollectionEntry[], after: readonly CollectionEntry[]): EntryMove[] {
  const moves: EntryMove[] = [];
  for (const was of before) {
    const now = after.find((e) => e.id === was.id);
    if (!now || (now.first === was.first && now.last === was.last)) continue;
    moves.push({
      entryId: was.id,
      from: { first: was.first, last: was.last },
      to: { first: now.first, last: now.last },
    });
  }
  return moves;
}

/**
 * The entry of `before` a line names, or null: a line on another file, a whole-PDF id, an entry that is not in
 * `before`. An entry-id form names that entry. A plain form (written before 2026-12-07) names the entries on exactly
 * those pages: one, that one; several, the one whose title is the line's, else the lowest entry id (the order
 * `rowsNamedBy` uses).
 */
export function entryOfLine(
  item: Pick<SetlistItem, 'songID' | 'songTitle'>,
  collectionId: string,
  before: readonly CollectionEntry[],
): string | null {
  if (driveFileIdOf(item.songID) !== collectionId) return null;
  const pages = pageRangeOfSongId(item.songID);
  if (!pages) return null;
  if (!isPlainEntrySongId(item.songID)) {
    const entryId = entryIdOfSongId(item.songID);
    return entryId !== null && before.some((e) => e.id === entryId) ? entryId : null;
  }
  const named = before
    .filter((e) => e.first === pages.first && e.last === pages.last)
    .sort((a, b) => compareEntryIds(a.id, b.id));
  return (named.find((e) => e.title === item.songTitle) ?? named[0])?.id ?? null;
}

/** The line on its song's new pages, or the same object when it already is. */
function followed(item: SetlistItem, collectionId: string, move: EntryMove): SetlistItem {
  const songID = collectionEntrySongId(collectionId, move.to, move.entryId);
  const pdfPages = formatPageRange(move.to);
  return item.songID === songID && item.pdfPages === pdfPages ? item : { ...item, songID, pdfPages };
}

/**
 * The mutation that moves every line naming a moved song onto its new pages. Applied by `mutateItems` to the items
 * it reads itself, so a line added or a note typed since the caller's snapshot is never lost. Null when no line
 * changes.
 */
export function rewriteLinesForMoves(
  collectionId: string,
  before: readonly CollectionEntry[],
  moves: readonly EntryMove[],
): ItemsMutation {
  return (fresh) => {
    let changed = false;
    const next = fresh.map((item) => {
      const entryId = entryOfLine(item, collectionId, before);
      const move = entryId === null ? undefined : moves.find((m) => m.entryId === entryId);
      if (!move) return item;
      const rewritten = followed(item, collectionId, move);
      if (rewritten !== item) changed = true;
      return rewritten;
    });
    return changed ? next : null;
  };
}

/** Ids of the setlists `uid` owns in which the mutation would change a line. */
export function setlistsToRewrite(
  setlists: readonly Setlist[],
  uid: string,
  collectionId: string,
  before: readonly CollectionEntry[],
  moves: readonly EntryMove[],
): string[] {
  const rewrite = rewriteLinesForMoves(collectionId, before, moves);
  return setlists.filter((s) => s.ownerId === uid && rewrite(s.items) !== null).map((s) => s.id);
}

/** A line that opens a whole PDF as one chart, with what the save step shows of it. */
export interface WholePdfLine { setlistId: string; setlistName: string; itemId: string; songTitle: string }

/**
 * Whether a line opens the PDF as one chart. One test for the list, the count and the repoint. Either the line names the
 * file (`drv:<fileId>` with no page range), or it names the PDF's chart id (`chartId`, its `publisher/song-id`, when it
 * has one): a line with a chart id is resolved by it first (`findShelfEntry`), whatever Drive id it carries, so a line
 * from a bundle import (no song id) or copied from another person's setlist (their Drive id) opens this PDF too. A line
 * whose song id names pages is one song of a file, never the whole PDF.
 */
function opensWhole(item: Pick<SetlistItem, 'songID' | 'chartId'>, fileId: string, chartId?: string): boolean {
  if (pageRangeOfSongId(item.songID) !== null) return false;
  return driveFileIdOf(item.songID) === fileId || (!!chartId && item.chartId === chartId);
}

/**
 * Lines in setlists `uid` owns that open the file as one chart, in setlist order then line order. `chartId` is the
 * PDF's chart id, when it has one: lines that name it are found with the lines that name the file.
 */
export function wholePdfLines(setlists: readonly Setlist[], uid: string, fileId: string, chartId?: string): WholePdfLine[] {
  const lines: WholePdfLine[] = [];
  for (const s of setlists) {
    if (s.ownerId !== uid) continue;
    for (const item of s.items) {
      if (opensWhole(item, fileId, chartId)) {
        lines.push({ setlistId: s.id, setlistName: s.name, itemId: item.id, songTitle: item.songTitle });
      }
    }
  }
  return lines;
}

/** How many lines in setlists `uid` owns open the file as one chart. */
export function linesNamingWholePdf(setlists: readonly Setlist[], uid: string, fileId: string, chartId?: string): number {
  return wholePdfLines(setlists, uid, fileId, chartId).length;
}

/**
 * The mutation that points every line that opens `fileId` as one chart at `entry`: its song id, pages and title are the
 * entry's, and its chart id is the entry's or gone (the old one was the whole PDF's, which the split retires, and a line
 * with a chart id is resolved by it first). Everything else on the line stays. `chartId` is the whole PDF's chart id as
 * it was before the split: a line that names it is repointed with the lines that name the file. Applied by
 * `mutateItems` to the items it reads itself. Null when no line changes.
 */
export function repointWholePdfLines(fileId: string, entry: CollectionEntry, chartId?: string): ItemsMutation {
  const range = { first: entry.first, last: entry.last };
  return (fresh) => {
    let changed = false;
    const next = fresh.map((item) => {
      if (!opensWhole(item, fileId, chartId)) return item;
      changed = true;
      const repointed: SetlistItem = {
        ...item,
        songID: collectionEntrySongId(fileId, range, entry.id),
        pdfPages: formatPageRange(range),
        songTitle: entry.title,
      };
      if (entry.chartId) repointed.chartId = entry.chartId;
      else delete repointed.chartId;
      return repointed;
    });
    return changed ? next : null;
  };
}
