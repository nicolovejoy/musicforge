import { describe, it, expect } from 'vitest';
import {
  shouldUseFlats,
  getConcertKeys,
  getPianoWhiteKeys,
  getPianoBlackKeys,
  normalizeKey,
  semitoneOffset,
} from './transposeLogic';

// ============================================================================
// shouldUseFlats
// ============================================================================

describe('shouldUseFlats', () => {
  it('returns true for flat keys', () => {
    expect(shouldUseFlats('f')).toBe(true);
    expect(shouldUseFlats('bf')).toBe(true);
    expect(shouldUseFlats('ef')).toBe(true);
    expect(shouldUseFlats('af')).toBe(true);
    expect(shouldUseFlats('df')).toBe(true);
    expect(shouldUseFlats('gf')).toBe(true);
  });

  it('returns true for C', () => {
    expect(shouldUseFlats('c')).toBe(true);
  });

  it('returns false for sharp keys', () => {
    expect(shouldUseFlats('g')).toBe(false);
    expect(shouldUseFlats('d')).toBe(false);
    expect(shouldUseFlats('a')).toBe(false);
    expect(shouldUseFlats('e')).toBe(false);
    expect(shouldUseFlats('b')).toBe(false);
  });

  it('handles uppercase input', () => {
    expect(shouldUseFlats('F')).toBe(true);
    expect(shouldUseFlats('Bf')).toBe(true);
    expect(shouldUseFlats('G')).toBe(false);
  });

  // #764: a minor key spells like its relative major (three semitones up),
  // not like the major key on the same root — D minor has one flat, G minor
  // two, and A minor, like C major, takes the flat slot.
  it('minor keys spell by their relative major', () => {
    // A flat-spelled minor root keeps flats even where its relative major
    // has no flat spelling in the chromatic table (D♭m → E, G♭m → A, A♭m → B).
    for (const key of ['dm', 'gm', 'cm', 'fm', 'bfm', 'efm', 'am', 'dfm', 'gfm', 'afm']) {
      expect(shouldUseFlats(key), key).toBe(true);
    }
    for (const key of ['em', 'bm', 'fsm', 'csm']) {
      expect(shouldUseFlats(key), key).toBe(false);
    }
  });

  it('major keys are unchanged by the minor rule', () => {
    for (const key of ['f', 'bf', 'c']) expect(shouldUseFlats(key), key).toBe(true);
    for (const key of ['g', 'd', 'a', 'e', 'b', 'fs']) expect(shouldUseFlats(key), key).toBe(false);
  });

  it('minor keys accept uppercase input', () => {
    expect(shouldUseFlats('Dm')).toBe(true);
    expect(shouldUseFlats('BFM')).toBe(true);
    expect(shouldUseFlats('Em')).toBe(false);
  });
});

// ============================================================================
// getConcertKeys
// ============================================================================

describe('getConcertKeys', () => {
  it('returns 12 keys', () => {
    expect(getConcertKeys('c')).toHaveLength(12);
  });

  it('uses Gb for flat keys', () => {
    const keys = getConcertKeys('f');
    const gbKey = keys.find(k => k.label === 'G♭');
    expect(gbKey).toBeDefined();
    expect(gbKey!.value).toBe('gf');
  });

  it('uses F# for sharp keys', () => {
    const keys = getConcertKeys('g');
    const fsKey = keys.find(k => k.label === 'F♯');
    expect(fsKey).toBeDefined();
    expect(fsKey!.value).toBe('fs');
  });

  it('always includes C, G, D, A, E, B, Db, Ab, Eb, Bb, F', () => {
    const keys = getConcertKeys('c');
    const values = keys.map(k => k.value);
    expect(values).toContain('c');
    expect(values).toContain('g');
    expect(values).toContain('d');
    expect(values).toContain('a');
    expect(values).toContain('e');
    expect(values).toContain('b');
    expect(values).toContain('df');
    expect(values).toContain('af');
    expect(values).toContain('ef');
    expect(values).toContain('bf');
    expect(values).toContain('f');
  });

  it('C key (flat context) gets Gb not F#', () => {
    const keys = getConcertKeys('c');
    const values = keys.map(k => k.value);
    expect(values).toContain('gf');
    expect(values).not.toContain('fs');
  });

  it('D key (sharp context) gets F# not Gb', () => {
    const keys = getConcertKeys('d');
    const values = keys.map(k => k.value);
    expect(values).toContain('fs');
    expect(values).not.toContain('gf');
  });
});

// ============================================================================
// getPianoWhiteKeys / getPianoBlackKeys
// ============================================================================

