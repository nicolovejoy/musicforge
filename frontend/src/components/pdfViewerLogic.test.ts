import { describe, it, expect } from 'vitest';
import {
  arrivalPage,
  calculateOptimalScale,
  pdfChartBoxScrolls,
  pdfChartClasses,
  pdfSwipeDirection,
  swipeDownClosesFromScroll,
  computeNextPage,
  pageForOrientation,
  pageOnReturnToPortrait,
  rotationMemoAfterPageChange,
  metronomeButtonAction,
  keyboardAction,
  normalizeViewerKey,
  isViewerCovered,
  pageIndicatorText,
  shouldShowPageIndicator,
  navHideDelay,
  NAV_HIDE_MS,
  NAV_INTERACT_EXTEND_MS,
  rangePageCount,
  songPagesActions,
  docPageOf,
  showsEditSongsRow,
  shouldRefitOnResize,
  FIT_SCALE_TOLERANCE,
} from './pdfViewerLogic';

// ============================================================================
// navHideDelay (toolbar linger)
// ============================================================================

describe('navHideDelay', () => {
  it('2026-12-23 timers: 4s base, +1.5s on toolbar interaction (5.5s in all)', () => {
    expect(NAV_HIDE_MS).toBe(4000);
    expect(NAV_INTERACT_EXTEND_MS).toBe(1_500);
    expect(navHideDelay(0, null)).toBe(4000);
    expect(NAV_HIDE_MS + NAV_INTERACT_EXTEND_MS).toBe(5500);
  });

  it('null deadline → base', () => {
    expect(navHideDelay(1000, null)).toBe(NAV_HIDE_MS);
  });

  it('past deadline → base', () => {
    expect(navHideDelay(10_000, 9_000)).toBe(NAV_HIDE_MS);
  });

  it('future deadline shorter than base → base', () => {
    expect(navHideDelay(10_000, 10_000 + NAV_HIDE_MS - 1)).toBe(NAV_HIDE_MS);
  });

  it('future deadline longer than base → the remaining time', () => {
    const now = 10_000;
    const until = now + NAV_HIDE_MS + NAV_INTERACT_EXTEND_MS;
    expect(navHideDelay(now, until)).toBe(NAV_HIDE_MS + NAV_INTERACT_EXTEND_MS);
    // Time passes; the remaining window shrinks, not resets.
    expect(navHideDelay(now + 1_000, until)).toBe(NAV_HIDE_MS + NAV_INTERACT_EXTEND_MS - 1_000);
  });

  it('exact boundary: deadline exactly base away → base', () => {
    expect(navHideDelay(10_000, 10_000 + NAV_HIDE_MS)).toBe(NAV_HIDE_MS);
  });

  it('honors an explicit base', () => {
    expect(navHideDelay(0, null, 500)).toBe(500);
    expect(navHideDelay(0, 2_000, 500)).toBe(2_000);
  });
});

// ============================================================================
// calculateOptimalScale
// ============================================================================

describe('calculateOptimalScale', () => {
  // A page (or, in landscape, a 2-up page pair) must never render wider than
  // the viewport — #587 (a tester, iPhone SE Safari: title/composer and both
  // outer barlines pushed off-screen). `renderedWidth` is what actually
  // funnels into <Page scale={...}> via STANDARD_PAGE_WIDTH * scale.
  const renderedWidth = (scale: number, isLandscape: boolean) =>
    (isLandscape ? 612 * 2 : 612) * scale;

  it('returns a value between 0.8 and 3.0', () => {
    const scale = calculateOptimalScale(1024, 768, false);
    expect(scale).toBeGreaterThanOrEqual(0.8);
    expect(scale).toBeLessThanOrEqual(3.0);
  });

  it('#587: the MIN_SCALE floor can never render wider than a tiny viewport', () => {
    // Old behavior clamped straight to 0.8, which at 612pt page width is
    // 489.6px — already wider than every phone in portrait, let alone a
    // 200px viewport. The floor must yield to the width fit instead.
    const scale = calculateOptimalScale(200, 200, false);
    expect(scale).toBeCloseTo(0.3268, 3);
    expect(renderedWidth(scale, false)).toBeLessThanOrEqual(200.01);
  });

  it('clamps to maximum 3.0 for very large viewports', () => {
    const scale = calculateOptimalScale(8000, 8000, false);
    expect(scale).toBe(3.0);
  });

  it('returns smaller scale in landscape due to 2-page width constraint', () => {
    const portrait = calculateOptimalScale(768, 1024, false);
    const landscape = calculateOptimalScale(1024, 768, true);
    // Landscape constrains by width (2 pages), so typically smaller
    expect(landscape).toBeLessThanOrEqual(portrait);
  });

  it('portrait mode uses height scale with 4% boost when width is not the binding constraint', () => {
    // availableHeight = 1000 - 60 = 940; heightScale = 940/792 ≈ 1.1868
    // boosted = 1.1868 * 1.04 ≈ 1.2343; widthScale = 800/612 ≈ 1.307, so
    // width isn't binding and the boosted height fit passes through.
    const scale = calculateOptimalScale(800, 1000, false);
    expect(scale).toBeCloseTo(1.2343, 2);
    expect(renderedWidth(scale, false)).toBeLessThanOrEqual(800.01);
  });

  it('#587: landscape has the same MIN_SCALE-floor-overflow defect, fixed the same way', () => {
    // widthScale = 900/(612*2) ≈ 0.7353; heightScale = (600-60)/792 ≈ 0.6818
    // min(...) * 1.04 ≈ 0.709 — previously clamped UP to MIN_SCALE 0.8,
    // which renders a 1224pt-wide page pair at 979.2px on a 900px viewport.
    // The width fit (0.7353) is now the ceiling, same as the portrait fix.
    const scale = calculateOptimalScale(900, 600, true);
    expect(scale).toBeCloseTo(0.7353, 3);
    expect(renderedWidth(scale, true)).toBeLessThanOrEqual(900.01);
  });

  it('landscape with wide viewport uses height as constraint', () => {
    // widthScale = 2000/(612*2) ≈ 1.634
    // heightScale = (900-60)/792 ≈ 1.0606
    // min = 1.0606 * 1.04 ≈ 1.103
    const scale = calculateOptimalScale(2000, 900, true);
    expect(scale).toBeCloseTo(1.103, 2);
  });

  it('typical iPad landscape dimensions', () => {
    const scale = calculateOptimalScale(1194, 834, true);
    expect(scale).toBeGreaterThanOrEqual(0.8);
    expect(scale).toBeLessThanOrEqual(1.5);
    expect(renderedWidth(scale, true)).toBeLessThanOrEqual(1194.01);
  });

  it('#587: typical iPhone portrait dimensions never overflow the viewport width', () => {
    // 390 is narrower than 612 * MIN_SCALE (489.6), so ANY phone-width
    // portrait viewport used to overflow before this fix — the old
    // ">= 0.8" assertion here was itself masking the bug.
    const scale = calculateOptimalScale(390, 844, false);
    expect(scale).toBeCloseTo(0.6373, 3);
    expect(renderedWidth(scale, false)).toBeLessThanOrEqual(390.01);
  });

  it('#587: the reported case — iPhone SE Safari, 375x548 portrait', () => {
    // heightScale = (548-60)/792 ≈ 0.6162; widthScale = 375/612 ≈ 0.6127.
    // Width is (barely) tighter, so it becomes the hard ceiling.
    // Before the fix: heightScale * 1.04 ≈ 0.641, then MIN_SCALE (0.8) won
    // the clamp, rendering a 490px-wide page on a 375px screen.
    const scale = calculateOptimalScale(375, 548, false);
    expect(scale).toBeCloseTo(0.6127, 3);
    expect(renderedWidth(scale, false)).toBeLessThanOrEqual(375.01);
  });

  it('#587: same phone, taller usable viewport (less Safari chrome) — still width-bound', () => {
    const scale = calculateOptimalScale(375, 667, false);
    expect(scale).toBeCloseTo(0.6127, 3);
    expect(renderedWidth(scale, false)).toBeLessThanOrEqual(375.01);
  });

  it('desktop portrait is unaffected by the width cap (regression check)', () => {
    // widthScale = 1440/612 ≈ 2.353 — nowhere near binding; behaves exactly
    // like the pre-fix height-driven formula.
    const scale = calculateOptimalScale(1440, 900, false);
    expect(scale).toBeCloseTo(1.103, 2);
    expect(renderedWidth(scale, false)).toBeLessThanOrEqual(1440.01);
  });
});

