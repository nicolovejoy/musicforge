// A song was viewed: build the History entry and the `song_open` beacon
// payload for it. Pure — shared by the browse viewer (useSongViewer's
// ADD_HISTORY_ENTRY effect) and the Groove Sync follower (#367), so the two
// paths can never disagree about what a "view" records.
//
// History is a sequential log: no dedupe here (see CLAUDE.md,
// feedback_history_is_a_log). Callers decide *when* a view happened; this
// module decides *what* it looks like.

import type { ChartRendition } from '@/types/chartRendition';
import type { HistoryEntry } from '@/types/history';
import { isBarstockSong, type SongSummary } from '@/types/catalog';
import { resolveCatalogEntry } from '@/utils/catalogResolve';

/** The fields a view carries — the same set the reducer's
 *  ADD_HISTORY_ENTRY effect has always carried. */
export interface SongView {
  songTitle: string;
  /** The viewed chart's own song id, when the caller knows it. Two versions
   *  of one song share a title, so this resolves first; the title is the
   *  fallback (absent or stale id). */
  songID?: string | null;
  concertKey: string;
  octaveOffset: number;
  tempoBpm?: number | null;
  timeSignature?: string | null;
  chartRendition: ChartRendition;
}

export type SongViewHistoryEntry = Omit<HistoryEntry, 'id' | 'timestamp'>;

/** `song_open` beacon fields (usageBeacon's string-only contract). */
export type SongOpenBeacon = {
  songTitle: string;
  concertKey: string;
  instrumentId: string;
  format?: 'barstock' | 'pdf';
};

export interface SongViewRecord {
  entry: SongViewHistoryEntry;
  beacon: SongOpenBeacon;
}

/** A view expressed from a rendition alone (the follower starts from the
 *  leader's SharedSong decoded to a ChartRendition). */
export function songViewFromRendition(rendition: ChartRendition): SongView {
  return {
    songTitle: rendition.title,
    concertKey: rendition.concertKey,
    octaveOffset: rendition.octaveOffset,
    tempoBpm: rendition.tempoBpm ?? null,
    timeSignature: rendition.timeSignature ?? null,
    chartRendition: rendition,
  };
}

/**
 * Build the history entry + beacon for one view. The catalog is consulted
 * for the stable songID (#88 — the row survives a later catalog rename),
 * the view's own songID first and its title as the fallback,
 * and for the beacon's `format`; an un-stamped song (compositions, customs)
 * yields `songID: null` and no `format`, resolving by title later.
 */
export function buildSongViewRecord(
  view: SongView,
  instrumentId: string,
  catalog: readonly SongSummary[],
): SongViewRecord {
  const resolved = resolveCatalogEntry(catalog, { songTitle: view.songTitle, songID: view.songID ?? undefined });
  const entry: SongViewHistoryEntry = {
    songTitle: view.songTitle,
    songID: resolved?.song_id ?? null,
    concertKey: view.concertKey,
    instrumentId,
    octaveOffset: view.octaveOffset,
    tempoBpm: view.tempoBpm,
    timeSignature: view.timeSignature,
    chartRendition: view.chartRendition,
  };
  const beacon: SongOpenBeacon = {
    songTitle: view.songTitle,
    concertKey: view.concertKey,
    instrumentId,
    ...(resolved ? { format: isBarstockSong(resolved) ? 'barstock' : 'pdf' } : {}),
  };
  return { entry, beacon };
}
