import type { SongSummary } from '@/types/catalog';

/**
 * Convert a song title to a URL-safe slug.
 * "All The Things You Are" → "all-the-things-you-are"
 * "Body and Soul" → "body-and-soul"
 * "I've Got Rhythm" → "ive-got-rhythm"
 */
export function toSongSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/['']/g, '')           // Remove apostrophes
    .replace(/[^a-z0-9]+/g, '-')    // Replace non-alphanumeric with hyphens
    .replace(/^-+|-+$/g, '');       // Trim leading/trailing hyphens
}

/**
 * Find a song in the catalog by its slug.
 * Compares by converting each title to a slug.
 */
export function findSongBySlug(
  catalog: SongSummary[],
  slug: string
): SongSummary | undefined {
  const normalizedSlug = slug.toLowerCase();
  return catalog.find(song => toSongSlug(song.title) === normalizedSlug);
}

const SONG_PATH = /^\/song\/([^/]+)\/?$/;

/**
 * The slug a `/song/:slug` pathname names, read as the route reads it: one trailing slash dropped, percent-escapes
 * decoded, lower-cased as the catalog lookup reads it (findSongBySlug). Null for any other path or a malformed escape.
 */
export function songSlugOfPath(pathname: string): string | null {
  const segment = SONG_PATH.exec(pathname)?.[1];
  if (segment === undefined) return null;
  try {
    return decodeURIComponent(segment).toLowerCase();
  } catch {
    // A malformed percent-escape names no title.
    return null;
  }
}