// ============================================================================
// computeNextPage
// ============================================================================

describe('computeNextPage', () => {
  it('moves forward by pagesPerView', () => {
    expect(computeNextPage(1, 10, 1, 'forward')).toBe(2);
    expect(computeNextPage(1, 10, 2, 'forward')).toBe(3);
  });

  it('moves backward by pagesPerView', () => {
    expect(computeNextPage(5, 10, 1, 'backward')).toBe(4);
    expect(computeNextPage(5, 10, 2, 'backward')).toBe(3);
  });

  it('clamps forward to last valid start page', () => {
    // 10 pages, viewing 2 at a time → last start is page 9
    expect(computeNextPage(9, 10, 2, 'forward')).toBe(9);
    // 10 pages, viewing 1 at a time → last start is page 10
    expect(computeNextPage(10, 10, 1, 'forward')).toBe(10);
  });

  it('clamps backward to page 1', () => {
    expect(computeNextPage(1, 10, 1, 'backward')).toBe(1);
    expect(computeNextPage(2, 10, 2, 'backward')).toBe(1);
  });

  it('handles single-page document', () => {
    expect(computeNextPage(1, 1, 1, 'forward')).toBe(1);
    expect(computeNextPage(1, 1, 1, 'backward')).toBe(1);
  });

  it('handles 2-page document in landscape (2 pages per view)', () => {
    // Forward from page 1 → can't go past page 1 (total - pagesPerView + 1 = 1)
    expect(computeNextPage(1, 2, 2, 'forward')).toBe(1);
  });
});

// ============================================================================
// pageForOrientation / pageOnReturnToPortrait (#657)
// ============================================================================

describe('pageForOrientation', () => {
  it('pulls the left page back so the two-page view is full', () => {
    expect(pageForOrientation(2, 2, 2)).toBe(1);
    expect(pageForOrientation(3, 3, 2)).toBe(2);
  });

  it('leaves a page that already fills the view', () => {
    expect(pageForOrientation(2, 3, 2)).toBe(2);
  });

  it('single-page chart stays on page 1', () => {
    expect(pageForOrientation(1, 1, 2)).toBe(1);
  });

  it('portrait returns the page unchanged', () => {
    expect(pageForOrientation(2, 3, 1)).toBe(2);
    expect(pageForOrientation(3, 3, 1)).toBe(3);
  });

  it('never goes below 1 when numPages is 0 or unknown', () => {
    expect(pageForOrientation(1, 0, 2)).toBe(1);
    expect(pageForOrientation(1, 0, 1)).toBe(1);
    expect(pageForOrientation(2, 0, 2)).toBe(1);
  });
});

describe('rotationMemoAfterPageChange', () => {
  it('keeps the memo while the reader is on the recorded landscape page', () => {
    const memo = { portraitPage: 3, landscapePage: 2 };
    expect(rotationMemoAfterPageChange(memo, 2)).toBe(memo);
  });

  it('drops the memo once the page moves off it, and a null memo stays null', () => {
    expect(rotationMemoAfterPageChange({ portraitPage: 3, landscapePage: 2 }, 1)).toBeNull();
    expect(rotationMemoAfterPageChange(null, 1)).toBeNull();
  });

  it('3 pages: portrait 3 -> landscape 2 -> page 1 -> page 2 -> portrait stays on 2', () => {
    let memo: { portraitPage: number; landscapePage: number } | null = {
      portraitPage: 3,
      landscapePage: pageForOrientation(3, 3, 2),
    };
    expect(memo.landscapePage).toBe(2);
    memo = rotationMemoAfterPageChange(memo, 1); // turned back
    memo = rotationMemoAfterPageChange(memo, 2); // and forward again
    expect(pageOnReturnToPortrait(2, 3, memo?.landscapePage ?? null, memo?.portraitPage ?? null)).toBe(2);
  });
});

