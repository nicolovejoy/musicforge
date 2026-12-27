/**
 * PerSongPrefs — pure logic for the per-song preference store.
 * Phase 1 of docs/archive.md (#240, #223): songID-first
 * keying with a title fallback, dual-write transition.
 *
 * Owns, by construction rather than convention:
 * - addressing: `storageKey` (songID when known, else title) is the
 *   canonical key a write lands on; `compatKey` (the title, when it differs)
 *   is written alongside so title-only readers (Build 63 and earlier) keep
 *   resolving the pref. Reads (`resolveEntry`) go songID-first with a title
 *   fallback. Phase 1b drops the compat write once those builds are gone.
 * - the aspect registry: each per-song preference aspect declares its scope
 * - tolerant decoding: one corrupt/legacy-fragment entry is skipped, never
 *   discards the map
 *
 * Firestore writes live in perSongPrefs.ts (kept separate so this module is
 * testable without Firebase). preferredOctaveOffsets is decoded read-only for
 * #462 (below) but still outside ASPECTS: it already has per-entry writes +
 * songID-first keying in the retired iOS app (#219/#220, OctavePreferenceKeying.swift) — that
 * store deletes the stale title entry outright rather than dual-writing, and
 * web has no per-entry write path here, so this phase doesn't take on that
 * migration.
 *
 * Wire contract fixtures: tests/fixtures/per-song-prefs-contract.json
 * (once shared with the retired iOS PerSongPrefsContractTests).
 */

import { normalizeKeyToApi } from '@/utils/keyConvert';
import { canonicalKeyForSong } from '@/utils/keyMode';
import type { SongMetronomeSettings, BarstockDefaults } from '@/types/userProfile';
import { isBarlineStyle } from '@/lib/songbookBarlines';
import type { ChordNames } from '@/lib/chordNumerals';

export type AspectScope = 'song' | 'chart' | 'user';

/** A song reference. songID (Phase 1, #223) drives the keying policy when present. */
export interface SongRef {
  songID?: string | null;
  title: string;
}

/**
 * A chart reference: a song plus an opaque chart discriminator. Derived by
 * the store, never user-supplied — constant 'barstock' today (N=1 charts per
 * song everywhere).
 */
export interface ChartRef {
  song: SongRef;
  chartKey: string;
}

export const BARSTOCK_CHART_KEY = 'barstock';

export function chartRefFor(song: SongRef): ChartRef {
  return { song, chartKey: BARSTOCK_CHART_KEY };
}

export type PrefRef = SongRef | ChartRef;

function songOf(ref: PrefRef): SongRef {
  return 'chartKey' in ref ? ref.song : ref;
}

/** The canonical key a write lands on and a read resolves first: songID when non-empty, else the title. */
export function storageKey(ref: PrefRef): string {
  const song = songOf(ref);
  return song.songID ? song.songID : song.title;
}

/** The title, but only when it differs from storageKey — the compat key dual-writes go to. */
export function compatKey(ref: PrefRef): string | undefined {
  const song = songOf(ref);
  const key = storageKey(ref);
  return song.title !== key ? song.title : undefined;
}

/** Every key a write must touch and a clear must delete (storageKey, plus compatKey when distinct). */
export function writeKeys(ref: PrefRef): string[] {
  const compat = compatKey(ref);
  return compat !== undefined ? [storageKey(ref), compat] : [storageKey(ref)];
}

/**
 * Resolve one raw entry from a map: songID-first, falling back to the title
 * entry. Serves pre-Phase-1 data (title-only) and songID-less songs (custom
 * charts, songwriter drafts) alike — for those, storageKey already equals the
 * title so the songID branch is skipped.
 */
export function resolveEntry<T>(map: Record<string, T> | null | undefined, ref: PrefRef): T | undefined {
  if (!map) return undefined;
  const key = storageKey(ref);
  if (key in map) return map[key];
  const compat = compatKey(ref);
  return compat !== undefined ? map[compat] : undefined;
}

// --- Entry decoders (tolerant: undefined = corrupt entry, skip it) ---------

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function decodeString(raw: unknown): string | undefined {
  return typeof raw === 'string' ? raw : undefined;
}

/**
 * preferredKeys holds API form ('ef') from the PDF viewer and chart form
 * ('Eb') from the barstock viewer — same field, two spellings (#240 phase 1).
 * Normalizing on decode means every reader of the store sees one form, without
 * touching what gets written. A non-string entry is still skipped.
 */
