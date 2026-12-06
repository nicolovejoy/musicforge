// API v2 Types
import type { SongFormat } from './songFormat';
import type { PageRange } from './chartRef';

/**
 * Per-song chart-options spec (Eric's Customizer schema).
 * - `toggles`: option names that default off; user can flip on
 * - `choices`: per-option array — first element is default, rest are alternatives
 * Names are LilyPond-side strings (e.g. `hideLyrics`, `alternateChords`).
 */
export interface AvailableOptions {
  toggles: string[];
  choices: Record<string, string[]>;
}

/**
 * Backend may emit a customizer block with one of toggles/choices missing
 * (a song with only choices won't carry a `toggles` key at all). Fill the
 * gaps so consumers can rely on both fields existing.
 */
export function normalizeAvailableOptions(
  raw: Partial<AvailableOptions> | null | undefined,
): AvailableOptions | null {
  if (!raw) return null;
  return {
    toggles: raw.toggles ?? [],
    choices: raw.choices ?? {},
  };
}

/** Option registry entry — describes a single option name.
 *  `description` is Eric's help-text; `label` is the short on-screen label
 *  the backend enriches in (#140). Read `label ?? description`. */
export interface OptionDef {
  name: string;
  category: 'language' | 'structure' | 'gender' | 'chords';
  type: 'toggle' | 'choice' | 'text';
  description: string;
  label?: string;
}

/** Choice registry entry — describes a single value for a choice-typed option. */
export interface ChoiceDef {
  option: string;
  name: string;
  description: string;
  label?: string;
}

export interface ChartOptionsRegistry {
  options: OptionDef[];
  choices: ChoiceDef[];
}

/**
 * A pre-baked rendition recipe for a song — Eric's "Wrapper presets" (#140).
 * Each preset is a partial ChartRendition (key + octave + options) with a
 * human-readable subtitle ("Ella Fitzgerald Key (E♭)") and credited singers.
 * `clef` is informational only — readers' clef preference lives in
 * PersonalPresentation, so we ignore preset.clef when applying.
 */
export interface WrapperPreset {
  key: string;
  octave: number;
  clef?: string;
  options?: Record<string, string | boolean>;
  subtitle: string;
  singers?: string[];
  isStandard?: boolean;
  isAlternate?: boolean;
  tempoBPM?: number | null;
  tempoIndication?: string | null;
  notes?: string | null;
}