describe('getPianoWhiteKeys', () => {
  it('returns 7 white keys in chromatic order', () => {
    const keys = getPianoWhiteKeys();
    expect(keys.map(k => k.value)).toEqual(['c', 'd', 'e', 'f', 'g', 'a', 'b']);
  });

  it('labels match standard note names', () => {
    const keys = getPianoWhiteKeys();
    expect(keys.map(k => k.label)).toEqual(['C', 'D', 'E', 'F', 'G', 'A', 'B']);
  });
});

describe('getPianoBlackKeys', () => {
  it('returns 7 entries (5 keys + 2 null gaps)', () => {
    const keys = getPianoBlackKeys('c');
    expect(keys).toHaveLength(7);
  });

  it('has null gaps at positions 2 and 6 (E-F and B-C)', () => {
    const keys = getPianoBlackKeys('c');
    expect(keys[2]).toBeNull();
    expect(keys[6]).toBeNull();
  });

  it('uses Gb for flat-context keys', () => {
    const keys = getPianoBlackKeys('f');
    const gbKey = keys[3];
    expect(gbKey).not.toBeNull();
    expect(gbKey!.value).toBe('gf');
    expect(gbKey!.label).toBe('G♭');
  });

  it('uses F# for sharp-context keys', () => {
    const keys = getPianoBlackKeys('g');
    const fsKey = keys[3];
    expect(fsKey).not.toBeNull();
    expect(fsKey!.value).toBe('fs');
    expect(fsKey!.label).toBe('F♯');
  });

  it('has Db, Eb, Ab, Bb in expected positions', () => {
    const keys = getPianoBlackKeys('c');
    expect(keys[0]!.value).toBe('df');
    expect(keys[1]!.value).toBe('ef');
    expect(keys[4]!.value).toBe('af');
    expect(keys[5]!.value).toBe('bf');
  });
});

// ============================================================================
// normalizeKey
// ============================================================================

describe('normalizeKey', () => {
  it('passes through natural keys unchanged', () => {
    expect(normalizeKey('c')).toBe('c');
    expect(normalizeKey('g')).toBe('g');
    expect(normalizeKey('a')).toBe('a');
  });

  it('maps sharp enharmonics to flats', () => {
    expect(normalizeKey('cs')).toBe('df');
    expect(normalizeKey('ds')).toBe('ef');
    expect(normalizeKey('fs')).toBe('gf');
    expect(normalizeKey('gs')).toBe('af');
    expect(normalizeKey('as')).toBe('bf');
  });

  it('passes through flat keys unchanged', () => {
    expect(normalizeKey('df')).toBe('df');
    expect(normalizeKey('ef')).toBe('ef');
    expect(normalizeKey('bf')).toBe('bf');
  });

  it('handles uppercase', () => {
    expect(normalizeKey('Cs')).toBe('df');
    expect(normalizeKey('G')).toBe('g');
  });

  it('strips minor suffix', () => {
    expect(normalizeKey('am')).toBe('a');
    expect(normalizeKey('csm')).toBe('df');
    expect(normalizeKey('fm')).toBe('f');
  });

  it('handles b key (not a flat)', () => {
    expect(normalizeKey('b')).toBe('b');
  });
});

// ============================================================================
// semitoneOffset
// ============================================================================

describe('semitoneOffset', () => {
  it('returns 0 for same key', () => {
    expect(semitoneOffset('c', 'c')).toBe(0);
    expect(semitoneOffset('g', 'g')).toBe(0);
  });

  it('calculates positive offset (up)', () => {
    expect(semitoneOffset('c', 'g')).toBe(7);
    expect(semitoneOffset('c', 'd')).toBe(2);
    expect(semitoneOffset('c', 'e')).toBe(4);
  });

  it('calculates negative offset (down)', () => {
    expect(semitoneOffset('g', 'c')).toBe(-7);
    expect(semitoneOffset('d', 'c')).toBe(-2);
  });

  it('handles enharmonic equivalents', () => {
    expect(semitoneOffset('c', 'cs')).toBe(1);
    expect(semitoneOffset('c', 'df')).toBe(1);
    expect(semitoneOffset('c', 'fs')).toBe(6);
    expect(semitoneOffset('c', 'gf')).toBe(6);
  });

  it('handles minor keys (strips m suffix)', () => {
    // Raw difference, not wrapped: A=9, C=0 → 0-9 = -9
    expect(semitoneOffset('am', 'cm')).toBe(-9);
    expect(semitoneOffset('cm', 'am')).toBe(9);
  });

  it('handles uppercase', () => {
    expect(semitoneOffset('C', 'G')).toBe(7);
  });

  it('tritone both directions', () => {
    expect(semitoneOffset('c', 'fs')).toBe(6);
    expect(semitoneOffset('fs', 'c')).toBe(-6);
  });

  it('unknown keys default to 0 semitone value', () => {
    expect(semitoneOffset('x', 'c')).toBe(0);
    expect(semitoneOffset('c', 'x')).toBe(0);
  });
});
