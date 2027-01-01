/**
 * The paged BarStock body: one songbook page at a time, scaled to fit the
 * screen, turned by swipe (or by the parent through `page`). Nothing scrolls.
 * Pure decisions live in barstockPagedLogic.ts.
 *
 * Position in the song, not the page number, is the shared coordinate. The
 * component remembers where the reader is (the anchor: the row at the top of
 * their page, or the metronome dot's measure while it plays) and, when a
 * re-layout (rotation, key, text size, barlines) reshuffles the pages, asks the
 * parent for the page that now holds it (pageForAnchor, #740).
 */
import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { PrintChart } from '@/lib/printChartModel';
import {
  LETTER_GEOMETRY, PAGE_INDICATOR_BAND_PX, PAGE_INDICATOR_BOTTOM_PX, PAGE_INDICATOR_PILL, letterboxBelowPage, otherOrientationViewport, phoneViewerGeometry, viewerGeometry, withPageIndicatorBand,
} from '@/lib/songbookGeometry';
import { SongbookSheet, useSongbookLayout, type SongbookLayout, type SongbookRowMark } from '@/components/print/songbookLayout';
import { barlinesShown, type BarlineStyle } from '@/lib/songbookBarlines';
import { VIEWER_CHROME_BACKDROP_FLAT } from '@/utils/viewerToolbarLogic';
import { pageIndicatorText } from './pdfViewerLogic';
import { pagedBandPx } from './metronomeControlLogic';
import {
  PHONE_PAGE_TYPE_SCALE, clampPage, heldAtEnd, pageForAnchor, pageForMeasure, pagedChromeInk, pagedPillGround, swipeCloses, swipeDirection, topRowOf, turnPage,
  type PageAnchor,
} from './barstockPagedLogic';
import '@/components/print/printLayouts.css';

export interface BarstockPagedBodyProps {
  chart: PrintChart;
  barlineStyle: BarlineStyle;
  textStep: number;
  updatedAt?: string;
  /** 0-indexed. Owned by the parent so the keyboard handler can turn pages. */
  page: number;
  onPageChange: (page: number) => void;
  /** Reported after every layout. */
  onNumPages: (numPages: number) => void;
  /** #710: the gap under the centred full-size page, in screen px (0 when the
   *  page fills the body, and in the phone layout). Reported whenever the
   *  body or the page geometry changes; the viewer picks the floating
   *  control's ink from it. */
  onLetterboxChange?: (px: number) => void;
  /** A swipe past the first or last page. */
  onEdgeSwipe?: (dir: 'forward' | 'backward') => void;
  /** #858: a single-finger swipe down. The viewer decides whether it may close. */
  onSwipeClose?: () => void;
  /** The row carrying the metronome dot (playing) or the armed start dot. */
  markedRow?: SongbookRowMark | null;
  /** A tap on a row, reported as the row's first measure. */
  onRowTap?: (measureStart: number) => void;
  /** The engine measure the dot is on, or null when not playing. The page turns to hold it. */
  followMeasure?: number | null;
  /** #728: the phone page layout (one column, fixed type scale, tighter
   *  margins, no fit ladder). Default false: the full-size page. */
  phone?: boolean;
  /** Default true. The phone layout draws the page indicator in the viewer's
   *  bottom dock instead, beside the page, never over a row. */
  showIndicator?: boolean;
  /** Default false. The chords view (#1087): square rows, fitted to one page
   *  in type as large as fits (useSongbookLayout), in place of the ladder. */
  squareRows?: boolean;
  /** Default false: the page reserves the page indicator's band
   *  (`PAGE_INDICATOR_BAND_PX`), which clears the regular 40px floating
   *  control. True only in the BarStock viewer, whose floating control is the
   *  larger one on a big landscape window: the page then reserves the taller
   *  band that control needs (`pagedBandPx`). */
  largeControlBand?: boolean;
  /** The window's width and height, for `largeControlBand`: the band is by the
   *  window, not by this body, whose width a docked panel takes. Pass both from
   *  the same box. Default: the body's own. */
  viewportWidth?: number;
  viewportHeight?: number;
}

/** The physical screen, on a touch tablet only (coarse primary pointer). */
function deviceScreen(): { w: number; h: number } | undefined {
  if (typeof window === 'undefined' || !window.screen || typeof window.matchMedia !== 'function') return undefined;
  if (!window.matchMedia('(pointer: coarse)').matches) return undefined;
  const w = window.screen.width;
  const h = window.screen.height;
  return w > 0 && h > 0 ? { w, h } : undefined;
}