// Base fields shared by all song formats
interface SongSummaryBase {
  title: string;
  /** Sent by the catalog route (Eric's work title and title qualifier); nothing reads them yet. */
  work_title?: string | null;
  title_qualifier?: string | null;
  default_key: string;
  /** An uploaded PDF's "written for", set by the catalog merge from `mfWrittenFor`. A label only: nothing transposes. */
  written_for?: WrittenFor | null;
  /**
   * Stable opaque song identifier (#88). 27-char ISO 8601 UTC microsecond
   * timestamp stamped into each Core/*.ly file once and never changed.
   * Optional during the migration window — items predating Eric's songID
   * stamp resolve via title fallback. Stored as `songID` on Firestore docs;
   * the backend normalizes to snake_case on the wire.
   */
  song_id?: string | null;
  low_note_midi?: number | null;
  high_note_midi?: number | null;
  /**
   * Per-song base octave of a catalog LilyPond song (#684): +1 / -1 when the
   * `whatKey` line of Eric's static wrapper carries an octave mark (`c'`).
   * The catalog render path adds it for treble clef; a Drive-held copy sends
   * it to the render route as `base_octave`, found by `chart_id`. A render
   * baseline, never a user-visible octave. Absent on Drive charts.
   */
  whatkey_octave?: number | null;
  score_id?: string | null;
  part_name?: string | null;
  available_params?: string[];
  /**
   * RAW wire value — the backend emits a customizer block with either key
   * missing (84 of 838 live songs carry `choices` and no `toggles`; 13 carry
   * `toggles` and no `choices`). Declared `Partial` so the compiler refuses an
   * assignment to anything expecting a complete `AvailableOptions`: every read
   * site must go through `normalizeAvailableOptions` first.
   */
  available_options?: Partial<AvailableOptions> | null;
  presets?: WrapperPreset[];
  has_lyrics?: boolean;
  /**
   * Public domain by Eric's copyright rule (#591): every copyright year on the
   * Core is more than 95 years old, or Eric approved it by name. Set by the
   * catalog route on hosted songs only; NOT the Firestore `audiences` field.
   */
  public?: boolean;
  core_modified?: string | null;
  /**
   * When this row first appeared in the catalog (#882): ISO 8601 UTC with
   * milliseconds and a trailing Z, so it sorts as a string. For a hosted
   * LilyPond song, the Core file's first git commit (else the first sync that
   * saw it); for a published chart, its first publish. Only ever moves
   * earlier. A Drive row that won over its hosted twin carries the twin's. Absent on Drive-held rows and on any doc not stamped yet.
   */
  first_published_at?: string;
  /** When a Drive row's file was created (StoredChart.createdAt), ISO 8601. Drive rows only; the "newest" rule of a
   *  song's versions (chart import Phase 3). */
  added_at?: string;
  composer?: string | null;
  tempo_bpm?: number | null;
  tempo_style?: string | null;
  tempo_source?: string | null;
  tempo_note_value?: number | null;
  time_signature?: string | null;
  owner_id?: string | null;
  /** Drive file id of an uploaded PDF (format 'pdf-upload'); slice 1 of docs/user-held-data.md. */
  pdf_file_id?: string | null;
  /** One song of a PDF with many songs: its pages of the PDF at `pdf_file_id`. Set by the catalog merge only. */
  pdf_pages?: PageRange;
  /** The PDF with many songs this row is a song of (its Drive file id); set with `pdf_pages`. */
  collection_id?: string;
  /** That PDF's title. */
  collection_title?: string;
  /** The entry's id in the collection's contents file (`e1`, `e2`, ...). */
  collection_entry_id?: string;
  /** Drive file id of a Drive-held LilyPond Core file (format 'lilypond'); bundle redesign 2026-10-03. */
  ly_file_id?: string;
  /** Canonical `publisher/song-id` of a Drive-held chart, when it has one (chart library stage 1). Set by the catalog merge, never by the API. */
  chart_id?: string;
  /** sha256 of a Drive-held chart's bytes as imported or exported: its version. Cleared when the chart is edited. */
  chart_sha256?: string;
  /**
   * Render on device, Drive wins (catalogMergeLogic.mergeCatalog `driveWins`):
   * the hosted row this Drive row replaced on the shelf. Its catalog fields
   * (title, base octave, song options, tempo, note range) are copied onto the
   * Drive row; this names it so the server can still render the hosted copy as the
   * fallback for a pristine Drive copy, and a Groove Sync leader shares the
   * chart as it (title, and its `chart_sha256` as the version). Set by the
   * merge only, on Drive rows.
   */
  hosted_twin?: { song_id: string | null; title: string; chart_sha256?: string };
}

export interface BarstockSongSummary extends SongSummaryBase {
  format: 'barstock';
  chart_content: string;
  updated_at?: string;
}

interface OtherSongSummary extends SongSummaryBase {
  /**
   * `'lilypond'` is a Drive-held LilyPond chart that arrived in a bundle. It is
   * not a `SongFormat` (that mirrors format_registry.py, where `standard` and
   * `custom` both mean LilyPond and only say whose repo it is in).
   */
  format?: Exclude<SongFormat, 'barstock'> | 'lilypond';
  chart_content?: undefined;
}

export type SongSummary = BarstockSongSummary | OtherSongSummary;

/** Runtime type guard — also checks chart_content is present (backfill may be incomplete). */
export function isBarstockSong(song: SongSummary): song is BarstockSongSummary {
  return song.format === 'barstock' && typeof song.chart_content === 'string' && song.chart_content.length > 0;
}

