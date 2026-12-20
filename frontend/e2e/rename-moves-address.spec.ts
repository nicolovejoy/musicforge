import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

/**
 * The address after a rename. `/song/:slug` is made from the chart's title, so
 * renaming an open chart (Edit details, the PDF viewer's ⋯ menu) used to leave
 * the address naming a title nothing holds any more: a reload read "Song not
 * found".
 *
 * Ruled: the rename replaces the address (never pushes) with the new title's,
 * query string kept. It does not reopen the chart, add a browser history row
 * or add a row to the person's play history.
 *
 * A real reload cannot be driven here: the in-memory Drive seam
 * (drive-upload.spec.ts) forgets an uploaded PDF, and the rename with it, on
 * a reload. Leaving the chart with Back and returning with Forward resolves
 * the address through the song route from nothing, as a reload does, with the
 * store kept.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Read, not imported: Node's ESM loader wants an import attribute for JSON.
const nav = JSON.parse(readFileSync(new URL('../src/content/nav.json', import.meta.url), 'utf8')) as {
  upload: { label: string };
};
const details = JSON.parse(readFileSync(new URL('../src/content/pdfDetails.json', import.meta.url), 'utf8')) as {
  edit: { menuRow: string; save: string };
};
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

const LUSH_LIFE = {
  title: 'Lush Life',
  song_id: 'lush-life-catalog',
  default_key: 'af',
  format: 'standard',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
  composer: 'Billy Strayhorn',
};

const pathOf = (page: Page) => new URL(page.url()).pathname;
const BROWSE_PATH = /^\/(browse)?$/;

// The person's play history: one row per chart opened (useHistory.ts keeps it in localStorage, by uid).
const playHistoryRows = (page: Page) => page.evaluate(() => {
  let rows = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!;
    if (!key.startsWith('musicforge_history_v2')) continue;
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(parsed)) rows += parsed.length;
  }
  return rows;
});

async function uploadAndOpen(page: Page, title: string) {
  await page.goto('/browse');
  await page.locator('header').getByRole('button', { name: nav.upload.label, exact: true }).click();
  await page.getByLabel('PDF file').setInputFiles(MOCK_PDF);
  await page.getByLabel('Title', { exact: true }).fill(title);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('heading', { name: title, exact: true }).click();
  await expect(page.locator('canvas').first()).toBeVisible();
}

async function renameOpenChart(page: Page, title: string) {
  // The toolbar auto-hides and ignores real clicks when faded; dispatch.
  await page.getByRole('button', { name: 'More options' }).dispatchEvent('click');
  await page.getByRole('button', { name: details.edit.menuRow }).dispatchEvent('click');
  await page.getByLabel('Title', { exact: true }).fill(title);
  await page.getByRole('button', { name: details.edit.save, exact: true }).click();
  await expect(page.getByRole('heading', { name: details.edit.menuRow, exact: true })).toHaveCount(0);
}

test.describe('the address after a rename', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      // Once per tab: a later load in the same tab must not wipe what the test did.
      if (sessionStorage.getItem('rename-spec-seeded')) return;
      sessionStorage.setItem('rename-spec-seeded', '1');
      localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
    });
    await page.route('https://e2e.local/**', (route) => route.abort());
    await page.route('**/api/v2/catalog**', (route) =>
      route.fulfill({ json: { songs: [LUSH_LIFE], total: 1 } })
    );
    await page.route('**/api/v2/songs?**', (route) =>
      route.fulfill({ json: { songs: [LUSH_LIFE], total: 1, limit: 50, offset: 0 } })
    );
  });

  test('renaming an open PDF replaces the address with the new title, and the new address opens the chart', async ({ page }) => {
    const notFoundLogs: string[] = [];
    page.on('console', (msg) => { if (msg.text().includes('Song not found')) notFoundLogs.push(msg.text()); });

    await uploadAndOpen(page, 'Mock Wave');
    await expect.poll(() => pathOf(page)).toBe('/song/mock-wave');
    const search = new URL(page.url()).search;
    // A mark on the drawn page: a chart opened a second time is drawn on a new canvas.
    await page.locator('canvas').first().evaluate((el) => el.setAttribute('data-rename-probe', '1'));
    const historyLength = await page.evaluate(() => history.length);
    const playRows = await playHistoryRows(page);
    expect(playRows).toBeGreaterThan(0);

    await renameOpenChart(page, 'Mock Wave Renamed');

    // The address names the new title, its query string as it was.
    await expect.poll(() => pathOf(page)).toBe('/song/mock-wave-renamed');
    expect(new URL(page.url()).search).toBe(search);
    // Replaced, not pushed: no new browser history row.
    expect(await page.evaluate(() => history.length)).toBe(historyLength);
    // The chart was not opened again: the same canvas is on screen, and no "Song not found" page ever showed.
    await expect(page.locator('canvas[data-rename-probe="1"]')).toHaveCount(1);
    await expect(page.getByTestId('song-not-found')).toHaveCount(0);
    // No new row in the person's play history.
    expect(await playHistoryRows(page)).toBe(playRows);

    // Back leaves the viewer for Browse: the old address is in no history row.
    await page.goBack();
    await expect.poll(() => pathOf(page)).toMatch(BROWSE_PATH);
    await expect(page.getByRole('heading', { name: 'Mock Wave Renamed', exact: true })).toBeVisible();

    // Forward resolves the address from nothing, as a reload does: it opens the renamed chart.
    await page.goForward();
    await expect.poll(() => pathOf(page)).toBe('/song/mock-wave-renamed');
    await expect(page.locator('canvas').first()).toBeVisible();
    await expect(page.getByTestId('song-not-found')).toHaveCount(0);
    expect(notFoundLogs).toEqual([]);
  });

  test('the query string stays through the rename', async ({ page }) => {
    // A PDF titled like a catalog song is one song with two versions, so its address names the version (`?v=`).
    await uploadAndOpen(page, 'Lush Life');
    await expect.poll(() => pathOf(page)).toBe('/song/lush-life');
    const search = new URL(page.url()).search;
    expect(search).toMatch(/[?&]v=drv(:|%3A)[^&]+/);

    await renameOpenChart(page, 'Lush Life Live');

    await expect.poll(() => pathOf(page)).toBe('/song/lush-life-live');
    expect(new URL(page.url()).search).toBe(search);
  });
});
