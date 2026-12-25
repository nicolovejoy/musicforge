import { test, expect } from '@playwright/test';

/**
 * Tom's feedback T5: the browser's Back button from the SongForge editor saves
 * and returns to the drafts list. Opening the editor adds one history entry on
 * the same address (/songforge), so the next Back leaves SongForge as it did
 * before. The Drive seam (`e2e-drive-seed`) takes the first write, as in
 * barstock-pickup-word.spec.ts; the catalog is mocked empty.
 */

test('browser Back from a new draft saves it and shows the drafts; a second Back reaches Home', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
  });
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [], total: 0 } }));
  await page.route('**/api/v2/songs?**', (route) => route.fulfill({ json: { songs: [], total: 0, limit: 50, offset: 0 } }));

  await page.goto('/');
  await page.goto('/songforge');
  await page.getByRole('button', { name: /New Draft/ }).first().click();
  const editor = page.getByPlaceholder(/Title: My Song/);
  await expect(editor).toBeVisible();
  const text = await editor.inputValue();
  await editor.fill(text.replace('Title:', 'Title: Back Button Tune'));

  await page.goBack();
  await expect(editor).toHaveCount(0);
  await expect(page).toHaveURL(/\/songforge$/);
  await expect(page.getByText('Back Button Tune')).toBeVisible();

  await page.goBack();
  await expect(page).not.toHaveURL(/\/songforge/);
  await expect(page).toHaveURL(/\/$/);
});
