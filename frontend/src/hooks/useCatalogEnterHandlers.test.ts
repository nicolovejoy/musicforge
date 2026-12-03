// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { SongSummary } from '@/types/catalog';
import type { OpenSource } from '@/hooks/songViewerReducer';
import { useSongBrowser } from './useSongBrowser';
import { useCatalogEnterHandlers } from './useCatalogEnterHandlers';
import type { SongGroup } from '@/utils/songVersionsLogic';

// #1019: the catalog list follows a deferred query, so for one render the typed text can be ahead of the
// rows shown. Home's Enter handler must act on what the typed text shows, whatever the list still draws.
// The real useSongBrowser is composed with the real hook; the handlers come from the render where the
// typed query is ahead of the shown one (the lag render in useSongBrowser.test.ts), not from a settled one.

const rows: SongSummary[] = [
  { title: 'All Blues', default_key: 'g', composer: 'Miles Davis' },
  { title: 'Autumn Leaves', default_key: 'g', composer: 'Kosma' },
];
const HOME_RETURN: OpenSource = { from: 'search', returnPath: '/' };

type Handlers = ReturnType<typeof useCatalogEnterHandlers>;
interface Seen {
  typed: string;
  shown: string;
  listed: string[];
  handlers: Handlers;
}

function setup() {
  const openBrowseSong = vi.fn(async () => true);
  const seen: Seen[] = [];
  const { result } = renderHook(() => {
    const browser = useSongBrowser(rows);
    const handlers = useCatalogEnterHandlers({
      rowsForTypedQuery: browser.rowsForTypedQuery,
      searchQuery: browser.searchQuery,
      openBrowseSong,
      homeReturn: HOME_RETURN,
      pickVersion: (group: SongGroup) => group.versions[0],
    });
    seen.push({
      typed: browser.searchQuery,
      shown: browser.shownQuery,
      listed: browser.allSongs.map((s) => s.title),
      handlers,
    });
    return browser;
  });
  return { result, seen, openBrowseSong };
}

describe('useCatalogEnterHandlers (#1019)', () => {
  it('in the lag render the list still draws the old rows, and Enter opens what the typed text shows', async () => {
    const { result, seen, openBrowseSong } = setup();
    act(() => result.current.setSearchQuery('kosma'));
    const lagging = seen.find((s) => s.typed === 'kosma' && s.shown === '');
    expect(lagging).toBeDefined();
    // The list is still the whole catalog: Enter on `allSongs` would see two rows, and 'All Blues' first.
    expect(lagging!.listed).toEqual(['All Blues', 'Autumn Leaves']);

    // Home opens the first row the typed text shows (not 'All Blues', which the list leads with),
    // closing back to Home.
    openBrowseSong.mockClear();
    await expect(lagging!.handlers.handleHomeEnter()).resolves.toBe(true);
    expect(openBrowseSong).toHaveBeenCalledTimes(1);
    expect(openBrowseSong).toHaveBeenCalledWith(rows[1], undefined, HOME_RETURN);
  });

  it('typed text that matches nothing while the list still shows rows: nothing opens, Home says so', () => {
    const { result, seen, openBrowseSong } = setup();
    act(() => result.current.setSearchQuery('zzzz'));
    const lagging = seen.find((s) => s.typed === 'zzzz' && s.shown === '');
    expect(lagging).toBeDefined();
    expect(lagging!.listed.length).toBe(2);

    expect(lagging!.handlers.handleHomeEnter()).toBe(false);
    expect(openBrowseSong).not.toHaveBeenCalled();
  });

  it('typed text that matches while the list still shows nothing: it opens, Home says so', async () => {
    const { result, seen, openBrowseSong } = setup();
    act(() => result.current.setSearchQuery('zzzz'));
    expect(result.current.allSongs).toEqual([]);
    act(() => result.current.setSearchQuery('kosma'));
    const lagging = seen.find((s) => s.typed === 'kosma' && s.shown === 'zzzz');
    expect(lagging).toBeDefined();
    expect(lagging!.listed).toEqual([]);

    await expect(lagging!.handlers.handleHomeEnter()).resolves.toBe(true);
    expect(openBrowseSong).toHaveBeenCalledWith(rows[1], undefined, HOME_RETURN);
  });

  it('an empty or spaces-only query opens nothing; many matches open the first', async () => {
    const { result, seen, openBrowseSong } = setup();
    expect(seen.at(-1)!.handlers.handleHomeEnter()).toBe(false);
    act(() => result.current.setSearchQuery('   '));
    expect(seen.at(-1)!.handlers.handleHomeEnter()).toBe(false);
    act(() => result.current.setSearchQuery('a'));
    expect(openBrowseSong).not.toHaveBeenCalled();
    // Home opens the first of the many.
    await expect(seen.at(-1)!.handlers.handleHomeEnter()).resolves.toBe(true);
    expect(openBrowseSong).toHaveBeenCalledTimes(1);
  });
});

describe('what Enter returns (#1019)', () => {
  it('is the open\'s own promise, so a failed open resolves false', async () => {
    const { result, seen, openBrowseSong } = setup();
    openBrowseSong.mockResolvedValueOnce(false);
    act(() => result.current.setSearchQuery('kosma'));
    await expect(seen.at(-1)!.handlers.handleHomeEnter()).resolves.toBe(false);
  });
});

describe('Enter opens the preferred version (chart import Phase 3)', () => {
  it('opens what pickVersion returns for the first song the typed text shows', async () => {
    const versions: SongSummary[] = [
      { title: 'Autumn Leaves', default_key: 'g', song_id: 'h1', format: 'standard' },
      { title: 'Autumn Leaves', default_key: 'g', song_id: 'drv:a', format: 'pdf-upload', pdf_file_id: 'a' },
      { title: 'Blue Bossa', default_key: 'c', song_id: 'bb-1', format: 'standard' },
    ];
    const openBrowseSong = vi.fn(async () => true);
    const pickVersion = vi.fn((group: SongGroup) => group.versions[1]);
    const { result } = renderHook(() => useCatalogEnterHandlers({
      rowsForTypedQuery: () => versions,
      searchQuery: 'a',
      openBrowseSong,
      homeReturn: HOME_RETURN,
      pickVersion,
    }));
    await expect(result.current.handleHomeEnter()).resolves.toBe(true);
    expect(pickVersion).toHaveBeenCalledTimes(1);
    expect(pickVersion.mock.calls[0][0].versions).toEqual([versions[0], versions[1]]);
    expect(openBrowseSong).toHaveBeenCalledWith(versions[1], undefined, HOME_RETURN);
  });
});
