// Port of the key arithmetic in app.py (KEYS_CHROMATIC, TRANSPOSITION_INTERVALS,
// INSTRUMENTS, get_key_offset, calculate_optimal_octave, concert_to_written).
// Parity with the server is the point; do not "improve" behaviour here.
import { normalizeKey } from '@/utils/normalizeKey';
import type { Transposition } from '@/types/catalog';

export const KEYS_CHROMATIC: readonly string[] = [
  'c', 'cs', 'd', 'ef', 'e', 'f', 'fs', 'g', 'af', 'a', 'bf', 'b',
];

/** Semitones up from concert pitch to written pitch. */
export const TRANSPOSITION_INTERVALS: Readonly<Record<Transposition, number>> = {
  C: 0,
  Bb: 2,
  Eb: 9,
};

export interface InstrumentRange {
  transposition: Transposition;
  clef: 'treble' | 'bass';
  /** Written pitch range (MIDI), or null when no octave optimisation applies. */
  range: readonly [number, number] | null;
}

export const INSTRUMENTS: Readonly<Record<string, InstrumentRange>> = {
  'Trumpet': { transposition: 'Bb', clef: 'treble', range: [54, 84] },
  'Clarinet': { transposition: 'Bb', clef: 'treble', range: [52, 91] },
  'Tenor Sax': { transposition: 'Bb', clef: 'treble', range: [58, 89] },
  'Alto Sax': { transposition: 'Eb', clef: 'treble', range: [58, 89] },
  'Soprano Sax': { transposition: 'Bb', clef: 'treble', range: [58, 89] },
  'Bari Sax': { transposition: 'Eb', clef: 'treble', range: [58, 89] },
  'Trombone': { transposition: 'C', clef: 'bass', range: [40, 70] },
  'Flute': { transposition: 'C', clef: 'treble', range: [60, 96] },
  'Piano': { transposition: 'C', clef: 'treble', range: null },
  'Guitar': { transposition: 'C', clef: 'treble', range: null },
  'Bass': { transposition: 'C', clef: 'bass', range: null },
};

const ENHARMONIC: Readonly<Record<string, string>> = {
  df: 'cs', gf: 'fs', ds: 'ef', as: 'bf', gs: 'af',
};

/** Signed semitone offset by the shortest interval ('c' to 'ef' is 3, 'c' to 'g' is -5). Unknown keys give 0. */
export function getKeyOffset(fromKey: string, toKey: string): number {
  const from = normalizeKey(fromKey || '');
  const to = normalizeKey(toKey || '');
  const fromIndex = KEYS_CHROMATIC.indexOf(ENHARMONIC[from] ?? from);
  const toIndex = KEYS_CHROMATIC.indexOf(ENHARMONIC[to] ?? to);
  if (fromIndex < 0 || toIndex < 0) return 0;
  let offset = (((toIndex - fromIndex) % 12) + 12) % 12;
  if (offset > 6) offset -= 12;
  return offset;
}

const FLAT_INPUTS: ReadonlySet<string> = new Set(['c', 'df', 'ef', 'f', 'gf', 'af', 'bf']);
const SHARP_TO_FLAT: Readonly<Record<string, string>> = { cs: 'df', fs: 'gf' };

/** Concert key to written key. Flat-spelled input keeps flat spelling on output (#33). Unknown input returns as given. */
export function concertToWritten(concertKey: string, transposition: Transposition): string {
  const key = normalizeKey(concertKey || '');
  const concertIndex = KEYS_CHROMATIC.indexOf(ENHARMONIC[key] ?? key);
  if (concertIndex < 0) return concertKey;
  const interval = TRANSPOSITION_INTERVALS[transposition] ?? 0;
  const written = KEYS_CHROMATIC[(concertIndex + interval) % 12];
  if (FLAT_INPUTS.has(key) && written in SHARP_TO_FLAT) return SHARP_TO_FLAT[written];
  return written;
}

/**
 * Best octave offset (-2..+2) for a song range, default key, target concert key
 * and instrument. The server reads the range from catalog.db; here it is an
 * argument. Search order [0, 1, -1, 2, -2] with strict `>`: stay at 0 unless a
 * shift fits strictly better, prefer up on a tie.
 */
export function calculateOptimalOctave(
  range: { low: number; high: number } | null,
  defaultKey: string,
  concertKey: string,
  instrumentLabel: string,
): number {
  const instrument = INSTRUMENTS[instrumentLabel];
  if (!instrument || instrument.range === null) return 0;
  if (!range) return 0;

  const keyOffset = getKeyOffset(defaultKey, concertKey);
  const transOffset = TRANSPOSITION_INTERVALS[instrument.transposition] ?? 0;
  const writtenLow = range.low + keyOffset + transOffset;
  const writtenHigh = range.high + keyOffset + transOffset;
  const [instLow, instHigh] = instrument.range;

  let bestOffset = 0;
  let bestScore = -1;
  for (const octave of [0, 1, -1, 2, -2]) {
    const adjLow = writtenLow + octave * 12;
    const adjHigh = writtenHigh + octave * 12;
    const overlapLow = Math.max(adjLow, instLow);
    const overlapHigh = Math.min(adjHigh, instHigh);
    let score = 0;
    if (overlapHigh >= overlapLow) {
      const total = adjHigh - adjLow;
      score = total > 0 ? (overlapHigh - overlapLow) / total : 1.0;
    }
    if (score > bestScore) {
      bestScore = score;
      bestOffset = octave;
    }
  }
  return bestOffset;
}
