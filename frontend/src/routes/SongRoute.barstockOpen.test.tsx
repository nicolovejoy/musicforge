// @vitest-environment happy-dom
//
// SongRoute skips the chart already showing, for both viewer kinds. An open
// from Browse, Spin or a version swap moves the address to /song/<slug>; the
// route must not open that chart a second time. It used to know only a PDF's
// title, so an open BarStock chart was opened again by the route: a second
// History row, and Close sent to '/' instead of where the chart came from. A
// cold link to a BarStock chart still opens with its parameters.
//
// Mounts SongRoute in a real router beside the real useSongViewer and
// useHistory, the way App wires them (currentTitle = the open chart's title).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter, Routes, Route, useNavigate, useLocation } from 'react-router-dom';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/services/api', () => ({ api: { generatePDF: vi.fn() } }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => ({ store: null }) }));
vi.mock('@/services/usageBeacon', () => ({ sendTelemetry: vi.fn() }));

import { api } from '@/services/api';
import { useSongViewer, type UseSongViewerReturn } from '@/hooks/useSongViewer';
import { useHistory } from '@/hooks/useHistory';
import { SongRoute } from './RouteHandlers';
import { normalizeAvailableOptions } from '@/types/catalog';
import type { SongSummary, Instrument } from '@/types/catalog';
import type { HistoryEntry } from '@/types/history';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

const smoke: SongSummary = {
  title: 'Smoke 9', song_id: 'smoke-9', format: 'barstock', default_key: 'c', tempo_bpm: 96, time_signature: '4/4',
  chart_content: 'Title: Smoke 9\nKey: C\nTempo: 96\nTime: 4/4\n\n| C | Am | F | G |',
} as SongSummary;
// Two versions of one song whose slugs differ: grouping folds the accent, the slug does not.
const besameScore: SongSummary = {
  title: 'Besame Mucho', song_id: 'besame-hosted', format: 'standard', default_key: 'dm',
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
} as SongSummary;
const besameBarstock: SongSummary = {
  title: 'Bésame Mucho', song_id: 'drv:besame', format: 'barstock', default_key: 'dm',
  chart_content: 'Title: Bésame Mucho\nKey: Dm\n\n| Dm | Dm | Gm | A7 |',
} as SongSummary;
const catalog = [smoke, besameScore, besameBarstock];

const viewer: { current: UseSongViewerReturn | null } = { current: null };
const historyRef: { current: HistoryEntry[] } = { current: [] };
const where: { current: string } = { current: '' };

function Harness() {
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
      songID: catalogEntry?.song_id ?? null,
      key,
      defaultKey: catalogEntry?.default_key ?? key,
      clef: 'treble',
      cached: result.cached,
      generationTimeMs: result.generation_time_ms,
      availableParams: catalogEntry?.available_params ?? [],
      availableOptions: normalizeAvailableOptions(catalogEntry?.available_options),
      format: catalogEntry?.format,
    }),
  });
  useEffect(() => {
    viewer.current = songViewer;
    historyRef.current = history.history;
    where.current = location.pathname;
  });
  // As App.tsx: the open chart's title, for either viewer kind.
  const currentTitle = songViewer.viewer?.kind === 'pdf' ? songViewer.viewer.metadata.songTitle : songViewer.viewer?.songTitle;
  return (
    <Routes>
      <Route path="/browse" element={<div />} />
      <Route path="/" element={<div />} />
      <Route path="/song/:slug" element={
        <SongRoute
          catalog={catalog}
          instrument={piano}
          onOpenSong={songViewer.openFromRoute}
          onLoadingChange={songViewer.setLoadingFromRoute}
          currentTitle={currentTitle}
        />
      } />
    </Routes>
  );
}

const flush = () => act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
const mount = (at: string) => render(<MemoryRouter initialEntries={[at]}><Harness /></MemoryRouter>);

beforeEach(() => {
  localStorage.clear();
  viewer.current = null;
  historyRef.current = [];
  vi.mocked(api.generatePDF).mockResolvedValue({ url: 'https://test.local/besame.pdf', cached: true, generation_time_ms: 1 });
});
afterEach(() => { vi.clearAllMocks(); });

describe('SongRoute and an open BarStock chart', () => {
  it('a BarStock open from Browse writes one History entry, and Close returns where it came from', async () => {
    mount('/browse');
    await flush();
    await act(async () => { await viewer.current!.openBrowseSong(smoke, undefined, { from: 'search', returnPath: '/browse' }); });
    await flush();
    expect(where.current).toBe('/song/smoke-9');
    expect(historyRef.current).toHaveLength(1);

    await act(async () => { viewer.current!.close(); });
    await flush();
    expect(viewer.current!.viewer).toBeNull();
    expect(where.current).toBe('/browse');
    expect(historyRef.current).toHaveLength(1);
  });

  it('a cold link to a BarStock chart still opens, with its key and tempo', async () => {
    mount('/song/smoke-9?key=f&tempo=140');
    await flush();
    expect(viewer.current!.viewer).toMatchObject({ kind: 'barstock', songID: 'smoke-9' });
    expect(viewer.current!.viewer!.rendition).toMatchObject({ concertKey: 'f', tempoBpm: 140 });
    expect(historyRef.current).toHaveLength(1);
  });

  it('a swap to a BarStock version with another slug writes one entry and keeps the close destination', async () => {
    mount('/browse');
    await flush();
    await act(async () => { await viewer.current!.openBrowseSong(besameScore, undefined, { from: 'search', returnPath: '/browse' }); });
    await flush();
    expect(where.current).toBe('/song/besame-mucho');

    await act(async () => { await viewer.current!.switchVersion(besameBarstock); });
    await flush();
    expect(viewer.current!.viewer).toMatchObject({ kind: 'barstock', songID: 'drv:besame' });
    expect(where.current).toBe('/song/b-same-mucho');
    expect(historyRef.current).toHaveLength(2);

    await act(async () => { viewer.current!.close(); });
    await flush();
    expect(where.current).toBe('/browse');
    expect(historyRef.current).toHaveLength(2);
  });
});
