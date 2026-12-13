// Reads a PDF's text page by page for the song-start guesser, on the device. One page at a time, each reduced to a
// small summary before the next is read, so a 400-page PDF holds 400 summaries and never 400 pages of runs.
import type { FirstPageText } from '@/utils/pageTextGuessLogic';
import { guessSongStarts, summarizePage, type PageTitleSummary, type SongStartGuess } from '@/utils/songStartGuessLogic';

export interface PageTextSource {
  numPages: number;
  pageText?(n: number): Promise<FirstPageText>;
}
export interface SongStartsRead {
  pages: PageTitleSummary[];
  complete: boolean;
}
export interface ReadOptions {
  isCancelled: () => boolean;
  maxPages?: number;
  budgetMs?: number;
}

/** A PDF whose first pages have no text at all is a scan: the read stops there. */
export const SCAN_PROBE_PAGES = 12;
export const DEFAULT_MAX_PAGES = 1000;
export const DEFAULT_BUDGET_MS = 20000;

/** Null: no text to read (no `pageText`, a scan) or cancelled. Never rejects. `complete` is false when the page cap
 *  or the time budget stopped it; the summaries read so far are still returned. */
export async function readPageSummaries(doc: PageTextSource, opts: ReadOptions): Promise<SongStartsRead | null> {
  if (!doc.pageText) return null;
  const last = Math.min(doc.numPages, opts.maxPages ?? DEFAULT_MAX_PAGES);
  if (!(last >= 1)) return null;
  const probe = Math.min(SCAN_PROBE_PAGES, last);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<'timedOut'>((resolve) => {
    timer = setTimeout(() => resolve('timedOut'), opts.budgetMs ?? DEFAULT_BUDGET_MS);
  });
  try {
    const pages: PageTitleSummary[] = [];
    let complete = last >= doc.numPages;
    for (let n = 1; n <= last; n += 1) {
      if (opts.isCancelled()) return null;
      // A page that cannot be read, or a `pageText` that throws, is a page with no text.
      const page = Promise.resolve()
        .then(() => doc.pageText!(n))
        .catch(() => null);
      const text = await Promise.race([page, timedOut]);
      if (text === 'timedOut') {
        complete = false;
        break;
      }
      pages.push(summarizePage(text));
      if (n === probe && !pages.some((p) => p.hasText)) return null;
    }
    return opts.isCancelled() ? null : { pages, complete };
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** The song starts guessed from the pages read; none for a scan, a source with no text, or a cancelled read. */
export async function readSongStartGuesses(doc: PageTextSource, opts: ReadOptions): Promise<SongStartGuess[]> {
  const read = await readPageSummaries(doc, opts);
  return read ? guessSongStarts(read.pages) : [];
}
