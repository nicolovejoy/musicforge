// @vitest-environment happy-dom
//
// #404 code review findings 1+2: the Browse card tap and the search box's
// Return-on-single-match path both call useSongViewer.openBrowseSong now,
// instead of each resolving the preferred key and driving the loading
// overlay separately (three copies of that resolution existed before this).
// Covers: preferred-key resolution + explicit override, the loading-overlay
// dispatch around the fetch, recording the opened key as the new preference,
// the barstock branch, re-entrancy, and metadata pass-through (moved here
// from the old SongListItem test, since SongListItem no longer builds
// metadata itself).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';

// useSongViewer reads the score mirror's context, whose module imports AuthContext
// and so the real Firebase `auth` (memory ci-frontend-firebase-env-trap).
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/services/api', () => ({
  api: {
    generatePDF: vi.fn(),
  },
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => ({ store: null }) }));
vi.mock('@/services/chartOpenWatch', () => ({ beginBarstockOpen: vi.fn() }));
vi.mock('@/services/errorCapture', () => ({ reportHandledError: vi.fn() }));

import { api } from '@/services/api';
import { beginBarstockOpen } from '@/services/chartOpenWatch';
import { reportHandledError } from '@/services/errorCapture';
import { useSongViewer, OPEN_FAILED_MESSAGE } from './useSongViewer';
import { useHistory } from './useHistory';
import { normalizeAvailableOptions } from '@/types/catalog';
import type { SongSummary, Instrument } from '@/types/catalog';
import type { SongRef } from '@/services/perSongPrefsLogic';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

const lushLife: SongSummary = {
  title: 'Lush Life',
  default_key: 'af',
  format: 'standard',
  song_id: 'lush-life-id',
  available_params: [],
  available_options: { toggles: ['hideLyrics'], choices: {} },
  has_lyrics: true,
  presets: [{ clef: 'treble', isAlternate: false, isStandard: true, key: 'af', octave: 0, options: {}, singers: [], subtitle: 'Standard Key' }],
} as unknown as SongSummary;

const barstockSong: SongSummary = {
  title: 'A Barstock Chart',
  default_key: 'c',
  format: 'barstock',
  song_id: 'barstock-id',
  chart_content: '{}',
  available_params: [],
  has_lyrics: true,
} as SongSummary;

const catalog: SongSummary[] = [lushLife, barstockSong];

// A stable mock, not a `useHarness` default parameter — a default arg is
// re-evaluated on every render, so a mock created that way changes identity
// under the async dispatches these tests exercise and assertions against
// `result.current` would silently check the wrong instance.
let setPreferredKeyMock: ReturnType<typeof vi.fn<(ref: SongRef, key: string, defaultKey: string) => Promise<void>>>;

let onOpenErrorMock: ReturnType<typeof vi.fn<(message: string) => void>>;

// A stable identity too: an inline `vi.fn()` in the harness is new each render.
let navigateMock: ReturnType<typeof vi.fn>;

function useHarness(getPreferredKey: (ref: SongRef, defaultKey: string) => string, instrument: Instrument | null = piano) {
  const history = useHistory('test-uid');
  const songViewer = useSongViewer({
    instrument,
    catalog,
    navigate: navigateMock as never,
    location: { pathname: '/browse', search: '', hash: '', state: null, key: 'k' } as never,
    addHistoryEntry: history.addEntry,
    getPreferredKey,
    setPreferredKey: setPreferredKeyMock,
    onOpenError: onOpenErrorMock,
    updateSetlistItem: vi.fn().mockResolvedValue(undefined),
    buildMetadata: (songTitle, key, result, catalogEntry) => ({
      songTitle: catalogEntry?.title ?? songTitle,
      songID: catalogEntry?.song_id,
      key,
      defaultKey: catalogEntry?.default_key ?? key,
      clef: 'treble',
      cached: result.cached,
      generationTimeMs: result.generation_time_ms,
      crop: result.crop,
      songRange: null,
      availableParams: catalogEntry?.available_params ?? [],
      availableOptions: normalizeAvailableOptions(catalogEntry?.available_options),
      presets: catalogEntry?.presets,
      hasLyrics: catalogEntry?.has_lyrics ?? true,
      format: catalogEntry?.format,
      tempoBpm: catalogEntry?.tempo_bpm ?? null,
      tempoStyle: catalogEntry?.tempo_style ?? null,
      timeSignature: catalogEntry?.time_signature ?? null,
    }),
  });
  return { songViewer };
}

function wrapper({ children }: { children: ReactNode }) {
  return <StrictMode>{children}</StrictMode>;
}

const mockGen = vi.mocked(api.generatePDF);

