import { describe, it, expect } from 'vitest';
import {
  chordToNumeral,
  isLowercaseQuality,
  numeralChordDisplay,
  numeralForNote,
  parseNumeralKey,
  splitNumeralRoot,
  type NumeralKey,
} from './chordNumerals';

function key(k: string): NumeralKey {
  const parsed = parseNumeralKey(k);
  if (!parsed) throw new Error(`no key for ${k}`);
  return parsed;
}

describe('parseNumeralKey', () => {
  it('reads a major key in chart form', () => {
    expect(parseNumeralKey('G')).toEqual({ letter: 4, semitone: 7, minor: false });
    expect(parseNumeralKey('Eb')).toEqual({ letter: 2, semitone: 3, minor: false });
    expect(parseNumeralKey('F#')).toEqual({ letter: 3, semitone: 6, minor: false });
  });

  it('reads a minor key in every spelling a header carries', () => {
    for (const k of ['Am', 'A minor', 'A min', 'Amin', 'A-', 'Ami', 'am']) {
      expect(parseNumeralKey(k)).toEqual({ letter: 5, semitone: 9, minor: true });
    }
    expect(parseNumeralKey('Fm')).toEqual({ letter: 3, semitone: 5, minor: true });
    expect(parseNumeralKey('Bbm')).toEqual({ letter: 6, semitone: 10, minor: true });
  });

  it('reads Unicode accidentals and a word for major', () => {
    expect(parseNumeralKey('E♭')).toEqual({ letter: 2, semitone: 3, minor: false });
    expect(parseNumeralKey('F♯m')).toEqual({ letter: 3, semitone: 6, minor: true });
    expect(parseNumeralKey('Bb major')).toEqual({ letter: 6, semitone: 10, minor: false });
    expect(parseNumeralKey(' D ')).toEqual({ letter: 1, semitone: 2, minor: false });
  });

  it('reads Cb and B# keys around the octave', () => {
    expect(parseNumeralKey('Cb')).toEqual({ letter: 0, semitone: 11, minor: false });
    expect(parseNumeralKey('B#')).toEqual({ letter: 6, semitone: 0, minor: false });
  });

  it('has no key for an empty, missing or unreadable header', () => {
    expect(parseNumeralKey('')).toBeNull();
    expect(parseNumeralKey('   ')).toBeNull();
    expect(parseNumeralKey(undefined)).toBeNull();
    expect(parseNumeralKey(null)).toBeNull();
    expect(parseNumeralKey('H')).toBeNull();
    expect(parseNumeralKey('C dorian')).toBeNull();
    expect(parseNumeralKey('C/G')).toBeNull();
    expect(parseNumeralKey('Bbb')).toBeNull();
  });
});

describe('chordToNumeral: the cases ruled on 2026-11-26 (A minor)', () => {
  const am = key('Am');
  it.each([
    ['Am7', 'Im7'],
    ['C7', 'III7'],
    ['Fmaj7', 'VImaj7'],
    ['E7#9', 'V7#9'],
    ['Bb7', 'bII7'],
    ['Bm7b5', 'IIm7b5'],
  ])('%s is %s', (chord, numeral) => {
    expect(chordToNumeral(chord, am)).toBe(numeral);
  });
});

describe('chordToNumeral: the cases ruled on 2026-11-26 (G major)', () => {
  const g = key('G');
  it.each([
    ['G', 'I'],
    ['G/B', 'I/III'],
    ['F', 'bVII'],
    ['C#dim', '#IVdim'],
    ['D7sus4', 'V7sus4'],
    ['Gmaj7/F#', 'Imaj7/VII'],
    ['D/F#', 'V/VII'],
  ])('%s is %s', (chord, numeral) => {
    expect(chordToNumeral(chord, g)).toBe(numeral);
  });
});

describe('chordToNumeral: the rest of the symbol is kept as written', () => {
  const c = key('C');
  it.each([
    ['Cm(maj7)', 'Im(maj7)'],
    ['Dmin', 'IImin'],
    ['D-7b5', 'II-7b5'],
    ['G7+', 'V7+'],
    ['G7#5', 'V7#5'],
    ['F7[NP]', 'IV7[NP]'],
    ['Edim7', 'IIIdim7'],
    ['Cmadd9', 'Imadd9'],
    ['Esus4', 'IIIsus4'],
    ['A7alt', 'VI7alt'],
    ['Bø7', 'VIIø7'],
    ['Co7', 'Io7'],
  ])('%s is %s', (chord, numeral) => {
    expect(chordToNumeral(chord, c)).toBe(numeral);
  });

  it('numbers the bass of a slash chord whatever the quality', () => {
    expect(chordToNumeral('Bb/C', key('F'))).toBe('IV/V');
    expect(chordToNumeral('Fmaj7/A', key('C'))).toBe('IVmaj7/VI');
  });
});

