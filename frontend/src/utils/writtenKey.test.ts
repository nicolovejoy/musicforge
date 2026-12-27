// #397: the two clients disagreed on how to SPELL a written key — the retired iOS app indexed
// a flat-side table, web a sharp-side one, so concert B on a Bb horn read Db
// on iOS and C# on web. The backend already had the right rule; this is the
// port. The fixture block is the same one test_key_form_contracts.py and
// the retired iOS KeyFormContractTests.swift read.
import { describe, it, expect } from 'vitest';
import contract from '../../../tests/fixtures/key-form-contracts.json';
import { writtenKey, transposeRoot, writtenChartKey } from './writtenKey';
import { normalizeKeyToApi } from './keyConvert';

type Transposition = 'C' | 'Bb' | 'Eb';

describe('writtenKey — fixture truth table (#397)', () => {
  it('every concert spelling x transposition', () => {
    const violations = contract.written
      .map((c) => ({ ...c, got: writtenKey(c.concert, c.transposition as Transposition) }))
      .filter((c) => c.got !== c.written);
    expect(violations).toEqual([]);
  });

  it('minor keys keep their mode', () => {
    const violations = contract.writtenMinor
      .map((c) => ({ ...c, got: writtenKey(c.concert, c.transposition as Transposition) }))
      .filter((c) => c.got !== c.written);
    expect(violations).toEqual([]);
  });
});

describe('writtenKey — named regressions', () => {
  it('#33: a Db song stays Db on a C instrument, never respelled C#', () => {
    expect(writtenKey('df', 'C')).toBe('df');
    expect(writtenKey('gf', 'C')).toBe('gf');
  });

  it('concert B on a Bb horn reads C#, not Db', () => {
    expect(writtenKey('b', 'Bb')).toBe('cs');
  });

  it('a sharp-spelled input keeps its sharp', () => {
    expect(writtenKey('fs', 'C')).toBe('fs');
    expect(writtenKey('cs', 'C')).toBe('cs');
  });
});

describe('writtenKey — input tolerance', () => {
  it('accepts chart form, word form and Unicode accidentals', () => {
    expect(writtenKey('Eb', 'Bb')).toBe('f');
    expect(writtenKey('Eb minor', 'Bb')).toBe('fm');
    expect(writtenKey('E♭m', 'Bb')).toBe('fm');
    expect(writtenKey('  Bb  ', 'Eb')).toBe('g');
  });

  it('canonicalises non-canonical roots even at interval 0 (no C short-circuit)', () => {
    expect(writtenKey('gs', 'C')).toBe('af');
    expect(writtenKey('ds', 'C')).toBe('ef');
    expect(writtenKey('as', 'C')).toBe('bf');
  });

  it('empty in, empty out', () => {
    expect(writtenKey('', 'Bb')).toBe('');
    expect(writtenKey('m', 'Bb')).toBe('');
  });

  it('an unknown root comes back normalized, not mangled', () => {
    expect(writtenKey('Zz', 'C')).toBe('zz');
    expect(writtenKey('Zzm', 'Bb')).toBe('zzm');
  });

  it('its output is itself canonical — a re-read is a no-op', () => {
    const violations = contract.written
      .map((c) => writtenKey(c.concert, c.transposition as Transposition))
      .filter((w) => normalizeKeyToApi(w) !== w);
    expect(violations).toEqual([]);
  });
});

describe('transposeRoot', () => {
  it('wraps a negative interval instead of indexing off the table', () => {
    expect(transposeRoot('c', -1)).toBe('b');
    expect(transposeRoot('c', 3)).toBe('ef');
    expect(transposeRoot('bf', 3)).toBe('df');
    expect(transposeRoot('zz', 3)).toBeNull();
  });
});

// #197: the BarStock viewer's written key, in chart form so `transposeChord`
// (chart form only) and the key chip read one string. Sharps are kept:
// `apiKeyToAscii`, never `lilyToChartKey` (which respells cs -> Db and would
// make the chords spell flat under a chip saying C#).
describe('writtenChartKey (#197)', () => {
  it('moves a concert chart-form key to written pitch, chart form, sharps kept', () => {
    expect(writtenChartKey('B', 'Bb')).toBe('C#');
    expect(writtenChartKey('E', 'Bb')).toBe('F#');
    expect(writtenChartKey('Db', 'Bb')).toBe('Eb');
    expect(writtenChartKey('Gb', 'Eb')).toBe('Eb');
    expect(writtenChartKey('C', 'Bb')).toBe('D');
    expect(writtenChartKey('C', 'Eb')).toBe('A');
  });

  it('keeps the mode on a minor key', () => {
    expect(writtenChartKey('Am', 'Eb')).toBe('F#m');
    expect(writtenChartKey('Cm', 'Bb')).toBe('Dm');
  });

  it('is the identity at C for every key the BarStock grid offers', () => {
    const grid = ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'Db', 'Eb', 'F#', 'Ab', 'Bb'];
    for (const k of grid) expect(writtenChartKey(k, 'C')).toBe(k);
    for (const k of grid) expect(writtenChartKey(`${k}m`, 'C')).toBe(`${k}m`);
  });

  it('an empty key stays empty', () => {
    expect(writtenChartKey('', 'Bb')).toBe('');
  });
});
