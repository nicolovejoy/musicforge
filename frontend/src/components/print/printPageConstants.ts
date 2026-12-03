/**
 * US Letter in CSS reference pixels (96dpi, matching the `in` unit browsers
 * use for `@page`/print). The songbook sheet's type is designed on this page
 * (#258); the printed page is the area inside PRINT_PAGE_MARGIN_IN
 * (`printGeometry`, #786).
 */
export const PAGE_WIDTH_PX = 816;  // 8.5in @ 96dpi
export const PAGE_HEIGHT_PX = 1056; // 11in @ 96dpi

/**
 * The printed page's margin, applied by the browser through `@page`
 * (PRINT_PAGE_RULE), never drawn inside a full-size sheet. iPad Safari
 * ignores the `@page` margin and prints inside its own (about 0.35 to 0.4in);
 * a sheet drawn a full 11in tall then spilled onto an extra page, so Monday's
 * two pages printed as four (2026-10-18). With the margin outside the sheet,
 * Safari's margin replaces ours instead of adding to it. 0.5in = 48px.
 */
export const PRINT_PAGE_MARGIN_IN = 0.5;

/**
 * The hidden print frame's side, in inches, square. iPad Safari paginates a
 * frame only up to the frame's own width, so it must hold the wider page
 * (landscape, 10in plus margins) or a landscape print comes out as one
 * sheet (2026-10-19). `PrintSurface.tsx` sizes the frame from it.
 */
export const PRINT_FRAME_SIDE_IN = 11;
