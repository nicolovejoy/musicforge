import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toSongSlug } from '../src/utils/songSlug';
import { closeChartBackHome } from './fixtures/closeChartBackHome';

/**
 * #1019 Phase 4: `/browse` is the catalog's address, not a page. It redirects (replacing itself) to `/` and
 * carries "the catalog in view" in router state, so each arrival mounts a fresh Home. Under 1024 px Home
 * unfolds its Browse section for that visit (the stored fold untouched), scrolls the section's bar to the
 * fixed nav's bottom edge and keeps it there while the launcher above finishes loading (the section's top is
 * placed again as content above it arrives, until the first input), and the box does not take the caret (it
 * is scrolled off screen). At 1024 px and up it is Home as usual: two panes, the box focused, the page not
 * scrolled. `#root` is the page scroller (index.css), so every scroll reading is `#root.scrollTop`.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

const song = (title: string, composer: string, isPublic: boolean) => ({
  title, default_key: 'c', format: 'standard', available_params: [],
  available_options: { toggles: [], choices: {} }, has_lyrics: false, composer, public: isPublic,
});
const LUSH_LIFE = song('Lush Life', 'Billy Strayhorn', false);
const AGUA = song('Água de Beber', 'Antônio Carlos Jobim', true);
const MANY = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].flatMap((letter, i) =>
  [1, 2, 3, 4, 5, 6].map((n) => song(`${letter}xyz ${n}`, `Composer ${letter}`, i % 2 === 0)));

const OPEN_KEY = 'musicforge-home-catalog-open';
const RECENT = { id: 'h1', songTitle: 'Lush Life', concertKey: 'c', instrumentId: 'trumpet', octaveOffset: 0,
  timestamp: Date.now() - 3_600_000, chartRendition: { title: 'Lush Life', concertKey: 'c', octaveOffset: 0 } };

async function installMocks(page: Page, songs: object[] = [AGUA, LUSH_LIFE]) {
  // A recent, so the launcher above the section has height to place against; the in-memory Drive store, so
  // "Upload a PDF" shows (drive-upload.spec.ts).
  await page.addInitScript((recent) => {
    localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
    localStorage.setItem('musicforge_history_v2_e2e-test-user', JSON.stringify([recent]));
  }, RECENT);
  // On Safari/WebKit @firebase/auth initialises proactively and inserts a hidden iframe at
  // https://<authDomain>/__/auth/iframe. In e2e the authDomain is e2e.local, which never resolves,
  // and an iframe inserted before `load` holds `load` for 30 s. `/browse` lands on Home now (#1019), whose
  // heavier first render flips that race. Fail the request fast.
  await page.route('https://e2e.local/**', (route) => route.abort());
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs, total: songs.length } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs, total: songs.length, limit: 50, offset: 0 } }));
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } }));
  await page.route('**/e2e-mock.pdf', (route) => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }));
}

const section = (page: Page) => page.getByRole('region', { name: 'Catalog' });
const bar = (page: Page, count: number) => section(page).getByRole('button', { name: `Browse all ${count} songs A–Z` });
const rootTop = (page: Page) => page.evaluate(() => document.getElementById('root')!.scrollTop);
const stored = (page: Page) => page.evaluate((key) => localStorage.getItem(key), OPEN_KEY);
/** The bar's distance from the fixed nav's bottom edge, once the page has stopped moving. */
async function barGapUnderNav(page: Page, count: number) {
  const navBottom = await page.locator('header.fixed').first().evaluate((el) => el.getBoundingClientRect().bottom);
  return Math.abs((await bar(page, count).boundingBox())!.y - navBottom);
}

