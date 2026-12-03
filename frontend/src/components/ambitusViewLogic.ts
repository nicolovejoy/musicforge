/**
 * Geometry for the ambitus staff (`AmbitusView`): note placement, ledger
 * lines and the viewBox that holds them. Pure, in design units; the
 * component only draws what this file lays out.
 */

type Accidental = 'natural' | 'sharp' | 'flat';

// Maps pitch class (0-11) to staff position and accidental for sharp keys
const pitchClassToSharp: Array<{ diatonic: number; accidental: Accidental }> = [
  { diatonic: 0, accidental: 'natural' },  // C
  { diatonic: 0, accidental: 'sharp' },    // C#
  { diatonic: 1, accidental: 'natural' },  // D
  { diatonic: 1, accidental: 'sharp' },    // D#
  { diatonic: 2, accidental: 'natural' },  // E
  { diatonic: 3, accidental: 'natural' },  // F
  { diatonic: 3, accidental: 'sharp' },    // F#
  { diatonic: 4, accidental: 'natural' },  // G
  { diatonic: 4, accidental: 'sharp' },    // G#
  { diatonic: 5, accidental: 'natural' },  // A
  { diatonic: 5, accidental: 'sharp' },    // A#
  { diatonic: 6, accidental: 'natural' },  // B
];

// Maps pitch class for flat keys
const pitchClassToFlat: Array<{ diatonic: number; accidental: Accidental }> = [
  { diatonic: 0, accidental: 'natural' },  // C
  { diatonic: 1, accidental: 'flat' },     // Db
  { diatonic: 1, accidental: 'natural' },  // D
  { diatonic: 2, accidental: 'flat' },     // Eb
  { diatonic: 2, accidental: 'natural' },  // E
  { diatonic: 3, accidental: 'natural' },  // F
  { diatonic: 4, accidental: 'flat' },     // Gb
  { diatonic: 4, accidental: 'natural' },  // G
  { diatonic: 5, accidental: 'flat' },     // Ab
  { diatonic: 5, accidental: 'natural' },  // A
  { diatonic: 6, accidental: 'flat' },     // Bb
  { diatonic: 6, accidental: 'natural' },  // B
];

function midiToStaffNote(midi: number, useFlats: boolean) {
  const octave = Math.floor(midi / 12) - 1;
  const pitchClass = midi % 12;

  const mapping = useFlats ? pitchClassToFlat : pitchClassToSharp;
  const { diatonic, accidental } = mapping[pitchClass];

  // Diatonic position: 0 = C0, 7 = C1, etc.
  const diatonicPosition = octave * 7 + diatonic;

  return { diatonicPosition, accidental };
}

// Bottom line of treble clef staff is E4 (MIDI 64, diatonic 30)
const BOTTOM_LINE_DIATONIC = 30;

// Design units. The staff is drawn in a 52x40 box; the viewBox grows past
// it only when a note does (#763, `ambitusViewBox`).
const width = 52;
const height = 40;
const lineSpacing = 5;
const staffHeight = lineSpacing * 4;
const staffTop = (height - staffHeight) / 2;
const bottomLineY = staffTop + staffHeight;
const noteRadius = lineSpacing * 0.45;
const accidentalFontSize = lineSpacing * 2;
const viewBoxPadding = 1;

export const STAFF = {
  width,
  height,
  lineSpacing,
  staffTop,
  noteRadius,
  accidentalFontSize,
} as const;

/** Ledger line y positions for a note `stepsFromBottom` diatonic steps from the bottom line. */
function ledgerLineYs(stepsFromBottom: number): number[] {
  const lines: number[] = [];

  // Below staff
  if (stepsFromBottom < 0) {
    let step = -2;
    while (step >= stepsFromBottom) {
      lines.push(bottomLineY - (step * lineSpacing / 2));
      step -= 2;
    }
  }

  // Above staff
  if (stepsFromBottom > 8) {
    let step = 10;
    while (step <= stepsFromBottom) {
      lines.push(bottomLineY - (step * lineSpacing / 2));
      step += 2;
    }
  }

  return lines;
}

export function noteLayout(midi: number, useFlats: boolean) {
  const { diatonicPosition, accidental } = midiToStaffNote(midi, useFlats);
  const stepsFromBottom = diatonicPosition - BOTTOM_LINE_DIATONIC;
  const y = bottomLineY - (stepsFromBottom * lineSpacing / 2);
  return { y, stepsFromBottom, accidental, ledgerYs: ledgerLineYs(stepsFromBottom) };
}

/**
 * #763: the smallest vertical viewBox that holds the five staff lines and,
 * for both notes, the head, its ledger lines and its accidental glyph, with
 * `viewBoxPadding` around whatever pokes past the 52x40 box. When everything
 * already sits inside [0, 40] this is exactly { minY: 0, height: 40 }, so an
 * ordinary cell renders as it always has. The SVG's height stays 40px and
 * `meet` scales a taller box down inside it: a wide range in a high key
 * draws slightly smaller instead of clipping its top note.
 */
export function ambitusViewBox(
  lowMidi: number,
  highMidi: number,
  useFlats: boolean,
): { minY: number; height: number } {
  let top = 0;
  let bottom = height;
  for (const note of [noteLayout(lowMidi, useFlats), noteLayout(highMidi, useFlats)]) {
    const ys = [note.y - noteRadius, note.y + noteRadius, ...note.ledgerYs];
    if (note.accidental !== 'natural') {
      ys.push(note.y - accidentalFontSize / 2, note.y + accidentalFontSize / 2);
    }
    top = Math.min(top, Math.min(...ys) - viewBoxPadding);
    bottom = Math.max(bottom, Math.max(...ys) + viewBoxPadding);
  }
  return { minY: top, height: bottom - top };
}
