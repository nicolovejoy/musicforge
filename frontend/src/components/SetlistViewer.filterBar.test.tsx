// @vitest-environment happy-dom
//
// Task 4 — setlist inline filter bar. Component-level coverage for the bar
// itself (visibility threshold, narrowing, clear, empty state) and for the
// one thing that must NOT change under filtering: a tap on a filtered row
// still opens the song's ORIGINAL position in the book, not its position in
// the filtered list.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import type { Setlist, SetlistItem } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';

// --- Mocks: keep Firebase out of the module graph (CI has no .env) ---
// Same harness as SetlistViewer.navReemission.test.tsx.

const liveSetlist = vi.hoisted(() => ({ value: null as unknown }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: liveSetlist.value, loading: false }),
  useSetlists: () => ({
    addItem: vi.fn(),
    removeItem: vi.fn(),
    reorderItems: vi.fn(),
    updateItem: vi.fn(),
    updateItemNotes: vi.fn(),
  }),
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [] }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'nico' } }) }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null, claim: vi.fn() }) }));
vi.mock('@/services/setlistFirestoreService', () => ({
  copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn(),
}));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    profile: null,
    getPreferredKey: (_song: unknown, defaultKey: string) => defaultKey,
    printNoteNames: false,
    setPrintNoteNames: vi.fn(async () => {}),
    multiMeasureChords: false,
    setMultiMeasureChords: vi.fn(async () => {}),
  }),
}));

vi.mock('@/services/chartOptionsRegistry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/chartOptionsRegistry')>()),
  useChartOptionsRegistry: () => null,
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('@/services/api', () => ({ getPersonalRenderParams: (() => { const held = {}; return () => held; })(),
  api: {
    generatePDF: vi.fn().mockResolvedValue({
      url: 'https://test.local/chart.pdf',
      cached: false,
      generation_time_ms: 1,
    }),
    getCachedKeys: vi.fn().mockResolvedValue({ default_key: 'c' }),
  },
  setPersonalRenderParams: vi.fn(),
}));

vi.mock('@/services/pdfDownload', () => ({
  downloadPdfBlob: vi.fn().mockResolvedValue(new Blob(['pdf'])),
}));

vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn().mockResolvedValue(null),
  putCachedPdf: vi.fn().mockResolvedValue(undefined),
  listCachedPdfKeys: vi.fn().mockResolvedValue([]),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';

// --- Fixtures ---

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

// 12 distinct titles (> SETLIST_FILTER_MIN_SONGS = 10), including one
// diacritic case so a component-level pass exercises the same fold the pure
// logic test already pins.
const TITLES = [
  'Autumn Leaves',
  'Blue Bossa',
  'Água de Beber',
  'Just One of Those Things',
  'Sunny Side of the Street',
  'Take Five',
  'Body and Soul',
  'My Funny Valentine',
  'All of Me',
  'Green Dolphin Street',
  'Cherokee',
  'Stella by Starlight',
];

function songFor(title: string): SongSummary {
  return { title, default_key: 'c', format: 'standard', available_params: [], has_lyrics: true };
}

function makeBigSetlist(): Setlist {
  return {
    id: 'sl-big',
    name: 'Standards Book',
    ownerId: 'nico',
    shares: [],
    groupId: 'band-1',
    createdAt: new Date(),
    updatedAt: new Date(),
    items: TITLES.map((title, i): SetlistItem => ({
      id: `item-${i}`,
      songTitle: title,
      position: i,
      notes: null,
      rendition: { title, concertKey: 'c', octaveOffset: 0 },
    })),
  };
}

function makeSmallSetlist(): Setlist {
  const titles = TITLES.slice(0, 3);
  return {
    id: 'sl-small',
    name: 'Small Setlist',
    ownerId: 'nico',
    shares: [],
    groupId: 'band-1',
    createdAt: new Date(),
    updatedAt: new Date(),
    items: titles.map((title, i): SetlistItem => ({
      id: `item-${i}`,
      songTitle: title,
      position: i,
      notes: null,
      rendition: { title, concertKey: 'c', octaveOffset: 0 },
    })),
  };
}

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

