import { test, expect, type Locator, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The pedal key sink, both viewers. A gamepad-class page-turner pedal reaches a
 * web page on an iPad only while a text field has focus, so each viewer mounts
 * a hidden field (PedalKeySink.tsx) that holds focus on a touch device whenever
 * nothing else does. The pedal's arrows then reach the viewer's window key
 * listener like a keyboard's. A touch context (hasTouch: true, so
 * navigator.maxTouchPoints > 0) holds focus; a context with no touch points
 * renders the sink and never focuses it.
 *
 * Hermetic: runs under `vite --mode e2e`, all /api traffic mocked. The PDF
 * fixture has four pages; the BarStock chart spills to several portrait pages.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const FOUR_PAGES = path.join(here, 'fixtures/mock-4pages.pdf');
const PORTRAIT = { width: 820, height: 1180 };

const PDF_SONG = {
  title: 'Pedal PDF Chart', default_key: 'c', format: 'standard',
  tempo_bpm: 120, time_signature: '4/4',
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
};

const BARSTOCK_TITLE = 'Pedal Barstock Chart';
// 144 rows with a lyric line under each, as barstock-paged-viewer.spec.ts's long
// chart: three or more portrait pages at 768 by 1024.
const BARSTOCK_SONG = {
  title: BARSTOCK_TITLE, default_key: 'c', format: 'barstock', tempo_bpm: 120, time_signature: '4/4',
  chart_content: `Title: ${BARSTOCK_TITLE}\nKey: C\nTempo: 120\nTime: 4/4\n\n${['A', 'B', 'C', 'D', 'E', 'F']
    .map((sec, si) => `[${sec}]\n${Array.from(
      { length: 24 },
      (_, i) => `| C | Am7 | Dm7 | G7 |\nSection ${sec} line ${si * 24 + i + 1} the words go here for a full row`,
    ).join('\n')}`)
    .join('\n\n')}\n`,
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: true, composer: 'E2E Fixture',
};

async function openPdf(page: Page) {
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [PDF_SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [PDF_SONG], total: 1 } }));
  await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/pedal.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/pedal.pdf', route => route.fulfill({ path: FOUR_PAGES, contentType: 'application/pdf' }));
  await page.setViewportSize(PORTRAIT);
  await page.goto('/browse');
  await page.getByRole('heading', { name: PDF_SONG.title }).click();
  await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
  await expect(page.getByTestId('page-indicator')).toHaveText('(page 1 of 4)');
}

async function openBarstock(page: Page) {
  // The paged viewer scales from the device's short side; pin an iPad's.
  await page.addInitScript(() => {
    Object.defineProperty(Screen.prototype, 'width', { get: () => 768, configurable: true });
    Object.defineProperty(Screen.prototype, 'height', { get: () => 1024, configurable: true });
  });
  await page.route('https://va.vercel-scripts.com/**', route =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [BARSTOCK_SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [BARSTOCK_SONG], total: 1 } }));
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/browse');
  await page.getByRole('heading', { name: BARSTOCK_TITLE }).click();
  await expect(page.locator('.sbv-page').first()).toBeVisible();
  await expect(page.getByTestId('barstock-page-indicator')).toHaveText(/^\(page 1 of \d+\)$/);
}

const VIEWERS = [
  { name: 'PDF viewer', open: openPdf, indicator: 'page-indicator', chart: '[data-testid="pdf-chart-region"]' },
  { name: 'BarStock viewer', open: openBarstock, indicator: 'barstock-page-indicator', chart: '.sbv-page' },
] as const;

const sinkIsActive = (page: Page) =>
  page.evaluate(() => document.activeElement?.hasAttribute('data-pedal-sink') ?? false);

const sinkCount = (page: Page) => page.locator('[data-pedal-sink]').count();

/** A real tap on the middle of the chart. */
async function tapChart(page: Page, selector: string) {
  const box = (await page.locator(selector).first().boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

/** A real tap on the middle of an element. */
async function tapElement(page: Page, el: Locator) {
  const box = (await el.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

for (const viewer of VIEWERS) {
  test.describe(`${viewer.name}: touch device`, () => {
    test.use({ hasTouch: true });

    test('the sink holds focus, and the arrows turn the page and back', async ({ page }) => {
      await viewer.open(page);
      await expect.poll(() => sinkIsActive(page)).toBe(true);
      const indicator = page.getByTestId(viewer.indicator);
      await page.keyboard.press('ArrowRight');
      await expect(indicator).toHaveText(/^\(page 2 of \d+\)$/);
      await page.keyboard.press('ArrowLeft');
      await expect(indicator).toHaveText(/^\(page 1 of \d+\)$/);
    });

    test('a tap on the chart gives focus back to the sink, and the arrow still turns the page', async ({ page }) => {
      await viewer.open(page);
      await expect.poll(() => sinkIsActive(page)).toBe(true);
      await tapChart(page, viewer.chart);
      await expect.poll(() => sinkIsActive(page)).toBe(true);
      await page.keyboard.press('ArrowRight');
      await expect(page.getByTestId(viewer.indicator)).toHaveText(/^\(page 2 of \d+\)$/);
    });

    test('the ⋯ menu opened and closed by taps hands focus back to the sink, and the arrow turns the page', async ({ page }) => {
      await viewer.open(page);
      await expect.poll(() => sinkIsActive(page)).toBe(true);
      const more = page.getByRole('button', { name: 'More options', exact: true });
      await tapElement(page, more);
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      expect(await sinkIsActive(page)).toBe(false);
      await tapElement(page, more);
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await expect.poll(() => sinkIsActive(page)).toBe(true);
      await page.keyboard.press('ArrowRight');
      await expect(page.getByTestId(viewer.indicator)).toHaveText(/^\(page 2 of \d+\)$/);
    });

    test('the ⋯ menu opened by a tap and closed by a tap on the chart hands focus back to the sink, and the arrow turns the page', async ({ page }) => {
      await viewer.open(page);
      await expect.poll(() => sinkIsActive(page)).toBe(true);
      const more = page.getByRole('button', { name: 'More options', exact: true });
      await tapElement(page, more);
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      expect(await sinkIsActive(page)).toBe(false);
      await tapChart(page, viewer.chart);
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await expect.poll(() => sinkIsActive(page)).toBe(true);
      await page.keyboard.press('ArrowRight');
      await expect(page.getByTestId(viewer.indicator)).toHaveText(/^\(page 2 of \d+\)$/);
    });

    test('taking focus neither scrolls the page nor zooms the viewport', async ({ page }) => {
      await viewer.open(page);
      await expect.poll(() => sinkIsActive(page)).toBe(true);
      const view = await page.evaluate(() => ({ scrollY: window.scrollY, scrollX: window.scrollX, scale: window.visualViewport?.scale ?? 1 }));
      expect(view).toEqual({ scrollY: 0, scrollX: 0, scale: 1 });
    });
  });

  test.describe(`${viewer.name}: no touch points`, () => {
    test.use({ hasTouch: false });

    test('the sink exists and is not focused, and the arrow turns the page as before', async ({ page }) => {
      await viewer.open(page);
      expect(await sinkCount(page)).toBe(1);
      expect(await sinkIsActive(page)).toBe(false);
      await page.keyboard.press('ArrowRight');
      await expect(page.getByTestId(viewer.indicator)).toHaveText(/^\(page 2 of \d+\)$/);
      expect(await sinkIsActive(page)).toBe(false);
    });
  });
}
