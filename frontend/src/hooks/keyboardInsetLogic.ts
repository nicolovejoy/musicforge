/**
 * Pure math for keeping a `position: fixed; bottom: 0` panel above an
 * on-screen keyboard (the #288 note-editor mobile bottom sheet).
 *
 * A `bottom: 0` element is pinned to the LAYOUT viewport, which mobile
 * browsers do not always shrink when the on-screen keyboard opens — the
 * VISUAL viewport does. `window.visualViewport` reports the region of the
 * page actually on screen; the gap between the layout viewport and it is
 * (approximately) the keyboard's height, which is what a bottom-pinned panel
 * needs to be nudged up by to stay clear of it.
 *
 * Best-effort: this technique cannot be exercised by Playwright/Chromium,
 * which has no on-screen keyboard and never shrinks `visualViewport`, so it
 * is untested against a real device. It degrades safely — 0 whenever there
 * is nothing to compensate for, which is every environment this suite runs
 * in — so it cannot make the tested behavior worse.
 */
export function computeKeyboardInset(
  layoutHeight: number,
  visualHeight: number,
  visualOffsetTop: number
): number {
  const gap = layoutHeight - visualHeight - visualOffsetTop;
  return gap > 0 ? Math.round(gap) : 0;
}
