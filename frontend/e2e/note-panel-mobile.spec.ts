import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

/**
 * #296: the private ("Mine") note tier is hidden from the web UI — notes are
 * band/setlist-only now. A song opened from Browse has no band-note context,
 * so the PDF viewer must render NO note affordance at all: not the old
 * "My note" button, not the band "Notes" button, nothing to tap.
 *
 * This spec used to be the real-browser half of the note panel's phone-width
 * geometry and auto-hide-timer regressions (Nico's phone report, 2026-08-09).
 * Those mechanisms still exist for the band-note panel, but the panel is now
 * reachable only through a Firestore-backed setlist, which this signed-out
 * HTTP-mocked harness cannot seed — the class-contract halves of both
 * regressions are pinned in PDFViewer.download.test.tsx instead (bottom-sheet
 * classes, portal parent, toolbar-opacity guard under fake timers). What this
 * spec pins now is the #296 hide itself, in a real browser, on the exact
 * Browse-open path where the private tier used to live.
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
  await page.route('**/e2e-mock.pdf', (route) =>
    route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' })
  );
}

async function openSong(page: Page) {
  await installMocks(page);
  await page.goto('/browse');
  await page.getByRole('heading', { name: 'Lush Life' }).click();
  await expect(page).toHaveURL(/\/song\/lush-life$/);
  // The toolbar is up and interactive before we assert on its contents.
  await page.getByRole('button', { name: 'Print' }).waitFor({ state: 'visible' });
}

/** Opens the viewer's ⋯ menu and waits until it is open, so an absence asserted after it is real. */
async function openMoreMenu(page: Page) {
  const more = page.getByRole('button', { name: 'More options' });
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'Send feedback', exact: true })).toBeVisible();
}

test.describe('note affordance — hidden outside setlist context (#296)', () => {
  test('a song opened from Browse shows no note button at all', async ({ page }) => {
    await openSong(page);
    // The note lives in ⋯ (#870): look inside the open menu (#872).
    await openMoreMenu(page);
    // MUTATION GUARD: reintroduce the private tier (or render the band button
    // without a setlist target) and one of these reappears.
    await expect(page.getByRole('button', { name: /my note about this song/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /notes about this song/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /add a note about this song/i })).toHaveCount(0);
  });

  test('phone width (390x844): same — the bottom-sheet surface has no entry point', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openSong(page);
    await openMoreMenu(page);
    await expect(page.getByRole('button', { name: /note about this song/i })).toHaveCount(0);
    await expect(page.getByText('Setlist note', { exact: true })).toHaveCount(0);
    await expect(page.locator('[data-note-panel]')).toHaveCount(0);
  });
});
