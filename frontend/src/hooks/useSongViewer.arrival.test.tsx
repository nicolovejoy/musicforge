// @vitest-environment happy-dom
//
// Book-style page back, at the owner: useSongViewer issues a ticket for a
// page-back that crosses to the previous song, hands it out with the setlist's
// onPrevSong, and opens the next chart with `arriveAtEnd` only when that same
// ticket comes back through setSetlistNav (setlist) or navigateCatalog
// (catalog). Any other open, close, chart switch, next song or page turn voids it.

import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/services/api', () => ({
  api: {
    generatePDF: vi.fn(),
  },
}));
const storageMock = vi.hoisted(() => ({ store: null as import('@/storage/chartStore').ChartStore | null }));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storageMock }));
vi.mock('@/services/usageBeacon', () => ({ sendTelemetry: vi.fn() }));

import { api } from '@/services/api';
import { useSongViewer } from './useSongViewer';
import { useHistory } from './useHistory';
import { normalizeAvailableOptions } from '@/types/catalog';
import type { SongSummary, Instrument } from '@/types/catalog';
import type { PdfMetadata, SetlistNavigation, SongNavOptions } from '@/types/app';
import type { DerivedChart } from '@/utils/derivedChart';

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

const standardSong: SongSummary = {
  title: 'Autumn Leaves',
  default_key: 'g',
  format: 'standard',
  song_id: 'autumn-leaves',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
};

const barstockSong = {
  title: 'Wave',
  default_key: 'f',
  format: 'barstock',
  song_id: 'drv:own-wave',
  chart_content: 'Title: Wave\nKey: F\n\n| F | Bb | C | F |',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
} as SongSummary;

// --- Harness, as in useSongViewer.integration.test.tsx ---

function useHarness(catalogOverride?: SongSummary[]) {
  const history = useHistory('test-uid');
  const songViewer = useSongViewer({
    instrument: piano,
    catalog: catalogOverride ?? [lushLife],
    navigate: vi.fn() as never,
    location: { pathname: '/browse', search: '', hash: '', state: null, key: 'k' } as never,
    addHistoryEntry: history.addEntry,
    getPreferredKey: (_ref, defaultKey) => defaultKey,
    setPreferredKey: vi.fn().mockResolvedValue(undefined),
    updateSetlistItem: vi.fn().mockResolvedValue(undefined) as never,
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
  });
  return { history, songViewer };
}

function wrapper({ children }: { children: ReactNode }) {
  return <StrictMode>{children}</StrictMode>;
}

const mockGen = vi.mocked(api.generatePDF);

beforeEach(() => {
  localStorage.clear();
  mockGen.mockReset();
  mockGen.mockImplementation(async (song, key) => ({
    url: `https://test.local/${song}-${key}.pdf`,
    cached: false,
    generation_time_ms: 1,
  }));
});

afterEach(() => {
  vi.clearAllMocks();
  storageMock.store = null;
});

// --- Setlist helpers: what SetlistViewer does ---

type Nav = SetlistNavigation & { onPrevSong: Mock<(opts?: SongNavOptions) => void>; onNextSong: Mock<(opts?: SongNavOptions) => void> };

function setlistNavFor(itemId: string, currentIndex: number): Nav {
  return {
    setlistId: 's1',
    itemId,
    currentIndex,
    totalSongs: 3,
    onPrevSong: vi.fn<(opts?: SongNavOptions) => void>(),
    onNextSong: vi.fn<(opts?: SongNavOptions) => void>(),
  };
}

function metadataFor(itemId: string): PdfMetadata {
  return {
    songTitle: itemId,
    key: 'c',
    defaultKey: 'c',
    clef: 'treble',
    cached: false,
    generationTimeMs: 1,
    format: 'standard',
    availableOptions: { toggles: [], choices: {} },
    hasLyrics: false,
  };
}