describe('chordToNumeral: flat keys and sharp keys', () => {
  it('Eb major', () => {
    const eb = key('Eb');
    expect(chordToNumeral('Ab', eb)).toBe('IV');
    expect(chordToNumeral('Bb7', eb)).toBe('V7');
    expect(chordToNumeral('Db', eb)).toBe('bVII');
    expect(chordToNumeral('Cm7', eb)).toBe('VIm7');
    expect(chordToNumeral('E', eb)).toBe('#I');
    expect(chordToNumeral('Fb', eb)).toBe('bII');
  });

  it('F minor numbers along its own natural minor scale', () => {
    const fm = key('Fm');
    expect(chordToNumeral('Fm', fm)).toBe('Im');
    expect(chordToNumeral('Ab', fm)).toBe('III');
    expect(chordToNumeral('Db7', fm)).toBe('VI7');
    expect(chordToNumeral('Eb', fm)).toBe('VII');
    expect(chordToNumeral('C7b9', fm)).toBe('V7b9');
    expect(chordToNumeral('Gm7b5', fm)).toBe('IIm7b5');
    expect(chordToNumeral('Gb', fm)).toBe('bII');
    expect(chordToNumeral('D7', fm)).toBe('#VI7');
    expect(chordToNumeral('A7', fm)).toBe('#III7');
    expect(chordToNumeral('Edim7', fm)).toBe('#VIIdim7');
  });

  it('F# major', () => {
    const fs = key('F#');
    expect(chordToNumeral('C#7', fs)).toBe('V7');
    expect(chordToNumeral('E#dim', fs)).toBe('VIIdim');
    expect(chordToNumeral('D#m', fs)).toBe('VIm');
    expect(chordToNumeral('E', fs)).toBe('bVII');
    expect(chordToNumeral('B/D#', fs)).toBe('IV/VI');
  });

  it('a root two semitones off the scale takes a double accidental', () => {
    // G♭ major: C♭ is IV, so C♯ is two above it.
    expect(chordToNumeral('C#', key('Gb'))).toBe('##IV');
    // C♯ major: E♯ is III, so E♭ is two below it.
    expect(chordToNumeral('Eb', key('C#'))).toBe('bbIII');
  });

  it('a root spelled as written keeps its letter: A# and Bb in G differ', () => {
    const g = key('G');
    expect(chordToNumeral('A#dim', g)).toBe('#IIdim');
    expect(chordToNumeral('Bb', g)).toBe('bIII');
  });

  it('is the same in every key the chart is drawn in (the numbers are relative)', () => {
    // The same progression written in C minor and in A minor.
    const inCm = ['Cm', 'Ab7', 'Dm7b5', 'G7#5', 'Eb7'].map(ch => chordToNumeral(ch, key('Cm')));
    const inAm = ['Am', 'F7', 'Bm7b5', 'E7#5', 'C7'].map(ch => chordToNumeral(ch, key('Am')));
    expect(inCm).toEqual(inAm);
    expect(inCm).toEqual(['Im', 'VI7', 'IIm7b5', 'V7#5', 'III7']);
  });
});

describe('chordToNumeral: anything that is not a chord is left as written', () => {
  const c = key('C');
  it.each([
    'N.C.', 'NC', '%', '-', '', '/', '(long', '(robato)', 'hold/pedal)', 'x2', '3x',
    'Coda', 'Fine', 'Ending', 'Bass', 'Drums', 'Dal', 'Gtr',
  ])('%j', (token) => {
    expect(chordToNumeral(token, c)).toBe(token);
  });

  it('a slash that is part of the quality is not a bass', () => {
    expect(chordToNumeral('C6/9', c)).toBe('I6/9');
  });
});

describe('numeralForNote', () => {
  it('numbers a bare note', () => {
    expect(numeralForNote('Bb', key('Am'))).toBe('bII');
    expect(numeralForNote('B', key('Am'))).toBe('II');
    expect(numeralForNote('F#', key('G'))).toBe('VII');
  });

  it('is null for something that is not a note', () => {
    expect(numeralForNote('H', key('C'))).toBeNull();
    expect(numeralForNote('Cbb', key('C'))).toBeNull();
    expect(numeralForNote('', key('C'))).toBeNull();
  });
});

