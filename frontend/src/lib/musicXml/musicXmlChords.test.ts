import { describe, expect, it } from 'vitest';
import { chordFromText, chordQuality, concertFifths, inversionBass, keyName, pitchName, transposePitch } from './musicXmlChords';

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

describe('inversionBass', () => {
  const bass = (root: string, quality: string, inversion: number) => {
    const alter = root.endsWith('#') ? 1 : root.length > 1 ? -1 : 0;
    const tone = inversionBass(root[0], alter, quality, inversion);
    return tone && pitchName(tone.step, tone.alter);
  };

  it('names the third of a triad in first inversion, spelled by the interval', () => {
    expect(bass('C', '', 1)).toBe('E');
    expect(bass('C', 'm', 1)).toBe('Eb');
    expect(bass('Bb', '', 1)).toBe('D');
    expect(bass('Db', '', 1)).toBe('F');
    expect(bass('D#', 'm', 1)).toBe('F#');
    expect(bass('F#', '', 1)).toBe('A#');
  });

  it('names the fifth in second inversion and the seventh in third', () => {
    expect(bass('C', '', 2)).toBe('G');
    expect(bass('F#', 'm7', 3)).toBe('E');
    expect(bass('C', 'maj7', 3)).toBe('B');
    expect(bass('A', 'mM7', 3)).toBe('G#');
  });

  it('reads a diminished and an augmented triad', () => {
    expect([1, 2].map((n) => bass('C', 'dim', n))).toEqual(['Eb', 'Gb']);
    expect([1, 2].map((n) => bass('C', 'aug', n))).toEqual(['E', 'G#']);
    expect([1, 2].map((n) => bass('B', 'dim', n))).toEqual(['D', 'F']);
  });

  it('reads a dominant seventh in each inversion', () => {
    expect([1, 2, 3].map((n) => bass('G', '7', n))).toEqual(['B', 'D', 'F']);
    expect([1, 2, 3].map((n) => bass('Bb', '7', n))).toEqual(['D', 'F', 'Ab']);
  });

  it('follows an altered fifth, and the seventh of a longer chord', () => {
    expect(bass('B', 'm7b5', 2)).toBe('F');
    expect(bass('C', '7#5', 2)).toBe('G#');
    expect(bass('C', '7b5', 2)).toBe('Gb');
    expect(bass('D', 'm9', 3)).toBe('C');
    expect(bass('F', 'maj9', 3)).toBe('E');
    expect(bass('C', '13b9', 3)).toBe('Bb');
  });

  it('takes the sixth of a sixth chord as its fourth note', () => {
    expect(bass('C', '6', 3)).toBe('A');
    expect(bass('C', 'm6', 3)).toBe('A');
    expect(bass('C', '6/9', 1)).toBe('E');
  });

  it('gives a doubled accidental as the interval has it, for the writer to respell', () => {
    expect(inversionBass('C', 0, 'dim7', 3)).toEqual({ step: 'B', alter: -2 });
    expect(inversionBass('C', 1, 'aug', 2)).toEqual({ step: 'G', alter: 2 });
  });

  it('names nothing where the chord has no such note', () => {
    expect(bass('C', '', 3)).toBeNull();
    expect(bass('C', 'm', 3)).toBeNull();
    expect(bass('C', 'add9', 3)).toBeNull();
    expect(bass('C', '7', 4)).toBeNull();
    expect(bass('C', '9', 4)).toBeNull();
  });

  it('names nothing for a suspended or a power chord, in any inversion', () => {
    for (const quality of ['sus4', 'sus2', '7sus4', '9sus4', '13sus4', '5']) {
      expect([1, 2, 3].map((n) => bass('C', quality, n))).toEqual([null, null, null]);
    }
  });

  it('names nothing for an inversion that is no whole number from 1', () => {
    expect(bass('C', '', 0)).toBeNull();
    expect(bass('C', '', -1)).toBeNull();
    expect(bass('C', '', 1.5)).toBeNull();
    expect(bass('C', '', Number.NaN)).toBeNull();
    expect(inversionBass('H', 0, '', 1)).toBeNull();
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
