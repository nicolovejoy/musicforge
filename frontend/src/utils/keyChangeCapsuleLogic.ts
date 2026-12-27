import { formatKey, type Instrument } from '@/types/catalog';
import { keyChipParts } from './keyChipLogic';

/**
 * #389: the one-second capsule shown over the chart after a key is picked.
 * The picker applies-and-dismisses on tap, so this is the only on-screen
 * acknowledgement of WHICH key a fat finger landed on. Written key first
 * (what the player reads — same as the toolbar key chip), concert key in
 * parentheses; the parenthetical is dropped when the two are the same.
 * Ported from the retired iOS app's KeyChangeCapsuleLogic.swift.
 */
export const KEY_CHANGE_CAPSULE_MS = 1000;

export function keyChangeCapsuleLabel(
  concertKey: string,
  instrument: Pick<Instrument, 'transposition'>,
): string {
  const written = keyChipParts(concertKey, instrument).label;
  if (!written) return '';
  const concert = formatKey(concertKey);
  return written === concert
    ? `Changing key to ${written}`
    : `Changing key to ${written} (concert ${concert})`;
}

export const CHART_OPEN_CAPSULE_MS = 2000;

/**
 * #452: the two-second capsule shown when a chart opens. Browse lists the
 * concert key; a horn player's chart opens in the written key, and nothing
 * on screen said why the two disagree. Concert first (what the list said),
 * then the written key with the instrument named; the second half is
 * dropped when the two are the same (C instruments). Same key spelling
 * rule as the toolbar chip and the #389 capsule above.
 * (The iOS half of #452 was never built; that app is retired.)
 */
export function chartOpenCapsuleLabel(
  concertKey: string,
  instrument: Pick<Instrument, 'transposition' | 'label'>,
): string {
  const written = keyChipParts(concertKey, instrument).label;
  if (!written) return '';
  const concert = formatKey(concertKey);
  return written === concert
    ? `Concert ${concert}`
    : `Concert ${concert} — ${written} for ${instrument.label.toLowerCase()}`;
}
