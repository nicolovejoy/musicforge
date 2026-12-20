// A newly marked song of a PDF with many songs that the catalog already has is left out of the import. Pure: the title
// key the marked title is matched by, and the test the contents editor asks of each song. Nothing here is stored.
import copy from '@/content/manySongsPdf.json';
import { fill, type EditorSong, type LeftOut } from './contentsEditorLogic';
import { looseTitleKey } from './importGuessLogic';
import type { CatalogTitleIndex } from './importReviewLogic';

/** A trailing word "Chords". */
const CHORDS_RE = /(^|\s+)chords$/i;
/** A trailing key after a hyphen or dash that follows a space: A to G, an optional sharp or flat, an optional m. Only
 *  this form is known from a real book. */
const KEY_RE = /(^|\s+)[-\u2013\u2014]\s*[A-G][#b\u266F\u266D]?m?$/;

/**
 * The key a marked title is matched against the catalog by: a trailing word "Chords" dropped, then a trailing key after
 * a hyphen or dash, then looseTitleKey. "Act Naturally - E Chords" gives the key of "Act Naturally". A title with no
 * separator before the letter is untouched ("In A"). '' for a title that strips to nothing.
 */
export function catalogSkipTitleKey(title: string): string {
  const stripped = title.trim().replace(CHORDS_RE, '').trimEnd().replace(KEY_RE, '');
  return stripped.trim() === '' ? '' : looseTitleKey(stripped);
}

/**
 * The editor's test of a song: left out when it is newly marked and the catalog has its title, whatever kind of chart
 * the catalog's is. A song with an entry id is saved in the PDF's list and is never left out, unless `unsavedSeeds`:
 * the import list's songs carry ids too and none of them is saved yet.
 */
export function catalogLeftOut(catalog: CatalogTitleIndex, opts: { unsavedSeeds?: boolean } = {}): LeftOut {
  return (song: EditorSong) => {
    if (song.entryId !== undefined && !opts.unsavedSeeds) return false;
    const key = catalogSkipTitleKey(song.title);
    return key !== '' && catalog.has(key);
  };
}

/** The line that counts the songs left out; null for none. */
export function leftOutLine(count: number): string | null {
  if (count <= 0) return null;
  const text = copy.editor.leftOut.count;
  return count === 1 ? text.one : fill(text.many, { count });
}
