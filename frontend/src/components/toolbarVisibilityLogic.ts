/**
 * #676 — what a tap does to the viewer toolbar. Ruled 2026-10-03
 * (docs/superpowers/specs/2026-10-03-viewer-toolbar-tap-to-hide.md):
 *
 * 1. A tap on the chart toggles the toolbar: visible → hide now, hidden →
 *    show and arm the timer. Taps inside the toolbar, its menus, the note
 *    panel, a floating or docked panel, or the viewer Close are not chart taps.
 * 2. One action per tap: a tap that dismisses a floating metronome does only
 *    that. A tap that is itself a chart action (a BarStock row that arms,
 *    jumps or scrolls) is likewise spent on that action.
 *
 * #853 (Eric, 2026-10-31): on desktop the chrome shows on a click on the chart,
 * never on mouse movement, and no key press reveals it either. A keyboard user
 * reaches it by Tab: focus landing on a toolbar control shows it and keeps it
 * up while focus stays there (useViewerChrome).
 *
 * Both viewers (PDFViewer, BarstockViewer) wire these up through one hook,
 * useViewerChrome; the decisions live here so they can be unit-tested without
 * a DOM tree of either viewer.
 */

/** Marks the element whose taps are chart taps: the sheet and its letterbox. */
export const VIEWER_CHART_SELECTOR = '[data-viewer-chart]';

/** A toolbar-anchored or floating/docked surface: a tap inside is never a chart tap.
 *  The metronome's bottom sheet has no scrim, so a tap beside it lands on the
 *  chart and is a dismissal (ruling 2) — swallowNextClick keeps that click from
 *  reaching the toggle. Its docked column closes on a chart tap too, caught
 *  by the viewer before the toggle sees it (`chartTapAction`). A tap on the
 *  Chart Options scrim is on the frame, so it classifies as a panel tap and
 *  leaves the toolbar alone. */
const PANEL_SELECTOR = '[data-metronome-overlay], [data-chart-options-frame], [data-note-panel]';
/** Marks a viewer's toolbar: its taps are not chart taps, and keyboard focus
 *  inside it keeps it up (#853). */
export const VIEWER_TOOLBAR_SELECTOR = '[data-viewer-toolbar]';
const CLOSE_SELECTOR = '[data-viewer-close]';
/** A control that sits inside the chart surface. No production element carries
 *  `data-chart-control` today; the attribute marks any control placed inside the
 *  chart surface so a tap on it is not a chart tap (#676), and the selector
 *  stays for that. */
const CHART_CONTROL_SELECTOR = '[data-chart-control]';
/** A BarStock chord/lyric line the metronome can act on (arm, jump, scroll). */
const ROW_SELECTOR = '[data-measure-start]';

export type ViewerTapTarget =
  | 'chart'   // the sheet, or the letterbox around it
  | 'row'     // a BarStock line whose tap is a metronome action
  | 'toolbar' // the toolbar or a menu nested in it
  | 'panel'   // metronome (floating or docked), Chart Options (frame or scrim), note panel
  | 'close'   // the viewer Close button
  | 'other';  // anything else: floating control, badges, overlays, a control inside the chart, outside the viewer

export interface ClassifyOptions {
  /** Whether a tap on a `[data-measure-start]` line does something — in the
   *  paged viewer once the metronome is invoked (panel open or session live; it
   *  arms the start, #670), in the scroll viewer only while a metronome session
   *  is live (onLineClick is wired then and only then). */
  rowsAreActions: boolean;
}

/** Where a click landed, in the terms `toolbarTapAction` decides on. */
export function classifyViewerTap(target: EventTarget | null, opts: ClassifyOptions): ViewerTapTarget {
  if (!(target instanceof Element)) return 'other';
  if (target.closest(CLOSE_SELECTOR)) return 'close';
  if (target.closest(VIEWER_TOOLBAR_SELECTOR)) return 'toolbar';
  if (target.closest(PANEL_SELECTOR)) return 'panel';
  if (!target.closest(VIEWER_CHART_SELECTOR)) return 'other';
  if (target.closest(CHART_CONTROL_SELECTOR)) return 'other';
  if (opts.rowsAreActions && target.closest(ROW_SELECTOR)) return 'row';
  return 'chart';
}

/**
 * Whether a viewer mounts with its toolbar hidden. A song change by key, pedal
 * or swipe never brings the toolbar up (public issue 156), so when it opens the
 * chart in the other viewer that viewer starts with it down. A Groove Sync
 * follower's viewer always starts with it up.
 */
export function toolbarOpensHidden(input: { quietToolbar: boolean; isFollowing: boolean }): boolean {
  return input.quietToolbar && !input.isFollowing;
}

export type ToolbarTapAction = 'hide' | 'show' | 'none';

/**
 * What a tap does to the toolbar.
 *
 * `floatingMetronomeOpen` is ruling 2 made explicit: that tap is the dismissal
 * and nothing else. In the viewers the metronome's own pointerdown listener has
 * already closed the panel and swallowed the click by the time this would run,
 * so the flag is belt-and-suspenders there; it is the rule, stated once.
 */
export function toolbarTapAction(
  visible: boolean,
  target: ViewerTapTarget,
  floatingMetronomeOpen = false,
): ToolbarTapAction {
  if (floatingMetronomeOpen) return 'none';
  if (target !== 'chart') return 'none';
  return visible ? 'hide' : 'show';
}

/** Whether `el` sits inside a viewer toolbar (or a menu nested in it). */
export function isInViewerToolbar(el: EventTarget | null): boolean {
  return el instanceof Element && el.closest(VIEWER_TOOLBAR_SELECTOR) !== null;
}
