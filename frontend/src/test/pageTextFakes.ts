// Fake page text for the song-start guesser's tests: pages built from runs, no PDF and no pdf.js.
// Relative imports only, no '@/', so an e2e spec can import this file.
import type { FirstPageText, PageTextItem } from '../utils/pageTextGuessLogic';

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
export const LYRIC_LINE = 'The falling leaves drift by the window';

/** One run: `top` is the baseline's distance from the page top, in points. */
export function run(str: string, top: number, size: number, x = 72, font = 'body'): PageTextItem {
  return { str, x, top, size, width: str.length * size * 0.5, font };
}

/** A 612 x 792 page: the runs given, plus three 11 pt lyric lines at top 400, 420, 440 unless `bare`. */
export function pageOf(runs: readonly PageTextItem[], opts: { bare?: boolean } = {}): FirstPageText {
  const lyrics = opts.bare ? [] : [400, 420, 440].map((top) => run(LYRIC_LINE, top, 11));
  return { width: PAGE_WIDTH, height: PAGE_HEIGHT, items: [...runs, ...lyrics] };
}

/** A song's first page: `title` at 24 pt, top 60, centred (x = 306 - width / 2), and the lyric lines. */
export function titledPage(title: string, extra: readonly PageTextItem[] = []): FirstPageText {
  const width = title.length * 24 * 0.5;
  return pageOf([run(title, 60, 24, PAGE_WIDTH / 2 - width / 2), ...extra]);
}

/** A continuation page: lyric lines only, plus `extra`. */
export function untitledPage(extra: readonly PageTextItem[] = []): FirstPageText {
  return pageOf(extra);
}

/** A page with no runs. */
export const BLANK_PAGE: FirstPageText = { width: PAGE_WIDTH, height: PAGE_HEIGHT, items: [] };