/** The row at the top of `page`: where a reader on that page is. Null for an empty page. */
function rowAnchor(layout: SongbookLayout, page: number): PageAnchor | null {
  const row = topRowOf(layout.pages, page);
  return row === null ? null : { row };
}

function sameLayout(a: SongbookLayout, b: SongbookLayout): boolean {
  return JSON.stringify(a.pages) === JSON.stringify(b.pages)
    && JSON.stringify(a.pageFirstMeasures) === JSON.stringify(b.pageFirstMeasures);
}

function BarstockPagedBodyImpl({
  chart, barlineStyle, textStep, updatedAt, page, onPageChange, onNumPages, onEdgeSwipe, onSwipeClose,
  markedRow, onRowTap, followMeasure, phone = false, showIndicator = true, onLetterboxChange, squareRows = false, largeControlBand = false,
  viewportWidth, viewportHeight,
}: BarstockPagedBodyProps): ReactNode {
  const rootRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number; screen?: { w: number; h: number } } | null>(null);

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const screen = deviceScreen();
      setSize(prev => (
        prev && prev.w === r.width && prev.h === r.height && prev.screen?.w === screen?.w && prev.screen?.h === screen?.h
          ? prev
          : { w: r.width, h: r.height, screen }
      ));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const hasSize = size !== null && size.w > 0 && size.h > 0;
  // Before a real size arrives the layout engine still needs a geometry; the
  // letter page it gets is never shown.
  const device = size?.screen ? Math.min(size.screen.w, size.screen.h) : undefined;
  // The phone page is drawn at its variant's type scale and never shrunk to
  // fit, so there is no ladder step to agree on across a rotation (#665) and
  // no other-orientation fit to predict. The full-size page reserves the
  // band its page indicator floats in (#740), in both orientations, so the
  // ladder step agreed across a rotation is budgeted the same way; the
  // letterbox under a page shorter than its viewport counts toward it (#746).
  const bandPx = !largeControlBand
    ? PAGE_INDICATOR_BAND_PX
    : hasSize ? pagedBandPx(viewportWidth ?? size.w, viewportHeight ?? size.h) : PAGE_INDICATOR_BAND_PX;
  const vg = hasSize
    ? (phone ? phoneViewerGeometry(size.w, size.h, PHONE_PAGE_TYPE_SCALE) : withPageIndicatorBand(viewerGeometry(size.w, size.h, device), size.h, bandPx))
    : null;
  const geometry = vg?.geometry ?? LETTER_GEOMETRY;
  const other = hasSize && !phone && size.screen ? otherOrientationViewport(size.w, size.h, size.screen.w, size.screen.h) : null;
  const fitAlsoFor = other
    ? withPageIndicatorBand(viewerGeometry(other.w, other.h, device), other.h, largeControlBand ? pagedBandPx(other.w, other.h) : PAGE_INDICATOR_BAND_PX).geometry
    : undefined;

  const { measurers, layout } = useSongbookLayout(chart, {
    geometry, fitAlsoFor, textStep, showBarlines: barlinesShown(barlineStyle), updatedAt,
    ladder: !phone, measureClass: phone ? 'sbv-phone' : undefined, squareRows,
  });
  // The layout's square choice, only when it made one.
  const sheetSquare = layout?.columns !== undefined && layout.barsPerRow !== undefined
    ? { columns: layout.columns, barsPerRow: layout.barsPerRow }
    : undefined;

  const onPageChangeRef = useRef(onPageChange);
  const onNumPagesRef = useRef(onNumPages);
  const onLetterboxChangeRef = useRef(onLetterboxChange);
  useEffect(() => {
    onPageChangeRef.current = onPageChange;
    onNumPagesRef.current = onNumPages;
    onLetterboxChangeRef.current = onLetterboxChange;
  });

  // #710: the letterbox under the page is what the floating control floats
  // over when it is deep enough. Zero in the phone layout (the control is in
  // the dock) and until the body has a size.
  const letterbox = vg && hasSize && !phone ? letterboxBelowPage(vg, size.h) : 0;
  useEffect(() => {
    onLetterboxChangeRef.current?.(letterbox);
  }, [letterbox]);

  // Where the reader is (PageAnchor), and the layout it was read from.
  const anchorRef = useRef<PageAnchor | null>(null);
  const seenLayoutRef = useRef<SongbookLayout | null>(null);
  const layoutRef = useRef<SongbookLayout | null>(null);
  const pageRef = useRef(page);
  // The page this component last asked for because a new layout arrived. Its
  // arrival as a `page` prop is not the reader's doing and must not move the
  // anchor. A single slot, cleared on every `page` change, so a request the
  // parent never echoed (batched updates) cannot linger and swallow a later turn.
  const pendingRef = useRef<number | null>(null);

  useEffect(() => {
    if (!layout || !hasSize) return;
    layoutRef.current = layout;
    const prev = seenLayoutRef.current;
    seenLayoutRef.current = layout;
    const current = clampPage(pageRef.current, layout.pages.length);
    if (!prev || heldAtEnd(pageRef.current)) {
      // First layout, or a reader held at the end (an arrival by paging back):
      // they are on this layout's last page, so there is no page to ask for.
      anchorRef.current = rowAnchor(layout, current);
    } else if (!sameLayout(prev, layout)) {
      const target = pageForAnchor(layout, anchorRef.current);
      if (target !== pageRef.current) {
        pendingRef.current = target;
        onPageChangeRef.current(target);
      }
    }
    onNumPagesRef.current(layout.pages.length);
  }, [layout, hasSize]);

  // A page change that is not the echo of our own request is the reader's
  // action (a swipe here, or the parent's keyboard turn): it moves the anchor.
  useEffect(() => {
    pageRef.current = page;
    const isEcho = pendingRef.current === page;
    pendingRef.current = null;
    if (isEcho) return;
    const l = layoutRef.current;
    if (!l) return;
    const anchor = rowAnchor(l, page);
    if (anchor) anchorRef.current = anchor;
  }, [page]);

  // Follow the dot. The page turns when the measure's page changes, not on
  // every beat, so a reader who swiped away is left alone until the dot next
  // crosses a page. Cleared when play stops. On a re-layout this effect never
  // requests a page (the anchor effect owns that); it only re-bases its memory
  // on the page the dot's measure occupies under the new layout.
  const followPageRef = useRef<number | null>(null);
  const followLayoutRef = useRef<SongbookLayout | null>(null);
  useEffect(() => {
    if (followMeasure === null || followMeasure === undefined) {
      // Play just stopped (#740): the dot is gone, so the anchor goes back to
      // the row at the top of the page the reader is on. Left on the dot's
      // last measure, a later rotation landed on the page holding that
      // measure: a one-page portrait chart rotated to page 2 of 2. The page
      // the reader is on is the outstanding request when there is one
      // (#747): the parent will echo it, and the `page` prop still in hand
      // is the page a re-layout has already moved them off.
      if (followPageRef.current !== null && layout) {
        const anchor = rowAnchor(layout, pendingRef.current ?? pageRef.current);
        if (anchor) anchorRef.current = anchor;
      }
      followPageRef.current = null;
      // A layout that arrives while stopped is not "a change during play".
      if (layout) followLayoutRef.current = layout;
      return;
    }
    if (!layout) return;
    const target = pageForMeasure(layout.pageFirstMeasures, followMeasure);
    // Only a layout change DURING play re-bases silently. The first layout ever
    // seen (ref null) and a play start both fall through and turn to the dot.
    // Compared by content, like the anchor effect: an equal-content rebuild in
    // the same render as a page crossing must still turn.
    if (followLayoutRef.current !== null && !sameLayout(followLayoutRef.current, layout)) {
      followLayoutRef.current = layout;
      followPageRef.current = target;
      return;
    }
    followLayoutRef.current = layout;
    if (target !== followPageRef.current) {
      followPageRef.current = target;
      if (target !== pageRef.current) onPageChangeRef.current(target);
    }
    // While the reader is on the dot's page, the dot is where they are reading:
    // it becomes the anchor, so a re-layout (handled by the anchor effect,
    // which runs first in the same commit) lands on the page that holds the
    // dot rather than the page that holds this page's first measure. A reader
    // who swiped away keeps their own anchor.
    if (pageRef.current === followPageRef.current) anchorRef.current = { measure: followMeasure };
  }, [followMeasure, layout]);

  // Swipe: single touch only. A second finger cancels the gesture.
  const touchRef = useRef<{ x: number; y: number } | null>(null);
  const multiTouchRef = useRef(false);

  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) {
      multiTouchRef.current = true;
      touchRef.current = null;
      return;
    }
    if (multiTouchRef.current) return;
    touchRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touchRef.current;
    if (e.touches.length === 0) multiTouchRef.current = false;
    touchRef.current = null;
    if (!start || !layout || !vg) return;
    const end = e.changedTouches[0];
    if (!end) return;
    const dx = end.clientX - start.x;
    const dy = end.clientY - start.y;
    if (swipeCloses(dx, dy, 1)) {
      onSwipeClose?.();
      return;
    }
    const dir = swipeDirection(dx, dy);
    if (!dir) return;
    const numPages = layout.pages.length;
    const current = clampPage(page, numPages);
    const next = turnPage(current, numPages, dir);
    if (next === null) onEdgeSwipe?.(dir);
    else onPageChange(next);
  };

  const currentPage = layout ? clampPage(page, layout.pages.length) : 0;

  return (
    <div
      ref={rootRef}
      data-testid="barstock-paged-body"
      // #676: a tap in here — the page or the letterbox around it — toggles
      // the viewer toolbar; a tap on a row is the row's (it arms the start).
      data-viewer-chart
      data-phone-layout={phone ? 'true' : undefined}
      className="flex-1 min-h-0 relative overflow-hidden flex items-center justify-center"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {measurers}
      {layout && vg && (
        <>
          <div
            className="sbv-page-wrap"
            style={{ width: vg.geometry.pageWidth * vg.screenScale, height: vg.geometry.pageHeight * vg.screenScale }}
          >
            <SongbookSheet
              chart={chart}
              layout={layout}
              pageIndex={currentPage}
              geometry={vg.geometry}
              barlineStyle={barlineStyle}
              updatedAt={updatedAt}
              markedRow={markedRow ?? null}
              onRowTap={onRowTap}
              squareRows={sheetSquare}
              className={phone ? 'sbv-page sbv-phone' : 'sbv-page'}
              style={{
                width: vg.geometry.pageWidth,
                height: vg.geometry.pageHeight,
                ['--sbv-scale' as string]: vg.screenScale,
              }}
            />
          </div>
          {showIndicator && (
            // Floats in the band the page reserves for it (#740,
            // withPageIndicatorBand), so it never covers the footer or a row.
            <div className="absolute inset-x-0 flex justify-center pointer-events-none z-30" style={{ bottom: PAGE_INDICATOR_BOTTOM_PX }}>
              <div
                data-testid="barstock-page-indicator"
                // "page n of m" is read at a glance mid-song, so it is twice the
                // size of the single-page "(1 page)" label (Nico, 2026-10-01).
                // The tall form is sized in px from the band constants, so a
                // large root font cannot push it out of its band (#746).
                // text-ink-strong in a floating ink, never the body's (light
                // under Studio, #563). Which floating ink follows the ground
                // under the pill (pagedPillGround): the dark one over the
                // near-white sheet, the light one when a portrait page leaves
                // a letterbox deep enough to hold the pill (834×1194 measured
                // 1.02:1 with the dark ink there). Foreground, per the
                // translucent-chrome rule: the backdrop stays as it is. The
                // halo (viewer-floating-halo) covers a letterbox that cuts
                // through the glyphs (~20px in iPad Safari portrait).
                className={`${layout.pages.length > 1 ? 'px-5' : 'text-xs px-2.5 py-0.5'} font-medium rounded-full ${pagedChromeInk(pagedPillGround(letterbox, layout.pages.length > 1))} text-ink-strong viewer-floating-halo ${VIEWER_CHROME_BACKDROP_FLAT}`}
                style={layout.pages.length > 1
                  ? {
                      fontSize: PAGE_INDICATOR_PILL.fontSizePx,
                      lineHeight: `${PAGE_INDICATOR_PILL.lineHeightPx}px`,
                      paddingTop: PAGE_INDICATOR_PILL.paddingYPx,
                      paddingBottom: PAGE_INDICATOR_PILL.paddingYPx,
                    }
                  : undefined}
              >
                {pageIndicatorText(currentPage + 1, layout.pages.length)}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export const BarstockPagedBody = memo(BarstockPagedBodyImpl);
