// @vitest-environment happy-dom
//
// A direct link (or reload) on a chart. The catalog can be ready before the
// app has settled the "render on device" switch and installed the on-device
// renderer. Opening then sends the request to the server, which fails offline
// (#970). SongRoute must hold the open until `renderReady`, then open once.

import { describe, it, expect, vi } from 'vitest';
import { render, act } from '@testing-library/react';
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

type OpenSong = Parameters<typeof SongRoute>[0]['onOpenSong'];

function mount(renderReady: boolean | undefined, onOpenSong: OpenSong) {
  return (
    <MemoryRouter initialEntries={['/song/lush-life?key=bf']}>
      <Routes>
        <Route path="/song/:slug" element={
          <SongRoute
            catalog={[lushLife]}
            instrument={piano}
            renderReady={renderReady}
            onOpenSong={onOpenSong}
            onLoadingChange={() => {}}
            currentTitle={null}
          />
        } />
      </Routes>
    </MemoryRouter>
  );
}

describe('SongRoute while the render switch is pending', () => {
  it('does not open until renderReady turns true, then opens once with the URL key', async () => {
    const onOpenSong = vi.fn<OpenSong>();
    const { rerender } = render(mount(false, onOpenSong));
    await act(async () => { await Promise.resolve(); });
    expect(onOpenSong).not.toHaveBeenCalled();

    rerender(mount(true, onOpenSong));
    await act(async () => { await Promise.resolve(); });

    expect(onOpenSong).toHaveBeenCalledTimes(1);
    expect(onOpenSong.mock.calls[0][0]).toBe(lushLife);
    expect(onOpenSong.mock.calls[0][1]).toBe('bf');
  });

  it('opens at once when renderReady is omitted', async () => {
    const onOpenSong = vi.fn<OpenSong>();
    render(mount(undefined, onOpenSong));
    await act(async () => { await Promise.resolve(); });
    expect(onOpenSong).toHaveBeenCalledTimes(1);
  });
});
