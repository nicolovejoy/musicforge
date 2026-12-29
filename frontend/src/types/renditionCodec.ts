// Rendition codec — one encode/decode pair per carrier for ChartRendition.
//
// Rendition propagation review (docs/superpowers/specs/2026-09-25-rendition-
// propagation-review.md §3). Every carrier used to hand-pick fields, so a new
// field was silently dropped by whichever hop forgot it. Now:
//   - CARRIER_FIELDS is typed over every key of ChartRendition: adding a field
//     fails to compile until each carrier says 'carried' or why not;
//   - encoders take a whole ChartRendition, never loose fields;
//   - renditionCodec.contract.test.ts round-trips a fully populated rendition
//     through each carrier and asserts the table's projection comes back.

import type { ChartRendition } from './chartRendition';
import { decodeFromSetlistItem, decodeFromSharedSong, renditionToGenerateParams } from './chartRendition';
import type { SetlistItem } from './setlist';
import type { SharedSong } from '@/services/grooveSyncService';
import { BARSTOCK_PRESENTATION_OPTION_KEYS, type RenditionPatch } from '@/services/setlistItemsLogic';
import { buildSongUrlSearch, resolveRouteParams } from '@/routes/songRouteLogic';
import { buildSongViewRecord, songViewFromRendition, type SongViewHistoryEntry } from '@/utils/songViewRecord';
import type { ChartLayout } from '@/utils/chartLayout';

export { decodeFromSharedSong, decodeFromSetlistItem };

export type Carrier = 'sharedSong' | 'setlistItem' | 'historyEntry' | 'url' | 'generateParams';
export type FieldPolicy = 'carried' | { notCarried: string };
export type CarrierTable = { readonly [F in keyof Required<ChartRendition>]: FieldPolicy };

export const CARRIER_FIELDS: { readonly [C in Carrier]: CarrierTable } = {
  // A barstock leader broadcasts through the same encoder, so it now carries
  // whatever its rendition holds (leak 10). Barstock has no octave/options UI
  // today; those fields are simply absent from its rendition.
  sharedSong: {
    title: 'carried',
    concertKey: 'carried',
    octaveOffset: 'carried',
    tempoBpm: 'carried',
    timeSignature: 'carried',
    lyricsLanguage: 'carried',
    options: 'carried',
  },
  setlistItem: {
    title: 'carried',
    concertKey: 'carried',
    octaveOffset: 'carried',
    tempoBpm: 'carried',
    timeSignature: 'carried',
    lyricsLanguage: 'carried',
    options: 'carried',
  },
  // History stores the whole rendition as-is (entry.chartRendition).
  historyEntry: {
    title: 'carried',
    concertKey: 'carried',
    octaveOffset: 'carried',
    tempoBpm: 'carried',
    timeSignature: 'carried',
    lyricsLanguage: 'carried',
    options: 'carried',
  },
  url: {
    title: { notCarried: 'the /song/:slug path carries the title; this codec covers the search string only' },
    concertKey: 'carried',
    octaveOffset: 'carried',
    tempoBpm: 'carried',
    timeSignature: 'carried',
    lyricsLanguage: 'carried',
    options: { notCarried: 'product call pending, leak 11' },
  },
  // The api.generatePDF call: title/key/octave are positional arguments,
  // options + lyricsLanguage travel in `params`.
  generateParams: {
    title: 'carried',
    concertKey: 'carried',
    octaveOffset: 'carried',
    tempoBpm: { notCarried: 'the engraving does not depend on tempo; the metronome reads it from the rendition' },
    timeSignature: { notCarried: 'the engraving does not depend on it; the metronome reads it from the rendition' },
    lyricsLanguage: 'carried',
    options: 'carried',
  },
};

/** The rendition as `c` carries it: fields the table marks notCarried are
 *  dropped, undefined fields are dropped. For the url carrier the result has
 *  no `title` — it is a comparison value, not a renderable rendition. */
export function projectForCarrier(r: ChartRendition, c: Carrier): ChartRendition {
  const table = CARRIER_FIELDS[c];
  const out: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(r)) {
    if (value === undefined) continue;
    if (table[field as keyof CarrierTable] === 'carried') out[field] = value;
  }
  return out as unknown as ChartRendition;
}

// ---------------------------------------------------------------------------
// sharedSong
// ---------------------------------------------------------------------------

