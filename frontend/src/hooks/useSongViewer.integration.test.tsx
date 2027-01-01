// @vitest-environment happy-dom
//
// Integration tests for useSongViewer + useHistory wiring.
//
// Goal: cover the bug class that landed today and yesterday — Bug A (octave
// bumps not recorded), Bug B (options dropped on re-open from history), and
// the no-dedupe history sequence. These bugs live above pure-reducer logic
// (where songViewerReducer.test.ts covers state transitions) and below the
// browser (where Playwright would cover real Esc/navigation), so neither
// existing layer caught them.
//
// Strategy: render both hooks with mocked deps, drive the user flow via the
// returned action callbacks, and assert against (a) the api.generatePDF call
// log, (b) the history array.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';

// useSongViewer reads the score mirror's context, whose module imports AuthContext
// and so the real Firebase `auth` (memory ci-frontend-firebase-env-trap).
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }));
// Mock api before importing modules that consume it.
vi.mock('@/services/api', () => ({
  api: {
    generatePDF: vi.fn(),
  },
}));
// Mutable so the uploaded-PDF tests below can connect a real store for the
// duration of one test, while every other test keeps the previous `store:
// null` default (they never touch the upload path).
const storageMock = vi.hoisted(() => ({ store: null as import('@/storage/chartStore').ChartStore | null }));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storageMock }));
// So the "beacon suppressed" test can assert on calls without a real fetch.
vi.mock('@/services/usageBeacon', () => ({ sendTelemetry: vi.fn() }));

import { api } from '@/services/api';
import { sendTelemetry } from '@/services/usageBeacon';
import { REFRESH_FAILED_MESSAGE, useSongViewer } from './useSongViewer';
import { useHistory } from './useHistory';
import { normalizeAvailableOptions } from '@/types/catalog';
import type { SongSummary, Instrument } from '@/types/catalog';
import type { HistoryEntry } from '@/types/history';
import { InMemoryChartStore } from '@/storage/chartStore';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from '@/contexts/MirrorContext';
import copy from '@/content/offlinePdfs.json';

// --- Fixtures ---

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

const lushLife: SongSummary = {
  title: 'Lush Life',
  default_key: 'af',
  format: 'standard',
  available_params: [],
  available_options: { toggles: ['hideLyrics'], choices: {} },
  has_lyrics: true,
};

const catalog: SongSummary[] = [lushLife];

// --- Test harness: wires useHistory into useSongViewer the same way App.tsx does ---

function useHarness(
  catalogOverride?: SongSummary[],
  onOpenError?: (message: string) => void,
  updateSetlistItem: (setlistId: string, itemId: string, patch: never) => Promise<void> = vi.fn().mockResolvedValue(undefined),
) {
  const history = useHistory('test-uid');
  const songViewer = useSongViewer({
    instrument: piano,
    catalog: catalogOverride ?? catalog,
    navigate: vi.fn() as never,
    location: { pathname: '/browse', search: '', hash: '', state: null, key: 'k' } as never,
    addHistoryEntry: history.addEntry,
    getPreferredKey: (_ref, defaultKey) => defaultKey,
    setPreferredKey: vi.fn().mockResolvedValue(undefined),
    updateSetlistItem: updateSetlistItem as never,
    buildMetadata: (songTitle, key, result, catalogEntry) => ({
      songTitle: catalogEntry?.title ?? songTitle,
      key,
      defaultKey: catalogEntry?.default_key ?? key,
      clef: 'treble',
      cached: result.cached,
      generationTimeMs: result.generation_time_ms,
      crop: result.crop,
      songRange: null,
      availableParams: catalogEntry?.available_params ?? [],
      availableOptions: normalizeAvailableOptions(catalogEntry?.available_options),
      hasLyrics: catalogEntry?.has_lyrics ?? true,
      format: catalogEntry?.format,
      tempoBpm: catalogEntry?.tempo_bpm ?? null,
      tempoStyle: catalogEntry?.tempo_style ?? null,
      timeSignature: catalogEntry?.time_signature ?? null,
    }),
    onOpenError,
  });
  return { history, songViewer };
}

// Wrap in StrictMode so the test catches the dev-time double-dispatch bug
// (setState updaters are intentionally invoked twice in StrictMode; any
// side-effect scheduling that happens inside the updater fires twice).
function wrapper({ children }: { children: ReactNode }) {
  return <StrictMode>{children}</StrictMode>;
}

// --- Helpers ---

function generateUrl(...parts: (string | number | boolean | undefined)[]): string {
  return `https://test.local/${parts.map((p) => p ?? '').join('-')}.pdf`;
}

const mockGen = vi.mocked(api.generatePDF);
const mockSendTelemetry = vi.mocked(sendTelemetry);

beforeEach(() => {
  localStorage.clear();
  mockGen.mockReset();
  mockSendTelemetry.mockClear();
  // Default: echo args back into URL so tests can assert on the recipe.
  mockGen.mockImplementation(async (song, key, _trans, _clef, _label, octaveOffset, params) => ({
    url: generateUrl(song, key, octaveOffset ?? 0, JSON.stringify(params ?? {})),
    cached: false,
    generation_time_ms: 1,
  }));
});

afterEach(() => {
  vi.clearAllMocks();
  storageMock.store = null;
});

// =============================================================================
// Bug A: an octave change records a history entry
// =============================================================================

