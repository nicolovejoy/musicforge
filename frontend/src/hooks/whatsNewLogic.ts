// Pure logic extracted from useWhatsNew.ts for testability

import type { SongSummary } from '@/types/catalog';
import { capabilitiesOf, holdingKindOfView } from '@/types/songFormat';
import type { LibraryPassResult } from '@/utils/deviceLibraryLogic';

export interface CatalogChanges {
  newSongs: SongSummary[];
  updatedSongs: SongSummary[];
}

/** Build a state snapshot mapping song title → core_modified */
export function buildState(catalog: SongSummary[]): Record<string, string> {
  const state: Record<string, string> = {};
  for (const song of catalog) {
    // A Drive chart has no core_modified (''); if its title collides with a
    // real catalog song, stamping state[title] = '' here would make that
    // song's own next diff look perpetually "updated" (any non-empty
    // core_modified compares greater than ''). See countsForWhatsNew below.
    if (!countsForWhatsNew(song)) continue;
    state[song.title] = song.core_modified || '';
  }
  return state;
}

/** Whether a chart can be "new" or "updated" in What's New. A chart the
 *  signed-in user holds in their own storage never is: it entered the merged
 *  catalog because the user just uploaded or saved it, not because the
 *  hosted catalog changed. Without this, uploading a chart pops the "Updated
 *  Charts" modal announcing the user's own upload back to them and inflates
 *  the About-row badge count. The answer is a store-level column of the
 *  holding capability table (types/songFormat.ts). */
function countsForWhatsNew(song: SongSummary): boolean {
  return capabilitiesOf(holdingKindOfView({ songID: song.song_id })).whatsNew;
}

/** Diff catalog against known state to find new and updated songs */
export function computeChanges(catalog: SongSummary[], knownState: Record<string, string>): CatalogChanges {
  const newSongs: SongSummary[] = [];
  const updatedSongs: SongSummary[] = [];

  for (const song of catalog) {
    if (!countsForWhatsNew(song)) continue;
    if (!(song.title in knownState)) {
      newSongs.push(song);
    } else if (song.core_modified && song.core_modified > knownState[song.title]) {
      updatedSongs.push(song);
    }
  }

  // Sort by core_modified descending (most recent first)
  const byDate = (a: SongSummary, b: SongSummary) =>
    (b.core_modified || '').localeCompare(a.core_modified || '');
  newSongs.sort(byDate);
  updatedSongs.sort(byDate);

  return { newSongs, updatedSongs };
}

/** How the "Updated Charts" modal came to be open: by itself on load, or from a tap. */
export type WhatsNewOpen = false | 'auto' | 'manual';

/**
 * Whether the modal opens by itself. It waits for the shelf to settle (the
 * API catalog loaded, Drive listed or known unable to list, and the render
 * switch's value in): before
 * that, a user on the render switch still shows hosted rows their Drive
 * copies are about to replace, so every one of them reads as new and the
 * list empties a second later. Once per app load, and never on SongForge
 * (the user just published). Never for someone on the device library: their
 * charts update in the background and a badge names what changed (see
 * shouldShowLibraryBadge), so nothing opens over what they are doing. That
 * holds for the rest of the page load once the device library has been on
 * (`onDeviceLibraryThisLoad`): pulling the remote off switch mid-session turns
 * `onDeviceLibrary` false, and the modal must not open by itself then, over
 * an open chart. It opens by itself again from the next page load.
 * Never over an open chart (Nico, 2026-11-16): while a viewer or the Groove
 * Sync follower view is up it waits, and opens once when the chart closes.
 */
export function shouldAutoOpenWhatsNew(i: {
  hasUpdates: boolean;
  shelfReady: boolean;
  alreadyShown: boolean;
  pathname: string;
  onDeviceLibrary: boolean;
  /** The device library has been on at any time since this page loaded. */
  onDeviceLibraryThisLoad: boolean;
  /** A viewer or the Groove Sync follower view is up. */
  chartOpen: boolean;
}): boolean {
  return (
    i.hasUpdates &&
    i.shelfReady &&
    !i.alreadyShown &&
    !i.chartOpen &&
    !i.pathname.startsWith('/songforge') &&
    !i.onDeviceLibrary &&
    !i.onDeviceLibraryThisLoad
  );
}

/**
 * Whether the device library's updates badge shows: a pass that fetched
 * charts (not the first fill, which is everything) that the badge has not yet
 * been shown or dismissed for, with something new or changed to name, and
 * nothing in the way: a chart is open (the badge never sits over sheet
 * music; it waits and shows when the chart closes) or Updated Charts is open.
 */
export function shouldShowLibraryBadge(i: {
  lastFetch: { seq: number; result: LibraryPassResult } | null;
  shownSeq: number;
  text: string | null;
  chartOpen: boolean;
  whatsNewOpen: boolean;
}): boolean {
  return (
    i.lastFetch !== null &&
    i.lastFetch.seq > i.shownSeq &&
    !i.lastFetch.result.firstFill &&
    i.text !== null &&
    !i.chartOpen &&
    !i.whatsNewOpen
  );
}

/**
 * Whether a modal that opened by itself closes again: its list emptied under
 * it (the shelf changed after it opened), and "All charts are up to date." is
 * not worth a dialog nobody asked for. One opened by a tap stays.
 */
export function shouldAutoCloseWhatsNew(open: WhatsNewOpen, hasUpdates: boolean): boolean {
  return open === 'auto' && !hasUpdates;
}
