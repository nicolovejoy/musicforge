import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Songs whose titles carry hazardous punctuation must still open.
 *
 * Song identity is the title string (CLAUDE.md), and the web viewer routes by a
 * lossy slug: `toSongSlug` is ASCII-only, so "Água de Beber (Water to Drink)"
 * becomes "gua-de-beber-water-to-drink". The load-bearing contract is that the
 * slug resolves back to the EXACT original title and that exact string is what
 * reaches POST /api/v2/generate — the backend looks the song up by title, so a
 * single dropped accent is a 404.
 *
 * The troublemaker list is shared with the backend suite; add new offenders to
 * tests/fixtures/tricky-titles.json, not here.
 *
 * Hermetic: all /api traffic is mocked, runs under `vite --mode e2e`.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');
const FIXTURE = path.join(__dirname, '..', '..', 'tests', 'fixtures', 'tricky-titles.json');

const TITLES: string[] = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8')).titles.map(
  (row: { title: string }) => row.title
);

/**
 * Re-derived from frontend/src/utils/songSlug.ts rather than imported: an
 * independent copy makes this a contract test, so a change to the real slug
 * function shows up here as a failure instead of silently moving both sides.
 */
function toSongSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const CATALOG = TITLES.map((title) => ({
  title,
  default_key: 'c',
  format: 'standard',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
  composer: 'Test Composer',
}));

/** Titles seen on POST /api/v2/generate, in request order. */
async function installMocks(page: Page, generated: string[]) {
  await page.route('**/api/v2/catalog**', (route) =>
    route.fulfill({ json: { songs: CATALOG, total: CATALOG.length } })
  );
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: CATALOG, total: CATALOG.length, limit: 200, offset: 0 } })
  );
  await page.route('**/api/v2/generate', (route) => {
    const body = route.request().postDataJSON?.() as { song?: string } | undefined;
    if (body?.song) generated.push(body.song);
    return route.fulfill({ json: { url: '/e2e-mock.pdf', cached: true, generation_time_ms: 1 } });
  });
  await page.route('**/e2e-mock.pdf', (route) =>
    route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' })
  );
}

test('every tricky title produces a distinct, non-empty web slug', () => {
  const seen = new Map<string, string>();
  for (const title of TITLES) {
    const slug = toSongSlug(title);
    expect(slug, `${title} slugified to an empty string`).not.toBe('');
    expect(
      seen.has(slug),
      `slug collision: "${title}" and "${seen.get(slug)}" both slugify to "${slug}"`
    ).toBe(false);
    seen.set(slug, title);
  }
});

for (const title of TITLES) {
  const slug = toSongSlug(title);

  test(`opens by slug and renders: ${title}`, async ({ page }) => {
    const generated: string[] = [];
    await installMocks(page, generated);

    await page.goto(`/song/${slug}`);

    // The viewer must render the PDF, not fall into the error/Retry state.
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);

    // The contract: the lossy slug resolved back to the exact original title.
    expect(generated.length, `no generate request for "${title}"`).toBeGreaterThan(0);
    expect(generated[0]).toBe(title);
  });
}

test('opening from Browse sends the exact title (accented case)', async ({ page }) => {
  const ACCENTED = 'Água de Beber (Water to Drink)';
  test.skip(!TITLES.includes(ACCENTED), 'fixture no longer carries the accented case');

  const generated: string[] = [];
  await installMocks(page, generated);

  await page.goto('/browse');
  const card = page.getByRole('heading', { name: ACCENTED });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();

  await expect(page).toHaveURL(new RegExp(`/song/${toSongSlug(ACCENTED)}$`));
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 20_000 });
  expect(generated[0]).toBe(ACCENTED);
});
