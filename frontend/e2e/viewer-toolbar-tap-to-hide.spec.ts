import { test, expect, type Page, type Locator } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAV_HIDE_MS } from '../src/components/pdfViewerLogic';
import { showViewerToolbar } from './viewerChrome.js';

/**
 * #676 — the viewer toolbar: a tap on the chart toggles it, panels do not pin
 * it, shorter linger. Both viewers (PDF, BarStock paged). Ruled 2026-10-03,
 * docs/superpowers/specs/2026-10-03-viewer-toolbar-tap-to-hide.md.
 *
 * Touch taps (`hasTouch`) for the #676 rulings: the iPad is the device they
 * came from. #853 (Eric, 2026-10-31) added the desktop half: mouse movement
 * never reveals the toolbar, so a mouse click on the chart toggles it the same
 * way a tap does (it used to read inverted: the move before the click showed
 * it, then the click hid it).
 *
 * Hermetic: runs under `vite --mode e2e`, all /api traffic mocked.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const FOUR_PAGES = path.join(here, 'fixtures/mock-4pages.pdf');

const IPAD_PORTRAIT = { width: 820, height: 1180 };
const IPAD_LANDSCAPE = { width: 1180, height: 820 };

const PDF_SONG = {
  title: 'Tap To Hide Chart', default_key: 'c', format: 'standard',
  tempo_bpm: 120, time_signature: '4/4',
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
};

const BARSTOCK_TITLE = 'Tap To Hide Barstock';
const BARSTOCK_SONG = {
  title: BARSTOCK_TITLE, default_key: 'c', format: 'barstock', tempo_bpm: 120, time_signature: '4/4',
  chart_content: `Title: ${BARSTOCK_TITLE}\nKey: C\nTempo: 120\nTime: 4/4\n\n[A]\n${Array.from(
    { length: 24 },
    (_, i) => `| C | Am7 | Dm7 | G7 |\nLine ${i + 1} of the tap to hide chart, words to fill a row`,
  ).join('\n')}\n`,
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: true, composer: 'E2E Fixture',
};

type Size = { width: number; height: number };

async function openPdf(page: Page, size: Size) {
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [PDF_SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [PDF_SONG], total: 1 } }));
  await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/tap.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/tap.pdf', route => route.fulfill({ path: FOUR_PAGES, contentType: 'application/pdf' }));
  await page.setViewportSize(size);
  await page.goto('/browse');
  await page.getByRole('heading', { name: PDF_SONG.title }).click();
  await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
  await expect(page.getByTestId('page-indicator')).toBeVisible();
}

async function openBarstock(page: Page, size: Size) {
  // The paged viewer scales from the device's short side; pin an iPad's.
  await page.addInitScript(([w, h]) => {
    Object.defineProperty(Screen.prototype, 'width', { get: () => w, configurable: true });
    Object.defineProperty(Screen.prototype, 'height', { get: () => h, configurable: true });
  }, [size.width, size.height]);
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [BARSTOCK_SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [BARSTOCK_SONG], total: 1 } }));
  await page.setViewportSize(size);
  await page.goto('/browse');
  await page.getByRole('heading', { name: BARSTOCK_TITLE }).click();
  await expect(page.locator('.sbv-page').first()).toBeVisible();
}

const metronomeOverlay = (page: Page) => page.locator('[data-metronome-overlay]');
/** The toolbar ignores real clicks when faded; dispatch the click, as the split-view spec does. */
const openMetronome = (page: Page) => page.getByRole('button', { name: 'Metronome', exact: true }).dispatchEvent('click');

const shown = (toolbar: Locator) => expect(toolbar).toHaveClass(/\bopacity-100\b/);
const hidden = (toolbar: Locator, timeout?: number) => expect(toolbar).toHaveClass(/\bopacity-0\b/, timeout ? { timeout } : undefined);

/** A touch tap on the chart's left margin: inside `[data-viewer-chart]`, on no
 *  row, under no panel. Asserted, so a layout change cannot turn this into a
 *  tap on something else and pass for the wrong reason. */
async function tapChart(page: Page, x: number, y: number) {
  const under = await page.evaluate(([px, py]) => {
    const el = document.elementFromPoint(px, py);
    return {
      chart: !!el?.closest('[data-viewer-chart]'),
      row: !!el?.closest('[data-measure-start]'),
      panel: !!el?.closest('[data-metronome-overlay], [data-chart-options-frame], [data-viewer-toolbar]'),
    };
  }, [x, y]);
  expect(under, `the tap at ${x},${y} must land on the chart`).toEqual({ chart: true, row: false, panel: false });
  await page.touchscreen.tap(x, y);
}

/** Bring the toolbar up, freshly armed, with a chart tap, so each case starts
 *  from a known visible state whatever the load took. */
async function revealWithTap(page: Page, toolbar: Locator) {
  await showViewerToolbar(page, { via: 'touch' });
  await shown(toolbar);
}

// Fade budget: NAV_HIDE_MS after a show, with slack for the 300ms opacity
// transition and a busy runner. Opening a panel restarts at the base delay
// too — the toolbar tap that opened it grants no extension there.
const FADE_TIMEOUT = NAV_HIDE_MS + 1500;
// An immediate hide must be the tap's doing, not the timer's: well under NAV_HIDE_MS.
const TAP_TIMEOUT = 1000;

