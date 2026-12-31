// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

const hosted = vi.hoisted(() => [{ title: 'A', song_id: 'a', chart_id: 'eric/a', default_key: 'c', format: 'lilypond' }]);
vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), onSnapshot: vi.fn(() => () => {}), query: vi.fn(), where: vi.fn() }));
vi.mock('@/services/catalogCache', () => ({ getCachedCatalog: vi.fn(async () => null), putCachedCatalog: vi.fn(async () => {}) }));
vi.mock('@/services/api', () => ({ api: { getCatalog: vi.fn(async () => ({ songs: hosted, providers: {} })) } }));

import { InMemoryChartStore } from '@/storage/chartStore';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { noteMirrorWrites } from '@/storage/mirrorWrites';
import { MirrorProvider } from '@/contexts/MirrorContext';
import { RenderSwitchContext } from '@/contexts/RenderSwitchContext';

const storage = vi.hoisted(() => ({
  status: 'connected', version: 0, error: null, connect: vi.fn(), disconnect: vi.fn(), mutate: vi.fn(), store: null as unknown,
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));
const auth = vi.hoisted(() => ({ user: { uid: 'uid-1' } as { uid: string } | null }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));

import { useCatalog } from './useCatalog';
import { SEED_WAIT_MS, type MirrorSeed } from '@/utils/includeFillLogic';
import type { Instrument } from '@/types/catalog';

const instrument: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };

async function storeWithA() {
  const store = new InMemoryChartStore();
  const saved = await store.saveImportedChart({ title: 'A', format: 'lilypond', bytes: new TextEncoder().encode('src'), identity: { chartId: 'eric/a' } });
  storage.store = store;
  return saved;
}

describe('useCatalog mirror feed', () => {
  it('fills the mirror from the Drive list', async () => {
    const saved = await storeWithA();
    const mirror = new InMemoryScoreMirror();
    const wrapper = ({ children }: { children: ReactNode }) => <MirrorProvider mirror={mirror}>{children}</MirrorProvider>;
    renderHook(() => useCatalog(instrument), { wrapper });
    await waitFor(async () => expect(await mirror.getScore(`drv:${saved.id}`)).toMatchObject({ chartId: 'eric/a', fileId: saved.id, text: 'src' }));
  });

  it('hands the held copy refresh the listing only once its sync has completed, with the count', async () => {
    auth.user = { uid: 'uid-1' };
    const saved = await storeWithA();
    const store = storage.store as InMemoryChartStore;
    const real = store.getChartText.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const getText = vi.spyOn(store, 'getChartText').mockImplementation(async (id) => { await gate; return real(id); });
    const mirror = new InMemoryScoreMirror();
    const wrapper = ({ children }: { children: ReactNode }) => <MirrorProvider mirror={mirror}>{children}</MirrorProvider>;
    const seen: Array<{ listed: boolean; count: number }> = [];
    const { result } = renderHook(() => {
      const c = useCatalog(instrument);
      seen.push({ listed: c.syncedDriveCharts !== null, count: c.mirrorSyncs.count });
      return c;
    }, { wrapper });
    // Drive has listed and the sync is downloading.
    await waitFor(() => expect(getText).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.driveListed).toBe(true));
    expect(result.current.syncedDriveCharts).toBeNull();
    release();
    await waitFor(() => expect(result.current.syncedDriveCharts?.map((c) => c.id)).toEqual([saved.id]));
    // One step: never a listing without its sync, nor the count without the listing.
    expect(seen.every((s) => s.listed === (s.count === 1))).toBe(true);
  });

  it.each([
    ['a sign-out', null],
    ['a uid change', { uid: 'uid-2' }],
  ])('%s aborts the running sync before its next download (Task 3.5)', async (_label, nextUser) => {
    auth.user = { uid: 'uid-1' };
    const store = new InMemoryChartStore();
    for (const title of ['A', 'B', 'C', 'D', 'E', 'F']) {
      await store.saveImportedChart({ title, format: 'lilypond', bytes: new TextEncoder().encode(title), identity: {} });
    }
    storage.store = store;
    const real = store.getChartText.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const spy = vi.spyOn(store, 'getChartText').mockImplementation(async (id) => {
      if (spy.mock.calls.length <= 4) await gate; // the pool's four first downloads
      return real(id);
    });
    const mirror = new InMemoryScoreMirror();
    const wrapper = ({ children }: { children: ReactNode }) => <MirrorProvider mirror={mirror}>{children}</MirrorProvider>;
    const { rerender } = renderHook(() => useCatalog(instrument), { wrapper });
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(4));

    auth.user = nextUser;
    rerender();
    release();
    await waitFor(async () => expect(await mirror.listHeads()).toHaveLength(4));
    // Let any further fetch the pass would have made land.
    await new Promise((r) => setTimeout(r, 20));
    expect(spy).toHaveBeenCalledTimes(4);
    auth.user = { uid: 'uid-1' };
  });
});

