// Display-layer collapse of consecutive duplicate History rows (#536, Web).
//
// History is a sequential log with no dedupe at the data layer (CLAUDE.md
// design decisions, docs/data-model.md): addHistoryEntry writes every view as
// its own entry and nothing here deletes, merges or rewrites one. This only
// groups what the History page draws. A row folds into the row before it
// (newer) when both are the same song with the same stored rendition, so
// opening a chart twice in a row reads as one row with "×2". The same song
// opened again after a different song starts a new row.

import type { HistoryEntry } from '@/types/history';
import type { ChartRendition } from '@/types/chartRendition';
import { normalizeKeyToApi } from '@/utils/keyConvert';

export interface CollapsedHistoryRow {
  /** The run's most recent entry: its time is shown and a tap opens it. */
  entry: HistoryEntry;
  /** Consecutive log entries this row stands for (1 = not collapsed). */
  count: number;
}

/** songID first (#88), the title when either row has none. */
function sameSong(a: HistoryEntry, b: HistoryEntry): boolean {
  if (a.songID && b.songID) return a.songID === b.songID;
  return a.songTitle === b.songTitle;
}

/** Stored optional fields: null and absent both mean "not recorded". */
function sameOptional<T>(a: T | null | undefined, b: T | null | undefined): boolean {
  return (a ?? null) === (b ?? null);
}

function sameOptions(
  a: ChartRendition['options'],
  b: ChartRendition['options'],
): boolean {
  const aKeys = Object.keys(a ?? {});
  const bKeys = Object.keys(b ?? {});
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((k) => b !== undefined && Object.prototype.hasOwnProperty.call(b, k) && b[k] === a?.[k]);
}

/** The log holds both key spellings in one field (API `ef` and chart `Eb`,
 *  docs/key-form-canonicalization.md), so keys compare in API form. */
function sameKey(a: string, b: string): boolean {
  return a === b || normalizeKeyToApi(a) === normalizeKeyToApi(b);
}

/** Every rendition field the entry stores. `chartRendition.title` is left
 *  out: it is the title at view time, and song identity is sameSong's job. */
function sameRendition(a: HistoryEntry, b: HistoryEntry): boolean {
  const ra = a.chartRendition;
  const rb = b.chartRendition;
  return (
    a.instrumentId === b.instrumentId &&
    sameKey(a.concertKey, b.concertKey) &&
    a.octaveOffset === b.octaveOffset &&
    sameOptional(a.lyricsLanguage, b.lyricsLanguage) &&
    sameOptional(a.tempoBpm, b.tempoBpm) &&
    sameOptional(a.timeSignature, b.timeSignature) &&
    sameKey(ra.concertKey, rb.concertKey) &&
    ra.octaveOffset === rb.octaveOffset &&
    sameOptional(ra.tempoBpm, rb.tempoBpm) &&
    sameOptional(ra.timeSignature, rb.timeSignature) &&
    sameOptional(ra.lyricsLanguage, rb.lyricsLanguage) &&
    sameOptions(ra.options, rb.options)
  );
}

/** Group a most-recent-first log into display rows. Pure; the input is not
 *  touched. Each row keeps the newest entry of its run. */
export function collapseConsecutiveHistory(history: readonly HistoryEntry[]): CollapsedHistoryRow[] {
  const rows: CollapsedHistoryRow[] = [];
  let previous: HistoryEntry | undefined;
  for (const entry of history) {
    // Compared with the entry just before it in the log, not the run's head.
    const last = rows[rows.length - 1];
    if (last && previous && sameSong(previous, entry) && sameRendition(previous, entry)) {
      last.count += 1;
    } else {
      rows.push({ entry, count: 1 });
    }
    previous = entry;
  }
  return rows;
}

/** Count badge copy: nothing for a single view, "×N" for a collapsed run. */
export function collapsedCountLabel(count: number): string | null {
  return count > 1 ? `×${count}` : null;
}

/** What a screen reader says for the badge: "×2" would be read as
 *  "multiplication sign 2". */
export function collapsedCountDescription(count: number): string {
  return `opened ${count} times`;
}
