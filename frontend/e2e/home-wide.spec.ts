import { test, expect, type Locator, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toSongSlug } from '../src/utils/songSlug';
import { closeChartBackHome } from './fixtures/closeChartBackHome';

/**
 * #1019 Phase 2: at 1024 px and up Home is two panes, the launcher and the
 * whole catalog. Home's one search box filters the pane and Enter opens the
 * first row it shows; the A–Z strip scrolls the pane, never the page (#root
 * is the page's scroller, index.css). Narrow Home is home-launcher.spec.ts.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

const song = (title: string, composer: string, isPublic: boolean) => ({
  title, default_key: 'c', format: 'standard', available_params: [],
  available_options: { toggles: [], choices: {} }, has_lyrics: false, composer, public: isPublic,
});
const LUSH_LIFE = song('Lush Life', 'Billy Strayhorn', false);
const AGUA = song('Água de Beber', 'Antônio Carlos Jobim', true);
// Six rows a letter: two grid rows at three columns, three at two, so a jump that lands one letter early leaves the
// asked letter at least two rows below the top, well past the tolerance in expectLetterAtTop.
const MANY = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].flatMap((letter, i) =>
  [1, 2, 3, 4, 5, 6].map((n) => song(`${letter}xyz ${n}`, `Composer ${letter}`, i % 2 === 0)));

// The API hands the catalog back in title order (the app's Title sort returns it as is), so the mock does too.
async function installMocks(page: Page, songs: object[] = [AGUA, LUSH_LIFE]) {
  // The in-memory Drive store, so "Upload a PDF" shows in the menu bar (drive-upload.spec.ts).
  await page.addInitScript(() => {
    localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
  });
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

// Nine recents R1 to R9 (newest first) from a nine-song catalog; the history key is the e2e user's (home-narrow.spec.ts).
const NINE = Array.from({ length: 9 }, (_, i) => song(`R${i + 1}`, `Composer R${i + 1}`, true));
async function installRecents(page: Page) {
  await installMocks(page, NINE);
  const now = Date.now();
  const history = NINE.map((s, i) => ({ id: `r${i + 1}`, songTitle: s.title, concertKey: 'c', instrumentId: 'trumpet',
    octaveOffset: 0, timestamp: now - (i + 1) * 60_000, chartRendition: { title: s.title, concertKey: 'c', octaveOffset: 0 } }));
  await page.addInitScript((h) => localStorage.setItem('musicforge_history_v2_e2e-test-user', JSON.stringify(h)), history);
}

const catalogPane = (page: Page) => page.getByRole('region', { name: 'Catalog' });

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

/** After an A–Z jump: the letter's first row sits at the top of the scroll area (within one row's height of
 *  `topEdge`, the scroll box's top or the pinned header's bottom), and no row of an earlier letter is left
 *  showing beneath it. `rows` is every `[data-song-index]` row; titles are "<Letter>xyz <n>". */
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