describe('pageOnReturnToPortrait', () => {
  it('restores the portrait page when no page was turned in landscape', () => {
    // portrait p2 of 2 -> landscape p1 -> still p1 -> back to p2
    expect(pageOnReturnToPortrait(1, 2, 1, 2)).toBe(2);
  });

  it('keeps the landscape left page when pages were turned', () => {
    expect(pageOnReturnToPortrait(3, 6, 1, 2)).toBe(3);
  });

  it('keeps the current page when there is no memory of a rotation', () => {
    expect(pageOnReturnToPortrait(2, 4, null, null)).toBe(2);
  });

  it('clamps a restored page to the page count', () => {
    expect(pageOnReturnToPortrait(1, 1, 1, 2)).toBe(1);
  });
});

// ============================================================================
// metronomeButtonAction
// ============================================================================

describe('metronomeButtonAction', () => {
  it('returns toggle when overlay is visible', () => {
    expect(metronomeButtonAction(true, false, false, false, null)).toBe('toggle');
  });

  it('returns toggle when overlay visible even if session active', () => {
    expect(metronomeButtonAction(true, true, true, true, 120)).toBe('toggle');
  });

  it('returns toggle when session is active (overlay hidden)', () => {
    expect(metronomeButtonAction(false, true, false, false, null)).toBe('toggle');
  });

  it('returns auto-start when autoStart + tempoLoaded + catalogBpm', () => {
    expect(metronomeButtonAction(false, false, true, true, 120)).toBe('auto-start');
  });

  it('returns show-overlay when autoStart but no catalogBpm', () => {
    expect(metronomeButtonAction(false, false, true, true, null)).toBe('show-overlay');
  });

  it('returns show-overlay when autoStart but catalogBpm is 0', () => {
    expect(metronomeButtonAction(false, false, true, true, 0)).toBe('show-overlay');
  });

  it('returns show-overlay when autoStart but tempo not loaded', () => {
    expect(metronomeButtonAction(false, false, true, false, 120)).toBe('show-overlay');
  });

  it('returns show-overlay as default fallback', () => {
    expect(metronomeButtonAction(false, false, false, false, null)).toBe('show-overlay');
  });

  it('returns show-overlay when only autoStart is true', () => {
    expect(metronomeButtonAction(false, false, true, false, null)).toBe('show-overlay');
  });
});

// ============================================================================
// keyboardAction
// ============================================================================

const baseCtx = {
  currentPage: 3,
  numPages: 10,
  isLandscape: false,
  isFullscreen: false,
  showMetronomeOverlay: false,
  metronomeSessionActive: false,
  hasSetlistNav: false,
  setlistIndex: 0,
  setlistTotal: 0,
  textEntryFocused: false,
  controlFocusedByKeyboard: false,
  modalOpen: false,
};

describe('keyboardAction — held Cmd/Ctrl/Alt (#981)', () => {
  it('does nothing for any key while a command modifier is held', () => {
    const ctx = { ...baseCtx, currentPage: 3, numPages: 10, commandModifier: true };
    for (const key of ['f', 'F', ' ', 'ArrowLeft', 'ArrowRight', 'Escape']) {
      expect(keyboardAction(key, ctx)).toEqual({ action: 'none' });
    }
  });

  it('does nothing under a modal either (Space must not be swallowed)', () => {
    const ctx = { ...baseCtx, modalOpen: true, spaceClosesSurface: true, commandModifier: true };
    expect(keyboardAction(' ', ctx)).toEqual({ action: 'none' });
    expect(keyboardAction('Escape', ctx)).toEqual({ action: 'none' });
  });

  it('acts as before when the flag is false', () => {
    expect(keyboardAction('f', { ...baseCtx, commandModifier: false })).toEqual({ action: 'toggle-fullscreen' });
  });
});

describe('keyboardAction — ArrowLeft', () => {
  it('goes to previous page when not on page 1', () => {
    const result = keyboardAction('ArrowLeft', { ...baseCtx, currentPage: 3 });
    expect(result).toEqual({ action: 'prev-page', page: 2 });
  });

  it('goes to previous page by 2 in landscape', () => {
    const result = keyboardAction('ArrowLeft', { ...baseCtx, currentPage: 5, isLandscape: true });
    expect(result).toEqual({ action: 'prev-page', page: 3 });
  });

  it('triggers prev-song at page 1 with setlist', () => {
    const result = keyboardAction('ArrowLeft', {
      ...baseCtx,
      currentPage: 1,
      hasSetlistNav: true,
      setlistIndex: 2,
      setlistTotal: 5,
    });
    expect(result).toEqual({ action: 'prev-song' });
  });

  it('returns none at page 1 without setlist', () => {
    const result = keyboardAction('ArrowLeft', { ...baseCtx, currentPage: 1 });
    expect(result).toEqual({ action: 'none' });
  });

  it('returns none at page 1 when first song in setlist', () => {
    const result = keyboardAction('ArrowLeft', {
      ...baseCtx,
      currentPage: 1,
      hasSetlistNav: true,
      setlistIndex: 0,
      setlistTotal: 5,
    });
    expect(result).toEqual({ action: 'none' });
  });
});

