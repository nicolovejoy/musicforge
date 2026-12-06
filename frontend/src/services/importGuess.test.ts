import { describe, expect, it, vi } from 'vitest';
import { catalogTitleIndex, combineGuesses } from '@/utils/importReviewLogic';
import { guessFromFirstPage, type FirstPageText, type PageTextItem } from '@/utils/pageTextGuessLogic';
import type { SongSummary } from '@/types/catalog';
import type { OutlineNode } from '@/utils/pdfOutlineLogic';
import type { PdfReading } from './pdfImportReading';
import { readAndGuess } from './importGuess';

function run(str: string, x: number, top: number, size: number, font = 'F2', width = str.length * size * 0.5): PageTextItem {
  return { str, x, top, width, size, font };
}

/** Page A, as Task 2's tests draw it. */
const PAGE_A: FirstPageText = {
  width: 612,
  height: 792,
  items: [
    run('St. Louis Blues', 200, 60, 24, 'F1'),
    run('W. C. Handy', 450, 100, 12),
    run('Medium Blues', 72, 100, 12),
    run('G', 80, 192, 14, 'F3'),
    run('C7', 200, 192, 14, 'F3'),
    run('G', 320, 192, 14, 'F3'),
    run('D7', 80, 392, 14, 'F3'),
    run('G', 300, 392, 14, 'F3'),
    run('A', 100, 692, 11),
  ],
};

const CATALOG = catalogTitleIndex([
  { title: 'St. Louis Blues', composer: 'W.C. Handy', song_id: 's1', default_key: 'bf' } as SongSummary,
]);
const FILE_NAME = 'St Louis Blues - G.pdf';
const file = () => new File(['%PDF'], FILE_NAME, { type: 'application/pdf' });

describe('readAndGuess', () => {
  it('reads the file and combines its guesses', async () => {
    const reading: PdfReading = { pages: 2, info: {}, firstPage: PAGE_A, sha256: 'a'.repeat(64), outline: null };
    const read = vi.fn(async () => reading);
    const f = file();
    const result = await readAndGuess(f, { catalog: CATALOG }, { read });
    expect(read).toHaveBeenCalledWith(f);
    expect(result).toEqual({
      pages: 2,
      hasText: true,
      sha256: 'a'.repeat(64),
      outline: null,
      guess: combineGuesses({ fileName: FILE_NAME, info: {}, page: guessFromFirstPage(PAGE_A), catalog: CATALOG }),
      fileTitle: { value: 'St Louis Blues', source: 'fileName' },
    });
    expect(result.guess.title).toEqual({ value: 'St. Louis Blues', source: 'pageTop' });
  });

  it('with no first page, has no text and guesses from the file name', async () => {
    const read = vi.fn(async (): Promise<PdfReading> => ({ pages: null, info: {}, firstPage: null, sha256: null, outline: null }));
    const result = await readAndGuess(file(), { catalog: CATALOG }, { read });
    expect(result).toEqual({
      pages: null,
      hasText: false,
      sha256: null,
      outline: null,
      guess: combineGuesses({ fileName: FILE_NAME, info: {}, page: null, catalog: CATALOG }),
      fileTitle: { value: 'St Louis Blues', source: 'fileName' },
    });
    expect(result.guess.title).toEqual({ value: 'St Louis Blues', source: 'fileName' });
  });

  it("passes the reader's outline through unchanged", async () => {
    const outline: OutlineNode[] = [
      { title: 'All of Me - C', page: 2, children: [] },
      { title: 'Wave', page: null, children: [{ title: 'Wave (alt)', page: 7, children: [] }] },
    ];
    const read = vi.fn(async (): Promise<PdfReading> => ({ pages: 12, info: {}, firstPage: null, sha256: null, outline }));
    const result = await readAndGuess(file(), { catalog: CATALOG }, { read });
    expect(result.outline).toBe(outline);
  });

  it('gives the title the file alone says, whatever page 1 says: the properties first', async () => {
    const read = vi.fn(async (): Promise<PdfReading> => ({ pages: 12, info: { title: 'Real Book Vol 1' }, firstPage: PAGE_A, sha256: null, outline: null }));
    const result = await readAndGuess(file(), { catalog: CATALOG }, { read });
    expect(result.guess.title?.source).toBe('pageTop');
    expect(result.fileTitle).toEqual({ value: 'Real Book Vol 1', source: 'properties' });
  });
});
