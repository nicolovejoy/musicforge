import { test, expect, type Page } from '@playwright/test';
import { NAV_HIDE_MS } from '../src/components/pdfViewerLogic';
import {
  ALL_OF_ME_CHANGES, WAYFARING_STRANGER, routeCatalog, type CatalogSong,
} from './fixtures/barstockSongs';

/**
 * #728: the paged BarStock viewer at phone size. A viewport whose short side
 * is under 600px (a phone, iPad Split View or Slide Over) used to get the
 * scroll viewer; it now gets the paged viewer's phone layout: one column in
 * portrait, a fixed type scale, the page indicator and the metronome's
 * floating control in a dock under the page, never over a row; the toolbar
 * floats and auto-hides as on iPad (ruled 2026-10-16 from the PR #734 board).
 */

type Size = { width: number; height: number };
const PORTRAIT: Size = { width: 390, height: 844 };
const LANDSCAPE: Size = { width: 844, height: 390 };
const SPLIT_VIEW: Size = { width: 507, height: 1024 };
const SLIDE_OVER: Size = { width: 320, height: 1024 };
const VIEWPORTS = [
  { name: 'phone portrait', size: PORTRAIT },
  { name: 'phone landscape', size: LANDSCAPE },
  { name: 'iPad Split View', size: SPLIT_VIEW },
  { name: 'iPad Slide Over', size: SLIDE_OVER },
] as const;

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function openSong(page: Page, size: Size, opts: { profile?: object; song?: CatalogSong } = {}) {
  if (opts.profile) await page.addInitScript(p => localStorage.setItem('e2e-profile-overrides', JSON.stringify(p)), opts.profile);
  const song = opts.song ?? WAYFARING_STRANGER;
  await routeCatalog(page, [song]);
  await page.setViewportSize(size);
  await page.goto('/browse');
  const card = page.getByRole('heading', { name: song.title });
  await expect(card).toBeVisible();
  await card.click();
}

const rows = (page: Page) => page.locator('.sbv-page .sb-line[data-measure-start]');
const dock = (page: Page) => page.getByTestId('barstock-phone-dock');
const toolbar = (page: Page) => page.getByTestId('barstock-toolbar');

/** Every toolbar control lies inside the viewport. */
async function offscreenControls(page: Page): Promise<string[]> {
  return toolbar(page).evaluate(bar => {
    const out: string[] = [];
    for (const el of bar.querySelectorAll('button')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.left < 0 || r.right > window.innerWidth || r.top < 0 || r.bottom > window.innerHeight) {
        out.push(`${el.getAttribute('aria-label') ?? el.textContent} [${Math.round(r.left)}, ${Math.round(r.right)}]`);
      }
    }
    return out;
  });
}

for (const { name, size } of VIEWPORTS) {
  test(`${name} (${size.width}×${size.height}): pages, not the scroll viewer; the page fills the body; the toolbar fits`, async ({ page }) => {
    await openSong(page, size);
    const sheet = page.locator('.sbv-page.sbv-phone');
    await expect(sheet).toBeVisible();
    expect(await page.getByTestId('barstock-paged-body').getAttribute('data-phone-layout')).toBe('true');

    // The page fills the body it is given, edge to edge.
    const body = (await page.getByTestId('barstock-paged-body').boundingBox())!;
    const wrap = (await page.locator('.sbv-page-wrap').boundingBox())!;
    expect(Math.round(wrap.width)).toBe(Math.round(body.width));
    expect(Math.round(wrap.height)).toBe(Math.round(body.height));

    // One column below iPad width, two across a landscape phone.
    const colCount = await page.locator('.sbv-page .sb-columns').evaluate(el => getComputedStyle(el).columnCount);
    expect(colCount).toBe(size.width > size.height ? '2' : '1');

    // Every row on the page lies inside the viewport, and the title does not
    // run off the sheet (the phone header stacks and wraps).
    const count = await rows(page).count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      const r = (await rows(page).nth(i).boundingBox())!;
      expect(r.x, `row ${i} left`).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width, `row ${i} right`).toBeLessThanOrEqual(size.width + 1);
    }
    const title = (await page.locator('.sbv-page .sb-head h1').boundingBox())!;
    expect(title.x + title.width).toBeLessThanOrEqual(size.width + 1);

    // The page indicator is in the dock under the page, and the chart spills
    // to more than one page at every one of these sizes.
    const indicator = dock(page).getByTestId('barstock-page-indicator');
    await expect(indicator).toBeVisible();
    await expect(indicator).toHaveText(/page 1 of \d+/);
    const dockBox = (await dock(page).boundingBox())!;
    expect(dockBox.y).toBeGreaterThanOrEqual(wrap.y + wrap.height - 1);

    // The toolbar is up on open and every control is on screen.
    await expect(toolbar(page)).toHaveClass(/opacity-100/);
    expect(await offscreenControls(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
  });
}

