// Pure logic extracted from PDFViewer.tsx for testability

import type { PageRange } from '@/types/chartRef';
import { pagedViewerFits, swipeDirection } from './barstockPagedLogic';

// ============================================================================
// Toolbar auto-hide
// ============================================================================

/**
 * How long the floating toolbar stays up after the last interaction. Was 4s;
 * #676 (Nico, 2026-10-03: "it's staying too long — reduce it by about 30 to
 * 40%") cut it to 2.5s. 2026-12-23: Bill could not pick an icon in 2.5 s, so it
 * is 4s again; a mouse resting on the toolbar holds it past this (useViewerChrome).
 */
export const NAV_HIDE_MS = 4000;

/**
 * Extra linger granted when the user touches the toolbar itself (as opposed
 * to merely moving the mouse). Nico, 2026-09-02: "add 10 more seconds once
 * the user interacts with any of it." — cut to 5s on the 2026-09-03 device
 * smoke ("10 seconds extra is too long"), and to 3s with #676. 2026-12-23: Bill
 * could not pick an icon in 2.5 s; with the base at 4s the extension is 1.5s, so
 * a touch on the toolbar still holds it 5.5s in all.
 */
export const NAV_INTERACT_EXTEND_MS = 1_500;

/**
 * Delay before the toolbar hides, given an optional "keep it up until"
 * deadline. Never shorter than `base`; a null or already-past deadline is
 * ignored, so a window-level mousemove that follows a toolbar tap lands on
 * the same long delay instead of clobbering it.
 */
export function navHideDelay(now: number, extendedUntil: number | null, base = NAV_HIDE_MS): number {
  if (extendedUntil === null) return base;
  return Math.max(base, extendedUntil - now);
}

// Standard letter size PDF page: 8.5" x 11" at 72 DPI
const STANDARD_PAGE_WIDTH = 612;
const STANDARD_PAGE_HEIGHT = 792;
const HEADER_HEIGHT = 60;
const SCALE_BOOST = 1.04;
const MIN_SCALE = 0.8;
const MAX_SCALE = 3.0;

/**
 * Calculate optimal PDF scale based on viewport dimensions.
 *
 * #587: the page (a single page in portrait, a page pair in landscape) must
 * never render wider than the viewport. The old portrait branch ignored
 * width entirely, and both branches let MIN_SCALE re-inflate the scale past
 * whatever width fit had already computed — on a phone-width viewport,
 * MIN_SCALE (0.8) alone renders a page ~490px wide, which overflows every
 * phone screen in portrait. So `widthScale` is now a hard ceiling that both
 * the boosted fit and the MIN_SCALE floor are capped to; height is free to
 * under-fill (normal, scrollable) but width never overflows (not scrollable
 * — PDFViewer's page wrapper clips with overflow-hidden, so an overflow was
 * previously just cropped content, not a scrollbar).
 */
export function calculateOptimalScale(
  viewportW: number,
  viewportH: number,
  isLandscape: boolean,
): number {
  const availableHeight = viewportH - HEADER_HEIGHT;
  const heightScale = availableHeight / STANDARD_PAGE_HEIGHT;
  const pageWidthFactor = isLandscape ? STANDARD_PAGE_WIDTH * 2 : STANDARD_PAGE_WIDTH;
  const widthScale = viewportW / pageWidthFactor;

  const fitScale = Math.min(heightScale, widthScale) * SCALE_BOOST;
  const maxScale = Math.min(MAX_SCALE, widthScale);
  const minScale = Math.min(MIN_SCALE, maxScale);
  return Math.min(Math.max(fitScale, minScale), maxScale);
}

/**
 * Whether the chart box top-aligns its page and scrolls down it (issue 199):
 * only on a phone held in landscape. That is a viewport wider than it is tall
 * whose short side is under PAGED_MIN_SHORT_SIDE, the chord chart viewer's own
 * phone threshold. There the width fit is a hard ceiling and MIN_SCALE a floor,
 * so the page is far taller than the box (546 px in 390 at 844 x 390).
 *
 * Every other size keeps the centred, clipped box. A page can be a little
 * taller than its box there too (SCALE_BOOST, and an A4 page fitted as Letter):
 * that crop is meant to fall equally on the top and bottom margins, and a pedal
 * cannot scroll, so on an iPad on a stand nothing may move to the bottom edge.
 */
