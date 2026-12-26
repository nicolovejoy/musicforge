/**
 * Songbook page geometry (BarStock paged viewer, spec decisions 2 and 8).
 *
 * The songbook look was designed on a letter page 816px wide (its print
 * layout, retired by #772), and every size in it is a multiple of 1% of that
 * width.
 * The viewer keeps the same type and changes only the page's shape: a letter
 * page with two columns in portrait, one screen-shaped page with more columns
 * in landscape. All numbers here are design px; `screenScale` is the single
 * factor that maps a design page onto the screen.
 */
import { PAGE_WIDTH_PX, PAGE_HEIGHT_PX, PRINT_PAGE_MARGIN_IN } from '@/components/print/printPageConstants';

/** The sheet's inner margins in design px. Fixed for the letter and iPad
 *  pages (the mockup's cqw values below); the phone page (#728) draws
 *  tighter ones. Absent means the fixed set. */
export interface PageInset {
  top: number;
  side: number;
  bottom: number;
}

export interface SongbookGeometry {
  pageWidth: number;
  pageHeight: number;
  columns: number;
  inset?: PageInset;
}

export const LETTER_GEOMETRY: SongbookGeometry = {
  pageWidth: PAGE_WIDTH_PX,
  pageHeight: PAGE_HEIGHT_PX,
  columns: 2,
};

/** 1% of the design page width: what `1cqw` resolves to on the print page. */
export const SONGBOOK_UNIT_PX = PAGE_WIDTH_PX / 100;

// Sheet chrome, from the approved mockup's cqw values. Fixed regardless of
// page shape, so a landscape page has the same margins as a portrait one.
export const PAGE_INNER_TOP = 3.2 * SONGBOOK_UNIT_PX;
export const PAGE_INNER_SIDE = 5.2 * SONGBOOK_UNIT_PX;
export const PAGE_INNER_BOTTOM = 2.6 * SONGBOOK_UNIT_PX;
export const STAGE_VPAD = 1.4 * SONGBOOK_UNIT_PX;
/** Scales with the density ladder (--sb-scale). */
export const COLUMN_GAP_BASE = 4.4 * SONGBOOK_UNIT_PX;

/**
 * How much narrower than a portrait column a landscape column may be. A 4:3
 * iPad in landscape fits 2.7 portrait-width columns; at 1 it would get two
 * wide columns and hold LESS than the portrait page. At 0.85 it gets three.
 */
export const MIN_COLUMN_WIDTH_RATIO = 0.85;

export const DEFAULT_PAGE_INSET: PageInset = { top: PAGE_INNER_TOP, side: PAGE_INNER_SIDE, bottom: PAGE_INNER_BOTTOM };

export function pageInset(g: SongbookGeometry): PageInset {
  return g.inset ?? DEFAULT_PAGE_INSET;
}

export function contentWidth(g: SongbookGeometry): number {
  return g.pageWidth - pageInset(g).side * 2;
}

/** A page wider than tall. A square page, or one not measured (not a finite size above zero), is not. */
export function isLandscapePage(g: SongbookGeometry): boolean {
  const { pageWidth: w, pageHeight: h } = g;
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 && w > h;
}

export function columnWidth(g: SongbookGeometry, scale: number): number {
  return (contentWidth(g) - COLUMN_GAP_BASE * scale * (g.columns - 1)) / g.columns;
}

export function columnsForWidth(pageWidth: number): number {
  return Math.max(2, columnsThatFit(pageWidth - PAGE_INNER_SIDE * 2, 2));
}

/** How many columns of at least `MIN_COLUMN_WIDTH_RATIO` of a portrait column fit `content` px, never under `floor`. */
function columnsThatFit(content: number, floor: number): number {
  const minColumn = columnWidth(LETTER_GEOMETRY, 1) * MIN_COLUMN_WIDTH_RATIO;
  const fit = Math.floor((content + COLUMN_GAP_BASE) / (minColumn + COLUMN_GAP_BASE));
  return Math.max(floor, Number.isFinite(fit) ? fit : floor);
}

