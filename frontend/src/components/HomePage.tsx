import { useState, useRef, useEffect, useMemo, useCallback, startTransition } from 'react';
import { PiCaretDownBold, PiMagnifyingGlassBold, PiXBold } from 'react-icons/pi';
import type { SongSummary } from '@/types/catalog';
import type { HistoryEntry } from '@/types/history';
import type { Setlist } from '@/types/setlist';
import type { GrooveSyncSession } from '@/services/grooveSyncService';
import type { CatalogChanges } from '@/hooks/whatsNewLogic';
import { formatKey } from '@/types/catalog';
import { viewedKeyText } from '@/utils/pdfKeyLogic';
import { isBookBound } from '@/types/setlist';
import { CatalogSection, type CatalogSectionProps } from './CatalogSection';
import { useWideLayout } from '@/hooks/useWideLayout';
import homeCopy from '@/content/home.json';
import {
  recentSongs,
  recentSetlists,
  homeJoinRows,
  liveSessionLabel,
  whatsNewLine,
  getHomeSearchKeyAction,
  setlistSubtitle,
  recentsToDraw,
  PHONE_RECENT_COUNT,
} from './homeLogic';
import { clearsQueryAfterOpen, homeCatalogLayout, readHomeCatalogOpen, revealCatalogOnMount, writeHomeCatalogOpen } from './homeCatalogFoldLogic';
import { homeFrameClasses, WHATS_NEW_LINE_CLASS } from './homeFrameLogic';
import { useCatalogReveal } from './useCatalogReveal';
import { DiceIcon } from './DiceIcon';
import { NewVersionLine } from './NewVersionLine';

/**
 * Home — the performance launcher (#278).
 *
 * Landing experience: get the right chart on screen fast. One large search
 * field over the catalog, then recents, a live Groove Sync row, and a slim
 * what's-new line. Browse is no longer a tab: its list is Home's catalog
 * section (#1019).
 *
 * Presentation follows the approved concept-B mockup: forge accent, 2px
 * borders on near-square corners, white/5 card fill, green reserved for live
 * sessions.
 *
 * Every colour here reads a theme token (`src/styles/theme.css`, exposed as
 * Tailwind names in `tailwind.config.js`) rather than a raw palette class —
 * the mockup's token set IS the app's token set since #268 phase 2, so this
 * page and the shared chrome move together.
 *
 * One search box over the catalog at every width (#1019); there is no
 * type-ahead. Spin sits beside the box at every width (Phase 5). At 1024 px
 * and up Home is two panes: the launcher on the left, and on the right the
 * box and Spin over the whole catalog (`CatalogSection`). Narrower, it stacks the launcher and a
 * Browse section: a bar ("Browse all N songs A–Z") that unfolds the catalog,
 * remembered per device (folded, the section is its bar alone), and typing
 * swaps the launcher's recents, setlists and bands for the filtered list. Both
 * widths are one element shape, so the box keeps its node, text and focus
 * across a rotation.
 *
 * Thin shell by convention: recents assembly, key handling and the fold are
 * pure functions in `homeLogic.ts` and `homeCatalogFoldLogic.ts`.
 */