for (const width of [1180, 1440]) {
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('Home is two panes with one search box, focused, and the catalog controls in the pane', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      const search = page.getByLabel('Search the catalog');
      await expect(search).toBeFocused();
      const pane = catalogPane(page);
      await expect(pane.getByRole('heading', { name: 'Lush Life' })).toBeVisible();
      await expect(pane.getByRole('textbox')).toHaveCount(0);
      await expect(pane.getByRole('group', { name: 'Filter songs' })).toBeVisible();
      await expect(pane.getByRole('group', { name: 'Sort' })).toBeVisible();
      await expect(spin(page)).toHaveCount(1);
      await expect(pane.getByRole('button', { name: 'Spin' })).toHaveCount(0);
      await expectSpinBesideBox(page);
      await expect(page.locator('header').getByRole('button', { name: 'Upload a PDF', exact: true })).toBeVisible();
      await expect(catalogPane(page).getByRole('button', { name: /Upload a PDF/ })).toHaveCount(0);
      await search.fill('a');
      await expect(pane.getByRole('button', { name: 'New setlist from these 2 songs' })).toBeVisible();
    });

    test('the box and Spin head the catalog column, which is 560 px wide, and the launcher has the rest', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      const region = catalogPane(page);
      await expect(region.getByRole('heading', { name: 'Lush Life' })).toBeVisible();
      await expect(region.getByRole('textbox')).toHaveCount(0);
      const regionBox = (await region.boundingBox())!;
      const heroBox = (await page.getByTestId('home-hero').boundingBox())!;
      expect(Math.abs(heroBox.x - regionBox.x)).toBeLessThanOrEqual(2);
      expect(heroBox.y + heroBox.height).toBeLessThanOrEqual(regionBox.y + 2);
      expect(Math.abs(regionBox.width - 560)).toBeLessThanOrEqual(1);
      const launcherBox = (await page.getByTestId('home-launcher-pane').boundingBox())!;
      // 564 px at 1180 (the page less its gutters and the 560 px column and gap), 824 at 1440.
      expect(launcherBox.width).toBeGreaterThanOrEqual(560);
      expect(launcherBox.x + launcherBox.width).toBeLessThanOrEqual(regionBox.x);
    });

    test('recents are a grid of two columns, eight cards, nothing to scroll sideways, the heading level with the catalog\'s eyebrow', async ({ page }) => {
      await installRecents(page);
      await page.goto('/');
      const recents = page.getByRole('region', { name: 'Pick up where you left off' });
      // The section's own "History" link is a button too; the cards are the rest.
      const cards = recents.getByRole('button').filter({ hasNotText: /^History$/ });
      await expect(cards).toHaveCount(8);
      const xs = await cards.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().x)));
      expect(new Set(xs).size).toBe(2);
      const grid = cards.first().locator('xpath=..');
      expect(await grid.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      const heading = (await recents.getByRole('heading', { name: 'Pick up where you left off' }).boundingBox())!;
      const eyebrow = (await page.getByText(/songs in your catalog/).boundingBox())!;
      expect(Math.abs(heading.y - eyebrow.y)).toBeLessThanOrEqual(2);
    });

    test('the list draws two columns', async ({ page }) => {
      await installMocks(page, MANY);
      await page.goto('/');
      const rows = catalogPane(page).locator('[data-song-index]');
      await expect(rows.nth(5)).toBeVisible();
      const xs = await rows.evaluateAll((els) =>
        els.slice(0, 6).map((el) => Math.round(el.getBoundingClientRect().x)));
      expect(new Set(xs).size).toBe(2);
    });

    test('a typed query, then Enter, opens the first row shown; closing keeps the query and the box', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      const search = page.getByLabel('Search the catalog');
      // "lush" leaves Lush Life alone, though Água de Beber is first in the unfiltered list: the first row shown is not the first row.
      await search.fill('lush');
      const rows = catalogPane(page).locator('[data-song-index]');
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(LUSH_LIFE.title);
      await search.press('Enter');
      await expect(page).toHaveURL(new RegExp(`/song/${toSongSlug(LUSH_LIFE.title)}$`));
      await closeChartBackHome(page);
      await expect(page.getByLabel('Search the catalog')).toHaveValue('lush');
      await expect(page.getByLabel('Search the catalog')).toBeFocused();
    });

    test('a card in the pane opens its chart, and closing returns to Home', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      await catalogPane(page).getByRole('heading', { name: 'Lush Life' }).click();
      await expect(page).toHaveURL(/\/song\/lush-life$/);
      await closeChartBackHome(page);
    });

    test('Spin opens a song, and closing returns to Home', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      await spin(page).click();
      await expect(page).toHaveURL(new RegExp(`/song/(lush-life|${toSongSlug(AGUA.title)})$`));
      await closeChartBackHome(page);
    });

    test('the A–Z strip sits inside the pane and scrolls the pane, not the page', async ({ page }) => {
      await installMocks(page, MANY);
      await page.goto('/');
      const pane = catalogPane(page);
      await expect(pane.getByRole('heading', { name: 'Axyz 1' })).toBeVisible();
      const rail = page.getByTestId('alphabet-rail');
      const paneBox = (await pane.boundingBox())!;
      const railBox = (await rail.boundingBox())!;
      expect(railBox.x).toBeGreaterThanOrEqual(paneBox.x);
      expect(railBox.x + railBox.width).toBeLessThanOrEqual(paneBox.x + paneBox.width + 0.5);

      await rail.getByRole('button', { name: 'M', exact: true }).click();
      const scroller = page.getByTestId('catalog-pane-scroll');
      await expect
        .poll(async () => {
          const before = await scroller.evaluate((el) => el.scrollTop);
          await page.waitForTimeout(200);
          const after = await scroller.evaluate((el) => el.scrollTop);
          return before === after ? after : -1;
        })
        .toBeGreaterThan(0);
      expect(await page.evaluate(() => ({ root: document.getElementById('root')!.scrollTop, window: window.scrollY })))
        .toEqual({ root: 0, window: 0 });
      await expectLetterAtTop(pane.locator('[data-song-index]'), 'M', (await scroller.boundingBox())!.y);
    });
  });
}

test('rotating 820 to 1180 and back with text typed switches the layout and keeps the text and the focus', async ({ page }) => {
  await installMocks(page);
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('/');
  const search = page.getByLabel('Search the catalog');
  await search.fill('lush');
  await expect(search).toBeFocused();
  // At 820 the Catalog region exists too (the narrow Browse section), so tell the layouts apart.
  const pane = page.locator('[data-catalog-layout="pane"]');
  await expect(pane).toHaveCount(0);
  await expect(catalogPane(page).locator('[data-song-index]')).toHaveCount(1);
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(pane).toBeVisible();
  await expect(search).toHaveValue('lush');
  await expect(search).toBeFocused();
  await expect(pane.locator('[data-song-index]')).toHaveCount(1);
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(pane).toHaveCount(0);
  await expect(search).toHaveValue('lush');
  await expect(search).toBeFocused();
  await expect(catalogPane(page).locator('[data-song-index]')).toHaveCount(1);
});
