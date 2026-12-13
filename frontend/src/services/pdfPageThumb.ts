// The contents editor's page thumbnails: open the whole PDF from the blob URL
// the caller holds and draw single pages on the device, small. Nothing leaves
// the device. A page is drawn only while its row is near the viewport; a draw
// that is cancelled stops and frees what it held. pdf.js is loaded when a PDF
// is opened, not with this module, as pdfImportReading.ts does.
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import type { FirstPageText } from '@/utils/pageTextGuessLogic';
import { pageTextOf, type ImportPdfPage } from './pdfImportReading';

export interface ThumbDoc {
  numPages: number;
  pageSize(n: number): Promise<{ widthPt: number; heightPt: number }>;
  /** Page n's text runs, for the song-start guesser. Absent on a document that cannot give text (test fakes). */
  pageText?(n: number): Promise<FirstPageText>;
  destroy(): Promise<void>;
}

/** The pdfjs document behind each ThumbDoc, so the public shape stays small and a test can fake it. */
const proxies = new WeakMap<ThumbDoc, PDFDocumentProxy>();

/** Opens the PDF at `pdfUrl` (a `blob:` URL). Rejects when pdfjs cannot read it. */
export async function loadThumbDoc(pdfUrl: string): Promise<ThumbDoc> {
  const { pdfjs } = await import('react-pdf');
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  }
  const task = pdfjs.getDocument({ url: pdfUrl });
  let proxy: PDFDocumentProxy;
  try {
    proxy = await task.promise;
  } catch (err) {
    void task.destroy();
    throw err;
  }
  const doc: ThumbDoc = {
    numPages: proxy.numPages,
    async pageSize(n) {
      const page = await proxy.getPage(n);
      try {
        const view = page.getViewport({ scale: 1 });
        return { widthPt: view.width, heightPt: view.height };
      } finally {
        page.cleanup();
      }
    },
    async pageText(n) {
      const page = await proxy.getPage(n);
      try {
        return await pageTextOf(page as unknown as ImportPdfPage);
      } finally {
        page.cleanup();
      }
    },
    destroy: () => task.destroy(),
  };
  proxies.set(doc, proxy);
  return doc;
}

/**
 * Draws page `page` of `doc` into `canvas`, `cssWidth` CSS pixels wide at `dpr` device pixels per CSS pixel.
 * `done` resolves when the page is drawn, or at once when `cancel()` stopped it; it rejects when the page cannot be drawn.
 */
export function drawPageThumb(
  doc: ThumbDoc, page: number, canvas: HTMLCanvasElement, cssWidth: number, dpr: number,
): { done: Promise<void>; cancel(): void } {
  let cancelled = false;
  let render: RenderTask | null = null;
  const done = (async () => {
    const proxy = proxies.get(doc);
    if (!proxy) throw new Error('not a document of loadThumbDoc');
    const pdfPage = await proxy.getPage(page);
    try {
      if (cancelled) return;
      const base = pdfPage.getViewport({ scale: 1 });
      const viewport = pdfPage.getViewport({ scale: (cssWidth * dpr) / base.width });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${Math.round(viewport.height / dpr)}px`;
      render = pdfPage.render({ canvas, viewport });
      await render.promise;
    } catch (err) {
      // A cancelled render rejects with RenderingCancelledException: that is not a failure.
      if (!cancelled) throw err;
    } finally {
      pdfPage.cleanup();
    }
  })();
  return {
    done,
    cancel() {
      cancelled = true;
      render?.cancel();
    },
  };
}
