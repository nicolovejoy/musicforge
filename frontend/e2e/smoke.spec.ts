import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * #101 — first web E2E smoke test: a tripwire for cross-cutting regressions in
 * the catalog → viewer → history flow that unit tests can't catch (the missing
 * concertKey web/iPad split, the octave-prefetch race, the #66 history reopen).
 *
 * Hermetic: the app runs under `vite --mode e2e` (mock auth/profile via the
 * compile-time seam, see src/e2e/seam.ts), where every Firestore-backed context
 * is gated off — so the only traffic to stub is `/api/*` plus the PDF fetch,
 * mocked here. No backend, no Firestore, no real user.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

// One known standard (LilyPond) song. Default key A-flat ('af'); slug 'lush-life'.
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
  // No Firebase traffic to stub: the e2e seam mocks auth + profile, and every
  // Firestore-backed context (groups/setlists/drafts/sessions) is gated off in
  // e2e mode, so nothing reaches firestore.googleapis.com. We only mock /api/*.

  // Catalog (useCatalog → getCatalog) and browse list (getSongsV2).
  await page.route('**/api/v2/catalog**', (route) =>
    route.fulfill({ json: { songs: [LUSH_LIFE], total: 1 } })
  );
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [LUSH_LIFE], total: 1, limit: 50, offset: 0 } })
  );

  // PDF generation — return a stable local URL we serve below.
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } })
  );

  // Serve the generated PDF bytes for the URL above.
  await page.route('**/e2e-mock.pdf', (route) =>
    route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' })
  );
}

test('open from catalog → transpose → close → reopen from history', async ({ page }) => {
  await installMocks(page);

  // Catalog browse list.
  await page.goto('/browse');
  const songCard = page.getByRole('heading', { name: 'Lush Life' });
  await expect(songCard).toBeVisible();

  // Open the song → PDF viewer at default key (no key param).
  await songCard.click();
  await expect(page).toHaveURL(/\/song\/lush-life$/);

  // Transpose to C via the one-click Chart Options panel: a key tap applies
  // immediately — no confirm button. At Playwright's default 1280×720 the
  // viewport is landscape and ≥1000px, so the panel docks beside the chart
  // (#660) and stays open across the key tap (ruling 5) instead of closing.
  await page.getByRole('button', { name: 'Chart Options' }).click();
  const modal = page.locator('[data-chart-options-frame]');
  await expect(modal).toBeVisible();
  await expect(modal).toHaveAttribute('data-docked', 'true');
  await modal.getByRole('button', { name: 'C', exact: true }).click();

  // URL reflects the new concert key. The Placement+Offset engine (default-on
  // since 8db3ecf) computes 0 for Lush Life at concert C: the song has no
  // wrapper presets, so the only anchor is the default, and per #230
  // (daf700c) the default anchor never extrapolates an octave — nearest-pitch
  // only fires between real authored (preset) anchors. octave=0 is the
  // implicit default, so it is omitted from the URL (songRouteLogic.buildSongSearch).
  await expect(page).toHaveURL(/\/song\/lush-life\?key=c$/);

  // The docked panel is still up after the key tap. Escape closes it first
  // (#269: Escape closes an open modal rather than tearing down the viewer
  // underneath it); a second Escape closes the viewer → back out of /song.
  await expect(modal).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/\/song\//);

  // Reopen from History. The most-recent entry is the C transpose; reopening it
  // must (a) regenerate the chart at concert key C and (b) echo that key into the
  // URL — i.e. the key is carried through open → transpose → close → reopen, and
  // the reopened deep link matches the in-viewer transpose URL (#157, #66 flow).
  await page.getByRole('link', { name: /history/i }).click();
  await expect(page).toHaveURL(/\/history$/);

  const reopenRequest = page.waitForRequest(
    (req) => req.url().includes('/api/v2/generate') && req.method() === 'POST'
  );
  await page.getByRole('button').filter({ hasText: 'Lush Life' }).first().click();
  const body = JSON.parse((await reopenRequest).postData() ?? '{}');
  expect(body.concert_key).toBe('c');
  await expect(page).toHaveURL(/\/song\/lush-life\?key=c$/);
});
