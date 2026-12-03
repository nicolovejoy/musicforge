// Reader-facing copy for renderChart (render on device, Task 2.9).

/** Shown once per session when a chart the engine would have drawn goes to the server instead. */
export const RENDER_FALLBACK_NOTICE = 'Rendering on the server for now.';

/** A chart neither the engine nor the server can draw for this person right now. */
export const CHART_UNAVAILABLE_HERE = "This chart can't be shown on this device right now.";

/**
 * Off the render switch, the server declined to draw a person's own LilyPond
 * file (403 from the ly_source render route). A plain notice, not an error.
 */
export const OWN_LILYPOND_NOT_AVAILABLE_YET = 'Your own LilyPond charts are not available yet.';
