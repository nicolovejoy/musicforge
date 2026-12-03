// Pure label-shortening for RenditionChips pills. #585: two chips in a live
// setlist row ("New (Sher Music) Real Book Chords", "singer preset: Astrud
// Gilberto Key (Am)") were wide enough to dominate the row. The chip always
// keeps its full text (sr-only span + `title`); this only shortens what's
// painted in the pill.
//
// Rules (controller ruling 2026-09-24, revised in the final-review fix round):
// - Chord sets (`alternateChords`): an explicit short label for the chord
//   sets whose names do not shorten mechanically (CHORD_SET_SHORT_LABELS);
//   every other chord set drops a trailing " Chords". No syntax inference —
//   the old "first word in the parenthesis" rule turned "Old (illegal) Real
//   Book Chords" into "illegal" and gave two Sher Music sets the same chip.
// - Singer presets: "singer preset: Astrud Gilberto Key (Am)" becomes
//   "Astrud Gilberto (Am)" — drop the role prefix and the word "Key", keep the
//   key, so the cap never eats the key on a long singer name.
// - Any other choice drops a "<role>: " prefix and keeps the value.
// - Language, tempo, time signature and toggle chips keep their short forms.
// - Cap any label at 24 characters with an ellipsis.

/** The chip kinds RenditionChips can render. historyCardLabels.ts sets the
 *  kind explicitly on every tag it emits; nothing infers it from styling.
 *  Only `choice` chips get shortening rules beyond the length cap. */
export type ChipKind = 'language' | 'tempo' | 'timeSignature' | 'toggle' | 'choice';

const MAX_CHIP_LABEL_LENGTH = 24;

/** Short labels for chord sets whose full names do not shorten well by
 *  dropping " Chords". Keyed by the exact chord-set name (the registry
 *  description, as labelChoice passes it through). */
export const CHORD_SET_SHORT_LABELS: Readonly<Record<string, string>> = {
  'New (Sher Music) Real Book Chords': 'Sher',
  'New (Sher Music) Real Book Alternate Chords': 'Sher Alt',
  'Old (illegal) Real Book Chords': 'Old Real Book',
};

function capLabel(label: string): string {
  if (label.length <= MAX_CHIP_LABEL_LENGTH) return label;
  return `${label.slice(0, MAX_CHIP_LABEL_LENGTH - 1)}…`;
}

function stripRolePrefix(text: string): string {
  const prefixMatch = text.match(/^[^:()]+:\s*(.+)$/);
  return prefixMatch ? prefixMatch[1] : text;
}

/** Reduce a chip's full descriptive text to its short on-screen label.
 *  `option` is the chart-options option name for `choice` chips (e.g.
 *  'alternateChords', 'singerPreset'). Pure: no rendering, no DOM. Callers
 *  keep the original `text` as the chip's full, accessible text. */
export function shortChipLabel(kind: ChipKind, text: string, option?: string): string {
  if (kind !== 'choice') return capLabel(text);

  if (option === 'alternateChords') {
    const mapped = CHORD_SET_SHORT_LABELS[text];
    if (mapped) return capLabel(mapped);
    return capLabel(stripRolePrefix(text).replace(/\s+chords$/i, ''));
  }

  if (option === 'singerPreset') {
    // "Astrud Gilberto Key (Am)" -> "Astrud Gilberto (Am)".
    return capLabel(stripRolePrefix(text).replace(/\s+Key(?=\s*\()/, ''));
  }

  return capLabel(stripRolePrefix(text));
}
