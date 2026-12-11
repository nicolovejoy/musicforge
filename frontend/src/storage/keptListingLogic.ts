// The last good Google Drive listing, kept on the device so the Library can
// show charts offline. Pure logic: the records the store writes, how a record
// read back is validated, when the kept listing stands in for Drive's, and
// when it is cleared. No Firebase or storage imports.
import type { StoredChart, StoredCollection } from './driveTypes';
import type { ConnectionStatus } from './driveConnectionLogic';

export interface KeptChartsRecord {
  key: 'charts';
  uid: string;
  listedAt: number;
  charts: StoredChart[];
}

export interface KeptCollectionsRecord {
  key: 'collections';
  uid: string;
  listedAt: number;
  collections: StoredCollection[];
}

export function keptChartsRecord(uid: string, charts: readonly StoredChart[], now: number): KeptChartsRecord {
  return { key: 'charts', uid, listedAt: now, charts: [...charts] };
}

export function keptCollectionsRecord(
  uid: string,
  collections: readonly StoredCollection[],
  now: number,
): KeptCollectionsRecord {
  return { key: 'collections', uid, listedAt: now, collections: [...collections] };
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function isChart(v: unknown): v is StoredChart {
  return isObject(v) && typeof v.id === 'string' && typeof v.title === 'string' && typeof v.format === 'string';
}

function isCollection(v: unknown): v is StoredCollection {
  return (
    isObject(v) &&
    typeof v.id === 'string' &&
    typeof v.title === 'string' &&
    typeof v.contentsId === 'string' &&
    Array.isArray(v.entries)
  );
}

// One bad element makes the whole record absent: a half listing would show a
// setlist line as "Not in your library" wrongly.
export function parseKeptCharts(raw: unknown, uid: string): StoredChart[] | null {
  if (!isObject(raw) || raw.key !== 'charts' || raw.uid !== uid) return null;
  if (!Array.isArray(raw.charts) || !raw.charts.every(isChart)) return null;
  return raw.charts;
}

export function parseKeptCollections(raw: unknown, uid: string): StoredCollection[] | null {
  if (!isObject(raw) || raw.key !== 'collections' || raw.uid !== uid) return null;
  if (!Array.isArray(raw.collections) || !raw.collections.every(isCollection)) return null;
  return raw.collections;
}

export type DriveListingSource = 'drive' | 'kept' | 'none';

export function driveListingSource(input: {
  status: ConnectionStatus;
  listedThisSession: boolean;
  listFailed: boolean;
  hasKept: boolean;
}): DriveListingSource {
  if (input.listedThisSession) return 'drive';
  if (!input.hasKept) return 'none';
  if (input.status === 'error') return 'kept';
  if (input.status === 'connected' && input.listFailed) return 'kept';
  return 'none';
}

// Clear only on a positive signal: the server said there is no grant, or Drive
// is not set up. A null or undefined `remembered` is the boot or sign-out blip.
export function shouldClearKeptListing(status: ConnectionStatus, remembered: boolean | null | undefined): boolean {
  if (status === 'unconfigured') return true;
  return status === 'disconnected' && remembered === false;
}