describe('octave bump records history (Bug A)', () => {
  it('writes a new entry when the user bumps octave', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });

    await act(async () => {
      await result.current.songViewer.openFromCatalog(0);
    });
    expect(result.current.history.history).toHaveLength(1);
    expect(result.current.history.history[0].chartRendition?.octaveOffset).toBe(0);

    await act(async () => {
      await result.current.songViewer.handleUpdateRendition({ octaveOffset: 1 });
    });

    // Two entries: the original open + the octave bump (no dedupe).
    expect(result.current.history.history).toHaveLength(2);
    expect(result.current.history.history[0].octaveOffset).toBe(1);
    expect(result.current.history.history[0].chartRendition?.octaveOffset).toBe(1);
    expect(result.current.history.history[1].octaveOffset).toBe(0);
  });

  it('preserves chart options across an octave bump', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });

    await act(async () => {
      await result.current.songViewer.openFromCatalog(0);
    });

    // The modal applies hideLyrics through the canonical rendition path.
    await act(async () => {
      await result.current.songViewer.handleUpdateRendition({ options: { hideLyrics: true } });
    });

    mockGen.mockClear();
    await act(async () => {
      await result.current.songViewer.handleUpdateRendition({ octaveOffset: 1 });
    });

    // The octave-bump generate call must carry hideLyrics — otherwise the PDF
    // re-renders without the option (the regression class of Bug B).
    expect(mockGen).toHaveBeenCalledTimes(1);
    expect(mockGen.mock.calls[0][6]).toEqual({ hideLyrics: true });

    // History entry from the bump records the recipe (octave + options).
    const top = result.current.history.history[0];
    expect(top.octaveOffset).toBe(1);
    expect(top.chartRendition?.options).toEqual({ hideLyrics: true });
  });
});

// =============================================================================
// Bug B: openFromHistory forwards rendition options to api.generatePDF
// =============================================================================

describe('open-from-history reproduces the recipe (Bug B)', () => {
  it('forwards options + clef + lyricsLanguage from the entry rendition', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });

    const entry: HistoryEntry = {
      id: 'test-entry-1',
      songTitle: 'Lush Life',
      concertKey: 'af',
      instrumentId: 'concert',
      octaveOffset: 1,
      timestamp: 1000,
      chartRendition: {
        title: 'Lush Life',
        concertKey: 'af',
        octaveOffset: 1,
        options: { hideLyrics: true },
        lyricsLanguage: 'es',
      },
    };

    mockGen.mockClear();
    await act(async () => {
      await result.current.songViewer.openFromHistory(entry);
    });

    expect(mockGen).toHaveBeenCalledTimes(1);
    const [, key, , , , octave, params] = mockGen.mock.calls[0];
    expect(key).toBe('af');
    expect(octave).toBe(1);
    // Clef is PersonalPresentation, not part of the rendition. B-2 will layer
    // whatClef onto these params from the user's profile at the call site;
    // for now openFromHistory passes only the rendition's recipe.
    expect(params).toEqual({ hideLyrics: true, lyricsLanguage: 'es' });
  });

  it('propagates rendition tempoBpm + timeSignature into viewer metadata (R-0.2)', async () => {
    // The metronome reads viewer.metadata.tempoBpm / timeSignature. If
    // openFromHistory drops the rendition's tempo, reopening from history
    // resets the metronome to the catalog default — losing the user's saved
    // performance tempo. Rendition values must override catalog defaults.
    const { result } = renderHook(() => useHarness(), { wrapper });

    const entry: HistoryEntry = {
      id: 'test-entry-tempo',
      songTitle: 'Lush Life',
      concertKey: 'af',
      instrumentId: 'concert',
      octaveOffset: 0,
      timestamp: 1000,
      chartRendition: {
        title: 'Lush Life',
        concertKey: 'af',
        octaveOffset: 0,
        tempoBpm: 130,
        timeSignature: '3/4',
      },
    };

    await act(async () => {
      await result.current.songViewer.openFromHistory(entry);
    });

    const viewer = result.current.songViewer.viewer;
    expect(viewer?.kind).toBe('pdf');
    if (viewer?.kind !== 'pdf') return;
    expect(viewer.metadata.tempoBpm).toBe(130);
    expect(viewer.metadata.timeSignature).toBe('3/4');
  });

  it('seeds viewer params so the next octave bump preserves them', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });

    const entry: HistoryEntry = {
      id: 'test-entry-2',
      songTitle: 'Lush Life',
      concertKey: 'af',
      instrumentId: 'concert',
      octaveOffset: 0,
      timestamp: 1000,
      chartRendition: {
        title: 'Lush Life',
        concertKey: 'af',
        octaveOffset: 0,
        options: { hideLyrics: true },
      },
    };

    await act(async () => {
      await result.current.songViewer.openFromHistory(entry);
    });

    mockGen.mockClear();
    await act(async () => {
      await result.current.songViewer.handleUpdateRendition({ octaveOffset: 1 });
    });

    // The octave bump after open-from-history must still carry hideLyrics
    // through to the backend. Without the OPEN_PDF.params seeding, the next
    // generate call would drop the option.
    expect(mockGen.mock.calls[0][6]).toEqual({ hideLyrics: true });
  });
});

// =============================================================================
// History sequence — no dedupe (docs/data-model.md)
// =============================================================================

describe('history is a sequential log (no dedupe-by-title)', () => {
  it('every distinct view of the same song produces a separate row', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });

    await act(async () => {
      await result.current.songViewer.openFromCatalog(0);
    });
    await act(async () => {
      await result.current.songViewer.handleUpdateRendition({ concertKey: 'bf' });
    });
    await act(async () => {
      await result.current.songViewer.handleUpdateRendition({ octaveOffset: 1 });
    });

    expect(result.current.history.history).toHaveLength(3);
    // Most recent first.
    expect(result.current.history.history[0].chartRendition?.octaveOffset).toBe(1);
    expect(result.current.history.history[0].chartRendition?.concertKey).toBe('bf');
    expect(result.current.history.history[1].chartRendition?.concertKey).toBe('bf');
    expect(result.current.history.history[1].chartRendition?.octaveOffset).toBe(0);
    expect(result.current.history.history[2].chartRendition?.concertKey).toBe('af');
  });

  it('does not collapse identical-recipe rows (UI may collapse later)', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });

    await act(async () => {
      await result.current.songViewer.openFromCatalog(0);
    });
    await act(async () => {
      await result.current.songViewer.openFromCatalog(0);
    });

    expect(result.current.history.history).toHaveLength(2);
  });
});

