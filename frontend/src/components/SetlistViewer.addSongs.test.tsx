// @vitest-environment happy-dom
//
// #709: the setlist's own page offers "Add songs" to its owner. It opens the
// search the setlist already has (App's SearchOverlay in setlist context,
// where a tap adds the song through the stage 1 row writer). The viewer's
// button owns the accessible name "Add to Setlist", and both are in the DOM
// when a chart is open over the setlist page, so this one never takes it.
// Harness follows SetlistViewer.uploadedPdfGuard.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';

const liveSetlist = vi.hoisted(() => ({ value: null as unknown }));
const addItem = vi.hoisted(() => vi.fn());

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: liveSetlist.value, loading: false }),
  useSetlists: () => ({
    addItem,
    removeItem: vi.fn(),
    reorderItems: vi.fn(),
    updateItem: vi.fn(),
    updateItemNotes: vi.fn(),
  }),
}));

vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'nico' } }) }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null, claim: vi.fn() }) }));
vi.mock('@/services/setlistFirestoreService', () => ({ copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

vi.mock('@/services/api', () => ({ getPersonalRenderParams: (() => { const held = {}; return () => held; })(),
  api: {
    getCachedKeys: vi.fn().mockResolvedValue({ default_key: 'c' }),
    generatePDF: vi.fn().mockResolvedValue({ url: 'https://test.local/chart.pdf', cached: false, generation_time_ms: 1 }),
  },
}));
vi.mock('@/services/pdfDownload', () => ({ downloadPdfBlob: vi.fn().mockResolvedValue(new Blob(['pdf'])) }));

vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn().mockResolvedValue(null),
  putCachedPdf: vi.fn().mockResolvedValue(true),
  listCachedPdfKeys: vi.fn().mockResolvedValue([]),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };
const song: SongSummary = { title: 'All of Me', song_id: 'id-aom', default_key: 'c', format: 'standard', available_params: [] };

const setlist: Setlist = {
  id: 'sl-1',
  name: 'Friday Gig',
  ownerId: 'nico',
  shares: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  items: [{
    id: 'item-1', songTitle: song.title, songID: song.song_id, position: 0, notes: null,
    rendition: { title: song.title, concertKey: 'c', octaveOffset: 0 },
  }],
};

function renderViewer(live: Setlist, opts: { search?: boolean; spin?: boolean } = {}) {
  liveSetlist.value = live;
  const onOpenCatalogSearch = vi.fn();
  render(
    <SetlistViewer
      setlist={live}
      instrument={piano}
      catalog={[song]}
      providers={undefined}
      onOpenPdfUrl={vi.fn()}
      onOpenBarstock={vi.fn()}
      onSetlistNav={vi.fn()}
      onBack={vi.fn()}
      songViewerOpen={false}
      onSpin={opts.spin ? vi.fn() : undefined}
      onOpenCatalogSearch={opts.search === false ? undefined : onOpenCatalogSearch}
    />
  );
  return { onOpenCatalogSearch };
}

const addSongs = () => screen.queryAllByRole('button', { name: 'Add songs' });

beforeEach(() => {
  if (!URL.createObjectURL) {
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => {};
  }
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Add songs on the setlist page (#709)', () => {
  it('the owner gets an Add songs button that opens the setlist\'s search', () => {
    const { onOpenCatalogSearch } = renderViewer(setlist);
    expect(addSongs()).toHaveLength(1);
    fireEvent.click(addSongs()[0]);
    expect(onOpenCatalogSearch).toHaveBeenCalledTimes(1);
  });

  // #940: the callback's first argument is the text to open the search with.
  // Add songs opens it empty, so nothing may ride along, least of all the
  // click event.
  it('Add songs opens the search with no text', () => {
    const { onOpenCatalogSearch } = renderViewer(setlist);
    fireEvent.click(addSongs()[0]);
    expect(onOpenCatalogSearch.mock.calls).toEqual([[]]);
  });

  // The title row is already full for an owner: on prod (2026-10-10, 672px
  // page) its six buttons left "My Compositions" 155 of the 200px it needs.
  it('sits beside Spin, not in the title row', () => {
    renderViewer(setlist, { spin: true });
    const [button] = addSongs();
    const titleRow = screen.getByRole('heading', { level: 1 }).parentElement!.parentElement!;
    expect(titleRow.contains(button)).toBe(false);
    expect(button.parentElement!.contains(screen.getByRole('button', { name: 'Spin' }))).toBe(true);
  });

  it('a reader does not get it', () => {
    renderViewer({ ...setlist, ownerId: 'someone-else' });
    expect(addSongs()).toHaveLength(0);
  });

  it('a book-bound setlist does not offer it: its songs are the book\'s', () => {
    renderViewer({ ...setlist, sourceBook: 'standards' });
    expect(addSongs()).toHaveLength(0);
  });

  it('it is hidden when nothing here opens the search', () => {
    renderViewer(setlist, { search: false });
    expect(addSongs()).toHaveLength(0);
  });

  it('never takes the viewer\'s accessible name, Add to Setlist, in any casing', () => {
    renderViewer(setlist);
    expect(screen.queryAllByRole('button', { name: /add to setlist/i })).toHaveLength(0);
    renderViewer({ ...setlist, items: [] });
    expect(screen.queryAllByRole('button', { name: /add to setlist/i })).toHaveLength(0);
  });
});

describe('an empty setlist (#709)', () => {
  const empty: Setlist = { ...setlist, items: [] };

  // One button, one name: the one beside Spin sits right above the empty
  // message, so the empty state does not repeat it (and the old hint that
  // sent the owner to the browse view is gone).
  it('offers its owner the one Add songs button, and no "browse view" hint', () => {
    const { onOpenCatalogSearch } = renderViewer(empty);
    expect(screen.getByText('This setlist is empty')).toBeTruthy();
    expect(screen.queryByText('Add songs from the browse view')).toBeNull();
    const buttons = addSongs();
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(onOpenCatalogSearch).toHaveBeenCalledTimes(1);
  });

  it('offers a reader nothing to add with', () => {
    renderViewer({ ...empty, ownerId: 'someone-else' });
    expect(screen.getByText('This setlist is empty')).toBeTruthy();
    expect(addSongs()).toHaveLength(0);
    expect(screen.queryByText('Add songs from the browse view')).toBeNull();
  });

  it('offers the owner of a book-bound setlist nothing to add with', () => {
    renderViewer({ ...empty, sourceBook: 'standards' });
    expect(addSongs()).toHaveLength(0);
    expect(screen.queryByText('Add songs from the browse view')).toBeNull();
  });
});

// #884: the filter bar's catalog results add in place, through the same row
// writer the app-level search uses (rowPointerForEntry + performSetlistSearchAdd):
// a pointer and nothing else, so the item takes the default rendition.
describe('Add from the filter bar\'s catalog results (#884)', () => {
  const TITLES = [
    'Autumn Leaves', 'Blue Bossa', 'Body and Soul', 'Cherokee', 'Green Dolphin Street', 'Just Friends',
    'My Funny Valentine', 'Stella by Starlight', 'Take Five', 'Solar', 'Nardis',
  ];
  const blueMonk: SongSummary = { title: 'Blue Monk', song_id: 'id-bm', composer: 'Thelonious Monk', default_key: 'bf', format: 'standard', available_params: [] };
  const big: Setlist = {
    ...setlist,
    items: TITLES.map((title, i) => ({
      id: `item-${i}`, songTitle: title, position: i, notes: null,
      rendition: { title, concertKey: 'c', octaveOffset: 0 },
    })),
  };
  const catalog: SongSummary[] = [
    ...TITLES.map((title): SongSummary => ({ title, default_key: 'c', format: 'standard', available_params: [] })),
    blueMonk,
  ];

  const roundMidnight: SongSummary = { title: "'Round Midnight", song_id: 'id-rm', composer: 'Thelonious Monk', default_key: 'ef', format: 'standard', available_params: [] };
  const wider: SongSummary[] = [...catalog, roundMidnight];

  function renderBig() {
    liveSetlist.value = big;
    render(
      <SetlistViewer
        setlist={big}
        instrument={piano}
        catalog={wider}
        onOpenPdfUrl={vi.fn()}
        onOpenBarstock={vi.fn()}
        onSetlistNav={vi.fn()}
        onBack={vi.fn()}
        songViewerOpen={false}
        onOpenCatalogSearch={vi.fn()}
      />
    );
    return screen.getByPlaceholderText('Filter this setlist…') as HTMLInputElement;
  }

  // The setlist filter matches titles only, so a composer-only find does not
  // show up in the filtered rows after its add: the toast is the only word.
  it('a composer-only match says it was added', async () => {
    addItem.mockImplementation(async () => {});
    fireEvent.change(renderBig(), { target: { value: 'thelonious' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search the catalog for “thelonious”' }));
    fireEvent.click(within(screen.getByTestId('setlist-catalog-results')).getByRole('button', { name: "Add 'Round Midnight" }));
    expect(await screen.findByText("Added 'Round Midnight")).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain("Added 'Round Midnight");
  });

  // Two adds in flight: the first song's Add must stay unusable while the
  // second starts, or a second tap appends it twice (appendItem does not dedupe).
  it('a song whose add is in flight cannot be added again while another add starts', async () => {
    const pending: Array<() => void> = [];
    addItem.mockImplementation(() => new Promise<void>((resolve) => { pending.push(resolve); }));
    fireEvent.change(renderBig(), { target: { value: 'monk' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search the catalog for “monk”' }));
    const results = screen.getByTestId('setlist-catalog-results');
    const addA = within(results).getByRole('button', { name: 'Add Blue Monk' }) as HTMLButtonElement;
    fireEvent.click(addA);
    fireEvent.click(within(results).getByRole('button', { name: "Add 'Round Midnight" }));
    expect((within(results).getByRole('button', { name: 'Add Blue Monk' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(results).getByRole('button', { name: 'Add Blue Monk' }));
    expect(addItem).toHaveBeenCalledTimes(2);

    pending[0]();
    await waitFor(() => expect(within(results).queryByText('Blue Monk')).toBeNull());
    expect((within(results).getByRole('button', { name: "Add 'Round Midnight" }) as HTMLButtonElement).disabled).toBe(true);
    pending[1]();
    await waitFor(() => expect(within(results).queryByText("'Round Midnight")).toBeNull());
  });

  it('Add appends the song with the default rendition and removes it from the results', async () => {
    liveSetlist.value = big;
    addItem.mockImplementation(async (_setlistId: string, input: { songTitle: string; songID?: string }) => {
      const live = liveSetlist.value as Setlist;
      liveSetlist.value = {
        ...live,
        items: [...live.items, {
          id: 'item-new', songTitle: input.songTitle, songID: input.songID, position: live.items.length, notes: null,
          rendition: { title: input.songTitle, concertKey: 'bf', octaveOffset: 0 },
        }],
      };
    });
    render(
      <SetlistViewer
        setlist={big}
        instrument={piano}
        catalog={catalog}
        onOpenPdfUrl={vi.fn()}
        onOpenBarstock={vi.fn()}
        onSetlistNav={vi.fn()}
        onBack={vi.fn()}
        songViewerOpen={false}
        onOpenCatalogSearch={vi.fn()}
      />
    );
    const input = screen.getByPlaceholderText('Filter this setlist…') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'blue' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search the catalog for “blue”' }));
    const results = screen.getByTestId('setlist-catalog-results');
    fireEvent.click(within(results).getByRole('button', { name: 'Add Blue Monk' }));

    await waitFor(() => expect(within(results).queryByText('Blue Monk')).toBeNull());
    expect(addItem).toHaveBeenCalledTimes(1);
    // The pointer only: no rendition, key or octave, so the item takes the default.
    expect(addItem).toHaveBeenCalledWith('sl-1', { songTitle: 'Blue Monk', songID: 'id-bm' });
    // The page stays, the filter stays, and the new item is one of its matches.
    expect(input.value).toBe('blue');
    expect(screen.getByTestId('setlist-filter-count').textContent).toBe('2 of 12');
    expect(screen.getAllByText('Blue Monk')).toHaveLength(1);
  });
});
