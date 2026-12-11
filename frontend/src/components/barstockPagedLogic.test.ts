import { describe, it, expect } from 'vitest';
import {
  PHONE_PAGE_TYPE_SCALE, barstockViewerMode, clampPage, pageForAnchor, pageForMeasure, pageForRow, pagedViewerFits, swipeCloseBlocked, swipeCloses, swipeDirection,
  topRowOf, turnPage, pagedChromeGround, pagedChromeInk, pagedPillGround, pagedToolbarGround, PAGED_TOOLBAR_MIDLINE_REM,
} from './barstockPagedLogic';
import { letterboxBelowPage, viewerGeometry } from '@/lib/songbookGeometry';

describe('paged chrome ground (readability sweep, 2026-10-29)', () => {
  const letterbox = (w: number, h: number) => letterboxBelowPage(viewerGeometry(w, h, w), h);

  it('the toolbar count\'s midline is the pill\'s centre: 1.5rem + 34px, 3.625rem (58px at a 16px root)', () => {
    expect(PAGED_TOOLBAR_MIDLINE_REM).toBe(3.625);
    expect(PAGED_TOOLBAR_MIDLINE_REM * 16).toBe(24 + 34);
  });

  it('at 834×1194 the 57px letterbox stops short of the count\'s 58px midline: the count is over the sheet', () => {
    expect(letterbox(834, 1194)).toBeCloseTo(57.35, 2);
    expect(letterbox(834, 1194)).toBeLessThan(58);
    expect(pagedToolbarGround(letterbox(834, 1194), 16)).toBe('sheet');
    expect(pagedToolbarGround(letterbox(826, 1110), 16)).toBe('sheet');
  });

  it('a 120px letterbox puts the count over the ground; the midline itself is the ground', () => {
    expect(pagedToolbarGround(120, 16)).toBe('ground');
    expect(pagedToolbarGround(58, 16)).toBe('ground');
    expect(pagedToolbarGround(57.9, 16)).toBe('sheet');
  });

  it('a 20px root moves the midline to 72.5px', () => {
    expect(pagedToolbarGround(72.5, 20)).toBe('ground');
    expect(pagedToolbarGround(72, 20)).toBe('sheet');
    expect(pagedToolbarGround(120, 20)).toBe('ground');
    // The 58px that is the ground at a 16px root is the sheet at 20px.
    expect(pagedToolbarGround(58, 20)).toBe('sheet');
    // An unreadable root size counts as 16px.
    expect(pagedToolbarGround(58, Number.NaN)).toBe('ground');
    expect(pagedToolbarGround(57, 0)).toBe('sheet');
  });

  it('the one-page pill follows the same two grounds; the tall pill needs a deeper letterbox', () => {
    expect(pagedPillGround(letterbox(834, 1194), false)).toBe('ground');
    expect(pagedPillGround(letterbox(826, 1110), false)).toBe('sheet');
    expect(pagedPillGround(25, false)).toBe('ground');
    expect(pagedPillGround(25, true)).toBe('sheet');
  });

  it('landscape and an unknown letterbox are the sheet', () => {
    expect(pagedToolbarGround(letterbox(1194, 834), 16)).toBe('sheet');
    expect(pagedToolbarGround(Number.NaN, 16)).toBe('sheet');
    expect(pagedChromeGround(Number.NaN, 1)).toBe('sheet');
    expect(pagedChromeGround(40, 40)).toBe('ground');
  });

  it('picks the light floating ink on the ground and the dark one on the sheet', () => {
    expect(pagedChromeInk('ground')).toBe('viewer-floating-ink-light');
    expect(pagedChromeInk('sheet')).toBe('viewer-floating-ink');
  });
});

