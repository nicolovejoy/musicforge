/**
 * "Share link": hand a band mate the address of the chart that is open.
 *
 * Pure decisions for both viewers (PDFViewer and BarstockViewer), so the
 * menu row, the URL and the share/copy fallbacks are built once.
 *
 *  - Which charts have an address another person can open: only charts the
 *    hosted catalog holds (every signed-in account reads it). A chart that
 *    lives in its holder's Google Drive (an uploaded PDF, a Drive-held
 *    LilyPond or BarStock chart) has no address a band mate could resolve, so
 *    the row is not offered. A Drive row that won over its hosted twin is the
 *    one exception: the twin is hosted, and the link names the twin's title
 *    (the same identity Groove Sync shares).
 *  - What the link holds: the chart's address `/song/:slug` on the current
 *    origin and the shared rendition the route already reads: the concert key
 *    (always), octave, lyrics language, tempo and time signature (each only
 *    when it differs from the chart's default). Not carried: chart options
 *    (chord sets, toggles), which the route does not read. Nothing personal:
 *    no "Your view" setting, no clef, no instrument, no account. From the
 *    chords view the link also carries `view=chords`, last.
 *  - What happens on tap: the system share sheet when the platform has one,
 *    otherwise a copy to the clipboard, otherwise the address shown for
 *    copying by hand. A person dismissing the share sheet is not an error.
 */

import type { HoldingKind } from '@/types/songFormat';
import { toSongSlug } from '@/utils/songSlug';
import { normalizeKeyToApi } from '@/utils/keyConvert';
import { encodeUrlSearch, type CatalogTempo } from '@/types/renditionCodec';
import type { ChartRendition } from '@/types/chartRendition';
import { isUserCancelledShare } from '@/lib/webShareLogic';
import { withViewParam } from '@/utils/chordsViewAddressLogic';

/** Whether a chart of this kind has an address a band mate can open. */
export function hasShareableAddress(kind: HoldingKind, hasHostedTwin = false): boolean {
  if (kind === 'hosted:lilypond' || kind === 'hosted:barstock') return true;
  return kind === 'drive:lilypond' && hasHostedTwin;
}

/** The slice of a rendition a link may carry: the fields the route reads. */
export type ShareableRendition = Pick<ChartRendition, 'title' | 'concertKey'> &
  Partial<Pick<ChartRendition, 'octaveOffset' | 'lyricsLanguage' | 'tempoBpm' | 'timeSignature'>>;

/**
 * `https://<origin>/song/<slug>?key=...`, or `null` when the title leaves no
 * slug to address.
 *
 * The query is the app's own address-bar serialiser (`encodeUrlSearch`, the
 * inverse of `resolveRouteParams`), so a link and the address bar agree. The
 * key is always written (concert key, API form); octave, lyrics language,
 * tempo and time signature are written only when they differ from the chart's
 * default or unset. Only these named fields are read, never `options`
 * (chord sets, toggles: the route does not read them) and nothing personal.
 *
 * `form` is what the route applies: a BarStock open takes key, tempo and time
 * signature only (it has no octave and no lyrics language), a LilyPond open
 * takes all five.
 */
export function buildSongShareUrl(args: {
  origin: string;
  rendition: ShareableRendition;
  form: 'lilypond' | 'barstock';
  /** The chart's catalog tempo and time signature, so a default is left out. */
  catalogDefaults?: CatalogTempo;
  /** `'chords'` when the link is shared from the chords view: it opens there. */
  view?: 'chords';
}): string | null {
  const { rendition: r, form, catalogDefaults } = args;
  const slug = toSongSlug(r.title ?? '');
  if (!slug) return null;
  const lily = form === 'lilypond';
  // Key goes in through the codec's own order (key first); the rest from it.
  const rest = encodeUrlSearch(
    {
      title: r.title,
      concertKey: '',
      octaveOffset: lily ? r.octaveOffset ?? 0 : 0,
      ...(lily && r.lyricsLanguage ? { lyricsLanguage: r.lyricsLanguage } : {}),
      ...(r.tempoBpm ? { tempoBpm: r.tempoBpm } : {}),
      ...(r.timeSignature ? { timeSignature: r.timeSignature } : {}),
    },
    {
      defaultKey: '',
      defaultTempoBpm: catalogDefaults?.tempoBpm ?? undefined,
      defaultTimeSignature: catalogDefaults?.timeSignature ?? undefined,
    },
  );
  const key = r.concertKey?.trim();
  const params = [
    ...(key ? [`key=${encodeURIComponent(normalizeKeyToApi(key))}`] : []),
    ...(rest ? [rest.slice(1)] : []),
  ];
  const base = params.length > 0 ? `?${params.join('&')}` : '';
  const search = args.view ? withViewParam(base, args.view) : base;
  return `${args.origin.replace(/\/+$/, '')}/song/${slug}${search}`;
}

/** The slice of `Navigator` the share action touches (a partial double satisfies it). */
export interface ShareLinkNavigator {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data: ShareData) => boolean;
  clipboard?: { writeText?: (text: string) => Promise<void> };
}

export type ShareLinkOutcome =
  /** The system share sheet took it. */
  | { kind: 'shared' }
  /** The person dismissed the share sheet: nothing to say. */
  | { kind: 'cancelled' }
  /** The address is on the clipboard. */
  | { kind: 'copied' }
  /** Neither worked: show the address so it can be copied by hand. */
  | { kind: 'manual'; url: string };

export async function shareSongLink(
  nav: ShareLinkNavigator,
  data: { title: string; url: string },
): Promise<ShareLinkOutcome> {
  if (typeof nav.share === 'function' && canShareUrl(nav, data)) {
    try {
      await nav.share({ title: data.title, url: data.url });
      return { kind: 'shared' };
    } catch (err) {
      if (isUserCancelledShare(err)) return { kind: 'cancelled' };
      // Any other refusal (iOS lets transient activation lapse): fall through
      // to the clipboard so the person still gets the link.
    }
  }
  try {
    if (typeof nav.clipboard?.writeText !== 'function') throw new Error('no clipboard');
    await nav.clipboard.writeText(data.url);
    return { kind: 'copied' };
  } catch {
    return { kind: 'manual', url: data.url };
  }
}

/** `canShare` is optional in the spec; when present and it says no, or throws, the sheet is skipped. */
function canShareUrl(nav: ShareLinkNavigator, data: { title: string; url: string }): boolean {
  if (typeof nav.canShare !== 'function') return true;
  try {
    return nav.canShare({ title: data.title, url: data.url });
  } catch {
    return false;
  }
}

/** The toast an outcome earns, or `null` when it says nothing (the share sheet is its own confirmation). */
export function shareLinkNotice(outcome: ShareLinkOutcome): { text: string; tone: 'ink' } | null {
  return outcome.kind === 'copied' ? { text: 'Link copied', tone: 'ink' } : null;
}

/** How long the "Link copied" toast stays. */
export const SHARE_LINK_NOTICE_MS = 2500;
