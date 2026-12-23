/**
 * The floating toolbar both chart viewers draw (`ViewerToolbar`): which
 * buttons sit in the row and which fold into the "More" (⋯) menu.
 *
 * The row is fixed (ruled 2026-11-02): there are no per-user placement
 * preferences and no zoom buttons. A fixed priority order decides, from the
 * chart's width alone, how many buttons fit; the rest go into ⋯. Some
 * controls live only in ⋯ (the setlist note, chord chart, sheet music,
 * Listen, Share link, feedback, delete).
 *
 * Pure: `viewerChromeLayout` is the one layout function; the PDF viewer and
 * BarStock both read it.
 */

import type { SetlistNavigation } from '@/types/app';

/**
 * One toolbar icon button, in the pill both viewers draw (#638). 56px squares
 * with 28px glyphs: people on older iPads were missing the individual icons,
 * so the tap target is ~30% wider than the old 44px/22px pair (2026-09-02).
 * Buttons append their own state classes (active tint, live colour) after
 * this string.
 */
export const TOOLBAR_BUTTON = 'w-14 h-14 flex items-center justify-center hover:bg-surface-active rounded-full transition-colors';
export const TOOLBAR_ICON = 'text-[28px]';
/** The key chip's button (`KeyChipButton`, the Chart Options opener): the
 *  same 56px height as `TOOLBAR_BUTTON`, but at least 56px wide rather than
 *  square, so a minor key with an accidental fits (#737). */
export const KEY_CHIP_BUTTON = 'h-14 min-w-14 px-1 flex items-center justify-center hover:bg-surface-active rounded-full transition-colors';

/** The alpha (0-1) of the black wash behind the chrome that floats over a
 *  chart apart from the pill and its menus (the note panel, the page-count
 *  toast, the metronome's floating control, the PDF viewer's "shown as last
 *  saved" line — see `VIEWER_CHROME_BACKDROP`
 *  below, which is built from this number). Tailwind needs the literal
 *  class string, not a template using this value, so this constant exists
 *  purely so the contrast tests can read the real shipped alpha instead of a
 *  copy that can go stale. Kept here rather than only as a class literal
 *  because both the component and its tests need one source of truth for the
 *  number. */
export const VIEWER_CHROME_WASH_ALPHA = 0.25;

/**
 * Backdrop for chrome that floats over the chart in both viewers, apart from
 * the pill (`VIEWER_PILL_SURFACE`) and the menus hung off it
 * (`VIEWER_MENU_SURFACE`): the note panel, the page-count toast, the
 * metronome's floating control, the PDF viewer's "shown as last saved"
 * line. Translucent enough that the music reads
 * through it (docs/decisions.md 2026-09-18). One constant so the opacity is
 * a single number to tune. The blurred variant is for surfaces that stand
 * alone over the chart; the flat variant is the same wash without the blur
 * (BarStock's page pill).
 *
 * The ink on top is chosen by the chart beneath, not by the wash:
 * `viewer-floating-ink` (dark, ruled 2026-09-25) over the white PDF sheet,
 * `viewer-floating-ink-light` over the Barstock studio ground. See theme.css.
 *
 * Tailwind needs the literal `bg-black/25` class string — it cannot be
 * built from a template at runtime — so the alpha here must be kept in
 * sync by hand with `VIEWER_CHROME_WASH_ALPHA` above (25 -> 0.25). A unit
 * test in `PDFViewer.chromeBackdrop.test.tsx` asserts the two agree.
 */
export const VIEWER_CHROME_BACKDROP = 'bg-black/25 backdrop-blur-sm';
export const VIEWER_CHROME_BACKDROP_FLAT = 'bg-black/25';

/**
 * The toolbar pill's own surface, ink and border: white at 72% with a 2px
 * ember border and ember ink, no blur. Used by the toolbar pill and by the song
 * note's mark and card (`SongNoteBadge`); ruled 2026-12-08 (round 2). There is
 * no `backdrop-blur` on purpose, so nothing blurred sits in the installed
 * app's top strip.
 *
 * Tailwind needs the literal class strings, so `VIEWER_PILL_SURFACE` repeats
 * `VIEWER_PILL_SURFACE_ALPHA` by hand (0.72 -> `[0.72]`); `viewerPillInk.test.ts`
 * asserts the two agree and that neither string blurs. The ink, and the
 * border's colour (`--mf-pill-border`, the ink at 55%, a token so the raw-colour
 * ratchet is not raised), come from the scope `.viewer-pill-ink` in theme.css.
 */