for (const width of [390, 820]) {
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('/browse lands on Home with the Browse section unfolded and under the nav, the box without the caret, the stored fold untouched', async ({ page }) => {
      await installMocks(page, MANY);
      await page.goto('/browse');
      await expect(page).toHaveURL(/\/$/);
      await expect(bar(page, 156)).toHaveAttribute('aria-expanded', 'true');
      await expect(section(page).getByRole('heading', { name: 'Axyz 1' })).toBeVisible();
      await expect.poll(() => barGapUnderNav(page, 156)).toBeLessThanOrEqual(2);
      await expect(page.getByLabel('Search the catalog')).not.toBeFocused();
      expect(await stored(page)).toBeNull();

      // The Home tab after it is a plain Home: folded, at the top. (A page.goto('/') would not do: a navigation
      // to the URL the page is already on keeps the history entry's state, which still says catalog in view.)
      await page.getByRole('link', { name: 'Home' }).click();
      await expect(bar(page, 156)).toHaveAttribute('aria-expanded', 'false');
      expect(await rootTop(page)).toBe(0);
    });

    test('a reload keeps the catalog in view (the history entry carries it)', async ({ page }) => {
      await installMocks(page, MANY);
      await page.goto('/browse');
      await page.reload();
      await expect(bar(page, 156)).toHaveAttribute('aria-expanded', 'true');
      await expect.poll(() => barGapUnderNav(page, 156)).toBeLessThanOrEqual(2);
    });

    test('a row tapped in the unfolded list closes back to Home with the catalog in view', async ({ page }) => {
      await installMocks(page, MANY);
      await page.goto('/');
      await bar(page, 156).click();
      await section(page).getByRole('heading', { name: 'Mxyz 1' }).click();
      await expect(page).toHaveURL(new RegExp(`/song/${toSongSlug('Mxyz 1')}$`));
      await closeChartBackHome(page);
      await expect(bar(page, 156)).toHaveAttribute('aria-expanded', 'true');
      await expect.poll(() => barGapUnderNav(page, 156)).toBeLessThanOrEqual(2);
    });

    test('a row tapped on a catalog opened by the address closes back to it, unfolded for the visit only: the stored fold stays unset', async ({ page }) => {
      await installMocks(page, MANY);
      await page.goto('/browse');
      await expect(bar(page, 156)).toHaveAttribute('aria-expanded', 'true');
      await section(page).getByRole('heading', { name: 'Mxyz 1' }).click();
      await expect(page).toHaveURL(new RegExp(`/song/${toSongSlug('Mxyz 1')}$`));
      expect(await stored(page)).toBeNull();
      await closeChartBackHome(page);
      await expect(bar(page, 156)).toHaveAttribute('aria-expanded', 'true');
      await expect.poll(() => barGapUnderNav(page, 156)).toBeLessThanOrEqual(2);
      expect(await stored(page)).toBeNull();
    });

    test('a song opened by Enter with text typed closes back to Home with the box empty and the launcher back, at the top of the page (a chart opened from the search clears the query under 1024 px)', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      const search = page.getByLabel('Search the catalog');
      await search.fill('lush');
      await search.press('Enter');
      await expect(page).toHaveURL(/\/song\/lush-life$/);
      await closeChartBackHome(page);
      await expect(search).toHaveValue('');
      await expect(section(page).locator('[data-song-index]')).toHaveCount(0);
      await expect.poll(async () => {
        const a = await rootTop(page);
        await page.waitForTimeout(200);
        return a === (await rootTop(page)) ? a : -1;
      }).toBe(0);
    });

    test("the f palette's Open closes back to Home with the catalog in view, not to the page f was pressed on", async ({ page }) => {
      await installMocks(page, MANY);
      await page.goto('/history');
      // The app (and its key listener) is up once the nav marks History current.
      await expect(page.getByRole('link', { name: 'History' })).toHaveAttribute('aria-current', 'page');
      await page.keyboard.press('f');
      const find = page.getByPlaceholder('Search songs...');
      await find.fill('Mxyz 1');
      await find.press('Enter');
      await expect(page).toHaveURL(new RegExp(`/song/${toSongSlug('Mxyz 1')}$`));
      await closeChartBackHome(page);
      await expect(bar(page, 156)).toHaveAttribute('aria-expanded', 'true');
      await expect.poll(() => barGapUnderNav(page, 156)).toBeLessThanOrEqual(2);
    });

    test('Back from Home reached by /browse goes to the page before it', async ({ page }) => {
      await installMocks(page);
      await page.goto('/history');
      await page.goto('/browse');
      await expect(page).toHaveURL(/\/$/);
      await page.goBack();
      await expect(page).toHaveURL(/\/history$/);
    });
  });
}

