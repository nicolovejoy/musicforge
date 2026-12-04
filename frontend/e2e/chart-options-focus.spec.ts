import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * #760 — keyboard focus in Chart Options, both viewers. As the centred modal
 * (no split: under 1000px wide), opening it from the key chip moves focus
 * inside, Tab cannot leave it, and Escape closes it with focus back on the
 * chip. Docked beside the chart (landscape, at least 1000px wide, #660) there
 * is no trap, but focus still moves into the panel on open, so Tab from the
 * chip lands there first. The ⋯ menu: ArrowDown enters it, and Escape closes
 * it with focus back on ⋯.
 *
 * Hermetic: runs under `vite --mode e2e`, all /api traffic mocked.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const FOUR_PAGES = path.join(here, 'fixtures/mock-4pages.pdf');

// Under SPLIT_MIN_VIEWPORT_WIDTH (1000), so Chart Options is the modal. A
// 1280×800 window would dock it: the split applies to any landscape viewport
// at least 1000px wide.
const DESKTOP_MODAL = { width: 960, height: 800 };
const IPAD_LANDSCAPE = { width: 1180, height: 820 };

const TITLE = 'All of Me';

const PDF_SONG = {
  title: TITLE, default_key: 'c', format: 'standard', composer: 'Gerald Marks',
  tempo_bpm: 120, time_signature: '4/4',
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
};

const BARSTOCK_SONG = {
  title: TITLE, default_key: 'c', format: 'barstock', tempo_bpm: 120, time_signature: '4/4',
  chart_content: `Title: ${TITLE}\nKey: C\nTempo: 120\nTime: 4/4\n\n[A]\n${Array.from(
    { length: 16 },
    (_, i) => `| C | E7 | A7 | Dm |\nLine ${i + 1} of the chord chart`,
  ).join('\n')}\n`,
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: true, composer: 'Gerald Marks',
};

async function openPdf(page: Page, size: { width: number; height: number }) {
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [PDF_SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [PDF_SONG], total: 1 } }));
  await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/focus.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/focus.pdf', route => route.fulfill({ path: FOUR_PAGES, contentType: 'application/pdf' }));
  await page.setViewportSize(size);
  await page.goto('/browse');
  await page.getByRole('heading', { name: TITLE }).click();
  await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
}

async function openBarstock(page: Page, size: { width: number; height: number }) {
  // The paged viewer scales from the device's short side; pin the viewport's.
  await page.addInitScript(([w, h]) => {
    Object.defineProperty(Screen.prototype, 'width', { get: () => w, configurable: true });
    Object.defineProperty(Screen.prototype, 'height', { get: () => h, configurable: true });
  }, [size.width, size.height]);
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [BARSTOCK_SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [BARSTOCK_SONG], total: 1 } }));
  await page.setViewportSize(size);
  await page.goto('/browse');
  await page.getByRole('heading', { name: TITLE }).click();
  await expect(page.locator('.sbv-page').first()).toBeVisible();
}

const chip = (page: Page) => page.getByRole('button', { name: 'Chart Options', exact: true });
const frame = (page: Page) => page.locator('[data-chart-options-frame]');
const focusInsideFrame = (page: Page) =>
  page.evaluate(() => !!document.querySelector('[data-chart-options-frame]')?.contains(document.activeElement));

async function expectTrappedThenEscapeToChip(page: Page) {
  await chip(page).click();
  await expect(frame(page)).toBeVisible();
  await expect(frame(page)).not.toHaveAttribute('data-docked', 'true');
  await expect(page.getByRole('dialog', { name: TITLE })).toHaveAttribute('aria-modal', 'true');
  expect(await focusInsideFrame(page)).toBe(true);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    expect(await focusInsideFrame(page)).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(frame(page)).toHaveCount(0);
  await expect(chip(page)).toBeFocused();
}

async function expectDockedTabThenEscapeToChip(page: Page) {
  await chip(page).click();
  await expect(frame(page)).toHaveAttribute('data-docked', 'true');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await focusInsideFrame(page)).toBe(true);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    expect(await focusInsideFrame(page)).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(frame(page)).toHaveCount(0);
  await expect(chip(page)).toBeFocused();
}

test.describe('Chart Options focus (#760)', () => {
  test('PDF viewer, modal: Tab stays inside, Escape returns focus to the key chip', async ({ page }) => {
    await openPdf(page, DESKTOP_MODAL);
    await expectTrappedThenEscapeToChip(page);
  });

  test('BarStock paged viewer, modal: Tab stays inside, Escape returns focus to the key chip', async ({ page }) => {
    await openBarstock(page, DESKTOP_MODAL);
    await expectTrappedThenEscapeToChip(page);
  });

  // Most desktop windows are landscape and at least 1000px wide, so this is
  // the layout the issue's Pass meets there: focus starts in the panel, three
  // Tabs stay in it (no trap, it simply has more than three controls), and
  // Escape (the viewer's router, docked) hands focus back to the chip.
  // A short phone screen: the panel is taller than the window, so it scrolls.
  // The header stays put, and the X is in reach from the bottom of the panel.
  test('BarStock viewer on a short phone: the X stays in reach after scrolling to the last control', async ({ page }) => {
    const size = { width: 390, height: 520 };
    await openBarstock(page, size);
    await chip(page).click();
    const panel = page.getByRole('dialog', { name: TITLE });
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(size.height);
    const scrolled = await panel.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });
    expect(scrolled).toBeGreaterThan(0);
    const close = panel.getByRole('button', { name: 'Close' });
    const closeBox = await close.boundingBox();
    expect(closeBox!.y).toBeGreaterThanOrEqual(box!.y);
    expect(closeBox!.y + closeBox!.height).toBeLessThanOrEqual(size.height);
    await close.click();
    await expect(frame(page)).toHaveCount(0);
  });

  test('PDF viewer, docked at 1180×820: focus moves into the panel, Tab walks it, Escape returns to the chip', async ({ page }) => {
    await openPdf(page, IPAD_LANDSCAPE);
    await expectDockedTabThenEscapeToChip(page);
  });

  test('BarStock paged viewer, docked at 1180×820: focus moves into the panel, Tab walks it, Escape returns to the chip', async ({ page }) => {
    await openBarstock(page, IPAD_LANDSCAPE);
    await expectDockedTabThenEscapeToChip(page);
  });

  test('PDF viewer ⋯ menu: ArrowDown enters it, Escape closes it with focus back on ⋯', async ({ page }) => {
    await openPdf(page, DESKTOP_MODAL);
    const more = page.getByRole('button', { name: 'More options', exact: true });
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('ArrowDown');
    expect(await page.evaluate(() => {
      const wrapper = document.querySelector('[data-overflow-menu]');
      const trigger = wrapper?.querySelector('button[aria-label="More options"]');
      return !!wrapper?.contains(document.activeElement) && document.activeElement !== trigger;
    })).toBe(true);
    await page.keyboard.press('Escape');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await expect(more).toBeFocused();
  });
});
