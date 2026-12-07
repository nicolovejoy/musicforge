import { describe, it, expect } from 'vitest';
import {
  getSearchContext,
  getActions,
  filterSongs,
  getSpinPool,
  compileSetlistMembership,
  partitionSetlistResults,
  performSetlistSearchAdd,
  resolveSetlistSearchAccess,
  searchAddFields,
  searchOpening,
  searchRowKeyText,
  SEARCH_CLOSED,
  type SearchResult,
} from './searchOverlayLogic';
import type { SongSummary } from '@/types/catalog';
import type { RowPointer } from '@/types/chartRef';
import { rowPointer, rowPointerForEntry } from '@/utils/chartRowPointer';

function song(title: string, composer?: string): SongSummary {
  return { title, default_key: 'c', composer: composer ?? null } as SongSummary;
}

/** Setlist items that name a song by title only, as rows written before ids do. */
function titled(...titles: string[]): RowPointer[] {
  return titles.map((songTitle) => ({ songTitle }));
}

/** partitionSetlistResults with the results' own songs as the catalog (the tests where nothing hides outside them). */
function part(results: SearchResult[], items: RowPointer[] | null | undefined, catalog = results.map((r) => r.song)) {
  return partitionSetlistResults(results, compileSetlistMembership(items ?? [], catalog));
}

/** getSpinPool with the membership compiled from the items. */
function spin(filtered: SearchResult[], items: RowPointer[] | null, catalog: SongSummary[]) {
  return getSpinPool(filtered, items ? compileSetlistMembership(items, catalog) : null, catalog);
}

// --- getSearchContext ---

describe('getSearchContext', () => {
  it('Home and the catalog address are the catalog context (#1019)', () => {
    expect(getSearchContext('/', null)).toBe('browse');
    expect(getSearchContext('/browse', null)).toBe('browse');
  });

  it('/song/autumn-leaves → browse', () => {
    expect(getSearchContext('/song/autumn-leaves', null)).toBe('browse');
  });

  it('/setlist/abc with activeSetlistId → setlist', () => {
    expect(getSearchContext('/setlist/abc', 'abc')).toBe('setlist');
  });

  it('/setlist/abc with null activeSetlistId → other', () => {
    expect(getSearchContext('/setlist/abc', null)).toBe('other');
  });

  it('/songforge → songforge', () => {
    expect(getSearchContext('/songforge', null)).toBe('songforge');
  });

  it('/settings → other', () => {
    expect(getSearchContext('/settings', null)).toBe('other');
  });

  it('/history → other', () => {
    expect(getSearchContext('/history', null)).toBe('other');
  });
});

// --- getActions ---

describe('getActions', () => {
  it('browse: single open action, primary', () => {
    const actions = getActions('browse', 'Autumn Leaves', []);
    expect(actions).toEqual([{ type: 'open', label: 'Open', primary: true }]);
  });

  it('owned setlist: add-to-setlist primary, open secondary', () => {
    const actions = getActions('setlist', 'Autumn Leaves', [], false, true);
    expect(actions).toEqual([
      { type: 'add-to-setlist', label: 'Add', primary: true },
      { type: 'open', label: 'Open', primary: false },
    ]);
  });

  it('reader or unknown setlist ownership: open is the only action', () => {
    expect(getActions('setlist', 'Autumn Leaves', [], false, false)).toEqual([
      { type: 'open', label: 'Open', primary: true },
    ]);
    expect(getActions('setlist', 'Autumn Leaves', [])).toEqual([
      { type: 'open', label: 'Open', primary: true },
    ]);
  });

  it('songforge + matching draft: edit-draft primary, open secondary', () => {
    const actions = getActions('songforge', 'My Song', ['My Song', 'Other']);
    expect(actions).toEqual([
      { type: 'edit-draft', label: 'Edit', primary: true },
      { type: 'open', label: 'Open', primary: false },
    ]);
  });

  it('songforge + no match: open only', () => {
    const actions = getActions('songforge', 'Autumn Leaves', ['My Song']);
    expect(actions).toEqual([{ type: 'open', label: 'Open', primary: true }]);
  });

  it('other: open only', () => {
    const actions = getActions('other', 'Autumn Leaves', []);
    expect(actions).toEqual([{ type: 'open', label: 'Open', primary: true }]);
  });

  it('draft match is case-insensitive', () => {
    const actions = getActions('songforge', 'my song', ['My Song']);
    expect(actions[0].type).toBe('edit-draft');
  });

  // #42
  it('setlist + already on the setlist: open only, never a second Add', () => {
    const actions = getActions('setlist', 'Autumn Leaves', [], true);
    expect(actions).toEqual([{ type: 'open', label: 'Open', primary: true }]);
  });

  it('inSetlist is ignored outside setlist context', () => {
    expect(getActions('browse', 'Autumn Leaves', [], true)).toEqual([
      { type: 'open', label: 'Open', primary: true },
    ]);
    expect(getActions('songforge', 'My Song', ['My Song'], true)[0].type).toBe('edit-draft');
  });
});

