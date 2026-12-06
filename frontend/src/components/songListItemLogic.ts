import { formatKey, type SongSummary, type Instrument } from '@/types/catalog';
import { writtenKey } from '@/utils/writtenKey';
import { pdfKeyLabel } from '@/utils/pdfKeyLogic';

/** "E♭ Major" / "A Minor": a key as it is, with its mode in this list's wording. */
export function keyWithMode(key: string): string {
  const isMinor = key.endsWith('m');
  const base = formatKey(isMinor ? key.slice(0, -1) : key);
  return isMinor ? `${base} Minor` : `${base} Major`;
}

// Format key for display based on instrument transposition.
// #397: writtenKey carries the mode itself, so the split/re-append is only
// for the " Minor"/" Major" wording this list uses.
/** "E♭ Major" / "G Minor": the concert key in the reader's own pitch. */
export function displayKeyWithMode(concertKey: string, instrument: Instrument): string {
  const isMinor = concertKey.endsWith('m');
  const baseKey = isMinor ? concertKey.slice(0, -1) : concertKey;
  const displayBase = formatKey(writtenKey(baseKey, instrument.transposition));
  return isMinor ? `${displayBase} Minor` : `${displayBase} Major`;
}

/** An uploaded PDF's key text for its row: the key on the page (if any), for every reader, then the written-for
 *  label (if not concert), joined by " · "; null when there is neither. Only for uploaded PDF rows. */
export function pdfRowKeyLabel(song: SongSummary): string | null {
  return pdfKeyLabel(song, keyWithMode);
}
