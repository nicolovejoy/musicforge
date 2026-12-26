import { describe, it, expect } from 'vitest';
import {
  LETTER_GEOMETRY, MIN_PAGE_HEIGHT_RATIO, PHONE_PAGE_INSET, SONGBOOK_UNIT_PX, columnWidth, columnsForWidth, contentWidth, otherOrientationViewport,
  PAGE_INDICATOR_BAND_PX, PAGE_INDICATOR_BOTTOM_PX, PAGE_INDICATOR_MAX_HEIGHT_PX, PAGE_INDICATOR_PILL,
  letterboxBelowPage, pageInset, phoneColumns, phoneViewerGeometry, viewerGeometry, withPageIndicatorBand,
  PRINT_PAGE_INSET, printGeometry, printOrientation, isLandscapePage,
} from './songbookGeometry';

describe('songbookGeometry', () => {
  it('letter geometry is the print page', () => {
    expect(LETTER_GEOMETRY).toEqual({ pageWidth: 816, pageHeight: 1056, columns: 2 });
    expect(SONGBOOK_UNIT_PX).toBeCloseTo(8.16, 5);
  });

  it('letter column width matches the print layout formula', () => {
    // The songbook sheet: (CONTENT_WIDTH - COLUMN_GAP_BASE * scale) / 2
    const content = 816 - 0.052 * 816 * 2;
    expect(contentWidth(LETTER_GEOMETRY)).toBeCloseTo(content, 5);
    expect(columnWidth(LETTER_GEOMETRY, 1)).toBeCloseTo((content - 0.044 * 816) / 2, 5);
    expect(columnWidth(LETTER_GEOMETRY, 0.72)).toBeCloseTo((content - 0.044 * 816 * 0.72) / 2, 5);
  });

  it('a letter-wide page has two columns', () => {
    expect(columnsForWidth(816)).toBe(2);
  });

  it('never returns fewer than two columns', () => {
    expect(columnsForWidth(300)).toBe(2);
    expect(columnsForWidth(0)).toBe(2);
  });

  describe('phone page (#728)', () => {
    const SCALE = 768 / 816;

    it('portrait phone: a screen-shaped one-column page at the given type scale, with the phone margins', () => {
      const v = phoneViewerGeometry(390, 844, SCALE);
      expect(v.screenScale).toBe(SCALE);
      expect(v.geometry.pageWidth).toBeCloseTo(390 / SCALE, 5);
      expect(v.geometry.pageHeight).toBeCloseTo(844 / SCALE, 5);
      expect(v.geometry.columns).toBe(1);
      expect(v.geometry.inset).toEqual(PHONE_PAGE_INSET);
      expect(contentWidth(v.geometry)).toBeCloseTo(390 / SCALE - PHONE_PAGE_INSET.side * 2, 5);
    });

    it('landscape phone: two columns at 844 wide; the type scale does not change with orientation', () => {
      const v = phoneViewerGeometry(844, 390, SCALE);
      expect(v.screenScale).toBe(SCALE);
      expect(v.geometry.columns).toBe(2);
      expect(v.geometry.pageHeight).toBeCloseTo(390 / SCALE, 5);
    });

    it('iPad Split View and Slide Over widths get one column', () => {
      expect(phoneViewerGeometry(320, 1024, SCALE).geometry.columns).toBe(1);
      expect(phoneViewerGeometry(507, 1024, SCALE).geometry.columns).toBe(1);
      expect(phoneColumns(507 / SCALE)).toBe(1);
    });

    it('a smaller type scale makes a larger design page (more rows), never fewer than one column', () => {
      const big = phoneViewerGeometry(390, 844, 0.8).geometry;
      expect(big.pageWidth).toBeGreaterThan(phoneViewerGeometry(390, 844, SCALE).geometry.pageWidth);
      expect(big.columns).toBe(1);
      expect(phoneColumns(0)).toBe(1);
    });

    it('the phone margins are tighter than the letter page\'s on every side', () => {
      const letter = pageInset(LETTER_GEOMETRY);
      expect(PHONE_PAGE_INSET.side).toBeLessThan(letter.side);
      expect(PHONE_PAGE_INSET.top).toBeLessThan(letter.top);
      expect(PHONE_PAGE_INSET.bottom).toBeLessThan(letter.bottom);
      // The dot gutter (2.6 units) still lies inside the side margin plus
      // the row's own dot offset (the dot is 0.9em left of the row).
      expect(PHONE_PAGE_INSET.side).toBeGreaterThan(2 * SONGBOOK_UNIT_PX);
    });

    it('an invalid viewport or scale falls back to the letter page at scale 1', () => {
      expect(phoneViewerGeometry(0, 844, SCALE)).toEqual({ geometry: LETTER_GEOMETRY, screenScale: 1 });
      expect(phoneViewerGeometry(390, 844, NaN)).toEqual({ geometry: LETTER_GEOMETRY, screenScale: 1 });
    });

    it('the letter and iPad pages keep the fixed margins', () => {
      expect(pageInset(LETTER_GEOMETRY)).toEqual({ top: 3.2 * SONGBOOK_UNIT_PX, side: 5.2 * SONGBOOK_UNIT_PX, bottom: 2.6 * SONGBOOK_UNIT_PX });
      expect(pageInset(viewerGeometry(1024, 768).geometry).side).toBe(5.2 * SONGBOOK_UNIT_PX);
    });
  });

  it('portrait iPad: one letter page, scaled to the screen width', () => {
    const v = viewerGeometry(768, 1024);
    expect(v.geometry).toEqual(LETTER_GEOMETRY);
    expect(v.screenScale).toBeCloseTo(768 / 816, 5);
  });

  it('landscape iPad: one screen-shaped page, three columns, same type scale as portrait', () => {
    const v = viewerGeometry(1024, 768);
    expect(v.screenScale).toBeCloseTo(768 / 816, 5);
    expect(v.geometry.pageWidth).toBeCloseTo(1024 / (768 / 816), 3);
    expect(v.geometry.pageHeight).toBeCloseTo(816, 3);
    expect(v.geometry.columns).toBe(3);
  });

  it('rotating the device does not change the type scale', () => {
    expect(viewerGeometry(1180, 820).screenScale).toBeCloseTo(viewerGeometry(820, 1180).screenScale, 5);
    expect(viewerGeometry(1366, 1024).screenScale).toBeCloseTo(viewerGeometry(1024, 1366).screenScale, 5);
  });

  describe('with the device short side (#655)', () => {
    it('Safari bars: 768x950 portrait and 1024x700 landscape give the same scale', () => {
      const p = viewerGeometry(768, 950, 768);
      const l = viewerGeometry(1024, 700, 768);
      expect(p.screenScale).toBeCloseTo(768 / 816, 5);
      expect(l.screenScale).toBeCloseTo(p.screenScale, 5);
      expect(l.geometry.columns).toBe(3);
    });

    it('820x1180-class iPad: same scale in both orientations', () => {
      const p = viewerGeometry(820, 1090, 820);
      const l = viewerGeometry(1180, 745, 820);
      expect(p.screenScale).toBeCloseTo(820 / 816, 5);
      expect(l.screenScale).toBeCloseTo(p.screenScale, 5);
    });

    it('a viewport shorter than letter gets a shorter page at the same scale', () => {
      const v = viewerGeometry(768, 950, 768);
      expect(v.geometry.pageWidth).toBe(816);
      expect(v.geometry.pageHeight * v.screenScale).toBeCloseTo(950, 5);
    });

    it('a full-height portrait viewport is still the letter page', () => {
      expect(viewerGeometry(768, 1024, 768).geometry).toEqual(LETTER_GEOMETRY);
    });

    it('a desktop window never exceeds itself, however large the screen', () => {
      for (const [w, h] of [[1000, 700], [700, 900], [1440, 900], [500, 1200]]) {
        const v = viewerGeometry(w, h, 1080);
        expect(v.geometry.pageWidth * v.screenScale).toBeLessThanOrEqual(w + 0.01);
        expect(v.geometry.pageHeight * v.screenScale).toBeLessThanOrEqual(h + 0.01);
      }
    });

    it('resizing a window narrower than the screen changes the scale continuously', () => {
      const a = viewerGeometry(1000, 700, 1080).screenScale;
      const b = viewerGeometry(1001, 700, 1080).screenScale;
      expect(Math.abs(a - b)).toBeLessThan(0.01);
    });

    it('the page-height floor never binds on iPad landscape, even with extra Safari bars', () => {
      const classes: Array<[number, number]> = [
        [744, 1133], [768, 1024], [810, 1080], [820, 1180], [834, 1194], [1024, 1366],
      ];
      for (const [dev, long] of classes) {
        const v = viewerGeometry(long, dev - 120, dev);
        expect(v.screenScale).toBeCloseTo(dev / 816, 9);
      }
    });

    it('the page-height floor binds on a short window (Stage Manager style)', () => {
      const v = viewerGeometry(1180, 400, 820);
      expect(v.screenScale).toBeCloseTo(400 / (1056 * MIN_PAGE_HEIGHT_RATIO), 9);
      expect(v.screenScale).toBeLessThan(820 / 816);
      expect(v.geometry.pageHeight).toBeCloseTo(1056 * MIN_PAGE_HEIGHT_RATIO, 5);
    });

    it('an invalid device side falls back to the viewport', () => {
      expect(viewerGeometry(1024, 768, NaN).screenScale).toBeCloseTo(768 / 816, 5);
      expect(viewerGeometry(1024, 768, 0).screenScale).toBeCloseTo(768 / 816, 5);
    });
  });

  it('a wide desktop window gets more columns', () => {
    expect(viewerGeometry(1920, 1080).geometry.columns).toBe(4);
    expect(viewerGeometry(1440, 900).geometry.columns).toBe(3);
  });

  it('a square window is treated as portrait', () => {
    expect(viewerGeometry(900, 900).geometry).toEqual(LETTER_GEOMETRY);
  });

  it('the scaled page never exceeds the viewport', () => {
    for (const [w, h] of [[768, 1024], [1024, 768], [1440, 900], [900, 1000], [1920, 1080]]) {
      const v = viewerGeometry(w, h);
      expect(v.geometry.pageWidth * v.screenScale).toBeLessThanOrEqual(w + 0.01);
      expect(v.geometry.pageHeight * v.screenScale).toBeLessThanOrEqual(h + 0.01);
    }
  });

  it('an unmeasured or invalid viewport falls back to letter at scale 1', () => {
    for (const [w, h] of [[0, 0], [0, 800], [800, 0], [-1, 500], [NaN, 500], [500, Infinity]]) {
      const v = viewerGeometry(w, h);
      expect(v.geometry).toEqual(LETTER_GEOMETRY);
      expect(v.screenScale).toBe(1);
    }
  });

  describe('otherOrientationViewport (#665)', () => {
    it('iPad Safari portrait predicts landscape with the same chrome height', () => {
      expect(otherOrientationViewport(768, 950, 768, 1024)).toEqual({ w: 1024, h: 694 });
      expect(otherOrientationViewport(820, 1090, 820, 1180)).toEqual({ w: 1180, h: 730 });
    });

    it('landscape predicts portrait, and the pair is symmetric', () => {
      expect(otherOrientationViewport(1024, 694, 768, 1024)).toEqual({ w: 768, h: 950 });
      const p = otherOrientationViewport(1180, 730, 1180, 820)!;
      expect(p).toEqual({ w: 820, h: 1090 });
      expect(otherOrientationViewport(p.w, p.h, 820, 1180)).toEqual({ w: 1180, h: 730 });
    });

    it('a full-height viewport predicts a full-height one', () => {
      expect(otherOrientationViewport(768, 1024, 768, 1024)).toEqual({ w: 1024, h: 768 });
    });

    it('a viewport narrower than the screen (Split View, desktop window) gives null', () => {
      expect(otherOrientationViewport(507, 1024, 768, 1024)).toBeNull();
      expect(otherOrientationViewport(1000, 700, 1920, 1080)).toBeNull();
    });

    it('nonsense gives null', () => {
      expect(otherOrientationViewport(768, 1100, 768, 1024)).toBeNull(); // taller than the screen
      expect(otherOrientationViewport(768, 20, 768, 1024)).toBeNull(); // chrome would leave the other orientation no height
      expect(otherOrientationViewport(NaN, 950, 768, 1024)).toBeNull();
      expect(otherOrientationViewport(768, 950, 0, 0)).toBeNull();
    });
  });

  describe('page indicator band (#740)', () => {
    // Desktop windows and iPads, both orientations, fine and coarse pointers.
    const SIZES: [number, number, number | undefined][] = [
      [1192, 774, undefined], [774, 1192, undefined], [1440, 900, undefined], [1920, 1080, undefined],
      [900, 900, undefined], [600, 600, undefined], [2560, 1440, undefined],
      [768, 1024, 768], [1024, 768, 768], [768, 950, 768], [1024, 694, 768], [1180, 745, 820], [1366, 1024, 1024],
    ];

    it('the band is the indicator pill: its offset, its tallest form and a clearance', () => {
      expect(PAGE_INDICATOR_BOTTOM_PX).toBe(12);
      expect(PAGE_INDICATOR_MAX_HEIGHT_PX).toBe(40);
      expect(PAGE_INDICATOR_BAND_PX).toBeGreaterThan(PAGE_INDICATOR_BOTTOM_PX + PAGE_INDICATOR_MAX_HEIGHT_PX);
    });

    it('the tall pill is sized in px from the band constants, so a large root font cannot grow it past its band (#746)', () => {
      expect(PAGE_INDICATOR_PILL).toEqual({ fontSizePx: 24, lineHeightPx: 32, paddingYPx: 4 });
      expect(PAGE_INDICATOR_MAX_HEIGHT_PX).toBe(PAGE_INDICATOR_PILL.lineHeightPx + 2 * PAGE_INDICATOR_PILL.paddingYPx);
    });

    it('at 1192x774 the footer, which sits on the bottom margin, ends above the indicator', () => {
      const v = withPageIndicatorBand(viewerGeometry(1192, 774));
      const pageBottomGap = (774 - v.geometry.pageHeight * v.screenScale) / 2;
      const footerBottomFromViewportBottom = pageBottomGap + pageInset(v.geometry).bottom * v.screenScale;
      expect(footerBottomFromViewportBottom).toBeGreaterThanOrEqual(PAGE_INDICATOR_BAND_PX - 0.01);
    });

    it('holds at every desktop and iPad size: the bottom margin, in screen px, clears the indicator', () => {
      for (const [w, h, device] of SIZES) {
        const v = withPageIndicatorBand(viewerGeometry(w, h, device));
        // The page is centred in the body; the indicator floats over the body's bottom edge.
        const pageBottomGap = (h - v.geometry.pageHeight * v.screenScale) / 2;
        expect(pageBottomGap, `${w}x${h}`).toBeGreaterThanOrEqual(-0.01);
        expect(pageBottomGap + pageInset(v.geometry).bottom * v.screenScale, `${w}x${h}`)
          .toBeGreaterThanOrEqual(PAGE_INDICATOR_BAND_PX - 0.01);
      }
    });

    it('changes only the bottom margin, never below the letter page\'s, and never the page shape or scale', () => {
      for (const [w, h, device] of SIZES) {
        const base = viewerGeometry(w, h, device);
        const v = withPageIndicatorBand(base);
        expect(v.screenScale).toBe(base.screenScale);
        expect(v.geometry.pageWidth).toBe(base.geometry.pageWidth);
        expect(v.geometry.pageHeight).toBe(base.geometry.pageHeight);
        expect(v.geometry.columns).toBe(base.geometry.columns);
        expect(pageInset(v.geometry).top).toBe(pageInset(base.geometry).top);
        expect(pageInset(v.geometry).side).toBe(pageInset(base.geometry).side);
        expect(pageInset(v.geometry).bottom).toBeGreaterThanOrEqual(pageInset(base.geometry).bottom);
      }
      // A large screen scale needs no more than the letter page's own margin.
      const big = withPageIndicatorBand({ geometry: LETTER_GEOMETRY, screenScale: 4 });
      expect(pageInset(big.geometry).bottom).toBe(pageInset(LETTER_GEOMETRY).bottom);
    });

    it('an invalid scale leaves the geometry alone', () => {
      const v = { geometry: LETTER_GEOMETRY, screenScale: 0 };
      expect(withPageIndicatorBand(v)).toEqual(v);
    });

    describe('counts the letterbox below the page (#746)', () => {
      it('a portrait iPad: the gap under the letter page comes off the band', () => {
        const base = viewerGeometry(768, 1024, 768);
        const without = withPageIndicatorBand(base);
        const withBox = withPageIndicatorBand(base, 1024);
        const gapScreenPx = (1024 - base.geometry.pageHeight * base.screenScale) / 2;
        expect(gapScreenPx).toBeGreaterThan(1);
        const gapDesignPx = gapScreenPx / base.screenScale;
        expect(pageInset(withBox.geometry).bottom).toBeCloseTo(pageInset(without.geometry).bottom - gapDesignPx, 5);
        expect(pageInset(withBox.geometry).bottom).toBeGreaterThan(pageInset(LETTER_GEOMETRY).bottom);
      });

      it('a tall desktop window: the letterbox alone clears the band, so the letter margin stays', () => {
        const base = viewerGeometry(774, 1192);
        const gapScreenPx = (1192 - base.geometry.pageHeight * base.screenScale) / 2;
        expect(gapScreenPx).toBeGreaterThan(PAGE_INDICATOR_BAND_PX);
        expect(pageInset(withPageIndicatorBand(base, 1192).geometry).bottom).toBe(pageInset(LETTER_GEOMETRY).bottom);
      });

      it('with the viewport height the footer still clears the indicator at every size', () => {
        for (const [w, h, device] of SIZES) {
          const v = withPageIndicatorBand(viewerGeometry(w, h, device), h);
          const pageBottomGap = (h - v.geometry.pageHeight * v.screenScale) / 2;
          expect(pageBottomGap + pageInset(v.geometry).bottom * v.screenScale, `${w}x${h}`)
            .toBeGreaterThanOrEqual(PAGE_INDICATOR_BAND_PX - 0.01);
          expect(pageInset(v.geometry).bottom, `${w}x${h}`).toBeGreaterThanOrEqual(pageInset(LETTER_GEOMETRY).bottom);
        }
      });

      it('a taller band (the large floating control\'s) comes off the page: the footer and last row end above it at every large size', () => {
        const BAND = 92;
        for (const [w, h, device] of SIZES.filter(([w, h]) => w >= 1000 && w > h)) {
          const base = viewerGeometry(w, h, device);
          const regular = withPageIndicatorBand(base, h);
          const v = withPageIndicatorBand(base, h, BAND);
          const pageBottomGap = (h - v.geometry.pageHeight * v.screenScale) / 2;
          expect(pageBottomGap + pageInset(v.geometry).bottom * v.screenScale, `${w}x${h}`).toBeGreaterThanOrEqual(BAND - 0.01);
          expect(pageInset(v.geometry).bottom, `${w}x${h}`).toBeGreaterThan(pageInset(regular.geometry).bottom);
          expect(v.screenScale).toBe(base.screenScale);
        }
      });

      it('without a band argument the indicator\'s own band is used', () => {
        const base = viewerGeometry(1920, 1080, 1080);
        expect(withPageIndicatorBand(base, 1080, PAGE_INDICATOR_BAND_PX)).toEqual(withPageIndicatorBand(base, 1080));
      });

      it('a landscape page fills its viewport, so the height changes nothing', () => {
        const base = viewerGeometry(1024, 768, 768);
        expect(withPageIndicatorBand(base, 768)).toEqual(withPageIndicatorBand(base));
      });
    });
  });
});

