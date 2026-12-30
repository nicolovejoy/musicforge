import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryChartStore } from '@/storage/chartStore';
import { DriveError, type StoredChart } from '@/storage/driveTypes';
import { InMemoryScoreMirror, releaseKeyOf, type MirroredScore } from '@/storage/scoreMirror';
import { planMirrorSync } from '@/storage/scoreMirrorLogic';
import type { LibraryRow } from './deviceLibraryLogic';
import { NO_OPEN_CHARTS, type HeldCopyGates, type OpenCharts } from './heldCopyRefreshLogic';
import { runHeldCopyRefresh, type HeldCopyRefreshDeps } from './heldCopyRefreshPass';

const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const AT = '2026-11-21T10:00:00.000Z';
const IV = 'aaaaaaaaaaa1';
const GATES_ON: HeldCopyGates = { driveConnected: true, renderOnDevice: true, deviceLibrary: true, heldCopyRefresh: true, online: true };

const oldText = (n: number) => `% song ${n}, as imported\n`;
const newText = (n: number) => `% song ${n}, corrected\n`;
const chartIdOf = (n: number) => `neonscribe/song-${n}`;

/** n charts, each held in Drive as imported, mirrored on the device, with the corrected Core as its release score. */
async function world(n: number) {
  const charts: StoredChart[] = Array.from({ length: n }, (_, i) => ({
    id: `f${i}`, title: `Song ${i}`, format: 'lilypond' as const, chartId: chartIdOf(i), sha256: sha(oldText(i)), defaultKey: 'c',
    updatedAt: AT, createdAt: AT,
  }));
  const store = new InMemoryChartStore({ charts });
  const mirror = new InMemoryScoreMirror();
  const scores: MirroredScore[] = [];
  for (let i = 0; i < n; i++) {
    scores.push({
      key: `drv:f${i}`, chartId: chartIdOf(i), fileId: `f${i}`, form: 'lilypond', version: sha(oldText(i)), updatedAt: AT,
      text: oldText(i), baseOctave: 1, release: 12, includeVersion: 'bbbbbbbbbbb0',
    });
    scores.push({
      key: releaseKeyOf(chartIdOf(i)), chartId: chartIdOf(i), fileId: '', form: 'lilypond', version: sha(newText(i)), updatedAt: '',
      text: newText(i), includeVersion: IV,
    });
  }
  await mirror.putScores(scores);
  const rows: LibraryRow[] = Array.from({ length: n }, (_, i) => ({ chartId: chartIdOf(i), sha256: sha(newText(i)) }));
  const deps = (over: Partial<HeldCopyRefreshDeps> = {}): HeldCopyRefreshDeps => ({
    store, mirror, listed: charts, rows, open: () => NO_OPEN_CHARTS, gates: () => GATES_ON, ...over,
  });
  return { charts, store, mirror, rows, deps };
}