describe('numeralChordDisplay: drawn as chords are drawn today', () => {
  it('a numeral accidental is the Unicode sign, as on a root', () => {
    expect(numeralChordDisplay('Bb7', key('Am'))).toEqual({ root: '♭II', quality: '7', bass: undefined });
    expect(numeralChordDisplay('C#dim', key('G'))).toEqual({ root: '♯IV', quality: 'dim', bass: undefined });
  });

  it('a quality keeps the accidentals prettyChord gives it', () => {
    expect(numeralChordDisplay('E7#9', key('Am'))).toEqual({ root: 'V', quality: '7♯9', bass: undefined });
    expect(numeralChordDisplay('Bm7b5', key('Am'))).toEqual({ root: 'II', quality: 'm7♭5', bass: undefined });
  });

  it('a slash bass is numbered', () => {
    expect(numeralChordDisplay('D/F#', key('G'))).toEqual({ root: 'V', quality: '', bass: 'VII' });
    expect(numeralChordDisplay('F/Eb', key('C'))).toEqual({ root: 'IV', quality: '', bass: '♭III' });
  });

  it('a chord already written with Unicode accidentals reads the same', () => {
    expect(numeralChordDisplay('B♭7', key('Am'))).toEqual({ root: '♭II', quality: '7', bass: undefined });
  });

  it('a token that is not a chord comes back as prettyChord draws it', () => {
    expect(numeralChordDisplay('N.C.', key('C'))).toEqual({ root: 'N.C.', quality: '' });
    expect(numeralChordDisplay('Coda', key('C'))).toEqual({ root: 'C', quality: 'oda', bass: undefined });
    expect(numeralChordDisplay('%', key('C'))).toEqual({ root: '%', quality: '' });
  });
});

describe('splitNumeralRoot', () => {
  it('splits a leading accidental off a numeral, for the smaller accidental glyph', () => {
    expect(splitNumeralRoot('♭VII')).toEqual(['♭', 'VII']);
    expect(splitNumeralRoot('♯♯IV')).toEqual(['♯♯', 'IV']);
    expect(splitNumeralRoot('IV')).toEqual(['', 'IV']);
  });

  it('is null for a letter root or anything else', () => {
    expect(splitNumeralRoot('B♭')).toBeNull();
    expect(splitNumeralRoot('C')).toBeNull();
    expect(splitNumeralRoot('N.C.')).toBeNull();
    expect(splitNumeralRoot('')).toBeNull();
  });
});

describe('lower-case numerals for minor chords (2026-12-24)', () => {
  const C = parseNumeralKey('C')!;
  const Am = parseNumeralKey('Am')!;
  const low = { lowercaseMinor: true };

  it.each([
    ['', false], ['7', false], ['maj7', false], ['Maj7', false], ['M7', false], ['ma7', false], ['ma', false],
    ['sus4', false], ['aug', false], ['+', false], ['add9', false], ['alt', false], ['6', false],
    ['m', true], ['m7', true], ['mi7', true], ['min7', true], ['-7', true], ['mMaj7', true], ['m7♭5', true], ['madd9', true],
    ['dim', true], ['dim7', true], ['o', true], ['o7', true], ['°7', true], ['ø7', true],
  ])('isLowercaseQuality(%j) is %s', (q, want) => expect(isLowercaseQuality(q)).toBe(want));

  it('lower-cases the root of a minor chord and keeps the suffix', () => {
    expect(numeralChordDisplay('Dm7', C, low)).toEqual({ root: 'ii', quality: 'm7', bass: undefined });
    expect(numeralChordDisplay('Bdim', C, low).root).toBe('vii');
    expect(numeralChordDisplay('Bm7b5', C, low)).toEqual({ root: 'vii', quality: 'm7♭5', bass: undefined });
    expect(numeralChordDisplay('Bbm', C, low).root).toBe('♭vii');
    expect(numeralChordDisplay('Am7', Am, low).root).toBe('i');
  });
  it('keeps other chords upper case', () => {
    expect(numeralChordDisplay('G7', C, low).root).toBe('V');
    expect(numeralChordDisplay('Cmaj7', C, low).root).toBe('I');
    expect(numeralChordDisplay('C7', Am, low).root).toBe('III');
  });
  it('keeps a slash bass upper case', () => {
    expect(numeralChordDisplay('Dm7/G', C, low)).toEqual({ root: 'ii', quality: 'm7', bass: 'V' });
  });
  it('is unchanged without the option', () => {
    expect(numeralChordDisplay('Dm7', C).root).toBe('II');
    expect(numeralChordDisplay('Dm7', C, { lowercaseMinor: false }).root).toBe('II');
  });
  it('never lower-cases a word that is not a chord', () => {
    for (const w of ['Coda', 'Fine', 'N.C.', '%', '/']) expect(numeralChordDisplay(w, C, low)).toEqual(numeralChordDisplay(w, C));
  });
  it('chordToNumeral follows the option', () => {
    expect(chordToNumeral('Dm7', C, low)).toBe('iim7');
    expect(chordToNumeral('Bbm', C, low)).toBe('bviim');
    expect(chordToNumeral('Dm7/G', C, low)).toBe('iim7/V');
    expect(chordToNumeral('Dm7', C)).toBe('IIm7');
  });
  it('splitNumeralRoot accepts a lower-case numeral', () => {
    expect(splitNumeralRoot('♭vii')).toEqual(['♭', 'vii']);
    expect(splitNumeralRoot('ii')).toEqual(['', 'ii']);
    expect(splitNumeralRoot('iv')).toEqual(['', 'iv']);
    expect(splitNumeralRoot('Ii')).toBeNull();
    expect(splitNumeralRoot('♭VII')).toEqual(['♭', 'VII']);
  });
});
