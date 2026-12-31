import { useState, useEffect, useCallback, useRef, useMemo, useReducer } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';
import { PiXBold, PiUserFill, PiStackFill, PiArrowsInSimpleBold, PiUsersFill, PiWarningFill } from 'react-icons/pi';
import { useGrooveSync } from '@/contexts/GrooveSyncContext';
import { useScoreMirror } from '@/contexts/MirrorContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useAuth } from '@/contexts/AuthContext';
import { releaseOwnedUrl, renderChart } from '@/services/renderChart';
import { downloadPdfBlob } from '@/services/pdfDownload';
import { failureKindOf, failureStatusOf, needsTelemetry, pdfLoadBeaconKind, type PdfLoadStage } from '@/utils/pdfRetryLogic';
import { reportPdfLoadOk, trackPdfLoadFailed } from '@/services/telemetry';
import { aliasPdfLoadTiming, takePdfLoadTiming } from '@/utils/pdfLoadTiming';
import { getSessionLiveness } from '@/services/grooveSyncService';
import type { SharedSong } from '@/services/grooveSyncService';
import { sendTelemetry } from '@/services/usageBeacon';
import { decodeFromSharedSong } from '@/types/chartRendition';
import { encodeGenerateRequest } from '@/types/renditionCodec';
import { buildSongViewRecord, songViewFromRendition, type SongViewHistoryEntry } from '@/utils/songViewRecord';
import { formatKey, getInstrumentById } from '@/types/catalog';
import { writtenChartKey } from '@/utils/writtenKey';
import type { SongSummary } from '@/types/catalog';
import type { UseSongViewerReturn } from '@/hooks/useSongViewer';
import { useMetronome, MetronomeOverlay, MetronomeFloatingControl } from './Metronome';
import { openViewerSurface, type ViewerSurface } from './metronomeDismissLogic';
import {
  buildFollowerSongKey,
  followerRenderParams,
  clampFollowerPage,
  computeFollowerPage,
  concertKeyLabel,
  followedPlayhead,
  formatDuration,
  isLeaderStale,
  isWaitingForNextPage as computeIsWaitingForNextPage,
  page2PillStateClasses,
  sharedSongIdentity,
} from '@/utils/grooveSyncHelpers';
import {
  followedViewRecording,
  followerChartAfterForm,
  followerChordsSong,
  followerLoadKey,
  resolveFollowerChart,
  standInOpenKey,
  type FollowerChart,
} from '@/utils/grooveSyncFollowerLogic';
import { standInKeyChangeText, standInLine } from '@/utils/standInLogic';
import { usePreferredVersion } from '@/hooks/usePreferredVersion';
import {
  followerLoadGiveUp,
  followerLoadGiveUpAt,
  followerLoadReducer,
  followerLoadView,
  initialFollowerLoadState,
  nextFollowerLoad,
} from '@/utils/followerLoadLogic';
import { FOLLOWER_COPY } from '@/utils/grooveSyncFollowerCopy';
import { followerMissingLine } from '@/utils/missingChartLogic';
import { endConfirmNames } from '@/utils/grooveSyncSessionEndLogic';
import { EndForEveryoneControl } from './EndForEveryoneControl';
import { useCoreForm } from '@/hooks/useCoreForm';
import { resolveChordsViewLyrics } from '@/utils/chordsViewLogic';
import { allowedParamsForSong } from '@/utils/paramGate';
import { calculateOptimalScale as calcScale, pageIndicatorText, rangePageCount, docPageOf } from './pdfViewerLogic';
import type { PageRange } from '@/types/chartRef';
import manySongsPdfCopy from '@/content/manySongsPdf.json';
import { resolveBarstockKeys } from '@/hooks/useSongViewerHelpers';
import { parseChart } from '@/lib/chartParser';
import { countInBeatsRemaining } from '@/utils/grooveSyncPlayhead';
import { buildPrintChart } from '@/lib/printChartModel';
import { chordNamesFor } from '@/services/perSongPrefsLogic';
import { resolveBarlineStyle } from '@/lib/songbookBarlines';
import { resolvePageTextStep } from '@/lib/songbookTextStep';
import type { SongbookRowMark } from '@/components/print/songbookLayout';
import { useViewportWidth, useViewportHeight } from '@/hooks/useViewportWidth';
import { BarstockPagedBody } from './BarstockPagedBody';
import { barstockViewerMode, clampPage } from './barstockPagedLogic';
import { followerPagedDot, lineRowStarts, totalMeasures } from './barstockPagedPlayhead';
import {
  isSongChangeBannerActive,
  shouldTriggerSongChangeBanner,
  SONG_CHANGE_BANNER_MS,
  type FollowedSongIdentity,
} from '@/lib/followerSongBannerLogic';
import { useWakeLock } from '@/hooks/useWakeLock';
import { lilypondOpenFailure } from '@/services/lilypondOpenFailureLogic';
import { useFollowerReadyWait } from '@/hooks/useFollowerReadyWait';

// Page 2 mode key for localStorage
const PAGE2_MODE_KEY = 'musicforge_page2_mode';

// The standing notes over the chart (differs, stand-in): top-centre under the
// toolbar row, in the follower's translucent chrome (chrome over a chart stays
// translucent, CLAUDE.md), and never taking a tap. One place, so they cannot drift.
// They are laid out in the same column as the toolbar row, after it (#183): the
// row grows when its pills wrap (a phone, a long leader name), and a note at a
// fixed distance from the top then sat across the pill and the Metronome button.
const FOLLOWER_NOTE_CLASSES =
  'mt-2 px-3 py-1 rounded-full pointer-events-none bg-black/60 backdrop-blur-md border-2 border-line text-ink-strong text-xs';

// Set up worker
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

/** The one PDF load in flight (#1073), held in a ref beside the reducer's
 *  `running`: its key is named synchronously when it starts (so StrictMode's
 *  second mount run does not start it again), and it carries what the
 *  give-up timer needs (followerLoadGiveUpAt). */
interface LaunchedLoad {
  key: string;
  startedAt: number;
  /** When its key stopped being the wanted one; null while it is wanted. */
  unwantedSince: number | null;
  timer: ReturnType<typeof setTimeout> | null;
  /** Given up on: whatever it settles to later is thrown away and dispatches nothing. */
  givenUp: boolean;
  /** The hosted path's failure beacon for a load failed at the ceiling; null on the Drive paths. */
  reportCeiling: (() => void) | null;
}

/** The shelf entry a resolution opens, if it has one. */
function entryOf(chart: FollowerChart | null): SongSummary | null {
  return chart && 'entry' in chart ? chart.entry ?? null : null;
}

interface GrooveSyncFollowerProps {
  /** The follower's shelf: the merged catalog, hosted rows and their own
   *  Drive charts. The leader's chart is resolved on it by reference (#683).
   *  Optional so existing call sites/tests without a catalog degrade to the
   *  PDF pipeline, same as a hosted song the catalog doesn't have. */
  catalog?: SongSummary[];
  /** The shelf is complete enough to say "You don't have this chart": the
   *  Drive list has loaded, or the Drive cannot list (storage in error, a
   *  failed list), and the API catalog has settled. App passes
   *  `followerShelfReady(…)` (#683 plan, premise 1). Until then a user-held
   *  chart that is not on the shelf shows "Checking your library…", and no
   *  chart opens from the other store's copy. Defaults to true, so a bare
   *  render behaves as before. */
  shelfReady?: boolean;
  /** The render switch has settled and, with it on, the on-device renderer is
   *  installed: App passes `renderReadyForRoute(…)` (#970). Until then, and
   *  until the shelf is ready, the first draw of a hosted chart waits at most
   *  `FOLLOWER_READY_WAIT_MS` (#44). Defaults to true, so a bare render
   *  behaves as before. */
  renderReady?: boolean;
  /** History writer (#367). A followed song enters History once per song
   *  change, exactly as a tap would. Optional: without it the view is still
   *  reported (`song_open`), only the local History row is skipped. */
  addHistoryEntry?: (entry: SongViewHistoryEntry) => void;
  /** Renders the follower's own Drive-held LilyPond chart (their Core) at the
   *  leader's key and octave, for the follower's instrument and clef (#683).
   *  The function `useSongViewer` hands the setlist; the follower calls it
   *  with `report: false` and owns the object URL it returns. Optional: a
   *  bare render without it shows the load error for a Drive LilyPond chart. */
  renderLilypondChart?: UseSongViewerReturn['renderLilypondChart'];
  /** Reads the follower's own uploaded PDF out of their Drive (#683). Same
   *  contract as `renderLilypondChart`: `report: false`, the follower owns
   *  the returned object URL, optional with the same fallback. */
  readUploadedPdf?: UseSongViewerReturn['readUploadedPdf'];
}

