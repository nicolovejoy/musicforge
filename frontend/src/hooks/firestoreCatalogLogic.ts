/**
 * The catalog read from Firestore: what the status is, when a snapshot is
 * applied, and when the Cache API copy is read and written. Pure functions and
 * a reducer; no Firebase, no React. The subscriber and the hook (Task 7) feed
 * these with signals and render what they return.
 *
 * Status, in words. "Settled" means the listener errored, the device is offline,
 * or CACHE_GRACE_MS has passed since the subscription opened. "Holds rows" means
 * the last snapshot came from the server or carries rows.
 *
 *   - A server snapshot is 'live' (a real empty answer included); after a
 *     listener error it is 'cached', since nothing is listening any more.
 *   - Rows from the device's Firestore cache are 'loading' until settled and
 *     'cached' after. They show at once (Browse shows any rows) but are not
 *     'live': the `shelfReady` gates (setlist missing-chart marks, the library
 *     offer, the follower's shelf) wait for the server, as they wait today for
 *     the route. 'live' on a stale cache would mark a just-published chart as
 *     missing for a moment.
 *   - No rows yet: 'loading' until settled. Then the Cache API copy decides:
 *     found is 'cached'; missing is 'unavailable', except while online with no
 *     snapshot and no error, which is a first download still running (the SDK
 *     raises nothing until the server answers or it decides it is offline, and
 *     then it delivers an empty cache snapshot), so 'loading'. Settled with the
 *     copy not read yet is 'loading', and `needsFallbackCopy` says to read it.
 *
 * The copy is read once settled, when nothing is held (its rows and providers
 * are shown), or when rows are held but the meta doc's providers are not (only
 * its providers are used). The second case is a device whose Firestore cache
 * holds publishedSongs but has never read catalogMeta/current, launched
 * offline: without the copy's providers every saved-offline PDF would miss.
 * The providers shown are the meta doc's when known, else the copy's; a later
 * meta snapshot wins. Reading the copy never changes the status.
 *
 * The copy is never written without the meta doc's providers (spec 2.2 item 5):
 * rows stored with no Include version would make an offline device build every
 * PDF signature with an empty version and find none of its saved charts. The
 * copy's own providers never count as known for writing.
 */

import type { CatalogStatus } from './catalogStatusLogic';
import type { SongSummary } from '@/types/catalog';
import type { ChartProviders } from '@/components/setlistPrefetch';
import type { CachedCatalog } from '@/services/catalogCache';

/** How long a subscription waits for the server before it reads the copy. */
export const CACHE_GRACE_MS = 5000;
/** Trailing debounce for data changes after the first server answer. */
export const LATER_SNAPSHOT_DEBOUNCE_MS = 2000;

export type SnapshotSource = 'none' | 'cache' | 'server';
export type CopyRead = 'unread' | 'found' | 'missing';

export interface FirestoreCatalogSignals {
  /** The last rows snapshot applied in this subscription. */
  latest: SnapshotSource;
  /** Rows it holds. */
  latestRows: number;
  /** The rows listener ended with an error. */
  error: boolean;
  /** navigator.onLine. */
  online: boolean;
  /** CACHE_GRACE_MS since this subscription opened. */
  graceElapsed: boolean;
  /** The Cache API copy, read only when needsFallbackCopy says so. */
  copy: CopyRead;
  /** The meta doc's providers are in hand. The status ignores it; only the copy read uses it. */
  providersKnown: boolean;
}

export function firestoreCatalogStatus(s: FirestoreCatalogSignals): CatalogStatus {
  const settled = s.error || !s.online || s.graceElapsed;
  if (s.latest === 'server') return s.error ? 'cached' : 'live';
  if (s.latestRows > 0) return settled ? 'cached' : 'loading';
  if (!settled) return 'loading';
  if (s.copy === 'found') return 'cached';
  if (s.copy === 'missing') {
    // Online, no snapshot yet, no error: a first download still in progress.
    // The SDK raises nothing until the server answers or it decides it is
    // offline, and then it delivers an empty cache snapshot (rows 5 and 12).
    if (s.latest === 'none' && s.online && !s.error) return 'loading';
    return 'unavailable';
  }
  return 'loading'; // settled, nothing held, the copy not read yet
}

/**
 * Settled with the copy unread: read it when nothing is held (for its rows and
 * providers), or when rows are held but the meta providers are unknown (for its
 * providers only).
 */
