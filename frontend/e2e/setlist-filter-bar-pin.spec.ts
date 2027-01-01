import { test, expect, type Page } from '@playwright/test';

/**
 * The open setlist's filter bar pins directly under the menu bar once the list scrolls: its top edge
 * meets the menu bar's bottom edge, with no gap for a row to show through and no overlap. Measured at a
 * phone, a tablet in portrait and a desktop width, on the real SetlistViewer with 40 rows
 * (/e2e/setlist-row-layout-long) under the real menu bar.
 */

async function installMocks(page: Page) {
  await page.route('https://e2e.local/**', (route) => route.abort());
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [], total: 0 } }));
  await page.route('**/api/v2/songs?**', (route) => route.fulfill({ json: { songs: [], total: 0, limit: 50, offset: 0 } }));
  await page.route('**/api/v2/chart-options-registry', (route) => route.fulfill({ json: { options: [], choices: [] } }));
  await page.route('**/api/v2/generate', (route) => route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } }));
  await page.route('**/e2e-mock.pdf', (route) => route.abort());
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
]) {
  test(`at ${viewport.width} x ${viewport.height} the pinned filter bar's top meets the menu bar's bottom`, async ({ page }) => {
    await installMocks(page);
    await page.setViewportSize(viewport);
    await page.goto('/e2e/setlist-row-layout-long');

    const filter = page.getByLabel('Filter this setlist');
    await expect(filter).toBeVisible();
    const bar = filter.locator('xpath=ancestor::div[contains(@class,"sticky")]');
    const nav = page.locator('[data-app-nav]');
    await expect(nav).toBeVisible();

    // Before any scroll the bar sits in the page's flow, below the title: not pinned yet.
    const restingTop = (await bar.boundingBox())!.y;

    // Scroll far enough that the bar has left its resting place and is pinned, with rows still below it.
    const scrolled = await page.evaluate(() => {
      const root = document.getElementById('root')!;
      root.scrollTop = Math.floor((root.scrollHeight - root.clientHeight) / 2);
      return root.scrollTop;
    });
    expect(scrolled, 'the setlist is long enough to scroll').toBeGreaterThan(restingTop);

    const navBox = (await nav.boundingBox())!;
    const barBox = (await bar.boundingBox())!;
    const navBottom = navBox.y + navBox.height;
    console.log(`[setlist-filter-bar-pin ${viewport.width}] menu bar bottom=${navBottom} filter bar top=${barBox.y}`);
    expect(Math.abs(barBox.y - navBottom), `filter bar top ${barBox.y} against menu bar bottom ${navBottom}`).toBeLessThanOrEqual(1);
    await expect(filter).toBeInViewport();
  });
}
