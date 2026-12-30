// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, fireEvent, within, act } from '@testing-library/react';
import { HomePage } from './HomePage';
import { WHATS_NEW_LINE_CLASS } from './homeFrameLogic';
import { HOME_CATALOG_OPEN_STORAGE_KEY, CATALOG_REVEAL_SETTLE_MS } from './homeCatalogFoldLogic';
import { INSTRUMENTS, type SongSummary } from '@/types/catalog';
import type { HistoryEntry } from '@/types/history';
import type { Setlist } from '@/types/setlist';
import type { GrooveSyncSession } from '@/services/grooveSyncService';

import homeCopy from '@/content/home.json';
import { markNewVersionReady, _resetNewVersionReadyForTests } from '@/services/newVersionStatus';

// HomePage imports CatalogSection, whose SongList and BrowseNewSetlist reach src/firebase.ts (no VITE_FIREBASE_* on CI).
vi.mock('@/firebase', () => ({ db: {}, auth: {} }));
// BrowseNewSetlist needs the router and the setlist context; these tests are about HomePage's wiring.
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ getPreferredKey: (_song: unknown, standard: string) => standard }) }));
vi.mock('./BrowseNewSetlist', () => ({ BrowseNewSetlist: () => null }));

// happy-dom's window is 1024 px wide and the pane is always wired now: pin the width each describe means.
beforeEach(() => screenIsWide(false));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  _resetNewVersionReadyForTests();
});

const CATALOG = [
  { title: 'All of Me', default_key: 'c' },
  { title: 'Autumn Leaves', default_key: 'g', composer: 'Joseph Kosma' },
  { title: 'Água de Beber', default_key: 'd' },
] as SongSummary[];

const HISTORY: HistoryEntry[] = [
  {
    id: 'h1',
    songTitle: 'All of Me',
    concertKey: 'c',
    instrumentId: 'piano',
    octaveOffset: 0,
    timestamp: Date.now() - 60_000,
    chartRendition: { concertKey: 'c', octaveOffset: 0 },
  } as HistoryEntry,
];

const SETLISTS = [
  {
    id: 's1',
    name: 'Friday Gig',
    ownerId: 'u1',
    createdAt: new Date(0),
    updatedAt: new Date(1000),
    items: [{ id: 'i1', songTitle: 'All of Me', position: 0, notes: null }],
  },
] as Setlist[];

