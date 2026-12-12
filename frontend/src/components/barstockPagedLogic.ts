/** Pure logic for the paged BarStock body. Pages are 0-indexed. */

import { PAGE_INDICATOR_BOTTOM_PX, PAGE_INDICATOR_MAX_HEIGHT_PX } from '@/lib/songbookGeometry';

export const SWIPE_MIN_PX = 50;
/** Below this short side the full-size page (a letter page in portrait, a
 *  screen-shaped page with two or more columns in landscape) does not fit:
 *  a phone, iPad Split View or Slide Over, or a desktop window under 600px
 *  tall. Those get the phone page layout (#728). */
export const PAGED_MIN_SHORT_SIDE = 600;

/** Whether the full-size page layout fits this viewport. */
export function pagedViewerFits(viewportW: number, viewportH: number): boolean {
  return Number.isFinite(viewportW) && Number.isFinite(viewportH) && Math.min(viewportW, viewportH) >= PAGED_MIN_SHORT_SIDE;
}

/**
 * Which page layout a viewport gets. `pages` is the full-size page;
 * `phone-pages` the one-column phone layout (#728). The scroll viewer is
 * gone (#728, second half).
 */
export type BarstockViewerMode = 'pages' | 'phone-pages';

export function barstockViewerMode(viewportW: number, viewportH: number): BarstockViewerMode {
  return pagedViewerFits(viewportW, viewportH) ? 'pages' : 'phone-pages';
}

/**
 * The phone page's type scale, design px to screen px (#728, ruled 2026-10-16
 * from the board on PR #734: variant A). The songbook type is designed on an
 * 816px letter page, so this is the size an iPad in portrait shows
 * (768 / 816). The page itself is screen-shaped at that scale, one column in
 * portrait, as many as fit at 85% of a portrait column in landscape
 * (phoneColumns, songbookGeometry.ts); the toolbar floats over the page top
 * and auto-hides, as on iPad. The fit ladder is off (same ruling): a phone
 * page rarely holds a whole chart, so the ladder would shrink every long
 * chart to 72%; the reader's text step in Chart Options is the one size
 * control. A short desktop window gets the same layout (same ruling): the
 * fit check is the viewport, not the device.
 */
export const PHONE_PAGE_TYPE_SCALE = 768 / 816;

export function clampPage(page: number, numPages: number): number {
  if (numPages <= 0 || !Number.isFinite(page) || page < 0) return 0;
  return Math.min(page, numPages - 1);
}

export function turnPage(page: number, numPages: number, dir: 'forward' | 'backward'): number | null {
  const next = dir === 'forward' ? page + 1 : page - 1;
  return next >= 0 && next < numPages ? next : null;
}

/** The last page whose first measure is at or before `measure`; 0 when none qualifies. */
export function pageForMeasure(pageFirstMeasures: (number | null)[], measure: number | null): number {
  if (measure === null) return 0;
  let found = 0;
  pageFirstMeasures.forEach((first, i) => {
    if (first !== null && first <= measure) found = i;
  });
  return found;
}

/** A downward swipe this long, and more vertical than horizontal, closes the viewer (#858). */
export const SWIPE_CLOSE_MIN_PX = 100;

/** Whether a finished touch is a swipe down that closes the viewer: one finger, down, past the threshold, steeper than it is wide. */
export function swipeCloses(dx: number, dy: number, touchCount: number): boolean {
  return touchCount === 1 && dy >= SWIPE_CLOSE_MIN_PX && dy > Math.abs(dx);
}

/** What a viewer has open over its chart. Any of these stops a swipe down from closing the viewer (#858). */
export interface SwipeCloseSurfaces {
  overflowMenu: boolean;
  shareMenu: boolean;
  addToSetlist: boolean;
  feedback: boolean;
  metronomeOverlay: boolean;
  chartOptions: boolean;
  /** The setlist note panel; Escape closes it before the viewer too (#288). */
  notePanel: boolean;
}

/** Whether something open over the chart blocks the swipe-down close. One list, so the PDF and BarStock viewers cannot drift apart. */
export function swipeCloseBlocked(open: SwipeCloseSurfaces): boolean {
  return open.overflowMenu || open.shareMenu || open.addToSetlist || open.feedback
    || open.metronomeOverlay || open.chartOptions || open.notePanel;
}

export function swipeDirection(dx: number, dy: number): 'forward' | 'backward' | null {
  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) <= Math.abs(dy)) return null;
  return dx < 0 ? 'forward' : 'backward';
}

/**
 * Where the reader is, kept across a re-layout (rotation, resize, key, text
 * size, barlines) so the viewer lands on the page that now holds it (#740).
 * `row` is the block at the top of the reader's page: what they were looking
 * at. `measure` is the metronome dot's measure while it plays, so a re-layout
 * mid-play follows the dot. When play stops the anchor goes back to a row.
 */