export function pdfChartBoxScrolls(viewportW: number, viewportH: number): boolean {
  if (!Number.isFinite(viewportW) || !Number.isFinite(viewportH)) return false;
  return viewportW > viewportH && !pagedViewerFits(viewportW, viewportH);
}

/** The chart box, the sheet inside it, and the error message shown in the sheet's place. */
export interface PdfChartClasses { box: string; sheet: string; error: string }

/** Every size but a phone in landscape: the box centres the sheet and clips it. */
const PDF_CHART_CENTRED: PdfChartClasses = {
  box: 'flex-1 overflow-hidden flex items-center justify-center',
  sheet: 'h-full flex flex-col items-center justify-center',
  error: 'flex items-center justify-center h-full',
};

/**
 * A phone in landscape: the sheet is centred by auto margins, which fall to
 * zero when it is taller than the box, so the page starts at the box's top
 * edge and the rest is reached by scrolling the box. Sideways the box still
 * clips: the width fit never overflows, and a sideways drag is the page turn.
 * The scrollbar is not drawn.
 */
const PDF_CHART_SCROLLING: PdfChartClasses = {
  box: 'flex-1 min-h-0 overflow-x-hidden overflow-y-auto flex justify-center [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
  sheet: 'my-auto flex flex-col items-center',
  error: 'flex items-center justify-center my-auto',
};

export function pdfChartClasses(boxScrolls: boolean): PdfChartClasses {
  return boxScrolls ? PDF_CHART_SCROLLING : PDF_CHART_CENTRED;
}

/** A sideways swipe turns the page once it travels further than this. */
const PAGE_SWIPE_MIN_PX = 50;

/**
 * Which way a finished drag turns the page, or null. Where the chart box
 * scrolls (a phone in landscape) it is the chord chart viewer's rule,
 * swipeDirection: a page swipe travels further sideways than up or down, so a
 * drag up the page that drifts sideways is a scroll. Everywhere else nothing
 * scrolls, so sideways travel alone decides and a diagonal flick turns the
 * page, as it always did.
 */
export function pdfSwipeDirection(dx: number, dy: number, boxScrolls: boolean): 'forward' | 'backward' | null {
  if (boxScrolls) return swipeDirection(dx, dy);
  if (dx < -PAGE_SWIPE_MIN_PX) return 'forward';
  if (dx > PAGE_SWIPE_MIN_PX) return 'backward';
  return null;
}

/**
 * Whether a swipe down may close the viewer, given how far the chart box was
 * scrolled when the touch began (issue 199). Only from the top of the page:
 * lower down, the same drag is the reader scrolling back up to the title.
 */
export function swipeDownClosesFromScroll(scrollTopAtTouchStart: number): boolean {
  return scrollTopAtTouchStart <= 0;
}

/** How far the scale may sit from the last fitted scale and still count as "at fit". */
export const FIT_SCALE_TOLERANCE = 0.01;

/**
 * Whether a window resize re-fits the page. An orientation flip always does.
 * A size change without a flip (browser zoom, a resized window, fullscreen)
 * does only while the page is still at the scale the last fit set and no pinch
 * is under way: a reader's own zoom survives it.
 */
export function shouldRefitOnResize(input: {
  orientationChanged: boolean;
  sizeChanged: boolean;
  scale: number;
  lastFitScale: number | null;
  pinching: boolean;
}): boolean {
  if (input.orientationChanged) return true;
  if (!input.sizeChanged || input.pinching) return false;
  if (input.lastFitScale === null) return true;
  return Math.abs(input.scale - input.lastFitScale) <= FIT_SCALE_TOLERANCE;
}

/** Compute the next page after navigation, with clamping */
export function computeNextPage(
  current: number,
  total: number,
  pagesPerView: number,
  direction: 'forward' | 'backward',
): number {
  if (direction === 'forward') {
    return Math.min(current + pagesPerView, total - pagesPerView + 1);
  } else {
    return Math.max(current - pagesPerView, 1);
  }
}

/**
 * #657: the left page to show after the view width changes (rotation, or the
 * page count arriving). A two-page view anchored on the last page of a chart
 * would show that page alone, so pull the left page back until the view is
 * full. Never below 1, whatever numPages says (0 before the document loads).
 */
export function pageForOrientation(
  currentPage: number,
  numPages: number,
  pagesPerView: number,
): number {
  return Math.max(1, Math.min(currentPage, Math.max(1, numPages - pagesPerView + 1)));
}

/**
 * The page a chart opens on when a page-back arrived from the next song: the
 * left page (1-based) of its last view, the page a forward turn ends on. Null
 * when there is nothing to apply: no intent, a following user (the leader
 * sets the page), or no pages counted.
 */
