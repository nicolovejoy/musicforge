/**
 * Barline style in the BarStock paged viewer (#667). Personal and
 * account-wide, like the text step (songbookTextStep.ts). The scroll viewer
 * keeps its boolean `showBarlines`; this reads it only as the fallback so an
 * account that never chose a style sees what it saw before.
 */
import type { BarlineStyle, BarstockDefaults } from '@/types/userProfile';

export type { BarlineStyle };

export const BARLINE_STYLES: readonly BarlineStyle[] = ['none', 'chords', 'full'];

export function isBarlineStyle(v: unknown): v is BarlineStyle {
  return typeof v === 'string' && (BARLINE_STYLES as readonly string[]).includes(v);
}

/** Ruled 2026-10-02: off carries across as `none`, on or unset as `full`. */
export function resolveBarlineStyle(defaults: BarstockDefaults | undefined): BarlineStyle {
  if (isBarlineStyle(defaults?.barlineStyle)) return defaults.barlineStyle;
  return defaults?.showBarlines === false ? 'none' : 'full';
}

/** `chords` and `full` have the same width, so both change wrapping. */
export function barlinesShown(style: BarlineStyle): boolean {
  return style !== 'none';
}
