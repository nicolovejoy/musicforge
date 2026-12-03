// @vitest-environment happy-dom
//
// Lane A acceptance coverage: Chart Options always receives the rendition
// already resolved by useSongViewer. This reaches the same hook App wires to
// PDFViewer, without taking ownership of App.tsx or SetlistViewer.tsx.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor, render, screen } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// useSongViewer reads the score mirror's context, whose module imports AuthContext
// and so the real Firebase `auth` (memory ci-frontend-firebase-env-trap).
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/services/api', () => ({
  api: { generatePDF: vi.fn() },
  setPersonalRenderParams: vi.fn(),
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => ({ store: null }) }));
vi.mock('@/services/usageBeacon', () => ({ sendTelemetry: vi.fn() }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    getPreferredKey: (_ref: unknown, defaultKey: string) => defaultKey,
    printNoteNames: false,
    setPrintNoteNames: vi.fn().mockResolvedValue(undefined),
    multiMeasureChords: false,
    setMultiMeasureChords: vi.fn().mockResolvedValue(undefined),
  }),
}));

import { api } from '@/services/api';
import { useSongViewer, type UseSongViewerReturn } from './useSongViewer';
import { ChartOptionsModal } from '@/components/ChartOptionsModal';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { ChartRendition } from '@/types/chartRendition';
import type { SetlistItem } from '@/types/setlist';
import { applyRenditionPatch, type RenditionPatch } from '@/services/setlistItemsLogic';
import type { HistoryEntry } from '@/types/history';
import type { PdfMetadata, SetlistNavigation } from '@/types/app';
import type { SongRef } from '@/services/perSongPrefsLogic';

const piano: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };

const catalogSong: SongSummary = {
  title: 'Arrangement Fixture',
  song_id: 'arrangement-fixture',
  default_key: 'c',
  format: 'standard',
  available_params: [],
  available_options: { toggles: ['hideLyrics'], choices: {} },
  has_lyrics: true,
} as SongSummary;

const catalog = [catalogSong];
const metadata = (key: string): PdfMetadata => ({
  songTitle: catalogSong.title,
  songID: catalogSong.song_id,
  key,
  defaultKey: 'c',
  clef: 'treble',
  cached: false,
  generationTimeMs: 1,
  format: 'standard',
  availableOptions: { toggles: ['hideLyrics'], choices: {} },
  hasLyrics: true,
});

type UpdateSetlistItem = (setlistId: string, itemId: string, patch: RenditionPatch) => Promise<void>;
let updateSetlistItem: ReturnType<typeof vi.fn<UpdateSetlistItem>>;
let getPreferredKey: ReturnType<typeof vi.fn<(ref: SongRef, defaultKey: string) => string>>;

function useHarness() {
  const songViewer = useSongViewer({
    instrument: piano,
    catalog,
    navigate: vi.fn() as never,
    location: { pathname: '/browse', search: '', hash: '', state: null, key: 'test' } as never,
    addHistoryEntry: vi.fn(),
    getPreferredKey,
    setPreferredKey: vi.fn().mockResolvedValue(undefined),
    updateSetlistItem,
    buildMetadata: (songTitle, key, result, entry) => ({
      ...metadata(key),
      songTitle: entry?.title ?? songTitle,
      songID: entry?.song_id,
      cached: result.cached,
      generationTimeMs: result.generation_time_ms,
    }),
  });
  return { songViewer };
}

function wrapper({ children }: { children: ReactNode }) {
  return <StrictMode>{children}</StrictMode>;
}

function setlistNav(itemId: string): SetlistNavigation {
  return {
    setlistId: 'setlist-1',
    itemId,
    currentIndex: itemId === 'item-g' ? 0 : 1,
    totalSongs: 2,
    onPrevSong: vi.fn(),
    onNextSong: vi.fn(),
  };
}

function viewerMetadata(songViewer: UseSongViewerReturn) {
  const viewer = songViewer.viewer;
  expect(viewer?.kind).toBe('pdf');
  if (viewer?.kind !== 'pdf') throw new Error('expected a PDF viewer');
  return viewer.metadata;
}