function decodePreferredKeyEntry(raw: unknown): string | undefined {
  const s = decodeString(raw);
  return s === undefined ? undefined : normalizeKeyToApi(s);
}

const METRONOME_FIELD_CHECKS: Record<string, (v: unknown) => boolean> = {
  bpm: (v) => typeof v === 'number',
  timeSignature: (v) => typeof v === 'string',
  subdivisionFeel: (v) => typeof v === 'string',
  beatLevels: (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'),
};

/**
 * An entry is valid when it is a plain object with at least one known field of
 * the right type (as the retired iOS app's SongMetronomeSettings(from:) did). The object passes
 * through unchanged so unknown/future fields survive a read-write cycle.
 */
function decodeMetronomeEntry(raw: unknown): SongMetronomeSettings | undefined {
  if (!isPlainObject(raw)) return undefined;
  const valid = Object.entries(METRONOME_FIELD_CHECKS).some(([k, ok]) => k in raw && ok(raw[k]));
  return valid ? (raw as SongMetronomeSettings) : undefined;
}

const BARSTOCK_FIELD_CHECKS: Record<string, (v: unknown) => boolean> = {
  textScale: (v) => typeof v === 'number',
  spacing: (v) => typeof v === 'number',
  vSpacing: (v) => typeof v === 'number', // a field the retired iOS app wrote; must survive reads
  showBarlines: (v) => typeof v === 'boolean',
  pageTextStep: (v) => typeof v === 'number',
  barlineStyle: isBarlineStyle,
  chordsViewLyrics: (v) => typeof v === 'boolean',
};

function decodeBarstockEntry(raw: unknown): BarstockDefaults | undefined {
  if (!isPlainObject(raw)) return undefined;
  const valid = Object.entries(BARSTOCK_FIELD_CHECKS).some(([k, ok]) => k in raw && ok(raw[k]));
  return valid ? (raw as BarstockDefaults) : undefined;
}

/** #1074: the one stored value is 'numerals'; letters (the default) is no entry. */
function decodeChordNamesEntry(raw: unknown): 'numerals' | undefined {
  return raw === 'numerals' ? raw : undefined;
}

/** The pinned default version: a song id, kept only when non-empty. */
function decodePreferredVersionEntry(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw !== '' ? raw : undefined;
}

// --- Aspect registry --------------------------------------------------------

export interface AspectSpec {
  /** Firestore field name of the map on the users/{uid} doc. */
  field: string;
  scope: AspectScope;
  /** Entry-tolerant decode: undefined means skip this entry. */
  decodeEntry: (raw: unknown) => unknown;
}

/**
 * One row per preference aspect. New per-song features add a row here instead
 * of a new keying scheme.
 */
export const ASPECTS = {
  preferredKey: { field: 'preferredKeys', scope: 'song', decodeEntry: decodePreferredKeyEntry },
  metronome: { field: 'metronomeSettings', scope: 'song', decodeEntry: decodeMetronomeEntry },
  lyricsLanguage: { field: 'preferredLyricsLanguages', scope: 'song', decodeEntry: decodeString },
  barstockChart: { field: 'barstockSongPrefs', scope: 'chart', decodeEntry: decodeBarstockEntry },
  // #1074: how a reader sees a BarStock chart's chords, per song. Your view:
  // personal, never in a ChartRendition.
  chordNames: { field: 'barstockChordNames', scope: 'song', decodeEntry: decodeChordNamesEntry },
  // Chart import Phase 3: the version of a song a tap opens, pinned by the
  // reader. Keyed by the song's group key (a ref of { title: groupKey }, so no
  // compat key), valued by a song id.
  preferredVersion: { field: 'preferredVersions', scope: 'song', decodeEntry: decodePreferredVersionEntry },
} as const satisfies Record<string, AspectSpec>;

export type AspectId = keyof typeof ASPECTS;

// preferredVersion is not here: it is keyed by the song's group key, which a
// per-chart reset (resetAll) never names. resetEverything clears it.
export const SONG_KEYED_ASPECTS: readonly AspectId[] = ['preferredKey', 'metronome', 'lyricsLanguage', 'barstockChart', 'chordNames'];

/**
 * Field-path segments for one entry: always exactly [map, key], so a dotted
 * title ("St. Thomas", "E.S.P.") stays a single flat entry. Callers must build
 * the Firestore FieldPath from these segments (object form) — never
 * interpolate the key into a dotted string (that fragments dotted titles into
 * nested maps and throws on trailing periods).
 */
export function fieldPathSegments(aspect: AspectId, ref: PrefRef): [string, string] {
  return [ASPECTS[aspect].field, storageKey(ref)];
}

// --- Tolerant map decoding ---------------------------------------------------

function decodeMap<T>(decodeEntry: (raw: unknown) => T | undefined, raw: unknown): Record<string, T> | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out: Record<string, T> = {};
  for (const [key, value] of Object.entries(raw)) {
    const decoded = decodeEntry(value);
    if (decoded !== undefined) out[key] = decoded;
  }
  return out;
}

