// @vitest-environment happy-dom
//
// Chart import Phase 3, Decision 10: two versions of one song share a title,
// so the route hands openFromRoute the row it resolved, and the address of a
// version that is not the song's preferred one carries `?v=<song id>`.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';

// useSongViewer reads the score mirror's context, whose module imports AuthContext
// and so the real Firebase `auth` (memory ci-frontend-firebase-env-trap).
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/services/api', () => ({ api: { generatePDF: vi.fn() } }));
const storageMock = vi.hoisted(() => ({ store: null as unknown }));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storageMock }));
vi.mock('@/services/usageBeacon', () => ({ sendTelemetry: vi.fn() }));

import { api } from '@/services/api';
import { useSongViewer } from './useSongViewer';
import { normalizeAvailableOptions } from '@/types/catalog';
import type { SongSummary, Instrument } from '@/types/catalog';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };
const row = (r: Record<string, unknown>) => r as unknown as SongSummary;

const hostedWave = row({
  title: 'Wave', song_id: 'wave-hosted', format: 'standard', default_key: 'd',
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
});
const pdfWave = row({
  title: 'Wave', song_id: 'drv:b', format: 'pdf-upload', pdf_file_id: 'b', default_key: 'd', chart_sha256: 'sha-b',
});
const catalog = [hostedWave, pdfWave];

let navigateMock: ReturnType<typeof vi.fn>;
let getPdfBlob: ReturnType<typeof vi.fn<(id: string) => Promise<Blob>>>;

function useHarness(versionParam?: (songID: string | null | undefined) => string | null, pathname = '/') {
  return useSongViewer({
    instrument: piano,
    catalog,
    navigate: navigateMock as never,
    location: { pathname, search: '', hash: '', state: null, key: 'k' } as never,
    addHistoryEntry: vi.fn(),
    getPreferredKey: (_ref, defaultKey) => defaultKey,
    setPreferredKey: vi.fn().mockResolvedValue(undefined),
    updateSetlistItem: vi.fn().mockResolvedValue(undefined),
    buildMetadata: (songTitle, key, result, catalogEntry) => ({
      songTitle: catalogEntry?.title ?? songTitle,
      songID: catalogEntry?.song_id ?? null,
      key,
      defaultKey: catalogEntry?.default_key ?? key,
      clef: 'treble',
      cached: result.cached,
      generationTimeMs: result.generation_time_ms,
      availableParams: catalogEntry?.available_params ?? [],
      availableOptions: normalizeAvailableOptions(catalogEntry?.available_options),
    }),
    versionParam,
  });
}

function wrapper({ children }: { children: ReactNode }) {
  return <StrictMode>{children}</StrictMode>;
}

beforeEach(() => {
  navigateMock = vi.fn();
  getPdfBlob = vi.fn(async () => new Blob(['%PDF']));
  storageMock.store = { getPdfBlob };
  vi.mocked(api.generatePDF).mockResolvedValue({ url: 'https://test.local/wave.pdf', cached: true, generation_time_ms: 1 });
});

afterEach(() => {
  vi.clearAllMocks();
  storageMock.store = null;
});

describe('openFromRoute opens the row it is handed', () => {
  it('opens the PDF version of a title the hosted catalog also holds', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => { await result.current.openFromRoute(pdfWave, '', 0); });

    expect(getPdfBlob).toHaveBeenCalledWith('b');
    expect(api.generatePDF).not.toHaveBeenCalled();
    expect(result.current.viewer).toMatchObject({ kind: 'pdf', metadata: { songID: 'drv:b', uploaded: true } });
  });

  it('opens the hosted version by its own row', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => { await result.current.openFromRoute(hostedWave, 'd', 0); });

    expect(getPdfBlob).not.toHaveBeenCalled();
    expect(result.current.viewer).toMatchObject({ kind: 'pdf', metadata: { songID: 'wave-hosted' } });
  });
});

