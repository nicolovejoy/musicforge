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

    expect(result).toEqual({ refreshed: 2, failed: 0, changed: 0, edited: 0, untagged: 0, notReady: 0, open: 0, stopped: null });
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
    expect(result).toEqual({ refreshed: 0, failed: 0, changed: 0, edited: 0, untagged: 0, notReady: 0, open: 0, stopped: 'gate' });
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
    expect(result).toEqual({ refreshed: 0, failed: 0, changed: 0, edited: 1, untagged: 1, notReady: 0, open: 0, stopped: null });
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

  // The listing can be days old in a tab left open. The file itself is read
  // just before its write, and anything that moved since leaves it alone.
  describe('the Drive file is read again just before its write', () => {
    it('writes a file that is as the listing had it, after one read of it', async () => {
      const { store, deps } = await world(2);
      const read = vi.spyOn(store, 'readChartNow');
      const update = vi.spyOn(store, 'updateImportedChart');
      expect(await runHeldCopyRefresh(deps())).toMatchObject({ refreshed: 2, changed: 0, failed: 0 });
      expect(read.mock.calls.map((c) => c[0]).sort()).toEqual(['f0', 'f1']);
      for (let i = 0; i < 2; i++) expect(read.mock.invocationCallOrder[i]).toBeLessThan(update.mock.invocationCallOrder[i]);
    });

    it.each([
      ['its modified time moved', { updatedAt: '2026-12-20T08:00:00.000Z' }],
      ['its tag moved', { sha256: sha('% someone else wrote this\n') }],
      ['its tag was cleared', { sha256: undefined }],
      ['its chart id moved', { chartId: 'neonscribe/another-song' }],
      ['its title moved', { title: 'Song 1 (my version)' }],
      ['it is in the trash', 'trashed'],
    ] as const)('leaves a file when %s since the listing, and writes the others', async (_name, change) => {
      const { charts, store, mirror, deps } = await world(3);
      const listed = charts.map((c) => ({ ...c }));
      store.changeBehindListing('f1', change);
      const before = (await store.listCharts())[1];
      const update = vi.spyOn(store, 'updateImportedChart');
      const result = await runHeldCopyRefresh(deps({ listed }));

      expect(result).toEqual({ refreshed: 2, failed: 0, changed: 1, edited: 0, untagged: 0, notReady: 0, open: 0, stopped: null });
      expect(update.mock.calls.map((c) => c[0]).sort()).toEqual(['f0', 'f2']);
      // Neither Drive nor the device copy of that file was touched.
      expect((await store.listCharts())[1]).toEqual(before);
      expect(await mirror.getScore('drv:f1')).toMatchObject({ version: sha(oldText(1)), text: oldText(1), updatedAt: AT });
      expect(warn).not.toHaveBeenCalled();
    });

    it('leaves a file that is gone from Drive (a 404 on the read), and writes the others', async () => {
      const { charts, store, deps } = await world(3);
      const listed = charts.map((c) => ({ ...c }));
      await store.deleteChart('f1');
      const update = vi.spyOn(store, 'updateImportedChart');
      expect(await runHeldCopyRefresh(deps({ listed }))).toMatchObject({ refreshed: 2, failed: 0, changed: 1, stopped: null });
      expect(update.mock.calls.map((c) => c[0]).sort()).toEqual(['f0', 'f2']);
    });

    it('a read that fails writes nothing to that file and counts as failed', async () => {
      const { store, deps } = await world(2);
      const real = store.readChartNow.bind(store);
      vi.spyOn(store, 'readChartNow').mockImplementation(async (id) => {
        if (id === 'f0') throw new DriveError('network', 'network error');
        return real(id);
      });
      const update = vi.spyOn(store, 'updateImportedChart');
      expect(await runHeldCopyRefresh(deps())).toMatchObject({ refreshed: 1, failed: 1, changed: 0, stopped: null });
      expect(update.mock.calls.map((c) => c[0])).toEqual(['f1']);
    });

    it('a 401 on the read stops the pass as a refused write does', async () => {
      const { store, deps } = await world(6);
      vi.spyOn(store, 'readChartNow').mockRejectedValue(new DriveError('unauthorized', 'no', 401));
      const update = vi.spyOn(store, 'updateImportedChart');
      expect(await runHeldCopyRefresh(deps())).toMatchObject({ refreshed: 0, stopped: 'refused' });
      expect(update).not.toHaveBeenCalled();
    });

    it('the write is handed the chart as just read, not as listed', async () => {
      const { store, deps } = await world(1);
      const real = store.updateImportedChart.bind(store);
      // Read at the call: the pass keeps its listing current as writes land.
      const handed: unknown[] = [];
      vi.spyOn(store, 'updateImportedChart').mockImplementation(async (id, input, opts) => {
        handed.push(opts?.listed?.find((c) => c.id === id));
        return real(id, input, opts);
      });
      const fresh = (await store.readChartNow('f0'))!.chart;
      vi.spyOn(store, 'readChartNow').mockResolvedValue({ chart: fresh, trashed: false });
      expect(await runHeldCopyRefresh(deps())).toMatchObject({ refreshed: 1 });
      expect(handed).toHaveLength(1);
      expect(handed[0]).toBe(fresh);
    });

    it('a gate that goes off during the read stops the write', async () => {
      const { store, deps } = await world(3);
      let on = true;
      const real = store.readChartNow.bind(store);
      vi.spyOn(store, 'readChartNow').mockImplementation(async (id) => { on = false; return real(id); });
      const update = vi.spyOn(store, 'updateImportedChart');
      const result = await runHeldCopyRefresh(deps({ gates: () => ({ ...GATES_ON, heldCopyRefresh: on }) }));
      expect(result).toMatchObject({ refreshed: 0, stopped: 'gate' });
      expect(update).not.toHaveBeenCalled();
    });

    it('a chart opened during the read is left', async () => {
      const { store, deps } = await world(1);
      let opened = false;
      const real = store.readChartNow.bind(store);
      vi.spyOn(store, 'readChartNow').mockImplementation(async (id) => { opened = true; return real(id); });
      const update = vi.spyOn(store, 'updateImportedChart');
      const open = (): OpenCharts => (opened ? { fileIds: ['f0'], chartIds: [] } : NO_OPEN_CHARTS);
      expect(await runHeldCopyRefresh(deps({ open }))).toMatchObject({ refreshed: 0, open: 1 });
      expect(update).not.toHaveBeenCalled();
    });
  });

  // An account Drive is throttling: the client has already waited out its own
  // retries (about 31 s) before the error arrives, so the rest of the pass
  // would wait that long per file for the same answer.
  describe('a rate limit that outlasted the Drive client\'s retries', () => {
    it.each([
      ['a 429', new DriveError('unknown', 'Drive 429', 429)],
      ['a 403 userRateLimitExceeded', new DriveError('quota', 'rate', 403, 'userRateLimitExceeded')],
    ])('%s on the second of twelve files stops the rest, and the next pass on the same mirror runs', async (_name, limit) => {
      const { store, mirror, deps } = await world(12);
      const real = store.updateImportedChart.bind(store);
      const update = vi.spyOn(store, 'updateImportedChart').mockImplementation(async (id, input, opts) => {
        if (id === 'f1') throw limit;
        return real(id, input, opts);
      });
      const result = await runHeldCopyRefresh(deps());

      expect(result).toMatchObject({ failed: 1, changed: 0, stopped: 'throttled' });
      // Only the writes already in flight beside it: never the other eight.
      expect(update.mock.calls.length).toBeLessThanOrEqual(4);
      expect(update.mock.calls.map((c) => c[0])).toContain('f1');
      expect(result.refreshed).toBe(update.mock.calls.length - 1);
      expect(await store.getChartText('f11').catch(() => null)).not.toBe(newText(11));
      expect(await mirror.getScore('drv:f1')).toMatchObject({ text: oldText(1), updatedAt: AT });
      expect(await mirror.getScore('drv:f11')).toMatchObject({ text: oldText(11), updatedAt: AT });

      // Not latched: the throttle passes, and a later pass writes what was left.
      update.mockRestore();
      const next = await runHeldCopyRefresh(deps({ listed: await store.listCharts() }));
      expect(next).toMatchObject({ refreshed: 12 - result.refreshed, failed: 0, stopped: null });
      for (let i = 0; i < 12; i++) expect(await store.getChartText(`f${i}`)).toBe(newText(i));
    });

    it('a rate limit on the read before a write stops the pass the same way', async () => {
      const { store, deps } = await world(8);
      vi.spyOn(store, 'readChartNow').mockRejectedValue(new DriveError('unknown', 'Drive 429', 429));
      const update = vi.spyOn(store, 'updateImportedChart');
      const result = await runHeldCopyRefresh(deps());
      expect(result).toMatchObject({ refreshed: 0, stopped: 'throttled' });
      expect(result.failed).toBeLessThanOrEqual(4);
      expect(update).not.toHaveBeenCalled();
    });

    it('a 401 beside a rate limit still latches the mirror', async () => {
      const { store, deps } = await world(8);
      // Four writes go out together; the answers come back once all four are in flight.
      let calls = 0;
      let release!: () => void;
      const allOut = new Promise<void>((r) => { release = r; });
      const update = vi.spyOn(store, 'updateImportedChart').mockImplementation(async (id) => {
        if (++calls === 4) release();
        await allOut;
        throw id === 'f0' ? new DriveError('unknown', 'Drive 429', 429) : new DriveError('unauthorized', 'no', 401);
      });
      expect(await runHeldCopyRefresh(deps())).toMatchObject({ refreshed: 0, stopped: 'refused' });
      update.mockRestore();
      expect(await runHeldCopyRefresh(deps())).toMatchObject({ refreshed: 0, failed: 0, stopped: 'refused' });
    });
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