export function needsFallbackCopy(s: FirestoreCatalogSignals): boolean {
  const settled = s.error || !s.online || s.graceElapsed;
  if (!settled || s.copy !== 'unread') return false;
  const holdsRows = s.latest === 'server' || s.latestRows > 0;
  return !holdsRows || !s.providersKnown;
}

/**
 * What the catalog shows: the snapshot's rows when it holds any (or the server
 * said the catalog is empty); else the Cache API copy; else the (empty) rows.
 * Under either, the copy's providers stand in only while the meta doc's are unknown.
 */
export function shownCatalog(input: {
  latest: SnapshotSource;
  rows: SongSummary[];
  copy: CachedCatalog | null;
  metaProviders: ChartProviders | undefined;
}): { songs: SongSummary[]; providers: ChartProviders | undefined } {
  const { latest, rows, copy, metaProviders } = input;
  if (latest === 'server' || rows.length > 0) return { songs: rows, providers: metaProviders ?? copy?.providers };
  if (copy !== null) return { songs: copy.songs, providers: metaProviders ?? copy.providers };
  return { songs: rows, providers: metaProviders };
}

export type IncomingRows = { fromCache: boolean; rows: SongSummary[] | null }; // rows null: metadata only

/**
 * The first snapshot, the first server snapshot and any metadata-only snapshot
 * apply at once; later data changes wait for the trailing debounce.
 */
export function snapshotApplyTiming(applied: SnapshotSource, incoming: IncomingRows): 'now' | 'debounce' {
  if (applied === 'none') return 'now';
  if (!incoming.fromCache && applied !== 'server') return 'now';
  if (incoming.rows === null) return 'now';
  return 'debounce';
}

/** A metadata-only snapshot applied now must not drop a data change still waiting in the debounce. */
export function rowsToApply(incoming: IncomingRows, pending: IncomingRows | null): SongSummary[] | null {
  return incoming.rows ?? pending?.rows ?? null;
}

/** The copy is written only from a server snapshot, with no error, and with the meta doc's providers in hand. */
export function shouldWriteCopy(s: {
  latest: SnapshotSource;
  error: boolean;
  providers: ChartProviders | undefined;
}): boolean {
  return s.latest === 'server' && !s.error && s.providers !== undefined;
}

export interface FirestoreSourceState {
  /** The subscription this state belongs to. */
  key: string;
  latest: SnapshotSource;
  rows: SongSummary[];
  error: boolean;
  graceElapsed: boolean;
  copyRead: CopyRead;
  copy: CachedCatalog | null;
  metaProviders: ChartProviders | undefined;
}

export type FirestoreSourceAction =
  | { type: 'rows'; key: string; fromCache: boolean; rows: SongSummary[] | null }
  | { type: 'rowsError'; key: string }
  | { type: 'grace'; key: string }
  | { type: 'copyRead'; key: string; copy: CachedCatalog | null }
  | { type: 'metaProviders'; key: string; providers: ChartProviders };

const NO_ROWS: SongSummary[] = Object.freeze([]) as unknown as SongSummary[];

export function initialFirestoreSourceState(key: string): FirestoreSourceState {
  return {
    key,
    latest: 'none',
    rows: NO_ROWS,
    error: false,
    graceElapsed: false,
    copyRead: 'unread',
    copy: null,
    metaProviders: undefined,
  };
}

export function firestoreSourceReducer(
  state: FirestoreSourceState,
  action: FirestoreSourceAction,
): FirestoreSourceState {
  const s = state.key === action.key ? state : initialFirestoreSourceState(action.key);
  switch (action.type) {
    case 'rows':
      return { ...s, latest: action.fromCache ? 'cache' : 'server', rows: action.rows ?? s.rows };
    case 'rowsError':
      return { ...s, error: true };
    case 'grace':
      return { ...s, graceElapsed: true };
    case 'copyRead':
      return { ...s, copy: action.copy, copyRead: action.copy === null ? 'missing' : 'found' };
    case 'metaProviders':
      // Each meta snapshot builds a new object; a new identity would re-render
      // SetlistDetail and rewrite the Cache API copy for no change.
      if (JSON.stringify(action.providers) === JSON.stringify(s.metaProviders)) return s;
      return { ...s, metaProviders: action.providers };
  }
}

/** What a render reads: the state when it belongs to `key`, else the initial state for `key`. */
export function stateFor(state: FirestoreSourceState, key: string): FirestoreSourceState {
  return state.key === key ? state : initialFirestoreSourceState(key);
}