describe('the address of an opened version', () => {
  it('carries ?v= when versionParam names the chart', async () => {
    const versionParam = vi.fn((songID: string | null | undefined) => (songID === 'drv:b' ? 'drv:b' : null));
    const { result } = renderHook(() => useHarness(versionParam), { wrapper });
    await act(async () => { await result.current.openBrowseSong(pdfWave); });

    expect(versionParam).toHaveBeenCalledWith('drv:b');
    expect(navigateMock).toHaveBeenCalledWith('/song/wave?v=drv%3Ab', { replace: false });
  });

  it('carries no v when versionParam returns null', async () => {
    const versionParam = vi.fn<(songID: string | null | undefined) => string | null>(() => null);
    const { result } = renderHook(() => useHarness(versionParam), { wrapper });
    await act(async () => { await result.current.openBrowseSong(hostedWave); });

    expect(versionParam).toHaveBeenCalledWith('wave-hosted');
    expect(navigateMock).toHaveBeenCalledWith('/song/wave', { replace: false });
  });
});

describe('switchVersion swaps the open chart in place', () => {
  it('opens the version handed, replaces the address, and close still goes where the first open would have', async () => {
    // The address the first open left: the chart's own /song/ address.
    const { result } = renderHook(() => useHarness(undefined, '/song/wave'), { wrapper });
    await act(async () => { await result.current.openBrowseSong(hostedWave, undefined, { from: 'search', returnPath: '/' }); });
    expect(navigateMock).toHaveBeenLastCalledWith('/song/wave', { replace: false });

    let opened = false;
    await act(async () => { opened = await result.current.switchVersion(pdfWave); });
    expect(opened).toBe(true);
    expect(result.current.viewer).toMatchObject({ kind: 'pdf', metadata: { songID: 'drv:b', uploaded: true } });
    expect(navigateMock.mock.calls.at(-1)?.[1]).toEqual({ replace: true });

    await act(async () => { result.current.close(); });
    expect(navigateMock).toHaveBeenLastCalledWith('/', { replace: true });
  });
});

describe('a swap whose chart moved on while it was in flight', () => {
  function deferredBlob() {
    let resolve!: (b: Blob) => void;
    const promise = new Promise<Blob>((r) => { resolve = r; });
    return { promise, resolve };
  }

  it('close during a swap: nothing reopens and the address is not rewritten', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => { await result.current.openBrowseSong(hostedWave, undefined, { from: 'search', returnPath: '/' }); });
    const read = deferredBlob();
    getPdfBlob.mockImplementationOnce(() => read.promise);

    let swap!: Promise<boolean>;
    await act(async () => { swap = result.current.switchVersion(pdfWave); });
    await act(async () => { result.current.close(); });
    expect(navigateMock).toHaveBeenLastCalledWith('/', { replace: true });
    const navigationsAtClose = navigateMock.mock.calls.length;

    let opened: boolean | undefined;
    await act(async () => { read.resolve(new Blob(['%PDF'])); opened = await swap; });
    expect(opened).toBe(false);
    expect(result.current.viewer).toBeNull();
    expect(result.current.isLoadingFromRoute).toBe(false);
    expect(navigateMock.mock.calls.length).toBe(navigationsAtClose);
    // The swap's own copy of the PDF is released, not left behind.
    expect(revoke.mock.calls.some(([url]) => String(url).startsWith('blob:'))).toBe(true);
    revoke.mockRestore();
  });

  it('another chart opened during a swap stays open', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => { await result.current.openBrowseSong(hostedWave, undefined, { from: 'search', returnPath: '/' }); });
    const read = deferredBlob();
    getPdfBlob.mockImplementationOnce(() => read.promise);

    let swap!: Promise<boolean>;
    await act(async () => { swap = result.current.switchVersion(pdfWave); });
    await act(async () => {
      result.current.openPdfUrl('https://test.local/blue.pdf', {
        songTitle: 'Blue Bossa', songID: 'bb', key: 'c', defaultKey: 'c', clef: 'treble', cached: true, generationTimeMs: 0,
      }, undefined, { from: 'history' });
    });
    let opened: boolean | undefined;
    await act(async () => { read.resolve(new Blob(['%PDF'])); opened = await swap; });
    expect(opened).toBe(false);
    expect(result.current.viewer).toMatchObject({ kind: 'pdf', metadata: { songID: 'bb' } });
  });
});

