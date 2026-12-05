import { describe, expect, it } from 'vitest';
import { chordFromText, chordQuality, concertFifths, keyName, pitchName, transposePitch } from './musicXmlChords';

describe('chordQuality', () => {
  it('names the plain kinds', () => {
    expect(chordQuality('major', [])).toEqual({ quality: '', exact: true });
    expect(chordQuality('minor-seventh', [])).toEqual({ quality: 'm7', exact: true });
    expect(chordQuality('dominant-ninth', [])).toEqual({ quality: '9', exact: true });
    expect(chordQuality('major-sixth', [])).toEqual({ quality: '6', exact: true });
    expect(chordQuality('half-diminished', [])).toEqual({ quality: 'm7b5', exact: true });
  });

  it('names a kind with degrees, in any order', () => {
    expect(chordQuality('dominant', [{ value: 5, alter: -1 }]).quality).toBe('7b5');
    expect(chordQuality('dominant', [{ value: 5, alter: 1 }, { value: 9, alter: 1 }]).quality).toBe('7#9#5');
    expect(chordQuality('suspended-fourth', [{ value: 7, alter: -1 }]).quality).toBe('7sus4');
  });

  it('names what Sibelius writes its own way', () => {
    expect(chordQuality('augmented', [{ value: 7, alter: 0 }])).toEqual({ quality: '7#5', exact: true });
    expect(chordQuality('minor-seventh', [{ value: 5, alter: -1 }])).toEqual({ quality: 'm7b5', exact: true });
  });

  it('names a ninth sus4 written with a plain seventh, and an added second', () => {
    expect(chordQuality('suspended-fourth', [{ value: 7, alter: 0 }, { value: 9, alter: 0 }])).toEqual({ quality: '9sus4', exact: true });
    expect(chordQuality('major', [{ value: 2, alter: 0 }])).toEqual({ quality: 'add2', exact: true });
  });

  it('does not take a removed degree for an added one', () => {
    expect(chordQuality('major', [{ value: 9, alter: 0, subtract: true }])).toEqual({ quality: '', exact: false });
    expect(chordQuality('major', [{ value: 5, alter: 0, subtract: true }])).toEqual({ quality: '', exact: false });
  });

  it('writes a minor chord with an added ninth as minor, there being no BarStock name for it', () => {
    expect(chordQuality('minor', [{ value: 9, alter: 0 }])).toEqual({ quality: 'm', exact: false });
  });

  it('falls back to the kind alone when the degrees have no name', () => {
    expect(chordQuality('minor', [{ value: 11, alter: 1 }])).toEqual({ quality: 'm', exact: false });
  });

  it('writes an unknown kind as major', () => {
    expect(chordQuality('Tristan', [])).toEqual({ quality: '', exact: false });
  });
});

describe('chordFromText', () => {
  it('reads a chord name, with the common other spellings of a quality', () => {
    expect(chordFromText('Dm7')).toEqual({ step: 'D', alter: 0, quality: 'm7', kind: 'minor-seventh', bass: null });
    expect(chordFromText('Bb-7')).toMatchObject({ step: 'B', alter: -1, quality: 'm7' });
    expect(chordFromText('F#ø')).toMatchObject({ step: 'F', alter: 1, quality: 'm7b5' });
    expect(chordFromText('CΔ7')).toMatchObject({ quality: 'maj7' });
    expect(chordFromText('C△')).toMatchObject({ quality: 'maj7' });
    expect(chordFromText('C△7')).toMatchObject({ quality: 'maj7' });
    expect(chordFromText('Cm△7')).toMatchObject({ quality: 'mM7' });
    expect(chordFromText('C-△7')).toMatchObject({ quality: 'mM7' });
    expect(chordFromText('G7(b9)')).toMatchObject({ quality: '7b9' });
    expect(chordFromText('E♭maj7/G')).toMatchObject({ step: 'E', alter: -1, quality: 'maj7', bass: { step: 'G', alter: 0 } });
  });

  it('reads nothing that is not a chord name BarStock has', () => {
    expect(chordFromText('C7alt?')).toBeNull();
    expect(chordFromText('Hm7')).toBeNull();
    expect(chordFromText('')).toBeNull();
  });
});

describe('transposePitch', () => {
  it('moves a Bb part to concert by its diatonic step', () => {
    expect(transposePitch('D', 0, -2, -1)).toBe('C');
    expect(transposePitch('F', 1, -2, -1)).toBe('E');
    expect(transposePitch('B', -1, -2, -1)).toBe('Ab');
    expect(transposePitch('C', 0, -2, -1)).toBe('Bb');
    expect(transposePitch('E', -1, -2, -1)).toBe('Db');
  });

  it('moves an Eb part to concert', () => {
    expect(transposePitch('A', 0, -9, -5)).toBe('C');
    expect(transposePitch('C', 0, -9, -5)).toBe('Eb');
  });

  it('finds the step count when the file gives none', () => {
    expect(transposePitch('D', 0, -2, null)).toBe('C');
    expect(transposePitch('A', 0, -9, null)).toBe('C');
  });

  it('respells a double flat or sharp', () => {
    // Written Fb in a Bb part would be Ebb: it is D.
    expect(transposePitch('F', -1, -2, -1)).toBe('D');
    // Written B# up a tone would be C##: it is D.
    expect(transposePitch('B', 1, 2, 1)).toBe('D');
  });

  it('respells a doubled accidental to a sharp when flats are not preferred', () => {
    // A spelling with one flat or sharp on the step's own letter is kept either way.
    expect(transposePitch('C', 0, 6, null, false)).toBe('Gb');
    expect(transposePitch('C', -1, -1, 0, false)).toBe('A#');
    expect(transposePitch('C', -1, -1, 0, true)).toBe('Bb');
  });
});

describe('keys', () => {
  it('names a key signature', () => {
    expect(keyName(2, 'major')).toBe('D');
    expect(keyName(-3, 'major')).toBe('Eb');
    expect(keyName(-3, 'minor')).toBe('Cm');
    expect(keyName(0, 'minor')).toBe('Am');
  });

  it('moves a written key to concert', () => {
    expect(concertFifths(2, -2)).toBe(0); // D for Bb clarinet is concert C
    expect(concertFifths(1, -2)).toBe(-1); // G is F
    expect(concertFifths(0, -2)).toBe(-2); // C is Bb
    expect(concertFifths(0, -9)).toBe(-3); // C for Eb alto is Eb
    expect(concertFifths(3, 0)).toBe(3);
    expect(concertFifths(6, 0)).toBe(-6);
    expect(concertFifths(-7, 0)).toBe(5);
  });

  it('folds a huge key signature at once, without counting down by twelves', () => {
    const out = concertFifths(Number.MAX_SAFE_INTEGER, 0);
    expect(out).toBeGreaterThanOrEqual(-6);
    expect(out).toBeLessThanOrEqual(5);
    expect(Number.isInteger(out)).toBe(true);
  });

  it('spells a pitch', () => {
    expect(pitchName('B', -1)).toBe('Bb');
    expect(pitchName('F', 1)).toBe('F#');
    expect(pitchName('G', 0)).toBe('G');
  });
});
