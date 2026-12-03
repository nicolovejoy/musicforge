import { test, expect, type Page } from '@playwright/test';

/**
 * Home's Bands section: each band is a button (44 px tall, in the setlist cards'
 * family), wrapping in a row under the heading, with "Manage bands" on the right.
 * The cards must wrap without any sideways overflow at every width, including
 * exactly 1024 px, where wide Home's launcher pane is only 392 px.
 *
 * The e2e seam reads no Firestore, so the bands are seeded through
 * `localStorage['e2e-groups']` (src/e2e/seam.ts). Hermetic, same mocks as
 * home-launcher.spec.ts.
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

// Long names on purpose: one that cannot fit a 392 px pane on one line next to another.
const BANDS = [
  { id: 'g1', name: 'Eric & Nico' },
  { id: 'g2', name: 'Friday Band' },
  { id: 'g3', name: 'Nico Solo' },
  { id: 'g4', name: 'The Thursday Night Rehearsal Orchestra and Choir of the Valley' },
];

async function open(page: Page, width: number, bands = BANDS) {
  await page.route('https://e2e.local/**', (route) => route.abort());
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [LUSH_LIFE], total: 1 } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [LUSH_LIFE], total: 1, limit: 50, offset: 0 } }));
  await page.addInitScript((b) => localStorage.setItem('e2e-groups', JSON.stringify(b)), bands);
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/');
  await expect(page.getByLabel('Search the catalog')).toBeVisible();
}

const section = (page: Page) => page.getByRole('region', { name: 'Bands' });

for (const width of [390, 640, 1024, 1180, 1440]) {
  test(`at ${width}: every band is a 44 px button inside the section, wrapping with no sideways overflow`, async ({ page }) => {
    await open(page, width);
    const bands = section(page);
    await expect(bands.getByRole('button', { name: 'Manage bands' })).toBeVisible();
    for (const b of BANDS) await expect(bands.getByRole('button', { name: b.name })).toBeVisible();

    const box = (await bands.boundingBox())!;
    for (const b of BANDS) {
      const card = (await bands.getByRole('button', { name: b.name }).boundingBox())!;
      expect(card.height, `${b.name} height`).toBeGreaterThanOrEqual(44);
      expect(card.x, `${b.name} left`).toBeGreaterThanOrEqual(box.x - 1);
      expect(card.x + card.width, `${b.name} right`).toBeLessThanOrEqual(box.x + box.width + 1);
    }
    // "Manage bands" stays at the right of the heading's row.
    const manage = (await bands.getByRole('button', { name: 'Manage bands' }).boundingBox())!;
    expect(manage.x + manage.width).toBeGreaterThan(box.x + box.width - 8);
    // Nothing scrolls sideways: the page, and the section itself.
    const overflow = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    expect(overflow.page).toBe(false);
    expect(await bands.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  });
}

test('a band button opens the same Bands sheet as Manage bands', async ({ page }) => {
  await open(page, 390);
  await section(page).getByRole('button', { name: 'Friday Band' }).click();
  await expect(page.getByRole('dialog', { name: 'Bands' })).toBeVisible();
});

test('with no bands there are no cards, and the link reads Start or join a band', async ({ page }) => {
  await open(page, 390, []);
  const bands = section(page);
  await expect(bands.getByRole('button')).toHaveCount(1);
  await bands.getByRole('button', { name: 'Start or join a band' }).click();
  await expect(page.getByRole('dialog', { name: 'Bands' })).toBeVisible();
});
