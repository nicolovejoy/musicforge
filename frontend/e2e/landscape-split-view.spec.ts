import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { showViewerToolbar } from './viewerChrome.js';

/**
 * #660 — landscape split view, both viewers. In landscape on a viewport at
 * least 1000px wide, opening the metronome or Chart Options docks the panel
 * as a full-height column on the right and the chart re-lays into the region
 * to its left; either panel closes by its own X, Escape, the viewer Close or
 * a tap on the chart (Chart Options #752, the metronome 2026-12-27). Under 1000px (and in portrait) the panel floats over
 * the chart and a tap outside dismisses it, exactly as before.
 *
 * Hermetic: runs under `vite --mode e2e`, all /api traffic mocked. The PDF
 * fixture has four pages so a page turn and the pair restore can be seen.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const FOUR_PAGES = path.join(here, 'fixtures/mock-4pages.pdf');

const IPAD_LANDSCAPE = { width: 1180, height: 820 };
const NARROW_LANDSCAPE = { width: 960, height: 600 };
const PANEL_WIDTH = 420;

const PDF_SONG = {
  title: 'Split View Chart', default_key: 'c', format: 'standard',
  tempo_bpm: 120, time_signature: '4/4',
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
};

// Enough rows under lyrics to spill past one landscape page at iPad size.
const BARSTOCK_TITLE = 'Split View Barstock';
const BARSTOCK_SONG = {
  title: BARSTOCK_TITLE, default_key: 'c', format: 'barstock', tempo_bpm: 120, time_signature: '4/4',
  chart_content: `Title: ${BARSTOCK_TITLE}\nKey: C\nTempo: 120\nTime: 4/4\n\n[A]\n${Array.from(
    { length: 48 },
    (_, i) => `| C | Am7 | Dm7 | G7 |\nLine ${i + 1} of the split view chart, words to fill a row`,
  ).join('\n')}\n`,
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: true, composer: 'E2E Fixture',
};

async function openPdf(page: Page, size: { width: number; height: number }) {
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [PDF_SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [PDF_SONG], total: 1 } }));
  await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/split.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/split.pdf', route => route.fulfill({ path: FOUR_PAGES, contentType: 'application/pdf' }));
  await page.setViewportSize(size);
  await page.goto('/browse');
  await page.getByRole('heading', { name: PDF_SONG.title }).click();
  await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
  await expect(page.getByTestId('page-indicator')).toBeVisible();
}

async function openBarstock(page: Page, size: { width: number; height: number }) {
  // The paged viewer scales from the device's short side; pin an iPad's.
  await page.addInitScript(() => {
    Object.defineProperty(Screen.prototype, 'width', { get: () => 1180, configurable: true });
    Object.defineProperty(Screen.prototype, 'height', { get: () => 820, configurable: true });
  });
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [BARSTOCK_SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [BARSTOCK_SONG], total: 1 } }));
  await page.setViewportSize(size);
  await page.goto('/browse');
  await page.getByRole('heading', { name: BARSTOCK_TITLE }).click();
  await expect(page.locator('.sbv-page').first()).toBeVisible();
}

const pages = (page: Page) => page.locator('.react-pdf__Page');
const indicator = (page: Page) => page.getByTestId('page-indicator');
const region = (page: Page) => page.getByTestId('pdf-chart-region');
const metronomeOverlay = (page: Page) => page.locator('[data-metronome-overlay]');
const chartOptionsFrame = (page: Page) => page.locator('[data-chart-options-frame]');
/** The toolbar auto-hides and ignores real clicks when faded; dispatch the click. */
const tapToolbar = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).dispatchEvent('click');

/** The panel's column: flush right, full height, the metronome's 420px. */
async function expectDockedColumn(page: Page, panel: ReturnType<Page['locator']>, size: { width: number; height: number }) {
  const box = (await panel.boundingBox())!;
  expect(Math.round(box.x + box.width)).toBe(size.width);
  expect(Math.round(box.width)).toBe(PANEL_WIDTH);
  expect(Math.round(box.y)).toBe(0);
  expect(Math.round(box.height)).toBe(size.height);
}

