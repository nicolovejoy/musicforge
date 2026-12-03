// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { guessFromFirstPage, pageHasText } from '@/utils/pageTextGuessLogic';
import { IMPORT_FIXTURES } from '@/test/importPdfFixtures';
import { readPdfForImport, type ImportGetDocument, type ImportPdfDoc } from './pdfImportReading';

async function legacyGetDocument(): Promise<ImportGetDocument> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return getDocument as unknown as ImportGetDocument;
}

async function read(fixture: keyof typeof IMPORT_FIXTURES) {
  const getDocument = await legacyGetDocument();
  return readPdfForImport(new Blob([IMPORT_FIXTURES[fixture].bytes() as BlobPart]), { getDocument });
}

const HEX64 = /^[0-9a-f]{64}$/;

describe('readPdfForImport', () => {
  it('reads St Louis Blues: pages, no properties, page size, a title run and its guess', async () => {
    const reading = await read('stLouisBlues');
    expect(reading.pages).toBe(1);
    expect(reading.info).toEqual({});
    expect(reading.sha256).toMatch(HEX64);
    const page = reading.firstPage;
    expect(page).not.toBeNull();
    expect(page!.width).toBe(612);
    expect(page!.height).toBe(792);
    const title = page!.items.find((i) => i.str === 'St. Louis Blues');
    expect(title).toBeDefined();
    expect(title!.x).toBeCloseTo(200, 2);
    expect(title!.top).toBeCloseTo(60, 2);
    expect(title!.size).toBeCloseTo(24, 2);
    const c7 = page!.items.find((i) => i.str === 'C7');
    const d7 = page!.items.find((i) => i.str === 'D7');
    expect(c7!.font).toBe(d7!.font);
    expect(c7!.font).not.toBe(title!.font);
    expect(guessFromFirstPage(page!)).toEqual({
      title: { value: 'St. Louis Blues', source: 'pageTop' },
      composer: { value: 'W. C. Handy', source: 'pageCredit' },
      pageKey: { value: 'g', source: 'pageChords' },
    });
  });

  it("reads After You've Gone: its page guess", async () => {
    const reading = await read('afterYouveGone');
    expect(reading.sha256).toMatch(HEX64);
    expect(guessFromFirstPage(reading.firstPage!)).toEqual({
      title: { value: "After You've Gone", source: 'pageTop' },
      composer: { value: 'Turner Layton', source: 'pageCredit', label: 'Music by' },
      pageKey: { value: 'c', source: 'pageChords' },
      writtenFor: { value: 'Bb', source: 'pageTop' },
    });
  });

  it('reads the properties of a file with no text', async () => {
    const reading = await read('avalon');
    expect(reading.info).toEqual({ title: 'Avalon', author: 'Al Jolson, Vincent Rose' });
    expect(pageHasText(reading.firstPage)).toBe(false);
    expect(reading.sha256).toMatch(HEX64);
  });

  it('reads a scan: three pages and no text runs', async () => {
    const reading = await read('scan');
    expect(reading.pages).toBe(3);
    expect(reading.firstPage!.items).toEqual([]);
  });

  it('reads the properties and text of a Word export', async () => {
    const reading = await read('wordExport');
    expect(reading.info).toEqual({ title: 'Microsoft Word - careless love.docx', author: 'Administrator' });
    expect(reading.firstPage!.items.map((i) => i.str)).toContain('CARELESS LOVE');
  });

  it('hashes the file bytes: the same bytes give the same hash, other bytes another', async () => {
    const a = await read('stLouisBlues');
    const b = await read('stLouisBlues');
    const c = await read('afterYouveGone');
    expect(a.sha256).toMatch(HEX64);
    expect(a.sha256).toBe(b.sha256);
    expect(c.sha256).not.toBe(a.sha256);
  });

  it('gives nothing for a file that is not a PDF, but still its hash', async () => {
    const getDocument = await legacyGetDocument();
    const reading = await readPdfForImport(new Blob(['not a pdf']), { getDocument });
    expect(reading).toEqual({ pages: null, info: {}, firstPage: null, sha256: expect.stringMatching(HEX64) });
  });

  it('gives up on a document that never opens, and destroys it', async () => {
    const destroy = vi.fn(() => Promise.resolve());
    const getDocument: ImportGetDocument = () => ({ promise: new Promise<ImportPdfDoc>(() => {}), destroy });
    const reading = await readPdfForImport(new Blob(['x']), { getDocument, timeoutMs: 20 });
    expect(reading).toEqual({ pages: null, info: {}, firstPage: null, sha256: expect.stringMatching(HEX64) });
    expect(destroy).toHaveBeenCalled();
  });

  it('keeps the page count when page 1 cannot be read, and destroys the document', async () => {
    const destroy = vi.fn(() => Promise.resolve());
    const doc: ImportPdfDoc = {
      numPages: 4,
      getMetadata: () => Promise.resolve({ info: { Title: 'Wave', Author: '' } }),
      getPage: () => Promise.reject(new Error('bad page')),
    };
    const getDocument: ImportGetDocument = () => ({ promise: Promise.resolve(doc), destroy });
    const reading = await readPdfForImport(new Blob(['x']), { getDocument });
    expect(reading.pages).toBe(4);
    expect(reading.info).toEqual({ title: 'Wave' });
    expect(reading.firstPage).toBeNull();
    expect(destroy).toHaveBeenCalled();
  });

  it('gives up on a page whose text never comes, keeping the page count, and destroys the document', async () => {
    const destroy = vi.fn(() => new Promise<void>(() => {})); // a destroy that never settles is not awaited
    const doc: ImportPdfDoc = {
      numPages: 4,
      getMetadata: () => Promise.resolve({ info: { Title: 'Wave' } }),
      getPage: () => Promise.resolve({ view: [0, 0, 612, 792], getTextContent: () => new Promise(() => {}) }),
    };
    const getDocument: ImportGetDocument = () => ({ promise: Promise.resolve(doc), destroy });
    const started = Date.now();
    const reading = await readPdfForImport(new Blob(['x']), { getDocument, timeoutMs: 50 });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(reading.pages).toBe(4);
    expect(reading.info).toEqual({});
    expect(reading.firstPage).toBeNull();
    expect(reading.sha256 === null || HEX64.test(reading.sha256)).toBe(true);
    expect(destroy).toHaveBeenCalled();
  });

  it('gives up when pdfjs itself never loads', async () => {
    const loadGetDocument = vi.fn(() => new Promise<ImportGetDocument>(() => {}));
    const started = Date.now();
    const reading = await readPdfForImport(new Blob(['x']), { loadGetDocument, timeoutMs: 50 });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(loadGetDocument).toHaveBeenCalled();
    expect(reading.pages).toBeNull();
    expect(reading.info).toEqual({});
    expect(reading.firstPage).toBeNull();
  });

  it('gives empty properties when the metadata cannot be read', async () => {
    const destroy = vi.fn(() => Promise.resolve());
    const doc: ImportPdfDoc = {
      numPages: 2,
      getMetadata: () => Promise.reject(new Error('no metadata')),
      getPage: () =>
        Promise.resolve({ view: [0, 0, 612, 792], getTextContent: () => Promise.resolve({ items: [] }) }),
    };
    const getDocument: ImportGetDocument = () => ({ promise: Promise.resolve(doc), destroy });
    const reading = await readPdfForImport(new Blob(['x']), { getDocument });
    expect(reading.pages).toBe(2);
    expect(reading.info).toEqual({});
    expect(reading.firstPage).toEqual({ width: 612, height: 792, items: [] });
    expect(destroy).toHaveBeenCalled();
  });
});