function renderViewer(opts: { onOpenCatalogSearch?: (query?: string) => void; onSpin?: () => void; catalog?: SongSummary[] } = {}) {
  const onSetlistNav = vi.fn();
  const onOpenPdfUrl = vi.fn();
  render(
    <SetlistViewer
      setlist={liveSetlist.value as Setlist}
      instrument={piano}
      catalog={opts.catalog ?? TITLES.map(songFor)}
      onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()}
      onSetlistNav={onSetlistNav}
      onBack={vi.fn()}
      songViewerOpen={false}
      onOpenCatalogSearch={opts.onOpenCatalogSearch}
      onSpin={opts.onSpin}
    />
  );
  return { onSetlistNav, onOpenPdfUrl };
}

function getFilterInput(): HTMLInputElement {
  return screen.getByPlaceholderText('Filter this setlist…') as HTMLInputElement;
}

describe('SetlistViewer filter bar — visibility threshold', () => {
  it('is hidden when the setlist has 10 or fewer songs', () => {
    liveSetlist.value = makeSmallSetlist();
    renderViewer();
    expect(screen.queryByPlaceholderText('Filter this setlist…')).toBeNull();
  });

  it('is shown when the setlist has more than 10 songs', () => {
    liveSetlist.value = makeBigSetlist();
    renderViewer();
    expect(screen.getByPlaceholderText('Filter this setlist…')).toBeTruthy();
  });
});

describe('SetlistViewer filter bar — narrowing', () => {
  beforeEach(() => {
    liveSetlist.value = makeBigSetlist();
  });

  it('typing narrows the visible rows and updates the match count', () => {
    renderViewer();
    expect(screen.getByTestId('setlist-filter-count').textContent).toBe('12 songs');

    fireEvent.change(getFilterInput(), { target: { value: 'blue' } });

    expect(screen.getByText('Blue Bossa')).toBeTruthy();
    expect(screen.queryByText('Autumn Leaves')).toBeNull();
    expect(screen.queryByText('Take Five')).toBeNull();
    // "N of M" — the count region carries both numbers.
    expect(screen.getByTestId('setlist-filter-count').textContent).toBe('1 of 12');
  });

  it('is diacritic-fold-insensitive at the component level ("agua" matches "Água de Beber")', () => {
    renderViewer();
    fireEvent.change(getFilterInput(), { target: { value: 'agua' } });
    expect(screen.getByText('Água de Beber')).toBeTruthy();
    expect(screen.queryByText('Autumn Leaves')).toBeNull();
  });

  it('clear (X) restores every row and the full-count label', () => {
    renderViewer();
    fireEvent.change(getFilterInput(), { target: { value: 'blue' } });
    expect(screen.queryByText('Autumn Leaves')).toBeNull();

    fireEvent.click(screen.getByLabelText('Clear filter'));

    expect(getFilterInput().value).toBe('');
    expect(screen.getByText('Autumn Leaves')).toBeTruthy();
    expect(screen.getByText('Blue Bossa')).toBeTruthy();
    expect(screen.getByTestId('setlist-filter-count').textContent).toBe('12 songs');
  });

  it('Escape in the input clears the query without navigating away', () => {
    const onBack = vi.fn();
    render(
      <SetlistViewer
        setlist={liveSetlist.value as Setlist}
        instrument={piano}
        catalog={TITLES.map(songFor)}
        onOpenPdfUrl={vi.fn()}
        onOpenBarstock={vi.fn()}
        onSetlistNav={vi.fn()}
        onBack={onBack}
        songViewerOpen={false}
      />
    );
    fireEvent.change(getFilterInput(), { target: { value: 'blue' } });
    fireEvent.keyDown(getFilterInput(), { key: 'Escape' });

    expect(getFilterInput().value).toBe('');
    expect(onBack).not.toHaveBeenCalled();
  });
});

