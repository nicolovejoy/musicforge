// One pass of the held copy refresh
// (docs/superpowers/specs/2026-12-29-held-copy-refresh-design.md): every Drive
// copy of a catalog chart that nobody edited and that is no longer the
// catalog's is rewritten in place with the current Core, taken from the
// device's release score. Drive first (the same file id and title, new bytes
// and tag), then the device's own copy of that file in the same step, at
// Drive's new time, so the next Drive listing finds the device current and the
// sync downloads nothing.
//
// It shows nothing and logs only a failed write: the loop that runs it
// (useDeviceLibrary) owns the console line and the re-list of the shelf.

import type { ChartStore } from '@/storage/chartStore';
import { DriveError, type StoredChart } from '@/storage/driveTypes';
import { mirrorKeyOf, releaseKeyOf, type MirroredScore, type ScoreMirror } from '@/storage/scoreMirror';
import { sha256Hex } from './bundleHash';
import type { LibraryRow } from './deviceLibraryLogic';
import {
  heldCopyGatesOpen, isOpenChart, planHeldCopyRefresh,
  type HeldCopyGates, type HeldCopyRefreshResult, type HeldCopyRefreshStep, type OpenCharts,
} from './heldCopyRefreshLogic';
import { IMPORT_WRITE_CONCURRENCY, runPool } from './runPool';

export interface HeldCopyRefreshDeps {
  store: Pick<ChartStore, 'updateImportedChart'>;
  mirror: ScoreMirror;
  /** The Drive listing the shelf shows, from this session. */
  listed: readonly StoredChart[];
  /** The catalog's library rows (libraryRowsOf over the hosted rows). */
  rows: readonly LibraryRow[];
  /** The charts on screen, read for the plan and again before each write. */
  open: () => OpenCharts;
  /** Read at the start and again before each write. */
  gates: () => HeldCopyGates;
  signal?: AbortSignal;
}

/** One pass at a time per mirror: a call during a pass gets that pass's result. */
const inFlight = new WeakMap<ScoreMirror, Promise<HeldCopyRefreshResult>>();
/**
 * Mirrors (one per signed-in account and page load) whose Drive refused a
 * write: no further pass writes, so a grant that cannot write is asked once.
 */
const refused = new WeakSet<ScoreMirror>();

/** Drive said no to the write itself (401, 403): asking again in this page load would get the same answer. */
function isRefusal(err: unknown): boolean {
  return err instanceof DriveError && (err.kind === 'unauthorized' || err.kind === 'quota');
}

const nothing = (stopped: HeldCopyRefreshResult['stopped']): HeldCopyRefreshResult =>
  ({ refreshed: 0, failed: 0, edited: 0, untagged: 0, notReady: 0, open: 0, stopped });

/**
 * Rejects only when the mirror or the hash cannot be read before any write; a
 * failed write never rejects (it is counted, logged and left for the next pass).
 */
export function runHeldCopyRefresh(deps: HeldCopyRefreshDeps): Promise<HeldCopyRefreshResult> {
  const running = inFlight.get(deps.mirror);
  if (running) return running;
  const pass = refreshOnce(deps).finally(() => inFlight.delete(deps.mirror));
  inFlight.set(deps.mirror, pass);
  return pass;
}

async function refreshOnce(deps: HeldCopyRefreshDeps): Promise<HeldCopyRefreshResult> {
  const { store, mirror, listed, rows, signal } = deps;
  if (signal?.aborted) return nothing('aborted');
  if (refused.has(mirror)) return nothing('refused');
  if (!heldCopyGatesOpen(deps.gates())) return nothing('gate');

  // A storage failure rejects here rather than reading as "nothing held".
  const strict = mirror.strict ?? mirror;
  const heads = await strict.listHeads();
  const planWith = (textHashes: ReadonlyMap<string, string>) =>
    planHeldCopyRefresh({ held: listed, heads, rows, open: deps.open(), textHashes });
  // Only the copies every other condition lets through are read and hashed.
  const textHashes = new Map<string, string>();
  const encoder = new TextEncoder();
  for (const key of planWith(textHashes).unhashed) {
    const score = await strict.getScore(key);
    // Gone since the heads were read: '' is no hash, so the copy reads as edited and is left.
    textHashes.set(key, score ? await sha256Hex(encoder.encode(score.text)) : '');
  }
  const plan = planWith(textHashes);
  const result: HeldCopyRefreshResult = {
    refreshed: 0, failed: 0, edited: plan.edited, untagged: plan.untagged, notReady: plan.notReady, open: plan.open, stopped: null,
  };

  // The listing the writes check against, kept current as they land.
  const known: StoredChart[] = [...listed];
  const refreshOne = async (step: HeldCopyRefreshStep): Promise<void> => {
    if (result.stopped) return;
    if (signal?.aborted) { result.stopped = 'aborted'; return; }
    if (!heldCopyGatesOpen(deps.gates())) { result.stopped = 'gate'; return; }
    if (isOpenChart(step, deps.open())) { result.open++; return; }
    const key = mirrorKeyOf({ id: step.fileId });
    try {
      const [release, prior] = await Promise.all([mirror.getScore(releaseKeyOf(step.chartId)), mirror.getScore(key)]);
      // Either moved since the plan: the next pass plans it again.
      if (release?.version !== step.toHash || prior?.version !== step.fromHash) { result.notReady++; return; }
      const bytes = encoder.encode(release.text);
      // Never written unless it is the file the catalog names.
      if ((await sha256Hex(bytes)) !== step.toHash) throw new Error('the release score is not the Core its name says');
      if (result.stopped) return; // Drive refused another write meanwhile
      const saved = await store.updateImportedChart(step.fileId, { bytes, identity: { chartId: step.chartId, sha256: step.toHash } }, { listed: known });
      const at = known.findIndex((c) => c.id === saved.id);
      if (at >= 0) known[at] = saved;
      result.refreshed++;
      // The device's copy of the file, only while it is still the copy the plan
      // saw: one a sync rewrote meanwhile is the sync's. No bundle fields are
      // carried: the base octave and the release were the old import's, and
      // the catalog answers for both.
      const score: MirroredScore = {
        key, chartId: step.chartId, fileId: step.fileId, form: 'lilypond', version: step.toHash, updatedAt: saved.updatedAt,
        text: release.text, ...(release.includeVersion ? { includeVersion: release.includeVersion } : {}),
      };
      try {
        await mirror.putScoresIfUnchanged([{ score, prior: { version: prior.version, updatedAt: prior.updatedAt } }]);
      } catch (err) {
        // Drive holds the new chart: the next listing's sync brings the device in line.
        console.warn(`Could not write the refreshed chart ${step.fileId} to the device:`, err);
      }
    } catch (err) {
      result.failed++;
      if (isRefusal(err)) {
        refused.add(mirror);
        result.stopped = 'refused';
        return;
      }
      console.warn(`Could not refresh the held chart ${step.fileId}:`, err);
    }
  };
  await runPool(plan.refresh, IMPORT_WRITE_CONCURRENCY, refreshOne);
  return result;
}
