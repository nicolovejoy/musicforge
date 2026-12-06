// Chord names and pitch for a MusicXML import: a harmony's kind and degrees
// as a BarStock quality, a root moved to concert pitch, a key signature's
// name. Pure.

/** A degree added or altered, or (`subtract`) taken out of the chord. */
interface Degree { value: number; alter: number; subtract?: boolean }

/** BarStock quality -> MusicXML kind and degrees. The same table as
 *  DISPLAY_TO_KIND in tools/core_form_chords.py; keep the two alike. An
 *  earlier row wins where two share a kind and degrees. */
const QUALITY_KINDS: [string, string, Degree[]][] = [
  ['', 'major', []],
  ['m', 'minor', []],
  ['7', 'dominant', []],
  ['maj7', 'major-seventh', []],
  ['m7', 'minor-seventh', []],
  ['6', 'major-sixth', []],
  ['m6', 'minor-sixth', []],
  ['dim', 'diminished', []],
  ['dim7', 'diminished-seventh', []],
  ['m7b5', 'half-diminished', []],
  ['aug', 'augmented', []],
  ['mM7', 'major-minor', []],
  ['9', 'dominant-ninth', []],
  ['maj9', 'major-ninth', []],
  ['m9', 'minor-ninth', []],
  ['11', 'dominant-11th', []],
  ['maj11', 'major-11th', []],
  ['m11', 'minor-11th', []],
  ['13', 'dominant-13th', []],
  ['maj13', 'major-13th', []],
  ['m13', 'minor-13th', []],
  ['sus4', 'suspended-fourth', []],
  ['sus2', 'suspended-second', []],
  ['maj13#11', 'major-13th', [{ value: 11, alter: 1 }]],
  ['maj9#11', 'major-ninth', [{ value: 11, alter: 1 }]],
  ['maj7#11', 'major-seventh', [{ value: 11, alter: 1 }]],
  ['maj7b5', 'major-seventh', [{ value: 5, alter: -1 }]],
  ['13#11', 'dominant-13th', [{ value: 11, alter: 1 }]],
  ['13b9', 'dominant-13th', [{ value: 9, alter: -1 }]],
  ['9#11', 'dominant-ninth', [{ value: 11, alter: 1 }]],
  ['7#9#5', 'dominant', [{ value: 9, alter: 1 }, { value: 5, alter: 1 }]],
  ['7#9b5', 'dominant', [{ value: 9, alter: 1 }, { value: 5, alter: -1 }]],
  ['7b9#5', 'dominant', [{ value: 9, alter: -1 }, { value: 5, alter: 1 }]],
  ['7b9b5', 'dominant', [{ value: 9, alter: -1 }, { value: 5, alter: -1 }]],
  ['7#9', 'dominant', [{ value: 9, alter: 1 }]],
  ['7b9', 'dominant', [{ value: 9, alter: -1 }]],
  ['7b13', 'dominant', [{ value: 13, alter: -1 }]],
  ['7#5', 'dominant', [{ value: 5, alter: 1 }]],
  ['7b5', 'dominant', [{ value: 5, alter: -1 }]],
  ['7#11', 'dominant', [{ value: 11, alter: 1 }]],
  ['9#5', 'dominant-ninth', [{ value: 5, alter: 1 }]],
  ['9b5', 'dominant-ninth', [{ value: 5, alter: -1 }]],
  ['add9', 'major', [{ value: 9, alter: 0 }]],
  ['9sus4', 'suspended-fourth', [{ value: 7, alter: -1 }, { value: 9, alter: 0 }]],
  ['m7#5', 'minor-seventh', [{ value: 5, alter: 1 }]],
  ['7sus4', 'suspended-fourth', [{ value: 7, alter: -1 }]],
  ['7sus2', 'suspended-second', [{ value: 7, alter: -1 }]],
  ['13sus4', 'suspended-fourth', [{ value: 7, alter: -1 }, { value: 9, alter: 0 }, { value: 13, alter: 0 }]],
  ['m6/9', 'minor-sixth', [{ value: 9, alter: 0 }]],
  ['6/9', 'major-sixth', [{ value: 9, alter: 0 }]],
  ['m#5', 'minor', [{ value: 5, alter: 1 }]],
  ['5', 'power', []],
  ['maj7#5', 'major-seventh', [{ value: 5, alter: 1 }]],
  ['mM9', 'major-minor', [{ value: 9, alter: 0 }]],
  ['m11b5', 'half-diminished', [{ value: 11, alter: 0 }]],
  ['13b9b5', 'dominant-13th', [{ value: 9, alter: -1 }, { value: 5, alter: -1 }]],
  // What notation programs write that the table above spells another way.
  ['7#5', 'augmented', [{ value: 7, alter: 0 }]],
  ['7#5', 'augmented', [{ value: 7, alter: -1 }]],
  ['7#5', 'augmented-seventh', []],
  ['m7b5', 'minor-seventh', [{ value: 5, alter: -1 }]],
  ['7sus4', 'suspended-fourth', [{ value: 7, alter: 0 }]],
  ['9sus4', 'suspended-fourth', [{ value: 7, alter: 0 }, { value: 9, alter: 0 }]],
  // A name BarStock reads that the catalog table does not write.
  ['add2', 'major', [{ value: 2, alter: 0 }]],
];

