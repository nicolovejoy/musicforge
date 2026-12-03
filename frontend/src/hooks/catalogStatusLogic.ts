/**
 * How healthy is the catalog we are showing? (#291)
 *
 * The backend outage of 2026-08-09 did not blank the app because the fallback
 * was missing — `useCatalog` has fetched-then-fall-back-to-cache since `cf8d864`
 * — it blanked because NOTHING SAID SO. Two distinct failures wore the same
 * face:
 *
 *   cached       the fetch failed and a previous session's snapshot answered.
 *                Everything works; some of it may be out of date. Non-fatal,
 *                and the user has to be told, or "why is my new song missing"
 *                becomes an unanswerable question.
 *   unavailable  the fetch failed and there was no snapshot to fall back to —
 *                `putCachedCatalog` only ever writes after a SUCCESSFUL fetch,
 *                so any browser whose first load of the day hit the dead
 *                backend has nothing. This is the state that used to render as
 *                an eternal spinner, because `useSongBrowser` reports
 *                `isLoading: catalog.length === 0` and an empty catalog is
 *                indistinguishable from a catalog still in flight.
 *
 * Everything here is a pure function of the last fetch outcome. Deliberately no
 * polling and no health probe: the catalog fetch is itself the liveness signal,
 * it already runs at mount and on every `publishedSongs` change, and a second
 * source of truth about "is the backend up" is a second thing to drift.
 */

export type CatalogStatus =
  /** No fetch has settled yet. */
  | 'loading'
  /** The last fetch succeeded — this is fresh data. */
  | 'live'
  /** The last fetch failed and a cached snapshot answered instead. */
  | 'cached'
  /** The last fetch failed and there was no snapshot. */
  | 'unavailable';

export type CatalogFetchOutcome =
  | { ok: true }
  | { ok: false; cached: boolean };

/** The status a settled fetch leaves behind. */
export function nextCatalogStatus(outcome: CatalogFetchOutcome): CatalogStatus {
  if (outcome.ok) return 'live';
  return outcome.cached ? 'cached' : 'unavailable';
}

/** Serving a snapshot because the server could not be reached. */
export function isServingCachedCatalog(status: CatalogStatus): boolean {
  return status === 'cached';
}

// MARK: - What the user is told

export type OutageTone =
  /** Works, but may be stale. */
  | 'degraded'
  /** Does not work: nothing to show. */
  | 'offline';

export interface OutageNotice {
  tone: OutageTone;
  message: string;
}

/**
 * The banner copy for a status, or null when there is nothing to say.
 *
 * Copy lives here rather than in the component so it is pinned by a test: the
 * whole point of #291 is that the message exists and is accurate, and "showing
 * cached data" claimed by a session that has no cache would be worse than
 * silence.
 */
export function catalogOutageNotice(status: CatalogStatus): OutageNotice | null {
  switch (status) {
    case 'cached':
      return {
        tone: 'degraded',
        message: "Can't reach the server — showing songs saved on this device. Some may be out of date.",
      };
    case 'unavailable':
      return {
        tone: 'offline',
        message: "Can't reach the server, and this device has no saved copy of the catalog yet.",
      };
    case 'loading':
    case 'live':
      return null;
  }
}

// MARK: - What Browse renders

export type BrowseCatalogState =
  /** Draw the song list (even if it is empty — that is a real answer). */
  | 'ready'
  /** A fetch is still in flight and we have nothing yet. */
  | 'loading'
  /** The fetch failed and left us with nothing. Explain it; offer a retry. */
  | 'unavailable';

/**
 * Browse's three states, from the catalog's health and how many songs we hold.
 *
 * Songs in hand always win: a cached snapshot is a perfectly good list to
 * browse, and the banner is what says it might be stale. Only an EMPTY catalog
 * has to distinguish "still coming" from "not coming", which is exactly the
 * distinction the pre-#291 code could not make.
 */
export function browseCatalogState(status: CatalogStatus, catalogSize: number): BrowseCatalogState {
  if (catalogSize > 0) return 'ready';
  // A successful fetch that returned nothing is an answer, not a wait. Rendering
  // an empty list beats spinning forever on a catalog that is genuinely empty.
  if (status === 'live') return 'ready';
  if (status === 'loading') return 'loading';
  return 'unavailable';
}