describe('SetlistViewer filter bar — empty state', () => {
  beforeEach(() => {
    liveSetlist.value = makeBigSetlist();
  });

  it('renders "No matches" with the setlist name when nothing matches', () => {
    renderViewer();
    fireEvent.change(getFilterInput(), { target: { value: 'xyz-does-not-exist' } });
    expect(screen.getByText('No matches in Standards Book')).toBeTruthy();
  });

  it('shows the catalog-search action when onOpenCatalogSearch is provided, and calls it on click', () => {
    const onOpenCatalogSearch = vi.fn();
    renderViewer({ onOpenCatalogSearch });
    fireEvent.change(getFilterInput(), { target: { value: 'xyz-does-not-exist' } });

    const action = screen.getByText('Search the whole catalog');
    fireEvent.click(action);
    expect(onOpenCatalogSearch).toHaveBeenCalledTimes(1);
  });

  // #940: the typed text travels with the press, trimmed, so the catalog
  // search opens with it instead of an empty box.
  it('hands the typed text, trimmed, to the catalog search', () => {
    const onOpenCatalogSearch = vi.fn();
    renderViewer({ onOpenCatalogSearch });
    fireEvent.change(getFilterInput(), { target: { value: '  spring ' } });

    fireEvent.click(screen.getByText('Search the whole catalog'));
    expect(onOpenCatalogSearch.mock.calls).toEqual([['spring']]);
  });

  it('hides the catalog-search action when onOpenCatalogSearch is absent', () => {
    renderViewer();
    fireEvent.change(getFilterInput(), { target: { value: 'xyz-does-not-exist' } });
    expect(screen.queryByText('Search the whole catalog')).toBeNull();
  });

  it('hides the catalog-search action from a reader', () => {
    liveSetlist.value = { ...makeBigSetlist(), ownerId: 'someone-else' };
    renderViewer({ onOpenCatalogSearch: vi.fn() });
    fireEvent.change(getFilterInput(), { target: { value: 'xyz-does-not-exist' } });
    expect(screen.queryByText('Search the whole catalog')).toBeNull();
  });
});

