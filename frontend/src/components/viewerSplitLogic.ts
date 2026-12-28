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

/** How many pages the PDF viewer shows. Not docked: two in landscape, one in
 *  portrait. Docked (spec `2026-12-23-viewer-big-screen-chrome-design.md`, which
 *  replaces ruling 3 of the 10-01 spec): two when the chart region left of the
 *  panel is wider than the viewport is tall, so a 1920x1080 window shows a pair
 *  beside the panel and an iPad in landscape (1366x1024, 1180x820) keeps one. */
export function pdfPagesPerView(
  isLandscape: boolean,
  split: boolean,
  chartWidth: number,
  viewportH: number,
): number {
  if (!isLandscape) return 1;
  if (split) return chartWidth > viewportH ? 2 : 1;
  return 2;
}

/** Ruling 4: a Groove Sync leader broadcasts the page count it would have
 *  without the panel, so opening the metronome never changes what followers see. */
export function broadcastPagesPerView(isLandscape: boolean): number {
  return isLandscape ? 2 : 1;
}

/** Whether a tap on the chart closes the docked metronome column. The owner's
 *  call 1 of the metronome redesign (2026-12-27, confirmed 2026-12-28). It
 *  amends the 2026-10-03 ruling (#660 ruling 2: a docked panel stays open on a
 *  chart tap) for the metronome, as 2026-10-17 (#752) amended it for Chart
 *  Options. Off, the docked metronome closes only by its X, Escape, Play or
 *  the viewer's Close. */
export const DOCKED_METRONOME_CLOSES_ON_CHART_TAP = true;

/** What a tap on the chart surface does. While a surface is docked (Chart
 *  Options, #752; the metronome column, 2026-12-27) the tap closes it and is
 *  spent on that: no toolbar toggle, no page turn, no row armed. Not docked,
 *  it is a plain chart tap: the Chart Options modal has its scrim and the
 *  metronome's bottom sheet closes by its own pointer-down rule. */
export type ChartTapAction = 'close-chart-options' | 'close-metronome' | 'chart-tap';

export function chartTapAction(
  s: {
    docked: boolean;
    chartOptionsOpen: boolean;
    metronomeOpen: boolean;
  },
  metronomeCloses: boolean = DOCKED_METRONOME_CLOSES_ON_CHART_TAP,
): ChartTapAction {
  if (!s.docked) return 'chart-tap';
  // One surface is docked at a time (openViewerSurface closes the others).
  if (s.chartOptionsOpen) return 'close-chart-options';
  if (s.metronomeOpen && metronomeCloses) return 'close-metronome';
  return 'chart-tap';
}
