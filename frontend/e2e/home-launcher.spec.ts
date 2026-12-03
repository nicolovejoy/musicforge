import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * #278 — the home launcher is the landing experience.
 *
 * Pins the two things only a browser can settle: a cold open of `/` renders
 * home (not Browse), and Enter in the hero field opens a chart through the
 * ordinary viewer path. Hermetic, same seam as smoke.spec.ts — `vite --mode
 * e2e` mocks auth/profile and every Firestore-backed context is gated off, so
 * only `/api/*` and the PDF fetch need stubbing.
 *
 * Narrow Home is home-narrow.spec.ts, wide Home home-wide.spec.ts (#1019).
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

const AGUA = {
  title: 'Água de Beber',
  default_key: 'd',
  format: 'standard',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
  composer: 'Antônio Carlos Jobim',
};

async function installMocks(page: Page) {
  // On Safari/WebKit @firebase/auth initialises proactively and inserts a hidden iframe at
  // https://<authDomain>/__/auth/iframe. In e2e the authDomain is e2e.local, which never resolves,
  // and an iframe inserted before `load` holds `load` for 30 s. Wide Home's heavier first render
  // flips that race. Fail the request fast.
  await page.route('https://e2e.local/**', (route) => route.abort());
  await page.route('**/api/v2/catalog**', (route) =>
    route.fulfill({ json: { songs: [LUSH_LIFE, AGUA], total: 2 } })
  );
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [LUSH_LIFE, AGUA], total: 2, limit: 50, offset: 0 } })
  );
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } })
  );
  await page.route('**/e2e-mock.pdf', (route) =>
    route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' })
  );
}

test('an unknown route redirects to home rather than Browse', async ({ page }) => {
  await installMocks(page);
  await page.goto('/not-a-real-route');

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel('Search the catalog')).toBeVisible();
});

test('every nav tab fits a 390px phone, Settings included', async ({ page }) => {
  await installMocks(page);
  // The in-memory Drive store, so Upload a PDF shows in the bar (drive-upload.spec.ts).
  await page.addInitScript(() => localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] })));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  // The row scrolled horizontally once Home made it six tabs (#278) and
  // Settings — the last one — sat off-screen. Labels drop away at this width,
  // so all five (#1019 dropped Browse) have to be on screen with nothing to scroll.
  const geometry = await page.evaluate(() => {
    const nav = document.querySelector('header nav')!;
    return {
      overflow: nav.scrollWidth > nav.clientWidth,
      offscreen: [...nav.querySelectorAll('a')].filter(
        (a) => a.getBoundingClientRect().right > window.innerWidth,
      ).length,
      tabs: nav.querySelectorAll('a').length,
    };
  });
  expect(geometry).toEqual({ overflow: false, offscreen: 0, tabs: 5 });
  // Upload a PDF sits after the tabs: on screen, and a 44 px target (#1019).
  const upload = (await page.locator('header').getByRole('button', { name: 'Upload a PDF', exact: true }).boundingBox())!;
  expect(upload.x + upload.width).toBeLessThanOrEqual(390);
  expect(upload.height).toBeGreaterThanOrEqual(44);

  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings$/);
});
