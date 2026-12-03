import { describe, it, expect } from 'vitest';
import { normalizeKey } from '@/utils/normalizeKey';

// normalizeKey converts catalog key format (am, bb, c#) to LilyPond (a, bf, cs)

describe('normalizeKey (catalog → LilyPond)', () => {
  it('strips minor m suffix', () => {
    expect(normalizeKey('am')).toBe('a');
    expect(normalizeKey('dm')).toBe('d');
    expect(normalizeKey('gm')).toBe('g');
  });

  it('converts sharp # to s', () => {
    expect(normalizeKey('f#')).toBe('fs');
    expect(normalizeKey('c#')).toBe('cs');
    expect(normalizeKey('g#')).toBe('gs');
  });

  it('converts flat b to f (but not the key B itself)', () => {
    expect(normalizeKey('bb')).toBe('bf');
    expect(normalizeKey('eb')).toBe('ef');
    expect(normalizeKey('ab')).toBe('af');
    expect(normalizeKey('db')).toBe('df');
  });

  it('preserves b as a key (not a flat)', () => {
    expect(normalizeKey('b')).toBe('b');
  });

  it('lowercases input', () => {
    expect(normalizeKey('C')).toBe('c');
    expect(normalizeKey('Am')).toBe('a');
    expect(normalizeKey('Bb')).toBe('bf');
    expect(normalizeKey('F#')).toBe('fs');
  });

  it('handles simple natural keys', () => {
    expect(normalizeKey('c')).toBe('c');
    expect(normalizeKey('d')).toBe('d');
    expect(normalizeKey('e')).toBe('e');
    expect(normalizeKey('f')).toBe('f');
    expect(normalizeKey('g')).toBe('g');
    expect(normalizeKey('a')).toBe('a');
  });

  it('handles combined minor + flat', () => {
    // 'bbm' → strip m → 'bb' → b[0]='b' + b[1]='b', len=2, not just 'b' → 'bf'
    expect(normalizeKey('bbm')).toBe('bf');
  });

  it('handles combined minor + sharp', () => {
    expect(normalizeKey('f#m')).toBe('fs');
    expect(normalizeKey('c#m')).toBe('cs');
  });
});

// #240 phase 1: normalizeKey now delegates to the tolerant reader, so the
// concert_key parameter survives every spelling a store may hold. The mode is
// still dropped — the backend's VALID_KEYS carries no minor forms.
describe('normalizeKey tolerance (#240)', () => {
  it('accepts word forms', () => {
    expect(normalizeKey('F min')).toBe('f');
    expect(normalizeKey('Bb major')).toBe('bf');
    expect(normalizeKey('A minor')).toBe('a');
  });

  it('accepts Unicode accidentals and padding', () => {
    expect(normalizeKey('E♭')).toBe('ef');
    expect(normalizeKey('  F#m  ')).toBe('fs');
  });

  it('drops the mode from an already-canonical minor key', () => {
    expect(normalizeKey('efm')).toBe('ef');
    expect(normalizeKey('fsm')).toBe('fs');
  });
});