export function GrooveSyncFollower({
  catalog = [],
  shelfReady = true,
  renderReady = true,
  addHistoryEntry,
  renderLilypondChart,
  readUploadedPdf,
}: GrooveSyncFollowerProps) {
  const {
    followingSession,
    stopFollowing,
    endStaleSession,
    endForEveryone,
    hideFollowerView,
    participants,
    keyChangeNotification,
    octaveChangeNotification,
  } = useGrooveSync();
  const { profile, barstockWrittenPitch, lowercaseMinorNumerals, getBarstockDefaults } = useUserProfile();
  const { user } = useAuth();
  const mirror = useScoreMirror();

  // Keep the screen awake while following. This viewer is its own full-screen
  // react-pdf renderer rather than a wrapper around PDFViewer, so it never
  // inherited the PDF viewer's wake lock: a follower's tablet slept mid-tune
  // while the leader played on — the one moment nobody has a free hand to
  // tap the screen.
  useWakeLock();

  const [showFollowerList, setShowFollowerList] = useState(false);
  const [leaderIsStale, setLeaderIsStale] = useState(false);

  // The PDF load state (#1073): one load at a time, the last document held,
  // the last failure. What is on screen is `view` below, a pure function of
  // this and the key the leader is sharing now (followerLoadLogic).
  const [load, dispatchLoad] = useReducer(followerLoadReducer, initialFollowerLoadState);
  // The page count of a loaded document, kept with the URL it belongs to: a
  // count read against another URL is the previous song's, so `numPages` is 0
  // until the PDF on screen has loaded. The clamp below is a no-op at 0 and
  // the page indicator hides, so the previous document's count never clamps
  // or labels the new one (#683).
  const [loadedPages, setLoadedPages] = useState<{ url: string; count: number } | null>(null);
  // One song of a PDF with many songs (the follower's own entry of it): its pages in that PDF, kept with the URL it
  // was opened under, as the count is. Any other document (a hosted PDF, a stand-in with no range) has none.
  const [docRange, setDocRange] = useState<{ url: string; range: PageRange } | null>(null);
  const [scale, setScale] = useState(1.5);
  const [isLandscape, setIsLandscape] = useState(
    window.innerWidth > window.innerHeight
  );
  const [showControls, setShowControls] = useState(true);
  // Song-change banner (Eric, 08-22 two-iPad smoke): the "Current song info"
  // box below is otherwise gated on `showControls`, which tracks recent
  // touch/mouse activity, not song changes — so a follower who isn't
  // currently touching their device gets no signal at all when the leader
  // switches songs. `bannerTriggeredAtMs` is when the window was last (re)
  // armed for the current followed-song identity; null means idle.
  const [bannerTriggeredAtMs, setBannerTriggeredAtMs] = useState<number | null>(null);

  // Page 2 mode: follower sees leader's page + 1
  const [page2Mode, setPage2Mode] = useState(() => {
    return localStorage.getItem(PAGE2_MODE_KEY) === 'true';
  });

  const currentSong = followingSession?.currentSong ?? null;

  // Get user's instrument
  const instrument = profile?.instrument ? getInstrumentById(profile.instrument) : null;
  // Chart import Phase 3, Part B: which of the follower's own charts of a song stands in for a chart they do not hold.
  const { pick, uid, publisher } = usePreferredVersion(instrument ?? null);

  // What this follower opens for the leader's song (#683): their own copy,
  // found on their own shelf by the chart's reference, or why they cannot.
  // A song with a chart id is resolved by id, never by title (a same-titled
  // chart with another id is a different chart); a hosted song with no id
  // takes the pre-#683 title path over hosted entries only; a user-held chart
  // the follower does not hold is "pending" until the shelf is ready, then
  // "not held". The rules live in resolveFollowerChart.
  //
  // Native barstock rendering (#186 A3): BarStock text on the shelf, hosted
  // or Drive, renders as the paged sheet (#824) instead of round-tripping
  // through a server PDF. Everything else hosted goes through the PDF
  // pipeline; the follower's own Drive LilyPond chart (the render route) and
  // uploaded PDF (read from their Drive) are PDFs too, loaded by the same
  // effect.
  //
  // Chart import Phase 3, Part B (rule 6): a user-held chart the follower does
  // not hold, once the shelf is ready, opens their own chart of the same song,
  // picked as a tap on the song picks it, with a line saying so. An exact match
  // (the id, then the same bytes) always wins; never at pending.
  //
  // #1087: a leader on the chords view of a LilyPond chart this follower holds
  // resolves to `chords`: the same form file (by the leader's Core hash) drawn
  // as the native sheet with this follower's own Lyrics choice. While the form
  // is read the follower waits; with none it opens what the resolution's
  // `fallback` names, exactly as a leader on the sheet would send it.
  //
  // Keyed on the song's primitive fields, not the object: toSession()
  // rebuilds currentSong with a new identity on every snapshot (see the
  // songKey comment below).
  const resolvedChart = useMemo(
    () => resolveFollowerChart(currentSong, catalog, shelfReady, { pick, uid, publisher }),
    [currentSong?.title, currentSong?.chartId, currentSong?.version, currentSong?.userHeld, currentSong?.source, currentSong?.view, currentSong?.formVersion, currentSong?.concertKey, currentSong?.pages, catalog, shelfReady, pick, uid, publisher] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const { form: chordsForm, pending: chordsPending } = useCoreForm(
    resolvedChart?.kind === 'chords' ? resolvedChart.sha256 : null,
    mirror,
  );
  // The follower's own Lyrics choice (Your view), never the leader's: the session carries no such field.
  const chordsLyrics = resolveChordsViewLyrics(getBarstockDefaults());
  const chordsSong = useMemo(
    () => (resolvedChart?.kind === 'chords' && chordsForm
      ? followerChordsSong(resolvedChart.entry, chordsForm, chordsLyrics)
      : null),
    [resolvedChart, chordsForm, chordsLyrics],
  );
  // A chords outcome whose form settled with no chart is its fallback from here on, so every
  // line below (the load key, the load effect, the recording) sees the chart it will open.
  const followerChart = useMemo(
    () => followerChartAfterForm(resolvedChart, { pending: chordsPending, song: chordsSong }),
    [resolvedChart, chordsPending, chordsSong],
  );
  const followerEntry = entryOf(followerChart);
  const followerKind = followerChart?.kind ?? null;
  // #44: a hosted chart held back for the catalog and the renderer, at most FOLLOWER_READY_WAIT_MS.
  const awaitingReady = useFollowerReadyWait({ chart: followerChart, shelfReady, renderReady });
  // A read in flight that decides what is drawn (the chords form): nothing is wanted yet.
  const sourcePending = chordsPending;

  const barstockChartSong = useMemo(() => {
    if (followerChart?.kind === 'native') return followerChart.entry;
    if (followerChart?.kind === 'chords') return chordsSong;
    return null;
  }, [followerChart, chordsSong]);
  const barstockChart = useMemo(
    () => (barstockChartSong ? parseChart(barstockChartSong.chart_content) : null),
    [barstockChartSong]
  );
  const useNativeBarstock = barstockChartSong !== null && barstockChart !== null;
  // A stand-in opens at standInOpenKey: the leader's key, else its own.
  const nativeStandIn = followerChart?.kind === 'native' ? followerChart.standIn ?? null : null;
  const barstockKeys = useMemo(
    () =>
      barstockChartSong && currentSong
        ? resolveBarstockKeys(
            barstockChartSong,
            nativeStandIn ? standInOpenKey({ concertKey: currentSong.concertKey }, nativeStandIn.entry) ?? '' : currentSong.concertKey,
          )
        : null,
    [barstockChartSong, currentSong?.concertKey, nativeStandIn] // eslint-disable-line react-hooks/exhaustive-deps -- keyed on the key, not the per-snapshot song object
  );

  // Red-dot playhead (#186 A4): derive the active chart line locally from the
  // leader's broadcast playhead. Only the native-barstock path gets a dot —
  // PDF-fallback followers get none. Everything below is keyed on PRIMITIVE
  // playhead fields, never the per-snapshot Playhead object (parsePlayhead
  // rebuilds it every snapshot), so a follower-local 500ms tick can't
  // invalidate the shared context (#229 re-render storm). A playhead written
  // for another song than the session's (#1073) draws no dot.
  const playhead = useNativeBarstock ? followedPlayhead(followingSession) : null;
  const phPlaying = playhead?.playing ?? false;
  const phBpm = playhead?.bpm ?? 0;
  const phBeatsPerMeasure = playhead?.beatsPerMeasure ?? 0;
  const phOriginMeasure = playhead?.originMeasure ?? 0;
  const phOriginAtMs = playhead?.originAt.getTime() ?? 0;

  // Which song the follower is on (#683): chart id + title + user-held, never
  // the title alone. Null with no song.
  const songIdentity = sharedSongIdentity(currentSong);
  const followedSongIdentity = `${songIdentity ?? ''}\u0000${currentSong?.concertKey ?? ''}`;

  // Song-change banner window. `bannerSongIdentity` is null when there is no
  // followed song at all (distinct from `followedSongIdentity` above, which
  // is always a string — this lets `shouldTriggerSongChangeBanner` tell "no
  // song" apart from a real broadcast). The effect depends only on this
  // primitive, not on `currentSong` itself, which is rebuilt with a fresh
  // identity on every Firestore snapshot (see the songKey comment near
  // `buildFollowerSongKey` below) — depending on the object would re-arm the
  // window on every heartbeat. React's own cleanup-before-rerun gives
  // "reset, not stacked" on rapid song changes and "cleaned up on unmount"
  // for free.
  const bannerSongIdentity: FollowedSongIdentity = currentSong ? followedSongIdentity : null;
  const prevBannerIdentityRef = useRef<FollowedSongIdentity>(null);
  useEffect(() => {
    const previous = prevBannerIdentityRef.current;
    prevBannerIdentityRef.current = bannerSongIdentity;
    if (!shouldTriggerSongChangeBanner(previous, bannerSongIdentity)) return;

    setBannerTriggeredAtMs(Date.now());
    const timer = setTimeout(() => setBannerTriggeredAtMs(null), SONG_CHANGE_BANNER_MS);
    return () => clearTimeout(timer);
  }, [bannerSongIdentity]);

  const recentSongChange = isSongChangeBannerActive(bannerTriggeredAtMs, Date.now());

  // The load key of the leader's chart (followerLoadKey; see the load effect
  // below), and `wantedKey`: that key when this follower draws the chart from
  // a PDF loaded by that effect, null otherwise (no song, no instrument, the
  // native sheet, a chart they do not hold or cannot tell yet, the chords
  // form in flight). Computed on every render, never stored (#1073): a
  // document is drawn only when it was loaded for the wanted key.
  const songKey = followerLoadKey(currentSong, followerChart);
  const wantedKey =
    songKey && currentSong && instrument && !useNativeBarstock
      && followerKind !== 'pending' && followerKind !== 'not-held' && !sourcePending
      ? songKey
      : null;
  const view = followerLoadView(load, wantedKey);
  const docPages = loadedPages && loadedPages.url === view.docUrl ? loadedPages.count : 0;
  const pageRange = docRange && docRange.url === view.docUrl ? docRange.range : undefined;
  // The follower counts the song's pages, as the leader does (page 1 is the song's first page of the PDF); each is
  // drawn from the document page `docPageOf` names. A range wholly past the PDF's end shows a line, not a blank page.
  const numPages = rangePageCount(pageRange, docPages);
  const pagesMissing = !!pageRange && docPages > 0 && numPages === 0;

  // Calculate display page from leader's page, honoring the leader's spread
  // width (visiblePages is 2 when the leader is in landscape) — #343. Then
  // clamp it to this follower's own page count (#683, ruling 4): the leader's
  // page indexes the leader's copy, and the follower's own copy (a differing
  // version, or any PDF path, hosted included) can be shorter. The page
  // indicator and the landscape second page read the clamped page.
  const leaderPage = currentSong?.currentPage ?? 0;
  const leaderPageCount = currentSong?.pageCount ?? numPages;
  const leaderVisiblePages = currentSong?.visiblePages ?? 1;

  const displayPage = clampFollowerPage(
    computeFollowerPage(leaderPage, leaderPageCount, page2Mode, leaderVisiblePages),
    numPages,
  );
  const currentPage = displayPage + 1; // 1-indexed for react-pdf
  const isWaitingForNextPage = computeIsWaitingForNextPage(
    leaderPage, leaderPageCount, page2Mode, leaderVisiblePages
  );

  // Page-2 mode parks the follower on "Waiting for next page" while the
  // leader sits on the last spread, and the Document below is unmounted
  // for the duration. A load that completes into that state would either
  // report when the leader pages back — a `follow` row whose ms includes
  // the whole wait — or leak to eviction. Discard it instead: no row beats a
  // wrong one in the p95 this telemetry exists to read.
  useEffect(() => {
    if (isWaitingForNextPage && view.docUrl) takePdfLoadTiming(view.docUrl);
  }, [isWaitingForNextPage, view.docUrl]);

  // Toggle Page 2 mode
  const togglePage2Mode = useCallback(() => {
    setPage2Mode(prev => {
      const newValue = !prev;
      localStorage.setItem(PAGE2_MODE_KEY, String(newValue));
      return newValue;
    });
  }, []);

  // Metronome
  const metronome = useMetronome();
  const [showMetronomeOverlay, setShowMetronomeOverlay] = useState(false);
  // #626: one floating surface at a time, same rule as the viewers.
  const openSurface = (surface: ViewerSurface) => openViewerSurface(surface, {
    metronome: setShowMetronomeOverlay,
    'follower-list': setShowFollowerList,
  });

  // #197 ruling 6: each device projects the session's concert key through its
  // own instrument. The session carries concert; nothing is written back. A
  // chart with no `Key:` header is left alone (`buildPrintChart` never
  // transposes one), the same rule as the BarStock viewer's `writtenKeyActive`.
  const followerWrittenKeyActive =
    !!instrument && instrument.transposition !== 'C' && barstockWrittenPitch && !!barstockChart?.key;
  const followerViewKey = followerWrittenKeyActive && barstockKeys
    ? writtenChartKey(barstockKeys.viewKey, instrument.transposition)
    : barstockKeys?.viewKey;

  // Leak 5 (rendition propagation review): the leader's rendition tempo and
  // time signature, decoded once for the page header and the metronome below.
  const followedRendition = currentSong ? decodeFromSharedSong(currentSong) : null;
  const followedTempo = followedRendition?.tempoBpm ?? null;
  const followedTimeSig = followedRendition?.timeSignature ?? null;

  // #1074: this follower's own Chords choice for the song (Your view, stored
  // on their account), never the leader's: the session carries no such field.
  const followerChordNames = barstockChartSong
    ? chordNamesFor(profile?.barstockChordNames, { songID: barstockChartSong.song_id, title: barstockChartSong.title })
    : 'letters';

  // #824: the BarStock chart is the paged songbook sheet every other BarStock
  // surface draws, built the way the BarStock viewer builds it (same model,
  // same layout engine, written pitch per #197) so a follower sees the
  // leader's page split for the same screen. The session carries the song,
  // the key and the playhead only (#712): this follower lays out its own
  // screen and turns its own pages.
  const printChart = useMemo(
    () => (barstockChart && barstockChartSong && barstockKeys
      ? buildPrintChart(barstockChart, {
          title: barstockChartSong.title,
          composer: barstockChartSong.composer ?? null,
          viewKey: followerViewKey ?? barstockKeys.viewKey,
          defaultKey: barstockChart.key || barstockKeys.defaultKey,
          tempoBpm: followedTempo ?? barstockChartSong.tempo_bpm ?? null,
          timeSignature: followedTimeSig ?? barstockChartSong.time_signature ?? null,
          formatKey,
          ...(followerWrittenKeyActive ? { concertKey: barstockKeys.viewKey } : {}),
          chordNames: followerChordNames,
          lowercaseMinorNumerals,
        })
      : null),
    [barstockChart, barstockChartSong, barstockKeys, followerViewKey, followerWrittenKeyActive, followedTempo, followedTimeSig, followerChordNames, lowercaseMinorNumerals],
  );
  // The catalog's edit time in the page footer, as the viewer shows it (App
  // passes none for the chords view).
  const sheetUpdatedAt = followerChart?.kind === 'native' ? followerChart.entry.updated_at : undefined;
  const rowStarts = useMemo(() => (printChart ? lineRowStarts(printChart) : []), [printChart]);
  const measureTotal = useMemo(() => (printChart ? totalMeasures(printChart) : 0), [printChart]);
  // The reader's own Your view settings, read from the profile defaults as the
  // viewer reads them; the follower never writes them.
  const barstockDefaults = getBarstockDefaults();
  const sheetBarlines = resolveBarlineStyle(barstockDefaults);
  const sheetTextStep = resolvePageTextStep(barstockDefaults);
  // The phone page layout below the paged viewer's size floor (#728), as the viewer chooses.
  const viewportWidth = useViewportWidth();
  const viewportHeight = useViewportHeight();
  const sheetPhone = barstockViewerMode(viewportWidth, viewportHeight) === 'phone-pages';
  const [sheetPage, setSheetPage] = useState(0);
  const [sheetNumPages, setSheetNumPages] = useState(1);
  // A new song starts on its first page; a key change keeps the reader's.
  // Reset during render, so the new song never paints a frame on the old page.
  const [sheetSong, setSheetSong] = useState(songIdentity);
  if (sheetSong !== songIdentity) {
    setSheetSong(songIdentity);
    setSheetPage(0);
    setSheetNumPages(1);
  }

  // #824: the dot maps onto the sheet's rows as the leader's does
  // (followerPagedDot) and its measure turns the page (followMeasure); a
  // reader who swiped away is left alone until the dot next crosses a page.
  // Recomputed on each playhead snapshot, then every 500ms while playing.
  // Paused or no playhead: no dot.
  const [followMeasure, setFollowMeasure] = useState<number | null>(null);
  const [dotRow, setDotRow] = useState<number | null>(null);
  const [dotKind, setDotKind] = useState<SongbookRowMark['kind']>('playing');
  // Count-in countdown (#260): non-null while the leader's broadcast originAt
  // is still meaningfully in the future (see countInBeatsRemaining). The dot
  // sits hollow on the start row for the same window (followerPagedDot).
  const [countInRemaining, setCountInRemaining] = useState<number | null>(null);
  useEffect(() => {
    if (!useNativeBarstock || !phPlaying) {
      setFollowMeasure(null);
      setDotRow(null);
      setCountInRemaining(null);
      return;
    }
    const ph = {
      bpm: phBpm,
      beatsPerMeasure: phBeatsPerMeasure,
      playing: true,
      originMeasure: phOriginMeasure,
      originAt: new Date(phOriginAtMs),
    };
    const recompute = () => {
      const now = new Date();
      setCountInRemaining(countInBeatsRemaining(ph, now));
      const dot = followerPagedDot(ph, rowStarts, measureTotal, now);
      setFollowMeasure(dot?.measure ?? null);
      setDotRow(dot?.rowStart ?? null);
      if (dot) setDotKind(dot.kind);
    };
    recompute();
    const interval = setInterval(recompute, 500);
    return () => clearInterval(interval);
  }, [useNativeBarstock, phPlaying, phBpm, phBeatsPerMeasure, phOriginMeasure, phOriginAtMs, rowStarts, measureTotal]);
  // Memoized so the memo'd paged body does not re-render on every tick.
  const markedRow = useMemo<SongbookRowMark | null>(
    () => (dotRow !== null ? { measureStart: dotRow, kind: dotKind } : null),
    [dotRow, dotKind],
  );

  // Calculate optimal scale (delegates to extracted pure function)
  const calculateOptimalScale = useCallback(() => {
    return calcScale(window.innerWidth, window.innerHeight, window.innerWidth > window.innerHeight);
  }, []);

  // Handle orientation changes. Listen for orientationchange as well as
  // resize — an iPad PWA rotation can fire only the former (#343).
  useEffect(() => {
    const handleResize = () => {
      const nowLandscape = window.innerWidth > window.innerHeight;
      if (isLandscape !== nowLandscape) {
        setIsLandscape(nowLandscape);
        setScale(calculateOptimalScale());
      }
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, [isLandscape, calculateOptimalScale]);

  // Auto-hide controls after inactivity
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const resetTimer = () => {
      setShowControls(true);
      clearTimeout(timer);
      timer = setTimeout(() => {
        setShowControls(false);
        setShowFollowerList(false);
      }, 3000);
    };

    window.addEventListener('mousemove', resetTimer);
    window.addEventListener('touchstart', resetTimer);
    resetTimer();

    return () => {
      window.removeEventListener('mousemove', resetTimer);
      window.removeEventListener('touchstart', resetTimer);
      clearTimeout(timer);
    };
  }, []);

  // Song duration ticker — local to the follower so the 1Hz tick doesn't
  // invalidate the GrooveSync context value (whole-app re-render, #229).
  // Keyed on the primitive timestamp, not the per-snapshot Date object.
  const [songDuration, setSongDuration] = useState(0);
  const songStartedAtMs = followingSession?.songStartedAt?.getTime() ?? null;
  useEffect(() => {
    if (songStartedAtMs == null) {
      setSongDuration(0);
      return;
    }
    const tick = () => {
      setSongDuration(Math.floor((Date.now() - songStartedAtMs) / 1000));
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [songStartedAtMs]);

  // Check if leader is stale (no activity for > 2 minutes).
  // Reads the liveness registry (updated on every snapshot, even gated ones)
  // instead of depending on the per-snapshot lastActivityAt Date object —
  // that dependency recreated the interval on every session write, so the
  // 10s re-check never actually fired (#229).
  const followingGroupId = followingSession?.groupId ?? null;
  const followingLeaderId = followingSession?.leaderId ?? null;
  const lastActivityFallbackRef = useRef<Date | null>(null);
  lastActivityFallbackRef.current = followingSession?.lastActivityAt ?? null;
  useEffect(() => {
    if (!followingGroupId || !followingLeaderId) {
      setLeaderIsStale(false);
      return;
    }
    const check = () => {
      // Liveness = max(lastActivityAt, leader's own participant heartbeat) —
      // a song parked on one page must not read as "Leader offline" (#229).
      // The registry is authoritative: heartbeat-only writes are gated out of
      // snapshot delivery, so the session in React state goes stale by design.
      // Multi-leader: the registry is keyed by (group, leader) — a group can
      // hold several concurrent sessions.
      const liveness = getSessionLiveness(followingGroupId, followingLeaderId);
      const lastActivityAt = liveness?.lastActivityAt ?? lastActivityFallbackRef.current;
      setLeaderIsStale(
        lastActivityAt ? isLeaderStale(lastActivityAt, liveness?.leaderHeartbeatAt ?? null) : false
      );
    };
    check();
    const interval = setInterval(check, 10_000); // re-check every 10s
    return () => clearInterval(interval);
  }, [followingGroupId, followingLeaderId]);

  // Load PDF when the derived songKey (computed above) changes (#229).
  // The effect is keyed on the songKey STRING, not the currentSong object —
  // toSession() rebuilds currentSong with a new identity on every snapshot,
  // and keying on the object aborted in-flight loads and fired parallel
  // /generate calls per session-doc write. The key is the song's (identity +
  // rendition) plus the resolution's kind and entry (#683, followerLoadKey),
  // so a user-held chart that goes from pending to held when the Drive list
  // lands loads with no song change; a hosted song's catalog entry landing
  // does not reload it unless the entry's title, which the generate route is
  // asked for, differs, which is why the first draw of a hosted chart waits
  // for the entry (useFollowerReadyWait). Three PDF paths share one load
  // state (#1073): a hosted chart through the generate route, and (#683) the
  // follower's own Drive LilyPond chart through the render route or their
  // own uploaded PDF read out of their Drive. One load runs at a time; when
  // it settles the effect starts the one for whatever key is wanted then
  // (latest wins).
  const currentSongRef = useRef(currentSong);
  currentSongRef.current = currentSong;
  // Same "latest ref" treatment as currentSongRef — the load reads the
  // resolution's entry (its param gate, the Drive copy to open) and
  // recordFollowedView reads what the view records, but neither decides
  // whether to reload.
  const resolutionRef = useRef(followerChart);
  resolutionRef.current = followerChart;
  // The Drive open functions too: they are what the load calls, never why it
  // runs, so a new function identity from App does not re-run it.
  const renderLilypondChartRef = useRef(renderLilypondChart);
  renderLilypondChartRef.current = renderLilypondChart;
  const readUploadedPdfRef = useRef(readUploadedPdf);
  readUploadedPdfRef.current = readUploadedPdf;
  // A load in flight asks these when it settles (#1073): is its key still the
  // one wanted, and is the follower still mounted. If not, it throws its
  // result away and reports `superseded`.
  const wantedKeyRef = useRef(wantedKey);
  wantedKeyRef.current = wantedKey;
  const mountedRef = useRef(false);
  const launchedLoadRef = useRef<LaunchedLoad | null>(null);

  // A load never blocks the follower for good (#1073): the download and the
  // Drive reads have no deadline, and nothing starts while a load runs. The
  // one timer of the load in flight gives up on it at the ceiling, or once it
  // has been unwanted for the grace (followerLoadGiveUpAt): still wanted, it
  // fails with the line a throw shows; otherwise it is superseded, so the
  // chart wanted now can start. It is re-armed whenever the load stops or
  // starts being wanted, and cleared when the load settles or on unmount.
  const armGiveUp = useCallback((launched: LaunchedLoad) => {
    if (launched.timer !== null) clearTimeout(launched.timer);
    const delay = Math.max(0, followerLoadGiveUpAt(launched.startedAt, launched.unwantedSince) - Date.now());
    launched.timer = setTimeout(() => {
      launched.timer = null;
      if (!mountedRef.current || launchedLoadRef.current !== launched) return;
      launched.givenUp = true;
      launchedLoadRef.current = null;
      if (followerLoadGiveUp(launched.key, wantedKeyRef.current) === 'failed') {
        launched.reportCeiling?.();
        dispatchLoad({ type: 'failed', key: launched.key, text: 'Failed to load PDF', tone: 'danger' });
      } else {
        dispatchLoad({ type: 'superseded', key: launched.key });
      }
    }, delay);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    // StrictMode's remount in dev: the cleanup below cleared the timer of a
    // load that is still in flight, so arm it again.
    const launched = launchedLoadRef.current;
    if (launched) armGiveUp(launched);
    return () => {
      mountedRef.current = false;
      const inFlight = launchedLoadRef.current;
      if (inFlight?.timer != null) {
        clearTimeout(inFlight.timer);
        inFlight.timer = null;
      }
    };
  }, [armGiveUp]);

  // The grace runs from when the load in flight stopped being wanted, without
  // a break: the leader coming back to its key cancels it (the ceiling still
  // holds), and moving on between other charts does not restart it.
  useEffect(() => {
    const launched = launchedLoadRef.current;
    if (!launched) return;
    const unwanted = wantedKey !== launched.key;
    if (unwanted === (launched.unwantedSince !== null)) return;
    launched.unwantedSince = unwanted ? Date.now() : null;
    armGiveUp(launched);
  }, [wantedKey, armGiveUp]);

  // Drop any PDF and failure when a song switches to native rendering — the
  // PDF-loading effect below skips the fetch entirely once useNativeBarstock
  // is true. Forgetting the document means a leader going PDF song →
  // BarStock chart → the same PDF song reloads it rather than leaving a blank
  // screen.
  useEffect(() => {
    if (useNativeBarstock) dispatchLoad({ type: 'dropped' });
  }, [useNativeBarstock]);

  // #367: a followed song lands in History (and emits `song_open`) once per
  // song change, keyed on the song itself (buildFollowerSongKey), not on the
  // load key: a resolution that changes under the same song (pending → held,
  // the catalog landing after a PDF loaded) is not a new view. A page turn or
  // a re-render never records. What is recorded is what the follower actually
  // rendered: the leader's published key / octave / language / options
  // (decodeFromSharedSong) under the follower's own instrument, titled with
  // the follower's own copy's title (#683, followedViewRecording). A chart the
  // follower does not hold records nothing, and a user-held chart sends no
  // `song_open` (telemetry never gets its title). The entry shape is the pure
  // helper the browse path uses too, so the two can never drift. History is a
  // sequential log — no dedupe beyond this guard. The guard's key leaves out the
  // leader's layout (#987): it reloads the chart (it is in the load key) but the
  // History row stores no layout, so a layout-only change is not a new view.
  const recordedSongKeyRef = useRef<string | null>(null);
  const addHistoryEntryRef = useRef(addHistoryEntry);
  addHistoryEntryRef.current = addHistoryEntry;
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const recordFollowedView = useCallback((song: SharedSong, instrumentId: string) => {
    const key = buildFollowerSongKey({ ...song, layout: undefined });
    if (recordedSongKeyRef.current === key) return;
    const recording = followedViewRecording(resolutionRef.current);
    if (!recording.history) return;
    recordedSongKeyRef.current = key;
    const title = recording.title ?? song.title;
    // The row a tap on the chart that opened writes: its own song id, and for a stand-in the key it opened at.
    const rendition = decodeFromSharedSong(song);
    const resolution = resolutionRef.current;
    const standIn = resolution && 'standIn' in resolution ? resolution.standIn : undefined;
    const concertKey = standIn ? standInOpenKey(rendition, standIn.entry) ?? '' : rendition.concertKey;
    const view = { ...songViewFromRendition({ ...rendition, title, concertKey }), songID: recording.songID ?? null };
    const { entry, beacon } = buildSongViewRecord(view, instrumentId, catalogRef.current);
    addHistoryEntryRef.current?.(entry);
    if (recording.telemetry) sendTelemetry('song_open', beacon);
  }, []);

  // Native barstock / chords-view path: rendered synchronously from the
  // catalog, so the view is "rendered" as soon as the key settles.
  useEffect(() => {
    const song = currentSongRef.current;
    if (!useNativeBarstock || !songKey || !song || !instrument) return;
    recordFollowedView(song, instrument.id);
  }, [useNativeBarstock, songKey, instrument, recordFollowedView]);

  useEffect(() => {
    const song = currentSongRef.current;
    if (!songKey || !song || !instrument) {
      return;
    }
    if (useNativeBarstock) {
      return; // Rendered natively from the catalog — no PDF fetch needed
    }
    if (followerKind === 'pending' || followerKind === 'not-held') {
      // #683: the follower does not hold this chart (or cannot tell yet).
      // Nothing to load; the panel below says so. Coming back to the last
      // song afterwards is a new view of it.
      dispatchLoad({ type: 'dropped' });
      recordedSongKeyRef.current = null;
      return;
    }
    if (sourcePending) {
      // #1087: the chords form is in flight for a leader on the chords view.
      // Wait for it — firing the PDF now would compile a sheet we're about to
      // replace with the chart, and flash it on screen on the way there. A
      // form that settles with none turns the chords outcome into its
      // fallback, which loads then.
      return;
    }
    if (awaitingReady) {
      // #44: the catalog, the switch or the renderer is not in yet. Drawn now, a hosted chart goes to the server by
      // title and is not redrawn when they land, because its load key does not change.
      return;
    }
    // One load at a time (#1073): nothing starts while one runs, and a key
    // that loaded or failed is not asked for again until another loads. The
    // result is the wanted key or null.
    const key = nextFollowerLoad(load, wantedKey);
    if (key === null || key !== wantedKey) return;
    // StrictMode runs this effect twice on mount with the same `load`, whose
    // `running` the first run's `started` has not reached yet.
    if (launchedLoadRef.current?.key === key) return;
    const launched: LaunchedLoad = {
      key, startedAt: Date.now(), unwantedSince: null, timer: null, givenUp: false, reportCeiling: null,
    };
    launchedLoadRef.current = launched;
    dispatchLoad({ type: 'started', key });
    armGiveUp(launched);

    // This load is over: its timer is cleared and the slot is free.
    const settle = () => {
      if (launched.timer !== null) {
        clearTimeout(launched.timer);
        launched.timer = null;
      }
      if (launchedLoadRef.current === launched) launchedLoadRef.current = null;
    };
    // The leader moved on, the follower closed, or the load was given up on
    // while it ran: its result must never reach the state as `loaded` or
    // `failed`. One given up on already reported, so it dispatches nothing.
    const superseded = () => launched.givenUp || !mountedRef.current || wantedKeyRef.current !== key;
    const settleSuperseded = () => {
      settle();
      if (mountedRef.current && !launched.givenUp) dispatchLoad({ type: 'superseded', key });
    };

    // Put a freshly loaded blob URL on screen: it replaces the held document
    // (whose URL the effect on `load.doc` revokes), and the view is recorded
    // now that it has rendered. Shared by every PDF path below.
    const showPdf = (blobUrl: string) => {
      dispatchLoad({ type: 'loaded', key, url: blobUrl });
      recordFollowedView(song, instrument.id);
      setScale(calculateOptimalScale());
      console.log('🎵 PDF loaded for follower');
    };

    const loadPdf = async () => {
      const startedAt = Date.now();
      // The route is keyed by title, so ask for the follower's own copy by its
      // own title when the resolution found one (#683): found by id, it can
      // carry another title than the leader's — whose title, for a user-held
      // chart, never reaches telemetry. No entry: the leader's title, as before.
      const title = entryOf(resolutionRef.current)?.title ?? song.title;
      // A hosted chart failed at the ceiling is reported as a thrown error on
      // this path would be, as a timeout at the stage it was waiting on.
      let stage: PdfLoadStage = 'generate';
      launched.reportCeiling = () => trackPdfLoadFailed({
        title,
        stage,
        kind: 'timeout',
        ms: Date.now() - startedAt,
        source: 'follow',
      });

      try {
        // Rendition propagation review, fix 2: one decode path. Render from
        // the same decoder the history row uses (recordFollowedView), so key
        // precedence and which params reach the API can never disagree.
        // Reserved legacy keys (whatClef, tempoBpm…) no longer ride along;
        // the follower's personal params are merged inside api.generatePDF.
        // #987: followerRenderParams binds the leader's layout, so the
        // follower's own Layout preference loses to it while following.
        const request = encodeGenerateRequest(decodeFromSharedSong(song));
        // A stand-in opens at the leader's key, else its own (standInOpenKey).
        const standIn = resolutionRef.current?.kind === 'generate' ? resolutionRef.current.standIn : undefined;
        const concertKey = standIn ? standInOpenKey(request, standIn.entry) ?? '' : request.concertKey;
        const params = followerRenderParams(song);
        console.log('🎵 Loading PDF for follower:', title, 'in', concertKey, 'octave:', request.octaveOffset, 'params:', params);
        const response = await renderChart({
          title,
          entry: entryOf(resolutionRef.current) ?? undefined,
          concertKey,
          instrument,
          octaveOffset: request.octaveOffset,
          params,
          availableParams: allowedParamsForSong(entryOf(resolutionRef.current)),
          telemetry: { source: 'follow' },
        });

        if (superseded()) {
          takePdfLoadTiming(response.url); // leader moved on — nothing will render this
          releaseOwnedUrl(response);
          settleSuperseded();
          return;
        }
        stage = 'download';

        // Fetch the PDF and create a blob URL. The ok guard matters here too:
        // an expired/denied presigned URL 403s with an XML error body, and
        // without the check that body would be handed to react-pdf as if it
        // were the chart.
        let blob: Blob;
        try {
          blob = await downloadPdfBlob(response.url, {
            title,
            source: 'follow',
            startedAt,
          });
        } finally {
          releaseOwnedUrl(response);
        }
        const blobUrl = URL.createObjectURL(blob);
        // The Document below renders the blob URL, so the open's timing
        // entry (keyed on response.url by api.generatePDF) follows it.
        aliasPdfLoadTiming(response.url, blobUrl);

        if (superseded()) {
          takePdfLoadTiming(blobUrl); // a revoked blob URL must never stay a key
          URL.revokeObjectURL(blobUrl);
          settleSuperseded();
          return;
        }

        settle();
        showPdf(blobUrl);
      } catch (err) {
        if (superseded()) {
          settleSuperseded();
          return;
        }
        settle();
        console.error('Failed to load PDF:', err);
        // api.generatePDF and the download check already reported
        // themselves; this covers everything else (e.g. a network error on
        // the download fetch).
        if (needsTelemetry(err)) {
          const status = failureStatusOf(err);
          trackPdfLoadFailed({
            title,
            stage: 'generate',
            kind: pdfLoadBeaconKind(status, failureKindOf(err)),
            status,
            ms: Date.now() - startedAt,
            source: 'follow',
          });
        }
        dispatchLoad({
          type: 'failed',
          key,
          text: err instanceof Error ? err.message : 'Failed to load PDF',
          tone: 'danger',
        });
      }
    };

    // #683: the follower's own Drive copy. A Drive LilyPond chart is their
    // Core through the render route at the leader's key, octave and options
    // (the same decode the generate path sends), for their own instrument and
    // clef; an uploaded PDF is read out of their Drive. Both open functions
    // run with `report: false`: a failed read shows in the error panel below
    // and never also raises the app-wide viewer error. The render route's 403
    // shows there as a plain line with no Error heading
    // (lilypondOpenFailureLogic). These are user-held charts, so a failure
    // sends no beacon (telemetry never gets their titles), and there is no
    // generate timing entry to alias or discard.
    const loadDriveCopy = async (resolution: Extract<FollowerChart, { kind: 'render' | 'drive-pdf' }>) => {
      try {
        let opened: { pdfUrl: string; metadata?: { pageRange?: PageRange } };
        if (resolution.kind === 'render') {
          const renderChart = renderLilypondChartRef.current;
          if (!renderChart) throw new Error('Failed to load PDF');
          const request = encodeGenerateRequest(decodeFromSharedSong(song));
          // A stand-in opens at the leader's key, else its own (standInOpenKey).
          const concertKey = resolution.standIn ? standInOpenKey(request, resolution.entry) : request.concertKey || null;
          opened = await renderChart(
            resolution.entry,
            { concertKey, octaveOffset: request.octaveOffset, params: followerRenderParams(song) },
            { report: false },
          );
        } else {
          const readPdf = readUploadedPdfRef.current;
          if (!readPdf) throw new Error('Failed to load PDF');
          opened = await readPdf(resolution.entry, { report: false });
        }

        if (superseded()) {
          URL.revokeObjectURL(opened.pdfUrl); // leader moved on — nothing will render this
          settleSuperseded();
          return;
        }

        settle();
        const range = opened.metadata?.pageRange;
        if (range) setDocRange({ url: opened.pdfUrl, range });
        showPdf(opened.pdfUrl);
      } catch (err) {
        if (superseded()) {
          settleSuperseded();
          return;
        }
        settle();
        console.error('Failed to load PDF:', err);
        const failure = lilypondOpenFailure(err);
        dispatchLoad({
          type: 'failed',
          key,
          text: err instanceof Error ? failure.text : 'Failed to load PDF',
          tone: failure.tone,
        });
      }
    };

    const resolution = resolutionRef.current;
    if (resolution?.kind === 'render' || resolution?.kind === 'drive-pdf') {
      loadDriveCopy(resolution);
    } else {
      loadPdf();
    }
    // No cleanup: the effect re-runs on every change of `load`, and a load in
    // flight is never cancelled by it. It asks `superseded()` when it settles,
    // and its timer (armGiveUp) is cleared on unmount.
  }, [load, wantedKey, songKey, followerKind, instrument, calculateOptimalScale, useNativeBarstock, sourcePending, awaitingReady, recordFollowedView, armGiveUp]);

  // Leak 5 (rendition propagation review): apply the leader's rendition tempo
  // (followedTempo, above) to this follower's metronome, with the resolved
  // shelf entry's tempo (the follower's own copy; none when they do not hold
  // it) as the Reset baseline — the same shape the viewers use. The song key
  // excludes tempo, so this has its own effect and a tempo change never
  // reloads the PDF.
  const catalogTempo = followerEntry?.tempo_bpm ?? null;
  const catalogTimeSig = followerEntry?.time_signature ?? null;
  useEffect(() => {
    if (!currentSong) return;
    metronome.syncFromRendition(
      followedTempo,
      followedTimeSig as import('@/lib/metronomeEngine').TimeSignature | null,
      {
        catalogBpm: catalogTempo,
        catalogTimeSig: catalogTimeSig as import('@/lib/metronomeEngine').TimeSignature | null,
      },
    );
  }, [songIdentity, followedTempo, followedTimeSig, catalogTempo, catalogTimeSig]); // eslint-disable-line react-hooks/exhaustive-deps

  // The held document's blob URL is revoked when it leaves the state (another
  // loaded, or it was dropped) and on unmount. Nothing else revokes it. Its
  // timing entry goes first: a document that was drawn gave it up at
  // reportPdfLoadOk, and one never drawn must not leave it keyed on a
  // revoked URL.
  const heldDocUrl = load.doc?.url ?? null;
  useEffect(() => {
    if (heldDocUrl === null) return;
    return () => {
      takePdfLoadTiming(heldDocUrl);
      URL.revokeObjectURL(heldDocUrl);
    };
  }, [heldDocUrl]);

  if (!followingSession) {
    return null;
  }

  const participantCount = participants.length;

  // #683 ruling 4: the follower's own copy opened, but its version differs
  // from the leader's (resolveFollowerChart: a Drive copy, both versions
  // known). The note shows only while that copy is the chart on screen: the
  // native chart, or the PDF loaded for this song (not the previous song's
  // PDF while this one loads, not over a failed read).
  const copyDiffers = followerChart !== null && 'differs' in followerChart && followerChart.differs;
  const ownCopyShown = followerKind === 'native'
    ? useNativeBarstock
    : view.docUrl !== null;
  const showDiffersNote = copyDiffers && ownCopyShown;
  // Rule 6 (chart import Phase 3, Part B): the follower's own chart of the song stands in for the leader's, and
  // says so while it is the chart on screen. A same-bytes match has no line.
  const standIn = followerChart !== null && 'standIn' in followerChart ? followerChart.standIn ?? null : null;
  const standInNote = standIn && currentSong && ownCopyShown ? standInLine(standIn, currentSong.title) : null;
  // A B♭ or E♭ PDF standing in reads the leader's key change as a concert key; the octave notice is untouched.
  const keyToast = keyChangeNotification && standIn && currentSong && ownCopyShown
    ? standInKeyChangeText(standIn, currentSong.concertKey) ?? keyChangeNotification
    : keyChangeNotification;
  const changeNotification = keyToast || octaveChangeNotification;
  // The document drawn below, null when none is (#1073).
  const docUrl = view.docUrl;
  // The spinner also covers a chords form in flight
  // (#1073, #1087), which leave nothing wanted yet; never over a native BarStock chart.
  const chartLoading = view.loading || (sourcePending && !useNativeBarstock);

  // An uploaded PDF has no key to show (#683); its song box keeps the title
  // and how long the song has been up.
  const concertLabel = concertKeyLabel(currentSong);

  // Other followers (excluding leader and self)
  const otherFollowers = Object.entries(followingSession.participants)
    .filter(([uid]) => uid !== followingSession.leaderId && uid !== user?.uid)
    .map(([, p]) => p.name);

  return (
    <div data-ground="studio" className="fixed inset-0 bg-white z-50 flex flex-col">
      {/* Change notification toast */}
      {changeNotification && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[60] animate-in fade-in slide-in-from-top-2 duration-300">
          <div className="px-4 py-2 bg-forge-500/90 backdrop-blur-md rounded-full text-on-accent text-sm font-medium shadow-lg">
            {changeNotification}
          </div>
        </div>
      )}

      {/* Header with leader info and stop button. A viewer toolbar for the
          metronome's outside-tap check (#626): it holds the opener, so a
          pointerdown here must not close the overlay for the click to reopen.
          The row wraps when it is wider than the screen: on a phone the pill
          takes the first line and the controls the next, at the right. Below
          sm Page 2 and Leave show their icon only, like End for everyone;
          each keeps its name. */}
      <div
        data-testid="follower-top-chrome"
        className="absolute top-4 left-4 right-4 z-50 flex flex-col items-center pointer-events-none"
        style={{ top: 'calc(env(safe-area-inset-top, 0px) + 1rem)' }}
      >
      <div
        data-viewer-toolbar
        className={`self-stretch flex flex-wrap items-center justify-between gap-2 transition-opacity duration-300 ${
          showControls ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Leader info + participant count */}
        <div data-testid="follower-leader-pill" className="flex items-center gap-2 px-3 py-2 bg-black/60 backdrop-blur-md rounded-full border-2 border-line">
          <PiUserFill className={leaderIsStale ? 'text-amber-400' : 'text-accent'} />
          <span className="text-ink-strong text-sm">
            {leaderIsStale ? (
              <span className="text-amber-300">Leader offline</span>
            ) : (
              <>Following <span className="font-medium">{followingSession.leaderName}</span></>
            )}
          </span>
          {participantCount > 1 && (
            <div className="relative">
              <button
                onClick={() => (showFollowerList ? setShowFollowerList(false) : openSurface('follower-list'))}
                className="flex items-center gap-1 text-ink-strong text-xs ml-1"
              >
                <PiUsersFill className="text-xs" />
                {participantCount}
              </button>
              {showFollowerList && otherFollowers.length > 0 && (
                <div className="absolute top-full left-0 mt-1 bg-panel border-2 border-line-strong rounded-none shadow-xl overflow-hidden min-w-[150px]">
                  <div className="px-3 py-1.5 border-b border-line text-xs text-ink-muted">
                    Also following
                  </div>
                  {otherFollowers.map((name, i) => (
                    <div key={i} className="px-3 py-1.5 text-sm text-ink-hover flex items-center gap-2">
                      <PiUserFill className="text-xs text-ink-dim" />
                      {name}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Controls */}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {/* Metronome */}
          {metronome.sessionActive ? (
            <MetronomeFloatingControl
              state={metronome}
              onExpand={() => openSurface('metronome')}
              ground="sheet"
              rulerPlacement="below"
            />
          ) : (
            <button
              onClick={() => openSurface('metronome')}
              className="px-3 py-2 bg-black/60 backdrop-blur-md text-ink-strong border-2 border-line rounded-full text-sm"
            >
              Metronome
            </button>
          )}

          {/* Page 2 Mode toggle */}
          <button
            onClick={togglePage2Mode}
            aria-pressed={page2Mode}
            className={`flex items-center gap-2 px-3 py-2 rounded-full transition-colors ${
              page2PillStateClasses(page2Mode)
            }`}
            title="Page 2 Mode: Show one page ahead of leader"
          >
            <PiStackFill />
            <span className="sr-only sm:not-sr-only text-sm font-medium">Page 2</span>
          </button>

          {/* Minimize button */}
          <button
            onClick={hideFollowerView}
            className="flex items-center gap-2 px-3 py-2 bg-black/60 backdrop-blur-md text-ink-strong border-2 border-line rounded-full transition-colors hover:bg-surface-active"
            title="Minimize - keep following in background"
          >
            <PiArrowsInSimpleBold />
          </button>

          {/* #55: End for everyone, beside Leave. While the leader is offline
              the End Session button below already ends it for everyone. */}
          {!leaderIsStale && (
            <EndForEveryoneControl names={endConfirmNames(followingSession)} onConfirm={endForEveryone} />
          )}

          {/* End Session (stale leader) or Leave */}
          {leaderIsStale ? (
            <button
              onClick={endStaleSession}
              className="flex items-center gap-2 px-4 py-2 bg-amber-600 hover:bg-amber-500 rounded-full text-on-accent shadow-lg transition-colors"
            >
              <PiWarningFill />
              <span className="text-sm font-medium">End Session</span>
            </button>
          ) : (
            <button
              onClick={stopFollowing}
              className="flex items-center gap-2 px-4 py-2 bg-danger-press hover:bg-danger-strong rounded-full text-on-accent shadow-lg transition-colors"
            >
              <PiXBold />
              <span className="sr-only sm:not-sr-only text-sm font-medium">Leave</span>
            </button>
          )}
        </div>
      </div>

      {/* #683 ruling 4: a standing note that the follower's own copy differs
          from the leader's. Not gated on showControls: it stays when the
          controls auto-hide, and stays where it is (the hidden row keeps its
          height). Centred under the toolbar row, whatever height the row has
          (#183), in the follower's translucent chrome (chrome over a chart
          stays translucent, CLAUDE.md), and never takes a tap. */}
      {showDiffersNote && (
        <div
          data-testid="follower-differs"
          className={`${FOLLOWER_NOTE_CLASSES} whitespace-nowrap`}
        >
          {FOLLOWER_COPY.differs}
        </div>
      )}

      {/* Rule 6: the follower's own chart of the song stands in for the
          leader's. Where the differs note sits (never both: a stand-in never
          differs), in the same translucent chrome, and never takes a tap. Its
          two-key line is long, so it wraps inside the screen on a phone (max-w). */}
      {standInNote && (
        <div
          data-testid="follower-stand-in"
          className={`${FOLLOWER_NOTE_CLASSES} w-max max-w-[calc(100vw-2rem)] whitespace-normal text-center`}
        >
          {standInNote}
        </div>
      )}
      </div>

      {/* Current song info. Visible on recent activity (showControls) OR
          briefly after the followed song changes (recentSongChange) — a
          follower who isn't touching their device otherwise gets no signal
          at all that the leader switched songs (Eric, 08-22 smoke). */}
      {currentSong && (
        <div
          data-testid="follower-song-info"
          className={`absolute bottom-4 left-4 z-50 transition-opacity duration-300 ${
            showControls || recentSongChange ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="px-4 py-2 bg-black/60 backdrop-blur-md rounded-none border-2 border-line">
            <p className="text-ink-strong font-medium">{currentSong.title}</p>
            {(concertLabel || songDuration > 0) && (
              <p className="text-ink-muted text-sm">
                {concertLabel}
                {songDuration > 0 && (
                  <span className={`${concertLabel ? 'ml-3 ' : ''}text-ink-dim`}>{formatDuration(songDuration)}</span>
                )}
              </p>
            )}
          </div>
        </div>
      )}

      {/* PDF Content */}
      <div
        className="relative flex-1 overflow-hidden flex items-center justify-center"
      >
        {chartLoading && (
          <div className="text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto mb-4" />
            <p className="text-ink-faint">Loading chart...</p>
          </div>
        )}

        {view.error && (
          <div className="text-center max-w-md">
            {view.error.tone === 'danger' && <p className="text-danger-strong text-lg font-semibold mb-2">Error</p>}
            <p className="text-ink-faint">{view.error.text}</p>
          </div>
        )}

        {!currentSong && !view.loading && (
          <div className="text-center">
            <p className="text-ink-dim text-lg">Waiting for leader to select a song...</p>
          </div>
        )}

        {/* #683: a user-held chart not on the shelf while the shelf is still
            loading. Resolves to the chart or to "not held" by itself. */}
        {currentSong && followerChart?.kind === 'pending' && !view.loading && !view.error && (
          <div data-testid="follower-pending" className="text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto mb-4" />
            <p className="text-ink-faint">{FOLLOWER_COPY.checking}</p>
          </div>
        )}

        {/* #683: the follower does not hold the leader's chart. They keep
            following: the next chart they hold opens by itself. */}
        {currentSong && followerChart?.kind === 'not-held' && !view.loading && !view.error && (
          <div data-testid="follower-not-held" className="text-center max-w-md">
            <p className="text-ink-dim text-lg font-medium">{currentSong.title}</p>
            <p className="text-ink-faint mb-4">{FOLLOWER_COPY.following(followingSession.leaderName)}</p>
            <p className="text-ink-dim text-lg">{FOLLOWER_COPY.notHeld}</p>
            {followerChart.publisher && (
              <p className="text-ink-faint">{followerMissingLine(followerChart.publisher, publisher)}</p>
            )}
          </div>
        )}

        {/* Native barstock chart (#186 A3) — replaces the PDF pipeline when
            the leader's chart resolves to BarStock text on the follower's
            shelf (hosted or their own Drive copy, #683), so key changes
            render instantly instead of round-tripping through /generate. */}
        {useNativeBarstock && printChart && (
          // Keyed on the song, not the key: a new song's body starts fresh,
          // a transposed one keeps the reader's place (the body's page anchor).
          // On a phone the body and the dock stay inside the safe area (notch,
          // status bar), as on the viewer's phone root (#728).
          <div
            key={songIdentity ?? undefined}
            className={`self-stretch w-full h-full flex flex-col bg-deep${
              sheetPhone ? ' pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]' : ''
            }`}
          >
            <BarstockPagedBody
              chart={printChart}
              barlineStyle={sheetBarlines}
              textStep={sheetTextStep}
              updatedAt={sheetUpdatedAt}
              page={sheetPage}
              onPageChange={setSheetPage}
              onNumPages={setSheetNumPages}
              markedRow={markedRow}
              followMeasure={followMeasure}
              phone={sheetPhone}
              showIndicator={!sheetPhone}
              squareRows={followerChart?.kind === 'chords'}
            />
            {/* #728: on a phone the page indicator sits in a strip under the
                page, never over a row. Right-aligned: the song box floats
                bottom-left. */}
            {sheetPhone && (
              <div
                data-testid="barstock-phone-dock"
                className="shrink-0 flex items-center justify-end px-3 py-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]"
              >
                <div
                  data-testid="barstock-page-indicator"
                  className={`${sheetNumPages > 1 ? 'text-lg' : 'text-xs'} font-medium text-ink-muted tabular-nums`}
                >
                  {pageIndicatorText(clampPage(sheetPage, sheetNumPages) + 1, sheetNumPages)}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Count-in countdown (#260) — the leader now broadcasts at count-in
            START with a future originAt, so followers know a song is about to
            start before the first real beat. Overlays the chart panel; the
            dot itself needs no separate handling here (see the recompute
            effect above), it's already parked at the start line. */}
        {useNativeBarstock && countInRemaining != null && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/50 pointer-events-none">
            <div className="px-10 py-8 bg-black/70 backdrop-blur-md rounded-2xl border-2 border-line text-center">
              <p className="text-ink-muted text-sm uppercase tracking-widest mb-2">Count-in</p>
              <p className="text-accent text-7xl font-bold tabular-nums leading-none">
                {countInRemaining}
              </p>
            </div>
          </div>
        )}

        {/* Waiting for next page (Page 2 mode on last page) */}
        {isWaitingForNextPage && view.docUrl && !view.loading && (
          <div className="text-center">
            <div className="px-6 py-4 bg-black/60 backdrop-blur-md rounded-lg border-2 border-line">
              <p className="text-ink-strong text-lg font-medium mb-1">Waiting for next page</p>
              <p className="text-ink-muted text-sm">Leader is on the last page</p>
            </div>
          </div>
        )}

        {docUrl && !view.loading && !isWaitingForNextPage && (
          <Document
            file={docUrl}
            onLoadSuccess={({ numPages: count }) => {
              setLoadedPages({ url: docUrl, count });
              reportPdfLoadOk(docUrl);
            }}
            onLoadError={(err) => dispatchLoad({ type: 'docFailed', url: docUrl, text: err.message })}
            loading={null}
          >
            {pagesMissing ? (
              <p role="status" className="text-ink-hover text-lg text-center max-w-md px-6">{manySongsPdfCopy.pagesMissing}</p>
            ) : (
            <div className={`flex ${isLandscape ? 'flex-row' : 'flex-col'} items-center justify-center`}>
              <Page
                pageNumber={docPageOf(pageRange, currentPage)}
                scale={scale}
                renderTextLayer={false}
                renderAnnotationLayer={false}
              />
              {isLandscape && currentPage + 1 <= numPages && (
                <Page
                  pageNumber={docPageOf(pageRange, currentPage + 1)}
                  scale={scale}
                  renderTextLayer={false}
                  renderAnnotationLayer={false}
                />
              )}
            </div>
            )}
          </Document>
        )}

        {/* Page indicator (synced to leader) */}
        {numPages > 1 && docUrl && !view.loading && (
          <div
            className={`absolute bottom-4 right-4 transition-opacity duration-300 ${
              showControls ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div className="px-3 py-2 bg-black/60 backdrop-blur-md rounded-none border-2 border-line">
              <span className="text-ink-strong text-sm">
                Page {currentPage} / {numPages}
                {page2Mode && <span className="text-accent ml-2">(+{leaderVisiblePages})</span>}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Metronome Overlay */}
      {showMetronomeOverlay && (
        <MetronomeOverlay
          state={metronome}
          onClose={() => setShowMetronomeOverlay(false)}
        />
      )}
    </div>
  );
}
