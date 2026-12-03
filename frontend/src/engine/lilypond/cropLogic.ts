import type { CropBounds } from '@/types/pdf';

export interface CropRasterOptions {
  threshold: number;
  step: number;
  scale: number;
  padding: number;
}

/** Mirrors crop_detector.detect_content_bounds_fast (36 dpi raster, threshold 250, stride 4, x2, 20 pt padding). */
export const SERVER_CROP_OPTIONS: CropRasterOptions = { threshold: 250, step: 4, scale: 2, padding: 20 };

const round1 = (n: number) => Math.round(n * 10) / 10;

/** RGBA samples of page 1 at 36 dpi; returns trims in PDF points as crop_detector does. */
export function cropFromRaster(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  opts: CropRasterOptions = SERVER_CROP_OPTIONS,
): CropBounds {
  const { threshold, step, scale, padding } = opts;
  const dark = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return rgba[i] < threshold || rgba[i + 1] < threshold || rgba[i + 2] < threshold;
  };
  const rowHas = (y: number) => {
    for (let x = 0; x < width; x += step) if (dark(x, y)) return true;
    return false;
  };
  const colHas = (x: number) => {
    for (let y = 0; y < height; y += step) if (dark(x, y)) return true;
    return false;
  };

  let top = 0;
  for (let y = 0; y < height; y++) if (rowHas(y)) { top = y; break; }
  let bottom = 0;
  for (let y = height - 1; y >= 0; y--) if (rowHas(y)) { bottom = height - 1 - y; break; }
  let left = 0;
  for (let x = 0; x < width; x++) if (colHas(x)) { left = x; break; }
  let right = 0;
  for (let x = width - 1; x >= 0; x--) if (colHas(x)) { right = width - 1 - x; break; }

  const pt = (trim: number) => round1(Math.max(0, trim * scale - padding));
  return { top: pt(top), bottom: pt(bottom), left: pt(left), right: pt(right) };
}