// =============================================================================
// setSetlistNav is idempotent for value-equal nav (2026-07-19 render loop)
// =============================================================================
//
// SetlistViewer re-sends nav on every parent render, and its loadSong identity
// follows its props — with an identity-unstable prop from App, every render
// produced a "new" nav. When setSetlistNav answered each call with a state
// update, the update re-rendered App, which re-created the unstable prop:
// an infinite loop ("Maximum update depth exceeded") that wedged the app the
// moment a song was opened from a setlist, leaving the Browse nav link dead
// after Esc. These tests pin the fix: a value-equal call must be a complete
// no-op (no state change, no re-render), while the LATEST callbacks must still
// be the ones invoked.

describe('setSetlistNav idempotence (render-loop regression)', () => {
  const navValues = { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 3 };

  it('value-equal re-sends with fresh callback identities cause no re-render', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });

    await act(async () => {
      result.current.songViewer.setSetlistNav({
        ...navValues,
        onPrevSong: vi.fn(),
        onNextSong: vi.fn(),
      });
    });
    const navAfterFirst = result.current.songViewer.navigation;
    expect(navAfterFirst?.setlistId).toBe('sl-1');

    // Simulate the parent re-sending on every render, as SetlistViewer does.
    await act(async () => {
      for (let i = 0; i < 50; i++) {
        result.current.songViewer.setSetlistNav({
          ...navValues,
          onPrevSong: vi.fn(),
          onNextSong: vi.fn(),
        });
      }
    });

    // No state change → memoized navigation keeps its identity.
    expect(result.current.songViewer.navigation).toBe(navAfterFirst);
  });

  it('still invokes the LATEST callbacks after value-equal re-sends', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });

    const firstNext = vi.fn();
    await act(async () => {
      result.current.songViewer.setSetlistNav({
        ...navValues,
        onPrevSong: vi.fn(),
        onNextSong: firstNext,
      });
    });

    const latestNext = vi.fn();
    await act(async () => {
      result.current.songViewer.setSetlistNav({
        ...navValues,
        onPrevSong: vi.fn(),
        onNextSong: latestNext,
      });
    });

    result.current.songViewer.navigation?.onNextSong();
    expect(latestNext).toHaveBeenCalledTimes(1);
    expect(firstNext).not.toHaveBeenCalled();
  });

  it('value CHANGES still update navigation, and clearing works once', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });

    await act(async () => {
      result.current.songViewer.setSetlistNav({
        ...navValues,
        onPrevSong: vi.fn(),
        onNextSong: vi.fn(),
      });
    });
    const before = result.current.songViewer.navigation;

    await act(async () => {
      result.current.songViewer.setSetlistNav({
        ...navValues,
        currentIndex: 1,
        onPrevSong: vi.fn(),
        onNextSong: vi.fn(),
      });
    });
    expect(result.current.songViewer.navigation).not.toBe(before);
    expect(result.current.songViewer.navigation?.currentIndex).toBe(1);

    await act(async () => {
      result.current.songViewer.setSetlistNav(null);
    });
    const cleared = result.current.songViewer.navigation;
    expect(cleared).toBeNull();

    // Repeated clears are also no-ops (no state churn while unmounting).
    await act(async () => {
      result.current.songViewer.setSetlistNav(null);
    });
    expect(result.current.songViewer.navigation).toBe(cleared);
  });

  it('updates the live item-write permission without changing song identity', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });

    await act(async () => {
      result.current.songViewer.setSetlistNav({
        ...navValues,
        canWriteItem: true,
        onPrevSong: vi.fn(),
        onNextSong: vi.fn(),
      });
    });
    const before = result.current.songViewer.navigation;
    expect(before?.canWriteItem).toBe(true);

    await act(async () => {
      result.current.songViewer.setSetlistNav({
        ...navValues,
        canWriteItem: false,
        onPrevSong: vi.fn(),
        onNextSong: vi.fn(),
      });
    });

    expect(result.current.songViewer.navigation).not.toBe(before);
    expect(result.current.songViewer.navigation?.canWriteItem).toBe(false);
  });
});

// =============================================================================
// Uploaded PDFs (#drv) — no backend render (Task 8 review fix round 1)
// =============================================================================

function driveSong(fileId: string): SongSummary {
  return {
    title: 'Blue Bossa (Drive)',
    default_key: 'c',
    format: 'pdf-upload',
    pdf_file_id: fileId,
    song_id: `drv:${fileId}`,
  };
}