/** An uploaded PDF chart held in the user's storage. Nothing to transpose. */
export function isUploadedPdfSong(song: Pick<SongSummary, 'format' | 'pdf_file_id'>): boolean {
  return song.format === 'pdf-upload' && typeof song.pdf_file_id === 'string' && song.pdf_file_id.length > 0;
}

/** One song of a PDF with many songs, listed as its own `pdf-upload` row. */
export function isCollectionEntry(song: Pick<SongSummary, 'pdf_pages' | 'collection_id'>): boolean {
  return song.pdf_pages !== undefined && typeof song.collection_id === 'string' && song.collection_id.length > 0;
}

/** A Drive-held LilyPond chart (bundle redesign): rendered by the backend
 *  render route from the Core text in the user's storage. */
export function isDriveLilypondSong(song: SongSummary): boolean {
  return song.format === 'lilypond' && typeof song.ly_file_id === 'string' && song.ly_file_id.length > 0;
}

// Transposition types
export type Transposition = 'C' | 'Bb' | 'Eb';
export type Clef = 'treble' | 'bass';

/** What an uploaded PDF is written for (2026-10-26 ruling; chart import Phase 1). 'bass' is concert pitch in bass
 *  clef. Absent on a file means concert, treble. */
export type WrittenFor = 'C' | 'Bb' | 'Eb' | 'bass';
export function isWrittenFor(v: unknown): v is WrittenFor {
  return v === 'C' || v === 'Bb' || v === 'Eb' || v === 'bass';
}

// Instrument definition
export interface Instrument {
  id: string;
  label: string;
  transposition: Transposition;
  clef: Clef;
}

// Fixed instrument list
export const INSTRUMENTS: Instrument[] = [
  { id: 'piano',       label: 'Piano',       transposition: 'C',  clef: 'treble' },
  { id: 'guitar',      label: 'Guitar',      transposition: 'C',  clef: 'treble' },
  { id: 'trumpet',     label: 'Trumpet',     transposition: 'Bb', clef: 'treble' },
  { id: 'clarinet',    label: 'Clarinet',    transposition: 'Bb', clef: 'treble' },
  { id: 'tenor-sax',   label: 'Tenor Sax',   transposition: 'Bb', clef: 'treble' },
  { id: 'soprano-sax', label: 'Soprano Sax', transposition: 'Bb', clef: 'treble' },
  { id: 'alto-sax',    label: 'Alto Sax',    transposition: 'Eb', clef: 'treble' },
  { id: 'bari-sax',    label: 'Bari Sax',    transposition: 'Eb', clef: 'treble' },
  { id: 'bass',        label: 'Bass',        transposition: 'C',  clef: 'bass' },
  { id: 'trombone',    label: 'Trombone',    transposition: 'C',  clef: 'bass' },
];

// Helper to get instrument by ID
export function getInstrumentById(id: string): Instrument | undefined {
  return INSTRUMENTS.find(i => i.id === id);
}

const KEY_DISPLAY: Record<string, string> = {
  'c': 'C', 'cs': 'C♯', 'df': 'D♭', 'd': 'D', 'ds': 'D♯', 'ef': 'E♭',
  'e': 'E', 'f': 'F', 'fs': 'F♯', 'gf': 'G♭', 'g': 'G', 'gs': 'G♯',
  'af': 'A♭', 'a': 'A', 'as': 'A♯', 'bf': 'B♭', 'b': 'B'
};

/**
 * Format a key for display (e.g., 'ef' -> 'E♭')
 */
export function formatKey(key: string): string {
  // Separate minor suffix if present (e.g., 'Cm' → 'C' + 'm', 'Ebm' → 'Eb' + 'm')
  const minor = key.endsWith('m') && key.length > 1 ? 'm' : '';
  const base = minor ? key.slice(0, -1) : key;

  let k = base.toLowerCase();
  // Normalize catalog notation to LilyPond: # -> s, xb -> xf
  k = k.replace('#', 's');
  if (k.length === 2 && k[1] === 'b') {
    k = k[0] + 'f';
  }
  const display = KEY_DISPLAY[k] || base.toUpperCase();
  return minor ? `${display}m` : display;
}

