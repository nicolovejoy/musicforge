// ChartRendition — canonical "render this chart this way" object.
//
// One shape, three carriers: SetlistItem, HistoryEntry, GrooveSync currentSong.
// Decoders below tolerate every legacy Firestore shape we've shipped — the
// canonical type is the contract; legacy is what we read and migrate from.
//
// Vocabulary settled 2026-05-08 (see `docs/data-model.md`):
//   - "rendition" replaces "variant" — a Chart + a recipe for how to render it
//   - `options` is the canonical name for the registry-keyed toggles + choices
//
// Shared fixtures: `tests/fixtures/render-variant-legacy.json` plus
// the inline cases in this file's `.test.ts` (the retired iOS app's `ChartRenditionTests.swift` also read the fixture).
//
// EVOLVING — Edition + Overlay model (see `docs/edition-overlay-model.md`):
// this type is the user's per-aspect OVERRIDE layer over Eric's read-only Edition
// (resolved live from the catalog by songID), not a standalone absolute recipe.
// Slated to rename `ChartRendition` → `ChartOverlay`; `concertKey` becomes
// delta-shaped (present only when transposed off the Edition). Rename lands with
// octave Phase 2 — keep this in mind before adding absolute-valued fields here.

import { normalizeKeyToApi } from '@/utils/keyConvert';

export interface ChartRendition {
  /** Current canonical identity. Always present. */
  title: string;
  /** Concert-pitch key. Always present (may be empty string for legacy docs). */
  concertKey: string;
  /** 0 = concert. NEVER nil-as-auto. See `feedback_setlist_octave_semantic.md`. */
  octaveOffset: number;
  /** Override; absent = use catalog default. */
  tempoBpm?: number;
  /** Override; absent = use catalog default. */
  timeSignature?: string;
  /** Override; absent = use catalog default. */
  lyricsLanguage?: string;
  /** Chart-options registry: toggles (boolean) + choices (string), keyed by registry name. */
  options?: Record<string, boolean | string>;
}

const RESERVED_PARAM_KEYS = new Set([
  'whatKey',
  'lyricsLanguage',
  'tempoBpm',
  'timeSignature',
  'whatClef',
]);

