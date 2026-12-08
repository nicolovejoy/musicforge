import { test, expect } from '@playwright/test';

/**
 * The Setlists page header is one line on a phone: the "Setlists" title at the
 * left, "New" and "Import setlist" at the right, sharing one top/bottom band,
 * nothing scrolling sideways. "Import setlist" is the page's own (setlist files),
 * found in `main`: the menu bar has an "Import" of its own (a PDF or MusicXML
 * chart), a different name. "New" keeps the accessible name "Create New Setlist".
 */

for (const width of [375, 390, 1440]) {
  test(`at ${width}: the title, New and Import share one line and nothing overflows`, async ({ page }) => {
    await page.route('https://e2e.local/**', (route) => route.abort());
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/setlists');

    const title = page.getByRole('heading', { name: 'Setlists', level: 2 });
    const create = page.getByRole('button', { name: 'Create New Setlist' });
    const imp = page.locator('main').getByRole('button', { name: 'Import setlist', exact: true });
    await expect(title).toBeVisible();
    await expect(create).toHaveText('New');

    const [t, c, i] = await Promise.all([title.boundingBox(), create.boundingBox(), imp.boundingBox()]);
    const mid = (b: { y: number; height: number }) => b.y + b.height / 2;
    // One band: every vertical centre within a few px of the title's, and the buttons side by side.
    expect(Math.abs(mid(c!) - mid(t!))).toBeLessThanOrEqual(4);
    expect(Math.abs(mid(i!) - mid(t!))).toBeLessThanOrEqual(4);
    expect(c!.x).toBeGreaterThan(t!.x + t!.width - 1);
    expect(i!.x).toBeGreaterThanOrEqual(c!.x + c!.width);
    // Title at the left of the content column, Import's right edge inside the viewport.
    expect(i!.x + i!.width).toBeLessThanOrEqual(width);
    // 44 px tap target below md.
    if (width < 768) {
      expect(c!.height).toBeGreaterThanOrEqual(44);
      expect(i!.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    console.log(`[setlists-header ${width}] title y=${t!.y} h=${t!.height} | New x=${c!.x} y=${c!.y} w=${c!.width} h=${c!.height} | Import x=${i!.x} y=${i!.y} w=${i!.width} h=${i!.height}`);
  });
}

test('the create form replaces the buttons and the title stays', async ({ page }) => {
  await page.route('https://e2e.local/**', (route) => route.abort());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/setlists');
  await page.getByRole('button', { name: 'Create New Setlist' }).click();
  await expect(page.getByRole('heading', { name: 'Setlists', level: 2 })).toBeVisible();
  await expect(page.locator('main').getByRole('button', { name: 'Import setlist', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('New setlist')).toBeVisible();
});
