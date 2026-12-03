import { test, expect, type Locator, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toSongSlug } from '../src/utils/songSlug';
import { closeChartBackHome } from './fixtures/closeChartBackHome';

/**
 * #1019 Phase 3: under 1024 px Home is the launcher with a Browse section under it. The section is
 * folded on a fresh device (the bar alone, no rows; Spin sits beside the box) and stays unfolded once someone
 * unfolds it on that device (`musicforge-home-catalog-open`). Home's one search box drives the list:
 * typing hides the launcher's sections and shows the list straight under the box (no controls ahead of
 * the first row), Enter opens the first song it shows, closing that chart lands on Home with the box
 * empty and the launcher back, and the stored fold does not change. Unfolded, the controls pin under the fixed nav, and the
 * A–Z jump lands the letter's first row just below them; `#root` is the page scroller (index.css), so
 * every scroll reading is `#root.scrollTop`. Wide Home is home-wide.spec.ts.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

const song = (title: string, composer: string, isPublic: boolean) => ({
  title, default_key: 'c', format: 'standard', available_params: [],
  available_options: { toggles: [], choices: {} }, has_lyrics: false, composer, public: isPublic,
});
const LUSH_LIFE = song('Lush Life', 'Billy Strayhorn', false);
const AGUA = song('Água de Beber', 'Antônio Carlos Jobim', true);
// Six rows a letter: one column at 390, two at 820, so a jump that lands one letter early leaves the asked
// letter at least one row below the top, well past the tolerance in expectLetterAtTop.
const MANY = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].flatMap((letter, i) =>
  [1, 2, 3, 4, 5, 6].map((n) => song(`${letter}xyz ${n}`, `Composer ${letter}`, i % 2 === 0)));

const OPEN_KEY = 'musicforge-home-catalog-open';
const RECENT = { id: 'h1', songTitle: 'Lush Life', concertKey: 'c', instrumentId: 'trumpet', octaveOffset: 0,
  timestamp: Date.now() - 3_600_000, chartRendition: { title: 'Lush Life', concertKey: 'c', octaveOffset: 0 } };

// The API hands the catalog back in title order (the app's Title sort returns it as is), so the mock does too.
async function installMocks(page: Page, songs: object[] = [AGUA, LUSH_LIFE]) {
  // A recent, so the launcher's sections show (readability-sweep.spec.ts seeds the same key); the in-memory
  // Drive store, so "Upload a PDF" shows in the menu bar (drive-upload.spec.ts).
  await page.addInitScript((recent) => {
    localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
    localStorage.setItem('musicforge_history_v2_e2e-test-user', JSON.stringify([recent]));
  }, RECENT);
  // On Safari/WebKit @firebase/auth initialises proactively and inserts a hidden iframe at
  // https://<authDomain>/__/auth/iframe. In e2e the authDomain is e2e.local, which never resolves,
  // and an iframe inserted before `load` holds `load` for 30 s. Wide Home's heavier first render
  // flips that race. Fail the request fast.
  await page.route('https://e2e.local/**', (route) => route.abort());
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs, total: songs.length } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs, total: songs.length, limit: 50, offset: 0 } }));
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } }));
  await page.route('**/e2e-mock.pdf', (route) => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }));
}

// Nine recents R1 to R9 (newest first) from a nine-song catalog, in place of installMocks's one.
const NINE = Array.from({ length: 9 }, (_, i) => song(`R${i + 1}`, `Composer R${i + 1}`, true));
async function installRecents(page: Page) {
  await installMocks(page, NINE);
  const now = Date.now();
  const history = NINE.map((s, i) => ({ id: `r${i + 1}`, songTitle: s.title, concertKey: 'c', instrumentId: 'trumpet',
    octaveOffset: 0, timestamp: now - (i + 1) * 60_000, chartRendition: { title: s.title, concertKey: 'c', octaveOffset: 0 } }));
  await page.addInitScript((h) => localStorage.setItem('musicforge_history_v2_e2e-test-user', JSON.stringify(h)), history);
}

const section = (page: Page) => page.getByRole('region', { name: 'Catalog' });
const spin = (page: Page) => page.getByRole('button', { name: 'Spin', exact: true });
/** Spin sits beside the box, measured against the box's own wrapper (the search row's child that holds the
 *  input), not the row that holds both: its vertical middle inside the box's top and bottom, its left edge at
 *  or right of the box's right edge, and its height the box's height. */
