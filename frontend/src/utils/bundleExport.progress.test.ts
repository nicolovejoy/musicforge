// #1014: an export reports each Drive chart it reads and can be cancelled
// between charts. The bundle's own content is pinned in bundleExport.test.ts,
// which this change leaves as it was.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { unzipSync } from 'fflate';
import { InMemoryChartStore } from '@/storage/chartStore';
import type { Setlist, SetlistItem } from '@/types/setlist';
import { buildSetlistBundle, EXPORT_FAILED_MESSAGE, EXPORT_READ_TIMEOUT_MS, ExportCancelledError, isExportCancelled } from './bundleExport';

// The real hash, with a hook a test can set to act while a chart is being hashed.
const hash = vi.hoisted(() => ({ onHash: null as (() => void) | null }));
vi.mock('./bundleHash', async (orig) => {
  const actual = await orig<typeof import('./bundleHash')>();
  return { ...actual, sha256Hex: async (bytes: Uint8Array) => { hash.onHash?.(); return actual.sha256Hex(bytes); } };
});
afterEach(() => { hash.onHash = null; });

const NOW = () => '2026-10-03T12:00:00.000Z';
const NICO = { slug: 'nico', displayName: 'Nico' };

function item(over: Partial<SetlistItem>): SetlistItem {
  return { id: `i-${Math.random()}`, songTitle: 'x', concertKey: null, position: 0, octaveOffset: null, notes: null, ...over } as SetlistItem;
}

function setlist(name: string, items: SetlistItem[]): Setlist {
  return { id: 'sl-1', name, ownerId: 'u1', shares: [], createdAt: new Date(), updatedAt: new Date(), items } as Setlist;
}

/** Three held Drive charts, one catalog row, and one Drive row nobody holds. */
async function threeChartSetlist() {
  const store = new InMemoryChartStore();
  const a = await store.saveBarstockChart('Alpha', 'Title: Alpha\n| C |');
  const b = await store.saveBarstockChart('Beta', 'Title: Beta\n| F |');
  const c = await store.saveBarstockChart('Gamma', 'Title: Gamma\n| G |');
  const sl = setlist('Gig', [
    item({ songTitle: 'Alpha', songID: `drv:${a.id}` }),
    item({ songTitle: 'All of Me', songID: 'all-of-me' }),
    item({ songTitle: 'Beta', songID: `drv:${b.id}` }),
    item({ songTitle: 'Gone', songID: 'drv:not-in-my-drive' }),
    item({ songTitle: 'Gamma', songID: `drv:${c.id}` }),
    // The same file twice is read once.
    item({ songTitle: 'Alpha again', songID: `drv:${a.id}` }),
  ]);
  return { store, sl, ids: [a.id, b.id, c.id] };
}

