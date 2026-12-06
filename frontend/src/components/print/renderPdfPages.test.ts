// #753: renderPdfPages draws each PDF page to a canvas at the print scale,
// turns it into a PNG object URL and releases the canvas before the next.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { printDpiScale } from './printSurfaceLogic';

const getDocument = vi.hoisted(() => vi.fn());
vi.mock('react-pdf', () => ({ pdfjs: { getDocument, GlobalWorkerOptions: {} } }));

import { renderPdfPages } from './renderPdfPages';

interface FakePage {
  getViewport: ReturnType<typeof vi.fn>;
  render: ReturnType<typeof vi.fn>;
  cleanup: ReturnType<typeof vi.fn>;
}

function fakePage(widthPt = 612, heightPt = 792, fail = false): FakePage {
  return {
    getViewport: vi.fn(({ scale }: { scale: number }) => ({ width: widthPt * scale, height: heightPt * scale, scale })),
    render: vi.fn(() => ({ promise: fail ? Promise.reject(new Error('render failed')) : Promise.resolve() })),
    cleanup: vi.fn(),
  };
}

function fakeDocument(pages: FakePage[]) {
  const doc = {
    numPages: pages.length,
    getPage: vi.fn(async (n: number) => pages[n - 1]),
  };
  const task = { promise: Promise.resolve(doc), destroy: vi.fn(async () => {}) };
  getDocument.mockReturnValue(task);
  return { doc, task };
}

interface FakeCanvas { width: number; height: number; toBlob: (cb: (b: Blob | null) => void, type?: string) => void; sizes: [number, number][]; type?: string }

function canvasFactory() {
  const made: FakeCanvas[] = [];
  /** Live canvases with non-zero size at the moment each new one is made. */
  const liveAtCreate: number[] = [];
  const create = () => {
    liveAtCreate.push(made.filter(c => c.width > 0 || c.height > 0).length);
    const c: FakeCanvas = {
      width: 0,
      height: 0,
      sizes: [],
      toBlob(cb, type) {
        c.sizes.push([c.width, c.height]);
        c.type = type;
        cb(new Blob(['png'], { type: 'image/png' }));
      },
    };
    made.push(c);
    return c as unknown as HTMLCanvasElement;
  };
  return { create, made, liveAtCreate };
}

let urlCount = 0;
const createObjectURL = vi.fn(() => `blob:page-${++urlCount}`);
const revokeObjectURL = vi.fn();

beforeEach(() => {
  urlCount = 0;
  getDocument.mockReset();
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
});