// --- Print page (#786) -------------------------------------------------------

/** A BarStock print's paper orientation. */
export type PrintOrientation = 'portrait' | 'landscape';

/** The printed sheet has no inset of its own: the browser's page margin
 *  (PRINT_PAGE_MARGIN_IN, `@page`) is its margin. Drawn with one as well, a
 *  print would carry both. */
export const PRINT_PAGE_INSET: PageInset = { top: 0, side: 0, bottom: 0 };

/**
 * The printed page (#786, Nico 2026-10-19): the viewer's sheet laid out fresh
 * for US Letter, in the area inside the 0.5in margin (7.5 x 10in, at the
 * sheet's fixed type unit). Portrait holds two columns, as the letter sheet
 * always has; landscape holds as many as the viewer's landscape page would at
 * that width (three). The area is never larger than what a browser that
 * substitutes its own, smaller margin (iPad Safari, #785) leaves.
 */
export function printGeometry(orientation: PrintOrientation): SongbookGeometry {
  const shortSide = (8.5 - 2 * PRINT_PAGE_MARGIN_IN) * 96;
  const longSide = (11 - 2 * PRINT_PAGE_MARGIN_IN) * 96;
  if (orientation === 'portrait') {
    return { pageWidth: shortSide, pageHeight: longSide, columns: 2, inset: PRINT_PAGE_INSET };
  }
  return { pageWidth: longSide, pageHeight: shortSide, columns: columnsThatFit(longSide, 2), inset: PRINT_PAGE_INSET };
}

/**
 * Which way the paper turns (#786; ruled 2026-12-26). Landscape only on a touch
 * tablet (`coarsePointer`: the primary pointer is coarse) in a window wider
 * than it is tall: the tablet prints the way it is held. A PC (mouse or
 * trackpad primary) always prints portrait, whatever the window: Chrome on
 * Windows lets the sheet's `size` win over its Portrait choice, so a wide
 * window left a PC with sideways paper. The phone layout (one narrow column)
 * always prints portrait too.
 */
export function printOrientation(
  viewportW: number,
  viewportH: number,
  phone: boolean,
  coarsePointer: boolean,
): PrintOrientation {
  return !phone && coarsePointer && viewportW > viewportH ? 'landscape' : 'portrait';
}

// --- Phone page (#728) -------------------------------------------------------

/** The phone page's margins: tighter than the letter page's, since a 390px
 *  screen cannot spare 42px a side. The dot gutter (`.sbv-page .sb-stage`,
 *  2.6 units) still fits inside `side` plus the sheet's own clip. */
export const PHONE_PAGE_INSET: PageInset = {
  top: 2 * SONGBOOK_UNIT_PX,
  side: 2.4 * SONGBOOK_UNIT_PX,
  bottom: 1.6 * SONGBOOK_UNIT_PX,
};

/** One column at phone width; in landscape as many as fit at 85% of a
 *  portrait column (the iPad rule), so an 844px-wide phone gets two. */
export function phoneColumns(pageWidth: number): number {
  return columnsThatFit(pageWidth - PHONE_PAGE_INSET.side * 2, 1);
}

/**
 * The phone page (#728): screen-shaped, filling the box it is given, drawn at
 * a fixed `typeScale` (design px to screen px) rather than at whatever scale
 * fits a letter page, so the type is a chosen size and the page holds
 * however many rows that leaves. The same in both orientations.
 */
export function phoneViewerGeometry(viewportW: number, viewportH: number, typeScale: number): ViewerGeometry {
  const valid = [viewportW, viewportH, typeScale].every(n => Number.isFinite(n) && n > 0);
  if (!valid) return { geometry: LETTER_GEOMETRY, screenScale: 1 };
  const pageWidth = viewportW / typeScale;
  const pageHeight = viewportH / typeScale;
  return {
    geometry: { pageWidth, pageHeight, columns: phoneColumns(pageWidth), inset: PHONE_PAGE_INSET },
    screenScale: typeScale,
  };
}