describe('uploaded PDFs (#drv) skip api.generatePDF', () => {
  it('opening a pdf-upload song from the catalog dispatches OPEN_PDF with metadata.uploaded and never calls api.generatePDF', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.uploadPdf('Blue Bossa (Drive)', new Blob(['%PDF']));
    storageMock.store = store;

    const uploadedCatalog: SongSummary[] = [driveSong(chart.id)];
    const { result } = renderHook(() => useHarness(uploadedCatalog), { wrapper });

    mockGen.mockClear();
    await act(async () => {
      await result.current.songViewer.openFromCatalog(0);
    });

    expect(mockGen).not.toHaveBeenCalled();
    expect(result.current.songViewer.viewer).toMatchObject({
      kind: 'pdf',
      metadata: { uploaded: true, songTitle: 'Blue Bossa (Drive)' },
    });
  });

  it('navigateCatalog (prev/next) landing on an uploaded entry also skips api.generatePDF', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.uploadPdf('Blue Bossa (Drive)', new Blob(['%PDF']));
    storageMock.store = store;

    const mixedCatalog: SongSummary[] = [lushLife, driveSong(chart.id)];
    const { result } = renderHook(() => useHarness(mixedCatalog), { wrapper });

    // Open the first (standard) song so catalogIndex/catalogTotal are set and
    // `navigation.onNextSong` resolves to `navigateCatalog(1)`.
    await act(async () => {
      await result.current.songViewer.openFromCatalog(0);
    });
    expect(result.current.songViewer.navigation?.currentIndex).toBe(0);

    mockGen.mockClear();
    const onNextSong = result.current.songViewer.navigation?.onNextSong as (() => Promise<void>) | undefined;
    await act(async () => {
      await onNextSong?.();
    });

    expect(mockGen).not.toHaveBeenCalled();
    expect(result.current.songViewer.navigation?.currentIndex).toBe(1);
    expect(result.current.songViewer.viewer).toMatchObject({
      kind: 'pdf',
      metadata: { uploaded: true, songTitle: 'Blue Bossa (Drive)' },
    });
  });

  // Task 8 review, fix round 2, finding 2: the song_open beacon guard keyed
  // only on `entry.songID?.startsWith('drv:')` misses when the catalog is
  // empty (or stale) at the moment the ADD_HISTORY_ENTRY effect actually
  // runs — buildSongViewRecord re-resolves songID by TITLE against
  // catalogRef.current independently of the metadata the song was opened
  // with, so a race there yields songID: null even for a genuinely
  // uploaded chart. The fix (songViewerReducer.ts) threads `uploaded`
  // through the ADD_HISTORY_ENTRY effect itself so the executor
  // (useSongViewer.ts) has a second, un-stale signal.
  it('suppresses the song_open beacon when metadata.uploaded is true even if the catalog empties before the history effect runs (songID resolves to null)', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.uploadPdf('Blue Bossa (Drive)', new Blob(['%PDF']));
    storageMock.store = store;

    const uploadedCatalog: SongSummary[] = [driveSong(chart.id)];
    const { result, rerender } = renderHook(
      (props: { catalog: SongSummary[] }) => useHarness(props.catalog),
      { initialProps: { catalog: uploadedCatalog }, wrapper },
    );

    await act(async () => {
      // openFromCatalog runs synchronously up to its first await (inside
      // openUploadedPdfAction's getPdfBlob call) — cat[0] (the uploaded
      // song) is captured before that. Emptying the catalog right here,
      // before awaiting, updates catalogRef.current (synced via the hook's
      // own useLayoutEffect) well before the ADD_HISTORY_ENTRY side effect
      // fires in its queued microtask, reproducing "catalog empty at view
      // time" deterministically rather than racing real timers.
      const openPromise = result.current.songViewer.openFromCatalog(0);
      rerender({ catalog: [] });
      await openPromise;
    });

    // The open itself still succeeded (storage doesn't care about the catalog).
    expect(result.current.songViewer.viewer).toMatchObject({ kind: 'pdf', metadata: { uploaded: true } });
    // Confirms the race actually landed: history's own songID resolution
    // (buildSongViewRecord) really did come back null here.
    expect(result.current.history.history[0].songID).toBeNull();
    // The point of this test: uploaded: true alone is enough to suppress
    // the beacon, independent of the (now-null) songID prefix check.
    expect(mockSendTelemetry).not.toHaveBeenCalled();
  });
});

// The PDF viewer asks for a refresh when a blob: URL has gone stale (the page
// was backgrounded). A refresh that brings no fresh URL used to say nothing.
describe('a failed PDF refresh says so', () => {
  const pdfUrlOf = (viewer: unknown) => (viewer as { pdfUrl?: string } | null)?.pdfUrl;

  it('a catalog chart whose render fails: the reader is told once and the open chart stays', async () => {
    const onOpenError = vi.fn();
    const { result } = renderHook(() => useHarness(undefined, onOpenError), { wrapper });
    await act(async () => { await result.current.songViewer.openFromCatalog(0); });
    const before = result.current.songViewer.viewer;

    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGen.mockRejectedValueOnce(new Error('render failed'));
    let refreshed: boolean | undefined;
    await act(async () => { refreshed = await result.current.songViewer.handleRefresh(); });

    // False tells the viewer no URL is coming, so it shows its Retry.
    expect(refreshed).toBe(false);
    expect(onOpenError).toHaveBeenCalledTimes(1);
    expect(onOpenError).toHaveBeenCalledWith(REFRESH_FAILED_MESSAGE);
    expect(result.current.songViewer.viewer).toBe(before);
  });

  it('an uploaded PDF whose read fails: the reader gets the read\'s own words and the open chart stays', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.uploadPdf('Blue Bossa (Drive)', new Blob(['%PDF']));
    storageMock.store = store;
    const onOpenError = vi.fn();
    const { result } = renderHook(() => useHarness([driveSong(chart.id)], onOpenError), { wrapper });
    await act(async () => { await result.current.songViewer.openFromCatalog(0); });
    const before = result.current.songViewer.viewer;
    expect(pdfUrlOf(before)).toMatch(/^blob:/);

    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'getPdfBlob').mockRejectedValueOnce(new Error('Drive did not answer'));
    await act(async () => { await result.current.songViewer.handleRefresh(); });

    expect(onOpenError).toHaveBeenCalledTimes(1);
    expect(onOpenError).toHaveBeenCalledWith('Drive did not answer');
    expect(result.current.songViewer.viewer).toBe(before);
  });

  it('an uploaded PDF with no storage connected any more is told the plain line', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.uploadPdf('Blue Bossa (Drive)', new Blob(['%PDF']));
    storageMock.store = store;
    const onOpenError = vi.fn();
    const { result, rerender } = renderHook(() => useHarness([driveSong(chart.id)], onOpenError), { wrapper });
    await act(async () => { await result.current.songViewer.openFromCatalog(0); });

    storageMock.store = null;
    rerender();
    await act(async () => { await result.current.songViewer.handleRefresh(); });
    expect(onOpenError).toHaveBeenCalledTimes(1);
    expect(onOpenError).toHaveBeenCalledWith(REFRESH_FAILED_MESSAGE);
  });

  it('a refresh that works says nothing', async () => {
    const onOpenError = vi.fn();
    const { result } = renderHook(() => useHarness(undefined, onOpenError), { wrapper });
    await act(async () => { await result.current.songViewer.openFromCatalog(0); });
    let refreshed: boolean | undefined;
    await act(async () => { refreshed = await result.current.songViewer.handleRefresh(); });
    expect(refreshed).toBe(true);
    expect(onOpenError).not.toHaveBeenCalled();
  });

  it('a refresh that fails after the reader has closed the chart says nothing', async () => {
    const onOpenError = vi.fn();
    const { result } = renderHook(() => useHarness(undefined, onOpenError), { wrapper });
    await act(async () => { await result.current.songViewer.openFromCatalog(0); });

    vi.spyOn(console, 'error').mockImplementation(() => {});
    let fail: (error: Error) => void = () => {};
    mockGen.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
    let refresh: Promise<unknown> = Promise.resolve();
    act(() => { refresh = result.current.songViewer.handleRefresh(); });
    act(() => { result.current.songViewer.close(); });
    await act(async () => { fail(new Error('render failed')); await refresh; });
    expect(onOpenError).not.toHaveBeenCalled();
  });
});