describe('keyboardAction — ArrowRight', () => {
  it('goes to next page when not at end', () => {
    const result = keyboardAction('ArrowRight', { ...baseCtx, currentPage: 3, numPages: 10 });
    expect(result).toEqual({ action: 'next-page', page: 4 });
  });

  it('goes forward by 2 in landscape', () => {
    const result = keyboardAction('ArrowRight', { ...baseCtx, currentPage: 3, numPages: 10, isLandscape: true });
    expect(result).toEqual({ action: 'next-page', page: 5 });
  });

  it('#660: goes by 1 in landscape with a docked side panel (pagesPerView 1)', () => {
    const result = keyboardAction('ArrowRight', { ...baseCtx, currentPage: 3, numPages: 10, isLandscape: true, pagesPerView: 1 });
    expect(result).toEqual({ action: 'next-page', page: 4 });
    const back = keyboardAction('ArrowLeft', { ...baseCtx, currentPage: 3, numPages: 10, isLandscape: true, pagesPerView: 1 });
    expect(back).toEqual({ action: 'prev-page', page: 2 });
    // The last page is reachable alone, where a two-page view stops at 9.
    const last = keyboardAction('ArrowRight', { ...baseCtx, currentPage: 9, numPages: 10, isLandscape: true, pagesPerView: 1 });
    expect(last).toEqual({ action: 'next-page', page: 10 });
  });

  it('triggers next-song at last page with setlist', () => {
    const result = keyboardAction('ArrowRight', {
      ...baseCtx,
      currentPage: 10,
      numPages: 10,
      hasSetlistNav: true,
      setlistIndex: 2,
      setlistTotal: 5,
    });
    expect(result).toEqual({ action: 'next-song' });
  });

  it('returns none at last page without setlist', () => {
    const result = keyboardAction('ArrowRight', { ...baseCtx, currentPage: 10, numPages: 10 });
    expect(result).toEqual({ action: 'none' });
  });

  it('returns none at last page when last song in setlist', () => {
    const result = keyboardAction('ArrowRight', {
      ...baseCtx,
      currentPage: 10,
      numPages: 10,
      hasSetlistNav: true,
      setlistIndex: 4,
      setlistTotal: 5,
    });
    expect(result).toEqual({ action: 'none' });
  });
});

describe('keyboardAction — Escape', () => {
  it('closes overlay first', () => {
    const result = keyboardAction('Escape', { ...baseCtx, showMetronomeOverlay: true, isFullscreen: true });
    expect(result).toEqual({ action: 'close-overlay' });
  });

  it('exits fullscreen when overlay not showing', () => {
    const result = keyboardAction('Escape', { ...baseCtx, isFullscreen: true });
    expect(result).toEqual({ action: 'exit-fullscreen' });
  });

  it('closes viewer when not fullscreen and no overlay', () => {
    const result = keyboardAction('Escape', baseCtx);
    expect(result).toEqual({ action: 'close' });
  });
});

describe('keyboardAction — other keys', () => {
  it('f toggles fullscreen', () => {
    expect(keyboardAction('f', baseCtx)).toEqual({ action: 'toggle-fullscreen' });
    expect(keyboardAction('F', baseCtx)).toEqual({ action: 'toggle-fullscreen' });
  });

  it('space toggles metronome when session active', () => {
    const result = keyboardAction(' ', { ...baseCtx, metronomeSessionActive: true });
    expect(result).toEqual({ action: 'toggle-metronome' });
  });

  it('#309: space on a keyboard-focused toolbar button activates the button, even mid-session', () => {
    const result = keyboardAction(' ', { ...baseCtx, metronomeSessionActive: true, controlFocusedByKeyboard: true });
    expect(result).toEqual({ action: 'none' });
    // Only Space: paging still works with a toolbar button focused.
    expect(keyboardAction('ArrowRight', { ...baseCtx, controlFocusedByKeyboard: true }))
      .toEqual({ action: 'next-page', page: 4 });
  });

  it('#725: space starts a session when none is active', () => {
    const result = keyboardAction(' ', baseCtx);
    expect(result).toEqual({ action: 'toggle-metronome' });
  });

  it('#735: space starts the click with no tempo known (keyboardAction carries no tempo; the reducer runs it at 120)', () => {
    expect(keyboardAction(' ', { ...baseCtx, metronomeSessionActive: false, showMetronomeOverlay: false }))
      .toEqual({ action: 'toggle-metronome' });
  });

  it('#725: space on a pointer-focused toolbar button is still the metronome\'s', () => {
    // A mouse click leaves focus on the button (Chrome); the user means the metronome.
    expect(keyboardAction(' ', { ...baseCtx, controlFocusedByKeyboard: false, metronomeSessionActive: true }))
      .toEqual({ action: 'toggle-metronome' });
  });

  it('#725: while the metronome overlay is up, Space is swallowed (Escape-only rule)', () => {
    // Swallowed, not ignored: with a toolbar button still focused from the tap
    // that opened the overlay, an un-prevented Space re-activates that button.
    expect(keyboardAction(' ', { ...baseCtx, showMetronomeOverlay: true })).toEqual({ action: 'swallow' });
    expect(keyboardAction(' ', { ...baseCtx, showMetronomeOverlay: true, metronomeSessionActive: true })).toEqual({ action: 'swallow' });
    // A keyboard-focused control still owns Space under the overlay.
    expect(keyboardAction(' ', { ...baseCtx, showMetronomeOverlay: true, controlFocusedByKeyboard: true })).toEqual({ action: 'none' });
    expect(keyboardAction('Escape', { ...baseCtx, showMetronomeOverlay: true })).toEqual({ action: 'close-overlay' });
  });

  it('#725: a follower with no session running does not start one on Space; a running one toggles', () => {
    expect(keyboardAction(' ', { ...baseCtx, isFollowing: true })).toEqual({ action: 'none' });
    expect(keyboardAction(' ', { ...baseCtx, isFollowing: true, metronomeSessionActive: true })).toEqual({ action: 'toggle-metronome' });
  });

  it('unrecognized keys return none', () => {
    expect(keyboardAction('a', baseCtx)).toEqual({ action: 'none' });
    expect(keyboardAction('Enter', baseCtx)).toEqual({ action: 'none' });
  });
});

// #269: the viewer must not touch the keyboard while the user is typing, and
// Escape must reach an open modal before it reaches the viewer.
describe('keyboardAction — text entry guard (#269)', () => {
  it('every handled key is inert while a text field is focused', () => {
    const ctx = { ...baseCtx, textEntryFocused: true, metronomeSessionActive: true, isFullscreen: true };
    for (const key of ['ArrowLeft', 'ArrowRight', 'Escape', 'f', 'F', ' ']) {
      expect(keyboardAction(key, ctx)).toEqual({ action: 'none' });
    }
  });

  it('acts normally once focus leaves the text field', () => {
    expect(keyboardAction('ArrowRight', { ...baseCtx, textEntryFocused: false }))
      .toEqual({ action: 'next-page', page: 4 });
  });
});