describe('renderPdfPages', () => {
  it('renders every page and returns one image per page with its size in points', async () => {
    const pages = [fakePage(), fakePage(792, 612), fakePage()];
    const { task } = fakeDocument(pages);
    const canvases = canvasFactory();
    const result = await renderPdfPages({ url: 'blob:https://app/doc' }, {
      createCanvas: canvases.create, createObjectURL, revokeObjectURL,
    });
    expect(getDocument).toHaveBeenCalledWith({ url: 'blob:https://app/doc' });
    expect(result).toEqual([
      { url: 'blob:page-1', widthPt: 612, heightPt: 792 },
      { url: 'blob:page-2', widthPt: 792, heightPt: 612 },
      { url: 'blob:page-3', widthPt: 612, heightPt: 792 },
    ]);
    expect(task.destroy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it('passes the dpi scale to pdf.js and sizes the canvas from that viewport', async () => {
    const page = fakePage();
    fakeDocument([page]);
    const canvases = canvasFactory();
    await renderPdfPages({ url: 'https://s3.example.com/chart.pdf' }, {
      dpi: 200, createCanvas: canvases.create, createObjectURL, revokeObjectURL,
    });
    expect(page.getViewport).toHaveBeenCalledWith({ scale: printDpiScale(200) });
    const call = page.render.mock.calls[0][0];
    expect(call.viewport.scale).toBeCloseTo(printDpiScale(200));
    expect(call.canvas).toBe(canvases.made[0]);
    expect(canvases.made[0].sizes).toEqual([[1700, 2200]]);
    expect(canvases.made[0].type).toBe('image/png');
  });

  it('releases each canvas before the next page is drawn', async () => {
    fakeDocument([fakePage(), fakePage(), fakePage(), fakePage()]);
    const canvases = canvasFactory();
    await renderPdfPages({ url: 'blob:x' }, { createCanvas: canvases.create, createObjectURL, revokeObjectURL });
    expect(canvases.made).toHaveLength(4);
    expect(canvases.liveAtCreate).toEqual([0, 0, 0, 0]);
    for (const c of canvases.made) {
      expect(c.width).toBe(0);
      expect(c.height).toBe(0);
    }
  });

  it('reports progress once the page count is known and after every page', async () => {
    fakeDocument([fakePage(), fakePage(), fakePage()]);
    const onProgress = vi.fn();
    await renderPdfPages({ url: 'blob:x' }, { onProgress, createCanvas: canvasFactory().create, createObjectURL, revokeObjectURL });
    expect(onProgress.mock.calls).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
  });

  it('on a failed page revokes the images already made, releases the canvas and rethrows', async () => {
    const pages = [fakePage(), fakePage(612, 792, true), fakePage()];
    const { task } = fakeDocument(pages);
    const canvases = canvasFactory();
    await expect(renderPdfPages({ url: 'blob:x' }, { createCanvas: canvases.create, createObjectURL, revokeObjectURL }))
      .rejects.toThrow('render failed');
    expect(revokeObjectURL.mock.calls.map(c => c[0])).toEqual(['blob:page-1']);
    expect(canvases.made.every(c => c.width === 0 && c.height === 0)).toBe(true);
    expect(pages[2].render).not.toHaveBeenCalled();
    expect(task.destroy).toHaveBeenCalledTimes(1);
  });

  it('stops between pages when aborted, revoking what it made', async () => {
    fakeDocument([fakePage(), fakePage(), fakePage()]);
    const controller = new AbortController();
    const onProgress = vi.fn((done: number) => { if (done === 1) controller.abort(); });
    await expect(renderPdfPages({ url: 'blob:x' }, {
      signal: controller.signal, onProgress, createCanvas: canvasFactory().create, createObjectURL, revokeObjectURL,
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:page-1');
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it('draws from a borrowed document without loading, destroying or cleaning it up', async () => {
    const pages = [fakePage(), fakePage()];
    const doc = { numPages: 2, getPage: vi.fn(async (n: number) => pages[n - 1]) };
    const destroy = vi.fn();
    const borrowed = { ...doc, destroy, cleanup: vi.fn() };
    const canvases = canvasFactory();
    const result = await renderPdfPages({ doc: borrowed as unknown as PDFDocumentProxy }, {
      createCanvas: canvases.create, createObjectURL, revokeObjectURL,
    });
    expect(getDocument).not.toHaveBeenCalled();
    expect(result.map(r => r.url)).toEqual(['blob:page-1', 'blob:page-2']);
    expect(destroy).not.toHaveBeenCalled();
    expect(borrowed.cleanup).not.toHaveBeenCalled();
    for (const page of pages) expect(page.cleanup).not.toHaveBeenCalled();
    expect(canvases.made.every(c => c.width === 0 && c.height === 0)).toBe(true);
  });

  it('cleans up each page of a document it loaded itself', async () => {
    const pages = [fakePage(), fakePage()];
    fakeDocument(pages);
    await renderPdfPages({ url: 'blob:x' }, { createCanvas: canvasFactory().create, createObjectURL, revokeObjectURL });
    for (const page of pages) expect(page.cleanup).toHaveBeenCalledTimes(1);
  });

  it('draws only the pages of a page range, reporting progress over those pages', async () => {
    const pages = [fakePage(), fakePage(), fakePage(), fakePage()];
    const { doc } = fakeDocument(pages);
    const onProgress = vi.fn();
    const result = await renderPdfPages({ url: 'blob:x' }, {
      pageRange: { first: 2, last: 3 }, onProgress, createCanvas: canvasFactory().create, createObjectURL, revokeObjectURL,
    });
    expect(doc.getPage.mock.calls.map(c => c[0])).toEqual([2, 3]);
    expect(result).toHaveLength(2);
    expect(pages[0].render).not.toHaveBeenCalled();
    expect(pages[3].render).not.toHaveBeenCalled();
    expect(onProgress.mock.calls).toEqual([[0, 2], [1, 2], [2, 2]]);
  });

  it('clamps a page range that runs past the end of the document', async () => {
    const pages = [fakePage(), fakePage(), fakePage(), fakePage()];
    const { doc } = fakeDocument(pages);
    await renderPdfPages({ url: 'blob:x' }, {
      pageRange: { first: 3, last: 9 }, createCanvas: canvasFactory().create, createObjectURL, revokeObjectURL,
    });
    expect(doc.getPage.mock.calls.map(c => c[0])).toEqual([3, 4]);
  });
});