test.describe('PDF viewer, iPad landscape (1180×820): panels dock beside the chart', () => {
  test('metronome: chart narrows to one page, no scrim, a chart tap closes it and restores the pair; Escape does too', async ({ page }) => {
    await openPdf(page, IPAD_LANDSCAPE);
    await expect(pages(page)).toHaveCount(2);
    await expect(indicator(page)).toHaveText('(page 1 of 4)');
    const regionBefore = (await region(page).boundingBox())!;
    expect(Math.round(regionBefore.width)).toBe(IPAD_LANDSCAPE.width);

    await tapToolbar(page, 'Metronome');
    const overlay = metronomeOverlay(page);
    await expect(overlay).toHaveAttribute('data-docked', 'true');
    await expectDockedColumn(page, overlay.locator('[data-metronome-panel]'), IPAD_LANDSCAPE);
    // The chart region gives up exactly the panel's width and shows one page.
    const regionAfter = (await region(page).boundingBox())!;
    expect(Math.round(regionAfter.width)).toBe(IPAD_LANDSCAPE.width - PANEL_WIDTH);
    await expect(pages(page)).toHaveCount(1);
    await expect(indicator(page)).toHaveText('(page 1 of 4)');
    // No scrim: the pixel just left of the panel is the chart region, not an overlay.
    const under = await page.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x, y);
      return { inRegion: !!el?.closest('[data-testid="pdf-chart-region"]'), inOverlay: !!el?.closest('[data-metronome-overlay]') };
    }, [IPAD_LANDSCAPE.width - PANEL_WIDTH - 40, IPAD_LANDSCAPE.height / 2]);
    expect(under).toEqual({ inRegion: true, inOverlay: false });

    // A tap on the chart closes the panel and is spent on that (2026-12-27,
    // amending ruling 2 for the metronome): the pair returns, on the same page.
    await page.mouse.click(IPAD_LANDSCAPE.width / 2 - 300, IPAD_LANDSCAPE.height / 2);
    await expect(overlay).toHaveCount(0);
    await expect(pages(page)).toHaveCount(2);
    await expect(indicator(page)).toHaveText('(page 1 of 4)');
    expect(Math.round((await region(page).boundingBox())!.width)).toBe(IPAD_LANDSCAPE.width);

    // Reopened, a page turn goes one page at a time while docked (ruling 3).
    await tapToolbar(page, 'Metronome');
    await expect(overlay).toHaveAttribute('data-docked', 'true');
    await expect(pages(page)).toHaveCount(1);
    await page.keyboard.press('ArrowRight');
    await expect(indicator(page)).toHaveText('(page 2 of 4)');
    await expect(pages(page)).toHaveCount(1);
    await expect(overlay).toBeVisible();

    // Escape closes the panel; the chart returns to full width and to the
    // pair that holds page 2 (#657: pageForOrientation).
    await page.keyboard.press('Escape');
    await expect(overlay).toHaveCount(0);
    await expect(pages(page)).toHaveCount(2);
    await expect(indicator(page)).toHaveText('(page 2 of 4)');
    expect(Math.round((await region(page).boundingBox())!.width)).toBe(IPAD_LANDSCAPE.width);
  });

  test('metronome on the last page: closing restores a full pair, and the viewer Close closes the panel first (#658)', async ({ page }) => {
    await openPdf(page, IPAD_LANDSCAPE);
    await tapToolbar(page, 'Metronome');
    await expect(metronomeOverlay(page)).toHaveAttribute('data-docked', 'true');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    await expect(indicator(page)).toHaveText('(page 4 of 4)');
    await expect(pages(page)).toHaveCount(1);
    // The panel's own X closes it; page 4 is being read, so the pair is 3–4.
    await page.getByRole('button', { name: 'Close metronome' }).click();
    await expect(metronomeOverlay(page)).toHaveCount(0);
    await expect(indicator(page)).toHaveText('(page 3 of 4)');
    await expect(pages(page)).toHaveCount(2);
    // Reopen; the viewer Close dismisses the docked panel, not the chart.
    await tapToolbar(page, 'Metronome');
    await expect(metronomeOverlay(page)).toBeVisible();
    await tapToolbar(page, 'Close');
    await expect(metronomeOverlay(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/song\//);
  });

  test('Chart Options docks and stays open across a key tap (ruling 5), and a chart tap closes it (#752)', async ({ page }) => {
    await openPdf(page, IPAD_LANDSCAPE);
    const generate = page.waitForRequest(req => req.url().includes('/api/v2/generate') && req.method() === 'POST'
      && (JSON.parse(req.postData() ?? '{}') as { concert_key?: string }).concert_key === 'g');
    await tapToolbar(page, 'Chart Options');
    const frame = chartOptionsFrame(page);
    await expect(frame).toHaveAttribute('data-docked', 'true');
    await expectDockedColumn(page, frame.locator(':scope > div'), IPAD_LANDSCAPE);
    await expect(pages(page)).toHaveCount(1);
    await frame.getByRole('button', { name: 'G', exact: true }).click();
    await generate;
    await expect(frame).toBeVisible();
    await expect(page).toHaveURL(/key=g/);
    // #752: a tap on the chart closes it (and only that: the toolbar stays),
    // the pair returns; the next tap is a plain chart tap and hides the toolbar.
    const toolbar = page.locator('[data-viewer-toolbar]');
    await expect(toolbar).toHaveClass(/opacity-100/);
    await page.mouse.click(300, IPAD_LANDSCAPE.height / 2);
    await expect(frame).toHaveCount(0);
    await expect(pages(page)).toHaveCount(2);
    expect(Math.round((await region(page).boundingBox())!.width)).toBe(IPAD_LANDSCAPE.width);
    await expect(toolbar).toHaveClass(/opacity-100/);
    await page.mouse.click(300, IPAD_LANDSCAPE.height / 2);
    await expect(toolbar).toHaveClass(/opacity-0/);
  });
});

