// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { SongSummary } from '@/types/catalog';
import { normalizeForSearch } from '@/utils/textNormalize';
import { useSongBrowser } from './useSongBrowser';

// Test the client-side filtering logic from useSongBrowser

describe('useSongBrowser filtering logic', () => {
  const catalog: SongSummary[] = [
    { title: 'Autumn Leaves', default_key: 'g', composer: 'Kosma' },
    { title: 'Blue Bossa', default_key: 'c', composer: 'Dorham' },
    { title: 'Monday Comes too Early', default_key: 'ab' },
    { title: 'All Blues', default_key: 'g', composer: 'Miles Davis' },
  ];

  function filterSongs(songs: SongSummary[], query: string): SongSummary[] {
    if (!query) return songs;
    const q = normalizeForSearch(query);
    return songs.filter(s =>
      normalizeForSearch(s.title).includes(q) ||
      (s.composer && normalizeForSearch(s.composer).includes(q))
    );
  }

  it('returns all songs with empty query', () => {
    expect(filterSongs(catalog, '')).toEqual(catalog);
  });

  it('filters by title substring', () => {
    const result = filterSongs(catalog, 'monday');
    expect(result.length).toBe(1);
    expect(result[0].title).toBe('Monday Comes too Early');
  });

  it('filters by composer', () => {
    const result = filterSongs(catalog, 'miles');
    expect(result.length).toBe(1);
    expect(result[0].title).toBe('All Blues');
  });

  it('is case insensitive', () => {
    expect(filterSongs(catalog, 'BLUE').length).toBe(2); // Blue Bossa + All Blues
  });

  it('returns empty for no match', () => {
    expect(filterSongs(catalog, 'zzzzz')).toEqual([]);
  });

  it('matches partial title', () => {
    const result = filterSongs(catalog, 'aut');
    expect(result.length).toBe(1);
    expect(result[0].title).toBe('Autumn Leaves');
  });

  it('matches accented titles with plain query (diacritic-insensitive)', () => {
    const withAccents = [
      ...catalog,
      { title: 'Água de Beber (Water to Drink)', default_key: 'am', composer: 'Jobim' },
    ];
    const result = filterSongs(withAccents, 'agua');
    expect(result.length).toBe(1);
    expect(result[0].title).toBe('Água de Beber (Water to Drink)');
  });

  // #251: iPad smart-quote substitution turns a typed ' into a curly quote;
  // catalog titles always store a straight apostrophe.
  describe('quote folding', () => {
    const apostropheCatalog: SongSummary[] = [
      { title: "'Deed I Do", default_key: 'c' },
      { title: "Ain't Misbehavin'", default_key: 'f' },
      { title: "'Round Midnight", default_key: 'eb' },
      { title: "'S Wonderful", default_key: 'g' },
    ];

    it('right single quote matches straight apostrophe', () => {
      const result = filterSongs(apostropheCatalog, '’Deed');
      expect(result.length).toBe(1);
      expect(result[0].title).toBe("'Deed I Do");
    });

    it('left single quote at word start matches', () => {
      const result = filterSongs(apostropheCatalog, '‘Round');
      expect(result.length).toBe(1);
      expect(result[0].title).toBe("'Round Midnight");
    });

    it('backtick matches', () => {
      const result = filterSongs(apostropheCatalog, '`S Wonderful');
      expect(result.length).toBe(1);
      expect(result[0].title).toBe("'S Wonderful");
    });

    it('straight-quote query still matches', () => {
      const result = filterSongs(apostropheCatalog, "Ain't");
      expect(result.length).toBe(1);
      expect(result[0].title).toBe("Ain't Misbehavin'");
    });
  });
});

describe('useSongBrowser, the typed and the shown query (#1019)', () => {
  const rows: SongSummary[] = [
    { title: 'All Blues', default_key: 'g', composer: 'Miles Davis' },
    { title: 'Autumn Leaves', default_key: 'g', composer: 'Kosma' },
  ];
  it('rowsForTypedQuery follows the live query through the same filter, trimmed', () => {
    const { result } = renderHook(() => useSongBrowser(rows));
    act(() => result.current.setSearchQuery('  kosma '));
    expect(result.current.searchQuery).toBe('  kosma ');
    expect(result.current.rowsForTypedQuery().map((s) => s.title)).toEqual(['Autumn Leaves']);
  });
  it('once settled, the shown query and allSongs agree with the typed one', () => {
    const { result } = renderHook(() => useSongBrowser(rows));
    act(() => result.current.setSearchQuery('miles'));
    expect(result.current.shownQuery).toBe('miles');
    expect(result.current.allSongs).toEqual(result.current.rowsForTypedQuery());
  });
  it('while the list lags a keystroke, rowsForTypedQuery already shows the typed query (Enter never reads a stale row)', () => {
    const seen: { typed: string; shown: string; listed: string[]; forEnter: string[] }[] = [];
    const { result } = renderHook(() => {
      const browser = useSongBrowser(rows);
      seen.push({
        typed: browser.searchQuery,
        shown: browser.shownQuery,
        listed: browser.allSongs.map((s) => s.title),
        forEnter: browser.rowsForTypedQuery().map((s) => s.title),
      });
      return browser;
    });
    act(() => result.current.setSearchQuery('kosma'));
    // React renders the urgent update with the old deferred value first: the list is still the whole
    // catalog while the typed query is already 'kosma'. Enter must read the typed rows.
    const lagging = seen.find((s) => s.typed === 'kosma' && s.shown === '');
    expect(lagging).toBeDefined();
    expect(lagging!.listed).toEqual(['All Blues', 'Autumn Leaves']);
    expect(lagging!.forEnter).toEqual(['Autumn Leaves']);
    expect(seen.at(-1)).toMatchObject({ typed: 'kosma', shown: 'kosma', listed: ['Autumn Leaves'] });
  });
});
