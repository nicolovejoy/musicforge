import type { ChartStore } from './chartStore';
import type { StoredChart } from './driveTypes';
import { IMPORT_WRITE_CONCURRENCY, runPool } from '@/utils/runPool';
import { mirrorKeyOf, planMirrorSync, type MirroredScore, type ScoreMirror } from './scoreMirror';

/**
 * Bring the mirror in line with a Drive list: fetch the text charts the plan
 * names (a few at a time), drop the heads it names. Fire-and-forget safe: it never
 * throws; a failed chart is logged and skipped, so the next list retries it.
 */
export interface MirrorSyncResult {
  fetched: number;
  dropped: number;
  /** The mirror keys the sync wrote, each once (the stamp pass reads only these, #916). */
  fetchedKeys: readonly string[];
}
type Result = MirrorSyncResult;
interface Args { store: Pick<ChartStore, 'getChartText'>; listed: readonly StoredChart[]; signal?: AbortSignal }
const inFlight = new WeakMap<ScoreMirror, { running: Promise<Result>; next: Args | null }>();

/**
 * One sync at a time per mirror. A call while one runs is coalesced: the latest
 * list is run once when the current pass ends, so a burst of re-lists never
 * doubles Drive fetches. Never throws. Every caller coalesced into a run gets
 * that run's result: the counts summed and the keys united across its passes.
 *
 * `signal` (Task 3.5): an abort (sign-out, a uid change) stops the pass
 * between charts, never inside one, and the promise resolves with what was
 * done. A call coalesced behind it runs under its own signal.
 */
export function syncMirror(
  store: Pick<ChartStore, 'getChartText'>,
  mirror: ScoreMirror,
  listed: readonly StoredChart[],
  { signal }: { signal?: AbortSignal } = {},
): Promise<Result> {
  const state = inFlight.get(mirror);
  if (state) { state.next = { store, listed, signal }; return state.running; }
  const entry: { running: Promise<Result>; next: Args | null } = { running: Promise.resolve({ fetched: 0, dropped: 0, fetchedKeys: [] }), next: null };
  entry.running = (async () => {
    const total = { fetched: 0, dropped: 0 };
    const keys = new Set<string>();
    let args: Args | null = { store, listed, signal };
    try {
      while (args) {
        const r = await syncOnce(args.store, mirror, args.listed, args.signal);
        total.fetched += r.fetched; total.dropped += r.dropped;
        for (const key of r.fetchedKeys) keys.add(key);
        args = entry.next; entry.next = null;
      }
    } finally {
      inFlight.delete(mirror);
    }
    return { ...total, fetchedKeys: [...keys] };
  })();
  inFlight.set(mirror, entry);
  return entry.running;
}

async function syncOnce(
  store: Pick<ChartStore, 'getChartText'>,
  mirror: ScoreMirror,
  listed: readonly StoredChart[],
  signal: AbortSignal | undefined,
): Promise<Result> {
  const fetchedKeys: string[] = [];
  let dropped = 0;
  if (signal?.aborted) return { fetched: 0, dropped, fetchedKeys };
  try {
    const { fetch, drop } = planMirrorSync(listed, await mirror.listHeads());
    if (drop.length > 0) { await mirror.deleteScores(drop); dropped = drop.length; }
    await runPool(fetch, IMPORT_WRITE_CONCURRENCY, async (chart) => {
      if (signal?.aborted) return; // before a download starts: those in flight finish
      try {
        const key = mirrorKeyOf(chart);
        // The release seed may have written this chart since the plan: skip the
        // download (not counted in `fetched`). A failed read just downloads.
        if (isCurrent(await mirror.getScore(key).catch(() => undefined), chart)) return;
        if (signal?.aborted) return; // a sign-out during that read
        const text = await store.getChartText(chart.id);
        // Bundle-written fields survive a re-list of the same bytes (filledScore),
        // read and written in one step so a bundle import's write is never lost.
        await mirror.fillScore({
          key,
          ...(chart.chartId ? { chartId: chart.chartId } : {}),
          fileId: chart.id,
          form: chart.format === 'lilypond' ? 'lilypond' : 'barstock',
          version: chart.sha256 ?? '',
          updatedAt: chart.updatedAt,
          text,
        });
        fetchedKeys.push(key);
      } catch (err) {
        console.warn(`Could not mirror chart ${chart.id}:`, err);
      }
    });
  } catch (err) {
    console.warn('Could not sync the score mirror:', err);
  }
  return { fetched: fetchedKeys.length, dropped, fetchedKeys };
}

/** The mirror holds the listed chart already: same non-empty updatedAt, and the listed hash when there is one. */
function isCurrent(held: MirroredScore | undefined, chart: StoredChart): boolean {
  return !!held && held.updatedAt !== '' && held.updatedAt === chart.updatedAt
    && (!chart.sha256 || held.version === chart.sha256);
}