function screenIsWide(matches: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) =>
    ({ matches, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
}
function pane(overrides: Partial<React.ComponentProps<typeof HomePage>['catalogPane']> = {}) {
  // 'loading' keeps SongList and BrowseNewSetlist (router and setlist contexts) out of the render.
  return { songs: [], searchQuery: '', shownQuery: overrides.searchQuery ?? '', onSearchChange: vi.fn(),
    onEnterPress: vi.fn(() => Promise.resolve(true)), publicDomainAvailable: false,
    publicDomainOnly: false, onPublicDomainOnlyChange: vi.fn(), sortMode: 'title' as const, onSortModeChange: vi.fn(),
    catalogState: 'loading' as const, onRetryCatalog: vi.fn(), catalogRetrying: false, availableLetters: [],
    instrument: INSTRUMENTS[0], onOpenSong: vi.fn(async () => true), ...overrides };
}

function homeProps(overrides: Partial<React.ComponentProps<typeof HomePage>> = {}) {
  return {
    catalog: CATALOG,
    history: HISTORY,
    setlists: SETLISTS,
    sessions: [] as GrooveSyncSession[],
    changes: null,
    onOpenHistoryEntry: vi.fn(),
    onOpenSetlist: vi.fn(),
    onJoinSession: vi.fn(),
    onSpin: vi.fn(),
    catalogPane: pane(),
    ...overrides,
  };
}

function renderHome(overrides: Partial<React.ComponentProps<typeof HomePage>> = {}) {
  const props = homeProps(overrides);
  render(<HomePage {...props} />);
  return props;
}

function searchField() {
  return screen.getByLabelText('Search the catalog');
}

describe('HomePage bands, as buttons', () => {
  const BANDS = [{ id: 'g1', name: 'Friday Band' }, { id: 'g2', name: 'Friday Trio' }];

  it('shows each band as its own button under the heading; each and the link open the Bands sheet', () => {
    const onOpenBands = vi.fn();
    renderHome({ bands: BANDS, onOpenBands });

    const heading = screen.getByRole('heading', { name: 'Bands' });
    const section = heading.closest('section')!;
    const sam = within(section).getByRole('button', { name: 'Friday Band' });
    const trio = within(section).getByRole('button', { name: 'Friday Trio' });
    fireEvent.click(sam);
    fireEvent.click(trio);
    expect(onOpenBands).toHaveBeenCalledTimes(2);
    fireEvent.click(within(section).getByRole('button', { name: 'Manage bands' }));
    expect(onOpenBands).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('button', { name: 'Start or join a band' })).toBeNull();
  });

  it("draws a band in the setlist cards' family: 2px border, surface, hover, 44 px tall, wrapping", () => {
    renderHome({ bands: BANDS, onOpenBands: vi.fn() });

    const sam = screen.getByRole('button', { name: 'Friday Band' });
    for (const cls of ['border-2', 'border-line', 'bg-surface', 'hover:bg-surface-hover', 'hover:border-accent-line', 'min-h-[44px]', 'max-w-full']) {
      expect(sam.className).toContain(cls);
    }
    expect(sam.parentElement!.className).toContain('flex-wrap');
  });

  it('with no bands, there are no cards, only the small Start or join a band link, and no pill in the footer', () => {
    const onOpenBands = vi.fn();
    renderHome({ bands: [], onOpenBands });

    const section = screen.getByRole('heading', { name: 'Bands' }).closest('section')!;
    const link = within(section).getByRole('button', { name: 'Start or join a band' });
    expect(within(section).getAllByRole('button')).toHaveLength(1);
    fireEvent.click(link);
    expect(onOpenBands).toHaveBeenCalledTimes(1);
    expect(link.className).not.toContain('rounded-full');
  });

  it('a fresh account reads the empty-state line before the Bands section', () => {
    renderHome({ history: [], setlists: [], bands: [], onOpenBands: vi.fn() });

    const empty = screen.getByText(homeCopy.empty);
    const heading = screen.getByRole('heading', { name: 'Bands' });
    expect(empty.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows nothing about bands when the way to the sheet is not wired', () => {
    renderHome({ bands: BANDS });

    expect(screen.queryByRole('heading', { name: 'Bands' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Friday Band' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start or join a band' })).toBeNull();
  });

  it('wide: setlists fill as many 12rem columns as fit', () => {
    screenIsWide(true);
    renderHome();
    const grid = screen.getByText('Friday Gig').closest('button')!.parentElement!;
    expect(grid.className).toContain('grid-cols-[repeat(auto-fill,minmax(12rem,1fr))]');
  });

  it("the what's-new line wraps to two lines under 1024 px and is a block that truncates from there up, so it cannot widen the launcher pane", () => {
    renderHome({ changes: { newSongs: [CATALOG[1]], updatedSongs: [] } });
    const line = screen.getByText(/1 chart added or updated/);
    expect(line.className).toBe(WHATS_NEW_LINE_CLASS);
    expect(line.classList.contains('lg:block')).toBe(true);
    expect(line.classList.contains('lg:truncate')).toBe(true);
    expect(line.classList.contains('max-lg:line-clamp-2')).toBe(true);
    // Unprefixed, either would hold the line to one row on a phone.
    expect(line.classList.contains('truncate')).toBe(false);
  });
});

describe('HomePage', () => {
  it('focuses the search field on mount', () => {
    renderHome();
    expect(document.activeElement).toBe(searchField());
  });

  it('shows recents and setlists before any query', () => {
    renderHome();
    expect(screen.getByText('All of Me')).toBeTruthy();
    expect(screen.getByText('Friday Gig')).toBeTruthy();
    expect(screen.getByText('1 song')).toBeTruthy();
  });

  it('Escape in the box empties the shared query', () => {
    const p = pane({ searchQuery: 'autumn' });
    renderHome({ catalogPane: p });
    fireEvent.keyDown(searchField(), { key: 'Escape' });
    expect(p.onSearchChange).toHaveBeenCalledWith('');
  });

  it('opens a recent through the history entry, not a fresh catalog open', () => {
    const props = renderHome();
    fireEvent.click(screen.getByText('All of Me').closest('button')!);
    expect(props.onOpenHistoryEntry).toHaveBeenCalledWith(HISTORY[0]);
  });

  it('opens a setlist', () => {
    const props = renderHome();
    fireEvent.click(screen.getByText('Friday Gig').closest('button')!);
    expect(props.onOpenSetlist).toHaveBeenCalledWith(SETLISTS[0]);
  });

  it('tags owned and shared setlists separately, while preserving Book', () => {
    const band = {
      ...SETLISTS[0],
      id: 's2',
      name: 'Camp Standards',
      groupId: 'g1',
      shares: [{ kind: 'group', id: 'g1' }],
    } as Setlist;
    const book = {
      ...SETLISTS[0],
      id: 's3',
      name: 'Alto Voice',
      sourceBook: { bookId: 'b1', revision: 1 },
    } as unknown as Setlist;
    renderHome({ setlists: [SETLISTS[0], band, book] });
    expect(screen.getByText('Mine')).toBeTruthy();
    expect(screen.getByText('Shared')).toBeTruthy();
    expect(screen.getByText('Book')).toBeTruthy();
    expect(screen.queryByText('Band')).toBeNull();
  });

  it('offers a live session row that stays visible while searching', () => {
    const session = {
      groupId: 'g1',
      leaderId: 'eric',
      leaderName: 'Eric',
      startedAt: new Date(0),
      lastActivityAt: new Date(0),
      currentSong: { title: 'Sunny', concertKey: 'am', source: 'barstock', octaveOffset: 0 },
      participants: {},
      songStartedAt: null,
    } as GrooveSyncSession;
    const props = renderHome({ sessions: [session], catalogPane: pane({ searchQuery: 'autumn' }) });
    expect(screen.getByText('Eric is leading Sunny')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Join session' }));
    expect(props.onJoinSession).toHaveBeenCalledWith(session);
  });

  it('draws no Join row for the session the account already follows; another leader’s row stays', () => {
    const live = (groupId: string, leaderId: string, leaderName: string) => ({
      groupId, leaderId, leaderName, docId: leaderId,
      startedAt: new Date(0), lastActivityAt: new Date(0),
      currentSong: null, participants: {}, songStartedAt: null,
    } as GrooveSyncSession);
    const followed = live('g1', 'eric', 'Eric');
    const other = live('g2', 'bob', 'Bob');
    const props = renderHome({
      sessions: [followed, other],
      // A later snapshot of the same session: another object, the same band and leader.
      followingSession: { ...followed },
      catalogPane: pane(),
    });
    expect(screen.queryByText('Eric is leading a session')).toBeNull();
    expect(screen.getByText('Bob is leading a session')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Join session' }));
    expect(props.onJoinSession).toHaveBeenCalledWith(other);
  });

  // #683: an uploaded PDF has no key to show; a transposable chart keeps its key.
  it('a live session on an uploaded PDF shows no key', () => {
    const live = (leaderId: string, leaderName: string, currentSong: GrooveSyncSession['currentSong']) => ({
      groupId: 'g1',
      leaderId,
      leaderName,
      startedAt: new Date(0),
      lastActivityAt: new Date(0),
      currentSong,
      participants: {},
      songStartedAt: null,
    }) as GrooveSyncSession;
    renderHome({
      sessions: [
        live('eric', 'Eric', { title: 'Scan', concertKey: 'c', source: 'pdf', octaveOffset: 0, userHeld: true }),
        live('sam', 'Sam', { title: 'Sunny', concertKey: 'am', source: 'barstock', octaveOffset: 0 }),
      ],
    });
    const meta = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
    expect(meta('Eric is leading Scan')).toBe(' — sheet music');
    expect(meta('Sam is leading Sunny')).toBe(' — chord chart, Am');
  });

  it('shows the what’s-new line and opens the modal', () => {
    const onShowWhatsNew = vi.fn();
    renderHome({
      changes: { newSongs: [CATALOG[1]], updatedSongs: [] },
      onShowWhatsNew,
    });
    const line = screen.getByText('1 chart added or updated — Autumn Leaves');
    fireEvent.click(line.closest('button')!);
    expect(onShowWhatsNew).toHaveBeenCalled();
  });

  it('sizes the catalog in the eyebrow and the Browse bar', () => {
    renderHome();
    expect(screen.getByText('3 songs in your catalog')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Browse all 3 songs A–Z' })).toBeTruthy();
  });

  it('section links appear only when wired, and route when clicked', () => {
    renderHome();
    expect(screen.queryByRole('button', { name: 'History' })).toBeNull();

    cleanup();
    const onOpenHistory = vi.fn();
    const onOpenSetlists = vi.fn();
    renderHome({ onOpenHistory, onOpenSetlists });
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    fireEvent.click(screen.getByRole('button', { name: 'All setlists' }));
    expect(onOpenHistory).toHaveBeenCalled();
    expect(onOpenSetlists).toHaveBeenCalled();
  });

  it('a fresh account with no recents leans on search alone', () => {
    renderHome({ history: [], setlists: [] });
    expect(screen.getByText(homeCopy.empty)).toBeTruthy();
  });

  it('the box says Search for a song', () => {
    renderHome();
    expect(searchField().getAttribute('placeholder')).toBe(homeCopy.search.placeholder);
    expect(homeCopy.search.placeholder).toBe('Search for a song');
  });
});

describe('Spin beside the box (#1019 Phase 5)', () => {
  for (const wide of [false, true]) {
    describe(wide ? '1024 px and up' : 'under 1024 px', () => {
      beforeEach(() => screenIsWide(wide));
      const spinButtons = () => screen.getAllByRole('button', { name: 'Spin' });

      it('one Spin, beside the box, outside the Catalog region; a tap leaves the box and spins', () => {
        const props = renderHome();
        expect(spinButtons()).toHaveLength(1);
        const spin = spinButtons()[0];
        expect(screen.getByRole('region', { name: 'Catalog' }).contains(spin)).toBe(false);
        expect(searchField().closest('[data-testid="home-search-row"]')!.contains(spin)).toBe(true);
        searchField().focus();
        fireEvent.click(spin);
        expect(props.onSpin).toHaveBeenCalledTimes(1);
        expect(document.activeElement).not.toBe(searchField());
      });

      it('stays while something is typed', () => {
        renderHome({ catalogPane: pane({ searchQuery: 'autumn' }) });
        expect(spinButtons()).toHaveLength(1);
      });

      it('has the tooltip and the name Spin', () => {
        renderHome();
        const spin = spinButtons()[0];
        expect(spin.getAttribute('title')).toBe(homeCopy.spin.title);
        expect(spin.getAttribute('aria-label')).toBe(homeCopy.spin.label);
      });
    });
  }
});

describe('recents (#1019 Phase 5)', () => {
  const TEN = Array.from({ length: 10 }, (_, i) =>
    ({ title: `song-${i}`, default_key: 'c', composer: `Composer ${i}` }) as SongSummary);
  // Newest first; song-3 was opened up an octave.
  const TEN_HISTORY = TEN.map((s, i) => ({
    id: `r${i}`, songTitle: s.title, concertKey: 'c', instrumentId: 'piano', octaveOffset: i === 3 ? 1 : 0,
    timestamp: Date.now() - (i + 1) * 60_000, chartRendition: { concertKey: 'c', octaveOffset: i === 3 ? 1 : 0 },
  }) as HistoryEntry);
  const render10 = () => renderHome({ catalog: TEN, history: TEN_HISTORY, setlists: [] });
  const recentsSection = () => screen.getByRole('region', { name: 'Pick up where you left off' });
  const cards = () => within(recentsSection()).getAllByRole('button');
  const grid = () => cards()[0].parentElement!;

  it('wide: eight cards, two across, title, composer and key, no tempo line', () => {
    screenIsWide(true);
    render10();
    expect(cards()).toHaveLength(8);
    expect(grid().className).toContain('grid-cols-2');
    const first = cards()[0].textContent!;
    expect(first).toContain('song-0');
    expect(first).toContain('Composer 0');
    expect(first).toContain('C');
    for (const card of cards()) expect(card.textContent).not.toMatch(/·|ago/);
  });

  it('narrow: nine cards, three across from 640 px, the sixth to ninth hidden on a phone', () => {
    render10();
    expect(cards()).toHaveLength(9);
    expect(grid().className).toContain('sm:grid-cols-3');
    cards().forEach((card, i) => {
      expect(card.className.includes('max-sm:hidden'), `card ${i}`).toBe(i >= 5);
    });
  });

  it('the octave mark stays beside the key', () => {
    screenIsWide(true);
    render10();
    expect(cards()[3].textContent).toContain('+1 oct');
    expect(cards()[2].textContent).not.toContain('oct');
  });

  it('nothing scrolls sideways: no snap rail', () => {
    render10();
    expect(grid().className).not.toContain('overflow-x-auto');
    expect(grid().className).not.toContain('snap-x');
  });
});

describe('HomePage, 1024 px and up (#1019)', () => {
  beforeEach(() => screenIsWide(true));

  it('wide: the hero and the catalog in the right column, the launcher on the left, the box one element in DOM order hero, launcher, catalog', () => {
    const rotate = rotatableScreen(true);
    renderHome({ catalogPane: pane() });
    const region = screen.getByRole('region', { name: 'Catalog' });
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(screen.getAllByRole('textbox')[0]).toBe(searchField());

    const frame = region.parentElement!;
    const order = () => Array.from(frame.children);
    const [hero, launcher, catalog] = order();
    expect(order()).toHaveLength(3);
    expect(hero).toBe(screen.getByTestId('home-hero'));
    expect(launcher).toBe(screen.getByTestId('home-launcher-pane'));
    expect(catalog).toBe(region);
    expect(hero.contains(searchField())).toBe(true);
    expect(region.contains(searchField())).toBe(false);

    const box = searchField();
    rotate(false);
    expect(order()).toEqual([hero, launcher, catalog]);
    expect(screen.getByRole('region', { name: 'Catalog' })).toBe(region);
    expect(searchField()).toBe(box);
  });

  it('the box shows and writes the shared query, and no type-ahead opens', () => {
    const p = pane({ searchQuery: 'lush' });
    renderHome({ catalogPane: p });
    expect((searchField() as HTMLInputElement).value).toBe('lush');
    fireEvent.change(searchField(), { target: { value: 'agua' } });
    expect(p.onSearchChange).toHaveBeenCalledWith('agua');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(searchField().getAttribute('role')).toBeNull();
  });

  it('Enter asks the pane to open its first row; Escape and the clear button empty the shared query', () => {
    const p = pane({ searchQuery: 'lush' });
    renderHome({ catalogPane: p });
    fireEvent.keyDown(searchField(), { key: 'Enter' });
    expect(p.onEnterPress).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(searchField(), { key: 'Escape' });
    expect(p.onSearchChange).toHaveBeenCalledWith('');
    fireEvent.click(screen.getByLabelText('Clear search'));
    expect(p.onSearchChange).toHaveBeenCalledTimes(2);
    expect(p.onSearchChange).toHaveBeenLastCalledWith('');
  });

  it('Enter that opens a row leaves the box, so the chart that opens over Home gets Escape', () => {
    const p = pane({ searchQuery: 'lush', songs: [{ title: 'Lush Life' } as SongSummary] });
    renderHome({ catalogPane: p });
    searchField().focus();
    expect(document.activeElement).toBe(searchField());
    fireEvent.keyDown(searchField(), { key: 'Enter' });
    expect(p.onEnterPress).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(searchField());
    // The left pane stays on screen beside the list: the query is kept.
    expect(p.onSearchChange).not.toHaveBeenCalled();
  });

  // The shown list follows a deferred query and can lag the typed text for a render. Enter's blur follows
  // what Enter itself opened, never the list drawn.
  it('Enter where the typed text matches nothing but the list still shows rows: no blur, nothing opens', () => {
    const p = pane({ searchQuery: 'zzzz', songs: CATALOG, catalogState: 'ready' as never, onEnterPress: vi.fn((): false => false) });
    renderHome({ catalogPane: p });
    searchField().focus();
    fireEvent.keyDown(searchField(), { key: 'Enter' });
    expect(p.onEnterPress).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(searchField());
  });

  it('Enter where the typed text matches but the list still shows nothing: it blurs, and opens', () => {
    const p = pane({ searchQuery: 'lush', songs: [], onEnterPress: vi.fn(() => Promise.resolve(true)) });
    renderHome({ catalogPane: p });
    searchField().focus();
    fireEvent.keyDown(searchField(), { key: 'Enter' });
    expect(p.onEnterPress).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(searchField());
  });

  it('a card in the pane leaves the box too, and still opens its song', () => {
    const p = pane({ songs: CATALOG, catalogState: 'ready' as never });
    renderHome({ catalogPane: p });
    searchField().focus();
    expect(document.activeElement).toBe(searchField());
    fireEvent.click(within(screen.getByRole('region', { name: 'Catalog' })).getByRole('heading', { name: 'Autumn Leaves' }));
    expect(p.onOpenSong).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(searchField());
    expect(p.onSearchChange).not.toHaveBeenCalled();
  });

  it('a recents card leaves the box too, and still opens its entry', () => {
    const p = pane();
    const props = renderHome({ catalogPane: p });
    searchField().focus();
    fireEvent.click(within(screen.getByTestId('home-below')).getByRole('button', { name: /All of Me/ }));
    expect(props.onOpenHistoryEntry).toHaveBeenCalledTimes(1);
    expect(props.onOpenHistoryEntry).toHaveBeenCalledWith(HISTORY[0]);
    expect(document.activeElement).not.toBe(searchField());
  });

  it('Join session leaves the box too: the follower view is a full-screen chart', () => {
    const session = {
      groupId: 'g1', leaderId: 'eric', leaderName: 'Eric', startedAt: new Date(0), lastActivityAt: new Date(0),
      currentSong: { title: 'Sunny', concertKey: 'am', source: 'barstock', octaveOffset: 0 }, participants: {}, songStartedAt: null,
    } as GrooveSyncSession;
    const props = renderHome({ catalogPane: pane(), sessions: [session] });
    searchField().focus();
    fireEvent.click(screen.getByRole('button', { name: 'Join session' }));
    expect(props.onJoinSession).toHaveBeenCalledTimes(1);
    expect(props.onJoinSession).toHaveBeenCalledWith(session);
    expect(document.activeElement).not.toBe(searchField());
  });

  it('the caret comes back to the box when the chart over Home closes', () => {
    const p = pane({ searchQuery: 'lush', songs: [{ title: 'Lush Life' } as SongSummary] });
    const props = {
      catalog: CATALOG, history: HISTORY, setlists: SETLISTS, sessions: [] as GrooveSyncSession[], changes: null,
      onOpenHistoryEntry: vi.fn(), onOpenSetlist: vi.fn(), onJoinSession: vi.fn(), onSpin: vi.fn(), catalogPane: p,
    };
    const { rerender } = render(<HomePage {...props} chartOpen={false} />);
    fireEvent.keyDown(searchField(), { key: 'Enter' });
    expect(document.activeElement).not.toBe(searchField());
    rerender(<HomePage {...props} chartOpen />);
    expect(document.activeElement).not.toBe(searchField());
    rerender(<HomePage {...props} chartOpen={false} />);
    expect(document.activeElement).toBe(searchField());
  });

  it('Enter with nothing typed opens nothing', () => {
    const p = pane();
    renderHome({ catalogPane: p });
    fireEvent.keyDown(searchField(), { key: 'Enter' });
    expect(p.onEnterPress).not.toHaveBeenCalled();
  });

  it('the left pane stays while a query is typed', () => {
    renderHome({ catalogPane: pane({ searchQuery: 'lush' }) });
    expect(screen.getByTestId('home-launcher-sections').hidden).toBe(false);
    expect(screen.getByText('Pick up where you left off')).toBeTruthy();
  });

  it('the catalog lives in the pane, with no Browse bar and no Spin in it', () => {
    renderHome({ catalogPane: pane() });
    expect(screen.queryByRole('button', { name: /Browse all/ })).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Catalog' })).queryByRole('button', { name: 'Spin' })).toBeNull();
  });

  it('a row in the pane opens through the pane\'s onOpenSong', () => {
    const p = pane({ songs: CATALOG, catalogState: 'ready' as never });
    renderHome({ catalogPane: p });
    const region = screen.getByRole('region', { name: 'Catalog' });
    fireEvent.click(within(region).getByRole('heading', { name: 'Autumn Leaves' }));
    expect(p.onOpenSong).toHaveBeenCalledTimes(1);
    expect((vi.mocked(p.onOpenSong).mock.calls[0] as unknown[])[0]).toBe(CATALOG[1]);
  });
});

describe('HomePage, under 1024 px: the Browse section (#1019)', () => {
  beforeEach(() => screenIsWide(false));

  const ready = (o: Partial<React.ComponentProps<typeof HomePage>['catalogPane']> = {}) =>
    pane({ catalogState: 'ready' as never, songs: CATALOG, ...o });
  const bar = () => screen.getByRole('button', { name: 'Browse all 3 songs A–Z' });
  const rows = () => document.querySelectorAll('[data-song-index]');
  const region = () => screen.getByRole('region', { name: 'Catalog' });

  it('a fresh device lands folded: the bar alone, no rows, no Spin in the section, one search box', () => {
    renderHome({ catalogPane: ready() });
    expect(bar().getAttribute('aria-expanded')).toBe('false');
    expect(within(region()).queryByRole('button', { name: 'Spin' })).toBeNull();
    expect(region().querySelector('[data-catalog-layout]')).toBeNull();
    expect(rows()).toHaveLength(0);
    expect(screen.queryByRole('group', { name: 'Sort' })).toBeNull();
    expect(screen.getAllByRole('textbox')).toEqual([searchField()]);
  });

  it('with no catalog the bar says so', () => {
    renderHome({ catalog: [], catalogPane: pane({ catalogState: 'loading' as never }) });
    expect(screen.getByRole('button', { name: 'Browse the catalog A–Z' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('unfolding shows the controls and the list, keeps focus on the bar, and is remembered on this device', () => {
    renderHome({ catalogPane: ready() });
    bar().focus();
    fireEvent.click(bar());
    expect(bar().getAttribute('aria-expanded')).toBe('true');
    expect(rows()).toHaveLength(3);
    expect(screen.getByRole('group', { name: 'Sort' })).toBeTruthy();
    expect(document.activeElement).toBe(bar());
    expect(localStorage.getItem(HOME_CATALOG_OPEN_STORAGE_KEY)).toBe('open');

    cleanup();
    renderHome({ catalogPane: ready() });
    expect(bar().getAttribute('aria-expanded')).toBe('true');
  });

  it('the bar folds it again, and that is remembered too', () => {
    localStorage.setItem(HOME_CATALOG_OPEN_STORAGE_KEY, 'open');
    renderHome({ catalogPane: ready() });
    expect(bar().getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(bar());
    expect(bar().getAttribute('aria-expanded')).toBe('false');
    expect(rows()).toHaveLength(0);
    expect(localStorage.getItem(HOME_CATALOG_OPEN_STORAGE_KEY)).toBe('folded');
  });

  it('typing hides recents, setlists and bands, shows the list under the box, and does not unfold', () => {
    renderHome({
      bands: [{ id: 'g1', name: 'Friday Band' }],
      onOpenBands: vi.fn(),
      catalogPane: ready({ searchQuery: 'autumn', songs: [CATALOG[1]] }),
    });
    expect((screen.getByTestId('home-launcher-sections') as HTMLElement).hidden).toBe(true);
    expect(screen.queryByRole('button', { name: /Browse all/ })).toBeNull();
    expect(rows()).toHaveLength(1);
    expect((searchField() as HTMLInputElement).value).toBe('autumn');
    expect(localStorage.getItem(HOME_CATALOG_OPEN_STORAGE_KEY)).toBeNull();
  });

  it('typing draws only the list under the box: no Show, Sort, rail or pinned block ahead of the first row', () => {
    renderHome({
      catalogPane: ready({
        searchQuery: 'autumn', songs: [CATALOG[1]], publicDomainAvailable: true, availableLetters: ['A'],
      }),
    });
    expect(rows()).toHaveLength(1);
    expect(within(region()).queryByRole('button', { name: 'Spin' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Sort' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Filter songs' })).toBeNull();
    expect(screen.queryByTestId('catalog-pinned-controls')).toBeNull();
    expect(screen.queryByTestId('alphabet-rail')).toBeNull();
    // Rows follow the box, and the section holds nothing but them.
    expect(searchField().compareDocumentPosition(rows()[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(region().querySelectorAll('button')).toHaveLength(1);
  });

  it('a chart opened by Enter from the typed list clears the query; Enter that opens nothing, or whose open fails, keeps it', async () => {
    const opened = ready({ searchQuery: 'autumn', onEnterPress: vi.fn(() => Promise.resolve(true)) });
    renderHome({ catalogPane: opened });
    fireEvent.keyDown(searchField(), { key: 'Enter' });
    await act(async () => {});
    expect(opened.onSearchChange).toHaveBeenCalledTimes(1);
    expect(opened.onSearchChange).toHaveBeenCalledWith('');

    cleanup();
    const failed = ready({ searchQuery: 'autumn', onEnterPress: vi.fn(() => Promise.resolve(false)) });
    renderHome({ catalogPane: failed });
    fireEvent.keyDown(searchField(), { key: 'Enter' });
    await act(async () => {});
    expect(failed.onEnterPress).toHaveBeenCalledTimes(1);
    expect(failed.onSearchChange).not.toHaveBeenCalled();

    cleanup();
    const nothing = ready({ searchQuery: 'autumn', onEnterPress: vi.fn((): false => false) });
    renderHome({ catalogPane: nothing });
    fireEvent.keyDown(searchField(), { key: 'Enter' });
    expect(nothing.onSearchChange).not.toHaveBeenCalled();
  });

  describe('a row tap clears the typed query only when the open says a chart opened', () => {
    const tapAutumn = () => fireEvent.click(within(region()).getByRole('heading', { name: 'Autumn Leaves' }));
    const typed = (onOpenSong: (...a: never[]) => Promise<boolean>) =>
      ready({ searchQuery: 'autumn', songs: [CATALOG[1]], onOpenSong: onOpenSong as never });

    it('resolves true: cleared once', async () => {
      const p = typed(vi.fn(async () => true));
      renderHome({ catalogPane: p });
      tapAutumn();
      expect(p.onSearchChange).not.toHaveBeenCalled();
      await act(async () => {});
      expect(p.onSearchChange).toHaveBeenCalledTimes(1);
      expect(p.onSearchChange).toHaveBeenCalledWith('');
    });

    it('resolves false (refused, failed): the typed list stays, even if a chart opens later', async () => {
      const p = typed(vi.fn(async () => false));
      const props = homeProps({ catalogPane: p });
      const { rerender } = render(<HomePage {...props} />);
      tapAutumn();
      await act(async () => {});
      rerender(<HomePage {...props} chartOpen />);
      await act(async () => {});
      expect(p.onSearchChange).not.toHaveBeenCalled();
    });

    it('a second tap swallowed by the re-entry guard (false) does not cancel the first tap\'s clear', async () => {
      let finishFirst!: (opened: boolean) => void;
      const onOpenSong = vi.fn()
        .mockImplementationOnce(() => new Promise<boolean>((resolve) => { finishFirst = resolve; }))
        .mockImplementationOnce(async () => false);
      const p = typed(onOpenSong as never);
      renderHome({ catalogPane: p });
      tapAutumn();
      tapAutumn();
      await act(async () => {});
      expect(p.onSearchChange).not.toHaveBeenCalled();
      await act(async () => { finishFirst(true); });
      expect(p.onSearchChange).toHaveBeenCalledTimes(1);
      expect(p.onSearchChange).toHaveBeenCalledWith('');
    });

    it('at 1024 px and up it never clears', async () => {
      screenIsWide(true);
      const p = typed(vi.fn(async () => true));
      renderHome({ catalogPane: p });
      tapAutumn();
      await act(async () => {});
      expect(p.onSearchChange).not.toHaveBeenCalled();
    });
  });

  it('Spin and a recents card do not touch the query', () => {
    localStorage.setItem(HOME_CATALOG_OPEN_STORAGE_KEY, 'open');
    const p = ready();
    const props = renderHome({ catalogPane: p });
    fireEvent.click(screen.getByRole('button', { name: 'Spin' }));
    fireEvent.click(within(screen.getByTestId('home-launcher-sections')).getByText('All of Me').closest('button')!);
    expect(props.onSpin).toHaveBeenCalledTimes(1);
    expect(props.onOpenHistoryEntry).toHaveBeenCalledTimes(1);
    expect(p.onSearchChange).not.toHaveBeenCalled();
  });

  it('the box hint says it filters, and asks the phone keyboard for Go', () => {
    renderHome();
    expect(screen.getByText('Type to filter')).toBeTruthy();
    expect(screen.queryByText('Type to jump')).toBeNull();
    expect(searchField().getAttribute('enterkeyhint')).toBe('go');
  });

  it('the first keystroke, before the shown query catches up, mounts no list', () => {
    renderHome({ catalogPane: pane({ searchQuery: 'a', shownQuery: '', catalogState: 'ready' as never, songs: CATALOG }) });
    expect((screen.getByTestId('home-launcher-sections') as HTMLElement).hidden).toBe(true);
    expect(rows()).toHaveLength(0);
  });

  it('clearing brings the sections and the folded bar back', () => {
    const { rerender } = render(<HomePage {...homeProps({ catalogPane: ready({ searchQuery: 'autumn' }) })} />);
    expect((screen.getByTestId('home-launcher-sections') as HTMLElement).hidden).toBe(true);
    rerender(<HomePage {...homeProps({ catalogPane: ready() })} />);
    expect((screen.getByTestId('home-launcher-sections') as HTMLElement).hidden).toBe(false);
    expect(bar().getAttribute('aria-expanded')).toBe('false');
    expect(rows()).toHaveLength(0);
  });

  it('cleared while the shown query still lags, on a folded device: the launcher and the folded bar, no controls or rows', () => {
    renderHome({ catalogPane: ready({ searchQuery: '', shownQuery: 'lush' }) });
    expect((screen.getByTestId('home-launcher-sections') as HTMLElement).hidden).toBe(false);
    expect(bar().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('group', { name: 'Sort' })).toBeNull();
    expect(screen.queryByTestId('catalog-pinned-controls')).toBeNull();
    expect(within(region()).queryByRole('button', { name: 'Spin' })).toBeNull();
    expect(region().querySelector('[data-catalog-layout]')).toBeNull();
    expect(rows()).toHaveLength(0);
  });

  it('a query of spaces is not typing', () => {
    renderHome({ catalogPane: ready({ searchQuery: '   ' }) });
    expect((screen.getByTestId('home-launcher-sections') as HTMLElement).hidden).toBe(false);
    expect(bar()).toBeTruthy();
  });

  it('Escape and the clear button empty the shared query at this width too', () => {
    const p = ready({ searchQuery: 'autumn' });
    renderHome({ catalogPane: p });
    fireEvent.keyDown(searchField(), { key: 'Escape' });
    expect(p.onSearchChange).toHaveBeenLastCalledWith('');
    fireEvent.click(screen.getByLabelText('Clear search'));
    expect(p.onSearchChange).toHaveBeenCalledTimes(2);
    expect(p.onSearchChange).toHaveBeenLastCalledWith('');
    expect(document.activeElement).toBe(searchField());
  });

  it('typing writes the shared query', () => {
    const p = ready();
    renderHome({ catalogPane: p });
    fireEvent.change(searchField(), { target: { value: 'agua' } });
    expect(p.onSearchChange).toHaveBeenCalledWith('agua');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(searchField().getAttribute('role')).toBeNull();
  });

  it('Enter opens through the pane and leaves the box only when a song opened', () => {
    const opened = ready({ searchQuery: 'autumn', onEnterPress: vi.fn(() => Promise.resolve(true)) });
    renderHome({ catalogPane: opened });
    searchField().focus();
    fireEvent.keyDown(searchField(), { key: 'Enter' });
    expect(opened.onEnterPress).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(searchField());

    cleanup();
    const nothing = ready({ searchQuery: 'autumn', onEnterPress: vi.fn((): false => false) });
    renderHome({ catalogPane: nothing });
    searchField().focus();
    fireEvent.keyDown(searchField(), { key: 'Enter' });
    expect(nothing.onEnterPress).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(searchField());
  });

  it('Enter with nothing typed asks nothing', () => {
    const p = ready();
    renderHome({ catalogPane: p });
    fireEvent.keyDown(searchField(), { key: 'Enter' });
    expect(p.onEnterPress).not.toHaveBeenCalled();
  });

  describe('a row and a recent leave the box first at this width too', () => {
    beforeEach(() => localStorage.setItem(HOME_CATALOG_OPEN_STORAGE_KEY, 'open'));

    it('a row', () => {
      const p = ready();
      renderHome({ catalogPane: p });
      searchField().focus();
      fireEvent.click(within(region()).getByRole('heading', { name: 'Autumn Leaves' }));
      expect(p.onOpenSong).toHaveBeenCalledTimes(1);
      expect(document.activeElement).not.toBe(searchField());
    });

    it('a recent', () => {
      const props = renderHome({ catalogPane: ready() });
      searchField().focus();
      // The unfolded list has an All of Me heading too, so scope to the launcher's sections.
      fireEvent.click(within(screen.getByTestId('home-launcher-sections')).getByText('All of Me').closest('button')!);
      expect(props.onOpenHistoryEntry).toHaveBeenCalledWith(HISTORY[0]);
      expect(document.activeElement).not.toBe(searchField());
    });
  });

  it('open for this visit unfolds without touching the stored choice; the bar then folds it', () => {
    renderHome({ openCatalogForVisit: true, catalogPane: ready() });
    expect(bar().getAttribute('aria-expanded')).toBe('true');
    expect(rows()).toHaveLength(3);
    expect(localStorage.getItem(HOME_CATALOG_OPEN_STORAGE_KEY)).toBeNull();
    fireEvent.click(bar());
    expect(bar().getAttribute('aria-expanded')).toBe('false');
    expect(localStorage.getItem(HOME_CATALOG_OPEN_STORAGE_KEY)).toBe('folded');
  });

  it('storage that throws: lands folded and the bar still unfolds for the visit', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    renderHome({ catalogPane: ready() });
    expect(bar().getAttribute('aria-expanded')).toBe('false');
    expect(() => fireEvent.click(bar())).not.toThrow();
    expect(bar().getAttribute('aria-expanded')).toBe('true');
  });
});

describe('HomePage, arrived by the catalog address (#1019 Phase 4)', () => {
  let root: HTMLDivElement;
  let header: HTMLElement;
  let observers: Array<() => void>;

  beforeEach(() => {
    root = document.createElement('div');
    root.id = 'root';
    root.scrollTo = vi.fn() as never;
    // The fixed nav is found by its data attribute (TopNav's `data-app-nav`), not by tag.
    header = document.createElement('div');
    header.setAttribute('data-app-nav', '');
    document.body.append(root, header);
    observers = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { observers.push(cb); }
      observe() {}
      disconnect() {}
    });
  });
  afterEach(() => {
    root.remove();
    header.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /** The section's top and the nav's bottom, as the browser would report them. */
  function layout(sectionTop: number, navBottom = 57) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const zero = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) };
      if (this.id === 'home-catalog-pane') return { ...zero, top: sectionTop, y: sectionTop } as DOMRect;
      if (this.hasAttribute('data-app-nav')) return { ...zero, bottom: navBottom } as DOMRect;
      return zero as DOMRect;
    });
  }
  const ready = (o: Partial<React.ComponentProps<typeof HomePage>['catalogPane']> = {}) =>
    pane({ catalogState: 'ready' as never, songs: CATALOG, ...o });
  const scrollTo = () => root.scrollTo as unknown as ReturnType<typeof vi.fn>;
  const runObservers = () => act(() => observers.forEach((cb) => cb()));

  it('narrow: the section scrolls under the nav on mount, unfolded for the visit, the box without the caret and the stored fold untouched', () => {
    layout(700);
    renderHome({ openCatalogForVisit: true, catalogPane: ready() });
    expect(scrollTo()).toHaveBeenCalledWith({ top: 643 });
    expect(screen.getByRole('button', { name: 'Browse all 3 songs A–Z' }).getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).not.toBe(searchField());
    expect(localStorage.getItem(HOME_CATALOG_OPEN_STORAGE_KEY)).toBeNull();
  });

  it('content growing above it before any input places it again; a key ends that', () => {
    layout(700);
    renderHome({ openCatalogForVisit: true, catalogPane: ready() });
    layout(900);
    runObservers();
    expect(scrollTo()).toHaveBeenLastCalledWith({ top: 843 });

    fireEvent.keyDown(window, { key: 'a' });
    const calls = scrollTo().mock.calls.length;
    layout(1000);
    runObservers();
    expect(scrollTo().mock.calls.length).toBe(calls);
  });

  it('stops by itself after CATALOG_REVEAL_SETTLE_MS', () => {
    vi.useFakeTimers();
    layout(700);
    renderHome({ openCatalogForVisit: true, catalogPane: ready() });
    act(() => { vi.advanceTimersByTime(CATALOG_REVEAL_SETTLE_MS); });
    layout(900);
    runObservers();
    expect(scrollTo()).toHaveBeenCalledTimes(1);
  });

  it('rotating to 1024 px or wider during the reveal stops it: the wide page is not scrolled under the nav', () => {
    const rotate = rotatableScreen(false);
    layout(700);
    renderHome({ openCatalogForVisit: true, catalogPane: ready() });
    expect(scrollTo()).toHaveBeenCalledTimes(1);
    rotate(true);
    layout(900);
    runObservers();
    expect(scrollTo()).toHaveBeenCalledTimes(1);
  });

  it('wide: no scroll, and the box has the caret', () => {
    screenIsWide(true);
    layout(700);
    renderHome({ openCatalogForVisit: true, catalogPane: ready() });
    expect(scrollTo()).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(searchField());
  });

  it('with something typed: no scroll, and the box has the caret', () => {
    layout(700);
    renderHome({ openCatalogForVisit: true, catalogPane: ready({ searchQuery: 'lush' }) });
    expect(scrollTo()).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(searchField());
  });

  it('without the address: no scroll', () => {
    layout(700);
    renderHome({ catalogPane: ready() });
    expect(scrollTo()).not.toHaveBeenCalled();
  });
});

function rotatableScreen(initialWide: boolean) {
  let matches = initialWide;
  const listeners = new Set<() => void>();
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    get matches() { return matches; }, media: query,
    addEventListener: (_: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
  }) as unknown as MediaQueryList);
  return (wide: boolean) => act(() => { matches = wide; listeners.forEach((cb) => cb()); });
}

describe('HomePage rotating across 1024 px (#1019)', () => {
  it('keeps the box element, its text and its focus', () => {
    const rotate = rotatableScreen(false);
    renderHome({ catalogPane: pane({ searchQuery: 'lush' }) });
    const box = searchField() as HTMLInputElement;
    box.focus();
    expect(document.querySelector('[data-catalog-layout="section"]')).not.toBeNull();

    rotate(true);
    expect(searchField()).toBe(box);
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe('lush');
    expect(document.querySelector('[data-catalog-layout="pane"]')).not.toBeNull();

    rotate(false);
    expect(searchField()).toBe(box);
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe('lush');
    expect(document.querySelector('[data-catalog-layout="section"]')).not.toBeNull();
  });
});

describe('HomePage newer-version line', () => {
  it('shows nothing about a newer version at load', () => {
    renderHome();
    expect(screen.queryByTestId('new-version-line')).toBeNull();
  });

  it('shows the line, with its Reload button, once a newer version is ready', () => {
    renderHome();
    act(() => markNewVersionReady());
    const line = screen.getByTestId('new-version-line');
    expect(line.textContent).toContain('A newer version of MusicForge is ready.');
    expect(within(line).getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(screen.getByTestId('home-hero').contains(line)).toBe(true);
  });
});