describe('buildSetlistBundle progress and cancel (#1014)', () => {
  it('calls onProgress once per held Drive chart, with a rising count and the total', async () => {
    const { store, sl } = await threeChartSetlist();
    const onProgress = vi.fn();

    await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, onProgress });

    expect(onProgress.mock.calls).toEqual([[1, 3], [2, 3], [3, 3]]);
  });

  it('reports each chart only after its bytes were read', async () => {
    const { store, sl } = await threeChartSetlist();
    const events: string[] = [];
    const read = store.getChartText.bind(store);
    vi.spyOn(store, 'getChartText').mockImplementation(async (id) => { events.push('read'); return read(id); });

    await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, onProgress: (done) => events.push(`progress ${done}`) });

    expect(events).toEqual(['read', 'progress 1', 'read', 'progress 2', 'read', 'progress 3']);
  });

  it('a plain JSON export never calls onProgress', async () => {
    const onProgress = vi.fn();
    const sl = setlist('Friday', [item({ songTitle: 'All of Me', songID: 'all-of-me' })]);

    await buildSetlistBundle(sl, { store: new InMemoryChartStore(), publisher: null, now: NOW, onProgress });

    expect(onProgress).not.toHaveBeenCalled();
  });

  it('an abort before the second chart rejects with the cancel error and reads no further chart', async () => {
    const { store, sl, ids } = await threeChartSetlist();
    const controller = new AbortController();
    const readSpy = vi.spyOn(store, 'getChartText');
    const onProgress = vi.fn((done: number) => { if (done === 1) controller.abort(); });

    const run = buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, onProgress, signal: controller.signal });

    await expect(run).rejects.toBeInstanceOf(ExportCancelledError);
    expect(readSpy.mock.calls.map(([id]) => id)).toEqual([ids[0]]);
    expect(onProgress).toHaveBeenCalledTimes(1);
  });

  it('an abort while a chart is being read writes no chart id for that chart', async () => {
    const { store, sl } = await threeChartSetlist();
    const controller = new AbortController();
    const read = store.getChartText.bind(store);
    vi.spyOn(store, 'getChartText').mockImplementation(async (id) => { controller.abort(); return read(id); });
    const identitySpy = vi.spyOn(store, 'setChartIdentity');

    await expect(buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, signal: controller.signal })).rejects.toBeInstanceOf(ExportCancelledError);
    expect(identitySpy).not.toHaveBeenCalled();
  });

  it('an abort while a chart is being hashed writes no chart id for that chart', async () => {
    const { store, sl } = await threeChartSetlist();
    const controller = new AbortController();
    hash.onHash = () => controller.abort();
    const identitySpy = vi.spyOn(store, 'setChartIdentity');

    await expect(buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, signal: controller.signal })).rejects.toBeInstanceOf(ExportCancelledError);
    expect(identitySpy).not.toHaveBeenCalled();
  });

  it('a signal already aborted reads no chart at all', async () => {
    const { store, sl } = await threeChartSetlist();
    const controller = new AbortController();
    controller.abort();
    const readSpy = vi.spyOn(store, 'getChartText');

    await expect(buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, signal: controller.signal })).rejects.toBeInstanceOf(ExportCancelledError);
    expect(readSpy).not.toHaveBeenCalled();
  });

  it('the cancel error can be told apart from a failure', async () => {
    expect(isExportCancelled(new ExportCancelledError())).toBe(true);
    expect(isExportCancelled(new Error('Drive said no'))).toBe(false);
    expect(isExportCancelled(new DOMException('Aborted', 'AbortError'))).toBe(false);
    expect(isExportCancelled(undefined)).toBe(false);
  });

  it('a failed chart read still rejects with its own error, not the cancel error', async () => {
    const { store, sl } = await threeChartSetlist();
    vi.spyOn(store, 'getChartText').mockRejectedValue(new Error('Drive said no'));

    const run = buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, onProgress: vi.fn(), signal: new AbortController().signal });

    await expect(run).rejects.toThrow('Drive said no');
  });

  describe('a read that never settles (#1035)', () => {
    const never = <T,>() => new Promise<T>(() => {});
    afterEach(() => { vi.useRealTimers(); });

    it('Cancel ends a hung text read: the run rejects with the cancel error and the read’s signal aborts', async () => {
      const { store, sl } = await threeChartSetlist();
      const controller = new AbortController();
      const signals: (AbortSignal | undefined)[] = [];
      vi.spyOn(store, 'getChartText').mockImplementation((_id, opts) => { signals.push(opts?.signal); return never<string>(); });
      const identitySpy = vi.spyOn(store, 'setChartIdentity');

      const run = buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, signal: controller.signal });
      await vi.waitFor(() => expect(signals).toHaveLength(1));
      expect(signals[0]!.aborted).toBe(false);
      controller.abort();

      await expect(run).rejects.toBeInstanceOf(ExportCancelledError);
      expect(signals[0]!.aborted).toBe(true);
      expect(signals).toHaveLength(1);
      expect(identitySpy).not.toHaveBeenCalled();
    });

    it('Cancel ends a hung PDF read too', async () => {
      const store = new InMemoryChartStore();
      const pdf = await store.uploadPdf('Scan', new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
      const sl = setlist('Gig', [item({ songTitle: 'Scan', songID: `drv:${pdf.id}` })]);
      const controller = new AbortController();
      const signals: (AbortSignal | undefined)[] = [];
      vi.spyOn(store, 'getPdfBlob').mockImplementation((_id, opts) => { signals.push(opts?.signal); return never<Blob>(); });

      const run = buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, signal: controller.signal });
      await vi.waitFor(() => expect(signals).toHaveLength(1));
      controller.abort();

      await expect(run).rejects.toBeInstanceOf(ExportCancelledError);
      expect(signals[0]!.aborted).toBe(true);
    });

    it('never cancelled, it ends by itself after 5 minutes with the failure message, and reads no further chart', async () => {
      const { store, sl } = await threeChartSetlist();
      vi.useFakeTimers();
      const signals: (AbortSignal | undefined)[] = [];
      vi.spyOn(store, 'getChartText').mockImplementation((_id, opts) => { signals.push(opts?.signal); return never<string>(); });
      const onProgress = vi.fn();

      const run = buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, onProgress, signal: new AbortController().signal });
      const settled = vi.fn();
      run.catch(settled);

      // A read still going after one minute has not failed: a large scanned
      // PDF on a slow link takes that long (ruled 2026-11-21).
      await vi.advanceTimersByTimeAsync(60_000);
      expect(settled).not.toHaveBeenCalled();
      expect(signals[0]!.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(5 * 60_000 - 60_000 - 1);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);

      expect(EXPORT_READ_TIMEOUT_MS).toBe(5 * 60_000);
      expect(settled).toHaveBeenCalledTimes(1);
      const error = settled.mock.calls[0][0] as Error;
      expect(error.message).toBe(EXPORT_FAILED_MESSAGE);
      expect(EXPORT_FAILED_MESSAGE).toBe('Export failed');
      expect(isExportCancelled(error)).toBe(false);
      expect(signals).toHaveLength(1);
      expect(signals[0]!.aborted).toBe(true);
      expect(onProgress).not.toHaveBeenCalled();
    });

    it('the 5 minutes are per chart: a slow read that comes back does not count against the next', async () => {
      const { store, sl } = await threeChartSetlist();
      // Hashing between reads is real async work: only the timers are faked.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const realTick = () => new Promise<void>((resolve) => setImmediate(resolve));
      // Each read is inside the limit; the three together are well past it.
      const SLOW_READ_MS = 200_000;
      const read = store.getChartText.bind(store);
      const readSpy = vi.spyOn(store, 'getChartText').mockImplementation(async (id) => {
        await new Promise((resolve) => setTimeout(resolve, SLOW_READ_MS));
        return read(id);
      });

      const run = buildSetlistBundle(sl, { store, publisher: NICO, now: NOW });
      for (let chart = 1; chart <= 3; chart++) {
        while (readSpy.mock.calls.length < chart) await realTick();
        await vi.advanceTimersByTimeAsync(SLOW_READ_MS);
      }

      await expect(run).resolves.toHaveProperty('zip');
      expect(vi.getTimerCount()).toBe(0);
    });

    it('Cancel ends a hung Drive listing', async () => {
      const { store, sl } = await threeChartSetlist();
      const controller = new AbortController();
      const listSpy = vi.spyOn(store, 'listCharts').mockImplementation(() => never());
      const readSpy = vi.spyOn(store, 'getChartText');

      const run = buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, signal: controller.signal });
      await vi.waitFor(() => expect(listSpy).toHaveBeenCalledTimes(1));
      controller.abort();

      await expect(run).rejects.toBeInstanceOf(ExportCancelledError);
      expect(readSpy).not.toHaveBeenCalled();
    });
  });

  it('with progress and a signal that never aborts, the bundle holds what it holds without them', async () => {
    const plain = await threeChartSetlist();
    const watched = await threeChartSetlist();
    // The in-memory store numbers its files, so both stores hold the same ids.
    expect(watched.ids).toEqual(plain.ids);
    const fixedIds = (sl: Setlist) => ({ ...sl, items: sl.items.map((it, i) => ({ ...it, id: `item-${i}` })) });

    const before = await buildSetlistBundle(fixedIds(plain.sl), { store: plain.store, publisher: NICO, now: NOW });
    const after = await buildSetlistBundle(fixedIds(watched.sl), { store: watched.store, publisher: NICO, now: NOW, onProgress: vi.fn(), signal: new AbortController().signal });

    if (!('zip' in before) || !('zip' in after)) throw new Error('expected two zips');
    expect(after.fileName).toBe(before.fileName);
    const a = unzipSync(before.zip);
    const b = unzipSync(after.zip);
    expect(Object.keys(b)).toEqual(Object.keys(a));
    for (const path of Object.keys(a)) {
      if (path.startsWith('setlists/')) {
        // exportedAt is the wall clock in the setlist JSON; everything else must match.
        const strip = (bytes: Uint8Array) => ({ ...JSON.parse(new TextDecoder().decode(bytes)), exportedAt: '' });
        expect(strip(b[path])).toEqual(strip(a[path]));
      } else {
        expect(Array.from(b[path])).toEqual(Array.from(a[path]));
      }
    }
  });
});
