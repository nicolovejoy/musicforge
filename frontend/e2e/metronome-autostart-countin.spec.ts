import { test, expect, type Page } from '@playwright/test';

/**
 * #261 follow-up — count-in under the metronomeAutoStart profile pref.
 *
 * With auto-start off the toolbar metronome button opens the overlay and its
 * count-in pills; that path is pinned in BarstockViewer.paged.test.tsx (the
 * scroll viewer's barstock-red-dot.spec.ts went with it, #728).
 * With auto-start ON (metronomeButtonAction → 'auto-start'), the button calls
 * metronome.start() directly and the overlay never appears — the exact path a
 * prod smoke walks for a user with the pref enabled. These tests pin that:
 *  - a stored countInBars still counts in (dots overlay, red dot withheld), and
 *  - the zero-ceremony start with countInBars=0 stays untouched.
 *
 * Sound: this spec runs the real metronome. Launch the browser with
 * `--mute-audio` (set for the chromium project in playwright.config.ts); a
 * headless browser is not silent. A script that drives this outside the
 * Playwright config (CDP smoke, MCP browser) must pass the flag itself.
 */

const CHART = `Title: Dot Runner
Key: C
Tempo: 240
Time: 4/4

[A]
| C |
| F |
| G |
| C |
| Am |
| Dm |
| G7 |
| C |`;

const DOT_RUNNER = {
  title: 'Dot Runner',
  default_key: 'c',
  format: 'barstock',
  chart_content: CHART,
  tempo_bpm: 240,
  time_signature: '4/4',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
  composer: 'E2E Fixture',
};

async function installMocks(page: Page) {
  await page.route('**/api/v2/catalog**', (route) =>
    route.fulfill({ json: { songs: [DOT_RUNNER], total: 1 } })
  );
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [DOT_RUNNER], total: 1, limit: 50, offset: 0 } })
  );
}

/** Seed auto-start ON plus an optional stored countInBars before app scripts run. */
async function seedAutoStart(page: Page, countInBars: number) {
  await page.addInitScript((bars) => {
    localStorage.setItem(
      'e2e-profile-overrides',
      JSON.stringify({ metronomeAutoStart: true })
    );
    localStorage.setItem('metronome.countInBars', JSON.stringify(bars));
  }, countInBars);
}

/** The playing dot on the row that starts at `measure` (0 is the first row). */
const dotOnRow = (page: Page, measure: number) =>
  page.locator(`.sbv-page [data-measure-start="${measure}"] .sb-dot-playing`);
const anyDot = (page: Page) => page.locator('.sbv-page .sb-dot-playing');
const firstRow = (page: Page) => page.locator('.sbv-page [data-measure-start="0"]');

test('auto-start + stored countInBars=2: toolbar tap counts in with dots before the red dot appears', async ({ page }) => {
  await installMocks(page);
  await seedAutoStart(page, 2);

  await page.goto('/browse');
  await page.getByRole('heading', { name: 'Dot Runner' }).click();
  await expect(firstRow(page)).toBeVisible();

  // Auto-start path: single toolbar tap starts the metronome directly — the
  // overlay must NOT open. (The toolbar auto-hides; dispatch the click.)
  await page.getByLabel('Metronome').dispatchEvent('click');
  await expect(page.locator('[data-metronome-overlay]')).toHaveCount(0);

  // Count-in engages from the stored setting: dots overlay up, the playing dot withheld.
  await expect(page.getByTestId('count-in-overlay')).toBeVisible();
  await expect(anyDot(page)).toHaveCount(0);
  await expect(page.locator('[data-testid^="count-in-dot-"][data-lit="true"]')).toHaveCount(1, { timeout: 6000 });

  // Count-in completes (2 bars @240bpm 4/4 ≈ 2s): overlay retires, dot lands on the first row.
  await expect(page.getByTestId('count-in-overlay')).toHaveCount(0, { timeout: 8000 });
  await expect(dotOnRow(page, 0)).toBeVisible({ timeout: 3000 });
});

test('auto-start + countInBars=0: zero-ceremony start, no overlay, dot lands immediately', async ({ page }) => {
  await installMocks(page);
  await seedAutoStart(page, 0);

  await page.goto('/browse');
  await page.getByRole('heading', { name: 'Dot Runner' }).click();
  await expect(firstRow(page)).toBeVisible();

  await page.getByLabel('Metronome').dispatchEvent('click');
  await expect(page.getByTestId('count-in-overlay')).toHaveCount(0);
  await expect(dotOnRow(page, 0)).toBeVisible({ timeout: 3000 });
});