describe('keyboardAction — modal guard (#269)', () => {
  it('Escape closes the modal instead of the viewer', () => {
    expect(keyboardAction('Escape', { ...baseCtx, modalOpen: true })).toEqual({ action: 'close-modal' });
  });

  it('paging and shortcuts are inert while a modal is open', () => {
    const ctx = { ...baseCtx, modalOpen: true, metronomeSessionActive: true };
    for (const key of ['ArrowLeft', 'ArrowRight', 'f']) {
      expect(keyboardAction(key, ctx)).toEqual({ action: 'none' });
    }
  });

  it('#751: Space under Chart Options or the ⋯ menu closes it and toggles the metronome', () => {
    const ctx = { ...baseCtx, modalOpen: true, spaceClosesSurface: true };
    expect(keyboardAction(' ', ctx)).toEqual({ action: 'close-modal-and-toggle' });
    expect(keyboardAction(' ', { ...ctx, metronomeSessionActive: true })).toEqual({ action: 'close-modal-and-toggle' });
  });

  it('#751: Space under any other surface (feedback, note panel, share, ...) is swallowed', () => {
    expect(keyboardAction(' ', { ...baseCtx, modalOpen: true, spaceClosesSurface: false })).toEqual({ action: 'swallow' });
    expect(keyboardAction(' ', { ...baseCtx, modalOpen: true })).toEqual({ action: 'swallow' });
  });

  it('#751: a follower with no session only closes the modal', () => {
    expect(keyboardAction(' ', { ...baseCtx, modalOpen: true, spaceClosesSurface: true, isFollowing: true })).toEqual({ action: 'close-modal' });
    expect(keyboardAction(' ', { ...baseCtx, modalOpen: true, spaceClosesSurface: true, isFollowing: true, metronomeSessionActive: true })).toEqual({ action: 'close-modal-and-toggle' });
  });

  it('#751: Space is still swallowed under the metronome overlay (no modal)', () => {
    expect(keyboardAction(' ', { ...baseCtx, showMetronomeOverlay: true })).toEqual({ action: 'swallow' });
  });

  it('#751: a text field under the modal keeps Space', () => {
    expect(keyboardAction(' ', { ...baseCtx, modalOpen: true, textEntryFocused: true })).toEqual({ action: 'none' });
  });

  it('#735: a keyboard-focused control keeps Space under a modal', () => {
    expect(keyboardAction(' ', { ...baseCtx, modalOpen: true, controlFocusedByKeyboard: true })).toEqual({ action: 'none' });
  });

  it('#735: under the metronome overlay arrows still turn pages', () => {
    expect(keyboardAction('ArrowRight', { ...baseCtx, showMetronomeOverlay: true })).toEqual({ action: 'next-page', page: 4 });
    expect(keyboardAction('ArrowLeft', { ...baseCtx, showMetronomeOverlay: true })).toEqual({ action: 'prev-page', page: 2 });
  });

  it('a focused text field still wins over the modal branch', () => {
    expect(keyboardAction('Escape', { ...baseCtx, modalOpen: true, textEntryFocused: true }))
      .toEqual({ action: 'none' });
  });
});

// ============================================================================
// pageIndicatorText / shouldShowPageIndicator (#299)
// ============================================================================

describe('pageIndicatorText (#299)', () => {
  it('multi-page reads exactly like iOS: "(page 1 of 2)"', () => {
    expect(pageIndicatorText(1, 2)).toBe('(page 1 of 2)');
  });

  it('tracks the current page as the reader pages through', () => {
    expect(pageIndicatorText(2, 2)).toBe('(page 2 of 2)');
    expect(pageIndicatorText(3, 7)).toBe('(page 3 of 7)');
  });

  it('single-page PDFs show the "(1 page)" confirmation, not "page 1 of 1"', () => {
    expect(pageIndicatorText(1, 1)).toBe('(1 page)');
  });

  it('label is lowercase and parenthesized (the exact iOS string shape)', () => {
    const label = pageIndicatorText(1, 2);
    expect(label.startsWith('(')).toBe(true);
    expect(label.endsWith(')')).toBe(true);
    expect(label).toBe(label.toLowerCase());
  });
});

describe('shouldShowPageIndicator (#299)', () => {
  it('shows once a document is loaded, single- or multi-page', () => {
    expect(shouldShowPageIndicator(1, false)).toBe(true);
    expect(shouldShowPageIndicator(2, false)).toBe(true);
  });

  it('hidden while loading (no page count yet)', () => {
    expect(shouldShowPageIndicator(0, false)).toBe(false);
  });

  it('hidden on the error screen', () => {
    expect(shouldShowPageIndicator(2, true)).toBe(false);
  });
});

// #830: a viewer under the Groove Sync follower view hears no keys.
describe('isViewerCovered (#830)', () => {
  it('is true only while following with the follower view up', () => {
    expect(isViewerCovered(true, true)).toBe(true);
    expect(isViewerCovered(true, false)).toBe(false);
    expect(isViewerCovered(false, true)).toBe(false);
    expect(isViewerCovered(undefined, undefined)).toBe(false);
  });
});

