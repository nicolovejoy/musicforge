import type { SongSummary } from '@/types/catalog';
import type { UserProfile } from '@/types/userProfile';
import { resolveCatalogEntry } from '@/utils/catalogResolve';

/**
 * #447: Settings → Account's reset in chart terms. The sweep deletes eight
 * profile fields (perSongPrefs.resetEverything); seven of them are song-keyed
 * maps web decodes, and this builds one row per chart they touch so the user
 * can see the blast radius before confirming. `preferredOctaveOffsets` is
 * written by the retired iOS app and read-only (#462) — decoded via
 * perSongPrefsLogic.ts's `decodeOctaveOffsetsMap` and counted here like any
 * other swept aspect. `barstockDefaults` is global, not per chart, and is
 * named in the confirm text instead.
 */
export const RESET_CHARTS_LABEL = 'Reset all charts to default keys, octaves and settings';

export type ChartAspect = 'key' | 'octave' | 'lyrics language' | 'metronome' | 'BarStock layout' | 'chord numerals' | 'default version';

export interface AffectedChart {
  id: string;
  title: string;
  aspects: ChartAspect[];
}

type SweptProfile = Pick<
  UserProfile,
  | 'preferredKeys' | 'preferredOctaveOffsets' | 'preferredLyricsLanguages'
  | 'metronomeSettings' | 'barstockSongPrefs' | 'barstockChordNames' | 'barstockDefaults' | 'preferredVersions'
>;

// Aspect order is the order rows list them in.
const SWEPT_MAPS: ReadonlyArray<[keyof SweptProfile, ChartAspect]> = [
  ['preferredKeys', 'key'],
  ['preferredOctaveOffsets', 'octave'],
  ['preferredLyricsLanguages', 'lyrics language'],
  ['metronomeSettings', 'metronome'],
  ['barstockSongPrefs', 'BarStock layout'],
  ['barstockChordNames', 'chord numerals'],
  ['preferredVersions', 'default version'],
];

export function affectedCharts(
  profile: SweptProfile | null | undefined,
  catalog: readonly SongSummary[],
): AffectedChart[] {
  if (!profile) return [];
  const rows = new Map<string, AffectedChart>();
  for (const [field, aspect] of SWEPT_MAPS) {
    const map = profile[field];
    if (!map || typeof map !== 'object') continue;
    for (const [storedKey, storedValue] of Object.entries(map)) {
      // A stored key is a songID or a title (#223 dual-write); resolve either.
      // The pins are the exception: keyed by a song's group key, valued by the
      // pinned song id, so the row is found by the value.
      const song = field === 'preferredVersions'
        ? resolveCatalogEntry(catalog, { songTitle: '', songID: String(storedValue) })
        : resolveCatalogEntry(catalog, { songTitle: storedKey, songID: storedKey });
      const id = song?.song_id || song?.title || storedKey;
      const row = rows.get(id) ?? { id, title: song?.title ?? storedKey, aspects: [] };
      if (!row.aspects.includes(aspect)) row.aspects.push(aspect);
      rows.set(id, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.title.localeCompare(b.title));
}

export function resetChartsConfirmText(count: number, hasBarstockDefaults: boolean): string {
  const head = count === 0
    ? 'No charts have saved changes.'
    : count === 1
      ? 'Reset 1 chart to its default key, octave and settings?'
      : `Reset ${count} charts to their default keys, octaves and settings?`;
  const barstock = hasBarstockDefaults ? ' This also clears your BarStock defaults.' : '';
  return `${head}${barstock} Setlists are not affected.`;
}

/**
 * The number shown beside the reset button. affectedCharts counts only
 * per-song entries -- BarStock defaults are global, not tied to any one
 * chart, so they're deliberately absent from that list. This count feeds
 * resetChartsDisabled below: the button is disabled at badgeCount 0, or
 * while the catalog isn't ready to be trusted (#462). A literal "0" beside
 * an otherwise-enabled button would read as a bug, so the BADGE -- not the
 * per-chart list -- adds 1 when BarStock defaults are set.
 */
export function resetChartsBadgeCount(chartCount: number, hasBarstockDefaults: boolean): number {
  return chartCount + (hasBarstockDefaults ? 1 : 0);
}

/** #462: disabled while the catalog/lookup can't be trusted to resolve
 * titles or collapse the #223 dual-write (`catalogReady`), or once it can
 * but the sweep is a genuine no-op (`badgeCount` already folds in BarStock
 * defaults). */
export function resetChartsDisabled(catalogReady: boolean, badgeCount: number): boolean {
  return !catalogReady || badgeCount === 0;
}
