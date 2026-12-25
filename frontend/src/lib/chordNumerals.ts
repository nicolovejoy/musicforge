/**
 * Roman numeral chord names for BarStock charts (#1074). Display only: the
 * stored chart, renditions, setlists, the backend and Groove Sync keep letter
 * names. A reader's per-song choice (Chart Options, "Your view") asks the page
 * model (printChartModel.ts) to draw a chord's root, and the bass of a slash
 * chord, as a numeral of the chart's header key; the rest of the symbol is
 * kept as written.
 *
 * Ruled 2026-11-26 on #1074:
 * - a minor key is numbered from its stated tonic along its own natural minor
 *   scale (in A minor Am7 is Im7, C7 is III7, Bb7 is bII7); a major key along
 *   the major scale (in G, F is bVII and C#dim is #IVdim);
 * - minor stays a suffix (VIm), never lower case by default; 2026-12-24: a
 *   reader's personal setting draws minor, diminished and half-diminished
 *   roots in lower case, suffix kept (iim7, viidim, viim7♭5);
 * - a chart with no key in its header stays in letters;
 * - a chart that changes key partway is numbered from its header key throughout.
 *
 * The degree is the letter distance from the tonic, the accidental the
 * semitone distance from that degree of the reference scale, so a root keeps
 * the spelling it was written with (A# in G is #II, Bb is bIII). The numbers
 * are relative, so they are the same in every key the chart is drawn in; the
 * page model numbers the chart as written, against its header key, not the
 * transposed letters (whose spelling the transposer picks per key).
 *
 * The chord split is prettyChord's (chartParser.ts), the one every BarStock
 * surface draws with, so a numeral chart splits root, quality and bass exactly
 * where the letter chart does, and its accidentals are the same ♭ and ♯.
 */
import { prettyChord } from './chartParser';

/** How a reader sees a BarStock chart's chords. Letters is the default. */
export type ChordNames = 'letters' | 'numerals';

/** A key the numerals count from: the tonic's letter (0 = C … 6 = B), its pitch class, and the mode. */
export interface NumeralKey {
  letter: number;
  semitone: number;
  minor: boolean;
}

type ChordParts = ReturnType<typeof prettyChord>;

/** Display options for the numeral forms. */
export interface NumeralOptions {
  /** Draw minor, diminished and half-diminished chords with a lower-case numeral (iim7). Default off. */
  lowercaseMinor?: boolean;
}

const LETTERS = 'CDEFGAB';
/** Pitch class of each natural letter, C to B. */
const NATURAL = [0, 2, 4, 5, 7, 9, 11];
const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const NATURAL_MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

const MINOR_WORDS = new Set(['m', 'mi', 'min', 'minor', '-']);
const MAJOR_WORDS = new Set(['', 'M', 'maj', 'major', 'Maj', 'Major']);