export const VIEWER_PILL_SURFACE_ALPHA = 0.72;
export const VIEWER_PILL_SURFACE = 'bg-white/[0.72]';
export const VIEWER_PILL_INK = '#8A3D1E';
export const VIEWER_PILL_BORDER = 'border-2 border-[var(--mf-pill-border)]';

/**
 * Surface for the drop-down menus hung off a viewer toolbar: the PDF and
 * Barstock ⋯ menus and the Groove Sync share menus. Near-opaque, with
 * medium-weight labels. Ruled 2026-10-30 (Nico): on the translucent wash the
 * menu's labels sat on top of the notation beneath and band names in the
 * share menu could not be read. This narrows the translucent-chrome rule
 * (docs/decisions.md 2026-09-18) to the toolbar pill, page pill, metronome
 * and note panel: a menu's options must be read, so the music does not show
 * through it. The dark `viewer-floating-ink` the menus inherit reads on this
 * white at 17:1 or better; a row's hover:bg-black/20 still leaves 11:1.
 */
export const VIEWER_MENU_SURFACE = 'bg-white/95 font-medium';

/** The layer a viewer gives its toolbar (ViewerToolbar's `layer`): the PDF viewer's, then the BarStock
 *  viewer's. Each viewer is its own stacking context, so the two numbers are never compared with each other. */
export const VIEWER_TOOLBAR_LAYERS = ['z-[70]', 'z-30'] as const;
export type ViewerToolbarLayer = (typeof VIEWER_TOOLBAR_LAYERS)[number];

/**
 * The layer of Chart Options as the centred modal (ChartOptionsFrame, drawn inside the viewer). Over both
 * viewers' toolbars: at z-50 it sat under the PDF viewer's z-[70] toolbar, which drew and took taps across
 * the modal's title row on a phone. Under a tooltip (z-[80]) and the metronome and note panels (z-[85] up).
 * The toolbar keeps its own translucent surface over the chart; only the order changes.
 */
export const CHART_OPTIONS_MODAL_LAYER = 'z-[75]';

/** What the Groove Sync share panel hangs off: the pill's Share button, or ⋯
 *  when Share has folded into the menu. */
export type SharePanelAnchor = 'share' | 'menu';

/**
 * The share panel's horizontal anchor. ⋯ is the pill's right end, so off ⋯ the
 * panel opens leftward from its right edge. Share is the pill's first button:
 * at 390px it sits about 56 to 112px from the left, so a 200px panel anchored
 * on its right would start near x −88. Below 640px (Tailwind `sm`) it opens
 * rightward from Share's left edge instead; wider, the pill is long enough to
 * keep the right anchor.
 */
export function sharePanelPlace(anchor: SharePanelAnchor): string {
  return anchor === 'share' ? 'left-0 sm:left-auto sm:right-0' : 'right-0';
}

// ---------------------------------------------------------------------------
// #340: which controls sit in the row and which fold into ⋯, by width.
//
// One row, always (a second row would complicate the auto-hide geometry): the
// chart's width decides how many controls fit, highest priority first, and the
// rest go into ⋯. Widths are the measured pixel sizes of the rendered controls
// (2026-09-24, Chromium) at a 16px root font, scaled by the actual root font
// size, so the decision stays a pure function of the chart width and the rem
// size and needs no per-control DOM measurement.
// ---------------------------------------------------------------------------

/** Below this the viewers use their phone layout (Tailwind `sm`). */
export const PHONE_MAX_WIDTH = 639;

export interface RowCandidate<K extends string> {
  key: K;
  /** Pixels the control takes in the row, its trailing gap included. */
  width: number;
}

export interface RowFit<K extends string> {
  inline: ReadonlySet<K>;
  /** In the order the candidates were given (priority order). */
  overflow: readonly K[];
}

/**
 * Fit `candidates` (highest priority first) into `budget` pixels. When every
 * candidate fits and nothing else needs ⋯, all are inline and no ⋯ is
 * needed. Otherwise the ⋯ trigger's width comes off the budget first and
 * candidates go inline in priority order until one does not fit; that one
 * and everything after it overflow. Strict order, deliberately: a small
 * low-priority button never takes the row while a more important one sits
 * in the menu.
 */
export function fitToolbarRow<K extends string>(
  candidates: readonly RowCandidate<K>[],
  budget: number,
  overflowTriggerWidth: number,
  menuAlwaysPresent: boolean,
): RowFit<K> {
  const total = candidates.reduce((sum, c) => sum + c.width, 0);
  if (!menuAlwaysPresent && total <= budget) {
    return { inline: new Set(candidates.map(c => c.key)), overflow: [] };
  }
  let room = budget - overflowTriggerWidth;
  const inline = new Set<K>();
  const overflow: K[] = [];
  for (const c of candidates) {
    if (overflow.length === 0 && c.width <= room) {
      inline.add(c.key);
      room -= c.width;
    } else {
      overflow.push(c.key);
    }
  }
  return { inline, overflow };
}