// Ruled 2026-12-26: a Bluetooth page-turner pedal in page-key or up/down mode
// sends these keys. Each one is its arrow twin in every state: same action,
// same guards, so the callers' preventDefault follows the same rule.
describe.each([
  ['PageDown', 'ArrowRight'],
  ['ArrowDown', 'ArrowRight'],
  ['PageUp', 'ArrowLeft'],
  ['ArrowUp', 'ArrowLeft'],
])('keyboardAction — %s is %s (page-turner pedal)', (key, twin) => {
  const forward = twin === 'ArrowRight';
  const setlist = { hasSetlistNav: true, setlistIndex: 2, setlistTotal: 5 };

  it('turns one page in the middle of a chart', () => {
    expect(keyboardAction(key, { ...baseCtx, currentPage: 3, numPages: 10 }))
      .toEqual(forward ? { action: 'next-page', page: 4 } : { action: 'prev-page', page: 2 });
  });

  it('steps two pages when two are showing, one when a docked panel leaves one', () => {
    expect(keyboardAction(key, { ...baseCtx, currentPage: 5, numPages: 10, isLandscape: true }))
      .toEqual(forward ? { action: 'next-page', page: 7 } : { action: 'prev-page', page: 3 });
    expect(keyboardAction(key, { ...baseCtx, currentPage: 5, numPages: 10, isLandscape: true, pagesPerView: 1 }))
      .toEqual(forward ? { action: 'next-page', page: 6 } : { action: 'prev-page', page: 4 });
  });

  it('does nothing at the edge of a chart opened alone', () => {
    expect(keyboardAction(key, { ...baseCtx, currentPage: forward ? 10 : 1, numPages: 10 }))
      .toEqual({ action: 'none' });
  });

  it('goes to the neighbouring song at the edge of a chart in a setlist', () => {
    expect(keyboardAction(key, { ...baseCtx, ...setlist, currentPage: forward ? 10 : 1, numPages: 10 }))
      .toEqual({ action: forward ? 'next-song' : 'prev-song' });
  });

  it('does nothing at the edge of the first or last song of a setlist', () => {
    expect(keyboardAction(key, {
      ...baseCtx, ...setlist, setlistIndex: forward ? 4 : 0, currentPage: forward ? 10 : 1, numPages: 10,
    })).toEqual({ action: 'none' });
  });

  it('is left to the browser while a text field or select is focused', () => {
    expect(keyboardAction(key, { ...baseCtx, textEntryFocused: true })).toEqual({ action: 'none' });
  });

  it('is left to the browser while a modal or menu is open', () => {
    expect(keyboardAction(key, { ...baseCtx, modalOpen: true })).toEqual({ action: 'none' });
    expect(keyboardAction(key, { ...baseCtx, modalOpen: true, spaceClosesSurface: true })).toEqual({ action: 'none' });
  });

  it('does nothing under the Groove Sync follower view', () => {
    expect(keyboardAction(key, { ...baseCtx, covered: true })).toEqual({ action: 'none' });
    expect(keyboardAction(key, { ...baseCtx, covered: true, modalOpen: true })).toEqual({ action: 'none' });
  });

  it('is the browser\'s with Cmd, Ctrl or Alt held', () => {
    expect(keyboardAction(key, { ...baseCtx, commandModifier: true })).toEqual({ action: 'none' });
  });

  it('still turns the page under the metronome panel and from a Tab-focused button', () => {
    expect(keyboardAction(key, { ...baseCtx, showMetronomeOverlay: true }).action).toBe(forward ? 'next-page' : 'prev-page');
    expect(keyboardAction(key, { ...baseCtx, controlFocusedByKeyboard: true }).action).toBe(forward ? 'next-page' : 'prev-page');
  });

  it.each([
    ['middle', { currentPage: 3 }],
    ['first page', { currentPage: 1 }],
    ['last page', { currentPage: 10 }],
    ['two-up', { currentPage: 5, isLandscape: true }],
    ['in a setlist, first page', { ...setlist, currentPage: 1 }],
    ['in a setlist, last page', { ...setlist, currentPage: 10 }],
  ])('answers as its arrow does: %s', (_name, over) => {
    const ctx = { ...baseCtx, numPages: 10, ...over };
    expect(keyboardAction(key, ctx)).toEqual(keyboardAction(twin, ctx));
  });
});

describe('keyboardAction when covered (#830)', () => {
  it.each(['Escape', ' ', 'ArrowRight', 'ArrowLeft', 'f'])('%j does nothing', (key) => {
    expect(keyboardAction(key, { ...baseCtx, covered: true }).action).toBe('none');
    expect(keyboardAction(key, { ...baseCtx, covered: true, modalOpen: true }).action).toBe('none');
  });
  it('uncovered, Escape closes, Space toggles the metronome, ArrowRight pages', () => {
    expect(keyboardAction('Escape', baseCtx).action).toBe('close');
    expect(keyboardAction(' ', baseCtx).action).toBe('toggle-metronome');
    expect(keyboardAction('ArrowRight', { ...baseCtx, covered: false }).action).toBe('next-page');
  });
});

// ============================================================================
// A song of a PDF with many songs: its page range within the PDF
// ============================================================================

describe('songPagesActions: a song whose pages are missing has nothing to print, add or share', () => {
  it('turns Print, Add to setlist and the Groove Sync share off when the pages are missing', () => {
    expect(songPagesActions(true)).toEqual({ print: false, addToSetlist: false, share: false });
  });
  it('leaves them on otherwise', () => {
    expect(songPagesActions(false)).toEqual({ print: true, addToSetlist: true, share: true });
  });
});

describe('rangePageCount', () => {
  it('counts the whole document when there is no range', () => {
    expect(rangePageCount(undefined, 10)).toBe(10);
  });
  it('counts the pages of a range inside the document', () => {
    expect(rangePageCount({ first: 3, last: 4 }, 10)).toBe(2);
  });
  it('clamps a range that runs past the end to the real page count', () => {
    expect(rangePageCount({ first: 9, last: 12 }, 10)).toBe(2);
  });
  it('is 0 for a range wholly past the end', () => {
    expect(rangePageCount({ first: 11, last: 12 }, 10)).toBe(0);
  });
  it('is 0 before the document has loaded (0 pages)', () => {
    expect(rangePageCount({ first: 3, last: 4 }, 0)).toBe(0);
  });
});

describe('docPageOf', () => {
  it('maps a page of the song to its page in the PDF', () => {
    expect(docPageOf({ first: 3, last: 4 }, 1)).toBe(3);
    expect(docPageOf({ first: 3, last: 4 }, 2)).toBe(4);
  });
  it('is the same page when there is no range', () => {
    expect(docPageOf(undefined, 2)).toBe(2);
  });
});