export type PageAnchor = { row: number } | { measure: number };

/**
 * The page that holds block `row` after a reflow: the last page whose first
 * block is at or before it (pages are consecutive runs of blocks). A row past
 * the end of the chart, one that no longer exists, clamps to the last page;
 * null, a negative or a non-finite row is the first page.
 */
export function pageForRow(pages: number[][], row: number | null): number {
  if (row === null || !Number.isFinite(row) || row < 0) return 0;
  let found = 0;
  pages.forEach((blocks, i) => {
    if (blocks.length > 0 && blocks[0] <= row) found = i;
  });
  return found;
}

/** The block at the top of `page` (clamped to the pages there are), or null when that page is empty. */
export function topRowOf(pages: number[][], page: number): number | null {
  return pages[clampPage(page, pages.length)]?.[0] ?? null;
}

/**
 * What a piece of the paged viewer's floating chrome sits on, which picks its
 * ink (readability sweep, 2026-10-29). The full-size portrait page is centred
 * in the body, so a page shorter than the body leaves the same dark letterbox
 * (`letterboxBelowPage`) above it as below it. Chrome whose text line sits in
 * that letterbox is over the studio ground (`bg-deep`); chrome whose text line
 * is lower (or higher, for the bottom pill) is over the near-white sheet.
 *
 * No single ink reads on both. Over the page pill's black/25 wash, AA on the
 * ground needs an ink at relative luminance 0.19 or more and AA on the sheet
 * needs 0.075 or less; the toolbar's setlist count, a plain label with no
 * surface of its own, sits straight on the dark ground or the white sheet,
 * further apart still. So the pill's backdrop stays translucent
 * (docs/decisions.md 2026-09-18) and the ink follows the ground, as the
 * metronome's control already does (`pagedControlGround`). The toolbar pill
 * itself takes `viewer-pill-ink` on every ground and is not decided here. At
 * an iPad Pro 11 in a browser tab (834×1194) the
 * letterbox is 57px, 1px short of the toolbar count's 58px midline, so the
 * count is over the sheet; at 826×1110 it is 20px, the sheet too. Landscape
 * and the phone page fill the body (0px): always the sheet.
 */
export type PagedChromeGround = 'sheet' | 'ground';

/** The toolbar's setlist count is centred on the pill: the toolbar sits 1.5rem
 *  below the body's top edge and the pill is 34px to its middle (a 56px
 *  `TOOLBAR_BUTTON` inside `p-1` and a 2px border) at a 16px root, so the
 *  count's midline is 3.625rem down (58px at 16px). The pill itself carries
 *  `viewer-pill-ink` on every ground; only the count picks its ink here. */
export const PAGED_TOOLBAR_MIDLINE_REM = 3.625;
/** The one-page pill, "(1 page)": `text-xs` (16px line) and `py-0.5`, 20px
 *  tall, PAGE_INDICATOR_BOTTOM_PX above the body's bottom edge. */
export const PAGED_PILL_SMALL_HEIGHT_PX = 20;

export function pagedChromeGround(letterboxPx: number, textMidlinePx: number): PagedChromeGround {
  return Number.isFinite(letterboxPx) && letterboxPx >= textMidlinePx ? 'ground' : 'sheet';
}

/** The toolbar count's ground: its midline measured down from the body's top,
 *  at the document's root font size (16px when it cannot be read). */
export function pagedToolbarGround(letterboxPx: number, remPx: number): PagedChromeGround {
  const rem = Number.isFinite(remPx) && remPx > 0 ? remPx : 16;
  return pagedChromeGround(letterboxPx, PAGED_TOOLBAR_MIDLINE_REM * rem);
}

/** The page pill's ground: its text line measured up from the body's bottom.
 *  `tall` is the "page n of m" form (PAGE_INDICATOR_PILL). */
export function pagedPillGround(letterboxPx: number, tall: boolean): PagedChromeGround {
  const height = tall ? PAGE_INDICATOR_MAX_HEIGHT_PX : PAGED_PILL_SMALL_HEIGHT_PX;
  return pagedChromeGround(letterboxPx, PAGE_INDICATOR_BOTTOM_PX + height / 2);
}

/** The floating ink scope (theme.css) for chrome on that ground. */
export function pagedChromeInk(ground: PagedChromeGround): 'viewer-floating-ink' | 'viewer-floating-ink-light' {
  return ground === 'ground' ? 'viewer-floating-ink-light' : 'viewer-floating-ink';
}

/** The page that holds `anchor` in this layout; the first page when there is none. */
export function pageForAnchor(
  layout: { pages: number[][]; pageFirstMeasures: (number | null)[] },
  anchor: PageAnchor | null,
): number {
  if (!anchor) return 0;
  return 'row' in anchor ? pageForRow(layout.pages, anchor.row) : pageForMeasure(layout.pageFirstMeasures, anchor.measure);
}
