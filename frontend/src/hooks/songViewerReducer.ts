// Pure reducer for song-viewing state.
// Follows grooveSyncReducer / metronomeReducer pattern:
// typed actions, SideEffect[] return, no side effects in reducer.

import type { PdfMetadata } from '@/types/app';
import type { ChartRendition } from '@/types/chartRendition';
import { chartRenditionsEqual } from '@/types/chartRendition';
import { toSongSlug } from '@/utils/songSlug';
import { normalizeKeyToApi } from '@/utils/keyConvert';
import { canPersistSetlistItem } from '@/utils/bookBoundKey';
import { sameKey } from '@/utils/keyMode';
import { encodeUrlSearch } from '@/types/renditionCodec';
import { CATALOG_ADDRESS } from '@/utils/catalogAddress';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export interface PdfViewer {
  kind: 'pdf';
  pdfUrl: string;
  metadata: PdfMetadata;
  /** R-1a: canonical render-recipe. The Source of Truth for everything
   *  rendition-related — URL emission (R-1e), history (R-1c), setlist
   *  persist (R-1d), chart-options API params (R-1f). R-1f dropped the
   *  legacy `params` mirror; rendition.options + rendition.lyricsLanguage
   *  are the canonical carriers. */
  rendition: ChartRendition;
}

export interface BarstockViewer {
  kind: 'barstock';
  chartContent: string;
  songTitle: string;
  /** #223 Phase 1: songID-first per-song-prefs keying needs this alongside songTitle. */
  songID?: string | null;
  defaultKey: string;
  viewKey: string;
  tempoBpm: number | null;
  tempoStyle: string | null;
  tempoSource?: string | null;
  timeSignature: string | null;
  composer: string | null;
  ownerId?: string | null;
  /** #267 P3: this chart is the chords view of a LilyPond song, projected from its
   *  form file; read-only in the viewer. */
  derived?: boolean;
  /** #267 P3: the sheet-music viewer this chart was switched from. Present
   *  only on a derived chart opened through the chart switcher. SWITCH_TO_SHEET
   *  restores it as captured — except the key, which since #240 PR 4 can move
   *  while the chart is up (the pick persists on the source song), and then the
   *  sheet is re-stamped and regenerated on the way back. */
  sheetReturn?: PdfViewer;
  /** R-1a: canonical render-recipe. See `PdfViewer.rendition` for semantics. */
  rendition: ChartRendition;
}

export type ViewerMode = PdfViewer | BarstockViewer;

export type OpenSource =
  | { from: 'catalog'; catalogIndex: number }
  | { from: 'setlist'; setlistId: string; itemId: string }
  | { from: 'history' }
  | { from: 'route' }
  | { from: 'songwriter' }
  | { from: 'spin'; returnPath: string }
  | { from: 'search'; returnPath: string };

export interface SetlistInfo {
  setlistId: string;
  itemId: string;
  currentIndex: number;
  totalSongs: number;
  /**
   * The setlist is projected from a book (`sourceBook`, #207). Its items are
   * the book's and the document is shared by the whole band, so a key change
   * must not land on the item — it becomes the reader's own preference
   * instead (#300). See utils/bookBoundKey.ts.
   */
  bookBound?: boolean;
  /** The setlist's name, for copy that names it (#886). */
  setlistName?: string;
  /** Owner's display name for a non-owner; null for the owner's own setlist; undefined while pending. */
  ownerName?: string | null;
  /** False for readers of an owner-shared setlist. Undefined preserves legacy callers. */
  canWriteItem?: boolean;
}

export interface SongViewerState {
  viewer: ViewerMode | null;
  source: OpenSource | null;
  isTransitioning: boolean;
  isLoadingFromRoute: boolean;
  catalogIndex: number | null;
  catalogTotal: number;
  setlistInfo: SetlistInfo | null;
  /** The open chart was reached by a page-back from the next song and has not yet been put on its last page. */
  arriveAtEnd: boolean;
  /** The open chart was opened by a song change by key, pedal or swipe: a viewer that mounts for it starts with its toolbar hidden. */
  quietToolbar: boolean;
}