// 2026-12-23: the region left of the panel decides the page count. 1920×1080
// leaves 1500×1080 (wider than tall): a pair. A 1366×1024 iPad leaves 946×1024:
// one page, as the 1180×820 tests above keep asserting.
test.describe('PDF viewer, monitor (1920×1080): a docked panel leaves two pages', () => {
  const MONITOR = { width: 1920, height: 1080 };

  test('metronome: the pair stays in the region left of the panel, and it is still two pages after Escape', async ({ page }) => {
    await openPdf(page, MONITOR);
    await expect(pages(page)).toHaveCount(2);
    await tapToolbar(page, 'Metronome');
    const overlay = metronomeOverlay(page);
    await expect(overlay).toHaveAttribute('data-docked', 'true');
    const regionBox = (await region(page).boundingBox())!;
    expect(Math.round(regionBox.width)).toBe(MONITOR.width - PANEL_WIDTH);
    await expect(pages(page)).toHaveCount(2);
    // Both pages sit left of the panel.
    for (const n of [0, 1]) {
      const box = (await pages(page).nth(n).boundingBox())!;
      expect(Math.round(box.x + box.width)).toBeLessThanOrEqual(MONITOR.width - PANEL_WIDTH);
    }
    await page.keyboard.press('Escape');
    await expect(overlay).toHaveCount(0);
    await expect(pages(page)).toHaveCount(2);
  });

  test('Chart Options docks beside the pair too', async ({ page }) => {
    await openPdf(page, MONITOR);
    await tapToolbar(page, 'Chart Options');
    await expect(chartOptionsFrame(page)).toHaveAttribute('data-docked', 'true');
    await expect(pages(page)).toHaveCount(2);
  });

  test('1366×1024 iPad landscape keeps one page beside the panel', async ({ page }) => {
    await openPdf(page, { width: 1366, height: 1024 });
    await expect(pages(page)).toHaveCount(2);
    await tapToolbar(page, 'Metronome');
    await expect(metronomeOverlay(page)).toHaveAttribute('data-docked', 'true');
    await expect(pages(page)).toHaveCount(1);
  });
});