describe('resolveSetlistSearchAccess', () => {
  const loaded = {
    setlistId: 'setlist-a',
    userId: 'owner-a',
    items: [{ songTitle: 'Autumn Leaves', songID: 'id-al' }],
    groupId: 'group-a',
    canWrite: true,
  };

  it('returns loaded ownership only for the current route and user', () => {
    expect(resolveSetlistSearchAccess('setlist-a', 'owner-a', loaded)).toEqual(loaded);
  });

  it('fails closed when the route changes before the next setlist loads', () => {
    expect(resolveSetlistSearchAccess('setlist-b', 'owner-a', loaded)).toEqual({
      items: null,
      groupId: null,
      canWrite: false,
    });
  });

  it('fails closed when the signed-in user changes', () => {
    expect(resolveSetlistSearchAccess('setlist-a', 'owner-b', loaded)).toEqual({
      items: null,
      groupId: null,
      canWrite: false,
    });
  });

  it('fails closed while ownership is unknown', () => {
    expect(resolveSetlistSearchAccess('setlist-a', null, null)).toEqual({
      items: null,
      groupId: null,
      canWrite: false,
    });
  });
});

describe('performSetlistSearchAdd', () => {
  it('does not call the write boundary when ownership is stale or unknown', async () => {
    const addItem = async () => {
      throw new Error('must not be called');
    };

    await expect(performSetlistSearchAdd({
      canWrite: false,
      setlistId: 'setlist-a',
      songTitle: 'Autumn Leaves',
      songID: 'song-a',
      addItem,
    })).resolves.toEqual({
      status: 'blocked',
      message: 'Only the setlist owner can add songs.',
    });
  });

  it('reports a rejected owner write instead of swallowing it', async () => {
    const addItem = async () => {
      throw new Error('permission-denied');
    };

    await expect(performSetlistSearchAdd({
      canWrite: true,
      setlistId: 'setlist-a',
      songTitle: 'Autumn Leaves',
      songID: 'song-a',
      addItem,
    })).resolves.toEqual({
      status: 'failed',
      message: 'Could not add song to this setlist.',
    });
  });

  it('awaits the owner write and reports success', async () => {
    const calls: unknown[][] = [];
    const addItem = async (...args: unknown[]) => {
      calls.push(args);
    };

    await expect(performSetlistSearchAdd({
      canWrite: true,
      setlistId: 'setlist-a',
      songTitle: 'Autumn Leaves',
      songID: 'song-a',
      addItem,
    })).resolves.toEqual({ status: 'added' });
    expect(calls).toEqual([['setlist-a', { songTitle: 'Autumn Leaves', songID: 'song-a' }]]);
  });

  it('passes the chart id through to the write when the entry has one', async () => {
    const calls: unknown[][] = [];
    const addItem = async (...args: unknown[]) => { calls.push(args); };
    await expect(performSetlistSearchAdd({
      canWrite: true, setlistId: 'setlist-a', songTitle: 'Blue', songID: 'drv:f1', chartId: 'nico/blue', addItem,
    })).resolves.toEqual({ status: 'added' });
    expect(calls).toEqual([['setlist-a', { songTitle: 'Blue', songID: 'drv:f1', chartId: 'nico/blue' }]]);
  });
  it('passes a PDF row\'s file hash through to the write (chart import Phase 3, Part B)', async () => {
    const calls: unknown[][] = [];
    const addItem = async (...args: unknown[]) => { calls.push(args); };
    await performSetlistSearchAdd({ canWrite: true, setlistId: 'setlist-a', songTitle: 'Wave', songID: 'drv:p1', pdfSha256: 'x', addItem });
    expect(calls).toEqual([['setlist-a', { songTitle: 'Wave', songID: 'drv:p1', pdfSha256: 'x' }]]);
  });
  it('passes a PDF row\'s own key through to the write', async () => {
    const calls: unknown[][] = [];
    const addItem = async (...args: unknown[]) => { calls.push(args); };
    await performSetlistSearchAdd({ canWrite: true, setlistId: 'setlist-a', songTitle: 'Wave', songID: 'drv:p1', pdfSha256: 'x', pdfKey: 'gm', addItem });
    expect(calls).toEqual([['setlist-a', { songTitle: 'Wave', songID: 'drv:p1', pdfSha256: 'x', pdfKey: 'gm' }]]);
  });
  it('passes a song\'s page range of a PDF with many songs through to the write', async () => {
    const calls: unknown[][] = [];
    const addItem = async (...args: unknown[]) => { calls.push(args); };
    await performSetlistSearchAdd({ canWrite: true, setlistId: 'setlist-a', songTitle: 'Wave', songID: 'drv:abc#p7-12', pdfSha256: 'h', pdfPages: '7-12', addItem });
    expect(calls).toEqual([['setlist-a', { songTitle: 'Wave', songID: 'drv:abc#p7-12', pdfSha256: 'h', pdfPages: '7-12' }]]);
  });
  it('searchAddFields: every pointer field reaches the write, from App\'s search and the setlist\'s own catalog add', async () => {
    const waveEntry = {
      title: 'Wave', song_id: 'drv:abc#p7-12', format: 'pdf-upload', pdf_file_id: 'abc', chart_id: 'nico/wave',
      chart_sha256: 'h', default_key: 'd', pdf_pages: { first: 7, last: 12 }, collection_id: 'abc',
    } as unknown as SongSummary;
    expect(searchAddFields(rowPointerForEntry(waveEntry))).toEqual({
      songTitle: 'Wave', songID: 'drv:abc#p7-12', chartId: 'nico/wave', pdfSha256: 'h', pdfKey: 'd', pdfPages: '7-12',
    });
    expect(searchAddFields(rowPointer({ songTitle: 'My Tune' }))).toEqual({ songTitle: 'My Tune', songID: null });
    const calls: unknown[][] = [];
    const addItem = async (...args: unknown[]) => { calls.push(args); };
    await performSetlistSearchAdd({ canWrite: true, setlistId: 'setlist-a', ...searchAddFields(rowPointerForEntry(waveEntry)), addItem });
    expect(calls[0][1]).toEqual({ songTitle: 'Wave', songID: 'drv:abc#p7-12', chartId: 'nico/wave', pdfSha256: 'h', pdfKey: 'd', pdfPages: '7-12' });
  });
  it('writes no chartId field when there is none', async () => {
    const calls: unknown[][] = [];
    const addItem = async (...args: unknown[]) => { calls.push(args); };
    await performSetlistSearchAdd({ canWrite: true, setlistId: 'setlist-a', songTitle: 'All of Me', songID: 'id-aom', addItem });
    expect(Object.keys((calls[0][1] as object))).toEqual(['songTitle', 'songID']);
  });
});