export const initialState: SongViewerState = {
  viewer: null,
  source: null,
  isTransitioning: false,
  isLoadingFromRoute: false,
  catalogIndex: null,
  catalogTotal: 0,
  setlistInfo: null,
  arriveAtEnd: false,
  quietToolbar: false,
};

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export type SongViewerAction =
  // Opening songs (async work already done by hook)
  | {
      type: 'OPEN_PDF';
      pdfUrl: string;
      metadata: PdfMetadata;
      concertKey: string;
      octaveOffset?: number;
      params?: Record<string, string | boolean>;
      /** URL-primitive overrides (sticky-from-URL on subsequent navigates). */
      urlPrimitives?: { tempoBpm?: number; timeSignature?: string };
      source: OpenSource;
      catalogIndex?: number;
      catalogTotal?: number;
      /** A version swap (chart import Phase 3): the address is replaced, whatever the source but a setlist. */
      replaceUrl?: boolean;
      /** A page-back from the next song opened this chart: it opens on its last page. */
      arriveAtEnd?: boolean;
      /** A key, pedal or swipe opened this chart: a viewer that mounts for it starts with its toolbar hidden. */
      quietToolbar?: boolean;
    }
  | {
      type: 'OPEN_BARSTOCK';
      chartContent: string;
      songTitle: string;
      songID?: string | null;
      defaultKey: string;
      viewKey: string;
      concertKey: string;
      tempoBpm: number | null;
      tempoStyle: string | null;
      tempoSource?: string | null;
      timeSignature: string | null;
      composer: string | null;
      ownerId?: string | null;
      source: OpenSource;
      catalogIndex?: number;
      catalogTotal?: number;
      /** As on OPEN_PDF. */
      replaceUrl?: boolean;
      /** As on OPEN_PDF. */
      arriveAtEnd?: boolean;
      /** As on OPEN_PDF. */
      quietToolbar?: boolean;
    }

  // #267 P3 chart switcher: sheet music <-> the song's derived chord chart.
  // Two views of one arrangement, so neither writes history, navigates, or
  // touches the rendition's key — only which viewer is on screen changes.
  | {
      type: 'SWITCH_TO_DERIVED_CHART';
      chartContent: string;
      songTitle: string;
      songID?: string | null;
      defaultKey: string;
      viewKey: string;
      tempoBpm: number | null;
      timeSignature: string | null;
      composer: string | null;
    }
  | { type: 'SWITCH_TO_SHEET' }

  // In-viewer mutations
  | { type: 'BARSTOCK_KEY_CHANGED'; newViewKey: string; defaultKey: string }
  /** `engravedHere`: the new URL was engraved on this device, so the viewer owns it (see blobUrlsHeldBy). */
  /** `songID`: the open chart's when the render STARTED. Two versions of one song share a title, so a late render
   *  lands only on the chart it was made for (chart import Phase 3). `ownedUrl`: `newUrl` is a `blob:` this
   *  viewer made (an uploaded PDF's bytes, a Drive-held LilyPond render) and revokes if the result is dropped;
   *  an engraved URL (`engravedHere`) is revoked the same way. */
  | { type: 'PDF_REFRESHED'; newUrl: string; songTitle: string; songID?: string | null; engravedHere?: boolean; ownedUrl?: boolean }

  // Catalog navigation
  | { type: 'CATALOG_NAV_START' }
  /** A catalog next/prev whose chart could not be opened: the open chart stays, the transition and loading end. */
  | { type: 'CATALOG_NAV_FAILED' }
  | {
      type: 'CATALOG_NAV_PDF';
      pdfUrl: string;
      metadata: PdfMetadata;
      newIndex: number;
      catalogTotal: number;
      /** As on OPEN_PDF. */
      arriveAtEnd?: boolean;
      /** As on OPEN_PDF. */
      quietToolbar?: boolean;
    }
  | {
      type: 'CATALOG_NAV_BARSTOCK';
      chartContent: string;
      songTitle: string;
      songID?: string | null;
      defaultKey: string;
      viewKey: string;
      concertKey: string;
      tempoBpm: number | null;
      tempoStyle: string | null;
      tempoSource?: string | null;
      timeSignature: string | null;
      composer: string | null;
      ownerId?: string | null;
      newIndex: number;
      catalogTotal: number;
      /** As on OPEN_PDF. */
      arriveAtEnd?: boolean;
      /** As on OPEN_PDF. */
      quietToolbar?: boolean;
    }

  // Setlist integration
  | { type: 'SET_SETLIST_INFO'; info: SetlistInfo | null }

  // The viewer put the open chart on its last page (or a follower declined to): the intent is spent.
  | { type: 'ARRIVAL_CONSUMED' }

  // Close / navigation
  | { type: 'CLOSE' }
  | { type: 'BROWSER_NAVIGATED_AWAY' }

  // Metadata patching
  | { type: 'PATCH_METADATA_TEMPO'; tempoBpm: number; tempoStyle: string | null; timeSignature: string | null }
  /** Chart import Phase 1: Edit details saved on an uploaded PDF. The open
   *  viewer of that PDF (matched by songID) takes the new title and key. */
  | { type: 'PDF_DETAILS_EDITED'; songID: string; title: string; key: string }

  // Route loading
  | { type: 'ROUTE_LOADING_START' }
  | { type: 'ROUTE_LOADING_END' }

  // R-1b: canonical mutator. Patch is a Partial<ChartRendition>; merge
  // semantics are field-replace (pass `options: {...}` to fully replace
  // options, `options: {}` to clear). No-op when viewer is null, patch is
  // empty, or merged rendition equals current. Dead code path until R-1c
  // onwards migrate callers. See ~/.claude/plans/let-s-take-this-time-calm-fairy.md.
  | { type: 'UPDATE_RENDITION'; patch: Partial<ChartRendition> };

// ---------------------------------------------------------------------------
// Side Effects
// ---------------------------------------------------------------------------

export type SongViewerSideEffect =
  /** `songID`: the open chart's, so the executor can add `?v=` when the chart
   *  is not its song's preferred version (chart import Phase 3, Decision 10). */
  | { type: 'NAVIGATE_TO_SONG'; slug: string; keyParam: string; replace: boolean; songID?: string | null }
  | { type: 'NAVIGATE_TO_PATH'; path: string }
  /** #476: release an object URL the viewer no longer references. Only ever
   *  carries `blob:` URLs; the executor calls URL.revokeObjectURL. */
  | { type: 'REVOKE_OBJECT_URL'; url: string }
  | { type: 'SAVE_PREFERRED_KEY'; songTitle: string; newKey: string; defaultKey: string }
  /** #886: the reducer declined to write a setlist item. `read-only`: the
   *  reader cannot write it; `book-held`: a key change withheld on a
   *  book-bound setlist (it became the reader's own preference). */
  | { type: 'SETLIST_WRITE_NOTICE'; outcome: 'read-only' | 'book-held'; setlistName?: string; ownerName?: string | null; songTitle: string }
  /** Rendition propagation review, fix 4: the ONE setlist-item write. Carries
   *  the whole merged rendition and the fields this change touched; the
   *  executor writes only those (encodeSetlistItemPatch). The reducer has
   *  already applied the owner gate (B1) and withheld the key on a book-bound
   *  setlist (#300). */
  | {
      type: 'PERSIST_SETLIST_RENDITION';
      setlistId: string;
      itemId: string;
      rendition: ChartRendition;
      fields: ReadonlyArray<keyof ChartRendition>;
      /** #886: the key was withheld from this write because the setlist is
       *  book-bound; on success the executor says book-held, not saved. */
      keyHeld?: boolean;
      /** #886: captured when the reducer emits, so a late settle names the
       *  setlist the write was for, whatever is open by then. */
      setlistName?: string;
    }
  /** `uploaded`: true when this view is of a user-held PDF (an uploaded PDF or
   *  a Drive-held LilyPond render, #drv) — user-held
   *  charts never reach telemetry (docs/user-held-data.md); the executor
   *  reads this instead of re-deriving it from a possibly-stale songID
   *  prefix check, so an empty-catalog view (resolved songID is null) is
   *  still suppressed correctly.
   *  `songID`: the opened chart's own. Two versions of one song share a title,
   *  so History resolves this first and the title only as a fallback. */
  | { type: 'ADD_HISTORY_ENTRY'; songTitle: string; songID?: string | null; concertKey: string; octaveOffset: number; tempoBpm?: number | null; timeSignature?: string | null; chartRendition: ChartRendition; uploaded?: boolean }
  /**
   * Re-render the sheet for the rendition carried on the effect and dispatch
   * PDF_REFRESHED with the new URL. Emitted by SWITCH_TO_SHEET when the key
   * moved while the derived chord chart was up (#240 PR 4) — the same
   * regenerate `handleUpdateRendition` drives, expressed as an effect so the
   * reducer stays the testable decision point.
   */
  | {
      type: 'REGENERATE_PDF';
      songTitle: string;
      /** The sheet's song id, carried to the PDF_REFRESHED this render dispatches. */
      songID?: string | null;
      rendition: ChartRendition;
      availableParams?: PdfMetadata['availableParams'];
      availableOptions?: PdfMetadata['availableOptions'];
    };

