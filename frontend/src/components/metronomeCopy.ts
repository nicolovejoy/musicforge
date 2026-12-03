/** Reader-facing text for the metronome panel's "preview on chart open" block.
 *  Moved verbatim from the Settings "Metronome Options" sheet. */
export const PREVIEW_ON_OPEN_HEADING = 'Preview on chart open';

export const PREVIEW_ON_OPEN_HELP =
  "Plays a few measures at the song's tempo when a chart opens, then stops. Tap play during it to keep going.";

export const PREVIEW_AUDIO_LABEL = 'Audio';
export const PREVIEW_VISUAL_LABEL = 'Visual';
export const PREVIEW_MEASURES_CAPTION = 'Measures';

/** Accessible names for the preview controls (the visible labels are shorter). */
export const PREVIEW_AUDIO_ARIA_LABEL = 'Preview audio';
export const PREVIEW_VISUAL_ARIA_LABEL = 'Preview visual';
export const previewMeasuresAriaLabel = (measures: number): string => `Preview measures ${measures}`;
