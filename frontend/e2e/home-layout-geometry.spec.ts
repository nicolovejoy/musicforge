import { test, expect, type Page } from '@playwright/test';
import { FEEDBACK, expectFeedbackButtonClear } from './fixtures/feedbackButton';

/**
 * Three things on Home, measured (boxes, scrollWidth against clientWidth), never compared as pictures.
 *
 * 1. The what's-new line under the bands. Under 1024 px it wraps, two lines at most; at 1024 px and up it
 *    is one line cut with an ellipsis, because an unbroken line gave the wide launcher pane a sideways
 *    scrollbar. Home never scrolls sideways at either width.
 * 2. The feedback button on wide Home. It is fixed at the bottom right, whole inside the window, clipped by
 *    no scrolling pane, and over no control: the catalog pane ends above it, so no row passes under it.
 *
 * Hermetic: `vite --mode e2e`, every /api call mocked.
 */

const song = (title: string, composer = 'Composer') => ({
  title, default_key: 'c', format: 'standard', available_params: [],
  available_options: { toggles: [], choices: {} }, has_lyrics: false, composer, public: true,
});
// Six rows a letter, so the list overflows the pane and the A–Z strip is full at every size below.
const MANY = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].flatMap((letter) => [1, 2, 3, 4, 5, 6].map((n) => song(`${letter}xyz ${n}`)));
const THREE = [song('Autumn Leaves'), song('Blue Bossa'), song('Corcovado')];
const WHATS_NEW = '3 charts added or updated — Autumn Leaves, Blue Bossa, Corcovado';

/** `known`: the titles this device has already seen (useWhatsNew's stored map), so every other song in the
 *  catalog reads as added. `recents`: titles to seed the play history with, newest first. */
async function installHome(page: Page, songs: object[], opts: { known?: string[]; recents?: string[] } = {}) {
  await page.addInitScript(({ known, recents }) => {
    localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
    if (known) localStorage.setItem('musicforge_known_catalog', JSON.stringify(Object.fromEntries(known.map((t) => [t, '']))));
    if (recents) {
      const now = Date.now();
      localStorage.setItem('musicforge_history_v2_e2e-test-user', JSON.stringify(recents.map((title, i) => ({
        id: `r${i}`, songTitle: title, concertKey: 'c', instrumentId: 'trumpet', octaveOffset: 0,
        timestamp: now - (i + 1) * 60_000, chartRendition: { title, concertKey: 'c', octaveOffset: 0 },
      }))));
    }
  }, opts);
  // See home-wide.spec.ts: the auth iframe at e2e.local never resolves and would hold `load`.
  await page.route('https://e2e.local/**', (route) => route.abort());
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs, total: songs.length } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs, total: songs.length, limit: 50, offset: 0 } }));
}

/** Home with the what's-new line showing. The "Updated Charts" modal may open by itself over Home; it is left
 *  open, because closing it marks the charts seen and the line goes. The line is laid out the same under it. */
async function openHomeWithWhatsNew(page: Page) {
  await installHome(page, THREE, { known: ['Some Other Song'] });
  await page.goto('/');
  await expect(page.getByText(WHATS_NEW, { exact: true })).toBeVisible();
}

/** Every box on Home that could scroll sideways, as "name scrollWidth>clientWidth" for those that do. */
const sidewaysScrollers = (page: Page) => page.evaluate(() => {
  const over: string[] = [];
  const check = (name: string, el: Element) => {
    if (el.scrollWidth > el.clientWidth) over.push(`${name} ${el.scrollWidth}>${el.clientWidth}`);
  };
  check('html', document.documentElement);
  check('body', document.body);
  for (const el of document.querySelectorAll('#root, #root *')) {
    const overflowX = getComputedStyle(el).overflowX;
    if (overflowX === 'auto' || overflowX === 'scroll') check(el.getAttribute('data-testid') ?? el.id ?? el.tagName, el);
  }
  return over;
});

const lineMetrics = (page: Page) => page.getByText(WHATS_NEW, { exact: true }).evaluate((el) => {
  const style = getComputedStyle(el);
  const lineHeight = parseFloat(style.lineHeight);
  return {
    lines: Math.round(el.getBoundingClientRect().height / lineHeight),
    whiteSpace: style.whiteSpace,
    // Text the box does not show, sideways or downwards.
    cutSideways: el.scrollWidth - el.clientWidth,
    cutDownwards: el.scrollHeight - el.clientHeight,
  };
});

