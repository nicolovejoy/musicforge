// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BLANK_PAGE, pageOf, run, titledPage, untitledPage } from '@/test/pageTextFakes';
import { pageLines, type FirstPageText } from '@/utils/pageTextGuessLogic';
import * as printedToc from '@/utils/printedTocLogic';
import { TOC_KEEP_PAGES } from '@/utils/printedTocLogic';
import { summarizePage } from '@/utils/songStartGuessLogic';
import {
  SCAN_PROBE_PAGES,
  readPageSummaries,
  readSongStartGuesses,
  type PageTextSource,
} from './pdfSongStartsReading';

const never = { isCancelled: () => false };
const linesOf = (page: FirstPageText) => pageLines(page.items);
const SONGS = [titledPage('Autumn Leaves'), untitledPage(), titledPage('Wave'), titledPage('Wave'), titledPage('Desafinado'), untitledPage()];

function sourceOf(pages: readonly FirstPageText[]) {
  const pageText = vi.fn(async (n: number) => pages[n - 1]);
  return { numPages: pages.length, pageText };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('readPageSummaries', () => {
  it('reads every page in order, one at a time', async () => {
    let inFlight = 0;
    let most = 0;
    const order: number[] = [];
    const source: PageTextSource = {
      numPages: SONGS.length,
      pageText: async (n) => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        order.push(n);
        await new Promise((resolve) => setTimeout(resolve, 1));
        inFlight -= 1;
        return SONGS[n - 1];
      },
    };
    const read = await readPageSummaries(source, never);
    expect(order).toEqual([1, 2, 3, 4, 5, 6]);
    expect(most).toBe(1);
    expect(read).toEqual({ pages: SONGS.map(summarizePage), firstLines: SONGS.map(linesOf), complete: true });
  });

  it('gives null for a source that cannot give text', async () => {
    expect(await readPageSummaries({ numPages: 6 }, never)).toBeNull();
    expect(await readPageSummaries({ numPages: 0, pageText: vi.fn() }, never)).toBeNull();
  });

  it('stops on a scan after the probe pages', async () => {
    const short = sourceOf([BLANK_PAGE, BLANK_PAGE, BLANK_PAGE]);
    expect(await readPageSummaries(short, never)).toBeNull();
    expect(short.pageText).toHaveBeenCalledTimes(3);

    const long = sourceOf(Array.from({ length: 400 }, () => BLANK_PAGE));
    expect(await readPageSummaries(long, never)).toBeNull();
    expect(long.pageText).toHaveBeenCalledTimes(SCAN_PROBE_PAGES);
  });

  it('reads the whole document when a probe page has text', async () => {
    const pages = [BLANK_PAGE, titledPage('Wave'), ...Array.from({ length: 28 }, () => BLANK_PAGE)];
    const source = sourceOf(pages);
    const read = await readPageSummaries(source, never);
    expect(source.pageText).toHaveBeenCalledTimes(30);
    expect(read?.complete).toBe(true);
    expect(read?.pages).toHaveLength(30);
  });

  it('keeps the whole lines of the first TOC_KEEP_PAGES pages only, and a summary of every page', async () => {
    const lines = [run('Contents row . . . . 5', 100, 11), run('Another row . . . . 6', 120, 11), run('Tiny', 700, 6)];
    const source = sourceOf([pageOf(lines, { bare: true }), ...Array.from({ length: 29 }, () => titledPage('Wave'))]);
    const read = await readPageSummaries(source, never);
    expect(read?.pages).toHaveLength(30);
    expect(read?.firstLines).toHaveLength(TOC_KEEP_PAGES);
    // Whole: the low and the small lines stay, nothing is cut to a top quarter or truncated.
    expect(read?.firstLines[0]).toEqual(pageLines(lines));
    expect(read?.firstLines[0].map((l) => l.text)).toEqual(['Contents row . . . . 5', 'Another row . . . . 6', 'Tiny']);
  });

  it('gives null once cancelled and reads no further page', async () => {
    let cancelled = false;
    const pageText = vi.fn(async (n: number) => {
      if (n === 3) cancelled = true;
      return SONGS[n - 1];
    });
    expect(await readPageSummaries({ numPages: 6, pageText }, { isCancelled: () => cancelled })).toBeNull();
    expect(pageText.mock.calls.map((c) => c[0])).toEqual([1, 2, 3]);
  });

  it('gives null when cancelled during the last page', async () => {
    let cancelled = false;
    const pageText = vi.fn(async (n: number) => {
      if (n === 6) cancelled = true;
      return SONGS[n - 1];
    });
    expect(await readPageSummaries({ numPages: 6, pageText }, { isCancelled: () => cancelled })).toBeNull();
  });

  it('takes a page that rejects as an empty page and reads on', async () => {
    const pageText = vi.fn(async (n: number) => {
      if (n === 2) throw new Error('bad page');
      return SONGS[n - 1];
    });
    const read = await readPageSummaries({ numPages: 6, pageText }, never);
    expect(read?.complete).toBe(true);
    expect(read?.pages).toHaveLength(6);
    expect(read?.pages[1]).toEqual(summarizePage(null));
    expect(read?.firstLines[1]).toEqual([]);
    expect(read?.pages[2]).toEqual(summarizePage(SONGS[2]));
  });

  it('stops at maxPages and says the read is not complete', async () => {
    const source = sourceOf([...SONGS, ...SONGS].slice(0, 10));
    const read = await readPageSummaries(source, { ...never, maxPages: 4 });
    expect(read).toEqual({ pages: SONGS.slice(0, 4).map(summarizePage), firstLines: SONGS.slice(0, 4).map(linesOf), complete: false });
    expect(source.pageText).toHaveBeenCalledTimes(4);
  });

  it('stops at the time budget with what it read, and leaves no timer', async () => {
    vi.useFakeTimers();
    const pageText = vi.fn((n: number) => (n === 3 ? new Promise<FirstPageText>(() => undefined) : Promise.resolve(SONGS[n - 1])));
    const reading = readPageSummaries({ numPages: 6, pageText }, { ...never, budgetMs: 30 });
    await vi.advanceTimersByTimeAsync(30);
    expect(await reading).toEqual({ pages: SONGS.slice(0, 2).map(summarizePage), firstLines: SONGS.slice(0, 2).map(linesOf), complete: false });
    expect(pageText).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves no timer after a read that ends in time', async () => {
    vi.useFakeTimers();
    expect(await readPageSummaries(sourceOf(SONGS), never)).not.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(await readPageSummaries(sourceOf([BLANK_PAGE]), never)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never rejects, even when pageText throws synchronously', async () => {
    const pageText = vi.fn((n: number): Promise<FirstPageText> => {
      if (n === 2) throw new Error('thrown, not rejected');
      return Promise.resolve(SONGS[n - 1]);
    });
    const read = await readPageSummaries({ numPages: 6, pageText }, never);
    expect(read?.pages).toHaveLength(6);
    expect(read?.pages[1].hasText).toBe(false);

    const always = { numPages: 3, pageText: (): Promise<FirstPageText> => { throw new Error('always'); } };
    await expect(readPageSummaries(always, never)).resolves.toBeNull();
    const cancelThrows = { isCancelled: (): boolean => { throw new Error('cancel check'); } };
    await expect(readPageSummaries(sourceOf(SONGS), cancelThrows)).resolves.toBeNull();
  });
});

/** A page of table rows "Name . . . . n", one run per row. */
function tablePageOf(rows: ReadonlyArray<readonly [name: string, page: number]>): FirstPageText {
  return pageOf(rows.map(([name, n], i) => run(`${name} . . . . ${n}`, 100 + i * 20, 11)), { bare: true });
}
const GARDENS = ['Amber', 'Birch', 'Cedar', 'Dune', 'Ember', 'Fjord'].map((w) => `${w} Garden`);
const TABLE = tablePageOf(GARDENS.map((name, i) => [name, i + 2] as const));
/** The table, then the six songs on pages 2 to 7, then one more page of words. */
const BOOK = [TABLE, ...GARDENS.map((name) => titledPage(name)), untitledPage()];

describe('readSongStartGuesses', () => {
  it('gives the guesser\'s starts over the pages read', async () => {
    expect(await readSongStartGuesses(sourceOf(SONGS), never)).toEqual({
      starts: [
        { page: 1, title: 'Autumn Leaves' },
        { page: 3, title: 'Wave' },
        { page: 5, title: 'Desafinado' },
      ],
      from: 'pageText',
    });
  });

  it('gives none for a scan, a source with no text, and a cancelled read', async () => {
    const none = { starts: [], from: 'pageText' };
    expect(await readSongStartGuesses(sourceOf([BLANK_PAGE, BLANK_PAGE]), never)).toEqual(none);
    expect(await readSongStartGuesses({ numPages: 6 }, never)).toEqual(none);
    expect(await readSongStartGuesses(sourceOf(SONGS), { isCancelled: () => true })).toEqual(none);
  });

  it('prefers a printed table of contents the pages bear out, with every entry', async () => {
    const found = await readSongStartGuesses(sourceOf(BOOK), never);
    expect(found.from).toBe('contents');
    expect(found.starts).toEqual(GARDENS.map((title, i) => ({ page: i + 2, title })));
  });

  it('takes an entry whose page has no title of its own, which the guesser cannot', async () => {
    const pages = [TABLE, ...GARDENS.slice(0, 5).map((name) => titledPage(name)), untitledPage(), untitledPage()];
    const found = await readSongStartGuesses(sourceOf(pages), never);
    expect(found.from).toBe('contents');
    expect(found.starts).toHaveLength(6);
    expect(found.starts.at(-1)).toEqual({ page: 7, title: 'Fjord Garden' });
  });

  it('gives the guesser\'s result for the same pages without the table page', async () => {
    const found = await readSongStartGuesses(sourceOf(BOOK.slice(1)), never);
    expect(found.from).toBe('pageText');
    expect(found.starts).toEqual(GARDENS.map((title, i) => ({ page: i + 1, title })));
  });

  it('falls back to the guesser when the pages do not bear the table out', async () => {
    const others = ['Heath', 'Isle', 'Jade', 'Kelp', 'Lake', 'Marsh'].map((w) => `${w} Road`);
    const found = await readSongStartGuesses(sourceOf([TABLE, ...others.map((name) => titledPage(name)), untitledPage()]), never);
    expect(found.from).toBe('pageText');
    expect(found.starts).toEqual(others.map((title, i) => ({ page: i + 2, title })));
  });

  it('keeps the guesser\'s result when the table path throws', async () => {
    const spy = vi.spyOn(printedToc, 'readPrintedToc').mockImplementation(() => { throw new Error('table path'); });
    try {
      const found = await readSongStartGuesses(sourceOf(SONGS), never);
      expect(found).toEqual({
        starts: [
          { page: 1, title: 'Autumn Leaves' },
          { page: 3, title: 'Wave' },
          { page: 5, title: 'Desafinado' },
        ],
        from: 'pageText',
      });
    } finally {
      spy.mockRestore();
    }
  });

  describe('when the time budget cuts the read', () => {
    const NINE = ['Amber', 'Birch', 'Cedar', 'Dune', 'Ember', 'Fjord', 'Grove', 'Heath'].map((w) => `${w} Garden`);
    const table = tablePageOf(NINE.map((name, i) => [name, i + 2] as const));
    const book = [table, ...NINE.map((name) => titledPage(name)), untitledPage()];

    async function readCutAfter(readPages: number) {
      vi.useFakeTimers();
      const pageText = vi.fn((n: number) => (n > readPages ? new Promise<FirstPageText>(() => undefined) : Promise.resolve(book[n - 1])));
      const reading = readSongStartGuesses({ numPages: book.length, pageText }, { ...never, budgetMs: 30 });
      await vi.advanceTimersByTimeAsync(30);
      return reading;
    }

    it('accepts the table by the pages read, entries past them unconfirmed', async () => {
      const found = await readCutAfter(7); // pages 2 to 7 confirm six of the six entries they cover
      expect(found.from).toBe('contents');
      expect(found.starts).toEqual(NINE.map((title, i) => ({ page: i + 2, title })));
    });

    it('falls back when too few pages were read to bear the table out', async () => {
      const found = await readCutAfter(4); // three entries confirmed, TOC_MIN_CONFIRMED is five
      expect(found.from).toBe('pageText');
      expect(found.starts.map((s) => s.title)).toEqual(NINE.slice(0, 3));
    });
  });

  it('returns no starts once cancelled during the read', async () => {
    let cancelled = false;
    const pageText = vi.fn(async (n: number) => {
      if (n === 4) cancelled = true;
      return BOOK[n - 1];
    });
    expect(await readSongStartGuesses({ numPages: BOOK.length, pageText }, { isCancelled: () => cancelled })).toEqual({
      starts: [],
      from: 'pageText',
    });
  });
});
