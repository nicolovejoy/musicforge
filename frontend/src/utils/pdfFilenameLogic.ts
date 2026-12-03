// Readable filenames for PDF exports — "the file names are terrible" (Nico).
// Every user-facing PDF (viewer download, browser print-to-PDF) should lead
// with the song/setlist title exactly as displayed, sanitized only where a
// filesystem would actually reject a character.
//
// Song identity is the title string (see CLAUDE.md), and this catalog's
// titles are full of characters that are perfectly legal in filenames but
// look alarming at a glance — leading apostrophes, accents, curly quotes,
// non-Latin scripts (tests/fixtures/tricky-titles.json). None of those get
// touched. Only the handful of characters that Windows/macOS/Linux actually
// reject in a filename (`/ \ : * ? " < > |`) plus ASCII control characters
// get replaced.

/** Characters (or runs of them) that no common filesystem allows in a filename. */
// eslint-disable-next-line no-control-regex -- control chars are exactly what this strips
const RESERVED_CHARS = /[\\/:*?"<>|\x00-\x1f]+/g;

/**
 * Sanitize one filename component (no extension). Reserved characters become
 * a single `-`; existing dashes are left alone. Falls back to `fallback` if
 * the input is empty or sanitizes away to nothing (e.g. a title that was
 * pure punctuation).
 */
export function sanitizeFilenamePart(input: string, fallback = 'Untitled'): string {
  const cleaned = input
    .replace(RESERVED_CHARS, '-')
    .replace(/-{2,}/g, '-') // collapse doubled separators from adjacent reserved runs
    .trim()
    .replace(/^-+|-+$/g, ''); // drop dashes left dangling at the edges by the above
  return cleaned || fallback;
}

/**
 * Filename for a downloaded/printed song chart: `Song Title.pdf`, or
 * `Song Title (Key).pdf` when a key label is supplied (e.g. the chart is
 * showing at a non-default/transposed key). Title leads; the key suffix is
 * optional decoration, never load-bearing.
 */
export function songPdfFilename(title: string, keyLabel?: string | null): string {
  const safeTitle = sanitizeFilenamePart(title, 'Chart');
  const trimmedKey = keyLabel?.trim();
  const safeKey = trimmedKey ? sanitizeFilenamePart(trimmedKey, '') : '';
  return safeKey ? `${safeTitle} (${safeKey}).pdf` : `${safeTitle}.pdf`;
}

/**
 * Filename for a downloaded/printed setlist: `Setlist Name.pdf`.
 */
export function setlistPdfFilename(name: string): string {
  return `${sanitizeFilenamePart(name, 'Setlist')}.pdf`;
}
