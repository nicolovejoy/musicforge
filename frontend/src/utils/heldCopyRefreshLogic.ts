// The held copy refresh's pure half
// (docs/superpowers/specs/2026-12-29-held-copy-refresh-design.md): which of a
// person's Drive copies of catalog charts are unchanged and no longer the
// catalog's, and so are rewritten in place with the current Core. No Drive, no
// mirror writes and no hashing: the pass that runs this plan is
// heldCopyRefreshPass.ts.

import { isReleaseKey, mirrorKeyOf, releaseKeyOf, type MirrorHead } from '@/storage/scoreMirrorLogic';
import type { ChartNow, StoredChart } from '@/storage/driveTypes';
import type { SongSummary } from '@/types/catalog';
import { driveFileIdOf } from '@/types/chartRef';
import type { LibraryRow } from './deviceLibraryLogic';

/** The charts on screen: a held copy is open when either list names it. */
export interface OpenCharts {
  /** Drive file ids. */
  fileIds: readonly string[];
  /** Chart ids: a chart opened by chart id (a setlist line, a Groove Sync follower) draws the person's own copy. */
  chartIds: readonly string[];
}

export const NO_OPEN_CHARTS: OpenCharts = { fileIds: [], chartIds: [] };

/**
 * The charts on screen, from the open viewer's song id, the shelf row found for
 * it, and the chart a Groove Sync follower's view is showing.
 */
export function openChartsOf(input: {
  songId?: string | null;
  row?: Pick<SongSummary, 'song_id' | 'chart_id'> | null;
  followerChartId?: string | null;
}): OpenCharts {
  const fileIds = new Set<string>();
  const chartIds = new Set<string>();
  for (const id of [driveFileIdOf(input.songId), driveFileIdOf(input.row?.song_id)]) if (id) fileIds.add(id);
  for (const id of [input.row?.chart_id, input.followerChartId]) if (id) chartIds.add(id);
  return { fileIds: [...fileIds], chartIds: [...chartIds] };
}

export function isOpenChart(copy: { fileId: string; chartId: string }, open: OpenCharts): boolean {
  return open.fileIds.includes(copy.fileId) || open.chartIds.includes(copy.chartId);
}

export interface HeldCopyRefreshStep {
  fileId: string;
  chartId: string;
  /** The copy's tag (`mfSha256`), which its text on the device hashes to. */
  fromHash: string;
  /** The catalog row's `chart_sha256`, which the device's release score carries. */
  toHash: string;
}

export interface HeldCopyRefreshPlan {
  refresh: HeldCopyRefreshStep[];
  /** Mirror keys of copies every other condition lets through, whose text hash was not given: hash them and plan again. */
  unhashed: string[];
  /** Copies that differ from the catalog and whose text no longer hashes to their tag: never touched. */
  edited: number;
  /** Copies of a catalog chart with no tag: never touched. */
  untagged: number;
  /** Copies that wait for the device: no release score at the catalog's hash yet, or the device's copy is not the listed file. */
  notReady: number;
  /** Copies left because their chart is on screen. */
  open: number;
}

/**
 * A held Drive chart is refreshed when all of these hold:
 * 1. it is a LilyPond chart with a chart id a catalog row carries;
 * 2. it has a tag, and the text held on the device hashes to it (`textHashes`,
 *    by mirror key). The device's copy must be the listed file: the same tag
 *    and the same non-empty `updatedAt`, as the Drive sync left it;
 * 3. its tag differs from the catalog row's hash;
 * 4. the device holds the release score at the catalog's hash;
 * 5. it is not on screen.
 * Hashes carry no order: "differs" is read as "behind", because the catalog is
 * the source of truth for an unedited copy. Each copy is judged alone, so two
 * copies of one chart id are two steps.
 *
 * `edited` counts only copies that differ from the catalog: a text is hashed
 * only when every other condition holds.
 */
export function planHeldCopyRefresh(input: {
  held: readonly StoredChart[];
  heads: readonly MirrorHead[];
  rows: readonly LibraryRow[];
  open: OpenCharts;
  textHashes: ReadonlyMap<string, string>;
}): HeldCopyRefreshPlan {
  const { held, heads, rows, open, textHashes } = input;
  const catalogHash = new Map(rows.map((r) => [r.chartId, r.sha256]));
  const headByKey = new Map(heads.map((h) => [h.key, h]));
  const plan: HeldCopyRefreshPlan = { refresh: [], unhashed: [], edited: 0, untagged: 0, notReady: 0, open: 0 };
  for (const chart of held) {
    if (chart.format !== 'lilypond' || !chart.chartId) continue;
    const toHash = catalogHash.get(chart.chartId);
    if (!toHash) continue;
    if (!chart.sha256) { plan.untagged++; continue; }
    if (chart.sha256 === toHash) continue;
    const copy = { fileId: chart.id, chartId: chart.chartId };
    if (isOpenChart(copy, open)) { plan.open++; continue; }
    const key = mirrorKeyOf(chart);
    const release = headByKey.get(releaseKeyOf(chart.chartId));
    const own = isReleaseKey(key) ? undefined : headByKey.get(key);
    const ownIsListed = !!own && own.version === chart.sha256 && own.updatedAt !== '' && own.updatedAt === chart.updatedAt;
    if (release?.version !== toHash || !ownIsListed) { plan.notReady++; continue; }
    const textHash = textHashes.get(key);
    if (textHash === undefined) { plan.unhashed.push(key); continue; }
    if (textHash !== chart.sha256) { plan.edited++; continue; }
    plan.refresh.push({ ...copy, fromHash: chart.sha256, toHash });
  }
  return plan;
}

