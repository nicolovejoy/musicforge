import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

/**
 * #212 — PDF.js worker load failure must settle into a stable error state.
 * Regression: the react-pdf Document error path re-entered a PDFViewer
 * setState, flooding "Maximum update depth exceeded" every ~180ms while the
 * Error/Retry UI was up.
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

async function installMocks(page: Page) {
  await page.route('**/api/v2/catalog**', (route) =>
    route.fulfill({ json: { songs: [LUSH_LIFE], total: 1 } })
  );
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [LUSH_LIFE], total: 1, limit: 50, offset: 0 } })
  );
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } })
  );
  // The PDF URL itself resolves; only the pdf.js worker is broken.
  await page.route('**/e2e-mock.pdf', (route) =>
    route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' })
  );
  await page.route('**/pdf.worker*', (route) => route.abort('failed'));
}

test('PDF load failure settles into a stable error state (no update loop)', async ({ page }) => {
  await installMocks(page);

  const updateDepthErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.text().includes('Maximum update depth exceeded')) {
      updateDepthErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    if (err.message.includes('Maximum update depth exceeded')) {
      updateDepthErrors.push(err.message);
    }
  });

  await page.goto('/browse');
  await page.getByRole('heading', { name: 'Lush Life' }).click();
  await expect(page).toHaveURL(/\/song\/lush-life$/);

  // Error state must appear (after the single auto-retry).
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible({ timeout: 15_000 });

  // Sit in the error state; a hot render loop floods within a second or two.
  await page.waitForTimeout(5_000);
  expect(updateDepthErrors).toHaveLength(0);

  // Retry must also settle (second failure path), not re-enter the loop.
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(5_000);
  expect(updateDepthErrors).toHaveLength(0);
});