/** Page state for the SharedSong wire shape. currentPage / pageCount /
 *  visiblePages are SharedSong-only and deliberately OUTSIDE ChartRendition,
 *  so CARRIER_FIELDS does not cover them; the parked follower two-page item
 *  lands here, not in the table. The chart reference (chartId / version /
 *  userHeld, #683) rides here too: it says which chart, not how it renders. */
export interface SharedSongCtx {
  source: SharedSong['source'];
  currentPage: number;
  /** 0 means "no pages" (barstock): the field is omitted, because the
   *  follower reads `pageCount ?? numPages`. */
  pageCount: number;
  visiblePageCount?: number;
  /** The open chart's canonical id, when its holding has one. */
  chartId?: string;
  /** The open chart's version (sha256), when its holding has one. */
  version?: string;
  /** The open chart is held in the leader's own Drive. */
  userHeld?: true;
  /** One song of a PDF with many songs: its page range (`formatPageRange` form). The caller passes it for a PDF only. */
  pages?: string;
  /** The leader shows the chords view of the chart (#1087). */
  view?: 'chords';
  /** On the chords view, the version whose form is on screen; written only when it is not `version`. */
  formVersion?: string;
  /** The leader's resolved layout (#987): the level the leader's chart is
   *  drawn at. Not a rendition field: the preference half never enters a
   *  ChartRendition, so it rides the context like the page state. The caller
   *  passes it for LilyPond sources only. */
  layout?: ChartLayout;
}

/** ChartRendition + page context → SharedSong. Optional fields are set only
 *  when present — Firestore rejects undefined values. */
export function encodeSharedSong(r: ChartRendition, ctx: SharedSongCtx): SharedSong {
  const song: SharedSong = {
    title: r.title,
    concertKey: r.concertKey,
    source: ctx.source,
    octaveOffset: r.octaveOffset ?? 0,
    currentPage: ctx.currentPage,
  };
  if (ctx.pageCount > 0) song.pageCount = ctx.pageCount;
  if (ctx.visiblePageCount != null) song.visiblePages = ctx.visiblePageCount;
  if (r.lyricsLanguage) song.lyricsLanguage = r.lyricsLanguage;
  if (r.options) {
    // Personal barstock presentation prefs ride on the setlist item's options
    // bag; they never leave the account (Task 3 fix round 1).
    const params = { ...r.options };
    for (const k of BARSTOCK_PRESENTATION_OPTION_KEYS) delete params[k];
    if (Object.keys(params).length > 0) song.params = params;
  }
  if (typeof r.tempoBpm === 'number' && r.tempoBpm > 0) song.tempoBpm = r.tempoBpm;
  if (r.timeSignature) song.timeSignature = r.timeSignature;
  if (ctx.chartId) song.chartId = ctx.chartId;
  if (ctx.version) song.version = ctx.version;
  if (ctx.userHeld === true) song.userHeld = true;
  if (ctx.pages) song.pages = ctx.pages;
  if (ctx.view === 'chords') song.view = 'chords';
  if (ctx.view === 'chords' && ctx.formVersion && ctx.formVersion !== ctx.version) song.formVersion = ctx.formVersion;
  if (ctx.layout) song.layout = ctx.layout;
  return song;
}

// ---------------------------------------------------------------------------
// setlistItem
// ---------------------------------------------------------------------------

export type SetlistItemRenditionPatch = RenditionPatch;

/** Whole-rendition patch for applyRenditionPatch. An absent tempo is spelled
 *  `tempoBpm: null` ("use the catalog tempo"); options are sent whole
 *  (applyRenditionPatch decides how they land — see setlistItemsLogic.ts).
 *  `fields` narrows the patch to the fields a change actually touched, so an
 *  octave edit never pins the catalog tempo onto an item that had none. */
export function encodeSetlistItemPatch(
  r: ChartRendition,
  fields?: ReadonlyArray<keyof ChartRendition>,
): SetlistItemRenditionPatch {
  const full: SetlistItemRenditionPatch = {
    concertKey: r.concertKey,
    octaveOffset: r.octaveOffset,
    tempoBpm: r.tempoBpm ?? null,
    options: r.options ?? {},
  };
  if (r.timeSignature !== undefined) full.timeSignature = r.timeSignature;
  if (r.lyricsLanguage !== undefined) full.lyricsLanguage = r.lyricsLanguage;
  if (!fields) return full;
  const picked: Record<string, unknown> = {};
  for (const field of fields) {
    if (field in full) picked[field] = (full as Record<string, unknown>)[field];
  }
  return picked as SetlistItemRenditionPatch;
}

