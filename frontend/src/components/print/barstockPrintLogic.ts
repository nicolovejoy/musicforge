/**
 * #856: the parts of BarStock Print as page images (useBarstockPrint) that
 * need no DOM. The sheet is drawn to a PNG at PRINT_DPI (rasterizeSheet.ts)
 * and printed down the PDF chart's path (PrintImagePages).
 */
import { printGeometry, type PrintOrientation } from '@/lib/songbookGeometry';
import { PRINT_DPI } from './printSurfaceLogic';
import { rasterCanvasSize } from './rasterizeSheet';

/**
 * The pixel size of one printed sheet's image: the sheet is the area inside
 * the page margin (`printGeometry`: 7.5 x 10in portrait, 10 x 7.5in
 * landscape), each css px drawn at `dpi / 96`. Only the e2e reads it
 * (barstock-print.spec.ts): kept here, unit-tested, so its expected image
 * size comes from the geometry and dpi the print draws with (#862).
 */
export function printSheetImageSize(orientation: PrintOrientation, dpi: number = PRINT_DPI): { width: number; height: number } {
  const g = printGeometry(orientation);
  return rasterCanvasSize(g.pageWidth, g.pageHeight, dpi);
}

/**
 * Resolves when `promise` settles or after `ms`, whichever is first, and
 * never rejects. For `document.fonts.ready`: the sheet uses system fonts
 * only, but `fonts.ready` also waits on the app's one web font, and in
 * WebKit under load that load has stalled past a test's timeout (#856 spike).
 */
export function settledWithin(promise: Promise<unknown> | undefined, ms: number): Promise<void> {
  if (!promise) return Promise.resolve();
  return new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms);
    const done = () => { clearTimeout(timer); resolve(); };
    promise.then(done, done);
  });
}
