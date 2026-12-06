/**
 * #753: rasterise a PDF for the print surface.
 *
 * Draws each page of a PDF to a canvas at the print dpi and turns the canvas
 * into a PNG object URL. The source is the document react-pdf already loaded
 * for the viewer when there is one (`{ doc }`): a generated chart's S3 URL is
 * presigned for 15 minutes, so re-fetching it after a long play would fail.
 * That document is borrowed — never destroyed or cleaned up here. Only when
 * no document is held does it load `{ url }` itself (an S3 or `blob:` URL)
 * and destroy what it loaded. One canvas is alive at a time: at 200 dpi
 * a letter page is ~1700 x 2200 px, so each canvas is released (sized to 0)
 * before the next page is drawn. The caller owns the returned URLs and
 * revokes them (the print surface does, on close); on failure or abort this
 * function revokes whatever it already made.
 */
import { pdfjs } from 'react-pdf';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PRINT_DPI, printRenderScale } from './printSurfaceLogic';
import { docPageOf, rangePageCount } from '../pdfViewerLogic';
import type { PageRange } from '@/types/chartRef';

export interface PrintPageImage {
  /** Object URL of the page's PNG. */
  url: string;
  /** The page's own size in PDF points (rotation applied), for orientation. */
  widthPt: number;
  heightPt: number;
}

/** What to print: the viewer's loaded document (borrowed), or a URL to load. */
export type PdfPrintSource = { doc: PDFDocumentProxy } | { url: string };

export interface RenderPdfPagesOptions {
  dpi?: number;
  /** Called with (0, total) once the document opens, then after every page. */
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
  /** One song of a PDF with many songs: draw only these pages (clamped to the document's end). */
  pageRange?: PageRange;
  /** Seams for tests. */
  createCanvas?: () => HTMLCanvasElement;
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
}

function abortError(): Error {
  const err = new Error('Print preparation was cancelled');
  err.name = 'AbortError';
  return err;
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Could not encode the page image'))), 'image/png');
  });
}

export async function renderPdfPages(source: PdfPrintSource, options: RenderPdfPagesOptions = {}): Promise<PrintPageImage[]> {
  const {
    dpi = PRINT_DPI,
    onProgress,
    signal,
    pageRange,
    createCanvas = () => document.createElement('canvas'),
    createObjectURL = blob => URL.createObjectURL(blob),
    revokeObjectURL = url => URL.revokeObjectURL(url),
  } = options;

  const images: PrintPageImage[] = [];
  const task = 'doc' in source ? null : pdfjs.getDocument({ url: source.url });
  const owned = task !== null;
  try {
    const doc = task ? await task.promise : (source as { doc: PDFDocumentProxy }).doc;
    const total = rangePageCount(pageRange, doc.numPages);
    onProgress?.(0, total);
    for (let n = 1; n <= total; n++) {
      if (signal?.aborted) throw abortError();
      const page = await doc.getPage(docPageOf(pageRange, n));
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: printRenderScale(base.width, base.height, dpi) });
      const canvas = createCanvas();
      try {
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        await page.render({ canvas, viewport }).promise;
        const blob = await canvasToPng(canvas);
        images.push({ url: createObjectURL(blob), widthPt: base.width, heightPt: base.height });
      } finally {
        // Release the backing store now, not at GC: never N live canvases.
        canvas.width = 0;
        canvas.height = 0;
        // A borrowed page is the one the viewer is showing: leave its resources alone.
        if (owned) page.cleanup();
      }
      onProgress?.(n, total);
    }
    if (signal?.aborted) throw abortError();
    return images;
  } catch (err) {
    for (const img of images) revokeObjectURL(img.url);
    throw err;
  } finally {
    if (task) void task.destroy();
  }
}
