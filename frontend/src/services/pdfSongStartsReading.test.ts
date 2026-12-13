// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BLANK_PAGE, titledPage, untitledPage } from '@/test/pageTextFakes';
import type { FirstPageText } from '@/utils/pageTextGuessLogic';
import { summarizePage } from '@/utils/songStartGuessLogic';
import {
  SCAN_PROBE_PAGES,
  readPageSummaries,
  readSongStartGuesses,
  type PageTextSource,
} from './pdfSongStartsReading';

const never = { isCancelled: () => false };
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
    expect(read).toEqual({ pages: SONGS.map(summarizePage), complete: true });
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
    expect(read?.pages[2]).toEqual(summarizePage(SONGS[2]));
  });

  it('stops at maxPages and says the read is not complete', async () => {
    const source = sourceOf([...SONGS, ...SONGS].slice(0, 10));
    const read = await readPageSummaries(source, { ...never, maxPages: 4 });
    expect(read).toEqual({ pages: SONGS.slice(0, 4).map(summarizePage), complete: false });
    expect(source.pageText).toHaveBeenCalledTimes(4);
  });

  it('stops at the time budget with what it read, and leaves no timer', async () => {
    vi.useFakeTimers();
    const pageText = vi.fn((n: number) => (n === 3 ? new Promise<FirstPageText>(() => undefined) : Promise.resolve(SONGS[n - 1])));
    const reading = readPageSummaries({ numPages: 6, pageText }, { ...never, budgetMs: 30 });
    await vi.advanceTimersByTimeAsync(30);
    expect(await reading).toEqual({ pages: SONGS.slice(0, 2).map(summarizePage), complete: false });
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

describe('readSongStartGuesses', () => {
  it('gives the guesser\'s starts over the pages read', async () => {
    expect(await readSongStartGuesses(sourceOf(SONGS), never)).toEqual([
      { page: 1, title: 'Autumn Leaves' },
      { page: 3, title: 'Wave' },
      { page: 5, title: 'Desafinado' },
    ]);
  });

  it('gives none for a scan, a source with no text, and a cancelled read', async () => {
    expect(await readSongStartGuesses(sourceOf([BLANK_PAGE, BLANK_PAGE]), never)).toEqual([]);
    expect(await readSongStartGuesses({ numPages: 6 }, never)).toEqual([]);
    expect(await readSongStartGuesses(sourceOf(SONGS), { isCancelled: () => true })).toEqual([]);
  });
});