/** Pull non-reserved keys out of a legacy `params` map into the canonical `options`. */
function extractOptions(
  params: Record<string, string | boolean> | undefined
): Record<string, boolean | string> | undefined {
  if (!params) return undefined;
  const out: Record<string, boolean | string> = {};
  for (const [k, v] of Object.entries(params)) {
    if (RESERVED_PARAM_KEYS.has(k)) continue;
    if (v === true || v === false || typeof v === 'string') {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parsePositiveInt(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string') {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return undefined;
}

function nonEmptyString(raw: unknown): string | undefined {
  if (typeof raw === 'string' && raw.length > 0) return raw;
  return undefined;
}

// =============================================================================
// SetlistItem (web shape) → ChartRendition
// =============================================================================

interface LegacySetlistItem {
  songTitle: string;
  octaveOffset?: number;
  concertKey?: string | null;
  lyricsLanguage?: string;
  params?: Record<string, string | boolean>;
}

export function decodeFromSetlistItem(item: LegacySetlistItem): ChartRendition {
  const params = item.params;

  // Key precedence: params.whatKey → flat concertKey → empty string.
  let concertKey = '';
  if (params && typeof params.whatKey === 'string' && params.whatKey.length > 0) {
    concertKey = params.whatKey;
  } else if (typeof item.concertKey === 'string' && item.concertKey.length > 0) {
    concertKey = item.concertKey;
  }

  const tempoBpm = parsePositiveInt(params?.tempoBpm);
  const timeSignature =
    params && typeof params.timeSignature === 'string' ? params.timeSignature : undefined;
  const lyricsLanguage =
    nonEmptyString(params?.lyricsLanguage) ?? nonEmptyString(item.lyricsLanguage);
  // `whatClef` from legacy params is intentionally dropped: clef is
  // PersonalPresentation, not a rendition field. See
  // ~/.claude/plans/url-primitives-and-personal-presentation.md.
  // RESERVED_PARAM_KEYS already excludes it from `options`.

  return cleanUndefined({
    title: item.songTitle,
    // Tolerant read (#240): barstock and PDF writers put different spellings
    // of the same key in this field. Normalize on the way out.
    concertKey: normalizeKeyToApi(concertKey),
    octaveOffset: item.octaveOffset ?? 0,
    tempoBpm,
    timeSignature,
    lyricsLanguage,
    options: extractOptions(params),
  });
}

// =============================================================================
// HistoryEntry (the retired iOS app's shape) → ChartRendition
//
// The iOS app's history is the noisiest legacy: tempo lives in flat `metronomeBpm`, and
// `params` is a `[String]?` array of enabled-toggle names (no string choices,
// no string-valued chart options). Decoder tolerates both.
// =============================================================================

interface LegacyHistoryEntryIos {
  songTitle: string;
  concertKey: string;
  octaveOffset: number;
  metronomeBpm?: number | null;
  lyricsLanguage?: string;
  /** The retired iOS app used [String] (names of enabled toggles); some newer writers may use a dict. */
  params?: string[] | Record<string, string | boolean>;
}

export function decodeFromHistoryEntryIos(entry: LegacyHistoryEntryIos): ChartRendition {
  let options: Record<string, boolean | string> | undefined;
  if (Array.isArray(entry.params)) {
    if (entry.params.length > 0) {
      options = {};
      for (const name of entry.params) {
        if (RESERVED_PARAM_KEYS.has(name)) continue;
        options[name] = true;
      }
      if (Object.keys(options).length === 0) options = undefined;
    }
  } else {
    options = extractOptions(entry.params);
  }

  return cleanUndefined({
    title: entry.songTitle,
    concertKey: normalizeKeyToApi(entry.concertKey), // tolerant read (#240)
    octaveOffset: entry.octaveOffset,
    tempoBpm: parsePositiveInt(entry.metronomeBpm),
    lyricsLanguage: nonEmptyString(entry.lyricsLanguage),
    options,
  });
}

// =============================================================================
// GrooveSync SharedSong → ChartRendition
// =============================================================================

interface LegacySharedSong {
  title: string;
  concertKey: string;
  source?: string;
  octaveOffset?: number;
  lyricsLanguage?: string;
  params?: Record<string, string | boolean>;
  /** Top-level since 2026-09-25; preferred over params.tempoBpm. */
  tempoBpm?: number;
  /** Top-level since 2026-09-25; preferred over params.timeSignature. */
  timeSignature?: string;
}

export function decodeFromSharedSong(song: LegacySharedSong): ChartRendition {
  const params = song.params;

  // Web Groove Sync sometimes mirrors `whatKey` into params alongside concertKey.
  // Prefer params.whatKey if it disagrees and is non-empty (matches setlist resolver).
  let concertKey = song.concertKey;
  if (params && typeof params.whatKey === 'string' && params.whatKey.length > 0) {
    concertKey = params.whatKey;
  }

  return cleanUndefined({
    title: song.title,
    // Tolerant read (#240): a leader on a barstock or derived chart broadcasts
    // chart form under a song whose other readers expect API form.
    concertKey: normalizeKeyToApi(concertKey),
    octaveOffset: song.octaveOffset ?? 0,
    // Top-level (web leaders since 2026-09-25) first, then the legacy params
    // keys a leader on the retired iOS app wrote.
    tempoBpm: parsePositiveInt(song.tempoBpm) ?? parsePositiveInt(params?.tempoBpm),
    timeSignature:
      nonEmptyString(song.timeSignature) ??
      (params && typeof params.timeSignature === 'string' ? params.timeSignature : undefined),
    lyricsLanguage:
      nonEmptyString(params?.lyricsLanguage) ?? nonEmptyString(song.lyricsLanguage),
    options: extractOptions(params),
    // `whatClef` from legacy params is dropped (PersonalPresentation, not rendition).
    // Each follower applies their own clef from profile during render.
  });
}

// =============================================================================
// Equality (used by GrooveSync follower re-render trigger in Phase 4)
// =============================================================================

export function chartRenditionsEqual(a: ChartRendition, b: ChartRendition): boolean {
  if (a.title !== b.title) return false;
  if (a.concertKey !== b.concertKey) return false;
  if (a.octaveOffset !== b.octaveOffset) return false;
  if (a.tempoBpm !== b.tempoBpm) return false;
  if (a.timeSignature !== b.timeSignature) return false;
  if (a.lyricsLanguage !== b.lyricsLanguage) return false;
  return optionsEqual(a.options, b.options);
}

function optionsEqual(
  a: Record<string, boolean | string> | undefined,
  b: Record<string, boolean | string> | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return !a && !b;
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  for (const k of aKeys) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function cleanUndefined(v: ChartRendition): ChartRendition {
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    if (val !== undefined) out[k] = val;
  }
  return out as unknown as ChartRendition;
}

// =============================================================================
// Encode → api.generatePDF params
// =============================================================================

/** Convert a rendition to the legacy `params` map that api.generatePDF accepts.
 *  Inverse of `extractOptions` + the modal's params builder: chart options pass
 *  through verbatim; `lyricsLanguage` is included (preferring rendition over
 *  fallback). Returns undefined when empty so callers can omit the field entirely.
 *
 *  `whatClef` is NOT emitted here — clef is PersonalPresentation, applied at the
 *  call site from the user's profile. See
 *  ~/.claude/plans/url-primitives-and-personal-presentation.md. */
export function renditionToGenerateParams(
  rendition: Pick<ChartRendition, 'options' | 'lyricsLanguage'> | undefined,
  fallbackLyricsLanguage?: string,
): Record<string, string | boolean> | undefined {
  const out: Record<string, string | boolean> = {};
  if (rendition?.options) {
    for (const [k, v] of Object.entries(rendition.options)) {
      out[k] = v;
    }
  }
  const lang = rendition?.lyricsLanguage ?? fallbackLyricsLanguage;
  if (lang) out.lyricsLanguage = lang;
  return Object.keys(out).length > 0 ? out : undefined;
}
