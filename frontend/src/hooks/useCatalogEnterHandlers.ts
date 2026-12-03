import { useCallback } from 'react';
import type { SongSummary } from '@/types/catalog';
import type { OpenSource } from '@/hooks/songViewerReducer';
import { firstShownSong } from '@/utils/browseSearchSubmitLogic';
import type { SongGroup } from '@/utils/songVersionsLogic';

interface Args {
  /** `useSongBrowser().rowsForTypedQuery`: the rows the live (typed) query shows. */
  rowsForTypedQuery: () => SongSummary[];
  /** `useSongBrowser().searchQuery`: the live query. */
  searchQuery: string;
  /** `useSongViewer().openBrowseSong`. */
  openBrowseSong: (song: SongSummary, explicitKey?: string, sourceOverride?: OpenSource) => Promise<boolean>;
  /** Where closing a chart opened from Home lands. */
  homeReturn: OpenSource;
  /** `usePreferredVersion(instrument).pick`: the version a tap on a song opens (chart import Phase 3). */
  pickVersion: (group: SongGroup) => SongSummary;
}

/**
 * Enter on Home's search box (#1019), in one place so the rule is testable: it reads the rows of the query
 * as typed (`rowsForTypedQuery()`), never the list shown (`allSongs`), which follows a deferred query and
 * can lag a keystroke. Enter then never opens a row from before the last keystroke.
 *
 * - `handleHomeEnter`: opens the preferred version (`pickVersion`) of the first song the list draws, through
 *   `openBrowseSong` like a card's own tap (preferred key resolved there too, plus the loading-overlay dispatches and re-entry guard), closing
 *   back to Home. It returns `false` when nothing matches, else the open's own promise (true when a chart
 *   opened), so Home's box lets go of focus only when something is opening and clears the typed text only when
 *   a chart did, the same timing as a row tap. (#404's sole-match rule belonged to the Browse page and retired with it.)
 */
export function useCatalogEnterHandlers({ rowsForTypedQuery, searchQuery, openBrowseSong, homeReturn, pickVersion }: Args) {
  const handleHomeEnter = useCallback((): false | Promise<boolean> => {
    const song = firstShownSong(rowsForTypedQuery(), searchQuery, pickVersion);
    if (!song) return false;
    return openBrowseSong(song, undefined, homeReturn);
  }, [rowsForTypedQuery, searchQuery, openBrowseSong, homeReturn, pickVersion]);

  return { handleHomeEnter };
}
