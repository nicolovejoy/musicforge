import * as pdfjs from 'pdfjs-dist';
import type { CropBounds } from '@/types/pdf';
import { cropFromRaster } from './cropLogic';

// 72 dpi x 0.5 = the 36 dpi raster crop_detector measures.
const RENDER_SCALE = 0.5;

/** Measure page 1's crop in the browser. Null on any failure (fail-soft, as app.py:2650-2652). */
export async function measureCrop(pdf: Uint8Array): Promise<CropBounds | null> {
  try {
    if (!pdfjs.GlobalWorkerOptions.workerSrc) {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();
    }
    const doc = await pdfjs.getDocument({ data: pdf.slice() }).promise;
    try {
      const page = await doc.getPage(1);
      const viewport = page.getViewport({ scale: RENDER_SCALE });
      const width = Math.floor(viewport.width);
      const height = Math.floor(viewport.height);
      const canvas: OffscreenCanvas | HTMLCanvasElement =
        typeof OffscreenCanvas !== 'undefined'
          ? new OffscreenCanvas(width, height)
          : Object.assign(document.createElement('canvas'), { width, height });
      const ctx = canvas.getContext('2d') as
        | OffscreenCanvasRenderingContext2D
        | CanvasRenderingContext2D
        | null;
      if (!ctx) return null;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
      await page.render({
        canvas: canvas as HTMLCanvasElement,
        canvasContext: ctx as CanvasRenderingContext2D,
        viewport,
      }).promise;
      const { data } = ctx.getImageData(0, 0, width, height);
      return cropFromRaster(data, width, height);
    } finally {
      void doc.destroy();
    }
  } catch {
    return null;
  }
}
