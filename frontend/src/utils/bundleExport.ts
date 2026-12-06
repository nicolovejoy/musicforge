// Export a setlist as a bundle (bundle redesign, 2026-10-03;
// docs/superpowers/specs/2026-10-03-bundle-redesign.md). No React: the chart
// store and the exporter's publisher are injected.
//
// Each row is resolved against the exporter's shelf (the merged catalog) by
// the chart library resolver (chartHolding.ts). A setlist with no row playing
// a Drive chart and no row naming a chart nobody here holds exports the plain
// `.musicforge.json` it always has. Otherwise it exports a `.musicforge.zip`:
// each held chart's bytes under its canonical `publisher/song-id`, and the
// setlist as interchange v3 naming charts by id (held ones, and rows that name
// a chart nobody here holds).

import type { ChartStore } from '@/storage/chartStore';
import type { StoredChart } from '@/storage/driveTypes';
import type { Setlist, SetlistItem } from '@/types/setlist';
import type { SongMetronomeSettings } from '@/types/userProfile';
import { isCollectionEntry, type SongSummary } from '@/types/catalog';
import { buildBundleManifest } from './bundle';
import { isCanonicalChartId, mintChartId, unusedChartId } from './bundleManifest';
import { bundleFileName, packBundle } from './bundleZip';
import { sha256Hex } from './bundleHash';
import { setlistExportJson, setlistJsonFileName } from './setlistInterchange';
import { driveFileIdOf, driveSongId, isDriveSongId, pageRangeOfSongId, refFromRow, type RowPointer } from '@/types/chartRef';
import { capabilitiesOf, holdingKind } from '@/types/songFormat';
import { holdingOf, resolveChart } from './chartHolding';
import { DriveError } from '@/storage/driveTypes';
import { ReadTimedOutError, readWithin } from './readWithinHelpers';

export const NO_PUBLISHER_MESSAGE = 'Claim a publisher name in Settings before exporting charts.';
export const NO_DRIVE_MESSAGE = 'Connect Google Drive in Settings to export charts.';
/** What a failed export says when the failure carries no words of its own. */
export const EXPORT_FAILED_MESSAGE = 'Export failed';
/**
 * What a Drive read that broke at the network level says (#1035; ruled
 * 2026-11-22), in place of the browser's own text, which differs by browser
 * ("Failed to fetch", "Load failed", ...).
 */
export const EXPORT_CONNECTION_LOST_MESSAGE = 'Export failed: the connection to Google Drive was lost. Try again.';
/**
 * How long one chart's bytes may take to arrive before the export fails
 * (#1035): 5 minutes. Cancel is what frees a stuck export; this is only the
 * backstop for a read nobody cancels, and it is long on purpose, so a large
 * scanned PDF on a slow link still exports (ruled 2026-11-21; the first
 * figure, one minute, failed those). It counts the whole read, retries and
 * their waits included, not a stall.
 */
export const EXPORT_READ_TIMEOUT_MS = 300_000;

export interface SetlistBundleDeps {
  /** The user's Drive chart store; null when Drive is not connected. Needed only when the setlist has Drive items. */
  store: (Pick<ChartStore, 'listCharts' | 'getChartText' | 'getPdfBlob' | 'setChartIdentity'> & Partial<Pick<ChartStore, 'listCollections'>>) | null;
  /** The exporter's claimed publisher name; null until they claim one. */
  publisher: { slug: string; displayName?: string } | null;
  now?: () => string;
  /** What the setlist JSON has always carried: band name, per-song tempo, catalog defaults. */
  interchange?: {
    groupName?: string;
    metronomeSettings?: Record<string, SongMetronomeSettings>;
    catalog?: readonly SongSummary[];
  };
  /** Called after each held Drive chart's bytes are read (#1014): how many are read, of how many. */
  onProgress?: (done: number, total: number) => void;
  /**
   * Cancels the export (#1014). Checked before each chart is read, when its
   * bytes are back, and just before its chart id is written to Drive, so a
   * cancelled run starts no further read and no further write. A read under
   * way when the signal aborts is given up on at once (#1035), as is the
   * Drive listing before the first read; a write already under way completes.
   * An aborted run rejects with `ExportCancelledError`.
   */
  signal?: AbortSignal;
}

/** The person cancelled the export: not a failure, and nothing to report. */
export class ExportCancelledError extends Error {
  constructor() {
    super('Export cancelled');
    this.name = 'ExportCancelledError';
  }
}

export function isExportCancelled(error: unknown): error is ExportCancelledError {
  return error instanceof ExportCancelledError;
}

