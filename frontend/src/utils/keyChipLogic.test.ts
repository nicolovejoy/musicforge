import { describe, it, expect } from 'vitest';
import { formatKey } from '@/types/catalog';
import { keyChipParts, keyChipTooltip, splitKeyLabel } from './keyChipLogic';

const C = { transposition: 'C' } as const;
const Bb = { transposition: 'Bb' } as const;
const Eb = { transposition: 'Eb' } as const;

describe('keyChipParts', () => {
  it('concert instrument: the concert key, accidental split out', () => {
    expect(keyChipParts('ef', C)).toEqual({ letter: 'E', accidental: 'flat', minor: false, label: 'E♭' });
    expect(keyChipParts('fs', C)).toEqual({ letter: 'F', accidental: 'sharp', minor: false, label: 'F♯' });
    expect(keyChipParts('c', C)).toEqual({ letter: 'C', accidental: null, minor: false, label: 'C' });
  });

  it('transposing instruments show the WRITTEN key, not concert', () => {
    // Concert E♭ is written F for a B♭ horn and C for an E♭ horn.
    expect(keyChipParts('ef', Bb).label).toBe('F');
    expect(keyChipParts('ef', Eb).label).toBe('C');
    // Blue in Green: concert D minor → E minor (B♭) / B minor (E♭) — #351.
    expect(keyChipParts('dm', Bb).label).toBe('Em');
    expect(keyChipParts('dm', Eb).label).toBe('Bm');
  });

  it('keeps the minor suffix out of the transposition and puts it back after', () => {
    expect(keyChipParts('efm', C)).toEqual({ letter: 'E', accidental: 'flat', minor: true, label: 'E♭m' });
  });

  it('an empty key yields empty parts rather than throwing', () => {
    expect(keyChipParts('', Bb)).toEqual({ letter: '', accidental: null, minor: false, label: '' });
  });
});

describe('splitKeyLabel (#737)', () => {
  it('splits a display key into letter, accidental and mode', () => {
    expect(splitKeyLabel('E♭')).toEqual({ letter: 'E', accidental: 'flat', minor: false, label: 'E♭' });
    expect(splitKeyLabel('F♯m')).toEqual({ letter: 'F', accidental: 'sharp', minor: true, label: 'F♯m' });
    expect(splitKeyLabel('Am')).toEqual({ letter: 'A', accidental: null, minor: true, label: 'Am' });
    expect(splitKeyLabel('C')).toEqual({ letter: 'C', accidental: null, minor: false, label: 'C' });
  });

  it('an empty label yields empty parts (the chip then reads "Key")', () => {
    expect(splitKeyLabel('')).toEqual({ letter: '', accidental: null, minor: false, label: '' });
  });

  it('keeps a BarStock chart\'s own spelling: no written-key respelling', () => {
    // keyChipParts canonicalises through writtenKey (D♯ → E♭); the BarStock
    // chip shows the key the chords are drawn in, as the chart spells it.
    expect(splitKeyLabel(formatKey('D#m')).label).toBe('D♯m');
    expect(splitKeyLabel(formatKey('Bb')).label).toBe('B♭');
  });

  it('agrees with keyChipParts on every concert key', () => {
    for (const k of ['c', 'df', 'd', 'ef', 'e', 'f', 'fs', 'g', 'af', 'a', 'bf', 'b', 'cm', 'efm', 'fsm']) {
      const parts = keyChipParts(k, C);
      expect(splitKeyLabel(parts.label), k).toEqual(parts);
    }
  });
});

describe('keyChipTooltip (#366)', () => {
  it('names Chart Options with voicings for a song with a single chord set', () => {
    expect(keyChipTooltip(null)).toBe('Chart Options: key, octave, voicings');
    expect(keyChipTooltip(undefined)).toBe('Chart Options: key, octave, voicings');
    expect(keyChipTooltip({ toggles: [], choices: {} })).toBe('Chart Options: key, octave, voicings');
  });

  it('mentions the chords version when the song offers a toggle or a choice', () => {
    expect(keyChipTooltip({ toggles: ['useAlternateChords'], choices: {} }))
      .toBe('Chart Options: key, octave, chords version');
    expect(keyChipTooltip({ toggles: [], choices: { lyricsLanguage: ['english', 'french'] } }))
      .toBe('Chart Options: key, octave, chords version');
    // Partial shape (the backend may omit one half).
    expect(keyChipTooltip({ toggles: ['chordsOnly'] })).toBe('Chart Options: key, octave, chords version');
  });
});
