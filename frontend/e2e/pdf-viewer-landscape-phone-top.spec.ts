import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Issue 199: on a phone held in landscape (844 x 390) the pair of pages is
 * held at its width fit, which is taller than the screen. The chart box used
 * to centre it and clip, so the top of the page (the title and the first
 * system) sat above the screen and nothing could bring it down. The page is
 * top-aligned now and the rest is reached by scrolling the chart box.
 *
 * Hermetic: `vite --mode e2e`, all /api traffic mocked. The fixture has four
 * Letter pages, drawn 422 x 546 at this size.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const FOUR_PAGES = path.join(here, 'fixtures/mock-4pages.pdf');

const PHONE_LANDSCAPE = { width: 844, height: 390 };
const PHONE_PORTRAIT = { width: 390, height: 844 };
const CANVAS = '[data-testid="pdf-content"] canvas';

const SONG = {
  title: 'Landscape Phone Chart', default_key: 'c', format: 'standard',
  tempo_bpm: 120, time_signature: '4/4',
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
};

async function openPdf(page: Page, size: { width: number; height: number }) {
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [SONG], total: 1 } }));
  await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/landscape-phone.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/landscape-phone.pdf', route => route.fulfill({ path: FOUR_PAGES, contentType: 'application/pdf' }));
  await page.setViewportSize(size);
  await page.goto('/browse');
  await page.getByRole('heading', { name: SONG.title }).click();
  await expect(page.locator(CANVAS).first()).toBeVisible();
  await expect(indicator(page)).toBeVisible();
}

const indicator = (page: Page) => page.getByTestId('page-indicator');

type Box = { x: number; y: number; width: number; height: number };

/** The first page canvas's box once it has stopped moving (two equal reads in a row). */
async function settledBox(page: Page): Promise<Box> {
  let previous = '';
  let box: Box | null = null;
  await expect.poll(async () => {
    const b = await page.locator(CANVAS).first().boundingBox();
    const key = b ? `${b.x}|${b.y}|${b.width}|${b.height}` : '';
    const settled = key !== '' && key === previous;
    previous = key;
    if (settled) box = b;
    return settled;
  }, { intervals: [250] }).toBe(true);
  return box!;
}

/** The page's top edge is on screen, and so is the band under it that holds the title and the first system. */
function expectTopOnScreen(box: Box, viewportHeight: number) {
  expect(box.y).toBeGreaterThanOrEqual(-0.5);
  expect(box.y + box.height / 3).toBeLessThanOrEqual(viewportHeight);
}

/** What is drawn at a point `dy` below the page's top edge, mid-page: the page itself. */
async function pageIsHitAt(page: Page, box: Box, dy: number) {
  return page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName === 'CANVAS', [box.x + box.width / 2, box.y + dy]);
}

test('at 844x390 a chart opens with the top of the page on screen', async ({ page }) => {
  await openPdf(page, PHONE_LANDSCAPE);
  const box = await settledBox(page);
  // The page is taller than the screen here: the width fit is kept, not shrunk.
  expect(box.height).toBeGreaterThan(PHONE_LANDSCAPE.height);
  expectTopOnScreen(box, PHONE_LANDSCAPE.height);
  expect(await pageIsHitAt(page, box, 24)).toBe(true);
});

test('at 844x390 the bottom of the page is reached by scrolling, and the top comes back', async ({ page }) => {
  await openPdf(page, PHONE_LANDSCAPE);
  const top = await settledBox(page);
  await page.mouse.move(PHONE_LANDSCAPE.width / 2, PHONE_LANDSCAPE.height / 2);
  await page.mouse.wheel(0, 2000);
  const bottom = await settledBox(page);
  expect(bottom.y + bottom.height).toBeLessThanOrEqual(PHONE_LANDSCAPE.height + 0.5);
  expect(bottom.y + bottom.height).toBeGreaterThan(PHONE_LANDSCAPE.height - 40);
  await page.mouse.wheel(0, -2000);
  const back = await settledBox(page);
  expect(Math.round(back.y)).toBe(Math.round(top.y));
});

test('a rotation from portrait into 844x390 leaves the top of the page on screen', async ({ page }) => {
  await openPdf(page, PHONE_PORTRAIT);
  const portrait = await settledBox(page);
  expectTopOnScreen(portrait, PHONE_PORTRAIT.height);
  await page.setViewportSize(PHONE_LANDSCAPE);
  await expect(page.locator('.react-pdf__Page')).toHaveCount(2);
  const box = await settledBox(page);
  expect(box.height).toBeGreaterThan(PHONE_LANDSCAPE.height);
  expectTopOnScreen(box, PHONE_LANDSCAPE.height);
});

test('at 844x390 a key still turns the page, and the new page shows its top even after a scroll down', async ({ page }) => {
  await openPdf(page, PHONE_LANDSCAPE);
  await expect(indicator(page)).toHaveText('(page 1 of 4)');
  await settledBox(page);
  await page.mouse.move(PHONE_LANDSCAPE.width / 2, PHONE_LANDSCAPE.height / 2);
  await page.mouse.wheel(0, 2000);
  await settledBox(page);
  await page.keyboard.press('ArrowRight');
  await expect(indicator(page)).toHaveText('(page 3 of 4)');
  expectTopOnScreen(await settledBox(page), PHONE_LANDSCAPE.height);
  await page.keyboard.press('ArrowLeft');
  await expect(indicator(page)).toHaveText('(page 1 of 4)');
  expectTopOnScreen(await settledBox(page), PHONE_LANDSCAPE.height);
});