// #884: the filter widens to the catalog without leaving the page.
describe('SetlistViewer filter bar — catalog results (#884)', () => {
  // Two "blue" songs the setlist lacks, one it holds (Blue Bossa), and one
  // catalog song that matches nothing typed below.
  const WIDER_CATALOG: SongSummary[] = [
    ...TITLES.map(songFor),
    { ...songFor('Blue Monk'), composer: 'Thelonious Monk' },
    songFor('Blue in Green'),
    songFor('Autumn in New York'),
  ];
  const catalogRow = (query: string) => screen.queryByRole('button', { name: `Search the catalog for “${query}”` });
  const results = () => screen.queryByTestId('setlist-catalog-results');

  beforeEach(() => {
    liveSetlist.value = makeBigSetlist();
  });

  it('the catalog row appears with a query and expands to matches not already in the setlist', () => {
    renderViewer({ catalog: WIDER_CATALOG });
    expect(catalogRow('')).toBeNull();

    fireEvent.change(getFilterInput(), { target: { value: 'blue' } });
    const row = catalogRow('blue');
    expect(row).toBeTruthy();
    expect(row!.getAttribute('aria-expanded')).toBe('false');
    expect(results()).toBeNull();

    fireEvent.click(row!);
    expect(row!.getAttribute('aria-expanded')).toBe('true');
    const list = results()!;
    expect(within(list).getByText('Blue Monk')).toBeTruthy();
    expect(within(list).getByText('Thelonious Monk')).toBeTruthy();
    expect(within(list).getByText('Blue in Green')).toBeTruthy();
    // Already in the setlist: it shows once, as the setlist's own row.
    expect(within(list).queryByText('Blue Bossa')).toBeNull();
    expect(screen.getAllByText('Blue Bossa')).toHaveLength(1);
    expect(within(list).queryByText('Autumn in New York')).toBeNull();
    expect(within(list).getAllByRole('button', { name: /^Add / })).toHaveLength(2);
  });

  it('stands under the empty state when nothing in the setlist matches', () => {
    renderViewer({ catalog: WIDER_CATALOG, onOpenCatalogSearch: vi.fn() });
    fireEvent.change(getFilterInput(), { target: { value: 'monk' } });
    expect(screen.getByText('No matches in Standards Book')).toBeTruthy();
    expect(screen.getByText('Search the whole catalog')).toBeTruthy();
    fireEvent.click(catalogRow('monk')!);
    expect(within(results()!).getByText('Blue Monk')).toBeTruthy();
  });

  it('a non-owner sees no Add', () => {
    liveSetlist.value = { ...makeBigSetlist(), ownerId: 'someone-else' };
    renderViewer({ catalog: WIDER_CATALOG });
    fireEvent.change(getFilterInput(), { target: { value: 'blue' } });
    fireEvent.click(catalogRow('blue')!);
    const list = results()!;
    expect(within(list).getByText('Blue Monk')).toBeTruthy();
    expect(within(list).queryAllByRole('button')).toHaveLength(0);
  });

  it('the owner of a book-bound setlist sees no Add', () => {
    liveSetlist.value = { ...makeBigSetlist(), sourceBook: 'standards' };
    renderViewer({ catalog: WIDER_CATALOG });
    fireEvent.change(getFilterInput(), { target: { value: 'blue' } });
    fireEvent.click(catalogRow('blue')!);
    const list = results()!;
    expect(within(list).getByText('Blue Monk')).toBeTruthy();
    expect(within(list).queryAllByRole('button')).toHaveLength(0);
  });

  it('clearing the filter collapses the catalog results', () => {
    renderViewer({ catalog: WIDER_CATALOG });
    fireEvent.change(getFilterInput(), { target: { value: 'blue' } });
    fireEvent.click(catalogRow('blue')!);
    expect(results()).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Clear filter'));
    expect(results()).toBeNull();
    expect(screen.queryByRole('button', { name: /^Search the catalog for/ })).toBeNull();

    // A new query starts collapsed again.
    fireEvent.change(getFilterInput(), { target: { value: 'blue' } });
    expect(catalogRow('blue')!.getAttribute('aria-expanded')).toBe('false');
    expect(results()).toBeNull();
  });
});

describe('SetlistViewer filter bar — tap opens the original index', () => {
  beforeEach(() => {
    liveSetlist.value = makeBigSetlist();
  });

  it('opens the correct original item when tapping a row narrowed by the filter', async () => {
    const { onSetlistNav, onOpenPdfUrl } = renderViewer();

    // "Cherokee" sits at original index 10 — filter down to it and tap.
    fireEvent.change(getFilterInput(), { target: { value: 'cherokee' } });
    fireEvent.click(screen.getByText('Cherokee'));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());

    const navCalls = onSetlistNav.mock.calls.filter(([nav]) => nav !== null);
    expect(navCalls[0][0]).toMatchObject({ setlistId: 'sl-big', itemId: 'item-10' });
    const metadata = onOpenPdfUrl.mock.calls[0][1];
    expect(metadata.songTitle).toBe('Cherokee');
  });
});

describe('SetlistViewer filter bar — setlist navigation clears a stale filter', () => {
  // /setlist/:id -> /setlist/:id re-renders the SAME component instance (no
  // unmount). A query typed on one setlist must not leak into the next, and
  // must never leave the small setlist's rows hidden with no bar to clear it.
  it('clears the query and shows every row after navigating from a big setlist to a small one', () => {
    liveSetlist.value = makeBigSetlist();
    const bigProps = {
      setlist: liveSetlist.value as Setlist,
      instrument: piano,
      catalog: TITLES.map(songFor),
      onOpenPdfUrl: vi.fn(),
      onOpenBarstock: vi.fn(),
      onSetlistNav: vi.fn(),
      onBack: vi.fn(),
      songViewerOpen: false,
    };
    const { rerender } = render(<SetlistViewer {...bigProps} />);

    fireEvent.change(getFilterInput(), { target: { value: 'blue' } });
    expect(screen.queryByText('Autumn Leaves')).toBeNull();

    liveSetlist.value = makeSmallSetlist();
    rerender(<SetlistViewer {...bigProps} setlist={liveSetlist.value as Setlist} />);

    // Small setlist is at/under the filter-bar threshold — bar gone, and
    // every one of its rows must render (none silently hidden behind the
    // stale query).
    expect(screen.queryByPlaceholderText('Filter this setlist…')).toBeNull();
    TITLES.slice(0, 3).forEach((title) => {
      expect(screen.getByText(title)).toBeTruthy();
    });
  });
});

