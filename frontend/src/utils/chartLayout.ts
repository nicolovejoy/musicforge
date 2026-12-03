// The chart layout level (#987): one of three named levels a player picks,
// stored as three boolean render options that Eric's LilyPond sources read.
// The level is a UI concept; the three keys are the wire shape.

export type ChartLayout = 'spacious' | 'compact' | 'extraCompact';

export const LAYOUT_PARAM_NAMES = ['noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks'] as const;

export type LayoutParamName = (typeof LAYOUT_PARAM_NAMES)[number];

export type RenderParams = Record<string, string | boolean>;

/** All three keys, each true or false. */
export function layoutToOptions(level: ChartLayout): Record<LayoutParamName, boolean> {
  switch (level) {
    case 'spacious':
      return { noManualBreaks: false, noManualPageBreaks: false, noSectionBreaks: false };
    case 'compact':
      return { noManualBreaks: true, noManualPageBreaks: true, noSectionBreaks: false };
    case 'extraCompact':
      return { noManualBreaks: true, noManualPageBreaks: true, noSectionBreaks: true };
  }
}

/** undefined when none of the three keys is present (no explicit choice).
 *  Tolerant read: only the boolean `true` counts as true. */
export function layoutFromOptions(options: RenderParams | undefined): ChartLayout | undefined {
  if (!options) return undefined;
  if (!LAYOUT_PARAM_NAMES.some((name) => options[name] !== undefined)) return undefined;
  if (options.noSectionBreaks === true) return 'extraCompact';
  if (options.noManualBreaks === true || options.noManualPageBreaks === true) return 'compact';
  return 'spacious';
}

/** The level a chart is drawn at: its own explicit choice, else the player's preference. */
export function resolveLayout(options: RenderParams | undefined, preference: ChartLayout): ChartLayout {
  return layoutFromOptions(options) ?? preference;
}

/** The names that exist at both levels: the three layout names and hideLyrics. */
export const TWO_LEVEL_PARAM_NAMES: readonly string[] = [...LAYOUT_PARAM_NAMES, 'hideLyrics'];

/** Personal under chart. A chart holding any layout key replaces the personal layout whole.
 *  After the merge, each two-level name whose value is not `true` is removed, so an
 *  explicit Spacious and an untouched chart send the same request. Pure: neither
 *  argument is changed. */
export function mergeRenderParams(personal: RenderParams, chart: RenderParams | undefined): RenderParams {
  const merged: RenderParams = { ...personal };
  if (chart && LAYOUT_PARAM_NAMES.some((name) => chart[name] !== undefined)) {
    for (const name of LAYOUT_PARAM_NAMES) delete merged[name];
  }
  for (const [name, value] of Object.entries(chart ?? {})) {
    if (value !== undefined) merged[name] = value;
  }
  for (const name of TWO_LEVEL_PARAM_NAMES) {
    if (merged[name] !== true) delete merged[name];
  }
  return merged;
}