// --- compileSetlistMembership (chart import Phase 3) ---

describe('compileSetlistMembership', () => {
  const hosted = { title: 'Wave', default_key: 'f', song_id: 'h1' } as SongSummary;
  const pdf = { title: 'Wave', default_key: 'f', format: 'pdf-upload', song_id: 'drv:a' } as unknown as SongSummary;
  const both = [hosted, pdf];
  const member = (row: SongSummary, items: RowPointer[], catalog: SongSummary[] = both) =>
    compileSetlistMembership(items, catalog)?.(row) ?? false;

  it('an item with a hosted song id names the hosted row only', () => {
    const items: RowPointer[] = [{ songTitle: 'Wave', songID: 'h1' }];
    expect(member(hosted, items)).toBe(true);
    expect(member(pdf, items)).toBe(false);
  });

  it('an item with a Drive song id names that PDF only', () => {
    const items: RowPointer[] = [{ songTitle: 'Wave', songID: 'drv:a' }];
    expect(member(pdf, items)).toBe(true);
    expect(member(hosted, items)).toBe(false);
  });

  it('a suffixed Drive rendition id names the Drive file', () => {
    const items: RowPointer[] = [{ songTitle: 'Wave', songID: 'drv:a#Wave' }];
    const other = { ...pdf, song_id: 'drv:b' } as SongSummary;
    expect(member(pdf, items, [pdf, other])).toBe(true);
    expect(member(other, items, [pdf, other])).toBe(false);
  });

  it('a song of a PDF with many songs names that song only, never the other songs of the file', () => {
    const entry = (song_id: string, title: string) => ({ title, default_key: '', format: 'pdf-upload', pdf_file_id: 'abc', song_id } as unknown as SongSummary);
    const allOfMe = entry('drv:abc#p1-6', 'All of Me');
    const wave = entry('drv:abc#p7-12', 'Wave');
    const items: RowPointer[] = [{ songTitle: 'Wave', songID: 'drv:abc#p7-12' }];
    expect(member(wave, items, [allOfMe, wave])).toBe(true);
    expect(member(allOfMe, items, [allOfMe, wave])).toBe(false);
    // A range the file no longer has is stale: it falls back to the title, as any stale id does.
    expect(member(wave, [{ songTitle: 'Wave', songID: 'drv:abc#p8-12' }], [allOfMe, wave])).toBe(true);
    expect(member(allOfMe, [{ songTitle: 'Wave', songID: 'drv:abc#p8-12' }], [allOfMe, wave])).toBe(false);
    // A legacy rendition id on the file still names its rows by file.
    expect(member(wave, [{ songTitle: 'Wave', songID: 'drv:abc#Wave' }], [allOfMe, wave])).toBe(true);
  });

  it('a song of a PDF with many songs under the entry-id form (2026-12-07); an item written under the plain form still names it', () => {
    const entry = (song_id: string, title: string) => ({ title, default_key: '', format: 'pdf-upload', pdf_file_id: 'abc', song_id } as unknown as SongSummary);
    const allOfMe = entry('drv:abc#p1-6.e1', 'All of Me');
    const wave = entry('drv:abc#p7-12.e2', 'Wave (retitled)');
    const cat = [allOfMe, wave];
    expect(member(wave, [{ songTitle: 'Wave', songID: 'drv:abc#p7-12.e2' }], cat)).toBe(true);
    expect(member(allOfMe, [{ songTitle: 'Wave', songID: 'drv:abc#p7-12.e2' }], cat)).toBe(false);
    // Written before: the plain id names the song on those pages, whatever it is called now.
    expect(member(wave, [{ songTitle: 'Wave', songID: 'drv:abc#p7-12' }], cat)).toBe(true);
    expect(member(allOfMe, [{ songTitle: 'Wave', songID: 'drv:abc#p7-12' }], cat)).toBe(false);
    // An entry that is gone names no other song on its pages; it is stale and falls back to its title.
    expect(member(wave, [{ songTitle: 'Wave', songID: 'drv:abc#p7-12.e9' }], cat)).toBe(false);
  });

  it('an item with a chart id names the row with that chart id', () => {
    const items: RowPointer[] = [{ songTitle: 'Wave', chartId: 'nico/wave' }];
    const mine = { ...pdf, chart_id: 'nico/wave' } as SongSummary;
    expect(member(mine, items, [hosted, mine])).toBe(true);
    expect(member(hosted, items, [hosted, mine])).toBe(false);
  });

  it('an item with neither id matches every row of that title, normalised', () => {
    const items: RowPointer[] = [{ songTitle: 'wave' }];
    expect(member(hosted, items)).toBe(true);
    expect(member(pdf, items)).toBe(true);
    expect(member(song('Waves'), items, [...both, song('Waves')])).toBe(false);
  });

  it('a Drive row standing in for a hosted row is named by the hosted id', () => {
    const won = { ...pdf, hosted_twin: { song_id: 'h1', title: 'Wave' } } as SongSummary;
    expect(member(won, [{ songTitle: 'Wave', songID: 'h1' }], [won])).toBe(true);
    // h2 matches nothing, so it is stale and falls back to the title: still a member, by title.
    expect(member(won, [{ songTitle: 'Wave', songID: 'h2' }], [won])).toBe(true);
    expect(member(won, [{ songTitle: 'Other', songID: 'h2' }], [won])).toBe(false);
  });

  it('an item whose id matches some row is strict: a title match does not count', () => {
    const items: RowPointer[] = [{ songTitle: 'Wave', songID: 'h1' }];
    expect(member({ title: 'Wave', default_key: 'f', song_id: null } as SongSummary, items, [hosted, pdf])).toBe(false);
  });

  it('a stale id falls back to the title, for every version of it', () => {
    const items: RowPointer[] = [{ songTitle: 'Wave', songID: 'gone' }];
    expect(member(hosted, items)).toBe(true);
    expect(member(pdf, items)).toBe(true);
    expect(member(song('Stella'), items, [...both, song('Stella')])).toBe(false);
  });

  it('an item whose id names a row outside the results is not stale: the other version stays unmarked', () => {
    const named = { title: 'Wave', default_key: 'f', song_id: 'h1' } as SongSummary;
    const other = { title: 'Wave', default_key: 'f', format: 'pdf-upload', song_id: 'drv:b' } as unknown as SongSummary;
    const { inSetlist, fromCatalog } = part(
      [{ song: other, catalogIndex: 1 }], [{ songTitle: 'Wave', songID: 'h1' }], [named, other]);
    expect(inSetlist).toEqual([]);
    expect(fromCatalog).toHaveLength(1);
  });

  it('an item with a stale song id and a chart id that matches a row counts as matched, strictly', () => {
    const mine = { title: 'Wave', default_key: 'f', format: 'pdf-upload', song_id: 'drv:a', chart_id: 'nico/wave' } as unknown as SongSummary;
    const other = { title: 'Wave', default_key: 'f', song_id: 'h1' } as SongSummary;
    const items: RowPointer[] = [{ songTitle: 'Wave', songID: 'gone', chartId: 'nico/wave' }];
    expect(member(mine, items, [mine, other])).toBe(true);
    expect(member(other, items, [mine, other])).toBe(false);
  });

  it('an item with a stale chart id and a song id that matches a row counts as matched, strictly', () => {
    const items: RowPointer[] = [{ songTitle: 'Wave', songID: 'h1', chartId: 'nico/gone' }];
    expect(member(hosted, items)).toBe(true);
    expect(member(pdf, items)).toBe(false);
  });

  it('a stale chart id falls back to the title', () => {
    expect(member(hosted, [{ songTitle: 'Wave', chartId: 'nico/gone' }])).toBe(true);
  });

  it('no items, no members', () => {
    expect(member(hosted, [])).toBe(false);
  });
});

