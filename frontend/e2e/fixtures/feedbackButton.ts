import { expect, type Page } from '@playwright/test';

/** The feedback button's accessible name. */
export const FEEDBACK = 'Report issues or suggest improvements';

/** The feedback button's box, what is topmost at its centre and at four points 10 px in from its corners (it
 *  is a circle, so the box's own corners are outside it), every ancestor that clips and does not contain it,
 *  every control whose visible part (its box cut to its scrolling ancestors' boxes) meets the button's, and every
 *  pane with a scroll of its own that does. */
export const feedbackGeometry = (page: Page) => page.evaluate((label) => {
  const button = document.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!;
  const b = button.getBoundingClientRect();
  const points = [
    [b.left + b.width / 2, b.top + b.height / 2],
    [b.left + 10, b.top + 10], [b.right - 10, b.top + 10], [b.left + 10, b.bottom - 10], [b.right - 10, b.bottom - 10],
  ];
  const clips = (el: Element) => {
    const s = getComputedStyle(el);
    return s.overflowX !== 'visible' || s.overflowY !== 'visible';
  };
  // A fixed box is clipped by no ancestor's overflow; anything else is clipped by each one that scrolls or hides.
  let fixed = false;
  const clippedBy: string[] = [];
  for (let el: Element | null = button; el && el !== document.documentElement; el = el.parentElement) {
    if (getComputedStyle(el).position === 'fixed') { fixed = true; break; }
    const parent = el.parentElement;
    if (parent && parent !== document.documentElement && clips(parent)) {
      const p = parent.getBoundingClientRect();
      if (b.left < p.left || b.top < p.top || b.right > p.right || b.bottom > p.bottom) clippedBy.push(parent.id || parent.tagName);
    }
  }
  const covered: string[] = [];
  for (const el of document.querySelectorAll('button, a, input, select, textarea, [role="button"], [role="link"]')) {
    if (button.contains(el)) continue;
    const r = el.getBoundingClientRect();
    let left = r.left, top = r.top, right = r.right, bottom = r.bottom;
    for (let a = el.parentElement; a; a = a.parentElement) {
      if (!clips(a)) continue;
      const c = a.getBoundingClientRect();
      left = Math.max(left, c.left); top = Math.max(top, c.top); right = Math.min(right, c.right); bottom = Math.min(bottom, c.bottom);
    }
    if (right <= left || bottom <= top) continue;
    if (left < b.right && right > b.left && top < b.bottom && bottom > b.top) {
      covered.push((el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim().slice(0, 40));
    }
  }
  // A pane that scrolls on its own (SongForge's preview) counts too: its last line must be reachable clear of
  // the button. The page's own scroller (#root) is not one of these.
  const panes: string[] = [];
  for (const el of document.querySelectorAll('#root *')) {
    const s = getComputedStyle(el);
    if (!(s.overflowY === 'auto' || s.overflowY === 'scroll') || el.scrollHeight <= el.clientHeight + 1) continue;
    const r = el.getBoundingClientRect();
    if (r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top) {
      panes.push(el.getAttribute('data-testid') ?? el.tagName);
    }
  }
  return {
    panes,
    box: { left: b.left, top: b.top, right: b.right, bottom: b.bottom },
    window: { width: window.innerWidth, height: window.innerHeight },
    fixed,
    clippedBy,
    topmost: points.map(([x, y]) => button.contains(document.elementFromPoint(x, y))),
    covered,
  };
}, FEEDBACK);

export async function expectFeedbackButtonClear(page: Page) {
  const g = await feedbackGeometry(page);
  expect(g.box.left, 'left edge inside the window').toBeGreaterThanOrEqual(0);
  expect(g.box.top, 'top edge inside the window').toBeGreaterThanOrEqual(0);
  expect(g.box.right, 'right edge inside the window').toBeLessThanOrEqual(g.window.width);
  expect(g.box.bottom, 'bottom edge inside the window').toBeLessThanOrEqual(g.window.height);
  expect(g.box.right - g.box.left).toBe(56);
  expect(g.box.bottom - g.box.top).toBe(56);
  expect(g.fixed, 'fixed to the window, so no scrolling pane clips it').toBe(true);
  expect(g.clippedBy).toEqual([]);
  expect(g.topmost, 'topmost at its centre and near its four corners').toEqual([true, true, true, true, true]);
  expect(g.covered, 'controls under the button').toEqual([]);
  expect(g.panes, 'scrolling panes under the button').toEqual([]);
}