/** Kind plus its degrees, order and add-or-alter left out: writers disagree on both.
 *  A removed degree keeps its own mark, so it never matches an added one. */
function kindKey(kind: string, degrees: Degree[]): string {
  const parts = degrees.map((d) => (d.subtract ? `${d.value}:no` : `${d.value}:${d.alter}`)).sort();
  return [kind, ...parts].join('|');
}

const BY_KIND = new Map<string, string>();
for (const [quality, kind, degrees] of QUALITY_KINDS) {
  const key = kindKey(kind, degrees);
  if (!BY_KIND.has(key)) BY_KIND.set(key, quality);
}

/** A harmony's BarStock quality ("m7", "7#5"). `exact` is false when its degrees had
 *  no name here and the kind alone was written (an unknown kind is written as major). */
export function chordQuality(kind: string, degrees: Degree[]): { quality: string; exact: boolean } {
  const named = BY_KIND.get(kindKey(kind, degrees));
  if (named !== undefined) return { quality: named, exact: true };
  return { quality: BY_KIND.get(kind) ?? '', exact: false };
}

/** Quality spellings a chord written as text may use, as the BarStock name. */
const QUALITY_SPELLINGS = new Map<string, string>(Object.entries({
  maj: '', M: '', '-': 'm', min: 'm', mi: 'm',
  '-7': 'm7', min7: 'm7', mi7: 'm7', '-6': 'm6', '-9': 'm9', '-11': 'm11',
  M7: 'maj7', Maj7: 'maj7', ma7: 'maj7', 'Δ': 'maj7', 'Δ7': 'maj7', '△': 'maj7', '△7': 'maj7', '^7': 'maj7',
  'ø': 'm7b5', 'ø7': 'm7b5', '-7b5': 'm7b5', min7b5: 'm7b5',
  o: 'dim', '°': 'dim', o7: 'dim7', '°7': 'dim7', '+': 'aug', '+5': 'aug',
  'm(maj7)': 'mM7', mMaj7: 'mM7', '-Δ7': 'mM7', 'mΔ7': 'mM7', '-△7': 'mM7', 'm△7': 'mM7', 'm^7': 'mM7',
  sus: 'sus4', '7sus': '7sus4',
}));

const KIND_OF_QUALITY = new Map<string, string>();
for (const [quality, kind] of QUALITY_KINDS) if (!KIND_OF_QUALITY.has(quality)) KIND_OF_QUALITY.set(quality, kind);

const ALTER_SIGNS: Record<string, number> = { '': 0, '#': 1, '♯': 1, b: -1, '♭': -1 };

/** A chord written as text ("Bb-7", "G7(b9)", "C/E") read as a root, a BarStock quality and a
 *  bass; null when it is not a chord name BarStock has. */
