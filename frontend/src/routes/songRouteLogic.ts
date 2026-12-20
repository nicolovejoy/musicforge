// Pure logic extracted from RouteHandlers.tsx SongRoute

import { toSongSlug, findSongBySlug } from '@/utils/songSlug';
import { normalizeKeyToApi } from '@/utils/keyConvert';
import type { Instrument, SongSummary } from '@/types/catalog';
import { groupOf, pinnedVersionIn, type SongGroup } from '@/utils/songVersionsLogic';
import { findRowForOpenSong } from '@/utils/chartHolding';
import { isDriveSongId } from '@/types/chartRef';

/** Determine if a song route should be skipped (already showing or already opened) */
export function shouldSkipSongRoute(
  slug: string,
  currentTitle: string | null | undefined,
  openedSlug: string | null,
): 'already-showing' | 'already-opened' | 'proceed' {
  if (currentTitle && toSongSlug(currentTitle) === slug) {
    return 'already-showing';
  }
  if (openedSlug === slug) {
    return 'already-opened';
  }
  return 'proceed';
}

/** Whether a direct link may open its chart yet (#970). The render switch must
 *  have settled; with it on, the on-device renderer must also be installed,
 *  or the open goes to the server and fails offline. With it off there is no
 *  renderer to wait for. */
export function renderReadyForRoute(args: {
  switchKnown: boolean;
  switchOn: boolean;
  rendererInstalled: boolean;
}): boolean {
  return args.switchKnown && (!args.switchOn || args.rendererInstalled);
}

/** Outcome of resolving a `/song/:slug` URL against the catalog (#293).
 *
 *  - `wait`: prerequisites (slug/instrument/non-empty catalog) aren't ready
 *    yet — render a loading state, do nothing else.
 *  - `skip`: this slug was already handled (opened, or already-showing) —
 *    a no-op re-run of the effect.
 *  - `not-found`: the catalog is loaded and genuinely has no matching song.
 *  - `open`: resolved to a real catalog entry — open it.
 */
export type SongRouteDecision =
  | { kind: 'wait' }
  | { kind: 'skip' }
  | { kind: 'not-found' }
  | { kind: 'open'; song: SongSummary };

/** Single entry point for what a `/song/:slug` route effect should do this
 *  render. Centralizing the catalog-readiness + resolution logic here (pure,
 *  no refs/state) means the "did we already handle this slug" bookkeeping
 *  lives in exactly one place, callable from a unit test without mounting
 *  React — see #293 (1,009 "Song not found" logs from one bad URL, because
 *  the not-found path never recorded that it had already handled the slug,
 *  so every parent re-render reprocessed it from scratch). */
export function resolveSongRouteDecision(args: {
  slug: string | undefined;
  instrument: Instrument | null;
  catalog: SongSummary[];
  currentTitle: string | null | undefined;
  handledSlug: string | null;
  /** Whether the user's shelf (Drive list) has been merged into `catalog`,
   *  or never will be (no Drive, a dead connection, a failed list). On a
   *  hard refresh the hosted catalog lands before the Drive list, so a
   *  Drive-held slug is missing from the first non-empty catalog; that is
   *  a `wait`, not a `not-found`, until the shelf is ready. A slug the
   *  hosted catalog already holds opens at once. Defaults to ready so a
   *  caller with no shelf behaves as before. */
  shelfReady?: boolean;
  /** Whether the app has settled the "render on device" switch and, with the
   *  switch on, installed the on-device chart renderer (#970). Opening a chart
   *  earlier sends its request to the server, which fails offline. Not ready
   *  is a `wait`, checked after the skip so a chart already showing still
   *  skips. Defaults to ready so other callers behave as before. */
  renderReady?: boolean;
  /** The `v` query parameter: a song id picked by hand (Decision 10). */
  version?: string | null;
  /** The preferred version of a song; identity when absent (the first slug match, as before). */
  preferredOf?: (group: SongGroup) => SongSummary;
}): SongRouteDecision {
  const {
    slug, instrument, catalog, currentTitle, handledSlug,
    shelfReady = true, renderReady = true, version, preferredOf,
  } = args;
  if (!slug || !instrument || catalog.length === 0) {
    return { kind: 'wait' };
  }
  const skipReason = shouldSkipSongRoute(slug, currentTitle, handledSlug);
  if (skipReason !== 'proceed') {
    return { kind: 'skip' };
  }
  if (!renderReady) {
    return { kind: 'wait' };
  }
  const song = findSongBySlug(catalog, slug);
  if (!song) {
    return shelfReady ? { kind: 'not-found' } : { kind: 'wait' };
  }
  // Chart import Phase 3 (Decision 10): the version the address names when this
  // shelf holds it, else the song's preferred version. A named version the
  // shelf has not listed yet (a Drive PDF on a hard refresh) is a wait until
  // the shelf is ready, so a reload does not open another version instead.
  const group = groupOf(catalog, song);
  // An address written under a plain entry id (before 2026-12-07) names the
  // song of that PDF on those pages, as a pin does (pinnedVersionIn).
  const named = pinnedVersionIn(group.versions, version);
  if (named) return { kind: 'open', song: named };
  if (version && !shelfReady) return { kind: 'wait' };
  return { kind: 'open', song: preferredOf ? preferredOf(group) : song };
}