export type SetlistBundleOutput = { zip: Uint8Array; fileName: string } | { json: string; fileName: string };

async function chartBytes(store: NonNullable<SetlistBundleDeps['store']>, chart: StoredChart, signal: AbortSignal): Promise<Uint8Array> {
  if (chart.format === 'pdf-upload') return new Uint8Array(await (await store.getPdfBlob(chart.id, { signal })).arrayBuffer());
  return new TextEncoder().encode(await store.getChartText(chart.id, { signal }));
}

/**
 * The Drive file a row plays, if any. A row the shelf resolves to a Drive
 * holding whose bytes travel names that file, whatever the row's own fields
 * say (a legacy title-only row included). A row the shelf does not resolve but
 * whose songID is `drv:` still names that file: the shelf may be empty or
 * stale, and the store's own list decides whether it is held. A row naming
 * one song of a PDF with many songs, resolved or not, names no file: such
 * songs are left out of a bundle's charts.
 */
export function rowDriveFileId(row: RowPointer, shelf: readonly SongSummary[]): string | null {
  const res = resolveChart(refFromRow(row), shelf);
  if (res.held) {
    const { holding } = res;
    // One song of a PDF with many songs: its file holds every song of it, so
    // it does not travel as this row's chart.
    if (isCollectionEntry(holding.entry)) return null;
    return holding.store === 'drive' && capabilitiesOf(holdingKind(holding)).bundleBytes ? holding.fileId ?? null : null;
  }
  return pageRangeOfSongId(row.songID) === null ? driveFileIdOf(row.songID) : null;
}

/** A row naming a chart by canonical id that nothing on this shelf, and no Drive file, stands behind. */
function rowIsMissingChart(row: RowPointer, shelf: readonly SongSummary[]): boolean {
  if (!row.chartId) return false;
  return !resolveChart(refFromRow(row), shelf).held && rowDriveFileId(row, shelf) === null;
}

/** Export needs a publisher (and Drive) only when the setlist plays Drive charts. */
export function setlistHoldsDriveCharts(items: readonly SetlistItem[], shelf: readonly SongSummary[]): boolean {
  return items.some((i) => !i.isSetBreak && rowDriveFileId(i, shelf) !== null);
}

/**
 * Whether exporting these rows needs a publisher name (#1043): some row plays
 * a Drive chart the exporter holds, so its bytes travel under a chart id. A
 * row naming a Drive file that is not held, and a missing-chart row, need
 * none. This is narrower than `setlistHoldsDriveCharts`, which is true for
 * any row naming a Drive file, held or not.
 *
 * `isHeld` answers for one Drive file id. The builder asks with the store's
 * own list, read at export time. The Export button asks first, before a run
 * starts, with the shelf's Drive rows (`shelfHoldsDriveFile`).
 */
export function setlistNeedsPublisher(
  items: readonly SetlistItem[],
  shelf: readonly SongSummary[],
  isHeld: (fileId: string) => boolean,
): boolean {
  return items.some((i) => {
    if (i.isSetBreak) return false;
    const fileId = rowDriveFileId(i, shelf);
    return fileId !== null && isHeld(fileId);
  });
}

/**
 * Held-or-not by the shelf alone: the Drive files behind its rows, which came
 * from this device's last listing of the person's Drive. A row whose text has
 * not loaded yet (no holding) still counts: the file is theirs.
 */
export function shelfHoldsDriveFile(shelf: readonly SongSummary[]): (fileId: string) => boolean {
  const held = new Set<string>();
  for (const entry of shelf) {
    const holding = holdingOf(entry);
    if (holding?.store === 'drive' && holding.fileId) held.add(holding.fileId);
    const own = driveFileIdOf(entry.song_id);
    if (own !== null) held.add(own);
  }
  return (fileId) => held.has(fileId);
}

/**
 * Whether a setlist exports as a bundle zip rather than the plain JSON. A row
 * carrying a `drv:` id counts too, so the exporter's own file id is always
 * stripped on the way out, even when the row resolves to a hosted chart.
 */
export function setlistNeedsBundle(items: readonly SetlistItem[], shelf: readonly SongSummary[]): boolean {
  return items.some((i) => !i.isSetBreak && (rowDriveFileId(i, shelf) !== null || rowIsMissingChart(i, shelf) || isDriveSongId(i.songID)));
}

