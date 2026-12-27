/**
 * Pure fit ladder for a chord-lyric line whose lyric fragments may overflow
 * their slots at large font (#129). Wrapping mid-performance is hard to read
 * (Nico), so the ladder is: keep one line and shrink the whole line's lyric
 * font uniformly (floor 0.6x), then clip a few trailing letters, and only
 * wrap as a last resort.
 *
 * Port of the retired iOS app's BarstockLineFit.swift, generalized to per-slot widths (slots
 * vary with the spacing blend; the iOS slots were uniform). Widths are
 * measured by the caller at the line's NOMINAL lyric font; the returned
 * scale multiplies that font.
 */

export type LineFitMode = 'natural' | 'scaled' | 'scaledClipped' | 'scaledWrapped';

export interface LineFit {
  mode: LineFitMode;
  /** Lyric font multiplier (minScale…1). */
  scale: number;
}

export interface SlotMeasurement {
  /** Rendered width of the lyric fragment at nominal font, unwrapped. */
  fragmentWidth: number;
  /** Width available to that fragment (its slot). */
  slotWidth: number;
  /** Character count of the fragment — sizes the clip allowance. */
  charCount: number;
}

const MIN_SCALE = 0.6;
/** Max overflow we accept losing to a tail clip: ~4 characters at the floor. */
const CLIP_ALLOWANCE_CHARS = 4;

export function fitLyricLine(slots: SlotMeasurement[], minScale: number = MIN_SCALE): LineFit {
  let worst: SlotMeasurement | null = null;
  let maxRatio = 1;
  for (const s of slots) {
    if (s.fragmentWidth <= 0 || s.slotWidth <= 0) continue;
    const ratio = s.fragmentWidth / s.slotWidth;
    if (ratio > maxRatio) {
      maxRatio = ratio;
      worst = s;
    }
  }
  if (!worst) return { mode: 'natural', scale: 1 };

  const neededScale = 1 / maxRatio;
  if (neededScale >= minScale) return { mode: 'scaled', scale: neededScale };

  const overflowAtFloor = worst.fragmentWidth * minScale - worst.slotWidth;
  const charWidth = worst.charCount > 0 ? worst.fragmentWidth / worst.charCount : 0;
  const clipAllowance = CLIP_ALLOWANCE_CHARS * charWidth * minScale;
  return overflowAtFloor <= clipAllowance
    ? { mode: 'scaledClipped', scale: minScale }
    : { mode: 'scaledWrapped', scale: minScale };
}
