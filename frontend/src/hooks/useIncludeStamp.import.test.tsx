// @vitest-environment jsdom
// useCatalog and useIncludeStamp together over a real bundle import (#916): a
// score the importer writes straight into the mirror never passes through a
// sync's fetch, and must still be stamped.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), onSnapshot: vi.fn(() => () => {}), query: vi.fn(), where: vi.fn() }));
vi.mock('@/services/catalogCache', () => ({ getCachedCatalog: vi.fn(async () => null), putCachedCatalog: vi.fn(async () => {}) }));
vi.mock('@/services/api', () => ({ api: { getCatalog: vi.fn(async () => ({ songs: [], providers: {} })) } }));
vi.mock('@/services/releaseDownload', () => ({ downloadReleaseZip: vi.fn() }));
const storage = vi.hoisted(() => ({
  status: 'connected', version: 0, error: null, connect: vi.fn(), disconnect: vi.fn(), mutate: vi.fn(), store: null as unknown,
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'uid-1' } }) }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ profile: { lastImportedRelease: { ordinal: 2, tag: 'bundle-2' } } }),
}));

import { InMemoryChartStore } from '@/storage/chartStore';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from '@/contexts/MirrorContext';
import { RenderSwitchContext } from '@/contexts/RenderSwitchContext';
import type { Instrument } from '@/types/catalog';
import { buildBundleManifest } from '@/utils/bundle';
import { sha256Hex } from '@/utils/bundleHash';
import { importBundleFile } from '@/utils/bundleImport';
import { packBundle } from '@/utils/bundleZip';
import { writeFillMarker } from '@/utils/includeFillLogic';
import { useCatalog } from './useCatalog';
import { useIncludeStamp } from './useIncludeFill';

const instrument: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };

/** A user bundle: one LilyPond chart, no release and no Include set. */
async function userBundle(): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode('\\version "2.24"\n{ c }');
  const { manifest } = buildBundleManifest({
    charts: [{ chartId: 'nico/tune', title: 'Tune', format: 'lilypond', sha256: await sha256Hex(bytes) }],
    setlists: [],
    now: '2026-11-10T00:00:00Z',
  });
  return packBundle({ manifest, setlists: {}, charts: { [manifest.charts[0].path]: bytes } });
}

afterEach(() => vi.restoreAllMocks());

describe('the stamp after a bundle import', () => {
  it('stamps a score the importer wrote into the mirror, though the sync after it fetches nothing', async () => {
    localStorage.clear();
    writeFillMarker('uid-1', { ordinal: 2, includeVersion: 'inc-2' });
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const stampLines = () => info.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('stamp:'));
    const store = new InMemoryChartStore();
    storage.store = store;
    storage.version = 0;
    const mirror = new InMemoryScoreMirror();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <RenderSwitchContext.Provider value><MirrorProvider mirror={mirror}>{children}</MirrorProvider></RenderSwitchContext.Provider>
    );
    const { result, rerender } = renderHook(() => {
      const catalog = useCatalog(instrument);
      useIncludeStamp(catalog.mirrorSyncs);
      return catalog;
    }, { wrapper });
    // The first sync completes and the full pass runs over an empty mirror: it stamps nothing and prints nothing (#959).
    await waitFor(() => expect(result.current.mirrorSyncs.count).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(stampLines()).toEqual([]);

    // What useBundleImport does: the import, then mutate's version bump re-lists Drive.
    const getText = vi.spyOn(store, 'getChartText');
    const listHeads = vi.spyOn(mirror, 'listHeads');
    await importBundleFile(await userBundle(), { store, importSetlist: async () => 'sl-1', mirror, writeHosted: true });
    const [imported] = await mirror.findByChartId('nico/tune');
    expect(imported).toMatchObject({ form: 'lilypond' });
    expect(imported.includeVersion).toBeUndefined();
    listHeads.mockClear();
    storage.version += 1;
    rerender();
    await waitFor(() => expect(result.current.mirrorSyncs.count).toBe(2));
    expect(getText).not.toHaveBeenCalled(); // the sync found the imported score current

    await waitFor(async () => expect((await mirror.getScore(imported.key))!.includeVersion).toBe('inc-2'));
    // The only line is the keys pass's: the full pass before it was done, and silent.
    await waitFor(() => expect(stampLines()).toEqual(['[import] stamp: read 1 score, 1 stamped']));
  });
});
