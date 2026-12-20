// @vitest-environment node
// The song-start guesser end to end: generated PDFs read through real pdf.js (the legacy build, as in
// pdfImportReading.test.ts), page by page, then guessed.
import { describe, expect, it } from 'vitest';
import { IMPORT_FIXTURES, fixturePdf } from '@/test/importPdfFixtures';
import { SONGBOOK_FIXTURES } from '@/test/songbookPdfFixtures';
import { guessSongStarts } from '@/utils/songStartGuessLogic';
import { pageTextOf, type ImportGetDocument } from './pdfImportReading';
import { readPageSummaries, readSongStartGuesses, type PageTextSource } from './pdfSongStartsReading';

const never = { isCancelled: () => false };

async function sourceOf(bytes: Uint8Array): Promise<{ source: PageTextSource; destroy: () => Promise<void> }> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = (getDocument as unknown as ImportGetDocument)({ data: bytes });
  const doc = await task.promise;
  return {
    source: { numPages: doc.numPages, pageText: async (n) => pageTextOf(await doc.getPage(n)) },
    destroy: () => task.destroy(),
  };
}

/** Runs `read` over the PDF's pages and closes the document. */
async function withSource<T>(bytes: Uint8Array, read: (source: PageTextSource) => Promise<T>): Promise<T> {
  const { source, destroy } = await sourceOf(bytes);
  try {
    return await read(source);
  } finally {
    await destroy();
  }
}

/** Length and byte sum: enough to show a fixture's bytes did not move. */
function fingerprint(bytes: Uint8Array): [length: number, sum: number] {
  return [bytes.length, bytes.reduce((sum, b) => sum + b, 0)];
}

describe('fixturePdf', () => {
  it('writes the same bytes as before pageLines for the options it had', () => {
    const gigBook = IMPORT_FIXTURES.gigBook.bytes();
    expect(new TextDecoder().decode(gigBook.slice(0, 8))).toBe('%PDF-1.4');
    // Recorded on the fixturePdf before `pageLines`.
    expect(fingerprint(gigBook)).toEqual([1656, 109043]);
    expect(fingerprint(IMPORT_FIXTURES.stLouisBlues.bytes())).toEqual([1269, 82720]);
    expect(fingerprint(IMPORT_FIXTURES.manySongs.bytes())).toEqual([3331, 214806]);
    expect(fingerprint(IMPORT_FIXTURES.wordExport.bytes())).toEqual([1064, 74452]);
  });

  it('writes pageLines on their own pages, beside an outline, and leaves a page with none blank', async () => {
    const bytes = fixturePdf({
      pages: 4,
      pageLines: [[{ text: 'First', x: 72, y: 700, size: 12 }], [], [{ text: 'Third', x: 72, y: 700, size: 12 }]],
      outline: [{ title: 'Third', page: 3 }],
    });
    const texts = await withSource(bytes, async (source) => {
      const pages: string[][] = [];
      for (let n = 1; n <= source.numPages; n += 1) pages.push((await source.pageText!(n)).items.map((i) => i.str));
      return pages;
    });
    expect(texts).toEqual([['First'], [], ['Third'], []]);
  });
});

describe('the song-start guesser on generated PDFs', () => {
  it('finds a song on every page of a songbook that numbers its pages', async () => {
    const fixture = SONGBOOK_FIXTURES.titledSongbook;
    expect(await withSource(fixture.bytes(), (s) => readSongStartGuesses(s, never))).toEqual({ starts: fixture.starts, from: 'pageText' });
  });

  it('finds three songs of two pages each: no title, the same title, a numbered second page', async () => {
    const fixture = SONGBOOK_FIXTURES.multiPageSongbook;
    expect(await withSource(fixture.bytes(), (s) => readSongStartGuesses(s, never))).toEqual({ starts: fixture.starts, from: 'pageText' });
  });

  it('reads a chord book\'s titles whole: the title, the key and "Chords"', async () => {
    const fixture = SONGBOOK_FIXTURES.catalogSongbook;
    expect(await withSource(fixture.bytes(), (s) => readSongStartGuesses(s, never))).toEqual({ starts: fixture.starts, from: 'pageText' });
  });

  it('takes the songs from a printed table of contents when their titles are body-sized (the text guesser finds none)', async () => {
    const fixture = SONGBOOK_FIXTURES.tocSongbook;
    expect(fixture.starts).toHaveLength(6);
    const read = await withSource(fixture.bytes(), async (s) => ({
      found: await readSongStartGuesses(s, never),
      summaries: await readPageSummaries(s, never),
    }));
    expect(read.found).toEqual({ starts: fixture.starts, from: 'contents' });
    // The text guesser alone finds fewer than two, so the table is what filled the list.
    expect(guessSongStarts(read.summaries!.pages).length).toBeLessThan(2);
  });

  it('reads a scan as no text and guesses nothing', async () => {
    const bytes = IMPORT_FIXTURES.scan.bytes();
    expect(await withSource(bytes, (s) => readPageSummaries(s, never))).toBeNull();
    expect(await withSource(IMPORT_FIXTURES.scan.bytes(), (s) => readSongStartGuesses(s, never))).toEqual({ starts: [], from: 'pageText' });
  });

  it('guesses nothing for six blank pages (the fixture of the hand-marking e2e)', async () => {
    expect(await withSource(IMPORT_FIXTURES.gigBook.bytes(), (s) => readSongStartGuesses(s, never))).toEqual({ starts: [], from: 'pageText' });
  });

  it('guesses nothing for a one-page chart', async () => {
    const bytes = IMPORT_FIXTURES.stLouisBlues.bytes();
    const read = await withSource(bytes, (s) => readPageSummaries(s, never));
    expect(read?.pages).toHaveLength(1);
    expect(read?.pages[0].hasText).toBe(true);
    expect(await withSource(IMPORT_FIXTURES.stLouisBlues.bytes(), (s) => readSongStartGuesses(s, never))).toEqual({ starts: [], from: 'pageText' });
  });
});
