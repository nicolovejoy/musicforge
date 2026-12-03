/**
 * #1019 Phase 3: narrow Home's Browse section. The stored fold (once unfolded it
 * stays unfolded on this device) and how it composes with typing and with Phase
 * 4's "open for this visit".
 *
 * expanded = storedOpen || openForVisit
 * launcherHidden = the live query, trimmed, is non-empty
 * barShown = !launcherHidden
 * listShown = expanded || (the live query AND the deferred query, trimmed, are both non-empty)
 *
 * The list needs the deferred query so the first keystroke never mounts the
 * whole catalog; the launcher keys on the live query so it steps aside at once.
 * Clearing is the same in reverse: the live query is empty a render or more before
 * the deferred one, and in that gap a folded section stays folded (the rows may lag,
 * the layout does not). Typing never writes the stored state.
 */

/** Narrow Home's Browse section (#1019): once unfolded it stays unfolded on this device. */
export const HOME_CATALOG_OPEN_STORAGE_KEY = 'musicforge-home-catalog-open';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

// Evaluated inside the callers' try: Safari with blocked site data throws on the
// `localStorage` access itself.
const defaultStorage = (): StorageLike => window.localStorage;

/** True only for a stored 'open'. Missing, unknown, or a storage (or its getter) that throws: false (folded). */
export function readHomeCatalogOpen(getStorage: () => StorageLike = defaultStorage): boolean {
  try {
    return getStorage().getItem(HOME_CATALOG_OPEN_STORAGE_KEY) === 'open';
  } catch {
    return false;
  }
}

/** Writes 'open' or 'folded'. Never throws (private mode, quota, no window). */
export function writeHomeCatalogOpen(open: boolean, getStorage: () => StorageLike = defaultStorage): void {
  try {
    getStorage().setItem(HOME_CATALOG_OPEN_STORAGE_KEY, open ? 'open' : 'folded');
  } catch {
    // Storage is a convenience: the bar still toggles for this visit.
  }
}

export interface HomeCatalogLayout {
  /** Recents, setlists, bands, the empty line and the footer step aside: something is typed. */
  launcherHidden: boolean;
  /** The "Browse all N songs A–Z" bar shows: nothing is typed. */
  barShown: boolean;
  /** The section's body mounts (the filter, sort, list and rail); folded, the bar is all there is. */
  listShown: boolean;
  /** The bar's aria-expanded: unfolded by the stored choice or for this visit. */
  expanded: boolean;
}

/** `query` is the box's live text; `shownQuery` the deferred query the list is filtered by. Both trimmed. */
export function homeCatalogLayout(input: {
  storedOpen: boolean;
  openForVisit: boolean;
  query: string;
  shownQuery: string;
}): HomeCatalogLayout {
  const expanded = input.storedOpen || input.openForVisit;
  const launcherHidden = input.query.trim() !== '';
  return {
    launcherHidden,
    barShown: !launcherHidden,
    listShown: expanded || (launcherHidden && input.shownQuery.trim() !== ''),
    expanded,
  };
}

/**
 * What narrow Home draws while something is typed (`HomePage` passes `resultsOnly` to `CatalogSection`'s
 * 'section' layout when `launcherHidden` and the width is under 1024 px): the list straight under the
 * box, nothing else ahead of the first row. No Sort, rail or pinned block; the New setlist
 * offer follows the list. The Show (All / Public domain) row stays only when it narrows the list, so a
 * filtered search is never silent.
 */
export function resultsOnlyControls(input: { publicDomainAvailable: boolean; publicDomainOnly: boolean }): {
  showFilter: boolean;
} {
  return { showFilter: input.publicDomainAvailable && input.publicDomainOnly };
}

/**
 * Whether a chart opened from Home's search (Enter, or a tap on a row of the typed list) clears the query.
 * Under 1024 px it does: a kept query hides recents, setlists, bands and the footer on the way back, so
 * every next song would cost a tap on the X; the recents tile then holds the song. At 1024 px and up the
 * left pane stays on screen beside the list, so the query is kept (Phase 2). `HomePage` is the one caller,
 * for both opens, fed the width.
 */
export function clearsQueryAfterOpen(input: { wide: boolean }): boolean {
  return !input.wide;
}

/** How long the reveal keeps the section under the nav while the launcher above it finishes loading. */
export const CATALOG_REVEAL_SETTLE_MS = 3000;

/**
 * Narrow Home arrived by the catalog's address (#1019 Phase 4): scroll the Browse section under the nav on
 * mount. Not on wide (the pane is always in view), not while something is typed (the list is under the box).
 */
export function revealCatalogOnMount(input: { wide: boolean; openForVisit: boolean; query: string }): boolean {
  return !input.wide && input.openForVisit && input.query.trim() === '';
}