test.describe('BarStock paged viewer, iPad landscape (1180×820): panels dock beside the chart', () => {
  test.use({ hasTouch: true });

  test('metronome: the page narrows by the panel width, a chart tap closes it, Escape does too', async ({ page }) => {
    await openBarstock(page, IPAD_LANDSCAPE);
    const sheet = page.locator('.sbv-page-wrap');
    const wideWidth = (await sheet.boundingBox())!.width;
    await tapToolbar(page, 'Metronome');
    const overlay = metronomeOverlay(page);
    await expect(overlay).toHaveAttribute('data-docked', 'true');
    await expectDockedColumn(page, overlay.locator('[data-metronome-panel]'), IPAD_LANDSCAPE);
    // The body re-lays into the narrower root (ResizeObserver): the page is
    // narrower and sits entirely left of the panel.
    await expect.poll(async () => Math.round((await sheet.boundingBox())!.width)).toBeLessThan(Math.round(wideWidth));
    const narrow = (await sheet.boundingBox())!;
    expect(Math.round(narrow.x + narrow.width)).toBeLessThanOrEqual(IPAD_LANDSCAPE.width - PANEL_WIDTH);
    await expect(page.getByTestId('barstock-page-indicator')).toBeVisible();
    // A tap on the chart closes the panel (2026-12-27, amending ruling 2 for
    // the metronome) and arms no row; reopened, Escape closes it too.
    await page.mouse.click(200, IPAD_LANDSCAPE.height / 2);
    await expect(overlay).toHaveCount(0);
    await expect(page.locator('.sbv-page .sb-dot-armed')).toHaveCount(0);
    await expect.poll(async () => Math.round((await sheet.boundingBox())!.width)).toBe(Math.round(wideWidth));
    await tapToolbar(page, 'Metronome');
    await expect(overlay).toHaveAttribute('data-docked', 'true');
    await page.keyboard.press('Escape');
    await expect(overlay).toHaveCount(0);
    await expect.poll(async () => Math.round((await sheet.boundingBox())!.width)).toBe(Math.round(wideWidth));
  });

  test('Chart Options docks and a key tap keeps it open (ruling 5), and a chart tap closes it (#752)', async ({ page }) => {
    await openBarstock(page, IPAD_LANDSCAPE);
    await tapToolbar(page, 'Chart Options');
    const frame = chartOptionsFrame(page);
    await expect(frame).toHaveAttribute('data-docked', 'true');
    await expectDockedColumn(page, frame.locator(':scope > div'), IPAD_LANDSCAPE);
    await frame.getByRole('button', { name: 'G', exact: true }).click();
    await expect(frame).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your view' })).toBeVisible();
    // The chart has taken the key.
    await expect(page.locator('.sbv-page').first()).toContainText(/Key of G|G/);
    // #752: a tap on the chart closes it; the next tap hides the toolbar.
    const sheet = page.locator('.sbv-page-wrap');
    const narrowWidth = (await sheet.boundingBox())!.width;
    const toolbar = page.locator('[data-viewer-toolbar]');
    await expect(toolbar).toHaveClass(/opacity-100/);
    await page.mouse.click(200, IPAD_LANDSCAPE.height / 2);
    await expect(frame).toHaveCount(0);
    await expect.poll(async () => Math.round((await sheet.boundingBox())!.width)).toBeGreaterThan(Math.round(narrowWidth));
    await expect(toolbar).toHaveClass(/opacity-100/);
    await page.mouse.click(200, IPAD_LANDSCAPE.height / 2);
    await expect(toolbar).toHaveClass(/opacity-0/);
  });

  test('Fullscreen from ⋯: Chart Options still docks on the right, Escape leaves fullscreen, a second Escape closes the chart', async ({ page }) => {
    await openBarstock(page, IPAD_LANDSCAPE);
    const fullscreenId = () => page.evaluate(() => document.fullscreenElement?.getAttribute('data-testid') ?? null);
    // A real click: requestFullscreen needs the user's gesture.
    await showViewerToolbar(page);
    await page.getByRole('button', { name: 'More options', exact: true }).click();
    await page.getByRole('button', { name: 'Fullscreen', exact: true }).click();
    await expect.poll(fullscreenId).toBe('barstock-viewer-root');
    // Measured in fullscreen, in case the window took the screen's size.
    const size = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));

    await tapToolbar(page, 'Chart Options');
    const frame = chartOptionsFrame(page);
    await expect(frame).toHaveAttribute('data-docked', 'true');
    await expectDockedColumn(page, frame.locator(':scope > div'), size);
    // The chart region gives up the panel's width; the pill's Close is left of the panel.
    const chartRegion = (await page.getByTestId('barstock-chart-region').boundingBox())!;
    expect(Math.round(chartRegion.width)).toBe(size.width - PANEL_WIDTH);
    const close = (await page.locator('[data-viewer-close]').boundingBox())!;
    expect(Math.round(close.x + close.width)).toBeLessThanOrEqual(size.width - PANEL_WIDTH);
    await expect.poll(async () => {
      const sheet = (await page.locator('.sbv-page-wrap').boundingBox())!;
      return Math.round(sheet.x + sheet.width) <= size.width - PANEL_WIDTH;
    }).toBe(true);

    // Chart Options' own X closes it; the viewer stays fullscreen.
    await frame.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(frame).toHaveCount(0);
    expect(await fullscreenId()).toBe('barstock-viewer-root');
    // ⋯ now reads Exit Fullscreen.
    const more = page.getByRole('button', { name: 'More options', exact: true });
    await tapToolbar(page, 'More options');
    await expect(page.getByRole('button', { name: 'Exit Fullscreen', exact: true })).toBeVisible();
    await tapToolbar(page, 'More options');
    await expect(more).toHaveAttribute('aria-expanded', 'false');

    // Escape leaves fullscreen and leaves the chart open; the next one closes it.
    await page.keyboard.press('Escape');
    await expect.poll(fullscreenId).toBeNull();
    await expect(page.getByTestId('barstock-viewer-root')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('barstock-viewer-root')).toHaveCount(0);
  });
});