test.describe("the what's-new line", () => {
  test('at 390 it wraps onto two lines with nothing cut, and Home does not scroll sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openHomeWithWhatsNew(page);
    const m = await lineMetrics(page);
    expect(m.whiteSpace).toBe('normal');
    expect(m.cutSideways).toBeLessThanOrEqual(0);
    expect(m.cutDownwards).toBeLessThanOrEqual(1);
    expect(m.lines).toBe(2);
    expect(await sidewaysScrollers(page)).toEqual([]);
  });

  test('at 390 a line too long for two lines stops at two', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const long = [1, 2, 3].map((n) => song(`A Very Long Title Number ${n} That Goes On And On And On`));
    await installHome(page, long, { known: ['Some Other Song'] });
    await page.goto('/');
    const line = page.getByText(/^3 charts added or updated/);
    await expect(line).toBeVisible();
    const lines = await line.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    expect(lines).toBe(2);
    expect(await sidewaysScrollers(page)).toEqual([]);
  });

  test('at 1280 it stays one line cut with an ellipsis, and Home does not scroll sideways', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const long = [1, 2, 3].map((n) => song(`A Very Long Title Number ${n} That Goes On And On And On And On And On`));
    await installHome(page, long, { known: ['Some Other Song'] });
    await page.goto('/');
    const line = page.getByText(/^3 charts added or updated/);
    await expect(line).toBeVisible();
    const m = await line.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        lines: Math.round(el.getBoundingClientRect().height / parseFloat(style.lineHeight)),
        whiteSpace: style.whiteSpace, textOverflow: style.textOverflow, overflowX: style.overflowX,
        cutSideways: el.scrollWidth - el.clientWidth,
      };
    });
    expect(m).toMatchObject({ lines: 1, whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflowX: 'hidden' });
    expect(m.cutSideways).toBeGreaterThan(0);
    expect(await sidewaysScrollers(page)).toEqual([]);
  });
});

for (const width of [1024, 1280, 1440]) {
  for (const height of [768, 900]) {
    test(`the feedback button at ${width}×${height} is whole, inside the window, and over no control`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      // A full launcher (eight recents) and a full catalog pane (156 rows, the whole A–Z strip).
      await installHome(page, MANY, { recents: MANY.slice(0, 9).map((s) => s.title) });
      await page.goto('/');
      await expect(page.getByLabel('Search the catalog')).toBeFocused();
      await expect(page.getByRole('region', { name: 'Catalog' }).locator('[data-song-index]').nth(5)).toBeVisible();
      await expect(page.getByRole('button', { name: FEEDBACK })).toBeVisible();
      await expectFeedbackButtonClear(page);

      // The A–Z strip keeps inside the list's box, which ends above the button: every letter is in the window.
      const listBox = (await page.getByTestId('catalog-pane-scroll').boundingBox())!;
      const rail = (await page.getByTestId('alphabet-rail').boundingBox())!;
      await expect(page.getByTestId('alphabet-rail').getByRole('button')).toHaveCount(26);
      expect(rail.y).toBeGreaterThanOrEqual(listBox.y - 0.5);
      expect(rail.y + rail.height).toBeLessThanOrEqual(listBox.y + listBox.height + 0.5);
      expect(listBox.y + listBox.height).toBeLessThanOrEqual((await page.getByRole('button', { name: FEEDBACK }).boundingBox())!.y);

      // Scrolled to the end, each pane: still nothing under it.
      for (const testId of ['catalog-pane-scroll', 'home-launcher-pane']) {
        await page.getByTestId(testId).evaluate((el) => { el.scrollTop = el.scrollHeight; });
      }
      await expectFeedbackButtonClear(page);
      expect(await sidewaysScrollers(page)).toEqual([]);

      // And it takes the tap.
      await page.getByRole('button', { name: FEEDBACK }).click();
      await expect(page.getByRole('form', { name: 'Send feedback' })).toBeVisible();
    });
  }
}

// Narrow Home with the Browse section unfolded and scrolled, so its controls and the A–Z strip are pinned
// under the nav: the strip's last letter is not under the feedback button.
test('at 390×667 with the catalog block pinned, no letter of the A–Z strip is under the feedback button', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 667 });
  await installHome(page, MANY);
  await page.addInitScript(() => localStorage.setItem('musicforge-home-catalog-open', 'open'));
  await page.goto('/');
  const rail = page.getByTestId('alphabet-rail');
  await expect(rail).toBeVisible();
  await page.evaluate(() => { document.getElementById('root')!.scrollTop = 1500; });
  // Pinned: the block's top edge is the nav's bottom edge.
  const nav = (await page.locator('header').boundingBox())!;
  await expect.poll(async () => Math.abs((await page.getByTestId('catalog-pinned-controls').boundingBox())!.y - (nav.y + nav.height)))
    .toBeLessThanOrEqual(1);
  await expect(rail.getByRole('button')).toHaveCount(26);
  const button = (await page.getByRole('button', { name: FEEDBACK }).boundingBox())!;
  const letters = await rail.getByRole('button').evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect();
    return { letter: el.textContent ?? '', left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }));
  const under = letters.filter((l) => l.left < button.x + button.width && l.right > button.x && l.top < button.y + button.height && l.bottom > button.y);
  test.info().annotations.push({ type: 'measured', description: JSON.stringify({ button, z: letters[25] }) });
  expect(under.map((l) => l.letter), 'letters under the button').toEqual([]);
  expect(letters[25].bottom, 'Z is inside the window').toBeLessThanOrEqual(667);
});
