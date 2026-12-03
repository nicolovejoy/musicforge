// #1012: which saved copy of a setlist's LilyPond chart to show when the device
// is offline and the chart is not saved under the current Layout and Hide
// lyrics preference. Pure; SetlistViewer's loadSong is the one caller.
//
// A saved chart's key (itemFetchSignature) is one string with the preference
// folded into its params slot, spelled one way per request (#1030). The
// preference has six values (three layouts, lyrics shown or hidden), so the
// other keys of the same item are computed by signing it under each of them:
// nothing is parsed out of a stored key, and a copy for another key, octave,
// instrument, chart version or item option can never match.

import { mergeRenderParams, type ChartLayout, type RenderParams } from '@/utils/chartLayout';
import { personalRenderParamsFrom } from '@/utils/personalRenderParams';
import { failureKindOf } from '@/utils/pdfRetryLogic';

const LAYOUTS: readonly ChartLayout[] = ['spacious', 'compact', 'extraCompact'];

/** Every Layout and Hide lyrics preference, as the personal params a render carries. */
export const PREFERENCE_VARIANTS: readonly RenderParams[] = LAYOUTS.flatMap((chartLayout) => [
  personalRenderParamsFrom({ chartLayout, hideLyrics: false }),
  personalRenderParamsFrom({ chartLayout, hideLyrics: true }),
]);

/**
 * One other key the same chart may be saved under. itemFetchSignature spells
 * one request one way (#1030), so a copy under another key was always
 * requested another way than the current preference asks for, and opens
 * marked as last saved. It may still look the same: a Core with no sections
 * draws Compact and Extra compact alike.
 */
export interface FallbackCandidate {
  signature: string;
}

/**
 * The keys the same item, key, octave and instrument would be saved under with
 * another Layout or Hide lyrics preference, never the current one. `sign` is
 * itemFetchSignature with everything but the preference fixed.
 *
 * An item whose own Layout and Lyrics choice decides both has one key under
 * every preference and yields none. An item with only one of the two explicit
 * varies in the other alone.
 *
 * Order, used only to break a tie in chooseOfflineFallback: the copies with the
 * current Hide lyrics value first.
 */
export function offlineFallbackSignatures(
  sign: (personal: RenderParams) => string,
  current: RenderParams,
): FallbackCandidate[] {
  const currentSignature = sign(current);
  const lyricsHidden = (personal: RenderParams) => mergeRenderParams(personal, undefined).hideLyrics === true;
  const sameLyricsFirst = [...PREFERENCE_VARIANTS].sort(
    (a, b) => Number(lyricsHidden(a) !== lyricsHidden(current)) - Number(lyricsHidden(b) !== lyricsHidden(current)),
  );
  const candidates: FallbackCandidate[] = [];
  for (const variant of sameLyricsFirst) {
    const signature = sign(variant);
    if (signature === currentSignature || candidates.some((c) => c.signature === signature)) continue;
    candidates.push({ signature });
  }
  return candidates;
}

/** One candidate found in the Cache API. */
export interface StoredFallback {
  signature: string;
  /** Saved by "Save offline" (no expiry), not by the window prefetch. */
  pinned: boolean;
  /** When it was stored, ms since the epoch; absent or unusable reads as oldest. */
  storedAt?: number;
}

/**
 * The stored copy to show, or null when none of the candidates is stored. A
 * copy the player saved offline before one the window prefetch kept; within a
 * tier the one stored last ("last saved"); then candidate order.
 */
export function chooseOfflineFallback(
  candidates: readonly FallbackCandidate[],
  stored: readonly StoredFallback[],
): FallbackCandidate | null {
  const when = (entry: StoredFallback) => (Number.isFinite(entry.storedAt) ? (entry.storedAt as number) : 0);
  const position = (entry: StoredFallback) => candidates.findIndex((c) => c.signature === entry.signature);
  const usable = stored
    .filter((entry) => position(entry) >= 0)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned)
      || when(b) - when(a)
      || position(a) - position(b));
  return usable.length > 0 ? candidates[position(usable[0])] : null;
}

/** True only when the browser says there is no network (`onLine` is the literal false). */
export function deviceIsOffline(
  nav: { onLine?: boolean } | undefined = typeof navigator === 'undefined' ? undefined : navigator,
): boolean {
  return nav?.onLine === false;
}

/**
 * True when a chart failed to load because nothing answered: the browser says
 * there is no network, or it says there is one and the render request still
 * got no answer (wifi with no internet), which `api.generatePDF` reports as a
 * `network` or `timeout` failure. An answer from the server, error or not, is
 * not this, and neither is a failure of any other kind.
 */
export function networkDidNotAnswer(
  err: unknown,
  nav: { onLine?: boolean } | undefined = typeof navigator === 'undefined' ? undefined : navigator,
): boolean {
  if (deviceIsOffline(nav)) return true;
  const kind = failureKindOf(err);
  return kind === 'network' || kind === 'timeout';
}
