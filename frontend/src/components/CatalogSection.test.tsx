// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { INSTRUMENTS, type SongSummary } from '@/types/catalog';
import { CatalogSection, type CatalogSectionProps } from './CatalogSection';
import { NAV_BOTTOM_CSS } from './topNavLayoutLogic';

// The imports of SongList and BrowseNewSetlist reach src/firebase.ts, which throws without VITE_FIREBASE_* (CI has none).
vi.mock('@/firebase', () => ({ db: {}, auth: {} }));
// Rendering rows (catalogState 'ready'): the row cards need the profile, BrowseNewSetlist the router and setlist contexts.
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ getPreferredKey: (_song: unknown, standard: string) => standard }) }));
vi.mock('./BrowseNewSetlist', () => ({ BrowseNewSetlist: () => null }));

afterEach(cleanup);

// 'loading' keeps SongList and BrowseNewSetlist (router and setlist contexts) out of the render.
function props(overrides: Partial<CatalogSectionProps> = {}): CatalogSectionProps {
  return {
    songs: [],
    searchQuery: '',
    publicDomainAvailable: false,
    publicDomainOnly: false,
    onPublicDomainOnlyChange: vi.fn(),
    sortMode: 'title',
    onSortModeChange: vi.fn(),
    catalogState: 'loading',
    onRetryCatalog: vi.fn(),
    catalogRetrying: false,
    availableLetters: [],
    instrument: INSTRUMENTS[0],
    onOpenSong: vi.fn(),
    layout: 'section',
    ...overrides,
  };
}

