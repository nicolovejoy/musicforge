// @vitest-environment happy-dom
//
// Regression coverage for the #288-review finding flagged again on #293:
// openFromHistory had no catalog-readiness guard. /history is interactive
// before the catalog fetch lands, so a click there while catalog === []
// fell through resolveCatalogEntry returning undefined and opened the song
// title-only — the same "divergent document, catalog-less write" class of
// bug the #288 postmortem found for SongAnnotations. The fix mirrors
// SongRoute's own `catalog.length === 0` guard: wait, don't degrade.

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

import { api } from '@/services/api';
import { useSongViewer } from './useSongViewer';
import { useHistory } from './useHistory';
import { normalizeAvailableOptions } from '@/types/catalog';
import type { SongSummary, Instrument } from '@/types/catalog';
import type { HistoryEntry } from '@/types/history';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

const lushLife: SongSummary = {
  title: 'Lush Life',
  default_key: 'af',
  format: 'standard',
  available_params: [],
  available_options: { toggles: ['hideLyrics'], choices: {} },
  has_lyrics: true,
};

function useHarness(catalog: SongSummary[]) {
  const history = useHistory('test-uid');
  const songViewer = useSongViewer({
    instrument: piano,
    catalog,
    navigate: vi.fn() as never,
    location: { pathname: '/history', search: '', hash: '', state: null, key: 'k' } as never,
    addHistoryEntry: history.addEntry,
    getPreferredKey: (_ref, defaultKey) => defaultKey,
    setPreferredKey: vi.fn().mockResolvedValue(undefined),
    updateSetlistItem: vi.fn().mockResolvedValue(undefined),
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

const entry: HistoryEntry = {
  id: 'catalog-guard-entry',
  songTitle: 'Lush Life',
  concertKey: 'af',
  instrumentId: 'concert',
  octaveOffset: 0,
  timestamp: 1000,
  chartRendition: {
    title: 'Lush Life',
    concertKey: 'af',
    octaveOffset: 0,
  },
};

beforeEach(() => {
  mockGen.mockReset();
  mockGen.mockImplementation(async (song, key, _trans, _clef, _label, octaveOffset) => ({
    url: `https://test.local/${song}-${key}-${octaveOffset ?? 0}.pdf`,
    cached: false,
    generation_time_ms: 1,
  }));
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('openFromHistory catalog-readiness guard (#293/#288)', () => {
  it('is a no-op while the catalog has not loaded yet (empty array)', async () => {
    const { result } = renderHook(() => useHarness([]), { wrapper });

    await act(async () => {
      await result.current.songViewer.openFromHistory(entry);
    });

    expect(mockGen).not.toHaveBeenCalled();
    expect(result.current.songViewer.viewer).toBeNull();
  });

  it('opens normally once the catalog has loaded', async () => {
    const { result } = renderHook(() => useHarness([lushLife]), { wrapper });

    await act(async () => {
      await result.current.songViewer.openFromHistory(entry);
    });

    expect(mockGen).toHaveBeenCalledTimes(1);
    expect(result.current.songViewer.viewer?.kind).toBe('pdf');
  });
});
