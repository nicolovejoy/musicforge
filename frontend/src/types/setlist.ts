// Setlist types for Firestore

import type { Timestamp } from 'firebase/firestore';
import { normalizeKeyToApi } from '@/utils/keyConvert';
import { renditionToGenerateParams, type ChartRendition } from './chartRendition';

export interface SetlistItem {
  id: string;
  songTitle: string;
  /**
   * Stable opaque song id (#88) resolved from the catalog at add-time.
   * Optional during the migration window — items written before the
   * songID rollout (or by older clients) carry only `songTitle` and
   * resolve through the title-based fallback.
   */
  songID?: string | null;
  /**
   * Bundle redesign (2026-10-03): the canonical `publisher/song-id` of a
   * user-held chart, written by a bundle import. An item with a `chartId` and
   * no `songID` names a chart this user does not hold: it resolves to nothing
   * (never to a same-titled catalog song) and the row says where to get it.
   */
  chartId?: string;
  /**
   * Chart import Phase 3, Part B: an uploaded PDF row's file hash (the
   * entry's `chart_sha256`), so a reader who holds the same bytes under
   * another id opens them as an exact match. Written only by a row built from
   * a PDF shelf entry; JSON and bundle import never set it.
   */
  pdfSha256?: string;
  /**
   * An uploaded PDF row's own key at the time it was added, in API form
   * (`normalizeKeyToApi` of the entry's `default_key`); absent when the PDF
   * has no key. The row's rendition stores no key for a PDF, so this is how a
   * score standing in for the PDF (chart import Phase 3, Part B) opens in the
   * owner's key, as a Groove Sync follower's does. Written with `pdfSha256`;
   * JSON and bundle import never set it.
   */
  pdfKey?: string;
  /**
   * One song of a PDF with many songs: its pages of that PDF, `formatPageRange`
   * form (`7-12`). Written with `pdfSha256`, so a reader holding the same bytes
   * under another file id opens the same song, never another song of the file.
   * JSON and bundle import never set it.
   */
  pdfPages?: string;
  position: number;
  notes: string | null;
  isSetBreak?: boolean;
  /** Canonical render recipe. Always present on items written by R-3c and later;
   *  resolvers below tolerate older docs that pre-date the migration. */
  rendition?: ChartRendition;
  /** Edition basis snapshot written by book projection (#207) — the book's
   *  authored key/options at last projection, so the next projection can tell
   *  user overrides from stale edition values. Absent on non-book setlists. */
  edition?: { concertKey: string; options?: Record<string, string | boolean> };

  // R-3c: legacy fields — read-only fallback for items written before
  // tools/migrate_setlist_renditions.py ran. Writers do not emit these.
  /** @deprecated read-only; resolved via rendition.octaveOffset */
  octaveOffset?: number;
  /** @deprecated read-only; resolved via rendition.options + reserved keys */
  params?: Record<string, string | boolean>;
  /** @deprecated read-only; resolved via rendition.concertKey */
  concertKey?: string | null;
  /** @deprecated read-only; resolved via rendition.lyricsLanguage */
  lyricsLanguage?: string;
}

/** Resolve the effective key for a setlist item (rendition → params.whatKey → concertKey fallback).
 *  Tolerant read (#240): the field holds API form from the PDF viewer and chart
 *  form from the barstock viewer, so the result is normalized to API form. */
export function resolveItemKey(item: SetlistItem): string | null {
  if (item.rendition?.concertKey) return normalizeKeyToApi(item.rendition.concertKey);
  if (item.params?.whatKey && typeof item.params.whatKey === 'string') {
    return normalizeKeyToApi(item.params.whatKey);
  }
  return item.concertKey ? normalizeKeyToApi(item.concertKey) : (item.concertKey ?? null);
}

/** Resolve lyrics language for a setlist item (rendition → params → flat field fallback) */
export function resolveItemLyricsLanguage(item: SetlistItem): string | undefined {
  if (item.rendition?.lyricsLanguage) return item.rendition.lyricsLanguage;
  if (item.params?.lyricsLanguage && typeof item.params.lyricsLanguage === 'string') {
    return item.params.lyricsLanguage;
  }
  return item.lyricsLanguage;
}

/** Resolve tempo BPM for a setlist item (rendition → params.tempoBpm → null) */
export function resolveItemTempoBpm(item: SetlistItem): number | null {
  if (typeof item.rendition?.tempoBpm === 'number' && item.rendition.tempoBpm > 0) {
    return item.rendition.tempoBpm;
  }
  const raw = item.params?.tempoBpm;
  if (typeof raw === 'string') {
    const val = Number(raw);
    if (!isNaN(val) && val > 0) return val;
  }
  return null;
}

/** Resolve time signature for a setlist item (rendition → params.timeSignature → null) */
export function resolveItemTimeSignature(item: SetlistItem): string | null {
  if (item.rendition?.timeSignature) return item.rendition.timeSignature;
  if (item.params?.timeSignature && typeof item.params.timeSignature === 'string') {
    return item.params.timeSignature;
  }
  return null;
}

/** Resolve octave offset for a setlist item (rendition → top-level field). Always returns a number. */
export function resolveItemOctaveOffset(item: SetlistItem): number {
  if (typeof item.rendition?.octaveOffset === 'number') return item.rendition.octaveOffset;
  return item.octaveOffset ?? 0;
}

const RESERVED_PARAMS = new Set(['whatKey', 'lyricsLanguage', 'tempoBpm', 'timeSignature']);

