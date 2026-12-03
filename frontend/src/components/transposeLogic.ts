// Pure logic extracted from TransposeModal.tsx for testability

import { transposeRoot } from '@/utils/writtenKey';

/**
 * Determine if we should use flat spelling based on the standard key.
 *
 * #764: a minor key spells like its relative major (three semitones up), so
 * D minor reads as F (one flat) rather than as D major (two sharps). The
 * relative major is reached through `transposeRoot`, the one chromatic
 * table. A flat-spelled minor root (dfm, efm, gfm, afm, bfm) keeps flats
 * outright: its relative major is a flat key too (F♭, G♭, B♭♭, C♭, D♭),
 * which the table cannot spell where it has no flat slot (D♭m → E).
 */
export function shouldUseFlats(standardKey: string): boolean {
  const flatKeys = ['f', 'bf', 'ef', 'af', 'df', 'gf', 'c'];
  const key = standardKey.toLowerCase();
  const isMinor = key.length > 1 && key.endsWith('m');
  const root = isMinor ? key.slice(0, -1) : key;
  const major = isMinor ? (root.endsWith('f') ? root : (transposeRoot(root, 3) ?? root)) : root;
  return flatKeys.includes(major);
}

export type KeyEntry = { value: string; label: string };

/** Build concert keys with context-appropriate enharmonic spelling (circle-of-fifths order) */
export function getConcertKeys(standardKey: string): KeyEntry[] {
  const useFlats = shouldUseFlats(standardKey);
  return [
    { value: 'c', label: 'C' },
    { value: 'g', label: 'G' },
    { value: 'd', label: 'D' },
    { value: 'a', label: 'A' },
    { value: 'e', label: 'E' },
    { value: 'b', label: 'B' },
    { value: useFlats ? 'gf' : 'fs', label: useFlats ? 'G♭' : 'F♯' },
    { value: 'df', label: 'D♭' },
    { value: 'af', label: 'A♭' },
    { value: 'ef', label: 'E♭' },
    { value: 'bf', label: 'B♭' },
    { value: 'f', label: 'F' },
  ];
}

/** Piano layout: white keys C D E F G A B */
export function getPianoWhiteKeys(): KeyEntry[] {
  return [
    { value: 'c', label: 'C' },
    { value: 'd', label: 'D' },
    { value: 'e', label: 'E' },
    { value: 'f', label: 'F' },
    { value: 'g', label: 'G' },
    { value: 'a', label: 'A' },
    { value: 'b', label: 'B' },
  ];
}

/** Piano layout: black keys with null gaps where no black key exists (E-F, B-C) */
export function getPianoBlackKeys(standardKey: string): (KeyEntry | null)[] {
  const useFlats = shouldUseFlats(standardKey);
  return [
    { value: 'df', label: 'D♭' },
    { value: 'ef', label: 'E♭' },
    null, // no black key between E and F
    { value: useFlats ? 'gf' : 'fs', label: useFlats ? 'G♭' : 'F♯' },
    { value: 'af', label: 'A♭' },
    { value: 'bf', label: 'B♭' },
    null, // no black key between B and C
  ];
}

/** Normalize key for comparison (handle enharmonics) */
export function normalizeKey(key: string): string {
  const enharmonics: Record<string, string> = {
    cs: 'df', ds: 'ef', fs: 'gf', gs: 'af', as: 'bf',
  };
  const lower = key.toLowerCase().replace(/m$/, '');
  return enharmonics[lower] ?? lower;
}

/** Semitone values for each key (C = 0) */
const keySemitones: Record<string, number> = {
  c: 0, cs: 1, df: 1, d: 2, ds: 3, ef: 3,
  e: 4, f: 5, fs: 6, gf: 6, g: 7, gs: 8,
  af: 8, a: 9, as: 10, bf: 10, b: 11,
};

/** Calculate semitone offset between two keys */
export function semitoneOffset(sourceKey: string, targetKey: string): number {
  const sourceBase = sourceKey.replace(/m$/, '').toLowerCase();
  const targetBase = targetKey.replace(/m$/, '').toLowerCase();

  const sourceSemitone = keySemitones[sourceBase] ?? 0;
  const targetSemitone = keySemitones[targetBase] ?? 0;

  return targetSemitone - sourceSemitone;
}
