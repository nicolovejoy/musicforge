import { formatKey, type SongSummary, type Instrument } from '@/types/catalog';
import { writtenKey } from '@/utils/writtenKey';
import copy from '@/content/pdfDetails.json';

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

/** An uploaded PDF's key text for its row: the key (if any) then the written-for label (if not concert),
 *  joined by " · "; null when there is neither. Only for uploaded PDF rows. */
export function pdfRowKeyLabel(song: SongSummary, instrument: Instrument): string | null {
  const parts: string[] = [];
  if (song.default_key) parts.push(displayKeyWithMode(song.default_key, instrument));
  const writtenFor = song.written_for;
  if (writtenFor && writtenFor !== 'C') parts.push(copy.rowLabel[writtenFor]);
  return parts.length > 0 ? parts.join(' · ') : null;
}
