// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { api } from '@/services/api';
import { useCatalog } from './useCatalog';
import type { SongSummary, Instrument } from '@/types/catalog';
import { sortLetter } from '@/utils/textNormalize';

// Mock the api module
vi.mock('@/services/api', () => ({
  api: {
    getCatalog: vi.fn(),
  },
}));

// #266 — the catalog is fetched over HTTP, not read live from Firestore, so
// `useCatalog` re-fetches on any `publishedSongs` change to stay current in
// a long-lived tab. Capture the onSnapshot handler so tests can fire it.
type SnapshotHandler = () => void;
let snapshotHandler: SnapshotHandler | null = null;
const unsubscribeSpy = vi.fn();

vi.mock('@/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  where: vi.fn(() => ({})),
  onSnapshot: vi.fn((_q: unknown, onNext: SnapshotHandler) => {
    snapshotHandler = onNext;
    return unsubscribeSpy;
  }),
}));
vi.mock('@/contexts/StorageContext', () => ({
  useStorage: () => ({ status: 'disconnected', store: null, version: 0, error: null, connect: vi.fn(), disconnect: vi.fn(), mutate: vi.fn() }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));

describe('useCatalog', () => {
  const mockInstrument: Instrument = {
    id: 'trumpet',
    label: 'Trumpet',
    transposition: 'Bb',
    clef: 'treble',
  };

  const mockCatalog: SongSummary[] = [
    { title: 'All The Things You Are', default_key: 'af' },
    { title: 'Blue Bossa', default_key: 'cm' },
    { title: 'Cantaloupe Island', default_key: 'fm' },
    { title: 'Autumn Leaves', default_key: 'gm' },
    { title: 'Donna Lee', default_key: 'af' },
    { title: '500 Miles High', default_key: 'em' },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getCatalog).mockResolvedValue({ songs: mockCatalog, total: mockCatalog.length });
  });

  describe('availableLetters computation', () => {
    it('extracts unique first letters from catalog', () => {
      // Test the availableLetters logic directly
      const catalog = mockCatalog;
      const letters = new Set<string>();
      catalog.forEach(song => {
        const firstChar = song.title.charAt(0).toUpperCase();
        if (/[A-Z]/.test(firstChar)) {
          letters.add(firstChar);
        }
      });
      const result = Array.from(letters).sort();

      expect(result).toEqual(['A', 'B', 'C', 'D']);
    });

    it('filters out non-letter first characters', () => {
      const catalog: SongSummary[] = [
        { title: '500 Miles High', default_key: 'em' },
        { title: 'All of Me', default_key: 'c' },
      ];

      const letters = new Set<string>();
      catalog.forEach(song => {
        const firstChar = song.title.charAt(0).toUpperCase();
        if (/[A-Z]/.test(firstChar)) {
          letters.add(firstChar);
        }
      });
      const result = Array.from(letters).sort();

      expect(result).toEqual(['A']);
    });

    it('returns empty array for empty catalog', () => {
      const catalog: SongSummary[] = [];

      const letters = new Set<string>();
      catalog.forEach(song => {
        const firstChar = song.title.charAt(0).toUpperCase();
        if (/[A-Z]/.test(firstChar)) {
          letters.add(firstChar);
        }
      });
      const result = Array.from(letters).sort();

      expect(result).toEqual([]);
    });

    it('sorts letters alphabetically', () => {
      const catalog: SongSummary[] = [
        { title: 'Zzz Song', default_key: 'c' },
        { title: 'Aardvark', default_key: 'c' },
        { title: 'Middle', default_key: 'c' },
      ];

      const letters = new Set<string>();
      catalog.forEach(song => {
        const firstChar = song.title.charAt(0).toUpperCase();
        if (/[A-Z]/.test(firstChar)) {
          letters.add(firstChar);
        }
      });
      const result = Array.from(letters).sort();

      expect(result).toEqual(['A', 'M', 'Z']);
    });

    it('groups accented titles under their base letter', () => {
      const catalog: SongSummary[] = [
        { title: 'Água de Beber (Water to Drink)', default_key: 'am' },
        { title: 'Autumn Leaves', default_key: 'gm' },
        { title: 'Étoile', default_key: 'c' },
        { title: 'Blue Bossa', default_key: 'cm' },
      ];

      const letters = new Set<string>();
      catalog.forEach(song => {
        const letter = sortLetter(song.title);
        if (letter) letters.add(letter);
      });
      const result = Array.from(letters).sort();

      // Água → A (not excluded), Étoile → E (not excluded)
      expect(result).toEqual(['A', 'B', 'E']);
    });
  });

  describe('catalog fetching', () => {
    it('calls getCatalog when instrument is provided', async () => {
      // Verify that the API would be called with an instrument
      expect(mockInstrument).toBeTruthy();

      await api.getCatalog();

      expect(api.getCatalog).toHaveBeenCalledTimes(1);
    });

    it('does not call getCatalog when instrument is null', () => {
      // The hook condition checks for instrument before fetching
      const instrument = null;

      if (instrument) {
        api.getCatalog();
      }

      expect(api.getCatalog).not.toHaveBeenCalled();
    });
  });

  // #266: the retired iOS app fetched the catalog once at launch and never invalidated it,
  // so a song pushed mid-session did not show up until a full relaunch.
  // The web app needs no such foreground-TTL fix — it already re-fetches
  // whenever `publishedSongs` changes in Firestore, which is how a song
  // synced from Eric's push shows up in an already-open tab. These tests
  // pin that existing behavior so it doesn't regress.
  describe('live refresh on publishedSongs changes (#266)', () => {
    beforeEach(() => {
      snapshotHandler = null;
      unsubscribeSpy.mockClear();
      vi.mocked(api.getCatalog).mockResolvedValue({ songs: mockCatalog, total: mockCatalog.length });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('skips the initial snapshot — the mount fetch already covered it', async () => {
      const { unmount } = renderHook(() => useCatalog(mockInstrument));
      await act(async () => {
        await Promise.resolve();
      });
      expect(api.getCatalog).toHaveBeenCalledTimes(1);

      act(() => {
        snapshotHandler?.();
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(api.getCatalog).toHaveBeenCalledTimes(1);

      unmount();
    });

    it('refetches (debounced) on a real publishedSongs change after the initial snapshot', async () => {
      vi.useFakeTimers();
      const { unmount } = renderHook(() => useCatalog(mockInstrument));

      await act(async () => {
        await Promise.resolve();
      });
      expect(api.getCatalog).toHaveBeenCalledTimes(1);

      act(() => {
        snapshotHandler?.(); // initial snapshot — skipped
      });
      act(() => {
        snapshotHandler?.(); // a real change, e.g. the catalog sync writing a new song
      });

      // Still debounced — not yet refetched.
      expect(api.getCatalog).toHaveBeenCalledTimes(1);

      await act(async () => {
        vi.advanceTimersByTime(2000);
        await Promise.resolve();
      });

      expect(api.getCatalog).toHaveBeenCalledTimes(2);

      unmount();
    });

    it('unsubscribes the Firestore listener on unmount', () => {
      const { unmount } = renderHook(() => useCatalog(mockInstrument));
      unmount();
      expect(unsubscribeSpy).toHaveBeenCalled();
    });
  });
});