export function arrivalPage(input: { arriveAtEnd: boolean; isFollowing: boolean; numPages: number; pagesPerView: number }): number | null {
  if (!input.arriveAtEnd || input.isFollowing || input.numPages <= 0) return null;
  return pageForOrientation(input.numPages, input.numPages, input.pagesPerView);
}

export interface RotationMemo { portraitPage: number; landscapePage: number }

/**
 * #657: a page turn off the landscape page the memo recorded means the reader
 * has turned pages, so the memo is dropped for good. Turning forward and back
 * to the same page must not look like "no page turned".
 */
export function rotationMemoAfterPageChange(
  memo: RotationMemo | null,
  currentPage: number,
): RotationMemo | null {
  return memo && currentPage !== memo.landscapePage ? null : memo;
}

/**
 * #657: the portrait page after rotating back from landscape. `landscapeEntryPage`
 * is the left page landscape was given on rotation; if the reader is still on it
 * they turned no page there, so the portrait page from before the rotation comes
 * back. If they turned pages, the landscape left page is kept.
 */
export function pageOnReturnToPortrait(
  currentPage: number,
  numPages: number,
  landscapeEntryPage: number | null,
  portraitPageBeforeRotation: number | null,
): number {
  if (
    landscapeEntryPage !== null &&
    portraitPageBeforeRotation !== null &&
    currentPage === landscapeEntryPage
  ) {
    return pageForOrientation(portraitPageBeforeRotation, numPages, 1);
  }
  return pageForOrientation(currentPage, numPages, 1);
}

/**
 * #299: footer label for the page-position indicator.
 * Ported from the retired iOS app's PDFViewerView.pageIndicatorText: "(1 page)" as confirmation
 * on single-page PDFs, "(page N of M)" otherwise — lowercase, parenthesized.
 * `currentPage` is 1-indexed (the old iOS app stored it 0-indexed).
 * In two-page landscape the label names the left page only.
 */
export function pageIndicatorText(currentPage: number, numPages: number): string {
  if (numPages <= 1) return '(1 page)';
  return `(page ${currentPage} of ${numPages})`;
}

// ============================================================================
// One song of a PDF with many songs: the viewer shows its page range only
// ============================================================================

/**
 * How many pages the viewer shows: the whole document with no range, else the
 * range's pages that the document really has. A contents file can name pages
 * past the PDF's end (it can be edited by hand): those are dropped, and a range
 * wholly past the end counts 0, which the viewer shows as a failed state. 0
 * while no document has loaded.
 */
export function rangePageCount(range: PageRange | undefined, docPages: number): number {
  if (!range) return docPages;
  return Math.max(0, Math.min(range.last, docPages) - range.first + 1);
}

/**
 * What the viewer offers for one song of a PDF with many songs whose pages are
 * missing (its range lies wholly past the PDF's end): nothing to print, to add
 * to a setlist or to share with a band. All on otherwise; each control's own
 * gate still applies.
 */
export function songPagesActions(pagesMissing: boolean): { print: boolean; addToSetlist: boolean; share: boolean } {
  return { print: !pagesMissing, addToSetlist: !pagesMissing, share: !pagesMissing };
}

/**
 * Whether the ⋯ menu offers "Edit songs in this PDF": a handler is given, and the open chart is a song of a PDF with
 * many songs (whatever its length) or a loaded PDF of more than one page. A Browse row has no page count for a
 * one-chart PDF; the viewer's loaded document does, and 0 means not loaded yet.
 */
export function showsEditSongsRow(hasHandler: boolean, pageRange: PageRange | undefined, docPages: number): boolean {
  return hasHandler && (pageRange !== undefined || docPages > 1);
}

/** The document's page number for the viewer's page `viewPage` (1-based within the song). */
export function docPageOf(range: PageRange | undefined, viewPage: number): number {
  return range ? range.first + viewPage - 1 : viewPage;
}

/**
 * #299: the indicator is persistent (never rides the auto-hiding toolbar,
 * as in the retired iOS app) but only exists once a document is actually on screen —
 * hidden while loading (no page count yet) and on the error screen.
 */
export function shouldShowPageIndicator(numPages: number, hasError: boolean): boolean {
  return numPages > 0 && !hasError;
}

export type MetronomeButtonResult =
  | 'toggle'       // toggle play/pause (overlay visible or session active)
  | 'auto-start'   // auto-start (conditions met)
  | 'show-overlay'; // show the metronome overlay