describe('the navigation a viewer is handed', () => {
  // App reads "opened from a setlist" off this shape (Decision 8): a Browse open
  // gets a catalog-mode navigation with no setlist id; a setlist open carries one.
  it('a Browse open has a catalog-mode navigation with no setlist id', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => { await result.current.openBrowseSong(hostedWave); });
    expect(result.current.navigation).not.toBeNull();
    expect(result.current.navigation?.setlistId).toBeUndefined();
  });

  it('a setlist open carries the setlist id', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => {
      result.current.setSetlistNav({ setlistId: 'sl-1', itemId: 'i-1', currentIndex: 0, totalSongs: 2, onPrevSong: vi.fn(), onNextSong: vi.fn() });
    });
    expect(result.current.navigation?.setlistId).toBe('sl-1');
  });
});

describe('a swap that never settles (a stalled Drive read)', () => {
  const stalled = () => new Promise<Blob>(() => {});
  const blue = row({ title: 'Blue Bossa', song_id: 'bb', format: 'standard', default_key: 'c', available_params: [], available_options: { toggles: [], choices: {} } });

  it('Close works and returns where the first open came from, and ends `swapping` at once', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => { await result.current.openBrowseSong(hostedWave, undefined, { from: 'search', returnPath: '/browse' }); });
    getPdfBlob.mockImplementationOnce(stalled);

    await act(async () => { void result.current.switchVersion(pdfWave); });
    expect(result.current.swapping).toBe(true);
    // A swap drives no route loading overlay: the viewer shows its own transition.
    expect(result.current.isLoadingFromRoute).toBe(false);

    await act(async () => { result.current.close(); });
    expect(result.current.viewer).toBeNull();
    expect(result.current.swapping).toBe(false);
    expect(navigateMock).toHaveBeenLastCalledWith('/browse', { replace: true });
  });

  it('after that close a newly opened chart opens, not covered by the old swap', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => { await result.current.openBrowseSong(hostedWave, undefined, { from: 'search', returnPath: '/' }); });
    getPdfBlob.mockImplementationOnce(stalled);
    await act(async () => { void result.current.switchVersion(pdfWave); });
    await act(async () => { result.current.close(); });

    let opened = false;
    await act(async () => { opened = await result.current.openBrowseSong(blue, undefined, { from: 'search', returnPath: '/' }); });
    expect(opened).toBe(true);
    expect(result.current.viewer).toMatchObject({ kind: 'pdf', metadata: { songID: 'bb' } });
    expect(result.current.swapping).toBe(false);
  });

  it('a second pick during a swap replaces the first', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => { await result.current.openBrowseSong(pdfWave, undefined, { from: 'search', returnPath: '/' }); });
    let finishFirst!: (b: Blob) => void;
    getPdfBlob.mockImplementationOnce(() => new Promise<Blob>((r) => { finishFirst = r; }));
    const otherPdf = row({ title: 'Wave', song_id: 'drv:c', format: 'pdf-upload', pdf_file_id: 'c', default_key: 'd', chart_sha256: 'sha-c' });

    let first!: Promise<boolean>;
    await act(async () => { first = result.current.switchVersion(otherPdf); });
    let second = false;
    await act(async () => { second = await result.current.switchVersion(hostedWave); });
    expect(second).toBe(true);
    expect(result.current.viewer).toMatchObject({ metadata: { songID: 'wave-hosted' } });

    let firstOpened: boolean | undefined;
    await act(async () => { finishFirst(new Blob(['%PDF'])); firstOpened = await first; });
    expect(firstOpened).toBe(false);
    expect(result.current.viewer).toMatchObject({ metadata: { songID: 'wave-hosted' } });
    expect(result.current.swapping).toBe(false);
  });
});

describe('a swap over an address that is not the chart\'s own', () => {
  it('a chart opened over /setlist/<id> with no address of its own: the swap leaves the address alone', async () => {
    const { result } = renderHook(() => useHarness(undefined, '/setlist/sl-1'), { wrapper });
    await act(async () => {
      result.current.openPdfUrl('https://test.local/wave.pdf', {
        songTitle: 'Wave', songID: 'wave-hosted', key: 'd', defaultKey: 'd', clef: 'treble', cached: true, generationTimeMs: 0,
      }, undefined, { from: 'spin', returnPath: '/setlist/sl-1' });
    });
    navigateMock.mockClear();
    await act(async () => { await result.current.switchVersion(pdfWave); });
    expect(result.current.viewer).toMatchObject({ metadata: { songID: 'drv:b' } });
    expect(navigateMock).not.toHaveBeenCalled();
  });
});
