import { PNG } from 'pngjs';

/**
 * How much of a drawn BarStock sheet is ink (#856): the print is page images
 * now, so a blank one is the failure the iPad printed. Shared by the
 * rasteriser spike spec (barstock-raster) and the print spec.
 */

/** A channel at least this far below white is ink (the rasteriser's own test: a channel of 206 or less). */
export const INK_DROP = 48;
/** Not blank (WebKit can draw the image blank): at least this share of pixels not pure white. */
export const MIN_NON_WHITE_SHARE = 0.02;
/** And not just paper (#fffdf9): at least this share of pixels dark enough to be ink. */
export const MIN_INK_SHARE = 0.005;

/** The shares of `png` (or of its top-left `width` x `height`) not pure white, and dark enough to be ink. */
export function inkShares(png: PNG, width = png.width, height = png.height): { nonWhiteShare: number; inkShare: number } {
  let nonWhite = 0;
  let ink = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * png.width + x) * 4;
      const darkest = Math.min(png.data[i], png.data[i + 1], png.data[i + 2]);
      if (darkest < 255) nonWhite++;
      if (darkest < 255 - INK_DROP) ink++;
    }
  }
  const total = width * height;
  return { nonWhiteShare: nonWhite / total, inkShare: ink / total };
}

/** `inkShares` of a PNG's bytes. */
export function pngInkShares(bytes: Buffer): { nonWhiteShare: number; inkShare: number } {
  return inkShares(PNG.sync.read(bytes));
}
