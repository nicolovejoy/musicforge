// @vitest-environment happy-dom
//
// Regression test for #293: a direct URL to a song before the catalog
// finished loading — or a genuinely bogus slug — logged "Song not found"
// 1,009 times in seconds and left the app on a blank /browse page.
//
// Root cause: SongRoute's "already handled this slug" ref was only ever set
// on the SUCCESS path, never on the not-found path — and App.tsx used to
// pass onLoadingStart/onLoadingEnd as fresh inline closures on every render,
// so the effect's dependency array changed (and the effect re-ran) far more
// often than the slug itself changed. Without a ref set on the failure path
// too, every one of those re-runs redid the whole not-found branch from
// scratch: console.error again, navigate again, forever. Fixed two ways:
// App.tsx now passes the already-stable `songViewer.setLoadingFromRoute`
// directly (one `onLoadingChange` prop, no wrapper closure), AND SongRoute's
// own ref is set before any side effect runs regardless of outcome — this
// file deliberately keeps `Harness` passing a NEW inline `onLoadingChange`
// closure every render (worse than the real App.tsx wiring today) to prove
// the second fix holds on its own, independent of the parent staying tidy.
//
// This mounts the real SongRoute inside a MemoryRouter and forces many
// distinct parent re-renders, asserting the not-found and successful-open
// branches each run their side effects exactly once.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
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

type OpenSongFn = (
  song: SongSummary,
  key: string,
  octave: number,
  extras?: { lyricsLanguage?: string; tempoBpm?: number; timeSignature?: string },
) => void;

function Harness({ catalog, instrument, onOpenSong }: {
  catalog: SongSummary[];
  instrument: Instrument | null;
  onOpenSong: OpenSongFn;
}) {
  return (
    <Routes>
      <Route path="/browse" element={<div data-testid="browse-page" />} />
      <Route path="/song/:slug" element={
        <SongRoute
          catalog={catalog}
          instrument={instrument}
          onOpenSong={onOpenSong}
          // Intentionally inline, not memoized — a deliberately worse-case
          // prop than App.tsx passes today, to prove SongRoute's own
          // idempotency guard holds even if a future caller regresses to an
          // unstable closure here.
          onLoadingChange={() => {}}
          currentTitle={undefined}
        />
      } />
    </Routes>
  );
}

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  errorSpy.mockRestore();
  vi.clearAllMocks();
});

function notFoundLogs(): unknown[][] {
  return errorSpy.mock.calls.filter((call: unknown[]) => call[0] === 'Song not found:');
}

describe('#293 — SongRoute does not re-process a slug it has already handled', () => {
  it('logs "Song not found" exactly once across many parent re-renders (bogus slug)', () => {
    const onOpenSong = vi.fn();
    const bumpRef = { current: () => {} };

    function Root() {
      const [, setTick] = useState(0);
      // Ref assignment happens in an effect, not during render — reassigning
      // a bare closure variable at render time is itself a purity violation
      // (react-hooks/globals) this codebase avoids elsewhere via refs (see
      // SongRoute.race.test.tsx's songViewerRef).
      useEffect(() => {
        bumpRef.current = () => setTick((n) => n + 1);
      });
      return <Harness catalog={[lushLife]} instrument={piano} onOpenSong={onOpenSong} />;
    }

    render(
      <MemoryRouter initialEntries={['/song/not-a-real-song']}>
        <Root />
      </MemoryRouter>,
    );

    expect(notFoundLogs()).toHaveLength(1);

    // Simulate the render churn a large App.tsx produces during startup —
    // each bump is its own commit (own act()), each recreating SongRoute's
    // onLoadingChange prop from scratch.
    for (let i = 0; i < 25; i++) {
      act(() => bumpRef.current());
    }

    expect(notFoundLogs()).toHaveLength(1);
    expect(onOpenSong).not.toHaveBeenCalled();
  });

  it('renders a single not-found state with a link back to Browse', () => {
    const onOpenSong = vi.fn();
    const { getByTestId, getByText } = render(
      <MemoryRouter initialEntries={['/song/not-a-real-song']}>
        <Harness catalog={[lushLife]} instrument={piano} onOpenSong={onOpenSong} />
      </MemoryRouter>,
    );

    expect(getByTestId('song-not-found')).toBeTruthy();
    expect(getByText('Go to the catalog')).toBeTruthy();
  });

  it('does not log or render not-found while the catalog is still loading', () => {
    const onOpenSong = vi.fn();
    const { queryByTestId, rerender } = render(
      <MemoryRouter initialEntries={['/song/lush-life']}>
        <Harness catalog={[]} instrument={piano} onOpenSong={onOpenSong} />
      </MemoryRouter>,
    );

    expect(errorSpy).not.toHaveBeenCalled();
    expect(queryByTestId('song-not-found')).toBeNull();
    expect(onOpenSong).not.toHaveBeenCalled();

    // Catalog arrives, containing the real song.
    act(() => {
      rerender(
        <MemoryRouter initialEntries={['/song/lush-life']}>
          <Harness catalog={[lushLife]} instrument={piano} onOpenSong={onOpenSong} />
        </MemoryRouter>,
      );
    });

    expect(errorSpy).not.toHaveBeenCalled();
    expect(queryByTestId('song-not-found')).toBeNull();
    expect(onOpenSong).toHaveBeenCalledTimes(1);
    expect(onOpenSong).toHaveBeenCalledWith(
      lushLife, 'af', 0,
      { lyricsLanguage: undefined, tempoBpm: undefined, timeSignature: undefined },
    );
  });

  it('opens a valid slug exactly once despite many parent re-renders', () => {
    const onOpenSong = vi.fn();
    const bumpRef = { current: () => {} };

    function Root() {
      const [, setTick] = useState(0);
      useEffect(() => {
        bumpRef.current = () => setTick((n) => n + 1);
      });
      return <Harness catalog={[lushLife]} instrument={piano} onOpenSong={onOpenSong} />;
    }

    render(
      <MemoryRouter initialEntries={['/song/lush-life']}>
        <Root />
      </MemoryRouter>,
    );

    expect(onOpenSong).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 25; i++) {
      act(() => bumpRef.current());
    }

    expect(onOpenSong).toHaveBeenCalledTimes(1);
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
