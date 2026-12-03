// @vitest-environment happy-dom
//
// useCatalog on VITE_CATALOG_SOURCE=firestore (retire Fly, lane 2): the rows
// come from the publishedSongs listener and the providers from
// catalogMeta/current, through subscribeFirestoreCatalog (mocked here, so each
// test drives the handlers it was given). The rules themselves are pinned in
// firestoreCatalogLogic.test.ts; these cases pin the hook's wiring of them:
// timing, the Cache API copy, Retry, and the fall back to the route when the
// server has no meta doc.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { api } from '@/services/api';
import { getCachedCatalog, putCachedCatalog } from '@/services/catalogCache';
import { subscribeFirestoreCatalog } from '@/services/firestoreCatalogSource';
import type { ChartProviders } from '@/components/setlistPrefetch';
import type { Instrument, SongSummary } from '@/types/catalog';
import { useCatalog } from './useCatalog';

const h = vi.hoisted(() => ({
  source: 'firestore' as 'api' | 'firestore',
  uid: 'u1' as string | null,
  handlers: [] as import('@/services/firestoreCatalogSource').FirestoreCatalogHandlers[],
  unsubscribe: vi.fn(),
}));
vi.mock('@/services/catalogSourceSetting', () => ({ get CATALOG_SOURCE() { return h.source; } }));
vi.mock('@/services/firestoreCatalogSource', () => ({
  subscribeFirestoreCatalog: vi.fn((_db: unknown, handlers: (typeof h.handlers)[number]) => { h.handlers.push(handlers); return h.unsubscribe; }),
}));
vi.mock('@/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), query: vi.fn(), where: vi.fn(), onSnapshot: vi.fn(() => vi.fn()) }));
vi.mock('@/services/api', () => ({ api: { getCatalog: vi.fn() } }));
vi.mock('@/services/catalogCache', () => ({ getCachedCatalog: vi.fn(async () => null), putCachedCatalog: vi.fn(async () => {}) }));
vi.mock('@/contexts/StorageContext', () => ({
  useStorage: () => ({ status: 'disconnected', store: null, version: 0, error: null, connect: vi.fn(), disconnect: vi.fn(), mutate: vi.fn() }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: h.uid ? { uid: h.uid } : null }) }));

const instrument: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };
const P: ChartProviders = { standard: { includeVersion: 'abc123' } };
const P0: ChartProviders = { standard: { includeVersion: 'old000' } };

const song = (title: string): SongSummary => ({ title, default_key: 'c' });
const titles = (list: SongSummary[]) => list.map((s) => s.title);

/** The newest handler set: the subscription that is open now. */
function last() {
  const handlers = h.handlers[h.handlers.length - 1];
  if (!handlers) throw new Error('no subscription');
  return handlers;
}

function rows(list: string[], fromCache: boolean) {
  act(() => last().onRows({ fromCache, rows: list.map(song) }));
}

function meta(providers: ChartProviders) {
  act(() => last().onMeta({ exists: true, fromCache: false, meta: { providers, registry: null } }));
}

function offline() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  act(() => { window.dispatchEvent(new Event('offline')); });
}

/** Let resolved promises (the copy read, the route fetch) land. */
async function flush() {
  await act(async () => { await Promise.resolve(); });
}