/** The root font size the geometry constants were measured at. */
export const BASE_REM_PX = 16;
const remScale = (remPx: number | undefined) =>
  remPx && Number.isFinite(remPx) && remPx > 0 ? remPx / BASE_REM_PX : 1;

// --- The toolbar both viewers draw ------------------------------------------

/** The controls of the one pill both viewers draw. The first five are
 *  row-capable; the rest live only in ⋯. Close, the key chip and ⋯ are always
 *  drawn; feedback and Delete are ⋯'s own tail rows (`menuRows`). */
export type ViewerToolbarItem =
  | 'returnToSession' | 'share' | 'metronome' | 'print' | 'addToSetlist'
  | 'listen' | 'shareLink' | 'bandNote' | 'chordChart' | 'sheetMusic' | 'versions';

/** Row priority, highest first; the last six are menu-only. Share carries
 *  live state (leading a Groove Sync session), so it holds its place longest.
 *  #825: Return to a minimized session leads, in the Groove Sync slot before
 *  Share: the one way back for a follower, so it never folds while Share is
 *  still in the row. */
export const VIEWER_ITEM_PRIORITY: readonly ViewerToolbarItem[] = [
  'returnToSession', 'share', 'metronome', 'print', 'addToSetlist',
  'listen', 'shareLink', 'bandNote', 'chordChart', 'sheetMusic', 'versions',
];

const ROW_CAPABLE_VIEWER_ITEMS: readonly ViewerToolbarItem[] = VIEWER_ITEM_PRIORITY.slice(0, 5);

export const isMenuOnlyViewerItem = (item: ViewerToolbarItem): boolean =>
  !ROW_CAPABLE_VIEWER_ITEMS.includes(item);

/** The pill's geometry in CSS px at a 16px root font size. Every box is sized
 *  in rem (`w-14`, `gap-1.5`, `p-1`, …), so a larger root font (Chrome
 *  "Large", OS text scaling) grows them all by `remPx / 16` while the chart's
 *  width does not; `viewerChromeLayout` scales them by that factor. Measured
 *  2026-09-24 in Chromium.
 *  - `slot`: a 56px button and the pill's 6px gap.
 *  - `chartOptions`: the key chip's budget, 86px. A one-accidental chip
 *    measured 66px and a minor key adds about 12, so 86 budgets the wider
 *    chip; a chart with no chip (an upload) gets it back.
 *  - `reserve`: right-5 (20), a 16px left gutter, Close (56) and its 10px
 *    gap, and the pill's padding and border (12).
 *  - `overflowTrigger`: ⋯ is the pill's last button, so no trailing gap.
 *  - `count`: the position count's width with its gap, taken off the budget
 *    only when the count is drawn: "12/12" on its own surface (19px bold,
 *    px-3, a 2px border) measured 82px in headless Edge, plus the toolbar's
 *    10px gap. Its type is in px, so scaling the whole reserve by the root
 *    font over-reserves at a larger root, never under. A three-digit position
 *    (a long setlist's "100/120", 105px) runs about 23px past the reserve. */
export const VIEWER_PILL_GEOMETRY = {
  slot: 62,
  chartOptions: 86,
  reserve: 20 + 16 + 56 + 10 + 12,
  overflowTrigger: 56,
  count: 82 + 10,
} as const;

/** The shared toolbar's place, as inline style: 24px below the safe area
 *  (ruled 2026-12-08, round 2), 20px or the safe area from the right. */
export const VIEWER_TOOLBAR_PLACE = {
  top: 'calc(env(safe-area-inset-top, 0px) + 1.5rem)',
  right: 'max(1.25rem, env(safe-area-inset-right, 0px))',
} as const;

/** The song note badge's place, as inline style: top left, 16px below the
 *  safe area, in both viewers. */
export const VIEWER_NOTE_BADGE_PLACE = {
  left: '1rem',
  top: 'calc(env(safe-area-inset-top, 0px) + 1rem)',
} as const;