describe('runHeldCopyRefresh', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => vi.restoreAllMocks());

  it('writes the current Core over the Drive file and over the device copy', async () => {
    const { store, mirror, deps } = await world(2);
    const result = await runHeldCopyRefresh(deps());

    expect(result).toEqual({ refreshed: 2, failed: 0, edited: 0, untagged: 0, notReady: 0, open: 0, stopped: null });
    const listed = await store.listCharts();
    for (let i = 0; i < 2; i++) {
      // Drive: the same file and title, the new bytes and tag.
      expect(await store.getChartText(`f${i}`)).toBe(newText(i));
      expect(listed[i]).toMatchObject({ id: `f${i}`, title: `Song ${i}`, chartId: chartIdOf(i), sha256: sha(newText(i)) });
      expect(listed[i].updatedAt).not.toBe(AT);
      // The device: the new text under the same key, at Drive's new time, with the release score's Include set.
      expect(await mirror.getScore(`drv:f${i}`)).toStrictEqual({
        key: `drv:f${i}`, chartId: chartIdOf(i), fileId: `f${i}`, form: 'lilypond', version: sha(newText(i)),
        updatedAt: listed[i].updatedAt, text: newText(i), includeVersion: IV,
      });
    }
    expect(listed).toHaveLength(2);
  });

  it('leaves the device in step with the next Drive listing: the sync fetches nothing', async () => {
    const { store, mirror, deps } = await world(3);
    await runHeldCopyRefresh(deps());
    expect(planMirrorSync(await store.listCharts(), await mirror.listHeads())).toEqual({ fetch: [], drop: [] });
  });

  it('a second pass over the new listing writes nothing', async () => {
    const { store, deps } = await world(2);
    await runHeldCopyRefresh(deps());
    const update = vi.spyOn(store, 'updateImportedChart');
    const result = await runHeldCopyRefresh(deps({ listed: await store.listCharts() }));
    expect(result.refreshed).toBe(0);
    expect(update).not.toHaveBeenCalled();
  });

  it('a failed write leaves that copy for the next pass and the others are written', async () => {
    const { store, mirror, deps } = await world(3);
    const real = store.updateImportedChart.bind(store);
    const update = vi.spyOn(store, 'updateImportedChart').mockImplementation(async (id, input, opts) => {
      if (id === 'f1') throw new DriveError('network', 'network error');
      return real(id, input, opts);
    });
    const result = await runHeldCopyRefresh(deps());

    expect(result).toMatchObject({ refreshed: 2, failed: 1, stopped: null });
    expect((await store.listCharts())[1]).toMatchObject({ sha256: sha(oldText(1)), updatedAt: AT });
    expect(await mirror.getScore('drv:f1')).toMatchObject({ version: sha(oldText(1)), text: oldText(1), updatedAt: AT });
    expect(warn).toHaveBeenCalledTimes(1);

    update.mockRestore();
    const next = await runHeldCopyRefresh(deps({ listed: await store.listCharts() }));
    expect(next).toMatchObject({ refreshed: 1, failed: 0 });
    expect(await store.getChartText('f1')).toBe(newText(1));
  });

  it.each([
    ['a 401', new DriveError('unauthorized', 'no', 401)],
    ['a 403', new DriveError('quota', 'no', 403)],
  ])('stops on %s from Drive, and writes nothing more for that mirror in this page load', async (_name, refusal) => {
    const { store, mirror, deps } = await world(12);
    const update = vi.spyOn(store, 'updateImportedChart').mockRejectedValue(refusal);
    const result = await runHeldCopyRefresh(deps());

    expect(result).toMatchObject({ refreshed: 0, stopped: 'refused' });
    // Only the writes already in flight: never all twelve.
    expect(update.mock.calls.length).toBeLessThanOrEqual(4);
    expect(await mirror.getScore('drv:f0')).toMatchObject({ text: oldText(0) });

    update.mockClear();
    update.mockRestore();
    const again = vi.spyOn(store, 'updateImportedChart');
    expect(await runHeldCopyRefresh(deps())).toMatchObject({ refreshed: 0, failed: 0, stopped: 'refused' });
    expect(again).not.toHaveBeenCalled();
  });

  it.each(Object.keys(GATES_ON) as (keyof HeldCopyGates)[])('writes and reads nothing with %s off', async (gate) => {
    const { store, mirror, deps } = await world(2);
    const update = vi.spyOn(store, 'updateImportedChart');
    const listHeads = vi.spyOn(mirror, 'listHeads');
    const result = await runHeldCopyRefresh(deps({ gates: () => ({ ...GATES_ON, [gate]: false }) }));
    expect(result).toEqual({ refreshed: 0, failed: 0, edited: 0, untagged: 0, notReady: 0, open: 0, stopped: 'gate' });
    expect(update).not.toHaveBeenCalled();
    expect(listHeads).not.toHaveBeenCalled();
  });

  it('stops writing when a gate goes off during the pass', async () => {
    const { store, deps } = await world(12);
    let on = true;
    const real = store.updateImportedChart.bind(store);
    const update = vi.spyOn(store, 'updateImportedChart').mockImplementation(async (id, input, opts) => {
      on = false; // the switch is pulled as the first write goes out
      return real(id, input, opts);
    });
    const result = await runHeldCopyRefresh(deps({ gates: () => ({ ...GATES_ON, heldCopyRefresh: on }) }));
    expect(result.stopped).toBe('gate');
    expect(update.mock.calls.length).toBeLessThanOrEqual(4);
    expect(result.refreshed).toBe(update.mock.calls.length);
  });

  it('writes nothing under an aborted signal', async () => {
    const { store, deps } = await world(2);
    const update = vi.spyOn(store, 'updateImportedChart');
    const controller = new AbortController();
    controller.abort();
    expect(await runHeldCopyRefresh(deps({ signal: controller.signal }))).toMatchObject({ refreshed: 0, stopped: 'aborted' });
    expect(update).not.toHaveBeenCalled();
  });

  it('never touches an edited copy, a copy with no tag, a chord chart or a PDF, and counts the first two', async () => {
    const { charts, store, mirror, deps } = await world(4);
    // f0: edited in Drive itself (the tag stays, the text on the device is the edit).
    await mirror.putScores([{ ...(await mirror.getScore('drv:f0'))!, text: '% my own change\n' }]);
    // f1: no tag.
    const listed: StoredChart[] = charts.map((c) => (c.id === 'f1' ? { ...c, sha256: undefined } : c));
    // f2: a chord chart; f3: an uploaded PDF. Neither is a LilyPond chart.
    listed[2] = { ...listed[2], format: 'barstock' };
    listed[3] = { ...listed[3], format: 'pdf-upload' };
    const update = vi.spyOn(store, 'updateImportedChart');
    const result = await runHeldCopyRefresh(deps({ listed }));
    expect(result).toEqual({ refreshed: 0, failed: 0, edited: 1, untagged: 1, notReady: 0, open: 0, stopped: null });
    expect(update).not.toHaveBeenCalled();
    expect(await mirror.getScore('drv:f0')).toMatchObject({ text: '% my own change\n' });
  });

  it('leaves the open chart, at the plan and again just before its write', async () => {
    const { store, deps } = await world(3);
    const first = await runHeldCopyRefresh(deps({ open: () => ({ fileIds: ['f0'], chartIds: [] }) }));
    expect(first).toMatchObject({ refreshed: 2, open: 1 });
    expect((await store.listCharts())[0]).toMatchObject({ sha256: sha(oldText(0)), updatedAt: AT });
  });

  it('leaves a chart opened after the plan was made', async () => {
    const { store, deps } = await world(2);
    let calls = 0;
    // Nothing open when the plan is made; f1 is open by the time its write would start.
    const open = (): OpenCharts => (calls++ === 0 ? NO_OPEN_CHARTS : { fileIds: [], chartIds: [chartIdOf(1)] });
    const result = await runHeldCopyRefresh(deps({ open }));
    expect(result).toMatchObject({ refreshed: 1, open: 1 });
    expect((await store.listCharts())[1]).toMatchObject({ sha256: sha(oldText(1)), updatedAt: AT });
  });

  it('never writes a release score that is not the bytes the catalog names', async () => {
    const { store, mirror, deps } = await world(1);
    await mirror.putScores([{ ...(await mirror.getScore(releaseKeyOf(chartIdOf(0))))!, text: '% not that Core\n' }]);
    const update = vi.spyOn(store, 'updateImportedChart');
    expect(await runHeldCopyRefresh(deps())).toMatchObject({ refreshed: 0, failed: 1 });
    expect(update).not.toHaveBeenCalled();
  });

  it('leaves the device copy alone when a sync rewrote it during the Drive write', async () => {
    const { store, mirror, deps } = await world(1);
    const real = store.updateImportedChart.bind(store);
    vi.spyOn(store, 'updateImportedChart').mockImplementation(async (id, input, opts) => {
      const saved = await real(id, input, opts);
      await mirror.putScores([{ ...(await mirror.getScore('drv:f0'))!, version: '', updatedAt: '2026-12-01T00:00:00.000Z', text: '% from a sync\n' }]);
      return saved;
    });
    expect(await runHeldCopyRefresh(deps())).toMatchObject({ refreshed: 1 });
    expect(await mirror.getScore('drv:f0')).toMatchObject({ text: '% from a sync\n' });
  });

  it('runs one pass at a time per mirror: a call during a pass gets that pass', async () => {
    const { store, deps } = await world(3);
    const update = vi.spyOn(store, 'updateImportedChart');
    const [a, b] = await Promise.all([runHeldCopyRefresh(deps()), runHeldCopyRefresh(deps())]);
    expect(a).toBe(b);
    expect(a.refreshed).toBe(3);
    expect(update).toHaveBeenCalledTimes(3);
  });

  it('keeps at most four Drive writes in flight', async () => {
    const { store, deps } = await world(10);
    const real = store.updateImportedChart.bind(store);
    let inFlight = 0;
    let most = 0;
    vi.spyOn(store, 'updateImportedChart').mockImplementation(async (id, input, opts) => {
      most = Math.max(most, ++inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      return real(id, input, opts);
    });
    expect((await runHeldCopyRefresh(deps())).refreshed).toBe(10);
    expect(most).toBe(4);
  });
});