describe('useCatalog on the render switch', () => {
  it('keeps both rows off the switch, even with a mirror up', async () => {
    await storeWithA();
    const wrapper = ({ children }: { children: ReactNode }) => <MirrorProvider mirror={new InMemoryScoreMirror()}>{children}</MirrorProvider>;
    const { result } = renderHook(() => useCatalog(instrument), { wrapper });
    await waitFor(() => expect(result.current.catalog.filter((s) => s.title === 'A')).toHaveLength(2));
  });

  it('Drive wins over hosted for the same id on the switch', async () => {
    const saved = await storeWithA();
    const wrapper = ({ children }: { children: ReactNode }) => <RenderSwitchContext.Provider value>{children}</RenderSwitchContext.Provider>;
    const { result } = renderHook(() => useCatalog(instrument), { wrapper });
    await waitFor(() => expect(result.current.catalog.filter((s) => s.title === 'A').map((s) => s.song_id)).toEqual([`drv:${saved.id}`]));
  });
});

describe('useCatalog seed gate (fresh-device fill)', () => {
  const mirrorWrapper = (mirror: InMemoryScoreMirror) =>
    ({ children }: { children: ReactNode }) => <MirrorProvider mirror={mirror}>{children}</MirrorProvider>;
  async function gatedStore() {
    auth.user = { uid: 'uid-1' };
    await storeWithA();
    const store = storage.store as InMemoryChartStore;
    return vi.spyOn(store, 'getChartText');
  }

  it('plans the sync only after the seed settles, and hands the seed the listing', async () => {
    const getText = await gatedStore();
    let settle!: () => void;
    const seedMirror = vi.fn<MirrorSeed>(() => new Promise<void>((r) => { settle = r; }));
    const mirror = new InMemoryScoreMirror();
    renderHook(() => useCatalog(instrument, { seedMirror }), { wrapper: mirrorWrapper(mirror) });
    await waitFor(() => expect(seedMirror).toHaveBeenCalledTimes(1));
    const listing = seedMirror.mock.calls[0][0];
    expect(listing.mirror).toBe(mirror);
    expect(listing.listed.map((c) => c.title)).toEqual(['A']);
    expect(listing.signal?.aborted).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(getText).not.toHaveBeenCalled();
    settle();
    await waitFor(() => expect(getText).toHaveBeenCalledTimes(1));
  });

  it('starts the sync after SEED_WAIT_MS when the seed never settles', async () => {
    vi.useFakeTimers();
    try {
      const getText = await gatedStore();
      const seedMirror = vi.fn<MirrorSeed>(() => new Promise<void>(() => {}));
      renderHook(() => useCatalog(instrument, { seedMirror }), { wrapper: mirrorWrapper(new InMemoryScoreMirror()) });
      await vi.advanceTimersByTimeAsync(0);
      expect(seedMirror).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(SEED_WAIT_MS - 1);
      expect(getText).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(getText).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a listing replaced while it waits on the seed never syncs its stale list', async () => {
    const getText = await gatedStore();
    const store = storage.store as InMemoryChartStore;
    const [a] = await store.listCharts();
    let settle!: () => void;
    const pending = new Promise<void>((r) => { settle = r; });
    // Both listings wait on the one running fill (useReleaseSeed hands a re-list the same promise).
    const seedMirror = vi.fn<MirrorSeed>(() => pending);
    const mirror = new InMemoryScoreMirror();
    const { rerender } = renderHook(() => useCatalog(instrument, { seedMirror }), { wrapper: mirrorWrapper(mirror) });
    await waitFor(() => expect(seedMirror).toHaveBeenCalledTimes(1));

    await store.deleteChart(a.id);
    const b = await store.saveImportedChart({ title: 'B', format: 'lilypond', bytes: new TextEncoder().encode('b'), identity: {} });
    storage.version += 1;
    rerender();
    await waitFor(() => expect(seedMirror).toHaveBeenCalledTimes(2));
    settle();
    await waitFor(async () => expect(await mirror.getScore(`drv:${b.id}`)).toMatchObject({ text: 'b' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(getText.mock.calls.map((c) => c[0])).toEqual([b.id]);
  });

  it('starts the sync at once when the seed declines (decision not fill)', async () => {
    const getText = await gatedStore();
    const seedMirror = vi.fn<MirrorSeed>(() => null);
    renderHook(() => useCatalog(instrument, { seedMirror }), { wrapper: mirrorWrapper(new InMemoryScoreMirror()) });
    await waitFor(() => expect(getText).toHaveBeenCalledTimes(1));
    expect(seedMirror).toHaveBeenCalledTimes(1);
  });
});

describe('useCatalog mirror sync signal (#916)', () => {
  it('counts completed syncs and logs the keys each fetched; both restart with the mirror', async () => {
    auth.user = { uid: 'uid-1' };
    const saved = await storeWithA();
    const store = storage.store as InMemoryChartStore;
    let mirror = new InMemoryScoreMirror();
    const wrapper = ({ children }: { children: ReactNode }) => <MirrorProvider mirror={mirror}>{children}</MirrorProvider>;
    const { result, rerender } = renderHook(() => useCatalog(instrument), { wrapper });
    expect(result.current.mirrorSyncs).toEqual({ count: 0, fetchedKeys: [] });
    await waitFor(() => expect(result.current.mirrorSyncs).toEqual({ count: 1, fetchedKeys: [`drv:${saved.id}`] }));

    // A re-list that fetches nothing: the count moves, the log does not.
    const before = result.current.mirrorSyncs.fetchedKeys;
    storage.version += 1;
    rerender();
    await waitFor(() => expect(result.current.mirrorSyncs.count).toBe(2));
    expect(result.current.mirrorSyncs.fetchedKeys).toBe(before);

    // A new chart: its key joins the log.
    const b = await store.saveImportedChart({ title: 'B', format: 'lilypond', bytes: new TextEncoder().encode('b'), identity: {} });
    storage.version += 1;
    rerender();
    await waitFor(() => expect(result.current.mirrorSyncs).toEqual({ count: 3, fetchedKeys: [`drv:${saved.id}`, `drv:${b.id}`] }));

    // Another mirror (a new uid): none until its own first sync, which logs only its own fetches.
    mirror = new InMemoryScoreMirror();
    rerender();
    expect(result.current.mirrorSyncs).toEqual({ count: 0, fetchedKeys: [] });
    await waitFor(() => expect(result.current.mirrorSyncs.count).toBe(1));
    expect([...result.current.mirrorSyncs.fetchedKeys].sort()).toEqual([`drv:${saved.id}`, `drv:${b.id}`].sort());
  });

  it('a listing replaced while its sync runs: the keys are logged once, the count once', async () => {
    auth.user = { uid: 'uid-1' };
    const saved = await storeWithA();
    const store = storage.store as InMemoryChartStore;
    const real = store.getChartText.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const getText = vi.spyOn(store, 'getChartText').mockImplementation(async (id) => { await gate; return real(id); });
    const listCharts = vi.spyOn(store, 'listCharts');
    const mirror = new InMemoryScoreMirror();
    const wrapper = ({ children }: { children: ReactNode }) => <MirrorProvider mirror={mirror}>{children}</MirrorProvider>;
    const { result, rerender } = renderHook(() => useCatalog(instrument), { wrapper });
    await waitFor(() => expect(getText).toHaveBeenCalledTimes(1));
    // A Drive change re-lists; its sync is coalesced into the running one.
    storage.version += 1;
    rerender();
    await waitFor(() => expect(listCharts).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 10));
    release();
    await waitFor(() => expect(result.current.mirrorSyncs.count).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current.mirrorSyncs).toEqual({ count: 1, fetchedKeys: [`drv:${saved.id}`] });
  });

  it('keeps the keys of a sync whose listing was replaced before a newer one synced', async () => {
    auth.user = { uid: 'uid-1' };
    const saved = await storeWithA();
    const store = storage.store as InMemoryChartStore;
    const real = store.getChartText.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const getText = vi.spyOn(store, 'getChartText').mockImplementation(async (id) => { await gate; return real(id); });
    // The second listing answers only after the first sync has finished.
    const realList = store.listCharts.bind(store);
    let answer!: () => void;
    const held = new Promise<void>((r) => { answer = r; });
    const listCharts = vi.spyOn(store, 'listCharts').mockImplementation(async () => {
      if (listCharts.mock.calls.length > 1) await held;
      return realList();
    });
    const mirror = new InMemoryScoreMirror();
    const wrapper = ({ children }: { children: ReactNode }) => <MirrorProvider mirror={mirror}>{children}</MirrorProvider>;
    const { result, rerender } = renderHook(() => useCatalog(instrument), { wrapper });
    await waitFor(() => expect(getText).toHaveBeenCalledTimes(1));
    storage.version += 1;
    rerender();
    await waitFor(() => expect(listCharts).toHaveBeenCalledTimes(2));
    release();
    // Not a completed sync of the current listing, yet the fetched key is not lost.
    await waitFor(() => expect(result.current.mirrorSyncs).toEqual({ count: 0, fetchedKeys: [`drv:${saved.id}`] }));
    answer();
    await waitFor(() => expect(result.current.mirrorSyncs).toEqual({ count: 1, fetchedKeys: [`drv:${saved.id}`] }));
    expect(getText).toHaveBeenCalledTimes(1);
  });

  it('keys written into the mirror outside a sync (a bundle import) join the log at the next sync', async () => {
    auth.user = { uid: 'uid-1' };
    const saved = await storeWithA();
    const mirror = new InMemoryScoreMirror();
    const wrapper = ({ children }: { children: ReactNode }) => <MirrorProvider mirror={mirror}>{children}</MirrorProvider>;
    const { result, rerender } = renderHook(() => useCatalog(instrument), { wrapper });
    await waitFor(() => expect(result.current.mirrorSyncs.count).toBe(1));
    noteMirrorWrites(mirror, ['drv:imported']);
    storage.version += 1;
    rerender();
    await waitFor(() => expect(result.current.mirrorSyncs).toEqual({ count: 2, fetchedKeys: [`drv:${saved.id}`, 'drv:imported'] }));
  });
});
