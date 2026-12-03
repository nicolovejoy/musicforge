import { describe, it, expect, vi, afterEach } from 'vitest';
import { InMemoryChartStore } from './chartStore';
import { InMemoryScoreMirror } from './scoreMirror';
import { syncMirror } from './mirrorSync';

const bytes = (s: string) => new TextEncoder().encode(s);

async function seeded() {
  const store = new InMemoryChartStore();
  const a = await store.saveImportedChart({ title: 'A', format: 'lilypond', bytes: bytes('a-src'), identity: { chartId: 'eric/a', sha256: 'h-a' } });
  const b = await store.saveImportedChart({ title: 'B', format: 'barstock', bytes: bytes('b-src'), identity: { chartId: 'eric/b', sha256: 'h-b' } });
  const c = await store.saveImportedChart({ title: 'C', format: 'lilypond', bytes: bytes('c-src'), identity: {} });
  return { store, a, b, c };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('syncMirror', () => {
  it('fetches only what planMirrorSync says and drops the rest', async () => {
    const { store, a, b, c } = await seeded();
    const mirror = new InMemoryScoreMirror();
    await mirror.putScores([
      { key: `drv:${a.id}`, chartId: 'eric/a', fileId: a.id, form: 'lilypond', version: 'h-a', updatedAt: a.updatedAt, text: 'cached' },
      { key: 'drv:gone', fileId: 'gone', form: 'lilypond', version: '', updatedAt: 'x', text: 'old' },
    ]);
    const spy = vi.spyOn(store, 'getChartText');
    const r = await syncMirror(store, mirror, await store.listCharts());
    expect(r).toMatchObject({ fetched: 2, dropped: 1 });
    // The mirror keys it wrote, for the stamp pass (#916).
    expect([...r.fetchedKeys].sort()).toEqual([`drv:${b.id}`, `drv:${c.id}`].sort());
    expect(spy.mock.calls.map(x => x[0]).sort()).toEqual([b.id, c.id].sort());
    expect((await mirror.getScore(`drv:${a.id}`))!.text).toBe('cached');
    expect(await mirror.getScore('drv:gone')).toBeUndefined();
    expect(await mirror.getScore(`drv:${b.id}`)).toMatchObject({ chartId: 'eric/b', fileId: b.id, form: 'barstock', version: 'h-b', text: 'b-src', updatedAt: b.updatedAt });
    expect(await mirror.getScore(`drv:${c.id}`)).toMatchObject({ form: 'lilypond', version: '', text: 'c-src' });
  });

  it('a getChartText failure skips that chart and the rest still sync', async () => {
    const { store, a, b } = await seeded();
    const mirror = new InMemoryScoreMirror();
    const real = store.getChartText.bind(store);
    vi.spyOn(store, 'getChartText').mockImplementation(async id => {
      if (id === a.id) throw new Error('boom');
      return real(id);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await syncMirror(store, mirror, await store.listCharts());
    expect(r.fetched).toBe(2);
    expect(await mirror.getScore(`drv:${a.id}`)).toBeUndefined();
    expect(await mirror.getScore(`drv:${b.id}`)).toBeDefined();
    expect(b.id).toBeDefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('a pending score its listing lacks survives the sync; a stale pending one is dropped', async () => {
    const { store } = await seeded();
    const mirror = new InMemoryScoreMirror();
    const pending = (id: string, since: string) =>
      ({ key: `drv:${id}`, chartId: `eric/${id}`, fileId: id, form: 'lilypond' as const, version: 'h', updatedAt: '', text: 'src', pendingSince: since });
    await mirror.putScores([
      pending('fresh', new Date().toISOString()),
      pending('stale', new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()),
    ]);
    const r = await syncMirror(store, mirror, await store.listCharts());
    expect(r.dropped).toBe(1);
    expect(await mirror.getScore('drv:fresh')).toBeDefined();
    expect(await mirror.getScore('drv:stale')).toBeUndefined();
  });

  it('keeps the bundle-written baseOctave and release when the version is unchanged', async () => {
    const { store, a } = await seeded();
    const mirror = new InMemoryScoreMirror();
    await mirror.putScores([{ key: `drv:${a.id}`, chartId: 'eric/a', fileId: a.id, form: 'lilypond', version: 'h-a', updatedAt: 'older', text: 'a-src', baseOctave: 1, release: 7 }]);
    await syncMirror(store, mirror, await store.listCharts());
    expect(await mirror.getScore(`drv:${a.id}`)).toMatchObject({ baseOctave: 1, release: 7, updatedAt: a.updatedAt });
  });

  it('the fill writes through fillScore with no separate mirror read (where a bundle write used to fall between read and write), and a bundle write during the text fetch keeps its fields (Task 2.10)', async () => {
    const { store, a } = await seeded();
    const mirror = new InMemoryScoreMirror();
    const bundled = { key: `drv:${a.id}`, chartId: 'eric/a', fileId: a.id, form: 'lilypond' as const, version: 'h-a', updatedAt: a.updatedAt, text: 'a-src', baseOctave: 1, includeVersion: 'iv1' };
    // The import writes the same file while the fill fetches its text.
    const realText = store.getChartText.bind(store);
    vi.spyOn(store, 'getChartText').mockImplementation(async (id) => {
      const text = await realText(id);
      if (id === a.id) await mirror.putScores([bundled]);
      return text;
    });
    // What this pins: no separate read between the download and the write. The
    // read and write happen together inside fillScore (one IndexedDB
    // transaction, pinned in scoreMirror.test.ts), so there is no gap left for
    // an import's write. The one getScore is the seed check before the download.
    const getScore = vi.spyOn(mirror, 'getScore');
    const fillScore = vi.spyOn(mirror, 'fillScore');
    const text = vi.mocked(store.getChartText);
    await syncMirror(store, mirror, (await store.listCharts()).filter((c) => c.id === a.id));
    expect(getScore).toHaveBeenCalledTimes(1);
    expect(getScore.mock.invocationCallOrder[0]).toBeLessThan(text.mock.invocationCallOrder[0]);
    expect(fillScore).toHaveBeenCalledTimes(1);
    getScore.mockRestore();
    expect(await mirror.getScore(`drv:${a.id}`)).toMatchObject({ baseOctave: 1, includeVersion: 'iv1', text: 'a-src' });
  });

  it('mirrors an edited copy and the pristine copy of one chart id side by side', async () => {
    const store = new InMemoryChartStore();
    const pristine = await store.saveImportedChart({ title: 'X', format: 'lilypond', bytes: bytes('pristine'), identity: { chartId: 'eric/x', sha256: 'h-x' } });
    const edited = await store.saveImportedChart({ title: 'X (mine)', format: 'lilypond', bytes: bytes('edited'), identity: { chartId: 'eric/x' } });
    const mirror = new InMemoryScoreMirror();
    expect(await syncMirror(store, mirror, await store.listCharts())).toMatchObject({ fetched: 2, dropped: 0 });
    expect((await mirror.findByChartId('eric/x')).map(s => [s.fileId, s.text])).toEqual([[pristine.id, 'pristine'], [edited.id, 'edited']]);
  });

  it('never throws when the mirror fails', async () => {
    const { store } = await seeded();
    const mirror = new InMemoryScoreMirror();
    vi.spyOn(mirror, 'listHeads').mockRejectedValue(new Error('idb'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(syncMirror(store, mirror, await store.listCharts())).resolves.toEqual({ fetched: 0, dropped: 0, fetchedKeys: [] });
  });
});

describe('syncMirror concurrency', () => {
  it('runs one pass at a time per mirror and coalesces overlapping calls', async () => {
    const { store } = await seeded();
    const mirror = new InMemoryScoreMirror();
    const listed = await store.listCharts();
    const spy = vi.spyOn(store, 'getChartText');
    const p1 = syncMirror(store, mirror, listed);
    const p2 = syncMirror(store, mirror, listed);
    const p3 = syncMirror(store, mirror, listed);
    await Promise.all([p1, p2, p3]);
    expect(spy).toHaveBeenCalledTimes(3); // three charts once; the reruns find them current
  });

  it('a sync that fetches nothing reports no keys', async () => {
    const { store } = await seeded();
    const mirror = new InMemoryScoreMirror();
    const listed = await store.listCharts();
    await syncMirror(store, mirror, listed);
    await expect(syncMirror(store, mirror, listed)).resolves.toEqual({ fetched: 0, dropped: 0, fetchedKeys: [] });
  });

  it('coalesced syncs report the union of the keys their passes fetched (#916)', async () => {
    const { store, a, b, c } = await seeded();
    const mirror = new InMemoryScoreMirror();
    const listed = await store.listCharts();
    // The first pass sees only A; the list coalesced behind it has all three.
    const p1 = syncMirror(store, mirror, listed.filter((x) => x.id === a.id));
    const p2 = syncMirror(store, mirror, listed);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r2).toBe(r1);
    expect(r1.fetched).toBe(3);
    expect([...r1.fetchedKeys].sort()).toEqual([a, b, c].map((x) => `drv:${x.id}`).sort());
  });

  it('a key fetched by two coalesced passes is reported once', async () => {
    const { store, a } = await seeded();
    const mirror = new InMemoryScoreMirror();
    const [listedA] = (await store.listCharts()).filter((x) => x.id === a.id);
    const p1 = syncMirror(store, mirror, [listedA]);
    const p2 = syncMirror(store, mirror, [{ ...listedA, updatedAt: '2099-01-01T00:00:00.000Z' }]);
    const [r] = await Promise.all([p1, p2]);
    expect(r.fetched).toBe(2);
    expect(r.fetchedKeys).toEqual([`drv:${a.id}`]);
  });

  it('skips a planned download the mirror came to hold meanwhile (the release seed), not counting it as fetched', async () => {
    const { store, charts, spy, start } = await pooled(6);
    const mirror = new InMemoryScoreMirror();
    const running = syncMirror(store, mirror, charts);
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(4));
    // Charts 5 and 6 land at the listed version and updatedAt while 1 to 4 download.
    await mirror.putScores(charts.slice(4).map((c) => ({
      key: `drv:${c.id}`, chartId: c.chartId, fileId: c.id, form: 'lilypond' as const, version: c.sha256!, updatedAt: c.updatedAt, text: 'seeded',
    })));
    start.releaseAll();
    const done = await running;
    expect(done).toMatchObject({ fetched: 4, dropped: 0 });
    expect([...done.fetchedKeys].sort()).toEqual(charts.slice(0, 4).map((c) => `drv:${c.id}`).sort());
    expect(spy).toHaveBeenCalledTimes(4);
    expect((await mirror.getScore(`drv:${charts[5].id}`))!.text).toBe('seeded');
  });
});

/** `n` charts; getChartText waits until released, tracking how many are in flight. */
async function pooled(n: number, failId?: (id: string, i: number) => boolean) {
  const store = new InMemoryChartStore();
  for (let i = 0; i < n; i++) {
    await store.saveImportedChart({ title: `S${i}`, format: 'lilypond', bytes: bytes(`src-${i}`), identity: { chartId: `eric/s${i}`, sha256: `h-${i}` } });
  }
  const charts = await store.listCharts();
  const real = store.getChartText.bind(store);
  const startedIds: string[] = [];
  const waiting: Array<() => void> = [];
  let open = false;
  let inFlight = 0;
  const stats = { max: 0 };
  const spy = vi.spyOn(store, 'getChartText').mockImplementation(async (id) => {
    startedIds.push(id);
    inFlight++; stats.max = Math.max(stats.max, inFlight);
    if (!open) await new Promise<void>((r) => waiting.push(r));
    inFlight--;
    if (failId?.(id, startedIds.length - 1)) throw new Error('boom');
    return real(id);
  });
  const start = {
    releaseOne: () => waiting.shift()?.(),
    releaseAll: () => { open = true; while (waiting.length) waiting.shift()!(); },
  };
  return { store, charts, spy, start, startedIds, stats };
}

describe('syncMirror pool (Fix B)', () => {
  it('keeps at most 4 downloads in flight and mirrors all 10', async () => {
    const { store, charts, start, startedIds, stats } = await pooled(10);
    const mirror = new InMemoryScoreMirror();
    const running = syncMirror(store, mirror, charts);
    await vi.waitFor(() => expect(startedIds).toHaveLength(4));
    start.releaseOne(); // one finishes, one more starts: still 4
    await vi.waitFor(() => expect(startedIds).toHaveLength(5));
    start.releaseAll();
    await expect(running).resolves.toMatchObject({ fetched: 10, dropped: 0 });
    expect(stats.max).toBe(4);
    expect(await mirror.listHeads()).toHaveLength(10);
  });

  it('one failing download skips only that chart', async () => {
    const { store, charts, start } = await pooled(6, (_id, i) => i === 2);
    const mirror = new InMemoryScoreMirror();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    start.releaseAll();
    await expect(syncMirror(store, mirror, charts)).resolves.toMatchObject({ fetched: 5, dropped: 0 });
    expect(await mirror.listHeads()).toHaveLength(5);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Could not mirror chart'), expect.any(Error));
  });
});

describe('syncMirror cancellation (Task 3.5)', () => {
  /** A store whose first getChartText waits for `release`. */
  async function gated() {
    const s = await seeded();
    const real = s.store.getChartText.bind(s.store);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let started!: () => void;
    const firstStarted = new Promise<void>((r) => { started = r; });
    const spy = vi.spyOn(s.store, 'getChartText').mockImplementation(async (id) => {
      if (spy.mock.calls.length === 1) { started(); await gate; }
      return real(id);
    });
    return { ...s, spy, release, firstStarted };
  }

  it('an aborted sync starts no new download and resolves with what finished', async () => {
    const { store, charts, spy, start, startedIds } = await pooled(10);
    const mirror = new InMemoryScoreMirror();
    const ac = new AbortController();
    const running = syncMirror(store, mirror, charts, { signal: ac.signal });
    await vi.waitFor(() => expect(startedIds).toHaveLength(4));
    ac.abort();
    start.releaseAll();
    // The four in flight finish; the other six never start.
    const done = await running;
    expect(done).toMatchObject({ fetched: 4, dropped: 0 });
    expect([...done.fetchedKeys].sort()).toEqual(charts.slice(0, 4).map((c) => `drv:${c.id}`).sort());
    expect(spy).toHaveBeenCalledTimes(4);
    expect(await mirror.listHeads()).toHaveLength(4);
  });

  it('an abort during the pre-download mirror read starts no download', async () => {
    const { store } = await seeded();
    const mirror = new InMemoryScoreMirror();
    const spy = vi.spyOn(store, 'getChartText');
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const reads = vi.spyOn(mirror, 'getScore').mockImplementation(async () => { await gate; return undefined; });
    const ac = new AbortController();
    const running = syncMirror(store, mirror, await store.listCharts(), { signal: ac.signal });
    await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(3));
    ac.abort();
    release();
    await expect(running).resolves.toMatchObject({ fetched: 0, dropped: 0 });
    expect(spy).not.toHaveBeenCalled();
  });

  it('an already-aborted signal does nothing and resolves', async () => {
    const { store } = await seeded();
    const mirror = new InMemoryScoreMirror();
    const heads = vi.spyOn(mirror, 'listHeads');
    const spy = vi.spyOn(store, 'getChartText');
    const ac = new AbortController();
    ac.abort();
    await expect(syncMirror(store, mirror, await store.listCharts(), { signal: ac.signal })).resolves.toEqual({ fetched: 0, dropped: 0, fetchedKeys: [] });
    expect(heads).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });

  it('a re-list coalesced behind an aborted pass runs under its own signal', async () => {
    const { store, spy, release, firstStarted } = await gated();
    const mirror = new InMemoryScoreMirror();
    const listed = await store.listCharts();
    const ac = new AbortController();
    const first = syncMirror(store, mirror, listed, { signal: ac.signal });
    await firstStarted;
    const second = syncMirror(store, mirror, listed); // a newer sync, not aborted
    ac.abort();
    release();
    const done = await second;
    expect(await first).toBe(done);
    expect(done).toMatchObject({ fetched: 3, dropped: 0 });
    expect([...done.fetchedKeys].sort()).toEqual(listed.map((c) => `drv:${c.id}`).sort());
    expect(spy).toHaveBeenCalledTimes(3);
  });
});