describe('showsEditSongsRow', () => {
  it('is offered for a loaded PDF of more than one page, and not for a one-page or unloaded one', () => {
    expect(showsEditSongsRow(true, undefined, 6)).toBe(true);
    expect(showsEditSongsRow(true, undefined, 1)).toBe(false);
    expect(showsEditSongsRow(true, undefined, 0)).toBe(false);
  });

  it('is offered for a song of a PDF with many songs, whatever its length', () => {
    expect(showsEditSongsRow(true, { first: 3, last: 3 }, 1)).toBe(true);
  });

  it('is not offered without a handler', () => {
    expect(showsEditSongsRow(false, undefined, 6)).toBe(false);
  });
});

// Browser zoom and a window resize change the viewport without flipping the
// orientation. The page re-fits then, unless the reader has pinched it.
describe('shouldRefitOnResize', () => {
  const base = { orientationChanged: false, sizeChanged: true, scale: 1.2, lastFitScale: 1.2 as number | null, pinching: false };

  it('an orientation flip re-fits whatever the rest, even mid-pinch or zoomed in', () => {
    expect(shouldRefitOnResize({ ...base, orientationChanged: true, sizeChanged: false, scale: 3, pinching: true })).toBe(true);
  });

  it('nothing changed: no re-fit', () => {
    expect(shouldRefitOnResize({ ...base, sizeChanged: false })).toBe(false);
  });

  it('a size change at the fitted scale re-fits', () => {
    expect(shouldRefitOnResize(base)).toBe(true);
  });

  it('a scale inside the tolerance of the fit counts as at fit', () => {
    expect(FIT_SCALE_TOLERANCE).toBe(0.01);
    expect(shouldRefitOnResize({ ...base, scale: 1.205 })).toBe(true);
    expect(shouldRefitOnResize({ ...base, scale: 1.2 + FIT_SCALE_TOLERANCE * 2 })).toBe(false);
  });

  it('a pinched zoom is kept through a size change', () => {
    expect(shouldRefitOnResize({ ...base, scale: 2 })).toBe(false);
  });

  it('a pinch in progress is kept through a size change', () => {
    expect(shouldRefitOnResize({ ...base, pinching: true })).toBe(false);
  });

  it('nothing fitted yet: re-fit', () => {
    expect(shouldRefitOnResize({ ...base, lastFitScale: null })).toBe(true);
  });
});

// ============================================================================
// normalizeViewerKey (page-turner pedals that send older or unnamed keys)
// ============================================================================

describe('normalizeViewerKey', () => {
  it.each([
    'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Escape', 'f', 'F', ' ',
  ])('passes a key the router knows through unchanged: %j', key => {
    expect(normalizeViewerKey({ key, code: 'KeyZ', keyCode: 90 })).toBe(key);
  });

  it.each([
    ['UIKeyInputLeftArrow', 'ArrowLeft'],
    ['UIKeyInputRightArrow', 'ArrowRight'],
    ['UIKeyInputUpArrow', 'ArrowUp'],
    ['UIKeyInputDownArrow', 'ArrowDown'],
    ['UIKeyInputPageUp', 'PageUp'],
    ['UIKeyInputPageDown', 'PageDown'],
    ['UIKeyInputEscape', 'Escape'],
    ['Left', 'ArrowLeft'],
    ['Right', 'ArrowRight'],
    ['Up', 'ArrowUp'],
    ['Down', 'ArrowDown'],
  ])('maps the older name %j to %j', (key, expected) => {
    expect(normalizeViewerKey({ key })).toBe(expected);
  });

  it.each([
    ['ArrowLeft'], ['ArrowRight'], ['ArrowUp'], ['ArrowDown'], ['PageUp'], ['PageDown'],
  ])('falls back to code %j when key is unnamed', code => {
    expect(normalizeViewerKey({ key: 'Unidentified', code })).toBe(code);
    expect(normalizeViewerKey({ key: '', code })).toBe(code);
    expect(normalizeViewerKey({ key: undefined, code })).toBe(code);
  });

  it.each([
    [37, 'ArrowLeft'], [38, 'ArrowUp'], [39, 'ArrowRight'], [40, 'ArrowDown'], [33, 'PageUp'], [34, 'PageDown'],
  ])('falls back to keyCode %j when key and code are unnamed', (keyCode, expected) => {
    expect(normalizeViewerKey({ key: 'Unidentified', code: '', keyCode })).toBe(expected);
    expect(normalizeViewerKey({ key: '', code: 'Unidentified', keyCode })).toBe(expected);
  });

  it('prefers code over keyCode', () => {
    expect(normalizeViewerKey({ key: 'Unidentified', code: 'PageDown', keyCode: 37 })).toBe('PageDown');
  });

  it('falls back only for the six navigation keys', () => {
    // An unnamed key whose code or keyCode is Escape, Space or a letter stays unnamed.
    expect(normalizeViewerKey({ key: 'Unidentified', code: 'Escape', keyCode: 27 })).toBe('Unidentified');
    expect(normalizeViewerKey({ key: 'Unidentified', code: 'Space', keyCode: 32 })).toBe('Unidentified');
    expect(normalizeViewerKey({ key: 'Unidentified', code: 'KeyF', keyCode: 70 })).toBe('Unidentified');
    expect(normalizeViewerKey({ key: '', code: '', keyCode: 0 })).toBe('');
  });

  it.each([
    ['a', 'ArrowLeft', 37],
    ['%', 'Digit5', 37], // keyCode 37 is also the legacy code for "%"
    ['(', 'Digit9', 40],
    ['!', 'Digit1', 33],
    ['"', 'Quote', 34],
    ['x', 'PageDown', 34],
    ['1', 'Numpad1', 35],
  ])('never remaps a printable character %j', (key, code, keyCode) => {
    expect(normalizeViewerKey({ key, code, keyCode })).toBe(key);
  });

  it('leaves other named keys alone', () => {
    for (const key of ['Enter', 'Tab', 'Home', 'End', 'Dead', 'Process', 'Shift', 'MediaTrackNext']) {
      expect(normalizeViewerKey({ key, code: 'ArrowRight', keyCode: 39 })).toBe(key);
    }
  });

  it('an unnamed pedal key turns the page through keyboardAction', () => {
    const key = normalizeViewerKey({ key: 'UIKeyInputRightArrow', code: '', keyCode: 0 });
    expect(keyboardAction(key, { ...baseCtx, currentPage: 1, numPages: 3, pagesPerView: 1 })).toEqual({ action: 'next-page', page: 2 });
  });
});

