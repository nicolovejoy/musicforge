import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation, useParams } from 'react-router-dom';
import { TopNav } from './components/TopNav';
import { MAIN_TOP_PAD_CLASS, MAIN_TOP_PAD_NO_NAV_CLASS } from './components/topNavLayoutLogic';
import { joinableSessions } from './components/homeLogic';
import { isViewerCovered } from './components/pdfViewerLogic';
import { getSessionLiveness } from './services/grooveSyncService';
import { HistoryView } from './components/HistoryView';
import { useHistory } from './hooks/useHistory';
import { useOnline } from './hooks/useOnline';
import { PDFViewer } from './components/PDFViewer';
import { BarstockViewer } from './components/BarstockViewer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FeatureErrorFallback } from './components/FeatureErrorFallback';
import { SetlistManager } from './components/SetlistManager';
import { SetlistViewer, type SetlistSpinHandler, type SetlistSpinSelection } from './components/SetlistViewer';
import { SetlistPrintView } from './components/SetlistPrintView';
import { SetlistOfflineNotice } from './components/SetlistOfflineNotice';
import { setlistReadFailureOutcome } from './components/setlistRouteLogic';
import type { ChartProviders } from './components/setlistPrefetch';
import { WhoMakesItPage } from './components/WhoMakesItPage';
import { AppOpenBeacon } from './components/AppOpenBeacon';
import { SignIn } from './components/SignIn';
import { JoinLandingScreen } from './components/JoinLandingScreen';
import { HowItWorksPage } from './components/HowItWorksPage';
import { TermsPage } from './components/TermsPage';
import type { PublicPageId } from './components/PublicPageShell';
import { publicPageForPath, publicPageFrame } from '@/utils/publicPageFrameLogic';
import { UsageDashboard } from './components/UsageDashboard';
import { PersonView } from './components/PersonView';
import { PERSON_ROUTE_PATH } from './components/usageDashboardLogic';
import { OnboardingModal } from './components/OnboardingModal';
import { InstrumentPickerModal } from './components/InstrumentPickerModal';
import { JoinBandModal } from './components/JoinBandModal';
import { GrooveSyncFollower } from './components/GrooveSyncFollower';
import { followerShelfReady } from '@/utils/grooveSyncFollowerLogic';
import { SESSION_ROW_ICON, sessionRowTone } from './components/sessionControlIcons';
import {
  dismissOfferLabel, sessionControlRows, sessionControlState, undismissedOffers, withDismissed,
  type SessionControlInput, type SessionControlRow,
} from './utils/grooveSyncSessionControlLogic';
import { GrooveSyncJoinBadge } from './components/GrooveSyncJoinBadge';
import { useGroups } from './contexts/GroupsContext';
import { FeedbackLauncher } from './components/FeedbackLauncher';
import { FeedbackModal } from './components/FeedbackModal';
import { DeviceRenderNotice } from './components/DeviceRenderNotice';
import { DEVICE_RENDER_NOTICE_DIALOG_ID, deviceRenderNoticeOwed, deviceRenderNoticeHeldBack } from './components/deviceRenderNoticeLogic';
import { useOtherDialogOpen } from './hooks/useOtherDialogOpen';
import { AddChartDialog } from './components/AddChartDialog';
import { ImportPdfsDialog, type BookFollow } from './components/ImportPdfsDialog';
import { opensImportList } from './lib/musicXml/musicXmlImportLogic';
import { EditPdfDetailsDialog } from './components/EditPdfDetailsDialog';
import { EditSongsDialog } from './components/EditSongsDialog';
import { SongVersionsDialog } from './components/SongVersionsDialog';
import { groupOf } from '@/utils/songVersionsLogic';
import versionsCopy from '@/content/songVersions.json';
import { feedbackLauncherVisible, feedbackLauncherOffsetClass, feedbackLauncherClearanceClass } from '@/utils/feedbackLauncherLogic';
import { isEditorInView, isNavDrawn, joinBadgeState } from './components/joinBadgeLogic';
import { GrooveSyncReturnBanner } from './components/GrooveSyncReturnBanner';
import { WhatsNewModal } from './components/WhatsNewModal';
import { LibraryBadge } from './components/LibraryBadge';
import { libraryBadgeText } from './components/libraryBadgeCopy';
import { ConsentGate } from './components/ConsentGate';
import { consentNeed, deviceLibraryFetchAllowed, initialEmailOptIn } from '@/utils/consentGateLogic';
import { EmailConfirmScreen } from './components/EmailConfirmScreen';
import { confirmedToastStep, emailConfirmScreenUp, justConfirmed, loadContinuedUids, saveContinuedUid } from './components/emailConfirmLogic';
import emailConfirmCopy from './content/emailConfirm.json';
import { SearchOverlay } from './components/SearchOverlay';
import { SpinOverlay } from './components/SpinOverlay';
import {
  getSearchContext,
  performSetlistSearchAdd,
  searchAddFields,
  resolveSetlistSearchAccess,
  type LoadedSetlistSearchAccess,
  type SearchAction,
  type SetlistSearchLoad,
} from './components/searchOverlayLogic';
import { Toast } from './components/ui/Toast';
import { TOAST_DOCK } from './components/ui/toastDock';
import { holdingKindOfView } from './types/songFormat';
import { viewerDeletePlan, viewerDeletedNotice, isLastCollectionEntry, type ViewerDeletePlan } from './utils/viewerDeleteLogic';
import { DRIVE_TRASH_LINK_LABEL } from './components/draftDeleteCopyLogic';
import { useViewerDelete } from './hooks/useViewerDelete';
import { SongwriterView } from './components/SongwriterView';
import { buildMetadata as buildMetadataPure } from './components/buildMetadata';
import { useCatalogEnterHandlers } from '@/hooks/useCatalogEnterHandlers';
import { usePreferredVersion } from '@/hooks/usePreferredVersion';
import { useAuth } from './contexts/AuthContext';
import { setlistWriteNoticeText } from './utils/setlistWriteNotice';
import { useUserProfile } from './contexts/UserProfileContext';
import { useStorage } from './contexts/StorageContext';
import { useSetlists } from './contexts/SetlistContext';
import manySongsCopy from '@/content/manySongsPdf.json';
import { offersEditSongs } from '@/utils/contentsEditorLogic';
import { setlistItemsOfCollection } from './utils/collectionSetlistLogic';
import { bookLineRemovals, entriesOfBook, heldBooksOfShelf, removeBookConfirmText, removeBookFailedLine, removeBookOffer, removedBookNotice, type HeldBook } from './utils/removeBookLogic';
import { followBookLinesIn, notConnectedReason, removeBook, removeBookLines } from './services/removeBook';
import { setlistsToFollow } from './utils/bookLinesFollowLogic';
import { driveFailureReason } from './storage/driveFailureReason';
import type { StoredCollection } from './storage/driveTypes';
import { useScoreMirror } from './contexts/MirrorContext';
import { KeptPdfsProvider } from './contexts/KeptPdfsContext';
import { useIncludeStamp, useReleaseSeed } from './hooks/useIncludeFill';
import { useDeviceLibrary } from './hooks/useDeviceLibrary';
import { libraryIncludeVersionOf } from './utils/deviceLibraryLogic';
import { useDeviceLibrarySwitch, useHeldCopyRefreshSwitch, useRenderSwitch, useRenderSwitchKnown, useSwitchesConfirmed } from './contexts/RenderSwitchContext';
import { NO_OPEN_CHARTS, openChartsOf, type OpenCharts } from './utils/heldCopyRefreshLogic';
import { useDriveOAuthResult } from './hooks/useDriveOAuthResult';
import { useUploadPdf } from './hooks/useUploadPdf';
import { pdfDropAction, uploadIntentLive } from './storage/uploadAfterConnectLogic';
import { usePdfDrop } from './hooks/usePdfDrop';
import pdfDetailsCopy from './content/pdfDetails.json';
import { useGrooveSync } from './contexts/GrooveSyncContext';
import { useCatalog } from './hooks/useCatalog';
import { browseCatalogState } from './hooks/catalogStatusLogic';
import { CatalogOutageBanner, CatalogUnavailable, DriveListFailedBanner, DriveReconnectBanner } from './components/CatalogStatusNotice';
import { UploadFailedBanner } from './components/UploadFailedBanner';
import { MacDataAccessNotice } from './components/MacDataAccessNotice';
import { macDataAccessNoticeHeldBack } from './components/macDataAccessNoticeLogic';
import { noDriveGrantKnown, showReconnectStripe, visibleDriveListError } from './storage/driveReconnectLogic';
import { useWhatsNew } from './hooks/useWhatsNew';
import { shouldAutoOpenWhatsNew, shouldAutoCloseWhatsNew, shouldShowLibraryBadge, type WhatsNewOpen } from './hooks/whatsNewLogic';
import { useSongBrowser } from './hooks/useSongBrowser';
import { useWideLayout } from './hooks/useWideLayout';
import { useSearchOpening } from '@/hooks/useSearchOpening';
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts';
import { useSongViewer, openLilypondChartAction, type UseSongViewerReturn } from './hooks/useSongViewer';
import { useChordsView } from './hooks/useChordsView';
import { useChordsViewAddress } from './hooks/useChordsViewAddress';
import { chordsAddressShown } from './utils/chordsViewAddressLogic';
import { chordsFormVersions, resolveChordsViewLyrics, withChordsViewLyrics } from './utils/chordsViewLogic';
import { useAnyDialogOpen } from './hooks/useAnyDialogOpen';
import { SongRoute } from './routes/RouteHandlers';
import { renderReadyForRoute, versionParamFor, withVersionParam } from './routes/songRouteLogic';
import { addressAfterRename, versionParamAfterRename } from './routes/renameAddressLogic';
import { SettingsPage } from './components/settings/SettingsPage';
import { HomeRoute, CatalogAddressRedirect } from './routes/HomeRoute';
import { HOME_RETURN, catalogListReturn } from './routes/homeAddressLogic';
import { CATALOG_ADDRESS } from './utils/catalogAddress';
import { isAppleRelayEmail } from './components/settings/accountIdentityLogic';
import {
  parseJoinCodeFromPath,
  savePendingJoinCode,
  loadPendingJoinCode,
  loadPendingJoin,
  clearPendingJoinCode,
} from './utils/pendingJoinLogic';
import { trackJoinLinkOpened } from './services/telemetry';
import { useSongwriter } from './contexts/SongwriterContext';
import { getSetlist, addItem as addSetlistItem, followCollectionLines, removeCollectionLines, updateItem as updateSetlistItem } from './services/setlistFirestoreService';
import { getGroup } from './services/groupService';
import { BandQRModal } from './components/BandQRModal';
import type { Group } from '@/types/group';
import type { Setlist } from '@/types/setlist';
import type { PdfMetadata, SetlistNavigation, SongNavOptions } from '@/types/app';
import { api } from './services/api';
import { installChartRenderer, createSessionChartRenderer, mirroredCoreText, releaseOwnedUrl, renderChart } from './services/renderChart';
import { getInstrumentById, isBarstockSong, isDriveLilypondSong, isUploadedPdfSong, type Instrument, type SongSummary } from '@/types/catalog';
import { toSongSlug } from './utils/songSlug';
import { allowedParamsForSong } from '@/utils/paramGate';
import { reportLilypondOpenFailure } from '@/services/lilypondOpenFailureLogic';
import type { CatalogTempo } from '@/types/renditionCodec';
import { resolveCatalogEntry } from '@/utils/catalogResolve';
import { findOpenSongRow, findRowForOpenSong, resolveOpenSongRow } from '@/utils/chartHolding';
import { rowShowsSavedDetails, savedDetailsKey, withSavedDetails, type SavedPdfDetails } from '@/utils/pdfDetailsLogic';
import { chartVersionOfOpenChart, rowPointer, rowPointerForEntry, rowPointerForOpenChart } from '@/utils/chartRowPointer';
import type { OpenSource } from './hooks/songViewerReducer';
import { IS_E2E } from '@/e2e/seam';
import { e2eNoteSetlist } from '@/e2e/setlistNoteFixture';
import { PianoKeyGridHarness } from '@/e2e/PianoKeyGridHarness';
import { SetlistRowLayoutHarness } from '@/e2e/SetlistRowLayoutHarness';
import { GrooveSyncEndHarness } from '@/e2e/GrooveSyncEndHarness';
import { GrooveSyncFollowerHarness } from '@/e2e/GrooveSyncFollowerHarness';
import { installE2eRasterize } from '@/e2e/rasterizeSeam';

declare const __BUILD_TIME__: string;

// #856: the e2e-only rasteriser hook (no-op outside `vite --mode e2e`).
installE2eRasterize();

// Setlist detail route — loads setlist by ID and renders SetlistViewer
type SetlistViewerRenderLilypond = UseSongViewerReturn['renderLilypondChart'];
type SetlistViewerOpenUploadedPdf = UseSongViewerReturn['readUploadedPdf'];
type SetlistViewerSaveUploadedPdf = UseSongViewerReturn['saveUploadedPdfOffline'];
interface SetlistDetailProps {
  instrument: Instrument;
  catalog: SongSummary[];
  driveListed?: boolean;
  /** Passed to SetlistViewer: the library has finished loading for stand-ins. Absent: ready. */
  standInReady?: boolean;
  reconnectNeeded?: boolean;
  noDriveGrant?: boolean;
  providers?: ChartProviders;
  onOpenPdfUrl: (url: string, metadata?: PdfMetadata, octaveOffset?: number, params?: Record<string, string | boolean>) => void;
  onOpenBarstock?: (song: SongSummary, concertKey: string, sourceOverride?: import('@/hooks/songViewerReducer').OpenSource, tempoOverrides?: { bpm: number | null; timeSignature: string | null }) => void;
  onSetlistNav: (nav: SetlistNavigation | null, opts?: SongNavOptions) => void;
  onRenderLilypond?: SetlistViewerRenderLilypond;
  onOpenUploadedPdf?: SetlistViewerOpenUploadedPdf;
  /** Save offline keeps the setlist's uploaded PDFs on the device. Absent: they are not kept. */
  onSaveUploadedPdf?: SetlistViewerSaveUploadedPdf;
  onSetlistLoaded?: (loaded: SetlistSearchLoad) => void;
  onRegisterSpinHandler?: (handler: SetlistSpinHandler | null) => void;
  onSpin?: () => void;
  songViewerOpen?: boolean;
  onOpenCatalogSearch?: (query?: string) => void;
}