async function expectSpinBesideBox(page: Page) {
  const box = (await page.getByLabel('Search the catalog')
    .locator('xpath=ancestor::*[parent::*[@data-testid="home-search-row"]]').boundingBox())!;
  const s = (await spin(page).boundingBox())!;
  expect(s.y + s.height / 2).toBeGreaterThanOrEqual(box.y);
  expect(s.y + s.height / 2).toBeLessThanOrEqual(box.y + box.height);
  expect(s.x).toBeGreaterThanOrEqual(box.x + box.width - 2);
  expect(Math.abs(s.height - box.height)).toBeLessThanOrEqual(2);
}
const recentsHeading = (page: Page) => page.getByRole('heading', { name: 'Pick up where you left off' });
const stored = (page: Page) => page.evaluate((key) => localStorage.getItem(key), OPEN_KEY);
const bar = (page: Page, count: number) => section(page).getByRole('button', { name: `Browse all ${count} songs A–Z` });

/** After an A–Z jump: the letter's first row sits at the top of the scroll area (within one row's height of
 *  `topEdge`, here the pinned controls' bottom), and no row of an earlier letter is left showing beneath it.
 *  `rows` is every `[data-song-index]` row; titles are "<Letter>xyz <n>". */
async function expectLetterAtTop(rows: Locator, letter: string, topEdge: number) {
  const all = await rows.evaluateAll((els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect();
      return { title: el.querySelector('h3')?.textContent ?? '', top: box.top, bottom: box.bottom, height: box.height };
    }));
  const first = all.find((r) => r.title.startsWith(`${letter}xyz`));
  expect(first, `a row for ${letter}`).toBeTruthy();
  const tolerance = first!.height;
  expect(first!.top).toBeGreaterThanOrEqual(topEdge - tolerance);
  expect(first!.top).toBeLessThanOrEqual(topEdge + tolerance);
  for (const r of all.filter((row) => row.title[0] < letter)) {
    expect(r.bottom, `${r.title} still showing under ${letter}`).toBeLessThanOrEqual(topEdge + tolerance);
  }
}

