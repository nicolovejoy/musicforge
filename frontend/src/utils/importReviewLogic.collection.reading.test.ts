// @vitest-environment node
// R13 end to end: a PDF with many songs whose page 1 carries text is titled by its own properties, else its file name.
import { describe, expect, it } from 'vitest';
import { fixturePdf } from '@/test/importPdfFixtures';
import { readAndGuess } from '@/services/importGuess';
import { readPdfForImport, type ImportGetDocument } from '@/services/pdfImportReading';
import { initialReview, reviewReducer } from './importReviewLogic';

const PAGE_ONE = [
  { text: 'Moonlight Serenade', x: 200, y: 732, size: 24, font: 'F1' as const },
  { text: 'Music by Glenn Miller', x: 380, y: 692, size: 12, font: 'F2' as const },
];
const OUTLINE = [
  { title: 'All of Me - C', page: 2 },
  { title: 'Wave', page: 7 },
];

async function readRow(fileName: string, info?: { Title?: string }) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const bytes = fixturePdf({ pages: 12, lines: PAGE_ONE, outline: OUTLINE, ...(info ? { info } : {}) });
  const file = new File([bytes as BlobPart], fileName, { type: 'application/pdf' });
  const result = await readAndGuess(file, { catalog: new Map() }, {
    read: (f) => readPdfForImport(f, { getDocument: getDocument as unknown as ImportGetDocument }),
  });
  const state = initialReview([file], 'C');
  return reviewReducer(state, { type: 'READ', id: 'row-0', ...result, held: [] }).rows[0];
}

describe('a collection row read from a PDF whose page 1 has text', () => {
  it('is titled by the properties, not by page 1', async () => {
    const row = await readRow('scan0042.pdf', { Title: 'Real Book Vol 1' });
    expect(row.collection?.entries).toHaveLength(2);
    expect(row.draft.title).toBe('Real Book Vol 1');
  });

  it('is titled by the file name when the properties have none', async () => {
    const row = await readRow('Standards Vol 1.pdf');
    expect(row.collection?.entries).toHaveLength(2);
    expect(row.draft.title).toBe('Standards Vol 1');
  });
});