function expectChartOptionsToSelect(metadataFromViewer: PdfMetadata, selectedLabel: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { unmount } = render(
    <QueryClientProvider client={queryClient}>
      <ChartOptionsModal
        songTitle={metadataFromViewer.songTitle}
        songID={metadataFromViewer.songID}
        currentConcertKey={metadataFromViewer.key}
        defaultConcertKey={metadataFromViewer.defaultKey}
        instrument={piano}
        availableOptions={metadataFromViewer.availableOptions ?? { toggles: [], choices: {} }}
        registryOverride={{ options: [], choices: [] }}
        onClose={vi.fn()}
        onUpdateRendition={vi.fn().mockResolvedValue(undefined)}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByText(selectedLabel).closest('button')?.className).toContain('outline-accent-strong');
  expect(screen.getByText('C').closest('button')?.className).toContain('bg-yellow-500/20');
  unmount();
}

beforeEach(() => {
  vi.mocked(api.generatePDF).mockResolvedValue({
    url: 'https://test.local/chart.pdf',
    cached: false,
    generation_time_ms: 1,
  });
  getPreferredKey = vi.fn((_ref, defaultKey) => defaultKey);
  updateSetlistItem = vi.fn<UpdateSetlistItem>().mockResolvedValue(undefined);
});

afterEach(() => vi.clearAllMocks());

describe('Chart Options current arrangement through useSongViewer', () => {
  it('persists a non-key edit and explicit key change only to the opened setlist item', async () => {
    // Model the storage App's updateSetlistItem dependency writes. A second
    // same-song item intentionally has another arrangement, proving the
    // callback is addressed by item identity rather than title/default key.
    const savedItems: Record<string, ChartRendition> = {
      'item-g': { title: catalogSong.title, concertKey: 'g', octaveOffset: 0 },
      'item-d': { title: catalogSong.title, concertKey: 'd', octaveOffset: 0 },
    };
    updateSetlistItem.mockImplementation(async (_setlistId, itemId, patch: RenditionPatch) => {
      savedItems[itemId] = { ...savedItems[itemId], ...patch } as ChartRendition;
    });
    const { result } = renderHook(() => useHarness(), { wrapper });

    act(() => {
      result.current.songViewer.setSetlistNav(setlistNav('item-g'));
      result.current.songViewer.openPdfUrl('blob:item-g', metadata(savedItems['item-g'].concertKey));
    });
    expect(viewerMetadata(result.current.songViewer).key).toBe('g');

    // ChartOptionsModal always includes concertKey in its full-form patch.
    // The unchanged G must survive an options-only edit and target item-g.
    await act(async () => {
      await result.current.songViewer.handleUpdateRendition({
        concertKey: 'g',
        options: { hideLyrics: true },
      });
    });
    await waitFor(() => expect(updateSetlistItem).toHaveBeenCalledWith(
      'setlist-1', 'item-g', { options: { hideLyrics: true } },
    ));
    expect(savedItems['item-g'].concertKey).toBe('g');
    expect(savedItems['item-d'].concertKey).toBe('d');

    await act(async () => {
      await result.current.songViewer.handleUpdateRendition({
        concertKey: 'c',
        options: { hideLyrics: true },
      });
    });
    // #886 final review: the options set is unchanged from the edit above, so
    // only the key is written (no no-op options write).
    await waitFor(() => expect(updateSetlistItem).toHaveBeenLastCalledWith(
      'setlist-1', 'item-g', { concertKey: 'c' },
    ));
    expect(savedItems['item-g'].options).toEqual({ hideLyrics: true });
    expect(savedItems['item-g'].concertKey).toBe('c');
    expect(savedItems['item-d'].concertKey).toBe('d');

    // Reopen the persisted selected item: the metadata that PDFViewer hands
    // to ChartOptionsModal is the new item key, not the catalog C default.
    act(() => {
      result.current.songViewer.openPdfUrl('blob:item-g-reopen', metadata(savedItems['item-g'].concertKey));
    });
    expect(viewerMetadata(result.current.songViewer)).toMatchObject({ key: 'c', defaultKey: 'c' });
  });

  it('keeps Browse and History effective keys in PDF viewer metadata', async () => {
    getPreferredKey.mockReturnValue('g');
    const { result } = renderHook(() => useHarness(), { wrapper });

    await act(async () => {
      await result.current.songViewer.openBrowseSong(catalogSong);
    });
    // Browse resolves its preference before generating/opening the PDF.
    const browseMetadata = viewerMetadata(result.current.songViewer);
    expect(browseMetadata).toMatchObject({ key: 'g', defaultKey: 'c' });
    // This is the exact PdfMetadata key PDFViewer passes to the modal.
    expectChartOptionsToSelect(browseMetadata, 'G');

    const historyEntry: HistoryEntry = {
      id: 'history-arrangement',
      songTitle: catalogSong.title,
      songID: catalogSong.song_id,
      concertKey: 'af',
      octaveOffset: 0,
      instrumentId: piano.id,
      timestamp: 1,
      chartRendition: { title: catalogSong.title, concertKey: 'af', octaveOffset: 0 },
    };
    await act(async () => {
      await result.current.songViewer.openFromHistory(historyEntry);
    });
    expect(api.generatePDF).toHaveBeenLastCalledWith(
      catalogSong.title, 'af', 'C', 'treble', 'Piano', 0, undefined, expect.anything(),
    );
    // History must similarly carry its recorded arrangement into PDFViewer;
    // PDFViewer's focused modal-wiring test asserts this metadata key is
    // handed through as ChartOptionsModal.currentConcertKey.
    await waitFor(() => expect(viewerMetadata(result.current.songViewer).key).toBe('af'));
    const historyMetadata = viewerMetadata(result.current.songViewer);
    expect(historyMetadata).toMatchObject({ key: 'af', defaultKey: 'c' });
    expectChartOptionsToSelect(historyMetadata, 'A♭');
  });

  it('LEAK 3 through the hook: switching the last toggle off clears it on the setlist item', async () => {
    const stored: Record<string, SetlistItem> = {
      'item-g': {
        id: 'item-g', songTitle: catalogSong.title, position: 0, notes: null,
        rendition: { title: catalogSong.title, concertKey: 'g', octaveOffset: 0, options: { hideLyrics: true } },
      },
    };
    updateSetlistItem.mockImplementation(async (_setlistId, itemId, patch: RenditionPatch) => {
      stored[itemId] = applyRenditionPatch(stored[itemId], patch);
    });
    const { result } = renderHook(() => useHarness(), { wrapper });
    act(() => {
      result.current.songViewer.setSetlistNav(setlistNav('item-g'));
      result.current.songViewer.openPdfUrl('blob:item-g', { ...metadata('g'), initialEnabledToggles: new Set(['hideLyrics']) });
    });
    // What ChartOptionsModal emits when the last toggle is switched off.
    await act(async () => {
      await result.current.songViewer.handleUpdateRendition({ concertKey: 'g', octaveOffset: 0, options: {} });
    });
    await waitFor(() => expect(updateSetlistItem).toHaveBeenCalledWith('setlist-1', 'item-g', { options: {} }));
    expect(stored['item-g'].rendition!.options?.hideLyrics).toBeFalsy();
  });
});