// #708: SetlistViewer's open path for an uploaded PDF row. Like
// renderLilypondChart it hands back URL + metadata and leaves the open (and
// the setlist's own selection) to the caller.
describe('readUploadedPdf (the setlist open path for an uploaded PDF, #708)', () => {
  it('reads the blob from the person\'s storage and returns URL + uploaded metadata, with no generatePDF call and no viewer opened', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.uploadPdf('Blue Bossa (Drive)', new Blob(['%PDF']));
    storageMock.store = store;
    const song = driveSong(chart.id);
    const { result } = renderHook(() => useHarness([song]), { wrapper });

    mockGen.mockClear();
    let built: { pdfUrl: string; metadata: { uploaded?: boolean; songTitle: string; songID?: string | null } } | undefined;
    await act(async () => {
      built = await result.current.songViewer.readUploadedPdf(song);
    });

    expect(built?.pdfUrl.startsWith('blob:')).toBe(true);
    expect(built?.metadata).toMatchObject({ uploaded: true, songTitle: 'Blue Bossa (Drive)', songID: `drv:${chart.id}` });
    expect(mockGen).not.toHaveBeenCalled();
    expect(result.current.songViewer.viewer).toBeNull();
  });

  it('with no storage connected it says so through onOpenError and rejects', async () => {
    const onOpenError = vi.fn();
    const song = driveSong('f1');
    const { result } = renderHook(() => useHarness([song], onOpenError), { wrapper });

    await act(async () => {
      await expect(result.current.songViewer.readUploadedPdf(song)).rejects.toThrow('Connect your storage to open this chart.');
    });
    expect(onOpenError).toHaveBeenCalledWith('Connect your storage to open this chart.');
  });

  it('with no storage connected and the device offline it says the PDF is not saved here (render on device on)', async () => {
    const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      const onOpenError = vi.fn();
      const song = driveSong('f1');
      // The mirror is up (render on device on) and holds no copy; with no mirror the connect sentence stays.
      const mirror = new InMemoryScoreMirror();
      const withMirror = ({ children }: { children: ReactNode }) => (
        <StrictMode><MirrorProvider mirror={mirror}>{children}</MirrorProvider></StrictMode>
      );
      const { result } = renderHook(() => useHarness([song], onOpenError), { wrapper: withMirror });

      await act(async () => {
        await expect(result.current.songViewer.readUploadedPdf(song)).rejects.toThrow(copy.viewer.notSaved);
      });
      expect(onOpenError).toHaveBeenCalledWith(copy.viewer.notSaved);
    } finally {
      offline.mockRestore();
    }
  });

  it('a failed open from the catalog calls onOpenError with the text', async () => {
    const onOpenError = vi.fn();
    const song = driveSong('f1');
    const { result } = renderHook(() => useHarness([song], onOpenError), { wrapper });

    await act(async () => {
      await result.current.songViewer.openFromCatalog(0);
    });
    expect(onOpenError).toHaveBeenCalledWith('Connect your storage to open this chart.');
    expect(result.current.songViewer.viewer).toBeNull();
  });

  it('a failed read reports through onOpenError and rejects', async () => {
    storageMock.store = new InMemoryChartStore();
    const onOpenError = vi.fn();
    const song = driveSong('gone');
    const { result } = renderHook(() => useHarness([song], onOpenError), { wrapper });

    await act(async () => {
      await expect(result.current.songViewer.readUploadedPdf(song)).rejects.toThrow('not found');
    });
    expect(onOpenError).toHaveBeenCalledTimes(1);
    expect(onOpenError).toHaveBeenCalledWith('not found');
  });

  it('with report: false a failed read rejects without calling onOpenError (the Groove Sync follower shows its own panel)', async () => {
    storageMock.store = new InMemoryChartStore();
    const onOpenError = vi.fn();
    const song = driveSong('gone');
    const { result } = renderHook(() => useHarness([song], onOpenError), { wrapper });

    await act(async () => {
      await expect(result.current.songViewer.readUploadedPdf(song, { report: false })).rejects.toThrow('not found');
    });
    expect(onOpenError).not.toHaveBeenCalled();
  });
});

// =============================================================================
// #532 (the clef-displacement pref was removed 2026-11-02): every
// api.generatePDF/getCachedKeys call this hook makes carries the plain
// instrument clef, with no displacement suffix.
// =============================================================================

