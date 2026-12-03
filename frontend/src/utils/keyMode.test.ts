/**
 * keyMode — the write half of #240 (issue #275). Cross-platform cases live in
 * tests/fixtures/key-form-contracts.json (`modeCarrying`) and are driven by
 * keyFormContract.test.ts; this file covers the edges that are web-only or
 * too fiddly to express in the fixture.
 */

import { describe, it, expect } from 'vitest';
import { isMinorKey, sameKey, withModeOf, canonicalKeyForSong, keyLabelForSong } from './keyMode';

describe('isMinorKey', () => {
  it('reads the mode out of every spelling', () => {
    for (const key of ['am', 'Am', 'A minor', 'A min', 'ebm', 'E♭m', 'Ebm']) {
      expect(isMinorKey(key)).toBe(true);
    }
    for (const key of ['a', 'A', 'A major', 'Eb', 'ef', 'E♭', '']) {
      expect(isMinorKey(key)).toBe(false);
    }
  });

  it('does not read a bare B as a mode marker', () => {
    expect(isMinorKey('b')).toBe(false);
    expect(isMinorKey('m')).toBe(false);
  });
});

describe('sameKey', () => {
  it('ignores the spelling', () => {
    expect(sameKey('Am', 'am')).toBe(true);
    expect(sameKey('A minor', 'am')).toBe(true);
    expect(sameKey(' E♭m ', 'efm')).toBe(true);
  });

  it('still separates the modes and the pitches', () => {
    expect(sameKey('a', 'am')).toBe(false);
    expect(sameKey('Eb', 'D#')).toBe(false); // enharmonic, deliberately distinct
  });
});

describe('withModeOf', () => {
  it('keeps the pick spelling and takes the song mode', () => {
    expect(withModeOf('Eb', 'am')).toBe('Ebm');
    expect(withModeOf('ef', 'am')).toBe('efm');
    expect(withModeOf('Ebm', 'c')).toBe('Eb');
    expect(withModeOf('efm', 'c')).toBe('ef');
  });

  it('leaves the pick alone when the song key says nothing', () => {
    expect(withModeOf('Eb', '')).toBe('Eb');
    expect(withModeOf('Eb', '   ')).toBe('Eb');
  });

  it('returns an empty pick unchanged rather than inventing a mode marker', () => {
    expect(withModeOf('', 'am')).toBe('');
  });

  it('trims', () => {
    expect(withModeOf('  Eb  ', 'am')).toBe('Ebm');
  });

  it('drops a word-form mode via the canonical root', () => {
    expect(withModeOf('A minor', 'c')).toBe('a');
  });
});

describe('canonicalKeyForSong', () => {
  it('is the storage form: canonical API, song mode', () => {
    expect(canonicalKeyForSong('Am', 'am')).toBe('am');
    expect(canonicalKeyForSong('C', 'am')).toBe('cm');
    expect(canonicalKeyForSong('Cm', 'c')).toBe('c');
    expect(canonicalKeyForSong('F#', 'ef')).toBe('fs');
  });

  it('is idempotent', () => {
    for (const key of ['am', 'cm', 'fs', 'bfm']) {
      const defaultKey = key.endsWith('m') ? 'am' : 'c';
      expect(canonicalKeyForSong(canonicalKeyForSong(key, defaultKey), defaultKey))
        .toBe(canonicalKeyForSong(key, defaultKey));
    }
  });
});

describe('keyLabelForSong', () => {
  it('suffixes the label only for a minor song', () => {
    expect(keyLabelForSong('E♭', 'am')).toBe('E♭m');
    expect(keyLabelForSong('E♭', 'c')).toBe('E♭');
    expect(keyLabelForSong('A', 'A minor')).toBe('Am');
  });
});
