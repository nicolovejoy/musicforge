import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * #452: a chart open announces its key for two seconds in the #389 capsule —
 * "Concert A♭ — B♭ for trumpet" on a transposing instrument, "Concert A♭"
 * on a C instrument. The instrument comes from the e2e profile seam
 * (localStorage['e2e-profile-overrides'], src/e2e/seam.ts), seeded before
 * app scripts run; the default e2e profile is piano. Mocks are the same
 * Lush Life (default key A♭) shape as piano-key-grid-phone-layout.spec.ts,
 * with a generate that always resolves at once.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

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
  await page.route('**/e2e-mock.pdf', (route) =>
    route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' })
  );
}

async function seedInstrument(page: Page, instrumentId: string) {
  await page.addInitScript((id) => {
    localStorage.setItem('e2e-profile-overrides', JSON.stringify({ instrument: id }));
  }, instrumentId);
}

async function openLushLife(page: Page) {
  await page.goto('/browse');
  await page.getByRole('heading', { name: 'Lush Life' }).click();
  await expect(page).toHaveURL(/\/song\/lush-life$/);
}

test.describe('chart-open key capsule (#452)', () => {
  test('trumpet: concert key, then the written key for the instrument; gone after two seconds', async ({ page }) => {
    await seedInstrument(page, 'trumpet');
    await installMocks(page);
    await openLushLife(page);
    const capsule = page.getByTestId('key-change-capsule');
    await expect(capsule).toHaveText('Concert A♭ — B♭ for trumpet');
    await expect(capsule).toHaveCount(0, { timeout: 3500 }); // 2s auto-hide
  });

  test('piano: the concert key alone', async ({ page }) => {
    await seedInstrument(page, 'piano');
    await installMocks(page);
    await openLushLife(page);
    await expect(page.getByTestId('key-change-capsule')).toHaveText('Concert A♭');
  });
});