// #786: a BarStock chart prints as the viewer's sheet, laid out fresh for
// letter paper inside the browser's 0.5in page margin, its orientation
// following the window.
describe('print page (#786)', () => {
  it('portrait is the area inside a 0.5in margin on letter, two columns, no inset of its own', () => {
    expect(printGeometry('portrait')).toEqual({ pageWidth: 720, pageHeight: 960, columns: 2, inset: PRINT_PAGE_INSET });
    expect(PRINT_PAGE_INSET).toEqual({ top: 0, side: 0, bottom: 0 });
  });

  it('landscape turns the area and holds the viewer\'s landscape columns (three)', () => {
    const g = printGeometry('landscape');
    expect(g.pageWidth).toBe(960);
    expect(g.pageHeight).toBe(720);
    expect(g.columns).toBe(3);
    // No landscape column is narrower than the viewer's floor: 85% of a portrait letter column.
    expect(columnWidth(g, 1)).toBeGreaterThanOrEqual(columnWidth(LETTER_GEOMETRY, 1) * 0.85);
  });

  it('a coarse pointer (a touch tablet) turns the paper the window\'s way: wide landscape, tall or square portrait', () => {
    expect(printOrientation(1366, 1024, false, true)).toBe('landscape');
    expect(printOrientation(1024, 1366, false, true)).toBe('portrait');
    expect(printOrientation(1000, 1000, false, true)).toBe('portrait');
  });

  it('a fine pointer (a PC) always prints portrait, wide window or tall', () => {
    expect(printOrientation(1920, 1080, false, false)).toBe('portrait');
    expect(printOrientation(1366, 1024, false, false)).toBe('portrait');
    expect(printOrientation(1024, 1366, false, false)).toBe('portrait');
  });

  it('the phone layout always prints portrait, in either orientation, with either pointer', () => {
    expect(printOrientation(844, 390, true, true)).toBe('portrait');
    expect(printOrientation(390, 844, true, true)).toBe('portrait');
    expect(printOrientation(844, 390, true, false)).toBe('portrait');
    expect(printOrientation(390, 844, true, false)).toBe('portrait');
  });
});