/** `v` for the open chart (Decision 10, as amended), only when its song has two or more versions on the shelf: a
 *  Drive row's song id always, even when it is the preferred version, so a reload waits for the Drive list instead of
 *  opening the catalog's score that lands first; a hosted row's song id when it is not the preferred one. Else null:
 *  a sole version (an own PDF alone, a Drive-won library chart that replaced its hosted row) carries no `v`, so a
 *  reload of a Drive-won chart opens its hosted twin at once. */
export function versionParamFor(
  catalog: readonly SongSummary[],
  songID: string | null | undefined,
  preferredOf: (group: SongGroup) => SongSummary,
  /** The open chart's title: it only picks between two songs of a PDF that share a plain entry id (findRowForOpenSong). */
  title?: string,
): string | null {
  const row = findRowForOpenSong(catalog, songID, title);
  if (!row?.song_id) return null;
  const group = groupOf(catalog, row);
  if (group.versions.length < 2) return null;
  if (isDriveSongId(row.song_id)) return row.song_id;
  return preferredOf(group).song_id === row.song_id ? null : row.song_id;
}

/** `search` (from encodeUrlSearch: '' or '?…') with `v=<encoded value>` appended, or unchanged for null. */
export function withVersionParam(search: string, value: string | null): string {
  if (value === null) return search;
  return `${search}${search ? '&' : '?'}v=${encodeURIComponent(value)}`;
}

/** URL primitives parsed from `/song/:slug?key=&octave=&lyrics=&tempo=&ts=`.
 *  These are the song's arrangement (ChartRendition fields), not the
 *  reader's lens. Clef is intentionally NOT a URL primitive — see
 *  ~/.claude/plans/url-primitives-and-personal-presentation.md. */
export interface RouteParams {
  key: string;
  octave: number;
  lyricsLanguage?: string;
  tempoBpm?: number;
  timeSignature?: string;
}

/** Resolve URL primitives with catalog fallbacks. Empty/invalid query
 *  values are treated as absent (not honored). */
export function resolveRouteParams(
  searchParams: URLSearchParams,
  defaultKey: string,
): RouteParams {
  // Tolerant read (#240): a URL shared from the barstock viewer carries chart
  // form ('?key=Eb'); the catalog default is API form. Normalize both.
  const key = normalizeKeyToApi(searchParams.get('key') || defaultKey);
  const octave = parseInt(searchParams.get('octave') || '0', 10);

  const lyricsRaw = searchParams.get('lyrics');
  const lyricsLanguage = lyricsRaw && lyricsRaw.length > 0 ? lyricsRaw : undefined;

  const tempoRaw = searchParams.get('tempo');
  const tempoParsed = tempoRaw ? parseInt(tempoRaw, 10) : NaN;
  const tempoBpm = Number.isFinite(tempoParsed) && tempoParsed > 0 ? tempoParsed : undefined;

  const tsRaw = searchParams.get('ts');
  const timeSignature = tsRaw && tsRaw.length > 0 ? tsRaw : undefined;

  return { key, octave, lyricsLanguage, tempoBpm, timeSignature };
}

/** Build a `/song/:slug?...` URL search string from rendition fields.
 *  Inverse of `resolveRouteParams`. Emits a field only when it differs
 *  from the chart's default (key, tempo, ts) or has a meaningful value
 *  (octave≠0, others present). Always returns either `''` or a string
 *  starting with `?`. Param order is stable for snapshot tests.
 *
 *  R-1e: `defaultTempoBpm` and `defaultTimeSignature` let callers pass the
 *  rendition values directly while keeping URLs clean — catalog defaults
 *  fold into rendition (R-1a) and would otherwise pollute every URL with
 *  `?tempo=` / `?ts=`. When the defaults are absent, the old "emit when
 *  positive/present" semantics apply. */
export function buildSongUrlSearch(args: {
  concertKey: string;
  defaultKey: string;
  octave?: number;
  lyricsLanguage?: string;
  tempoBpm?: number;
  timeSignature?: string;
  defaultTempoBpm?: number;
  defaultTimeSignature?: string;
}): string {
  const parts: string[] = [];
  if (args.concertKey && args.concertKey !== args.defaultKey) {
    parts.push(`key=${encodeURIComponent(args.concertKey)}`);
  }
  if (args.octave !== undefined && args.octave !== 0) {
    parts.push(`octave=${args.octave}`);
  }
  if (args.lyricsLanguage) {
    parts.push(`lyrics=${encodeURIComponent(args.lyricsLanguage)}`);
  }
  if (
    args.tempoBpm !== undefined &&
    args.tempoBpm > 0 &&
    args.tempoBpm !== args.defaultTempoBpm
  ) {
    parts.push(`tempo=${args.tempoBpm}`);
  }
  if (args.timeSignature && args.timeSignature !== args.defaultTimeSignature) {
    parts.push(`ts=${encodeURIComponent(args.timeSignature)}`);
  }
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}