export function SetlistDetail({ instrument, catalog, driveListed, standInReady, reconnectNeeded, noDriveGrant, providers, onOpenPdfUrl, onOpenBarstock, onSetlistNav, onRenderLilypond, onOpenUploadedPdf, onSaveUploadedPdf, onSetlistLoaded, onRegisterSpinHandler, onSpin, songViewerOpen, onOpenCatalogSearch }: SetlistDetailProps) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();

  // Use route state directly if it matches the current ID (no effect needed)
  const stateSetlist = (location.state as { setlist?: Setlist } | null)?.setlist;
  const routeSetlist = stateSetlist?.id === id ? stateSetlist : null;

  // Fetch from Firestore when no route state is available (direct URL access)
  const [fetchedSetlist, setFetchedSetlist] = useState<Setlist | null>(null);
  const fetchedIdRef = useRef<string | null>(null);
  // The id whose read failed offline with no copy on the device: the route
  // stays and says so (setlistRouteLogic), and Try again reads it again.
  const [offlineId, setOfflineId] = useState<string | null>(null);
  const [readAttempt, setReadAttempt] = useState(0);

  // #742 e2e: the hermetic note setlists resolve here instead of Firestore
  // (compile-stripped in real builds, see src/e2e/seam.ts).
  const e2eSetlist = IS_E2E ? e2eNoteSetlist(id) : null;
  const setlist = routeSetlist || e2eSetlist || (fetchedSetlist?.id === id ? fetchedSetlist : null);
  const offline = !setlist && !!id && offlineId === id;
  const loading = !setlist && !!id && !offline;

  useEffect(() => {
    if (routeSetlist || e2eSetlist || !id || fetchedIdRef.current === id) return;
    fetchedIdRef.current = id;
    getSetlist(id)
      .then(s => {
        if (s) setFetchedSetlist(s);
        else navigate('/setlists', { replace: true });
      })
      .catch((err) => {
        if (setlistReadFailureOutcome(err, navigator.onLine) === 'offline') setOfflineId(id);
        else navigate('/setlists', { replace: true });
      });
  }, [id, routeSetlist, e2eSetlist, navigate, readAttempt]);

  const retryRead = useCallback(() => {
    fetchedIdRef.current = null;
    setOfflineId(null);
    setReadAttempt((n) => n + 1);
  }, []);

  // Notify parent of the setlist's items (the charts they name) + band ownership
  useEffect(() => {
    if (setlist) {
      onSetlistLoaded?.({
        setlistId: setlist.id,
        ownerId: setlist.ownerId,
        items: setlist.items.map(({ songTitle, songID, chartId }) => ({ songTitle, songID, chartId })),
        groupId: setlist.groupId ?? null,
      });
    }
  }, [setlist, onSetlistLoaded]);

  if (offline) return <SetlistOfflineNotice onRetry={retryRead} />;

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent"></div>
      </div>
    );
  }

  if (!setlist) return null;

  return (
    <SetlistViewer
      setlist={setlist}
      instrument={instrument}
      catalog={catalog}
      driveListed={driveListed}
      standInReady={standInReady}
      reconnectNeeded={reconnectNeeded}
      noDriveGrant={noDriveGrant}
      providers={providers}
      onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={onOpenBarstock}
      onSetlistNav={onSetlistNav}
      onRenderLilypond={onRenderLilypond}
      onOpenUploadedPdf={onOpenUploadedPdf}
      onSaveUploadedPdf={onSaveUploadedPdf}
      onRegisterSpinHandler={onRegisterSpinHandler}
      onBack={() => navigate('/setlists')}
      onSpin={onSpin}
      songViewerOpen={songViewerOpen}
      onOpenCatalogSearch={onOpenCatalogSearch}
    />
  );
}