function renderSetlistHarness() {
  let renders = 0;
  const hook = renderHook(() => { renders += 1; return useHarness(); }, { wrapper });
  /** The nav most recently committed, whose mocks navigation.onPrevSong reaches. */
  let lastNav: Nav | null = null;
  const commitAndOpenPdf = (itemId: string, index: number, opts?: SongNavOptions) => {
    act(() => {
      lastNav = setlistNavFor(itemId, index);
      hook.result.current.songViewer.setSetlistNav(lastNav, opts);
      hook.result.current.songViewer.openPdfUrl('blob:' + itemId, metadataFor(itemId));
    });
  };
  const sv = () => hook.result.current.songViewer;
  const shownTitle = () => {
    const viewer = sv().viewer;
    return viewer?.kind === 'pdf' ? viewer.metadata.songTitle : null;
  };
  /** Page back with the intent from the open chart; returns what the setlist received. */
  const pageBack = (opts?: SongNavOptions): SongNavOptions | undefined => {
    act(() => { sv().navigation!.onPrevSong(opts); });
    const calls = lastNav!.onPrevSong.mock.calls;
    return calls[calls.length - 1][0] as SongNavOptions | undefined;
  };
  return { hook, sv, commitAndOpenPdf, shownTitle, pageBack, renders: () => renders, lastNav: () => lastNav };
}

// =============================================================================
// Setlist mode
// =============================================================================

describe('setlist page-back carries the intent', () => {
  it('PDF to PDF: the ticket goes out and back, and the chart opens arriving at the end', () => {
    const h = renderSetlistHarness();
    h.commitAndOpenPdf('i2', 1);
    const sent = h.pageBack({ arriveAtEnd: true });
    expect(sent).toEqual({ arriveAtEnd: true, arrivalTicket: expect.any(Number) });

    h.commitAndOpenPdf('i1', 0, sent);
    expect(h.sv().arriveAtEnd).toBe(true);
    expect(h.shownTitle()).toBe('i1');
  });

  it("the toolbar's previous-song button: nothing goes out, page one", () => {
    const h = renderSetlistHarness();
    h.commitAndOpenPdf('i2', 1);
    const sent = h.pageBack();
    expect(sent).toBeUndefined();
    expect(h.lastNav()!.onPrevSong).toHaveBeenCalledWith(undefined);

    h.commitAndOpenPdf('i1', 0);
    expect(h.sv().arriveAtEnd).toBe(false);
    expect(h.shownTitle()).toBe('i1');
  });

  it('a click event as the argument is a plain previous song', () => {
    const h = renderSetlistHarness();
    h.commitAndOpenPdf('i2', 1);
    const sent = h.pageBack({ type: 'click' } as never);
    expect(sent).toBeUndefined();

    h.commitAndOpenPdf('i1', 0, sent);
    expect(h.sv().arriveAtEnd).toBe(false);
  });

  it('is consumed once; a second consume changes nothing and does not re-render', () => {
    const h = renderSetlistHarness();
    h.commitAndOpenPdf('i2', 1);
    const sent = h.pageBack({ arriveAtEnd: true });
    h.commitAndOpenPdf('i1', 0, sent);
    expect(h.sv().arriveAtEnd).toBe(true);

    act(() => { h.sv().consumeArrival(); });
    expect(h.sv().arriveAtEnd).toBe(false);

    // The reducer hands back the same state object, so nothing downstream
    // changes. (React may still run one throwaway render of the hook for the
    // first same-value update after a real one, its known eager-bailout quirk;
    // that render commits nothing, so the count is taken after it.)
    const viewer = h.sv().viewer;
    const navigation = h.sv().navigation;
    act(() => { h.sv().consumeArrival(); });
    expect(h.sv().arriveAtEnd).toBe(false);
    expect(h.sv().viewer).toBe(viewer);
    expect(h.sv().navigation).toBe(navigation);
    const before = h.renders();
    act(() => { h.sv().consumeArrival(); });
    expect(h.renders()).toBe(before);
  });

  it('another open that gets there first kills it', () => {
    const h = renderSetlistHarness();
    h.commitAndOpenPdf('i2', 1);
    const sent = h.pageBack({ arriveAtEnd: true });

    h.commitAndOpenPdf('i3', 2);
    expect(h.sv().arriveAtEnd).toBe(false);
    h.commitAndOpenPdf('i1', 0, sent);
    expect(h.sv().arriveAtEnd).toBe(false);
  });

  it('a next song kills it', () => {
    const h = renderSetlistHarness();
    h.commitAndOpenPdf('i2', 1);
    const sent = h.pageBack({ arriveAtEnd: true });

    act(() => { h.sv().navigation!.onNextSong(); });
    expect(h.lastNav()!.onNextSong).toHaveBeenCalledTimes(1);
    h.commitAndOpenPdf('i1', 0, sent);
    expect(h.sv().arriveAtEnd).toBe(false);
  });

  it('a page turn kills it', () => {
    const h = renderSetlistHarness();
    h.commitAndOpenPdf('i2', 1);
    const sent = h.pageBack({ arriveAtEnd: true });

    act(() => { h.sv().navigation!.onPageTurn?.(); });
    h.commitAndOpenPdf('i1', 0, sent);
    expect(h.sv().arriveAtEnd).toBe(false);
  });

  it('close kills it: after an arrival, and with a page-back still in flight', async () => {
    const h = renderSetlistHarness();
    h.commitAndOpenPdf('i2', 1);
    const sent = h.pageBack({ arriveAtEnd: true });
    h.commitAndOpenPdf('i1', 0, sent);
    expect(h.sv().arriveAtEnd).toBe(true);

    act(() => { h.sv().close(); });
    act(() => { h.sv().setSetlistNav(null); });
    await act(async () => { await h.sv().openFromCatalog(0); });
    expect(h.sv().viewer?.kind).toBe('pdf');
    expect(h.sv().arriveAtEnd).toBe(false);

    const h2 = renderSetlistHarness();
    h2.commitAndOpenPdf('i2', 1);
    const inFlight = h2.pageBack({ arriveAtEnd: true });
    act(() => { h2.sv().close(); });
    h2.commitAndOpenPdf('i1', 0, inFlight);
    expect(h2.sv().arriveAtEnd).toBe(false);
  });

  it('a failed load leaves nothing behind', () => {
    const h = renderSetlistHarness();
    h.commitAndOpenPdf('i2', 1);
    h.pageBack({ arriveAtEnd: true });
    // The load failed: no commit, no open. The reader presses the button.
    const sent = h.pageBack();
    expect(sent).toBeUndefined();
    h.commitAndOpenPdf('i1', 0);
    expect(h.sv().arriveAtEnd).toBe(false);
  });

  it('the keep-fresh emission does not spend the ticket', () => {
    const h = renderSetlistHarness();
    h.commitAndOpenPdf('i2', 1);
    const sent = h.pageBack({ arriveAtEnd: true });

    act(() => { h.sv().setSetlistNav(setlistNavFor('i2', 1)); });
    h.commitAndOpenPdf('i1', 0, sent);
    expect(h.sv().arriveAtEnd).toBe(true);
  });
});

