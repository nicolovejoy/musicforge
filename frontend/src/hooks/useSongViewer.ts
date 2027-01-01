import { useState, useCallback, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import type { NavigateFunction, Location } from 'react-router-dom';
import {
  songViewerReducer,
  initialState,
  type SongViewerState,
  type SongViewerAction,
  type SongViewerSideEffect,
  type ViewerMode,
  type OpenSource,
} from './songViewerReducer';
import { CATALOG_ADDRESS } from '@/utils/catalogAddress';
import { withVersionParam } from '@/routes/songRouteLogic';
import { mirroredCoreText, renderChart, type RenderChartRequest, type RenderChartResult } from '@/services/renderChart';
import { sendTelemetry } from '@/services/usageBeacon';
import { isBarstockSong, isCollectionEntry, isDriveLilypondSong, isUploadedPdfSong, normalizeAvailableOptions, type Instrument, type SongSummary } from '@/types/catalog';
import { useStorage } from '@/contexts/StorageContext';
import { useScoreMirror } from '@/contexts/MirrorContext';
import { readUploadedPdfBlob, saveUploadedPdf } from '@/services/uploadedPdfSource';
import { keptPdfTitleOf } from '@/utils/offlinePdfLogic';
import { patchMetadataWithCatalogTempo } from '@/components/buildMetadata';
import { resolveCatalogEntry } from '@/utils/catalogResolve';
import { findRowForOpenSong, sameShelfRow } from '@/utils/chartHolding';
import { buildSongViewRecord } from '@/utils/songViewRecord';
import type { PdfMetadata, SetlistNavigation, SongNavOptions } from '@/types/app';
import { NO_ARRIVAL, issueArrival, redeemArrival, songNavAsk, voidArrival, type ArrivalTickets, type SongNavAsk } from './songArrivalLogic';
import type { HistoryEntry } from '@/types/history';
import { renditionToGenerateParams, type ChartRendition } from '@/types/chartRendition';
import { encodeSetlistItemPatch } from '@/types/renditionCodec';
import { driveFileIdOf } from '@/types/chartRef';
import { capabilitiesOf, holdingKindOfView } from '@/types/songFormat';
import { beginBarstockOpen } from '@/services/chartOpenWatch';
import { hostedRowByChartId } from '@/services/renderChartLogic';
import { lilypondFailureForDisplay, reportLilypondOpenFailure } from '@/services/lilypondOpenFailureLogic';
import { reportHandledError } from '@/services/errorCapture';
import type { RenditionPatch } from '@/services/setlistItemsLogic';
import type { SongRef } from '@/services/perSongPrefsLogic';
import type { DerivedChart } from '@/utils/derivedChart';
import { describeSetlistWriteFailure } from '@/components/setlistWriteErrorLogic';
import { trackSetlistItemWrite } from '@/utils/setlistWriteDeferral';
import type { SetlistWriteNotice } from '@/utils/setlistWriteNotice';
import { allowedParamsForSong, type SongParamAvailability } from '@/utils/paramGate';
import { catalogBaseOctave, extractRefrainKey } from '@/utils/lilypondRender';
import {
  resolveBarstockKeys,
  applyTempoOverrideToMetadata,
  resolveViewerSource,
  isSongViewerContextPath,
  isRenderAffectingPatch,
  barstockOpenOf,
  catalogIndexForOpen,
  changesOpenChart,
} from './useSongViewerHelpers';

// ---------------------------------------------------------------------------
// Uploaded PDFs (user-held storage, slice 1 of docs/user-held-data.md)
// ---------------------------------------------------------------------------

/**
 * Pure builder for opening an uploaded PDF (format `pdf-upload`, `song_id`
 * shaped `drv:<fileId>`) from the user's own storage. No backend render: the
 * blob comes from the `getPdfBlob` it is handed (in this hook, `readPdfBlob`:
 * Drive first, the kept copy when Drive cannot be reached), wrapped in an object URL.
 * Exported at module level (outside the hook) so it's testable without
 * rendering the hook — the open sites below (through `readPdfBlob`) just
 * await it and dispatch the result.
 */
export async function openUploadedPdfAction(
  song: SongSummary,
  getPdfBlob: (id: string) => Promise<{ blob: Blob; lastSaved: boolean }>,
  source: OpenSource,
  catalogIndex?: number,
  catalogTotal?: number,
): Promise<Extract<SongViewerAction, { type: 'OPEN_PDF' }>> {
  const { blob, lastSaved } = await getPdfBlob(song.pdf_file_id!);
  const pdfUrl = URL.createObjectURL(blob);
  const metadata: PdfMetadata = {
    songTitle: song.title,
    songID: song.song_id ?? null,
    key: song.default_key,
    defaultKey: song.default_key,
    clef: 'treble',
    cached: true,
    generationTimeMs: 0,
    uploaded: true,
    // One song of a PDF with many songs: the bytes are the whole PDF's, the viewer shows these pages only.
    ...(song.pdf_pages ? { pageRange: { first: song.pdf_pages.first, last: song.pdf_pages.last } } : {}),
    // ...and Edit details and Delete find its entry by these, whatever form its song id has.
    ...(isCollectionEntry(song) && song.collection_entry_id
      ? { collectionId: song.collection_id!, collectionEntryId: song.collection_entry_id }
      : {}),
    // The kept copy of another version than the row names (ruling 6): the viewer says so.
    ...(lastSaved ? { shownAsLastSaved: true } : {}),
  };
  return {
    type: 'OPEN_PDF',
    pdfUrl,
    metadata,
    concertKey: song.default_key,
    source,
    catalogIndex,
    catalogTotal,
  };
}

// ---------------------------------------------------------------------------
// Drive-held LilyPond charts (bundle redesign 2026-10-03, Task 10)
// ---------------------------------------------------------------------------

export interface LilypondChartDeps {
  /** The Core's text out of the person's storage (Drive). */
  getChartText: (id: string) => Promise<string>;
  /** The one render entry point (services/renderChart): engraved here on the
   *  render switch, else the ly_source route with today's request. */
  renderChart: (req: RenderChartRequest) => Promise<RenderChartResult>;
  /** On the switch, the Core's text as the score mirror holds it (no
   *  network); undefined otherwise, and then the Core is read from Drive. */
  mirroredCore?: (id: string) => Promise<string | undefined>;
  /** #682 backfill: record the Core's own key on its file. Fire-and-forget. */
  recordDefaultKey?: (fileId: string, key: string) => void;
  /** #684: the catalog, to find the base octave of the catalog song this
   *  chart is a copy of (by `chart_id`). Absent: no base octave is sent. */
  catalog?: readonly SongSummary[];
}

export interface LilypondOpenRendition {
  /** null = the Core file's own key (its `refrainKey`). */
  concertKey: string | null;
  octaveOffset: number;
  instrument: Instrument;
  params?: Record<string, string | boolean>;
  /** The setlist's prefetch (Task 3.2) says so, as its generatePDF sites do; a viewer open sends none. */
  telemetry?: RenderChartRequest['telemetry'];
}

/** True when a vocabulary names anything beyond the always-allowed floor. */
function namesVocabulary(v: SongParamAvailability): boolean {
  const o = v.available_options;
  return (v.available_params?.length ?? 0) > 0
    || (o?.toggles?.length ?? 0) > 0
    || Object.keys(o?.choices ?? {}).length > 0;
}

/**
 * The vocabulary the ly_source route (and the engrave) gates a Drive-held
 * Core's params on. `own` is what the open names for the chart (a twin's
 * options on the switch, empty otherwise). A row carries `hosted_twin` only on
 * the switch, so off it (or with the remote off switch) `own` is empty and
 * the chart's options would drop to the always-allowed floor, though the Core
 * is Eric's and reads them. Then the vocabulary comes from Eric's hosted row
 * with the same chart id. No chart id, or no hosted row naming one: today's
 * result (the floor; null if `own` carries neither field). This gates only;
 * what Chart Options shows is not read from here.
 */
export function driveGatingVocabulary(
  own: SongParamAvailability,
  chartId: string | null | undefined,
  catalog: readonly SongSummary[],
): string[] | null {
  if (!namesVocabulary(own) && chartId) {
    const hosted = hostedRowByChartId(catalog, chartId);
    if (hosted && namesVocabulary(hosted)) {
      return allowedParamsForSong({
        available_params: hosted.available_params,
        available_options: hosted.available_options,
      });
    }
  }
  return allowedParamsForSong(own);
}

/**
 * Pure builder for opening a Drive-held LilyPond chart (format `lilypond`,
 * `ly_file_id`, song_id `drv:<fileId>`): Core text out of the user's
 * storage (the score mirror first on the render switch), drawn through
 * renderChart for this player's instrument/clef/octave: engraved here on the
 * switch, else compiled by POST /api/v2/render/lilypond (the ly_source route)
 * with today's request and wrapped in an object URL. Same dispatch shape as
 * `openUploadedPdfAction`, but `driveLilypond: true` (not `uploaded`) keeps
 * the key chip and Chart Options on. The chart's own key is read from the Core
 * itself; when the summary's `default_key` disagrees (a chart imported before
 * #682 shows the 'c' placeholder) it is handed to `recordDefaultKey`.
 * Rejects with the render route's error message; callers surface it.
 */
export async function openLilypondChartAction(
  song: SongSummary,
  deps: LilypondChartDeps,
  rendition: LilypondOpenRendition,
  source: OpenSource,
  catalogIndex?: number,
  catalogTotal?: number,
): Promise<Extract<SongViewerAction, { type: 'OPEN_PDF' }> & { ownsObjectUrl: boolean }> {
  const fileId = song.ly_file_id!;
  // The mirror's copy first (a first open on the switch needs no network);
  // off the switch, or not mirrored yet, Drive's, read once as today.
  const lySource = (await deps.mirroredCore?.(fileId)) ?? await deps.getChartText(fileId);
  const ownKey = extractRefrainKey(lySource);
  if (song.default_key !== ownKey) deps.recordDefaultKey?.(fileId, ownKey);
  const concertKey = rendition.concertKey || ownKey;
  // A Core declares no per-song params: Chart Options shows key, clef, octave
  // and the Layout row, and no song toggles at all, Hide lyrics included. A
  // Drive row that won over its hosted twin (render on device, Drive wins)
  // carries the twin's song options, which the same Core reads.
  const songOptions = song.hosted_twin
    ? {
      availableParams: song.available_params ?? [],
      availableOptions: normalizeAvailableOptions(song.available_options),
      presets: song.presets,
      hasLyrics: song.has_lyrics ?? false,
    }
    : { availableParams: [], availableOptions: null, hasLyrics: false };
  const result = await deps.renderChart({
    title: song.title,
    entry: song,
    chartId: song.chart_id,
    concertKey,
    instrument: rendition.instrument,
    octaveOffset: rendition.octaveOffset,
    params: rendition.params,
    // The engrave's param filter, as rerenderLilypond sends it; it also gates the ly_source route's params.
    availableParams: driveGatingVocabulary({
      available_params: songOptions.availableParams,
      available_options: songOptions.availableOptions,
    }, song.chart_id, deps.catalog ?? []),
    // Off the switch: the ly_source request, with the text already read.
    drive: { fileId, readCore: async () => lySource, baseOctave: catalogBaseOctave(song.chart_id, deps.catalog ?? []) },
    ...(rendition.telemetry ? { telemetry: rendition.telemetry } : {}),
  });
  const metadata: PdfMetadata = {
    songTitle: song.title,
    songID: song.song_id ?? null,
    key: concertKey,
    defaultKey: ownKey,
    clef: rendition.instrument.clef,
    // The render's own marks, as the hosted opens carry them (buildMetadata).
    cached: result.cached,
    generationTimeMs: result.generation_time_ms,
    ...(result.crop ? { crop: result.crop } : {}),
    ...(result.engravedHere ? { engravedHere: true } : {}),
    ...songOptions,
    format: 'lilypond',
    uploaded: false,
    driveLilypond: true,
  };
  return {
    type: 'OPEN_PDF',
    pdfUrl: result.url,
    metadata,
    concertKey,
    octaveOffset: rendition.octaveOffset,
    params: rendition.params,
    source,
    catalogIndex,
    catalogTotal,
    // Whether pdfUrl is this render's own object URL (renderChart's
    // invariant): a site that copies it releases it through releaseOwnedUrl.
    ownsObjectUrl: result.ownsObjectUrl,
  };
}

/** What the reader is told when a tap on a chart opens nothing. */
export const OPEN_FAILED_MESSAGE = "Couldn't open this chart. Try again.";

/** What the reader is told when the open PDF could not be loaded again (a stale page after the app was in the background). */
export const REFRESH_FAILED_MESSAGE = "Couldn't reload this chart. Close and reopen it.";

/** A Browse tap dropped by the re-entry guard is a double tap until the open
 *  it is waiting on has been in flight this long; after that it is a stuck open. */
const STUCK_OPEN_MS = 20_000;

/** How long the setlist write notice stays up (#886). */
const SETLIST_NOTICE_MS = 4000;

/** What goes out to SetlistViewer with a ticket: the ask's true flags and the ticket. Undefined for a plain song change. */
function ticketedOpts(begun: { ticket: number; ask: SongNavAsk } | undefined): SongNavOptions | undefined {
  if (!begun) return undefined;
  return {
    ...(begun.ask.arriveAtEnd ? { arriveAtEnd: true } : {}),
    ...(begun.ask.quietToolbar ? { quietToolbar: true } : {}),
    arrivalTicket: begun.ticket,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------
// Dependencies (injected from App.tsx)
// ---------------------------------------------------------------------------

export interface SongViewerDeps {
  instrument: Instrument | null;
  catalog: SongSummary[];
  navigate: NavigateFunction;
  location: Location;
  addHistoryEntry: (entry: Omit<HistoryEntry, 'timestamp' | 'id'>) => void;
  getPreferredKey: (ref: SongRef, defaultKey: string) => string;
  setPreferredKey: (ref: SongRef, key: string, defaultKey: string) => Promise<void>;
  updateSetlistItem: (
    setlistId: string,
    itemId: string,
    patch: RenditionPatch,
  ) => Promise<void>;
  buildMetadata: (
    songTitle: string,
    key: string,
    result: { cached: boolean; generation_time_ms: number; crop?: import('@/types/pdf').CropBounds; engravedHere?: boolean },
    catalogEntry?: SongSummary | null,
  ) => PdfMetadata;
  /** Shows a render failure the user must see, such as the render route's
   *  422 compile error for a Drive-held LilyPond chart.
   *  Optional so existing harnesses need not pass it. */
  onOpenError?: (message: string) => void;
  /** Shows a plain notice for an open that did not happen through no fault of
   *  the chart: the render route's 403 for a person's own LilyPond file
   *  (lilypondOpenFailureLogic). Without it the notice text goes to `onOpenError`. */
  onOpenNotice?: (text: string) => void;
  /** `v` for the open chart's address (chart import Phase 3, Decision 10 as
   *  amended; App passes songRouteLogic's versionParamFor): null unless the
   *  song has two or more versions on the shelf; then a Drive row's song id
   *  always, a hosted row's when it is not the preferred version. Read when a
   *  navigate runs. Omitted: no address carries `v`. */
  versionParam?: (songID: string | null | undefined) => string | null;
}

// ---------------------------------------------------------------------------
// Return type
// ---------------------------------------------------------------------------

/** openBrowseSong's options for a version swap (chart import Phase 3). */
export interface BrowseOpenOptions {
  /** The address is replaced, not pushed. */
  replaceUrl?: boolean;
  /** A version swap: it takes no re-entry guard and drives no route loading overlay (the viewer shows its own
   *  transition), and `stillWanted`, asked when the render or Drive read returns, drops the open when it says
   *  false (the chart it was meant to replace has closed or another chart opened meanwhile); it then resolves
   *  false. */
  swap?: { stillWanted: () => boolean };
}

export interface UseSongViewerReturn {
  // State
  viewer: ViewerMode | null;
  isTransitioning: boolean;
  isLoadingFromRoute: boolean;
  navigation: SetlistNavigation | null;
  /** The last setlist write outcome, for the viewer toast (#886). */
  setlistNotice: SetlistWriteNotice | null;
  /** Book-style page back: the open chart was reached by paging back, so it opens on its last page. */
  arriveAtEnd: boolean;
  /** The viewer applied (or, following, dropped) `arriveAtEnd`. Stable. */
  consumeArrival: () => void;
  /** A key, pedal or swipe opened the open chart: a viewer that mounts for it starts with its toolbar hidden. */
  quietToolbar: boolean;

  // Open songs
  /** `sourceOverride` lets a caller that is not the Browse grid say where CLOSE
   *  should land — the home launcher (#278) opens catalog songs but wants Esc
   *  to return to `/`, not the catalog address. */
  openFromCatalog: (songIndex: number, sourceOverride?: OpenSource) => Promise<void>;
  /** #404 code review: the one "open this song the way a Browse row/card tap
   *  would" entry point — resolves the user's preferred key itself (or takes
   *  an explicit override for a key-chip tap), drives the same
   *  ROUTE_LOADING_START/END the full-screen loading overlay reads, records
   *  the resulting key as the new preference, and no-ops re-entrantly while
   *  a load from THIS call is already in flight. `sourceOverride`: same
   *  rationale as `openFromCatalog`; wide Home's catalog pane wants CLOSE on `/`
   *  (#1019). Resolves true when a chart was actually opened, false when
   *  the open was refused, failed, or dropped by the re-entry guard (#1019
   *  Phase 4: Home clears its typed query only after a true). `opts`: see
   *  BrowseOpenOptions (a version swap, `switchVersion`). */
  openBrowseSong: (song: SongSummary, explicitKey?: string, sourceOverride?: OpenSource, opts?: BrowseOpenOptions) => Promise<boolean>;
  /** Opens `version` in place of the open chart: the same source (close goes where it would have), the address
   *  replaced, not pushed. */
  switchVersion: (version: SongSummary) => Promise<boolean>;
  /** A version swap is in flight over the open chart. Ends when the version opens, the swap fails, or the open
   *  chart closes or changes, whichever is first. */
  swapping: boolean;
  /** `sourceOverride`: same rationale as `openFromCatalog` — the home
   *  launcher's recents want CLOSE to land back on `/`, not `/history`. */
  openFromHistory: (entry: HistoryEntry, sourceOverride?: OpenSource) => Promise<void>;
  /** Opens the row SongRoute resolved (the version `?v=` names, or the song's
   *  preferred one): the catalog's current row with that song id, else the
   *  row as handed. */
  openFromRoute: (
    entry: SongSummary,
    concertKey: string,
    octaveOffset: number,
    extras?: { lyricsLanguage?: string; tempoBpm?: number; timeSignature?: string },
  ) => Promise<void>;
  openFromSongwriter: (title: string) => Promise<void>;
  openPdfUrl: (url: string, metadata?: PdfMetadata, catalogIndex?: number, sourceOverride?: OpenSource, octaveOffset?: number, params?: Record<string, string | boolean>) => void;
  openBarstock: (song: SongSummary, concertKey: string, sourceOverride?: OpenSource, tempoOverrides?: { bpm: number | null; timeSignature: string | null }) => void;

  // In-viewer mutations
  /** R-1f: canonical entry point for chart-options + key + lyrics + octave
   *  changes. Dispatches UPDATE_RENDITION (history + state patch), then
   *  re-renders the PDF via api.generatePDF and dispatches PDF_REFRESHED.
   *  Awaitable so callers (ChartOptionsModal) can show progress. */
  handleUpdateRendition: (patch: Partial<ChartRendition>) => Promise<void>;
  handleBarstockKeyChange: (newKey: string) => void;
  /** Resolves true when a fresh URL was handed to the viewer, false when the
   *  refresh brought none (the reader has been told, or the chart has closed). */
  handleRefresh: () => Promise<boolean>;
  /** After Edit details: the open uploaded PDF (matched by songID) takes its new title and key. */
  applyPdfDetails: (songID: string, title: string, key: string) => void;
  close: () => void;

  /** #267 P3 chart switcher. `switchToDerivedChart` swaps the open sheet for
   *  the song's derived chord chart at the key the sheet is showing;
   *  `switchToSheet` puts the sheet back. */
  switchToDerivedChart: (chart: DerivedChart) => void;
  switchToSheet: () => void;

  // External integration
  /** `opts` is the committing load's: its `arrivalTicket`, handed back. */
  setSetlistNav: (nav: SetlistNavigation | null, opts?: SongNavOptions) => void;
  setLoadingFromRoute: (loading: boolean) => void;
  /** Render a Drive-held LilyPond setlist item at its overlay (Task 10). A
   *  failure is reported through `onOpenError` unless `report` is false: the
   *  Groove Sync follower passes `report: false`, it shows a failed read in
   *  its own panel. */
  renderLilypondChart: (
    song: SongSummary,
    rendition: { concertKey: string | null; octaveOffset: number; params?: Record<string, string | boolean> },
    opts?: { report?: boolean },
  ) => Promise<{ pdfUrl: string; metadata: PdfMetadata }>;
  /** Read an uploaded PDF setlist item out of the person's storage (#708).
   *  Reports a failure like `renderLilypondChart`, and the Groove Sync
   *  follower passes `report: false` the same way. */
  readUploadedPdf: (song: SongSummary, opts?: { report?: boolean }) => Promise<{ pdfUrl: string; metadata: PdfMetadata }>;
  /** Save offline on a setlist: keep an uploaded PDF setlist item on the device, marked saved.
   *  One save per file at a time: two songs of one PDF share it. Never rejects. */
  saveUploadedPdfOffline: (song: SongSummary) => Promise<'saved' | 'quota' | 'failed'>;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useSongViewer(deps: SongViewerDeps): UseSongViewerReturn {
  const {
    instrument, catalog, navigate, location,
    addHistoryEntry, getPreferredKey, setPreferredKey, updateSetlistItem,
    buildMetadata, onOpenError, onOpenNotice, versionParam,
  } = deps;

  const [state, setState] = useState<SongViewerState>(initialState);

  // Drive-backed chart store, for opening uploaded PDFs (#drv, slice 1 of
  // docs/user-held-data.md). `null` while storage isn't connected.
  const { store, mutate, status: storageStatus } = useStorage();
  // The device's kept copies of uploaded PDFs (Decision 9). null while the
  // render switch is off.
  const mirror = useScoreMirror();

  // External setlist callbacks. Held in a REF, not state: SetlistViewer re-sends
  // them on every parent render (its loadSong identity follows its props), and
  // storing each arrival in state re-rendered App, which re-created those props —
  // the render loop behind the 2026-07-19 "Browse dead after Esc from a setlist
  // song" bug. navigation's closures read the ref at call time, so freshness is
  // preserved without any state churn.
  const setlistCallbacksRef = useRef<{
    onPrevSong: (opts?: SongNavOptions) => void;
    onNextSong: (opts?: SongNavOptions) => void;
  } | null>(null);

  // A song change a viewer asked for by key, pedal or swipe (the book-style
  // page back, the toolbar that stays down): the ticket of one whose chart has
  // not opened yet (songArrivalLogic.ts), and what the setlist's next open
  // redeemed.
  const arrivalRef = useRef<ArrivalTickets>(NO_ARRIVAL);
  const nextOpenAskRef = useRef<SongNavAsk | null>(null);

  /** A previous-song or next-song call. Only an explicit `true` issues a ticket
   *  (songNavAsk): the toolbar's buttons can hand a click event in as `opts`. */
  const beginSongNav = useCallback((opts?: SongNavOptions): { ticket: number; ask: SongNavAsk } | undefined => {
    const ask = songNavAsk(opts);
    if (ask) {
      const { tickets, ticket } = issueArrival(arrivalRef.current, ask);
      arrivalRef.current = tickets;
      return { ticket, ask };
    }
    arrivalRef.current = voidArrival(arrivalRef.current);
    return undefined;
  }, []);

  /** What `ticket` asked, when it is the live one, which is then spent; otherwise nothing. */
  const redeemTicket = useCallback((ticket: number | undefined): SongNavAsk => {
    const { tickets, arriveAtEnd, quietToolbar } = redeemArrival(arrivalRef.current, ticket);
    arrivalRef.current = tickets;
    return { arriveAtEnd, quietToolbar };
  }, []);

  const voidTicket = useCallback((): void => {
    arrivalRef.current = voidArrival(arrivalRef.current);
  }, []);

  // Sync refs for values accessed in callbacks (must be current, not stale from closure).
  // useLayoutEffect fires synchronously after render, before child effects — prevents
  // the race where SongRoute's useEffect reads a stale catalogRef on cold page load.
  const catalogRef = useRef(catalog);
  useLayoutEffect(() => { catalogRef.current = catalog; }, [catalog]);

  const storeRef = useRef(store);
  useLayoutEffect(() => { storeRef.current = store; }, [store]);
  const storageStatusRef = useRef(storageStatus);
  useLayoutEffect(() => { storageStatusRef.current = storageStatus; }, [storageStatus]);
  const mutateRef = useRef(mutate);
  useLayoutEffect(() => { mutateRef.current = mutate; }, [mutate]);

  const mirrorRef = useRef(mirror);
  useLayoutEffect(() => { mirrorRef.current = mirror; }, [mirror]);

  const instrumentRef = useRef(instrument);
  useLayoutEffect(() => { instrumentRef.current = instrument; }, [instrument]);

  const onOpenErrorRef = useRef(onOpenError);
  useLayoutEffect(() => { onOpenErrorRef.current = onOpenError; }, [onOpenError]);
  const onOpenNoticeRef = useRef(onOpenNotice);
  useLayoutEffect(() => { onOpenNoticeRef.current = onOpenNotice; }, [onOpenNotice]);
  const versionParamRef = useRef(versionParam);
  useLayoutEffect(() => { versionParamRef.current = versionParam; }, [versionParam]);

  // A failed draw of a Drive-held LilyPond chart: a plain notice when the
  // server does not draw for this account yet, the danger toast otherwise.
  const reportLilypondFailure = useCallback((error: unknown) => {
    reportLilypondOpenFailure(error, { notice: onOpenNoticeRef.current, danger: onOpenErrorRef.current });
  }, []);

  // #682: Drive files whose own key this mount has already written back, so
  // a chart reopened before the catalog re-lists is not written twice.
  const recordedKeysRef = useRef(new Set<string>());

  // Decision 7: an uploaded PDF with no `mfSha256` gets its hash on its first
  // open. Once per file per mount, fire-and-forget. Through `mutate`, so a
  // successful write bumps the storage version and the shelf re-lists once:
  // the row then carries `chart_sha256`, which Groove Sync matches on.
  const recordedShasRef = useRef(new Set<string>());
  const recordSha256 = useCallback((fileId: string, sha256: string) => {
    if (!storeRef.current || recordedShasRef.current.has(fileId)) return;
    recordedShasRef.current.add(fileId);
    const run = mutateRef.current;
    void Promise.resolve()
      .then(() => run((s) => s.setChartIdentity(fileId, { sha256 })))
      .catch((error) => console.warn(`Could not record the hash of uploaded PDF ${fileId}:`, error));
  }, []);

  // The one read of an uploaded PDF's bytes, at every open site: Drive first,
  // the kept copy when Drive cannot be reached (Decision 9). `version` is the
  // row's chart_sha256. With no copy it rejects with the words for the failure
  // (UploadedPdfNotKeptError), which every open site reports through onOpenError.
  // `title` (keptPdfTitleOf, the same rule Save offline uses) is written on the copy kept.
  const readPdfBlob = useCallback((fileId: string, version?: string, title?: string) =>
    readUploadedPdfBlob({ fileId, version, title }, {
      store: storeRef.current, mirror: mirrorRef.current, recordSha256, storageStatus: storageStatusRef.current,
    }), [recordSha256]);

  // Drive-held LilyPond (Task 10): the storage read and renderChart (the
  // mirror's Core first on the render switch, Task 2.10), bound to the
  // connected store. With no store but the mirror up (the kept listing), the
  // mirror's Core only, as SetlistViewer's prefetch does: Drive's read rejects
  // with the connect sentence and no key is recorded. null with neither.
  const lilypondDeps = useCallback((): LilypondChartDeps | null => {
    const s = storeRef.current;
    if (!s) {
      if (!mirrorRef.current) return null;
      return {
        getChartText: () => Promise.reject(new Error('Connect your storage to open this chart.')),
        renderChart,
        mirroredCore: mirroredCoreText,
        catalog: catalogRef.current,
      };
    }
    return {
      getChartText: (id) => s.getChartText(id),
      renderChart,
      mirroredCore: mirroredCoreText,
      catalog: catalogRef.current,
      // Metadata only, never awaited: a failed write costs the next listing
      // its key, nothing else.
      recordDefaultKey: (fileId, key) => {
        if (recordedKeysRef.current.has(fileId)) return;
        recordedKeysRef.current.add(fileId);
        void Promise.resolve()
          .then(() => s.setChartIdentity(fileId, { defaultKey: key }))
          .catch((error) => console.warn('Could not record the chart\'s key:', error));
      },
    };
  }, []);

  // Opens a Drive-held LilyPond chart for the current player; logs and
  // reports a failure (the route's own message) and rethrows. `report` false:
  // the caller shows the error itself, so no toast.
  const buildLilypondOpen = useCallback(async (
    song: SongSummary,
    rendition: { concertKey: string | null; octaveOffset: number; params?: Record<string, string | boolean> },
    source: OpenSource,
    catalogIndex?: number,
    catalogTotal?: number,
    report = true,
  ) => {
    const d = lilypondDeps();
    const inst = instrumentRef.current;
    try {
      if (!d || !inst) throw new Error('Connect your storage to open this chart.');
      return await openLilypondChartAction(
        song, d, { ...rendition, instrument: inst },
        source, catalogIndex, catalogTotal,
      );
    } catch (error) {
      console.error('Failed to open LilyPond chart:', error);
      if (report) reportLilypondFailure(error);
      throw error;
    }
  }, [lilypondDeps, reportLilypondFailure]);

  // Re-render the open Drive-held LilyPond chart at `rendition` (key change,
  // octave change, stale blob URL) through renderChart: engraved here from the
  // mirror on the switch, else the ly_source route, which re-reads the Core
  // (the route keeps nothing and neither do we). Returns the new object URL.
  // `report` false: the caller (Chart Options) shows the error itself, so no toast.
  const rerenderLilypond = useCallback(async (metadata: PdfMetadata, rendition: ChartRendition, report = true): Promise<string> => {
    try {
      const d = lilypondDeps();
      const inst = instrumentRef.current;
      if (!d || !inst) throw new Error('Connect your storage to open this chart.');
      const entry = catalogRef.current.find((sg) => sg.song_id === metadata.songID);
      // Invariant (catalogMergeLogic.storedChartToSummary): a `drv:` song id is
      // `drv:<the Core's Drive file id>`, so the fallback names the same file.
      const fileId = entry?.ly_file_id ?? driveFileIdOf(metadata.songID) ?? undefined;
      if (!fileId) throw new Error('This chart is no longer in your storage.');
      const result = await renderChart({
        title: metadata.songTitle,
        entry,
        chartId: entry?.chart_id,
        concertKey: rendition.concertKey,
        instrument: inst,
        octaveOffset: rendition.octaveOffset,
        params: renditionToGenerateParams(rendition),
        // A Core declares no per-song params (the open's metadata says []): the vocabulary then comes from Eric's hosted row of the chart.
        availableParams: driveGatingVocabulary({
          available_params: metadata.availableParams,
          available_options: metadata.availableOptions,
        }, entry?.chart_id, catalogRef.current),
        drive: {
          fileId,
          readCore: () => d.getChartText(fileId),
          baseOctave: catalogBaseOctave(entry?.chart_id, catalogRef.current),
        },
      });
      return result.url;
    } catch (error) {
      console.error('Failed to render LilyPond chart:', error);
      if (report) reportLilypondFailure(error);
      throw error;
    }
  }, [lilypondDeps, reportLilypondFailure]);

  // SetlistViewer's open path for a Drive-held LilyPond item: render at the
  // item's overlay and hand back the URL + metadata; the setlist commits its
  // selection and opens through onOpenPdfUrl, as it does for catalog songs.
  // `report` false (the Groove Sync follower): no toast, the caller shows it.
  const renderLilypondChart = useCallback(async (
    song: SongSummary,
    rendition: { concertKey: string | null; octaveOffset: number; params?: Record<string, string | boolean> },
    opts?: { report?: boolean },
  ): Promise<{ pdfUrl: string; metadata: PdfMetadata }> => {
    const built = await buildLilypondOpen(song, rendition, { from: 'catalog', catalogIndex: 0 }, undefined, undefined, opts?.report ?? true);
    return { pdfUrl: built.pdfUrl, metadata: built.metadata };
  }, [buildLilypondOpen]);

  // SetlistViewer's open path for an uploaded PDF item (#708): the blob out
  // of the person's own storage, handed back the same way. Logs and reports a
  // failure and rethrows, like buildLilypondOpen; `report` false skips the
  // report the same way.
  const readUploadedPdf = useCallback(async (song: SongSummary, opts?: { report?: boolean }): Promise<{ pdfUrl: string; metadata: PdfMetadata }> => {
    try {
      const built = await openUploadedPdfAction(song, (id) => readPdfBlob(id, song.chart_sha256 ?? undefined, keptPdfTitleOf(song)), { from: 'catalog', catalogIndex: 0 });
      return { pdfUrl: built.pdfUrl, metadata: built.metadata };
    } catch (error) {
      console.error('Failed to open uploaded chart:', error);
      if (opts?.report ?? true) onOpenErrorRef.current?.(errorMessage(error));
      throw error;
    }
  }, [readPdfBlob]);

  // Save offline on a setlist: the PDF kept on the device under its file's title (a
  // collection's, for one of its songs), marked saved. The songs of one PDF in the
  // same run share one save, so the file is read from Drive once.
  const pdfSavesInFlight = useRef(new Map<string, Promise<'saved' | 'quota' | 'failed'>>());
  const saveUploadedPdfOffline = useCallback((song: SongSummary): Promise<'saved' | 'quota' | 'failed'> => {
    const fileId = song.pdf_file_id;
    if (!fileId) return Promise.resolve('failed');
    const inFlight = pdfSavesInFlight.current.get(fileId);
    if (inFlight) return inFlight;
    const run: Promise<'saved' | 'quota' | 'failed'> = saveUploadedPdf(
      { fileId, version: song.chart_sha256 ?? undefined },
      keptPdfTitleOf(song),
      { store: storeRef.current, mirror: mirrorRef.current },
    ).finally(() => {
      if (pdfSavesInFlight.current.get(fileId) === run) pdfSavesInFlight.current.delete(fileId);
    });
    pdfSavesInFlight.current.set(fileId, run);
    return run;
  }, []);

  // Sync ref for setlistInfo — needed because openPdfUrl/openBarstock may be called
  // immediately after setSetlistNav, before React flushes the state update.
  const setlistInfoRef = useRef(state.setlistInfo);
  useLayoutEffect(() => { setlistInfoRef.current = state.setlistInfo; }, [state.setlistInfo]);
  // How the open chart was opened: a version swap opens the next one the same way.
  const sourceRef = useRef(state.source);
  useLayoutEffect(() => { sourceRef.current = state.source; }, [state.source]);
  // Goes up, synchronously at dispatch, whenever a chart opens or closes
  // (changesOpenChart). A version swap started under one value lands only if it
  // is still the same when its render or Drive read returns.
  const openEpochRef = useRef(0);
  const [swapping, setSwapping] = useState(false);

  // Flag to suppress the browser-back detection effect after an intentional CLOSE navigation
  const closingRef = useRef(false);

  // REGENERATE_PDF (below) has to dispatch PDF_REFRESHED when its render
  // lands, but the executor is defined above dispatchAction. The ref breaks
  // that cycle; effects run in a microtask after the dispatch that produced
  // them, so it is always populated by the time one reads it.
  const dispatchActionRef = useRef<((action: SongViewerAction) => void) | null>(null);

  // #404 code review: re-entry guard for openBrowseSong — a second Return
  // press (or double-tap) while a generatePDF call from THIS function is
  // already in flight must not fire a second generate + setPreferredKey.
  const browseOpenInFlightRef = useRef(false);
  const browseOpenStartedAtRef = useRef(0);

  // -----------------------------------------------------------------------
  // Side effect executor
  // -----------------------------------------------------------------------

  // #886: one notice at a time, replaced by the next, cleared after 4 s, on
  // close, or when another chart opens.
  const [setlistNotice, setSetlistNotice] = useState<SetlistWriteNotice | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearSetlistNotice = useCallback(() => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = null;
    setSetlistNotice(null);
  }, []);
  const showSetlistNotice = useCallback((notice: Omit<SetlistWriteNotice, 'at'>) => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    setSetlistNotice({ ...notice, at: Date.now() });
    noticeTimerRef.current = setTimeout(() => {
      noticeTimerRef.current = null;
      setSetlistNotice(null);
    }, SETLIST_NOTICE_MS);
  }, []);
  useEffect(() => () => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
  }, []);

  const executeSideEffects = useCallback((effects: SongViewerSideEffect[]) => {
    for (const effect of effects) {
      switch (effect.type) {
        case 'NAVIGATE_TO_SONG': {
          const path = `/song/${effect.slug}${withVersionParam(effect.keyParam, versionParamRef.current?.(effect.songID) ?? null)}`;
          navigate(path, { replace: effect.replace });
          break;
        }
        case 'NAVIGATE_TO_PATH': {
          navigate(effect.path, { replace: true });
          break;
        }
        case 'REVOKE_OBJECT_URL': {
          URL.revokeObjectURL(effect.url);
          break;
        }
        case 'SAVE_PREFERRED_KEY': {
          // Sparse-clear baseline is the SONG's catalog default, unchanged by
          // #300. On a book-bound setlist that means picking a key equal to
          // the catalog default clears the entry, and picking the book's own
          // edition key stores one whenever the book differs from the default
          // — an entry that resolves to the same key the item already shows.
          // Deliberate: one baseline for the whole app is worth more than a
          // context-dependent one, and a redundant entry is inert. The cost is
          // the mirror case — on a book whose edition key differs from the
          // catalog default, choosing the catalog default stores nothing and
          // the read falls back to the edition key. Flagged, not fixed here:
          // the fix is a book-aware baseline, which is a #300 design decision.
          const resolved = resolveCatalogEntry(catalogRef.current, { songTitle: effect.songTitle });
          setPreferredKey({ songID: resolved?.song_id, title: effect.songTitle }, effect.newKey, effect.defaultKey).catch(console.error);
          break;
        }
        case 'PERSIST_SETLIST_RENDITION': {
          // Fix 4: one executor for every rendition write to a setlist item.
          // The reducer already applied the owner (B1) and book-bound (#300)
          // gates when it chose `fields`; this writes exactly those fields.
          const patch = encodeSetlistItemPatch(effect.rendition, effect.fields);
          if (Object.keys(patch).length === 0) break;
          // The names ride on the effect (captured by the reducer), so a late
          // settle still names the setlist and song the write was for,
          // whatever is open by then. A write that went through with the key
          // withheld (book-bound, #300) ends on book-held, not "Updated".
          const songTitle = effect.rendition.title;
          const setlistName = effect.setlistName;
          const keyHeld = !!effect.keyHeld;
          // #888: offline, updateDoc never settles until reconnect. After 2 s
          // say the change is held on this device; the late "Updated" toast
          // shows only if the same setlist item is still open.
          const { setlistId, itemId } = effect;
          void trackSetlistItemWrite({
            write: updateSetlistItem(setlistId, itemId, patch),
            isOnline: () => navigator.onLine,
            stillOpen: () => {
              const info = setlistInfoRef.current;
              return !!info && info.setlistId === setlistId && info.itemId === itemId;
            },
            onOffline: () => showSetlistNotice({ outcome: 'offline', songTitle, setlistName }),
            onSaved: () => showSetlistNotice({ outcome: keyHeld ? 'book-held' : 'saved', songTitle, setlistName }),
            onFailed: (err) => {
              console.error(err);
              showSetlistNotice({
                outcome: 'failed',
                songTitle,
                setlistName,
                reason: describeSetlistWriteFailure(err, 'update'),
              });
            },
          });
          break;
        }
        case 'SETLIST_WRITE_NOTICE': {
          showSetlistNotice({
            outcome: effect.outcome,
            songTitle: effect.songTitle,
            setlistName: effect.setlistName,
            ownerName: effect.ownerName,
          });
          break;
        }
        case 'ADD_HISTORY_ENTRY': {
          const inst = instrumentRef.current;
          if (inst) {
            // Entry + beacon shape live in one pure helper shared with the
            // Groove Sync follower (#367), which records views without going
            // through this hook. The catalog lookup there captures the stable
            // songID at view time (#88) so the row survives a later rename.
            const { entry, beacon } = buildSongViewRecord(effect, inst.id, catalogRef.current);
            addHistoryEntry(entry);
            // User-held charts never reach our telemetry (docs/user-held-data.md).
            // Two independent signals, either suppresses: the songID (the
            // resolved row's, which resolves the opened chart's own id first;
            // when the catalog is empty at view time it is null, so the
            // effect's own id stands in) and the viewer's own uploaded flag,
            // threaded through the effect from the reducer
            // (songViewerReducer.ts) so it can't be stale.
            if (capabilitiesOf(holdingKindOfView({ songID: entry.songID ?? effect.songID, uploaded: effect.uploaded })).telemetry) {
              sendTelemetry('song_open', beacon);
            }
          }
          break;
        }
        case 'REGENERATE_PDF': {
          // #240 PR 4: the key moved on the derived chord chart, so the sheet
          // we just switched back to still shows the old render. Same call
          // handleUpdateRendition makes.
          const inst = instrumentRef.current;
          if (!inst) break;
          const { rendition } = effect;
          renderChart({
            title: effect.songTitle,
            concertKey: rendition.concertKey,
            instrument: inst,
            octaveOffset: rendition.octaveOffset || undefined,
            params: renditionToGenerateParams(rendition),
            availableParams: allowedParamsForSong({
              available_params: effect.availableParams,
              available_options: effect.availableOptions,
            }),
            telemetry: { source: 'switch' },
          })
            .then(result => dispatchActionRef.current?.({
              type: 'PDF_REFRESHED', newUrl: result.url, songTitle: effect.songTitle, songID: effect.songID ?? null,
              ...(result.engravedHere ? { engravedHere: true } : {}),
            }))
            .catch(error => console.error('Failed to regenerate PDF for the returning sheet:', error));
          break;
        }
      }
    }
  }, [navigate, setPreferredKey, updateSetlistItem, addHistoryEntry, showSetlistNotice]);

  // -----------------------------------------------------------------------
  // Dispatch
  // -----------------------------------------------------------------------

  const dispatchAction = useCallback((action: SongViewerAction) => {
    // React StrictMode invokes setState updaters twice in dev to surface
    // impure code. Naïvely scheduling effects from inside the updater fires
    // the side effects twice (visible as duplicate history rows). Gate via
    // a per-dispatch latch so the microtask is queued exactly once even when
    // the updater runs twice. setState updates state across both runs as
    // normal — the latch only deduplicates the side-effect scheduling.
    const dispatchScope: { scheduled: boolean } = { scheduled: false };
    // Before setState: the breadcrumb has to be down before the viewer mounts.
    if (action.type.startsWith('OPEN_') || action.type === 'CLOSE') clearSetlistNotice();
    const barstock = barstockOpenOf(action);
    if (barstock) beginBarstockOpen(barstock);
    if (changesOpenChart(action)) {
      openEpochRef.current += 1;
      // A swap in flight is over for the chart on screen, whatever its read does later.
      setSwapping(false);
      // Every open, close and chart switch ends a page-back still in flight.
      voidTicket();
    }
    setState(prev => {
      const { state: newState, effects } = songViewerReducer(prev, action);
      if (!dispatchScope.scheduled && effects.length > 0) {
        dispatchScope.scheduled = true;
        queueMicrotask(() => executeSideEffects(effects));
      }
      return newState;
    });
  }, [executeSideEffects, clearSetlistNotice, voidTicket]);

  useLayoutEffect(() => { dispatchActionRef.current = dispatchAction; }, [dispatchAction]);

  // A tap that opens nothing leaves a trace: a message for the reader and a
  // report for us. These returns used to be silent.
  const bailOut = useCallback((reason: string, detail: string) => {
    reportHandledError(`Chart open bailed out: ${reason}`, detail);
    onOpenErrorRef.current?.(OPEN_FAILED_MESSAGE);
  }, []);

  // -----------------------------------------------------------------------
  // Barstock helper (shared across open methods)
  // -----------------------------------------------------------------------

  const buildBarstockAction = useCallback((
    song: SongSummary,
    concertKey: string,
    source: OpenSource,
    catalogIndex?: number,
    catalogTotal?: number,
    tempoOverrides?: { bpm: number | null; timeSignature: string | null },
  ): Extract<SongViewerAction, { type: 'OPEN_BARSTOCK' }> => {
    const { defaultKey: chartDefaultKey, viewKey: displayKey } = resolveBarstockKeys(song, concertKey);

    return {
      type: 'OPEN_BARSTOCK',
      chartContent: song.chart_content || '',
      songTitle: song.title,
      songID: song.song_id,
      defaultKey: chartDefaultKey,
      viewKey: displayKey,
      concertKey,
      tempoBpm: tempoOverrides?.bpm ?? song.tempo_bpm ?? null,
      tempoStyle: song.tempo_style ?? null,
      tempoSource: song.tempo_source ?? null,
      timeSignature: tempoOverrides?.timeSignature ?? song.time_signature ?? null,
      composer: song.composer ?? null,
      ownerId: song.owner_id,
      source,
      catalogIndex,
      catalogTotal,
    };
  }, []);

  // -----------------------------------------------------------------------
  // Open methods
  // -----------------------------------------------------------------------

  const openFromCatalog = useCallback(async (songIndex: number, sourceOverride?: OpenSource) => {
    const inst = instrumentRef.current;
    const cat = catalogRef.current;
    if (!inst || cat.length === 0) return;

    const song = cat[songIndex];
    if (!song) return;

    const source: OpenSource = sourceOverride ?? { from: 'catalog', catalogIndex: songIndex };

    if (isBarstockSong(song)) {
      dispatchAction(buildBarstockAction(song, song.default_key, source, songIndex, cat.length));
      return;
    }

    if (isUploadedPdfSong(song)) {
      dispatchAction({ type: 'ROUTE_LOADING_START' });
      try {
        dispatchAction(await openUploadedPdfAction(song, (id) => readPdfBlob(id, song.chart_sha256 ?? undefined, keptPdfTitleOf(song)), source, songIndex, cat.length));
      } catch (error) {
        console.error('Failed to open uploaded chart:', error);
        onOpenErrorRef.current?.(errorMessage(error));
        dispatchAction({ type: 'ROUTE_LOADING_END' });
      }
      return;
    }

    if (isDriveLilypondSong(song)) {
      dispatchAction({ type: 'ROUTE_LOADING_START' });
      try {
        dispatchAction(await buildLilypondOpen(song, { concertKey: null, octaveOffset: 0 }, source, songIndex, cat.length));
      } catch {
        dispatchAction({ type: 'ROUTE_LOADING_END' });
      }
      return;
    }

    dispatchAction({ type: 'ROUTE_LOADING_START' });
    try {
      const result = await renderChart({
        title: song.title, entry: song, concertKey: song.default_key,
        instrument: inst,
        octaveOffset: undefined, params: undefined, availableParams: allowedParamsForSong(song),
      });
      const metadata = buildMetadata(song.title, song.default_key, result, song);
      dispatchAction({
        type: 'OPEN_PDF',
        pdfUrl: result.url,
        metadata,
        concertKey: song.default_key,
        source,
        catalogIndex: songIndex,
        catalogTotal: cat.length,
      });
    } catch (error) {
      console.error('Failed to open song from catalog:', error);
      dispatchAction({ type: 'ROUTE_LOADING_END' });
    }
  }, [dispatchAction, buildBarstockAction, buildMetadata, buildLilypondOpen, readPdfBlob]);

  const openFromHistory = useCallback(async (entry: HistoryEntry, sourceOverride?: OpenSource) => {
    const inst = instrumentRef.current;
    const cat = catalogRef.current;
    // #293/#288: /history is interactive before the catalog fetch lands. An
    // empty catalog here isn't "song not in the catalog" — resolveCatalogEntry
    // would just return undefined and this falls through to a title-only,
    // catalog-less open (wrong songID resolution, wrong-format assumptions).
    // Same "wait, don't degrade" posture as SongRoute's catalog.length===0
    // guard; the caller (a history-row click) simply does nothing yet.
    if (!inst || cat.length === 0) return;

    const source: OpenSource = sourceOverride ?? { from: 'history' };
    // songID-first (#88): a renamed song still resolves via its stored songID;
    // render against the resolved canonical title so the reopen doesn't dangle.
    const catalogEntry = resolveCatalogEntry(cat, entry);
    const songTitle = catalogEntry?.title ?? entry.songTitle;

    const r = entry.chartRendition;
    const concertKey = r.concertKey;
    const octaveOffset = r.octaveOffset;

    // Fix: check if song is barstock before calling generatePDF
    if (catalogEntry && isBarstockSong(catalogEntry)) {
      const catalogIndex = cat.indexOf(catalogEntry);
      // Leak 8: a history row's tempo/time signature is part of the recipe,
      // exactly as the PDF branch below applies it (applyTempoOverrideToMetadata).
      const tempoOverrides = (r.tempoBpm !== undefined || r.timeSignature !== undefined)
        ? { bpm: r.tempoBpm ?? null, timeSignature: r.timeSignature ?? null }
        : undefined;
      dispatchAction(buildBarstockAction(
        catalogEntry, concertKey, source,
        catalogIndex >= 0 ? catalogIndex : undefined, cat.length,
        tempoOverrides,
      ));
      return;
    }

    if (catalogEntry && isUploadedPdfSong(catalogEntry)) {
      const catalogIndex = cat.indexOf(catalogEntry);
      dispatchAction({ type: 'ROUTE_LOADING_START' });
      try {
        dispatchAction(await openUploadedPdfAction(
          catalogEntry, (id) => readPdfBlob(id, catalogEntry.chart_sha256 ?? undefined, keptPdfTitleOf(catalogEntry)), source,
          catalogIndex >= 0 ? catalogIndex : undefined, cat.length,
        ));
      } catch (error) {
        console.error('Failed to open uploaded chart:', error);
        onOpenErrorRef.current?.(errorMessage(error));
        dispatchAction({ type: 'ROUTE_LOADING_END' });
      }
      return;
    }

    if (catalogEntry && isDriveLilypondSong(catalogEntry)) {
      const catalogIndex = cat.indexOf(catalogEntry);
      dispatchAction({ type: 'ROUTE_LOADING_START' });
      try {
        dispatchAction(await buildLilypondOpen(
          catalogEntry,
          { concertKey: concertKey || null, octaveOffset: octaveOffset || 0, params: renditionToGenerateParams(r) },
          source, catalogIndex >= 0 ? catalogIndex : undefined, cat.length,
        ));
      } catch {
        dispatchAction({ type: 'ROUTE_LOADING_END' });
      }
      return;
    }

    // Bug B fix (2026-05-08): forward rendition options + lyricsLanguage to
    // the backend so re-open from history reproduces the recipe rather than
    // silently falling back to the chart's defaults.
    const params = renditionToGenerateParams(r);

    dispatchAction({ type: 'ROUTE_LOADING_START' });
    try {
      const result = await renderChart({
        title: songTitle, entry: catalogEntry ?? undefined, concertKey,
        instrument: inst,
        octaveOffset,
        params,
        availableParams: allowedParamsForSong(catalogEntry),
      });
      const baseMetadata = buildMetadata(songTitle, concertKey, result, catalogEntry);
      // R-0.2: a recorded history entry's tempo/time-sig is part of the recipe
      // the user saved. Override the catalog defaults so the metronome restores
      // the value the user was last using. Falls through to catalog when the
      // rendition didn't capture them (older entries, or songs where tempo was
      // never touched).
      const metadata = applyTempoOverrideToMetadata(baseMetadata, {
        tempoBpm: r.tempoBpm,
        timeSignature: r.timeSignature,
      });
      dispatchAction({
        type: 'OPEN_PDF',
        pdfUrl: result.url,
        metadata,
        concertKey,
        octaveOffset,
        params,
        source,
      });
    } catch (error) {
      console.error('Failed to open song from history:', error);
      dispatchAction({ type: 'ROUTE_LOADING_END' });
    }
  }, [dispatchAction, buildBarstockAction, buildMetadata, buildLilypondOpen, readPdfBlob]);

  const openFromRoute = useCallback(async (
    entry: SongSummary,
    concertKey: string,
    octaveOffset: number,
    extras?: { lyricsLanguage?: string; tempoBpm?: number; timeSignature?: string },
  ) => {
    const inst = instrumentRef.current;
    const cat = catalogRef.current;
    if (!inst) return;

    const source: OpenSource = { from: 'route' };
    // Chart import Phase 3: two versions of one song share a title, so the
    // route hands the row it resolved, matched here by song id.
    // A song of a PDF with many songs by its entry id, whatever form its song id has.
    const catalogEntry = sameShelfRow(cat, entry) ?? entry;

    if (isBarstockSong(catalogEntry)) {
      const catalogIndex = cat.indexOf(catalogEntry);
      const tempoOverrides = (extras?.tempoBpm !== undefined || extras?.timeSignature !== undefined)
        ? { bpm: extras?.tempoBpm ?? null, timeSignature: extras?.timeSignature ?? null }
        : undefined;
      dispatchAction(buildBarstockAction(
        catalogEntry, concertKey, source,
        catalogIndex >= 0 ? catalogIndex : undefined, cat.length,
        tempoOverrides,
      ));
      dispatchAction({ type: 'ROUTE_LOADING_END' });
      return;
    }

    if (isUploadedPdfSong(catalogEntry)) {
      const catalogIndex = cat.indexOf(catalogEntry);
      try {
        dispatchAction(await openUploadedPdfAction(
          catalogEntry, (id) => readPdfBlob(id, catalogEntry.chart_sha256 ?? undefined, keptPdfTitleOf(catalogEntry)), source,
          catalogIndex >= 0 ? catalogIndex : undefined, cat.length,
        ));
      } catch (error) {
        console.error('Failed to open uploaded chart from route:', error);
        onOpenErrorRef.current?.(errorMessage(error));
        dispatchAction({ type: 'ROUTE_LOADING_END' });
        navigate(CATALOG_ADDRESS, { replace: true });
      }
      return;
    }

    if (isDriveLilypondSong(catalogEntry)) {
      const catalogIndex = cat.indexOf(catalogEntry);
      // SongRoute passes '' when the URL names no key (the summary's
      // default_key is a placeholder), so the chart opens at its own key.
      const params = extras?.lyricsLanguage ? { lyricsLanguage: extras.lyricsLanguage } : undefined;
      try {
        dispatchAction(await buildLilypondOpen(
          catalogEntry, { concertKey: concertKey || null, octaveOffset: octaveOffset || 0, params }, source,
          catalogIndex >= 0 ? catalogIndex : undefined, cat.length,
        ));
      } catch {
        dispatchAction({ type: 'ROUTE_LOADING_END' });
        navigate(CATALOG_ADDRESS, { replace: true });
      }
      return;
    }

    // URL primitives → generatePDF params. Lyrics-language flows through;
    // tempo/ts override the metadata that lands on the viewer (they don't
    // affect the LilyPond render itself).
    const apiParams: Record<string, string | boolean> | undefined =
      extras?.lyricsLanguage ? { lyricsLanguage: extras.lyricsLanguage } : undefined;

    try {
      const result = await renderChart({
        title: catalogEntry.title, entry: catalogEntry, concertKey,
        instrument: inst,
        octaveOffset,
        params: apiParams,
        availableParams: allowedParamsForSong(catalogEntry),
      });
      const baseMetadata = buildMetadata(catalogEntry.title, concertKey, result, catalogEntry);
      const metadata = applyTempoOverrideToMetadata(baseMetadata, {
        tempoBpm: extras?.tempoBpm,
        timeSignature: extras?.timeSignature,
      });

      const catalogIndex = cat.indexOf(catalogEntry);
      const urlPrimitives = (extras?.tempoBpm !== undefined || extras?.timeSignature !== undefined)
        ? { tempoBpm: extras?.tempoBpm, timeSignature: extras?.timeSignature }
        : undefined;
      dispatchAction({
        type: 'OPEN_PDF',
        pdfUrl: result.url,
        metadata,
        concertKey,
        octaveOffset,
        params: apiParams,
        urlPrimitives,
        source,
        catalogIndex: catalogIndex >= 0 ? catalogIndex : undefined,
        catalogTotal: cat.length,
      });
    } catch (error) {
      console.error('Failed to open song from route:', error);
      dispatchAction({ type: 'ROUTE_LOADING_END' });
      navigate(CATALOG_ADDRESS, { replace: true });
    }
  }, [dispatchAction, buildBarstockAction, buildMetadata, navigate, buildLilypondOpen, readPdfBlob]);

  const openFromSongwriter = useCallback(async (title: string) => {
    const inst = instrumentRef.current;
    const cat = catalogRef.current;
    if (!inst) return;

    const source: OpenSource = { from: 'songwriter' };
    const catalogEntry = cat.find(s => s.title === title);

    if (catalogEntry && isBarstockSong(catalogEntry)) {
      dispatchAction(buildBarstockAction(catalogEntry, catalogEntry.default_key, source));
      return;
    }

    dispatchAction({ type: 'ROUTE_LOADING_START' });
    try {
      const result = await renderChart({
        title, entry: catalogEntry ?? undefined, concertKey: 'c',
        instrument: inst,
        octaveOffset: undefined, params: undefined, availableParams: allowedParamsForSong(catalogEntry),
      });
      const metadata = buildMetadata(title, 'c', result, catalogEntry);
      dispatchAction({
        type: 'OPEN_PDF',
        pdfUrl: result.url,
        metadata,
        concertKey: 'c',
        source,
      });
    } catch (error) {
      console.error('Failed to open song from songwriter:', error);
      dispatchAction({ type: 'ROUTE_LOADING_END' });
    }
  }, [dispatchAction, buildBarstockAction, buildMetadata]);

  // `opts` is openBrowseSong's (a version swap replaces the address); the hook's callers never pass it.
  const openPdfUrl = useCallback((url: string, metadata?: PdfMetadata, catalogIndex?: number, sourceOverride?: OpenSource, octaveOffset?: number, params?: Record<string, string | boolean>, opts?: { replaceUrl?: boolean }) => {
    const ask = nextOpenAskRef.current;
    nextOpenAskRef.current = null;
    const cat = catalogRef.current;
    const slInfo = setlistInfoRef.current;
    // Also check URL path — SetlistViewer calls onOpenPdfUrl before onSetlistNav
    const onSetlistRoute = location.pathname.startsWith('/setlist/');

    // Auto-detect catalog index if not provided and not in setlist mode
    let effectiveCatalogIndex = catalogIndex;
    if (effectiveCatalogIndex === undefined && !slInfo && !onSetlistRoute && metadata?.songTitle && cat.length > 0) {
      const foundIndex = catalogIndexForOpen(cat, metadata);
      if (foundIndex >= 0) {
        effectiveCatalogIndex = foundIndex;
      }
    }

    // Use explicit source if provided, otherwise determine from context
    const source = resolveViewerSource({
      sourceOverride,
      setlistInfo: slInfo,
      onSetlistRoute,
      catalogIndex: effectiveCatalogIndex,
    });

    dispatchAction({
      type: 'OPEN_PDF',
      pdfUrl: url,
      metadata: metadata || {
        songTitle: 'Unknown',
        key: 'c',
        defaultKey: 'c',
        clef: 'treble',
        cached: false,
        generationTimeMs: 0,
      },
      concertKey: metadata?.key || 'c',
      octaveOffset,
      // Only when the caller has params (a setlist open): leaving the key off
      // keeps the reducer's metadata fallback for every other caller.
      ...(params !== undefined ? { params } : {}),
      source,
      catalogIndex: effectiveCatalogIndex,
      catalogTotal: cat.length,
      ...(opts?.replaceUrl ? { replaceUrl: true } : {}),
      ...(ask?.arriveAtEnd ? { arriveAtEnd: true } : {}),
      ...(ask?.quietToolbar ? { quietToolbar: true } : {}),
    });
  }, [dispatchAction, location.pathname]);

  // `opts`: as on openPdfUrl.
  const openBarstock = useCallback((song: SongSummary, concertKey: string, sourceOverride?: OpenSource, tempoOverrides?: { bpm: number | null; timeSignature: string | null }, opts?: { replaceUrl?: boolean }) => {
    const ask = nextOpenAskRef.current;
    nextOpenAskRef.current = null;
    if (!song.chart_content) {
      bailOut('no chart text', `format: ${song.format}`);
      return false;
    }
    const cat = catalogRef.current;
    const catalogIndex = cat.indexOf(song);
    const slInfo = setlistInfoRef.current;
    const onSetlistRoute = location.pathname.startsWith('/setlist/');

    // Use explicit source if provided, otherwise determine from context
    const source = resolveViewerSource({
      sourceOverride,
      setlistInfo: slInfo,
      onSetlistRoute,
      catalogIndex: catalogIndex >= 0 ? catalogIndex : undefined,
    });

    const action = buildBarstockAction(
      song, concertKey, source,
      catalogIndex >= 0 ? catalogIndex : undefined,
      cat.length,
      tempoOverrides,
    );
    dispatchAction({
      ...action,
      ...(opts?.replaceUrl ? { replaceUrl: true } : {}),
      ...(ask?.arriveAtEnd ? { arriveAtEnd: true } : {}),
      ...(ask?.quietToolbar ? { quietToolbar: true } : {}),
    });
    return true;
  }, [dispatchAction, buildBarstockAction, bailOut, location.pathname]);

  // #404 code review: the one "open this song the way a Browse row/card tap
  // would" entry point. Resolves the preferred key itself (an explicit
  // `explicitKey` — a key-chip tap — skips that lookup), drives the same
  // ROUTE_LOADING_START/END the full-screen loading overlay reads, and
  // records the key it opened at as the new preference. Both a card's own
  // tap and the Browse search box's Return-on-single-match path (#404) call
  // this, so they can never diverge on which key or which handler opens the
  // chart, and neither can duplicate the preferred-key resolution.
  const openBrowseSong = useCallback(async (song: SongSummary, explicitKey?: string, sourceOverride?: OpenSource, opts?: BrowseOpenOptions) => {
    const inst = instrumentRef.current;
    const swap = opts?.swap;
    // A Browse open takes the re-entry guard and drives the route loading
    // overlay. A version swap does neither: the viewer shows its own transition
    // over the open chart, and a swap left in flight by a close (a stalled Drive
    // read) must not hold the guard or the overlay over the next open.
    const beginOpen = () => {
      if (swap) return;
      browseOpenInFlightRef.current = true;
      browseOpenStartedAtRef.current = Date.now();
      dispatchAction({ type: 'ROUTE_LOADING_START' });
    };
    const failOpen = () => { if (!swap) dispatchAction({ type: 'ROUTE_LOADING_END' }); };
    const settleOpen = () => { if (!swap) browseOpenInFlightRef.current = false; };
    // A swap whose chart was closed, or replaced by another, while it was in
    // flight lands nowhere: its URL is released. It started no loading, so it
    // ends none (a route open since may be loading).
    const abandoned = (url: string, ownedHere: boolean): boolean => {
      if (!swap || swap.stillWanted()) return false;
      if (ownedHere && url.startsWith('blob:')) URL.revokeObjectURL(url);
      return true;
    };
    if (!inst) {
      bailOut('no instrument', `format: ${song.format ?? 'standard'}`);
      return false;
    }
    // Re-entry guard: a second Return/tap while a load from this function is
    // already in flight must not fire a second generate + setPreferredKey.
    if (!swap && browseOpenInFlightRef.current) {
      const waitedMs = Date.now() - browseOpenStartedAtRef.current;
      if (waitedMs > STUCK_OPEN_MS) bailOut('an earlier open never finished', `waitedMs: ${waitedMs}`);
      return false;
    }
    const navigation = { replaceUrl: opts?.replaceUrl };

    if (isDriveLilypondSong(song)) {
      // The summary's default_key is a placeholder; with no stored preference
      // ('' here) the chart opens at the Core's own key. The opened key is
      // recorded against that own key, the same sparse baseline the viewer's
      // SAVE_PREFERRED_KEY uses (metadata.defaultKey).
      const ref: SongRef = { songID: song.song_id, title: song.title };
      const preferred = explicitKey ?? getPreferredKey(ref, '');
      beginOpen();
      try {
        // catalogIndex/catalogTotal are throwaways, as for an uploaded PDF:
        // openPdfUrl resolves the real context.
        const built = await buildLilypondOpen(song, { concertKey: preferred || null, octaveOffset: 0 }, { from: 'catalog', catalogIndex: 0 });
        if (abandoned(built.pdfUrl, true)) return false;
        openPdfUrl(built.pdfUrl, built.metadata, undefined, sourceOverride, undefined, undefined, navigation);
        setPreferredKey(ref, built.concertKey, built.metadata.defaultKey).catch(console.error);
        return true;
      } catch {
        failOpen();
        return false;
      } finally {
        settleOpen();
      }
    }

    const standardKey = song.default_key || 'c';
    const songRef: SongRef = { songID: song.song_id, title: song.title };
    const concertKey = explicitKey ?? getPreferredKey(songRef, standardKey);

    if (isBarstockSong(song)) {
      const opened = openBarstock(song, concertKey, sourceOverride, undefined, navigation);
      if (opened) setPreferredKey(songRef, concertKey, standardKey).catch(console.error);
      return opened;
    }

    if (isUploadedPdfSong(song)) {
      beginOpen();
      try {
        // No transposition or key choice for an uploaded PDF (#drv) — the
        // catalogIndex/catalogTotal here are throwaways; openPdfUrl resolves
        // the real ones (setlist / catalog context) the same way the standard
        // branch below does via its own openPdfUrl call.
        const built = await openUploadedPdfAction(song, (id) => readPdfBlob(id, song.chart_sha256 ?? undefined, keptPdfTitleOf(song)), { from: 'catalog', catalogIndex: 0 });
        if (abandoned(built.pdfUrl, true)) return false;
        openPdfUrl(built.pdfUrl, built.metadata, undefined, sourceOverride, undefined, undefined, navigation);
        return true;
      } catch (error) {
        console.error('Failed to open uploaded chart:', error);
        // A swap the person has already left says nothing.
        if (!swap || swap.stillWanted()) onOpenErrorRef.current?.(errorMessage(error));
        failOpen();
        return false;
      } finally {
        settleOpen();
      }
    }

    beginOpen();
    try {
      const result = await renderChart({
        title: song.title, entry: song, concertKey,
        instrument: inst,
        octaveOffset: undefined, params: undefined, availableParams: allowedParamsForSong(song),
      });
      if (abandoned(result.url, !!result.engravedHere)) return false;
      const metadata = buildMetadata(song.title, concertKey, result, song);
      openPdfUrl(result.url, metadata, undefined, sourceOverride, undefined, undefined, navigation);
      setPreferredKey(songRef, concertKey, standardKey).catch(console.error);
      return true;
    } catch (error) {
      console.error('Failed to open song:', error);
      // A swap the person has already left says nothing.
      if (!swap || swap.stillWanted()) onOpenErrorRef.current?.(OPEN_FAILED_MESSAGE);
      failOpen();
      return false;
    } finally {
      settleOpen();
    }
  }, [dispatchAction, openBarstock, openPdfUrl, buildMetadata, getPreferredKey, setPreferredKey, buildLilypondOpen, bailOut, readPdfBlob]);

  // Chart import Phase 3: the viewer's Versions row. The exact row the chooser
  // hands over opens as a Browse tap would (its own preferred key, a fresh
  // rendition, the history row and key preference a Browse open writes), from
  // the open chart's source, so Close lands where it would have. `swapping`
  // is true from the pick until the version opens, the swap fails, or the
  // open chart changes (a close, Back, another chart): any of those ends it at
  // once, whether or not the swap's read has returned. A close, or another
  // chart opening, while the version loads drops it.
  // The address is replaced when it is the open chart's own /song/ address,
  // so Back still leaves the viewer once. Anywhere else (a chart opened over a
  // page that kept its own address) the swap navigates as a normal open from
  // the same source would, and replaces nothing that is not the chart's.
  const switchVersion = useCallback(async (version: SongSummary) => {
    // A new swap supersedes one still in flight: the later pick wins.
    const epoch = ++openEpochRef.current;
    const stillWanted = () => openEpochRef.current === epoch;
    setSwapping(true);
    try {
      return await openBrowseSong(version, undefined, sourceRef.current ?? undefined, {
        replaceUrl: location.pathname.startsWith('/song/'),
        swap: { stillWanted },
      });
    } finally {
      // The open itself, or a close since, already ended it (changesOpenChart).
      if (stillWanted()) setSwapping(false);
    }
  }, [openBrowseSong, location.pathname]);

  // -----------------------------------------------------------------------
  // In-viewer mutations
  // -----------------------------------------------------------------------

  const handleBarstockKeyChange = useCallback((newKey: string) => {
    const viewer = state.viewer;
    if (viewer?.kind !== 'barstock') return;
    const cat = catalogRef.current;
    // The open chart's own row (a version shares its title with others); the title only when it has no id.
    const song = findRowForOpenSong(cat, viewer.songID, viewer.songTitle)
      ?? (viewer.songID ? undefined : cat.find(s => s.title === viewer.songTitle));
    const defaultKey = song?.default_key || viewer.defaultKey;

    dispatchAction({
      type: 'BARSTOCK_KEY_CHANGED',
      newViewKey: newKey,
      defaultKey,
    });
  }, [dispatchAction, state.viewer]);


  const handleRefresh = useCallback(async (): Promise<boolean> => {
    const viewer = state.viewer;
    if (viewer?.kind !== 'pdf') return false;
    const { metadata } = viewer;
    // The viewer keeps a page-back's intent across this refresh, so the fresh
    // document opens on its last page. A refresh that brings no fresh URL drops
    // it and tells the reader, unless the chart has closed or another has
    // opened since (that open owns the flag now, and the reader has moved on).
    const epoch = openEpochRef.current;
    const failRefresh = (message: string = REFRESH_FAILED_MESSAGE): false => {
      if (openEpochRef.current !== epoch) return false;
      dispatchAction({ type: 'ARRIVAL_CONSUMED' });
      onOpenErrorRef.current?.(message);
      return false;
    };

    // Uploaded PDFs (#drv) have no backend render to re-request — this is
    // the recovery path PDFViewer's onDocumentLoadError calls for a stale
    // blob: URL (blob URLs get revoked when the page backgrounds), so the
    // fix here has to re-fetch the SAME blob from storage, not generatePDF.
    if (metadata.uploaded) {
      if (!storeRef.current && !mirrorRef.current) return failRefresh();
      const catalogEntry = catalogRef.current.find((sg) => sg.song_id === metadata.songID);
      const fileId = catalogEntry?.pdf_file_id ?? driveFileIdOf(metadata.songID) ?? undefined;
      if (!fileId) return failRefresh();
      try {
        const { blob } = await readPdfBlob(fileId, catalogEntry?.chart_sha256 ?? undefined, catalogEntry ? keptPdfTitleOf(catalogEntry) : undefined);
        const pdfUrl = URL.createObjectURL(blob);
        dispatchAction({ type: 'PDF_REFRESHED', newUrl: pdfUrl, songTitle: metadata.songTitle, songID: metadata.songID ?? null, ownedUrl: true });
        return true;
      } catch (error) {
        console.error('Failed to refresh uploaded chart:', error);
        // The read's own words, as every open of an uploaded PDF reports them.
        return failRefresh(errorMessage(error));
      }
    }

    // Drive-held LilyPond: the blob: URL went stale — render it again at the
    // rendition on screen (nothing is cached to re-fetch).
    if (metadata.driveLilypond) {
      try {
        const pdfUrl = await rerenderLilypond(metadata, viewer.rendition);
        dispatchAction({ type: 'PDF_REFRESHED', newUrl: pdfUrl, songTitle: metadata.songTitle, songID: metadata.songID ?? null, ownedUrl: true });
        return true;
      } catch {
        // Logged and reported by rerenderLilypond.
        if (openEpochRef.current === epoch) dispatchAction({ type: 'ARRIVAL_CONSUMED' });
        return false;
      }
    }

    const inst = instrumentRef.current;
    if (!inst) return failRefresh();

    // R-1f: source params from canonical rendition.
    const apiParams = renditionToGenerateParams(viewer.rendition);
    try {
      const result = await renderChart({
        title: metadata.songTitle, concertKey: metadata.key,
        instrument: inst,
        octaveOffset: viewer.rendition.octaveOffset || undefined,
        params: apiParams,
        availableParams: allowedParamsForSong({
          available_params: metadata.availableParams,
          available_options: metadata.availableOptions,
        }),
      });
      dispatchAction({
        type: 'PDF_REFRESHED', newUrl: result.url, songTitle: metadata.songTitle, songID: metadata.songID ?? null,
        ...(result.engravedHere ? { engravedHere: true } : {}),
      });
      return true;
    } catch (error) {
      console.error('Failed to refresh PDF:', error);
      return failRefresh();
    }
  }, [dispatchAction, state.viewer, rerenderLilypond, readPdfBlob]);

  // R-1f: canonical "user changed the rendition" entry point. Modal builds
  // a Partial<ChartRendition> patch and calls this. We dispatch first (so
  // viewer state updates immediately + history records intent), then drive
  // the PDF re-render. Returns a Promise so the modal can await + close.
  // Note: for barstock, no API call is needed — UPDATE_RENDITION's history
  // emission is the whole job.
  const handleUpdateRendition = useCallback(async (patch: Partial<ChartRendition>) => {
    const viewer = state.viewer;
    if (!viewer) return;
    // Compute the merged rendition the same way the reducer will, so we can
    // drive api.generatePDF without needing to read post-dispatch state.
    const merged: ChartRendition = { ...viewer.rendition, ...patch };

    dispatchAction({ type: 'UPDATE_RENDITION', patch });

    if (viewer.kind !== 'pdf') return;
    // Fix round 1: a tempo/time-signature-only patch (the metronome's
    // onBpmChange) changes nothing engraved. UPDATE_RENDITION above already
    // did the whole job — history row, setlist persist, Groove Sync share.
    // Not regenerating also keeps the leader's pdfUrl, so the viewer does not
    // jump to page 1 and followers stay on their page.
    if (!isRenderAffectingPatch(viewer.rendition, patch)) return;

    // Drive-held LilyPond: the same regenerate point, through the render
    // route. A failure raises no toast: it is rethrown for the modal to show,
    // like the catalog path. The route's 422 keeps its own text; its 403 goes
    // up in the notice wording (lilypondOpenFailureLogic).
    if (viewer.metadata.driveLilypond) {
      const pdfUrl = await rerenderLilypond(viewer.metadata, merged, false)
        .catch((error: unknown) => { throw lilypondFailureForDisplay(error); });
      dispatchAction({ type: 'PDF_REFRESHED', newUrl: pdfUrl, songTitle: viewer.metadata.songTitle, songID: viewer.metadata.songID ?? null, ownedUrl: true });
      return;
    }

    const inst = instrumentRef.current;
    if (!inst) return;

    const apiParams = renditionToGenerateParams(merged);
    try {
      const result = await renderChart({
        title: viewer.metadata.songTitle,
        concertKey: merged.concertKey,
        instrument: inst,
        octaveOffset: merged.octaveOffset || undefined,
        params: apiParams,
        availableParams: allowedParamsForSong({
          available_params: viewer.metadata.availableParams,
          available_options: viewer.metadata.availableOptions,
        }),
      });
      dispatchAction({
        type: 'PDF_REFRESHED', newUrl: result.url, songTitle: viewer.metadata.songTitle, songID: viewer.metadata.songID ?? null,
        ...(result.engravedHere ? { engravedHere: true } : {}),
      });
    } catch (error) {
      console.error('Failed to regenerate PDF for rendition:', error);
      throw error; // re-throw so the caller (modal) can surface to the user
    }
  }, [dispatchAction, state.viewer, rerenderLilypond]);

  const close = useCallback(() => {
    closingRef.current = true; // Suppress browser-back detection for this navigation
    dispatchAction({ type: 'CLOSE' });
  }, [dispatchAction]);

  // -----------------------------------------------------------------------
  // Chart switcher (#267 P3)
  // -----------------------------------------------------------------------

  const switchToDerivedChart = useCallback((chart: DerivedChart) => {
    const viewer = state.viewer;
    if (viewer?.kind !== 'pdf') return;
    const { songTitle, songID } = viewer.metadata;

    // The chart text is materialized at the song's default key; open it at the
    // key the sheet is currently rendered in, so the switch shows the same
    // arrangement. The viewer transposes from its own `key:` header.
    const { defaultKey, viewKey } = resolveBarstockKeys(
      { chart_content: chart.chartContent, default_key: chart.defaultKey },
      viewer.rendition.concertKey,
    );

    dispatchAction({
      type: 'SWITCH_TO_DERIVED_CHART',
      chartContent: chart.chartContent,
      songTitle,
      songID: songID ?? chart.sourceSongId,
      defaultKey,
      viewKey,
      tempoBpm: viewer.rendition.tempoBpm ?? chart.tempoBpm,
      timeSignature: viewer.rendition.timeSignature ?? chart.timeSignature,
      composer: chart.composer,
    });
  }, [dispatchAction, state.viewer]);

  const switchToSheet = useCallback(() => {
    dispatchAction({ type: 'SWITCH_TO_SHEET' });
  }, [dispatchAction]);

  // -----------------------------------------------------------------------
  // Catalog navigation (prev/next)
  // -----------------------------------------------------------------------

  const navigateCatalog = useCallback(async (newIndex: number, arrivalTicket?: number) => {
    const inst = instrumentRef.current;
    const cat = catalogRef.current;
    if (!inst || cat.length === 0) return;
    if (newIndex < 0 || newIndex >= cat.length) return;

    const song = cat[newIndex];

    if (isBarstockSong(song)) {
      const { defaultKey: chartDefaultKey, viewKey: displayKey } = resolveBarstockKeys(song, song.default_key);
      dispatchAction({
        type: 'CATALOG_NAV_BARSTOCK',
        chartContent: song.chart_content || '',
        songTitle: song.title,
        songID: song.song_id,
        defaultKey: chartDefaultKey,
        viewKey: displayKey,
        concertKey: song.default_key,
        tempoBpm: song.tempo_bpm ?? null,
        tempoStyle: song.tempo_style ?? null,
      tempoSource: song.tempo_source ?? null,
        timeSignature: song.time_signature ?? null,
        composer: song.composer ?? null,
        ownerId: song.owner_id,
        newIndex,
        ...redeemTicket(arrivalTicket),
        catalogTotal: cat.length,
      });
      return;
    }

    if (isUploadedPdfSong(song)) {
      dispatchAction({ type: 'CATALOG_NAV_START' });
      try {
        const built = await openUploadedPdfAction(song, (id) => readPdfBlob(id, song.chart_sha256 ?? undefined, keptPdfTitleOf(song)), { from: 'catalog', catalogIndex: newIndex }, newIndex, cat.length);
        dispatchAction({
          type: 'CATALOG_NAV_PDF',
          pdfUrl: built.pdfUrl,
          metadata: built.metadata,
          newIndex,
          ...redeemTicket(arrivalTicket),
          catalogTotal: cat.length,
        });
      } catch (error) {
        console.error('Failed to navigate to uploaded chart:', error);
        onOpenErrorRef.current?.(errorMessage(error));
        // Clear transition state on error
        dispatchAction({ type: 'CATALOG_NAV_FAILED' });
      }
      return;
    }

    if (isDriveLilypondSong(song)) {
      dispatchAction({ type: 'CATALOG_NAV_START' });
      try {
        const built = await buildLilypondOpen(song, { concertKey: null, octaveOffset: 0 }, { from: 'catalog', catalogIndex: newIndex }, newIndex, cat.length);
        dispatchAction({
          type: 'CATALOG_NAV_PDF',
          pdfUrl: built.pdfUrl,
          metadata: built.metadata,
          newIndex,
          ...redeemTicket(arrivalTicket),
          catalogTotal: cat.length,
        });
      } catch {
        dispatchAction({ type: 'CATALOG_NAV_FAILED' });
      }
      return;
    }

    dispatchAction({ type: 'CATALOG_NAV_START' });

    try {
      const result = await renderChart({
        title: song.title, entry: song, concertKey: song.default_key,
        instrument: inst,
        octaveOffset: undefined, params: undefined, availableParams: allowedParamsForSong(song),
      });
      const metadata = buildMetadata(song.title, song.default_key, result, song);
      dispatchAction({
        type: 'CATALOG_NAV_PDF',
        pdfUrl: result.url,
        metadata,
        newIndex,
        ...redeemTicket(arrivalTicket),
        catalogTotal: cat.length,
      });
    } catch (error) {
      console.error('Failed to navigate catalog:', error);
      // Clear transition state on error
      dispatchAction({ type: 'CATALOG_NAV_FAILED' });
    }
  }, [dispatchAction, buildMetadata, buildLilypondOpen, readPdfBlob, redeemTicket]);

  // -----------------------------------------------------------------------
  // Computed navigation
  // -----------------------------------------------------------------------

  const navigation = useMemo((): SetlistNavigation | null => {
    // Setlist mode: closures read the callbacks ref at CALL time (never during
    // render), so the latest prev/next run without callback churn re-rendering.
    // setSetlistNav sets info and callbacks together, so info implies callbacks.
    if (state.setlistInfo) {
      return {
        setlistId: state.setlistInfo.setlistId,
        itemId: state.setlistInfo.itemId,
        currentIndex: state.setlistInfo.currentIndex,
        totalSongs: state.setlistInfo.totalSongs,
        bookBound: state.setlistInfo.bookBound,
        canWriteItem: state.setlistInfo.canWriteItem,
        // A ticket goes out to SetlistViewer with what it asks and comes back
        // through setSetlistNav when that load commits.
        onPrevSong: (opts) => setlistCallbacksRef.current?.onPrevSong(ticketedOpts(beginSongNav(opts))),
        onNextSong: (opts) => setlistCallbacksRef.current?.onNextSong(ticketedOpts(beginSongNav(opts))),
        onPageTurn: voidTicket,
      };
    }

    // If in catalog mode, derive navigation from catalog
    if (state.catalogIndex !== null && state.catalogTotal > 0) {
      return {
        currentIndex: state.catalogIndex,
        totalSongs: state.catalogTotal,
        onPrevSong: (opts) => navigateCatalog(state.catalogIndex! - 1, beginSongNav(opts)?.ticket),
        onNextSong: (opts) => navigateCatalog(state.catalogIndex! + 1, beginSongNav(opts)?.ticket),
        onPageTurn: voidTicket,
      };
    }

    return null;
  }, [state.setlistInfo, state.catalogIndex, state.catalogTotal, navigateCatalog, beginSongNav, voidTicket]);

  // -----------------------------------------------------------------------
  // External integration
  // -----------------------------------------------------------------------

  const setSetlistNav = useCallback((nav: SetlistNavigation | null, opts?: SongNavOptions) => {
    // The commit of a load, on the line before its open: the open that follows
    // honours the ask only if this load carries the live ticket. Before the
    // value-equal return below; the keep-fresh re-send passes no opts, so it
    // clears the ask and spends nothing.
    nextOpenAskRef.current = nav ? redeemTicket(opts?.arrivalTicket) : null;
    // Idempotent by design: SetlistViewer re-sends nav on every parent render.
    // Callbacks always land in the ref (no render); the dispatch fires only
    // when the info VALUES changed. A value-equal call is a complete no-op, so
    // an identity-unstable caller can never drive a render loop through here.
    if (nav) {
      const info = {
        setlistId: nav.setlistId || '',
        itemId: nav.itemId || '',
        currentIndex: nav.currentIndex,
        totalSongs: nav.totalSongs,
        // #300: part of the compared VALUES below, not just carried — a
        // setlist becomes book-bound the moment its live document arrives
        // (SetlistViewer opens on a snapshot first), and a key change made in
        // that window must not still be aimed at the shared item.
        bookBound: !!nav.bookBound,
        setlistName: nav.setlistName,
        ownerName: nav.ownerName,
        canWriteItem: nav.canWriteItem,
      };
      setlistCallbacksRef.current = {
        onPrevSong: nav.onPrevSong,
        onNextSong: nav.onNextSong,
      };
      const prev = setlistInfoRef.current;
      if (
        prev &&
        prev.setlistId === info.setlistId &&
        prev.itemId === info.itemId &&
        prev.currentIndex === info.currentIndex &&
        prev.totalSongs === info.totalSongs &&
        !!prev.bookBound === info.bookBound &&
        prev.canWriteItem === info.canWriteItem &&
        prev.setlistName === info.setlistName &&
        prev.ownerName === info.ownerName
      ) {
        return;
      }
      setlistInfoRef.current = info; // Sync ref immediately for openPdfUrl/openBarstock
      dispatchAction({ type: 'SET_SETLIST_INFO', info });
    } else {
      setlistCallbacksRef.current = null;
      if (setlistInfoRef.current === null) return;
      setlistInfoRef.current = null;
      dispatchAction({ type: 'SET_SETLIST_INFO', info: null });
    }
  }, [dispatchAction, redeemTicket]);

  const consumeArrival = useCallback(() => {
    dispatchAction({ type: 'ARRIVAL_CONSUMED' });
  }, [dispatchAction]);

  const setLoadingFromRoute = useCallback((loading: boolean) => {
    dispatchAction(loading ? { type: 'ROUTE_LOADING_START' } : { type: 'ROUTE_LOADING_END' });
  }, [dispatchAction]);

  const applyPdfDetails = useCallback((songID: string, title: string, key: string) => {
    dispatchAction({ type: 'PDF_DETAILS_EDITED', songID, title, key });
  }, [dispatchAction]);

  // -----------------------------------------------------------------------
  // Effects: browser back detection
  // -----------------------------------------------------------------------

  const prevPathRef = useRef(location.pathname);
  useEffect(() => {
    const prev = prevPathRef.current;
    prevPathRef.current = location.pathname;

    // Skip if we intentionally navigated via CLOSE (not a user browser-back)
    if (closingRef.current) {
      closingRef.current = false;
      return;
    }

    if (!state.viewer) return;

    const wasSongOrSetlist = isSongViewerContextPath(prev);
    const isSongOrSetlist = isSongViewerContextPath(location.pathname);

    if (wasSongOrSetlist && !isSongOrSetlist) {
      dispatchAction({ type: 'BROWSER_NAVIGATED_AWAY' });
    }
  }, [location.pathname, state.viewer, dispatchAction]);

  // -----------------------------------------------------------------------
  // Effects: patch metadata with catalog tempo
  // -----------------------------------------------------------------------

  useEffect(() => {
    const viewer = state.viewer;
    if (viewer?.kind !== 'pdf' || catalog.length === 0) return;
    // Setlist items own their tempo — don't overwrite with catalog values
    if (state.source?.from === 'setlist') return;
    const patched = patchMetadataWithCatalogTempo(viewer.metadata, catalog);
    if (patched) {
      dispatchAction({
        type: 'PATCH_METADATA_TEMPO',
        tempoBpm: patched.tempoBpm!,
        tempoStyle: patched.tempoStyle ?? null,
        timeSignature: patched.timeSignature ?? null,
      });
    }
  }, [catalog, state.viewer?.kind === 'pdf' ? state.viewer.metadata.songTitle : null, dispatchAction]); // eslint-disable-line react-hooks/exhaustive-deps

  // -----------------------------------------------------------------------
  // Return
  // -----------------------------------------------------------------------

  return {
    viewer: state.viewer,
    isTransitioning: state.isTransitioning,
    isLoadingFromRoute: state.isLoadingFromRoute,
    navigation,
    setlistNotice,
    arriveAtEnd: state.arriveAtEnd,
    consumeArrival,
    quietToolbar: state.quietToolbar,

    openFromCatalog,
    openBrowseSong,
    switchVersion,
    swapping,
    openFromHistory,
    openFromRoute,
    openFromSongwriter,
    openPdfUrl,
    openBarstock,

    handleUpdateRendition,
    handleBarstockKeyChange,
    handleRefresh,
    applyPdfDetails,
    close,

    switchToDerivedChart,
    switchToSheet,

    setSetlistNav,
    setLoadingFromRoute,
    renderLilypondChart,
    readUploadedPdf,
    saveUploadedPdfOffline,
  };
}