function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const online = useOnline();
  // Wide Home's two panes fill the screen under the nav (#1019); see the <main> below.
  const wideScreen = useWideLayout();
  // #410: Sign Out lives in the Settings Account sheet, which calls useAuth
  // itself. App takes signOut only for the consent gate's and the email
  // confirmation screen's way out (#580, #1097).
  const { user, loading: authLoading, signOut, emailVerified, needsEmailConfirmation, confirmationSentThisLoad, resendVerification } = useAuth();
  const { profile, loading: profileLoading, updateProfile, getPreferredKey, setPreferredKey, recordConsent, setDeviceRenderNoticeSeen, setBarstockDefaults } = useUserProfile();
  const storage = useStorage();
  const { createSetlistFromItems, setlists } = useSetlists();
  const driveOAuthResult = useDriveOAuthResult();
  const {
    isFollowing, activeSessions, startFollowing, stopFollowing, stopSharing, leadingGroupId,
    showFollowerView, returnToFollowerView, followingSession,
    songChangeBanner, dismissSongChangeBanner, sessionEndNotice, setSessionRowsOpen,
  } = useGrooveSync();
  const { groups } = useGroups();
  // #830: the follower view is up over any open chart viewer.
  const viewerCovered = isViewerCovered(isFollowing, showFollowerView);
  // #320: history is per-user — thread the signed-in uid so the hook reads and
  // writes only that user's namespaced localStorage key (null = signed out or
  // auth still resolving = no history, no writes).
  const { history, addEntry: addHistoryEntry, clearHistory } = useHistory(user?.uid ?? null);

  // Derive instrument from profile
  const instrument = profile?.instrument ? getInstrumentById(profile.instrument) : null;

  // A device fills its mirror from the release the profile holds as soon as
  // Drive lists, before the mirror sync plans (fresh-device fill).
  const seedMirror = useReleaseSeed();
  // Use extracted hooks
  const {
    catalog, hostedRows, availableLetters, providers,
    status: catalogStatus, retry: retryCatalog, retrying: catalogRetrying,
    driveListError, retryDrive, driveListed, driveListingSource, mirrorSyncs, syncedDriveCharts,
  } = useCatalog(instrument, { seedMirror });
  // LilyPond scores a sync fetched take the release's Include set (only those are read, #916).
  useIncludeStamp(mirrorSyncs);
  // Chart ids the shelf already shows: an upload's new id is minted clear of them.
  const shelfChartIds = useMemo(
    () => new Set(catalog.flatMap((s) => (s.chart_id ? [s.chart_id] : []))),
    [catalog],
  );
  // The import list's setlist of a PDF with many songs: named for the PDF, its songs in page order. Rejects when it
  // could not be made, so the list can say so.
  const makeCollectionSetlist = useCallback(async (c: StoredCollection) => {
    if (!user) throw new Error('Not signed in');
    await createSetlistFromItems(c.title, setlistItemsOfCollection(c, user.uid));
  }, [user, createSetlistFromItems]);
  // #580: the uid that agreed at the consent gate. The gate never traps a
  // person: it closes for the session first, and the write follows. Held as a
  // uid, not a flag: a sign-out and sign-in in this tab keeps App mounted, and
  // the next account must meet the gate itself.
  const [consentPassedUid, setConsentPassedUid] = useState<string | null>(null);
  // Computed here, above every early return and above the device library's
  // loop: the loop and the public-page frame below read it too. A null profile
  // gives 'none' (onboarding's, not the gate's).
  const consentGateNeed = user
    ? consentNeed(profile, consentPassedUid !== null && consentPassedUid === user.uid)
    : 'none';
  // On the switch, the catalog owner's scores are held on the device as `rel:` scores (device library, Phase 2).
  // The remote switch (global, off for everyone) stops the loop and sends the server's drawing back.
  const deviceLibraryOn = useDeviceLibrarySwitch();
  const deviceLibraryOnRef = useRef(deviceLibraryOn);
  deviceLibraryOnRef.current = deviceLibraryOn;
  // Its state (the last pass that fetched) is for the updates badge.
  // The fetch waits for the consent gate (ruled 2026-11-21): nothing of the
  // catalog owner's is fetched for a person who has not agreed to the terms.
  // "Past the gate" needs a loaded profile: the need also reads 'none' while
  // the profile loads and through onboarding (deviceLibraryFetchAllowed). The
  // mirror and the renderer are not held back: no chart opens from the gate.
  const libraryFetchAllowed = deviceLibraryFetchAllowed({
    signedIn: !!user,
    profileLoading,
    hasProfile: profile !== null,
    need: consentGateNeed,
  });
  // The per-user switch (Task 2.8).
  const renderSwitch = useRenderSwitch();
  // An unchanged Drive copy of a library chart follows the catalog (the held
  // copy refresh, docs/superpowers/specs/2026-12-29-held-copy-refresh-design.md):
  // after each device library pass, silently. It leaves the charts on screen
  // alone (set below, once the open chart's row is known) and, after a pass that
  // wrote, re-lists Drive the way every other Drive write does, so the shelf's
  // rows carry the new versions.
  const heldCopyRefreshOn = useHeldCopyRefreshSwitch();
  const openChartsRef = useRef<OpenCharts>(NO_OPEN_CHARTS);
  const readOpenCharts = useCallback(() => openChartsRef.current, []);
  const { mutate: mutateDrive } = storage;
  const relistDrive = useCallback(() => {
    void mutateDrive(async () => undefined).catch(() => { /* Drive went away meanwhile: the next connection lists */ });
  }, [mutateDrive]);
  const { lastFetch: libraryLastFetch } = useDeviceLibrary({
    hostedRows,
    providers,
    status: catalogStatus,
    enabled: deviceLibraryOn && libraryFetchAllowed,
    heldCopies: {
      renderOnDevice: renderSwitch,
      switchOn: heldCopyRefreshOn,
      store: storage.store,
      listed: syncedDriveCharts,
      open: readOpenCharts,
      onRefreshed: relistDrive,
    },
  });
  // #291 — Browse's three states. `useSongBrowser.isLoading` is
  // `catalog.length === 0`, which cannot tell "still coming" from "not coming";
  // an outage used to render as a spinner that never stopped.
  const browseState = browseCatalogState(catalogStatus, catalog.length);

  // #718: a confirmation after a Drive delete ("Moved to your Google Drive Trash…" with a link). Same place as the error toast, ink tone; 8 s rather than 6 so the link can be reached.
  // Also the render fallback notice (Task 2.9), declared up here for the renderer below.
  const [viewerNotice, setViewerNotice] = useState<{ text: string; href?: string } | null>(null);
  const viewerNoticeTimerRef = useRef<number | null>(null);
  const showViewerNotice = useCallback((notice: { text: string; href?: string }) => {
    setViewerNotice(notice);
    if (viewerNoticeTimerRef.current !== null) window.clearTimeout(viewerNoticeTimerRef.current);
    viewerNoticeTimerRef.current = window.setTimeout(() => setViewerNotice(null), 8000);
  }, []);

  // Render on device (Task 2.7): while this user's score mirror is up, the
  // thirteen chart opens go through a renderer that engraves mirrored scores
  // here; otherwise renderChart is today's server request. One engine per
  // signed-in user and mirror, stopped when either changes.
  const scoreMirror = useScoreMirror();
  const uid = user?.uid;
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const providersRef = useRef(providers);
  providersRef.current = providers;
  const renderSwitchKnown = useRenderSwitchKnown();
  // For the device-render notice alone: the values are the server's, as Firestore reports it, not only a cache's or a give-up's.
  const switchesAreConfirmed = useSwitchesConfirmed();
  // The per-user switch, read through a ref so the installed renderer sees a
  // flip at its next render without being reinstalled. The mirror is gated on
  // the same switch, so off also tears the renderer down.
  const renderSwitchRef = useRef(renderSwitch);
  renderSwitchRef.current = renderSwitch;
  // Task 2.9: the fallback notice, once per signed-in user across renderers;
  // a new uid (sign-out, another user, the same user back) may see it again.
  const renderNoticeShownRef = useRef(false);
  useEffect(() => {
    renderNoticeShownRef.current = false;
  }, [uid]);
  // State, not a ref: SongRoute's effect runs before this one in the commit
  // that installs the renderer, so the route must re-render to see it (#970).
  const [rendererInstalled, setRendererInstalled] = useState(false);
  useEffect(() => {
    if (!scoreMirror || !uid) return;
    const { renderer, dispose } = createSessionChartRenderer({
      mirror: scoreMirror,
      switchOn: () => renderSwitchRef.current,
      libraryOn: () => deviceLibraryOnRef.current,
      catalog: () => catalogRef.current,
      libraryIncludeVersion: () => libraryIncludeVersionOf(providersRef.current),
      notifyOnce: (message) => {
        if (renderNoticeShownRef.current) return;
        renderNoticeShownRef.current = true;
        showViewerNotice({ text: message });
      },
    });
    installChartRenderer(renderer);
    setRendererInstalled(true); // records that the install just happened, so the deep-link route re-runs
    return () => {
      installChartRenderer(null);
      setRendererInstalled(false);
      dispose();
    };
  }, [scoreMirror, uid, showViewerNotice]);
  const { changes: catalogChanges, hasUpdates: hasCatalogUpdates, markAsSeen: markCatalogSeen } = useWhatsNew(catalog);
  // The device library's updates badge: the last fetch seq it was shown or dismissed for (0: none; seqs start at 1).
  const [libraryBadgeShownSeq, setLibraryBadgeShownSeq] = useState(0);
  const {
    searchQuery,
    setSearchQuery,
    publicDomainAvailable,
    publicDomainOnly,
    setPublicDomainOnly,
    sortMode,
    setSortMode,
    shownQuery,
    allSongs,
    rowsForTypedQuery,
    // `isLoading` / `page` are deliberately NOT read here: `isLoading` is just
    // `catalog.length === 0`, which cannot tell a fetch in flight from a fetch
    // that failed with nothing cached. `browseState` above makes that call.
  } = useSongBrowser(catalog);

  const { drafts } = useSongwriter();

  // Search context
  const setlistIdMatch = location.pathname.match(/^\/setlist\/(.+)/);
  const activeSetlistId = setlistIdMatch ? setlistIdMatch[1] : null;
  const searchContext = getSearchContext(location.pathname, activeSetlistId);

  // useGlobalShortcuts called below after handleSpin is defined

  // Helper: build PdfMetadata from generate result + optional catalog entry
  const buildMetadata = useCallback((
    songTitle: string,
    key: string,
    result: { cached: boolean; generation_time_ms: number; crop?: import('@/types/pdf').CropBounds; engravedHere?: boolean },
    catalogEntry?: import('@/types/catalog').SongSummary | null,
  ): PdfMetadata => buildMetadataPure(songTitle, key, instrument?.clef || 'treble', result, catalogEntry), [instrument]);

  // A render failure the user must see (bundle redesign Task 10), such as the
  // render route's 422 compile error for a Drive-held LilyPond chart. First
  // line only — the toast is one row; the full text is logged. The route's 403
  // for a person's own LilyPond file is a plain notice instead (showOpenNotice).
  const [viewerErrorToast, setViewerErrorToast] = useState<string | null>(null);
  const viewerErrorTimerRef = useRef<number | null>(null);
  const showViewerError = useCallback((message: string) => {
    setViewerErrorToast(message.split('\n')[0]);
    if (viewerErrorTimerRef.current !== null) window.clearTimeout(viewerErrorTimerRef.current);
    viewerErrorTimerRef.current = window.setTimeout(() => setViewerErrorToast(null), 6000);
  }, []);
  const showOpenNotice = useCallback((text: string) => showViewerNotice({ text }), [showViewerNotice]);

  // The version a tap on a song opens (chart import Phase 3): the one ranking rule, shared with SongList,
  // the search box's Enter, the song route and the `?v=` an opened chart's address carries.
  const { pick: pickVersion } = usePreferredVersion(instrument ?? null);
  // Decision 10, as amended: `?v=<song id>` on the address of an opened chart whose song has two or more versions,
  // when it is a Drive row (always) or a hosted row that is not the preferred version (versionParamFor).
  const versionParam = useCallback(
    (songID: string | null | undefined) => versionParamFor(catalog, songID, pickVersion),
    [catalog, pickVersion],
  );

  // Song viewer reducer (replaces scattered PDF/barstock/nav state)
  const songViewer = useSongViewer({
    instrument: instrument ?? null, catalog, navigate, location,
    addHistoryEntry: addHistoryEntry,
    getPreferredKey,
    setPreferredKey,
    updateSetlistItem,
    buildMetadata,
    onOpenError: showViewerError,
    onOpenNotice: showOpenNotice,
    versionParam,
  });
  // #886: the setlist write outcome toast, worded for the signed-in user.
  const noticeView = songViewer.setlistNotice
    ? setlistWriteNoticeText(songViewer.setlistNotice, user?.displayName || user?.email || null)
    : null;

  // The sheet on screen, when the PDF viewer is up: the chords view (below)
  // takes its songID for the chart it opens.
  const sheetMetadata = songViewer.viewer?.kind === 'pdf' ? songViewer.viewer.metadata : null;

  // Leak 4: the open song's CATALOG tempo, resolved songID-first with the
  // title fallback (resolveCatalogEntry, #88). Add to Setlist strips a
  // rendition tempo equal to it — never the opened tempo, which already
  // holds a setlist item's override when opened from one.
  const openSongID = songViewer.viewer?.kind === 'pdf' ? songViewer.viewer.metadata.songID : songViewer.viewer?.songID;
  const openSongTitle = songViewer.viewer?.kind === 'pdf' ? songViewer.viewer.metadata.songTitle : songViewer.viewer?.songTitle;
  // One song of a PDF with many songs: its PDF and entry id name it exactly, whatever form its song id has.
  const openCollectionId = songViewer.viewer?.kind === 'pdf' ? songViewer.viewer.metadata.collectionId : undefined;
  const openCollectionEntryId = songViewer.viewer?.kind === 'pdf' ? songViewer.viewer.metadata.collectionEntryId : undefined;
  const openSongKey = useMemo(
    () => ({ songID: openSongID, title: openSongTitle, collectionId: openCollectionId, collectionEntryId: openCollectionEntryId }),
    [openSongID, openSongTitle, openCollectionId, openCollectionEntryId],
  );
  const openCatalogTempo = useMemo<CatalogTempo | undefined>(() => {
    if (!openSongTitle) return undefined;
    const entry = resolveCatalogEntry(catalog, { songTitle: openSongTitle, songID: openSongID });
    return entry ? { tempoBpm: entry.tempo_bpm ?? null, timeSignature: entry.time_signature ?? null } : undefined;
  }, [catalog, openSongID, openSongTitle]);

  // The open chart's canonical id, when its holding has one: both viewers hand
  // it to Add to Setlist so the row names the chart, not only this copy, and
  // a Groove Sync leader broadcasts it (#683).
  // An uploaded PDF's file hash and own key come from the same entry: Add to
  // Setlist stores both, so a reader holding the same bytes opens them as an
  // exact match, and a score standing in opens in the PDF's key (chart import
  // Phase 3, Part B).
  const openPointer = useMemo(
    () => (openSongTitle ? rowPointerForOpenChart({ ...openSongKey, songTitle: openSongTitle }, catalog) : undefined),
    [catalog, openSongKey, openSongTitle],
  );
  const openChartId = openPointer?.chartId;
  const openPdfSha256 = openPointer?.pdfSha256;
  const openPdfKey = openPointer?.pdfKey;
  const openPdfPages = openPointer?.pdfPages;
  // The open chart's version (sha256), from the same entry. A Groove Sync
  // leader broadcasts it with the id, so a follower can tell when their copy
  // differs (#683). One lookup for both viewers, so they cannot drift.
  const openChartVersion = useMemo(
    () => (openSongTitle ? chartVersionOfOpenChart({ ...openSongKey, songTitle: openSongTitle }, catalog) : undefined),
    [catalog, openSongKey, openSongTitle],
  );

  // #1087: the chords view of the open LilyPond chart. Its form file is fetched
  // when Chord chart is tapped (the device's copy first) and projected to BarStock text. The derived
  // viewer it opens keeps the sheet's title and songID, so the id and version
  // above stay the sheet's while it shows.
  // An older held copy has no form file: its hosted twin's (the current catalog version's) is tried second.
  const openFormVersions = useMemo(
    () => chordsFormVersions(findOpenSongRow(catalog, openSongKey)),
    [catalog, openSongKey],
  );
  const chordsView = useChordsView({
    chartId: openChartId,
    chartVersion: openChartVersion,
    formVersions: openFormVersions,
    viewer: songViewer.viewer,
    sheet: sheetMetadata,
    switchToDerivedChart: songViewer.switchToDerivedChart,
    // The neutral toast, as App's other open notices.
    onUnavailable: showOpenNotice,
    // A form held on the device opens with no network (#1087).
    mirror: scoreMirror,
    // The Lyrics switch is kept per account, like the barlines and text size (#1087).
    storedLyrics: resolveChordsViewLyrics(profile?.barstockDefaults),
    onLyricsChange: (on) => {
      if (user) setBarstockDefaults(withChordsViewLyrics(profile?.barstockDefaults, on)).catch(console.error);
    },
  });
  // The address says when the chords view is open (#68), so a reload keeps it and a link opens it;
  // every write replaces, and a follower's address is left alone.
  useChordsViewAddress({
    shown: chordsAddressShown(songViewer.viewer),
    chartSlug: openSongTitle ? toSongSlug(openSongTitle) : null,
    chartVersion: openChartVersion,
    available: chordsView.available,
    busy: chordsView.busy,
    following: isFollowing,
    openFromAddress: chordsView.openFromAddress,
  });

  // Render on device (Task 2.10): the hosted twin a Drive-won row names, from
  // the same entry; a Groove Sync leader shares the chart as that hosted song.
  // Found under the hosted id too: the switch dropped that row (Task 3.4).
  const openHostedTwin = useMemo(
    () => findOpenSongRow(catalog, openSongKey)?.hosted_twin,
    [catalog, openSongKey],
  );
  // Chart import Phase 1: the shelf row of the open chart.
  const openEntry = useMemo(
    () => findOpenSongRow(catalog, openSongKey),
    [catalog, openSongKey],
  );
  // What the held copy refresh must leave alone: the chart in the viewer, by its
  // Drive file and its chart id, and the chart a Groove Sync follower's view is on.
  openChartsRef.current = openChartsOf({
    songId: openSongID,
    row: openEntry,
    followerChartId: viewerCovered ? followingSession?.currentSong?.chartId : undefined,
  });
  // The row Edit details and Delete act on: a song of a PDF with many songs by its entry id (none once
  // that entry has left the shelf), else told apart by title; when it cannot be, neither action is offered.
  const actionEntry = useMemo(
    () => resolveOpenSongRow(catalog, openSongKey),
    [catalog, openSongKey],
  );

  // #718: may the open chart be deleted, and how? One plan for both viewers;
  // each shows Delete only when handed `onDelete`, and asks with `confirmText`.
  const viewerDeletePlanValue = useMemo(() => {
    const v = songViewer.viewer;
    if (!v || !openSongTitle) return null;
    const holding = v.kind === 'pdf'
      ? holdingKindOfView({ songID: v.metadata.songID, uploaded: v.metadata.uploaded, driveLilypond: v.metadata.driveLilypond })
      : holdingKindOfView({ songID: v.songID, barstock: true });
    return viewerDeletePlan({
      holding,
      songID: openSongID,
      title: openSongTitle,
      ownerId: v.kind === 'barstock' ? v.ownerId : null,
      uid: user?.uid ?? null,
      derived: v.kind === 'barstock' ? v.derived : false,
      following: isFollowing,
      // One song of a PDF with many songs: Delete removes its entry, never the PDF.
      collectionEntryId: actionEntry?.collection_entry_id ?? null,
      collectionTitle: actionEntry?.collection_title ?? null,
      lastEntry: isLastCollectionEntry(catalog, actionEntry),
    });
  }, [songViewer.viewer, openSongID, openSongTitle, user?.uid, isFollowing, actionEntry, catalog]);

  const unpublishByTitle = useCallback((title: string) => api.unpublishSong(title), []);
  const onChartDeleted = useCallback((plan: ViewerDeletePlan, outcome?: { pdfTrashed: boolean }) => {
    const notice = viewerDeletedNotice(plan, outcome);
    if (notice) showViewerNotice(notice);
  }, [showViewerNotice]);
  const viewerDelete = useViewerDelete({
    plan: viewerDeletePlanValue,
    mutate: storage.store ? storage.mutate : null,
    drafts,
    unpublish: unpublishByTitle,
    close: songViewer.close,
    onDeleted: onChartDeleted,
    onError: showViewerError,
    mirror: scoreMirror,
  });

  // The PDFs with many songs the person holds, each with the count of their own setlist lines on its songs: the PDF
  // viewer's "Remove this PDF and its songs" and the import list's older-PDF rule both read it.
  const heldBooks = useMemo(() => heldBooksOfShelf(catalog, setlists, user?.uid), [catalog, setlists, user?.uid]);
  const storageMutate = storage.store ? storage.mutate : null;
  // Rejects when the PDF was not trashed; the caller shows why.
  const removeHeldBook = useCallback(
    (book: HeldBook) => removeBook({ collectionId: book.id, mutate: storageMutate, mirror: scoreMirror }),
    [storageMutate, scoreMirror],
  );
  // The whole PDF the open song belongs to, when it may be removed: never while following (as Delete), never without Drive.
  const openBook = useMemo(
    () => (songViewer.viewer?.kind === 'pdf' && songViewer.viewer.metadata.uploaded
      ? removeBookOffer(actionEntry, heldBooks, { following: isFollowing, connected: !!storage.store })
      : null),
    [songViewer.viewer, actionEntry, heldBooks, isFollowing, storage.store],
  );
  // Remove, then close, then say so: a failed remove leaves the chart on screen with the error (as useViewerDelete).
  // Then the person's own setlist lines on the PDF's songs are deleted (ruled 2026-12-21; the import list's "Remove
  // the older one" keeps them). Which setlists is read before the remove, from the songs as they were. A line that
  // could not be deleted is logged and reads as missing: the PDF is in Trash, so the remove is done.
  const closeViewer = songViewer.close;
  const removeOpenBook = useCallback(async () => {
    if (!openBook) return;
    const entries = entriesOfBook(catalog, openBook.id);
    const setlistIds = bookLineRemovals(setlists, user?.uid, openBook.id, entries).map((r) => r.setlistId);
    try {
      await removeHeldBook(openBook);
    } catch (err) {
      console.error('Remove failed:', err);
      showViewerError(removeBookFailedLine(notConnectedReason(err) ?? driveFailureReason(err)));
      return;
    }
    closeViewer();
    showViewerNotice(removedBookNotice(openBook));
    await removeBookLines({ setlistIds, collectionId: openBook.id, entries, removeLines: removeCollectionLines });
  }, [openBook, catalog, setlists, user?.uid, removeHeldBook, closeViewer, showViewerError, showViewerNotice]);
  // The import list saved the newer file of a PDF it removed: the person's own setlist lines on the removed PDF's songs
  // follow the new PDF's songs of the same title (ruled 2026-12-22). Not awaited, and a setlist that fails is only
  // logged: its lines read as missing, as they did before.
  const followRemovedBook = useCallback(({ oldCollectionId, oldEntries, saved }: BookFollow) => {
    const setlistIds = setlistsToFollow(setlists, user?.uid, oldCollectionId, oldEntries, saved.id, saved.entries, saved.sha256);
    void followBookLinesIn({
      setlistIds, oldCollectionId, oldEntries, newCollectionId: saved.id, newEntries: saved.entries,
      newSha256: saved.sha256, followLines: followCollectionLines,
    });
  }, [setlists, user?.uid]);

  // Search overlay
  const search = useSearchOpening();
  const [loadedSetlistSearchAccess, setLoadedSetlistSearchAccess] = useState<LoadedSetlistSearchAccess | null>(null);
  const [searchToast, setSearchToast] = useState<string | null>(null);
  const [bandQRGroup, setBandQRGroup] = useState<Group | null>(null);

  const handleSetlistLoaded = useCallback((loaded: SetlistSearchLoad) => {
    const userId = user?.uid ?? '';
    setLoadedSetlistSearchAccess({
      setlistId: loaded.setlistId,
      userId,
      items: loaded.items,
      groupId: loaded.groupId,
      canWrite: userId !== '' && loaded.ownerId === userId,
    });
  }, [user?.uid]);

  const currentSetlistSearchAccess = useMemo(
    () => resolveSetlistSearchAccess(
      activeSetlistId,
      user?.uid ?? null,
      loadedSetlistSearchAccess,
    ),
    [activeSetlistId, user?.uid, loadedSetlistSearchAccess],
  );
  const currentSetlistItems = currentSetlistSearchAccess.items;
  const currentSetlistGroupId = currentSetlistSearchAccess.groupId;

  // Band QR from the nav bar (#252): resolve the group lazily on tap — the
  // setlist doc only carries groupId, and most views never open the QR.
  const handleShowBandQR = useCallback(() => {
    if (!currentSetlistGroupId) return;
    getGroup(currentSetlistGroupId)
      .then((g) => {
        if (g) setBandQRGroup(g);
      })
      .catch(console.error);
  }, [currentSetlistGroupId]);

  // Clear setlist titles when navigating away from setlist
  useEffect(() => {
    if (!location.pathname.startsWith('/setlist/')) {
      setLoadedSetlistSearchAccess(null);
    }
  }, [location.pathname]);

  // Navigation state
  const [songwriterEditing, setSongwriterEditing] = useState(false);

  // Modal state
  const [showWhatsNew, setShowWhatsNew] = useState<WhatsNewOpen>(false);
  const [showInstrumentPicker, setShowInstrumentPicker] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [showAddChart, setShowAddChart] = useState(false);
  // Chart import Phase 2: the files of the import list while it is open, and a file dropped on the page that the
  // upload dialog starts with.
  const [importFiles, setImportFiles] = useState<File[] | null>(null);
  // The one-file dialog's "Mark the songs in this PDF": the list opens the contents editor on its file.
  const [importMarkSongs, setImportMarkSongs] = useState(false);
  const [addChartFile, setAddChartFile] = useState<File | null>(null);
  const closeAddChart = useCallback(() => { setShowAddChart(false); setAddChartFile(null); }, []);
  // A drop with Drive not connected: a line for four seconds (Decision 14).
  const [dropToast, setDropToast] = useState<string | null>(null);
  const dropToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showDropToast = useCallback(() => {
    if (dropToastTimer.current) clearTimeout(dropToastTimer.current);
    setDropToast(pdfDetailsCopy.import.dropNeedsDrive);
    dropToastTimer.current = setTimeout(() => {
      dropToastTimer.current = null;
      setDropToast(null);
    }, 4000);
  }, []);
  useEffect(() => () => {
    if (dropToastTimer.current) clearTimeout(dropToastTimer.current);
  }, []);
  // Chart import Phase 1: the uploaded PDF whose details are being edited from its viewer.
  const [editingDetails, setEditingDetails] = useState<SongSummary | null>(null);
  // Chart import's contents editor: the uploaded PDF whose songs are being edited (or split) from its viewer.
  const [editingSongs, setEditingSongs] = useState<SongSummary | null>(null);
  // The editor draws the viewer's own blob URL: it goes when the viewer does, never reappearing over the next chart.
  const viewerOpen = !!songViewer.viewer;
  useEffect(() => {
    if (!viewerOpen) setEditingSongs(null);
  }, [viewerOpen]);
  // Chart import Phase 3: the versions chooser, opened from the viewer's ⋯ (Versions).
  const [versionsOpen, setVersionsOpen] = useState(false);
  // A version picked there is loading in place of the open chart. The viewer shows its transition but stays live:
  // Close, Escape and Back still leave (the swap is then dropped), and the hook ends `swapping` at once.
  const swapping = songViewer.swapping;
  // The open chart's song, grouped once per catalog and open chart (groupOf groups the whole shelf).
  const openGroup = useMemo(() => (openEntry ? groupOf(catalog, openEntry) : null), [catalog, openEntry]);
  // Decision 8: no Versions inside a setlist or while following a Groove Sync session. Every open has a
  // `navigation` (a Browse or link open gets a catalog-mode one); only a setlist's carries the setlist's id.
  const openedFromSetlist = songViewer.navigation?.setlistId !== undefined;
  const canShowVersions = !!openGroup && openGroup.versions.length > 1 && !isFollowing && !openedFromSetlist;
  // No second pick while one is loading: the row is not offered until the swap ends.
  const offerVersions = canShowVersions && !swapping;
  // The chooser is up only while it has a song to show: everything that covers the viewer reads this, never
  // bare `versionsOpen`, so a chart that leaves the shelf cannot leave the viewer inert behind no dialog.
  const versionsShown = versionsOpen && canShowVersions && !!instrument;
  // A chart that closes, or leaves the shelf, or stops offering Versions, takes the chooser with it.
  useEffect(() => {
    if (!canShowVersions) setVersionsOpen(false);
  }, [canShowVersions]);
  const { switchVersion } = songViewer;
  const swapToVersion = useCallback((version: SongSummary) => {
    setVersionsOpen(false);
    switchVersion(version).catch((error) => console.error('Failed to open another version:', error));
  }, [switchVersion]);
  // What Edit details last saved, by songID: a reopen before the Drive re-list
  // lands seeds from it, not the stale row. Dropped once the row shows it.
  const savedPdfDetailsRef = useRef(new Map<string, SavedPdfDetails>());
  const openEditDetails = useCallback((row: SongSummary) => {
    const id = savedDetailsKey(row);
    const saved = savedPdfDetailsRef.current.get(id);
    if (saved && rowShowsSavedDetails(row, saved)) savedPdfDetailsRef.current.delete(id);
    setEditingDetails(withSavedDetails(row, savedPdfDetailsRef.current.get(id)));
  }, []);
  // The address after a rename (renameAddressLogic.ts). Read through a ref at the moment the save lands: the dialog's
  // save is in flight across renders, and a Back pressed meanwhile must not be answered from the render that started it.
  const renameAddressRef = useRef({ location, openSongID, openSongTitle, catalog, pickVersion });
  useLayoutEffect(() => {
    renameAddressRef.current = { location, openSongID, openSongTitle, catalog, pickVersion };
  });
  const applySavedPdfDetails = useCallback((songID: string, title: string, key: string) => {
    const open = renameAddressRef.current;
    // Only the chart on screen moves the address: the same guard applyPdfDetails applies to the viewer.
    const moved = open.openSongID === songID
      ? addressAfterRename({
        ...open.location, fromTitle: open.openSongTitle, toTitle: title,
        // `v` as any open would write it for the chart under its new title (Decision 10): renamed onto a title
        // another chart has, it must be named, or a reload opens that song's default instead.
        version: versionParamAfterRename(open.catalog, { songID, fromTitle: open.openSongTitle }, title, open.pickVersion),
      })
      : null;
    // The viewer takes the new title first, so the song route meets the new address with that title already showing
    // and skips it (resolveSongRouteDecision): no second open, no second row in the play history.
    songViewer.applyPdfDetails(songID, title, key);
    // Replace, never push: Back must not return to an address that reads "Song not found".
    if (moved) navigate(moved, { replace: true });
  }, [songViewer, navigate]);
  const [pendingJoinCode, setPendingJoinCode] = useState<string | null>(null);
  // The person met the signed-out landing ("you'll join the band
  // automatically"), so the modal joins with no confirm.
  const [pendingJoinAuto, setPendingJoinAuto] = useState(false);
  // Device library, Phase 3: the uid that closed the notice "Charts now draw on
  // your device" in this page load. It closes first and the write follows, as
  // the consent gate does. A uid, not a flag, for the reason `consentPassedUid`
  // is one: the next account in this tab must meet the notice itself.
  const [deviceNoticeClosedUid, setDeviceNoticeClosedUid] = useState<string | null>(null);
  // #1097: the uids that pressed "Continue for now" on "Confirm your email".
  // Held in state as well as storage, so the screen goes even where storage is
  // blocked; a uid list for the reason `consentPassedUid` is a uid.
  const [emailConfirmContinuedUids, setEmailConfirmContinuedUids] = useState<string[]>(loadContinuedUids);
  // #1097: "Email confirmed", once, when the signed-in account goes from asked
  // to confirmed in this session (the toast the Drive-trash notice uses). The
  // toast dock is drawn only in the app, so a confirmation on the confirm
  // screen, in onboarding or at the consent gate is held for the uid until the
  // app draws: the same settled state the consent latch below waits for.
  const emailConfirmSeenRef = useRef<{ uid: string | undefined; needs: boolean | undefined } | null>(null);
  const emailConfirmedToastUidRef = useRef<string | null>(null);
  const appDrawnForToast =
    !!user && !authLoading && !profileLoading && !!profile && !!instrument && consentGateNeed === 'none';
  useEffect(() => {
    const next = { uid: user?.uid, needs: needsEmailConfirmation, emailVerified };
    const step = confirmedToastStep({
      pendingUid: emailConfirmedToastUidRef.current,
      uid: next.uid,
      confirmedNow: justConfirmed(emailConfirmSeenRef.current, next),
      appUp: appDrawnForToast,
    });
    emailConfirmedToastUidRef.current = step.pendingUid;
    emailConfirmSeenRef.current = { uid: next.uid, needs: next.needs };
    if (step.show) showViewerNotice({ text: emailConfirmCopy.confirmed });
  }, [user?.uid, needsEmailConfirmation, emailVerified, appDrawnForToast, showViewerNotice]);
  // The consent gate's latch (`consentPassedUid` and `consentGateNeed` are
  // declared above, beside the device library's loop, which reads them): once
  // the app has drawn ungated for a uid in this page load, that uid counts as
  // passed, so the gate only appears at load or at sign-in, never over a
  // running session (a profile snapshot that changes mid-session, from a
  // second tab's refused write reverting or a version bump). Set only from the
  // settled state, never while loading or before a profile exists; the next
  // account in this tab is a different uid and still meets the gate.
  useEffect(() => {
    if (!user || authLoading || profileLoading || !profile || !instrument) return;
    if (consentGateNeed !== 'none' || consentPassedUid === user.uid) return;
    setConsentPassedUid(user.uid);
  }, [user, authLoading, profileLoading, profile, instrument, consentGateNeed, consentPassedUid]);

  // Loading state
  const [spinOverlay, setSpinOverlay] = useState<{
    songTitle: string;
    status: 'picking' | 'loading' | 'ready';
    cached: boolean | null;
  } | null>(null);

  // Legacy URL param redirect (for old ?setlist= and ?join= links)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const setlistId = params.get('setlist');
    const joinCode = params.get('join');

    if (setlistId) {
      window.location.replace(`/setlist/${setlistId}`);
      return;
    }

    if (joinCode) {
      window.location.replace(`/join/${joinCode}`);
      return;
    }
  }, []);

  // Join-link survival (#252): capture a `/join/:code` visit into storage on
  // every navigation, regardless of auth state — the sign-in wall and
  // onboarding modal below fully replace this tree, so a plain React-state
  // ref would not survive them. Once a profile exists, hand the persisted
  // code to the same JoinBandModal confirm flow /join/:code used to reach
  // directly, then clear storage so it can't replay later.
  const trackedJoinCodeRef = useRef<string | null>(null);
  useEffect(() => {
    const codeFromPath = parseJoinCodeFromPath(location.pathname);
    if (codeFromPath) {
      // Signed out with auth settled is exactly when JoinLandingScreen shows
      // (below). While auth is still loading nobody has read the promise yet.
      savePendingJoinCode(codeFromPath, !authLoading && !user);
      // Join funnel: one join_link_opened per link open, not per re-render —
      // this effect re-fires on auth/profile changes with the path unchanged.
      if (trackedJoinCodeRef.current !== codeFromPath) {
        trackedJoinCodeRef.current = codeFromPath;
        trackJoinLinkOpened(codeFromPath);
      }
    }
    if (!user || !profile) return;
    const pending = loadPendingJoin();
    if (!pending) return;
    clearPendingJoinCode();
    setPendingJoinCode(pending.code); // eslint-disable-line react-hooks/set-state-in-effect
    setPendingJoinAuto(pending.sawLanding);
    if (location.pathname !== '/') {
      navigate('/', { replace: true });
    }
  }, [location.pathname, user, authLoading, profile, navigate]);

  // Cold opens land on `/`, the home launcher (#278) — Browse was the landing
  // until then, and before that a last-route restore reopened the previous
  // song, removed per Nico 2026-07-28 ("opens to a specific song… strange").
  // Clear the old stored key so a future reintroduction can't replay a stale
  // route.
  useEffect(() => {
    try { localStorage.removeItem('musicforge_last_route'); } catch { /* localStorage may be disabled */ }
  }, []);

  // Auto-show What's New modal when catalog updates are detected, once the
  // shelf has settled (see shouldAutoOpenWhatsNew: before Drive lists, a user
  // on the render switch reads every hosted row as new). A modal that opened
  // by itself closes if its list empties under it.
  const whatsNewShownRef = useRef(false);
  // A viewer or the Groove Sync follower view (`viewerCovered`, a full-screen
  // chart too). Nothing opens by itself over it (Nico, 2026-11-16): Updated
  // Charts and the device-render notice wait, and show when the chart closes.
  const chartOpen = songViewer.viewer !== null || viewerCovered;
  // The uid the device library has been on for in this page load. Never cleared
  // in a load, so pulling the remote switch mid-session (or the global render
  // switch, which nulls the mirror) cannot make the modal open over an open
  // chart; keyed by uid so it does not carry to the next signed-in person.
  const libraryOnThisLoadUidRef = useRef<string | null>(null);
  // The switch decides whether Drive copies replace hosted rows, so its value must be in too.
  const whatsNewShelfReady = renderSwitchKnown && followerShelfReady({ driveListed, storageStatus: storage.status, driveListError, catalogStatus });
  useEffect(() => {
    const onDeviceLibrary = scoreMirror !== null && deviceLibraryOn;
    if (onDeviceLibrary && uid) libraryOnThisLoadUidRef.current = uid;
    const onDeviceLibraryThisLoad = uid !== undefined && libraryOnThisLoadUidRef.current === uid;
    if (shouldAutoOpenWhatsNew({ hasUpdates: hasCatalogUpdates, shelfReady: whatsNewShelfReady, alreadyShown: whatsNewShownRef.current, pathname: location.pathname, onDeviceLibrary, onDeviceLibraryThisLoad, chartOpen })) {
      whatsNewShownRef.current = true;
      setShowWhatsNew('auto');
    } else if (shouldAutoCloseWhatsNew(showWhatsNew, hasCatalogUpdates)) {
      setShowWhatsNew(false);
    }
  }, [hasCatalogUpdates, whatsNewShelfReady, showWhatsNew, location.pathname, scoreMirror, deviceLibraryOn, uid, chartOpen]);

  // The device library's updates badge (see shouldShowLibraryBadge). `chartOpen` is a viewer or the Groove Sync follower view (`viewerCovered`, a full-screen chart too); `whatsNewOpen` is the modal's own condition.
  const libraryBadgeLine = libraryBadgeText(catalogChanges.newSongs.length, catalogChanges.updatedSongs.length);
  const libraryBadge = libraryLastFetch && libraryBadgeLine !== null && shouldShowLibraryBadge({
    lastFetch: libraryLastFetch,
    shownSeq: libraryBadgeShownSeq,
    text: libraryBadgeLine,
    chartOpen,
    whatsNewOpen: !!(showWhatsNew && catalogChanges),
  }) ? { seq: libraryLastFetch.seq, text: libraryBadgeLine } : null;

  // Browser back and grooveSync dismissed reset are now handled by useSongViewer

  // #357: the picker auto-saves on tap and awaits this before closing, so a
  // write failure must propagate (not be swallowed) — the modal shows an
  // inline error and stays open instead of looking like it saved (#352).
  const handleInstrumentChange = useCallback(async (inst: Instrument) => {
    try {
      await updateProfile({ instrument: inst.id });
    } catch (err) {
      console.error('Failed to update instrument:', err);
      throw err;
    }
  }, [updateProfile]);

  // handleOpenBarstock, navigateCatalog, handleOpenPdfUrl, handleEnterPress,
  // catalogAsSetlistNav, openSongFromCatalog — all moved to useSongViewer hook

  // Stable identity is load-bearing: SetlistViewer's loadSong depends on this
  // prop, and its nav-callback effect writes state upward. An inline arrow here
  // gave loadSong a new identity every App render, closing the render loop that
  // wedged the app after Esc-ing out of a setlist song (2026-07-19).
  const { openPdfUrl: songViewerOpenPdfUrl } = songViewer;
  const handleSetlistOpenPdfUrl = useCallback(
    (url: string, metadata?: PdfMetadata, octaveOffset?: number, params?: Record<string, string | boolean>) => {
      songViewerOpenPdfUrl(url, metadata, undefined, undefined, octaveOffset, params);
    },
    [songViewerOpenPdfUrl],
  );

  // Enter in Home's box (#1019): opens the first row the typed text shows, closing back to Home. It reads the
  // typed query's rows, the list a deferred one, so Enter never opens a row from before the last keystroke.
  const { openBrowseSong } = songViewer;
  const { handleHomeEnter: handleHomeCatalogEnter } = useCatalogEnterHandlers({
    rowsForTypedQuery,
    searchQuery,
    openBrowseSong,
    homeReturn: HOME_RETURN,
    pickVersion,
  });
  // A tap on a row of Home's list closes to the catalog in view when nothing is typed, and to the box when
  // something is (catalogListReturn). The query is read through a ref so the handler keeps one identity:
  // SongList is memo, and a handler that changed per keystroke would redraw the whole list per keystroke.
  const typedQueryRef = useRef(searchQuery);
  useLayoutEffect(() => {
    typedQueryRef.current = searchQuery;
  });
  const handleHomePaneOpenSong = useCallback(
    (song: SongSummary, explicitKey?: string) => openBrowseSong(song, explicitKey, catalogListReturn(typedQueryRef.current)),
    [openBrowseSong],
  );

  // Spin: full-screen overlay with dice animation, then open song
  const spinActiveRef = useRef(false);
  const spinGenRef = useRef(0);
  const setlistSpinHandlerRef = useRef<SetlistSpinHandler | null>(null);
  const registerSetlistSpinHandler = useCallback((handler: SetlistSpinHandler | null) => {
    setlistSpinHandlerRef.current = handler;
  }, []);

  const spinSetlistSelection = useCallback(async (selection: SetlistSpinSelection) => {
    if (!instrument || spinActiveRef.current) return;
    spinActiveRef.current = true;
    const gen = ++spinGenRef.current;
    setSpinOverlay({ songTitle: selection.songTitle, status: 'picking', cached: null });

    await new Promise<void>(resolve => setTimeout(resolve, 700));
    if (spinGenRef.current !== gen) { spinActiveRef.current = false; return; }

    // loadSong performs the same cache/API work and all arrangement resolution
    // as a row tap. It also sends onSetlistNav before the open callback.
    setSpinOverlay(prev => prev ? { ...prev, status: 'loading' } : null);
    await selection.open(() => spinGenRef.current === gen);
    if (spinGenRef.current !== gen) { spinActiveRef.current = false; return; }
    setSpinOverlay(prev => prev ? { ...prev, status: 'ready', cached: null } : null);
  }, [instrument]);

  const spinFromPool = useCallback(async (pool: SongSummary[]) => {
    if (pool.length === 0 || !instrument || spinActiveRef.current) return;
    // In a setlist, the catalog pool is only a filter. The chosen thing must
    // remain a saved row so its arrangement and duplicate identity survive.
    if (searchContext === 'setlist') {
      const selection = setlistSpinHandlerRef.current?.(pool.map((song) => song.title));
      if (selection) void spinSetlistSelection(selection);
      return;
    }
    spinActiveRef.current = true;
    const gen = ++spinGenRef.current;

    const pick = pool[Math.floor(Math.random() * pool.length)];
    const fromSetlist = window.location.pathname.startsWith('/setlist/');
    // Capture where the spin started so CLOSE can return there. spin is a
    // filter over the current chart pool (browse / setlist / future search
    // result), not a separate route — the user expects Esc to land back
    // wherever they spun from.
    const spinSource: OpenSource = { from: 'spin', returnPath: location.pathname };
    // The pick's address carries `?v=` as any other open does (Decision 10), so the
    // song route, which follows, resolves it to the version already on screen.
    const pickPath = `/song/${toSongSlug(pick.title)}${withVersionParam('', versionParam(pick.song_id))}`;

    // Phase 1: Show picking overlay immediately
    setSpinOverlay({ songTitle: pick.title, status: 'picking', cached: null });

    // Wait 700ms for picking animation
    await new Promise<void>(resolve => setTimeout(resolve, 700));
    if (spinGenRef.current !== gen) { spinActiveRef.current = false; return; }

    // Barstock songs render in-browser — no PDF generation
    if (isBarstockSong(pick)) {
      songViewer.openBarstock(pick, pick.default_key, spinSource);
      // Spin manages its own URL for non-setlist context
      if (!fromSetlist) {
        navigate(pickPath);
      }
      setSpinOverlay(prev => prev ? { ...prev, status: 'ready', cached: null } : null);
      spinActiveRef.current = false;
      return;
    }

    // Uploaded PDFs (#drv) — already in the user's own storage, nothing to
    // generate. Read through the viewer's one reader: Drive first, the kept
    // copy when Drive cannot be reached (Decision 9). `report: false`: Spin's
    // own catch below handles a failure, with no toast, as before.
    if (isUploadedPdfSong(pick)) {
      if (!storage.store && !scoreMirror) {
        console.error('Spin picked an uploaded chart but storage is not connected');
        if (spinGenRef.current === gen) setSpinOverlay(null);
        spinActiveRef.current = false;
        return;
      }
      try {
        const built = await songViewer.readUploadedPdf(pick, { report: false });
        if (spinGenRef.current !== gen) { spinActiveRef.current = false; return; }
        songViewer.openPdfUrl(built.pdfUrl, built.metadata, undefined, spinSource);
        if (!fromSetlist) {
          navigate(pickPath);
        }
        setSpinOverlay(prev => prev ? { ...prev, status: 'ready', cached: null } : null);
      } catch (err) {
        console.error('Spin failed to open uploaded chart:', err);
        if (spinGenRef.current === gen) setSpinOverlay(null);
      } finally {
        spinActiveRef.current = false;
      }
      return;
    }

    // Drive-held LilyPond (bundle redesign Task 10): the Core's text, drawn
    // through renderChart at the chart's own key (engraved here on the render
    // switch, else the render route, Task 2.10).
    if (isDriveLilypondSong(pick)) {
      const store = storage.store;
      // No store but the mirror up (the kept listing): the mirror's Core only,
      // as in useSongViewer's open; Drive's read rejects with the connect sentence.
      if (!store && !scoreMirror) {
        console.error('Spin picked a Drive-held LilyPond chart but storage is not connected');
        if (spinGenRef.current === gen) setSpinOverlay(null);
        spinActiveRef.current = false;
        return;
      }
      setSpinOverlay(prev => prev ? { ...prev, status: 'loading' } : null);
      try {
        const built = await openLilypondChartAction(
          pick,
          {
            getChartText: (id) => (store ? store.getChartText(id) : Promise.reject(new Error('Connect your storage to open this chart.'))),
            renderChart, mirroredCore: mirroredCoreText, catalog,
          },
          { concertKey: null, octaveOffset: 0, instrument },
          spinSource,
        );
        if (spinGenRef.current !== gen) { URL.revokeObjectURL(built.pdfUrl); spinActiveRef.current = false; return; }
        songViewer.openPdfUrl(built.pdfUrl, built.metadata, undefined, spinSource);
        if (!fromSetlist) {
          navigate(pickPath);
        }
        setSpinOverlay(prev => prev ? { ...prev, status: 'ready', cached: null } : null);
      } catch (err) {
        console.error('Spin failed to open LilyPond chart:', err);
        reportLilypondOpenFailure(err, { notice: showOpenNotice, danger: showViewerError });
        if (spinGenRef.current === gen) setSpinOverlay(null);
      } finally {
        spinActiveRef.current = false;
      }
      return;
    }

    // Fire API call for PDF generation
    let apiDone = false;
    const apiPromise = renderChart({
      title: pick.title, entry: pick, concertKey: pick.default_key,
      instrument,
      octaveOffset: undefined, params: undefined, availableParams: allowedParamsForSong(pick),
    }).then(genResult => {
      // The pick is the catalog entry: a title lookup could name another version of the song.
      const data = { genResult, metadata: buildMetadata(pick.title, pick.default_key, genResult, pick) };
      apiDone = true;
      return data;
    });

    // If API isn't done yet, show loading state with song title
    if (!apiDone) {
      setSpinOverlay(prev => prev ? { ...prev, status: 'loading' } : null);
    }

    let apiData: Awaited<typeof apiPromise>;
    try {
      apiData = await apiPromise;
    } catch (err) {
      console.error('Spin failed:', err);
      if (spinGenRef.current === gen) setSpinOverlay(null);
      spinActiveRef.current = false;
      return;
    }
    if (spinGenRef.current !== gen) {
      releaseOwnedUrl(apiData.genResult); // a cancelled spin hands its PDF to nobody
      spinActiveRef.current = false;
      return;
    }

    const { genResult, metadata } = apiData;

    // Set up PDF behind the overlay via song viewer
    songViewer.openPdfUrl(genResult.url, metadata, undefined, spinSource);

    // Only navigate to /song/:slug when NOT on a setlist
    if (!fromSetlist) {
      navigate(pickPath);
    }

    // Phase 3: Trigger overlay fade-out
    setSpinOverlay(prev => prev ? { ...prev, status: 'ready', cached: genResult.cached } : null);
  }, [instrument, catalog, buildMetadata, navigate, songViewer, location.pathname, storage.store, scoreMirror, searchContext, spinSetlistSelection, showOpenNotice, showViewerError, versionParam]);

  const handleSpinComplete = useCallback(() => {
    setSpinOverlay(null);
    spinActiveRef.current = false;
  }, []);

  // Cancel spin overlay on ESC (during picking/loading only)
  useEffect(() => {
    if (!spinOverlay || spinOverlay.status === 'ready') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        spinGenRef.current++;
        setSpinOverlay(null);
        spinActiveRef.current = false;
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [spinOverlay]);

  const handleSpin = useCallback(() => {
    // `spinFromPool` keeps a setlist's catalog pool as a filter while its
    // registered controller selects the actual saved item.
    spinFromPool(catalog);
  }, [catalog, spinFromPool]);

  // Handle search overlay actions
  const handleSearchAction = useCallback(async (action: SearchAction, catalogIndex: number, songTitle: string) => {
    if (action.type === 'open') {
      songViewer.openFromCatalog(catalogIndex);
    } else if (action.type === 'add-to-setlist' && activeSetlistId) {
      const catalogEntry = catalog[catalogIndex];
      const pointer = catalogEntry ? rowPointerForEntry(catalogEntry, songTitle) : rowPointer({ songTitle });
      const result = await performSetlistSearchAdd({
        canWrite: currentSetlistSearchAccess.canWrite,
        setlistId: activeSetlistId,
        ...searchAddFields(pointer),
        addItem: addSetlistItem,
      });
      if (result.status !== 'added') {
        setSearchToast(result.message);
        window.setTimeout(() => setSearchToast(null), 2500);
      }
    }
  }, [songViewer, activeSetlistId, currentSetlistSearchAccess.canWrite, catalog]);

  useGlobalShortcuts({
    onFind: () => search.openSearch(),
    onSpin: handleSpin,
  });

  // Handle setlist selection — navigate to detail route
  const handleSelectSetlist = useCallback((setlist: Setlist) => {
    navigate(`/setlist/${setlist.id}`, { state: { setlist } });
  }, [navigate]);

  // Sessions the home launcher can offer to join (#278): not this user's own,
  // and not the group they are leading — the same guard the join badge
  // below applies.
  const homeSessions = useMemo(
    () => joinableSessions(activeSessions, user?.uid, leadingGroupId, {
      livenessFor: (s) => getSessionLiveness(s.groupId, s.leaderId),
    }),
    [activeSessions, user?.uid, leadingGroupId],
  );

  // #178: a dismissed offer stays away until that leader starts a new session
  // (`offerKey`). Held here, so a reload forgets it.
  const [dismissedOffers, setDismissedOffers] = useState<ReadonlySet<string>>(() => new Set());
  const offeredSessions = useMemo(() => undismissedOffers(homeSessions, dismissedOffers), [homeSessions, dismissedOffers]);
  // #179: the one session control: TopNav's pill on a page, rows in ⋯ over a
  // chart. Follow stays here after a dismiss, so it lists every joinable session.
  const sessionInput = useMemo<SessionControlInput>(() => ({
    leading: leadingGroupId !== null ? { groupName: groups.find((g) => g.id === leadingGroupId)?.name ?? null } : null,
    following: isFollowing ? { viewUp: showFollowerView } : null,
    joinable: homeSessions,
  }), [leadingGroupId, groups, isFollowing, showFollowerView, homeSessions]);
  const runSessionRow = useCallback((row: SessionControlRow) => {
    if (row.kind === 'stop') stopSharing().catch((err) => console.error('[GrooveSync] Failed to stop sharing:', err));
    else if (row.kind === 'return') returnToFollowerView();
    else if (row.kind === 'leave') stopFollowing();
    else if (row.kind === 'follow') startFollowing(row.session);
  }, [stopSharing, returnToFollowerView, stopFollowing, startFollowing]);
  const sessionState = sessionControlState(sessionInput);
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  // While the rows are open the banner steps aside, so its auto-return waits
  // too (the reducer holds the countdown until they close).
  const onSessionMenuOpenChange = useCallback((open: boolean) => {
    setSessionMenuOpen(open);
    setSessionRowsOpen(open);
  }, [setSessionRowsOpen]);
  const navSession = useMemo(
    () => (sessionState
      ? {
        state: sessionState, rows: sessionControlRows('nav', sessionInput), onRow: runSessionRow,
        onOpenChange: onSessionMenuOpenChange, covered: isFollowing && showFollowerView,
      }
      : null),
    [sessionState, sessionInput, runSessionRow, onSessionMenuOpenChange, isFollowing, showFollowerView],
  );
  const viewerSessionRows = useMemo(
    () => sessionControlRows('viewer', sessionInput).map((row) => ({
      label: row.label, icon: SESSION_ROW_ICON[row.kind], tone: sessionRowTone(row.kind), onPress: () => runSessionRow(row),
    })),
    [sessionInput, runSessionRow],
  );

  // Derive songwriter editing state scoped to route
  const isSongwriterEditing = location.pathname.startsWith('/songforge') && songwriterEditing;
  // TopNav is drawn on every page, and not over a chart or the open SongForge editor.
  const surface = { viewerOpen: songViewer.viewer !== null, songwriterEditing: isSongwriterEditing };
  const navDrawn = isNavDrawn(surface);

  // #382: the join badge is a pure view of the list it is given. Hidden where the nav is drawn, whose session pill
  // carries the offer there (so it shows over a chart), in the open SongForge editor (#185), and (#418) while
  // any dialog is open — it is mounted after <Routes>, so DOM order used to
  // paint it over every sheet and modal on the same z-50 layer.
  const anyDialogOpen = useAnyDialogOpen();
  // Any modal dialog but the device-render notice itself, whoever owns it
  // (App, a page, a viewer): the notice never stacks on one (ruled 2026-11-21).
  const dialogOtherThanNoticeOpen = useOtherDialogOpen(DEVICE_RENDER_NOTICE_DIALOG_ID);
  const joinBadge = joinBadgeState(offeredSessions, {
    isLeading: leadingGroupId !== null,
    isFollowing,
    navDrawn,
    editorInView: isEditorInView(surface),
    dialogOpen: anyDialogOpen,
  });

  const handleShowWhatsNew = useCallback(() => setShowWhatsNew('manual'), []);

  // Home opens recents through the history path and the catalog through openBrowseSong, both tagged with a
  // return path so closing the viewer lands back on Home instead of History. Recents close to `/`; a row of the
  // catalog list closes to the catalog in view, or to the box when something is typed; Enter to the box.
  const { openFromHistory: songViewerOpenFromHistory } = songViewer;
  const handleHomeOpenHistoryEntry = useCallback(
    (entry: import('@/types/history').HistoryEntry) => {
      songViewerOpenFromHistory(entry, { from: 'search', returnPath: '/' });
    },
    [songViewerOpenFromHistory],
  );

  // Home's section links — plain route pushes, same destinations as the nav.
  const handleHomeOpenHistory = useCallback(() => navigate('/history'), [navigate]);
  const handleHomeOpenSetlists = useCallback(() => navigate('/setlists'), [navigate]);

  // "Upload a PDF" is in the menu bar on every page (#1019 Phase 5); without Drive connected it connects first, then
  // opens the upload (ruled 11-27; `useUploadPdf`). Absent only in a build with no Drive client.
  const openAddChart = useCallback(() => setShowAddChart(true), []);
  // A chart being opened is a chart: the full-screen loading overlay, or Spin's.
  const chartLoading = songViewer.isLoadingFromRoute || spinOverlay !== null;
  const uploadLive = uploadIntentLive({ chartOpen, chartLoading, editorOpen: isSongwriterEditing });
  const {
    onUploadPdf: handleUploadPdf,
    needsDrive: uploadNeedsDrive,
    connectFailed: uploadFailed,
    dismissConnectFailed: dismissUploadFailed,
  } = useUploadPdf({
    status: storage.status,
    connect: storage.connect,
    live: uploadLive,
    returnedFromConnect: driveOAuthResult.pendingUploadAfterConnect,
    consumeReturn: driveOAuthResult.consumeUploadAfterConnect,
    openDialog: openAddChart,
  });

  // The full-screen returns below, as conditions: none of them draws the menu bar. The app frame is up only when
  // none applies. A new full-screen return adds its condition to appFrameUp and tests the same name below.
  const publicPageId = publicPageForPath(location.pathname);
  const lightShellUp = !!publicPageId && (publicPageFrame({ user, profile, instrument }) === 'light' || consentGateNeed !== 'none');
  const emailConfirmUp = !!user && emailConfirmScreenUp({
    uid: user.uid,
    needs: needsEmailConfirmation,
    onboarded: !!profile && !!instrument,
    continuedUids: emailConfirmContinuedUids,
  });
  const appFrameUp =
    location.pathname !== '/camp'
    && !lightShellUp
    && !authLoading && !profileLoading
    && !!user
    && !emailConfirmUp
    && !!profile && !!instrument
    && consentGateNeed === 'none';

  // App's own dialogs and overlays. The modal stack sees every dialog built on useDialogChrome; the join dialog and
  // search are not on it, so the App-owned ones stay named.
  const appDialogOpen =
    pendingJoinCode !== null || showInstrumentPicker || showFeedback || showAddChart || importFiles !== null
    || bandQRGroup !== null || search.open || versionsShown;

  // PDFs dropped on the page (chart import Phase 2, Decision 14): one opens the upload dialog with it, two or more the
  // import list; with Drive not connected, a line says to connect it first. Only while the menu bar is up, with no
  // chart open or loading, no editor and no dialog. A MusicXML file, even alone, opens the import list (MusicXML import).
  usePdfDrop({
    action: pdfDropAction({ live: appFrameUp && uploadLive, status: storage.status, dialogOpen: anyDialogOpen || appDialogOpen }),
    onFiles: (files) => {
      if (opensImportList(files)) setImportFiles(files);
      else if (files.length === 1) { setAddChartFile(files[0]); setShowAddChart(true); }
    },
    onNeedsDrive: () => showDropToast(),
  });

  const wideHome = wideScreen && location.pathname === '/';
  // The feedback launcher shows on navigation pages only; <main> keeps room under its content for it
  // (feedbackLauncherClearanceClass).
  const feedbackVisible = feedbackLauncherVisible({
    viewerKind: songViewer.viewer?.kind ?? null,
    isFollowing,
    showFollowerView,
    pathname: location.pathname,
  });

  // Retired public teaser page (#507 — camp ended 2026-09-04): /camp is gone.
  // vercel.json redirects /camp → /how-it-works at the edge for scrapers and
  // direct hits; this client-side fallback covers same-origin navigation
  // (an old bookmark or share) once the SPA is already loaded.
  if (location.pathname === '/camp') {
    return <Navigate to="/how-it-works" replace />;
  }
  // The four public pages (/how-it-works, /privacy, /about, /terms) are drawn
  // in one of two frames (publicPageFrame, publicPageFrameLogic.ts):
  //   - the app, for a signed-in person with a profile and instrument: the
  //     pages are ordinary routes in the table below (`embedded`), under the
  //     usual TopNav, so About opened from Settings keeps the app around it;
  //   - the light shell, for everyone else, returned here before both the
  //     auth-loading spinner and the sign-in wall. Signed out, while sign-in is
  //     still unknown, or for a known user with no profile yet (onboarding), so
  //     the pages read with no account and no Firestore/API round trip.
  // A signed-in person who loads one of these URLs directly sees the light
  // shell until auth and the profile settle, then the app.
  // A person the consent gate still stands in front of (#580) also gets the
  // light shell, never the app frame: /terms must be readable from the gate
  // without TopNav, Groove Sync or any overlay of the app mounted, and the
  // shell's back link goes to "/", where the gate is.
  // The feedback launcher's JSX lives further down this component and is never
  // reached from the light-shell return (#391), so the shell's footer offers
  // feedback instead: the modal only to a signed-in visitor (the widget needs
  // an account), a mailto otherwise. In the app the same footer button opens
  // the app-level modal below, and the floating launcher stays off these paths
  // (feedbackLauncherVisible) so there is one entry point.
  const renderPublicPage = (id: PublicPageId, embedded: boolean) => {
    const common = {
      buildTime: __BUILD_TIME__,
      embedded,
      signedIn: !!user,
      authLoading,
      onOpenFeedback: user ? () => setShowFeedback(true) : undefined,
    };
    switch (id) {
      case 'how-it-works': return <HowItWorksPage {...common} />;
      // One page (Nico, 2026-11-16): /privacy is the Terms and privacy page, opened at its Privacy part.
      case 'privacy': return <TermsPage {...common} part="privacy" />;
      case 'about': return <WhoMakesItPage {...common} />;
      case 'terms': return <TermsPage {...common} />;
    }
  };
  if (publicPageId && lightShellUp) {
    return (
      <>
        {renderPublicPage(publicPageId, false)}
        {user && showFeedback && <FeedbackModal onClose={() => setShowFeedback(false)} />}
      </>
    );
  }

  // Show loading while checking auth/profile state
  if (authLoading || profileLoading) {
    return (
      <div data-ground="studio" className="min-h-screen bg-deep flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent"></div>
      </div>
    );
  }

  // Show sign in if not authenticated — a pending join (current URL or one
  // captured before this render) gets a landing screen that explains why
  // they're here instead of a bare wall (#252).
  if (!user) {
    const joinCode = parseJoinCodeFromPath(location.pathname) ?? loadPendingJoinCode();
    return joinCode ? <JoinLandingScreen code={joinCode} /> : <SignIn />;
  }

  // #1097: "Confirm your email", after sign-up and before onboarding, for an
  // email-and-password account. A full-screen return, never a lock. Below the
  // public-page return, which draws in the light shell for anyone not yet
  // onboarded, so /terms stays readable. It goes by itself when the address is
  // confirmed (`emailVerified` is the context's state). A pending band join is
  // left in storage: the join effect above waits for a profile.
  if (emailConfirmUp) {
    const uid = user.uid;
    return (
      <EmailConfirmScreen
        email={user.email ?? ''}
        createdAt={user.metadata?.creationTime}
        sentThisLoad={confirmationSentThisLoad === true}
        onResend={resendVerification}
        onContinue={() => {
          saveContinuedUid(uid);
          setEmailConfirmContinuedUids((uids) => (uids.includes(uid) ? uids : [...uids, uid]));
        }}
        onSignOut={() => {
          signOut().catch((err) => console.error('Failed to sign out:', err));
        }}
      />
    );
  }

  // Show onboarding modal if no profile exists
  if (!profile) {
    return <OnboardingModal />;
  }

  // A profile exists but its instrument is absent or not one the app lists (a
  // band join repair can make the document before onboarding; an id can leave
  // the list). Onboarding asks again, and its write keeps the rest (#999).
  if (!instrument) {
    return <OnboardingModal />;
  }

  // #580: the sign-up consent gate, after onboarding (a new person gives name
  // and instrument first). A full-screen return, never a layer over the app.
  // The public pages never reach here while gated: they return in the light
  // shell above, so /terms is readable from the gate, and leaving it by any
  // link lands back here, never in the app.
  if (consentGateNeed !== 'none') {
    return (
      <ConsentGate
        need={consentGateNeed}
        initialEmailOptIn={initialEmailOptIn(profile.mailingLists)}
        onAgree={(answer) => {
          // Close first, write second: a refused or failed write leaves the
          // app open, and the gate shows again on the next load.
          setConsentPassedUid(user.uid);
          recordConsent(answer).catch((err) => console.error('Failed to record consent:', err));
        }}
        onSignOut={() => {
          signOut().catch((err) => console.error('Failed to sign out:', err));
        }}
        // A Hide My Email relay address is never shown as the person's email
        // (#628, same rule as the Account sheet): the button stands alone.
        signedInAs={isAppleRelayEmail(user.email) ? null : user.email?.trim() || null}
      />
    );
  }

  const barstockViewer = songViewer.viewer?.kind === 'barstock' ? songViewer.viewer : null;
  // The open chart's own row, by song id: a title could name another version of the song.
  const barstockRow = barstockViewer && !barstockViewer.derived
    ? findRowForOpenSong(catalog, barstockViewer.songID, barstockViewer.songTitle)
    : undefined;
  const barstockUpdatedAt = barstockRow && isBarstockSong(barstockRow) ? barstockRow.updated_at : undefined;

  // Device library, Phase 3: the one-time notice. Computed here, past
  // onboarding and the consent gate, so it never sits on either. Owed is the
  // account's; held back is the moment's, and held back is not seen: it shows
  // when the way is clear, and a chart opened while it is up hides it until
  // the chart closes (nothing opens by itself over a chart, ruled 2026-11-16).
  const showDeviceRenderNotice =
    deviceRenderNoticeOwed({
      switchesConfirmed: switchesAreConfirmed,
      switchOn: renderSwitch,
      // Owed only when what it says is true (ruled 2026-11-21): with the
      // device library off nothing of the catalog owner's is kept here.
      deviceLibraryOn,
      profile,
      closedThisLoad: deviceNoticeClosedUid === user.uid,
    })
    && !deviceRenderNoticeHeldBack({
      chartOpen,
      chartLoading,
      whatsNewOpen: !!(showWhatsNew && catalogChanges),
      otherDialogOpen: dialogOtherThanNoticeOpen || appDialogOpen,
      pathname: location.pathname,
    });
  // Close first, write second: a failed write leaves it closed for this page
  // load, and it shows once more on the next.
  const closeDeviceRenderNotice = () => {
    setDeviceNoticeClosedUid(user.uid);
    setDeviceRenderNoticeSeen().catch((err) => console.error('Failed to record the device-render notice as seen:', err));
  };

  return (
    <KeptPdfsProvider source={driveListingSource}>
    <div className="min-h-full bg-ground text-ink-strong">
      {/* Rendered only once every guard above has passed — auth loaded, user
          signed in, profile + instrument present — so this mounts exactly
          once per authenticated app session, never from /camp, or from a
          public page shown in the light shell, which return above before
          this JSX is reached. */}
      <AppOpenBeacon />

      {/* Background images derived from route. Home has none by design (#278):
          the launcher's own gradient + cards carry it, and a photo behind the
          search box and list only muddies the read at stage distance. */}
      {location.pathname === '/settings' && (
        <div
          className="fixed inset-0 bg-cover bg-center bg-no-repeat opacity-[0.12] pointer-events-none"
          style={{ backgroundImage: 'url(/images/settings-bg.jpg)' }}
        />
      )}
      {location.pathname.startsWith('/setlist') && !location.pathname.endsWith('/print') && (
        <div
          className="fixed inset-0 bg-cover bg-center bg-no-repeat opacity-[0.12] pointer-events-none"
          style={{ backgroundImage: 'url(/images/setlist-bg.jpg)' }}
        />
      )}

      {/* Loading overlay for direct song links */}
      {(songViewer.isLoadingFromRoute || (location.pathname.startsWith('/song/') && !songViewer.viewer && catalog.length === 0)) && (
        <div data-ground="studio" className="fixed inset-0 bg-deep flex items-center justify-center z-40">
          {/* An unreachable server never resolves this link, so a spinner here
              would run forever — the same dead end #291 removed from Browse. */}
          {browseState === 'unavailable' && !songViewer.isLoadingFromRoute ? (
            <CatalogUnavailable onRetry={retryCatalog} retrying={catalogRetrying} />
          ) : (
            <div className="text-center">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto"></div>
              <p className="text-ink-muted mt-4">Loading song...</p>
            </div>
          )}
        </div>
      )}

      {/* Top Navigation - Hidden in PDF Viewer and Songwriter editor */}
      {navDrawn && (
        <TopNav
          session={navSession}
          onShowBandQR={currentSetlistGroupId ? handleShowBandQR : undefined}
          onUploadPdf={handleUploadPdf}
          uploadNeedsDrive={uploadNeedsDrive}
        />
      )}

      {bandQRGroup && (
        <BandQRModal group={bandQRGroup} onClose={() => setBandQRGroup(null)} />
      )}

      {/* `relative`: the route photos above are `fixed`, so they are
          positioned layers, and a non-positioned <main> painted beneath
          them: every text and card on /settings and /setlist* sat
          under the 12% photo (readability sweep, 2026-10-29). Positioned and
          later in tree order, <main> now paints above the photo, which still
          shows on the bare ground around the content. No z-index, so <main>
          makes no stacking context and its own fixed/z-indexed children
          layer against the page as before. */}
      {/* Wide Home (1024 px and up, `/`): <main> is exactly one screen tall and a flex column, so the two panes
          (`flex-1 min-h-0`, HomePage) fill whatever the banners above them leave, not a fixed screen minus the nav.
          A banner then costs the panes its own height instead of pushing their tail below the fold. Every other
          route and narrow Home keep the natural-height <main> (the page scrolls). Wide Home also lifts the
          container's width cap to 1440 px, so an iPad in landscape gets its full width (#1019 Phase 5). */}
      <main className={`relative container mx-auto px-4 ${feedbackLauncherClearanceClass({ visible: feedbackVisible, pathname: location.pathname })} ${isSongwriterEditing ? MAIN_TOP_PAD_NO_NAV_CLASS : MAIN_TOP_PAD_CLASS} ${wideHome ? 'flex h-[100dvh] max-w-[1440px] flex-col' : ''}`}>
        {/* #291 — one place that says "the server is down" on every route. */}
        <CatalogOutageBanner
          status={catalogStatus}
          onRetry={retryCatalog}
          retrying={catalogRetrying}
        />
        {driveOAuthResult.error && (
          <div role="alert" className="mb-4 flex items-center gap-3 border border-danger-line bg-danger-tint px-4 py-2.5 text-sm text-ink print:hidden">
            <span className="flex-1">{driveOAuthResult.error}</span>
            <button type="button" onClick={driveOAuthResult.dismiss} aria-label="Dismiss Google Drive connection message">×</button>
          </div>
        )}
        <UploadFailedBanner show={uploadFailed} onDismiss={dismissUploadFailed} />
        <DriveListFailedBanner error={visibleDriveListError(driveListError, storage.reconnectNeeded)} onRetry={retryDrive} />
        {/* #481: a remembered Drive connection whose silent refresh failed. Home (the catalog) and SongForge (#481, #1019). */}
        <DriveReconnectBanner
          show={storage.reconnectNeeded && showReconnectStripe(location.pathname, online)}
          connecting={storage.status === 'connecting'}
          error={storage.error}
          onConnect={() => { void storage.connect().catch(() => {}); }}
        />
        {/* #537: one-time note in the installed app on a Mac. Held back while
            a viewer or What's New is up, under the follower view and on the
            print route. */}
        <MacDataAccessNotice
          heldBack={macDataAccessNoticeHeldBack({
            viewerOpen: !!songViewer.viewer,
            followerViewOpen: viewerCovered,
            whatsNewOpen: !!(showWhatsNew && catalogChanges),
            pathname: location.pathname,
          })}
        />
        <Routes>
          {/* Home — the performance launcher (#278) */}
          <Route path="/" element={
            <HomeRoute
              catalog={catalog}
              history={history}
              sessions={homeSessions}
              followingSession={followingSession}
              changes={catalogChanges}
              onOpenHistoryEntry={handleHomeOpenHistoryEntry}
              onOpenSetlist={handleSelectSetlist}
              onJoinSession={startFollowing}
              onSpin={handleSpin}
              onShowWhatsNew={handleShowWhatsNew}
              onOpenHistory={handleHomeOpenHistory}
              onOpenSetlists={handleHomeOpenSetlists}
              chartOpen={chartOpen}
              catalogPane={{
                songs: allSongs,
                searchQuery,
                shownQuery,
                onSearchChange: setSearchQuery,
                onEnterPress: handleHomeCatalogEnter,
                publicDomainAvailable,
                publicDomainOnly,
                onPublicDomainOnlyChange: setPublicDomainOnly,
                sortMode,
                onSortModeChange: setSortMode,
                catalogState: browseState,
                onRetryCatalog: retryCatalog,
                catalogRetrying,
                availableLetters,
                instrument,
                onOpenSong: handleHomePaneOpenSong,
              }}
            />
          } />

          {/* The catalog's address: Home with the catalog in view (#1019) */}
          <Route path={CATALOG_ADDRESS} element={<CatalogAddressRedirect />} />

          {/* Setlists */}
          <Route path="/setlists" element={
            <SetlistManager onSelectSetlist={handleSelectSetlist} shelf={catalog} shelfReady={catalogStatus === 'live'} />
          } />

          {/* Setlist detail */}
          <Route path="/setlist/:id" element={
            <SetlistDetail
              instrument={instrument}
              catalog={catalog}
              driveListed={driveListed}
              standInReady={followerShelfReady({ driveListed, storageStatus: storage.status, driveListError, catalogStatus })}
              reconnectNeeded={storage.reconnectNeeded}
              noDriveGrant={noDriveGrantKnown(storage.status, storage.remembered, storage.hasConnectedBefore)}
              providers={providers}
              onOpenPdfUrl={handleSetlistOpenPdfUrl}
              onOpenBarstock={songViewer.openBarstock}
              onSetlistNav={songViewer.setSetlistNav}
              onRenderLilypond={songViewer.renderLilypondChart}
              onOpenUploadedPdf={songViewer.readUploadedPdf}
              onSaveUploadedPdf={songViewer.saveUploadedPdfOffline}
              onSetlistLoaded={handleSetlistLoaded}
              onRegisterSpinHandler={registerSetlistSpinHandler}
              onSpin={handleSpin}
              songViewerOpen={!!songViewer.viewer}
              onOpenCatalogSearch={search.openSearch}
            />
          } />

          {/* Printable setlist (#204) */}
          <Route path="/setlist/:id/print" element={
            <SetlistPrintView catalog={catalog} />
          } />

          {/* History */}
          <Route path="/history" element={
            <HistoryView
              history={history}
              onSelectEntry={songViewer.openFromHistory}
              onClearHistory={clearHistory}
              catalog={catalog.length > 0 ? catalog : undefined}
            />
          } />

          {/* Songwriter — redirect old path */}
          <Route path="/songwriter" element={<Navigate to="/songforge" replace />} />
          <Route path="/songforge" element={
            <SongwriterView onEditingChange={setSongwriterEditing} onViewSong={songViewer.openFromSongwriter} />
          } />

          {/* Usage dashboard — gated to Nico's account in the component and in
              firestore.rules. Boundaried so a telemetry render bug can never
              take the app down. */}
          <Route path="/dashboard" element={
            <ErrorBoundary fallback={<FeatureErrorFallback label="Usage dashboard" />}>
              <UsageDashboard />
            </ErrorBoundary>
          } />
          {/* Person view (#542): one person across the iPad app and the
              web, from the dashboard's people list. Same gate, same
              boundary. `PERSON_ROUTE_PATH` is `/dashboard/person/:key`;
              `personPath` in usageDashboardLogic.ts mints the links. */}
          <Route path={PERSON_ROUTE_PATH} element={
            <ErrorBoundary fallback={<FeatureErrorFallback label="Usage dashboard" />}>
              <PersonView />
            </ErrorBoundary>
          } />

          {/* #396: dev-only harness for the piano-key-grid-phone-layout
              Playwright spec. IS_E2E is a compile-time `false` in every
              real build (src/e2e/seam.ts), so this route is dead-code-
              eliminated exactly like the rest of the e2e seam — never
              reachable in production. */}
          {IS_E2E && (
            <>
              <Route path="/e2e/piano-key-grid" element={<PianoKeyGridHarness />} />
              <Route path="/e2e/setlist-row-layout" element={<SetlistRowLayoutHarness />} />
              <Route path="/e2e/setlist-row-layout-long" element={<SetlistRowLayoutHarness variant="long" />} />
              <Route path="/e2e/groove-sync-end" element={<GrooveSyncEndHarness />} />
              <Route path="/e2e/groove-sync-follower" element={<GrooveSyncFollowerHarness />} />
            </>
          )}

          {/* Settings — #410 A1: rows that open sheets (Library and storage takes the Drive return). */}
          <Route path="/settings" element={
            <SettingsPage
              openLibraryOnMount={driveOAuthResult.pendingSettingsReturn}
              onLibraryOpened={driveOAuthResult.consumeSettingsReturn}
              instrumentLabel={instrument.label}
              onOpenInstrumentPicker={() => setShowInstrumentPicker(true)}
              catalog={catalog}
              shelfReady={catalogStatus === 'live'}
            />
          } />

          {/* The public pages, inside the app (signed in with a profile; any
              other visitor got the light shell above). Settings → About lands
              here, so TopNav marks Settings current on all four paths. */}
          <Route path="/about" element={renderPublicPage('about', true)} />
          <Route path="/how-it-works" element={renderPublicPage('how-it-works', true)} />
          <Route path="/privacy" element={renderPublicPage('privacy', true)} />
          <Route path="/terms" element={renderPublicPage('terms', true)} />

          {/* Deep link handlers */}
          <Route path="/song/:slug" element={
            <SongRoute
              catalog={catalog}
              instrument={instrument}
              shelfReady={followerShelfReady({ driveListed, storageStatus: storage.status, driveListError, catalogStatus })}
              renderReady={renderReadyForRoute({ switchKnown: renderSwitchKnown, switchOn: renderSwitch, rendererInstalled })}
              onOpenSong={songViewer.openFromRoute}
              preferredOf={pickVersion}
              onLoadingChange={songViewer.setLoadingFromRoute}
              // The chart on screen, PDF or BarStock: the route does not open it a second time.
              currentTitle={openSongTitle}
            />
          } />
          {/* /join/:code has no dedicated route — handled by the pending-join
              effect above, which falls through to the redirect below once
              a code has been captured. */}

          {/* Default redirect — home, not Browse (#278) */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>


      {songViewer.viewer?.kind === 'pdf' && (
        <ErrorBoundary fallback={<FeatureErrorFallback label="Chart viewer" onClose={songViewer.close} />}>
        <PDFViewer
          notice={noticeView}
          pdfUrl={songViewer.viewer.pdfUrl}
          metadata={songViewer.viewer.metadata}
          setlistNav={songViewer.navigation}
          arriveAtEnd={songViewer.arriveAtEnd}
          onArrivalConsumed={songViewer.consumeArrival}
          quietToolbar={songViewer.quietToolbar}
          isTransitioning={songViewer.isTransitioning || swapping}
          transitionLabel={swapping ? versionsCopy.opening : undefined}
          onClose={songViewer.close}
          instrument={instrument}
          onUpdateRendition={songViewer.handleUpdateRendition}
          // Rendition propagation review, fix 1: one object, no twins. The
          // share, Chart Options, the metronome and Add to Setlist all read it.
          rendition={songViewer.viewer.rendition}
          catalogTempo={openCatalogTempo}
          chartId={openChartId}
          pdfSha256={openPdfSha256}
          pdfKey={openPdfKey}
          pdfPages={openPdfPages}
          chartVersion={openChartVersion}
          hostedTwin={openHostedTwin}
          onRefresh={songViewer.handleRefresh}
          onOpenChordChart={chordsView.available ? chordsView.open : undefined}
          chordChartBusy={chordsView.busy}
          isFollowing={isFollowing}
          sessionRows={viewerSessionRows}
          // #825: Return to a minimized session, in the viewer's own row
          // (TopNav, which carries it elsewhere, is under the viewer).
          showFollowerView={showFollowerView}
          // The Edit details dialog and the versions chooser cover the viewer too: their keys and taps stay with
          // them. A version loading in its place does not: Close stays live.
          covered={viewerCovered || editingDetails !== null || editingSongs !== null || versionsShown}
          leaderName={followingSession?.leaderName}
          onReturnToFollower={returnToFollowerView}
          onDelete={viewerDelete.onDelete}
          deleteConfirmText={viewerDelete.confirmText}
          // Chart import Phase 1: an uploaded PDF on a connected store, not while following.
          onEditDetails={songViewer.viewer.metadata.uploaded && storage.store && !isFollowing && actionEntry && isUploadedPdfSong(actionEntry)
            ? () => openEditDetails(actionEntry)
            : undefined}
          // Contents editor: the songs of an uploaded PDF, or a one-chart PDF split into songs. Shown by the viewer once
          // the document is known to have more than one page (or the chart is a song of a PDF with many songs).
          onEditSongs={songViewer.viewer.metadata.uploaded && offersEditSongs(actionEntry, { following: isFollowing, connected: !!storage.store })
            ? () => setEditingSongs(actionEntry!)
            : undefined}
          // The whole PDF with many songs the open song belongs to, to Drive Trash.
          onRemoveBook={openBook ? removeOpenBook : undefined}
          removeBookConfirmText={openBook ? removeBookConfirmText(openBook, 'removed') : undefined}
          // Chart import Phase 3: the song's other versions, swapped in place.
          onShowVersions={offerVersions ? () => setVersionsOpen(true) : undefined}
        />
        </ErrorBoundary>
      )}

      {songViewer.viewer?.kind === 'barstock' && (
        <ErrorBoundary fallback={<FeatureErrorFallback label="Chart viewer" onClose={songViewer.close} />}>
        <BarstockViewer
          notice={noticeView}
          // #1087: on the chords view, the projection of the held form file.
          chartContent={chordsView.content ?? songViewer.viewer.chartContent}
          songTitle={songViewer.viewer.songTitle}
          songID={songViewer.viewer.songID}
          chartId={openChartId}
          chartVersion={openChartVersion}
          defaultKey={songViewer.viewer.defaultKey}
          initialViewKey={songViewer.viewer.viewKey}
          // R-1g: read canonical rendition. Legacy viewer.tempoBpm /
          // .timeSignature mirror these for now; R-3 will drop them.
          tempoBpm={songViewer.viewer.rendition.tempoBpm ?? null}
          tempoStyle={songViewer.viewer.tempoStyle}
          tempoSource={songViewer.viewer.tempoSource}
          timeSignature={songViewer.viewer.rendition.timeSignature ?? null}
          // The tempo the chart opened at: the metronome's Reset baseline
          // (Task 7). The rendition values above are the live tempo.
          defaultTempoBpm={songViewer.viewer.tempoBpm}
          defaultTimeSignature={songViewer.viewer.timeSignature}
          composer={songViewer.viewer.composer}
          ownerId={songViewer.viewer.ownerId}
          derived={songViewer.viewer.derived}
          onBackToSheet={songViewer.viewer.sheetReturn ? songViewer.switchToSheet : undefined}
          // Chart import Phase 3: not on the chords view, which has Sheet music.
          onShowVersions={offerVersions && !songViewer.viewer.derived ? () => setVersionsOpen(true) : undefined}
          chordsViewLyrics={chordsView.content !== null ? { on: chordsView.lyrics, onChange: chordsView.setLyrics } : undefined}
          chordsFromCurrentVersion={chordsView.fromCurrentVersion}
          chordsFormVersion={chordsView.formVersion}
          updatedAt={barstockUpdatedAt}
          setlistNav={songViewer.navigation}
          arriveAtEnd={songViewer.arriveAtEnd}
          onArrivalConsumed={songViewer.consumeArrival}
          quietToolbar={songViewer.quietToolbar}
          onClose={songViewer.close}
          onDelete={viewerDelete.onDelete}
          deleteConfirmText={viewerDelete.confirmText}
          // #240: a derived chart's key change now persists like any other.
          // The gate that used to sit here existed because the barstock viewer wrote CHART
          // form ("Bb") into fields the PDF viewer, setlist and URL read as
          // API form ("bf"), and a derived chart shares its source LilyPond
          // song's identity — so the write landed on the source song. Every
          // write site normalizes as of #240 phase 2 and the stored backlog
          // was repaired, so the two forms can no longer collide.
          onKeyChange={songViewer.handleBarstockKeyChange}
          onUpdateRendition={songViewer.handleUpdateRendition}
          rendition={songViewer.viewer.rendition}
          catalogTempo={openCatalogTempo}
          isFollowing={isFollowing}
          sessionRows={viewerSessionRows}
          // #825: Return to a minimized session, in the viewer's own row
          // (TopNav, which carries it elsewhere, is under the viewer).
          showFollowerView={showFollowerView}
          // The versions chooser covers the viewer; a version loading in this chart's place shows, and Close stays live.
          covered={viewerCovered || versionsShown}
          isTransitioning={swapping}
          transitionLabel={swapping ? versionsCopy.opening : undefined}
          leaderName={followingSession?.leaderName}
          onReturnToFollower={returnToFollowerView}
          instrument={instrument}
        />
        </ErrorBoundary>
      )}

      {showWhatsNew && catalogChanges && (
        <WhatsNewModal
          changes={catalogChanges}
          onClose={() => {
            setShowWhatsNew(false);
            markCatalogSeen();
          }}
          onOpenSong={(title) => {
            const idx = catalog.findIndex(s => s.title === title);
            if (idx !== -1) {
              setShowWhatsNew(false);
              markCatalogSeen();
              songViewer.openFromCatalog(idx);
            }
          }}
        />
      )}

      <SearchOverlay
        catalog={catalog}
        open={search.open}
        initialQuery={search.initialQuery}
        onClose={search.closeSearch}
        context={searchContext}
        onAction={handleSearchAction}
        onSpin={spinFromPool}
        setlistItems={currentSetlistItems}
        canWriteSetlist={currentSetlistSearchAccess.canWrite}
      />

      {searchToast && (
        <div className={`${TOAST_DOCK} z-[90]`}>
          <Toast tone="danger">{searchToast}</Toast>
        </div>
      )}

      {/* Never over a chart: one that opens within the four seconds hides it. */}
      {dropToast && !searchToast && !viewerErrorToast && !chartOpen && !chartLoading && (
        <div className={`${TOAST_DOCK} z-[90]`}>
          <Toast>{dropToast}</Toast>
        </div>
      )}

      {viewerErrorToast && !searchToast && (
        <div className={`${TOAST_DOCK} z-[90]`}>
          <Toast tone="danger">{viewerErrorToast}</Toast>
        </div>
      )}

      {viewerNotice && !viewerErrorToast && !searchToast && (
        <div className={`${TOAST_DOCK} z-[90]`}>
          <Toast>
            {viewerNotice.text}
            {viewerNotice.href && (
              <>
                {' '}
                <a href={viewerNotice.href} target="_blank" rel="noreferrer" className="underline">{DRIVE_TRASH_LINK_LABEL}</a>
              </>
            )}
          </Toast>
        </div>
      )}

      {/* Device library: what an update fetched. Held back while a chart is open (it never sits over sheet music), and shown again when the chart closes; the seq is recorded only when it is tapped or times out. */}
      {libraryBadge && !viewerNotice && !viewerErrorToast && !searchToast && !sessionEndNotice && (
        <div className={`${TOAST_DOCK} z-[90]`}>
          <LibraryBadge
            key={libraryBadge.seq}
            text={libraryBadge.text}
            onOpen={() => {
              setShowWhatsNew('manual');
              setLibraryBadgeShownSeq(libraryBadge.seq);
            }}
            onDismiss={() => setLibraryBadgeShownSeq(libraryBadge.seq)}
          />
        </div>
      )}

      {/* #55: a followed session ended on a leader timeout. */}
      {sessionEndNotice && !viewerNotice && !viewerErrorToast && !searchToast && (
        <div className={`${TOAST_DOCK} z-[90]`}>
          <Toast>{sessionEndNotice}</Toast>
        </div>
      )}

      <SpinOverlay
        active={spinOverlay !== null}
        songTitle={spinOverlay?.songTitle ?? null}
        status={spinOverlay?.status ?? 'picking'}
        cached={spinOverlay?.cached ?? null}
        onComplete={handleSpinComplete}
      />

      {showInstrumentPicker && instrument && (
        <InstrumentPickerModal
          currentInstrument={instrument}
          onSelect={handleInstrumentChange}
          onClose={() => setShowInstrumentPicker(false)}
        />
      )}

      {pendingJoinCode && (
        <JoinBandModal
          code={pendingJoinCode}
          autoJoin={pendingJoinAuto}
          onClose={() => setPendingJoinCode(null)}
          onJoined={() => setPendingJoinCode(null)}
        />
      )}

      {showFeedback && <FeedbackModal onClose={() => setShowFeedback(false)} />}

      {/* Device library, Phase 3: once per account, never over a chart. */}
      {showDeviceRenderNotice && (
        <DeviceRenderNotice
          onGotIt={closeDeviceRenderNotice}
          onFeedback={() => {
            closeDeviceRenderNotice();
            setShowFeedback(true);
          }}
        />
      )}

      {showAddChart && (
        <AddChartDialog
          onClose={closeAddChart}
          onAdded={() => {}}
          instrument={instrument}
          takenChartIds={shelfChartIds}
          hostedRows={hostedRows}
          shelf={catalog}
          heldBooks={heldBooks}
          initialFile={addChartFile ?? undefined}
          onPickedMany={(files, opts) => { closeAddChart(); setImportMarkSongs(!!opts?.markSongs); setImportFiles(files); }}
        />
      )}
      {importFiles && (
        <ImportPdfsDialog
          files={importFiles}
          instrument={instrument}
          shelf={catalog}
          hostedRows={hostedRows}
          catalogStatus={catalogStatus}
          takenChartIds={shelfChartIds}
          makeSetlist={makeCollectionSetlist}
          heldBooks={heldBooks}
          onRemoveBook={removeHeldBook}
          onFollowBook={followRemovedBook}
          markSongsOnRead={importMarkSongs}
          onClose={() => { setImportFiles(null); setImportMarkSongs(false); }}
        />
      )}
      {editingDetails && (
        <EditPdfDetailsDialog
          chart={editingDetails}
          onClose={() => setEditingDetails(null)}
          onSaved={({ songID, title, key, details }) => {
            savedPdfDetailsRef.current.set(savedDetailsKey(editingDetails), details);
            applySavedPdfDetails(songID, title, key);
          }}
        />
      )}
      {editingSongs && songViewer.viewer?.kind === 'pdf' && (
        <EditSongsDialog
          chart={editingSongs}
          shelf={catalog}
          hostedRows={hostedRows}
          pdfUrl={songViewer.viewer.pdfUrl}
          takenChartIds={shelfChartIds}
          onClose={() => setEditingSongs(null)}
          onSaved={() => {
            setEditingSongs(null);
            songViewer.close();
            showViewerNotice({ text: manySongsCopy.editor.saved });
          }}
        />
      )}
      {versionsShown && openGroup && instrument && (
        <SongVersionsDialog
          group={openGroup}
          instrument={instrument}
          openSongId={openEntry?.song_id ?? null}
          onOpen={swapToVersion}
          onClose={() => setVersionsOpen(false)}
        />
      )}

      {/* Groove Sync Follower View */}
      {isFollowing && showFollowerView && (
        <ErrorBoundary fallback={<FeatureErrorFallback label="Groove Sync follower" />}>
          <GrooveSyncFollower
            catalog={catalog}
            shelfReady={followerShelfReady({ driveListed, storageStatus: storage.status, driveListError, catalogStatus })}
            renderReady={renderReadyForRoute({ switchKnown: renderSwitchKnown, switchOn: renderSwitch, rendererInstalled })}
            addHistoryEntry={addHistoryEntry}
            renderLilypondChart={songViewer.renderLilypondChart}
            readUploadedPdf={songViewer.readUploadedPdf}
          />
        </ErrorBoundary>
      )}

      {/* Groove Sync Return Banner (browsing while following) */}
      {isFollowing && !showFollowerView && songChangeBanner && !sessionMenuOpen && (
        <GrooveSyncReturnBanner
          banner={songChangeBanner}
          onReturn={returnToFollowerView}
          onDismiss={dismissSongChangeBanner}
        />
      )}

      {/* Groove Sync join badge (#382) — replaces the blocking join modal.
          Single leader: tap follows. Two or more: tap goes Home, where every
          leader is listed. */}
      {joinBadge && (
        <GrooveSyncJoinBadge
          state={joinBadge}
          onFollow={startFollowing}
          onChoose={() => navigate('/')}
          onDismiss={() => setDismissedOffers((d) => withDismissed(d, offeredSessions))}
          dismissLabel={dismissOfferLabel(offeredSessions)}
        />
      )}

      {/* #391: fixed bottom-right feedback launcher — navigation pages only.
          Raised on /songforge routes (finding 3) so it doesn't sit on top of
          SongwriterView's metronome floating control, which shares the same
          fixed bottom-4/right-4 box. */}
      {feedbackVisible && <FeedbackLauncher offsetClass={feedbackLauncherOffsetClass(location.pathname)} />}
    </div>
    </KeptPdfsProvider>
  );
}

export default App;