describe('generatePDF always gets the instrument clef as written', () => {
  it('openFromCatalog and openBrowseSong', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => {
      await result.current.songViewer.openFromCatalog(0);
    });
    expect(mockGen.mock.calls[0][3]).toBe('treble');
    mockGen.mockClear();
    await act(async () => {
      await result.current.songViewer.openBrowseSong(lushLife);
    });
    expect(mockGen.mock.calls[0][3]).toBe('treble');
  });

  it('an octave change, a key change and handleRefresh', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => {
      await result.current.songViewer.openFromCatalog(0);
    });
    for (const run of [
      () => result.current.songViewer.handleUpdateRendition({ octaveOffset: 1 }),
      () => result.current.songViewer.handleUpdateRendition({ concertKey: 'g' }),
      () => result.current.songViewer.handleRefresh(),
    ]) {
      mockGen.mockClear();
      await act(async () => { await run(); });
      expect(mockGen.mock.calls[0][3]).toBe('treble');
    }
  });
});

// =============================================================================
// Rendition propagation review (2026-09-25)
// =============================================================================

// Rendition propagation review, leak 1: docs/superpowers/specs/2026-09-25-rendition-propagation-review.md
describe('LEAK 1: octave twin through handleUpdateRendition', () => {
  it('handleUpdateRendition({octaveOffset: 1}) moves the one octave the viewer has', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => {
      await result.current.songViewer.openFromCatalog(0);
    });
    await act(async () => {
      await result.current.songViewer.handleUpdateRendition({ octaveOffset: 1 });
    });
    const viewer = result.current.songViewer.viewer;
    expect(viewer?.kind).toBe('pdf');
    if (viewer?.kind !== 'pdf') return;
    expect(viewer.rendition.octaveOffset).toBe(1);
    expect(
      'octaveOffset' in viewer,
      'LEAK 1: a second octave field on the PDF viewer is the stale twin App used to hand PDFViewer',
    ).toBe(false);
  });
});

// Rendition propagation review, leak 2: docs/superpowers/specs/2026-09-25-rendition-propagation-review.md
describe('LEAK 2: the leader octave does not revert', () => {
  it('handleRefresh after an octave bump regenerates at the new octave', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => {
      await result.current.songViewer.openFromCatalog(0);
    });
    await act(async () => {
      await result.current.songViewer.handleUpdateRendition({ octaveOffset: 1 });
    });
    mockGen.mockClear();
    await act(async () => {
      await result.current.songViewer.handleRefresh();
    });
    expect(mockGen).toHaveBeenCalledTimes(1);
    // generatePDF(song, key, transposition, clef, label, octaveOffset, params, allowed)
    expect(
      mockGen.mock.calls[0][5],
      'LEAK 2: handleRefresh regenerated at the stale viewer.octaveOffset',
    ).toBe(1);
  });
});

// Rendition propagation review, leak 8: docs/superpowers/specs/2026-09-25-rendition-propagation-review.md
describe('LEAK 8: barstock reopen from history keeps its tempo', () => {
  it('openFromHistory on a barstock chart applies chartRendition.tempoBpm', async () => {
    const blueBossa: SongSummary = {
      title: 'Blue Bossa',
      default_key: 'c',
      format: 'barstock',
      chart_content: 'Title: Blue Bossa\nKey: C\nTempo: 120\nTime: 4/4\n\n| C | F | G | C |',
      tempo_bpm: 120,
      time_signature: '4/4',
      available_params: [],
      available_options: { toggles: [], choices: {} },
      has_lyrics: false,
    } as SongSummary;
    const { result } = renderHook(() => useHarness([blueBossa]), { wrapper });

    const entry: HistoryEntry = {
      id: 'barstock-tempo',
      songTitle: 'Blue Bossa',
      concertKey: 'c',
      instrumentId: 'concert',
      octaveOffset: 0,
      timestamp: 1000,
      chartRendition: {
        title: 'Blue Bossa',
        concertKey: 'c',
        octaveOffset: 0,
        tempoBpm: 180,
      },
    };
    await act(async () => {
      await result.current.songViewer.openFromHistory(entry);
    });

    const viewer = result.current.songViewer.viewer;
    expect(viewer?.kind).toBe('barstock');
    expect(
      viewer?.rendition.tempoBpm,
      'LEAK 8: barstock history reopen fell back to the catalog tempo',
    ).toBe(180);
  });
});