// --- partitionSetlistResults (#42) ---

describe('partitionSetlistResults', () => {
  const result = (title: string, catalogIndex = 0): SearchResult => ({
    song: song(title),
    catalogIndex,
  });

  it('splits setlist matches from the catalog fall-through', () => {
    const results = [result('Autumn Leaves', 0), result('Blue Bossa', 1), result('Sunny', 2)];
    const { inSetlist, fromCatalog } = part(results, titled('Sunny', 'Autumn Leaves'));
    expect(inSetlist.map((r) => r.song.title)).toEqual(['Autumn Leaves', 'Sunny']);
    expect(fromCatalog.map((r) => r.song.title)).toEqual(['Blue Bossa']);
  });

  it('preserves catalog order within each group', () => {
    const results = [result('C', 2), result('A', 0), result('B', 1)];
    const { inSetlist, fromCatalog } = part(results, titled('C', 'B'));
    expect(inSetlist.map((r) => r.catalogIndex)).toEqual([2, 1]);
    expect(fromCatalog.map((r) => r.catalogIndex)).toEqual([0]);
  });

  it('is a total split — the grouping can never drop a match', () => {
    const results = [result('A', 0), result('B', 1), result('C', 2)];
    const { inSetlist, fromCatalog } = part(results, titled('B'));
    expect(inSetlist.length + fromCatalog.length).toBe(results.length);
  });

  it('no setlist matches: everything falls through — the #42 case', () => {
    const results = [result('Blue Bossa'), result('Sunny')];
    const { inSetlist, fromCatalog } = part(results, titled('Autumn Leaves'));
    expect(inSetlist).toEqual([]);
    expect(fromCatalog).toHaveLength(2);
  });

  it('outside a setlist (null items) everything is a catalog result', () => {
    const results = [result('Blue Bossa'), result('Sunny')];
    expect(part(results, null).fromCatalog).toHaveLength(2);
    expect(part(results, undefined).inSetlist).toEqual([]);
  });

  it('an empty setlist is not a member of anything', () => {
    const results = [result('Blue Bossa')];
    expect(part(results, []).fromCatalog).toHaveLength(1);
  });

  it('matches through the search normalization (#251 quote folding)', () => {
    // The setlist carries a curly apostrophe, the catalog a straight one — a raw
    // comparison would offer "Add" and duplicate an entry that is already there.
    const results = [result("'Deed I Do")];
    const { inSetlist, fromCatalog } = part(results, titled('‘Deed I Do'));
    expect(inSetlist).toHaveLength(1);
    expect(fromCatalog).toEqual([]);
  });

  it('matches through diacritics and case', () => {
    const results = [result('Água de Beber')];
    expect(part(results, titled('agua de beber')).inSetlist).toHaveLength(1);
  });

  it('empty results stay empty', () => {
    expect(part([], titled('Sunny'))).toEqual({ inSetlist: [], fromCatalog: [] });
  });

  it('a row whose saved id is stale is still in the setlist, by its title', () => {
    const only = { title: 'Wave', default_key: 'f', song_id: 'h9' } as SongSummary;
    const { inSetlist, fromCatalog } = part(
      [{ song: only, catalogIndex: 0 }], [{ songTitle: 'Wave', songID: 'gone' }]);
    expect(inSetlist).toHaveLength(1);
    expect(fromCatalog).toEqual([]);
  });

  it('a stale id marks both versions of that title', () => {
    const hosted = { title: 'Wave', default_key: 'f', song_id: 'h1' } as SongSummary;
    const pdf = { title: 'Wave', default_key: 'f', format: 'pdf-upload', song_id: 'drv:b' } as unknown as SongSummary;
    const catalog = [hosted, pdf];
    const { inSetlist } = part(
      catalog.map((song, catalogIndex) => ({ song, catalogIndex })), [{ songTitle: 'Wave', songID: 'gone' }]);
    expect(inSetlist.map((r) => r.catalogIndex)).toEqual([0, 1]);
  });

  it('marks only the version the setlist names when a title has two', () => {
    const hosted = { title: 'Wave', default_key: 'f', song_id: 'h1' } as SongSummary;
    const pdf = { title: 'Wave', default_key: 'f', format: 'pdf-upload', song_id: 'drv:b' } as unknown as SongSummary;
    const results: SearchResult[] = [{ song: hosted, catalogIndex: 0 }, { song: pdf, catalogIndex: 1 }];
    const { inSetlist, fromCatalog } = part(results, [{ songTitle: 'Wave', songID: 'h1' }]);
    expect(inSetlist.map((r) => r.catalogIndex)).toEqual([0]);
    expect(fromCatalog.map((r) => r.catalogIndex)).toEqual([1]);
  });
});

