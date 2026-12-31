// @vitest-environment jsdom
// The held copy refresh fed as App feeds it: the Drive listing and the mirror
// sync come from useCatalog, so one page load is one listing followed by its
// sync. A load is one refresh pass and one beacon (public issue 193).
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), onSnapshot: vi.fn(() => () => {}), query: vi.fn(), where: vi.fn() }));
vi.mock('@/services/catalogCache', () => ({ getCachedCatalog: vi.fn(async () => null), putCachedCatalog: vi.fn(async () => {}) }));
vi.mock('@/services/api', () => ({ api: { getCatalog: vi.fn(async () => ({ songs: [], providers: {} })) } }));
const storage = vi.hoisted(() => ({
  status: 'connected', version: 0, error: null, connect: vi.fn(), disconnect: vi.fn(), mutate: vi.fn(), store: null as unknown,
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'uid-1' } }) }));
const fetchers = vi.hoisted(() => ({ fetchCore: vi.fn(), fetchIncludeZip: vi.fn(), fetchForm: vi.fn() }));
vi.mock('@/services/deviceLibraryFetch', () => fetchers);
const telemetry = vi.hoisted(() => ({ trackLibraryFill: vi.fn(), trackLibrarySkipped: vi.fn(), trackHeldCopyRefresh: vi.fn() }));
vi.mock('@/services/telemetry', () => telemetry);
// As in useDeviceLibrary.test.tsx: jsdom's Uint8Array and Node's SubtleCrypto do not always agree.
vi.mock('@/utils/bundleHash', () => ({
  sha256Hex: async (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex'),
}));

import { InMemoryChartStore } from '@/storage/chartStore';
import type { StoredChart } from '@/storage/driveTypes';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from '@/contexts/MirrorContext';
import type { ChartProviders } from '@/components/setlistPrefetch';
import type { Instrument, SongSummary } from '@/types/catalog';
import { NO_OPEN_CHARTS } from '@/utils/heldCopyRefreshLogic';
import { useCatalog } from './useCatalog';
import { useDeviceLibrary } from './useDeviceLibrary';

const IV = 'aaaaaaaaaaa1';
const AT = '2026-11-21T10:00:00.000Z';
const hashOf = (s: string) => createHash('sha256').update(s).digest('hex');
const oldText = (n: number) => `% song ${n}, as imported\n`;
const newText = (n: number) => `% song ${n}, corrected\n`;
const chartIdOf = (n: number) => `neonscribe/song-${n}`;
const ROWS = [1, 2].map((n) =>
  ({ title: `Song ${n}`, chart_id: chartIdOf(n), chart_sha256: hashOf(newText(n)) } as unknown as SongSummary));
const providers = { standard: { includeVersion: IV } } as ChartProviders;
const instrument: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };
const ZEROS = { refreshed: '0', failed: '0', changed: '0', edited: '0', untagged: '0', notReady: '0', open: '0' };

describe('useDeviceLibrary fed by useCatalog: one held copy refresh per Drive listing', () => {
  let mirror: InMemoryScoreMirror;
  let store: InMemoryChartStore;
  let releaseListing: () => void;
  const onRefreshed = vi.fn<() => void>();
  const sent = () => telemetry.trackHeldCopyRefresh.mock.calls.map((c) => c[0]);
  const settle = () => act(() => new Promise((r) => setTimeout(r, 60)));

  /** A Drive holding two catalog charts at `textOf`, and a device that has them as listed. */
  async function setUp(textOf: (n: number) => string) {
    mirror = new InMemoryScoreMirror();
    await mirror.putInclude({ includeVersion: IV, files: { 'Include/a.ily': 'a' } });
    const listed: StoredChart[] = [1, 2].map((n) => ({
      id: `f${n}`, title: `Song ${n}`, format: 'lilypond' as const, chartId: chartIdOf(n), sha256: hashOf(textOf(n)), updatedAt: AT, createdAt: AT,
    }));
    store = new InMemoryChartStore({ charts: listed });
    await mirror.putScores([1, 2].map((n) => ({
      key: `drv:f${n}`, chartId: chartIdOf(n), fileId: `f${n}`, form: 'lilypond' as const, version: hashOf(textOf(n)), updatedAt: AT, text: textOf(n),
    })));
    storage.store = store;
    storage.version = 0;
    // The device's store answers a task later, as IndexedDB does: the mirror sync
    // then ends in a later render than the listing it follows.
    const heads = mirror.listHeads.bind(mirror);
    vi.spyOn(mirror, 'listHeads').mockImplementation(async () => { await new Promise((r) => setTimeout(r, 5)); return heads(); });
    // Drive answers after the Core pass has settled, as on a load whose device already holds the library.
    const gate = new Promise<void>((r) => { releaseListing = r; });
    const real = store.listCharts.bind(store);
    vi.spyOn(store, 'listCharts').mockImplementationOnce(async () => { await gate; return real(); });
  }

  beforeEach(() => {
    fetchers.fetchCore.mockReset().mockImplementation(async (sha: string) => {
      const n = [1, 2].find((i) => hashOf(newText(i)) === sha);
      return n ? new TextEncoder().encode(newText(n)) : null;
    });
    fetchers.fetchIncludeZip.mockReset().mockResolvedValue(null);
    fetchers.fetchForm.mockReset().mockResolvedValue(null);
    telemetry.trackHeldCopyRefresh.mockReset();
    onRefreshed.mockReset();
    localStorage.clear();
    vi.spyOn(console, 'info').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  function mount() {
    const wrapper = ({ children }: { children: ReactNode }) => <MirrorProvider mirror={mirror}>{children}</MirrorProvider>;
    return renderHook(() => {
      const { syncedDriveCharts } = useCatalog(instrument);
      useDeviceLibrary({
        hostedRows: ROWS, providers, status: 'live', enabled: true,
        heldCopies: {
          renderOnDevice: true, switchOn: true, store, listed: syncedDriveCharts, open: () => NO_OPEN_CHARTS, onRefreshed,
        },
      });
    }, { wrapper });
  }

  it('a load with nothing to rewrite runs one pass and sends one beacon', async () => {
    await setUp(newText);
    const listHeads = vi.mocked(mirror.listHeads);
    mount();
    await waitFor(() => expect(fetchers.fetchCore).toHaveBeenCalledTimes(2));
    await settle(); // the Core pass and its form pass
    const before = listHeads.mock.calls.length;
    releaseListing();
    await waitFor(() => expect(sent().length).toBeGreaterThan(0));
    await settle();
    expect(sent()).toEqual([ZEROS]);
    // The mirror sync's read and the one pass's.
    expect(listHeads.mock.calls.length - before).toBe(2);
  });

  it('a load that rewrote copies sends the pass that wrote, then one for the re-list it asked for', async () => {
    await setUp(oldText);
    const { rerender } = mount();
    await waitFor(() => expect(fetchers.fetchCore).toHaveBeenCalledTimes(2));
    await settle();
    releaseListing();
    await waitFor(() => expect(onRefreshed).toHaveBeenCalledTimes(1));
    // The caller's re-list, as StorageContext's mutate does it.
    storage.version += 1;
    rerender();
    await waitFor(() => expect(sent().length).toBeGreaterThan(1));
    await settle();
    expect(sent()).toEqual([{ ...ZEROS, refreshed: '2' }, ZEROS]);
  });
});
