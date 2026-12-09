// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), onSnapshot: vi.fn(() => () => {}), query: vi.fn(), where: vi.fn() }));
vi.mock('@/services/catalogCache', () => ({ getCachedCatalog: vi.fn(async () => null), putCachedCatalog: vi.fn(async () => {}) }));
const apiSongs = [{ title: 'Lush Life', default_key: 'af', format: 'standard' }];
vi.mock('@/services/api', () => ({ api: { getCatalog: vi.fn(async () => ({ songs: apiSongs, providers: {} })) } }));

const storage = vi.hoisted(() => ({
  status: 'connected' as string, version: 0, error: null, connect: vi.fn(), disconnect: vi.fn(), mutate: vi.fn(),
  remembered: true as boolean | null,
  store: null as { listCharts: () => Promise<unknown[]>; listCollections: () => Promise<unknown[]> } | null,
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'uid-1' } }) }));

import { useCatalog } from './useCatalog';
import type { Instrument } from '@/types/catalog';
import type { StoredChart, StoredCollection } from '@/storage/driveTypes';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from '@/contexts/MirrorContext';
import { keptChartsRecord, keptCollectionsRecord, parseKeptCharts, parseKeptCollections } from '@/storage/keptListingLogic';

const instrument: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };

const chart = (id: string, title: string): StoredChart => ({ id, title, format: 'pdf-upload', createdAt: '', updatedAt: '' });
const collection: StoredCollection = {
  id: 'c1', title: 'Standards Vol 1', contentsId: 'k1', nextEntry: 2, createdAt: '', updatedAt: '',
  entries: [{ id: 'e1', title: 'Wave', first: 3, last: 5 }],
};

function connectedStore(charts: StoredChart[], collections: StoredCollection[] = []) {
  return { listCharts: vi.fn(async () => charts as unknown[]), listCollections: vi.fn(async () => collections as unknown[]) };
}

async function seeded(charts: StoredChart[] = [chart('f1', 'Blue Bossa')]) {
  const mirror = new InMemoryScoreMirror();
  await mirror.putKeptListing(keptChartsRecord('uid-1', charts, 1));
  await mirror.putKeptListing(keptCollectionsRecord('uid-1', [collection], 1));
  return mirror;
}

const withMirror = (mirror: InMemoryScoreMirror) =>
  ({ children }: { children: ReactNode }) => <MirrorProvider mirror={mirror}>{children}</MirrorProvider>;

const titles = (rows: { title: string }[]) => rows.map((s) => s.title).sort();

beforeEach(() => {
  storage.status = 'connected';
  storage.version = 0;
  storage.remembered = true;
  storage.store = null;
});