const render = () => renderHook(() => useCatalog(instrument));

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  h.source = 'firestore';
  h.uid = 'u1';
  h.handlers.length = 0;
  vi.mocked(getCachedCatalog).mockResolvedValue(null);
  vi.mocked(api.getCatalog).mockResolvedValue({ songs: [], total: 0 });
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useCatalog on the Firestore source', () => {
  it('subscribes once per instrument and signed-in user, and not without either', () => {
    const noInstrument = renderHook(() => useCatalog(null));
    expect(subscribeFirestoreCatalog).not.toHaveBeenCalled();
    noInstrument.unmount();

    h.uid = null;
    const signedOut = render();
    expect(subscribeFirestoreCatalog).not.toHaveBeenCalled();
    signedOut.unmount();

    h.uid = 'u1';
    const { rerender } = render();
    rerender();
    expect(subscribeFirestoreCatalog).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveBeenCalledWith('[catalog] reading publishedSongs from Firestore');
  });

  it('a first cache snapshot shows its rows at once, status loading, no route call', () => {
    const { result } = render();
    rows(['B', 'A'], true);
    // The subscriber sorts; the mock did not, and the hook must not either.
    expect(titles(result.current.catalog)).toEqual(['B', 'A']);
    expect(result.current.status).toBe('loading');
    expect(api.getCatalog).not.toHaveBeenCalled();
  });

  it('the first server answer is live at once', () => {
    const { result } = render();
    rows(['B', 'A'], true);
    const shown = result.current.catalog;
    act(() => last().onRows({ fromCache: false, rows: null }));
    expect(result.current.status).toBe('live');
    expect(result.current.catalog).toBe(shown);
  });

  it('cache rows turn cached after 5 s with no server answer', () => {
    const { result } = render();
    rows(['A'], true);
    act(() => { vi.advanceTimersByTime(4999); });
    expect(result.current.status).toBe('loading');
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.status).toBe('cached');
  });

  it('offline, cache rows are cached at once', () => {
    const { result } = render();
    offline();
    rows(['A'], true);
    expect(result.current.status).toBe('cached');
  });

  it('an empty cache snapshot offline shows the Cache API copy and its providers', async () => {
    vi.mocked(getCachedCatalog).mockResolvedValue({ songs: [song('X')], providers: P0 });
    const { result } = render();
    offline();
    rows([], true);
    await flush();
    expect(titles(result.current.catalog)).toEqual(['X']);
    expect(result.current.providers).toBe(P0);
    expect(result.current.status).toBe('cached');
  });

  it("nothing anywhere, online, stays loading after 5 s; the SDK's offline answer makes it unavailable", async () => {
    const { result } = render();
    act(() => { vi.advanceTimersByTime(5000); });
    await flush();
    expect(result.current.status).toBe('loading');
    expect(result.current.catalog).toEqual([]);
    expect(getCachedCatalog).toHaveBeenCalledTimes(1);

    offline();
    rows([], true);
    expect(result.current.status).toBe('unavailable');
  });

  it('later data snapshots wait 2 s and the newest wins', () => {
    const { result } = render();
    rows(['A', 'B'], false);
    rows(['A', 'B', 'C'], false);
    act(() => { vi.advanceTimersByTime(1000); });
    rows(['A', 'C'], false);
    act(() => { vi.advanceTimersByTime(1999); });
    expect(titles(result.current.catalog)).toEqual(['A', 'B']);
    act(() => { vi.advanceTimersByTime(1); });
    expect(titles(result.current.catalog)).toEqual(['A', 'C']);
  });

  it('a metadata-only snapshot during the wait keeps the pending change', () => {
    const { result } = render();
    rows(['A'], false);
    rows(['A', 'B'], false);
    expect(titles(result.current.catalog)).toEqual(['A']);
    act(() => last().onRows({ fromCache: true, rows: null }));
    expect(titles(result.current.catalog)).toEqual(['A', 'B']);
  });

  it('no copy is written while the meta providers are unknown', () => {
    render();
    rows(['A'], false);
    expect(putCachedCatalog).not.toHaveBeenCalled();
    meta(P);
    expect(putCachedCatalog).toHaveBeenCalledTimes(1);
    expect(putCachedCatalog).toHaveBeenCalledWith({ songs: [song('A')], providers: P });
  });

  it('a cache snapshot never writes the copy', () => {
    render();
    meta(P);
    rows(['A'], true);
    expect(putCachedCatalog).not.toHaveBeenCalled();
  });

  it('a listener error after live keeps the rows and reports cached', () => {
    const { result } = render();
    rows(['A'], false);
    act(() => last().onRowsError({ code: 'permission-denied' } as never));
    expect(titles(result.current.catalog)).toEqual(['A']);
    expect(result.current.status).toBe('cached');
    expect(console.warn).toHaveBeenCalledWith('[catalog] publishedSongs listener failed:', 'permission-denied');
  });

  it('an error with nothing shown reads the copy; Retry re-subscribes and recovers', async () => {
    const { result } = render();
    act(() => last().onRowsError({ code: 'permission-denied' } as never));
    await flush();
    expect(getCachedCatalog).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('unavailable');

    await act(() => result.current.retry());
    expect(subscribeFirestoreCatalog).toHaveBeenCalledTimes(2);
    expect(h.unsubscribe).toHaveBeenCalledTimes(1);
    expect(result.current.retrying).toBe(true);

    rows(['A'], false);
    expect(result.current.status).toBe('live');
    expect(result.current.retrying).toBe(false);
    expect(titles(result.current.catalog)).toEqual(['A']);
  });

  it('a meta doc missing on the server moves the session to the route', async () => {
    vi.mocked(api.getCatalog).mockResolvedValue({ songs: [song('R')], total: 1, providers: P });
    const { result } = render();
    const handlers = last();
    act(() => handlers.onMeta({ exists: false, fromCache: false, meta: null }));
    await flush();
    expect(h.unsubscribe).toHaveBeenCalledTimes(1);
    expect(api.getCatalog).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(
      '[catalog] no catalogMeta/current from the server; using /api/v2/catalog for this session',
    );
    expect(titles(result.current.catalog)).toEqual(['R']);
    expect(result.current.providers).toBe(P);
    expect(result.current.status).toBe('live');

    // The closed subscription's handlers change nothing.
    act(() => {
      handlers.onRows({ fromCache: false, rows: [song('Z')] });
      handlers.onMeta({ exists: true, fromCache: false, meta: { providers: P0, registry: null } });
      handlers.onRowsError({ code: 'unavailable' } as never);
    });
    act(() => { vi.advanceTimersByTime(10_000); });
    await flush();
    expect(titles(result.current.catalog)).toEqual(['R']);
    expect(result.current.providers).toBe(P);
    expect(result.current.status).toBe('live');
    expect(subscribeFirestoreCatalog).toHaveBeenCalledTimes(1);
    expect(api.getCatalog).toHaveBeenCalledTimes(1);
  });

  it('a meta doc missing only from the device cache waits', async () => {
    render();
    act(() => last().onMeta({ exists: false, fromCache: true, meta: null }));
    await flush();
    expect(api.getCatalog).not.toHaveBeenCalled();
    expect(h.unsubscribe).not.toHaveBeenCalled();
  });

  it('a meta listener error moves to the route', async () => {
    render();
    act(() => last().onMetaError({ code: 'permission-denied' } as never));
    await flush();
    expect(api.getCatalog).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(
      '[catalog] catalogMeta/current listener failed (permission-denied); using /api/v2/catalog for this session',
    );
  });

  it('a new uid re-subscribes and starts clean', () => {
    const { result, rerender } = render();
    rows(['A'], false);
    expect(result.current.status).toBe('live');
    h.uid = 'u2';
    rerender();
    expect(subscribeFirestoreCatalog).toHaveBeenCalledTimes(2);
    expect(result.current.catalog).toEqual([]);
    expect(result.current.status).toBe('loading');
  });

  it('signing out and back in as the same user starts clean after a listener error', async () => {
    const { result, rerender } = render();
    act(() => last().onRowsError({ code: 'permission-denied' } as never));
    await flush();
    expect(result.current.status).toBe('unavailable');

    h.uid = null;
    rerender();
    h.uid = 'u1';
    rerender();
    expect(subscribeFirestoreCatalog).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('loading');

    rows(['A'], false);
    expect(result.current.status).toBe('live');
    expect(result.current.retrying).toBe(false);
    expect(putCachedCatalog).not.toHaveBeenCalled();
    meta(P);
    expect(putCachedCatalog).toHaveBeenCalledTimes(1);
    expect(putCachedCatalog).toHaveBeenCalledWith({ songs: [song('A')], providers: P });
  });

  it('the instrument going away and back starts clean after a listener error', () => {
    const { result, rerender } = renderHook(({ inst }: { inst: Instrument | null }) => useCatalog(inst), {
      initialProps: { inst: instrument as Instrument | null },
    });
    rows(['A'], false);
    act(() => last().onRowsError({ code: 'permission-denied' } as never));
    expect(result.current.status).toBe('cached');

    rerender({ inst: null });
    rerender({ inst: instrument });
    expect(subscribeFirestoreCatalog).toHaveBeenCalledTimes(2);
    expect(result.current.catalog).toEqual([]);
    expect(result.current.status).toBe('loading');

    rows(['B'], false);
    expect(result.current.status).toBe('live');
    meta(P);
    expect(putCachedCatalog).toHaveBeenCalledTimes(1);
    expect(putCachedCatalog).toHaveBeenCalledWith({ songs: [song('B')], providers: P });
  });

  it('listens for connectivity only on the Firestore setting', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const connectivity = () => add.mock.calls.filter(([type]) => type === 'online' || type === 'offline').length;

    h.source = 'api';
    const off = render();
    expect(connectivity()).toBe(0);
    off.unmount();

    h.source = 'firestore';
    render();
    expect(connectivity()).toBe(2);
  });

  it('cache rows offline with no meta snapshot use the Cache API copy for providers, until meta arrives', async () => {
    vi.mocked(getCachedCatalog).mockResolvedValue({ songs: [song('X')], providers: P0 });
    const { result } = render();
    offline();
    rows(['A', 'B'], true);
    const shown = result.current.catalog;
    await flush();
    expect(getCachedCatalog).toHaveBeenCalledTimes(1);
    expect(titles(result.current.catalog)).toEqual(['A', 'B']);
    expect(result.current.catalog).toBe(shown);
    expect(result.current.providers).toBe(P0);
    expect(result.current.status).toBe('cached');

    meta(P);
    expect(result.current.providers).toBe(P);
    // A cache snapshot never writes, and the copy's providers never counted as known.
    expect(putCachedCatalog).not.toHaveBeenCalled();
  });

  it("the copy's providers never lead to a copy write", async () => {
    vi.mocked(getCachedCatalog).mockResolvedValue({ songs: [song('X')], providers: P0 });
    const { result } = render();
    rows(['A'], false);
    act(() => { vi.advanceTimersByTime(5000); });
    await flush();
    // Server rows held, providers unknown, settled by the grace: the copy is read for its providers only.
    expect(getCachedCatalog).toHaveBeenCalledTimes(1);
    expect(titles(result.current.catalog)).toEqual(['A']);
    expect(result.current.providers).toBe(P0);
    expect(result.current.status).toBe('live');
    expect(putCachedCatalog).not.toHaveBeenCalled();
  });

  it('a route fallback holds for that uid only: another sign-in reads Firestore again', async () => {
    const { rerender } = render();
    act(() => last().onMeta({ exists: false, fromCache: false, meta: null }));
    await flush();
    expect(api.getCatalog).toHaveBeenCalledTimes(1);

    h.uid = null;
    rerender();
    h.uid = 'u2';
    rerender();
    await flush();
    expect(subscribeFirestoreCatalog).toHaveBeenCalledTimes(2);
    expect(api.getCatalog).toHaveBeenCalledTimes(1);
  });

  it('on the api setting the subscriber is never called', async () => {
    h.source = 'api';
    render();
    await flush();
    expect(subscribeFirestoreCatalog).not.toHaveBeenCalled();
    expect(api.getCatalog).toHaveBeenCalledTimes(1);
  });
});