export interface ViewerGeometry {
  geometry: SongbookGeometry;
  /** Design px to screen px. The same value in both orientations of a device. */
  screenScale: number;
}

/** Floor on page height (share of letter) so a wide, short window cannot blow the type up. */
export const MIN_PAGE_HEIGHT_RATIO = 0.6;

/**
 * `deviceShortSide` is the physical short side of the screen (`screen.width` or
 * `screen.height`, whichever is smaller). It fixes the type size for the device
 * in both orientations: browser bars take viewport height, never width, so the
 * viewport's own short side differs between portrait and landscape and would
 * shrink the type on rotation (#655). The page height adapts instead: a
 * viewport shorter than a letter page gets a shorter page at the same scale.
 * Without it the scale comes from the viewport alone.
 */
export function viewerGeometry(viewportW: number, viewportH: number, deviceShortSide?: number): ViewerGeometry {
  const valid = Number.isFinite(viewportW) && Number.isFinite(viewportH) && viewportW > 0 && viewportH > 0;
  if (!valid) return { geometry: LETTER_GEOMETRY, screenScale: 1 };

  const portrait = viewportH >= viewportW;
  if (deviceShortSide !== undefined && Number.isFinite(deviceShortSide) && deviceShortSide > 0) {
    const screenScale = Math.min(
      deviceShortSide / PAGE_WIDTH_PX,
      viewportW / PAGE_WIDTH_PX,
      viewportH / (PAGE_HEIGHT_PX * MIN_PAGE_HEIGHT_RATIO),
    );
    if (portrait) {
      const pageHeight = Math.min(PAGE_HEIGHT_PX, viewportH / screenScale);
      return { geometry: { ...LETTER_GEOMETRY, pageHeight }, screenScale };
    }
    const pageWidth = viewportW / screenScale;
    return {
      geometry: { pageWidth, pageHeight: viewportH / screenScale, columns: columnsForWidth(pageWidth) },
      screenScale,
    };
  }

  const shortSide = Math.min(viewportW, viewportH);
  const longSide = Math.max(viewportW, viewportH);
  // The scale at which a letter page fits this device held upright. Landscape
  // reuses it, which is what keeps the type the same size across a rotation.
  const screenScale = Math.min(shortSide / PAGE_WIDTH_PX, longSide / PAGE_HEIGHT_PX);

  if (portrait) return { geometry: LETTER_GEOMETRY, screenScale };

  const pageWidth = viewportW / screenScale;
  return {
    geometry: { pageWidth, pageHeight: viewportH / screenScale, columns: columnsForWidth(pageWidth) },
    screenScale,
  };
}

// --- Page indicator band (#740) ----------------------------------------------

/** The full-size page's indicator pill ("(1 page)", "(page n of m)") floats
 *  this far above the bottom of the viewer body (BarstockPagedBody). Screen px. */
export const PAGE_INDICATOR_BOTTOM_PX = 12;
/** The tall pill, "(page n of m)": sized in px here rather than by Tailwind's
 *  rem classes, so a large root font cannot grow it past its band (#746).
 *  24px type on a 32px line with 4px above and below: what text-2xl / py-1
 *  gave at the default root font. Screen px. */
export const PAGE_INDICATOR_PILL = { fontSizePx: 24, lineHeightPx: 32, paddingYPx: 4 } as const;
/** The pill's tallest form, derived from the sizes above. Screen px. */
export const PAGE_INDICATOR_MAX_HEIGHT_PX = PAGE_INDICATOR_PILL.lineHeightPx + 2 * PAGE_INDICATOR_PILL.paddingYPx;
/** Space kept between the footer's bottom edge and the pill's top. Screen px. */
export const PAGE_INDICATOR_CLEARANCE_PX = 4;
/** The band at the bottom of the screen the pill can occupy. Screen px. */
export const PAGE_INDICATOR_BAND_PX = PAGE_INDICATOR_BOTTOM_PX + PAGE_INDICATOR_MAX_HEIGHT_PX + PAGE_INDICATOR_CLEARANCE_PX;

