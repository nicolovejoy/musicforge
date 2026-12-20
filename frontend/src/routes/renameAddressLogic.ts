// The address after a rename. `/song/:slug` is made from the chart's title
// (toSongSlug), so a chart renamed while its viewer is open leaves the address
// naming a title nothing holds: a reload read "Song not found".
//
// Ruled 2026-12-20: the rename replaces the address (never pushes, so Back
// does not return to the dead one) with the new title's, query string kept.
// An old address kept in a bookmark still reads "Song not found": there is no
// redirect store.

import { toSongSlug } from '@/utils/songSlug';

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
 * Where the address moves when the open chart is renamed: the new title's
 * `/song/:slug` with `search` and `hash` as they were, for the caller to
 * navigate to with `replace`. Null leaves the address alone:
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
}): string | null {
  const { pathname, search, hash = '', fromTitle, toTitle } = args;
  if (!fromTitle) return null;
  const fromSlug = toSongSlug(fromTitle);
  const toSlug = toSongSlug(toTitle);
  if (!toSlug || toSlug === fromSlug) return null;
  if (songSlugOfPath(pathname) !== fromSlug) return null;
  return `/song/${toSlug}${search}${hash}`;
}