// =============================================================================
// Catalog mode
// =============================================================================

describe('catalog page-back carries the intent', () => {
  it('PDF to BarStock: the BarStock chart arrives at the end', async () => {
    const { result } = renderHook(() => useHarness([barstockSong, standardSong]), { wrapper });
    await act(async () => { await result.current.songViewer.openFromCatalog(1); });
    expect(result.current.songViewer.viewer?.kind).toBe('pdf');

    await act(async () => { await result.current.songViewer.navigation!.onPrevSong({ arriveAtEnd: true }); });
    expect(result.current.songViewer.viewer?.kind).toBe('barstock');
    expect(result.current.songViewer.arriveAtEnd).toBe(true);
  });

  it('BarStock to PDF arrives at the end; the next song does not', async () => {
    const { result } = renderHook(() => useHarness([standardSong, barstockSong]), { wrapper });
    await act(async () => { await result.current.songViewer.openFromCatalog(1); });
    expect(result.current.songViewer.viewer?.kind).toBe('barstock');

    await act(async () => { await result.current.songViewer.navigation!.onPrevSong({ arriveAtEnd: true }); });
    expect(result.current.songViewer.viewer?.kind).toBe('pdf');
    expect(result.current.songViewer.arriveAtEnd).toBe(true);

    await act(async () => { await result.current.songViewer.navigation!.onNextSong(); });
    expect(result.current.songViewer.viewer?.kind).toBe('barstock');
    expect(result.current.songViewer.arriveAtEnd).toBe(false);
  });

  it('a plain previous song opens on page one', async () => {
    const { result } = renderHook(() => useHarness([standardSong, barstockSong]), { wrapper });
    await act(async () => { await result.current.songViewer.openFromCatalog(1); });

    await act(async () => { await result.current.songViewer.navigation!.onPrevSong(); });
    expect(result.current.songViewer.viewer?.kind).toBe('pdf');
    expect(result.current.songViewer.arriveAtEnd).toBe(false);
  });

  it('a click event as the argument is a plain previous song', async () => {
    const { result } = renderHook(() => useHarness([barstockSong, standardSong]), { wrapper });
    await act(async () => { await result.current.songViewer.openFromCatalog(1); });

    await act(async () => { await result.current.songViewer.navigation!.onPrevSong({ type: 'click' } as never); });
    expect(result.current.songViewer.viewer?.kind).toBe('barstock');
    expect(result.current.songViewer.arriveAtEnd).toBe(false);
  });
});

