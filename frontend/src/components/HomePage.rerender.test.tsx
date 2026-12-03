// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { HomePage } from './HomePage';
import { INSTRUMENTS, type SongSummary } from '@/types/catalog';
import type { GrooveSyncSession } from '@/services/grooveSyncService';

// Counts each row's render; SongListItem itself is the real one.
const rowRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock('./SongListItem', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./SongListItem')>();
  return {
    SongListItem: (props: Parameters<typeof actual.SongListItem>[0]) => {
      rowRenders.count += 1;
      return actual.SongListItem(props);
    },
  };
});
vi.mock('@/firebase', () => ({ db: {}, auth: {} }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ getPreferredKey: (_song: unknown, standard: string) => standard }) }));
vi.mock('./BrowseNewSetlist', () => ({ BrowseNewSetlist: () => null }));

beforeEach(() => {
  rowRenders.count = 0;
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) =>
    ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SONGS = [
  { title: 'All of Me', default_key: 'c' },
  { title: 'Autumn Leaves', default_key: 'g' },
] as SongSummary[];

describe('wide Home does not redraw the catalog list when nothing the list reads changed', () => {
  it('a parent render with an equal but new catalogPane object leaves the rows alone', () => {
    const paneFields: React.ComponentProps<typeof HomePage>['catalogPane'] = {
      songs: SONGS, searchQuery: '', onSearchChange: vi.fn(), onEnterPress: vi.fn(() => Promise.resolve(true)), publicDomainAvailable: false,
      publicDomainOnly: false, onPublicDomainOnlyChange: vi.fn(), sortMode: 'title', onSortModeChange: vi.fn(),
      catalogState: 'ready', onRetryCatalog: vi.fn(), catalogRetrying: false, availableLetters: ['A'],
      instrument: INSTRUMENTS[0], onOpenSong: vi.fn(),
    };
    const props = {
      catalog: SONGS, history: [], setlists: [], sessions: [] as GrooveSyncSession[], changes: null,
      onOpenHistoryEntry: vi.fn(), onOpenSetlist: vi.fn(), onJoinSession: vi.fn(), onSpin: vi.fn(),
    };
    // App builds a new catalogPane object (and so new inline closures around it) on every render.
    const { rerender } = render(<HomePage {...props} catalogPane={{ ...paneFields }} />);
    expect(rowRenders.count).toBe(SONGS.length);
    rerender(<HomePage {...props} catalogPane={{ ...paneFields }} />);
    rerender(<HomePage {...props} catalogPane={{ ...paneFields }} />);
    expect(rowRenders.count).toBe(SONGS.length);

    // And it does redraw when the list's own input changes.
    rerender(<HomePage {...props} catalogPane={{ ...paneFields, songs: [SONGS[0]] }} />);
    expect(rowRenders.count).toBeGreaterThan(SONGS.length);
  });
});