// --- filterSongs ---

describe('filterSongs', () => {
  const catalog = [
    song('Autumn Leaves', 'Joseph Kosma'),
    song('All The Things You Are', 'Jerome Kern'),
    song('Blue Bossa', 'Kenny Dorham'),
    song('Body and Soul', 'Johnny Green'),
  ];

  it('empty query → empty', () => {
    expect(filterSongs(catalog, '')).toEqual([]);
  });

  it('finds a title with its punctuation left untyped, and a composer too', () => {
    const marked = [song('St. Louis Blues', 'W.C. Handy'), song("Can't Help Lovin' Dat Man", 'Jerome Kern')];
    expect(filterSongs(marked, 'st louis').map((r) => r.song.title)).toEqual(['St. Louis Blues']);
    expect(filterSongs(marked, 'cant help lovin').map((r) => r.song.title)).toEqual(["Can't Help Lovin' Dat Man"]);
    expect(filterSongs(marked, 'wc handy').map((r) => r.song.title)).toEqual(['St. Louis Blues']);
  });

  it('filters by title substring, case-insensitive', () => {
    const results = filterSongs(catalog, 'autumn');
    expect(results).toHaveLength(1);
    expect(results[0].song.title).toBe('Autumn Leaves');
  });

  it('filters by composer', () => {
    const results = filterSongs(catalog, 'kern');
    expect(results).toHaveLength(1);
    expect(results[0].song.title).toBe('All The Things You Are');
  });

  it('preserves catalogIndex', () => {
    const results = filterSongs(catalog, 'blue');
    expect(results[0].catalogIndex).toBe(2);
  });

  it('matches accented titles with plain query (diacritic-insensitive)', () => {
    const withAccents = [
      ...catalog,
      song('Água de Beber (Water to Drink)', 'Antonio Carlos Jobim'),
    ];
    const results = filterSongs(withAccents, 'agua');
    expect(results).toHaveLength(1);
    expect(results[0].song.title).toBe('Água de Beber (Water to Drink)');
  });

  it('matches plain titles with accented query', () => {
    const results = filterSongs(catalog, 'àutumn');
    expect(results).toHaveLength(1);
    expect(results[0].song.title).toBe('Autumn Leaves');
  });

  it('matches accented composer with plain query', () => {
    const withAccents = [
      song('Some Song', 'José Silva'),
    ];
    const results = filterSongs(withAccents, 'jose');
    expect(results).toHaveLength(1);
  });

  it('caps at 20', () => {
    const big = Array.from({ length: 30 }, (_, i) => song(`Song ${i}`, 'Test'));
    const results = filterSongs(big, 'Song');
    expect(results).toHaveLength(20);
  });

  // #251: curly-quote queries (iPad smart-quote substitution) must still
  // find catalog titles, which always store a straight apostrophe.
  describe('quote folding', () => {
    const apostropheCatalog = [
      song("'Deed I Do"),
      song("Ain't Misbehavin'"),
      song("'Round Midnight"),
      song("'S Wonderful"),
    ];

    it('right single quote matches straight apostrophe', () => {
      const results = filterSongs(apostropheCatalog, '’Deed');
      expect(results).toHaveLength(1);
      expect(results[0].song.title).toBe("'Deed I Do");
    });

    it('left single quote at word start matches', () => {
      const results = filterSongs(apostropheCatalog, '‘Round');
      expect(results).toHaveLength(1);
      expect(results[0].song.title).toBe("'Round Midnight");
    });

    it('backtick matches', () => {
      const results = filterSongs(apostropheCatalog, '`S Wonderful');
      expect(results).toHaveLength(1);
      expect(results[0].song.title).toBe("'S Wonderful");
    });

    it('straight-quote query still matches', () => {
      const results = filterSongs(apostropheCatalog, "Ain't");
      expect(results).toHaveLength(1);
      expect(results[0].song.title).toBe("Ain't Misbehavin'");
    });
  });
});

