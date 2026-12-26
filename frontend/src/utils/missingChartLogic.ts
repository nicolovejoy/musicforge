// What a reader is told about a chart nobody on this device holds: a setlist
// row (`routeRow`'s 'missing') and the Groove Sync follower's "not held"
// panel. Anyone else is told who publishes it. The publisher themselves, who
// removed it from their library, is told it is gone and what they can do,
// never to get it from their own name.

import copy from '@/content/missingChart.json';

/**
 * Whether the chart's publisher is the one reading. `readerPublisher` is the
 * account's claimed publisher name (`useReaderPublisher`): null with none
 * claimed, before its read lands or after it failed, and then nothing is "own".
 */
export function isOwnMissingChart(publisher: string, readerPublisher: string | null): boolean {
  return readerPublisher !== null && publisher === readerPublisher;
}

const getFrom = (publisher: string): string => copy.getFrom.replace('{publisher}', publisher);

/** The setlist row's line. `own` lets the row lay out the longer sentence; `canRemoveLine`: the reader may edit this setlist's lines. */
export function missingRowLine(
  publisher: string,
  reader: { readerPublisher: string | null; canRemoveLine: boolean },
): { text: string; own: boolean } {
  if (!isOwnMissingChart(publisher, reader.readerPublisher)) return { text: getFrom(publisher), own: false };
  return { text: reader.canRemoveLine ? copy.ownGone.canRemoveLine : copy.ownGone.readOnly, own: true };
}

/** The follower panel's second line, under "You don't have this chart". A follower has no line to remove. */
export function followerMissingLine(publisher: string, readerPublisher: string | null): string {
  return isOwnMissingChart(publisher, readerPublisher) ? copy.ownGone.follower : getFrom(publisher);
}