test.describe('touch', () => {
  test.use({ hasTouch: true });

  test('at 844x390 a swipe left still turns the page', async ({ page }) => {
    await openPdf(page, PHONE_LANDSCAPE);
    await expect(indicator(page)).toHaveText('(page 1 of 4)');
    const y = PHONE_LANDSCAPE.height / 2;
    // One event per evaluate: the viewer keeps the swipe's start and end in
    // React state, so each step must render before the next reads it.
    const fire = (type: 'touchstart' | 'touchmove' | 'touchend', x: number) =>
      page.evaluate(([t, px, py]) => {
        const el = document.querySelector('[data-testid="pdf-content"]')!;
        const touch = new Touch({ identifier: 1, target: el, clientX: px as number, clientY: py as number });
        const active = t === 'touchend' ? [] : [touch];
        el.dispatchEvent(new TouchEvent(t as string, { touches: active, targetTouches: active, changedTouches: [touch], bubbles: true }));
      }, [type, x, y] as const);
    await fire('touchstart', 600);
    await fire('touchmove', 400);
    await fire('touchmove', 200);
    await fire('touchend', 200);
    await expect(indicator(page)).toHaveText('(page 3 of 4)');
    expectTopOnScreen(await settledBox(page), PHONE_LANDSCAPE.height);
  });

  test('at 844x390 a drag up the page that drifts 55 px sideways scrolls and does not turn the page', async ({ page }) => {
    await openPdf(page, PHONE_LANDSCAPE);
    await expect(indicator(page)).toHaveText('(page 1 of 4)');
    await settledBox(page);
    const fire = (type: 'touchstart' | 'touchmove' | 'touchend', x: number, y: number) =>
      page.evaluate(([t, px, py]) => {
        const el = document.querySelector('[data-testid="pdf-content"]')!;
        const touch = new Touch({ identifier: 1, target: el, clientX: px as number, clientY: py as number });
        const active = t === 'touchend' ? [] : [touch];
        el.dispatchEvent(new TouchEvent(t as string, { touches: active, targetTouches: active, changedTouches: [touch], bubbles: true }));
      }, [type, x, y] as const);
    // Dispatched touches do not scroll, so the box is moved as the finger would move it.
    const scrollTo = (top: number) => page.evaluate((t) => { document.querySelector('[data-testid="pdf-content"]')!.scrollTop = t; }, top);
    const scrollTop = () => page.evaluate(() => document.querySelector('[data-testid="pdf-content"]')!.scrollTop);

    // Up 250 px, 55 px to the left: a scroll down the page.
    await fire('touchstart', 600, 320);
    await fire('touchmove', 570, 180);
    await scrollTo(120);
    await fire('touchmove', 545, 70);
    await fire('touchend', 545, 70);
    await page.waitForTimeout(300);
    await expect(indicator(page)).toHaveText('(page 1 of 4)');
    expect(await scrollTop()).toBe(120);

    // Mostly sideways with some drift: still a page turn, and the new page starts at its top.
    await fire('touchstart', 600, 200);
    await fire('touchmove', 400, 180);
    await fire('touchmove', 300, 150);
    await fire('touchend', 300, 150);
    await expect(indicator(page)).toHaveText('(page 3 of 4)');
    expect(await scrollTop()).toBe(0);
  });

  test('at 844x390 a swipe down closes the viewer from the top of the page, not from lower down', async ({ page }) => {
    await openPdf(page, PHONE_LANDSCAPE);
    await settledBox(page);
    const x = PHONE_LANDSCAPE.width / 2;
    const fire = (type: 'touchstart' | 'touchmove' | 'touchend', y: number) =>
      page.evaluate(([t, px, py]) => {
        const el = document.querySelector('[data-testid="pdf-content"]')!;
        const touch = new Touch({ identifier: 1, target: el, clientX: px as number, clientY: py as number });
        const active = t === 'touchend' ? [] : [touch];
        el.dispatchEvent(new TouchEvent(t as string, { touches: active, targetTouches: active, changedTouches: [touch], bubbles: true }));
      }, [type, x, y] as const);
    const swipeDown = async () => {
      await fire('touchstart', 80);
      await fire('touchmove', 200);
      await fire('touchmove', 320);
      await fire('touchend', 320);
    };

    // Scrolled down the page, a drag down is the way back up: the viewer stays.
    await page.evaluate(() => { document.querySelector('[data-testid="pdf-content"]')!.scrollTop = 100; });
    await swipeDown();
    await expect(indicator(page)).toBeVisible();
    await expect(page.locator(CANVAS).first()).toBeVisible();

    // From the top of the page it closes, as at every other size.
    await page.evaluate(() => { document.querySelector('[data-testid="pdf-content"]')!.scrollTop = 0; });
    await swipeDown();
    await expect(page.locator(CANVAS)).toHaveCount(0);
  });
});