describe('a setlist open carries the item params into the rendition (#964)', () => {
  const nav = {
    setlistId: 'sl-1',
    itemId: 'item-1',
    currentIndex: 0,
    totalSongs: 2,
    setlistName: 'Smoke 2',
    ownerName: null,
    canWriteItem: true,
    onPrevSong: vi.fn(),
    onNextSong: vi.fn(),
  };
  const itemParams = { alternateChords: 'bebop', lyricsLanguage: 'portuguese' };

  it('a Drive-held setlist open carries the item\'s options and language into the rendition (#964)', () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    act(() => {
      result.current.songViewer.openPdfUrl('blob:x', {
        songTitle: 'Agua de Beber',
        key: 'c',
        defaultKey: 'c',
        clef: 'treble',
        cached: false,
        generationTimeMs: 1,
        format: 'lilypond',
        driveLilypond: true,
      }, undefined, undefined, 0, itemParams);
    });
    const viewer = result.current.songViewer.viewer;
    expect(viewer?.kind).toBe('pdf');
    expect(viewer?.rendition.options).toEqual({ alternateChords: 'bebop' });
    expect(viewer?.rendition.lyricsLanguage).toBe('portuguese');
    expect(viewer?.kind === 'pdf' && viewer.metadata.initialChoiceValues).toMatchObject(itemParams);
  });

  // alternateChords is not a declared choice in this fixture's availableOptions
  // (empty on purpose): the rendition and the persist diff read the params, not
  // the declared set, so the missing declaration is harmless here.
  function openLushLifeFromItem() {
    const update = vi.fn().mockResolvedValue(undefined);
    const hook = renderHook(() => useHarness(undefined, undefined, update), { wrapper });
    act(() => {
      hook.result.current.songViewer.setSetlistNav(nav);
      hook.result.current.songViewer.openPdfUrl('blob:x', {
        songTitle: 'Lush Life',
        key: 'af',
        defaultKey: 'af',
        clef: 'treble',
        cached: false,
        generationTimeMs: 1,
        format: 'standard',
        availableOptions: { toggles: [], choices: {} },
        hasLyrics: true,
      }, undefined, undefined, 0, itemParams);
    });
    return { hook, update };
  }

  function expectNoOptionsOrLanguageWrite(update: ReturnType<typeof openLushLifeFromItem>['update']) {
    const patch = update.mock.calls[0][2] as Record<string, unknown>;
    expect(Object.keys(patch).length).toBeGreaterThan(0);
    expect(Object.keys(patch)).not.toContain('options');
    expect(Object.keys(patch)).not.toContain('lyricsLanguage');
  }

  it('Chart Options sending the whole form with only the key changed writes only the key (#964)', async () => {
    const { hook, update } = openLushLifeFromItem();
    // The shape Chart Options sends: every field of the form, hydrated from the open.
    await act(async () => {
      await hook.result.current.songViewer.handleUpdateRendition({
        concertKey: 'c',
        options: { alternateChords: 'bebop' },
        lyricsLanguage: 'portuguese',
      });
    });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expectNoOptionsOrLanguageWrite(update);
    const viewer = hook.result.current.songViewer.viewer;
    expect(viewer?.rendition.options).toEqual({ alternateChords: 'bebop' });
    expect(viewer?.rendition.lyricsLanguage).toBe('portuguese');
  });

  it('a key-only patch after that open does not touch options or language', async () => {
    const { hook, update } = openLushLifeFromItem();
    await act(async () => {
      await hook.result.current.songViewer.handleUpdateRendition({ concertKey: 'c' });
    });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expectNoOptionsOrLanguageWrite(update);
    const viewer = hook.result.current.songViewer.viewer;
    expect(viewer?.rendition.options).toEqual({ alternateChords: 'bebop' });
    expect(viewer?.rendition.lyricsLanguage).toBe('portuguese');
  });
});

describe('a tempo-only rendition patch does not re-engrave (fix round 1)', () => {
  it('handleUpdateRendition({tempoBpm}) records history and updates the rendition without calling generatePDF', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => {
      await result.current.songViewer.openFromCatalog(0);
    });
    mockGen.mockClear();
    const rowsBefore = result.current.history.history.length;
    await act(async () => {
      await result.current.songViewer.handleUpdateRendition({ tempoBpm: 150 });
    });
    expect(mockGen).not.toHaveBeenCalled();
    expect(result.current.history.history).toHaveLength(rowsBefore + 1);
    const viewer = result.current.songViewer.viewer;
    expect(viewer?.kind === 'pdf' && viewer.rendition.tempoBpm).toBe(150);
  });
});

// =============================================================================
// Setlist write notice (#886)
// =============================================================================

