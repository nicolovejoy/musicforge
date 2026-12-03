import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Device library, Phase 3: the one-time notice "Charts now draw on your
 * device" (docs/superpowers/plans/2026-11-21-device-library-phase-3.md, Tasks
 * 2 and 3).
 *
 * The seam's profile has already seen it (src/e2e/seam.ts), so the specs that
 * force the render switch never meet it. A spec that wants it overrides the
 * stamp with `null` through `e2e-profile-overrides`. There is no Firestore
 * here, so "Got it" closes it for the page load and writes nothing: the
 * write and the reload are covered by unit tests and the prod smoke.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');
const NOTICE = 'Charts now draw on your device';

// One standard (LilyPond) song with no chart id: the device library holds no
// copy of it, so on the switch the server still draws it. Slug 'lush-life'.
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
  await page.route('**/api/v2/generate**', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } })
  );
  await page.route('**/e2e-mock.pdf', (route) =>
    route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' })
  );
  // Never let a spec on the switch reach GitHub or the release bucket.
  await page.route('https://api.github.com/**', (route) => route.fulfill({ status: 404, json: {} }));
  await page.route('https://musicforge-bundles.s3.amazonaws.com/**', (route) =>
    route.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' }, body: '' })
  );
  await page.addInitScript(() => {
    localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
  });
}

const forceSwitchOn = (page: Page) =>
  page.addInitScript(() => { localStorage.setItem('e2e-force-render-switch', 'on'); });

/** The account is owed the notice: its profile holds no seen stamp. */
const neverSeen = (page: Page) =>
  page.addInitScript(() => {
    localStorage.setItem('e2e-profile-overrides', JSON.stringify({ deviceRenderNoticeSeenAt: null }));
  });

const notice = (page: Page) => page.getByRole('dialog', { name: NOTICE });

/** Resolves once the app has asked for the catalog, so "no dialog" is not read off a blank page. */
function catalogSeen(page: Page): () => boolean {
  let seen = false;
  page.on('response', (r) => { if (r.url().includes('/api/v2/catalog')) seen = true; });
  return () => seen;
}

test('on the switch with no seen stamp, the notice shows on Home and "Got it" closes it', async ({ page }) => {
  await installMocks(page);
  await forceSwitchOn(page);
  await neverSeen(page);

  await page.goto('/');
  await expect(notice(page)).toBeVisible();
  await expect(notice(page).getByRole('button', { name: 'Send feedback' })).toBeVisible();
  await expect(notice(page).getByRole('button', { name: 'Got it' })).toBeFocused();

  await notice(page).getByRole('button', { name: 'Got it' }).click();
  await expect(notice(page)).toHaveCount(0);

  // Closed for this page load: it does not come back on another page.
  await page.getByRole('link', { name: 'History' }).click();
  await expect(page).toHaveURL(/\/history$/);
  await expect(notice(page)).toHaveCount(0);
});

test('a chart opened before the notice is dismissed has no dialog over it, and the notice shows once the chart closes', async ({ page }) => {
  await installMocks(page);
  await forceSwitchOn(page);
  await neverSeen(page);

  // The notice is modal, so no chart can be tapped open from under it. The way
  // a chart opens with the notice still owed is a direct link.
  await page.goto('/song/lush-life');
  await expect(page.getByRole('button', { name: 'Chart Options', exact: true })).toBeVisible();
  await expect(notice(page)).toHaveCount(0);

  // Held back is not seen: closing the chart brings it up.
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/\/song\//);
  await expect(notice(page)).toBeVisible();
});

test("on the switch with the seam's default profile, no notice", async ({ page }) => {
  await installMocks(page);
  await forceSwitchOn(page);
  const seen = catalogSeen(page);

  await page.goto('/');
  await expect.poll(seen, { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(1_000);
  await expect(notice(page)).toHaveCount(0);
});

test('on the switch with the device library off for everyone, no notice: what it says would not be true', async ({ page }) => {
  await installMocks(page);
  await forceSwitchOn(page);
  await neverSeen(page);
  await page.addInitScript(() => { localStorage.setItem('e2e-force-device-library', 'off'); });
  const seen = catalogSeen(page);

  await page.goto('/');
  await expect.poll(seen, { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(1_000);
  await expect(notice(page)).toHaveCount(0);
});

test('off the switch, an account with no seen stamp sees no notice', async ({ page }) => {
  await installMocks(page);
  await neverSeen(page);
  const seen = catalogSeen(page);

  await page.goto('/');
  await expect.poll(seen, { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(1_000);
  await expect(notice(page)).toHaveCount(0);
});