describe('CatalogSection', () => {
  it('draws no Import button of its own (it is in the menu bar, #1019)', () => {
    for (const layout of ['pane', 'section'] as const) {
      const { unmount } = render(<CatalogSection {...props({ layout })} />);
      expect(screen.queryByRole('button', { name: /^Import$/ })).toBeNull();
      unmount();
    }
  });

  it("shows Can't reach the server with Try again when the catalog is unavailable", () => {
    const onRetryCatalog = vi.fn();
    render(<CatalogSection {...props({ catalogState: 'unavailable', onRetryCatalog })} />);
    expect(screen.getByText("Can't reach the server")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetryCatalog).toHaveBeenCalledTimes(1);
  });

  it("draws no Spin of its own (it is beside Home's box, #1019)", () => {
    for (const layout of ['pane', 'section'] as const) {
      const { unmount } = render(<CatalogSection {...props({ layout })} />);
      expect(screen.queryByRole('button', { name: 'Spin' })).toBeNull();
      expect(screen.queryByTitle('Spin — pick a random song (s)')).toBeNull();
      unmount();
    }
  });

  it('the A–Z rail hides for a real query, and stays for a query of spaces (which filters nothing)', () => {
    const { unmount } = render(<CatalogSection {...props({ availableLetters: ['A', 'B'], searchQuery: 'lush' })} />);
    expect(screen.queryByTestId('alphabet-rail')).toBeNull();
    unmount();
    render(<CatalogSection {...props({ availableLetters: ['A', 'B'], searchQuery: '   ' })} />);
    expect(screen.getByTestId('alphabet-rail')).toBeTruthy();
  });

  it('the A–Z rail reads the shown query, not the typed one', () => {
    const { unmount } = render(<CatalogSection {...props({ searchQuery: 'lu', shownQuery: '', availableLetters: ['A'] })} />);
    expect(screen.getByTestId('alphabet-rail')).toBeTruthy();
    unmount();
    render(<CatalogSection {...props({ searchQuery: 'lu', shownQuery: 'lu', availableLetters: ['A'] })} />);
    expect(screen.queryByTestId('alphabet-rail')).toBeNull();
  });

  it("draws no search box of its own (Home's box drives it)", () => {
    for (const layout of ['pane', 'section'] as const) {
      const { unmount } = render(<CatalogSection {...props({ layout })} />);
      expect(screen.queryByRole('textbox')).toBeNull();
      unmount();
    }
  });

  it('in the pane layout the list scrolls in its own box and the rail and bubble sit inside the pane', () => {
    render(<CatalogSection {...props({ layout: 'pane', availableLetters: ['A', 'B'] })} />);
    const rail = screen.getByTestId('alphabet-rail');
    expect(rail.className).toContain('absolute');
    expect(rail.className).not.toContain('fixed');
    expect(rail.closest('[data-catalog-layout="pane"]')).not.toBeNull();
    const scroll = screen.getByTestId('catalog-pane-scroll');
    expect(scroll.contains(rail)).toBe(false);
    expect(scroll.querySelector('.animate-spin')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'A' }));
    expect(screen.getByTestId('alphabet-bubble').className).toContain('absolute');
  });

  it('#1019: unfolded, the controls pin with the rail hanging under them, and the list scrolls with the page', () => {
    render(<CatalogSection {...props({ layout: 'section', availableLetters: ['A', 'B'] })} />);
    const pinned = screen.getByTestId('catalog-pinned-controls');
    expect(pinned.className).toContain('sticky');
    expect(pinned.className).toContain('bg-chrome');
    expect(pinned.className).toContain('top-[var(--catalog-nav)]');
    // The nav's bottom edge comes from the menu bar's own height (topNavLayoutLogic), set on the section's root.
    expect(NAV_BOTTOM_CSS).toBe('calc(var(--app-nav-row) + var(--app-nav-rule) + env(safe-area-inset-top))');
    expect(pinned.closest<HTMLElement>('[data-catalog-layout="section"]')!.style.getPropertyValue('--catalog-nav')).toBe(NAV_BOTTOM_CSS);
    expect(pinned.contains(screen.getByRole('group', { name: 'Sort' }))).toBe(true);
    const rail = screen.getByTestId('alphabet-rail');
    expect(pinned.contains(rail)).toBe(true);
    expect(rail.className).toContain('absolute');
    expect(rail.className).toContain('top-full');
    expect(rail.className).not.toContain('fixed');
    // The body (here the spinner) is under the block, not in it.
    expect(pinned.querySelector('.animate-spin')).toBeNull();
    expect(document.querySelector('.animate-spin')).not.toBeNull();
    expect(screen.queryByTestId('catalog-pane-scroll')).toBeNull();
  });

  it('the list draws in columns that fit its own width, in the pane and the section', () => {
    const ready = { catalogState: 'ready' as const, songs: [{ title: 'Lush Life', default_key: 'c' } as SongSummary] };
    for (const layout of ['pane', 'section'] as const) {
      const { unmount } = render(<CatalogSection {...props({ ...ready, layout })} />);
      expect(document.querySelector('[data-song-index]')!.parentElement!.className).toContain('auto-fill');
      unmount();
    }
  });

  describe('narrow Home while something is typed: resultsOnly (#1019)', () => {
    const rows3 = [{ title: 'Autumn Leaves', default_key: 'c' }] as SongSummary[];
    const typed = (overrides: Partial<CatalogSectionProps> = {}) =>
      props({ layout: 'section', resultsOnly: true, searchQuery: 'aut', catalogState: 'ready', songs: rows3,
        availableLetters: ['A'], ...overrides });

    it('draws the list alone: no Sort, rail or pinned block', () => {
      render(<CatalogSection {...typed()} />);
      expect(document.querySelectorAll('[data-song-index]')).toHaveLength(1);
      expect(screen.queryByRole('group', { name: 'Sort' })).toBeNull();
      expect(screen.queryByTestId('alphabet-rail')).toBeNull();
      expect(screen.queryByTestId('catalog-pinned-controls')).toBeNull();
      expect(screen.getByTestId('catalog-section-body').className).not.toContain('pr-8');
    });

    it('the loading and unavailable states draw under the box the same way', () => {
      const { unmount } = render(<CatalogSection {...typed({ catalogState: 'loading', songs: [] })} />);
      expect(document.querySelector('.animate-spin')).not.toBeNull();
      unmount();
      render(<CatalogSection {...typed({ catalogState: 'unavailable', songs: [] })} />);
      expect(screen.getByText("Can't reach the server")).toBeTruthy();
    });

    it('the Show row stays only while Public domain is on, so a filtered search is never silent', () => {
      const { unmount } = render(<CatalogSection {...typed({ publicDomainAvailable: true, publicDomainOnly: false })} />);
      expect(screen.queryByRole('group', { name: 'Filter songs' })).toBeNull();
      unmount();
      render(<CatalogSection {...typed({ publicDomainAvailable: true, publicDomainOnly: true })} />);
      const filter = screen.getByRole('group', { name: 'Filter songs' });
      expect(filter.compareDocumentPosition(document.querySelector('[data-song-index]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('rows keep the nav alone as their scroll margin: there is no pinned block to clear', () => {
      render(<CatalogSection {...typed()} />);
      const body = screen.getByTestId('catalog-section-body');
      expect(body.style.getPropertyValue('--catalog-pinned-height')).toBe('0px');
    });

    it('without resultsOnly a typed section still pins its controls (the prop is the only switch)', () => {
      render(<CatalogSection {...typed({ resultsOnly: false })} />);
      expect(screen.getByTestId('catalog-pinned-controls')).toBeTruthy();
    });
  });

  describe('the section placement (#1019)', () => {
    it('the A–Z letters are not tab stops before the first row in the section; the pane keeps its own', () => {
      const { unmount } = render(<CatalogSection {...props({ layout: 'section', availableLetters: ['A', 'B'] })} />);
      for (const b of screen.getByTestId('alphabet-rail').querySelectorAll('button')) expect(b.getAttribute('tabindex')).toBe('-1');
      unmount();
      render(<CatalogSection {...props({ layout: 'pane', availableLetters: ['A', 'B'] })} />);
      for (const b of screen.getByTestId('alphabet-rail').querySelectorAll('button')) expect(b.getAttribute('tabindex')).toBeNull();
    });
  });

  describe('narrow Home pinned controls (#1019)', () => {
    const lushAndAutumn = [{ title: 'Autumn Leaves', default_key: 'c' }, { title: 'Lush Life', default_key: 'c' }] as SongSummary[];
    const ready = (overrides: Partial<CatalogSectionProps> = {}) =>
      props({ layout: 'section', catalogState: 'ready', songs: lushAndAutumn, availableLetters: ['A', 'L'], ...overrides });

    afterEach(() => {
      document.getElementById('root')?.remove();
      vi.unstubAllGlobals();
    });

    it("the letter bubble is drawn on <body>, not inside the pinned block, whose backdrop blur would make it the bubble's containing block", () => {
      render(<CatalogSection {...ready()} />);
      fireEvent.click(screen.getByRole('button', { name: 'A' }));
      const bubble = screen.getByTestId('alphabet-bubble');
      expect(screen.getByTestId('catalog-pinned-controls').contains(bubble)).toBe(false);
      expect(bubble.parentElement).toBe(document.body);
      expect(bubble.className).toContain('fixed');
    });

    it("a letter tap scrolls #root so the row lands below the pinned controls: the block's top plus its height", () => {
      const root = document.createElement('div');
      root.id = 'root';
      document.body.appendChild(root);
      const scrollTo = vi.fn();
      root.scrollTo = scrollTo as unknown as typeof root.scrollTo;
      root.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
      Object.defineProperty(root, 'scrollTop', { value: 200 });

      render(<CatalogSection {...ready()} />);
      const pinned = screen.getByTestId('catalog-pinned-controls');
      pinned.style.top = '56px';
      Object.defineProperty(pinned, 'offsetHeight', { value: 40 });
      const rows = document.querySelectorAll<HTMLElement>('[data-song-index]');
      rows[1].getBoundingClientRect = () => ({ top: 700 }) as DOMRect;

      fireEvent.click(screen.getByRole('button', { name: 'L' }));
      // 200 (scrolled) + 700 (row) - 0 (root) - (56 + 40) (the pinned block's bottom edge)
      expect(scrollTo).toHaveBeenCalledWith({ top: 804, behavior: 'smooth' });
    });

    it("each row's card keeps the pinned block's bottom edge as its scroll margin, so an arrow-key highlight is not left under it", () => {
      let resized: () => void = () => {};
      vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { resized = cb; } observe() {} disconnect() {} });
      render(<CatalogSection {...ready()} />);
      const body = screen.getByTestId('catalog-section-body');
      expect(body.className).toContain('[&_[data-song-index]>*]:scroll-mt-[calc(var(--catalog-nav)_+_var(--catalog-pinned-height,0px))]');
      Object.defineProperty(screen.getByTestId('catalog-pinned-controls'), 'offsetHeight', { value: 120 });
      act(() => resized());
      expect(body.style.getPropertyValue('--catalog-pinned-height')).toBe('120px');
    });

    it("the rows keep the rail's right gutter only while the rail shows", () => {
      const { unmount } = render(<CatalogSection {...ready()} />);
      expect(screen.getByTestId('catalog-section-body').className).toContain('pr-8');
      // The rail hides itself under 34rem of screen height (AlphabetSidebar): its gutter goes with it.
      expect(screen.getByTestId('catalog-section-body').className).toContain('[@media(max-height:34rem)]:pr-0');
      unmount();
      render(<CatalogSection {...ready({ searchQuery: 'lush' })} />);
      expect(screen.queryByTestId('alphabet-rail')).toBeNull();
      expect(screen.getByTestId('catalog-section-body').className).not.toContain('pr-8');
    });
  });
});
