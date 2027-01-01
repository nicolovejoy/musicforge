import { choiceClasses } from '@/components/ui/choiceClasses';
import { STICKY_UNDER_NAV_TOP_CLASS } from './topNavLayoutLogic';
import { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { PiTrashFill, PiLinkBold, PiCheckBold, PiDownloadSimpleFill, PiListBold, PiPrinterFill, PiCloudArrowDownFill, PiNotePencilBold, PiNotePencilFill, PiMagnifyingGlassBold, PiXBold, PiUsersBold, PiArrowsLeftRightBold } from 'react-icons/pi';
import {
  DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, arrayMove, useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { DiceIcon } from './DiceIcon';
import { api, getPersonalRenderParams } from '@/services/api';
import { mirroredCoreText, releaseOwnedUrl, renderChart } from '@/services/renderChart';
import { openLilypondChartAction } from '@/hooks/useSongViewer';
import { useSetlist, useSetlists } from '@/contexts/SetlistContext';
import { useAuth } from '@/contexts/AuthContext';
import { useGroups } from '@/contexts/GroupsContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { formatKey, isBarstockSong, normalizeAvailableOptions, type Instrument, type SongSummary } from '@/types/catalog';
import type { PdfMetadata, SetlistNavigation, SongNavOptions } from '@/types/app';
import { getCachedPdf, putCachedPdf, listCachedPdfKeys, sweepPdfCache, requestPersistentStorage } from './pdfCacheStorage';
import type { Setlist, SetlistItem } from '@/types/setlist';
import { resolveItemKey, resolveItemLyricsLanguage, resolveItemTempoBpm, resolveItemTimeSignature, resolveItemPdfConfig, resolveItemOctaveOffset, isBookBound } from '@/types/setlist';
import { resolveCatalogEntry } from '@/utils/catalogResolve';
import { resolveEffectiveItemKey } from '@/utils/bookBoundKey';
import { tempoBadge, type TempoBadgeState } from '@/utils/setlistTempo';
import { orderSetlistItems, type SetlistSortMode } from '@/utils/setlistOrdering';
import { RenditionChips } from './RenditionChips';
import { GigNote } from './GigNote';
import { NOTE_TIER_LABELS, gigNoteTargetKey, hasGigNote, resolveGigNote, canEditGigNote } from '@/services/gigNotesLogic';
import { NoteWarningMark } from './NoteWarningMark';
import { useNoteFailureRepaint } from '@/hooks/useNoteFailureWarning';
import { gigNoteFailureKey } from '@/services/gigNoteFailures';
import { hasNoteFailure } from '@/services/noteFailures';
import { useChartOptionsRegistry } from '@/services/chartOptionsRegistry';
import { downloadBlob, downloadSetlist } from '@/utils/setlistInterchange';
import { buildSetlistBundle, EXPORT_FAILED_MESSAGE, isExportCancelled, NO_PUBLISHER_MESSAGE, setlistHoldsDriveCharts, setlistNeedsBundle, setlistNeedsPublisher, shelfHoldsDriveFile } from '@/utils/bundleExport';
import { EXPORT_CANCEL, EXPORT_CANCEL_LABEL, EXPORT_CANCELLED, EXPORT_CANCELLED_LINGER_MS, EXPORT_DONE_TOAST_MS, SHARE_BUSY, TRANSFER_BUSY, exportProgressLine, exportedMessage } from './setlistShareCopy';
import { useOptionalStorage } from '@/contexts/StorageContext';
import type { ChartStore } from '@/storage/chartStore';
import { usePublisher } from '@/hooks/usePublisher';
import { allowedParamsForSong } from '@/utils/paramGate';
import { personalRenderParamsFrom } from '@/utils/personalRenderParams';
import { buildInitialStatus, buildBatches, computePrefetchWindow, itemFetchSignature, withItemTempo, rowChartVersion, pdfCacheRequestKey, selectCacheableSongIndices, isWindowPrefetchable, offlineCacheLabel, offlineCacheIsSaved, offlineCacheDetail, offlineUnavailableNotice, offlineRetryIndices, summarizeOfflineCache, IDLE_OFFLINE_STATE, type OfflineCacheState, type ExpectedCacheEntry, type ChartProviders } from './setlistPrefetch';
import { reconcileRowKey, routeNotSaved, routeRow, rowKeyLabel, rowSpins, standInOf, type RowKeyEntry, type StandInContext } from './setlistRowLogic';
import { missingRowLine } from '@/utils/missingChartLogic';
import { usePreferredVersion } from '@/hooks/usePreferredVersion';
import { standInRowLine, standInRowOpenKey, type StandIn } from '@/utils/standInLogic';
import { getServiceWorkerStatus, subscribeServiceWorkerStatus } from '@/services/serviceWorkerStatus';
import { createPrefetchCoordinator } from './prefetchCoordinator';
import { useEngravesHere } from './useMirrorCacheability';
import {
  failureKindOf,
  failureStatusOf,
  needsTelemetry,
  pdfLoadBeaconKind,
  pdfLoadFailureMessage,
} from '@/utils/pdfRetryLogic';
import { reportPdfLoadOk, trackPdfLoadFailed } from '@/services/telemetry';
import { aliasPdfLoadTiming } from '@/utils/pdfLoadTiming';
import { downloadPdfBlob } from '@/services/pdfDownload';
import { catalogMatchesOutsideSetlist, filterSetlistEntries, SETLIST_FILTER_MIN_SONGS } from '@/lib/setlistFilterLogic';
import { performSetlistSearchAdd, searchAddFields } from './searchOverlayLogic';
import { rowPointerForEntry } from '@/utils/chartRowPointer';
import { isTextEntryElement } from '@/utils/textEntry';
import { hasCommandModifier } from '@/utils/keyModifiers';
import { copySetlist, shareSetlistWithGroup, transferSetlist } from '@/services/setlistFirestoreService';
import { getUserDisplayNames } from '@/services/userProfileService';
import { firstSharedGroup, setlistViewerOwnership, transferTargets } from './rethink2bLogic';
import { Button } from './ui/Button';
import { Sheet } from './ui/Sheet';
import { ConfirmEmailLine } from './ConfirmEmailLine';
import emailConfirmCopy from '@/content/emailConfirm.json';
import { chooseOfflineFallback, networkDidNotAnswer, offlineFallbackSignatures } from './offlineLayoutFallbackLogic';
import { Toast } from './ui/Toast';
import { TOAST_DOCK } from './ui/toastDock';
import { copiedSetlistName } from '@/utils/setlistNaming';
import { cancelExportRun, exportRunKey, exportRunView, finishExportRun, reportExportProgress, startExportRun, subscribeExportRuns } from './setlistExportRuns';
import { useViewportWidth } from '@/hooks/useViewportWidth';
import { setlistTitleActions, setlistTitleActionsLayout, type SetlistTitleActionId } from './setlistTitleActionsLogic';
import { readerName, sharedByLine } from './sharedByLogic';
import { driveWaitLine } from '@/storage/driveReconnectLogic';
import { useKeptPdfs } from '@/contexts/KeptPdfsContext';
import { useScoreMirror } from '@/contexts/MirrorContext';
import { hasPdfLine, keptSizeBytes, keptSizeShown, pdfRowRef, type PdfRowRef } from '@/utils/offlinePdfLogic';
import { approxSizeLabel } from './settings/offlineChartsLogic';
import type { PdfHead } from '@/storage/scoreMirrorLogic';
import offlineCopy from '@/content/offlinePdfs.json';
import { SetlistActionsMenu, SETLIST_ACTIONS_MENU_ROW } from './SetlistActionsMenu';

// localStorage marker recording that the user ASKED for this setlist offline.
// It gates whether we show cache status at all; the status itself is always
// probed from the Cache API, never inferred from this flag (#252).
const offlineMarkerKey = (setlistId: string) => `musicforge-offline-cached:${setlistId}`;

// #987: a setlist chart is signed with the preference it is drawn under. Each
// fetch attempt reads the render holder (getPersonalRenderParams, the same
// object every render request merges) once at its start and builds the row's
// signature from it. The provider replaces the holder on every change, even
// back to an earlier value, so before any store (Cache API, memory, an object
// URL handed to the viewer) the attempt compares the holder's identity with
// what it read: if it moved, the PDF may have been drawn under either value, so
// the attempt stores nothing and returns PREFERENCE_MOVED and the row is done
// again with a fresh read. That holds whether or not this component is still
// mounted (a Save offline run keeps going after the page unmounts). No await
// may sit between such a check and the store it guards.
const PREFERENCE_MOVED = Symbol('preference moved');

// Retries after the first attempt; past them the row is reported as not stored.
const MAX_PREFERENCE_RETRIES = 2;

async function retryWhilePreferenceMoves<T>(
  attempt: () => Promise<T | typeof PREFERENCE_MOVED>,
  giveUp: () => T,
): Promise<T> {
  for (let tries = 0; tries <= MAX_PREFERENCE_RETRIES; tries++) {
    const result = await attempt();
    if (result !== PREFERENCE_MOVED) return result;
  }
  return giveUp();
}

// Persisted per-user across launches (as the retired iOS app did for its sort-mode pref).
const SORT_STORAGE_KEY = 'musicforge-setlist-sort';

// Tempo badge: the number is the signal; the ember marks a changed tempo and
// ▲/▼ say which way, so the state never reads as color-only. (Was raw
// green-500 / orange-500, about 2:1 on Paper's row; readability sweep,
// 2026-10-29.)
const TEMPO_BADGE_CLASS: Record<TempoBadgeState, string> = {
  default: 'text-ink-muted',
  slower: 'text-accent-ink',
  faster: 'text-accent-ink',
};
const TEMPO_BADGE_ARROW: Record<TempoBadgeState, string> = {
  default: '',
  slower: '▼',
  faster: '▲',
};

interface RowHandle {
  handleProps: Record<string, unknown>;
  isDragging: boolean;
}

// Wraps a setlist row in a dnd-kit sortable. The wrapper carries the drag
// transform; the row's own click/ref/styling are untouched (passed as children)
// so drag-reorder layers on without disturbing tap-to-open or prefetch keying.
function SortableRow({ id, disabled, children }: {
  id: string;
  disabled: boolean;
  children: (handle: RowHandle) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : undefined,
    zIndex: isDragging ? 20 : undefined,
    position: isDragging ? 'relative' : undefined,
  };
  return (
    <div ref={setNodeRef} style={style}>
      {children({ handleProps: { ...attributes, ...listeners }, isDragging })}
    </div>
  );
}

// Grip the user drags. `touch-none` stops a touch-drag from scrolling the page;
// stopPropagation keeps a tap on the grip from opening the song.
function DragHandle({ handleProps }: { handleProps: Record<string, unknown> }) {
  return (
    <span
      {...handleProps}
      onClick={(e) => e.stopPropagation()}
      className="shrink-0 touch-none cursor-grab text-ink-faint hover:text-ink-hover transition-colors"
      aria-label="Drag to reorder"
      title="Drag to reorder"
    >
      <PiListBold />
    </span>
  );
}

interface SetlistViewerProps {
  setlist: Setlist;
  instrument: Instrument;
  catalog: SongSummary[];
  /** Whether this device's Drive list has come back (`useCatalog`). Until it
   *  has, a row's drv: id the catalog does not hold is refused rather than
   *  shown as missing. Absent: settled. */
  driveListed?: boolean;
  /** Whether the reader's library has finished loading for stand-ins
   *  (`followerShelfReady`: the Drive list has settled and the API catalog is
   *  not loading). Until it is, no row stands in (chart import Phase 3, Part B,
   *  Decision 8): a row keeps the state it has with no stand-in, so a stand-in
   *  never shows and then flips to the exact chart when the list lands.
   *  Absent: ready, like `driveListed`, for a mount whose shelf is fixed. */
  standInReady?: boolean;
  /** Google Drive has a grant that needs reconnecting (`StorageContext`).
   *  Names the reason under a held Export; the reconnect stripe lives on
   *  Home, not here. Absent: false. */
  reconnectNeeded?: boolean;
  /** The Drive probe failed and nothing says this account ever had a grant
   *  (`noDriveGrantKnown`, #1096): there is no Drive list to wait for, so the
   *  held-Export line stays off. Absent: false. */
  noDriveGrant?: boolean;
  providers?: ChartProviders;
  onOpenPdfUrl: (url: string, metadata?: PdfMetadata, octaveOffset?: number, params?: Record<string, string | boolean>) => void;
  onOpenBarstock?: (song: SongSummary, concertKey: string, sourceOverride?: import('@/hooks/songViewerReducer').OpenSource, tempoOverrides?: { bpm: number | null; timeSignature: string | null }) => void;
  onSetlistNav: (nav: SetlistNavigation | null, opts?: SongNavOptions) => void;
  /**
   * Renders a Drive-held LilyPond item (bundle redesign Task 10) at the
   * item's overlay through the render route. Rejects with the route's
   * message, which the caller has already shown. Absent: such items refuse.
   */
  onRenderLilypond?: (
    song: SongSummary,
    rendition: { concertKey: string | null; octaveOffset: number; params?: Record<string, string | boolean> },
  ) => Promise<{ pdfUrl: string; metadata: PdfMetadata }>;
  /**
   * Reads an uploaded PDF item out of the person's own Drive (#708). Rejects
   * with a reason the caller has already shown. Absent: such items refuse.
   */
  onOpenUploadedPdf?: (song: SongSummary) => Promise<{ pdfUrl: string; metadata: PdfMetadata }>;
  /**
   * Keeps an uploaded PDF item on the device, marked saved (Save offline).
   * Never rejects. Absent, or with no device store (render on device off):
   * the setlist's PDFs are not kept and Save offline does not count them.
   */
  onSaveUploadedPdf?: (song: SongSummary) => Promise<'saved' | 'quota' | 'failed'>;
  onBack: () => void;
  onSpin?: () => void;
  /**
   * App owns the Spin overlay, while this component owns saved-item identity
   * and arrangement resolution. Register a small pick-and-open controller so
   * a setlist Spin can enter the exact same `loadSong` path as a row tap.
   */
  onRegisterSpinHandler?: (handler: SetlistSpinHandler | null) => void;
  songViewerOpen?: boolean;
  /** Opens the app-level catalog SearchOverlay — the owner's "Add songs"
   *  button (#709) and the empty-filter-state's "Search the whole catalog"
   *  fallback. Absent = both actions are hidden (App.tsx owns the search's
   *  open state; see onSpin for the threading pattern). #940: the argument
   *  is the text the search opens with. The fallback passes the filter's
   *  text; "Add songs" passes nothing and opens it empty. */
  onOpenCatalogSearch?: (query?: string) => void;
}

export interface SetlistSpinSelection {
  songTitle: string;
  /** App supplies its Spin-generation check so Escape can cancel late work. */
  open: (canContinue?: () => boolean) => Promise<void>;
}

/** `allowedTitles` preserves SearchOverlay's existing filtered Spin pool. */
export type SetlistSpinHandler = (allowedTitles?: readonly string[]) => SetlistSpinSelection | null;

/** The one Spin button (#754). `compact` is the sticky filter bar's: icon-only below sm, input-height. */
function SpinButton({ onSpin, compact = false }: { onSpin: () => void; compact?: boolean }) {
  return (
    <button
      onClick={onSpin}
      aria-label="Spin"
      className={`shrink-0 flex items-center gap-2 py-2.5 text-ink-hover hover:text-accent hover:bg-accent-tint transition-colors rounded-none border border-line hover:border-forge-500/30 ${compact ? 'px-3 sm:px-4' : 'px-4'}`}
      title="Spin — pick a random song from this setlist (s)"
    >
      <DiceIcon className="w-5 h-5" />
      <span className={`text-sm ${compact ? 'hidden sm:inline' : ''}`}>Spin</span>
    </button>
  );
}

// Sticky filter-as-you-type bar (task 4): search glyph + input, a clear ✕
// while a query exists, and a tabular-nums match count. Its top is the menu
// bar's bottom edge (STICKY_UNDER_NAV_TOP_CLASS), so once the list scrolls the
// bar pins against the fixed header with no gap for a row to show through. Escape stopPropagates so
// it clears the query without also triggering the page-level Escape→onBack
// handler below.
function SetlistFilterBar({ query, onChange, onClear, matchCount, totalCount, isFiltering, onSpin }: {
  query: string;
  onChange: (q: string) => void;
  onClear: () => void;
  matchCount: number;
  totalCount: number;
  isFiltering: boolean;
  /** Spin lives here, in the one sticky element, so it is reachable from any scroll position (#754). */
  onSpin?: () => void;
}) {
  return (
    <div className={`sticky ${STICKY_UNDER_NAV_TOP_CLASS} z-10 py-3 mb-2 bg-chrome backdrop-blur-lg border-b-2 border-line`}>
      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <PiMagnifyingGlassBold className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-dim pointer-events-none" />
          <input
            type="text"
            inputMode="search"
            value={query}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                onClear();
              }
            }}
            placeholder="Filter this setlist…"
            aria-label="Filter this setlist"
            className="w-full pl-9 pr-9 py-2 text-base bg-surface border-2 border-line rounded-none text-ink-strong placeholder-ink-dim focus:outline-none focus:border-forge-400/50 transition-colors"
          />
          {query && (
            <button
              onClick={onClear}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-dim hover:text-ink-strong transition-colors p-1"
              aria-label="Clear filter"
            >
              <PiXBold />
            </button>
          )}
        </div>
        <span className="shrink-0 text-sm text-ink-dim tabular-nums" data-testid="setlist-filter-count">
          {isFiltering ? (
            <><strong className="text-ink-strong font-semibold">{matchCount}</strong> of {totalCount}</>
          ) : (
            <><strong className="text-ink-strong font-semibold">{totalCount}</strong> songs</>
          )}
        </span>
        {onSpin && <SpinButton onSpin={onSpin} compact />}
      </div>
    </div>
  );
}