test.describe('control: landscape under 1000px (960×600) floats the panels as before', () => {
  test('PDF viewer: two pages, the metronome is the bottom sheet, a tap outside dismisses it', async ({ page }) => {
    await openPdf(page, NARROW_LANDSCAPE);
    await expect(pages(page)).toHaveCount(2);
    await tapToolbar(page, 'Metronome');
    const overlay = metronomeOverlay(page);
    await expect(overlay).toBeVisible();
    await expect(overlay).not.toHaveAttribute('data-docked', 'true');
    const sheet = overlay.locator('[data-metronome-panel]');
    await expect(sheet).toHaveClass(/\bbg-panel\b/);
    const sheetBox = (await sheet.boundingBox())!;
    expect(Math.round(sheetBox.y + sheetBox.height)).toBe(NARROW_LANDSCAPE.height);
    expect(Math.round((await region(page).boundingBox())!.width)).toBe(NARROW_LANDSCAPE.width);
    await expect(pages(page)).toHaveCount(2);
    await page.mouse.click(5, 155);
    await expect(overlay).toHaveCount(0);
  });

  test('PDF viewer: Chart Options is the centred modal over a scrim and closes on a key tap', async ({ page }) => {
    await openPdf(page, NARROW_LANDSCAPE);
    await tapToolbar(page, 'Chart Options');
    const frame = chartOptionsFrame(page);
    await expect(frame).toBeVisible();
    await expect(frame).not.toHaveAttribute('data-docked', 'true');
    await expect(frame).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.8)');
    await frame.getByRole('button', { name: 'G', exact: true }).click();
    await expect(frame).toHaveCount(0);
  });

  // #751: Space under Chart Options closes it and starts the metronome.
  test('PDF viewer: Space with Chart Options open closes it and toggles the metronome', async ({ page }) => {
    await openPdf(page, NARROW_LANDSCAPE);
    // A real click, so the opener holds mouse focus (a re-click would reopen).
    await page.getByRole('button', { name: 'Chart Options', exact: true }).click();
    const frame = chartOptionsFrame(page);
    await expect(frame).toBeVisible();
    const metronomeIcon = page.getByRole('button', { name: 'Metronome', exact: true }).locator('svg').first();
    await expect(metronomeIcon).not.toHaveCSS('color', 'rgb(51, 179, 77)');
    await page.keyboard.press('Space');
    await expect(frame).toHaveCount(0);
    await expect(metronomeIcon).toHaveCSS('color', 'rgb(51, 179, 77)', { timeout: 5000 });
    await expect(frame).toHaveCount(0);
  });
});
