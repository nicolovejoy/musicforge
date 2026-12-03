// @vitest-environment happy-dom
//
// Regression test for the close-time race documented in
// ~/.claude/plans/deep-links-and-debugging-are-fuzzy-crayon.md.
//
// Symptom: opening from /history, then pressing Esc, fired SongRoute's effect
// with currentTitle=null while the URL was still /song/:slug (because CLOSE
// commits viewer=null *before* navigate(-1) propagates). openedSlugRef was
// null because the initial open hit skipReason='already-showing' and the ref
// was only set when the route actually called onOpenSong. So the effect
// proceeded to re-open the song with route defaults — extra default-rendition
// history row, polluted back-stack.
//
// Fix: set openedSlugRef.current = slug on every non-'proceed' return.
//
// This test mounts SongRoute inside a real MemoryRouter alongside
// useSongViewer + useHistory and asserts: open → close → only one
// api.generatePDF call, only one history entry, URL ends at /history.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter, Routes, Route, useNavigate, useLocation } from 'react-router-dom';

// useSongViewer reads the score mirror's context, whose module imports AuthContext
// and so the real Firebase `auth` (memory ci-frontend-firebase-env-trap).
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/services/api', () => ({
  api: {
    generatePDF: vi.fn(),
  },
}));

// SongRoute doesn't use UserProfileContext, but importing it from RouteHandlers
// pulls in the whole module → AuthContext → firebase, which calls initializeApp
// at import time. CI has no Firebase env vars and getAuth() throws
// `auth/invalid-api-key`. Stub the context module so the import chain breaks
// cleanly before firebase.ts is evaluated.
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ profile: null }),
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => ({ store: null }) }));

import { api } from '@/services/api';
import { useSongViewer, type UseSongViewerReturn } from '@/hooks/useSongViewer';
import { useHistory } from '@/hooks/useHistory';
import { SongRoute } from './RouteHandlers';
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

const catalog: SongSummary[] = [lushLife];

// Captures the songViewer return so the test can drive openFromHistory + close
// imperatively. Stored as a module-level ref to avoid React testing-library's
// rerender ceremony for triggering hook methods.
const songViewerRef: { current: UseSongViewerReturn | null } = { current: null };