export function decodePreferredKeysMap(raw: unknown): Record<string, string> | undefined {
  return decodeMap(decodePreferredKeyEntry, raw);
}

export function decodeLyricsLanguagesMap(raw: unknown): Record<string, string> | undefined {
  return decodeMap(decodeString, raw);
}

export function decodeMetronomeSettingsMap(raw: unknown): Record<string, SongMetronomeSettings> | undefined {
  return decodeMap(decodeMetronomeEntry, raw);
}

function decodeNumber(raw: unknown): number | undefined {
  return typeof raw === 'number' ? raw : undefined;
}

/** #462: entry-tolerant read so the reset-charts gate/list sees the retired iOS app's octave
 * overrides. Not in ASPECTS (module doc above) — web has no per-entry write
 * path here and this phase doesn't take on that migration; read-only. */
export function decodeOctaveOffsetsMap(raw: unknown): Record<string, number> | undefined {
  return decodeMap(decodeNumber, raw);
}

export function decodeBarstockPrefsMap(raw: unknown): Record<string, BarstockDefaults> | undefined {
  return decodeMap(decodeBarstockEntry, raw);
}

export function decodeChordNamesMap(raw: unknown): Record<string, 'numerals'> | undefined {
  return decodeMap(decodeChordNamesEntry, raw);
}

/**
 * #1074: how this reader sees one song's BarStock chords, from the decoded
 * profile map (songID-first, title fallback). No entry is letters.
 */
export function chordNamesFor(map: Record<string, 'numerals'> | null | undefined, ref: SongRef): ChordNames {
  return resolveEntry(map, ref) === 'numerals' ? 'numerals' : 'letters';
}

/** What a chord-names write stores: 'numerals', or null (no entry) for letters. */
export function chordNamesWriteValue(choice: ChordNames): 'numerals' | null {
  return choice === 'numerals' ? 'numerals' : null;
}

export function decodePreferredVersionsMap(raw: unknown): Record<string, string> | undefined {
  return decodeMap(decodePreferredVersionEntry, raw);
}

/** The pinned song id for a song's group key, or null. */
export function pinnedVersionFor(map: Record<string, string> | null | undefined, groupKey: string): string | null {
  return map?.[groupKey] ?? null;
}

/** Global (user-scoped) barstock defaults: a single entry, not a title-keyed map. */
export function decodeBarstockDefaults(raw: unknown): BarstockDefaults | undefined {
  return decodeBarstockEntry(raw);
}

/**
 * What a preferred-key write stores: the canonical API form in the song's
 * mode, or null when it is the song's own key (sparse storage — no entry).
 *
 * #275: both sides normalize before comparing. The barstock viewer hands over
 * chart form ('Am') and the catalog default is API form ('am'), so the raw
 * string compare this replaced never matched — a barstock song's entry could
 * only ever accumulate. Mode comes from the song, not from the picker button.
 */
export function preferredKeyWriteValue(key: string, defaultKey: string): string | null {
  const canonical = canonicalKeyForSong(key, defaultKey);
  return canonical === normalizeKeyToApi(defaultKey) ? null : canonical;
}

/** Generic map decode driven by the registry — used by the contract tests. */
export function decodeAspectMap(aspect: AspectId, raw: unknown): Record<string, unknown> | undefined {
  const decodeEntry = ASPECTS[aspect].decodeEntry as (entry: unknown) => unknown;
  return decodeMap((entry) => decodeEntry(entry) ?? undefined, raw);
}
