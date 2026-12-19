// Reads a PDF's text page by page for the song-start guesser, on the device. One page at a time, each reduced to a
// small summary before the next is read, so a 400-page PDF holds 400 summaries and never 400 pages of runs. The first
// TOC_KEEP_PAGES pages also keep their whole lines, for the printed table of contents.
import type { FirstPageText, PageLine } from '@/utils/pageTextGuessLogic';
import { pageLines } from '@/utils/pageTextGuessLogic';
import { TOC_KEEP_PAGES, readPrintedToc, startsFromPrintedToc } from '@/utils/printedTocLogic';
import { guessSongStarts, summarizePage, type PageTitleSummary, type SongStartGuess } from '@/utils/songStartGuessLogic';

export interface PageTextSource {
  numPages: number;
  pageText?(n: number): Promise<FirstPageText>;
}
export interface SongStartsRead {
  pages: PageTitleSummary[];
  /** The whole lines of pages 1..TOC_KEEP_PAGES (as many as were read); `[]` for a page with no readable text. */
  firstLines: PageLine[][];
  complete: boolean;
}
/** `contents`: the PDF's printed table of contents gave the starts. `pageText`: the text guesser did (or nothing was found). */
export type SongStartsSource = 'contents' | 'pageText';
export interface SongStartsFound {
  starts: SongStartGuess[];
  from: SongStartsSource;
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
    const firstLines: PageLine[][] = [];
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
      if (n <= TOC_KEEP_PAGES) firstLines.push(text ? pageLines(text.items) : []);
      if (n === probe && !pages.some((p) => p.hasText)) return null;
    }
    return opts.isCancelled() ? null : { pages, firstLines, complete };
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** The song starts of the PDF, read once: the printed table of contents when the first pages hold one and the pages
 *  bear it out (`from: 'contents'`), else the text guesser's (`from: 'pageText'`). No starts for a scan, a source with no
 *  text, or a cancelled read. */
export async function readSongStartGuesses(doc: PageTextSource, opts: ReadOptions): Promise<SongStartsFound> {
  const read = await readPageSummaries(doc, opts);
  if (!read) return { starts: [], from: 'pageText' };
  // A table path that throws costs only the table: the text guesser still answers.
  let fromToc: SongStartGuess[] | null = null;
  try {
    const toc = readPrintedToc(read.firstLines);
    fromToc = toc ? startsFromPrintedToc(toc, read.pages, doc.numPages) : null;
  } catch {
    fromToc = null;
  }
  return fromToc ? { starts: fromToc, from: 'contents' } : { starts: guessSongStarts(read.pages), from: 'pageText' };
}
