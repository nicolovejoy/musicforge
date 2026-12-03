// @vitest-environment happy-dom
//
// A hard refresh (or deep link) on a Drive-held chart. The hosted catalog
// lands first; the Drive list merges in later. Before this test, SongRoute
// resolved the slug against the first non-empty catalog, returned not-found,
// marked the slug handled, and skipped the re-run that carried the Drive
// chart — "Song not found" for every Drive-held chart on refresh.

import { describe, it, expect, vi } from 'vitest';
import { render, act, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ profile: null }),
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => ({ store: null }) }));

import { SongRoute } from './RouteHandlers';
import type { SongSummary, Instrument } from '@/types/catalog';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

const lushLife: SongSummary = {
  title: 'Lush Life',
  default_key: 'af',
  format: 'standard',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: true,
};

const smoke723: SongSummary = {
  title: 'Smoke 723',
  default_key: 'c',
  format: 'barstock',
  chart_content: 'Title: Smoke 723\nKey: C\nTempo: 96\nTime: 3/4\n\n| C | Am | F | G |',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
};

type OpenSong = Parameters<typeof SongRoute>[0]['onOpenSong'];

function mount(catalog: SongSummary[], shelfReady: boolean, onOpenSong: OpenSong) {
  return (
    <MemoryRouter initialEntries={['/song/smoke-723?key=c']}>
      <Routes>
        <Route path="/song/:slug" element={
          <SongRoute
            catalog={catalog}
            instrument={piano}
            shelfReady={shelfReady}
            onOpenSong={onOpenSong}
            onLoadingChange={() => {}}
            currentTitle={null}
          />
        } />
      </Routes>
    </MemoryRouter>
  );
}

describe('SongRoute with the Drive list still pending', () => {
  it('does not say not-found before the shelf is ready, then opens the Drive chart', async () => {
    const onOpenSong = vi.fn<OpenSong>();
    const { rerender } = render(mount([lushLife], false, onOpenSong));
    await act(async () => { await Promise.resolve(); });

    expect(screen.queryByTestId('song-not-found')).toBeNull();
    expect(onOpenSong).not.toHaveBeenCalled();

    rerender(mount([lushLife, smoke723], true, onOpenSong));
    await act(async () => { await Promise.resolve(); });

    expect(screen.queryByTestId('song-not-found')).toBeNull();
    expect(onOpenSong).toHaveBeenCalledTimes(1);
    expect(onOpenSong.mock.calls[0][0]).toBe(smoke723);
  });

  it('says not-found once the shelf is ready and the chart is on neither list', async () => {
    const onOpenSong = vi.fn<OpenSong>();
    const { rerender } = render(mount([lushLife], false, onOpenSong));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('song-not-found')).toBeNull();

    rerender(mount([lushLife], true, onOpenSong));
    await act(async () => { await Promise.resolve(); });

    expect(screen.getByTestId('song-not-found')).toBeTruthy();
    expect(onOpenSong).not.toHaveBeenCalled();
  });
});