/** A stored setlist item → its rendition (canonical field first, legacy
 *  flat fields through the tolerant decoder). */
export function decodeSetlistItem(item: SetlistItem): ChartRendition {
  return item.rendition ?? decodeFromSetlistItem({
    songTitle: item.songTitle,
    octaveOffset: item.octaveOffset,
    concertKey: item.concertKey ?? undefined,
    lyricsLanguage: item.lyricsLanguage,
    params: item.params,
  });
}

/** The song's catalog tempo / time signature: the catalog entry's values,
 *  not the tempo the chart opened at (which may be a setlist override). */
export interface CatalogTempo {
  tempoBpm?: number | null;
  timeSignature?: string | null;
}

/** A NEW setlist item stores only the tempo/time signature the user actually
 *  changed: the viewer's rendition is seeded with the song's defaults at open,
 *  and storing those would pin them as an override (a later catalog tempo
 *  edit would never show in that setlist). Unknown defaults strip nothing. */
export function stripCatalogTempo(r: ChartRendition, catalog: CatalogTempo): ChartRendition {
  const out: ChartRendition = { ...r };
  if (catalog.tempoBpm != null && out.tempoBpm === catalog.tempoBpm) delete out.tempoBpm;
  if (catalog.timeSignature != null && out.timeSignature === catalog.timeSignature) delete out.timeSignature;
  return out;
}

// ---------------------------------------------------------------------------
// url
// ---------------------------------------------------------------------------

/** The chart's catalog defaults; a field equal to its default stays out of
 *  the URL (and comes back as the default). */
export interface UrlDefaults {
  defaultKey: string;
  defaultTempoBpm?: number;
  defaultTimeSignature?: string;
}

export function encodeUrlSearch(r: ChartRendition, defaults: UrlDefaults): string {
  return buildSongUrlSearch({
    concertKey: r.concertKey,
    defaultKey: defaults.defaultKey,
    octave: r.octaveOffset,
    lyricsLanguage: r.lyricsLanguage,
    tempoBpm: r.tempoBpm,
    timeSignature: r.timeSignature,
    defaultTempoBpm: defaults.defaultTempoBpm,
    defaultTimeSignature: defaults.defaultTimeSignature,
  });
}

export function decodeUrlSearch(search: string, defaults: UrlDefaults): Partial<ChartRendition> {
  const p = resolveRouteParams(new URLSearchParams(search), defaults.defaultKey);
  const out: Partial<ChartRendition> = {
    concertKey: p.key,
    octaveOffset: Number.isFinite(p.octave) ? p.octave : 0,
  };
  if (p.lyricsLanguage) out.lyricsLanguage = p.lyricsLanguage;
  const tempoBpm = p.tempoBpm ?? defaults.defaultTempoBpm;
  if (tempoBpm !== undefined) out.tempoBpm = tempoBpm;
  const timeSignature = p.timeSignature ?? defaults.defaultTimeSignature;
  if (timeSignature !== undefined) out.timeSignature = timeSignature;
  return out;
}

// ---------------------------------------------------------------------------
// historyEntry
// ---------------------------------------------------------------------------

export function encodeHistoryEntry(r: ChartRendition, instrumentId: string): SongViewHistoryEntry {
  return buildSongViewRecord(songViewFromRendition(r), instrumentId, []).entry;
}

export function decodeHistoryEntry(entry: Pick<SongViewHistoryEntry, 'chartRendition'>): ChartRendition {
  return entry.chartRendition;
}

// ---------------------------------------------------------------------------
// generateParams (the api.generatePDF request)
// ---------------------------------------------------------------------------

export interface GenerateRequest {
  songTitle: string;
  concertKey: string;
  octaveOffset: number;
  params?: Record<string, string | boolean>;
}

export function encodeGenerateRequest(r: ChartRendition): GenerateRequest {
  const req: GenerateRequest = { songTitle: r.title, concertKey: r.concertKey, octaveOffset: r.octaveOffset };
  const params = renditionToGenerateParams(r);
  if (params) req.params = params;
  return req;
}

export function decodeGenerateRequest(req: GenerateRequest): ChartRendition {
  return decodeFromSetlistItem({
    songTitle: req.songTitle,
    concertKey: req.concertKey,
    octaveOffset: req.octaveOffset,
    params: req.params,
  });
}