/** Identity of a catalog song in the inline results: its id, else its title. */
const catalogSongKey = (song: SongSummary) => song.song_id ?? song.title;

// #884: the filter widens to the catalog without leaving the page. A row under
// the setlist's own matches (or under the empty state) expands up to 20
// catalog songs the setlist does not hold yet; the owner of a setlist that is
// not book-bound adds one in place with Add.
const CATALOG_RESULTS_ID = 'setlist-catalog-results';

function SetlistCatalogResults({ query, expanded, onToggle, songs, canAdd, addingKeys, onAdd }: {
  query: string;
  expanded: boolean;
  onToggle: () => void;
  songs: SongSummary[];
  canAdd: boolean;
  /** Songs whose add is in flight: their Add stays disabled until it settles. */
  addingKeys: ReadonlySet<string>;
  onAdd: (song: SongSummary) => void;
}) {
  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={CATALOG_RESULTS_ID}
        className="w-full flex items-center gap-2 px-4 py-3 text-left text-sm text-accent hover:text-ink-strong hover:bg-accent-tint transition-colors rounded-none border border-line hover:border-line-hover"
      >
        <PiMagnifyingGlassBold className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">Search the catalog for “{query}”</span>
      </button>
      {expanded && (
        <ul id={CATALOG_RESULTS_ID} data-testid="setlist-catalog-results" aria-label="Catalog matches" className="border-x border-b border-line divide-y divide-line">
          {songs.length === 0 ? (
            <li className="px-4 py-3 text-sm text-ink-dim">No other catalog songs match</li>
          ) : songs.map((song) => {
            const key = catalogSongKey(song);
            return (
              <li key={key} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-sm text-ink-strong truncate">{song.title}</div>
                  {song.composer && <div className="text-xs text-ink-dim mt-0.5 truncate">{song.composer}</div>}
                </div>
                {canAdd && (
                  <Button size="sm" onClick={() => onAdd(song)} disabled={addingKeys.has(key)} aria-label={`Add ${song.title}`}>
                    Add
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

interface CachedPdf {
  blobUrl: string;
  metadata: PdfMetadata;
  sig: string;
}

export function SetlistViewer({ setlist, instrument, catalog, driveListed = true, standInReady = true, reconnectNeeded = false, noDriveGrant = false, providers,onOpenPdfUrl, onOpenBarstock, onSetlistNav, onRenderLilypond, onOpenUploadedPdf, onSaveUploadedPdf, onBack, onSpin, onRegisterSpinHandler, songViewerOpen, onOpenCatalogSearch }: SetlistViewerProps) {
  const navigate = useNavigate();
  const [loading, setLoading] = useState<number | null>(null);
  const [prefetchStatus, setPrefetchStatus] = useState<Record<number, 'pending' | 'loading' | 'done' | 'error'>>({});
  const [currentIndex, setCurrentIndex] = useState<number | null>(null);
  const [resolvedInfo, setResolvedInfo] = useState<Record<string, RowKeyEntry>>({});
  const [copied, setCopied] = useState(false);
  const viewportWidth = useViewportWidth();
  const [offlineState, setOfflineState] = useState<OfflineCacheState>(IDLE_OFFLINE_STATE);
  // #359: no service worker means no offline app shell — Save offline says so.
  const serviceWorkerStatus = useSyncExternalStore(subscribeServiceWorkerStatus, getServiceWorkerStatus);
  const offlineNotice = offlineUnavailableNotice(serviceWorkerStatus);
  const [isRemoving, setIsRemoving] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const [editingTempoId, setEditingTempoId] = useState<string | null>(null);
  const [tempoDraft, setTempoDraft] = useState('');
  /**
   * Which row has its band note open (#290). One at a time: the note is a block
   * of prose and several open at once turns the setlist into a document. The
   * editor is a real GigNote, so opening one here autosaves exactly the way the
   * viewer's does.
   */
  const [openNoteItemId, setOpenNoteItemId] = useState<string | null>(null);
  const [showShareSheet, setShowShareSheet] = useState(false);
  const [showTransferSheet, setShowTransferSheet] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [selectedTransferUid, setSelectedTransferUid] = useState<string>('');
  const [groupMembers, setGroupMembers] = useState<import('@/types/group').GroupMember[]>([]);
  const [memberNames, setMemberNames] = useState<Map<string, string>>(new Map());
  const [ownerName, setOwnerName] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // #1014: Export, Share and Transfer show that they are working. The export
  // running on this setlist lives outside the mount (setlistExportRuns): the
  // build goes on when the page is left, so a viewer mounted again must still
  // see it. `exporting` holds from the press until the build has settled
  // (cancelled or not) and disables Export; `exportStatus` is the line under
  // the title row, which outlives a cancelled run by a moment. The refs stop a
  // second Share or Transfer press in the same tick.
  const { user, needsEmailConfirmation } = useAuth();
  // #1097: an unconfirmed account cannot share with a band. Only a literal
  // true refuses, so a `{ user }`-only context shares as before.
  const shareRefused = needsEmailConfirmation === true;
  // Held per account as well as setlist (#1035): another account signed in on
  // this device never sees, or cancels, this one's run.
  const exportKey = exportRunKey(user?.uid, setlist.id);
  const exportRun = useSyncExternalStore(subscribeExportRuns, () => exportRunView(exportKey));
  const exporting = exportRun?.exporting ?? false;
  const exportStatus = exportRun?.status ?? null;
  const [sharing, setSharing] = useState(false);
  const sharingRef = useRef(false);
  const [transferring, setTransferring] = useState(false);
  const transferringRef = useRef(false);
  const tempoEditDone = useRef(false);
  const itemRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const mountedRef = useRef(false);
  const activeSetlistIdRef = useRef(setlist.id);

  const { setlist: setlistWithItems, loading: isLoadingItems } = useSetlist(setlist.id);
  const { addItem, removeItem, reorderItems, updateItem } = useSetlists();
  const { groups, getMembers } = useGroups();
  const { publisher, loading: publisherLoading, error: publisherError } = usePublisher();
  const { profile, chartLayout, hideLyricsPreference } = useUserProfile();
  // Chart import Phase 3, Part B: a row naming a chart this reader does not
  // hold opens their own chart of the song, the version a tap on the song
  // opens. Every routeRow here takes it, so the row, its open, Spin, the
  // prefetch and Save offline agree. Undefined until the library is ready
  // (`standInReady`): no row stands in before then.
  const { pick, uid: readerUid, publisher: readerPublisher } = usePreferredVersion(instrument);
  // On the kept listing a PDF line with no copy on this device cannot open: the row says so, and no open path takes it.
  const { kept, source: listingSource, heads: keptHeads, refresh: refreshKeptPdfs } = useKeptPdfs();
  // Save offline keeps the setlist's uploaded PDFs only with the device store up
  // (render on device) and a way to save one; otherwise they are left out, as before.
  const keepsPdfs = useScoreMirror() !== null && !!onSaveUploadedPdf;
  // The device's kept PDFs read again for a status check, only when the check expects a PDF
  // line (a setlist with none never touches the device store). A failed read counts the
  // setlist's PDFs as missing (an empty list), so the status never claims a copy it cannot
  // back; it never reaches the UI as a rejection.
  const freshKeptHeads = useCallback(async (expected: readonly ExpectedCacheEntry[]): Promise<readonly PdfHead[]> => {
    if (!hasPdfLine(expected)) return [];
    try {
      return await refreshKeptPdfs();
    } catch (err) {
      console.warn('Could not read the PDFs kept on this device; counting its PDFs as missing:', err);
      return [];
    }
  }, [refreshKeptPdfs]);
  // Set by a PDF save that found the device full: the Save offline run starts no further batch.
  const pdfQuotaHit = useRef(false);
  // From a run stopped by a full device until the next run starts.
  const [outOfSpace, setOutOfSpace] = useState(false);
  const standIn = useMemo<StandInContext | undefined>(
    () => (standInReady ? { pick, uid: readerUid, publisher: readerPublisher } : undefined),
    [standInReady, pick, readerUid, readerPublisher],
  );
  // #987: the player's Layout and Hide lyrics preferences are part of every
  // cached chart's signature. A fetch signs from the render holder it is drawn
  // with (see PREFERENCE_MOVED); this context-derived copy is what makes the
  // window prefetch and the offline readiness re-run when the preference
  // changes. The provider fills the holder in a layout effect, before any
  // passive effect here runs, so the re-run reads the new holder.
  const personalParams = useMemo(
    () => personalRenderParamsFrom({ chartLayout, hideLyrics: hideLyricsPreference }),
    [chartLayout, hideLyricsPreference],
  );
  const registry = useChartOptionsRegistry();
  // Drive charts in the setlist travel inside the export (bundle redesign).
  const storage = useOptionalStorage();
  const { isOwner, ownerId } = setlistViewerOwnership(setlist, setlistWithItems, user?.uid);
  const sharedGroupId = firstSharedGroup(setlist);

  useEffect(() => {
    if (isOwner || !ownerId) return;
    let active = true;
    getUserDisplayNames([ownerId]).then((names) => {
      if (active) setOwnerName(names.get(ownerId) ?? null);
    });
    return () => { active = false; };
  }, [isOwner, ownerId]);

  // In-memory cache of PDF blobs
  const pdfCache = useRef<Record<number, CachedPdf>>({});
  // In-flight coordination, tier-aware: a "Save offline" request is never
  // satisfied by an opportunistic fetch already in flight (#252). See
  // prefetchCoordinator.ts for the invariant and why the old Set broke it.
  const prefetchInFlight = useRef(createPrefetchCoordinator());

  const items = useMemo(() => setlistWithItems?.items || [], [setlistWithItems?.items]);
  // Export goes through a bundle (and needs a publisher) only when the setlist plays Drive charts.
  const holdsDriveCharts = useMemo(() => setlistHoldsDriveCharts(items, catalog), [items, catalog]);
  const itemsRef = useRef(items);
  const canWriteItemRef = useRef(isOwner);
  useLayoutEffect(() => {
    canWriteItemRef.current = isOwner;
  }, [isOwner]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // A route transition can reuse this component instance. A Spin selection
  // captured before the 700 ms animation must never invoke the new setlist's
  // loader, even though `loadSongRef` is intentionally kept fresh.
  useLayoutEffect(() => {
    activeSetlistIdRef.current = setlist.id;
    itemsRef.current = items;
  }, [setlist.id, items]);

  // Sort mode (Manual / A-Z), persisted per-user across launches (#113).
  const [sortMode, setSortMode] = useState<SetlistSortMode>(() => {
    try {
      return localStorage.getItem(SORT_STORAGE_KEY) === 'alpha' ? 'alpha' : 'manual';
    } catch {
      return 'manual';
    }
  });
  const setSortModePersisted = useCallback((mode: SetlistSortMode) => {
    setSortMode(mode);
    try { localStorage.setItem(SORT_STORAGE_KEY, mode); } catch { /* private mode / quota */ }
  }, []);

  // Display order carries each row's ORIGINAL index, so prefetch/cache/load
  // state (all keyed by that index) stays valid in either mode. `orderedSongIndices`
  // is the single source of truth for keyboard + prev/next navigation order.
  const orderedEntries = useMemo(
    () => orderSetlistItems(items, catalog, sortMode),
    [items, catalog, sortMode],
  );
  const orderedSongIndices = useMemo(
    () => orderedEntries.filter((e) => !e.item.isSetBreak).map((e) => e.index),
    [orderedEntries],
  );

  // Inline filter-as-you-type (#task-4). Component state only — resets when
  // leaving the setlist, never persisted, never affects prefetch/currentIndex
  // /sort/persistence. filteredEntries === orderedEntries (same reference)
  // when the query is blank, so every downstream consumer below is safe to
  // read from filteredEntries unconditionally.
  const [filterQuery, setFilterQuery] = useState('');
  // #884: the filter's catalog results. Collapsed until the row is tapped, and
  // collapsed again whenever the query empties. `addedFromCatalog` keeps a song
  // out of the results from the moment its add resolves, before the live
  // setlist doc carries the new item, so it cannot be added twice.
  const [catalogExpanded, setCatalogExpanded] = useState(false);
  const [addedFromCatalog, setAddedFromCatalog] = useState<Array<Pick<SetlistItem, 'songTitle' | 'songID'>>>([]);
  // Every song whose add is in flight, not just the latest: with two adds
  // pending, the first must not come back tappable (appendItem does not
  // dedupe). The ref is the synchronous guard; the state drives the buttons.
  const catalogAddingRef = useRef<Set<string>>(new Set());
  const [catalogAddingKeys, setCatalogAddingKeys] = useState<ReadonlySet<string>>(() => new Set());
  const collapseCatalogResults = useCallback(() => {
    setCatalogExpanded(false);
    setAddedFromCatalog([]);
  }, []);
  // /setlist/:id -> /setlist/:id (navigating between two setlists, not
  // unmounting) re-renders this SAME component instance — a query typed on
  // one setlist must not leak into the next one's rows.
  useEffect(() => {
    setFilterQuery('');
    collapseCatalogResults();
    catalogAddingRef.current = new Set();
    setCatalogAddingKeys(new Set());
  }, [setlist.id, collapseCatalogResults]);
  const showFilterBar = orderedSongIndices.length > SETLIST_FILTER_MIN_SONGS;
  // Gated on showFilterBar so the bar-hidden and rows-filtered states can
  // never disagree: a stale query surviving into a short setlist (bar
  // hidden) must not also hide rows with no way to clear it.
  const isFiltering = showFilterBar && filterQuery.trim() !== '';
  const activeFilterQuery = isFiltering ? filterQuery : '';
  const filteredEntries = useMemo(
    () => filterSetlistEntries(orderedEntries, activeFilterQuery),
    [orderedEntries, activeFilterQuery],
  );
  // Visible-only song order for the arrow-key roving highlight (#269): while
  // filtering, Up/Down must walk just the matched rows, not the whole book.
  const visibleSongIndices = useMemo(
    () => filteredEntries.filter((e) => !e.item.isSetBreak).map((e) => e.index),
    [filteredEntries],
  );
  const clearFilter = useCallback(() => {
    setFilterQuery('');
    collapseCatalogResults();
  }, [collapseCatalogResults]);
  const changeFilter = useCallback((query: string) => {
    setFilterQuery(query);
    if (query.trim() === '') collapseCatalogResults();
  }, [collapseCatalogResults]);

  // Drag-to-reorder (#114) — only in Manual mode; reordering an A-Z view would
  // fight the sort. `distance` activation keeps a tap-to-open from starting a drag.
  // Book-bound setlists (#207) never reorder: book order is the order.
  // Book-bound setlists (#207): membership, order, and keys are the book's.
  // No reorder, no add/remove — the next projection would revert them anyway.
  // From the LIVE document, not the `setlist` prop. The prop is a snapshot —
  // route state, or a one-shot getSetlist on a direct link — so a setlist that
  // became book-bound (a projection binding it) would keep offering edit
  // affordances here while `useGigNote` in the viewers, which reads the live
  // doc, correctly withheld them. One source of truth for the same question.
  const bookBound = isBookBound(setlistWithItems ?? setlist);
  // #709: the owner adds songs from the setlist's own page, through the
  // search App owns. A book-bound setlist's songs are the book's.
  const canAddSongs = isOwner && !bookBound && !!onOpenCatalogSearch;
  // #884: Add in the filter's catalog results needs no overlay, only the right.
  const canAddFromCatalog = isOwner && !bookBound;
  const catalogMatches = useMemo(
    () => (isFiltering && catalogExpanded
      ? catalogMatchesOutsideSetlist(catalog, filterQuery, [...items, ...addedFromCatalog])
      : []),
    [isFiltering, catalogExpanded, catalog, filterQuery, items, addedFromCatalog],
  );
  // The same write the app-level search makes inside a setlist (#709):
  // the row pointer only, so the item takes the song's default rendition.
  const addFromCatalog = useCallback(async (song: SongSummary) => {
    const sourceSetlistId = setlist.id;
    const key = catalogSongKey(song);
    const pointer = rowPointerForEntry(song);
    if (catalogAddingRef.current.has(key)) return;
    const inFlight = catalogAddingRef.current;
    inFlight.add(key);
    setCatalogAddingKeys(new Set(inFlight));
    const result = await performSetlistSearchAdd({
      canWrite: canAddFromCatalog,
      setlistId: sourceSetlistId,
      ...searchAddFields(pointer),
      addItem,
    });
    if (!mountedRef.current || activeSetlistIdRef.current !== sourceSetlistId) return;
    inFlight.delete(key);
    setCatalogAddingKeys(new Set(inFlight));
    if (result.status === 'added') {
      setAddedFromCatalog((prev) => [...prev, { songTitle: pointer.songTitle, songID: pointer.songID ?? null }]);
      // The filter matches titles only, so a song found by its composer does
      // not appear among the filtered rows: this is the word that it landed.
      setToast(`Added ${pointer.songTitle}`);
      setTimeout(() => setToast(null), 2500);
    } else {
      setToast(result.message);
      setTimeout(() => setToast(null), 2500);
    }
  }, [setlist.id, canAddFromCatalog, addItem]);
  // N3: repaint the rows when any band note starts or stops holding refused
  // text, so the per-row warning mark below appears in the frame it happens.
  // Subscribed once here rather than per row — the rule of hooks forbids a hook
  // call inside the map, and the predicate itself is a plain function.
  useNoteFailureRepaint();
  // Reordering a filtered subset is incoherent, so drag is disabled while a
  // query is active (book-bound lists never reorder anyway).
  const dragEnabled = isOwner && sortMode === 'manual' && items.length > 1 && !bookBound && !isFiltering;

  /**
   * The key an item actually renders in (#300). Book-bound: the reader's own
   * `preferredKeys` entry when they have one, else the book's edition key.
   * Non-book: the item's key, exactly as before.
   *
   * The ref is built the same way the WRITE side builds it (useSongViewer's
   * SAVE_PREFERRED_KEY resolves the catalog entry for the open song's title),
   * so the entry read here is the entry a key change writes.
   *
   * Depends on the decoded map rather than the whole profile: the provider
   * bails out of re-renders on content-equal snapshots, so this identity moves
   * only when a preference actually changes — which is exactly when the
   * fetch signature below has to move with it.
   *
   * `rowStandIn` is the stand-in the row's route took (chart import Phase 3,
   * Part B): with no key of its own, a score standing in for a PDF row opens
   * in the PDF's key the row stored (standInRowOpenKey). Every site that
   * opens, prefetches, labels or signs a row passes its route's stand-in, so
   * they cannot disagree.
   */
  const preferredKeys = profile?.preferredKeys;
  const effectiveItemKey = useCallback(
    (item: SetlistItem, catalogEntry: SongSummary | undefined, rowStandIn?: StandIn): string | null => standInRowOpenKey(
      resolveEffectiveItemKey({
        bookBound,
        itemKey: resolveItemKey(item),
        preferredKeys,
        ref: { songID: catalogEntry?.song_id ?? item.songID, title: catalogEntry?.title ?? item.songTitle },
      }),
      item,
      rowStandIn,
    ),
    [bookBound, preferredKeys],
  );
  const displayIds = useMemo(() => filteredEntries.map((e) => e.item.id), [filteredEntries]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const handleDragEnd = useCallback((event: DragEndEvent) => {
    if (!isOwner) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    // Manual mode only: display order === items order, so ids map straight to
    // item positions. reorderItems rewrites `position` by array index.
    const ids = items.map((i) => i.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    reorderItems(setlist.id, arrayMove(items, from, to)).catch((err) => console.error('Failed to reorder:', err));
  }, [isOwner, items, reorderItems, setlist.id]);

  // ESC key to go back to setlist list (skip if a song viewer overlay is open). A layout effect, like the viewers'
  // own key listener, so both read the same commit: one Escape never closes the chart and leaves the setlist.
  useLayoutEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (songViewerOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onBack();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onBack, songViewerOpen]);

  // On the render switch (Task 3.2): which Drive-held LilyPond rows the mirror
  // engraves here. Always false off the switch, and the mirror is not read.
  const engravesHere = useEngravesHere(items, catalog, driveListed, standIn);
  // Rows already engraved by a window prefetch, by signature: renderChart
  // keeps the PDF itself, so nothing else is held here.
  const engravedPrefetched = useRef(new Map<number, string>());
  // Object URLs of charts opened offline from an older saved copy (#1012), by
  // row. Kept apart from pdfCache: such a copy is never the row's current chart.
  const lastSavedUrls = useRef<Record<number, string>>({});
  // Read at call time: the Drive read is only the fallback when the mirror
  // lacks the Core, and the context value must not re-key the prefetch.
  const currentStore = storage?.store ?? null;
  const storeRef = useRef(currentStore);
  useLayoutEffect(() => { storeRef.current = currentStore; }, [currentStore]);

  // Engrave one mirrored Drive LilyPond row ahead of its open. The request is
  // the row open's own (openLilypondChartAction with the item's overlay), so
  // the engraved PDF lands in renderChart's cache under the key the tap will
  // ask for; the Core comes from the mirror, Drive only as a fallback. Save
  // offline (pin) also stores it under the setlist's signature, pinned, which
  // is what the offline check counts. No load beacon: a user-held chart never
  // reaches telemetry.
  const prefetchEngraved = useCallback((index: number, item: SetlistItem, entry: SongSummary, opts: { pin: boolean }, standIn?: StandIn): Promise<boolean> => retryWhilePreferenceMoves<boolean>(async () => {
    // The preference this attempt is drawn under (see PREFERENCE_MOVED).
    const drawnWith = getPersonalRenderParams();
    const sig = itemFetchSignature(item, instrument, rowChartVersion(entry, providers, standIn), effectiveItemKey(item, entry, standIn), drawnWith);
    if (!opts.pin && engravedPrefetched.current.get(index) === sig) {
      setPrefetchStatus(prev => (prev[index] === 'done' ? prev : { ...prev, [index]: 'done' }));
      return true;
    }
    setPrefetchStatus(prev => ({ ...prev, [index]: 'loading' }));
    try {
      if (opts.pin && (await getCachedPdf(sig))?.pinned) {
        setPrefetchStatus(prev => ({ ...prev, [index]: 'done' }));
        return true;
      }
      const store = storeRef.current;
      const built = await openLilypondChartAction(
        entry,
        {
          getChartText: (id) => {
            if (!store) throw new Error('Connect your storage to open this chart.');
            return store.getChartText(id);
          },
          renderChart,
          mirroredCore: mirroredCoreText,
          catalog,
        },
        {
          concertKey: effectiveItemKey(item, entry, standIn),
          octaveOffset: resolveItemOctaveOffset(item),
          params: resolveItemPdfConfig(item).params,
          instrument,
          telemetry: { source: 'prefetch' },
        },
        { from: 'catalog', catalogIndex: 0 },
      );
      setResolvedInfo(prev => ({ ...prev, [item.id]: { concertKey: built.metadata.key, from: 'resolved' } }));
      let stored = true;
      let moved = false;
      try {
        if (opts.pin) {
          // A plain read, not downloadPdfBlob: its failure beacon names the chart.
          const response = await fetch(built.pdfUrl);
          if (!response.ok) throw new Error(`Could not read the engraved chart (HTTP ${response.status}).`);
          const blob = await response.blob();
          // No await between this check and the store (#987).
          if (getPersonalRenderParams() !== drawnWith) moved = true;
          else stored = await putCachedPdf(sig, blob, built.metadata, { pinned: true });
        }
      } finally {
        releaseOwnedUrl({ url: built.pdfUrl, ownsObjectUrl: built.ownsObjectUrl });
      }
      // The preference moved while this was drawn: it may have been drawn under
      // either, so record nothing under `sig` and do the row again.
      if (moved || getPersonalRenderParams() !== drawnWith) return PREFERENCE_MOVED;
      engravedPrefetched.current.set(index, sig);
      setPrefetchStatus(prev => ({ ...prev, [index]: 'done' }));
      return stored;
    } catch (err) {
      console.error(`Failed to prefetch ${item.songTitle}:`, err);
      setPrefetchStatus(prev => ({ ...prev, [index]: 'error' }));
      return false;
    }
  }, () => {
    setPrefetchStatus(prev => ({ ...prev, [index]: 'error' }));
    return false;
  }), [instrument, providers, effectiveItemKey, catalog]);

  // Fetch one item's PDF into the cache. The signature check here plus the
  // coordinator's in-flight guard (see prefetchItem below) make this
  // idempotent, so re-runs — Firestore listener re-emitting items, window
  // recompute — never duplicate generate calls. (#160)
  const runPrefetch = useCallback((index: number, opts: { pin: boolean }): Promise<boolean> => retryWhilePreferenceMoves<boolean>(async () => {
    const item = items[index];
    if (!item || item.isSetBreak) return false;
    // The preference this attempt is drawn under (see PREFERENCE_MOVED).
    const drawnWith = getPersonalRenderParams();
    const startedAt = Date.now();

    const route = routeRow(item, catalog, undefined, { driveListed, standIn });

    // Barstock songs render client-side — no prefetch needed
    if (route.route === 'barstock') {
      const concertKey = effectiveItemKey(item, route.entry, route.standIn) || route.entry.default_key;
      setResolvedInfo(prev => ({ ...prev, [item.id]: { concertKey, from: 'resolved' } }));
      setPrefetchStatus(prev => ({ ...prev, [index]: 'done' }));
      return true;
    }

    // A Drive-held LilyPond chart this device engraves here (the render
    // switch is on and the mirror holds its score and Include set, Task 3.2):
    // engraved now through the first-open request, so renderChart caches it
    // under the key the row's open asks for.
    if (route.route === 'render' && engravesHere(route.entry)) {
      return prefetchEngraved(index, item, route.entry, opts, route.standIn);
    }

    // Everything else that is not the generate route has no PDF to fetch: a
    // chart nobody here holds, a Drive file that is not on this shelf, an
    // uploaded PDF, a Drive-held LilyPond chart not engraved here (rendered
    // on demand by the server). The background
    // window-prefetch runs unprompted on every setlist open, so this must
    // never reach api.generatePDF for a chart the server has never heard of
    // (#475 review).
    // An uploaded PDF is kept on the device only by Save offline (`pin`), never by
    // the window prefetch: its copy goes to the device's PDF store, not this cache.
    // A device found full stops the run (pdfQuotaHit); the row stays a miss.
    if (route.route === 'pdf' && opts.pin && keepsPdfs && onSaveUploadedPdf) {
      // A row naming no Drive file has nothing to save: it stays a miss.
      if (!pdfRowRef(route.entry)) {
        setPrefetchStatus(prev => ({ ...prev, [index]: 'error' }));
        return false;
      }
      setPrefetchStatus(prev => ({ ...prev, [index]: 'loading' }));
      let outcome: 'saved' | 'quota' | 'failed';
      try {
        outcome = await onSaveUploadedPdf(route.entry);
      } catch (err) {
        console.error(`Failed to save ${item.songTitle} offline:`, err);
        outcome = 'failed';
      }
      if (outcome === 'saved') {
        setPrefetchStatus(prev => ({ ...prev, [index]: 'done' }));
        return true;
      }
      if (outcome === 'quota') pdfQuotaHit.current = true;
      setPrefetchStatus(prev => ({ ...prev, [index]: 'error' }));
      return false;
    }
    if (route.route !== 'generate') {
      setPrefetchStatus(prev => ({ ...prev, [index]: 'error' }));
      return false;
    }
    // An unresolved row (no catalog entry yet) stays pending: the effect reruns
    // when the catalog changes, and the title path is for Save offline only (#876).
    if (!isWindowPrefetchable(route, opts)) return false;
    const catalogEntry = route.entry;

    const sig = itemFetchSignature(item, instrument, rowChartVersion(catalogEntry, providers, route.standIn), effectiveItemKey(item, catalogEntry, route.standIn), drawnWith);
    const cached = pdfCache.current[index];
    // In pin mode the in-memory hit proves nothing about the Cache API — the
    // window prefetch may have populated memory while the persistent write
    // failed — so fall through and check storage. (#252)
    if (cached?.sig === sig && !opts.pin) {
      setPrefetchStatus(prev => (prev[index] === 'done' ? prev : { ...prev, [index]: 'done' }));
      return true;
    }
    setPrefetchStatus(prev => ({ ...prev, [index]: 'loading' }));

    try {
      // Persistent cache (survives setlist reopen) before any network. (#160)
      const stored = await getCachedPdf(sig);
      if (stored) {
        if (cached?.sig !== sig) {
          if (cached) URL.revokeObjectURL(cached.blobUrl);
          pdfCache.current[index] = {
            blobUrl: URL.createObjectURL(stored.blob),
            sig,
            metadata: stored.metadata,
          };
        }
        setResolvedInfo(prev => ({ ...prev, [item.id]: { concertKey: stored.metadata.key, from: 'resolved' } }));
        setPrefetchStatus(prev => ({ ...prev, [index]: 'done' }));
        // Already downloaded but only opportunistically cached: re-store it
        // pinned so the 24h TTL can't delete it before camp.
        if (opts.pin && !stored.pinned) {
          return await putCachedPdf(sig, stored.blob, stored.metadata, { pinned: true });
        }
        return true;
      }
      // Resolved catalog title survives a rename (#88); fall back to
      // the stored title for unmatched rows.
      const songTitle = catalogEntry?.title ?? item.songTitle;
      // Use params.whatKey or concertKey if available, otherwise fetch default
      let concertKey = effectiveItemKey(item, catalogEntry, route.standIn);
      if (!concertKey) {
        const cachedInfo = await api.getCachedKeys(songTitle, instrument.transposition, instrument.clef);
        concertKey = cachedInfo.default_key;
      }

      // Store resolved info for display
      setResolvedInfo(prev => ({ ...prev, [item.id]: { concertKey, from: 'resolved' } }));

      const pdfConfig = resolveItemPdfConfig(item);
      const result = await renderChart({
        title: songTitle,
        entry: catalogEntry,
        concertKey,
        instrument,
        octaveOffset: resolveItemOctaveOffset(item),
        params: pdfConfig.params,
        availableParams: allowedParamsForSong(catalogEntry),
        telemetry: { source: 'prefetch' },
      });

      // Prefetch as blob for faster display. A non-ok response here is an
      // expired/denied presigned URL — never cache its body.
      let blob: Blob;
      try {
        blob = await downloadPdfBlob(result.url, { title: songTitle, source: 'prefetch', startedAt });
      } finally {
        releaseOwnedUrl(result);
      }
      // The preference moved while this was drawn (#987): it may have been drawn
      // under either. Store nothing under `sig` (memory or Cache API) and do the
      // row again with a fresh read. No await between this check and the stores
      // below.
      if (getPersonalRenderParams() !== drawnWith) return PREFERENCE_MOVED;
      // A prefetch completes here — nobody renders it now, and aliasing it
      // to the blob URL would time the eventual tap against however long the
      // chart sat unopened. No render stage. onlySource: a tap racing this
      // prefetch can get the very same presigned URL; leave its record alone.
      reportPdfLoadOk(result.url, { rendered: false, onlySource: 'prefetch' });
      const blobUrl = URL.createObjectURL(blob);

      if (cached) URL.revokeObjectURL(cached.blobUrl);
      pdfCache.current[index] = {
        blobUrl,
        sig,
        metadata: {
          songTitle,
          songID: catalogEntry?.song_id ?? null,
          key: concertKey,
          defaultKey: catalogEntry?.default_key ?? concertKey,
          clef: instrument.clef,
          cached: result.cached,
          generationTimeMs: result.generation_time_ms,
          crop: result.crop,
          songRange: catalogEntry?.low_note_midi && catalogEntry?.high_note_midi
            ? { low: catalogEntry.low_note_midi, high: catalogEntry.high_note_midi }
            : null,
          availableParams: catalogEntry?.available_params || [],
          availableOptions: normalizeAvailableOptions(catalogEntry?.available_options),
          presets: catalogEntry?.presets,
          hasLyrics: catalogEntry?.has_lyrics ?? true,
          format: catalogEntry?.format,
          // Leak 7: the item's tempo override, same as the tap path.
          tempoBpm: resolveItemTempoBpm(item) ?? catalogEntry?.tempo_bpm ?? null,
          tempoStyle: catalogEntry?.tempo_style ?? null,
          tempoSource: catalogEntry?.tempo_source ?? null,
          timeSignature: resolveItemTimeSignature(item) ?? catalogEntry?.time_signature ?? null,
          initialEnabledToggles: pdfConfig.initialEnabledToggles,
          initialChoiceValues: pdfConfig.initialChoiceValues,
          initialExplicitOff: pdfConfig.initialExplicitOff,
        },
      };
      setPrefetchStatus(prev => ({ ...prev, [index]: 'done' }));
      // Pin mode awaits the write and reports whether it landed, so "Saved
      // offline (125)" means 125 blobs are in the Cache API — not 125
      // successful downloads with a silently quota-failed store. The
      // opportunistic path stays fire-and-forget.
      if (opts.pin) {
        return await putCachedPdf(sig, blob, pdfCache.current[index].metadata, { pinned: true });
      }
      void putCachedPdf(sig, blob, pdfCache.current[index].metadata);
      return true;
    } catch (err) {
      console.error(`Failed to prefetch ${item.songTitle}:`, err);
      // api.generatePDF and the download check already reported themselves;
      // this covers everything else on the path (e.g. getCachedKeys).
      if (needsTelemetry(err)) {
        const status = failureStatusOf(err);
        trackPdfLoadFailed({
          title: item.songTitle,
          stage: 'generate',
          kind: pdfLoadBeaconKind(status, failureKindOf(err)),
          status,
          ms: Date.now() - startedAt,
          source: 'prefetch',
        });
      }
      setPrefetchStatus(prev => ({ ...prev, [index]: 'error' }));
      return false;
    }
  }, () => {
    setPrefetchStatus(prev => ({ ...prev, [index]: 'error' }));
    return false;
  }), [items, instrument, catalog, providers, effectiveItemKey, driveListed, standIn, engravesHere, prefetchEngraved, keepsPdfs, onSaveUploadedPdf]);

  // Public entry point: everything goes through the coordinator so the pinned
  // tier can never be satisfied by an in-flight opportunistic fetch (#252).
  const prefetchItem = useCallback(
    (index: number, opts: { pin?: boolean } = {}): Promise<boolean> =>
      prefetchInFlight.current.join(index, !!opts.pin, runPrefetch),
    [runPrefetch],
  );

  // Status + key labels for the whole list — no network. Keys come from the
  // item itself; items without a stored key get one when their window fetch
  // resolves it. On a book-bound setlist the label follows the reader's own
  // key override (#300), so it re-labels the moment that preference changes
  // rather than waiting for a refetch.
  // Label state is held per item id, so a reorder or removal moves a label with
  // its song and a fetch that lands late labels the item it was started for. A
  // row with no key of its own is labelled from its catalog row's default_key
  // (rowKeyLabel); reconcileRowKey never lets that guess replace a key a fetch
  // or an engrave resolved, and drops an item's own key from the label once the
  // item no longer has one.
  useEffect(() => {
    if (items.length === 0) return;
    setPrefetchStatus(prev => ({ ...buildInitialStatus(items), ...prev }));
    setResolvedInfo(prev => {
      const next = { ...prev };
      items.forEach((item) => {
        if (item.isSetBreak) return;
        const route = routeRow(item, catalog, undefined, { driveListed, standIn });
        const concertKey = effectiveItemKey(item, resolveCatalogEntry(catalog, item), standInOf(route));
        const guess = concertKey ? null : rowKeyLabel(null, route);
        const entry = reconcileRowKey(next[item.id], concertKey, guess);
        if (entry === null) delete next[item.id];
        else next[item.id] = entry;
      });
      return next;
    });
  }, [items, catalog, effectiveItemKey, driveListed, standIn]);

  // Prefetch a window of charts around the current song instead of the whole
  // setlist (#160) — expands as the user navigates via currentIndex. Re-runs
  // when the Layout or Hide lyrics preference changes (#987): each row then
  // signs with the new holder, misses its old copy and is fetched again.
  useEffect(() => {
    if (items.length === 0) return;
    let cancelled = false;

    (async () => {
      const windowIndices = computePrefetchWindow(items, currentIndex);
      for (const batch of buildBatches(windowIndices, 4)) {
        if (cancelled) return;
        await Promise.all(batch.map(i => prefetchItem(i)));
      }
    })();

    return () => { cancelled = true; };
  }, [items, currentIndex, prefetchItem, personalParams]);

  // Revoke cached blob URLs on unmount only — loadSong serves these URLs, so
  // revoking on every dependency change would hand out dead blobs.
  useEffect(() => {
    const cache = pdfCache.current;
    const lastSaved = lastSavedUrls.current;
    return () => {
      Object.values(cache).forEach(cached => {
        URL.revokeObjectURL(cached.blobUrl);
      });
      Object.values(lastSaved).forEach(url => URL.revokeObjectURL(url));
    };
  }, []);

  // loadSong and the nav payload's prev/next closures reference each other;
  // the ref breaks the cycle. Kept current by the layout effect below loadSong.
  const loadSongRef = useRef<(index: number, canContinue?: () => boolean, opts?: SongNavOptions) => Promise<void>>(async () => {});

  /**
   * The `SetlistNavigation` payload for one item — shared by loadSong (which
   * emits it synchronously at tap time) and the keep-fresh effect below.
   *
   * loadSong MUST emit this itself, before any open callback, and not rely on
   * the effect alone: the effect is keyed on `currentIndex`, and re-tapping
   * the row that is ALREADY current (close the viewer with Esc, tap the same
   * song again) is a React state bailout — no render, no effect. Meanwhile
   * the viewer's CLOSE reset `setlistInfo` to null in useSongViewer, so
   * without a fresh emission the reopened viewer had no setlist identity:
   * no band gig note (#290), no "Song N of M", and a key change persisted to
   * no setlist item. Emitting before the open also means a synchronous
   * cache-hit open carries the TAPPED item's identity rather than the
   * previous song's (useSongViewer reads its setlistInfo ref at call time).
   */
  const buildSetlistNav = useCallback((index: number): SetlistNavigation => {
    // prev/next follows DISPLAY order so it matches the visible list (#113).
    const currentSongPosition = orderedSongIndices.indexOf(index);
    return {
      setlistId: setlist.id,
      itemId: items[index].id,
      currentIndex: currentSongPosition >= 0 ? currentSongPosition : 0,
      totalSongs: orderedSongIndices.length,
      // #300: tells the viewer to route a key change to the reader's own
      // preference instead of the shared book item.
      bookBound,
      setlistName: setlist.name,
      ownerName: isOwner ? null : (ownerName ?? undefined),
      canWriteItem: isOwner,
      // `opts` carries the ticket of a song change by key, pedal or swipe; loadSong hands it back when it commits.
      onPrevSong: (opts) => {
        if (currentSongPosition > 0) {
          loadSongRef.current(orderedSongIndices[currentSongPosition - 1], undefined, opts);
        }
      },
      onNextSong: (opts) => {
        if (currentSongPosition < orderedSongIndices.length - 1) {
          loadSongRef.current(orderedSongIndices[currentSongPosition + 1], undefined, opts);
        }
      },
    };
  }, [items, orderedSongIndices, setlist.id, setlist.name, bookBound, isOwner, ownerName]);

  const loadSong = useCallback(async (index: number, canContinue: () => boolean = () => true, opts?: SongNavOptions) => {
    if (!canContinue() || index < 0 || index >= items.length) return;

    const item = items[index];
    if (item.isSetBreak) return; // Can't load a set break
    const route = routeRow(item, catalog, { barstock: !!onOpenBarstock, render: !!onRenderLilypond, pdf: !!onOpenUploadedPdf }, { driveListed, standIn });
    // A chart this user does not hold, with no chart of the song of theirs to
    // stand in (chart import Phase 3, Part B): nothing to open, and never a
    // render by title. The row says where to get it; next/prev and keyboard
    // opens stop here too.
    if (route.route === 'missing') return;
    // Likewise a Drive file this person does not have (the owner's, on a
    // shared setlist), or one whose list has not come back yet: the row says
    // "Not in your library" or nothing; a tap is a no-op either way.
    if (route.route === 'refuse' && (route.reason === 'not-held' || route.reason === 'unlisted')) return;
    // A PDF line with no copy on this device (the kept listing): the row says so, and a tap, next/prev and the keyboard stop here.
    if (routeNotSaved(route, kept, listingSource)) return;
    // The item's own chart options and lyrics language. A setlist open always
    // declares them (`{}` when the item has none) so the viewer's rendition is
    // the item's, never stale hydration or defaults (#964). The render route
    // keeps undefined as undefined.
    const itemPdfParams = resolveItemPdfConfig(item).params;
    const itemParams = itemPdfParams ?? {};
    // Nav (and the current-row highlight) is committed immediately before the
    // open callback, never at entry: a Spin cancelled mid-load must not leave
    // the viewer's setlist item pointing at a row that never opened, or a
    // later Chart Options edit would persist to that row. useSongViewer reads
    // the nav ref synchronously inside openPdfUrl/openBarstock, so the
    // nav-before-open ordering still holds.
    const commitSelection = () => {
      setCurrentIndex(index);
      // A load can finish after ownership changes. Preserve the loaded item's
      // identity, but never restore the permission captured before the await.
      onSetlistNav({ ...buildSetlistNav(index), canWriteItem: canWriteItemRef.current }, opts);
    };

    // Barstock songs render client-side — open directly
    if (route.route === 'barstock' && onOpenBarstock) {
      const catalogEntry = route.entry;
      const concertKey = effectiveItemKey(item, catalogEntry, route.standIn) || catalogEntry.default_key;
      const tempoOverrides = {
        bpm: resolveItemTempoBpm(item) ?? catalogEntry.tempo_bpm ?? null,
        timeSignature: resolveItemTimeSignature(item) ?? catalogEntry.time_signature ?? null,
      };
      if (canContinue()) {
        commitSelection();
        onOpenBarstock(catalogEntry, concertKey, undefined, tempoOverrides);
      }
      return;
    }

    // Drive-held LilyPond item (bundle redesign Task 10): render the Core at
    // the item's overlay. The key is the item's own (or the reader's
    // preference on a book) and never the summary's default_key, which is a
    // placeholder — null lets the Core's own key stand. The blob is the
    // viewer's (metadata.driveLilypond) and never enters pdfCache.
    if (route.route === 'render' && onRenderLilypond) {
      const catalogEntry = route.entry;
      setLoading(index);
      try {
        const built = await onRenderLilypond(catalogEntry, {
          concertKey: effectiveItemKey(item, catalogEntry, route.standIn),
          octaveOffset: resolveItemOctaveOffset(item),
          params: itemPdfParams,
        });
        if (!canContinue()) {
          URL.revokeObjectURL(built.pdfUrl);
          return;
        }
        setResolvedInfo(prev => ({ ...prev, [item.id]: { concertKey: built.metadata.key, from: 'resolved' } }));
        commitSelection();
        onOpenPdfUrl(built.pdfUrl, withItemTempo(built.metadata, item, catalogEntry), resolveItemOctaveOffset(item), itemParams);
      } catch (err) {
        // Already shown to the user by the render path (the route's message).
        console.error(`Failed to open "${item.songTitle}":`, err);
      } finally {
        if (mountedRef.current) setLoading(null);
      }
      return;
    }

    // Uploaded PDF item (#708): the blob from the person's own Drive. It has
    // no key, so the row gets none (its metadata's key is a placeholder).
    // The blob is the viewer's (metadata.uploaded) and never enters pdfCache.
    if (route.route === 'pdf' && onOpenUploadedPdf) {
      const catalogEntry = route.entry;
      setLoading(index);
      try {
        const built = await onOpenUploadedPdf(catalogEntry);
        if (!canContinue()) {
          URL.revokeObjectURL(built.pdfUrl);
          return;
        }
        commitSelection();
        onOpenPdfUrl(built.pdfUrl, withItemTempo(built.metadata, item, catalogEntry), resolveItemOctaveOffset(item), itemParams);
      } catch (err) {
        // Already shown to the user by the open path (storage not connected, or the read failed).
        console.error(`Failed to open "${item.songTitle}":`, err);
      } finally {
        if (mountedRef.current) setLoading(null);
      }
      return;
    }

    // Everything left that is not the generate route cannot open here: a
    // holding with no opener (a BarStock, LilyPond or PDF file in Drive), or
    // a title that matches a Drive chart whose text has not loaded. Fail the
    // way a missing chart would rather than call
    // api.getCachedKeys/generatePDF with a title the backend has never heard
    // of (#475 review).
    if (route.route !== 'generate') {
      console.error(`Cannot load "${item.songTitle}": it is a Drive-held chart that does not open from a setlist on this device`);
      alert(pdfLoadFailureMessage(item.songTitle, 'missing'));
      return;
    }
    const catalogEntry = route.entry;
    // The row's chart version as every signature site signs it (a stand-in adds its song id).
    const chartVersion = rowChartVersion(catalogEntry, providers, route.standIn);
    const startedAt = Date.now();
    let loadingShown = false;

    // #1012: the chart could not be opened under the current Layout and Hide
    // lyrics preference and the device is offline. Open the copy saved under
    // another preference for the same item, key, octave and instrument, marked
    // (metadata.shownAsLastSaved). True when the row is settled: the copy
    // opened, or the selection was cancelled meanwhile. The copy is never kept
    // in pdfCache or stored under the current signature, so the row still
    // reads as not saved and is fetched under the current preference once
    // there is a network.
    const openLastSaved = async (): Promise<boolean> => {
      const sign = (personal: Record<string, string | boolean>) =>
        itemFetchSignature(item, instrument, chartVersion, effectiveItemKey(item, catalogEntry, route.standIn), personal);
      const candidates = offlineFallbackSignatures(sign, getPersonalRenderParams());
      if (candidates.length === 0) return false;
      const found = (await Promise.all(candidates.map(async ({ signature }) => ({ signature, stored: await getCachedPdf(signature) }))))
        .flatMap(({ signature, stored }) => (stored ? [{ signature, stored }] : []));
      const chosen = chooseOfflineFallback(candidates, found.map(({ signature, stored }) => (
        { signature, pinned: stored.pinned, storedAt: stored.storedAt }
      )));
      const copy = found.find(({ signature }) => signature === chosen?.signature)?.stored;
      if (!chosen || !copy) return false;
      if (!canContinue()) return true;
      const blobUrl = URL.createObjectURL(copy.blob);
      const previous = lastSavedUrls.current[index];
      if (previous) URL.revokeObjectURL(previous);
      lastSavedUrls.current[index] = blobUrl;
      setResolvedInfo(prev => ({ ...prev, [index]: { concertKey: copy.metadata.key } }));
      commitSelection();
      // One key per request (#1030): a copy under another key was requested another way.
      onOpenPdfUrl(blobUrl, { ...withItemTempo(copy.metadata, item, catalogEntry), shownAsLastSaved: true }, resolveItemOctaveOffset(item), itemParams);
      return true;
    };

    // One attempt at the row. PREFERENCE_MOVED when the preference changed while
    // it was drawn (#987): nothing is kept or opened, and the row is done again
    // with a fresh read of the holder, on the same item.
    const attempt = async (): Promise<void | typeof PREFERENCE_MOVED> => {
      // Check PDF cache first, under the preference this attempt is drawn under.
      const drawnWith = getPersonalRenderParams();
      const sig = itemFetchSignature(item, instrument, chartVersion, effectiveItemKey(item, catalogEntry, route.standIn), drawnWith);
      const cached = pdfCache.current[index];
      if (cached?.sig === sig) {
        if (canContinue()) {
          commitSelection();
          onOpenPdfUrl(cached.blobUrl, withItemTempo(cached.metadata, item, catalogEntry), resolveItemOctaveOffset(item), itemParams);
        }
        return;
      }

      setLoading(index);
      loadingShown = true;

      // Persistent cache before any network — same contract as the memory
      // hit above. (#160)
      const stored = await getCachedPdf(sig);
      if (!canContinue()) return;
      if (stored) {
        const blobUrl = URL.createObjectURL(stored.blob);
        if (cached) URL.revokeObjectURL(cached.blobUrl);
        pdfCache.current[index] = { blobUrl, sig, metadata: stored.metadata };
        setResolvedInfo(prev => ({ ...prev, [item.id]: { concertKey: stored.metadata.key, from: 'resolved' } }));
        setPrefetchStatus(prev => ({ ...prev, [index]: 'done' }));
        commitSelection();
        onOpenPdfUrl(blobUrl, withItemTempo(stored.metadata, item, catalogEntry), resolveItemOctaveOffset(item), itemParams);
        return;
      }

      // Render against the resolved catalog title so a renamed song still
      // loads (songID resolved the entry above); fall back to the stored
      // title for unmatched rows. (#88)
      const songTitle = catalogEntry?.title ?? item.songTitle;
      // Use params.whatKey or concertKey if available, otherwise fetch default
      let concertKey = effectiveItemKey(item, catalogEntry, route.standIn);
      if (!concertKey) {
        const cachedInfo = await api.getCachedKeys(songTitle, instrument.transposition, instrument.clef);
        if (!canContinue()) return;
        concertKey = cachedInfo.default_key;
      }

      setResolvedInfo(prev => ({ ...prev, [item.id]: { concertKey, from: 'resolved' } }));

      const pdfConfig = resolveItemPdfConfig(item);
      const result = await renderChart({
        title: songTitle,
        entry: catalogEntry,
        concertKey,
        instrument,
        octaveOffset: resolveItemOctaveOffset(item),
        params: pdfConfig.params,
        availableParams: allowedParamsForSong(catalogEntry),
      });
      if (!canContinue()) {
        releaseOwnedUrl(result);
        return;
      }

      const metadata: PdfMetadata = {
        songTitle,
        songID: catalogEntry?.song_id ?? null,
        key: concertKey,
        defaultKey: catalogEntry?.default_key ?? concertKey,
        clef: instrument.clef,
        cached: result.cached,
        generationTimeMs: result.generation_time_ms,
        crop: result.crop,
        songRange: catalogEntry?.low_note_midi && catalogEntry?.high_note_midi
          ? { low: catalogEntry.low_note_midi, high: catalogEntry.high_note_midi }
          : null,
        availableParams: catalogEntry?.available_params || [],
        availableOptions: normalizeAvailableOptions(catalogEntry?.available_options),
        presets: catalogEntry?.presets,
        hasLyrics: catalogEntry?.has_lyrics ?? true,
        format: catalogEntry?.format,
        tempoBpm: resolveItemTempoBpm(item) ?? catalogEntry?.tempo_bpm ?? null,
        tempoStyle: catalogEntry?.tempo_style ?? null,
        tempoSource: catalogEntry?.tempo_source ?? null,
        timeSignature: resolveItemTimeSignature(item) ?? catalogEntry?.time_signature ?? null,
        initialEnabledToggles: pdfConfig.initialEnabledToggles,
        initialChoiceValues: pdfConfig.initialChoiceValues,
        initialExplicitOff: pdfConfig.initialExplicitOff,
      };

      // Convert to blob for caching. The status guard matters here: a 403 from
      // an expired presigned URL would otherwise be cached as if it were the
      // chart, and served from cache from then on.
      let blob: Blob;
      try {
        blob = await downloadPdfBlob(result.url, { title: songTitle, source: 'tap', startedAt });
      } finally {
        releaseOwnedUrl(result);
      }
      if (!canContinue()) return;
      // The preference moved while this was drawn (#987): it may have been drawn
      // under either, so keep and open nothing under `sig`; the row is done
      // again. No await between this check and the stores and the open below.
      if (getPersonalRenderParams() !== drawnWith) return PREFERENCE_MOVED;
      const blobUrl = URL.createObjectURL(blob);
      // PDFViewer renders the blob URL and reports the open from its
      // onLoadSuccess, so the timing entry follows the URL it will see.
      aliasPdfLoadTiming(result.url, blobUrl);

      if (cached) URL.revokeObjectURL(cached.blobUrl);
      pdfCache.current[index] = { blobUrl, metadata, sig };
      void putCachedPdf(sig, blob, metadata);
      setPrefetchStatus(prev => ({ ...prev, [index]: 'done' }));

      commitSelection();
      onOpenPdfUrl(blobUrl, metadata, resolveItemOctaveOffset(item), itemParams);
    };

    try {
      await retryWhilePreferenceMoves<void>(attempt, () => {
        console.warn(`"${item.songTitle}" was not opened: the chart preference kept changing while it was drawn.`);
      });
    } catch (err) {
      if (!canContinue()) return;
      // Only when nothing answered (#1012): offline, or online with a request
      // that got no answer. Any other failure stands as it was.
      if (networkDidNotAnswer(err) && await openLastSaved().catch(() => false)) return;
      if (!canContinue()) return;
      console.error('Failed to load:', err);
      if (needsTelemetry(err)) {
        const status = failureStatusOf(err);
        trackPdfLoadFailed({
          title: item.songTitle,
          stage: 'generate',
          kind: pdfLoadBeaconKind(status, failureKindOf(err)),
          status,
          ms: Date.now() - startedAt,
          source: 'tap',
        });
      }
      // A 500 or a timeout is not a catalog problem, and telling a player
      // mid-set to go look in the catalog sends them the wrong way.
      alert(pdfLoadFailureMessage(item.songTitle, failureKindOf(err)));
    } finally {
      // Escape should clear the row's loading indicator even though it has
      // invalidated this selection; unmount still must not set state. A memory
      // hit never set the mark, so it does not clear another row's.
      if (loadingShown && mountedRef.current) setLoading(null);
    }
  }, [items, instrument, catalog, providers, onOpenPdfUrl, onOpenBarstock, onSetlistNav, buildSetlistNav, effectiveItemKey, onRenderLilypond, onOpenUploadedPdf, driveListed, standIn, kept, listingSource]);

  // Keep the prev/next closures inside buildSetlistNav pointing at the latest
  // loadSong (which follows items/instrument/catalog identity).
  useEffect(() => { loadSongRef.current = loadSong; }, [loadSong]);

  // The controller deliberately selects an item index, not a catalog song:
  // duplicate rows can have different keys and all rendition fields must
  // remain attached. `loadSong` emits nav before opening, just like a tap.
  const pickForSpin = useCallback((allowedTitles?: readonly string[]): SetlistSpinSelection | null => {
    const allowed = allowedTitles ? new Set(allowedTitles) : null;
    const eligible = orderedSongIndices.filter((index) => {
      const item = items[index];
      if (!item) return false;
      // The same routing a row tap uses, so Spin never offers a row that
      // would not open: Drive-held BarStock, LilyPond and PDF rows are in, a
      // chart that is not on this shelf is out.
      const route = routeRow(item, catalog, { barstock: !!onOpenBarstock, render: !!onRenderLilypond, pdf: !!onOpenUploadedPdf }, { driveListed, standIn });
      if (!rowSpins(route) || route.route === 'missing' || route.route === 'refuse' || !route.entry) return false;
      // A PDF line with no copy on this device cannot open: Spin never offers it.
      if (routeNotSaved(route, kept, listingSource)) return false;
      return !allowed || allowed.has(route.entry.title);
    });
    if (eligible.length === 0) return null;
    const index = eligible[Math.floor(Math.random() * eligible.length)];
    const item = items[index];
    const itemId = item.id;
    const sourceSetlistId = setlist.id;
    return {
      songTitle: item.songTitle,
      open: async (appCanContinue = () => true) => {
        // App can still hold the selection during Spin's 700 ms animation;
        // never let an unmounted/replaced setlist open a late chart. The same
        // guard is threaded through every await in loadSong for Escape.
        const canContinue = () => mountedRef.current
          && activeSetlistIdRef.current === sourceSetlistId
          && appCanContinue();
        if (!canContinue()) return;
        // Keep identity rather than a stale numeric index if the live setlist
        // reordered while the overlay was on screen.
        const currentIndex = itemsRef.current.findIndex((current) => current.id === itemId);
        if (currentIndex >= 0) await loadSongRef.current(currentIndex, canContinue);
      },
    };
  }, [orderedSongIndices, items, catalog, setlist.id, onOpenBarstock, onRenderLilypond, onOpenUploadedPdf, driveListed, standIn, kept, listingSource]);

  useEffect(() => {
    if (!onRegisterSpinHandler) return;
    onRegisterSpinHandler(pickForSpin);
    return () => onRegisterSpinHandler(null);
  }, [onRegisterSpinHandler, pickForSpin]);

  // Keyboard navigation: arrows to move focus, Enter to open song. Walks
  // `visibleSongIndices` (not the full book) so while a filter query is
  // active, Up/Down only step through the matched rows (#269 + task-4);
  // that array equals `orderedSongIndices` whenever the query is blank.
  useLayoutEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (songViewerOpen || visibleSongIndices.length === 0 || loading !== null) return;
      // #981: Cmd/Ctrl/Alt + arrow or Enter is the browser's (scroll, back).
      if (hasCommandModifier(e)) return;
      // The filter input (and the inline tempo editor) must keep native
      // arrow-key/Enter behavior — don't hijack them into row navigation
      // while the user is typing (#269's textEntry guard).
      if (isTextEntryElement(document.activeElement)) return;

      // Step focus through songs in DISPLAY order so arrows follow the A-Z view,
      // not insertion order. focusedIndex is an original item index.
      const stepFocus = (from: number | null, direction: 1 | -1): number | null => {
        if (from === null) {
          return direction === 1 ? visibleSongIndices[0] : visibleSongIndices[visibleSongIndices.length - 1];
        }
        const pos = visibleSongIndices.indexOf(from);
        if (pos < 0) {
          return direction === 1 ? visibleSongIndices[0] : visibleSongIndices[visibleSongIndices.length - 1];
        }
        const next = pos + direction;
        return next >= 0 && next < visibleSongIndices.length ? visibleSongIndices[next] : null;
      };

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const next = stepFocus(focusedIndex, 1);
        if (next !== null) {
          setFocusedIndex(next);
          itemRefs.current[next]?.scrollIntoView({ block: 'nearest' });
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = stepFocus(focusedIndex, -1);
        if (prev !== null) {
          setFocusedIndex(prev);
          itemRefs.current[prev]?.scrollIntoView({ block: 'nearest' });
        }
      } else if (e.key === 'Enter' && focusedIndex !== null) {
        e.preventDefault();
        loadSong(focusedIndex);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [songViewerOpen, visibleSongIndices, loading, focusedIndex, loadSong]);

  // Keep the registered navigation fresh across live-data changes (a Firestore
  // snapshot replacing `items`, a sort-mode flip reordering positions). The
  // at-tap-time emission lives in loadSong — see buildSetlistNav for why this
  // effect alone cannot carry it (re-tapping the current row never re-runs it).
  useEffect(() => {
    if (currentIndex !== null && items.length > 0 && items[currentIndex]) {
      onSetlistNav(buildSetlistNav(currentIndex));
    }
  }, [currentIndex, items, buildSetlistNav, onSetlistNav]);

  // Clear navigation when viewer closes
  useEffect(() => {
    return () => {
      onSetlistNav(null);
    };
  }, [onSetlistNav]);

  const cacheableIndices = useMemo(
    () => selectCacheableSongIndices(items, catalog, engravesHere, { driveListed, standIn, keepsPdfs }),
    [items, catalog, engravesHere, driveListed, standIn, keepsPdfs],
  );
  const cacheableCount = cacheableIndices.length;
  // The uploaded PDFs this setlist keeps on the device, for the size line under the title row.
  const keptPdfRows = useMemo<PdfRowRef[]>(() => {
    if (!keepsPdfs) return [];
    return cacheableIndices.flatMap(index => {
      const route = routeRow(items[index], catalog, undefined, { driveListed, standIn });
      const ref = route.route === 'pdf' ? pdfRowRef(route.entry) : null;
      return ref ? [ref] : [];
    });
  }, [keepsPdfs, cacheableIndices, items, catalog, driveListed, standIn]);
  const keptBytes = keptSizeBytes(keptPdfRows, keptHeads);
  const keptSizeLine = keptSizeShown(offlineState.status, keptBytes)
    ? offlineCopy.setlist.keptSize.replace('{size}', approxSizeLabel(keptBytes))
    : null;

  // The exact Cache API keys this setlist needs offline — the same signature
  // the viewer computes at open time, so verification cannot drift from
  // reality (a key/octave/options edit after saving shows up as a miss).
  const expectedCacheEntries = useCallback((): ExpectedCacheEntry[] => (
    cacheableIndices.map(index => {
      const item = items[index];
      // A stand-in row is signed with the reader's own chart, as its prefetch
      // and open sign it (chart import Phase 3, Part B). Routed as
      // selectCacheableSongIndices routes it, so the set and its keys agree.
      const route = routeRow(item, catalog, undefined, { driveListed, standIn });
      // An uploaded PDF is judged by the device's PDF store, not a cache key. A row
      // naming no Drive file has no ref: with key '' it is always a miss, never dropped.
      if (route.route === 'pdf') {
        const pdf = pdfRowRef(route.entry);
        return { index, title: route.entry.title, key: '', ...(pdf ? { pdf } : {}) };
      }
      const rowStandIn = standInOf(route);
      const entry = rowStandIn?.entry ?? resolveCatalogEntry(catalog, item);
      const sig = itemFetchSignature(item, instrument, rowChartVersion(entry, providers, rowStandIn), effectiveItemKey(item, entry, rowStandIn), personalParams);
      return { index, title: entry?.title ?? item.songTitle, key: pdfCacheRequestKey(sig) };
    })
  ), [cacheableIndices, items, catalog, instrument, providers, effectiveItemKey, personalParams, driveListed, standIn]);

  // Verify against the Cache API rather than trusting the marker. One
  // cache.keys() call; no bodies read.
  //
  // Reads the expected keys through a ref, at the start and again after the
  // Cache API answers: a Save offline run calls this at its end through the
  // closure it captured at tap time, and the preference may have changed since
  // (#987). "Saved offline (N)" must be N charts stored under the signatures the
  // player's CURRENT preference names, never under the ones the run began with.
  const expectedCacheEntriesRef = useRef(expectedCacheEntries);
  useLayoutEffect(() => { expectedCacheEntriesRef.current = expectedCacheEntries; }, [expectedCacheEntries]);
  const verifyOfflineCache = useCallback(async () => {
    const expected = expectedCacheEntriesRef.current();
    if (expected.length === 0) return;
    setOfflineState(prev => ({ ...prev, status: 'checking', total: expected.length }));
    const [present, heads] = await Promise.all([listCachedPdfKeys(), freshKeptHeads(expected)]);
    setOfflineState(summarizeOfflineCache(expectedCacheEntriesRef.current(), present, heads));
  }, [freshKeptHeads]);

  // A 125-chart save runs for minutes, and the Firestore listener re-emits
  // `items` (new array identity, same content) whenever anything touches the
  // setlist — without this guard that re-verify would stomp the live progress
  // counter back to "Checking…" mid-run.
  const savingOffline = useRef(false);

  // On setlist change: show status only if the user ever asked for this
  // setlist offline, but derive that status from the cache, not the marker.
  useEffect(() => {
    if (savingOffline.current) return;
    setOfflineState(IDLE_OFFLINE_STATE);
    let asked = false;
    try { asked = localStorage.getItem(offlineMarkerKey(setlist.id)) !== null; } catch { asked = false; }
    if (!asked || cacheableCount === 0) return;
    let cancelled = false;
    (async () => {
      const expected = expectedCacheEntries();
      const [present, heads] = await Promise.all([listCachedPdfKeys(), freshKeptHeads(expected)]);
      if (!cancelled && !savingOffline.current) {
        setOfflineState(summarizeOfflineCache(expected, present, heads));
      }
    })();
    return () => { cancelled = true; };
  }, [setlist.id, cacheableCount, expectedCacheEntries, freshKeptHeads]);

  // "Save offline" — fetch every non-barstock chart's PDF into the persistent
  // Cache API at its current rendition, reusing the exact prefetchItem path
  // (same api.generatePDF + fetch the viewer uses), so cache keys match at
  // view time. Pinned so no TTL deletes it before the gig; re-tapping after a
  // partial run fetches only the missing charts. (#256, #252)
  const cacheAllForOffline = useCallback(async () => {
    const indices = offlineRetryIndices(offlineState, cacheableIndices);
    if (indices.length === 0) return;
    // Best-effort exemption from routine browser eviction — see storage layer.
    void requestPersistentStorage();
    try { localStorage.setItem(offlineMarkerKey(setlist.id), String(Date.now())); } catch { /* private mode */ }

    savingOffline.current = true;
    // A new run: the last run's full-device stop no longer stands.
    pdfQuotaHit.current = false;
    setOutOfSpace(false);
    try {
      const alreadyCached = cacheableCount - indices.length;
      setOfflineState({ status: 'caching', done: alreadyCached, total: cacheableCount, misses: [] });
      let done = alreadyCached;
      for (const batch of buildBatches(indices, 4)) {
        const results = await Promise.all(batch.map(i => prefetchItem(i, { pin: true })));
        results.forEach(ok => { if (ok) done++; });
        setOfflineState({ status: 'caching', done, total: cacheableCount, misses: [] });
        // The device is full: what is saved stays, and no further batch starts.
        if (pdfQuotaHit.current) {
          setOutOfSpace(true);
          break;
        }
      }
      await sweepPdfCache();
    } finally {
      savingOffline.current = false;
    }
    // Final word comes from the cache itself, not the run's own tally.
    await verifyOfflineCache();
  }, [offlineState, cacheableIndices, cacheableCount, prefetchItem, setlist.id, verifyOfflineCache]);

  const handleRemoveItem = async (item: SetlistItem, index: number) => {
    if (!isOwner) return;
    setIsRemoving(true);
    try {
      await removeItem(setlist.id, item.id);
      // Clear cached blob if exists
      if (pdfCache.current[index]) {
        URL.revokeObjectURL(pdfCache.current[index].blobUrl);
        delete pdfCache.current[index];
      }
    } catch (err) {
      console.error('Failed to remove item:', err);
    } finally {
      setIsRemoving(false);
    }
  };

  const openTempoEditor = (item: SetlistItem, currentBpm: number | null) => {
    if (!isOwner) return;
    tempoEditDone.current = false;
    setTempoDraft(currentBpm != null ? String(currentBpm) : '');
    setEditingTempoId(item.id);
  };

  // Commit once per edit session (Enter also fires blur on unmount).
  // Empty input clears the override back to the catalog default.
  const commitTempoEdit = async (item: SetlistItem) => {
    if (!isOwner) return;
    if (tempoEditDone.current) return;
    tempoEditDone.current = true;
    setEditingTempoId(null);
    const currentOverride = resolveItemTempoBpm(item);
    const raw = tempoDraft.trim();
    try {
      if (raw === '') {
        if (currentOverride != null) await updateItem(setlist.id, item.id, { tempoBpm: null });
        return;
      }
      const bpm = Math.round(Number(raw));
      if (!Number.isFinite(bpm) || bpm <= 0 || bpm === currentOverride) return;
      // No override yet and the typed value IS the catalog default: nothing changed.
      const catalogBpm = resolveCatalogEntry(catalog, item)?.tempo_bpm ?? null;
      if (currentOverride == null && bpm === catalogBpm) return;
      await updateItem(setlist.id, item.id, { tempoBpm: bpm });
    } catch (err) {
      console.error('Failed to save setlist tempo:', err);
    }
  };

  const handleCopyLink = async (): Promise<boolean> => {
    const url = `${window.location.origin}/setlist/${setlist.id}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      return true;
    } catch (err) {
      console.error('Failed to copy link:', err);
      return false;
    }
  };

  const handleExport = async () => {
    if (exportRun?.exporting) return;
    if (!setlistWithItems || !isOwner) return;
    if (holdsDriveCharts && publisherLoading) return;
    // A legacy title-only row can resolve to a Drive chart only once this
    // device has listed its files; until then it must not export as plain JSON.
    if (!driveListed) return;
    const groupName = sharedGroupId
      ? groups.find(g => g.id === sharedGroupId)?.name
      : undefined;
    // A catalog-only setlist (no Drive item, no missing-chart row) exports the
    // plain .musicforge.json, exactly as before.
    if (!setlistNeedsBundle(setlistWithItems.items, catalog)) {
      downloadSetlist(setlistWithItems, groupName, profile?.metronomeSettings, catalog);
      return;
    }
    const showError = (message: string) => {
      setToast(message);
      setTimeout(() => setToast(null), 4000);
    };
    // A failed read is not "no publisher": never tell an account that may
    // hold one to go claim one. Only a setlist with held Drive charts needs
    // a publisher at all; a missing-rows-only setlist exports without one.
    if (holdsDriveCharts && publisherError) {
      showError(publisherError);
      return;
    }
    // No publisher name, and a chart of theirs would travel: the builder
    // would refuse, so say so now, before a run starts and its status line
    // shows (#1043). Asked of the shelf's Drive rows, the files this device
    // last listed; the builder asks again with the store's own list and keeps
    // its refusal. With no Drive connected the builder says to connect it.
    if (!publisher && storage?.store && setlistNeedsPublisher(setlistWithItems.items, catalog, shelfHoldsDriveFile(catalog))) {
      showError(NO_PUBLISHER_MESSAGE);
      // The shelf may be stale (a chart deleted in Drive since the last
      // listing), and this refusal would then repeat on every press: on the
      // way out, ask for a fresh listing. `mutate` with nothing to do reads
      // and writes nothing in Drive; its version bump is what re-lists
      // (useCatalog). The toast does not wait for it.
      void storage.mutate(async () => undefined).catch(() => undefined);
      return;
    }
    // From here the export is busy (#1014): everything above returned within
    // the tick, everything below ends in the `finally`. The run is held by
    // account and setlist id outside this mount; null means one is already building, from
    // this mount (a second press in the same tick) or an earlier one.
    const exportingKey = exportKey;
    const controller = startExportRun(exportingKey);
    if (!controller) return;
    try {
      // Drive is needed only when the setlist has Drive items; buildSetlistBundle says so.
      // A cancelled build answers null rather than rejecting: `mutate` re-lists
      // only when its callback resolves, and a cancelled run may already have
      // written chart ids onto the charts it read.
      const build = async (store: ChartStore | null) => {
        try {
          return await buildSetlistBundle(setlistWithItems, {
            store,
            publisher,
            interchange: { groupName, metronomeSettings: profile?.metronomeSettings, catalog },
            signal: controller.signal,
            onProgress: (done, total) => reportExportProgress(exportingKey, controller, done, total),
          });
        } catch (error) {
          if (controller.signal.aborted || isExportCancelled(error)) return null;
          throw error;
        }
      };
      // With Drive connected the export runs through `mutate`: it may write
      // chart ids back onto this person's files (setChartIdentity), and
      // `mutate` re-lists them, so the shelf carries the new ids at once
      // (a Groove Sync leader broadcasts them, #683) rather than after a reload.
      const out = storage?.store ? await storage.mutate(build) : await build(null);
      // Cancelled, even if the build got to its end first: nothing downloads.
      if (out === null || controller.signal.aborted) return;
      if ('zip' in out) downloadBlob(new Blob([out.zip.slice().buffer as ArrayBuffer], { type: 'application/zip' }), out.fileName);
      else downloadBlob(new Blob([out.json], { type: 'application/json' }), out.fileName);
      setToast(exportedMessage(out.fileName));
      setTimeout(() => setToast(null), EXPORT_DONE_TOAST_MS);
    } catch (error) {
      // A cancelled run is not an error, whatever it was doing when it stopped.
      if (controller.signal.aborted) return;
      console.error('Failed to export setlist:', error);
      showError(error instanceof Error ? error.message : EXPORT_FAILED_MESSAGE);
    } finally {
      finishExportRun(exportingKey, controller, EXPORT_CANCELLED_LINGER_MS);
    }
  };

  /** Cancel on the export's status line: the run gives up on the chart it is reading (#1035) and nothing downloads. */
  const cancelExport = () => cancelExportRun(exportKey);

  const handleCopy = async () => {
    if (!user) return;
    try {
      const id = await copySetlist(setlist.id, copiedSetlistName(setlist.name), user.uid);
      setToast('Copied to your setlists');
      setTimeout(() => setToast(null), 2500);
      navigate(`/setlist/${id}`);
    } catch (error) {
      console.error('Failed to copy setlist:', error);
      setToast('Copy failed');
    }
  };

  const openTransferSheet = async () => {
    if (!isOwner || !sharedGroupId) return;
    try {
      const members = transferTargets(await getMembers(sharedGroupId), ownerId);
      setGroupMembers(members);
      setMemberNames(await getUserDisplayNames(members.map((member) => member.userId)));
      setSelectedTransferUid(members[0]?.userId ?? '');
      setShowTransferSheet(true);
    } catch (error) {
      console.error('Failed to load transfer targets:', error);
    }
  };

  const handleShare = async () => {
    if (sharingRef.current) return;
    if (!isOwner || !selectedGroupId || shareRefused) return;
    sharingRef.current = true;
    setSharing(true);
    try {
      await shareSetlistWithGroup(setlist.id, selectedGroupId);
      setShowShareSheet(false);
      setToast('Setlist shared');
      setTimeout(() => setToast(null), 2500);
    } catch (error) {
      console.error('Failed to share setlist:', error);
      setToast(error instanceof Error ? error.message : 'Share failed');
    } finally {
      sharingRef.current = false;
      setSharing(false);
    }
  };

  const handleTransfer = async () => {
    if (transferringRef.current) return;
    if (!isOwner || !selectedTransferUid || !user) return;
    transferringRef.current = true;
    setTransferring(true);
    try {
      await transferSetlist(setlist.id, selectedTransferUid, user.uid);
      setShowTransferSheet(false);
      setToast('Ownership transferred');
      setTimeout(() => setToast(null), 2500);
    } catch (error) {
      console.error('Failed to transfer setlist:', error);
      setToast(error instanceof Error ? error.message : 'Transfer failed');
    } finally {
      transferringRef.current = false;
      setTransferring(false);
    }
  };

  // #756: below Tailwind sm the title row folds its actions into one ⋯ menu.
  const titleActionsLayout = setlistTitleActionsLayout(viewportWidth);
  const titleActions = setlistTitleActions({
    isOwner,
    hasSharedGroup: !!sharedGroupId,
    offlineBusy: offlineState.status === 'caching' || offlineState.status === 'checking',
    offlineUnavailable: serviceWorkerStatus === 'unavailable',
    cacheableCount,
    itemCount: items.length,
    liveSetlistLoaded: !!setlistWithItems,
    holdsDriveCharts,
    publisherLoading,
    driveListed,
    exporting,
  });
  const inlineAction = 'flex items-center gap-2 px-3 py-2 bg-surface-raised hover:bg-surface-active disabled:opacity-30 rounded-none text-ink-strong text-sm transition-colors';
  const openShareSheet = () => {
    setSelectedGroupId(sharedGroupId ?? groups[0]?.id ?? '');
    setShowShareSheet(true);
  };
  /** One title-row action, inline (sm and up) or as a ⋯ menu row (#756).
   *  The menu closes before its row's action runs; Copy Link adds a toast
   *  there, since the "Copied!" label leaves with the menu. */
  const renderTitleAction = (id: SetlistTitleActionId, disabled: boolean, variant: 'inline' | 'menu', close?: () => void) => {
    const inMenu = variant === 'menu';
    const run = (action: () => void) => () => { close?.(); action(); };
    switch (id) {
      case 'share':
        return inMenu
          ? <button key={id} type="button" onClick={run(openShareSheet)} className={SETLIST_ACTIONS_MENU_ROW}><PiUsersBold />Share</button>
          : <Button key={id} variant="secondary" size="sm" onClick={openShareSheet}>Share</Button>;
      case 'transfer':
        return inMenu
          ? <button key={id} type="button" onClick={run(() => { void openTransferSheet(); })} className={SETLIST_ACTIONS_MENU_ROW}><PiArrowsLeftRightBold />Transfer</button>
          : <Button key={id} variant="secondary" size="sm" onClick={openTransferSheet}>Transfer</Button>;
      case 'offline':
        return (
          <button
            key={id}
            type="button"
            onClick={run(() => { void cacheAllForOffline(); })}
            disabled={disabled}
            className={inMenu ? SETLIST_ACTIONS_MENU_ROW : inlineAction}
            title="Download every chart in this setlist so it opens with no internet"
            aria-label="Save this setlist for offline use"
          >
            {offlineCacheIsSaved(offlineState)
              ? <PiCheckBold className="text-live" />
              : <PiCloudArrowDownFill />}
            {offlineCacheLabel(offlineState)}
          </button>
        );
      case 'print':
        return (
          <button key={id} type="button" onClick={run(() => navigate(`/setlist/${setlist.id}/print`))} disabled={disabled} className={inMenu ? SETLIST_ACTIONS_MENU_ROW : inlineAction}>
            <PiPrinterFill />
            Print
          </button>
        );
      case 'export':
        // Disabled rules: setlistTitleActions (publisher read, Drive list).
        return (
          <button key={id} type="button" onClick={run(() => { void handleExport(); })} disabled={disabled} className={inMenu ? SETLIST_ACTIONS_MENU_ROW : inlineAction}>
            <PiDownloadSimpleFill />
            Export
          </button>
        );
      case 'copyLink':
        return (
          <button
            key={id}
            type="button"
            onClick={run(() => {
              void handleCopyLink().then((ok) => {
                if (!ok || !inMenu) return;
                setToast('Link copied');
                setTimeout(() => setToast(null), 2500);
              });
            })}
            className={inMenu ? SETLIST_ACTIONS_MENU_ROW : inlineAction}
          >
            {copied ? <PiCheckBold className="text-live" /> : <PiLinkBold />}
            {copied ? 'Copied!' : 'Copy Link'}
          </button>
        );
    }
  };

  return (
    <div className="max-w-2xl mx-auto">
      <div className="mb-6">
        <div className={`flex justify-between items-center ${titleActionsLayout === 'menu' ? 'gap-3' : ''}`}>
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="text-2xl font-bold text-ink-strong truncate">{setlist.name}</h1>
            {isBookBound(setlist) && (
              <span
                className="shrink-0 px-2 py-0.5 border border-forge-500/40 text-accent text-xs"
                title="This setlist follows the book — songs, order, and keys update with it. For a custom version, export and re-import a copy."
              >
                tracks {setlist.sourceBook}
              </span>
            )}
          </div>
          {titleActionsLayout === 'inline' ? (
            <div className="flex items-center gap-2">
              {titleActions.map((action) => renderTitleAction(action.id, action.disabled, 'inline'))}
            </div>
          ) : (
            <SetlistActionsMenu>
              {(close) => titleActions.map((action) => renderTitleAction(action.id, action.disabled, 'menu', close))}
            </SetlistActionsMenu>
          )}
        </div>
        {!isOwner && (
          <div className="mt-3 flex items-center justify-between gap-3 border border-line bg-surface px-4 py-3" role="status">
            <span className="text-sm text-ink-muted">{sharedByLine(ownerName, readerName({ profileName: profile?.displayName, authName: user?.displayName, email: user?.email }))}</span>
            <Button variant="action" size="sm" onClick={handleCopy}>Copy</Button>
          </div>
        )}
        {driveWaitLine({ isOwner, driveListed, reconnectNeeded, noDriveGrant }) && (
          <p className="mt-2 text-xs text-ink-muted">
            {reconnectNeeded
              ? <button type="button" onClick={() => navigate('/')} className="underline hover:text-ink-hover">Reconnect Google Drive to export</button>
              : 'Waiting for your Google Drive list'}
          </p>
        )}
        {/* #1014: the export's status. Here, not on the button: below sm the
            ⋯ menu has closed by the time the export runs. */}
        {exportStatus && (
          <div className="mt-2 flex items-center gap-3 text-xs text-accent-ink" data-export-status>
            <p role="status">
              {exportStatus.phase === 'cancelled' ? EXPORT_CANCELLED : exportProgressLine(exportStatus.done, exportStatus.total)}
            </p>
            {exportStatus.phase === 'running' && (
              <button type="button" onClick={cancelExport} aria-label={EXPORT_CANCEL_LABEL} className="px-1 py-2 underline hover:text-ink-hover">{EXPORT_CANCEL}</button>
            )}
          </div>
        )}
        {offlineCacheDetail(offlineState) && (
          <p className="mt-2 text-xs text-accent-ink" role="status">
            {offlineCacheDetail(offlineState)}
          </p>
        )}
        {outOfSpace && (
          <p className="mt-2 text-xs text-accent-ink" role="status">
            {offlineCopy.setlist.outOfSpace}
          </p>
        )}
        {keptSizeLine && (
          <p className="mt-2 text-xs text-ink-muted">
            {keptSizeLine}
          </p>
        )}
        {offlineNotice && (
          <p className="mt-2 text-xs text-accent-ink" role="status">
            {offlineNotice}
          </p>
        )}
        {/* Add songs (#709) sits here, not in the title row: that row's
            buttons already truncate the setlist's name. */}
        {/* Spin lives in the sticky filter bar (#754). That bar only exists
            past SETLIST_FILTER_MIN_SONGS, so a short setlist keeps Spin here
            rather than losing it. */}
        {((onSpin && !showFilterBar) || canAddSongs) && (
          <div className="mt-3 flex items-center gap-2">
            {onSpin && !showFilterBar && <SpinButton onSpin={onSpin} />}
            {canAddSongs && <Button size="sm" onClick={() => onOpenCatalogSearch?.()}>Add songs</Button>}
          </div>
        )}
      </div>

      {showFilterBar && (
        <SetlistFilterBar
          query={filterQuery}
          onChange={changeFilter}
          onClear={clearFilter}
          matchCount={visibleSongIndices.length}
          totalCount={orderedSongIndices.length}
          isFiltering={isFiltering}
          onSpin={onSpin}
        />
      )}

      {orderedSongIndices.length > 1 && (
        <div className="mb-3 flex items-center justify-end gap-2 text-sm">
          <span className="text-ink-dim">Sort</span>
          <div className="inline-flex rounded-none border border-line">
            {(['manual', 'alpha'] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => setSortModePersisted(mode)}
                aria-pressed={sortMode === mode}
                className={`px-3 py-1.5 transition-colors ${
                  choiceClasses(sortMode === mode)
                }`}
              >
                {mode === 'manual' ? 'Manual' : 'A–Z'}
              </button>
            ))}
          </div>
        </div>
      )}

      {isLoadingItems && (
        <div className="flex justify-center py-12">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-accent"></div>
        </div>
      )}

      {!isLoadingItems && items.length === 0 && (
        <div className="text-center py-12 text-ink-dim">
          <p>This setlist is empty</p>
        </div>
      )}

      {!isLoadingItems && items.length > 0 && isFiltering && filteredEntries.length === 0 && (
        <div className="text-center py-12 text-ink-dim">
          <p>No matches in {setlist.name}</p>
          {isOwner && onOpenCatalogSearch && (
            <button
              onClick={() => onOpenCatalogSearch(filterQuery.trim())}
              className="mt-3 px-4 py-2 text-sm text-accent hover:text-ink-strong hover:bg-accent-tint transition-colors rounded-none border border-line hover:border-forge-500/30"
            >
              Search the whole catalog
            </button>
          )}
        </div>
      )}

      {items.length > 0 && !(isFiltering && filteredEntries.length === 0) && (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={displayIds} strategy={verticalListSortingStrategy}>
            <div className="space-y-2">
              {filteredEntries.map(({ item, index }) => {
                // Render set breaks as visual dividers
                if (item.isSetBreak) {
                  return (
                    <SortableRow key={item.id} id={item.id} disabled={!dragEnabled}>
                      {(handle) => (
                        <div className="flex items-center gap-4 py-2">
                          {dragEnabled && <DragHandle handleProps={handle.handleProps} />}
                          <div className="flex-1 h-px bg-gray-600" />
                          <span className="text-ink-dim text-sm">Set Break</span>
                          <div className="flex-1 h-px bg-gray-600" />
                          {isOwner && !bookBound && (
                            <button
                              onClick={() => handleRemoveItem(item, index)}
                              disabled={isRemoving}
                              className="p-2 text-ink-faint hover:text-danger transition-colors"
                              aria-label="Remove set break"
                            >
                              <PiTrashFill />
                            </button>
                          )}
                        </div>
                      )}
                    </SortableRow>
                  );
                }

                const info = resolvedInfo[item.id];
                const isReady = prefetchStatus[index] === 'done';
                const language = resolveItemLyricsLanguage(item);
                const rowCatalogEntry = resolveCatalogEntry(catalog, item);
                const rowAvailableOptions = rowCatalogEntry
                  ? normalizeAvailableOptions(rowCatalogEntry.available_options)
                  : null;
                // An imported row naming a chart this user does not hold, with
                // nothing of theirs to stand in: not openable, and it says
                // where the chart comes from.
                // The tap's own openers, so the row never names a stand-in
                // that a tap would not open.
                const rowRoute = routeRow(item, catalog, { barstock: !!onOpenBarstock, render: !!onRenderLilypond, pdf: !!onOpenUploadedPdf }, { driveListed, standIn });
                // A PDF line with no copy on this device (the kept listing) is as inert as one not in the library.
                const rowNotSaved = routeNotSaved(rowRoute, kept, listingSource);
                const rowNotHere = rowRoute.route === 'missing' || (rowRoute.route === 'refuse' && rowRoute.reason === 'not-held') || rowNotSaved;
                // The reader's own chart of the song opens in place of the
                // row's (chart import Phase 3, Part B); a hash match says nothing.
                // Who to get a missing chart from; its own publisher is told it is gone, never their own name.
                const rowMissingLine = rowRoute.route === 'missing'
                  ? missingRowLine(rowRoute.publisher, { readerPublisher, canRemoveLine: isOwner && !bookBound })
                  : null;
                const rowStandIn = standInOf(rowRoute);
                const rowStandInLine = rowStandIn && !rowNotSaved ? standInRowLine(rowStandIn, effectiveItemKey(item, rowCatalogEntry), item.pdfKey) : null;
                // Tempo and time signature are the chart that opens: a stand-in's
                // own, as its open uses them. Option chips stay the row's.
                const rowTempoEntry = rowStandIn?.entry ?? rowCatalogEntry;
                const rowCatalogTempo = rowTempoEntry?.tempo_bpm ?? null;
                const rowCatalogTs = rowTempoEntry?.time_signature ?? null;
                const rowTempo = tempoBadge(item, rowCatalogTempo);
                const noteExists = hasGigNote(item);
                return (
                  <SortableRow key={item.id} id={item.id} disabled={!dragEnabled}>
                    {(handle) => (
                      <div
                        ref={el => { itemRefs.current[index] = el; }}
                        className={`w-full p-4 rounded-none border-2 text-left transition-all ${
                          loading === index
                            ? 'bg-forge-500/20 border-forge-500/50'
                            : focusedIndex === index
                              ? 'bg-surface-raised border-forge-500/60'
                              : 'bg-surface border-line hover:bg-surface-raised hover:border-line-strong'
                        }`}
                      >
                      <div
                        onClick={() => { if (loading === null && !rowNotHere) { setFocusedIndex(index); loadSong(index); } }}
                        aria-disabled={rowNotHere || undefined}
                        className={`flex items-center gap-4 ${rowNotHere ? 'cursor-default' : 'cursor-pointer'}`}
                      >
                        {dragEnabled && <DragHandle handleProps={handle.handleProps} />}
                        <div className="flex-1 min-w-0 flex flex-wrap items-center gap-x-4 gap-y-2">
                          {/* Song number: full-strength ink when ready. Token inks, not
                              raw green-500 (1.82:1 on Paper under the setlist photo wash;
                              readability sweep, 2026-10-29). */}
                          <span className={`text-sm w-6 shrink-0 ${isReady ? 'text-ink-strong font-semibold' : 'text-ink-muted'}`}>
                            {index + 1}
                          </span>
                          <span className="flex-auto min-w-0 text-ink-strong font-medium">{item.songTitle}</span>
                          {rowMissingLine && (
                            <span className={rowMissingLine.own ? 'min-w-0 text-ink-muted text-sm' : 'shrink-0 whitespace-nowrap text-ink-muted text-sm'}>
                              {rowMissingLine.text}
                            </span>
                          )}
                          {rowRoute.route === 'refuse' && rowRoute.reason === 'not-held' && (
                            <span className="shrink-0 whitespace-nowrap text-ink-muted text-sm">Not in your library</span>
                          )}
                          {rowNotSaved && (
                            <span className="shrink-0 whitespace-nowrap text-ink-muted text-sm">{offlineCopy.row.notSaved}</span>
                          )}
                          {rowStandInLine && (
                            <span className="shrink-0 whitespace-nowrap text-ink-muted text-sm">{rowStandInLine}</span>
                          )}
                          {info && (
                            <span className="shrink-0 whitespace-nowrap text-ink-muted text-sm">{formatKey(info.concertKey)}</span>
                          )}
                          {isOwner ? (editingTempoId === item.id ? (
                            <input
                              type="number"
                              min={20}
                              max={400}
                              value={tempoDraft}
                              autoFocus
                              onChange={(e) => setTempoDraft(e.target.value)}
                              onClick={(e) => e.stopPropagation()}
                              onBlur={() => commitTempoEdit(item)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') { e.preventDefault(); commitTempoEdit(item); }
                                else if (e.key === 'Escape') { tempoEditDone.current = true; setEditingTempoId(null); }
                              }}
                              className="w-16 bg-black/40 border border-line-strong text-on-accent text-xs px-1 py-0.5 rounded-none"
                              aria-label="Setlist tempo BPM (empty resets to default)"
                            />
                          ) : rowTempo ? (
                            <button
                              onClick={(e) => { e.stopPropagation(); openTempoEditor(item, rowTempo.bpm); }}
                              className={`shrink-0 whitespace-nowrap text-xs tabular-nums hover:text-ink-strong transition-colors ${TEMPO_BADGE_CLASS[rowTempo.state]}`}
                              title={rowTempo.hasOverride ? `Setlist tempo (default ${rowCatalogTempo ?? '—'}) — click to edit` : 'Song tempo — click to set a setlist tempo'}
                              aria-label={`Tempo ${rowTempo.bpm} bpm`}
                            >
                              {TEMPO_BADGE_ARROW[rowTempo.state]}{rowTempo.bpm} bpm
                            </button>
                          ) : (
                            <button
                              onClick={(e) => { e.stopPropagation(); openTempoEditor(item, null); }}
                              className="shrink-0 whitespace-nowrap text-xs text-ink-faint hover:text-ink-hover transition-colors"
                              title="No tempo — click to set a setlist tempo"
                              aria-label="Set tempo"
                            >
                              — bpm
                            </button>
                          )) : rowTempo ? (
                            <span className={`text-xs tabular-nums ${TEMPO_BADGE_CLASS[rowTempo.state]}`}>
                              {TEMPO_BADGE_ARROW[rowTempo.state]}{rowTempo.bpm} bpm
                            </span>
                          ) : null}
                          {/* Octave is meaningless for barstock charts — never show the
                              badge even if a stale value is stored on the item (#73). */}
                          {resolveItemOctaveOffset(item) !== 0 && !(rowCatalogEntry && isBarstockSong(rowCatalogEntry)) && (
                            <span className="shrink-0 whitespace-nowrap text-accent-ink text-xs">
                              {resolveItemOctaveOffset(item) > 0 ? `+${resolveItemOctaveOffset(item)}` : resolveItemOctaveOffset(item)} oct
                            </span>
                          )}
                          <RenditionChips
                            className="max-w-full"
                            rendition={item.rendition}
                            registry={registry}
                            availableOptions={rowAvailableOptions}
                            catalogTempoBpm={rowCatalogTempo}
                            catalogTimeSignature={rowCatalogTs}
                            omitTempo
                            fallbackLang={language}
                            defaultsKnown={catalog.length > 0}
                          />

                          {loading === index && (
                            <div className="animate-spin rounded-full h-5 w-5 border-2 border-accent border-t-transparent" />
                          )}
                        </div>
                        {/* Band gig note (#290) — view/add/edit without opening
                            the song, plus the has-a-note indicator. #329:
                            offered on book-bound setlists too — re-projection
                            carries notes forward by songID. */}
                        {(isOwner || noteExists) && (() => {
                          // N3: this row's band note is holding text the store
                          // refused. The row is where a member is most likely to
                          // notice — it is the surface they scan before the set
                          // — and the note panel here can be closed, at which
                          // point nothing else says so.
                          const noteWarning = isOwner && hasNoteFailure([
                            {
                              key: gigNoteFailureKey(gigNoteTargetKey(setlist.id, item.id) ?? ''),
                              stored: resolveGigNote(item),
                            },
                          ]);
                          return (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenNoteItemId(openNoteItemId === item.id ? null : item.id);
                            }}
                            className={`relative p-2 transition-colors ${hasGigNote(item) ? 'text-accent hover:text-ink-strong' : 'text-ink-dim hover:text-ink-strong'}`}
                            aria-label={`${hasGigNote(item) ? `Setlist note for ${item.songTitle}` : `Add a setlist note for ${item.songTitle}`}${noteWarning ? ' — not saved' : ''}`}
                            aria-expanded={openNoteItemId === item.id}
                            title={`${hasGigNote(item) ? 'Setlist note' : 'Add a setlist note'}${noteWarning ? ' — not saved' : ''}`}
                          >
                            {hasGigNote(item) ? <PiNotePencilFill /> : <PiNotePencilBold />}
                            {noteWarning && <NoteWarningMark className="absolute bottom-0.5 right-0.5 text-[0.65rem]" />}
                          </button>
                          );
                        })()}
                        {isOwner && !bookBound && (
                          <button
                            onClick={(e) => { e.stopPropagation(); handleRemoveItem(item, index); }}
                            disabled={isRemoving}
                            className="p-2 text-ink-dim hover:text-danger transition-colors"
                            aria-label="Remove from setlist"
                          >
                            <PiTrashFill />
                          </button>
                        )}
                      </div>
                      {/* The note panel sits INSIDE the row's border so it
                          reads as part of the row, but outside the row's click
                          target — a click here must not open the song. */}
                      {(isOwner || noteExists) && openNoteItemId === item.id && (
                        <div className="mt-3 pt-3 border-t border-line" onClick={(e) => e.stopPropagation()}>
                          <div className="text-[0.65rem] uppercase tracking-wide text-ink-dim mb-0.5">
                            {NOTE_TIER_LABELS.band}
                          </div>
                          <GigNote
                            target={{ setlistId: setlist.id, itemId: item.id }}
                            note={resolveGigNote(item)}
                            canEdit={canEditGigNote({ ownerId }, user?.uid)}
                            loading={isLoadingItems}
                          />
                        </div>
                      )}
                      </div>
                    )}
                  </SortableRow>
                );
              })}
            </div>
          </SortableContext>
        </DndContext>
      )}
      {!isLoadingItems && isFiltering && (
        <SetlistCatalogResults
          query={filterQuery.trim()}
          expanded={catalogExpanded}
          onToggle={() => setCatalogExpanded((open) => !open)}
          songs={catalogMatches}
          canAdd={canAddFromCatalog}
          addingKeys={catalogAddingKeys}
          onAdd={(song) => { void addFromCatalog(song); }}
        />
      )}
      {isOwner && showShareSheet && (
        <Sheet title="Share setlist" subtitle={shareRefused ? undefined : 'Choose a band'} onClose={() => setShowShareSheet(false)}>
          {shareRefused ? (
            <>
              <p className="text-ink-strong">{emailConfirmCopy.shareRefused}</p>
              <ConfirmEmailLine />
            </>
          ) : (
            <>
              <label className="flex flex-col gap-1 text-sm text-ink-muted">
                Band
                <select
                  value={selectedGroupId}
                  onChange={(event) => setSelectedGroupId(event.target.value)}
                  className="h-11 rounded-mcm border border-line-strong bg-ground px-3 text-ink-strong"
                >
                  <option value="" disabled>Select a band</option>
                  {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
                </select>
              </label>
              <Button variant="action" onClick={handleShare} disabled={!selectedGroupId || sharing}>{sharing ? SHARE_BUSY : 'Share'}</Button>
            </>
          )}
        </Sheet>
      )}
      {isOwner && showTransferSheet && (
        <Sheet title="Transfer setlist" subtitle="Choose a band member" onClose={() => setShowTransferSheet(false)}>
          {groupMembers.length === 0 ? (
            <p className="text-sm text-ink-muted">There are no other members in this band.</p>
          ) : (
            <>
              <label className="flex flex-col gap-1 text-sm text-ink-muted">
                New owner
                <select
                  value={selectedTransferUid}
                  onChange={(event) => setSelectedTransferUid(event.target.value)}
                  className="h-11 rounded-mcm border border-line-strong bg-ground px-3 text-ink-strong"
                >
                  {groupMembers.map((member) => <option key={member.userId} value={member.userId}>{memberNames.get(member.userId) ?? member.userId}</option>)}
                </select>
              </label>
              <Button variant="action" onClick={() => {
                if (window.confirm('Transfer ownership of this setlist?')) void handleTransfer();
              }} disabled={!selectedTransferUid || transferring}>{transferring ? TRANSFER_BUSY : 'Transfer ownership'}</Button>
            </>
          )}
        </Sheet>
      )}
      {toast && <div className={`${TOAST_DOCK} z-50`}><Toast>{toast}</Toast></div>}
    </div>
  );
}