export interface ViewerChromeInput {
  /** The width of the chart area the pill floats over (not the window: a
   *  docked chart is narrower). */
  chartWidth: number;
  /** The document's root font size in px (16 when unset). */
  remPx?: number;
  /** The key chip (Chart Options) is in the row. */
  keyChip: boolean;
  /** The chart was opened from a setlist (`showsSongPosition`): the count
   *  shows. Paging the catalog is not a setlist. */
  inSetlist: boolean;
  /** Which controls this chart has at all. `metronome` and `print` are
   *  always present, whatever this says. */
  present: Partial<Record<ViewerToolbarItem, boolean>>;
  /** A metronome session is live, so the pill draws the tempo number beside
   *  the Metronome icon (a second button, one more `slot` wide). Both go
   *  inline or both fold; the tempo never stays when the icon folds. */
  metronomeTempo?: boolean;
}

export interface ViewerChromeLayout {
  inline: ReadonlySet<ViewerToolbarItem>;
  /** Every present item not inline, in priority order (menu-only included). */
  overflow: readonly ViewerToolbarItem[];
  /** Draw the setlist position count. */
  count: boolean;
}

/** Whether the viewers show the song's position (the count beside the pill)
 *  and the Previous song / Next song rows in ⋯: only for a chart opened from
 *  a setlist. The nav is also set while the catalog is paged, by key and by
 *  swipe; that nav carries no `setlistId`. A setlist's id may be the empty
 *  string, so the test is for the key, not for a truthy value. */
export function showsSongPosition(nav: SetlistNavigation | null | undefined): boolean {
  return nav != null && nav.setlistId !== undefined;
}

export function viewerChromeLayout({ chartWidth, remPx, keyChip, inSetlist, present, metronomeTempo }: ViewerChromeInput): ViewerChromeLayout {
  const k = remScale(remPx);
  const g = VIEWER_PILL_GEOMETRY;
  // Paging costs no width at phone width: the count is not drawn there.
  const count = inSetlist && chartWidth > PHONE_MAX_WIDTH;
  const presentItems = VIEWER_ITEM_PRIORITY.filter(
    item => item === 'metronome' || item === 'print' || !!present[item],
  );
  const candidates = presentItems
    .filter(item => !isMenuOnlyViewerItem(item))
    .map(item => ({ key: item, width: g.slot * k * (item === 'metronome' && metronomeTempo ? 2 : 1) }));
  const budget = chartWidth - (g.reserve + (keyChip ? g.chartOptions : 0) + (count ? g.count : 0)) * k;
  const fit = fitToolbarRow(candidates, budget, g.overflowTrigger * k, true);
  return { inline: fit.inline, overflow: presentItems.filter(item => !fit.inline.has(item)), count };
}

export type ViewerMenuRow =
  | ViewerToolbarItem
  | 'prevSong' | 'nextSong' | 'fullscreen' | 'download' | 'editDetails' | 'editSongs' | 'removeBook' | 'feedback' | 'delete' | 'divider';

/** The ⋯ menu's rows, top to bottom: song paging (a setlist only), the items
 *  that did not fit the row, the chart's own actions, Delete. One divider
 *  between adjacent non-empty groups, never at either end. */
export function menuRows(input: {
  overflow: readonly ViewerToolbarItem[];
  inSetlist: boolean;
  fullscreen: boolean;
  download: boolean;
  editDetails: boolean;
  editSongs: boolean;
  /** "Remove this PDF and its songs", directly under Edit songs (the PDF viewer only). */
  removeBook?: boolean;
  feedback: boolean;
  delete: boolean;
}): ViewerMenuRow[] {
  const groups: ViewerMenuRow[][] = [
    input.inSetlist ? ['prevSong', 'nextSong'] : [],
    [...input.overflow],
    [
      ...(input.fullscreen ? (['fullscreen'] as const) : []),
      ...(input.download ? (['download'] as const) : []),
      ...(input.editDetails ? (['editDetails'] as const) : []),
      ...(input.editSongs ? (['editSongs'] as const) : []),
      ...(input.removeBook ? (['removeBook'] as const) : []),
      ...(input.feedback ? (['feedback'] as const) : []),
    ],
    input.delete ? ['delete'] : [],
  ];
  const rows: ViewerMenuRow[] = [];
  for (const group of groups.filter(g => g.length > 0)) {
    if (rows.length > 0) rows.push('divider');
    rows.push(...group);
  }
  return rows;
}

/** What a tap on Close does: an open metronome overlay is dismissed first,
 *  then an open Chart Options, and only then the viewer closes. */
export function closeTapAction(open: { metronomeOverlay: boolean; chartOptions: boolean }):
  'dismiss-metronome' | 'dismiss-chart-options' | 'close' {
  if (open.metronomeOverlay) return 'dismiss-metronome';
  if (open.chartOptions) return 'dismiss-chart-options';
  return 'close';
}
