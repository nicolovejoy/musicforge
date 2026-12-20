// The address after a rename. `/song/:slug` is made from the chart's title
// (toSongSlug), so a chart renamed while its viewer is open leaves the address
// naming a title nothing holds: a reload read "Song not found".
//
// Ruled 2026-12-20: the rename replaces the address (never pushes, so Back
// does not return to the dead one) with the new title's, query string kept.
// An old address kept in a bookmark still reads "Song not found": there is no
// redirect store.

import { toSongSlug } from '@/utils/songSlug';
import { findRowForOpenSong } from '@/utils/chartHolding';
import type { SongSummary } from '@/types/catalog';
import type { SongGroup } from '@/utils/songVersionsLogic';
import { versionParamFor, withVersionParam } from './songRouteLogic';

const SONG_PATH = /^\/song\/([^/]+)\/?$/;

/** The slug a `/song/:slug` pathname names, lower-cased as the catalog lookup reads it (findSongBySlug); null for any other path. */
function songSlugOfPath(pathname: string): string | null {
  const segment = SONG_PATH.exec(pathname)?.[1];
  if (segment === undefined) return null;
  try {
    return decodeURIComponent(segment).toLowerCase();
  } catch {
    // A malformed percent-escape names no title.
    return null;
  }
}

/**
 * `?v=` for the open chart once it carries its new title: the rule every open follows (versionParamFor), asked of the
 * shelf as the rename leaves it. The Drive re-list has not landed when the save returns, so the chart's row is given
 * its new title here. A chart renamed onto a title another chart has joins that song and must be named, or a reload
 * opens the song's default instead; one renamed away to a title of its own carries no `v` (null).
 */
export function versionParamAfterRename(
  catalog: readonly SongSummary[],
  open: { songID: string | null | undefined; fromTitle: string | null | undefined },
  toTitle: string,
  preferredOf: (group: SongGroup) => SongSummary,
): string | null {
  const row = findRowForOpenSong(catalog, open.songID, open.fromTitle ?? undefined);
  if (!row) return null;
  const renamed = catalog.map((r) => (r === row ? { ...r, title: toTitle } : r));
  return versionParamFor(renamed, open.songID, preferredOf, toTitle);
}

/** `search` ('' or '?…') with `v` set to `value`, or removed for null. Every other parameter stays, byte for byte and in order. */
function withVersionReplaced(search: string, value: string | null): string {
  const kept = search.replace(/^\?/, '').split('&').filter((part) => part !== '' && part.split('=')[0] !== 'v');
  return withVersionParam(kept.length > 0 ? `?${kept.join('&')}` : '', value);
}

/**
 * Where the address moves when the open chart is renamed: the new title's
 * `/song/:slug` with `search` and `hash` as they were, for the caller to
 * navigate to with `replace`. `version` (versionParamAfterRename) sets or removes
 * `v` and touches no other parameter; left out, the query string is kept whole.
 * Null leaves the address alone:
 *
 * - the address is not the old title's (a chart open over a setlist, Home or
 *   SongForge keeps that page's address, and another song's is not ours to move);
 * - both titles make the same slug (a change of case or punctuation only);
 * - the new title makes no slug at all (nothing but punctuation).
 */
export function addressAfterRename(args: {
  pathname: string;
  search: string;
  hash?: string;
  fromTitle: string | null | undefined;
  toTitle: string;
  version?: string | null;
}): string | null {
  const { pathname, search, hash = '', fromTitle, toTitle, version } = args;
  if (!fromTitle) return null;
  const fromSlug = toSongSlug(fromTitle);
  const toSlug = toSongSlug(toTitle);
  if (!toSlug || toSlug === fromSlug) return null;
  if (songSlugOfPath(pathname) !== fromSlug) return null;
  return `/song/${toSlug}${version === undefined ? search : withVersionReplaced(search, version)}${hash}`;
}