// --- getSpinPool ---

describe('getSpinPool', () => {
  const catalog = [
    song('Autumn Leaves'),
    song('Blue Bossa'),
    song('Stella'),
  ];

  it('returns filtered results when non-empty', () => {
    const filtered: SearchResult[] = [{ song: catalog[1], catalogIndex: 1 }];
    const pool = spin(filtered, null, catalog);
    expect(pool).toEqual([catalog[1]]);
  });

  it('returns setlist songs from catalog when no filtered results', () => {
    const pool = spin([], titled('Blue Bossa', 'Stella'), catalog);
    expect(pool).toHaveLength(2);
    expect(pool[0].title).toBe('Blue Bossa');
    expect(pool[1].title).toBe('Stella');
  });

  it('takes only the version a setlist item names', () => {
    const two = [
      { title: 'Wave', default_key: 'f', song_id: 'h1' },
      { title: 'Wave', default_key: 'f', song_id: 'drv:b' },
      song('Stella'),
    ] as SongSummary[];
    expect(spin([], [{ songTitle: 'Wave', songID: 'drv:b' }], two)).toEqual([two[1]]);
  });

  it('a stale saved id still finds its row, by title', () => {
    const only = [{ title: 'Wave', default_key: 'f', song_id: 'h9' }, song('Stella')] as SongSummary[];
    expect(spin([], [{ songTitle: 'Wave', songID: 'gone' }], only)).toEqual([only[0]]);
  });

  it('a stale saved id takes both versions of that title', () => {
    const two = [
      { title: 'Wave', default_key: 'f', song_id: 'h1' },
      { title: 'Wave', default_key: 'f', song_id: 'drv:b' },
      song('Stella'),
    ] as SongSummary[];
    expect(spin([], [{ songTitle: 'Wave', songID: 'gone' }], two)).toEqual([two[0], two[1]]);
  });

  it('returns full catalog as fallback', () => {
    const pool = spin([], null, catalog);
    expect(pool).toBe(catalog);
  });

  it('skips empty arrays', () => {
    const pool = spin([], [], catalog);
    expect(pool).toBe(catalog);
  });
});

