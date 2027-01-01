/**
 * BarstockViewer — renders barstock chord charts directly in the browser.
 * Replaces the PDF pipeline for user-authored charts. Transposition is instant.
 */
import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from 'react';
import { resolveBarlineStyle, type BarlineStyle } from '@/lib/songbookBarlines';
import { PiMusicNotesFill, PiHeadphonesFill, PiLinkBold, PiStackBold } from 'react-icons/pi';
import chordsViewCopy from '@/content/chordsView.json';
import versionsCopy from '@/content/songVersions.json';
import { parseChart } from '@/lib/chartParser';
import { deriveFollowerNames, chartHasLyrics, chordNamesShown, type ChordNamesTap } from './barstockViewerLogic';
import { parseNumeralKey, type ChordNames } from '@/lib/chordNumerals';
import { chordNamesFor } from '@/services/perSongPrefsLogic';
import { spaceActivatesFocusedControl } from './focusModalityLogic';
import { useFocusModality } from '@/hooks/useFocusModality';
import { useMenuKeyboard } from '@/hooks/useMenuKeyboard';
import { isDownbeat, rebasedStartMeasure } from '@/utils/barstockPlayhead';
import {
  leaderPlayhead,
  triggerChanged,
  type LeaderPlayheadTrigger,
} from '@/utils/grooveSyncLeaderPlayhead';
import { useMetronome, MetronomeOverlay, MetronomeFloatingControl } from './Metronome';
import { floatingControlPlacement, floatingControlSize, pagedControlGround } from './metronomeControlLogic';
import { useBarstockPrint } from './print/useBarstockPrint';
import { Toast } from './ui/Toast';
import { ShareLinkStatusDock } from './ShareLinkStatusDock';
import { useShareSongLink } from '@/hooks/useShareSongLink';
import { buildSongShareUrl, hasShareableAddress } from '@/utils/shareSongLinkLogic';
import { TOAST_DOCK } from './ui/toastDock';
import { BeatPulseOverlay } from './BeatPulseOverlay';
import { BeatIndicatorDots } from './BeatIndicatorDots';
import { useMetronomePreviewOnOpen } from '@/hooks/useMetronomePreviewOnOpen';
import { CountInOverlay } from './CountInOverlay';
// #296: the private ("Mine") note tier is hidden — SongNote is no longer
// rendered here; the band GigNote is the only note surface.
import { SongNoteBadge } from './SongNoteBadge';
import { SetlistNoteMenuItem, SetlistNotePanel } from './SetlistNoteSurface';
import { setlistNoteResetKey } from './setlistNoteLogic';
import { annotationDocId } from '@/services/songAnnotationsLogic';
import { gigNoteTargetKey } from '@/services/gigNotesLogic';
import { AddToSetlistModal } from './AddToSetlistModal';
import { FeedbackModal } from './FeedbackModal';
import { useGigNote } from '@/hooks/useGigNote';
import { useSetlistNotePanel } from '@/hooks/useSetlistNotePanel';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { buildListenQuery, buildListenUrl } from '@/utils/listenLink';
import { useGrooveSync } from '@/contexts/GrooveSyncContext';
import { useGroups } from '@/contexts/GroupsContext';
import { formatKey, type Instrument } from '@/types/catalog';
import { writtenChartKey } from '@/utils/writtenKey';
import { capabilitiesOf, holdingKindOfView } from '@/types/songFormat';
import type { CatalogTempo } from '@/types/renditionCodec';
import { chartWireFields, sharedSongIdentity } from '@/utils/grooveSyncHelpers';
import { barstockLeaderSong } from '@/utils/grooveSyncLeaderSongLogic';
import type { ChartRendition } from '@/types/chartRendition';
import { metronomeButtonAction, keyboardAction, normalizeViewerKey, NAV_HIDE_MS, NAV_INTERACT_EXTEND_MS, pageIndicatorText } from './pdfViewerLogic';
import { createPortal } from 'react-dom';
import { floatingSurfaceHost, openViewerSurface, swallowNextClick, type ViewerSurface, type ViewerSurfaceSetters } from './metronomeDismissLogic';
import { useCloseSurfacesOnCover } from '@/hooks/useCloseSurfacesOnCover';
import { classifyViewerTap, toolbarOpensHidden } from './toolbarVisibilityLogic';
import { chartTapAction, splitLayout } from './viewerSplitLogic';
import type { SetlistNavigation } from '@/types/app';
import { useWakeLock } from '@/hooks/useWakeLock';
import { useViewerChrome } from '@/hooks/useViewerChrome';
import { useViewerFullscreen } from '@/hooks/useViewerFullscreen';
import { usePageCountToast } from '@/hooks/usePageCountToast';
import { PageCountToast } from './PageCountToast';
import { useViewportWidth, useViewportHeight, useRootFontPx } from '@/hooks/useViewportWidth';
import { markChartRendered, markChartClosed } from '@/services/chartOpenWatch';
import { reportHandledError } from '@/services/errorCapture';
import { BarstockPagedBody } from './BarstockPagedBody';
import { lineRowStarts, loopedMeasure, rowStartForMeasure, totalMeasures } from './barstockPagedPlayhead';
import type { SongbookRowMark } from '@/components/print/songbookLayout';
import { barstockViewerMode, clampPage, LAST_PAGE, swipeCloseBlocked } from './barstockPagedLogic';
import { ChartOptionsModal } from './ChartOptionsModal';
import { keyChipTooltip, splitKeyLabel } from '@/utils/keyChipLogic';
import { buildPrintChart } from '@/lib/printChartModel';
import { resolvePageTextStep } from '@/lib/songbookTextStep';
import { capturesArrowKeys } from '@/utils/textEntry';
import { PedalKeySink } from './PedalKeySink';
import { hasCommandModifier } from '@/utils/keyModifiers';
import { showReturnToSession } from '@/utils/grooveSyncReturnLogic';
import { closeTapAction, showsSongPosition, viewerChromeLayout, VIEWER_NOTE_BADGE_PLACE } from '@/utils/viewerToolbarLogic';
import { ViewerToolbar, type ViewerToolbarProps } from './ViewerToolbar';
import { ViewerSharePanel } from './ViewerSharePanel';

interface BarstockViewerProps {
  /** #886: the setlist write outcome toast; the print status wins if both exist. */
  notice?: { text: string; tone: 'ink' | 'danger' } | null;
  chartContent: string;
  songTitle: string;
  /** #223 Phase 1: songID-first per-song-prefs keying (metronome settings). */
  songID?: string | null;
  /** Canonical `publisher/song-id` of this chart, when its holding has one; written onto rows Add to Setlist creates and broadcast to Groove Sync. */
  chartId?: string;
  /** The open chart's version (sha256), when its holding has one; broadcast to Groove Sync with the chart id (#683). */
  chartVersion?: string;
  defaultKey: string;
  initialViewKey?: string;
  tempoBpm: number | null;
  tempoStyle: string | null;
  tempoSource?: string | null;
  timeSignature: string | null;
  /** The song's tempo / time signature as the chart opened (viewer.tempoBpm /
   *  viewer.timeSignature). The metronome uses them as its Reset baseline
   *  (Task 7). The `tempoBpm` / `timeSignature` props above are the live
   *  rendition values. Absent in bare renders, where the live values stand in. */
  defaultTempoBpm?: number | null;
  defaultTimeSignature?: string | null;
  composer: string | null;
  /** Not read here any more: App's delete planner reads it and hands the
   *  handler (#718). */
  ownerId?: string | null;
  /** #1087: true for the chords view of a LilyPond chart, projected from its
   *  form file. Read-only whatever the ownerId: no delete, no Versions, and a
   *  Groove Sync leader shares it with `view: 'chords'`. */
  derived?: boolean;
  /** #267 P3: return to the engraved sheet this derived chart was opened
   *  from. Absent when the chart wasn't reached through the switcher. */
  onBackToSheet?: () => void;
  /** The open chart's song has two or more versions here (App decides when). Adds "Versions" to ⋯. */
  onShowVersions?: () => void;
  /** Another chart is loading in place of this one (a version swap): a spinner covers the chart, as the PDF
   *  viewer's transition does. */
  isTransitioning?: boolean;
  /** The words under that spinner. */
  transitionLabel?: string;
  /** #1087: on the chords view of a LilyPond chart, its Lyrics switch, shown
   *  under Your view in Chart Options. Viewer state only, never a rendition. */
  chordsViewLyrics?: { on: boolean; onChange: (on: boolean) => void };
  /** The chords view shows the current catalog version's chords, the held copy being older: said in the ⋯ menu's head. */
  chordsFromCurrentVersion?: boolean;
  /** On the chords view, the version whose form stands in for the held copy's: shared with Groove Sync followers. */
  chordsFormVersion?: string;
  updatedAt?: string;
  setlistNav?: SetlistNavigation | null;
  /** Book-style page back: this chart was reached by paging back; open it on its last page. */
  arriveAtEnd?: boolean;
  /** Called once the viewer has applied (or, following, dropped) `arriveAtEnd`. */
  onArrivalConsumed?: () => void;
  /** A key, pedal or swipe opened this chart: the toolbar starts hidden. Read on mount only, so it matters when the chart opens in this viewer from the other one. */
  quietToolbar?: boolean;
  onClose: () => void;
  onDelete?: () => void;
  /** #718: the confirm question for Delete, from App's viewerDeletePlan — a
   *  Drive chart asks about Drive Trash, a catalog chart about the catalog.
   *  The viewer never decides which. */
  deleteConfirmText?: string;
  onKeyChange?: (newKey: string) => void;
  /** R-2: ChartRendition patch entry point. The one tempo / time-signature
   *  path out of the viewer: the metronome and Chart Options both use it
   *  (history + viewer state). The viewer never writes a chart's own tempo
   *  (ruled 2026-10-13, #723). */
  onUpdateRendition?: (patch: Partial<import('@/types/chartRendition').ChartRendition>) => Promise<void>;
  /** The viewer's ONE rendition (App passes songViewer.viewer.rendition).
   *  Groove Sync and Add to Setlist carry it whole. Absent in bare renders
   *  (tests), where it is derived from songTitle/viewKey/tempo props. */
  rendition?: ChartRendition;
  /** The song's catalog tempo / time signature as App resolves them from the
   *  catalog entry. Add to Setlist does not store a rendition tempo equal to
   *  them as an override. Absent (no catalog entry): nothing is stripped. */
  catalogTempo?: CatalogTempo;
  /** #391: hides the "Send feedback" toolbar button while the viewer is
   *  rendering during a Groove Sync follow (ruling 4). */
  isFollowing?: boolean;
  /** #179: the Groove Sync session rows for ⋯ (App builds them). */
  sessionRows?: ViewerToolbarProps['sessionRows'];
  /** #825: with `isFollowing`, whether the follower view is up. Minimized
   *  (false), the pill carries Return to the session before Share. */
  showFollowerView?: boolean;
  /** #830: the follower view is up over this viewer; its key and click
   *  routers do nothing. App passes `isFollowing && showFollowerView`. */
  covered?: boolean;
  /** #825: the session leader's name, for Return's label. */
  leaderName?: string;
  /** #825: brings the follower view back over this viewer. */
  onReturnToFollower?: () => void;
  /** #197: the player's instrument, as App passes it to PDFViewer. With a
   *  B♭ or E♭ instrument and the Chart Viewing Options setting on, the chord
   *  symbols, the key chip and the page header are drawn in written pitch.
   *  `viewKey` and everything that leaves the viewer stay concert. Absent in
   *  bare renders (tests): concert. */
  instrument?: Instrument | null;
}