interface HomePageProps {
  catalog: SongSummary[];
  history: HistoryEntry[];
  setlists: Setlist[];
  /** Already filtered to sessions this user could join (see `joinableSessions`). */
  sessions: GrooveSyncSession[];
  /** The session this account follows, if any: it gets no Join row (see `homeJoinRows`). */
  followingSession?: GrooveSyncSession | null;
  changes: CatalogChanges | null;
  onOpenHistoryEntry: (entry: HistoryEntry) => void;
  onOpenSetlist: (setlist: Setlist) => void;
  onJoinSession: (session: GrooveSyncSession) => void;
  /** Spin (#1019 Phase 5): beside the box at every width. HomePage leaves the box first, then calls this. */
  onSpin: () => void;
  onShowWhatsNew?: () => void;
  /** Section links. Rendered only when wired, so a bare render (tests, a
   *  future embed) never shows a link that goes nowhere. */
  onOpenHistory?: () => void;
  onOpenSetlists?: () => void;
  /** The person's bands, and the way to the Bands sheet. With bands, Home
   *  shows one line naming them with a link to the sheet; with none, the same line holds a
   *  "Start or join a band" link. Neither shows unless `onOpenBands` is wired. */
  bands?: { id: string; name: string }[];
  onOpenBands?: () => void;
  /** Home's catalog at every width (#1019), on App's one useSongBrowser: Home's box shows `searchQuery`,
   *  writes it through `onSearchChange`, and Enter calls `onEnterPress`, which opens the first song the
   *  typed text shows and says whether one opened. Wide: the right pane. Narrow: the Browse section. */
  catalogPane: Omit<CatalogSectionProps, 'layout'> & {
    onSearchChange: (query: string) => void;
    onEnterPress: () => false | Promise<boolean>;
  };
  /** The person arrived by the catalog's address (`/browse`, through HomeRoute). Narrow: the Browse section unfolds for
   *  this visit without changing the stored choice, scrolls under the nav, and the box does not take the caret.
   *  Wide: nothing changes. Tapping the bar clears the visit's unfold. */
  openCatalogForVisit?: boolean;
  /** A chart (a viewer or the Groove Sync follower view) is up over Home. Wide Home puts the caret back
   *  in its box when that ends: the box was left to open the chart, and a Home that stays mounted
   *  under the chart has no mount to refocus on. */
  chartOpen?: boolean;
}

// The frame's classes are in homeFrameLogic.ts: one element shape at both widths; only classes differ.
// Wide: the frame fills what <main> leaves under the banners (App makes <main> one screen tall and a flex column
// on wide Home), not a fixed screen minus the nav.

const NO_BANDS: { id: string; name: string }[] = [];

const EYEBROW = 'text-[11px] leading-[1.2] font-semibold uppercase tracking-[0.14em] text-ink-dim';
const SEC_LINK =
  'shrink-0 text-[13px] text-ink-muted hover:text-accent transition-colors';
/** The setlist grid's card (recents have their own row, `RECENT_ROW`; bands have the smaller `BAND_CARD`). */
const CARD =
  'text-left p-4 bg-surface border-2 border-line rounded hover:bg-surface-hover hover:border-accent-line transition-colors';
/** A band: the setlist card's border, surface and hover at a compact size, a 44 px tap target. */
const BAND_CARD =
  'flex min-h-[44px] max-w-full min-w-0 items-center px-4 py-2.5 text-left bg-surface border-2 border-line rounded hover:bg-surface-hover hover:border-accent-line transition-colors';
/** A recent: one compact row of title, composer and key (#1019 Phase 5). */
const RECENT_ROW =
  'flex min-w-0 items-center gap-3 rounded border-2 border-line bg-surface px-3.5 py-2.5 text-left transition-colors hover:border-accent-line hover:bg-surface-hover';
const TAG =
  'text-[10px] leading-[1.2] font-semibold uppercase tracking-[0.1em] px-[7px] py-[3px] rounded border';

/** What a live session is showing, in the mockup's muted trailing clause.
 *  An uploaded PDF (`source: 'pdf'`) has no key to show (#683). */
function liveSessionMeta(session: GrooveSyncSession): string {
  const song = session.currentSong;
  if (!song) return '';
  const bits = [
    song.source === 'barstock' ? 'chord chart' : 'sheet music',
    song.concertKey && song.source !== 'pdf' ? formatKey(song.concertKey) : '',
  ].filter(Boolean);
  return bits.length > 0 ? ` — ${bits.join(', ')}` : '';
}

function setlistTag(setlist: Setlist): string | null {
  if (isBookBound(setlist)) return 'Book';
  return setlist.shares?.length ? 'Shared' : 'Mine';
}