describe('letterboxBelowPage (#710)', () => {
  it('is zero when the page fills the body (landscape) and half the gap under a letter page in portrait', () => {
    expect(letterboxBelowPage(viewerGeometry(1192, 774), 774)).toBe(0);
    const v = viewerGeometry(834, 1194);
    const expected = (1194 - v.geometry.pageHeight * v.screenScale) / 2;
    expect(letterboxBelowPage(v, 1194)).toBeCloseTo(expected, 6);
    expect(letterboxBelowPage(v, 1194)).toBeGreaterThan(56);
    expect(letterboxBelowPage(viewerGeometry(768, 1024), 1024)).toBeCloseTo(15.06, 1);
  });

  it('never goes negative and is zero without a body height', () => {
    expect(letterboxBelowPage(viewerGeometry(834, 1194), 100)).toBe(0);
    expect(letterboxBelowPage(viewerGeometry(834, 1194), undefined)).toBe(0);
  });
});

describe('isLandscapePage', () => {
  it('is true only for a page wider than tall', () => {
    expect(isLandscapePage({ pageWidth: 1088, pageHeight: 816, columns: 2 })).toBe(true);
    expect(isLandscapePage({ pageWidth: 816, pageHeight: 1056, columns: 1 })).toBe(false);
    expect(isLandscapePage({ pageWidth: 800, pageHeight: 800, columns: 1 })).toBe(false);
    expect(isLandscapePage({ pageWidth: NaN, pageHeight: 800, columns: 1 })).toBe(false);
    expect(isLandscapePage({ pageWidth: 800, pageHeight: 0, columns: 1 })).toBe(false);
  });
});
