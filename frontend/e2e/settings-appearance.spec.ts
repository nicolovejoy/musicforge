import { test, expect, type Page } from '@playwright/test';

/**
 * #563: Settings → Chart Viewing Options → Appearance. Choosing Studio paints the shell at once, and a
 * reload comes back Studio with no Paper frame first: index.html stamps the
 * stored value in <head>, before the body exists, and main.tsx repaints it.
 *
 * Hermetic, same seam as smoke.spec.ts: `vite --mode e2e` mocks auth and the
 * profile, so only `/api/*` needs stubbing.
 */

const SONG = {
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
    route.fulfill({ json: { songs: [SONG], total: 1 } })
  );
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [SONG], total: 1, limit: 50, offset: 0 } })
  );
}

/** Record the <html> data-theme at the moment <body> is first inserted, every load. */
async function recordThemeAtBody(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __themeAtBody?: string | null };
    const take = () => {
      if (w.__themeAtBody !== undefined || !document.body) return false;
      w.__themeAtBody = document.documentElement.getAttribute('data-theme');
      return true;
    };
    if (take()) return;
    const observer = new MutationObserver(() => { if (take()) observer.disconnect(); });
    observer.observe(document, { childList: true, subtree: true });
  });
}

/** Appearance lives in the Chart Viewing Options sheet; it closes on every reload. */
async function openChartViewingOptions(page: Page) {
  await page.getByRole('button', { name: /^Chart Viewing Options/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Chart Viewing Options' });
  await expect(sheet).toBeVisible();
  return sheet.getByRole('radiogroup', { name: 'Appearance' });
}

const themeAtBody = (page: Page) =>
  page.evaluate(() => (window as unknown as { __themeAtBody?: string | null }).__themeAtBody);

test('choosing Studio paints at once and survives a reload with no Paper frame', async ({ page }) => {
  await installMocks(page);
  await recordThemeAtBody(page);
  await page.goto('/settings');

  const group = await openChartViewingOptions(page);
  await expect(group).toBeVisible();
  await expect(group.getByRole('radio')).toHaveText(['Paper', 'Studio', 'System']);
  await expect(group.getByRole('radio', { name: 'Paper' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await themeAtBody(page)).toBe('light');

  await group.getByRole('radio', { name: 'Studio' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(group.getByRole('radio', { name: 'Studio' })).toHaveAttribute('aria-checked', 'true');
  // The shell's own ground and ink, not just the attribute.
  const shell = page.locator('#root > div').first();
  await expect(shell).toHaveCSS('background-color', 'rgb(20, 17, 14)');
  await expect(shell).toHaveCSS('color', 'rgb(250, 247, 241)');
  // A device preference: localStorage, nothing else.
  expect(await page.evaluate(() => localStorage.getItem('mf.appearance'))).toBe('dark');

  await page.reload();
  const reloaded = await openChartViewingOptions(page);
  await expect(reloaded).toBeVisible();
  // Studio was already on <html> when the body first appeared: no Paper frame.
  expect(await themeAtBody(page)).toBe('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(shell).toHaveCSS('background-color', 'rgb(20, 17, 14)');
  await expect(reloaded.getByRole('radio', { name: 'Studio' })).toHaveAttribute('aria-checked', 'true');

  // Back to Paper, at once and after a reload.
  await reloaded.getByRole('radio', { name: 'Paper' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  expect(await themeAtBody(page)).toBe('light');
  await expect(shell).toHaveCSS('background-color', 'rgb(247, 244, 238)');
});

test('System follows the OS appearance live', async ({ page }) => {
  await installMocks(page);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/settings');
  const group = await openChartViewingOptions(page);
  await group.getByRole('radio', { name: 'System' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  // Choosing Paper stops the following.
  await group.getByRole('radio', { name: 'Paper' }).click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(200);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});