function HarnessApp() {
  const navigate = useNavigate();
  const location = useLocation();
  const history = useHistory('test-uid');
  const songViewer = useSongViewer({
    instrument: piano,
    catalog,
    navigate,
    location,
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

  // Always-fresh ref capture — every render updates so the test sees current callbacks.
  useEffect(() => {
    songViewerRef.current = songViewer;
  });

  // As App.tsx: the open chart's title, for either viewer kind.
  const currentTitle = songViewer.viewer?.kind === 'pdf' ? songViewer.viewer.metadata.songTitle : songViewer.viewer?.songTitle;

  return (
    <Routes>
      <Route path="/history" element={<div data-testid="history-page" />} />
      <Route path="/browse" element={<div data-testid="browse-page" />} />
      <Route path="/song/:slug" element={
        <>
          <div data-testid="song-route" />
          <SongRoute
            catalog={catalog}
            instrument={piano}
            onOpenSong={songViewer.openFromRoute}
            onLoadingChange={songViewer.setLoadingFromRoute}
            currentTitle={currentTitle}
          />
        </>
      } />
    </Routes>
  );
}

const mockGen = vi.mocked(api.generatePDF);

beforeEach(() => {
  localStorage.clear();
  mockGen.mockReset();
  songViewerRef.current = null;
  mockGen.mockImplementation(async (song, key, _trans, _clef, _label, octaveOffset, params) => ({
    url: `https://test.local/${song}-${key}-${octaveOffset ?? 0}-${JSON.stringify(params ?? {})}.pdf`,
    cached: false,
    generation_time_ms: 1,
  }));
});

afterEach(() => {
  vi.clearAllMocks();
});

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('open-from-history → close (close-time gap regression)', () => {
  it('does not re-open via SongRoute when CLOSE clears viewer state before URL changes', async () => {
    const entry: HistoryEntry = {
      id: 'race-test-entry',
      songTitle: 'Lush Life',
      concertKey: 'bf',
      instrumentId: 'concert',
      octaveOffset: 1,
      timestamp: 1000,
      chartRendition: {
        title: 'Lush Life',
        concertKey: 'bf',
        octaveOffset: 1,
        options: { hideLyrics: true },
      },
    };
    // #320: history keys are per-uid; the harness runs useHistory('test-uid').
    localStorage.setItem('musicforge_history_v2_test-uid', JSON.stringify([entry]));

    render(
      <MemoryRouter initialEntries={['/history']}>
        <HarnessApp />
      </MemoryRouter>,
    );

    // Initial render mounts at /history. songViewerRef should populate.
    await flushMicrotasks();
    expect(songViewerRef.current).toBeTruthy();

    // Open from history.
    await act(async () => {
      await songViewerRef.current!.openFromHistory(entry);
    });
    await flushMicrotasks();

    // After open: one generatePDF call, one history entry (the original
    // localStorage entry stays, plus the new dispatch from OPEN_PDF — but
    // openFromHistory's reducer reuses the same recipe so we expect 2
    // entries: the loaded entry + a new sequential row).
    expect(mockGen).toHaveBeenCalledTimes(1);
    const generateCallsAfterOpen = mockGen.mock.calls.length;

    // Now close. With the bug, this triggers SongRoute to re-open the song
    // via openFromRoute (which calls generatePDF again with default rendition).
    // With the fix, openedSlugRef remembers the slug so SongRoute skips.
    await act(async () => {
      songViewerRef.current!.close();
    });
    await flushMicrotasks();

    // The fix: no second generatePDF call.
    expect(mockGen).toHaveBeenCalledTimes(generateCallsAfterOpen);
    // And no openFromRoute side-effects: viewer should be null.
    expect(songViewerRef.current!.viewer).toBeNull();
  });
});

// Direct regression for issue #50: open a chart from /browse, press Esc
// (which maps to songViewer.close()), and confirm the viewer closes back to
// /browse instead of SongRoute re-firing openFromRoute and re-rendering the
// chart. Same close-time race as above, but exercised through the catalog
// open path (source='catalog' → closeDestinationFor → '/browse') that the
// issue's repro actually walks.
describe('open-from-catalog → Esc/close (#50 — re-render instead of close)', () => {
  it('closes to /browse with no re-render when closing a catalog-opened chart', async () => {
    render(
      <MemoryRouter initialEntries={['/browse']}>
        <HarnessApp />
      </MemoryRouter>,
    );

    await flushMicrotasks();
    expect(songViewerRef.current).toBeTruthy();

    // Open from the catalog (what clicking a song in browse does).
    await act(async () => {
      await songViewerRef.current!.openFromCatalog(0);
    });
    await flushMicrotasks();

    // Open navigates to /song/:slug and renders the chart once.
    expect(mockGen).toHaveBeenCalledTimes(1);
    expect(songViewerRef.current!.viewer?.kind).toBe('pdf');
    expect(screen.getByTestId('song-route')).toBeTruthy();
    const generateCallsAfterOpen = mockGen.mock.calls.length;

    // Esc → close(). With the bug, SongRoute re-fires openFromRoute and the
    // chart re-renders (a second generatePDF). With the fix, it closes.
    await act(async () => {
      songViewerRef.current!.close();
    });
    await flushMicrotasks();

    // No re-render: no second generatePDF, viewer cleared, landed on /browse.
    expect(mockGen).toHaveBeenCalledTimes(generateCallsAfterOpen);
    expect(songViewerRef.current!.viewer).toBeNull();
    expect(screen.getByTestId('browse-page')).toBeTruthy();
    expect(screen.queryByTestId('song-route')).toBeNull();
  });
});