/**
 * The last check before a write: the Drive file, read by id a moment ago
 * (`now`), is still the file the listing showed (`listed`) and the step was
 * planned from. The listing can be days old in a tab left open, and the
 * "nobody edited it" proof compares the device's copy with that same listing,
 * so an edit made in Drive since then shows only here. All must hold: the file
 * is there and not in the trash; it is a LilyPond chart; its modified time is
 * the listing's (and not empty); its tag is the step's from-hash; its chart id
 * and title are unchanged. Anything else leaves the file for a later pass,
 * which plans from a newer listing.
 */
export function heldCopyStillAsListed(step: HeldCopyRefreshStep, listed: StoredChart | undefined, now: ChartNow | null): boolean {
  if (!listed || !now || now.trashed) return false;
  const { chart } = now;
  return listed.id === step.fileId && chart.id === step.fileId
    && chart.format === 'lilypond'
    && listed.updatedAt !== '' && chart.updatedAt === listed.updatedAt
    && listed.sha256 === step.fromHash && chart.sha256 === step.fromHash
    && chart.chartId === step.chartId
    && chart.title === listed.title;
}

/** Everything the refresh needs on to write: one false stops it. */
export interface HeldCopyGates {
  /** Drive is connected for this account (a store exists). */
  driveConnected: boolean;
  renderOnDevice: boolean;
  deviceLibrary: boolean;
  /** `catalogMeta/switches`, `heldCopyRefresh`: on only when the server said so in this page load (`heldCopyRefreshSwitchOn`). */
  heldCopyRefresh: boolean;
  online: boolean;
}

export function heldCopyGatesOpen(gates: HeldCopyGates): boolean {
  return gates.driveConnected && gates.renderOnDevice && gates.deviceLibrary && gates.heldCopyRefresh && gates.online;
}

export interface HeldCopyRefreshResult {
  refreshed: number;
  /** Writes that failed, or a release score that was not the bytes its name says: left for the next pass. */
  failed: number;
  /** Copies left because the Drive file, read just before its write, was not as the listing had it: changed, trashed or gone. */
  changed: number;
  edited: number;
  untagged: number;
  notReady: number;
  open: number;
  /**
   * Why the pass ended early, else null: a gate was off, Drive refused a write
   * (no more writes for this mirror in this page load), Drive is throttling
   * the account (the rest waits for the next pass, which may try again), or
   * the caller aborted.
   */
  stopped: 'gate' | 'refused' | 'throttled' | 'aborted' | null;
}

/** One line for a pass that wrote or failed something, or left a copy because its Drive file had changed; null otherwise. */
export function heldCopyRefreshLine(result: HeldCopyRefreshResult, ms: number): string | null {
  const { refreshed, failed, changed, edited, untagged, stopped } = result;
  if (refreshed === 0 && failed === 0 && changed === 0) return null;
  return `[held] ${refreshed} refreshed, ${failed} failed, ${edited} edited, ${untagged} untagged, ${changed} changed in Drive, ${(ms / 1000).toFixed(1)} s${stopped ? `, stopped: ${stopped}` : ''}`;
}

/**
 * The `held_copy_refresh` beacon's fields for one finished pass: the seven
 * counts as strings, and `stopped` only when the pass ended early. Each field
 * is named here, so nothing else a result may come to carry is sent: no file
 * id, no chart id, no title.
 *
 * Null (nothing sent) for a pass that never started: Drive lists no chart at
 * all (`listedCount` 0), or the pass stopped with every count at zero (a gate
 * off at its start, or a Drive refusal from an earlier pass of this page load).
 * A pass that ran to its end with every count at zero is sent: it is the pass
 * the console line never shows.
 */
export function heldCopyRefreshFields(result: HeldCopyRefreshResult, listedCount: number): Record<string, string> | null {
  const { refreshed, failed, changed, edited, untagged, notReady, open, stopped } = result;
  if (listedCount === 0) return null;
  if (stopped && refreshed + failed + changed + edited + untagged + notReady + open === 0) return null;
  return {
    refreshed: String(refreshed),
    failed: String(failed),
    changed: String(changed),
    edited: String(edited),
    untagged: String(untagged),
    notReady: String(notReady),
    open: String(open),
    ...(stopped ? { stopped } : {}),
  };
}