// =============================================================================
// The toolbar stays down across a song change by key, pedal or swipe
// =============================================================================

describe('a quiet song change carries quietToolbar to the chart it opens', () => {
  it('catalog, next song: PDF to BarStock opens quiet; the button does not', async () => {
    const { result } = renderHook(() => useHarness([standardSong, barstockSong, lushLife]), { wrapper });
    await act(async () => { await result.current.songViewer.openFromCatalog(0); });
    expect(result.current.songViewer.viewer?.kind).toBe('pdf');
    expect(result.current.songViewer.quietToolbar).toBe(false);

    await act(async () => { await result.current.songViewer.navigation!.onNextSong({ quietToolbar: true }); });
    expect(result.current.songViewer.viewer?.kind).toBe('barstock');
    expect(result.current.songViewer.quietToolbar).toBe(true);
    expect(result.current.songViewer.arriveAtEnd).toBe(false);

    await act(async () => { await result.current.songViewer.navigation!.onNextSong(); });
    expect(result.current.songViewer.viewer?.kind).toBe('pdf');
    expect(result.current.songViewer.quietToolbar).toBe(false);
  });

  it('catalog, page back: BarStock to PDF opens quiet and at the end; a click event asks for nothing', async () => {
    const { result } = renderHook(() => useHarness([standardSong, barstockSong]), { wrapper });
    await act(async () => { await result.current.songViewer.openFromCatalog(1); });
    await act(async () => { await result.current.songViewer.navigation!.onPrevSong({ arriveAtEnd: true, quietToolbar: true }); });
    expect(result.current.songViewer.viewer?.kind).toBe('pdf');
    expect(result.current.songViewer.quietToolbar).toBe(true);
    expect(result.current.songViewer.arriveAtEnd).toBe(true);

    await act(async () => { await result.current.songViewer.navigation!.onNextSong({ type: 'click' } as never); });
    expect(result.current.songViewer.viewer?.kind).toBe('barstock');
    expect(result.current.songViewer.quietToolbar).toBe(false);
  });

  it('setlist, next song: the ticket goes out and back, and the chart opens quiet', () => {
    const h = renderSetlistHarness();
    h.commitAndOpenPdf('i1', 0);
    act(() => { h.sv().navigation!.onNextSong({ quietToolbar: true }); });
    const sent = h.lastNav()!.onNextSong.mock.calls[0][0];
    expect(sent).toEqual({ quietToolbar: true, arrivalTicket: expect.any(Number) });

    h.commitAndOpenPdf('i2', 1, sent);
    expect(h.sv().quietToolbar).toBe(true);
    expect(h.sv().arriveAtEnd).toBe(false);
  });

  it('setlist, page back: both asks travel on the one ticket', () => {
    const h = renderSetlistHarness();
    h.commitAndOpenPdf('i2', 1);
    const sent = h.pageBack({ arriveAtEnd: true, quietToolbar: true });
    expect(sent).toEqual({ arriveAtEnd: true, quietToolbar: true, arrivalTicket: expect.any(Number) });

    h.commitAndOpenPdf('i1', 0, sent);
    expect(h.sv().quietToolbar).toBe(true);
    expect(h.sv().arriveAtEnd).toBe(true);
  });

  it("setlist, the toolbar's next-song button: nothing goes out, and the chart opens with the toolbar up", () => {
    const h = renderSetlistHarness();
    h.commitAndOpenPdf('i1', 0);
    act(() => { h.sv().navigation!.onNextSong(); });
    expect(h.lastNav()!.onNextSong).toHaveBeenCalledWith(undefined);
    h.commitAndOpenPdf('i2', 1);
    expect(h.sv().quietToolbar).toBe(false);
  });

  it('another open that gets there first is not quiet, and the late load is not either', () => {
    const h = renderSetlistHarness();
    h.commitAndOpenPdf('i1', 0);
    act(() => { h.sv().navigation!.onNextSong({ quietToolbar: true }); });
    const sent = h.lastNav()!.onNextSong.mock.calls[0][0];

    h.commitAndOpenPdf('i3', 2);
    expect(h.sv().quietToolbar).toBe(false);
    h.commitAndOpenPdf('i2', 1, sent);
    expect(h.sv().quietToolbar).toBe(false);
  });

  it('a chart opened from a list after a quiet change opens with the toolbar up', async () => {
    const { result } = renderHook(() => useHarness([standardSong, barstockSong]), { wrapper });
    await act(async () => { await result.current.songViewer.openFromCatalog(0); });
    await act(async () => { await result.current.songViewer.navigation!.onNextSong({ quietToolbar: true }); });
    expect(result.current.songViewer.quietToolbar).toBe(true);

    act(() => { result.current.songViewer.close(); });
    await act(async () => { await result.current.songViewer.openFromCatalog(1); });
    expect(result.current.songViewer.viewer?.kind).toBe('barstock');
    expect(result.current.songViewer.quietToolbar).toBe(false);
  });
});