export function HomePage({
  catalog,
  history,
  setlists,
  sessions,
  followingSession = null,
  changes,
  onOpenHistoryEntry,
  onOpenSetlist,
  onJoinSession,
  onSpin,
  onShowWhatsNew,
  onOpenHistory,
  onOpenSetlists,
  bands = NO_BANDS,
  onOpenBands,
  catalogPane,
  openCatalogForVisit = false,
  chartOpen = false,
}: HomePageProps) {
  const wide = useWideLayout();
  const inputRef = useRef<HTMLInputElement>(null);
  const launcherRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  // Narrow Home arrived by the catalog's address scrolls its Browse section under the nav. Read once, on mount,
  // like the fold: a later keystroke or rotation must not start or stop it.
  const [reveal] = useState(() =>
    revealCatalogOnMount({ wide, openForVisit: openCatalogForVisit, query: catalogPane.searchQuery }),
  );

  const recents = useMemo(() => recentSongs(history, catalog), [history, catalog]);
  const drawn = recentsToDraw(recents, wide);
  const lists = useMemo(() => recentSetlists(setlists), [setlists]);
  const whatsNew = useMemo(() => whatsNewLine(changes), [changes]);

  // Land with the caret already in the field. On iOS this focuses without
  // raising the keyboard (that needs a user gesture), so the recents below
  // stay visible on an iPad cold open. Not while the section is being revealed: the box is scrolled off
  // screen then, and a focused box off screen takes the keys.
  useEffect(() => {
    if (!reveal) inputRef.current?.focus();
  }, [reveal]);
  useCatalogReveal(reveal && !wide, sectionRef, launcherRef);

  const chartWasOpen = useRef(false);
  useEffect(() => {
    if (wide && chartWasOpen.current && !chartOpen) inputRef.current?.focus();
    chartWasOpen.current = chartOpen;
  }, [wide, chartOpen]);

  // Every control on Home that opens a chart (Spin among them) leaves the box first, through this. Safari never moves
  // focus to a clicked button, so the autofocused box would keep it. The chart opens over this page
  // and the route change follows a beat after the tap; in that gap a focused box eats Escape (it
  // clears the query) instead of the chart's close.
  const leaveBox = useCallback(() => {
    inputRef.current?.blur();
  }, []);
  // Home's own box takes these two; the section gets the rest.
  const { onSearchChange, onEnterPress, ...catalogSection } = catalogPane;
  // The callbacks below are memoised so the catalog list does not re-render on every Home render.
  const paneOnOpenSong = catalogPane.onOpenSong;
  // A chart opened from the search clears the query under 1024 px: a kept query hides recents, setlists, bands
  // and the footer on the way back. Spin, a recents card and Join session are not opened from a typed query and
  // do not go through here. The rule is in homeCatalogFoldLogic.
  // A transition: the redraw that follows (the typed list gives way to the launcher) must not compete with the
  // chart's own commit. Before the viewers' key listeners moved to a layout effect (they attach in the chart's own
  // commit now), a WebKit Escape a frame after the chart appeared sometimes found no handler yet; the transition
  // stays as the cheap guard.
  const clearQueryAfterOpen = useCallback(() => {
    if (clearsQueryAfterOpen({ wide })) startTransition(() => onSearchChange(''));
  }, [wide, onSearchChange]);
  // Enter and a tap on a row clear alike, when the open comes back true, i.e. a chart actually opened: not when it
  // was refused or failed (the typed list stays, with its toast), and not when the re-entry guard swallowed a
  // second tap (the first tap's own promise still clears). The query's setter is App's state, so this works whether or not Home is still mounted.
  const paneOpenSong = useCallback(
    async (...args: Parameters<CatalogSectionProps['onOpenSong']>) => {
      leaveBox();
      const opened = await paneOnOpenSong(...args);
      if (opened) clearQueryAfterOpen();
      return opened;
    },
    [leaveBox, paneOnOpenSong, clearQueryAfterOpen],
  );
  const spin = useCallback(() => {
    leaveBox();
    onSpin();
  }, [leaveBox, onSpin]);
  // The recents grid and the live Groove Sync row open a chart too (the follower view is a full-screen one).
  const openHistoryEntry = useCallback(
    (entry: HistoryEntry) => {
      leaveBox();
      onOpenHistoryEntry(entry);
    },
    [leaveBox, onOpenHistoryEntry],
  );
  const joinSession = useCallback(
    (session: GrooveSyncSession) => {
      leaveBox();
      onJoinSession(session);
    },
    [leaveBox, onJoinSession],
  );

  // The narrow Browse section: folded or not is remembered on this device, read once on mount. Typing
  // never writes it. `openForVisit` (Phase 4's /browse) unfolds it without touching the stored choice.
  const [storedOpen, setStoredOpen] = useState(() => readHomeCatalogOpen());
  const [openForVisit, setOpenForVisit] = useState(openCatalogForVisit);
  const view = homeCatalogLayout({
    storedOpen,
    openForVisit,
    query: catalogPane.searchQuery,
    shownQuery: catalogPane.shownQuery ?? catalogPane.searchQuery,
  });
  const launcherHidden = !wide && view.launcherHidden;
  const frame = homeFrameClasses({ wide, typing: launcherHidden });
  const toggleCatalog = () => {
    const next = !view.expanded;
    setStoredOpen(next);
    setOpenForVisit(false);
    writeHomeCatalogOpen(next);
  };

  const clearQuery = () => {
    onSearchChange('');
    inputRef.current?.focus();
  };
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const action = getHomeSearchKeyAction(e.key, catalogPane.searchQuery);
    if (!action) return;
    e.preventDefault();
    if (action === 'open') {
      // The pane opens the first song the typed text shows and says whether one opened; leave the box
      // only then (see leaveBox). The open is async and the route change commits after this returns,
      // so the blur still lands before the chart.
      const opening = onEnterPress();
      if (opening) {
        inputRef.current?.blur();
        void opening.then((opened) => {
          if (opened) clearQueryAfterOpen();
        });
      }
    } else onSearchChange('');
  };

  const setlistCols = wide
    ? 'grid gap-3 grid-cols-[repeat(auto-fill,minmax(12rem,1fr))]'
    : 'grid grid-cols-1 gap-3 min-[560px]:grid-cols-2 min-[1000px]:grid-cols-4';
  // On wide Home the left pane's first block has no top margin (the hero is no longer above it). A live row
  // flushes itself; a section does only when no live row precedes it.
  const joinRows = useMemo(() => homeJoinRows(sessions, followingSession), [sessions, followingSession]);
  const sectionTop = joinRows.length === 0 ? 'mt-10 md:mt-12 lg:first:mt-0' : 'mt-10 md:mt-12';

  const hero = (
      <div className="relative">
        <NewVersionLine className="mb-3.5" />
        <p className={`${EYEBROW} mb-3.5`}>
          {catalog.length > 0
            ? `${catalog.length} songs in your catalog`
            : 'Your catalog'}
        </p>

        <div data-testid="home-search-row" className="flex items-stretch gap-2.5">
          <div className="group relative flex min-h-[72px] min-w-0 flex-1 items-center gap-3.5 rounded-md border-2 border-line-strong bg-surface px-[18px] transition-[border-color,box-shadow] focus-within:border-accent-line focus-within:bg-surface-hover focus-within:shadow-[0_0_0_4px_var(--mf-accent-glow)] md:min-h-[84px] md:px-[22px]">
            <PiMagnifyingGlassBold className="w-[26px] h-[26px] shrink-0 text-ink-dim transition-colors group-focus-within:text-accent" />
            <input
              ref={inputRef}
              type="text"
              value={catalogPane.searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={homeCopy.search.placeholder}
              aria-label="Search the catalog"
              enterKeyHint="go"
              aria-controls="home-catalog-pane"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 border-0 bg-transparent py-[18px] text-[22px] leading-[1.2] font-medium tracking-[-0.015em] text-ink outline-none placeholder:font-normal placeholder:text-ink-muted md:text-[28px]"
            />
            {catalogPane.searchQuery ? (
              <button
                onClick={clearQuery}
                aria-label="Clear search"
                className="shrink-0 text-ink-dim transition-colors hover:text-ink"
              >
                <PiXBold className="text-xl" />
              </button>
            ) : (
              <span className="hidden shrink-0 rounded border border-line px-2 py-1 text-[11px] leading-[1.2] tracking-[0.04em] text-ink-dim min-[700px]:block">
                {homeCopy.search.hint}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={spin}
            aria-label={homeCopy.spin.label}
            title={homeCopy.spin.title}
            className="flex shrink-0 items-center justify-center gap-2 rounded-md border-2 border-line-strong bg-surface px-4 text-ink-muted transition-colors hover:border-accent-line hover:text-accent"
          >
            <DiceIcon className="h-5 w-5" />
            <span className="text-[15px] font-medium max-sm:hidden">{homeCopy.spin.label}</span>
          </button>
        </div>
      </div>
  );

  // The live Groove Sync rows stay on screen while something is typed. The rest of the launcher steps
  // aside on narrow Home (`hidden`, not unmounted, so recents keep their scroll position) while the
  // filtered list shows under the box.
  const below = (
      <div data-testid="home-below">
        {/* Live Groove Sync — the most time-critical thing the app can say */}
        {joinRows.map((session) => (
          <div
            key={`${session.groupId}:${session.leaderId}`}
            className="mt-[18px] flex flex-wrap lg:first:mt-0 items-center gap-3.5 rounded border-2 border-live-line bg-live-tint px-[18px] py-3.5"
          >
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full bg-live shadow-[0_0_0_4px_var(--mf-live-tint)] motion-safe:animate-pulse"
            />
            <span className="min-w-[200px] flex-1 text-[15px] text-ink">
              <span className="font-semibold">{liveSessionLabel(session)}</span>
              <span className="text-ink-muted">{liveSessionMeta(session)}</span>
            </span>
            <button
              onClick={() => joinSession(session)}
              className="min-h-[44px] shrink-0 rounded-full border border-live-line bg-live-tint px-5 py-2.5 text-sm font-semibold text-live transition-colors hover:bg-green-500/30"
            >
              Join session
            </button>
          </div>
        ))}

        <div data-testid="home-launcher-sections" hidden={launcherHidden}>
        {/* Recent songs */}
        {recents.length > 0 && (
          <section className={sectionTop} aria-labelledby="home-recent-heading">
            {/* items-start, not baseline: the heading's top is the row's top, level with the catalog eyebrow beside it
                (a baseline row drops the heading by the History link's taller line). */}
            <div className="mb-3.5 flex items-start justify-between gap-4">
              <h2 id="home-recent-heading" className={EYEBROW}>
                Pick up where you left off
              </h2>
              {onOpenHistory && (
                <button onClick={onOpenHistory} className={`${SEC_LINK} leading-[1.2]`}>
                  History
                </button>
              )}
            </div>
            <div className={wide ? 'grid grid-cols-2 gap-2.5' : 'grid grid-cols-1 gap-2.5 sm:grid-cols-3'}>
              {drawn.map(({ entry, song }, i) => (
                <button
                  key={entry.id}
                  onClick={() => openHistoryEntry(entry)}
                  className={`${RECENT_ROW} ${i >= PHONE_RECENT_COUNT && !wide ? 'max-sm:hidden' : ''}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-medium leading-[1.3] tracking-[-0.01em] text-ink">
                      {song.title}
                    </span>
                    {song.composer && (
                      <span className="mt-0.5 block truncate text-[13px] text-ink-dim">
                        {song.composer}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-[14px] text-ink-muted">
                    {viewedKeyText(entry.concertKey, song)}
                    {entry.octaveOffset !== 0 && (
                      <span className="ml-1.5 text-pref">
                        {entry.octaveOffset > 0 ? '+' : ''}
                        {entry.octaveOffset} oct
                      </span>
                    )}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Setlists */}
        {lists.length > 0 && (
          <section className={sectionTop} aria-labelledby="home-setlists-heading">
            <div className="mb-3.5 flex items-baseline justify-between gap-4">
              <h2 id="home-setlists-heading" className={EYEBROW}>
                Setlists
              </h2>
              {onOpenSetlists && (
                <button onClick={onOpenSetlists} className={SEC_LINK}>
                  All setlists
                </button>
              )}
            </div>
            <div className={setlistCols}>
              {lists.map((setlist) => {
                const tag = setlistTag(setlist);
                return (
                  <button
                    key={setlist.id}
                    onClick={() => onOpenSetlist(setlist)}
                    className={`${CARD} flex min-h-[104px] flex-col items-start gap-2.5`}
                  >
                    {tag && (
                      <span
                        className={`${TAG} ${
                          tag === 'Mine'
                            ? 'border-line text-ink-dim'
                            : 'border-accent-line bg-accent-tint text-accent-ink'
                        }`}
                      >
                        {tag}
                      </span>
                    )}
                    <span className="text-[17px] leading-tight font-medium tracking-[-0.01em] text-ink">
                      {setlist.name}
                    </span>
                    <span className="mt-auto text-xs text-ink-dim">
                      {setlistSubtitle(setlist)}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Empty state — a fresh account has no recents and leans on search */}
        {recents.length === 0 && lists.length === 0 && (
          <p className="py-16 text-center text-[15px] text-ink-muted">{homeCopy.empty}</p>
        )}

        {/* Bands: a button per band, in the setlist cards' family (same border, surface and hover) but smaller,
            wrapping under the heading. Every card opens the same Bands sheet as the "Manage bands" link: a band's
            code, QR and members live in that sheet, and Home has no page of its own for one band. With no bands
            there are no cards, and the link reads "Start or join a band". */}
        {onOpenBands && (
          <section className={sectionTop} aria-labelledby="home-bands-heading">
            <div className="mb-3.5 flex items-baseline justify-between gap-4">
              <h2 id="home-bands-heading" className={EYEBROW}>
                {homeCopy.bands.heading}
              </h2>
              <button type="button" onClick={onOpenBands} className={`${SEC_LINK} -my-2 py-2`}>
                {bands.length > 0 ? homeCopy.bands.manage : homeCopy.bands.startOrJoin}
              </button>
            </div>
            {bands.length > 0 && (
              <div className="flex flex-wrap gap-2.5">
                {bands.map((band) => (
                  <button key={band.id} type="button" onClick={onOpenBands} title={band.name} className={BAND_CARD}>
                    <span className="block truncate text-[16px] leading-tight font-medium tracking-[-0.01em] text-ink">
                      {band.name}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* What's new */}
        {whatsNew && (
          <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line py-4 text-[13px] text-ink-muted">
            <button
              onClick={onShowWhatsNew}
              disabled={!onShowWhatsNew}
              className="min-w-0 flex-1 text-left transition-colors hover:text-ink disabled:hover:text-ink-muted"
            >
              {/* Under 1024 px the line wraps, two lines at most. Wide, it is one line cut with an ellipsis:
                  `block`, because an inline span ignores `truncate`, and the unbroken line then gave the wide
                  launcher pane a sideways scrollbar. */}
              <span className={WHATS_NEW_LINE_CLASS}>{whatsNew.text}</span>
            </button>
          </div>
        )}
        </div>
      </div>
  );

  // Narrow Home's disclosure bar: the Browse section's header, folded or not.
  const bar = (
    <button
      type="button"
      aria-expanded={view.expanded}
      onClick={toggleCatalog}
      className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded border-2 border-line bg-surface px-[18px] py-3 text-left text-[15px] font-medium text-ink transition-colors hover:border-accent-line hover:bg-surface-hover"
    >
      <span>
        {catalog.length > 0
          ? homeCopy.catalog.browseAll.replace('{count}', () => String(catalog.length))
          : homeCopy.catalog.browseEmpty}
      </span>
      <PiCaretDownBold
        aria-hidden="true"
        className={`h-4 w-4 shrink-0 text-ink-dim transition-transform ${view.expanded ? 'rotate-180' : ''}`}
      />
    </button>
  );

  return (
    // `relative` is load-bearing: App's route background image is a fixed element, which paints above
    // static content. Positioning home puts its panels over the image instead of under it.
    <div className={frame.frame}>
      <div data-testid="home-hero" className={frame.hero}>{hero}</div>
      <div ref={launcherRef} data-testid="home-launcher-pane" className={frame.launcher}>
        {below}
      </div>
      <section ref={sectionRef} id="home-catalog-pane" aria-label={homeCopy.catalog.paneLabel} className={frame.section}>
        {!wide && view.barShown && bar}
        {(wide || view.listShown) && (
          <CatalogSection
            {...catalogSection}
            onOpenSong={paneOpenSong}
            layout={wide ? 'pane' : 'section'}
            resultsOnly={launcherHidden}
            chartOpen={chartOpen}
          />
        )}
      </section>
    </div>
  );
}
