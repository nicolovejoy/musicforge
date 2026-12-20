import { test, expect, type Page } from '@playwright/test';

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
const FEEDBACK = 'Report issues or suggest improvements';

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

/** The feedback button's box, what is topmost at its centre and at four points 10 px in from its corners (it
 *  is a circle, so the box's own corners are outside it), every ancestor that clips and does not contain it,
 *  and every control whose visible part (its box cut to its scrolling ancestors' boxes) meets the button's. */
const feedbackGeometry = (page: Page) => page.evaluate((label) => {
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
  return {
    box: { left: b.left, top: b.top, right: b.right, bottom: b.bottom },
    window: { width: window.innerWidth, height: window.innerHeight },
    fixed,
    clippedBy,
    topmost: points.map(([x, y]) => button.contains(document.elementFromPoint(x, y))),
    covered,
  };
}, FEEDBACK);

async function expectFeedbackButtonClear(page: Page) {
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
}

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