describe('setlist write notice', () => {
  const nav = {
    setlistId: 'sl-1',
    itemId: 'item-1',
    currentIndex: 0,
    totalSongs: 2,
    setlistName: 'Smoke 2',
    ownerName: null,
    canWriteItem: true,
    onPrevSong: vi.fn(),
    onNextSong: vi.fn(),
  };

  async function openOwned(update: (setlistId: string, itemId: string, patch: never) => Promise<void>) {
    const hook = renderHook(() => useHarness(undefined, undefined, update), { wrapper });
    act(() => {
      hook.result.current.songViewer.setSetlistNav(nav);
      hook.result.current.songViewer.openPdfUrl('blob:item-1', {
        songTitle: 'Lush Life',
        key: 'af',
        defaultKey: 'af',
        clef: 'treble',
        cached: false,
        generationTimeMs: 1,
        format: 'standard',
        availableOptions: { toggles: [], choices: {} },
        hasLyrics: true,
      });
    });
    return hook;
  }

  async function changeKey(hook: Awaited<ReturnType<typeof openOwned>>, concertKey: string) {
    await act(async () => {
      await hook.result.current.songViewer.handleUpdateRendition({ concertKey });
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it('shows a saved notice after the item write resolves', async () => {
    const hook = await openOwned(vi.fn().mockResolvedValue(undefined));
    await changeKey(hook, 'c');
    expect(hook.result.current.songViewer.setlistNotice).toMatchObject({
      outcome: 'saved',
      songTitle: 'Lush Life',
      setlistName: 'Smoke 2',
    });
  });

  it("shows a failed notice with the describe'd reason when the write rejects", async () => {
    const err = { code: 'permission-denied' };
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let reject: (e: unknown) => void = () => {};
    const hook = await openOwned(vi.fn().mockReturnValue(new Promise<void>((_, r) => { reject = r; })));
    await changeKey(hook, 'c');
    // The reader moves on before the write settles; the notice still names
    // the song and setlist the write was for.
    act(() => {
      hook.result.current.songViewer.openPdfUrl('blob:other', undefined);
    });
    await act(async () => {
      reject(err);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(hook.result.current.songViewer.setlistNotice).toMatchObject({
      outcome: 'failed',
      reason: 'reload the page and try again',
      songTitle: 'Lush Life',
      setlistName: 'Smoke 2',
    });
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('replaces the previous notice and restarts the timer', async () => {
    vi.useFakeTimers();
    try {
      const hook = await openOwned(vi.fn().mockResolvedValue(undefined));
      await changeKey(hook, 'c');
      const first = hook.result.current.songViewer.setlistNotice;
      expect(first).not.toBeNull();
      await act(async () => { vi.advanceTimersByTime(1000); });
      await changeKey(hook, 'd');
      const second = hook.result.current.songViewer.setlistNotice;
      expect(second).not.toBe(first);
      await act(async () => { vi.advanceTimersByTime(3500); });
      expect(hook.result.current.songViewer.setlistNotice).toBe(second);
      await act(async () => { vi.advanceTimersByTime(500); });
      expect(hook.result.current.songViewer.setlistNotice).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // Final review fix 1: the owner of a book-bound setlist changes the key from
  // Chart Options (key + octave + the unchanged options set). The notice must
  // end on book-held, not on a false "Updated" from a later write.
  async function openBookBound(update: (setlistId: string, itemId: string, patch: never) => Promise<void>) {
    const hook = renderHook(() => useHarness(undefined, undefined, update), { wrapper });
    act(() => {
      hook.result.current.songViewer.setSetlistNav({ ...nav, bookBound: true });
      hook.result.current.songViewer.openPdfUrl('blob:item-1', {
        songTitle: 'Lush Life',
        key: 'af',
        defaultKey: 'af',
        clef: 'treble',
        cached: false,
        generationTimeMs: 1,
        format: 'standard',
        availableOptions: { toggles: [], choices: {} },
        hasLyrics: true,
      });
    });
    return hook;
  }

  it('a Chart Options key change on a book-bound setlist ends on book-held', async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    const hook = await openBookBound(update);
    await act(async () => {
      await hook.result.current.songViewer.handleUpdateRendition({ concertKey: 'c', octaveOffset: 0, options: {} });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(hook.result.current.songViewer.setlistNotice).toMatchObject({
      outcome: 'book-held',
      songTitle: 'Lush Life',
      setlistName: 'Smoke 2',
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('a book-bound key change that also writes tempo still ends on book-held after the write resolves', async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    const hook = await openBookBound(update);
    await act(async () => {
      await hook.result.current.songViewer.handleUpdateRendition({ concertKey: 'c', octaveOffset: 0, options: {}, tempoBpm: 132 });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(hook.result.current.songViewer.setlistNotice).toMatchObject({
      outcome: 'book-held',
      songTitle: 'Lush Life',
      setlistName: 'Smoke 2',
    });
  });

  it('clears on close', async () => {
    const hook = await openOwned(vi.fn().mockResolvedValue(undefined));
    await changeKey(hook, 'c');
    expect(hook.result.current.songViewer.setlistNotice).not.toBeNull();
    await act(async () => { hook.result.current.songViewer.close(); });
    expect(hook.result.current.songViewer.setlistNotice).toBeNull();
  });
});

// Final review I1: an own Drive BarStock titled like a hosted chart is
// recorded as itself, and, user-held, sends no song_open beacon.
describe('an own Drive BarStock titled like a hosted chart', () => {
  const hostedWave: SongSummary = {
    title: 'Wave', default_key: 'c', format: 'standard', song_id: 'wave-hosted',
    available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
  };
  const ownWave = {
    title: 'Wave', default_key: 'f', format: 'barstock', song_id: 'drv:own-wave',
    chart_content: 'Title: Wave\nKey: F\n\n| F | Bb | C | F |',
    available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
  } as SongSummary;

  it('records its drv: song id in History and sends no song_open', async () => {
    const { result } = renderHook(() => useHarness([hostedWave, ownWave]), { wrapper });
    await act(async () => {
      await result.current.songViewer.openFromCatalog(1);
    });

    expect(result.current.songViewer.viewer).toMatchObject({ kind: 'barstock', songID: 'drv:own-wave' });
    expect(result.current.history.history[0].songID).toBe('drv:own-wave');
    expect(mockSendTelemetry).not.toHaveBeenCalledWith('song_open', expect.anything());
  });

  it('the hosted chart of that title still records its own id and sends song_open', async () => {
    const { result } = renderHook(() => useHarness([hostedWave, ownWave]), { wrapper });
    await act(async () => {
      await result.current.songViewer.openFromCatalog(0);
    });

    expect(result.current.history.history[0].songID).toBe('wave-hosted');
    expect(mockSendTelemetry).toHaveBeenCalledWith('song_open', expect.objectContaining({ songTitle: 'Wave' }));
  });
});

// Final review M1: the key-change baseline is the open chart's own default
// key, found by its song id, not the first row of its title.
describe('a BarStock key change beside a hosted chart of the same title', () => {
  const hostedWave: SongSummary = {
    title: 'Wave', default_key: 'c', format: 'standard', song_id: 'wave-hosted',
    available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
  };
  const ownWave = {
    title: 'Wave', default_key: 'f', format: 'barstock', song_id: 'drv:own-wave',
    chart_content: 'Title: Wave\nKey: F\n\n| F | Bb | C | F |',
    available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
  } as SongSummary;

  it('passes the own chart\'s default key (F), so a change to C keeps a preference', async () => {
    const setPreferredKey = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useSongViewer({
      instrument: piano,
      catalog: [hostedWave, ownWave],
      navigate: vi.fn() as never,
      location: { pathname: '/browse', search: '', hash: '', state: null, key: 'k' } as never,
      addHistoryEntry: vi.fn(),
      getPreferredKey: (_ref, defaultKey) => defaultKey,
      setPreferredKey,
      updateSetlistItem: vi.fn().mockResolvedValue(undefined) as never,
      buildMetadata: (songTitle, key, res) => ({ songTitle, key, defaultKey: key, clef: 'treble', cached: res.cached, generationTimeMs: res.generation_time_ms }),
    }), { wrapper });

    await act(async () => {
      await result.current.openFromCatalog(1);
    });
    expect(result.current.viewer).toMatchObject({ kind: 'barstock', songID: 'drv:own-wave' });

    await act(async () => {
      result.current.handleBarstockKeyChange('C');
    });

    expect(setPreferredKey).toHaveBeenCalled();
    const [, newKey, defaultKey] = setPreferredKey.mock.calls[0];
    expect(newKey).toBe('c');
    expect(defaultKey.toLowerCase()).toBe('f');
  });
});
