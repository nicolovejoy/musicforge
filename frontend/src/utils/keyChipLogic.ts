import { formatKey, type AvailableOptions, type Instrument } from '@/types/catalog';
import { writtenKey } from './writtenKey';

/**
 * What the chart toolbar's key chip shows: the key the player is actually
 * reading (written pitch for a transposing instrument), split into parts so
 * the accidental can be drawn as an SVG glyph rather than a text ♭/♯ — the
 * app's typeface has neither, and a fallback-font accidental sits visibly
 * off-weight next to the letter.
 */
export interface KeyChipParts {
  /** Letter name, 'A'..'G'; empty when the key is unknown. */
  letter: string;
  accidental: 'flat' | 'sharp' | null;
  minor: boolean;
  /** The same key as one string, e.g. 'E♭', 'F♯m' — for aria/tooltip text. */
  label: string;
}

export function keyChipParts(
  concertKey: string,
  instrument: Pick<Instrument, 'transposition'>,
): KeyChipParts {
  // #397: writtenKey preserves the mode and applies the spelling preference,
  // so the chip no longer splits the 'm' off itself. It also normalizes, so a
  // chart-form key from a barstock viewer arrives here spelled correctly.
  const written = writtenKey(concertKey, instrument.transposition);
  return splitKeyLabel(written ? formatKey(written) : '');
}

/**
 * A display key ('E♭', 'F♯m', 'C') split into the chip's parts. The BarStock
 * viewer's chip (#737) comes here straight from `formatKey(displayKey)`: the
 * key its chords are drawn in — the concert `viewKey`, or the written key
 * from `writtenChartKey` for a transposing instrument with the Chart Viewing
 * Options setting on (#197) — spelled as the chart spells it, so it skips
 * `writtenKey`'s respelling here (D♯ stays D♯); chip and chords read one string.
 */
export function splitKeyLabel(label: string): KeyChipParts {
  if (!label) return { letter: '', accidental: null, minor: false, label: '' };
  const minor = label.length > 1 && label.endsWith('m');
  const accidental = label.includes('♭') ? 'flat' : label.includes('♯') ? 'sharp' : null;
  return { letter: label.charAt(0), accidental, minor, label };
}

/**
 * The key chip's tooltip names the modal it opens ("Chart Options", the
 * one reserved name, docs/decisions.md 2026-09-29) and the first things in
 * it, so the chip and the modal never carry two names (Nico, 2026-10-17;
 * replaces #366's "Change Key"). When the catalog offers a chord-set
 * toggle or an alternate-chords or language choice, the tooltip names the
 * chords version instead of voicings. `hasLyrics` is deliberately not a trigger:
 * it only gates the hide-lyrics toggle and defaults to true, so it would
 * make nearly every song claim a chords version it does not have.
 */
export function keyChipTooltip(
  availableOptions: Partial<AvailableOptions> | null | undefined,
): string {
  const toggles = availableOptions?.toggles?.length ?? 0;
  const choices = availableOptions?.choices ? Object.keys(availableOptions.choices).length : 0;
  return toggles + choices > 0 ? 'Chart Options: key, octave, chords version' : 'Chart Options: key, octave, voicings';
}
