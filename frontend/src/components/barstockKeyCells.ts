/**
 * Key-grid cells for a BarStock chart, in chart form with the song's mode
 * carried on every value (#275): a minor song's buttons read (and emit)
 * 'Am', 'Ebm'. Shared by the BarStock key picker and the Chart Options modal.
 */
import { lilyToChartKey } from './chartRendering';
import { sameKey, withModeOf } from '@/utils/keyMode';
import type { PianoKeyCell } from './PianoKeyGrid';

const WHITE_PITCHES = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const BLACK_PITCHES: (string | null)[] = ['Db', 'Eb', null, 'F#', 'Ab', 'Bb', null];

export function barstockKeyCells(viewKey: string, defaultKey: string): {
  whiteKeys: PianoKeyCell[];
  blackKeys: (PianoKeyCell | null)[];
  /** The published key in chart form, for the caption. */
  publishedKey: string;
} {
  const publishedKey = lilyToChartKey(defaultKey);
  // Comparisons go through sameKey so a stored 'am' still highlights 'Am'.
  const cellFor = (pitch: string): PianoKeyCell => {
    const k = withModeOf(pitch, defaultKey);
    return {
      value: k,
      label: k,
      isSelected: sameKey(viewKey, k),
      isStandard: sameKey(publishedKey, k),
    };
  };
  return {
    whiteKeys: WHITE_PITCHES.map(cellFor),
    blackKeys: BLACK_PITCHES.map((pitch) => (pitch ? cellFor(pitch) : null)),
    publishedKey,
  };
}