/** Determine what the metronome button should do given current state */
export function metronomeButtonAction(
  showOverlay: boolean,
  sessionActive: boolean,
  autoStart: boolean,
  tempoLoaded: boolean,
  catalogBpm: number | null,
): MetronomeButtonResult {
  if (showOverlay) return 'toggle';
  if (sessionActive) return 'toggle';
  if (autoStart && tempoLoaded && catalogBpm) return 'auto-start';
  return 'show-overlay';
}

export type KeyboardResult =
  | { action: 'prev-page'; page: number }
  | { action: 'next-page'; page: number }
  | { action: 'prev-song' }
  | { action: 'next-song' }
  | { action: 'close-overlay' }
  | { action: 'close-modal' }
  /** #751: Space under a modal or menu closes it and toggles the metronome. */
  | { action: 'close-modal-and-toggle' }
  | { action: 'exit-fullscreen' }
  | { action: 'close' }
  | { action: 'toggle-fullscreen' }
  | { action: 'toggle-metronome' }
  /** #725: the viewer does nothing, but the key's default must still be
   *  prevented. Chrome leaves focus on a toolbar button after a click, and an
   *  un-prevented Space re-activates that button. */
  | { action: 'swallow' }
  | { action: 'none' };

interface KeyboardContext {
  currentPage: number;
  numPages: number;
  isLandscape: boolean;
  isFullscreen: boolean;
  showMetronomeOverlay: boolean;
  metronomeSessionActive: boolean;
  hasSetlistNav: boolean;
  setlistIndex: number;
  setlistTotal: number;
  /** #269: focus is in a text field / select — the viewer must keep its hands
   *  off every key, including `f` and Space (a modal over the viewer has real
   *  text inputs, and `f` would otherwise toggle fullscreen mid-word). */
  textEntryFocused: boolean;
  /** #309: a toolbar button got focus by keyboard (spaceActivatesFocusedControl)
   *  — Space is that button's activation, not the metronome's. */
  controlFocusedByKeyboard: boolean;
  /** #269: a viewer-owned modal or dropdown is up — Escape closes that, not
   *  the whole viewer underneath it; Space closes it and toggles the
   *  metronome (#751); the other keys are inert. */
  modalOpen: boolean;
  /** #751: the open surface is Chart Options or the ⋯ menu, where Space closes
   *  it and toggles the metronome; other surfaces swallow Space. */
  spaceClosesSurface?: boolean;
  /** #660: how many pages the view shows right now. Defaults to two in
   *  landscape and one in portrait; a docked side panel makes it one. */
  pagesPerView?: number;
  /** #705 review: a following user's viewer sits under the follower view and
   *  still hears the keyboard. Space toggles a session running here, never
   *  starts one. Defaults to false. */
  isFollowing?: boolean;
  /** #830: the Groove Sync follower view is up over this viewer — it hears
   *  nothing. Defaults to false. */
  covered?: boolean;
  /** #981: Cmd, Ctrl or Alt is held (hasCommandModifier). The combination is
   *  the browser's (Cmd-F find, Alt-Left back), so the viewer does nothing and
   *  the caller must not preventDefault. Defaults to false. */
  commandModifier?: boolean;
}

/** #830: a viewer is covered while its user follows a session and the
 *  follower view is up over it. Its key and click routers stand down. */
export function isViewerCovered(isFollowing: boolean | undefined, showFollowerView: boolean | undefined): boolean {
  return !!isFollowing && !!showFollowerView;
}

/** The `key` values keyboardAction switches on. */
const ROUTER_KEYS: ReadonlySet<string> = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Escape', 'f', 'F', ' ',
]);

/** Older names for router keys: iPadOS WebKit's UIKeyInput* and the legacy
 *  IE/old-spec arrow names. */
const KEY_ALIASES: Readonly<Record<string, string>> = {
  UIKeyInputLeftArrow: 'ArrowLeft',
  UIKeyInputRightArrow: 'ArrowRight',
  UIKeyInputUpArrow: 'ArrowUp',
  UIKeyInputDownArrow: 'ArrowDown',
  UIKeyInputPageUp: 'PageUp',
  UIKeyInputPageDown: 'PageDown',
  UIKeyInputEscape: 'Escape',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
};

/** The six navigation keys an unnamed key may fall back to, by `code`. */
const NAV_CODES: ReadonlySet<string> = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown']);