let resolveGen: ((v: { url: string; cached: boolean; generation_time_ms: number }) => void) | null = null;

beforeEach(() => {
  mockGen.mockReset();
  resolveGen = null;
  setPreferredKeyMock = vi.fn().mockResolvedValue(undefined);
  onOpenErrorMock = vi.fn();
  navigateMock = vi.fn();
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('openBrowseSong (#404 code review)', () => {
  it('resolves the concert key via getPreferredKey when no explicit key is given', async () => {
    mockGen.mockResolvedValue({ url: 'https://test.local/x.pdf', cached: false, generation_time_ms: 1 });
    const getPreferredKey = vi.fn().mockReturnValue('c'); // a non-default preference
    const { result } = renderHook(() => useHarness(getPreferredKey), { wrapper });

    await act(async () => {
      await result.current.songViewer.openBrowseSong(lushLife);
    });

    expect(getPreferredKey).toHaveBeenCalledWith({ songID: 'lush-life-id', title: 'Lush Life' }, 'af');
    expect(mockGen).toHaveBeenCalledWith('Lush Life', 'c', 'C', 'treble', 'Piano', undefined, undefined, expect.anything());
  });

  it('an explicit key bypasses getPreferredKey (the standard-key chip click)', async () => {
    mockGen.mockResolvedValue({ url: 'https://test.local/x.pdf', cached: false, generation_time_ms: 1 });
    const getPreferredKey = vi.fn().mockReturnValue('c');
    const { result } = renderHook(() => useHarness(getPreferredKey), { wrapper });

    await act(async () => {
      await result.current.songViewer.openBrowseSong(lushLife, 'af');
    });

    expect(getPreferredKey).not.toHaveBeenCalled();
    expect(mockGen).toHaveBeenCalledWith('Lush Life', 'af', 'C', 'treble', 'Piano', undefined, undefined, expect.anything());
  });

  it('drives isLoadingFromRoute around the fetch, the same overlay openFromCatalog uses', async () => {
    const pending = new Promise<{ url: string; cached: boolean; generation_time_ms: number }>((resolve) => {
      resolveGen = resolve;
    });
    mockGen.mockReturnValue(pending);
    const { result } = renderHook(() => useHarness(() => 'af'), { wrapper });

    let openPromise!: Promise<boolean>;
    act(() => {
      openPromise = result.current.songViewer.openBrowseSong(lushLife);
    });

    expect(result.current.songViewer.isLoadingFromRoute).toBe(true);

    await act(async () => {
      resolveGen!({ url: 'https://test.local/x.pdf', cached: false, generation_time_ms: 1 });
      await openPromise;
    });

    expect(result.current.songViewer.isLoadingFromRoute).toBe(false);
    expect(result.current.songViewer.viewer?.kind).toBe('pdf');
  });

  it('records the opened key as the new preferred key on success', async () => {
    mockGen.mockResolvedValue({ url: 'https://test.local/x.pdf', cached: false, generation_time_ms: 1 });
    const { result, } = renderHook(() => useHarness(() => 'af'), { wrapper });

    await act(async () => {
      await result.current.songViewer.openBrowseSong(lushLife);
    });

    expect(setPreferredKeyMock).toHaveBeenCalledWith({ songID: 'lush-life-id', title: 'Lush Life' }, 'af', 'af');
  });

  it('passes presets and songID through to the opened viewer (regression: Browse-tile opens dropped presets)', async () => {
    mockGen.mockResolvedValue({ url: 'https://test.local/x.pdf', cached: false, generation_time_ms: 1 });
    const { result } = renderHook(() => useHarness(() => 'af'), { wrapper });

    await act(async () => {
      await result.current.songViewer.openBrowseSong(lushLife);
    });

    const viewer = result.current.songViewer.viewer;
    expect(viewer?.kind).toBe('pdf');
    if (viewer?.kind === 'pdf') {
      expect(viewer.metadata.songID).toBe('lush-life-id');
      expect(viewer.metadata.presets).toEqual(lushLife.presets);
    }
  });

  it('routes barstock songs through the barstock viewer without calling generatePDF', async () => {
    const { result } = renderHook(() => useHarness(() => 'c'), { wrapper });

    await act(async () => {
      await result.current.songViewer.openBrowseSong(barstockSong);
    });

    expect(mockGen).not.toHaveBeenCalled();
    expect(result.current.songViewer.viewer?.kind).toBe('barstock');
    expect(setPreferredKeyMock).toHaveBeenCalledWith({ songID: 'barstock-id', title: 'A Barstock Chart' }, 'c', 'c');
  });

  it('a second call while a fetch is already in flight is a no-op (re-entry guard)', async () => {
    const pending = new Promise<{ url: string; cached: boolean; generation_time_ms: number }>((resolve) => {
      resolveGen = resolve;
    });
    mockGen.mockReturnValue(pending);
    const { result } = renderHook(() => useHarness(() => 'af'), { wrapper });

    let firstPromise!: Promise<boolean>;
    act(() => {
      firstPromise = result.current.songViewer.openBrowseSong(lushLife);
    });
    // Second Return press while the first is still loading.
    await act(async () => {
      await result.current.songViewer.openBrowseSong(lushLife);
    });

    expect(mockGen).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveGen!({ url: 'https://test.local/x.pdf', cached: false, generation_time_ms: 1 });
      await firstPromise;
    });

    expect(setPreferredKeyMock).toHaveBeenCalledTimes(1);
  });

  it('a failed generate ends loading without recording a preferred key', async () => {
    mockGen.mockRejectedValue(new Error('boom'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useHarness(() => 'af'), { wrapper });

    await act(async () => {
      await result.current.songViewer.openBrowseSong(lushLife);
    });

    expect(result.current.songViewer.isLoadingFromRoute).toBe(false);
    expect(result.current.songViewer.viewer).toBeNull();
    expect(setPreferredKeyMock).not.toHaveBeenCalled();

    // The re-entry guard must release on failure too — a retry after a
    // failed generate is not permanently locked out.
    mockGen.mockResolvedValue({ url: 'https://test.local/x.pdf', cached: false, generation_time_ms: 1 });
    await act(async () => {
      await result.current.songViewer.openBrowseSong(lushLife);
    });
    expect(mockGen).toHaveBeenCalledTimes(2);

    consoleError.mockRestore();
  });
});

describe('openBrowseSong source override (#1019, wide Home)', () => {
  const HOME = { from: 'search', returnPath: '/' } as const;

  it('a sheet-music open with an override closes to it', async () => {
    mockGen.mockResolvedValue({ url: 'https://test.local/x.pdf', cached: false, generation_time_ms: 1 });
    const { result } = renderHook(() => useHarness(vi.fn().mockReturnValue('af')), { wrapper });
    await act(async () => { await result.current.songViewer.openBrowseSong(lushLife, undefined, HOME); });
    await act(async () => { result.current.songViewer.close(); });
    expect(navigateMock).toHaveBeenLastCalledWith('/', { replace: true });
  });

  it('a BarStock open with an override closes to it', async () => {
    const { result } = renderHook(() => useHarness(vi.fn().mockReturnValue('c')), { wrapper });
    await act(async () => { await result.current.songViewer.openBrowseSong(barstockSong, undefined, HOME); });
    await act(async () => { result.current.songViewer.close(); });
    expect(navigateMock).toHaveBeenLastCalledWith('/', { replace: true });
  });

  it('without an override CLOSE still goes to /browse', async () => {
    mockGen.mockResolvedValue({ url: 'https://test.local/x.pdf', cached: false, generation_time_ms: 1 });
    const { result } = renderHook(() => useHarness(vi.fn().mockReturnValue('af')), { wrapper });
    await act(async () => { await result.current.songViewer.openBrowseSong(lushLife); });
    await act(async () => { result.current.songViewer.close(); });
    expect(navigateMock).toHaveBeenLastCalledWith('/browse', { replace: true });
  });
});

// A tap that opens nothing used to leave no trace: no message for the reader,
// no report for us (2026-10-10, a new user's blank BarStock open).
describe('open path: nothing fails silently', () => {
  it('starts the chart-open watch before a BarStock viewer mounts', async () => {
    const { result } = renderHook(() => useHarness(() => 'c'), { wrapper });

    await act(async () => {
      await result.current.songViewer.openBrowseSong(barstockSong);
    });

    expect(beginBarstockOpen).toHaveBeenCalledTimes(1);
    expect(beginBarstockOpen).toHaveBeenCalledWith({ title: 'A Barstock Chart', chars: 2 });
  });

  it('does not start the watch for a sheet-music open', async () => {
    mockGen.mockResolvedValue({ url: 'https://test.local/x.pdf', cached: false, generation_time_ms: 1 });
    const { result } = renderHook(() => useHarness(() => 'af'), { wrapper });

    await act(async () => {
      await result.current.songViewer.openBrowseSong(lushLife);
    });

    expect(beginBarstockOpen).not.toHaveBeenCalled();
  });

  it('tells the reader when a generate fails', async () => {
    mockGen.mockRejectedValue(new Error('boom'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useHarness(() => 'af'), { wrapper });

    await act(async () => {
      await result.current.songViewer.openBrowseSong(lushLife);
    });

    expect(onOpenErrorMock).toHaveBeenCalledWith(OPEN_FAILED_MESSAGE);
  });

  it('reports a tap with no instrument set, and tells the reader', async () => {
    const { result } = renderHook(() => useHarness(() => 'af', null), { wrapper });

    await act(async () => {
      await result.current.songViewer.openBrowseSong(lushLife);
    });

    expect(mockGen).not.toHaveBeenCalled();
    expect(reportHandledError).toHaveBeenCalledWith('Chart open bailed out: no instrument', expect.any(String));
    expect(onOpenErrorMock).toHaveBeenCalledWith(OPEN_FAILED_MESSAGE);
  });

  it('reports a BarStock open that has no chart text, and tells the reader', () => {
    const { result } = renderHook(() => useHarness(() => 'c'), { wrapper });

    act(() => {
      result.current.songViewer.openBarstock({ ...barstockSong, chart_content: '' } as SongSummary, 'c');
    });

    expect(result.current.songViewer.viewer).toBeNull();
    expect(reportHandledError).toHaveBeenCalledWith('Chart open bailed out: no chart text', expect.any(String));
    expect(onOpenErrorMock).toHaveBeenCalledWith(OPEN_FAILED_MESSAGE);
  });

  it('a quick second tap is dropped without a report', async () => {
    mockGen.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useHarness(() => 'af'), { wrapper });

    act(() => { void result.current.songViewer.openBrowseSong(lushLife); });
    await act(async () => {
      await result.current.songViewer.openBrowseSong(lushLife);
    });

    expect(reportHandledError).not.toHaveBeenCalled();
    expect(onOpenErrorMock).not.toHaveBeenCalled();
  });

  it('reports a tap dropped because an earlier open never finished', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    mockGen.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useHarness(() => 'af'), { wrapper });

    act(() => { void result.current.songViewer.openBrowseSong(lushLife); });
    vi.setSystemTime(Date.now() + 21_000);
    await act(async () => {
      await result.current.songViewer.openBrowseSong(barstockSong);
    });

    expect(reportHandledError).toHaveBeenCalledWith('Chart open bailed out: an earlier open never finished', expect.any(String));
    expect(onOpenErrorMock).toHaveBeenCalledWith(OPEN_FAILED_MESSAGE);
  });
});

