import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

/**
 * #293 — a direct `/song/:slug` URL must wait for the catalog before
 * resolving, and a resolution attempt (successful or failed) must never
 * repeat once handled.
 *
 * Regression: navigating straight to a valid song's URL raced the catalog
 * fetch — the lookup ran, failed because the catalog hadn't arrived yet, and
 * a non-idempotent effect re-ran the failure branch on every unrelated
 * parent re-render, logging "Song not found" 1,009 times in seconds and
 * leaving the app on a blank /browse page. The fix: SongRoute renders a
 * loading state while the catalog is empty, resolves each slug exactly
 * once (tracked in a ref set BEFORE any side effect, not just on success),
 * and a genuinely unresolved slug gets a real not-found screen with a link
 * back to Browse instead of a silent auto-redirect.
 */

const LUSH_LIFE = {
  title: 'Lush Life',
  default_key: 'af',
  format: 'standard',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
  composer: 'Billy Strayhorn',
};

async function installMocks(page: Page, opts: { catalogDelayMs?: number } = {}) {
  await page.route('**/api/v2/catalog**', async (route) => {
    if (opts.catalogDelayMs) {
      await new Promise((resolve) => setTimeout(resolve, opts.catalogDelayMs));
    }
    return route.fulfill({ json: { songs: [LUSH_LIFE], total: 1 } });
  });
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [LUSH_LIFE], total: 1, limit: 50, offset: 0 } })
  );
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } })
  );
  await page.route('**/e2e-mock.pdf', (route) =>
    route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' })
  );
}

function trackNotFoundLogs(page: Page): string[] {
  const logs: string[] = [];
  page.on('console', (msg) => {
    if (msg.text().includes('Song not found')) logs.push(msg.text());
  });
  return logs;
}

test('direct URL to a valid song shows loading, then the chart, once a throttled catalog arrives', async ({ page }) => {
  // Simulates a throttled network: the catalog fetch is slow, so the direct
  // URL's slug lookup must wait rather than resolving against an empty list.
  await installMocks(page, { catalogDelayMs: 1500 });
  const notFoundLogs = trackNotFoundLogs(page);

  await page.goto('/song/lush-life');

  // Loading state first — no chart, no error, no premature not-found.
  await expect(page.getByText('Loading song...')).toBeVisible();
  await expect(page.getByTestId('song-not-found')).toHaveCount(0);
  expect(notFoundLogs).toHaveLength(0);

  // Once the catalog arrives, the chart opens and the loading state clears.
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Loading song...')).toHaveCount(0);
  expect(notFoundLogs).toHaveLength(0);
});

test('a genuinely bogus direct song URL shows exactly one not-found state, not a loop', async ({ page }) => {
  await installMocks(page);
  const notFoundLogs = trackNotFoundLogs(page);

  await page.goto('/song/not-a-real-song-at-all');

  await expect(page.getByTestId('song-not-found')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('link', { name: 'Go to the catalog' })).toBeVisible();

  // Sit on the page — #293 produced 1,009 duplicate logs "in seconds", so a
  // few real seconds of idle time is enough to catch a regression of the loop.
  await page.waitForTimeout(3_000);
  expect(notFoundLogs).toHaveLength(1);

  await page.getByRole('link', { name: 'Go to the catalog' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel('Search the catalog')).toBeVisible();
});
