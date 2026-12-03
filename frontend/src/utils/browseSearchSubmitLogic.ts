// Home's search box (#1019): Enter opens the first row the typed text shows. (#404's "open the sole match"
// belonged to the Browse page and retired with it, Phase 4.)

import type { SongSummary } from '@/types/catalog';
import { groupSongs, type SongGroup } from '@/utils/songVersionsLogic';

/** Home's Enter: the preferred version of the first song drawn. Null when the query is empty or spaces, or nothing is shown.
 *  SongList draws one card per `groupSongs` group and opens `pick(group)` on a tap, so Enter opens what a tap on
 *  the first card would. `pick` is `usePreferredVersion(instrument).pick`, the one ranking rule. */
export function firstShownSong(
  visibleSongs: SongSummary[],
  query: string,
  pick: (group: SongGroup) => SongSummary,
): SongSummary | null {
  if (!query.trim()) return null;
  const first = groupSongs(visibleSongs)[0];
  return first ? pick(first) : null;
}