// =============================================================================
// A refresh after a failed load (the viewer keeps the intent across it)
// =============================================================================

describe('a refresh asked for by an arriving chart', () => {
  async function arrived() {
    const hook = renderHook(() => useHarness([standardSong, barstockSong]), { wrapper });
    await act(async () => { await hook.result.current.songViewer.openFromCatalog(1); });
    await act(async () => { await hook.result.current.songViewer.navigation!.onPrevSong({ arriveAtEnd: true }); });
    expect(hook.result.current.songViewer.viewer?.kind).toBe('pdf');
    expect(hook.result.current.songViewer.arriveAtEnd).toBe(true);
    return hook;
  }

  it('that succeeds keeps it, so the fresh document opens on its last page', async () => {
    const { result } = await arrived();
    await act(async () => { await result.current.songViewer.handleRefresh(); });
    expect(result.current.songViewer.arriveAtEnd).toBe(true);
  });

  it('that fails drops it, so a later render of the chart opens on page one', async () => {
    const { result } = await arrived();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGen.mockRejectedValueOnce(new Error('render failed'));
    await act(async () => { await result.current.songViewer.handleRefresh(); });
    expect(result.current.songViewer.arriveAtEnd).toBe(false);
  });
});

// =============================================================================
// The chords view clears it
// =============================================================================

describe('the chords view clears the arrival', () => {
  it('switching to the derived chart and back leaves it false', async () => {
    // An arrived PDF: page back from a BarStock chart to a standard one.
    const swapped = renderHook(() => useHarness([standardSong, barstockSong]), { wrapper });
    await act(async () => { await swapped.result.current.songViewer.openFromCatalog(1); });
    await act(async () => { await swapped.result.current.songViewer.navigation!.onPrevSong({ arriveAtEnd: true }); });
    expect(swapped.result.current.songViewer.viewer?.kind).toBe('pdf');
    expect(swapped.result.current.songViewer.arriveAtEnd).toBe(true);

    const chart: DerivedChart = {
      docId: 'form:abc',
      title: 'Autumn Leaves',
      chartContent: 'Title: Autumn Leaves\nKey: G\n\n| Am7 | D7 | Gmaj7 | Cmaj7 |',
      defaultKey: 'g',
      composer: null,
      tempoBpm: null,
      timeSignature: null,
      sourceSongId: 'autumn-leaves',
      warnings: [],
    };
    act(() => { swapped.result.current.songViewer.switchToDerivedChart(chart); });
    expect(swapped.result.current.songViewer.viewer?.kind).toBe('barstock');
    expect(swapped.result.current.songViewer.arriveAtEnd).toBe(false);

    act(() => { swapped.result.current.songViewer.switchToSheet(); });
    expect(swapped.result.current.songViewer.viewer?.kind).toBe('pdf');
    expect(swapped.result.current.songViewer.arriveAtEnd).toBe(false);
  });
});
