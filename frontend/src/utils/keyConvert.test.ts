import { describe, it, expect } from 'vitest';
import { apiKeyToAscii, asciiKeyToApi, apiKeyToLilypond, lilypondKeyToApi, normalizeKeyToApi } from './keyConvert';

describe('apiKeyToAscii', () => {
  it('converts natural major keys', () => {
    expect(apiKeyToAscii('c')).toBe('C');
    expect(apiKeyToAscii('g')).toBe('G');
  });

  it('converts flat major keys', () => {
    expect(apiKeyToAscii('bf')).toBe('Bb');
    expect(apiKeyToAscii('ef')).toBe('Eb');
    expect(apiKeyToAscii('af')).toBe('Ab');
  });

  it('converts sharp major keys', () => {
    expect(apiKeyToAscii('fs')).toBe('F#');
    expect(apiKeyToAscii('cs')).toBe('C#');
  });

  it('converts minor keys', () => {
    expect(apiKeyToAscii('am')).toBe('Am');
    expect(apiKeyToAscii('gm')).toBe('Gm');
    expect(apiKeyToAscii('bfm')).toBe('Bbm');
    expect(apiKeyToAscii('fsm')).toBe('F#m');
  });

  it('returns unknown keys as-is', () => {
    expect(apiKeyToAscii('xyz')).toBe('xyz');
  });
});

describe('asciiKeyToApi', () => {
  it('converts natural major keys', () => {
    expect(asciiKeyToApi('C')).toBe('c');
    expect(asciiKeyToApi('G')).toBe('g');
  });

  it('converts flat major keys', () => {
    expect(asciiKeyToApi('Bb')).toBe('bf');
    expect(asciiKeyToApi('Eb')).toBe('ef');
    expect(asciiKeyToApi('Db')).toBe('df');
  });

  it('converts sharp major keys', () => {
    expect(asciiKeyToApi('F#')).toBe('fs');
    expect(asciiKeyToApi('C#')).toBe('cs');
  });

  it('converts minor keys', () => {
    expect(asciiKeyToApi('Am')).toBe('am');
    expect(asciiKeyToApi('Gm')).toBe('gm');
    expect(asciiKeyToApi('Bbm')).toBe('bfm');
    expect(asciiKeyToApi('F#m')).toBe('fsm');
  });

  it('trims whitespace', () => {
    expect(asciiKeyToApi(' Bb ')).toBe('bf');
  });
});

describe('round-trip', () => {
  const allApiKeys = [
    'c', 'cs', 'd', 'ef', 'e', 'f', 'fs', 'g', 'af', 'a', 'bf', 'b',
    'cm', 'csm', 'dm', 'efm', 'em', 'fm', 'fsm', 'gm', 'afm', 'am', 'bfm', 'bm',
  ];

  it('API -> ASCII -> API round-trips for all 24 keys', () => {
    for (const key of allApiKeys) {
      expect(asciiKeyToApi(apiKeyToAscii(key))).toBe(key);
    }
  });
});

describe('apiKeyToLilypond', () => {
  it('converts natural keys', () => {
    expect(apiKeyToLilypond('c')).toBe('c');
    expect(apiKeyToLilypond('g')).toBe('g');
  });

  it('converts flat keys', () => {
    expect(apiKeyToLilypond('bf')).toBe('bes');
    expect(apiKeyToLilypond('ef')).toBe('ees');
    expect(apiKeyToLilypond('af')).toBe('aes');
  });

  it('converts sharp keys', () => {
    expect(apiKeyToLilypond('fs')).toBe('fis');
    expect(apiKeyToLilypond('cs')).toBe('cis');
  });

  it('strips minor suffix (LilyPond key is just the pitch)', () => {
    expect(apiKeyToLilypond('gm')).toBe('g');
    expect(apiKeyToLilypond('bfm')).toBe('bes');
  });
});

describe('lilypondKeyToApi', () => {
  it('converts natural keys', () => {
    expect(lilypondKeyToApi('c')).toBe('c');
    expect(lilypondKeyToApi('g')).toBe('g');
  });

  it('converts flat keys', () => {
    expect(lilypondKeyToApi('bes')).toBe('bf');
    expect(lilypondKeyToApi('ees')).toBe('ef');
    expect(lilypondKeyToApi('aes')).toBe('af');
  });

  it('converts sharp keys', () => {
    expect(lilypondKeyToApi('fis')).toBe('fs');
    expect(lilypondKeyToApi('cis')).toBe('cs');
  });

  it('strips octave marks', () => {
    expect(lilypondKeyToApi('bes,')).toBe('bf');
    expect(lilypondKeyToApi("c'")).toBe('c');
    expect(lilypondKeyToApi('aes,,')).toBe('af');
  });
});

describe('LilyPond round-trip', () => {
  const apiKeys = ['c', 'cs', 'd', 'ef', 'e', 'f', 'fs', 'g', 'af', 'a', 'bf', 'b'];

  it('API -> LilyPond -> API round-trips for all 12 keys', () => {
    for (const key of apiKeys) {
      expect(lilypondKeyToApi(apiKeyToLilypond(key))).toBe(key);
    }
  });
});

// normalizeKeyToApi — tolerant read helper (#240 phase 1). Exhaustive
// spelling coverage lives in keyFormContract.test.ts; these pin the
// behaviours the contract fixture cannot express.
describe('normalizeKeyToApi', () => {
  it('leaves canonical values untouched', () => {
    expect(normalizeKeyToApi('ef')).toBe('ef');
    expect(normalizeKeyToApi('efm')).toBe('efm');
  });

  it('never confuses B natural with a flat marker', () => {
    expect(normalizeKeyToApi('b')).toBe('b');
    expect(normalizeKeyToApi('B')).toBe('b');
    expect(normalizeKeyToApi('Bb')).toBe('bf');
    expect(normalizeKeyToApi('bb')).toBe('bf');
    expect(normalizeKeyToApi('bf')).toBe('bf');
  });

  it('keeps the mode when the root is unrecognized', () => {
    expect(normalizeKeyToApi('Zz')).toBe('zz');
    expect(normalizeKeyToApi('Zzm')).toBe('zzm');
  });

  it('treats a bare m as empty rather than a minor key', () => {
    expect(normalizeKeyToApi('m')).toBe('');
    expect(normalizeKeyToApi('')).toBe('');
  });
});
