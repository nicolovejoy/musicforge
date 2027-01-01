import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { calculateOptimalScale as calcScale, keyboardAction, normalizeViewerKey, metronomeButtonAction, pageForOrientation, arrivalPage, pageOnReturnToPortrait, rotationMemoAfterPageChange, type RotationMemo, pageIndicatorText, shouldShowPageIndicator, NAV_HIDE_MS, NAV_INTERACT_EXTEND_MS, rangePageCount, docPageOf, songPagesActions, showsEditSongsRow, shouldRefitOnResize, retryStep, refreshBroughtNothing } from './pdfViewerLogic';
import { floatingSurfaceHost, openViewerSurface, swallowNextClick, type ViewerSurface, type ViewerSurfaceSetters } from './metronomeDismissLogic';
import { useCloseSurfacesOnCover } from '@/hooks/useCloseSurfacesOnCover';
import { classifyViewerTap, toolbarOpensHidden } from './toolbarVisibilityLogic';
import { broadcastPagesPerView, chartTapAction, pdfPagesPerView, splitLayout, type SplitSurface } from './viewerSplitLogic';
import { useViewerChrome } from '@/hooks/useViewerChrome';
import { usePageCountToast } from '@/hooks/usePageCountToast';
import { PageCountToast } from './PageCountToast';
import { SHOWN_AS_LAST_SAVED } from './offlineLastSavedCopy';
import { swipeCloseBlocked, swipeCloses } from './barstockPagedLogic';
import { Document, Page, pdfjs } from 'react-pdf';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PiXBold, PiCaretLeftBold, PiCaretRightBold, PiDownloadSimpleFill, PiBroadcastFill, PiUserFill, PiGridFourBold, PiHeadphonesFill, PiLinkBold, PiPencilSimpleBold, PiStackBold, PiListBulletsBold, PiTrashBold } from 'react-icons/pi';
import pdfDetailsCopy from '@/content/pdfDetails.json';
import versionsCopy from '@/content/songVersions.json';
import manySongsPdfCopy from '@/content/manySongsPdf.json';
import pdfViewerCopy from '@/content/pdfViewer.json';
import removeBookCopy from '@/content/removeBook.json';
import { closeTapAction, showsSongPosition, viewerChromeLayout, VIEWER_CHROME_BACKDROP, VIEWER_NOTE_BADGE_PLACE } from '@/utils/viewerToolbarLogic';
import { ViewerToolbar, type ViewerToolbarProps } from './ViewerToolbar';
import { ViewerSharePanel } from './ViewerSharePanel';
import { useViewportWidth, useViewportHeight, useRootFontPx } from '@/hooks/useViewportWidth';
import { keyChipParts, keyChipTooltip } from '@/utils/keyChipLogic';
import type { PdfMetadata, SetlistNavigation } from '@/types/app';
import type { ChartRendition } from '@/types/chartRendition';
import { formatPageRange } from '@/types/chartRef';
import type { Instrument } from '@/types/catalog';
import { formatKey } from '@/types/catalog';
import { downloadPdfBlob } from '@/services/pdfDownload';
import { reportPdfLoadOk } from '@/services/telemetry';
import { songPdfFilename } from '@/utils/pdfFilenameLogic';
import { canSharePdfFile, buildPdfShareFile, isUserCancelledShare } from '@/lib/webShareLogic';
import { sameKey } from '@/utils/keyMode';
import { keyChangeCapsuleLabel, keyChangeCapsuleRemainingMs, chartOpenCapsuleLabel, CHART_OPEN_CAPSULE_MS } from '@/utils/keyChangeCapsuleLogic';
import { KeyChangeCapsule } from './KeyChangeCapsule';
import { VIEWER_BELOW_PILL_TOP_CLASS } from './joinBadgeLogic';
import { ChartOptionsModal } from './ChartOptionsModal';
import { AddToSetlistModal } from './AddToSetlistModal';
import { FeedbackModal } from './FeedbackModal';
import { useMetronome, MetronomeOverlay, MetronomeFloatingControl } from './Metronome';
import { floatingControlPlacement, floatingControlSize } from './metronomeControlLogic';
import { BeatPulseOverlay } from './BeatPulseOverlay';
import { BeatIndicatorDots } from './BeatIndicatorDots';
import { useMetronomePreviewOnOpen } from '@/hooks/useMetronomePreviewOnOpen';
import { CountInOverlay } from './CountInOverlay';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { buildListenQuery, buildListenUrl, firstPresetSinger } from '@/utils/listenLink';
import { useGroups } from '@/contexts/GroupsContext';
import { useGrooveSync } from '@/contexts/GrooveSyncContext';
import type { CatalogTempo } from '@/types/renditionCodec';
import { resolveLayout } from '@/utils/chartLayout';
import { pdfLeaderSong } from '@/utils/grooveSyncLeaderSongLogic';
import { capabilitiesOf, holdingKindOfView } from '@/types/songFormat';
import { leaderShareIdentity } from '@/utils/grooveSyncHelpers';
import { capturesArrowKeys } from '@/utils/textEntry';
import { PedalKeySink } from './PedalKeySink';
import { hasCommandModifier } from '@/utils/keyModifiers';
import { spaceActivatesFocusedControl } from './focusModalityLogic';
import { useFocusModality } from '@/hooks/useFocusModality';
import { useMenuKeyboard } from '@/hooks/useMenuKeyboard';
// #296: the private ("Mine") note tier is hidden — SongNote is no longer
// rendered here; the band GigNote is the only note surface, in the shared
// SetlistNoteSurface (#742).
import { SetlistNoteMenuItem, SetlistNotePanel } from './SetlistNoteSurface';
import { setlistNoteResetKey } from './setlistNoteLogic';
import { SongNoteBadge } from './SongNoteBadge';
import { annotationDocId } from '@/services/songAnnotationsLogic';
import { useGigNote } from '@/hooks/useGigNote';
import { useSetlistNotePanel } from '@/hooks/useSetlistNotePanel';
import { gigNoteTargetKey } from '@/services/gigNotesLogic';
import { useWakeLock } from '@/hooks/useWakeLock';
import { useViewerFullscreen } from '@/hooks/useViewerFullscreen';
import { Toast } from './ui/Toast';
import { ShareLinkStatusDock } from './ShareLinkStatusDock';
import { useShareSongLink } from '@/hooks/useShareSongLink';
import { buildSongShareUrl, hasShareableAddress } from '@/utils/shareSongLinkLogic';
import { TOAST_DOCK } from './ui/toastDock';
import { usePdfPrint } from './print/usePdfPrint';
import { showReturnToSession } from '@/utils/grooveSyncReturnLogic';

// Set up worker - use local import for Vite
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

interface PDFViewerProps {
  pdfUrl: string;
  metadata?: PdfMetadata | null;
  setlistNav?: SetlistNavigation | null;
  /** Book-style page back: this chart was reached by paging back; open it on its last view. */
  arriveAtEnd?: boolean;
  /** Called once the viewer has applied (or, following, dropped) `arriveAtEnd`. */
  onArrivalConsumed?: () => void;
  /** A key, pedal or swipe opened this chart: the toolbar starts hidden. Read on mount only, so it matters when the chart opens in this viewer from the other one. */
  quietToolbar?: boolean;
  isTransitioning?: boolean;
  /** The words under the transition spinner; "Loading next song..." when absent. */
  transitionLabel?: string;
  onClose: () => void;
  instrument?: Instrument;
  /** ChartOptionsModal path — dispatches a rendition patch through the hook. */
  onUpdateRendition?: (patch: Partial<ChartRendition>) => Promise<void>;
  /** The viewer's ONE rendition — key, octave, tempo, time signature, lyrics
   *  language, chart options. App passes songViewer.viewer.rendition. Absent
   *  in bare renders (tests), where it is derived from metadata at octave 0.
   *  Rendition propagation review, fix 1: there is no second copy of any of
   *  these to go stale. */
  rendition?: ChartRendition;
  /** The song's catalog tempo / time signature as App resolves them from the
   *  catalog entry. Add to Setlist does not store a rendition tempo equal to
   *  them as an override. Absent (no catalog entry): nothing is stripped. */
  catalogTempo?: CatalogTempo;
  /** Canonical `publisher/song-id` of this chart, when its holding has one; written onto rows Add to Setlist creates and broadcast to Groove Sync. */
  chartId?: string;
  /** An uploaded PDF's file hash, when App knows it; written onto rows Add to Setlist creates (chart import Phase 3, Part B). */
  pdfSha256?: string;
  /** An uploaded PDF's own key in API form, when App knows it; written onto rows Add to Setlist creates, beside the hash. */
  pdfKey?: string;
  /** A song's pages of a PDF with many songs (`7-12`), when App knows them; written onto rows Add to Setlist creates, beside the hash. */
  pdfPages?: string;
  /** The open chart's version (sha256), when its holding has one; broadcast to Groove Sync with the chart id (#683). */
  chartVersion?: string;
  /** The hosted twin a Drive-won row names (render switch only): a leader shares the chart as that hosted song (Task 2.10). */
  hostedTwin?: { song_id: string | null; title: string; chart_sha256?: string };
  /** Asked for a fresh URL when a blob: URL went stale. Resolving `false`
   *  says none is coming, and the viewer shows its error screen with Retry. */
  onRefresh?: () => unknown;
  /** #267 P3 chart switcher, #1087 chords view — passed only when the chart
   *  can have a form file (a hosted chart with its Core's hash), so the row
   *  appears exactly when there is something to switch to. */
  onOpenChordChart?: () => void;
  /** #1087: the chords view's form file is being fetched; the Chord chart row
   *  is disabled until it answers, as Print is while it prepares. */
  chordChartBusy?: boolean;
  /** #391: hides the ⋯ menu's "Send feedback" row while the viewer is
   *  rendering during a Groove Sync follow (ruling 4). */
  isFollowing?: boolean;
  /** #179: the Groove Sync session rows for ⋯ (App builds them). */
  sessionRows?: ViewerToolbarProps['sessionRows'];
  /** #825: with `isFollowing`, whether the follower view is up. Minimized
   *  (false), the row carries Return to the session before Share. */
  showFollowerView?: boolean;
  /** #830: the follower view is up over this viewer; its key and click
   *  routers do nothing. App passes `isFollowing && showFollowerView`. */
  covered?: boolean;
  /** #825: the session leader's name, for Return's label. */
  leaderName?: string;
  /** #825: brings the follower view back over this viewer. */
  onReturnToFollower?: () => void;
  /** #718: present only when App's viewerDeletePlan says this chart may be
   *  deleted (a Drive-held PDF or LilyPond chart). Renders a ⋯ row. */
  onDelete?: () => void;
  /** #718: the confirm question for that row, from the same plan. */
  deleteConfirmText?: string;
  /** Chart import Phase 1: present only for an uploaded PDF App lets the person edit. Renders a ⋯ row. */
  onEditDetails?: () => void;
  /** Chart import's contents editor: present only for an uploaded PDF App lets the person edit; shown too when the PDF
   *  has more than one page or the chart is a song of a PDF with many songs (showsEditSongsRow). Renders a ⋯ row. */
  onEditSongs?: () => void;
  /** Present only when the open chart is a song of a PDF with many songs App lets the person remove whole
   *  (removeBookOffer). Renders a ⋯ row directly under Edit songs, on the same test (showsEditSongsRow). */
  onRemoveBook?: () => void;
  /** The confirm question for that row (removeBookConfirmText). */
  removeBookConfirmText?: string;
  /** The open chart's song has two or more versions here (App decides when). Adds "Versions" to ⋯. */
  onShowVersions?: () => void;
  /** #886: the setlist write outcome toast; the print status wins if both exist. */
  notice?: { text: string; tone: 'ink' | 'danger' } | null;
}