describe('arrivalPage', () => {
  const base = { arriveAtEnd: true, isFollowing: false, numPages: 4, pagesPerView: 1 };

  it('is null with no intent', () => {
    expect(arrivalPage({ ...base, arriveAtEnd: false })).toBeNull();
  });

  it('is null for a following user', () => {
    expect(arrivalPage({ ...base, isFollowing: true })).toBeNull();
  });

  it('is null when no pages are counted', () => {
    expect(arrivalPage({ ...base, numPages: 0 })).toBeNull();
  });

  it.each([
    [1, 1, 1],
    [4, 1, 4],
    [4, 2, 3],
    [3, 2, 2],
    [2, 2, 1],
    [1, 2, 1],
  ])('%i pages, %i per view: the left page of the last view is %i', (numPages, pagesPerView, expected) => {
    expect(arrivalPage({ ...base, numPages, pagesPerView })).toBe(expected);
  });

  it.each([1, 2])('for 2 to 6 pages at %i per view, equals where repeated forward turns end', (pagesPerView) => {
    for (let numPages = 2; numPages <= 6; numPages++) {
      let page = 1;
      for (let i = 0; i < numPages; i++) page = computeNextPage(page, numPages, pagesPerView, 'forward');
      expect(arrivalPage({ ...base, numPages, pagesPerView })).toBe(page);
    }
  });
});

// Issue 199: a phone in landscape shows the top of the page.
describe('the chart box when the page is taller than it is', () => {
  it('keeps the width fit at 844 x 390, which leaves a Letter page taller than the screen', () => {
    const scale = calculateOptimalScale(844, 390, true);
    expect(scale).toBeCloseTo(844 / (612 * 2), 5);
    expect(792 * scale).toBeGreaterThan(390);
  });

  it('top-aligns and scrolls only on a phone held in landscape', () => {
    expect(pdfChartBoxScrolls(844, 390)).toBe(true);
    expect(pdfChartBoxScrolls(932, 430)).toBe(true);
    expect(pdfChartBoxScrolls(667, 375)).toBe(true);
  });

  // PR 213 review: an A4 page at 1024 x 1366 is 1409 px in a 1366 px box. Its
  // crop must stay split between the top and bottom margins, as on main.
  it.each([
    ['iPad Pro portrait', 1024, 1366],
    ['iPad Pro portrait, installed', 1024, 1342],
    ['iPad portrait', 820, 1180],
    ['iPad landscape', 1180, 820],
    ['iPad Pro landscape', 1366, 1024],
    ['a desktop window', 1440, 900],
    ['a large desktop window', 1920, 1080],
    ['a 4K desktop window', 3840, 2160],
    ['a short desktop window', 1280, 600],
    ['a phone in portrait', 390, 844],
  ])('leaves %s (%i x %i) centred and clipped, exactly as before', (_name, w, h) => {
    expect(pdfChartBoxScrolls(w, h)).toBe(false);
    expect(pdfChartClasses(pdfChartBoxScrolls(w, h))).toEqual({
      box: 'flex-1 overflow-hidden flex items-center justify-center',
      sheet: 'h-full flex flex-col items-center justify-center',
      error: 'flex items-center justify-center h-full',
    });
  });

  it('is off for a size that is not a number', () => {
    expect(pdfChartBoxScrolls(NaN, 390)).toBe(false);
    expect(pdfChartBoxScrolls(844, Infinity)).toBe(false);
  });

  it('on a phone in landscape scrolls down the page and never centres a sheet that overflows it', () => {
    const classes = pdfChartClasses(true);
    const box = classes.box.split(' ');
    expect(box).toContain('overflow-y-auto');
    expect(box).toContain('overflow-x-hidden');
    expect(box).not.toContain('overflow-hidden');
    expect(box).not.toContain('items-center');
    const sheet = classes.sheet.split(' ');
    expect(sheet).toContain('my-auto');
    expect(sheet).not.toContain('h-full');
    expect(sheet).not.toContain('justify-center');
    expect(classes.error.split(' ')).toContain('my-auto');
  });

  it('lets a swipe down close the viewer only from the top of the page', () => {
    expect(swipeDownClosesFromScroll(0)).toBe(true);
    expect(swipeDownClosesFromScroll(1)).toBe(false);
    expect(swipeDownClosesFromScroll(156)).toBe(false);
  });
});

// PR 213 review: the scroll-or-turn rule belongs to the box that scrolls.
describe('pdfSwipeDirection', () => {
  it('turns the page on a diagonal flick where the chart box does not scroll', () => {
    // An iPad flick: 120 px left, 140 px up.
    expect(pdfSwipeDirection(-120, -140, false)).toBe('forward');
    expect(pdfSwipeDirection(120, 140, false)).toBe('backward');
    expect(pdfSwipeDirection(-55, -250, false)).toBe('forward');
  });

  it('needs more than 50 px sideways where the chart box does not scroll', () => {
    expect(pdfSwipeDirection(-50, 0, false)).toBeNull();
    expect(pdfSwipeDirection(50, 0, false)).toBeNull();
    expect(pdfSwipeDirection(-51, 0, false)).toBe('forward');
    expect(pdfSwipeDirection(51, 0, false)).toBe('backward');
    expect(pdfSwipeDirection(0, -300, false)).toBeNull();
  });

  it('on a phone in landscape treats a drag mostly up or down as the scroll', () => {
    expect(pdfSwipeDirection(-120, -140, true)).toBeNull();
    expect(pdfSwipeDirection(-55, -250, true)).toBeNull();
    expect(pdfSwipeDirection(-250, -60, true)).toBe('forward');
    expect(pdfSwipeDirection(250, 60, true)).toBe('backward');
  });
});