describe('openBrowseSong says whether a chart opened (#1019 Phase 4)', () => {
  it('true for a sheet-music open and a BarStock open', async () => {
    mockGen.mockResolvedValue({ url: 'https://test.local/x.pdf', cached: false, generation_time_ms: 1 });
    const { result } = renderHook(() => useHarness(() => 'af'), { wrapper });
    let sheet: boolean | void = undefined;
    await act(async () => { sheet = await result.current.songViewer.openBrowseSong(lushLife); });
    expect(sheet).toBe(true);
    let chords: boolean | void = undefined;
    await act(async () => { chords = await result.current.songViewer.openBrowseSong(barstockSong); });
    expect(chords).toBe(true);
  });

  it('false for a failed generate, a BarStock song without chart text and a tap with no instrument', async () => {
    mockGen.mockRejectedValue(new Error('boom'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useHarness(() => 'af'), { wrapper });
    let failed: boolean | void = undefined;
    await act(async () => { failed = await result.current.songViewer.openBrowseSong(lushLife); });
    expect(failed).toBe(false);
    let noText: boolean | void = undefined;
    await act(async () => {
      noText = await result.current.songViewer.openBrowseSong({ ...barstockSong, chart_content: '' } as SongSummary);
    });
    expect(noText).toBe(false);

    const bare = renderHook(() => useHarness(() => 'af', null), { wrapper });
    let noInstrument: boolean | void = undefined;
    await act(async () => { noInstrument = await bare.result.current.songViewer.openBrowseSong(lushLife); });
    expect(noInstrument).toBe(false);
  });

  it('false for a second tap swallowed by the re-entry guard; the first tap still says true', async () => {
    const pending = new Promise<{ url: string; cached: boolean; generation_time_ms: number }>((resolve) => { resolveGen = resolve; });
    mockGen.mockReturnValue(pending);
    const { result } = renderHook(() => useHarness(() => 'af'), { wrapper });
    let first!: Promise<boolean | void>;
    act(() => { first = result.current.songViewer.openBrowseSong(lushLife); });
    let second: boolean | void = undefined;
    await act(async () => { second = await result.current.songViewer.openBrowseSong(lushLife); });
    expect(second).toBe(false);
    let firstResult: boolean | void = undefined;
    await act(async () => {
      resolveGen!({ url: 'https://test.local/x.pdf', cached: false, generation_time_ms: 1 });
      firstResult = await first;
    });
    expect(firstResult).toBe(true);
  });
});