export function PDFViewer({ pdfUrl, metadata, setlistNav, isTransitioning, transitionLabel, onClose, instrument, onUpdateRendition, rendition, catalogTempo, chartId, pdfSha256, pdfKey, pdfPages, chartVersion, hostedTwin, onRefresh, onOpenChordChart, chordChartBusy, isFollowing, sessionRows, showFollowerView, covered, leaderName, onReturnToFollower, onDelete, deleteConfirmText, onEditDetails, onEditSongs, onRemoveBook, removeBookConfirmText, onShowVersions, notice, arriveAtEnd, onArrivalConsumed, quietToolbar }: PDFViewerProps) {
  const coveredRef = useRef(!!covered);
  coveredRef.current = !!covered;
  // Book-style page back: read by the load callbacks, which may be built in an earlier render.
  const arriveAtEndRef = useRef(!!arriveAtEnd);
  arriveAtEndRef.current = !!arriveAtEnd;
  const onArrivalConsumedRef = useRef(onArrivalConsumed);
  onArrivalConsumedRef.current = onArrivalConsumed;
  const pdfUrlRef = useRef(pdfUrl);
  pdfUrlRef.current = pdfUrl;
  // Rendition propagation review, fix 1: the one rendition this viewer shows.
  // Memoised so a bare render (no `rendition` prop) keeps a stable identity.
  const viewRendition = useMemo<ChartRendition>(
    () => rendition ?? { title: metadata?.songTitle ?? '', concertKey: metadata?.key ?? '', octaveOffset: 0 },
    [rendition, metadata?.songTitle, metadata?.key],
  );
  // The loaded document's own page count. The viewer counts `numPages`: one
  // song of a PDF with many songs shows only its page range, as pages 1 to n
  // (swipe, landscape pairs, the page count toast and Groove Sync all count
  // these), each drawn from the document page `docPageOf` names.
  const [docPages, setDocPages] = useState<number>(0);
  const pageRange = metadata?.pageRange;
  const numPages = rangePageCount(pageRange, docPages);
  // A range wholly past the PDF's end (a contents file edited by hand): said, not a blank viewer.
  const pagesMissing = !!pageRange && docPages > 0 && numPages === 0;
  // A song with no pages has nothing to print, add to a setlist or share.
  const pagesActions = songPagesActions(pagesMissing);
  // #883: the URL whose document `numPages` counts. The reset effect below
  // zeroes docPages (so numPages) one commit after pdfUrl changes, so the page-count toast
  // reads the count only once it belongs to the URL on screen.
  const [countedUrl, setCountedUrl] = useState<string | null>(null);
  const [scale, setScale] = useState(1.5);
  const [showChartOptionsModal, setShowChartOptionsModal] = useState(false);
  // #389: transient confirmation after a key pick. Re-arming resets the
  // window rather than stacking a second timer.
  const [keyChangeLabel, setKeyChangeLabel] = useState<string | null>(null);
  const keyChangeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Each capsule shown takes the next number, so an older pick's render settling cannot hide a newer capsule.
  const keyChangePickRef = useRef(0);
  useEffect(() => () => {
    if (keyChangeTimerRef.current) clearTimeout(keyChangeTimerRef.current);
    keyChangePickRef.current += 1;
  }, []);
  // A setlist page-through reuses this viewer: when the song changes, the
  // previous song's "Changing key to ..." words go with it, and its render
  // settling later arms nothing. Holds a ref of the identity so first mount
  // (and the StrictMode double-invoke) does nothing; the new song's own
  // chart-open capsule is set afterwards, from a microtask.
  const capsuleSongIdentity = `${metadata?.songID ?? ''}::${metadata?.songTitle ?? ''}`;
  const capsuleSongRef = useRef(capsuleSongIdentity);
  useEffect(() => {
    if (capsuleSongRef.current === capsuleSongIdentity) return;
    capsuleSongRef.current = capsuleSongIdentity;
    keyChangePickRef.current += 1;
    if (keyChangeTimerRef.current) clearTimeout(keyChangeTimerRef.current);
    setKeyChangeLabel(null);
  }, [capsuleSongIdentity]);
  // #753: Print goes straight to the print dialog (usePdfPrint): the pages
  // are drawn at 200 dpi into the shared print surface, with a status toast
  // while they are drawn or when that fails. No new tab, never a blob: URL in
  // window.open; the toolbar button and its ⋯ row both call handlePrint.
  const { handlePrint, preparing: printPreparing, status: printStatus, surface: printSurface, setDocument: setPrintDocument } = usePdfPrint(pdfUrl, pageRange);
  // #396: tracks the key most recently applied by a pick. `metadata.key` is
  // a prop driven by the parent's async PDF-generation state — it lags a
  // pick until the new render lands — so a fast re-pick of the key that was
  // current *before* the in-flight pick compared falsely against the still-
  // stale metadata.key and showed no capsule. Seeded from metadata.key and
  // resynced whenever it changes (song navigation, Groove Sync follow,
  // generation landing); updated eagerly on every pick, before the async
  // onUpdateRendition call, mirroring the retired iOS app's `visibleChartViewKey`
  // (PDFViewerView.swift:636), which has no such lag because its
  // `concertKey` is local view state updated synchronously.
  const lastAppliedKeyRef = useRef<string | null>(metadata?.key ?? null);
  useEffect(() => {
    lastAppliedKeyRef.current = metadata?.key ?? null;
  }, [metadata?.songID, metadata?.songTitle, metadata?.key]);
  // What this chart can do, from the holding capability table. The PDF viewer
  // knows its chart by the two flags on its metadata.
  const viewKind = holdingKindOfView({ uploaded: metadata?.uploaded, driveLilypond: metadata?.driveLilypond });
  const viewCaps = capabilitiesOf(viewKind);
  // #683: what Groove Sync says about this chart besides its rendition. An
  // uploaded PDF goes out as `'pdf'` (nothing to transpose), everything else
  // this viewer shows as `'standard'`; the reference fields (chart id, version,
  // user-held mark) come from the one helper the BarStock viewer uses too.
  const shareSource = viewKind === 'drive:pdf' ? 'pdf' : 'standard';
  // Render on device (Task 2.10): a Drive-won chart goes out as its hosted
  // twin, under the twin's title; every other chart as before.
  const shareIdentity = useMemo(
    () => leaderShareIdentity({ kind: viewKind, title: viewRendition.title, chartId, version: chartVersion, hostedTwin }),
    [viewKind, viewRendition.title, chartId, chartVersion, hostedTwin],
  );
  const chartWire = shareIdentity.wire;
  const shareRendition = useMemo<ChartRendition>(
    () => (shareIdentity.title === viewRendition.title ? viewRendition : { ...viewRendition, title: shareIdentity.title }),
    [viewRendition, shareIdentity.title],
  );
  // #452: on chart open, say which key the chart is in and why it differs
  // from the concert key Browse listed ("Concert F — G for trumpet"). Keyed
  // on song identity held in a ref, so a setlist page-through (which reuses
  // this viewer) announces each song once while a key pick on the same song
  // is left to the #389 capsule in onUpdateRenditionWithCapsule. Shares that
  // capsule's state and timer: a pick inside the two-second window replaces
  // this label rather than stacking a second capsule.
  //
  // The identity check and the arm are deferred to a microtask rather than
  // run synchronously in the effect body. React StrictMode double-invokes
  // mount effects in dev (mount → cleanup → mount again, synchronously,
  // before this component's first paint) and that cleanup pass includes the
  // unmount-only effect above (keyChangeTimerRef's clearTimeout) even though
  // it's meant only for a real unmount — so a timer armed synchronously here
  // on the first invocation gets silently cancelled by that pass, and the
  // capsule would show but never auto-hide. Queuing the work lets both
  // double-invoke passes finish (net effect: two microtasks queued with the
  // same captured identity, ref/state touched by neither until the queue
  // drains) before anything reads or writes openCapsuleSongRef/keyChangeLabel,
  // so exactly one real timer gets armed. Same idiom as dispatchAction's
  // queueMicrotask latch in useSongViewer.ts for the same class of issue.
  const openCapsuleSongRef = useRef<string | null>(null);
  useEffect(() => {
    // Uploaded PDFs (#drv) have no key, no transposition, nothing to capsule.
    if (!viewCaps.transposable) return;
    if (!metadata?.key || !instrument) return;
    const key = metadata.key;
    const inst = instrument;
    const songIdentity = `${metadata.songID ?? ''}::${metadata.songTitle ?? ''}`;
    // Cancel flag closes a second race: a REAL unmount between the effect
    // running and the microtask draining would otherwise let the microtask
    // arm a fresh 2000ms timer and call setKeyChangeLabel on a dead
    // component (the unmount cleanup above has already fired by then, so
    // there's nothing left to clear it). This doesn't weaken the StrictMode
    // fix above: under the dev double-invoke, pass 1's microtask is
    // cancelled by the simulated cleanup exactly like a real unmount would
    // cancel it, and pass 2's microtask (cancelled = false) is the one that
    // arms.
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (openCapsuleSongRef.current === songIdentity) return;
      openCapsuleSongRef.current = songIdentity;
      const label = chartOpenCapsuleLabel(key, inst);
      if (!label) return;
      if (keyChangeTimerRef.current) clearTimeout(keyChangeTimerRef.current);
      setKeyChangeLabel(label);
      keyChangePickRef.current += 1;
      keyChangeTimerRef.current = setTimeout(() => setKeyChangeLabel(null), CHART_OPEN_CAPSULE_MS);
    });
    return () => { cancelled = true; };
  }, [metadata, instrument, viewCaps.transposable]);
  const [showOverflowMenu, setShowOverflowMenu] = useState(false);
  // #309: was a hover-only dropdown (dead 4px band between trigger and panel);
  // now a click-to-open backdrop modal, matching Chart Options and the key
  // pickers — no pointer-position-dependent visibility left to break.
  const [showAddToSetlistModal, setShowAddToSetlistModal] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [showMetronomeOverlay, setShowMetronomeOverlay] = useState(false);

  const { groups } = useGroups();
  const { isLeading, leadingGroupId, shareSong, stopSharing, getSessionForGroup } = useGrooveSync();
  const { metronomeAutoStart, listenService, metronomePreview, loading: profileLoading, chartLayout } = useUserProfile();
  // #987: the leader's Layout preference that goes with the PDF on screen.
  // Nothing re-draws an open chart when the preference changes (it can only
  // change under an open viewer from another tab or device), so the share must
  // not follow the live value: it would move every follower to a layout this
  // screen is not drawn with. Recorded when a new pdfUrl arrives, during
  // render (React's derived-state pattern), so the share effect never sees a
  // new PDF paired with the old preference. The PDF's request was issued
  // earlier, under the holder as it was then: a preference change while that
  // fetch was in flight is the one case this can name wrongly.
  const [drawnPreference, setDrawnPreference] = useState({ pdfUrl, chartLayout });
  if (drawnPreference.pdfUrl !== pdfUrl) setDrawnPreference({ pdfUrl, chartLayout });
  const drawnChartLayout = drawnPreference.pdfUrl === pdfUrl ? drawnPreference.chartLayout : chartLayout;
  // The window's size: splitLayout takes the chart region's width from it
  // (that width decides what fits in the toolbar row, see viewerChromeLayout),
  // and the floating metronome control is placed by it.
  const viewportWidth = useViewportWidth();
  const viewportHeight = useViewportHeight();
  const controlPlacement = floatingControlPlacement(viewportWidth, viewportHeight, 'pdf');
  const rootFontPx = useRootFontPx();
  // #290: the BAND note on this song's setlist item, when the song was opened
  // from a setlist. Subscribed here rather than inside the panel so the toolbar
  // icon and the editor share one listener on the setlist document.
  const gigNote = useGigNote(setlistNav?.setlistId, setlistNav?.itemId);
  // #742: the control's state (gate, icon state, label, N3 warning), the
  // outside-tap dismissal and the reset on a song change, shared with the
  // paged BarStock viewer. The surface itself is SetlistNoteSurface.tsx.
  const setlistNote = useSetlistNotePanel(gigNote, setlistNoteResetKey(metadata?.songID, metadata?.songTitle));
  const showNotePanel = setlistNote.open;
  const noteWarning = setlistNote.warning;
  // A useState setter: stable, so the effects below can list it.
  const { setOpen: setShowNotePanel } = setlistNote;
  // R-2: metronome reads tempoBpm/timeSignature from rendition; user changes
  // propagate back via onBpmChange / onTimeSignatureChange (debounced 250ms for BPM).
  const metronome = useMetronome({
    onBpmChange: (bpm) => { onUpdateRendition?.({ tempoBpm: bpm }); },
    onTimeSignatureChange: (ts) => { onUpdateRendition?.({ timeSignature: ts }); },
  });

  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  // A refresh the reader asked for with Retry is on its way: Retry waits.
  const [refreshing, setRefreshing] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [showShareMenu, setShowShareMenu] = useState(false);
  // Share link (⋯ menu): the chart's address for a band mate, shared with the
  // BarStock viewer through shareSongLinkLogic and useShareSongLink.
  const shareSongLinkAction = useShareSongLink();
  // Share menu is click-to-open / click-outside-to-close, not hover: a hover
  // dropdown vanished while the cursor crossed the gap to the band list, so you
  // couldn't reach "Testing time" to click it. Both share-menu render sites are
  // tagged data-share-menu so a click anywhere inside either keeps it open.
  useEffect(() => {
    if (!showShareMenu) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-share-menu]')) {
        swallowNextClick(document); // #676: one action per tap
        setShowShareMenu(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [showShareMenu]);
  // The ⋯ menu is click-latched too (#309 remainder): it now holds the
  // metronome / band note / Listen rows for most users, and a hover-only menu
  // is unreachable on an iPad. `data-overflow-menu` covers the trigger and the
  // panel so a tap on either keeps it open.
  useEffect(() => {
    if (!showOverflowMenu) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-overflow-menu]')) {
        swallowNextClick(document); // #676: one action per tap
        setShowOverflowMenu(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [showOverflowMenu]);
  // #626: one floating surface at a time — opening any menu, panel or modal
  // (the metronome included) closes every other one first.
  const surfaceSetters: ViewerSurfaceSetters = {
    metronome: setShowMetronomeOverlay,
    'overflow-menu': setShowOverflowMenu,
    'note-panel': setShowNotePanel,
    'share-menu': setShowShareMenu,
    'chart-options': setShowChartOptionsModal,
    'add-to-setlist': setShowAddToSetlistModal,
    feedback: setShowFeedbackModal,
  };
  const openSurface = (surface: ViewerSurface) => openViewerSurface(surface, surfaceSetters);
  // #841: the follower view coming up closes all of them, the portaled ones
  // (above the follower view, outside the inert root) included.
  useCloseSurfacesOnCover(covered, surfaceSetters);
  const toggleShareMenu = () => (showShareMenu ? setShowShareMenu(false) : openSurface('share-menu'));
  const [isLandscape, setIsLandscape] = useState(
    window.innerWidth > window.innerHeight
  );
  // #660: in landscape on a wide enough viewport, an open metronome or Chart
  // Options docks on the right and the chart re-lays into the region to its
  // left — a pair when that region is wider than the viewport is tall (a
  // monitor), one page turned at a time otherwise (an iPad). Otherwise the
  // panel floats as before. Both surfaces dock; one is open at a time
  // (openViewerSurface). The region's width is what the scale fits to.
  const dockSurface: SplitSurface | null = showMetronomeOverlay ? 'metronome' : showChartOptionsModal ? 'chart-options' : null;
  const { split, panelWidth, chartWidth } = splitLayout(viewportWidth, viewportHeight, dockSurface);
  const pagesPerView = pdfPagesPerView(isLandscape, split, chartWidth, viewportHeight);
  // #883: "Page 1 of N" when a chart (or a re-render of it, a key change say)
  // opens with more pages than are on screen (#1021: every such open).
  const pageCountToast = usePageCountToast({
    chartKey: pdfUrl,
    numPages: countedUrl === pdfUrl ? numPages : 0,
    visiblePages: pagesPerView,
    onFirstPage: currentPage === 1,
    page: currentPage,
  });
  // Book-style page back: a chart reached by paging back opens on its last view.
  // A follower drops the intent without moving.
  const applyArrival = (count: number) => {
    const target = arrivalPage({ arriveAtEnd: true, isFollowing: !!isFollowing, numPages: count, pagesPerView });
    if (target !== null) setCurrentPage(target);
    onArrivalConsumedRef.current?.();
  };
  // Read by handlers whose closures are built once (resize). The layout is
  // worked out from the window at the moment of the call, not from the last
  // render: a resize handler can run before React has re-rendered.
  const dockSurfaceRef = useRef(dockSurface);
  dockSurfaceRef.current = dockSurface;
  // The scale, the scale the last fit set, the window size it was set for, and
  // whether two fingers are down. A resize re-fits only a page still at its fit.
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const lastFitScaleRef = useRef<number | null>(null);
  const lastSizeRef = useRef({ w: window.innerWidth, h: window.innerHeight });
  const pinchingRef = useRef(false);
  const [touchStart, setTouchStart] = useState<number | null>(null);
  const [touchEnd, setTouchEnd] = useState<number | null>(null);
  const [lastPinchDistance, setLastPinchDistance] = useState<number | null>(null);
  pinchingRef.current = lastPinchDistance !== null;

  const containerRef = useRef<HTMLDivElement>(null);
  // Element fullscreen, shared with BarstockViewer: this root goes fullscreen;
  // the docked inset lives on the inner chart region (pdf-chart-region) below.
  const { isFullscreen, toggle: toggleFullscreen, exit: exitFullscreen } = useViewerFullscreen(containerRef);
  // #760: the ⋯ menu from the keyboard — arrows and Tab move through it, and
  // focus returns to ⋯ when it closes from inside (Escape stays with the router).
  const overflowTriggerRef = useRef<HTMLButtonElement>(null);
  const overflowMenuRef = useRef<HTMLDivElement>(null);
  useMenuKeyboard(showOverflowMenu, overflowTriggerRef, overflowMenuRef);
  // The note panel's open flag is mirrored in a ref for the auto-hide hook's
  // `canHide` check below (useSetlistNotePanel.openRef, #742). The metronome
  // used to be mirrored here too, pinning the toolbar open while its panel
  // was up. #676 (ruling 3) removed it: with the metronome open the toolbar
  // shows on open, fades on the timer, and a chart tap hides it. The
  // metronome is a separate surface, not a field inside the toolbar.
  const { openRef: notePanelOpenRef } = setlistNote;


  // The page (or the pair, when the count is two) fits the chart region: the
  // whole window, or the part left of a docked panel.
  const calculateOptimalScale = () => {
    const isLandscapeNow = window.innerWidth > window.innerHeight;
    const { split: splitNow, chartWidth: regionWidth } = splitLayout(window.innerWidth, window.innerHeight, dockSurfaceRef.current);
    const twoPages = pdfPagesPerView(isLandscapeNow, splitNow, regionWidth, window.innerHeight) === 2;
    return calcScale(splitNow ? regionWidth : window.innerWidth, window.innerHeight, twoPages);
  };

  // Every fit goes through here, so the resize handler can tell a page still at
  // its fit from one the reader pinched.
  const fitScale = () => {
    const fitted = calculateOptimalScale();
    lastFitScaleRef.current = fitted;
    scaleRef.current = fitted;
    setScale(fitted);
    return fitted;
  };

  // Reset PDF viewer state when URL changes (key/octave/song change)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset on URL change (new song/key/octave loading)
    setCurrentPage(1);
    setDocPages(0);
    setError(null);
    setRetryCount(0);
  }, [pdfUrl]);

  // Another song of the same PDF on the same URL: back to its first page.
  // A layout effect, as is the arrival below and in this order, so a page-back
  // between two songs of one PDF (no load fires) never paints page one.
  useLayoutEffect(() => {
    setCurrentPage(1);
  }, [pageRange?.first, pageRange?.last]);

  // The intent reaching a document whose count is already known: another song
  // of the same PDF, or the same chart opened again. On a load
  // onDocumentLoadSuccess applies it and the prop is false by the time this runs.
  useLayoutEffect(() => {
    if (arriveAtEnd && countedUrl === pdfUrl && docPages > 0) applyArrival(numPages);
  }, [arriveAtEnd, countedUrl, pdfUrl, docPages]); // eslint-disable-line react-hooks/exhaustive-deps -- applies once per intent; numPages and pagesPerView are read at that moment

  // Refresh-once latch (#drv refresh loop guard): onDocumentLoadError's
  // blob: fallback below calls onRefresh() to mint a fresh object URL for a
  // stale/revoked blob. If the underlying file itself won't render (a
  // corrupt uploaded PDF, say), the fresh URL fails to load too — a new,
  // different blob: URL each time, so nothing else here would ever
  // distinguish "never tried" from "just tried and it's still broken",
  // looping forever. One automatic refresh per song identity; a second
  // failure on the SAME song shows the existing "PDF expired…" message
  // instead of asking the parent for yet another URL.
  const refreshedSongRef = useRef<string | null>(null);
  useEffect(() => {
    refreshedSongRef.current = null;
  }, [metadata?.songID, metadata?.songTitle]);

  // Clear stale metronome state only on actual song change (not key/octave)
  useEffect(() => {
    metronome.songChanged();
    if (metronome.isPlaying) {
      metronome.stop();
    }
  }, [metadata?.songTitle]); // eslint-disable-line react-hooks/exhaustive-deps

  // The chart is the show once playback starts — the settings overlay would
  // cover it. Mirrors BarstockViewer (883019d): rising edge only, so stop
  // doesn't reopen it and reopening while playing doesn't re-close it.
  useEffect(() => {
    if (metronome.isPlaying) {
      setShowMetronomeOverlay(false); // eslint-disable-line react-hooks/set-state-in-effect -- sync to playback starting (rising edge only)
    }
  }, [metronome.isPlaying]);

  // R-2: drive metronome from rendition (single source of truth). Leak 9:
  // the song's defaults as opened (metadata) travel as the Reset baseline;
  // the rendition is the live tempo.
  useEffect(() => {
    const ts = (viewRendition.timeSignature ?? null) as import('@/lib/metronomeEngine').TimeSignature | null;
    metronome.syncFromRendition(viewRendition.tempoBpm ?? null, ts, {
      catalogBpm: metadata?.tempoBpm ?? null,
      catalogTimeSig: (metadata?.timeSignature ?? null) as import('@/lib/metronomeEngine').TimeSignature | null,
    });
  }, [metadata?.songTitle, metadata?.tempoBpm, metadata?.timeSignature, viewRendition.tempoBpm, viewRendition.timeSignature]); // eslint-disable-line react-hooks/exhaustive-deps

  // Features plan 2026-09-25: metronome preview on chart open (shared rules in the hook).
  useMetronomePreviewOnOpen({
    songKey: metadata?.songTitle ?? null,
    tempoBpm: viewRendition.tempoBpm ?? null,
    timeSignature: viewRendition.timeSignature ?? null,
    isFollowing: !!isFollowing,
    metronomePreview,
    profileLoading,
    startPreview: metronome.startPreview,
  });

  // Re-fit the page when the viewport changes: a rotation always, and a size
  // change without one (browser zoom, a resized window, fullscreen) while the
  // page is still at its fit, so the top is not cut off inside the chart box.
  useEffect(() => {
    const handleResize = () => {
      const wasLandscape = isLandscape;
      const nowLandscape = window.innerWidth > window.innerHeight;
      setIsLandscape(nowLandscape);

      const last = lastSizeRef.current;
      const sizeChanged = last.w !== window.innerWidth || last.h !== window.innerHeight;
      lastSizeRef.current = { w: window.innerWidth, h: window.innerHeight };
      if (shouldRefitOnResize({
        orientationChanged: wasLandscape !== nowLandscape,
        sizeChanged,
        scale: scaleRef.current,
        lastFitScale: lastFitScaleRef.current,
        pinching: pinchingRef.current,
      })) {
        fitScale();
      }
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, [isLandscape]); // eslint-disable-line react-hooks/exhaustive-deps -- fitScale reads refs only

  // #657: keep a full page pair across rotation. Landscape shows currentPage and
  // currentPage+1, so on the last page of a chart it would show that page alone;
  // pull the left page back. Rotating back to portrait restores the page that was
  // showing before, unless pages were turned in landscape. The memo is refs, not
  // state: it only feeds this effect and must not re-render.
  const prevLandscapeRef = useRef(isLandscape);
  const rotationMemoRef = useRef<RotationMemo | null>(null);
  // Any turn off the recorded landscape page ends the memo. The rotation effect's
  // own clamp lands exactly on the recorded page, so the memo survives rotation.
  useEffect(() => {
    rotationMemoRef.current = rotationMemoAfterPageChange(rotationMemoRef.current, currentPage);
  }, [currentPage]);
  useEffect(() => {
    const rotated = prevLandscapeRef.current !== isLandscape;
    prevLandscapeRef.current = isLandscape;
    if (numPages <= 0) {
      rotationMemoRef.current = null;
      return;
    }
    let next: number;
    if (rotated && !isLandscape) {
      const memo = rotationMemoRef.current;
      next = pageOnReturnToPortrait(currentPage, numPages, memo?.landscapePage ?? null, memo?.portraitPage ?? null);
      rotationMemoRef.current = null;
    } else {
      // #660: a docked panel makes this one page; the page being read stays.
      // Closing the panel restores the pair that holds it — pulled back only
      // when that page is the last one, so the pair is full.
      next = pageForOrientation(currentPage, numPages, pagesPerView);
      if (rotated) rotationMemoRef.current = { portraitPage: currentPage, landscapePage: next };
    }
    // Re-pin the page when the view width or page count changes; a no-op when already pinned, so no loop.
    if (next !== currentPage) setCurrentPage(next);
  }, [isLandscape, numPages, pagesPerView]); // eslint-disable-line react-hooks/exhaustive-deps -- currentPage is read at the moment of rotation, not a trigger

  // #660: the page is re-fitted to the chart region when a panel docks or
  // undocks, as it is on rotation, and when the docked region changes between
  // one page and a pair (a resize past the iPad/monitor line). Nothing to fit
  // before the document loads.
  const prevSplitRef = useRef({ split, pagesPerView });
  useEffect(() => {
    const prev = prevSplitRef.current;
    if (prev.split === split && prev.pagesPerView === pagesPerView) return;
    prevSplitRef.current = { split, pagesPerView };
    if (numPages > 0) fitScale();
  }, [split, pagesPerView]); // eslint-disable-line react-hooks/exhaustive-deps -- numPages and the scale helper are read at the moment the split changes

  // Keep the screen awake while a chart is up (shared with the barstock
  // viewer and the Groove Sync follower — see useWakeLock).
  useWakeLock();


  // Auto-hide navigation after NAV_HIDE_MS of inactivity (longer once the
  // user has touched the toolbar itself — see `extend` below). Skips hiding
  // while the note panel is open — it has to be in this guard: it is
  // portaled to document.body, and typing into it fires none of the
  // interaction events below — the keyboard handler short-circuits while a
  // text field has focus — so without it the panel vanishes mid-sentence.
  // Read via ref, not the closed-over boolean: see `openRef` in
  // useSetlistNotePanel. The metronome is deliberately NOT in this guard
  // (#676 ruling 3).
  //
  // useViewerChrome (#853, shared with BarstockViewer) owns the listeners: a
  // click on the chart toggles the toolbar, mouse movement and key presses
  // never reveal it, and Tab onto a toolbar control shows and keeps it. Page
  // and song changes stay silent (public issue 156: a pedal press must not put
  // the toolbar over the top of the page): a swipe fires no click, and the
  // keyboard switch below never calls resetInactivityTimer().
  // 2026-12-23: nor while the ⋯ menu or the share menu is open (BarStock's
  // canHideToolbar has the same two).
  const overflowMenuOpenRef = useRef(false);
  overflowMenuOpenRef.current = showOverflowMenu;
  const shareMenuOpenRef = useRef(false);
  shareMenuOpenRef.current = showShareMenu;
  const canHideNav = useCallback(
    () => !notePanelOpenRef.current && !overflowMenuOpenRef.current && !shareMenuOpenRef.current,
    [notePanelOpenRef]
  );
  const isCovered = useCallback(() => coveredRef.current, []);
  const { visible: showNav, show: resetInactivityTimer, extend: extendNavLinger, restart: restartInactivityTimer } = useViewerChrome(
    NAV_HIDE_MS,
    // A chart a key, pedal or swipe opened from the BarStock viewer: the toolbar stays down (read on mount).
    { extendMs: NAV_INTERACT_EXTEND_MS, canHide: canHideNav, covered: isCovered, startHidden: toolbarOpensHidden({ quietToolbar: !!quietToolbar, isFollowing: !!isFollowing }) }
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
    if (closed) resetInactivityTimer();
  }, [anyMenuOpen, resetInactivityTimer]);

  // While Chart Options (#752) or the metronome column (2026-12-27) is docked,
  // a tap on the chart closes it and is spent on that. Capture phase on the
  // window, so the tap never reaches the toolbar toggle or a page-turn zone.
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

  // #676 ruling 3: a panel opening shows the toolbar once (it used to come
  // through the window click; the floating control and the keyboard open the
  // metronome with no toolbar tap). It then fades at the BASE delay: the
  // toolbar tap that opened it is not a reason to linger beside the panel
  // (review of #677), so any extension is dropped.
  const panelOpen = showMetronomeOverlay || showChartOptionsModal;
  const prevPanelOpenRef = useRef(panelOpen);
  useEffect(() => {
    const opened = panelOpen && !prevPanelOpenRef.current;
    prevPanelOpenRef.current = panelOpen;
    if (opened) restartInactivityTimer();
  }, [panelOpen, restartInactivityTimer]);

  // #309 C1: how focus reached the active element (Space ownership).
  const focusArrivedBy = useFocusModality();

  // One expression for keyboardAction and the pedal key sink, so they cannot drift.
  const modalOpen = showChartOptionsModal || showOverflowMenu || showAddToSetlistModal || showShareMenu || showNotePanel || showFeedbackModal;

  // Keyboard shortcuts. A layout effect, not a passive one: a viewer opened in a
  // transition paints before its passive effects run, and an Escape (or a fast
  // finger on a keyboard) arriving in that gap found no listener and closed
  // nothing. Attached in the commit, no key can precede it (#1019).
  useLayoutEffect(() => {
    const closeModals = () => {
      setShowChartOptionsModal(false);
      setShowOverflowMenu(false);
      setShowAddToSetlistModal(false);
      setShowShareMenu(false);
      // #288: without this, Escape with the note panel open (and the
      // textarea already blurred) falls through to closing the whole
      // viewer, leaving the panel's only exit the button that opened it.
      setShowNotePanel(false);
      setShowFeedbackModal(false);
    };
    const handleKeyPress = (e: KeyboardEvent) => {
      const result = keyboardAction(normalizeViewerKey(e), {
        currentPage,
        numPages,
        isLandscape,
        isFullscreen,
        showMetronomeOverlay,
        metronomeSessionActive: metronome.sessionActive,
        hasSetlistNav: !!setlistNav,
        setlistIndex: setlistNav?.currentIndex ?? 0,
        setlistTotal: setlistNav?.totalSongs ?? 0,
        textEntryFocused: capturesArrowKeys(document.activeElement),
        controlFocusedByKeyboard: spaceActivatesFocusedControl(focusArrivedBy(document.activeElement), document.activeElement),
        modalOpen,
        spaceClosesSurface: showChartOptionsModal || showOverflowMenu,
        pagesPerView,
        isFollowing: !!isFollowing,
        covered,
        commandModifier: hasCommandModifier(e),
      });

      if (result.action === 'none') return;
      e.preventDefault();
      e.stopPropagation();

      switch (result.action) {
        case 'swallow':
          break;
        case 'prev-page':
          setCurrentPage(result.page);
          setlistNav?.onPageTurn?.();
          break;
        case 'next-page':
          setCurrentPage(result.page);
          setlistNav?.onPageTurn?.();
          break;
        case 'prev-song':
          setlistNav?.onPrevSong({ arriveAtEnd: !isFollowing, quietToolbar: !isFollowing });
          break;
        case 'next-song':
          setlistNav?.onNextSong({ quietToolbar: !isFollowing });
          break;
        case 'close-overlay':
          setShowMetronomeOverlay(false);
          break;
        case 'close-modal':
          closeModals();
          break;
        case 'close-modal-and-toggle':
          // #751: Space closes the surface and toggles the metronome.
          closeModals();
          metronome.toggle();
          break;
        case 'exit-fullscreen':
          exitFullscreen();
          break;
        case 'close':
          onClose();
          break;
        case 'toggle-fullscreen':
          toggleFullscreen();
          break;
        case 'toggle-metronome':
          metronome.toggle();
          break;
      }
    };

    window.addEventListener('keydown', handleKeyPress);
    return () => {
      window.removeEventListener('keydown', handleKeyPress);
    };
  }, [focusArrivedBy, currentPage, numPages, isLandscape, pagesPerView, isFullscreen, onClose, setlistNav, toggleFullscreen, exitFullscreen, metronome, showMetronomeOverlay,
      showChartOptionsModal, showOverflowMenu, showAddToSetlistModal, showShareMenu, showNotePanel, setShowNotePanel, showFeedbackModal, modalOpen, isFollowing, covered]);

  function onDocumentLoadSuccess(doc: PDFDocumentProxy) {
    const { numPages } = doc;
    // #753: Print draws from this document, not a re-fetch of a URL that may have expired.
    setPrintDocument(doc);
    setDocPages(numPages);
    setCountedUrl(pdfUrl);
    // In the same commit as the count, so the new chart's first page is never drawn.
    if (arriveAtEndRef.current) applyArrival(rangePageCount(pageRange, numPages));
    setError(null);
    // Success-path timing (docs/archive.md). Once per open:
    // the entry is consumed here, so the `${pdfUrl}-${retryCount}` remount
    // below finds nothing and stays silent.
    reportPdfLoadOk(pdfUrl);
    
    // Calculate and set optimal scale when PDF loads
    const optimalScale = fitScale();
    
    console.log('[PDFViewer] PDF loaded successfully, pages:', numPages, 'scale:', optimalScale);
  }

  // A load error the reader sees drops the intent, so Retry opens on page one.
  // The silent refresh and the one automatic retry keep it: the reloaded
  // document arrives on its last page through onDocumentLoadSuccess.
  const showError = (message: string) => {
    if (arriveAtEndRef.current) onArrivalConsumedRef.current?.();
    setError(message);
  };

  // Ask the parent for a fresh URL. One that arrives changes pdfUrl, which
  // clears the error and mounts the document. When none is coming the parent
  // has raised its toast, and the document react-pdf holds has already failed
  // with nothing to remount it: without the error screen the page is left on
  // react-pdf's own "Failed to load PDF file." with no way on. A chart opened
  // since (another URL) is not this refresh's to mark.
  const requestRefresh = () => {
    const askedFor = pdfUrl;
    return Promise.resolve()
      .then(() => onRefresh?.())
      .then(refreshBroughtNothing, () => true)
      .then((nothing) => {
        if (nothing && pdfUrlRef.current === askedFor) showError(pdfViewerCopy.refreshFailed);
      });
  };

  const retryLoad = () => {
    setPrintDocument(null);
    if (retryStep(pdfUrl, !!onRefresh) === 'remount') {
      setError(null);
      setRetryCount(c => c + 1);
      return;
    }
    // The error screen stays up meanwhile: mounting the dead URL again would
    // only fail again.
    setRefreshing(true);
    void requestRefresh().finally(() => setRefreshing(false));
  };

  function onDocumentLoadError(error: Error) {
    setPrintDocument(null);
    console.error('[PDFViewer] Error loading PDF:', error);
    if (pdfUrl.startsWith('blob:')) {
      const songIdentity = `${metadata?.songID ?? ''}::${metadata?.songTitle ?? ''}`;
      if (refreshedSongRef.current === songIdentity) {
        // Already spent this song's one automatic refresh — a repeat means
        // the file itself won't load, not a stale/revoked URL. See the
        // refresh-once latch comment above.
        console.log('[PDFViewer] Blob refresh already attempted for this song, not retrying again');
        showError('PDF expired. Close and reopen the song to reload.');
        return;
      }
      // Blob URLs can't be retried — they get revoked when the page backgrounds
      console.log('[PDFViewer] Stale blob URL detected');
      if (onRefresh) {
        refreshedSongRef.current = songIdentity;
        console.log('[PDFViewer] Requesting fresh URL from parent');
        void requestRefresh();
        return;
      }
      showError('PDF expired. Close and reopen the song to reload.');
      return;
    }
    if (retryCount < 1) {
      // Auto-retry once — handles first-load timing issues
      console.log('[PDFViewer] Retrying...');
      setPrintDocument(null);
      setRetryCount(c => c + 1);
    } else {
      showError(error.message);
    }
  }

  const handleDownload = async () => {
    try {
      // Readable filename from the song title (#286: "the file names are
      // terrible"). Only suffix the key when the chart is showing at a
      // non-default (transposed) key — the title alone is the common case.
      const filename = metadata
        ? songPdfFilename(
            metadata.songTitle,
            sameKey(metadata.key, metadata.defaultKey) ? null : formatKey(metadata.key),
          )
        : songPdfFilename('lead-sheet');

      // Both branches converge on a Blob (#252 Gap 1 / Task 3: Web Share
      // needs an actual File, not a URL, so the blob: branch — previously a
      // direct anchor click with no fetch — now fetches too).
      let blob: Blob;
      if (pdfUrl.startsWith('blob:')) {
        const response = await fetch(pdfUrl);
        if (!response.ok) {
          throw new Error(`Failed to fetch PDF (${response.status})`);
        }
        blob = await response.blob();
      } else {
        // For S3 presigned URLs, fetch and create blob. The ok guard matters
        // here too: an expired presigned URL 403s with an XML error body, and
        // without the check that body gets saved to disk as if it were the
        // PDF.
        blob = await downloadPdfBlob(pdfUrl, {
          title: metadata?.songTitle ?? 'lead-sheet',
          source: 'tap',
        });
      }

      // Web Share Level 2: hand the actual file to the system share sheet
      // (AirDrop/Messages/etc.) when the platform can share it, instead of
      // the download-then-Files-app-then-share detour. Feature-detected —
      // desktop browsers without `navigator.share`/`canShare` fall straight
      // through to the anchor download below, byte-identical to before.
      const file = buildPdfShareFile(blob, filename);
      if (canSharePdfFile(navigator, file)) {
        try {
          await navigator.share({ files: [file] });
          return;
        } catch (shareErr) {
          if (isUserCancelledShare(shareErr)) {
            // User dismissed the share sheet. A surprise download right
            // after that would be worse than nothing — silent no-op.
            return;
          }
          // Any other share failure: fall through to the download below so
          // the user still gets the file.
        }
      }

      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      console.error('Download error:', err);
    }
  };

  // Helper function to get distance between two touch points
  const getDistance = (touch1: React.Touch, touch2: React.Touch) => {
    const dx = touch1.clientX - touch2.clientX;
    const dy = touch1.clientY - touch2.clientY;
    return Math.sqrt(dx * dx + dy * dy);
  };

  // Swipe gesture handling with pinch zoom detection
  const minSwipeDistance = 50;

  // #858: the swipe's vertical travel, and whether a second finger joined.
  const swipeYRef = useRef<{ start: number; last: number } | null>(null);
  const multiTouchRef = useRef(false);

  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) multiTouchRef.current = true;
    if (e.touches.length === 1 && !multiTouchRef.current) {
      swipeYRef.current = { start: e.touches[0].clientY, last: e.touches[0].clientY };
    } else {
      swipeYRef.current = null;
    }
    if (e.touches.length === 2) {
      // Pinch zoom start
      const distance = getDistance(e.touches[0], e.touches[1]);
      setLastPinchDistance(distance);
    } else if (e.touches.length === 1) {
      // Single touch for swipe
      setTouchEnd(null);
      setTouchStart(e.targetTouches[0].clientX);
    }
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      // Continuous pinch zoom
      const distance = getDistance(e.touches[0], e.touches[1]);
      if (lastPinchDistance) {
        const rawScaleChange = distance / lastPinchDistance;
        // Pinch is the only zoom: the Zoom in/out buttons were retired 2026-11-02.
        // Amplify the scale change for better sensitivity
        const amplifiedChange = 1 + (rawScaleChange - 1) * 2.5;
        
        // Update the actual scale directly for continuous zoom
        setScale(prev => {
          const newScale = prev * amplifiedChange;
          // Limit zoom between 0.3x and 5x for wider range
          return Math.min(Math.max(newScale, 0.3), 5.0);
        });
      }
      // Always update last distance for continuous tracking
      setLastPinchDistance(distance);
    } else if (e.touches.length === 1) {
      // Single touch for swipe
      setTouchEnd(e.targetTouches[0].clientX);
      if (swipeYRef.current) swipeYRef.current.last = e.touches[0].clientY;
    }
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    // Reset pinch tracking
    setLastPinchDistance(null);

    // #858: a swipe down closes like the Close button, but not after a pinch,
    // while zoomed in past the fit, or under a menu, modal, the note panel or
    // the metronome (swipeCloseBlocked, the list BarStock uses too).
    const swipeY = swipeYRef.current;
    swipeYRef.current = null;
    const pinched = multiTouchRef.current;
    if (e.touches.length === 0) multiTouchRef.current = false;
    if (swipeY && !pinched && touchStart !== null && touchEnd !== null
      && scale <= calculateOptimalScale() + 0.01
      && !swipeCloseBlocked({
        overflowMenu: showOverflowMenu, shareMenu: showShareMenu, addToSetlist: showAddToSetlistModal,
        feedback: showFeedbackModal, metronomeOverlay: showMetronomeOverlay,
        chartOptions: showChartOptionsModal, notePanel: showNotePanel,
      })
      && swipeCloses(touchEnd - touchStart, swipeY.last - swipeY.start, 1)) {
      onClose();
      return;
    }

    // Handle swipe if it was a single touch
    if (!touchStart || !touchEnd) return;

    const distance = touchStart - touchEnd;
    const isLeftSwipe = distance > minSwipeDistance;
    const isRightSwipe = distance < -minSwipeDistance;

    const canSwipePages = numPages > pagesPerView;
    const isAtFirstPage = currentPage === 1;
    const isAtLastPage = currentPage + pagesPerView > numPages;

    // Handle setlist navigation when at boundaries
    if (setlistNav) {
      if (isRightSwipe && isAtFirstPage) {
        // Swipe right at first page -> previous song
        setlistNav.onPrevSong({ arriveAtEnd: !isFollowing, quietToolbar: !isFollowing });
        return;
      }
      if (isLeftSwipe && isAtLastPage) {
        // Swipe left at last page -> next song
        setlistNav.onNextSong({ quietToolbar: !isFollowing });
        return;
      }
    }

    if (!canSwipePages) return;

    if (isLeftSwipe && currentPage + pagesPerView <= numPages) {
      setCurrentPage((prev) => Math.min(prev + pagesPerView, numPages - pagesPerView + 1));
      setlistNav?.onPageTurn?.();
    }

    if (isRightSwipe && currentPage > 1) {
      setCurrentPage((prev) => Math.max(prev - pagesPerView, 1));
      setlistNav?.onPageTurn?.();
    }
  };

  // #660 ruling 4: a leader keeps broadcasting the page count it would have
  // without a docked panel, so opening the metronome never changes what the
  // followers see. `pagesPerView` (above) is what THIS screen shows.
  const broadcastPages = broadcastPagesPerView(isLandscape);

  // #987: the leader's resolved layout rides along for a LilyPond chart (a
  // hosted or Drive-held score; not an uploaded PDF, not a BarStock sheet):
  // the chart's explicit choice, else the preference this PDF was drawn under
  // (drawnChartLayout above).
  const shareLayout = shareSource === 'standard' && metadata?.format !== 'barstock'
    ? resolveLayout(viewRendition.options, drawnChartLayout)
    : undefined;
  // #1073: what this leader shows, as one song state: the whole rendition
  // through the one encoder, the chart reference (#683), the layout, and the
  // page on screen. The page count is the one counted for the PDF on screen
  // (countedUrl), so a new song or a re-engrave goes out with page 0 and no
  // count until its own document reports one, never with the last document's.
  // One song of a PDF with many songs shares its range, so a follower with the same bytes opens that song.
  const sharePages = metadata?.pageRange ? formatPageRange(metadata.pageRange) : undefined;
  const leaderSong = useMemo(() => pdfLeaderSong({
    rendition: shareRendition, source: shareSource, wire: chartWire, layout: shareLayout,
    page: currentPage, pageCount: countedUrl === pdfUrl ? numPages : 0, broadcastPages, pages: sharePages,
  }), [shareRendition, shareSource, chartWire, shareLayout, currentPage, countedUrl, pdfUrl, numPages, broadcastPages, sharePages]);

  // The viewer says what it shows; the context's writer decides what to write
  // and when (a new song at once, a page turn or a rendition edit coalesced,
  // an unchanged state not at all). Every chart is broadcast (#683), user-held
  // ones included, even when the leader pages (prev/next, Spin, catalog
  // re-open) onto one mid-session: an uploaded PDF or a Drive-held LilyPond
  // chart goes out marked `userHeld`, and each follower opens their own copy
  // or is told they do not hold it. The capability gate stays; every kind
  // passes it. It never starts a session: `isLeading` is from the last
  // render, and leading may have ended since (only Share starts one).
  useEffect(() => {
    if (!isLeading || !leadingGroupId || !viewCaps.grooveSyncShare || !metadata?.songTitle) return;
    shareSong(leadingGroupId, leaderSong, { startIfNotLeading: false })
      .catch((err) => console.error('[GrooveSync] Failed to share song:', err));
  }, [isLeading, leadingGroupId, viewCaps.grooveSyncShare, metadata?.songTitle, leaderSong, shareSong]);

  // Get name of group we're leading (for UI)
  const leadingGroup = leadingGroupId ? groups.find(g => g.id === leadingGroupId) : null;

  // Get followers (participants excluding the leader) for the active session
  const leaderSession = leadingGroupId ? getSessionForGroup(leadingGroupId) : null;
  const followers = leaderSession
    ? Object.entries(leaderSession.participants)
        .filter(([uid]) => uid !== leaderSession.leaderId)
        .map(([, p]) => p.name)
    : [];

  // Handle share song with a group
  const handleShare = useCallback(async (groupId: string) => {
    if (!metadata) return;

    try {
      // #660: leaderSong's page is pinned to the broadcast page count, so a
      // share while docked (one page shown here) never names a pair the
      // leader is not on.
      await shareSong(groupId, leaderSong);
      setShowShareMenu(false);
    } catch (err) {
      console.error('Failed to share song:', err);
    }
  }, [metadata, shareSong, leaderSong]);

  const canNavigate = numPages > pagesPerView;

  // Shared by the inline toolbar buttons and their ⋯-menu rows, so folding a
  // button into the menu cannot change what it does.
  const handleMetronomeButton = () => {
    const action = metronomeButtonAction(showMetronomeOverlay, metronome.sessionActive, metronomeAutoStart, metronome.tempoLoaded, metronome.catalogBpm);
    switch (action) {
      case 'toggle': metronome.toggle(); break;
      case 'auto-start': metronome.start(); break;
      case 'show-overlay': openSurface('metronome'); break;
    }
  };
  const metronomeIconTone = metronome.isPlaying
    ? 'text-[rgb(51,179,77)]'
    : metronome.sessionActive ? 'text-[rgb(255,128,0)]' : 'text-ink-strong';
  const handleListen = () => {
    if (!metadata) return;
    window.open(
      buildListenUrl(listenService, buildListenQuery({
        title: metadata.songTitle,
        tempoSource: metadata.tempoSource,
        singers: firstPresetSinger(metadata.presets),
      })),
      '_blank',
      'noopener,noreferrer',
    );
  };
  // The Chart Options button IS the key: written pitch for this player's
  // instrument, so a horn player reads their own key, not concert. An
  // uploaded PDF (#drv) has no key and nothing to transpose — no chip, no
  // Chart Options entry.
  const keyChip = instrument && metadata && viewCaps.transposable ? keyChipParts(metadata.key, instrument) : null;
  // #340: one row at every width. Which controls sit in the pill and which
  // fold into ⋯ is decided in viewerToolbarLogic (viewerChromeLayout, the
  // rule both viewers follow) from the chart region's width and a fixed
  // priority order (no user placement prefs since 2026-11-02); ViewerToolbar
  // only renders the answer.
  // Each gate below is the control's own availability, unchanged — the
  // layout only moves a control between the pill and the menu.
  const noteAvailable = !!metadata && setlistNote.available;
  // A Drive-held chart has no address a band mate can open, except a Drive row
  // that won over its hosted twin (the link names the twin, as Groove Sync does).
  const shareLinkUrl = metadata && hasShareableAddress(viewKind, !!hostedTwin)
    ? buildSongShareUrl({ origin: window.location.origin, rendition: shareRendition, form: 'lilypond', catalogDefaults: catalogTempo })
    : null;
  // Every chart can be shared, user-held ones included (#683; see the
  // broadcast effect). The capability gate stays; every kind passes it.
  const canShareWithBand = !!(metadata && viewCaps.grooveSyncShare && groups.length > 0) && pagesActions.share;
  const canAddToSetlist = !!(metadata && viewCaps.addToSetlistFromViewer) && pagesActions.addToSetlist;
  const showsKeyChip = !!(instrument && onUpdateRendition && metadata && keyChip);
  const returnToSession = !!onReturnToFollower && showReturnToSession(isFollowing, showFollowerView);
  // The count and the song rows are a setlist's; paging the catalog keeps
  // its keys and swipes and shows neither.
  const songPositionNav = setlistNav && showsSongPosition(setlistNav) ? setlistNav : null;
  const layout = viewerChromeLayout({
    // #660: the row's budget is the chart region, not the window — a docked
    // panel takes its width off the right. Equal to viewportWidth when not split.
    chartWidth,
    remPx: rootFontPx,
    keyChip: showsKeyChip,
    inSetlist: !!songPositionNav,
    present: {
      share: canShareWithBand,
      addToSetlist: canAddToSetlist,
      chordChart: !!onOpenChordChart,
      versions: !!onShowVersions,
      bandNote: noteAvailable,
      listen: !!metadata,
      shareLink: !!shareLinkUrl,
      returnToSession,
    },
    // The tempo beside the Metronome icon takes one more slot of the row.
    metronomeTempo: metronome.sessionActive,
  });
  // #658: Close dismisses an open metronome first (its own pointerdown
  // listener does this for a tap and eats the click; this covers the keyboard,
  // where Enter/Space fire no pointerdown), then Chart Options (the toolbar
  // sits above its scrim), and only then closes the chart.
  const handleCloseTap = () => {
    switch (closeTapAction({ metronomeOverlay: showMetronomeOverlay, chartOptions: showChartOptionsModal })) {
      case 'dismiss-metronome':
        setShowMetronomeOverlay(false);
        return;
      case 'dismiss-chart-options':
        setShowChartOptionsModal(false);
        return;
      case 'close':
        onClose();
    }
  };

  // #396: wrap the rendition update so a real key change (not a re-tap of
  // the current key) shows the capsule. It stays until the render settles
  // (the new drawing is in, or the render failed), and never leaves before
  // its one-second floor. Compares against
  // lastAppliedKeyRef, not metadata.key — see the ref's comment above:
  // metadata.key lags an in-flight pick, so a fast re-pick of the
  // pre-change key used to compare falsely-equal against it and show no
  // capsule. Falls back to metadata.key only if the ref hasn't been seeded
  // yet (it always has been by mount, but keeps the type honest).
  const onUpdateRenditionWithCapsule = useCallback(
    async (patch: Partial<import('@/types/chartRendition').ChartRendition>) => {
      if (onUpdateRendition === undefined) return;
      const nextKey = patch.concertKey;
      let pick = 0;
      let shownAt = 0;
      if (instrument && typeof nextKey === 'string' && nextKey) {
        const currentKey = lastAppliedKeyRef.current ?? metadata?.key ?? null;
        if (currentKey && !sameKey(nextKey, currentKey)) {
          const label = keyChangeCapsuleLabel(nextKey, instrument);
          if (label) {
            if (keyChangeTimerRef.current) clearTimeout(keyChangeTimerRef.current);
            setKeyChangeLabel(label);
            pick = ++keyChangePickRef.current;
            shownAt = Date.now();
          }
        }
        lastAppliedKeyRef.current = nextKey;
      }
      try {
        await onUpdateRendition(patch);
      } finally {
        if (pick !== 0 && keyChangePickRef.current === pick) {
          if (keyChangeTimerRef.current) clearTimeout(keyChangeTimerRef.current);
          keyChangeTimerRef.current = setTimeout(
            () => setKeyChangeLabel(null),
            keyChangeCapsuleRemainingMs(shownAt, Date.now()),
          );
        }
      }
    },
    [onUpdateRendition, instrument, metadata],
  );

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
    <div ref={containerRef} inert={covered || undefined} data-ground="studio" className="fixed inset-0 bg-white z-50">
    <PedalKeySink enabled={!covered && !modalOpen} />
    {/* #660: the chart region. Everything that belongs to the chart — the
        toolbar, the sheet, the page indicator, the beat visuals, the floating
        control — lives inside it, so a docked panel on the right pushes all
        of it left at once by setting the region's right inset. An inner
        wrapper rather than an inset on the root: the root is the fullscreen
        element, and the browser pins a fullscreen element to the screen
        edges, so an inset on it would not survive fullscreen. The panels are
        siblings of the region, placed by their own fixed positioning. */}
    <div
      data-testid="pdf-chart-region"
      className="absolute inset-0 flex flex-col"
      style={{ right: split ? panelWidth : undefined }}
    >
      {/* Safe area spacer */}
      <div className="flex-shrink-0 bg-white" style={{ height: 'env(safe-area-inset-top, 0px)' }} />

      {/* The page is a canvas, so the viewer names the chart itself: one h1,
          read but not drawn (no title in the chrome, ruled 2026-12-08 round 2). */}
      {metadata && <h1 className="sr-only">{metadata.songTitle}</h1>}

      {/* Song note badge: a quiet mark, always there while the song has a
          setlist note; a tap opens the whole note in a card under it. Read-only.
          Top left at VIEWER_NOTE_BADGE_PLACE, as in BarStock. One layer under
          the toolbar (z-[60] under z-[70]), so an open menu or note panel
          covers it. The card opens 8 px below the pill's bottom line at every
          width (BADGE_CARD_TOP_CLASS), so the toolbar row never covers it.
          Under 390 px the mark slips under the pill while the toolbar shows;
          awaits a ruling. */}
      {metadata && (
        <div
          className="absolute z-[60] print:hidden"
          style={VIEWER_NOTE_BADGE_PLACE}
        >
          <SongNoteBadge
            band={gigNote.target ? gigNote.note : null}
            docId={annotationDocId({ songID: metadata.songID, title: metadata.songTitle })}
            gigTargetKey={
              gigNote.target
                ? gigNoteTargetKey(gigNote.target.setlistId, gigNote.target.itemId)
                : null
            }
            // The editor is the note panel; the badge would otherwise sit
            // beside it redrawing itself on every autosave.
            suppressed={showNotePanel}
            warned={noteWarning}
          />
        </div>
      )}

      {/* The toolbar (ViewerToolbar, shared with BarStock): the setlist count,
          the pill and Close, floating top right over the chart, 24px below
          the safe area (VIEWER_TOOLBAR_PLACE). GrooveSyncJoinBadge's viewer
          slot (joinBadgeLogic.ts) sits below the 68px pill this places.
          Auto-hidden after inactivity; a touch in the pill extends the linger. */}
      <ViewerToolbar
        testIdPrefix="pdf"
        layer="z-[70]"
        visible={showNav}
        onInteract={extendNavLinger}
        layout={layout}
        count={songPositionNav ? { n: songPositionNav.currentIndex + 1, of: songPositionNav.totalSongs } : null}
        songNav={songPositionNav ? { onPrev: () => songPositionNav.onPrevSong(), onNext: () => songPositionNav.onNextSong() } : null}
        // The key chip opens Chart Options ("Chart Options" everywhere
        // user-facing). An uploaded PDF has no key and no chip.
        keyChip={showsKeyChip && keyChip && metadata ? {
          chip: keyChip,
          tooltip: keyChipTooltip(metadata.availableOptions),
          onOpen: () => openSurface('chart-options'),
        } : null}
        // #825: Return to a minimized Groove Sync session, before Share. It
        // brings the follower view up over this viewer, which stays open.
        returnToSession={returnToSession && onReturnToFollower ? { leaderName, onReturn: onReturnToFollower } : null}
        sessionRows={sessionRows}
        // Groove Sync Share, on every chart (#683). A user-held chart (an
        // uploaded PDF, a Drive-held LilyPond chart) goes out by reference;
        // each follower opens their own copy or is told they do not hold it.
        // #309: click-latched, never hover; an outside tap (the
        // data-share-menu effect) or Escape closes it.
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
        print={{ onPress: handlePrint, disabled: printPreparing || !pagesActions.print, busy: printPreparing }}
        // Add to Setlist: every chart, an uploaded PDF (#drv) included (#708):
        // its row names the file in the holder's Drive and SetlistViewer opens
        // it from there.
        addToSetlist={canAddToSetlist ? { onOpen: () => openSurface('add-to-setlist'), expanded: showAddToSetlistModal } : null}
        menu={{
          open: showOverflowMenu,
          onToggle: () => (showOverflowMenu ? setShowOverflowMenu(false) : openSurface('overflow-menu')),
          onClose: () => setShowOverflowMenu(false),
          triggerRef: overflowTriggerRef,
          panelRef: overflowMenuRef,
        }}
        menuItems={{
          listen: metadata ? { label: 'Listen', icon: PiHeadphonesFill, onPress: handleListen } : undefined,
          shareLink: shareLinkUrl
            ? { label: 'Share link', icon: PiLinkBold, onPress: () => { void shareSongLinkAction.share(shareIdentity.title, shareLinkUrl); } }
            : undefined,
          bandNote: noteAvailable ? (rowClass, closeMenu) => (
            <SetlistNoteMenuItem
              note={setlistNote}
              className={rowClass}
              onOpen={() => {
                closeMenu();
                openSurface('note-panel');
              }}
            />
          ) : undefined,
          chordChart: onOpenChordChart
            ? { label: 'Chord chart', icon: PiGridFourBold, onPress: onOpenChordChart, busy: chordChartBusy }
            : undefined,
          versions: onShowVersions ? { label: versionsCopy.menuRow, icon: PiStackBold, onPress: onShowVersions } : undefined,
        }}
        tail={{
          fullscreen: { active: isFullscreen, onToggle: toggleFullscreen },
          // One song of a PDF with many songs: no Download, it would hand over
          // the whole PDF. #252 Gap 1: the row opens a share sheet (AirDrop
          // etc.) when Web Share exists, not a plain download — it says so.
          download: pageRange
            ? null
            : { label: 'share' in navigator ? 'Share' : 'Download', icon: PiDownloadSimpleFill, onPress: handleDownload },
          // Chart import Phase 1: an uploaded PDF's title, composer, key and written for.
          editDetails: onEditDetails ? { label: pdfDetailsCopy.edit.menuRow, icon: PiPencilSimpleBold, onPress: onEditDetails } : null,
          editSongs: onEditSongs && showsEditSongsRow(!!onEditSongs, pageRange, docPages)
            ? { label: manySongsPdfCopy.editSongs, icon: PiListBulletsBold, onPress: onEditSongs }
            : null,
          // The whole PDF with its songs, to Drive Trash. The question is App's, as Delete's is.
          removeBook: onRemoveBook && removeBookConfirmText !== undefined && showsEditSongsRow(true, pageRange, docPages)
            ? {
                label: removeBookCopy.menuRow,
                icon: PiTrashBold,
                onPress: () => { if (confirm(removeBookConfirmText)) onRemoveBook(); },
              }
            : null,
          // #391: no Send feedback while following a Groove Sync leader.
          feedback: isFollowing ? null : () => openSurface('feedback'),
          // #718: a Drive-held chart moves to Drive Trash. Menu-only: the pill
          // is full and a delete is rare. The question is App's
          // (viewerDeletePlan), so this row never knows what kind of chart it
          // is deleting.
          delete: onDelete ? {
            label: 'Delete chart',
            onDelete: () => {
              if (confirm(deleteConfirmText ?? `Delete "${metadata?.songTitle ?? 'this chart'}"?`)) onDelete();
            },
          } : null,
        }}
        onClose={handleCloseTap}
      >
        {/* Portaled for the note panel's reason (below): a pill that was the
            containing block for a fixed descendant (its backdrop-blur-sm, gone
            since 2026-12-08) made the modal's "fixed inset-0" backdrop
            pill-sized, and a tap beside the panel never closed it (#309).
            Kept portaled so the pill's look cannot bring that back.
            floatingSurfaceHost keeps it visible in fullscreen. The wrapper
            re-stamps the studio ground the portal leaves behind (the note
            panel does the same), and its z-[85] sits above the z-70 toolbar
            in fullscreen, below the z-90 metronome. Its only child is fixed,
            so it takes no layout. */}
        {showAddToSetlistModal && metadata && viewCaps.addToSetlistFromViewer && createPortal(
          <div data-ground="studio" className="relative z-[85]">
            <AddToSetlistModal
              songTitle={metadata.songTitle}
              songID={metadata.songID}
              chartId={chartId}
              pdfSha256={pdfSha256}
              pdfKey={pdfKey}
              pdfPages={pdfPages}
              // A chart with nothing to transpose has no key: the one on an
              // uploaded PDF's rendition is the summary's placeholder, so
              // its row stores none.
              rendition={viewCaps.transposable ? viewRendition : { ...viewRendition, concertKey: '' }}
              catalogTempo={catalogTempo}
              currentSetlist={setlistNav?.setlistId && setlistNav.itemId ? { setlistId: setlistNav.setlistId, itemId: setlistNav.itemId } : null}
              onClose={() => setShowAddToSetlistModal(false)}
            />
          </div>,
          floatingSurfaceHost(document)
        )}

        {/* #611: the panel is a sibling of the ⋯ menu item that opens it, not
            its child (SetlistNoteSurface.tsx carries the full account). The
            note is menu-only since 2026-11-02 (#340); the panel renders
            whenever it is open and there is a target. #742: shared with the
            paged BarStock viewer. */}
        {metadata && <SetlistNotePanel note={setlistNote} songTitle={metadata.songTitle} />}
      </ViewerToolbar>

      {/* PDF Content. `data-viewer-chart`: a tap in here (the sheet or the
          letterbox around it) toggles the toolbar (#676). */}
      <div
        data-testid="pdf-content"
        data-viewer-chart
        className="flex-1 overflow-hidden flex items-center justify-center"
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        {error ? (
          <div className="flex items-center justify-center h-full">
            <div className="text-center max-w-md">
              <p className="text-danger text-lg font-semibold mb-2">Error</p>
              <p className="text-ink-hover">{error}</p>
              <div className="flex gap-3 justify-center mt-4">
                <button
                  onClick={retryLoad}
                  disabled={refreshing}
                  aria-busy={refreshing}
                  className="px-6 py-2 bg-accent-strong hover:bg-accent-press rounded-mcm text-on-accent transition-colors disabled:opacity-60"
                >
                  Retry
                </button>
                <button
                  onClick={onClose}
                  className="px-6 py-2 bg-surface-raised hover:bg-surface-active rounded-mcm text-ink-strong transition-colors"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Swipe Indicators */}
            {canNavigate && currentPage > 1 && (
              <div className="absolute left-4 top-1/2 -translate-y-1/2 z-10 pointer-events-none">
                <PiCaretLeftBold className="text-white/40 text-4xl animate-pulse" />
              </div>
            )}
            {canNavigate && currentPage + pagesPerView <= numPages && (
              <div className="absolute right-4 top-1/2 -translate-y-1/2 z-10 pointer-events-none">
                <PiCaretRightBold className="text-white/40 text-4xl animate-pulse" />
              </div>
            )}

            <div className="h-full flex flex-col items-center justify-center">
              <Document
                key={`${pdfUrl}-${retryCount}`}
                file={pdfUrl}
                onLoadSuccess={onDocumentLoadSuccess}
                onLoadError={onDocumentLoadError}
                loading={
                  <div className="flex items-center justify-center h-64">
                    <div className="text-center">
                      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto mb-4"></div>
                      <p className="text-ink-muted text-lg">Rendering PDF...</p>
                    </div>
                  </div>
                }
              >
                {pagesMissing ? (
                  <p role="status" className="text-ink-hover text-lg text-center max-w-md px-6">{manySongsPdfCopy.pagesMissing}</p>
                ) : (
                <div
                  className={`flex ${isLandscape ? 'flex-row' : 'flex-col'} items-center justify-center`}
                >
                  <Page
                    key={`page_${currentPage}`}
                    pageNumber={docPageOf(pageRange, currentPage)}
                    scale={scale}
                    renderTextLayer={false}
                    renderAnnotationLayer={false}
                  />

                  {pagesPerView === 2 && currentPage + 1 <= numPages && (
                    <Page
                      key={`page_${currentPage + 1}`}
                      pageNumber={docPageOf(pageRange, currentPage + 1)}
                      scale={scale}
                      renderTextLayer={false}
                      renderAnnotationLayer={false}
                    />
                  )}
                </div>
                )}
              </Document>

            </div>
          </>
        )}
      </div>

      {/* #299: Page indicator (as in the retired iOS app's PDFViewerView "(page 1 of 2)" /
          "(1 page)" footer). Persistent: does NOT ride the auto-hiding
          toolbar, and never intercepts input. Raised 36px off the bottom:
          SCALE_BOOST over-zooms the page past fit-to-height, so the paper's
          bottom margin (where LilyPond engraves the copyright line) sits at
          the viewport edge — bottom-1 landed the label mid-copyright. Styled
          like .caption2/.secondary, in the floating dark ink because the
          viewer surface is white paper, where the studio ink tokens vanish.
          (Was raw black/50, 3.97:1 on white; readability sweep, 2026-10-29.) */}
      {shouldShowPageIndicator(numPages, error !== null) && (
        <div className="absolute bottom-10 inset-x-0 flex justify-center pointer-events-none z-30">
          <span data-testid="page-indicator" className="text-xs font-medium viewer-floating-ink text-ink-faint px-2">
            {pageIndicatorText(currentPage, numPages)}
          </span>
        </div>
      )}

      {/* #1012: this chart is an older saved copy, opened offline under another
          Layout or Hide lyrics preference. Persistent while it is shown. Chart
          chrome: the translucent wash, legible by its ink, border and halo
          (docs/decisions.md 2026-09-18). Sits above the page indicator and
          takes no input. */}
      {metadata?.shownAsLastSaved && (
        <div className="absolute bottom-16 inset-x-0 flex justify-center px-4 pointer-events-none z-30 print:hidden">
          <span
            role="status"
            data-testid="shown-as-last-saved"
            className={`viewer-floating-ink ${VIEWER_CHROME_BACKDROP} viewer-floating-halo rounded-full border-2 border-line px-3 py-1 text-sm font-medium text-ink-strong text-center`}
          >
            {SHOWN_AS_LAST_SAVED}
          </span>
        </div>
      )}

      <PageCountToast {...pageCountToast} />

      {/* Beat Visual Feedback */}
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

      {/* Groove Sync Sharing Indicator (always visible when leading) */}
      {isLeading && leadingGroup && (
        <div className="absolute bottom-4 left-4 z-20" data-share-menu>
          {showShareMenu && (
            <div className="absolute bottom-full left-0 mb-1 bg-panel border-2 border-line-strong rounded-none shadow-xl overflow-hidden min-w-[200px]">
              <div className="px-3 py-2 text-live text-sm flex items-center gap-2">
                <PiBroadcastFill className="animate-pulse" />
                <span>Sharing with {leadingGroup.name}</span>
              </div>
              {followers.length > 0 && (
                <div className="px-3 py-2 border-t border-line">
                  <div className="text-xs text-ink-muted mb-1">{followers.length} following</div>
                  {followers.map((name, i) => (
                    <div key={i} className="text-sm text-ink-hover flex items-center gap-2 py-0.5">
                      <PiUserFill className="text-xs text-ink-dim" />
                      {name}
                    </div>
                  ))}
                </div>
              )}
              <button
                onClick={() => {
                  stopSharing();
                  setShowShareMenu(false);
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-danger hover:bg-surface-raised transition-colors text-left border-t border-line"
              >
                <PiXBold />
                <span className="text-sm">Stop Sharing</span>
              </button>
            </div>
          )}
          <button
            onClick={toggleShareMenu}
            className={`flex items-center justify-center h-9 bg-black/10 border border-green-500/15 hover:bg-black/20 transition-colors ${
              followers.length > 0 ? 'gap-1.5 px-3 rounded-full' : 'w-9 rounded-full'
            }`}
          >
            <PiBroadcastFill className="text-green-500/50 text-sm animate-pulse" />
            {followers.length > 0 && (
              <span className="text-green-500/60 text-xs font-medium">{followers.length}</span>
            )}
          </button>
        </div>
      )}


      {/* Metronome Floating Control (bottom-right). Inside the chart region,
          so a docked panel already pushes it left; half an inch further in
          on a portrait iPad so the options caret is not flush with the edge
          (#823), and larger and 32px in from the corner on a wide landscape
          screen (`floatingControlPlacement`). */}
      {metronome.sessionActive && !showMetronomeOverlay && (
        <div
          data-testid="metronome-floating-control-anchor"
          className="absolute z-40"
          style={{ right: controlPlacement.right, bottom: controlPlacement.bottom }}
        >
          <MetronomeFloatingControl
            state={metronome}
            onExpand={() => openSurface('metronome')}
            ground="sheet"
            size={floatingControlSize(viewportWidth, viewportHeight)}
          />
        </div>
      )}

      {/* Transition Loading Overlay. Under the toolbar (z-[70]), so Close stays in reach; the live region below
          says it to a screen reader. */}
      {isTransitioning && (
        <div aria-hidden="true" className="absolute inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center">
          <div className="text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto mb-4"></div>
            <p className="text-ink-muted">{transitionLabel ?? 'Loading next song...'}</p>
          </div>
        </div>
      )}
      {/* Always mounted, so the words are announced when they arrive. */}
      <p role="status" data-testid="viewer-transition-status" className="sr-only">{isTransitioning ? (transitionLabel ?? 'Loading next song...') : ''}</p>

      {/* #389: one-second key-change confirmation, top centre, never interactive. */}
      {keyChangeLabel && <KeyChangeCapsule label={keyChangeLabel} topClass={VIEWER_BELOW_PILL_TOP_CLASS} />}
    </div>
    {/* End of the chart region. The panels below float over it, or dock
        beside it (#660, `docked`). */}

      {/* Metronome Overlay */}
      {showMetronomeOverlay && (
        <MetronomeOverlay
          state={metronome}
          songTitle={metadata?.songTitle}
          songID={metadata?.songID}
          docked={split}
          previewSettings
          onClose={() => setShowMetronomeOverlay(false)}
        />
      )}

      {showFeedbackModal && <FeedbackModal onClose={() => setShowFeedbackModal(false)} />}

      {/* Chart options modal — the single key/octave/options/Hide-lyrics modal
          for every song. Songs without a Customizer block pass empty options,
          so it degrades to key + octave + Hide-lyrics. */}
      {showChartOptionsModal && instrument && metadata && onUpdateRendition && (
        <ChartOptionsModal
          songTitle={metadata.songTitle}
          songID={metadata.songID}
          currentConcertKey={metadata.key}
          defaultConcertKey={metadata.defaultKey}
          instrument={instrument}
          songRange={metadata.songRange}
          availableOptions={metadata.availableOptions ?? { toggles: [], choices: {} }}
          presets={metadata.presets}
          currentOctaveOffset={viewRendition.octaveOffset}
          // Tempo row: seed from the rendition the chart opened at; default to
          // the catalog tempo, falling back to the opened tempo for a song
          // with no catalog entry (ruling F1).
          currentTempoBpm={viewRendition.tempoBpm ?? null}
          defaultTempoBpm={catalogTempo?.tempoBpm ?? metadata.tempoBpm ?? null}
          hasLyrics={metadata.hasLyrics}
          isBarstock={metadata.format === 'barstock'}
          onClose={() => setShowChartOptionsModal(false)}
          initialEnabledToggles={metadata.initialEnabledToggles}
          initialChoiceValues={metadata.initialChoiceValues}
          initialExplicitOff={metadata.initialExplicitOff}
          onUpdateRendition={onUpdateRenditionWithCapsule}
          docked={split}
        />
      )}

      {/* #753: print preparation status, then the surface itself (it
          portals to <body> and prints in place of the app). */}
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
    </div>
  );
}