for (const width of [1180, 1440]) {
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('a song opened by Enter with text typed closes back to the box and its filtered list, at the top of the page', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      const search = page.getByLabel('Search the catalog');
      await search.fill('lush');
      await search.press('Enter');
      await expect(page).toHaveURL(/\/song\/lush-life$/);
      await closeChartBackHome(page);
      await expect(search).toHaveValue('lush');
      await expect(section(page).locator('[data-song-index]')).toHaveCount(1);
      await expect.poll(async () => {
        const a = await rootTop(page);
        await page.waitForTimeout(200);
        return a === (await rootTop(page)) ? a : -1;
      }).toBe(0);
    });

    test("the f palette's Open closes back to Home as usual: two panes, the box focused and empty, the page not scrolled", async ({ page }) => {
      await installMocks(page, MANY);
      await page.goto('/history');
      // The app (and its key listener) is up once the nav marks History current.
      await expect(page.getByRole('link', { name: 'History' })).toHaveAttribute('aria-current', 'page');
      await page.keyboard.press('f');
      const find = page.getByPlaceholder('Search songs...');
      await find.fill('Mxyz 1');
      await find.press('Enter');
      await expect(page).toHaveURL(new RegExp(`/song/${toSongSlug('Mxyz 1')}$`));
      await closeChartBackHome(page);
      await expect(page.locator('[data-catalog-layout="pane"]')).toBeVisible();
      await expect(page.getByLabel('Search the catalog')).toBeFocused();
      await expect(page.getByLabel('Search the catalog')).toHaveValue('');
      expect(await rootTop(page)).toBe(0);
    });

    test('a row tapped in the pane with nothing typed closes back to Home with the box focused and empty and the whole list in the pane', async ({ page }) => {
      await installMocks(page, MANY);
      await page.goto('/');
      const pane = page.locator('[data-catalog-layout="pane"]');
      await pane.getByRole('heading', { name: 'Mxyz 1' }).click();
      await expect(page).toHaveURL(new RegExp(`/song/${toSongSlug('Mxyz 1')}$`));
      await closeChartBackHome(page);
      await expect(page.getByLabel('Search the catalog')).toBeFocused();
      await expect(page.getByLabel('Search the catalog')).toHaveValue('');
      await expect(pane.locator('[data-song-index]')).toHaveCount(MANY.length);
      expect(await rootTop(page)).toBe(0);
    });

    test('/browse lands on Home as usual: two panes, the box focused, the page not scrolled', async ({ page }) => {
      await installMocks(page, MANY);
      await page.goto('/browse');
      await expect(page).toHaveURL(/\/$/);
      await expect(page.locator('[data-catalog-layout="pane"]')).toBeVisible();
      await expect(page.getByLabel('Search the catalog')).toBeFocused();
      expect(await rootTop(page)).toBe(0);
    });
  });
}

// The box's own keys, at a phone and at a desktop width (the address lands on a different Home at each).
for (const width of [390, 1180]) {
  test.describe(`the box at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('Enter with no match opens nothing and keeps the box', async ({ page }) => {
      await installMocks(page);
      await page.goto('/browse');
      const search = page.getByLabel('Search the catalog');
      await search.fill('no such song');
      await expect(section(page).getByText('No songs found')).toBeVisible();
      await search.press('Enter');
      await expect(page).toHaveURL(/\/$/);
      await expect(search).toBeFocused();
    });

    test('Escape in the box clears it', async ({ page }) => {
      await installMocks(page);
      await page.goto('/browse');
      const search = page.getByLabel('Search the catalog');
      await search.fill('Lush');
      await expect(search).toHaveValue('Lush');
      await search.press('Escape');
      await expect(search).toHaveValue('');
    });
  });
}

for (const width of [390, 820, 1180, 1440]) {
  test.describe(`the nav at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('lists five tabs and no Browse', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      await expect(page.getByLabel('Search the catalog')).toBeVisible();
      const labels = await page.locator('header nav a').evaluateAll((links) => links.map((a) => a.getAttribute('aria-label')));
      expect(labels).toEqual(['Home', 'Setlists', 'History', 'Forge Songs', 'Settings']);
      await expect(page.getByRole('link', { name: 'Browse' })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    });
  });
}