/** The same six by legacy `keyCode`. */
const NAV_KEYCODES: Readonly<Record<number, string>> = {
  33: 'PageUp', 34: 'PageDown', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown',
};

/** The canonical `key` for keyboardAction, so a page-turner pedal that sends
 *  an older or unnamed key still turns the page. A key the router knows passes
 *  through; an older name is mapped; an unnamed key (`Unidentified` or empty)
 *  falls back to `code`, then `keyCode`, for the four arrows, PageUp and
 *  PageDown only. Anything else, a printable character above all, is returned
 *  unchanged. */
export function normalizeViewerKey(e: { key?: string; code?: string; keyCode?: number }): string {
  const key = e.key ?? '';
  if (ROUTER_KEYS.has(key)) return key;
  const alias = KEY_ALIASES[key];
  if (alias) return alias;
  if (key !== '' && key !== 'Unidentified') return key;
  if (e.code && NAV_CODES.has(e.code)) return e.code;
  const fromKeyCode = e.keyCode !== undefined ? NAV_KEYCODES[e.keyCode] : undefined;
  return fromKeyCode ?? key;
}

/** Map a keyboard event key to a viewer action */
export function keyboardAction(key: string, ctx: KeyboardContext): KeyboardResult {
  if (ctx.covered || ctx.commandModifier) return { action: 'none' };
  const pagesPerView = ctx.pagesPerView ?? (ctx.isLandscape ? 2 : 1);

  if (ctx.textEntryFocused) return { action: 'none' };
  if (ctx.modalOpen) {
    if (key === 'Escape') return { action: 'close-modal' };
    // A keyboard-focused control keeps Space (#309). Otherwise preventDefault
    // (every non-none result) stops a pointer-focused opener being re-clicked
    // (#735). #751: under Chart Options or the ⋯ menu Space also closes the
    // surface and toggles the metronome (a follower with no session only
    // closes); every other surface just swallows it.
    if (key === ' ' && !ctx.controlFocusedByKeyboard) {
      if (!ctx.spaceClosesSurface) return { action: 'swallow' };
      if (ctx.isFollowing && !ctx.metronomeSessionActive) return { action: 'close-modal' };
      return { action: 'close-modal-and-toggle' };
    }
    return { action: 'none' };
  }

  switch (key) {
    // Ruled 2026-12-26: PageUp and ArrowUp are ArrowLeft, PageDown and
    // ArrowDown are ArrowRight, so a page-turner pedal in page-key or up/down
    // mode turns pages. They share every guard above; a none result leaves the
    // key to the browser (a text field, a menu or modal that scrolls).
    case 'ArrowLeft':
    case 'ArrowUp':
    case 'PageUp':
      if (ctx.currentPage > 1) {
        return { action: 'prev-page', page: computeNextPage(ctx.currentPage, ctx.numPages, pagesPerView, 'backward') };
      } else if (ctx.hasSetlistNav && ctx.setlistIndex > 0) {
        return { action: 'prev-song' };
      }
      return { action: 'none' };

    case 'ArrowRight':
    case 'ArrowDown':
    case 'PageDown':
      if (ctx.currentPage + pagesPerView <= ctx.numPages) {
        return { action: 'next-page', page: computeNextPage(ctx.currentPage, ctx.numPages, pagesPerView, 'forward') };
      } else if (ctx.hasSetlistNav && ctx.setlistIndex < ctx.setlistTotal - 1) {
        return { action: 'next-song' };
      }
      return { action: 'none' };

    case 'Escape':
      if (ctx.showMetronomeOverlay) return { action: 'close-overlay' };
      if (ctx.isFullscreen) return { action: 'exit-fullscreen' };
      return { action: 'close' };

    case 'f':
    case 'F':
      return { action: 'toggle-fullscreen' };

    case ' ':
      // #725 ruling: Space starts or stops the metronome whenever no text
      // field, modal or menu has focus (both guards ran above). A focused
      // toolbar button blocks it only when the user reached it by keyboard
      // (#309), so a button left focused by a click never steals Space.
      if (ctx.controlFocusedByKeyboard) return { action: 'none' };
      // The metronome overlay owns the keyboard while it is up: Escape closes it, Space is
      // swallowed, arrows still turn pages (#735).
      if (ctx.showMetronomeOverlay) return { action: 'swallow' };
      if (ctx.isFollowing && !ctx.metronomeSessionActive) return { action: 'none' };
      return { action: 'toggle-metronome' };

    default:
      return { action: 'none' };
  }
}