/** The gap between the bottom of a page centred in a body `viewportH` tall
 *  and the body's bottom edge, in screen px: zero when the page fills the
 *  body (landscape) or no height is known. What the page indicator pill and
 *  the metronome's floating control float over when it is deep enough (#710). */
export function letterboxBelowPage(vg: ViewerGeometry, viewportH?: number): number {
  if (viewportH === undefined || !Number.isFinite(viewportH)) return 0;
  return Math.max(0, (viewportH - vg.geometry.pageHeight * vg.screenScale) / 2);
}

/**
 * #740: the full-size page reserves the indicator's band as its bottom
 * margin, so the "Forged on MusicForge" footer (which sits on that margin)
 * and the last row never draw under the pill. The page keeps its shape and
 * scale; only the bottom inset grows, and the layout engine budgets with it
 * (`pageInset`), so the rows a page holds are the rows that fit above the
 * band. The band is screen px, so its design-px size depends on the scale.
 * Never smaller than the letter page's own bottom margin. The phone page
 * needs none: its indicator sits in the dock, beside the page (#728).
 *
 * With `viewportH` (#746) the letterbox below the page counts toward the
 * band: the page is centred in the body, so a page shorter than the viewport
 * (a letter page in a tall window) already clears part or all of the band
 * with the gap under it, and only the rest comes out of the page. Without it
 * the whole band comes out of the page.
 *
 * `bandPx` (default the indicator's own band) is how much of the page's foot
 * to reserve: the viewer passes a taller one where the metronome's floating
 * control is larger and sits higher (`pagedBandPx`), so it floats over no row.
 */
export function withPageIndicatorBand(
  vg: ViewerGeometry,
  viewportH?: number,
  bandPx: number = PAGE_INDICATOR_BAND_PX,
): ViewerGeometry {
  if (!Number.isFinite(vg.screenScale) || vg.screenScale <= 0) return vg;
  const inset = pageInset(vg.geometry);
  const letterbox = letterboxBelowPage(vg, viewportH);
  const bottom = Math.max(inset.bottom, (bandPx - letterbox) / vg.screenScale);
  return { ...vg, geometry: { ...vg.geometry, inset: { ...inset, bottom } } };
}

/**
 * The viewport the same browser will have after the device rotates (#665).
 * Browser bars take height, never width, and are the same height in both
 * orientations, so: chrome = screen height here − viewport height; the other
 * viewport is the swapped screen minus that chrome. Null when the viewport is
 * not the screen's full width (Split View, Stage Manager, a desktop window):
 * there is no rotation to predict, and the caller fits one orientation only.
 */
export function otherOrientationViewport(
  viewportW: number,
  viewportH: number,
  screenW: number,
  screenH: number,
): { w: number; h: number } | null {
  const nums = [viewportW, viewportH, screenW, screenH];
  if (!nums.every(n => Number.isFinite(n) && n > 0)) return null;
  const short = Math.min(screenW, screenH);
  const long = Math.max(screenW, screenH);
  const portrait = viewportH >= viewportW;
  const screenWidthHere = portrait ? short : long;
  const screenHeightHere = portrait ? long : short;
  if (Math.abs(viewportW - screenWidthHere) > 1) return null;
  const chrome = screenHeightHere - viewportH;
  if (chrome < 0) return null;
  const otherW = portrait ? long : short;
  const otherH = (portrait ? short : long) - chrome;
  if (otherH <= 0) return null;
  return { w: otherW, h: otherH };
}
