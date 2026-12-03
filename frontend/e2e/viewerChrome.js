/**
 * #853: the chart viewers' toolbar shows on a click on the chart, never on
 * mouse movement, and a second click hides it. Specs (and the prod smoke,
 * `tools/smoke/readability-sweep.mjs`) that need the toolbar up click the
 * chart through here instead of moving the mouse.
 *
 * Plain JS for the same reason as `readability.js`: the smoke script is plain
 * Node with no TypeScript loader.
 */

/**
 * Runs in the page (`page.evaluate(viewerChartClickPoint)`): a point inside
 * `[data-viewer-chart]` whose click is a chart click — on no BarStock row, no
 * control, and under no toolbar or panel. Null when there is none.
 */
export function viewerChartClickPoint() {
  const chart = document.querySelector('[data-viewer-chart]');
  if (!chart) return null;
  const r = chart.getBoundingClientRect();
  const skip = [
    '[data-measure-start]', '[data-viewer-toolbar]', '[data-viewer-close]', '[data-metronome-overlay]',
    '[data-chart-options-frame]', '[data-note-panel]', '[data-chart-control]',
    'button', 'a', 'input', 'textarea', 'select',
  ].join(', ');
  const xs = [12, 40, r.width / 2, r.width - 12].map((dx) => r.left + dx);
  const ys = [0.5, 0.6, 0.4, 0.75, 0.25].map((f) => r.top + r.height * f);
  for (const y of ys) {
    for (const x of xs) {
      if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) continue;
      const el = document.elementFromPoint(x, y);
      if (el && el.closest('[data-viewer-chart]') && !el.closest(skip)) return { x: Math.round(x), y: Math.round(y) };
    }
  }
  return null;
}

const toolbarShown = (page) => page.evaluate(() => {
  const toolbar = document.querySelector('[data-viewer-toolbar]');
  return !!toolbar && toolbar.classList.contains('opacity-100');
});

const waitShown = (page, timeout) => page.waitForFunction(() => {
  const toolbar = document.querySelector('[data-viewer-toolbar]');
  return !!toolbar && toolbar.classList.contains('opacity-100');
}, null, { timeout }).then(() => true, () => false);

/**
 * Bring the viewer toolbar up with a chart click, freshly armed: it then stays
 * NAV_HIDE_MS before fading. A click toggles, so a toolbar already up is
 * clicked away and back; one that fades between the read and the click just
 * takes another round. `via: 'touch'` taps instead (needs `hasTouch`).
 * Resolves with the point it clicked.
 */
export async function showViewerToolbar(page, { via = 'mouse' } = {}) {
  const point = await page.evaluate(viewerChartClickPoint);
  if (!point) throw new Error('showViewerToolbar: no clear point on the chart to click');
  for (let round = 0; round < 4; round++) {
    const wasShown = await toolbarShown(page);
    if (via === 'touch') await page.touchscreen.tap(point.x, point.y);
    else await page.mouse.click(point.x, point.y);
    if (!wasShown && await waitShown(page, 1000)) return point;
  }
  throw new Error('showViewerToolbar: the toolbar did not show on a chart click');
}
