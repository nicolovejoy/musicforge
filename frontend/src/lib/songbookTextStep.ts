/**
 * Text size in the BarStock paged viewer (spec decisions 4 and 10).
 *
 * Auto-fit picks the size at which a chart fits its page. The reader's text
 * size is a step relative to that choice, the same on every chart: "one step
 * larger" means larger than whatever auto-fit chose. A larger step produces
 * more pages; it never scrolls.
 */
import type { BarstockDefaults } from '@/types/userProfile';

export const TEXT_STEP_MIN = -1;
export const TEXT_STEP_MAX = 3;
export const TEXT_STEP_DEFAULT = 0;
/** Close to the ratio between the fit ladder's own steps (1 / 0.85). */
export const TEXT_STEP_FACTOR = 1.15;

export function clampTextStep(n: unknown): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return TEXT_STEP_DEFAULT;
  return Math.max(TEXT_STEP_MIN, Math.min(TEXT_STEP_MAX, Math.round(n)));
}

export function textStepFactor(step: number): number {
  return TEXT_STEP_FACTOR ** clampTextStep(step);
}

export function textStepLabel(step: number): string {
  const s = clampTextStep(step);
  if (s === 0) return 'Auto';
  return s > 0 ? `+${s}` : `−${Math.abs(s)}`;
}

export function resolvePageTextStep(defaults: BarstockDefaults | undefined): number {
  return clampTextStep(defaults?.pageTextStep);
}
