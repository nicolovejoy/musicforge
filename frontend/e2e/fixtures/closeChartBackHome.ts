import { expect, type Page } from '@playwright/test';

/**
 * Close the open chart with Escape and wait for the URL to read Home (`/`). Shared by the Home specs
 * (home-wide, home-narrow, home-browse-address).
 *
 * Waits for the viewer chrome first: an Escape pressed while the chart is still loading has nothing to close
 * yet. One press is enough: an earlier version pressed again if the chart was still open; measured over 30
 * closes in WebKit (--repeat-each=5) and 6 in Edge, that second press never fired, so it was dropped.
 */
export async function closeChartBackHome(page: Page) {
  await expect(page.getByRole('button', { name: 'Chart Options' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/$/);
}
