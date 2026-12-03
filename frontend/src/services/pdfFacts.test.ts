// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { sha256Hex } from '@/utils/bundleHash';

const pdfjs = vi.hoisted(() => ({
  getDocument: vi.fn(),
  GlobalWorkerOptions: { workerSrc: 'set' } as { workerSrc: string },
}));
vi.mock('pdfjs-dist', () => pdfjs);

import { countPdfPages, readPdfFacts } from './pdfFacts';

describe('countPdfPages', () => {
  beforeEach(() => pdfjs.getDocument.mockReset());

  it('gives the page count and destroys the document', async () => {
    const destroy = vi.fn(async () => undefined);
    pdfjs.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 4, destroy }) });
    expect(await countPdfPages(new Blob([new Uint8Array([1, 2, 3])]))).toBe(4);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('is null when the document will not open', async () => {
    pdfjs.getDocument.mockReturnValue({ promise: Promise.reject(new Error('bad pdf')) });
    expect(await countPdfPages(new Blob([new Uint8Array([1])]))).toBeNull();
  });
});

describe('readPdfFacts', () => {
  const bytes = new Uint8Array([37, 80, 68, 70, 45]);

  it('gives the hash and the page count', async () => {
    const facts = await readPdfFacts(new Blob([bytes]), { countPages: async () => 3 });
    expect(facts).toEqual({ sha256: await sha256Hex(bytes), pages: 3 });
  });

  it('gives null pages and still resolves when counting rejects', async () => {
    const facts = await readPdfFacts(new Blob([bytes]), { countPages: async () => { throw new Error('boom'); } });
    expect(facts).toEqual({ sha256: await sha256Hex(bytes), pages: null });
  });
});