for (const width of [390, 820]) {
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('a fresh device lands with the Browse section folded to its bar: Spin beside the box, no rows', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      await expect(page.getByLabel('Search the catalog')).toBeFocused();
      await expect(recentsHeading(page)).toBeVisible();
      await expect(bar(page, 2)).toHaveAttribute('aria-expanded', 'false');
      await expectSpinBesideBox(page);
      await expect(spin(page)).toHaveCount(1);
      await expect(section(page).getByRole('button', { name: 'Spin' })).toHaveCount(0);
      // The word shows from 640 px up; a phone gets the dice alone.
      if (width < 640) await expect(spin(page).getByText('Spin', { exact: true })).toBeHidden();
      else await expect(spin(page).getByText('Spin', { exact: true })).toBeVisible();
      await expect(page.locator('header').getByRole('button', { name: 'Upload a PDF', exact: true })).toBeVisible();
      await expect(section(page).getByRole('button', { name: /Upload a PDF/ })).toHaveCount(0);
      await expect(page.locator('[data-song-index]')).toHaveCount(0);
      await expect(page.getByTestId('alphabet-rail')).toHaveCount(0);
      expect(await stored(page)).toBeNull();
    });

    test('recents are rows on a phone and three across on an iPad', async ({ page }) => {
      await installRecents(page);
      await page.goto('/');
      const recents = page.getByRole('region', { name: 'Pick up where you left off' });
      await expect(recents.getByRole('heading', { name: 'Pick up where you left off' })).toBeVisible();
      // The section's own "History" link is a button too; the cards are the rest.
      const cards = recents.getByRole('button').filter({ hasNotText: /^History$/ });
      const shown = await cards.evaluateAll((els) =>
        els.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
          .map((r) => Math.round(r.x)));
      expect(shown).toHaveLength(width === 390 ? 5 : 9);
      expect(new Set(shown).size).toBe(width === 390 ? 1 : 3);
      const grid = cards.first().locator('xpath=..');
      expect(await grid.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    });

    test('the box says Search for a song', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      await expect(page.getByLabel('Search the catalog')).toHaveAttribute('placeholder', 'Search for a song');
    });

    test('unfolding shows the controls and the list and a reload keeps it; folding again is kept too', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      await bar(page, 2).click();
      await expect(bar(page, 2)).toHaveAttribute('aria-expanded', 'true');
      await expect(section(page).getByRole('heading', { name: 'Lush Life' })).toBeVisible();
      await expect(section(page).getByRole('group', { name: 'Sort' })).toBeVisible();
      expect(await stored(page)).toBe('open');
      await page.reload();
      await expect(bar(page, 2)).toHaveAttribute('aria-expanded', 'true');
      await expect(section(page).getByRole('heading', { name: 'Lush Life' })).toBeVisible();

      await bar(page, 2).click();
      await expect(bar(page, 2)).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('[data-song-index]')).toHaveCount(0);
      expect(await stored(page)).toBe('folded');
      await page.reload();
      await expect(bar(page, 2)).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('[data-song-index]')).toHaveCount(0);
    });

    test('typing hides the launcher and shows the list at once, the stored fold stays put, and clearing brings the sections back, still folded', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      const search = page.getByLabel('Search the catalog');
      await search.fill('lush');
      // At the moment of typing, before anything is opened.
      await expect(recentsHeading(page)).toBeHidden();
      await expect(section(page).getByRole('button', { name: /Browse all/ })).toHaveCount(0);
      const rows = section(page).locator('[data-song-index]');
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(LUSH_LIFE.title);
      expect(await stored(page)).toBeNull();
      await page.getByLabel('Clear search').click();
      await expect(recentsHeading(page)).toBeVisible();
      await expect(bar(page, 2)).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('[data-song-index]')).toHaveCount(0);
      expect(await stored(page)).toBeNull();
    });

    // The first row sits right under the box. Before: the section's margin, Spin and Upload, the Show, Sort
    // and New setlist rows all drew ahead of it (the first row 250 px below the box at 390).
    test('typing puts the first row right under the box, with none of the section\'s controls ahead of it', async ({ page }) => {
      await installMocks(page, MANY);
      await page.goto('/');
      const search = page.getByLabel('Search the catalog');
      await search.fill('Mxyz');
      const rows = section(page).locator('[data-song-index]');
      await expect(rows).toHaveCount(6);
      const field = (await search.locator('xpath=..').boundingBox())!;
      const first = (await rows.first().boundingBox())!;
      expect(first.y).toBeGreaterThanOrEqual(field.y + field.height);
      expect(first.y - (field.y + field.height)).toBeLessThanOrEqual(40);
      await expect(spin(page)).toBeVisible();
      await expect(section(page).getByRole('group', { name: 'Sort' })).toHaveCount(0);
      await expect(page.getByTestId('catalog-pinned-controls')).toHaveCount(0);
      await expect(page.getByTestId('alphabet-rail')).toHaveCount(0);
      // The New setlist offer follows the list, not the box.
      const offer = page.getByRole('button', { name: /New setlist from these 6 songs/ });
      await expect(offer).toBeVisible();
      expect((await offer.boundingBox())!.y).toBeGreaterThan((await rows.last().boundingBox())!.y);
    });

    // Value set and Enter sent inside one task, the way a fast typist's Enter lands before the list's deferred
    // render: Enter must open what the typed text shows. React-compatible: the native value setter, then an
    // `input` event (React's onChange), then a `keydown` Enter.
    test('Enter straight after typing opens the first song shown; closing the chart lands on Home with the box empty and the launcher back', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      const search = page.getByLabel('Search the catalog');
      await expect(search).toBeFocused();
      await search.evaluate((el: HTMLInputElement) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, 'lush');
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      // "lush" leaves Água de Beber, the first row unfiltered, out.
      await expect(page).toHaveURL(/\/song\/lush-life$/);
      expect(await stored(page)).toBeNull();
      await closeChartBackHome(page);
      // At this width a chart opened from the search clears the query: the launcher is back, and the recents
      // tile holds the song.
      await expect(search).toHaveValue('');
      await expect(recentsHeading(page)).toBeVisible();
      await expect(bar(page, 2)).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('[data-song-index]')).toHaveCount(0);
      expect(await stored(page)).toBeNull();
    });

    test('a row tapped in the typed list opens its chart, and closing it lands on Home with the box empty and the launcher back', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      const search = page.getByLabel('Search the catalog');
      await search.fill('lush');
      await section(page).getByRole('heading', { name: 'Lush Life' }).click();
      await expect(page).toHaveURL(/\/song\/lush-life$/);
      await closeChartBackHome(page);
      await expect(search).toHaveValue('');
      await expect(recentsHeading(page)).toBeVisible();
      await expect(bar(page, 2)).toHaveAttribute('aria-expanded', 'false');
    });

    test('Spin beside the box opens a song, and closing returns to Home', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      await spin(page).click();
      await expect(page).toHaveURL(new RegExp(`/song/(lush-life|${toSongSlug(AGUA.title)})$`));
      await closeChartBackHome(page);
    });

    test('a row keeps the pinned controls\' bottom edge as its scroll margin, so an arrow-key highlight is not left under them', async ({ page }) => {
      await installMocks(page, MANY);
      await page.goto('/');
      await bar(page, MANY.length).click();
      const pinned = page.getByTestId('catalog-pinned-controls');
      await expect(pinned).toBeVisible();
      await page.evaluate(() => { document.getElementById('root')!.scrollTop = 600; });
      const pin = (await pinned.boundingBox())!;
      const margin = await section(page).locator('[data-song-index] > *').first()
        .evaluate((el) => parseFloat(getComputedStyle(el).scrollMarginTop));
      expect(Math.abs(margin - (pin.y + pin.height))).toBeLessThanOrEqual(1);

      // And the behaviour it is for. Focus on the page (the bar kept it, and the list's keys act only from the
      // page or the list), walk the highlight down, scroll the page well past it, then ArrowUp: the highlight
      // moves to a row above the visible area and scrolls into view under the pinned block, not behind it.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      for (let i = 0; i < 8; i += 1) await page.keyboard.press('ArrowDown');
      await expect(section(page).locator('[data-highlighted]')).toHaveCount(1);
      await page.evaluate(() => { const r = document.getElementById('root')!; r.scrollTop = r.scrollTop + 1500; });
      const before = (await section(page).locator('[data-highlighted]').boundingBox())!;
      expect(before.y + before.height, 'the highlighted row is above the visible area').toBeLessThan(0);
      await page.keyboard.press('ArrowUp');
      const pinBottom = await pinned.evaluate((el) => el.getBoundingClientRect().bottom);
      await expect
        .poll(async () => (await section(page).locator('[data-highlighted]').boundingBox())!.y)
        .toBeGreaterThanOrEqual(pinBottom - 1);
      const after = (await section(page).locator('[data-highlighted]').boundingBox())!;
      expect(after.y).toBeLessThan(pinBottom + after.height);
    });

    test('the controls pin under the nav, and the A–Z jump lands the letter\'s first row just below them', async ({ page }) => {
      await installMocks(page, MANY);
      await page.goto('/');
      await bar(page, MANY.length).click();
      const pinned = page.getByTestId('catalog-pinned-controls');
      const rail = pinned.getByTestId('alphabet-rail');
      await expect(rail).toBeVisible();
      await rail.getByRole('button', { name: 'M', exact: true }).click();
      await expect
        .poll(async () => {
          const before = await page.evaluate(() => document.getElementById('root')!.scrollTop);
          await page.waitForTimeout(200);
          const after = await page.evaluate(() => document.getElementById('root')!.scrollTop);
          return before === after ? after : -1;
        })
        .toBeGreaterThan(0);
      const nav = (await page.locator('header').boundingBox())!;
      const pin = (await pinned.boundingBox())!;
      expect(Math.abs(pin.y - (nav.y + nav.height))).toBeLessThanOrEqual(1); // pinned flush under the nav
      const pinnedBottom = pin.y + pin.height;
      const rows = section(page).locator('[data-song-index]');
      const card = (await rows.filter({ hasText: 'Mxyz 1' }).boundingBox())!;
      expect(card.y).toBeGreaterThanOrEqual(pinnedBottom - 2);
      expect(card.y).toBeLessThan(pinnedBottom + card.height);
      // One letter early would leave L's rows below the controls.
      const earlier = (await rows.filter({ hasText: 'Lxyz 3' }).boundingBox())!;
      expect(earlier.y + earlier.height).toBeLessThanOrEqual(pinnedBottom + 2);
      await expectLetterAtTop(rows, 'M', pinnedBottom);
    });

    test('the Home tab, tapped while on Home with the Browse section unfolded and scrolled deep, goes back to the top with the box in view', async ({ page }) => {
      await installMocks(page, MANY);
      await page.addInitScript((key) => localStorage.setItem(key, 'open'), OPEN_KEY);
      await page.goto('/');
      await expect(bar(page, 156)).toHaveAttribute('aria-expanded', 'true');
      await page.evaluate(() => document.getElementById('root')!.scrollTo({ top: 3000 }));
      await expect.poll(() => page.evaluate(() => document.getElementById('root')!.scrollTop)).toBeGreaterThan(1000);
      await page.getByRole('link', { name: 'Home' }).click();
      await expect.poll(() => page.evaluate(() => document.getElementById('root')!.scrollTop)).toBe(0);
      await expect(page.getByLabel('Search the catalog')).toBeInViewport();
      // The stored choice is what it was: still unfolded, below the launcher.
      await expect(bar(page, 156)).toHaveAttribute('aria-expanded', 'true');
      expect(await stored(page)).toBe('open');
    });
  });
}