export function chordFromText(value: string): {
  step: string;
  alter: number;
  quality: string;
  kind: string;
  bass: { step: string; alter: number } | null;
} | null {
  const m = /^([A-G])([#♯b♭]?)(.*?)(?:\/([A-G])([#♯b♭]?))?$/.exec(value.trim());
  if (!m) return null;
  // "7(b9)" and "7(b9,#5)" are 7b9 and 7b9#5; a flat or sharp sign in the quality is ASCII.
  const written = m[3].replace(/♭/g, 'b').replace(/♯/g, '#');
  const bare = written.replace(/[(),\s]/g, '');
  const quality = KIND_OF_QUALITY.has(written)
    ? written
    : KIND_OF_QUALITY.has(bare)
      ? bare
      : QUALITY_SPELLINGS.get(written) ?? QUALITY_SPELLINGS.get(bare);
  if (quality === undefined) return null;
  return {
    step: m[1],
    alter: ALTER_SIGNS[m[2]],
    quality,
    kind: KIND_OF_QUALITY.get(quality)!,
    bass: m[4] ? { step: m[4], alter: ALTER_SIGNS[m[5]] } : null,
  };
}

const STEPS = 'CDEFGAB';
const STEP_SEMITONES = [0, 2, 4, 5, 7, 9, 11];
const mod = (a: number, n: number) => ((a % n) + n) % n;

function spell(step: number, alter: number): string {
  return STEPS[step] + (alter > 0 ? '#'.repeat(alter) : 'b'.repeat(-alter));
}

/** A pitch name ("Bb", "F#") from a letter and its alteration. */
export function pitchName(step: string, alter: number): string {
  return spell(STEPS.indexOf(step.toUpperCase()), alter);
}

/** A written pitch moved by a part's transposition, as a display name. It keeps the
 *  letter the diatonic step count gives; one that comes out a double flat or
 *  sharp (or with no `diatonic`, any pitch) takes the nearest plain spelling,
 *  flats when `preferFlats`. */
export function transposePitch(
  step: string,
  alter: number,
  chromatic: number,
  diatonic: number | null,
  preferFlats = true,
): string {
  const from = STEPS.indexOf(step.toUpperCase());
  if (from < 0) return step;
  const semitone = mod(STEP_SEMITONES[from] + alter + chromatic, 12);
  const steps = diatonic ?? Math.sign(chromatic) * Math.round((Math.abs(chromatic) * 7) / 12);
  const to = mod(from + steps, 7);
  let shift = mod(semitone - STEP_SEMITONES[to], 12);
  if (shift > 6) shift -= 12;
  if (Math.abs(shift) <= 1) return spell(to, shift);
  // Respell: a natural if there is one, else the flat or the sharp.
  const natural = STEP_SEMITONES.indexOf(semitone);
  if (natural >= 0) return spell(natural, 0);
  return preferFlats
    ? spell(STEP_SEMITONES.indexOf(mod(semitone + 1, 12)), -1)
    : spell(STEP_SEMITONES.indexOf(mod(semitone - 1, 12)), 1);
}

/**
 * The bass note of a chord in an inversion: its third (1), its fifth (2), or its seventh
 * (3; a sixth chord's sixth), read from the BarStock quality the chord is written with and
 * spelled by the interval, so it may carry a doubled accidental (the seventh of Cdim7 is
 * B double flat). Null when the chord has no such note, when the quality is a suspended
 * or a power chord (which note an inversion of one counts is not agreed), or when the
 * inversion is no whole number from 1 to 3.
 */
export function inversionBass(
  step: string,
  alter: number,
  quality: string,
  inversion: number,
): { step: string; alter: number } | null {
  const from = STEPS.indexOf(step.toUpperCase());
  if (from < 0 || !Number.isInteger(inversion) || inversion < 1 || inversion > 3) return null;
  if (quality.includes('sus') || quality === '5') return null;
  // Each note as letters and semitones above the root.
  const third = /^(m(?!aj)|dim)/.test(quality) ? 3 : 4;
  const fifth = /^dim|b5/.test(quality) ? 6 : /^aug|#5/.test(quality) ? 8 : 7;
  const fourth: [number, number] | null = quality.startsWith('dim7')
    ? [6, 9]
    : /^(maj|mM)(7|9|11|13)/.test(quality)
      ? [6, 11]
      : /^m?6/.test(quality)
        ? [5, 9]
        : /^m?(7|9|11|13)/.test(quality)
          ? [6, 10]
          : null;
  const tone = ([[2, third], [4, fifth], fourth] as ([number, number] | null)[])[inversion - 1];
  if (!tone) return null;
  const to = mod(from + tone[0], 7);
  let shift = mod(STEP_SEMITONES[from] + alter + tone[1] - STEP_SEMITONES[to], 12);
  if (shift > 6) shift -= 12;
  return { step: STEPS[to], alter: shift };
}

const MAJOR_BY_FIFTHS =['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
const MINOR_BY_FIFTHS = ['Abm', 'Ebm', 'Bbm', 'Fm', 'Cm', 'Gm', 'Dm', 'Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'D#m', 'A#m'];

/** A key signature's name: 2 sharps is "D", or "Bm" in minor. */
export function keyName(fifths: number, mode: 'major' | 'minor'): string {
  const i = Math.min(14, Math.max(0, fifths + 7));
  return (mode === 'minor' ? MINOR_BY_FIFTHS : MAJOR_BY_FIFTHS)[i];
}

/** A written key signature moved to concert: each semitone up is seven fifths,
 *  folded to the signature with the fewest accidentals (six flats over six sharps). */
export function concertFifths(fifths: number, chromatic: number): number {
  // Into -6..5 by arithmetic: a loop by twelves would spin on a huge value.
  return mod(mod(fifths, 12) + mod(chromatic * 7, 12) + 6, 12) - 6;
}
