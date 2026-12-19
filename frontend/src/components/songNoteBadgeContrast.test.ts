import { describe, it, expect } from 'vitest';
import { AA_LARGE, AA_NORMAL, composite, contrastRatio, parseColor, type Rgba } from '@/utils/contrast';
import {
  VIEWER_MENU_SURFACE,
  VIEWER_PILL_INK,
  VIEWER_PILL_SURFACE_ALPHA,
} from '@/utils/viewerToolbarLogic';

/**
 * The song note badge's ink, the same in both viewers: ember (`VIEWER_PILL_INK`)
 * on the card (`VIEWER_MENU_SURFACE`) and on the mark (`VIEWER_PILL_SURFACE`).
 * Both surfaces are translucent white, so each is measured over black, the
 * worst ground either chart can put under it.
 *
 * The card's note text is small and not bold: AA_NORMAL (4.5:1). The mark is a
 * glyph alone: the 3:1 floor.
 */
const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };
const INK = parseColor(VIEWER_PILL_INK)!;

function menuSurfaceAlpha(): number {
  const match = /bg-white\/(\d+)/.exec(VIEWER_MENU_SURFACE);
  if (!match) throw new Error(`VIEWER_MENU_SURFACE has no white fill: ${VIEWER_MENU_SURFACE}`);
  return Number(match[1]) / 100;
}

describe('the song note badge reads over any chart', () => {
  it('the note text on the card clears AA over black', () => {
    expect(menuSurfaceAlpha()).toBe(0.95);
    const card = composite({ ...WHITE, a: menuSurfaceAlpha() }, BLACK);
    const ratio = contrastRatio(INK, card);
    expect(ratio, `ember on the card over black measured ${ratio.toFixed(2)}:1`)
      .toBeGreaterThanOrEqual(AA_NORMAL);
  });

  it('the mark’s glyph clears 3:1 over black', () => {
    const mark = composite({ ...WHITE, a: VIEWER_PILL_SURFACE_ALPHA }, BLACK);
    const ratio = contrastRatio(INK, mark);
    expect(ratio, `ember on the mark over black measured ${ratio.toFixed(2)}:1`)
      .toBeGreaterThanOrEqual(AA_LARGE);
  });
});