/** Get all non-reserved params (boolean flags, instrument, clef, etc.).
 *  Prefers rendition.options (canonical, R-3c+) over legacy params. */
export function resolveItemExtraParams(item: SetlistItem): Record<string, string | boolean> | undefined {
  const source = item.rendition?.options ?? item.params;
  if (!source) return undefined;
  const extra: Record<string, string | boolean> = {};
  for (const [k, v] of Object.entries(source)) {
    if (!RESERVED_PARAMS.has(k)) {
      extra[k] = v;
    }
  }
  return Object.keys(extra).length > 0 ? extra : undefined;
}

/** Split a setlist item's non-reserved params into hydration props for
 *  ChartOptionsModal — `initialEnabledToggles` (keys with `true`) and
 *  `initialChoiceValues` (string-valued keys) and `initialExplicitOff` (keys with
 *  exactly `false`, #987). Ported from how the retired iOS app built its
 *  paramsState snapshot from the same data. */
export function resolveItemModalHydration(item: SetlistItem): {
  initialEnabledToggles?: Set<string>;
  initialChoiceValues?: Record<string, string>;
  initialExplicitOff?: Set<string>;
} {
  const extras = resolveItemExtraParams(item);
  if (!extras) return {};
  const toggles = new Set<string>();
  const choices: Record<string, string> = {};
  const off = new Set<string>();
  for (const [k, v] of Object.entries(extras)) {
    if (v === true) toggles.add(k);
    else if (v === false) off.add(k);
    else if (typeof v === 'string') choices[k] = v;
  }
  return {
    initialEnabledToggles: toggles.size > 0 ? toggles : undefined,
    initialChoiceValues: Object.keys(choices).length > 0 ? choices : undefined,
    initialExplicitOff: off.size > 0 ? off : undefined,
  };
}

/**
 * One audience a setlist is shared with, read-only (#560).
 *
 * The noun is **group**, never band. `kind: 'user'` is a direct share with one
 * account; `kind: 'link'` is reserved for the link-share route and is not
 * written by the client yet. Stored as an array so one `array-contains-any`
 * query can fetch everything shared with a reader.
 */
export interface SetlistShare {
  kind: 'group' | 'user' | 'link';
  id: string;
}

/** The PDF request and its viewer metadata must describe the same saved item. */
export function resolveItemPdfConfig(item: SetlistItem) {
  const lyricsLanguage = resolveItemLyricsLanguage(item);
  const hydration = resolveItemModalHydration(item);
  if (lyricsLanguage) {
    hydration.initialChoiceValues = { ...hydration.initialChoiceValues, lyricsLanguage };
  }
  return {
    params: renditionToGenerateParams({ options: resolveItemExtraParams(item), lyricsLanguage }),
    ...hydration,
  };
}

export interface Setlist {
  id: string;
  name: string;
  ownerId: string;
  /** Mirror of the FIRST group share, kept through the migration window only.
   *  Nothing removes it in this wave; readers should prefer `shares`. */
  groupId?: string;
  /** Audiences this setlist is shared with, read-only. Documents written before
   *  #560 lack the field; `toSetlist` defaults it to `[]`. */
  shares: SetlistShare[];
  createdAt: Date;
  updatedAt: Date;
  items: SetlistItem[];
  /** Book this setlist auto-follows (#207). Set tool-side by book projection;
   *  membership/order/keys are the book's, so reordering is locked in the UI. */
  sourceBook?: string;
  /** Provenance of a Copy (#560): the setlist it was copied from and that
   *  source's `updatedAt` at copy time, so staleness can be shown later. */
  copiedFrom?: { id: string; updatedAt: Date };
}

// Raw Firestore data (before conversion)
export interface SetlistData {
  name: string;
  ownerId: string;
  groupId?: string;
  /** Absent on documents written before #560 — read through `toSetlist`. */
  shares?: SetlistShare[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
  items: SetlistItem[];
  sourceBook?: string;
  copiedFrom?: { id: string; updatedAt: Timestamp };
}

/** A book-bound setlist tracks its book: book order is the order (no drag
 *  reorder); a gig copy with its own order = export/import. */
export function isBookBound(setlist: Pick<Setlist, 'sourceBook'>): boolean {
  return Boolean(setlist.sourceBook);
}

// For creating new setlists
export interface CreateSetlistInput {
  name: string;
}

// For adding songs to a setlist
export interface AddSetlistItemInput {
  songTitle: string;
  /** Stable song id from the catalog (#88). Pass when known. */
  songID?: string | null;
  /** Canonical `publisher/song-id` of the chart, when its holding has one (chart library stage 1). */
  chartId?: string;
  /** An uploaded PDF's file hash, when the row is built from a PDF shelf entry (chart import Phase 3, Part B). */
  pdfSha256?: string;
  /** An uploaded PDF's own key in API form, when the row is built from a PDF shelf entry that has one. */
  pdfKey?: string;
  /** A song's pages of a PDF with many songs (`7-12`), when the row is built from such an entry. */
  pdfPages?: string;
  concertKey?: string | null; // DEPRECATED — use params.whatKey
  octaveOffset?: number;
  notes?: string | null;
  params?: Record<string, string | boolean>;
  /** The whole rendition to store (Add to Setlist, rendition propagation
   *  review leak 4). When present it wins over the flat fields above. */
  rendition?: ChartRendition;
}