for (const viewer of [
  { name: 'PDF viewer', open: openPdf, toolbarId: 'pdf-toolbar', chartX: 40 },
  { name: 'BarStock paged viewer', open: openBarstock, toolbarId: 'barstock-toolbar', chartX: 12 },
] as const) {
  test.describe(`${viewer.name}: toolbar tap-to-hide (#676)`, () => {
    test.use({ hasTouch: true });

    test('ruling 1: a tap on the chart hides the toolbar; a second tap shows it and it fades on the timer', async ({ page }) => {
      await viewer.open(page, IPAD_PORTRAIT);
      const toolbar = page.getByTestId(viewer.toolbarId);
      const y = IPAD_PORTRAIT.height / 2;
      await revealWithTap(page, toolbar);

      await tapChart(page, viewer.chartX, y);
      await hidden(toolbar, TAP_TIMEOUT);
      await expect(toolbar).toHaveClass(/pointer-events-none/);

      await tapChart(page, viewer.chartX, y);
      await shown(toolbar);
      // Armed: it goes on its own, NAV_HIDE_MS later (ruling 4).
      await hidden(toolbar, FADE_TIMEOUT);
    });

    test('ruling 3: metronome docked (1180×820) — the toolbar shows on open, fades on the timer, a chart tap closes the panel and leaves the toolbar as it was', async ({ page }) => {
      await viewer.open(page, IPAD_LANDSCAPE);
      const toolbar = page.getByTestId(viewer.toolbarId);
      const y = IPAD_LANDSCAPE.height / 2;

      await openMetronome(page);
      const overlay = metronomeOverlay(page);
      await expect(overlay).toHaveAttribute('data-docked', 'true');
      await shown(toolbar);

      // One action per tap (2026-12-27, amending #660 ruling 2 for the
      // metronome): the docked panel goes, the toolbar stays up.
      await tapChart(page, viewer.chartX, y);
      await expect(overlay).toHaveCount(0);
      await shown(toolbar);
      // Still armed from the open: it fades on its own at the base delay, so
      // the "stays up" above was the tap leaving it alone, not a pin.
      await hidden(toolbar, FADE_TIMEOUT);

      // The next tap is an ordinary chart tap again.
      await tapChart(page, viewer.chartX, y);
      await shown(toolbar);

      // Reopened, the panel does not pin the toolbar: it goes at the base
      // delay with the panel still open, and a chart tap then closes the
      // panel and leaves the toolbar hidden.
      await openMetronome(page);
      await expect(overlay).toHaveAttribute('data-docked', 'true');
      await shown(toolbar);
      await hidden(toolbar, FADE_TIMEOUT);
      await expect(overlay).toBeVisible();
      await tapChart(page, viewer.chartX, y);
      await expect(overlay).toHaveCount(0);
      await hidden(toolbar, TAP_TIMEOUT);
    });

    test('ruling 2: portrait, floating metronome — a chart tap dismisses the metronome and leaves the toolbar as it was', async ({ page }) => {
      await viewer.open(page, IPAD_PORTRAIT);
      const toolbar = page.getByTestId(viewer.toolbarId);
      const y = IPAD_PORTRAIT.height / 2;

      await openMetronome(page);
      const overlay = metronomeOverlay(page);
      await expect(overlay).toBeVisible();
      await expect(overlay).not.toHaveAttribute('data-docked', 'true');
      await shown(toolbar);

      // One action per tap: the metronome goes, the toolbar stays up.
      await tapChart(page, viewer.chartX, y);
      await expect(overlay).toHaveCount(0);
      await shown(toolbar);
      // Still armed from the open: it fades on its own, so the "stays up"
      // above was the tap leaving it alone, not a pin.
      await hidden(toolbar, FADE_TIMEOUT);

      // The next tap is an ordinary chart tap again.
      await tapChart(page, viewer.chartX, y);
      await shown(toolbar);
    });
  });
}

// #853: desktop, a real mouse. Moving the pointer over the chart never shows
// the toolbar; a click shows it, a second click hides it, and a click-show
// fades on the timer.
for (const viewer of [
  { name: 'PDF viewer', open: openPdf, toolbarId: 'pdf-toolbar', chartX: 40 },
  { name: 'BarStock paged viewer', open: openBarstock, toolbarId: 'barstock-toolbar', chartX: 12 },
] as const) {
  test(`${viewer.name}: desktop mouse — hover never shows the toolbar, a click toggles it (#853)`, async ({ page }) => {
    await viewer.open(page, IPAD_LANDSCAPE);
    const toolbar = page.getByTestId(viewer.toolbarId);
    const y = IPAD_LANDSCAPE.height / 2;
    // Hidden on its own after the mount-time timer.
    await hidden(toolbar, FADE_TIMEOUT);

    // Wander across the chart: stays hidden.
    for (const [x, py] of [[viewer.chartX, y], [400, y], [600, y - 100], [800, y + 100], [viewer.chartX, y + 20]]) {
      await page.mouse.move(x, py, { steps: 4 });
    }
    await page.waitForTimeout(300);
    await hidden(toolbar, TAP_TIMEOUT);

    const point = await showViewerToolbar(page);
    await shown(toolbar);
    await page.mouse.click(point.x, point.y);
    await hidden(toolbar, TAP_TIMEOUT);

    await page.mouse.click(point.x, point.y);
    await shown(toolbar);
    // Moving the mouse does not keep it up: it fades on the timer.
    await page.mouse.move(point.x + 30, point.y + 30, { steps: 4 });
    await hidden(toolbar, FADE_TIMEOUT);
  });
}