export interface ReducerResult {
  state: SongViewerState;
  effects: SongViewerSideEffect[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Sources that should trigger URL navigation on open */
function shouldNavigateOnOpen(source: OpenSource): boolean {
  // setlist: stay on /setlist/:id
  // route: already at /song/:slug
  // spin: manages its own URL timing
  return source.from !== 'setlist' && source.from !== 'route' && source.from !== 'spin';
}

/** How an open moves the address: pushed, replaced, or not at all (null).
 *  A version swap (`replaceUrl`, chart import Phase 3) replaces the address
 *  the first open left, whatever its source (a route or Spin open included),
 *  so Back still leaves the viewer once; a setlist open never navigates. */
function openNavigation(source: OpenSource, replaceUrl: boolean | undefined): { replace: boolean } | null {
  if (replaceUrl && source.from !== 'setlist') return { replace: true };
  return shouldNavigateOnOpen(source) ? { replace: false } : null;
}

/** Build a NAVIGATE_TO_SONG effect from a rendition + the chart's catalog
 *  defaults. Encodes the song's arrangement (key, octave, lyrics, tempo, ts)
 *  — not the reader's lens (clef comes from profile). R-1e migrated this from
 *  the legacy `params` + `urlPrimitives` inputs to read the canonical
 *  rendition directly; the catalog defaults are needed to suppress emission
 *  when a rendition field matches the chart's default.
 *  See ~/.claude/plans/url-primitives-and-personal-presentation.md. */
function navigateToSongEffect(args: {
  rendition: ChartRendition;
  defaultKey: string;
  defaultTempoBpm?: number;
  defaultTimeSignature?: string;
  replace: boolean;
  /** The open chart's song id. */
  songID: string | null | undefined;
}): SongViewerSideEffect {
  return {
    type: 'NAVIGATE_TO_SONG',
    slug: toSongSlug(args.rendition.title),
    songID: args.songID,
    keyParam: encodeUrlSearch(args.rendition, {
      defaultKey: args.defaultKey,
      defaultTempoBpm: args.defaultTempoBpm,
      defaultTimeSignature: args.defaultTimeSignature,
    }),
    replace: args.replace,
  };
}

/** Where CLOSE should land the user, derived from how the song was opened.
 *  `null` means "no navigation" — the URL is already on the right page
 *  (setlist) or there's no source recorded (treat as no-op). The catalog's
 *  address is Home with the catalog in view (#1019). All non-null
 *  destinations are applied with `replace: true` so /song/:slug doesn't
 *  linger in the back stack. See `~/.claude/plans/source-aware-close.md`. */
export function closeDestinationFor(source: OpenSource | null): string | null {
  if (!source) return null;
  switch (source.from) {
    case 'setlist': return null;
    case 'catalog': return CATALOG_ADDRESS;
    case 'history': return '/history';
    case 'songwriter': return '/songforge';
    case 'route': return '/';
    case 'search': return source.returnPath;
    case 'spin': return source.returnPath;
  }
}

/** Build a ChartRendition recipe for an ADD_HISTORY_ENTRY effect. Pulls
 *  options/clef out of the legacy `params` map (matches `decodeFromSetlistItem`
 *  semantics) so re-render via `openFromHistory` can reconstruct what was viewed.
 *  Reserved keys (whatKey/whatClef/lyricsLanguage/tempoBpm/timeSignature) get
 *  hoisted to dedicated rendition fields; everything else lands in `options`. */
function buildHistoryRendition(args: {
  songTitle: string;
  concertKey: string;
  octaveOffset: number;
  tempoBpm?: number | null;
  timeSignature?: string | null;
  lyricsLanguage?: string;
  params?: Record<string, string | boolean>;
}): ChartRendition {
  // `whatClef` is dropped: clef is PersonalPresentation, not rendition.
  // See ~/.claude/plans/url-primitives-and-personal-presentation.md.
  const RESERVED = new Set(['whatKey', 'whatClef', 'lyricsLanguage', 'tempoBpm', 'timeSignature']);
  let options: Record<string, boolean | string> | undefined;
  let langFromParams: string | undefined;
  if (args.params) {
    const out: Record<string, boolean | string> = {};
    for (const [k, v] of Object.entries(args.params)) {
      if (k === 'lyricsLanguage' && typeof v === 'string' && v.length > 0) {
        langFromParams = v;
        continue;
      }
      if (RESERVED.has(k)) continue;
      if (v === true || v === false || typeof v === 'string') {
        out[k] = v;
      }
    }
    if (Object.keys(out).length > 0) options = out;
  }
  const r: ChartRendition = {
    title: args.songTitle,
    concertKey: args.concertKey,
    octaveOffset: args.octaveOffset,
  };
  if (typeof args.tempoBpm === 'number' && args.tempoBpm > 0) r.tempoBpm = args.tempoBpm;
  if (typeof args.timeSignature === 'string' && args.timeSignature.length > 0) r.timeSignature = args.timeSignature;
  const lang = langFromParams ?? args.lyricsLanguage;
  if (typeof lang === 'string' && lang.length > 0) r.lyricsLanguage = lang;
  if (options) r.options = options;
  return r;
}

/** Derive the Chart Options modal's hydration fields (which toggles are on,
 *  which choice values are selected) from a rendition's options + language, so
 *  the modal opens reflecting the CURRENT selection. Used at OPEN_PDF and again
 *  on every UPDATE_RENDITION — otherwise the modal keeps showing the value
 *  stamped at open time and a re-sync reverts the chart (string-choice params
 *  like alternateChords were the visible case). */
function deriveModalHydration(
  options: ChartRendition['options'] | undefined,
  lyricsLanguage: string | undefined,
): {
  initialEnabledToggles: Set<string> | undefined;
  initialChoiceValues: Record<string, string> | undefined;
  initialExplicitOff: Set<string> | undefined;
} {
  const toggles = new Set<string>();
  const choices: Record<string, string> = {};
  const off = new Set<string>();
  if (options) {
    for (const [k, v] of Object.entries(options)) {
      if (v === true) toggles.add(k);
      else if (v === false) off.add(k);
      else if (typeof v === 'string') choices[k] = v;
    }
  }
  if (lyricsLanguage) choices.lyricsLanguage = lyricsLanguage;
  return {
    initialEnabledToggles: toggles.size > 0 ? toggles : undefined,
    initialChoiceValues: Object.keys(choices).length > 0 ? choices : undefined,
    initialExplicitOff: off.size > 0 ? off : undefined,
  };
}

/** Options deep-equality for the persist decision: an absent options map and
 *  an empty one mean the same thing (no options set). */
function renditionOptionsEqual(
  a: ChartRendition['options'],
  b: ChartRendition['options'],
): boolean {
  const aKeys = Object.keys(a ?? {});
  if (aKeys.length !== Object.keys(b ?? {}).length) return false;
  return aKeys.every((k) => a![k] === b?.[k]);
}

/** The rendition fields a patch actually changed, in patch order. `options`
 *  counts when its content differs from the prior options (replace semantics:
 *  Chart Options always sends the full set, so an unchanged set is no change,
 *  #886). `title` is identity, never persisted from the
 *  viewer. Generic over the patch's keys, so a field added to ChartRendition
 *  persists without touching this function. */
function changedRenditionFields(
  prior: ChartRendition,
  merged: ChartRendition,
  patch: Partial<ChartRendition>,
): Array<keyof ChartRendition> {
  const out: Array<keyof ChartRendition> = [];
  for (const field of Object.keys(patch) as Array<keyof ChartRendition>) {
    if (patch[field] === undefined || field === 'title') continue;
    const changed = field === 'options'
      ? !renditionOptionsEqual(merged.options, prior.options)
      : merged[field] !== prior[field];
    if (changed) out.push(field);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------

/** A PDF whose bytes the user holds: an uploaded PDF, or a Drive-held
 *  LilyPond chart rendered by the render route (bundle redesign Task 10). */
function isUserHeldPdf(metadata: Pick<PdfMetadata, 'uploaded' | 'driveLilypond'>): boolean {
  return !!(metadata.uploaded || metadata.driveLilypond);
}

/** A PDF whose `blob:` URL the viewer owns: a user-held chart's, or one
 *  engraved on this device by renderChart (`metadata.engravedHere`). */
function isViewerOwnedPdf(metadata: Pick<PdfMetadata, 'uploaded' | 'driveLilypond' | 'engravedHere'>): boolean {
  return isUserHeldPdf(metadata) || !!metadata.engravedHere;
}

/** The `blob:` object URLs a state still needs that the VIEWER itself created
 *  and therefore owns. Ownership: user-held chart URLs (`metadata.uploaded`,
 *  stamped by `openUploadedPdfAction` and the uploaded refresh path, and
 *  `metadata.driveLilypond`, stamped by `openLilypondChartAction` and every
 *  re-render of one, all in useSongViewer.ts) and URLs engraved on this device
 *  (`metadata.engravedHere`, stamped by buildMetadata from renderChart's
 *  result, and carried by PDF_REFRESHED) are ours to revoke. Every other blob URL in viewer state
 *  — e.g. a setlist item's prefetched PDF — is owned by SetlistViewer's
 *  `pdfCache`, which hands the same URL to OPEN_PDF and revokes it itself on
 *  its own unmount; SetlistViewer never puts a user-held chart's URL in that
 *  cache, so the two sets never overlap. Revoking a URL we don't own here would kill it out from under
 *  the prefetch cache the moment the viewer re-opens (#476 regression). */
export function blobUrlsHeldBy(state: SongViewerState): string[] {
  const urls: string[] = [];
  const v = state.viewer;
  if (v?.kind === 'pdf' && isViewerOwnedPdf(v.metadata)) urls.push(v.pdfUrl);
  if (v?.kind === 'barstock' && v.sheetReturn && isViewerOwnedPdf(v.sheetReturn.metadata)) urls.push(v.sheetReturn.pdfUrl);
  return urls.filter((u) => u.startsWith('blob:'));
}

export function songViewerReducer(state: SongViewerState, action: SongViewerAction): ReducerResult {
  const result = reduce(state, action);
  if (result.state === state) return result;
  const kept = new Set(blobUrlsHeldBy(result.state));
  const released = blobUrlsHeldBy(state).filter((u) => !kept.has(u));
  if (released.length === 0) return result;
  return { state: result.state, effects: [...result.effects, ...released.map((url) => ({ type: 'REVOKE_OBJECT_URL' as const, url }))] };
}

function reduce(state: SongViewerState, action: SongViewerAction): ReducerResult {
  switch (action.type) {
    // ------- Open PDF -------
    case 'OPEN_PDF': {
      const effectiveOctave = action.octaveOffset ?? 0;
      const effects: SongViewerSideEffect[] = [];

      // R-1a: canonical rendition folds URL primitives over catalog defaults.
      const renditionTempo = action.urlPrimitives?.tempoBpm ?? action.metadata.tempoBpm;
      const renditionTs = action.urlPrimitives?.timeSignature ?? action.metadata.timeSignature;
      // action.params wins when present: every setlist open passes it (the
      // item's rendition options and lyrics language, possibly `{}`), as do
      // the direct openers (history, route, songwriter). The metadata path
      // below is the fallback for callers that do not pass params:
      // metadata.initialEnabledToggles/initialChoiceValues encode the options,
      // so synthesize params from those so the viewer rendition (and the
      // history row recorded next) reflect them.
      const synthesizedParams = (() => {
        if (action.params) return action.params;
        const meta = action.metadata;
        if (!meta.initialEnabledToggles && !meta.initialChoiceValues && !meta.initialExplicitOff) return undefined;
        const out: Record<string, string | boolean> = {};
        if (meta.initialExplicitOff) for (const t of meta.initialExplicitOff) out[t] = false;
        if (meta.initialEnabledToggles) for (const t of meta.initialEnabledToggles) out[t] = true;
        if (meta.initialChoiceValues) for (const [k, v] of Object.entries(meta.initialChoiceValues)) out[k] = v;
        return Object.keys(out).length > 0 ? out : undefined;
      })();
      const rendition = buildHistoryRendition({
        songTitle: action.metadata.songTitle,
        concertKey: action.concertKey,
        octaveOffset: effectiveOctave,
        tempoBpm: renditionTempo,
        timeSignature: renditionTs,
        params: synthesizedParams,
      });

      // R-1c: history reads viewer.rendition (the same one we just computed),
      // so URL-primitive overrides like ?tempo=130 land in the history entry
      // instead of the catalog default.
      effects.push({
        type: 'ADD_HISTORY_ENTRY',
        songTitle: rendition.title,
        songID: action.metadata.songID ?? null,
        concertKey: rendition.concertKey,
        octaveOffset: rendition.octaveOffset,
        tempoBpm: rendition.tempoBpm ?? null,
        timeSignature: rendition.timeSignature ?? null,
        chartRendition: rendition,
        uploaded: isUserHeldPdf(action.metadata) || undefined,
      });

      const pdfNavigation = openNavigation(action.source, action.replaceUrl);
      if (pdfNavigation) {
        // R-1e / #157: the URL key param should reflect whether the concert key
        // differs from the chart's catalog default. Use the real default from
        // metadata so non-default opens (history reopen, preferred key) surface
        // `?key=`, instead of always treating concertKey as the default (which
        // silently dropped the key on history reopen). Falls back to concertKey
        // when the catalog default is unknown (helper then omits `?key=`).
        effects.push(navigateToSongEffect({
          rendition,
          defaultKey: action.metadata.defaultKey ?? action.concertKey,
          defaultTempoBpm: action.metadata.tempoBpm ?? undefined,
          defaultTimeSignature: action.metadata.timeSignature ?? undefined,
          replace: pdfNavigation.replace,
          songID: action.metadata.songID,
        }));
      }

      // Stamp modal hydration onto metadata from the rendition. When params
      // is passed (every setlist open does, possibly `{}`), the rendition is
      // the truth: the modal fields are derived from it and override whatever
      // the metadata carried, including clearing them. Without params
      // (history, route, catalog), metadata that already carries hydration is
      // kept; otherwise it is derived, or the modal would initialize to its
      // hard-coded defaults even when the rendition carries chart options.
      const stampedMetadata = (() => {
        if (action.params !== undefined) {
          return {
            ...action.metadata,
            ...deriveModalHydration(rendition.options, rendition.lyricsLanguage),
          };
        }
        if (
          action.metadata.initialEnabledToggles ||
          action.metadata.initialChoiceValues ||
          action.metadata.initialExplicitOff
        ) {
          return action.metadata;
        }
        if (!rendition.options && !rendition.lyricsLanguage) return action.metadata;
        return {
          ...action.metadata,
          ...deriveModalHydration(rendition.options, rendition.lyricsLanguage),
        };
      })();

      return {
        state: {
          viewer: {
            kind: 'pdf',
            pdfUrl: action.pdfUrl,
            metadata: stampedMetadata,
            rendition,
          },
          source: action.source,
          isTransitioning: false,
          isLoadingFromRoute: false,
          catalogIndex: action.catalogIndex ?? state.catalogIndex,
          catalogTotal: action.catalogTotal ?? state.catalogTotal,
          setlistInfo: action.source.from === 'setlist'
            ? state.setlistInfo
            : null,
          arriveAtEnd: action.arriveAtEnd ?? false,
          quietToolbar: action.quietToolbar ?? false,
        },
        effects,
      };
    }

    // ------- Open Barstock -------
    case 'OPEN_BARSTOCK': {
      const effects: SongViewerSideEffect[] = [];

      // R-1a: canonical rendition. Barstock has no params carrier (no chart
      // options on barstock songs yet), so options stays undefined.
      const rendition = buildHistoryRendition({
        songTitle: action.songTitle,
        concertKey: action.concertKey,
        octaveOffset: 0,
        tempoBpm: action.tempoBpm,
        timeSignature: action.timeSignature,
      });

      // R-1c: history reads viewer.rendition.
      effects.push({
        type: 'ADD_HISTORY_ENTRY',
        songTitle: rendition.title,
        songID: action.songID ?? null,
        concertKey: rendition.concertKey,
        octaveOffset: rendition.octaveOffset,
        tempoBpm: rendition.tempoBpm ?? null,
        timeSignature: rendition.timeSignature ?? null,
        chartRendition: rendition,
      });

      const barstockNavigation = openNavigation(action.source, action.replaceUrl);
      if (barstockNavigation) {
        effects.push(navigateToSongEffect({
          rendition,
          defaultKey: action.defaultKey,
          defaultTempoBpm: action.tempoBpm ?? undefined,
          defaultTimeSignature: action.timeSignature ?? undefined,
          replace: barstockNavigation.replace,
          songID: action.songID,
        }));
      }

      return {
        state: {
          viewer: {
            kind: 'barstock',
            chartContent: action.chartContent,
            songTitle: action.songTitle,
            songID: action.songID,
            defaultKey: action.defaultKey,
            viewKey: action.viewKey,
            tempoBpm: action.tempoBpm,
            tempoStyle: action.tempoStyle,
            tempoSource: action.tempoSource ?? null,
            timeSignature: action.timeSignature,
            composer: action.composer,
            ownerId: action.ownerId,
            rendition,
          },
          source: action.source,
          isTransitioning: false,
          isLoadingFromRoute: false,
          catalogIndex: action.catalogIndex ?? state.catalogIndex,
          catalogTotal: action.catalogTotal ?? state.catalogTotal,
          setlistInfo: action.source.from === 'setlist'
            ? state.setlistInfo
            : null,
          arriveAtEnd: action.arriveAtEnd ?? false,
          quietToolbar: action.quietToolbar ?? false,
        },
        effects,
      };
    }

    // ------- Chart switcher: sheet -> derived chord chart (#267 P3) -------
    case 'SWITCH_TO_DERIVED_CHART': {
      if (state.viewer?.kind !== 'pdf') return { state, effects: [] };
      const sheet = state.viewer;

      return {
        state: {
          ...state,
          viewer: {
            kind: 'barstock',
            chartContent: action.chartContent,
            songTitle: action.songTitle,
            songID: action.songID,
            defaultKey: action.defaultKey,
            viewKey: action.viewKey,
            tempoBpm: action.tempoBpm,
            tempoStyle: null,
            tempoSource: null,
            timeSignature: action.timeSignature,
            composer: action.composer,
            // Derived charts are pipeline-owned: no owner, never editable.
            ownerId: null,
            derived: true,
            sheetReturn: sheet,
            // Same arrangement, different view — carry the sheet's rendition
            // so tempo/time-sig/key stay the ones the song is set to.
            rendition: sheet.rendition,
          },
          arriveAtEnd: false,
          quietToolbar: false,
        },
        effects: [],
      };
    }

    // ------- Chart switcher: derived chord chart -> sheet (#267 P3) -------
    case 'SWITCH_TO_SHEET': {
      if (state.viewer?.kind !== 'barstock' || !state.viewer.sheetReturn) {
        return { state, effects: [] };
      }
      const sheet = state.viewer.sheetReturn;
      const rendition = state.viewer.rendition;

      // Restore the sheet as it was left, but keep any rendition change made
      // while on the chart (the metronome writes tempo/time-sig through
      // UPDATE_RENDITION; those need no re-render).
      //
      // The key CAN diverge since #240 PR 4 dropped the derived-chart
      // transpose gate: a key picked on the derived chord chart persists on
      // the source song's identity (one canonical key per song), so the sheet
      // has to follow it back. `sheetReturn.pdfUrl` and `metadata.key` were
      // captured at switch time, so when the key moved we re-stamp
      // `metadata.key` — every consumer reads it, not the rendition (toolbar
      // key chip, Groove Sync leader share, download filename, handleRefresh;
      // see the #451 note on UPDATE_RENDITION) — and emit REGENERATE_PDF so
      // the rendered page catches up. `defaultKey` stays put: it is the
      // chart's authored key, the "is this transposed?" reference.
      const keyMoved = !sameKey(rendition.concertKey, sheet.metadata.key);

      return {
        state: {
          ...state,
          viewer: {
            ...sheet,
            rendition,
            metadata: keyMoved
              ? { ...sheet.metadata, key: rendition.concertKey }
              : sheet.metadata,
          },
          arriveAtEnd: false,
          quietToolbar: false,
        },
        effects: keyMoved
          ? [{
              type: 'REGENERATE_PDF',
              songTitle: sheet.metadata.songTitle,
              songID: sheet.metadata.songID ?? null,
              rendition,
              availableParams: sheet.metadata.availableParams,
              availableOptions: sheet.metadata.availableOptions,
            }]
          : [],
      };
    }

    // ------- Barstock Key Changed -------
    case 'BARSTOCK_KEY_CHANGED': {
      if (state.viewer?.kind !== 'barstock') return { state, effects: [] };

      const title = state.viewer.songTitle;
      const effects: SongViewerSideEffect[] = [];

      // R-1c: build the new rendition first so state, history, and setlist
      // persist share one object.
      // #240 arc follow-up: picker hands us a chart-form key ('Eb') for
      // DISPLAY (viewKey below stays exactly that); storage is API form
      // everywhere else, so normalize before it lands in rendition.
      const newBarstockRendition: ChartRendition = {
        ...state.viewer.rendition,
        concertKey: normalizeKeyToApi(action.newViewKey),
      };

      effects.push({
        type: 'SAVE_PREFERRED_KEY',
        songTitle: title,
        newKey: newBarstockRendition.concertKey,
        defaultKey: action.defaultKey,
      });

      // #300: on a book-bound setlist the item belongs to the book and the
      // document is shared by the band — the key change lives only in the
      // SAVE_PREFERRED_KEY effect above, which every reader has to themselves.
      if (
        state.setlistInfo &&
        canPersistSetlistItem(state.setlistInfo.bookBound, state.setlistInfo.canWriteItem)
      ) {
        effects.push({
          type: 'PERSIST_SETLIST_RENDITION',
          setlistId: state.setlistInfo.setlistId,
          itemId: state.setlistInfo.itemId,
          rendition: newBarstockRendition,
          fields: ['concertKey'],
          setlistName: state.setlistInfo.setlistName,
        });
      } else if (state.setlistInfo) {
        effects.push({
          type: 'SETLIST_WRITE_NOTICE',
          outcome: canPersistSetlistItem(false, state.setlistInfo.canWriteItem) ? 'book-held' : 'read-only',
          setlistName: state.setlistInfo.setlistName,
          ownerName: state.setlistInfo.ownerName,
          songTitle: newBarstockRendition.title,
        });
      }

      effects.push({
        type: 'ADD_HISTORY_ENTRY',
        songTitle: newBarstockRendition.title,
        songID: state.viewer.songID ?? null,
        concertKey: newBarstockRendition.concertKey,
        octaveOffset: newBarstockRendition.octaveOffset,
        tempoBpm: newBarstockRendition.tempoBpm ?? null,
        timeSignature: newBarstockRendition.timeSignature ?? null,
        chartRendition: newBarstockRendition,
      });

      if (!state.setlistInfo) {
        effects.push(navigateToSongEffect({
          rendition: newBarstockRendition,
          defaultKey: action.defaultKey,
          defaultTempoBpm: state.viewer.tempoBpm ?? undefined,
          defaultTimeSignature: state.viewer.timeSignature ?? undefined,
          replace: true,
          songID: state.viewer.songID,
        }));
      }

      return {
        state: {
          ...state,
          viewer: {
            ...state.viewer,
            viewKey: action.newViewKey,
            rendition: newBarstockRendition,
          },
        },
        effects,
      };
    }

    // ------- PDF Refreshed -------
    case 'PDF_REFRESHED': {
      // A render that lands nowhere, on every drop path below: a URL this viewer
      // made (engraved here, or an owned blob) is the viewer's to release.
      const dropped: ReducerResult = {
        state,
        effects: (action.engravedHere || action.ownedUrl) && action.newUrl.startsWith('blob:')
          ? [{ type: 'REVOKE_OBJECT_URL', url: action.newUrl }]
          : [],
      };
      if (state.viewer?.kind !== 'pdf') return dropped;
      // A late-arriving render from an async regenerate must not land on a
      // DIFFERENT song's viewer if the user switched away while it was in
      // flight. Title is this app's song identity (CLAUDE.md).
      if (state.viewer.metadata.songTitle !== action.songTitle) return dropped;
      // Two versions of one song share a title: a render made for one must not
      // land on the other after a version swap (chart import Phase 3).
      if (action.songID !== undefined && (action.songID ?? null) !== (state.viewer.metadata.songID ?? null)) return dropped;
      // The ownership mark follows the URL: set for an engraved one, cleared
      // when a server PDF replaces it. Unchanged metadata keeps its identity.
      const engraved = !!action.engravedHere;
      // A fresh render is no longer the copy shown as last saved (#1012).
      const metadata = !!state.viewer.metadata.engravedHere === engraved && !state.viewer.metadata.shownAsLastSaved
        ? state.viewer.metadata
        : { ...state.viewer.metadata, engravedHere: engraved || undefined, shownAsLastSaved: undefined };
      return {
        state: {
          ...state,
          viewer: { ...state.viewer, pdfUrl: action.newUrl, metadata },
        },
        effects: [],
      };
    }

    // ------- Catalog Navigation -------
    case 'CATALOG_NAV_START': {
      return {
        state: { ...state, isTransitioning: true },
        effects: [],
      };
    }

    case 'CATALOG_NAV_FAILED': {
      return {
        state: { ...state, isTransitioning: false, isLoadingFromRoute: false },
        effects: [],
      };
    }

    case 'CATALOG_NAV_PDF': {
      const rendition = buildHistoryRendition({
        songTitle: action.metadata.songTitle,
        concertKey: action.metadata.key,
        octaveOffset: 0,
        tempoBpm: action.metadata.tempoBpm,
        timeSignature: action.metadata.timeSignature,
      });
      return {
        state: {
          ...state,
          viewer: {
            kind: 'pdf',
            pdfUrl: action.pdfUrl,
            metadata: action.metadata,
            rendition,
          },
          source: { from: 'catalog', catalogIndex: action.newIndex },
          isTransitioning: false,
          catalogIndex: action.newIndex,
          catalogTotal: action.catalogTotal,
          arriveAtEnd: action.arriveAtEnd ?? false,
          quietToolbar: action.quietToolbar ?? false,
        },
        effects: [
          navigateToSongEffect({
            rendition,
            defaultKey: action.metadata.key,
            defaultTempoBpm: action.metadata.tempoBpm ?? undefined,
            defaultTimeSignature: action.metadata.timeSignature ?? undefined,
            replace: true,
            songID: action.metadata.songID,
          }),
        ],
      };
    }

    case 'CATALOG_NAV_BARSTOCK': {
      const rendition = buildHistoryRendition({
        songTitle: action.songTitle,
        concertKey: action.concertKey,
        octaveOffset: 0,
        tempoBpm: action.tempoBpm,
        timeSignature: action.timeSignature,
      });
      return {
        state: {
          ...state,
          viewer: {
            kind: 'barstock',
            chartContent: action.chartContent,
            songTitle: action.songTitle,
            songID: action.songID,
            defaultKey: action.defaultKey,
            viewKey: action.viewKey,
            tempoBpm: action.tempoBpm,
            tempoStyle: action.tempoStyle,
            tempoSource: action.tempoSource ?? null,
            timeSignature: action.timeSignature,
            composer: action.composer,
            ownerId: action.ownerId,
            rendition,
          },
          source: { from: 'catalog', catalogIndex: action.newIndex },
          isTransitioning: false,
          catalogIndex: action.newIndex,
          catalogTotal: action.catalogTotal,
          arriveAtEnd: action.arriveAtEnd ?? false,
          quietToolbar: action.quietToolbar ?? false,
        },
        effects: [
          navigateToSongEffect({
            rendition,
            defaultKey: action.defaultKey,
            defaultTempoBpm: action.tempoBpm ?? undefined,
            defaultTimeSignature: action.timeSignature ?? undefined,
            replace: true,
            songID: action.songID,
          }),
        ],
      };
    }

    // ------- Setlist Info -------
    case 'SET_SETLIST_INFO': {
      return {
        state: { ...state, setlistInfo: action.info },
        effects: [],
      };
    }

    // ------- Arrival consumed -------
    case 'ARRIVAL_CONSUMED': {
      if (!state.arriveAtEnd) return { state, effects: [] };
      return { state: { ...state, arriveAtEnd: false }, effects: [] };
    }

    // ------- Close -------
    case 'CLOSE': {
      const dest = closeDestinationFor(state.source);
      const effects: SongViewerSideEffect[] = [];
      if (dest !== null) {
        effects.push({ type: 'NAVIGATE_TO_PATH', path: dest });
      }
      return {
        state: { ...initialState },
        effects,
      };
    }

    // ------- Browser Navigated Away (back button) -------
    case 'BROWSER_NAVIGATED_AWAY': {
      return {
        state: { ...initialState },
        effects: [],
      };
    }

    // ------- Patch Metadata Tempo -------
    case 'PATCH_METADATA_TEMPO': {
      if (state.viewer?.kind !== 'pdf') return { state, effects: [] };
      const patchedRendition: ChartRendition = { ...state.viewer.rendition };
      if (typeof action.tempoBpm === 'number' && action.tempoBpm > 0) {
        patchedRendition.tempoBpm = action.tempoBpm;
      } else {
        delete patchedRendition.tempoBpm;
      }
      if (typeof action.timeSignature === 'string' && action.timeSignature.length > 0) {
        patchedRendition.timeSignature = action.timeSignature;
      } else {
        delete patchedRendition.timeSignature;
      }
      return {
        state: {
          ...state,
          viewer: {
            ...state.viewer,
            metadata: {
              ...state.viewer.metadata,
              tempoBpm: action.tempoBpm,
              tempoStyle: action.tempoStyle,
              timeSignature: action.timeSignature,
            },
            rendition: patchedRendition,
          },
        },
        effects: [],
      };
    }

    // ------- PDF Details Edited -------
    case 'PDF_DETAILS_EDITED': {
      const viewer = state.viewer;
      if (viewer?.kind !== 'pdf' || !viewer.metadata.uploaded || viewer.metadata.songID !== action.songID) {
        return { state, effects: [] };
      }
      return {
        state: {
          ...state,
          viewer: {
            ...viewer,
            metadata: { ...viewer.metadata, songTitle: action.title, key: action.key, defaultKey: action.key },
            rendition: { ...viewer.rendition, title: action.title, concertKey: action.key },
          },
        },
        effects: [],
      };
    }

    // ------- Route Loading -------
    case 'ROUTE_LOADING_START': {
      return {
        state: { ...state, isLoadingFromRoute: true },
        effects: [],
      };
    }

    case 'ROUTE_LOADING_END': {
      return {
        state: { ...state, isLoadingFromRoute: false },
        effects: [],
      };
    }

    // ------- R-1b: UPDATE_RENDITION (canonical mutator, no callers yet) -------
    case 'UPDATE_RENDITION': {
      if (!state.viewer) return { state, effects: [] };
      const patch = action.patch;
      if (!patch || Object.keys(patch).length === 0) return { state, effects: [] };

      const prior = state.viewer.rendition;
      const merged: ChartRendition = { ...prior, ...patch };
      if (chartRenditionsEqual(merged, prior)) return { state, effects: [] };

      const keyChanged = patch.concertKey !== undefined && patch.concertKey !== prior.concertKey;
      const octaveChanged = patch.octaveOffset !== undefined && patch.octaveOffset !== prior.octaveOffset;
      const optionsChanged = patch.options !== undefined; // replace semantics: any options patch is a change
      const lyricsChanged = patch.lyricsLanguage !== undefined && patch.lyricsLanguage !== prior.lyricsLanguage;
      const renderAffecting = keyChanged || octaveChanged || optionsChanged || lyricsChanged;

      const effects: SongViewerSideEffect[] = [];

      // History: every meaningful rendition change is a row (R-2 adds
      // debouncing at the dispatch site for tempo slider).
      effects.push({
        type: 'ADD_HISTORY_ENTRY',
        songTitle: merged.title,
        songID: (state.viewer.kind === 'pdf' ? state.viewer.metadata.songID : state.viewer.songID) ?? null,
        concertKey: merged.concertKey,
        octaveOffset: merged.octaveOffset,
        tempoBpm: merged.tempoBpm,
        timeSignature: merged.timeSignature,
        chartRendition: merged,
        uploaded: state.viewer.kind === 'pdf' ? isUserHeldPdf(state.viewer.metadata) || undefined : undefined,
      });

      if (keyChanged) {
        // SAVE_PREFERRED_KEY needs a defaultKey. PDF: viewer.metadata.defaultKey
        // (falls back to current key). Barstock: viewer.defaultKey.
        const defaultKey = state.viewer.kind === 'pdf'
          ? (state.viewer.metadata.defaultKey ?? state.viewer.metadata.key)
          : state.viewer.defaultKey;
        effects.push({
          type: 'SAVE_PREFERRED_KEY',
          songTitle: merged.title,
          newKey: merged.concertKey,
          defaultKey,
        });
      }

      if (state.setlistInfo) {
        // Rendition propagation review, fix 4: ONE effect with the merged
        // rendition and the fields this patch changed. B1 (2026-09-19): a
        // reader (canWriteItem false) never writes the item. #300: on a
        // book-bound setlist the KEY is withheld — it became the reader's own
        // preference via SAVE_PREFERRED_KEY above — while every other changed
        // field still lands. Octave is untouched by #300 (open with Eric).
        if (!canPersistSetlistItem(false, state.setlistInfo.canWriteItem)) {
          effects.push({
            type: 'SETLIST_WRITE_NOTICE',
            outcome: 'read-only',
            setlistName: state.setlistInfo.setlistName,
            ownerName: state.setlistInfo.ownerName,
            songTitle: merged.title,
          });
        } else {
          const keyWritable = canPersistSetlistItem(state.setlistInfo.bookBound, state.setlistInfo.canWriteItem);
          const changed = changedRenditionFields(prior, merged, patch);
          const keyHeld = !keyWritable && changed.includes('concertKey');
          if (keyHeld) {
            effects.push({
              type: 'SETLIST_WRITE_NOTICE',
              outcome: 'book-held',
              setlistName: state.setlistInfo.setlistName,
              ownerName: state.setlistInfo.ownerName,
              songTitle: merged.title,
            });
          }
          const fields = changed
            .filter((field) => field !== 'concertKey' || keyWritable);
          if (fields.length > 0) {
            effects.push({
              type: 'PERSIST_SETLIST_RENDITION',
              setlistId: state.setlistInfo.setlistId,
              itemId: state.setlistInfo.itemId,
              rendition: merged,
              fields,
              keyHeld: keyHeld || undefined,
              setlistName: state.setlistInfo.setlistName,
            });
          }
        }
      } else if (renderAffecting) {
        // Re-emit URL for non-setlist sources when render-affecting fields change.
        const defaultKey = state.viewer.kind === 'pdf'
          ? (state.viewer.metadata.defaultKey ?? state.viewer.metadata.key)
          : state.viewer.defaultKey;
        const defaultTempoBpm = state.viewer.kind === 'pdf'
          ? state.viewer.metadata.tempoBpm ?? undefined
          : state.viewer.tempoBpm ?? undefined;
        const defaultTimeSignature = state.viewer.kind === 'pdf'
          ? state.viewer.metadata.timeSignature ?? undefined
          : state.viewer.timeSignature ?? undefined;
        effects.push(navigateToSongEffect({
          rendition: merged,
          defaultKey,
          defaultTempoBpm,
          defaultTimeSignature,
          replace: true,
          songID: state.viewer.kind === 'pdf' ? state.viewer.metadata.songID : state.viewer.songID,
        }));
      }

      // Merge rendition into viewer state. For PDF viewers, re-stamp the modal
      // hydration metadata whenever options/language change so the Chart Options
      // modal reopens on the current selection (it reads metadata, not rendition)
      // and any re-sync renders the current chord-set rather than the opened one.
      //
      // #396 follow-up: `metadata.key` is re-stamped on a key change for the
      // same reason. metadata describes the chart currently on screen, and a
      // key pick re-renders that chart — but metadata.key was stamped once at
      // OPEN_PDF and never moved, so every consumer that reads it kept showing
      // (or sending) the key the chart was OPENED at: the toolbar key chip
      // (PDFViewer keyChipParts(metadata.key)), the Groove Sync leader share,
      // the print/share key, and handleRefresh's regenerate. `defaultKey` is
      // deliberately untouched — that is the chart's authored key, the
      // "is this transposed?" reference.
      const newViewer: ViewerMode = state.viewer.kind === 'pdf'
        ? {
            ...state.viewer,
            rendition: merged,
            metadata: (optionsChanged || lyricsChanged || keyChanged)
              ? {
                  ...state.viewer.metadata,
                  ...(keyChanged ? { key: merged.concertKey } : {}),
                  ...((optionsChanged || lyricsChanged)
                    ? deriveModalHydration(merged.options, merged.lyricsLanguage)
                    : {}),
                }
              : state.viewer.metadata,
          }
        : { ...state.viewer, rendition: merged };

      return {
        state: { ...state, viewer: newViewer },
        effects,
      };
    }

    default:
      return { state, effects: [] };
  }
}
