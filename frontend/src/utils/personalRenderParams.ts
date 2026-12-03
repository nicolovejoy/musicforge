// The one builder for the personal render-param holder (#987). Every place that
// fills the holder (the profile context's effect, the Chart Options modal's
// synchronous update) calls this, so a fifth preference is added once.
import { layoutToOptions, LAYOUT_PARAM_NAMES, type ChartLayout, type RenderParams } from './chartLayout';

export interface PersonalRenderPrefs {
  printNoteNames?: boolean;
  multiMeasureChords?: boolean;
  chartLayout?: ChartLayout;
  hideLyrics?: boolean;
}

/** The personal params a render request carries: only names that are true. */
export function personalRenderParamsFrom(prefs: PersonalRenderPrefs): RenderParams {
  const params: RenderParams = {};
  if (prefs.printNoteNames) params.printNoteNames = true;
  if (prefs.multiMeasureChords) params.multiMeasureChords = true;
  if (prefs.chartLayout) {
    const options = layoutToOptions(prefs.chartLayout);
    for (const name of LAYOUT_PARAM_NAMES) {
      if (options[name]) params[name] = true;
    }
  }
  if (prefs.hideLyrics) params.hideLyrics = true;
  return params;
}