// --- searchOpening (#940) ---

describe('searchOpening', () => {
  it('opens with the text it is given', () => {
    expect(searchOpening('spring')).toEqual({ open: true, initialQuery: 'spring' });
  });

  it('opens empty when given nothing', () => {
    expect(searchOpening()).toEqual({ open: true, initialQuery: '' });
    expect(searchOpening(undefined)).toEqual({ open: true, initialQuery: '' });
  });

  it('trims the text, so a filter of spaces opens the search empty', () => {
    expect(searchOpening('  spring ')).toEqual({ open: true, initialQuery: 'spring' });
    expect(searchOpening('   ')).toEqual({ open: true, initialQuery: '' });
  });

  it('never takes a click event for the text', () => {
    // An opener wired straight to onClick is called with the event.
    const clickEvent = { type: 'click', target: {} };
    expect(searchOpening(clickEvent)).toEqual({ open: true, initialQuery: '' });
  });

  it('closed holds no text, so nothing carries into the next opening', () => {
    expect(SEARCH_CLOSED).toEqual({ open: false, initialQuery: '' });
  });
});

describe('searchRowKeyText (chart import Phase 2)', () => {
  const pdf = (default_key: string, written_for?: SongSummary['written_for']) =>
    ({ title: 'Wave', default_key, written_for, format: 'pdf-upload', pdf_file_id: 'a', song_id: 'drv:a' }) as SongSummary;

  it('joins the key on the page and an uploaded PDF\'s label (ruled 2026-12-05)', () => {
    // Stored concert F, written for B\u266d: the page says G.
    expect(searchRowKeyText(pdf('f', 'Bb'))).toBe('G \u00b7 B\u266d part');
    expect(searchRowKeyText(pdf('gm', 'Eb'))).toBe('Em \u00b7 E\u266d part');
  });
  it('is the label alone when the PDF has no key', () => {
    expect(searchRowKeyText(pdf('', 'bass'))).toBe('Bass clef');
  });
  it('is null when there is neither a key nor a label', () => {
    expect(searchRowKeyText(pdf(''))).toBeNull();
  });
  it('is the key alone for a PDF written for concert', () => {
    expect(searchRowKeyText(pdf('f', 'C'))).toBe('F');
  });
  it('is the formatted key for a hosted row', () => {
    expect(searchRowKeyText({ title: 'Wave', default_key: 'ef', format: 'standard' } as SongSummary)).toBe('E\u266d');
  });
  it('ignores written_for on a row that is not an uploaded PDF', () => {
    expect(searchRowKeyText({ title: 'Wave', default_key: 'ef', written_for: 'Bb', format: 'standard' } as SongSummary)).toBe('E\u266d');
  });
});