test.describe('touch', () => {
  test.use({ hasTouch: true });

  test('portrait: a swipe turns the page and the dock indicator follows', async ({ page }) => {
  await openSong(page, PORTRAIT);
  const indicator = dock(page).getByTestId('barstock-page-indicator');
  await expect(indicator).toHaveText(/page 1 of \d+/);
  const body = (await page.getByTestId('barstock-paged-body').boundingBox())!;
  const y = body.y + body.height / 2;
  await page.touchscreen.tap(300, y); // a tap is not a swipe: still page 1
  await expect(indicator).toHaveText(/page 1 of/);
  await page.evaluate(([x0, x1, yy]) => {
    const el = document.querySelector('[data-testid="barstock-paged-body"]')!;
    const touch = (x: number) => new Touch({ identifier: 1, target: el, clientX: x, clientY: yy });
    el.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(x0)], changedTouches: [touch(x0)], bubbles: true }));
    el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [touch(x1)], bubbles: true }));
  }, [340, 60, y]);
  await expect(indicator).toHaveText(/page 2 of/);
  });
});

test('portrait: Chart Options opens from the key chip and fits the viewport', async ({ page }) => {
  await openSong(page, PORTRAIT);
  // The toolbar auto-hides and ignores real clicks when faded; dispatch the click.
  await page.getByRole('button', { name: 'Chart Options', exact: true }).dispatchEvent('click');
  const frame = page.locator('[data-chart-options-frame]');
  await expect(frame).toBeVisible();
  const dialog = frame.locator('> div');
  await expect(dialog).toBeVisible();
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(PORTRAIT.width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(PORTRAIT.height + 1);
  // "Your view" (text size, barlines) is reachable on a phone.
  await expect(dialog.getByText('Your view')).toBeVisible();
});

test('portrait: with a metronome session live, the floating control sits in the dock and covers no row', async ({ page }) => {
  await openSong(page, PORTRAIT, { profile: { metronomeAutoStart: true } });
  // The page is laid out (its tempo synced into the metronome with it) before Space.
  await expect(page.locator('.sbv-page').first()).toBeVisible();
  const before = (await page.locator('.sbv-page-wrap').boundingBox())!;
  // Space starts the metronome (auto-start, tempo known): a session with no panel.
  await page.keyboard.press(' ');
  await expect(dock(page).getByText('84')).toBeVisible();
  // The page re-laid into the shorter body: the dock grew, the page shrank.
  await expect.poll(async () => Math.round((await page.locator('.sbv-page-wrap').boundingBox())!.height)).toBeLessThan(Math.round(before.height));
  const dockBox = (await dock(page).boundingBox())!;
  const count = await rows(page).count();
  for (let i = 0; i < count; i++) {
    const r = (await rows(page).nth(i).boundingBox())!;
    expect(overlaps(r, dockBox), `row ${i} under the dock`).toBe(false);
  }
  // Nothing floats fixed over the page's bottom-right corner.
  await expect(page.getByTestId('metronome-floating-control-anchor')).toHaveCount(0);
});

// #740, the plan's done-test: the plain path, no metronome. A one-page
// portrait chart rotates to landscape on page 1, and back to its one page.
test('a one-page portrait chart rotates to landscape page 1 of 2 and back with the first row on top', async ({ page }) => {
  await openSong(page, PORTRAIT, { song: ALL_OF_ME_CHANGES });
  const indicator = dock(page).getByTestId('barstock-page-indicator');
  await expect(indicator).toHaveText('(1 page)');
  await expect(rows(page).first()).toHaveAttribute('data-measure-start', '0');

  await page.setViewportSize(LANDSCAPE);
  await expect(indicator).toHaveText('(page 1 of 2)');
  await expect(rows(page).first()).toHaveAttribute('data-measure-start', '0');

  await page.setViewportSize(PORTRAIT);
  await expect(indicator).toHaveText('(1 page)');
  await expect(rows(page).first()).toHaveAttribute('data-measure-start', '0');
  await expect(rows(page).first()).toBeInViewport();
});

// #740: after the metronome played and stopped, the anchor stayed on the
// dot's last measure, so a rotation landed on the page holding it: a
// one-page portrait chart opened at "page 2 of 2" in landscape.
test('a rotation keeps the row that was at the top, also after the metronome played and stopped', async ({ page }) => {
  await openSong(page, PORTRAIT, { song: ALL_OF_ME_CHANGES });
  const indicator = dock(page).getByTestId('barstock-page-indicator');
  await expect(indicator).toHaveText('(1 page)');
  const playing = page.locator('.sbv-page .sb-dot-playing');
  const dotRow = () => playing.evaluate(d => Number(d.parentElement!.getAttribute('data-measure-start')));

  // Play, jump the dot to the last row (a tap while playing lands on the next downbeat), stop.
  await page.keyboard.press(' ');
  await expect(playing).toHaveCount(1, { timeout: 5000 });
  const last = rows(page).last();
  const lastStart = Number(await last.getAttribute('data-measure-start'));
  expect(lastStart).toBeGreaterThan(0);
  await last.click();
  await expect.poll(dotRow, { timeout: 8000 }).toBe(lastStart);
  await page.keyboard.press(' ');
  await expect(playing).toHaveCount(0, { timeout: 5000 });

  // Portrait to landscape: the top row was the first, so page 1, not the dot's page.
  await page.setViewportSize(LANDSCAPE);
  await expect(indicator).toHaveText('(page 1 of 2)');
  await expect(rows(page).first()).toHaveAttribute('data-measure-start', '0');

  // The reverse keeps the top row too: from landscape page 2, its top row is
  // on the portrait page, and back in landscape the reader is on page 2 again.
  await page.keyboard.press('ArrowRight');
  await expect(indicator).toHaveText('(page 2 of 2)');
  const top = await rows(page).first().getAttribute('data-measure-start');
  await page.setViewportSize(PORTRAIT);
  await expect(indicator).toHaveText('(1 page)');
  await expect(page.locator(`.sbv-page .sb-line[data-measure-start="${top}"]`)).toBeInViewport();
  await page.setViewportSize(LANDSCAPE);
  await expect(indicator).toHaveText('(page 2 of 2)');
  await expect(rows(page).first()).toHaveAttribute('data-measure-start', top!);
});

test.describe('touch', () => {
  test.use({ hasTouch: true });

  // A touch tap, as on a phone: a mouse click sends a mousemove first, which
  // reveals the toolbar before the click lands and would then hide it again.
  test('the toolbar fades on the timer and a chart tap brings it back', async ({ page }) => {
    await openSong(page, PORTRAIT);
    await expect(page.locator('.sbv-page').first()).toBeVisible();
    await expect(toolbar(page)).toHaveClass(/opacity-0/, { timeout: NAV_HIDE_MS + 1500 });
    const body = (await page.getByTestId('barstock-paged-body').boundingBox())!;
    await page.touchscreen.tap(body.x + body.width / 2, body.y + body.height / 2);
    await expect(toolbar(page)).toHaveClass(/opacity-100/);
    await expect(toolbar(page)).not.toHaveClass(/pointer-events-none/);
  });
});