describe('useCatalog and the kept listing', () => {
  it('a good listing writes both records', async () => {
    const mirror = new InMemoryScoreMirror();
    storage.store = connectedStore([chart('f1', 'Blue Bossa')], [collection]);
    const { result } = renderHook(() => useCatalog(instrument), { wrapper: withMirror(mirror) });
    await waitFor(async () => {
      const raw = await mirror.getKeptListing();
      expect(parseKeptCharts(raw.charts, 'uid-1')?.map((c) => c.title)).toEqual(['Blue Bossa']);
      expect(parseKeptCollections(raw.collections, 'uid-1')?.map((c) => c.title)).toEqual(['Standards Vol 1']);
    });
    expect(result.current.driveListingSource).toBe('drive');
    await waitFor(() => expect(titles(result.current.catalog)).toEqual(['Blue Bossa', 'Lush Life', 'Wave']));
  });

  it("'error' with records gives rows and driveListed true", async () => {
    const mirror = await seeded();
    storage.status = 'error';
    const { result } = renderHook(() => useCatalog(instrument), { wrapper: withMirror(mirror) });
    await waitFor(() => expect(titles(result.current.catalog)).toEqual(['Blue Bossa', 'Lush Life', 'Wave']));
    expect(result.current.driveListed).toBe(true);
    expect(result.current.driveListingSource).toBe('kept');
  });

  it("'connecting' with records shows none of them", async () => {
    const mirror = await seeded();
    storage.status = 'connecting';
    const getKept = vi.spyOn(mirror, 'getKeptListing');
    const { result } = renderHook(() => useCatalog(instrument), { wrapper: withMirror(mirror) });
    await waitFor(() => expect(getKept).toHaveBeenCalled());
    await waitFor(() => expect(titles(result.current.catalog)).toEqual(['Lush Life']));
    expect(result.current.driveListingSource).toBe('none');
    expect(result.current.driveListed).toBe(false);
  });

  it("'error' with no mirror is today's behaviour", async () => {
    storage.status = 'error';
    const { result } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(titles(result.current.catalog)).toEqual(['Lush Life']));
    expect(result.current.driveListingSource).toBe('none');
    expect(result.current.driveListed).toBe(false);
  });

  it('a disconnect clears the records', async () => {
    const mirror = await seeded();
    storage.status = 'error';
    const { result, rerender } = renderHook(() => useCatalog(instrument), { wrapper: withMirror(mirror) });
    await waitFor(() => expect(result.current.driveListingSource).toBe('kept'));
    storage.status = 'disconnected';
    storage.remembered = false;
    rerender();
    await waitFor(async () => expect(await mirror.getKeptListing()).toEqual({ charts: undefined, collections: undefined }));
    expect(result.current.driveListingSource).toBe('none');
    await waitFor(() => expect(titles(result.current.catalog)).toEqual(['Lush Life']));
    // Back to 'error' with nothing kept: still nothing shown.
    storage.status = 'error';
    rerender();
    expect(result.current.driveListingSource).toBe('none');
    expect(titles(result.current.catalog)).toEqual(['Lush Life']);
  });

  it('the boot blip clears nothing', async () => {
    const mirror = await seeded();
    storage.status = 'disconnected';
    storage.remembered = null;
    const getKept = vi.spyOn(mirror, 'getKeptListing');
    const { result } = renderHook(() => useCatalog(instrument), { wrapper: withMirror(mirror) });
    await waitFor(() => expect(getKept).toHaveBeenCalled());
    await waitFor(() => expect(titles(result.current.catalog)).toEqual(['Lush Life']));
    getKept.mockRestore();
    const raw = await mirror.getKeptListing();
    expect(parseKeptCharts(raw.charts, 'uid-1')).toHaveLength(1);
    expect(parseKeptCollections(raw.collections, 'uid-1')).toHaveLength(1);
  });

  it('a good listing after the kept one replaces it', async () => {
    const mirror = await seeded([chart('old', 'Old Tune')]);
    storage.status = 'error';
    const { result, rerender } = renderHook(() => useCatalog(instrument), { wrapper: withMirror(mirror) });
    await waitFor(() => expect(titles(result.current.catalog)).toContain('Old Tune'));
    storage.status = 'connected';
    storage.store = connectedStore([chart('new', 'New Tune')]);
    rerender();
    await waitFor(() => expect(titles(result.current.catalog)).toContain('New Tune'));
    expect(titles(result.current.catalog)).not.toContain('Old Tune');
    expect(result.current.driveListingSource).toBe('drive');
    await waitFor(async () => {
      const raw = await mirror.getKeptListing();
      expect(parseKeptCharts(raw.charts, 'uid-1')?.map((c) => c.title)).toEqual(['New Tune']);
    });
  });

  it('a rejected first listing on a connected store uses the record', async () => {
    const mirror = await seeded();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    storage.store = { listCharts: vi.fn(async () => { throw new Error('offline'); }), listCollections: vi.fn(async () => { throw new Error('offline'); }) };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useCatalog(instrument), { wrapper: withMirror(mirror) });
    await waitFor(() => expect(result.current.driveListingSource).toBe('kept'));
    await waitFor(() => expect(titles(result.current.catalog)).toEqual(['Blue Bossa', 'Lush Life', 'Wave']));
    expect(result.current.driveListError).toBe('offline');
    error.mockRestore();
    warn.mockRestore();
  });

  it('the mirror arriving after the store still gets the collections record', async () => {
    const mirror = new InMemoryScoreMirror();
    let current: InMemoryScoreMirror | null = null;
    const wrapper = ({ children }: { children: ReactNode }) => <MirrorProvider mirror={current}>{children}</MirrorProvider>;
    const store = connectedStore([chart('f1', 'Blue Bossa')], [collection]);
    storage.store = store;
    const { rerender } = renderHook(() => useCatalog(instrument), { wrapper });
    await waitFor(() => expect(store.listCollections).toHaveBeenCalled());
    current = mirror;
    rerender();
    await waitFor(async () => {
      const raw = await mirror.getKeptListing();
      expect(parseKeptCharts(raw.charts, 'uid-1')?.map((c) => c.title)).toEqual(['Blue Bossa']);
      expect(parseKeptCollections(raw.collections, 'uid-1')?.map((c) => c.title)).toEqual(['Standards Vol 1']);
    });
  });

  it("'error' with only the collections record is not the kept listing", async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putKeptListing(keptCollectionsRecord('uid-1', [collection], 1));
    storage.status = 'error';
    const getKept = vi.spyOn(mirror, 'getKeptListing');
    const { result } = renderHook(() => useCatalog(instrument), { wrapper: withMirror(mirror) });
    await waitFor(() => expect(getKept).toHaveBeenCalled());
    await waitFor(() => expect(titles(result.current.catalog)).toEqual(['Lush Life']));
    expect(result.current.driveListingSource).toBe('none');
    expect(result.current.driveListed).toBe(false);
  });

  it('a failed write costs nothing', async () => {
    const mirror = new InMemoryScoreMirror();
    const put = vi.spyOn(mirror, 'putKeptListing').mockRejectedValue(new Error('quota'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    storage.store = connectedStore([chart('f1', 'Blue Bossa')]);
    const { result } = renderHook(() => useCatalog(instrument), { wrapper: withMirror(mirror) });
    await waitFor(() => expect(put).toHaveBeenCalled());
    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(titles(result.current.catalog)).toEqual(['Blue Bossa', 'Lush Life']);
    expect(result.current.driveListingSource).toBe('drive');
    warn.mockRestore();
  });
});