export function BarstockViewer({
  chartContent,
  songTitle,
  songID,
  chartId,
  chartVersion,
  defaultKey,
  initialViewKey,
  tempoBpm,
  tempoSource = null,
  timeSignature,
  defaultTempoBpm,
  defaultTimeSignature,
  composer,
  derived,
  onBackToSheet,
  onShowVersions,
  isTransitioning,
  transitionLabel,
  chordsViewLyrics,
  chordsFromCurrentVersion,
  chordsFormVersion,
  updatedAt,
  setlistNav,
  onClose,
  onDelete,
  deleteConfirmText,
  onKeyChange,
  onUpdateRendition,
  rendition,
  catalogTempo,
  isFollowing,
  sessionRows,
  showFollowerView,
  covered,
  leaderName,
  onReturnToFollower,
  instrument,
  notice,
  arriveAtEnd,
  onArrivalConsumed,
  quietToolbar,
}: BarstockViewerProps) {
  const [viewKey, setViewKey] = useState(initialViewKey || defaultKey);
  const [showMetronomeOverlay, setShowMetronomeOverlay] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [showChartOptionsModal, setShowChartOptionsModal] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  // Element fullscreen, shared with the PDF viewer: the root goes fullscreen,
  // and the docked inset lives on the inner chart region (barstock-chart-region),
  // since the browser pins a fullscreen element to the screen edges. The state
  // re-renders the viewer on fullscreenchange, so the portaled surfaces
  // (floatingSurfaceHost) follow it into and out of fullscreen.
  const { isFullscreen, toggle: toggleFullscreen, exit: exitFullscreen } = useViewerFullscreen(containerRef);
  // #718: whether this chart may be deleted is App's call (viewerDeletePlan): it
  // hands `onDelete` only when the plan is non-null. A Drive chart has no
  // ownership check (the file is the holder's own), so ownerId gates nothing
  // here; `derived` still does (#267).
  const canDelete = !!onDelete && !derived;
  const { profile, metronomeAutoStart, getBarstockDefaults, setBarstockDefaults, setChordNames, listenService, metronomePreview, barstockWrittenPitch, lowercaseMinorNumerals, loading: profileLoading } = useUserProfile();
  const viewportWidth = useViewportWidth();
  const viewportHeight = useViewportHeight();
  const controlPlacement = floatingControlPlacement(viewportWidth, viewportHeight);
  // Pages on every screen (#726, #728): the full-size page where it fits, the
  // phone page layout below PAGED_MIN_SHORT_SIDE (ruled 2026-10-16 from the
  // PR #734 board, variant A: iPad-size type, the toolbar floats and
  // auto-hides as on iPad). The scroll viewer is gone.
  const phoneLayout = barstockViewerMode(viewportWidth, viewportHeight) === 'phone-pages';

  // Personal and account-wide: persisted to the profile defaults, never to a
  // setlist item or a rendition.
  const [pageTextStep, setPageTextStep] = useState(() => resolvePageTextStep(getBarstockDefaults()));
  // #667. Seeded from the account default alone and persisted back to it,
  // never to a setlist item or a rendition.
  const [barlineStyle, setBarlineStyle] = useState<BarlineStyle>(() => resolveBarlineStyle(getBarstockDefaults()));
  // Book-style page back: a chart reached by paging back opens on its last
  // page. The page holds the LAST_PAGE sentinel, which the body clamps, so
  // page one is never drawn, and it keeps holding it until the reader's own
  // first page turn: the body can count its pages more than once while it
  // lays out, and each count shows its own last page. A follower never moves
  // for it.
  const startsAtEnd = !!arriveAtEnd && !isFollowing;
  const [page, setPage] = useState(() => (startsAtEnd ? LAST_PAGE : 0));
  // #710: the gap under the centred page, from BarstockPagedBody; picks the floating control's ink.
  const [pagedLetterbox, setPagedLetterbox] = useState(0);
  const [numPages, setNumPages] = useState(1);
  // Session 2. The armed start is a tap while idle; null means
  // the top. Reset with the page on a song change.
  const [armedMeasure, setArmedMeasure] = useState<number | null>(null);
  const [pagedMeasure, setPagedMeasure] = useState<number | null>(null);
  const pagedJumpRef = useRef<number | null>(null);
  // Read by the play/stop effect, whose dependency list stays [isPlaying].
  const armedMeasureRef = useRef(armedMeasure);
  armedMeasureRef.current = armedMeasure;
  // A new song starts on its first page. Reset during render, so the new song
  // never paints one frame on the old page number.
  const pageSongKey = `${songID ?? ''}|${songTitle}`;
  const [pageSong, setPageSong] = useState(pageSongKey);
  // #883: the song whose layout `numPages` counts. numPages starts at 1 for a
  // new song before its body has laid out, so the page-count toast waits for
  // the body's first report.
  const [countedSong, setCountedSong] = useState<string | null>(null);
  const pageSongKeyRef = useRef(pageSongKey);
  pageSongKeyRef.current = pageSongKey;
  if (pageSong !== pageSongKey) {
    setPageSong(pageSongKey);
    // Another chart in this mount (a setlist page-through, a version swap):
    // it opens in its own key, never the last chart's.
    setViewKey(initialViewKey || defaultKey);
    setPage(startsAtEnd ? LAST_PAGE : 0);
    setNumPages(1);
    setArmedMeasure(null);
    setPagedMeasure(null);
  }
  // The page on screen: never the sentinel. The body still gets the raw `page`.
  const shownPage = clampPage(page, numPages);
  const handleEdgeSwipe = useCallback((dir: 'forward' | 'backward') => {
    if (dir === 'forward') setlistNav?.onNextSong({ quietToolbar: !isFollowing });
    else setlistNav?.onPrevSong({ arriveAtEnd: !isFollowing, quietToolbar: !isFollowing });
  }, [setlistNav, isFollowing]);
  // A page the body turns to (a swipe, or its own re-layout request) voids a
  // page-back still loading. Stable: the body is memoised.
  const onPageTurnRef = useRef(setlistNav?.onPageTurn);
  onPageTurnRef.current = setlistNav?.onPageTurn;
  const handleBodyPage = useCallback((p: number) => {
    onPageTurnRef.current?.();
    setPage(p);
  }, []);
  // R-2: metronome reads from rendition; user changes propagate via UPDATE_RENDITION.
  const metronome = useMetronome({
    onBpmChange: (bpm) => { onUpdateRendition?.({ tempoBpm: bpm }); },
    onTimeSignatureChange: (ts) => { onUpdateRendition?.({ timeSignature: ts }); },
  });
  // Paged rows arm, move or jump the metronome only once the metronome has
  // been invoked — its panel is open or a session is live (Nico, 2026-10-09:
  // a tap has one meaning; with no metronome in play it is a chart tap and
  // toggles the toolbar, never a start marker).
  const rowsArmable = showMetronomeOverlay || metronome.sessionActive;
  /**
   * The band gig note for this song in this setlist (#290). `target` is null
   * when the chart was not opened from a setlist — `setlistNav` is also
   * populated in catalog-browse mode, where it carries prev/next but no setlist
   * at all, and a note about "this gig" has no meaning there. The badge shows
   * it; the editor is the PDF viewer's note panel, shared (#742 — the inline
   * editor went with the scroll viewer, #728).
   */
  const gigNote = useGigNote(setlistNav?.setlistId, setlistNav?.itemId);
  // #742: the Setlist note control's state (gate, icon state, label, N3
  // warning), its outside-tap dismissal and its reset on a song change, from
  // the same hook the PDF viewer uses. The surface is SetlistNoteSurface.tsx.
  const setlistNote = useSetlistNotePanel(gigNote, setlistNoteResetKey(songID, songTitle));
  const { isLeading, leadingGroupId, shareSong, stopSharing, getSessionForGroup, updatePlayhead } = useGrooveSync();
  const { groups } = useGroups();

  // #309: was a hover-only dropdown (dead 4px band between trigger and panel);
  // now a click-to-open backdrop modal, matching Chart Options and the key
  // pickers — no pointer-position-dependent visibility left to break.
  const [showAddToSetlistModal, setShowAddToSetlistModal] = useState(false);

  // Groove Sync share menu
  const [showShareMenu, setShowShareMenu] = useState(false);
  // Share link (⋯ menu): the chart's address for a band mate, shared with the
  // PDF viewer through shareSongLinkLogic and useShareSongLink.
  const shareSongLinkAction = useShareSongLink();
  // #340: the ⋯ menu, always in the pill, holds song paging in a setlist,
  // whatever the pill has no room for at this width (viewerChromeLayout) and
  // the menu-only rows. Click-latched like the PDF viewer's: a
  // pointerdown outside `data-overflow-menu` closes it. #676: the dismissing
  // tap is spent on the dismissal — its click is swallowed so it does not
  // reach the window listener as a chart tap and hide the toolbar too.
  const [showOverflowMenu, setShowOverflowMenu] = useState(false);
  // #760: the ⋯ menu from the keyboard — arrows and Tab move through it, and
  // focus returns to ⋯ when it closes from inside (Escape stays with the router).
  const overflowTriggerRef = useRef<HTMLButtonElement>(null);
  const overflowMenuRef = useRef<HTMLDivElement>(null);
  useMenuKeyboard(showOverflowMenu, overflowTriggerRef, overflowMenuRef);
  const rootFontPx = useRootFontPx();
  useEffect(() => {
    if (!showOverflowMenu) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('[data-overflow-menu]')) {
        swallowNextClick(document);
        setShowOverflowMenu(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [showOverflowMenu]);
  // The share panel can hang off ⋯ (#340), where no mouseleave will ever
  // close it on a touch screen; an outside tap does, wherever it is anchored.
  useEffect(() => {
    if (!showShareMenu) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('[data-share-menu]')) {
        swallowNextClick(document); // #676: one action per tap
        setShowShareMenu(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [showShareMenu]);
  // #626: one floating surface at a time — opening any menu, panel or modal
  // (the metronome included) closes every other one first.
  // Same rule as PDFViewer.
  const surfaceSetters: ViewerSurfaceSetters = {
    metronome: setShowMetronomeOverlay,
    'overflow-menu': setShowOverflowMenu,
    'note-panel': setlistNote.setOpen,
    'share-menu': setShowShareMenu,
    'chart-options': setShowChartOptionsModal,
    'add-to-setlist': setShowAddToSetlistModal,
    feedback: setShowFeedbackModal,
  };
  const openSurface = (surface: ViewerSurface) => openViewerSurface(surface, surfaceSetters);
  // #841: the follower view coming up closes all of them, the portaled ones
  // (above the follower view, outside the inert root) included.
  useCloseSurfacesOnCover(covered, surfaceSetters);
  const leadingGroup = leadingGroupId ? groups.find(g => g.id === leadingGroupId) : null;
  const leaderSession = leadingGroupId ? getSessionForGroup(leadingGroupId) : null;
  const followers = deriveFollowerNames(leaderSession);

  const chart = useMemo(() => parseChart(chartContent), [chartContent]);
  // #267 P3: only offer the lyrics-only toggle when there's something to
  // show in that mode.
  const hasLyrics = useMemo(() => chartHasLyrics(chart), [chart]);

  // Display key: use chart's Key: header as the canonical default
  const chartDefaultKey = chart.key || defaultKey;

  // #197: written pitch for a transposing instrument. `viewKey` is the
  // performance's CONCERT key and is what every share, setlist row, URL and
  // key-change callback carries; `displayKey` is what the chords, the chip and
  // the page header are drawn in. Only three readers switch to `displayKey`:
  // `buildPrintChart` (page, header, print), the key chip and the written
  // caption handed to Chart Options. A chart with no `Key:` header is left
  // alone (ruling 7): `buildPrintChart` never transposes one, so chords, chip,
  // header and caption read exactly as before.
  const writtenKeyActive = !!instrument && instrument.transposition !== 'C' && barstockWrittenPitch && !!chart.key;
  const displayKey = writtenKeyActive ? writtenChartKey(viewKey, instrument.transposition) : viewKey;

  // #1074: Your view's Chords row, per song and per account. Read from the
  // profile (songID-first, title fallback), so it follows the account to every
  // device and into and out of a setlist; a tap shows at once. Display only:
  // nothing here reaches a rendition, a setlist item or Groove Sync.
  const numeralsAvailable = useMemo(() => parseNumeralKey(chart.key) !== null, [chart]);
  const storedChordNames = chordNamesFor(profile?.barstockChordNames, { songID, title: songTitle });
  const [chordNamesTap, setChordNamesTap] = useState<ChordNamesTap | null>(null);
  // A stored value that changes (this tap's write landing, or another device)
  // is the truth from then on. Reset during render, as the page reset above.
  const [seenStoredChordNames, setSeenStoredChordNames] = useState(storedChordNames);
  if (seenStoredChordNames !== storedChordNames) {
    setSeenStoredChordNames(storedChordNames);
    setChordNamesTap(null);
  }
  const chordNames = chordNamesShown(storedChordNames, chordNamesTap, pageSongKey, numeralsAvailable);
  const handleChordNames = (choice: ChordNames) => {
    setChordNamesTap({ songKey: pageSongKey, choice });
    setChordNames({ songID, title: songTitle }, choice).catch(console.error);
  };

  // The page model, rebuilt only when what it shows changes.
  const printChart = useMemo(
    () => buildPrintChart(chart, {
      title: songTitle, composer, viewKey: displayKey, defaultKey: chartDefaultKey, tempoBpm, timeSignature, formatKey,
      ...(writtenKeyActive ? { concertKey: viewKey } : {}),
      chordNames,
      lowercaseMinorNumerals,
    }),
    [chart, songTitle, composer, viewKey, displayKey, writtenKeyActive, chartDefaultKey, tempoBpm, timeSignature, chordNames, lowercaseMinorNumerals],
  );
  // chartOpenWatch.ts reports an open that draws nothing. The paged body has
  // drawn once its layout is in.
  const handleNumPages = useCallback((n: number) => {
    setNumPages(n);
    setCountedSong(pageSongKeyRef.current);
    // The LAST_PAGE sentinel stays through every count: a later, larger one
    // must still show the last page.
    markChartRendered();
  }, []);
  // #883, #1021: "Page 1 of N" every time a song opens with more than one
  // page. One page per view in every orientation, so landscape shows it too.
  // Not on an arrival at the last page.
  const pageCountToast = usePageCountToast({
    chartKey: pageSongKey,
    numPages: countedSong === pageSongKey ? numPages : 0,
    visiblePages: 1,
    onFirstPage: shownPage === 0,
    page: shownPage,
  });
  // Book-style page back, once this song's count is known: clear the intent.
  // The page already holds the sentinel, or takes it now for a chart whose
  // count was already known. A follower consumes it without moving.
  const onArrivalConsumedRef = useRef(onArrivalConsumed);
  onArrivalConsumedRef.current = onArrivalConsumed;
  useEffect(() => {
    if (!arriveAtEnd || countedSong !== pageSongKey) return;
    if (!isFollowing) setPage(LAST_PAGE);
    onArrivalConsumedRef.current?.();
  }, [arriveAtEnd, countedSong, pageSongKey, isFollowing]);
  useEffect(() => markChartClosed, []);
  useEffect(() => {
    if (chart.sections.every(section => section.lines.length === 0)) {
      reportHandledError('Chart open: the chart has no rows', `chars: ${chartContent.length}`);
    }
  }, [chart, chartContent]);
  // Session 2: the rows the dot can sit on, and the loop length.
  const rowStarts = useMemo(() => lineRowStarts(printChart), [printChart]);
  const measureTotal = useMemo(() => totalMeasures(printChart), [printChart]);
  const measureTotalRef = useRef(measureTotal);
  measureTotalRef.current = measureTotal;
  // "Your view" changes update state at once and persist to the profile
  // defaults only, keeping whatever else is stored there. They never reach a
  // setlist item or a rendition (onUpdateRendition).
  // Each handler writes only the field that changed, so a stored value the
  // viewer does not know (or never chose) is not overwritten by the other tap.
  const handlePagedBarlines = (style: BarlineStyle) => {
    setBarlineStyle(style);
    setBarstockDefaults({ ...getBarstockDefaults(), barlineStyle: style }).catch(console.error);
  };
  const handlePagedTextStep = (step: number) => {
    setPageTextStep(step);
    setBarstockDefaults({ ...getBarstockDefaults(), pageTextStep: step }).catch(console.error);
  };
  const chartOptionsOpen = showChartOptionsModal;
  // #660: in landscape at ≥1000px an open metronome or Chart Options docks on
  // the right and the chart region (not the root, which is the fullscreen
  // element) takes a right inset of the panel's width; the
  // paged body re-lays into the narrower box through its ResizeObserver and
  // stays on the same measure (pageForMeasure).
  const { split, panelWidth } = splitLayout(
    viewportWidth,
    viewportHeight,
    showMetronomeOverlay ? 'metronome' : chartOptionsOpen ? 'chart-options' : null,
  );

  // ---------------------------------------------------------------------
  // Session 2: the metronome dot on pages. The measure a tap chose
  // (startMeasure) plus the engine's song measure is the dot's measure; a
  // mid-play tap lands on the next downbeat (#238). All math lives in
  // utils/barstockPlayhead.ts and barstockPagedPlayhead.ts; this is glue.
  // ---------------------------------------------------------------------
  const [startMeasure, setStartMeasure] = useState(0);
  // The beat tick reads the start through this ref. The play effect, a
  // rebase and a count-in tap write it synchronously with setStartMeasure,
  // so a beat effect in the same commit (the preview → Play hand-off changes
  // isPlaying and totalBeatsPlayed in one dispatch) never reads the previous
  // play's start. Synced from state each render otherwise.
  const startMeasureRef = useRef(startMeasure);
  startMeasureRef.current = startMeasure;

  // Play/stop transition: play starts at the armed row (a tap while idle),
  // stop clears the dot and the armed marker.
  useEffect(() => {
    if (metronome.isPlaying) {
      // The chart (and the dot) is the show once playback starts — the
      // settings overlay would cover it.
      setShowMetronomeOverlay(false);
      const firstMeasure = armedMeasureRef.current ?? 0;
      startMeasureRef.current = firstMeasure;
      setStartMeasure(firstMeasure);
      setPagedMeasure(loopedMeasure(firstMeasure, 0, measureTotalRef.current));
      pagedJumpRef.current = null;
    } else {
      setStartMeasure(0);
      setPagedMeasure(null);
      setArmedMeasure(null);
      pagedJumpRef.current = null;
    }
  }, [metronome.isPlaying]);

  // Beat tick (session 2): the looped measure drives the dot and the page; a
  // queued tap lands on the downbeat by rebasing startMeasure (#238).
  useEffect(() => {
    if (!metronome.isPlaying || metronome.isCountingIn) return;
    const pending = pagedJumpRef.current;
    if (pending !== null && isDownbeat(metronome.songBeatsPlayed, metronome.beatsPerMeasure)) {
      const rebased = rebasedStartMeasure(pending, metronome.songMeasure);
      startMeasureRef.current = rebased;
      setStartMeasure(rebased);
      pagedJumpRef.current = null;
      setPagedMeasure(loopedMeasure(rebased, metronome.songMeasure, measureTotal));
      return;
    }
    setPagedMeasure(loopedMeasure(startMeasureRef.current, metronome.songMeasure, measureTotal));
    // Keyed on the beat count alone: the tick is the trigger, and
    // measureTotal is read as of that beat (the start comes from
    // startMeasureRef, so a rebase it sets never re-fires it).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metronome.totalBeatsPlayed]);

  // Paged row tap. Idle: arm the start; a tap on the row already armed
  // disarms it, back to the top. A row tap is the row's alone — it never
  // toggles the toolbar (#676, one action per tap); the margins, the title
  // and the letterbox around the page do. Counting in: the song has not begun,
  // so move this play's start at once (the click grid is untouched) and keep
  // the hollow marker on it. Playing: queue a jump that the beat tick lands
  // on the next downbeat (#238).
  const handleRowTap = useCallback((measureStart: number) => {
    if (metronome.isPlaying && !metronome.isCountingIn) {
      pagedJumpRef.current = measureStart;
    } else if (metronome.isPlaying) {
      startMeasureRef.current = measureStart;
      setStartMeasure(measureStart);
      setPagedMeasure(loopedMeasure(measureStart, 0, measureTotal));
      setArmedMeasure(measureStart);
    } else {
      setArmedMeasure(prev => (prev === measureStart ? null : measureStart));
    }
  }, [metronome.isPlaying, metronome.isCountingIn, measureTotal]);
  // Dismissing the metronome with no session live drops an idle armed row:
  // the marker would otherwise sit on a row no tap can clear.
  useEffect(() => {
    if (!rowsArmable) setArmedMeasure(null);
  }, [rowsArmable]);

  const pagedActiveRow = rowStartForMeasure(rowStarts, pagedMeasure);
  // The dot stays hollow through a count-in and turns solid on song beats.
  // Memoized so the memo'd paged body does not re-render on every viewer render.
  const markedRow = useMemo<SongbookRowMark | null>(() => (
    pagedActiveRow !== null ? { measureStart: pagedActiveRow, kind: metronome.isCountingIn ? 'armed' : 'playing' }
    : armedMeasure !== null && !metronome.isPlaying ? { measureStart: armedMeasure, kind: 'armed' }
    : null
  ), [pagedActiveRow, metronome.isCountingIn, armedMeasure, metronome.isPlaying]);

  // Every chart can be shared with the band, one held in the user's own Drive
  // included (#683): the session names it by reference (chart id, version,
  // user-held mark) and each follower opens their own copy or is told they do
  // not hold it. The answer is the holding capability table's; every kind
  // passes it.
  const viewKind = holdingKindOfView({ songID, barstock: true });
  const canShare = capabilitiesOf(viewKind).grooveSyncShare;
  // The reference fields, from the one helper the PDF viewer uses too.
  const chartWire = useMemo(() => chartWireFields(viewKind, chartId, chartVersion), [viewKind, chartId, chartVersion]);

  // Rendition propagation review, fix 2: the one rendition this viewer shows.
  // Memoised so a bare render keeps a stable identity for the share effect.
  const viewRendition = useMemo<ChartRendition>(() => rendition ?? {
    title: songTitle,
    concertKey: viewKey,
    octaveOffset: 0,
    ...(tempoBpm != null && tempoBpm > 0 ? { tempoBpm } : {}),
    ...(timeSignature ? { timeSignature } : {}),
  }, [rendition, songTitle, viewKey, tempoBpm, timeSignature]);

  // #1073: what this leader shows, as one song state, from one function. Each
  // playhead names it as the song it is for, so the writer never puts one
  // playhead on another song. Read through refs below (as songMeasureRef is),
  // so a page or rendition change does not re-run the playhead effects; the
  // trigger effect keys on the song's identity only.
  const leaderSong = useMemo(
    () => barstockLeaderSong(viewRendition, chartWire, derived ? 'chords' : undefined, derived ? chordsFormVersion : undefined),
    [viewRendition, chartWire, derived, chordsFormVersion],
  );
  const leaderSongRef = useRef(leaderSong);
  leaderSongRef.current = leaderSong;
  const updatePlayheadRef = useRef(updatePlayhead);
  updatePlayheadRef.current = updatePlayhead;

  // ---------------------------------------------------------------------
  // #186 A4: broadcast a derivable playhead to Groove Sync followers so they
  // can render the same red dot locally. Writes ONLY on the trigger set
  // (start/stop, tempo, time signature, tap-to-jump, a realignment after an
  // audio interruption, which re-anchors the followers) — NEVER per beat. The
  // live song measure is read through a ref so a per-beat advance is not an
  // effect dependency; the effect keys on `startMeasure` (the jump signal),
  // not `songMeasure`. Followers extrapolate the live measure from originAt.
  // ---------------------------------------------------------------------
  const songMeasureRef = useRef(0);
  songMeasureRef.current = metronome.songMeasure;
  // Snapshot only, like songMeasureRef above — countInBeatsRemaining ticks
  // down every count-in beat, and must NOT become an effect dependency below
  // (that would turn this into a per-beat write, exactly what the trigger set
  // is designed to avoid). It is non-zero when the START trigger fires, and
  // also when a paged row tap during the count-in moves the start (a
  // startMeasure trigger mid-count-in). In that case the snapshot is as of the
  // last count-in beat, not the instant of the tap, so the broadcast originAt
  // can be up to one beat off.
  const countInBeatsRemainingRef = useRef(0);
  countInBeatsRemainingRef.current = metronome.countInBeatsRemaining;
  const prevPlayheadTriggerRef = useRef<LeaderPlayheadTrigger | null>(null);
  // #1073: the song identity and title this effect last saw. A new identity
  // under the same title (a chart id that lands, or two charts sharing a
  // title) is a song change for the writer, whose song write deletes a
  // playhead made for the old identity; nothing else restarts the metronome,
  // so a playing one says its playhead again, for the new identity. A title
  // change is left to the song-change clear below and the metronome's stop.
  const leaderIdentity = sharedSongIdentity(leaderSong);
  const playheadIdentityRef = useRef(leaderIdentity);
  const playheadTitleRef = useRef(songTitle);

  // Declared before the share effect, so in one commit the playhead is said
  // before the song and the song write carries it.
  useEffect(() => {
    const identityChanged = playheadIdentityRef.current !== leaderIdentity;
    const titleChanged = playheadTitleRef.current !== songTitle;
    playheadIdentityRef.current = leaderIdentity;
    playheadTitleRef.current = songTitle;
    if (identityChanged && !titleChanged) prevPlayheadTriggerRef.current = null;
    if (!isLeading || !leadingGroupId) {
      prevPlayheadTriggerRef.current = null;
      return;
    }
    const trigger: LeaderPlayheadTrigger = {
      isPlaying: metronome.isPlaying,
      bpm: metronome.bpm,
      beatsPerMeasure: metronome.beatsPerMeasure,
      startMeasure,
      realignments: metronome.realignments ?? 0,
    };
    if (!triggerChanged(prevPlayheadTriggerRef.current, trigger)) return;
    const hadPrior = prevPlayheadTriggerRef.current !== null;
    prevPlayheadTriggerRef.current = trigger;
    const desired = leaderPlayhead({
      isLeading,
      leadingGroupId,
      sessionActive: metronome.sessionActive,
      isPlaying: metronome.isPlaying,
      bpm: metronome.bpm,
      beatsPerMeasure: metronome.beatsPerMeasure,
      // The chart loops at its end; followers get the looped bar. Read
      // through the ref so the trigger set (deps below) is unchanged.
      originMeasure: measureTotalRef.current > 0
        ? loopedMeasure(startMeasure, songMeasureRef.current, measureTotalRef.current) ?? 0
        : startMeasure + songMeasureRef.current,
      countInBeatsRemaining: countInBeatsRemainingRef.current,
    });
    // Don't emit an initial clear when there was never a prior broadcast — a
    // just-opened idle chart has no playhead to remove.
    if (desired === null && !hadPrior) return;
    updatePlayhead(desired, leaderSongRef.current);
  }, [
    isLeading,
    leadingGroupId,
    metronome.sessionActive,
    metronome.isPlaying,
    metronome.bpm,
    metronome.beatsPerMeasure,
    metronome.realignments,
    startMeasure,
    updatePlayhead,
    leaderIdentity,
    songTitle,
  ]);

  // #186 A4: a song switch while leading. The writer's song-change write
  // already deletes the old song's playhead on the doc (#1073); this clears
  // the playhead intent and the trigger memo, so the new song's followers
  // never get the old song's red dot, and the metronome's stop (below) sends
  // nothing more. Skips the initial mount; a transpose
  // (viewKey change) deliberately does NOT clear, so the dot survives an
  // instant key change.
  const playheadSongInitRef = useRef(true);
  useEffect(() => {
    if (playheadSongInitRef.current) {
      playheadSongInitRef.current = false;
      return;
    }
    if (isLeading && leadingGroupId) {
      prevPlayheadTriggerRef.current = null;
      updatePlayhead(null, leaderSongRef.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songTitle]);

  // #1073: the chart closing clears its playhead, so followers' dots stop.
  // The context ignores it when not leading; under StrictMode's dev double
  // mount it writes one harmless delete.
  useEffect(() => () => updatePlayheadRef.current(null, leaderSongRef.current), []);

  // R-2: drive metronome from rendition. Single source of truth covers both
  // song-switch case without per-song-override layer.
  useEffect(() => {
    metronome.songChanged();
    if (metronome.isPlaying) {
      metronome.stop();
    }
  }, [songTitle]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leak 9: the tempo the chart opened at is the Reset baseline; the
  // rendition values are the live tempo.
  useEffect(() => {
    const ts = (timeSignature ?? null) as import('@/lib/metronomeEngine').TimeSignature | null;
    const baselineTs = (defaultTimeSignature !== undefined ? defaultTimeSignature : timeSignature) ?? null;
    metronome.syncFromRendition(tempoBpm ?? null, ts, {
      catalogBpm: (defaultTempoBpm !== undefined ? defaultTempoBpm : tempoBpm) ?? null,
      catalogTimeSig: baselineTs as import('@/lib/metronomeEngine').TimeSignature | null,
    });
  }, [songTitle, tempoBpm, timeSignature, defaultTempoBpm, defaultTimeSignature]); // eslint-disable-line react-hooks/exhaustive-deps

  // Features plan 2026-09-25: metronome preview on chart open (shared rules in the hook).
  useMetronomePreviewOnOpen({
    songKey: songTitle ?? null,
    tempoBpm: tempoBpm ?? null,
    timeSignature: timeSignature ?? null,
    isFollowing: !!isFollowing,
    metronomePreview,
    profileLoading,
    startPreview: metronome.startPreview,
  });

  // Groove Sync: the viewer says what it shows when leading (the whole
  // rendition, leak 10; the reference fields, #683, so a chart id that lands
  // late goes out again); the context's writer decides what to write and when
  // (an unchanged state not at all). It never starts a session: `isLeading`
  // is from the last render, and leading may have ended since (only Share
  // starts one, #1073).
  useEffect(() => {
    if (!isLeading || !leadingGroupId || !canShare || !songTitle) return;
    shareSong(leadingGroupId, leaderSong, { startIfNotLeading: false }).catch(err => {
      console.error('[GrooveSync] Failed to sync barstock song:', err);
    });
  }, [isLeading, leadingGroupId, songTitle, leaderSong, shareSong, canShare]);

  // Groove Sync: handle share
  const handleShare = useCallback(async (groupId: string) => {
    try {
      await shareSong(groupId, leaderSong);
      setShowShareMenu(false);
    } catch (err) {
      console.error('Failed to share song:', err);
    }
  }, [leaderSong, shareSong]);

  // Keep the screen awake while a chart is up (shared with the PDF viewer
  // and the Groove Sync follower — see useWakeLock).
  useWakeLock();

  // Toolbar auto-hide (#469): same NAV_HIDE_MS inactivity / +NAV_INTERACT_EXTEND_MS
  // touch-extend timing as the PDF viewer's toolbar pill, and the same
  // listener wiring (useViewerChrome, #853: a click on the chart toggles it,
  // mouse movement and key presses never reveal it, Tab onto a toolbar control
  // shows and keeps it). BarstockViewer's toolbar
  // previously never hid — this closes the CLAUDE.md-documented "PDF
  // viewer and barstock viewer should share UX patterns" gap. Ref mirrors of
  // the three toolbar-nested things below for the same reason PDFViewer
  // needs one: the hook only arms its very first timer once on mount, so a
  // closure that read the plain booleans would be permanently stuck at their
  // initial (false) values.
  //
  // The share-with-band popover (a plain DOM descendant, click toggled) and
  // the ⋯ menu live inside the toolbar div this hook controls. Fading the
  // toolbar to opacity-0/pointer-events-none fades and disables its whole
  // subtree, so without this guard either goes invisible and unclickable
  // mid-interaction the moment the timer passes (which is exactly what
  // happens while reading a share list).
  //
  // AddToSetlistModal is portaled since #693 (it used to render inline here),
  // so the fade cannot reach it; it stays in the guard so the toolbar it was
  // opened from is still there when the modal closes.
  //
  // The metronome used to be in this guard too. #676 (ruling 3) removed it:
  // its panel is a separate surface (portaled, floating or docked), not a
  // field inside the toolbar, so with it open the toolbar shows on open,
  // fades on the timer, and a chart tap hides it.
  const showShareMenuRef = useRef(false);
  const showOverflowMenuRef = useRef(false);
  useEffect(() => {
    showOverflowMenuRef.current = showOverflowMenu;
  }, [showOverflowMenu]);
  const showAddToSetlistModalRef = useRef(false);
  useEffect(() => {
    showShareMenuRef.current = showShareMenu;
  }, [showShareMenu]);
  useEffect(() => {
    showAddToSetlistModalRef.current = showAddToSetlistModal;
  }, [showAddToSetlistModal]);
  // #742: the note panel too — portaled to <body>, and typing into it fires
  // none of the interaction events below, so without this guard the toolbar
  // fades out from under an open editor (the PDF viewer's guard, same ref).
  const { openRef: notePanelOpenRef } = setlistNote;
  const canHideToolbar = useCallback(
    () => !showShareMenuRef.current && !showAddToSetlistModalRef.current
      && !showOverflowMenuRef.current && !notePanelOpenRef.current,
    [notePanelOpenRef]
  );
  // Rows are tap targets once the metronome is invoked (a tap arms the start,
  // #670; rowsArmable): such a tap is the row's and leaves the toolbar alone.
  const coveredRef = useRef(!!covered);
  coveredRef.current = !!covered;
  const rowsArmableRef = useRef(rowsArmable);
  rowsArmableRef.current = rowsArmable;
  const isCovered = useCallback(() => coveredRef.current, []);
  const rowsAreActions = useCallback(() => rowsArmableRef.current, []);
  const { visible: showToolbar, show: showToolbarNow, extend: extendToolbarLinger, restart: restartToolbarHideTimer } = useViewerChrome(
    NAV_HIDE_MS,
    // A chart a key, pedal or swipe opened from the PDF viewer: the toolbar stays down (read on mount).
    { extendMs: NAV_INTERACT_EXTEND_MS, canHide: canHideToolbar, covered: isCovered, rowsAreActions, startHidden: toolbarOpensHidden({ quietToolbar: !!quietToolbar, isFollowing: !!isFollowing }) }
  );
  // With a menu open the timer's hide is skipped and nothing re-arms it, so a
  // menu that closes after the delay left the toolbar up until the next tap.
  // A menu going from open to closed starts the clock again. The toolbar is
  // visible then (it held for the menu), so this never reveals a hidden one;
  // it does not fire on mount.
  const anyMenuOpen = showOverflowMenu || showShareMenu;
  const prevAnyMenuOpenRef = useRef(anyMenuOpen);
  useEffect(() => {
    const closed = prevAnyMenuOpenRef.current && !anyMenuOpen;
    prevAnyMenuOpenRef.current = anyMenuOpen;
    if (closed) showToolbarNow();
  }, [anyMenuOpen, showToolbarNow]);

  // While Chart Options (#752) or the metronome column (2026-12-27) is docked,
  // a tap on the chart closes it and is spent on that. Capture phase on the
  // window, so the tap never reaches the toolbar toggle, a row arm or a page-turn zone.
  // It is the click, not the pointer-down: a swipe that turns a page closes
  // nothing.
  const chartTapRef = useRef({ docked: false, chartOptionsOpen: false, metronomeOpen: false });
  chartTapRef.current = { docked: split, chartOptionsOpen: showChartOptionsModal, metronomeOpen: showMetronomeOverlay };
  useEffect(() => {
    const handleChartTapCapture = (e: MouseEvent) => {
      if (coveredRef.current) return;
      const action = chartTapAction(chartTapRef.current);
      if (action === 'chart-tap') return;
      const target = classifyViewerTap(e.target, { rowsAreActions: true });
      if (target !== 'chart' && target !== 'row') return;
      e.stopPropagation();
      e.preventDefault();
      if (action === 'close-metronome') setShowMetronomeOverlay(false);
      else setShowChartOptionsModal(false);
    };
    window.addEventListener('click', handleChartTapCapture, true);
    return () => window.removeEventListener('click', handleChartTapCapture, true);
  }, []);

  // #676 ruling 3: a panel opening shows the toolbar once (the floating
  // control and the keyboard open the metronome with no toolbar tap). It then
  // fades at the BASE delay: the toolbar tap that opened it is not a reason to
  // linger beside the panel (review of #677), so any extension is dropped.
  const panelOpen = showMetronomeOverlay || chartOptionsOpen;
  const prevPanelOpenRef = useRef(panelOpen);
  useEffect(() => {
    const opened = panelOpen && !prevPanelOpenRef.current;
    prevPanelOpenRef.current = panelOpen;
    if (opened) restartToolbarHideTimer();
  }, [panelOpen, restartToolbarHideTimer]);

  // #309 C1: how focus reached the active element (Space ownership).
  const focusArrivedBy = useFocusModality();

  // One expression for keyboardAction and the pedal key sink, so they cannot drift.
  const modalOpen = showAddToSetlistModal || showShareMenu || showFeedbackModal || showOverflowMenu || chartOptionsOpen || setlistNote.open;

  // Keyboard shortcuts. Decisions live in pdfViewerLogic.keyboardAction (the
  // same ladder the PDF viewer uses); this shell only executes them.
  // Left/Right, Up/Down and PageUp/PageDown turn pages and fall through to the neighbouring setlist song
  // at the edges. `f` toggles fullscreen, and Escape leaves fullscreen before
  // it closes the chart.
  //
  // #739: the listener is registered once and calls the latest handler through
  // a ref. The auto-hide effect used to listen for keydown too (gone since
  // #853), and with the toolbar hidden its setVisible(true) was a real state
  // change that React flushed between the two listener callbacks. A listener
  // re-registered by an effect on every render (`metronome` is a new object
  // each render) is removed and re-added mid-dispatch, and the re-added one is
  // not in the dispatch list, so Space and Escape did nothing on a hidden
  // toolbar. A stable identity cannot be swapped out, whatever else listens.
  const shortcutHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcutHandlerRef.current = (e: KeyboardEvent) => {
    const closeModals = () => {
      setShowChartOptionsModal(false);
      setShowAddToSetlistModal(false);
      setShowShareMenu(false);
      setShowFeedbackModal(false);
      setShowOverflowMenu(false);
      setlistNote.setOpen(false);
    };
    // The metronome overlay: keyboardAction decides (Escape closes it, Space
    // is swallowed, arrows still turn pages, as in the PDF viewer).
    // Space starts or stops the metronome (#725 ruling), as in the PDF
    // viewer; the decision, with its guards, lives in keyboardAction.
    const result = keyboardAction(normalizeViewerKey(e), {
      currentPage: shownPage + 1,
      numPages,
      isLandscape: false, // one page per view in both orientations
      isFullscreen,
      showMetronomeOverlay,
      metronomeSessionActive: metronome.sessionActive,
      // A following user's viewer can sit under the follower view and still
      // hear the keyboard: Space toggles a session running here, never starts one.
      isFollowing,
      covered,
      hasSetlistNav: !!setlistNav,
      setlistIndex: setlistNav?.currentIndex ?? 0,
      setlistTotal: setlistNav?.totalSongs ?? 0,
      textEntryFocused: capturesArrowKeys(document.activeElement),
      controlFocusedByKeyboard: spaceActivatesFocusedControl(focusArrivedBy(document.activeElement), document.activeElement),
      // #742: the note panel is a surface like the PDF viewer's — Escape
      // closes it (not the chart), Space under it is swallowed.
      modalOpen,
      spaceClosesSurface: showOverflowMenu || chartOptionsOpen,
      commandModifier: hasCommandModifier(e),
    });
    if (result.action === 'none') return;
    e.preventDefault();
    switch (result.action) {
      case 'prev-page':
      case 'next-page':
        setlistNav?.onPageTurn?.();
        setPage(result.page - 1);
        break;
      case 'prev-song':
        setlistNav?.onPrevSong({ arriveAtEnd: !isFollowing, quietToolbar: !isFollowing });
        break;
      case 'next-song':
        setlistNav?.onNextSong({ quietToolbar: !isFollowing });
        break;
      case 'close':
        e.stopPropagation();
        if (metronome.isPlaying) metronome.stop();
        onClose();
        break;
      case 'close-overlay':
        setShowMetronomeOverlay(false);
        break;
      case 'exit-fullscreen':
        void exitFullscreen();
        break;
      case 'toggle-fullscreen':
        void toggleFullscreen();
        break;
      case 'close-modal':
        closeModals();
        break;
      case 'close-modal-and-toggle':
        // #751: Space closes the surface and toggles the metronome.
        closeModals();
        metronome.toggle();
        break;
      case 'toggle-metronome':
        metronome.toggle();
        break;
      case 'swallow':
        break;
    }
  };
  // A layout effect, so the listener is on the window in the same commit that
  // paints the viewer: a passive effect can run after the paint, and an Escape
  // in that gap closed nothing (#1019). The ref's handler is set during render.
  useLayoutEffect(() => {
    const listener = (e: KeyboardEvent) => shortcutHandlerRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const handleKeyChange = useCallback((newKey: string) => {
    setViewKey(newKey);
    onKeyChange?.(newKey);
  }, [onKeyChange]);

  // #753: one tap to the print dialog. The Modern minimal layout (the one
  // print layout since #772) is drawn into the shared print surface from the
  // same print model the paged body shows; nothing opens on screen.
  // #786: the print is the sheet you read, so Your view's barlines and text
  // size go with it, and the phone layout prints portrait.
  // #856: the sheet is drawn to page images first, with the PDF viewer's
  // status toast meanwhile and both Print controls busy.
  const { handlePrint, preparing: printPreparing, status: printStatus, surface: printSurface } = useBarstockPrint({
    chart: printChart,
    title: songTitle,
    updatedAt,
    barlineStyle,
    textStep: pageTextStep,
    phone: phoneLayout,
  });

  // #328: open the user's streaming service searching for this song.
  const handleListen = useCallback(() => {
    window.open(
      buildListenUrl(listenService, buildListenQuery({ title: songTitle, tempoSource })),
      '_blank',
      'noopener,noreferrer',
    );
  }, [listenService, songTitle, tempoSource]);

  // #340: which controls sit in the pill and which fold into ⋯ is decided in
  // viewerToolbarLogic (viewerChromeLayout, the rule both viewers follow);
  // ViewerToolbar only renders it. Each control's own availability gate is
  // unchanged — the layout only moves a control between the pill and ⋯.
  // Only a hosted chart has an address a band mate can open; a chart held in
  // the person's Drive does not.
  const shareLinkUrl = hasShareableAddress(viewKind)
    ? buildSongShareUrl({
        origin: window.location.origin,
        rendition: viewRendition,
        // The derived chords view is the sheet's song: its link opens the sheet
        // (octave and lyrics read) and then the chords view.
        form: derived ? 'lilypond' : 'barstock',
        catalogDefaults: catalogTempo,
        ...(derived ? { view: 'chords' as const } : {}),
      })
    : null;
  const canShareWithBand = groups.length > 0 && canShare;
  const returnToSession = !!onReturnToFollower && showReturnToSession(isFollowing, showFollowerView);
  // The count and the song rows are a setlist's; paging the catalog keeps
  // its keys and swipes and shows neither.
  const songPositionNav = setlistNav && showsSongPosition(setlistNav) ? setlistNav : null;
  const layout = viewerChromeLayout({
    // #660: the pill's budget is the chart region (its right inset is the docked panel), not the window; panelWidth is 0 when not split.
    chartWidth: viewportWidth - panelWidth,
    remPx: rootFontPx,
    keyChip: true,
    inSetlist: !!songPositionNav,
    present: {
      share: canShareWithBand,
      addToSetlist: true,
      listen: true,
      shareLink: !!shareLinkUrl,
      // #742: the Setlist note, behind the #603 reader gate; menu-only.
      bandNote: setlistNote.available,
      sheetMusic: !!onBackToSheet,
      versions: !!onShowVersions,
      returnToSession,
    },
    // The tempo beside the Metronome icon takes one more slot of the row.
    metronomeTempo: metronome.sessionActive,
  });
  // Shared by the pill button and its ⋯ row, so folding it cannot change what it does.
  const handleMetronomeButton = () => {
    const action = metronomeButtonAction(showMetronomeOverlay, metronome.sessionActive, metronomeAutoStart, metronome.tempoLoaded, metronome.catalogBpm);
    switch (action) {
      case 'toggle': metronome.toggle(); break;
      case 'auto-start': metronome.start(); break;
      case 'show-overlay': openSurface('metronome'); break;
    }
  };
  const metronomeIconTone = metronome.isPlaying ? 'text-[rgb(51,179,77)]' : metronome.sessionActive ? 'text-[rgb(255,128,0)]' : 'text-ink-strong';
  const handleDeleteSong = () => {
    if (confirm(deleteConfirmText ?? `Delete "${songTitle}" from the catalog?`)) onDelete?.();
  };
  const toggleShareMenu = () => (showShareMenu ? setShowShareMenu(false) : openSurface('share-menu'));
  // #858: a swipe down closes like the Close button, but never under a menu,
  // modal, panel or the metronome overlay (the button dismisses those first).
  const handleSwipeClose = () => {
    if (swipeCloseBlocked({
      overflowMenu: showOverflowMenu, shareMenu: showShareMenu, addToSetlist: showAddToSetlistModal,
      feedback: showFeedbackModal, metronomeOverlay: showMetronomeOverlay,
      chartOptions: chartOptionsOpen, notePanel: setlistNote.open,
    })) return;
    if (metronome.isPlaying) metronome.stop();
    onClose();
  };
  // #658: Close dismisses an open metronome first (its own pointerdown
  // listener does this for a tap and eats the click; this covers the keyboard,
  // where Enter/Space fire no pointerdown), then Chart Options (defensive: its
  // scrim, fixed inset-0 z-50, covers this z-30 toolbar in a real browser),
  // and only then closes the chart.
  const handleCloseTap = () => {
    switch (closeTapAction({ metronomeOverlay: showMetronomeOverlay, chartOptions: chartOptionsOpen })) {
      case 'dismiss-metronome':
        setShowMetronomeOverlay(false);
        return;
      case 'dismiss-chart-options':
        setShowChartOptionsModal(false);
        return;
      case 'close':
        if (metronome.isPlaying) metronome.stop();
        onClose();
    }
  };

  // #830: the follower view covers this viewer. Inert takes its controls out
  // of the tab order and out of Space/Enter activation; this effect drops the
  // focus already inside. It runs after useMenuKeyboard's cleanup, which would
  // otherwise hand focus back to the hidden ⋯ trigger.
  useEffect(() => {
    if (!covered) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && containerRef.current?.contains(active)) active.blur();
  }, [covered]);

  // A surface that covers the viewer (the versions chooser, the Groove Sync
  // follower view) renders outside this root, so it would sit behind a
  // fullscreen viewer: leave fullscreen so it can be seen.
  useEffect(() => {
    if (covered) void exitFullscreen();
  }, [covered, exitFullscreen]);

  return (
    <div
      ref={containerRef}
      inert={covered || undefined}
      data-ground="studio"
      data-testid="barstock-viewer-root"
      // The root is the element that goes fullscreen. The browser pins a
      // fullscreen element to the screen edges, so the docked inset (#660)
      // and the safe-area padding live on the chart region inside it. #1142:
      // the strip under the status bar is this root's own opaque ground
      // (bg-deep): the region pads it and paints nothing, and nothing with a
      // backdrop-filter may sit in it. The toolbar pill sits below the strip
      // and carries no blur. The PDF viewer keeps the same strip.
      className="fixed inset-0 z-40 bg-deep print:static print:block print:bg-white"
    >
      <PedalKeySink enabled={!covered && !modalOpen} />
      {/* #660: the chart region, as the PDF viewer's pdf-chart-region.
          Everything that belongs to the chart (the toolbar, the badge, the
          page, the dock, the beat visuals, the floating control) lives inside
          it, so a docked panel on the right pushes all of it left by the
          region's right inset. #728: on a phone the in-flow children (the page
          body, the dock) stay inside the safe area, so a notch or the status
          bar never covers a column once the toolbar has faded (`index.html`
          sets viewport-fit=cover); the body measures its own box, so the inset
          sits here, outside it. The toolbar and the badge are absolute and set
          their own place below the safe area. No layer and no background: the
          region makes no stacking context (the toolbar's z-30 and Chart
          Options' z-50 still meet in the root's), and the root's ground shows
          through it. */}
      <div
        data-testid="barstock-chart-region"
        className={`absolute inset-0 flex flex-col pt-[env(safe-area-inset-top)] print:static print:block print:pt-0${
          phoneLayout ? ' pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]' : ''
        }`}
        style={split ? { right: panelWidth } : undefined}
      >
      {/* No title in the chrome (the shared pill has no top-left cluster,
          ruled 2026-12-08 round 2): the page's own header (songbookLayout's
          SongbookHeader) is the one h1, in the paged view and the chords view. */}

      {/* The toolbar (ViewerToolbar, shared with the PDF viewer): the setlist
          count, the pill and Close, floating top right over the page. Hidden
          when printing, auto-hidden after inactivity (#469). The pill and the
          count take viewer-pill-ink on their own white tint on every ground. */}
      <ViewerToolbar
        testIdPrefix="barstock"
        layer="z-30"
        visible={showToolbar}
        onInteract={extendToolbarLinger}
        layout={layout}
        count={songPositionNav ? { n: songPositionNav.currentIndex + 1, of: songPositionNav.totalSongs } : null}
        songNav={songPositionNav ? { onPrev: () => songPositionNav.onPrevSong(), onNext: () => songPositionNav.onNextSong() } : null}
        // The key chip opens Chart Options; its slot is reserved, so it never folds into ⋯ (#737).
        keyChip={{
          chip: splitKeyLabel(formatKey(displayKey)),
          tooltip: keyChipTooltip(null),
          onOpen: () => openSurface('chart-options'),
        }}
        // #825: Return to a minimized Groove Sync session, before Share. It
        // brings the follower view up over this viewer, which stays open.
        returnToSession={returnToSession && onReturnToFollower ? { leaderName, onReturn: onReturnToFollower } : null}
        sessionRows={sessionRows}
        // Groove Sync Share, on every chart (#683): a Drive-held chart goes
        // out by reference. #309: click-latched, never hover; an outside tap
        // (the data-share-menu effect) or Escape closes it.
        share={canShareWithBand ? {
          open: showShareMenu,
          onToggle: toggleShareMenu,
          onOpenFromMenu: () => openSurface('share-menu'),
          isLeading,
          leadingGroupName: leadingGroup?.name ?? null,
          panel: (anchor) => (
            <ViewerSharePanel
              anchor={anchor}
              isLeading={isLeading}
              leadingGroupName={leadingGroup?.name ?? null}
              followers={followers}
              groups={groups}
              onShare={handleShare}
              onStop={() => { stopSharing(); setShowShareMenu(false); }}
            />
          ),
        } : null}
        metronome={{ onPress: handleMetronomeButton, sessionActive: metronome.sessionActive, iconTone: metronomeIconTone, bpm: metronome.bpm, onOpenOptions: () => openSurface('metronome') }}
        print={{ onPress: handlePrint, disabled: printPreparing, busy: printPreparing }}
        addToSetlist={{ onOpen: () => openSurface('add-to-setlist'), expanded: showAddToSetlistModal }}
        menu={{
          open: showOverflowMenu,
          onToggle: () => (showOverflowMenu ? setShowOverflowMenu(false) : openSurface('overflow-menu')),
          onClose: () => setShowOverflowMenu(false),
          triggerRef: overflowTriggerRef,
          panelRef: overflowMenuRef,
          // #267 P3: say where this chart came from — it was converted from
          // the engraved score, not authored, and can't be edited here.
          header: derived ? (
            <div className="px-3 py-2 border-b border-line text-ink-dim">
              <div className="text-[10px] uppercase tracking-wide">Auto-converted</div>
              {chordsFromCurrentVersion && (
                <p className="mt-1 max-w-[16rem] text-xs leading-snug">{chordsViewCopy.fromCurrentVersion}</p>
              )}
            </div>
          ) : undefined,
        }}
        menuItems={{
          listen: { label: 'Listen', icon: PiHeadphonesFill, onPress: handleListen },
          shareLink: shareLinkUrl
            ? { label: 'Share link', icon: PiLinkBold, onPress: () => { void shareSongLinkAction.share(songTitle, shareLinkUrl); } }
            : undefined,
          bandNote: (rowClass, closeMenu) => (
            <SetlistNoteMenuItem
              note={setlistNote}
              className={rowClass}
              onOpen={() => {
                closeMenu();
                openSurface('note-panel');
              }}
            />
          ),
          sheetMusic: onBackToSheet ? { label: 'Sheet music', icon: PiMusicNotesFill, onPress: onBackToSheet } : undefined,
          versions: onShowVersions ? { label: versionsCopy.menuRow, icon: PiStackBold, onPress: onShowVersions } : undefined,
        }}
        tail={{
          // Shown only where the browser offers element fullscreen
          // (ViewerToolbar reads document.fullscreenEnabled; an iPhone has none).
          fullscreen: { active: isFullscreen, onToggle: toggleFullscreen },
          download: null,
          editDetails: null,
          editSongs: null,
          removeBook: null,
          // #391: no Send feedback while following a Groove Sync leader.
          feedback: isFollowing ? null : () => openSurface('feedback'),
          delete: canDelete ? { label: 'Delete song', onDelete: handleDeleteSong } : null,
        }}
        onClose={handleCloseTap}
      >
        {/* #693: portaled out of the toolbar, as the PDF viewer does. Inline,
            the old band's backdrop-filter made the modal's fixed backdrop
            cover only the band, and the toolbar's ink scope re-pointed the
            modal's ink (the pill's viewer-pill-ink would too). On the
            floating host it is the same modal the PDF viewer shows. The
            auto-hide guard keys on state, not the DOM, so it still holds the
            toolbar open while this is up. */}
        {showAddToSetlistModal && createPortal(
          <div data-ground="studio" className="relative z-[85]">
            <AddToSetlistModal
              songTitle={songTitle}
              songID={songID}
              chartId={chartId}
              rendition={viewRendition}
              catalogTempo={catalogTempo}
              currentSetlist={setlistNav?.setlistId && setlistNav.itemId ? { setlistId: setlistNav.setlistId, itemId: setlistNav.itemId } : null}
              onClose={() => setShowAddToSetlistModal(false)}
            />
          </div>,
          floatingSurfaceHost(document)
        )}

        {/* The Setlist note panel (#742): portaled to the floating host like
            the modal above, for the same reasons; a sibling of whichever
            trigger opened it (#611). */}
        <SetlistNotePanel note={setlistNote} songTitle={songTitle} />
      </ViewerToolbar>

      {/* Song note badge: a quiet mark, always there while the song has a
          setlist note; a tap opens the whole note in a card under it. Read-only.
          Top left at VIEWER_NOTE_BADGE_PLACE, as in the PDF viewer. One layer
          under the toolbar (z-20 under z-30, as the PDF viewer's z-[60] under
          z-[70]). The card opens 8 px below the pill's bottom line at every
          width (BADGE_CARD_TOP_CLASS), so the toolbar row never covers it.
          Under 390 px the mark slips under the pill while the toolbar shows;
          awaits a ruling. */}
      <div
        data-testid="barstock-note-badge"
        className="absolute z-20 print:hidden"
        style={VIEWER_NOTE_BADGE_PLACE}
      >
        <SongNoteBadge
          band={gigNote.target ? gigNote.note : null}
          docId={annotationDocId({ songID, title: songTitle })}
          gigTargetKey={
            gigNote.target
              ? gigNoteTargetKey(gigNote.target.setlistId, gigNote.target.itemId)
              : null
          }
          // The editor is the note panel; the badge would otherwise sit
          // beside it redrawing itself on every autosave (#742).
          suppressed={setlistNote.open}
          warned={setlistNote.warning}
        />
      </div>

      {/* Chart content: one page at a time. Keyed by song so the body's page
          anchor starts fresh for each new song and survives key and text-size
          changes within one. */}
      <BarstockPagedBody
        key={songID ?? songTitle}
        chart={printChart}
        barlineStyle={barlineStyle}
        textStep={pageTextStep}
        updatedAt={updatedAt}
        page={page}
        onPageChange={handleBodyPage}
        onNumPages={handleNumPages}
        onEdgeSwipe={handleEdgeSwipe}
        onSwipeClose={handleSwipeClose}
        markedRow={markedRow}
        onRowTap={rowsArmable ? handleRowTap : undefined}
        followMeasure={pagedMeasure}
        phone={phoneLayout}
        showIndicator={!phoneLayout}
        onLetterboxChange={setPagedLetterbox}
        largeControlBand
        viewportWidth={viewportWidth}
        viewportHeight={viewportHeight}
        // #1087: the chords view of a LilyPond chart draws square rows.
        squareRows={!!derived}
      />

      <PageCountToast {...pageCountToast} />

      {/* Beat visual feedback — hidden when printing */}
      <div className="print:hidden">
        <BeatPulseOverlay
          isPlaying={metronome.visualActive}
          currentBeat={metronome.currentBeat}
          bpm={metronome.bpm}
          visualIntensity={metronome.visualIntensity}
        />
        <BeatIndicatorDots
          isPlaying={metronome.visualActive}
          currentBeat={metronome.currentBeat}
          beatsPerMeasure={metronome.beatsPerMeasure}
          bpm={metronome.bpm}
          visualIntensity={metronome.visualIntensity}
        />
        <CountInOverlay
          isCountingIn={metronome.isCountingIn}
          countInBars={metronome.countInBars}
          beatsPerMeasure={metronome.beatsPerMeasure}
          currentCountInBeat={metronome.currentCountInBeat}
        />
      </div>

      {/* #728 phone dock: a strip under the page holding the page indicator
          and, while a metronome session is live, its floating control. In
          flow, so neither ever covers a chord row: the body shrinks and
          re-lays through its ResizeObserver, staying on the same measure. */}
      {phoneLayout && (
        <div
          data-testid="barstock-phone-dock"
          className="shrink-0 flex items-center justify-between gap-3 px-3 py-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] print:hidden"
        >
          <div
            data-testid="barstock-page-indicator"
            className={`${numPages > 1 ? 'text-lg' : 'text-xs'} font-medium text-ink-muted tabular-nums`}
          >
            {pageIndicatorText(shownPage + 1, numPages)}
          </div>
          {metronome.sessionActive && !showMetronomeOverlay && (
            <MetronomeFloatingControl
              state={metronome}
              onExpand={() => openSurface('metronome')}
              ground="dock"
            />
          )}
        </div>
      )}

      {/* Metronome floating control — hidden when printing */}
      {!phoneLayout && metronome.sessionActive && !showMetronomeOverlay && (
        <div
          data-testid="metronome-floating-control-anchor"
          className="fixed z-50 print:hidden"
          // Beside a docked Chart Options column, not under it (#660;
          // panelWidth is 0 when not split), half an inch further in on a
          // portrait iPad so the options caret is not flush with the edge
          // (#823), and larger and 32px in from the corner on a wide
          // landscape screen (`floatingControlPlacement`).
          style={{ right: panelWidth + controlPlacement.right, bottom: controlPlacement.bottom }}
        >
          {/* #710: over the sheet's reserved band when the page reaches it
              (landscape, a 768×1024 iPad), over the dark letterbox when a
              portrait page is shorter than the body (current iPads); the
              ink follows (`pagedControlGround`). */}
          <MetronomeFloatingControl
            state={metronome}
            onExpand={() => openSurface('metronome')}
            ground={pagedControlGround(pagedLetterbox, controlPlacement)}
            size={floatingControlSize(viewportWidth, viewportHeight)}
          />
        </div>
      )}

      {/* Another chart loading in place of this one (a version swap), as the PDF viewer's transition. Under the
          toolbar (z-30), so Close stays in reach; the live region below says it to a screen reader. No backdrop-blur:
          iPadOS 26 blurs the strip under the status bar in the installed app wherever one sits (#1142, #1143). */}
      {isTransitioning && (
        <div aria-hidden="true" data-testid="barstock-transition" className="absolute inset-0 bg-black/80 z-20 flex items-center justify-center print:hidden">
          <div className="text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto mb-4"></div>
            {transitionLabel && <p className="text-ink-muted">{transitionLabel}</p>}
          </div>
        </div>
      )}
      {/* Always mounted, so the words are announced when they arrive. */}
      <p role="status" data-testid="viewer-transition-status" className="sr-only">{isTransitioning ? (transitionLabel ?? '') : ''}</p>
      </div>
      {/* End of the chart region. The panels below float over it, or dock
          beside it (#660, `docked`); they are fixed, so the region's inset
          does not move them. */}

      {showMetronomeOverlay && (
        <MetronomeOverlay
          state={metronome}
          songTitle={songTitle}
          songID={songID}
          docked={split}
          previewSettings
          onClose={() => setShowMetronomeOverlay(false)}
        />
      )}

      {chartOptionsOpen && (
        <ChartOptionsModal
          songTitle={songTitle}
          songID={songID}
          availableOptions={{ toggles: [], choices: {} }}
          isBarstock
          hasLyrics={hasLyrics}
          currentTempoBpm={tempoBpm}
          defaultTempoBpm={defaultTempoBpm ?? null}
          defaultConcertKey={chartDefaultKey}
          barstock={{ viewKey, defaultKey: chartDefaultKey, onKeyChange: handleKeyChange, timeSignature, ...(writtenKeyActive ? { writtenKey: displayKey } : {}) }}
          yourView={{
            barlineStyle, onBarlineStyleChange: handlePagedBarlines, textStep: pageTextStep, onTextStepChange: handlePagedTextStep,
            chordNames: { choice: chordNames, available: numeralsAvailable, onChange: handleChordNames },
            lyrics: chordsViewLyrics,
          }}
          onUpdateRendition={onUpdateRendition ?? (async () => {})}
          onClose={() => setShowChartOptionsModal(false)}
          docked={split}
        />
      )}

      {/* #856: print preparation status, as the PDF viewer shows it. */}
      {printStatus && (
        <div className={`${TOAST_DOCK} z-[90] print:hidden`}>
          <Toast tone={printStatus.kind === 'error' ? 'danger' : 'ink'}>{printStatus.text}</Toast>
        </div>
      )}
      {notice && !printStatus && (
        // pointer-events-none: the notice is text only, and on a phone the
        // dock sits over the Chart Options modal's buttons; taps go through.
        <div data-testid="setlist-notice-dock" className={`${TOAST_DOCK} z-[90] print:hidden pointer-events-none`}>
          <Toast tone={notice.tone}>{notice.text}</Toast>
        </div>
      )}
      <ShareLinkStatusDock status={shareSongLinkAction.status} onDismissManual={shareSongLinkAction.dismissManual} />
      {printSurface}

      {showFeedbackModal && <FeedbackModal onClose={() => setShowFeedbackModal(false)} />}
    </div>
  );
}
