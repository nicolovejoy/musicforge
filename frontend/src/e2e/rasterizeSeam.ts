import { IS_E2E } from './seam';
import { rasterizeElements } from '@/components/print/rasterizeSheet';

/**
 * #856 e2e seam: `e2e/barstock-raster.spec.ts` calls the BarStock sheet
 * rasteriser on the sheet the viewer is showing and compares the image to a
 * screenshot. Installed only under `vite --mode e2e`: `IS_E2E` is a
 * compile-time `false` in every real build (seam.ts), so the body below and
 * the global are dead-code-eliminated and no production page carries it.
 */
export interface E2eRasterizeWindow {
  __e2eRasterize?: typeof rasterizeElements;
}

export function installE2eRasterize(): void {
  if (!IS_E2E) return;
  (window as unknown as E2eRasterizeWindow).__e2eRasterize = rasterizeElements;
}
