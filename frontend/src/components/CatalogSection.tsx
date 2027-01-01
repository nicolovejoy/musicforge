import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { BrowseCatalogState } from '@/hooks/catalogStatusLogic';
import { choiceClasses } from './ui/choiceClasses';
import { NAV_BOTTOM_CSS } from './topNavLayoutLogic';
import { BrowseSortControl } from './BrowseSortControl';
import { BrowseNewSetlist } from './BrowseNewSetlist';
import { AlphabetSidebar } from './AlphabetSidebar';
import { SongList } from './SongList';
import { CatalogUnavailable } from './CatalogStatusNotice';
import type { BrowseSortMode } from './browseSortLogic';
import { catalogScrollRootKind, letterJumpIndex, letterJumpPlan } from './catalogScrollLogic';
import { resultsOnlyControls } from './homeCatalogFoldLogic';
import { groupSongs } from '@/utils/songVersionsLogic';

export interface CatalogSectionProps {
  /** `useSongBrowser().allSongs`: filtered and sorted, every version of a song its own row (SongList groups them). */
  songs: SongSummary[];
  searchQuery: string;
  /** The query `songs` was filtered by (`useSongBrowser().shownQuery`, deferred). The list, the New setlist
   *  offer and the A–Z rail read it so they agree with `songs`. Home's box reads `searchQuery`; here it is
   *  only the fallback when `shownQuery` is absent. */
  shownQuery?: string;
  publicDomainAvailable: boolean;
  publicDomainOnly: boolean;
  onPublicDomainOnlyChange: (only: boolean) => void;
  sortMode: BrowseSortMode;
  onSortModeChange: (mode: BrowseSortMode) => void;
  /** `browseCatalogState(...)` from `hooks/catalogStatusLogic`. */
  catalogState: BrowseCatalogState;
  onRetryCatalog: () => void;
  catalogRetrying: boolean;
  /** For the A–Z rail; from `useCatalog`. */
  availableLetters: string[];
  instrument: Instrument;
  /** `useSongViewer().openBrowseSong`: resolves true when a chart was opened (Home clears its typed query only then). */
  onOpenSong: (song: SongSummary, explicitKey?: string) => Promise<boolean>;
  /** 'pane': wide Home's right pane. Fills its parent's height, the controls stay put, the list
   *  scrolls in its own box, and the rail and its letter bubble sit inside the pane. 'section':
   *  narrow Home's Browse section. The list scrolls with the page (#root); the controls pin under
   *  the fixed nav (`data-testid="catalog-pinned-controls"`) and the A–Z rail hangs under them. */
  layout: 'pane' | 'section';
  /** 'section' only (narrow Home while something is typed, #1019). True: the list alone, straight under the
   *  box: no Sort, rail or pinned block. The Show row stays only while Public domain is on;
   *  the New setlist offer follows the list. HomePage passes it with the launcher hidden under 1024 px.
   *  Default false. */
  resultsOnly?: boolean;
  /** A chart or the Groove Sync follower view is up over Home: the list's arrow keys, Enter and Escape stand down. */
  chartOpen?: boolean;
}

// The fixed nav's bottom edge (NAV_BOTTOM_CSS, beside the nav's own height in topNavLayoutLogic). The pinned
// block sticks at it, and a row's scroll margin is it plus the block's measured height.
const NAV_BOTTOM = NAV_BOTTOM_CSS;

/**
 * Home's catalog list (the filters, the song rows and the A–Z rail);
 * Home's own box drives its query (#1019), and Spin sits beside that box.
 * Upload a PDF is the menu bar's. Two layouts: 'pane' (wide Home: a box that
 * scrolls) and 'section' (narrow Home: scrolls with the page, controls pinned;
 * folded, Home mounts none of it).
 */
