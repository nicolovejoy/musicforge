/**
 * #660 — landscape split view: chart on the left, a docked panel on the right.
 *
 * In landscape, on a viewport wide enough, opening the metronome or Chart
 * Options splits the screen instead of floating a panel over the chart. These
 * are the decisions (spec `docs/superpowers/specs/2026-10-01-landscape-side-panel.md`,
 * ruled 2026-10-03); the viewers and the panels only wire them up.
 */

/** Ruling 1: split only when landscape AND at least this wide. A 420px panel
 *  beside a letter page fitted to an iPad's landscape height fits an 11-inch
 *  iPad (1180px) with room and a 1024px iPad with about 14px to spare. */
export const SPLIT_MIN_VIEWPORT_WIDTH = 1000;

/** The docked column's width: the metronome panel's existing 420px. */
export const SPLIT_PANEL_WIDTH = 420;

/** The surfaces that dock. Everything else keeps floating. */
export type SplitSurface = 'metronome' | 'chart-options';

/** Whether the viewport is one the split applies to, regardless of what is open. */
export function splitViewportFits(viewportW: number, viewportH: number): boolean {
  if (!Number.isFinite(viewportW) || !Number.isFinite(viewportH)) return false;
  return viewportW > viewportH && viewportW >= SPLIT_MIN_VIEWPORT_WIDTH;
}

export interface SplitLayout {
  /** True while a dockable surface is open on a viewport that fits. */
  split: boolean;
  /** 0 when not split. */
  panelWidth: number;
  /** The chart's region: the whole viewport when not split. */
  chartWidth: number;
}

/** The layout for a viewport and whichever dockable surface is open (null: none). */
export function splitLayout(viewportW: number, viewportH: number, open: SplitSurface | null): SplitLayout {
  const split = open !== null && splitViewportFits(viewportW, viewportH);
  const panelWidth = split ? SPLIT_PANEL_WIDTH : 0;
  return { split, panelWidth, chartWidth: Math.max(0, viewportW - panelWidth) };
}

/** Ruling 3: the PDF viewer shows one page while docked (the left page of the
 *  pair), two in landscape otherwise, one in portrait. */
export function pdfPagesPerView(isLandscape: boolean, split: boolean): number {
  if (split) return 1;
  return isLandscape ? 2 : 1;
}

/** Ruling 4: a Groove Sync leader broadcasts the page count it would have
 *  without the panel, so opening the metronome never changes what followers see. */
export function broadcastPagesPerView(isLandscape: boolean): number {
  return isLandscape ? 2 : 1;
}

/** #752: what a tap on the chart surface does. While Chart Options is docked
 *  the tap closes it and is spent on that (no toolbar toggle, no row arm);
 *  the docked metronome panel stays open on a chart tap (#660 ruling 2). */
export type ChartTapAction = 'close-chart-options' | 'chart-tap';

export function chartTapAction(s: {
  docked: boolean;
  chartOptionsOpen: boolean;
}): ChartTapAction {
  // One surface is docked at a time (openViewerSurface closes the others), so
  // a docked Chart Options panel is the only docked surface a chart tap closes.
  return s.docked && s.chartOptionsOpen ? 'close-chart-options' : 'chart-tap';
}
