import { test, expect, type Page } from '@playwright/test';

/**
 * #580 — the sign-up consent gate stands in front of the app.
 *
 * Hermetic, same seam as smoke.spec.ts: `vite --mode e2e` mocks auth and the
 * profile; a spec seeds `localStorage['e2e-profile-overrides']` before load.
 * The seam's default profile carries the current terms version, so every other
 * spec runs past the gate; here `acceptedTermsVersion` is nulled (a person
 * never asked) or set to a stale value (a renewal).
 */

async function seed(page: Page, overrides: Record<string, unknown>) {
  await page.addInitScript(
    (o) => localStorage.setItem('e2e-profile-overrides', JSON.stringify(o)),
    overrides,
  );
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [], total: 0 } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [], total: 0, limit: 50, offset: 0 } }),
  );
}

test.describe('consent gate', () => {
  test('a new person agrees and reaches the app', async ({ page }) => {
    await seed(page, { acceptedTermsVersion: null });
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Before you play' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Forge Songs' })).toHaveCount(0);

    const agree = page.getByRole('button', { name: 'Agree and continue' });
    await expect(agree).toBeDisabled();
    // A way out for someone on the wrong account (not clicked: auth is a seam here).
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();

    await page.getByLabel('A web search').check({ force: true });
    await expect(agree).toBeEnabled();
    await agree.click();

    await expect(page.getByRole('link', { name: 'Forge Songs' })).toBeVisible();
  });

  test('the terms read in the public shell, and its back link returns to the gate', async ({ page }) => {
    await seed(page, { acceptedTermsVersion: null });
    await page.goto('/');

    await page.getByRole('link', { name: 'Read the terms and privacy notes' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Terms and privacy' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Before you play' })).toHaveCount(0);
    // The light shell, not the app: no TopNav around the page.
    await expect(page.getByRole('link', { name: 'Forge Songs' })).toHaveCount(0);

    await page.getByRole('link', { name: '← Back to the app' }).click();
    await expect(page.getByRole('heading', { name: 'Before you play' })).toBeVisible();
  });

  test('a person on an older terms version renews with one click', async ({ page }) => {
    await seed(page, { acceptedTermsVersion: '0' });
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Our terms changed' })).toBeVisible();
    await page.getByRole('button', { name: 'Agree and continue' }).click();

    await expect(page.getByRole('link', { name: 'Forge Songs' })).toBeVisible();
  });
});