// Rendition propagation review, leak 2: docs/superpowers/specs/2026-09-25-rendition-propagation-review.md
describe('LEAK 2: reopening Chart Options keeps the bumped octave', () => {
  it('the modal, seeded the way PDFViewer seeds it, reads +1 after an octave bump', async () => {
    const { result } = renderHook(() => useHarness(), { wrapper });
    await act(async () => {
      await result.current.songViewer.openBrowseSong(catalogSong);
    });
    await act(async () => {
      await result.current.songViewer.handleUpdateRendition({ octaveOffset: 1 });
    });
    const viewer = result.current.songViewer.viewer;
    if (viewer?.kind !== 'pdf') throw new Error('expected a PDF viewer');
    expect(viewer.rendition.octaveOffset).toBe(1);

    // PDFViewer seeds the modal from its one rendition (App passes
    // songViewer.viewer.rendition); PDFViewer.grooveSyncShare.test.tsx pins
    // that PDFViewer really does pass rendition.octaveOffset.
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ChartOptionsModal
          songTitle={viewer.metadata.songTitle}
          songID={viewer.metadata.songID}
          currentConcertKey={viewer.metadata.key}
          defaultConcertKey={viewer.metadata.defaultKey}
          currentOctaveOffset={viewer.rendition.octaveOffset}
          instrument={piano}
          availableOptions={viewer.metadata.availableOptions ?? { toggles: [], choices: {} }}
          registryOverride={{ options: [], choices: [] }}
          onClose={vi.fn()}
          onUpdateRendition={vi.fn().mockResolvedValue(undefined)}
        />
      </QueryClientProvider>,
    );
    const readout = screen.getByLabelText('Octave down').nextElementSibling;
    expect(
      readout?.textContent,
      'LEAK 2: Chart Options reopened at the stale octave; the next edit would re-send it',
    ).toBe('+1');
  });
});