describe('barstockPagedLogic', () => {
  it('barstockViewerMode: the full page where it fits, the phone page below a 600px short side (#728)', () => {
    expect(barstockViewerMode(768, 1024)).toBe('pages');
    expect(barstockViewerMode(1024, 768)).toBe('pages');
    expect(barstockViewerMode(390, 844)).toBe('phone-pages');
    expect(barstockViewerMode(844, 390)).toBe('phone-pages');
    expect(barstockViewerMode(507, 1024)).toBe('phone-pages');
    expect(barstockViewerMode(320, 1024)).toBe('phone-pages');
    // A short desktop window is a phone (ruled 2026-10-16).
    expect(barstockViewerMode(1280, 560)).toBe('phone-pages');
  });

  it('the phone page draws type at the iPad-portrait scale (ruled 2026-10-16, variant A)', () => {
    expect(PHONE_PAGE_TYPE_SCALE).toBeCloseTo(768 / 816, 9);
  });

  it('pagedViewerFits: the full-size page fits an iPad and a desktop, not a phone', () => {
    expect(pagedViewerFits(768, 1024)).toBe(true);
    expect(pagedViewerFits(1024, 768)).toBe(true);
    expect(pagedViewerFits(390, 844)).toBe(false);
    expect(pagedViewerFits(844, 390)).toBe(false);
    expect(pagedViewerFits(NaN, 800)).toBe(false);
    expect(pagedViewerFits(0, 0)).toBe(false);
  });

  it('clampPage', () => {
    expect(clampPage(0, 3)).toBe(0);
    expect(clampPage(5, 3)).toBe(2);
    expect(clampPage(-1, 3)).toBe(0);
    expect(clampPage(2, 0)).toBe(0);
    expect(clampPage(NaN, 3)).toBe(0);
  });

  it('turnPage stops at the edges', () => {
    expect(turnPage(0, 3, 'forward')).toBe(1);
    expect(turnPage(2, 3, 'forward')).toBeNull();
    expect(turnPage(0, 3, 'backward')).toBeNull();
    expect(turnPage(2, 3, 'backward')).toBe(1);
    expect(turnPage(0, 1, 'forward')).toBeNull();
    expect(turnPage(0, 0, 'forward')).toBeNull();
  });

  it('pageForMeasure finds the page holding a measure', () => {
    expect(pageForMeasure([0, 24, 48], 0)).toBe(0);
    expect(pageForMeasure([0, 24, 48], 23)).toBe(0);
    expect(pageForMeasure([0, 24, 48], 24)).toBe(1);
    expect(pageForMeasure([0, 24, 48], 999)).toBe(2);
  });

  it('pageForMeasure: a re-layout into different pages keeps the measure', () => {
    // portrait page 2 starts at measure 32; landscape paginates differently
    expect(pageForMeasure([0, 20, 40, 60], 32)).toBe(1);
    expect(pageForMeasure([0], 32)).toBe(0);
  });

  it('pageForMeasure skips pages with no measures and falls back to page 0', () => {
    expect(pageForMeasure([null, 0, 16], 4)).toBe(1);
    expect(pageForMeasure([null, null], 4)).toBe(0);
    expect(pageForMeasure([], 4)).toBe(0);
    expect(pageForMeasure([0, 16], null)).toBe(0);
  });

  it('swipeDirection', () => {
    expect(swipeDirection(-80, 5)).toBe('forward');
    expect(swipeDirection(80, -5)).toBe('backward');
    expect(swipeDirection(-40, 0)).toBeNull();
    expect(swipeDirection(-80, 120)).toBeNull();
    expect(swipeDirection(0, 0)).toBeNull();
  });

  it('swipeCloses (#858)', () => {
    expect(swipeCloses(5, 140, 1)).toBe(true);
    expect(swipeCloses(0, 120, 1)).toBe(true);
    expect(swipeCloses(0, -200, 1)).toBe(false); // up never closes
    expect(swipeCloses(0, 60, 1)).toBe(false); // below the threshold
    expect(swipeCloses(150, 130, 1)).toBe(false); // more horizontal: a page swipe
    expect(swipeCloses(130, 130, 1)).toBe(false); // diagonal tie is not vertical
    expect(swipeCloses(0, 200, 2)).toBe(false); // pinch
    expect(swipeCloses(0, 200, 0)).toBe(false);
    expect(swipeDirection(150, 130)).toBe('backward'); // that diagonal still pages
  });

  describe('swipeCloseBlocked (#858): one guard list for both viewers', () => {
    const none = {
      overflowMenu: false, shareMenu: false, addToSetlist: false, feedback: false,
      metronomeOverlay: false, chartOptions: false, notePanel: false,
    };
    it('nothing open: a swipe down may close', () => {
      expect(swipeCloseBlocked(none)).toBe(false);
    });
    it.each(Object.keys(none))('%s open blocks the close', key => {
      expect(swipeCloseBlocked({ ...none, [key]: true })).toBe(true);
    });
  });

  describe('re-layout anchor (#740)', () => {
    // Block indexes per page: the 390x844 phone page holds the whole chart;
    // the 844x390 landscape page splits it in two.
    const PORTRAIT = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]];
    const LANDSCAPE = [[0, 1, 2, 3, 4, 5], [6, 7, 8, 9]];

    it('pageForRow: the page that holds the row', () => {
      expect(pageForRow(LANDSCAPE, 0)).toBe(0);
      expect(pageForRow(LANDSCAPE, 5)).toBe(0);
      expect(pageForRow(LANDSCAPE, 6)).toBe(1);
      expect(pageForRow(LANDSCAPE, 9)).toBe(1);
      expect(pageForRow(PORTRAIT, 7)).toBe(0);
    });

    it('pageForRow: the first page when the previous page was the first', () => {
      expect(pageForRow(LANDSCAPE, topRowOf(PORTRAIT, 0))).toBe(0);
      expect(pageForRow(PORTRAIT, topRowOf(LANDSCAPE, 0))).toBe(0);
    });

    it('pageForRow: a row that no longer exists clamps to the last page; none or an invalid row is the first', () => {
      expect(pageForRow(LANDSCAPE, 42)).toBe(1);
      expect(pageForRow(PORTRAIT, 42)).toBe(0);
      expect(pageForRow(LANDSCAPE, null)).toBe(0);
      expect(pageForRow(LANDSCAPE, -1)).toBe(0);
      expect(pageForRow(LANDSCAPE, NaN)).toBe(0);
      expect(pageForRow([], 3)).toBe(0);
    });

    it('pageForRow: an empty page never holds the row', () => {
      expect(pageForRow([[0, 1], [], [2, 3]], 2)).toBe(2);
      expect(pageForRow([[0, 1], [], [2, 3]], 1)).toBe(0);
    });

    it('topRowOf: the first block of the page, clamped; null for an empty page or none', () => {
      expect(topRowOf(LANDSCAPE, 1)).toBe(6);
      expect(topRowOf(LANDSCAPE, 7)).toBe(6);
      expect(topRowOf(LANDSCAPE, -2)).toBe(0);
      expect(topRowOf([[]], 0)).toBeNull();
      expect(topRowOf([], 0)).toBeNull();
    });

    it('pageForAnchor: a row anchor by row, a measure anchor (the playing dot) by measure, none to the first page', () => {
      const layout = { pages: LANDSCAPE, pageFirstMeasures: [0, 24] };
      expect(pageForAnchor(layout, { row: 7 })).toBe(1);
      expect(pageForAnchor(layout, { row: 2 })).toBe(0);
      expect(pageForAnchor(layout, { measure: 30 })).toBe(1);
      expect(pageForAnchor(layout, { measure: 3 })).toBe(0);
      expect(pageForAnchor(layout, null)).toBe(0);
    });
  });
});