describe('SetlistViewer filter bar — drag disabled while filtering', () => {
  it('hides the drag handle grip once a query is active', () => {
    liveSetlist.value = makeBigSetlist();
    render(
      <SetlistViewer
        setlist={liveSetlist.value as Setlist}
        instrument={piano}
        catalog={TITLES.map(songFor)}
        onOpenPdfUrl={vi.fn()}
        onOpenBarstock={vi.fn()}
        onSetlistNav={vi.fn()}
        onBack={vi.fn()}
        songViewerOpen={false}
      />
    );
    expect(screen.getAllByLabelText('Drag to reorder').length).toBeGreaterThan(0);

    fireEvent.change(getFilterInput(), { target: { value: 'blue' } });

    expect(screen.queryAllByLabelText('Drag to reorder').length).toBe(0);
  });
});

describe('SetlistViewer shared ownership surface', () => {
  it('shows Copy and hides owner edit and export affordances for a reader', () => {
    liveSetlist.value = {
      ...makeSmallSetlist(),
      ownerId: 'owner-2',
      shares: [{ kind: 'group', id: 'group-1' }],
    };

    renderViewer();

    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
    expect(screen.getByText(/Shared by another MusicForge user/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove from setlist' })).toBeNull();
    expect(screen.queryByLabelText('Drag to reorder')).toBeNull();
  });
});

it('moves the ember selection outline between setlist sort segments', () => {
  liveSetlist.value = makeBigSetlist();
  renderViewer();
  const manual = screen.getByRole('button', { name: 'Manual' });
  const alpha = screen.getByRole('button', { name: 'A–Z' });
  fireEvent.click(manual);
  expect(manual.classList.contains('outline-accent-strong')).toBe(true);
  expect(alpha.classList.contains('outline-accent-strong')).toBe(false);
  fireEvent.click(alpha);
  expect(alpha.classList.contains('outline-accent-strong')).toBe(true);
  expect(manual.classList.contains('outline-accent-strong')).toBe(false);
});

describe('SetlistViewer filter bar — Spin (#754)', () => {
  it('renders Spin inside the sticky bar, not in the Add songs row, and calls onSpin', () => {
    liveSetlist.value = makeBigSetlist();
    const onSpin = vi.fn();
    renderViewer({ onSpin, onOpenCatalogSearch: vi.fn() });
    const spin = screen.getByRole('button', { name: 'Spin' });
    const bar = getFilterInput().closest('.sticky');
    expect(bar).toBeTruthy();
    expect(bar!.contains(spin)).toBe(true);
    const addSongs = screen.getByRole('button', { name: 'Add songs' });
    expect(addSongs.parentElement!.contains(spin)).toBe(false);
    expect(screen.getAllByRole('button', { name: 'Spin' })).toHaveLength(1);
    fireEvent.click(spin);
    expect(onSpin).toHaveBeenCalledTimes(1);
  });

  it('renders no Spin button when onSpin is absent', () => {
    liveSetlist.value = makeBigSetlist();
    renderViewer();
    expect(screen.queryByRole('button', { name: 'Spin' })).toBeNull();
  });

  it('a short setlist (no filter bar) keeps Spin in the header row', () => {
    liveSetlist.value = makeSmallSetlist();
    renderViewer({ onSpin: vi.fn() });
    expect(screen.queryByPlaceholderText('Filter this setlist…')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Spin' })).toHaveLength(1);
  });
});