export async function buildSetlistBundle(setlist: Setlist, deps: SetlistBundleDeps): Promise<SetlistBundleOutput> {
  const { groupName, metronomeSettings, catalog } = deps.interchange ?? {};
  const shelf = catalog ?? [];

  // The Drive file each row plays, and the files in first-appearance order, each once.
  const fileIdByItemId = new Map<string, string>();
  const driveIds: string[] = [];
  for (const item of setlist.items) {
    if (item.isSetBreak) continue;
    const id = rowDriveFileId(item, shelf);
    if (id === null) continue;
    fileIdByItemId.set(item.id, id);
    if (!driveIds.includes(id)) driveIds.push(id);
  }

  // Rows that name a chart nobody here holds: their canonical id must travel,
  // and only a bundle's v3 setlist carries one.
  const hasMissingRows = setlist.items.some((i) => !i.isSetBreak && rowIsMissingChart(i, shelf));
  // A row with a `drv:` id must reach a path below that strips it.
  const hasDriveSongIds = setlist.items.some((i) => !i.isSetBreak && isDriveSongId(i.songID));

  if (driveIds.length === 0 && !hasMissingRows && !hasDriveSongIds) {
    return { json: setlistExportJson(setlist, groupName, metronomeSettings, catalog), fileName: setlistJsonFileName(setlist.name) };
  }

  const { onProgress, signal } = deps;
  const stopIfCancelled = () => { if (signal?.aborted) throw new ExportCancelledError(); };
  /**
   * A store read the run can give up on (#1035): it ends when the run's
   * signal aborts, as a cancelled export, and after `timeoutMs` if one is
   * given, as a failed one. Either way the read's own signal aborts.
   */
  const giveUpOn = async <T,>(read: (readSignal: AbortSignal) => Promise<T>, timeoutMs?: number): Promise<T> => {
    try {
      return await readWithin(read, { signal, timeoutMs });
    } catch (error) {
      stopIfCancelled();
      if (error instanceof ReadTimedOutError) throw new Error(EXPORT_FAILED_MESSAGE);
      // Classified here, at the read, by origin and not by message text: only
      // the Drive client throws a `network` DriveError (a fetch that rejects or
      // a body that breaks), so a TypeError from our own code is never taken
      // for a lost connection. Cancel and the time limit were settled above;
      // Drive's HTTP errors are other kinds and keep their words.
      if (error instanceof DriveError && error.kind === 'network') {
        console.error('A Drive read broke during the export:', error);
        throw new Error(EXPORT_CONNECTION_LOST_MESSAGE, { cause: error });
      }
      throw error;
    }
  };

  let heldById = new Map<string, StoredChart>();
  if (driveIds.length > 0) {
    if (!deps.store) throw new Error(NO_DRIVE_MESSAGE);
    const { store } = deps;
    // The listing has no time limit of its own; Cancel ends it.
    heldById = new Map((await giveUpOn(() => store.listCharts())).map((c) => [c.id, c]));
  }
  const heldIds = driveIds.filter((id) => heldById.has(id));
  const heldFileOf = (item: SetlistItem): string | undefined => {
    const id = fileIdByItemId.get(item.id);
    return id !== undefined && heldById.has(id) ? id : undefined;
  };
  // A row that names a chart by canonical id nobody here holds, or whose
  // Drive file turned out not to be held: it travels as a missing row carrying
  // that id. A chart-id row held as a hosted chart is not one.
  const namesUnheldChart = (item: SetlistItem): boolean => !item.isSetBreak
    && (rowIsMissingChart(item, shelf) || (!!item.chartId && fileIdByItemId.has(item.id) && heldFileOf(item) === undefined));

  // Every Drive item points at a chart this user no longer holds and no row
  // names an unheld chart: there is nothing a bundle would add, so it exports as
  // the plain v1 JSON (no publisher needed), with the exporter's own `drv:` ids
  // stripped by the empty chart-id map.
  if (heldIds.length === 0 && !setlist.items.some(namesUnheldChart)) {
    return { json: setlistExportJson(setlist, groupName, metronomeSettings, catalog, new Map()), fileName: setlistJsonFileName(setlist.name) };
  }

  // A publisher is needed only to name charts that travel; a bundle of
  // chart ids alone (no held charts) is anyone's to pass on.
  const { publisher } = deps;
  if (setlistNeedsPublisher(setlist.items, shelf, (id) => heldById.has(id))) {
    if (!publisher) throw new Error(NO_PUBLISHER_MESSAGE);
    if (!isCanonicalChartId(`${publisher.slug}/x`)) throw new Error(`"${publisher.slug}" cannot be used as a publisher name in a chart id.`);
  }

  const used = new Set<string>();
  const charts: { id: string; title: string; format: StoredChart['format']; chartId: string; sha256: string; bytes: Uint8Array }[] = [];
  const chartIdBySongId = new Map<string, string>();
  // Every id the exporter holds on any chart, and every id the catalog serves
  // (read from the shelf already in hand, never refetched): a freshly minted
  // id must not collide with one, or the write-back below would give two
  // charts one id. A hosted `nico/blue` (the exporter's own Songwriter chart)
  // makes their Drive "Blue" mint `nico/blue-2`. Every shelf row counts, the
  // songs of a PDF with many songs included, and so does every such song the
  // store lists (the shelf may lack them when their listing failed).
  const heldChartIds = new Set<string>();
  for (const c of heldById.values()) if (c.chartId) heldChartIds.add(c.chartId);
  for (const entry of shelf) if (entry.chart_id) heldChartIds.add(entry.chart_id);
  if (heldIds.length > 0 && deps.store?.listCollections) {
    const collections = await deps.store.listCollections().catch((err: unknown) => {
      console.warn('Export could not list the PDFs with many songs; their songs\' ids are taken from the shelf only:', err);
      return [];
    });
    for (const c of collections) for (const e of c.entries) if (e.chartId) heldChartIds.add(e.chartId);
  }

  // Items whose Drive chart is not held here (deleted, or another person's
  // file) travel with no chart behind them and no chartId, so the recipient's
  // import title-matches them like any v1 row.
  let read = 0;
  for (const driveId of heldIds) {
    const held = heldById.get(driveId)!;
    const store = deps.store!;
    const { slug } = publisher!;
    stopIfCancelled();
    const bytes = await giveUpOn((readSignal) => chartBytes(store, held, readSignal), EXPORT_READ_TIMEOUT_MS);
    stopIfCancelled();
    onProgress?.(++read, heldIds.length);
    const sha256 = await sha256Hex(bytes);
    let chartId: string;
    if (held.chartId) {
      // A chart that already has a canonical id keeps it. A second copy of an
      // id already in this export (an edited fork beside the pristine one) is
      // the exporter's own chart: it is minted under the exporter's
      // publisher, never suffixed inside someone else's namespace.
      const base = held.chartId;
      chartId = used.has(base) ? unusedChartId(`${slug}/${base.slice(base.indexOf('/') + 1)}`, used) : base;
    } else {
      // Others get one minted from the publisher name and the title, then
      // written back with the hash so a later rename keeps the identity.
      chartId = mintChartId(slug, held.title, new Set([...used, ...heldChartIds]));
      stopIfCancelled();
      try {
        await store.setChartIdentity(held.id, { chartId, sha256 });
        heldChartIds.add(chartId);
      } catch (error) {
        // The export still goes out; the next export mints again.
        console.warn(`Could not record chart id ${chartId} on ${held.title}:`, error);
      }
    }
    used.add(chartId);
    charts.push({ id: held.id, title: held.title, format: held.format, chartId, sha256, bytes });
    chartIdBySongId.set(driveSongId(driveId), chartId);
  }

  // The setlist as it travels: each row that plays a held chart is pointed at
  // that file (so the interchange writer names it by canonical id, whatever
  // the stored row said), and a row naming a chart that is not held drops a
  // stale `drv:` id so its chart id passes on.
  const travelling: Setlist = {
    ...setlist,
    items: setlist.items.map((item) => {
      const fileId = heldFileOf(item);
      if (fileId !== undefined) return { ...item, songID: driveSongId(fileId) };
      if (namesUnheldChart(item) && isDriveSongId(item.songID)) {
        const { songID: _songID, ...rest } = item;
        void _songID;
        return rest;
      }
      return item;
    }),
  };

  const { manifest, setlistPaths } = buildBundleManifest({
    charts,
    setlists: [{ title: setlist.name }],
    ...(publisher ? { exportedBy: { publisher: publisher.slug, ...(publisher.displayName ? { displayName: publisher.displayName } : {}) } } : {}),
    now: (deps.now ?? (() => new Date().toISOString()))(),
  });

  const chartFiles: Record<string, Uint8Array> = {};
  manifest.charts.forEach((m, i) => { chartFiles[m.path] = charts[i].bytes; });
  const zip = await packBundle({
    manifest,
    setlists: { [setlistPaths[0]]: setlistExportJson(travelling, groupName, metronomeSettings, catalog, chartIdBySongId) },
    charts: chartFiles,
  });
  return { zip, fileName: bundleFileName(setlist.name) };
}
