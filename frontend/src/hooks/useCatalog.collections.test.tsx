// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), onSnapshot: vi.fn(() => () => {}), query: vi.fn(), where: vi.fn() }));
vi.mock('@/services/catalogCache', () => ({ getCachedCatalog: vi.fn(async () => null), putCachedCatalog: vi.fn(async () => {}) }));
vi.mock('@/services/api', () => ({ api: { getCatalog: vi.fn(async () => ({ songs: [], providers: {} })) } }));

import { InMemoryChartStore } from '@/storage/chartStore';

const storage = vi.hoisted(() => ({
  status: 'connected', version: 0, error: null, connect: vi.fn(), disconnect: vi.fn(), mutate: vi.fn(), store: null as unknown,
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'uid-1' } }) }));

import { useCatalog } from './useCatalog';
import type { Instrument } from '@/types/catalog';

const instrument: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };

async function storeWithChartAndCollection() {
  const store = new InMemoryChartStore();
  await store.saveImportedChart({ title: 'Solo Chart', format: 'pdf-upload', bytes: new Uint8Array([1]), identity: {} });
  const saved = await store.saveCollection({
    title: 'Standards Vol 1', file: new Blob(['x']), sha256: 'h', writtenFor: 'C',
    entries: [{ title: 'Wave', first: 3, last: 5, key: 'd' }, { title: 'Alfie', first: 6, last: 6 }],
  });
  return { store, saved };
}

beforeEach(() => { storage.status = 'connected'; storage.version = 0; });

describe('useCatalog with a PDF with many songs', () => {
  it('lists the chart and each entry as Drive rows', async () => {
    const { store, saved } = await storeWithChartAndCollection();
    storage.store = store;
    const { result } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(result.current.catalog).toHaveLength(3));
    expect(result.current.catalog.map((s) => s.title).sort()).toEqual(['Alfie', 'Solo Chart', 'Wave']);
    expect(result.current.catalog.find((s) => s.title === 'Wave')).toMatchObject({
      song_id: `drv:${saved.id}#p3-5.e1`, collection_entry_id: 'e1', pdf_pages: { first: 3, last: 5 }, collection_id: saved.id,
    });
  });

  it('a failed collections list still shows the chart, with no Drive list error', async () => {
    const { store } = await storeWithChartAndCollection();
    vi.spyOn(store, 'listCollections').mockRejectedValue(new Error('boom'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    storage.store = store;
    const { result } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(result.current.driveListed).toBe(true));
    expect(result.current.catalog.map((s) => s.title)).toEqual(['Solo Chart']);
    expect(result.current.driveListError).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('a failed re-list keeps the songs of the last listing, as charts are kept', async () => {
    const { store } = await storeWithChartAndCollection();
    storage.store = store;
    const { result, rerender } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(result.current.catalog).toHaveLength(3));
    const list = vi.spyOn(store, 'listCollections').mockRejectedValue(new Error('boom'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    storage.version = 1;
    rerender();
    await waitFor(() => expect(list).toHaveBeenCalled());
    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(result.current.catalog.map((s) => s.title).sort()).toEqual(['Alfie', 'Solo Chart', 'Wave']);
    warn.mockRestore();
  });

  it('the charts show before a slow collections listing lands, and its songs join when it does', async () => {
    const { store } = await storeWithChartAndCollection();
    let land!: () => void;
    const real = store.listCollections.bind(store);
    vi.spyOn(store, 'listCollections').mockImplementation(() => new Promise((resolve) => { land = () => { void real().then(resolve); }; }));
    storage.store = store;
    const { result } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(result.current.catalog.map((s) => s.title)).toEqual(['Solo Chart']));
    // Not yet listed: a setlist line of one of its songs is not judged missing meanwhile.
    expect(result.current.driveListed).toBe(false);
    land();
    await waitFor(() => expect(result.current.catalog).toHaveLength(3));
    expect(result.current.driveListed).toBe(true);
  });

  it('a failed charts listing does not hold back the songs of a PDF with many songs', async () => {
    const { store } = await storeWithChartAndCollection();
    vi.spyOn(store, 'listCharts').mockRejectedValue(new Error('boom'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    storage.store = store;
    const { result } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(result.current.catalog.map((s) => s.title).sort()).toEqual(['Alfie', 'Wave']));
    expect(result.current.driveListError).toBe('boom');
    error.mockRestore();
  });
});