/** A key header: tonic, one accidental, then an optional mode word. */
const KEY_RE = /^([A-G])([b#]?)\s*([A-Za-z-]*)$/;
/** A note name as prettyChord leaves it once folded to ASCII. */
const NOTE_RE = /^([A-G])([b#]?)$/;

function foldAccidentals(s: string): string {
  return s.replace(/♭/g, 'b').replace(/♯/g, '#');
}

function prettyAccidentals(s: string): string {
  return s.replace(/b/g, '♭').replace(/#/g, '♯');
}

function pitchClass(letterIndex: number, accidental: string): number {
  const shift = accidental === '#' ? 1 : accidental === 'b' ? -1 : 0;
  return (NATURAL[letterIndex] + shift + 12) % 12;
}

/**
 * The key a chart's header names, or null when it has none the numerals can
 * count from (empty, a mode other than major or minor, an unreadable tonic).
 * Reads chart form ('Am', 'Bb') and the word forms a header may carry
 * ('A minor', 'F min', 'Bb major').
 */
export function parseNumeralKey(key: string | null | undefined): NumeralKey | null {
  if (!key) return null;
  const folded = foldAccidentals(key.trim());
  if (!folded) return null;
  const match = (folded[0].toUpperCase() + folded.slice(1)).match(KEY_RE);
  if (!match) return null;
  const [, letter, accidental, mode] = match;
  const minor = MINOR_WORDS.has(mode);
  if (!minor && !MAJOR_WORDS.has(mode)) return null;
  const letterIndex = LETTERS.indexOf(letter);
  return { letter: letterIndex, semitone: pitchClass(letterIndex, accidental), minor };
}

/**
 * One note as a numeral of `key`, ASCII accidentals ('Bb' in A minor is
 * 'bII'), or null when `note` is not a note name. A root more than two
 * semitones off its degree (not reachable with one accidental on the root and
 * one on the tonic) is null too, so the chord keeps its letters.
 */
export function numeralForNote(note: string, key: NumeralKey): string | null {
  const match = foldAccidentals(note).match(NOTE_RE);
  if (!match) return null;
  const letterIndex = LETTERS.indexOf(match[1]);
  const degree = (letterIndex - key.letter + 7) % 7;
  const scale = key.minor ? NATURAL_MINOR_SCALE : MAJOR_SCALE;
  const expected = (key.semitone + scale[degree]) % 12;
  let offset = (pitchClass(letterIndex, match[2]) - expected + 12) % 12;
  if (offset > 6) offset -= 12;
  if (Math.abs(offset) > 2) return null;
  const accidental = offset < 0 ? 'b'.repeat(-offset) : '#'.repeat(offset);
  return accidental + ROMAN[degree];
}

/** The quality words a chord symbol may start with when its quality starts with a lower-case letter. */
const QUALITY_WORDS = new Set(['m', 'mi', 'min', 'ma', 'maj', 'madd', 'dim', 'aug', 'sus', 'add', 'alt', 'o', 'no']);

/**
 * Whether prettyChord's split is a chord symbol rather than a word that starts
 * with a capital A to G ("Coda", "Fine", "Bass"): a note root, and a quality
 * that, when it starts with a lower-case run, starts with a chord word.
 */
function isChordSymbol(parts: ChordParts): boolean {
  if (!NOTE_RE.test(foldAccidentals(parts.root))) return false;
  const run = parts.quality.match(/^[a-z]+/);
  return !run || QUALITY_WORDS.has(run[0]);
}

/**
 * Whether a chord quality (the text after the root, as prettyChord returns it)
 * is minor, diminished or half-diminished, so its numeral is drawn lower case.
 * First match wins: major words (maj, Maj, M, ma + digit or end) are not;
 * madd, min, mi, m and - are minor; dim, °, ø and o + digit or end are
 * diminished; anything else (empty, 7, sus4, aug, +, add9, alt) is not.
 */
export function isLowercaseQuality(quality: string): boolean {
  if (/^(maj|Maj|M)/.test(quality) || /^ma(\d|$)/.test(quality)) return false;
  if (/^(madd|min|mi|m|-)/.test(quality)) return true;
  return /^(dim|°|ø)/.test(quality) || /^o(\d|$)/.test(quality);
}

/** 'bVII' as 'bvii': the numeral letters lower case, the accidentals as they are. */
function lowercaseNumeral(root: string): string {
  return root.replace(/[IV]+$/, (n) => n.toLowerCase());
}

/**
 * A chord as the page draws it with numerals: prettyChord's parts with the
 * root (and a slash bass) replaced by a numeral of `key`, accidentals as ♭
 * and ♯. Anything that is not a chord (N.C., %, a beat slash, a word) comes
 * back exactly as prettyChord draws it in letters.
 */
export function numeralChordDisplay(chord: string, key: NumeralKey, opts: NumeralOptions = {}): ChordParts {
  const parts = prettyChord(chord);
  if (!isChordSymbol(parts)) return parts;
  const root = numeralForNote(parts.root, key);
  if (root === null) return parts;
  let bass = parts.bass;
  if (bass !== undefined) {
    const bassNumeral = numeralForNote(bass, key);
    if (bassNumeral === null) return parts;
    bass = prettyAccidentals(bassNumeral);
  }
  const drawn = opts.lowercaseMinor && isLowercaseQuality(parts.quality) ? lowercaseNumeral(root) : root;
  return { root: prettyAccidentals(drawn), quality: parts.quality, bass };
}

/**
 * The numeral form of a chord symbol as one ASCII string ('Bb7' in A minor is
 * 'bII7', 'G/B' in G is 'I/III'); a token that is not a chord comes back as
 * written. The plain-text twin of numeralChordDisplay, built from it.
 */
export function chordToNumeral(chord: string, key: NumeralKey, opts?: NumeralOptions): string {
  const parts = numeralChordDisplay(chord, key, opts);
  if (!isChordSymbol(prettyChord(chord))) return chord;
  const text = parts.root + parts.quality + (parts.bass !== undefined ? `/${parts.bass}` : '');
  return foldAccidentals(text);
}

/**
 * A numeral root split into its leading accidental and the numeral ('♭VII'
 * is ['♭', 'VII']), so the page can draw the accidental at the smaller size a
 * letter root's accidental gets; null for anything that is not a numeral
 * (upper case or all lower case; mixed case is not one).
 */
export function splitNumeralRoot(root: string): [string, string] | null {
  const match = root.match(/^([♭♯]{0,2})(I{1,3}|IV|VI{0,2}|i{1,3}|iv|vi{0,2})$/);
  return match ? [match[1], match[2]] : null;
}