export function CatalogSection({
  songs,
  searchQuery,
  shownQuery,
  publicDomainAvailable,
  publicDomainOnly,
  onPublicDomainOnlyChange,
  sortMode,
  onSortModeChange,
  catalogState,
  onRetryCatalog,
  catalogRetrying,
  availableLetters,
  instrument,
  onOpenSong,
  layout,
  resultsOnly = false,
  chartOpen = false,
}: CatalogSectionProps) {
  const songListRef = useRef<HTMLDivElement>(null);
  // The list, the New setlist offer and the rail follow the query `songs` was filtered by.
  const shown = shownQuery ?? searchQuery;
  // State, not a ref: the jump's callback must see the pane's box once it mounts.
  const [paneScroller, setPaneScroller] = useState<HTMLDivElement | null>(null);
  // The section's pinned controls block: the A–Z jump lands rows below it.
  const [pinned, setPinned] = useState<HTMLDivElement | null>(null);
  // Its height (it wraps with the filter row and the New setlist offer): rows scroll-margin by the block's bottom edge,
  // so a row the arrow keys highlight is not left under it.
  const [pinnedHeight, setPinnedHeight] = useState(0);
  useEffect(() => {
    if (!pinned) return;
    const measure = () => setPinnedHeight(pinned.offsetHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(pinned);
    return () => observer.disconnect();
  }, [pinned]);

  // Songs, not versions: SongList draws one card per song.
  const songCount = useMemo(() => groupSongs(songs).length, [songs]);

  // Scroll to letter in song list
  const handleLetterSelect = useCallback((letter: string) => {
    const index = letterJumpIndex(songs, letter);
    const rows = songListRef.current?.querySelectorAll<HTMLElement>('[data-song-index]');
    const row = index >= 0 ? rows?.[index] : undefined;
    // 'section' scrolls the page, which is #root (the page scroller, index.css), not the window.
    const jumpRoot = layout === 'pane' ? paneScroller : document.getElementById('root');
    const root = catalogScrollRootKind(jumpRoot);
    const rootBox = root === 'element' && jumpRoot ? jumpRoot.getBoundingClientRect() : null;
    const plan = letterJumpPlan({
      root,
      rowTop: row ? row.getBoundingClientRect().top : null,
      rootTop: rootBox?.top ?? 0,
      rootScrollTop: root === 'element' && jumpRoot ? jumpRoot.scrollTop : 0,
      pinnedOffset: layout === 'section' && pinned ? (parseFloat(getComputedStyle(pinned).top) || 0) + pinned.offsetHeight : 0,
    });
    if (plan.kind === 'intoView') row?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else if (plan.kind === 'scrollRoot') jumpRoot?.scrollTo({ top: plan.top, behavior: 'smooth' });
  }, [songs, layout, paneScroller, pinned]);

  // #591: the public-domain set. Hidden until the catalog carries the flag.
  const filterGroup = publicDomainAvailable && (
    <div className="flex items-center gap-2">
      <span className="text-ink-dim">Show</span>
      <div className="inline-flex rounded-none border border-line" role="group" aria-label="Filter songs">
        {([false, true] as const).map((only) => (
          <button
            key={String(only)}
            type="button"
            onClick={() => onPublicDomainOnlyChange(only)}
            aria-pressed={publicDomainOnly === only}
            className={`px-3 py-1.5 transition-colors ${choiceClasses(publicDomainOnly === only)}`}
          >
            {only ? 'Public domain' : 'All'}
          </button>
        ))}
      </div>
    </div>
  );
  // #943: only while the list is narrowed, and only once it is on screen.
  const newSetlistOffer = catalogState === 'ready' && (
    <BrowseNewSetlist songs={songs} searchQuery={shown} publicDomainOnly={publicDomainOnly} instrument={instrument} />
  );

  const controls = (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {filterGroup}
        <BrowseSortControl mode={sortMode} onChange={onSortModeChange} />
        {newSetlistOffer}
      </div>
    </>
  );

  const body = (
    <>
      {catalogState === 'unavailable' ? (
        <CatalogUnavailable onRetry={onRetryCatalog} retrying={catalogRetrying} />
      ) : catalogState === 'loading' ? (
        <div className="flex justify-center py-20">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent"></div>
        </div>
      ) : (
        <>
          <div ref={songListRef}>
            <SongList
              songs={songs}
              searchQuery={shown}
              instrument={instrument}
              onOpenSong={onOpenSong}
              chartOpen={chartOpen}
            />
          </div>

          {songs.length > 0 && (
            <div className="text-center py-8 text-ink-dim">
              <p>End of list ({songCount} songs)</p>
            </div>
          )}
        </>
      )}
    </>
  );

  // #882: letters jump within title order only; Recently added hides them.
  const railVisible = !shown.trim() && sortMode === 'title';
  const railShown = railVisible && availableLetters.length > 0;
  const rail = (
    <AlphabetSidebar
      availableLetters={availableLetters}
      onLetterSelect={handleLetterSelect}
      visible={railVisible}
      placement={layout}
    />
  );

  if (layout === 'pane') {
    return (
      <div data-catalog-layout="pane" className="relative flex h-full flex-col">
        {controls}
        {/* The rail centres on the list's visible box, not on the controls above it. */}
        <div className="relative min-h-0 flex-1">
          <div ref={setPaneScroller} data-testid="catalog-pane-scroll" className="scrollbar-thin h-full overflow-y-auto pr-8">
            {body}
          </div>
          {rail}
        </div>
      </div>
    );
  }

  // One definition of the nav's bottom edge, for the pinned block's `top` and every row's scroll margin.
  const rootStyle = { '--catalog-nav': NAV_BOTTOM } as CSSProperties;
  const { showFilter } = resultsOnlyControls({ publicDomainAvailable, publicDomainOnly });
  // The pinned block's measured height; 0 when none is drawn (the state keeps its last value once the block unmounts).
  const clearance = !resultsOnly && pinned ? pinnedHeight : 0;
  return (
    <div data-catalog-layout="section" data-results-only={resultsOnly ? '' : undefined} style={rootStyle}>
      {resultsOnly ? (
        <>
          {showFilter && <div className="mb-1 mt-3 text-sm">{filterGroup}</div>}
          <div
            data-testid="catalog-section-body"
            className="pt-1 [&_[data-song-index]>*]:scroll-mt-[calc(var(--catalog-nav)_+_var(--catalog-pinned-height,0px))]"
            style={{ '--catalog-pinned-height': '0px' } as CSSProperties}
          >
            {body}
          </div>
          {/* After the list: nothing sits between the box and the first row. */}
          <div className="flex justify-center pb-6 text-sm empty:hidden">{newSetlistOffer}</div>
        </>
      ) : (
        <>
          <div
            ref={setPinned}
            data-testid="catalog-pinned-controls"
            className="sticky top-[var(--catalog-nav)] z-20 mt-3 border-b border-line bg-chrome pt-3 backdrop-blur-lg"
          >
            {controls}
            {rail}
          </div>
          {/* The right gutter is the rail's (it hides while something is typed, and under 34rem of screen height). The card of each row keeps
              the pinned block's bottom edge as its scroll margin (nav height + the block's measured height). */}
          <div
            data-testid="catalog-section-body"
            className={`pt-3 [&_[data-song-index]>*]:scroll-mt-[calc(var(--catalog-nav)_+_var(--catalog-pinned-height,0px))] ${railShown ? 'pr-8 [@media(max-height:34rem)]:pr-0' : ''}`}
            style={{ '--catalog-pinned-height': `${clearance}px` } as CSSProperties}
          >
            {body}
          </div>
        </>
      )}
    </div>
  );
}
