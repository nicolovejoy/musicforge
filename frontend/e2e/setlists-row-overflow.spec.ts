import { test, expect, type Locator } from '@playwright/test';

/**
 * The Setlists page's rows hold at 390 px, at the default text size and at a large one: a long setlist
 * name is cut with an ellipsis on one line instead of wrapping into the row below, the "Updated" date
 * reads whole, the group badge stays inside its box, no row spills out of itself or onto the next, and
 * nothing scrolls sideways. A row may grow with large text (min-h-[60px]); at the default size the short
 * `Gig` row is exactly the 60 px it was.
 *
 * The rows are the real SetlistManager on the real /setlists page: `e2e-setlists` and `e2e-groups` in
 * localStorage seed the list the e2e seam otherwise leaves empty (src/e2e/setlistsFixture.ts).
 */

const SHARED_NAME = 'Piano House Party final or nearly so';
const UNSHARED_NAME = 'Trumpet and flugelhorn tunes';
const SHORT_NAME = 'Gig';
const NOT_OWNED_NAME = 'A setlist somebody else made with a very long name indeed';

const TOLERANCE = 1;

type Box = { x: number; y: number; width: number; height: number };

function expectInside(inner: Box, outer: Box, what: string) {
  expect(inner.x, `${what}: left edge`).toBeGreaterThanOrEqual(outer.x - TOLERANCE);
  expect(inner.y, `${what}: top edge`).toBeGreaterThanOrEqual(outer.y - TOLERANCE);
  expect(inner.x + inner.width, `${what}: right edge`).toBeLessThanOrEqual(outer.x + outer.width + TOLERANCE);
  expect(inner.y + inner.height, `${what}: bottom edge`).toBeLessThanOrEqual(outer.y + outer.height + TOLERANCE);
}

async function box(locator: Locator): Promise<Box> {
  const b = await locator.boundingBox();
  expect(b, 'element has a box').not.toBeNull();
  return b!;
}

for (const [label, largeText] of [['default text size', false], ['large text (html font-size 150%)', true]] as const) {
  test(`rows hold at 390 px, ${label}`, async ({ page }) => {
    await page.route('https://e2e.local/**', (route) => route.abort());
    await page.addInitScript(() => {
      localStorage.setItem('e2e-groups', JSON.stringify([{ id: 'g-house', name: 'House Party Band' }]));
      localStorage.setItem('e2e-setlists', JSON.stringify([
        { id: 's-shared', name: 'Piano House Party final or nearly so', groupId: 'g-house', updatedAt: '2026-12-27T12:00:00Z' },
        { id: 's-unshared', name: 'Trumpet and flugelhorn tunes', updatedAt: '2026-12-27T12:00:00Z' },
        { id: 's-short', name: 'Gig', updatedAt: '2026-12-27T12:00:00Z' },
        { id: 's-theirs', name: 'A setlist somebody else made with a very long name indeed', owned: false, updatedAt: '2026-12-27T12:00:00Z' },
      ]));
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/setlists');
    if (largeText) await page.addStyleTag({ content: 'html{font-size:150%}' });

    // A row is the ruled div inside a section's list; its own text button holds the name, date and badge.
    const rows = page.locator('main section > div > div');
    await expect(rows).toHaveCount(4);
    await expect(page.getByText(SHARED_NAME)).toBeVisible();

    const names = [SHARED_NAME, UNSHARED_NAME, SHORT_NAME, NOT_OWNED_NAME];
    const longOwned = new Set([SHARED_NAME, UNSHARED_NAME]);
    const rowBoxes: { name: string; box: Box }[] = [];

    for (const name of names) {
      const row = rows.filter({ has: page.getByText(name, { exact: true }) });
      await expect(row).toHaveCount(1);
      const rowBox = await box(row);
      rowBoxes.push({ name, box: rowBox });

      // 1. Every descendant lies inside the row.
      const descendants = row.locator('*');
      const count = await descendants.count();
      for (let i = 0; i < count; i++) {
        const d = descendants.nth(i);
        const b = await d.boundingBox();
        if (!b) continue; // display: none
        const tag = await d.evaluate((el) => `${el.tagName.toLowerCase()}.${el.className?.toString?.().slice(0, 40) ?? ''}`);
        expectInside(b, rowBox, `"${name}" row, descendant ${i} (${tag})`);
      }

      // 3. The name is one line.
      const nameEl = row.getByText(name, { exact: true });
      const { height, lineHeight, clipped } = await nameEl.evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        lineHeight: parseFloat(getComputedStyle(el).lineHeight),
        clipped: el.scrollWidth > el.clientWidth,
      }));
      expect(height, `"${name}": name height ${height} vs line height ${lineHeight}`).toBeLessThan(1.6 * lineHeight);

      // 4. A long owned name is cut, not wrapped.
      if (longOwned.has(name)) expect(clipped, `"${name}" is cut with an ellipsis`).toBe(true);

      // 5. The date is one line and reads whole.
      const date = row.getByText(/^Updated /);
      const dateInfo = await date.evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        lineHeight: parseFloat(getComputedStyle(el).lineHeight),
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
      expect(dateInfo.height, `"${name}": date height`).toBeLessThan(1.6 * dateInfo.lineHeight);
      expect(dateInfo.scrollWidth, `"${name}": date reads whole`).toBeLessThanOrEqual(dateInfo.clientWidth);

      // 6. The badge's text stays inside the badge's box.
      if (name === SHARED_NAME) {
        const badgeText = row.getByText(/^Shared with /);
        await expect(badgeText).toHaveText('Shared with House Party Band');
        const badge = badgeText.locator('xpath=..');
        expectInside(await box(badgeText), await box(badge), 'badge text inside badge');
        expectInside(await box(badge), rowBox, 'badge inside row');
      }
    }

    // 2. Consecutive rows do not overlap (document order is Mine, then Shared with me).
    const inPageOrder = [...rowBoxes].sort((a, b) => a.box.y - b.box.y);
    for (let i = 1; i < inPageOrder.length; i++) {
      const prev = inPageOrder[i - 1];
      const next = inPageOrder[i];
      expect(next.box.y, `"${next.name}" starts below "${prev.name}"`).toBeGreaterThanOrEqual(prev.box.y + prev.box.height - TOLERANCE);
    }

    // The page does not scroll sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    // At the default size the short row is the 60 px it always was.
    if (!largeText) {
      const gig = rowBoxes.find((r) => r.name === SHORT_NAME)!;
      expect(Math.abs(gig.box.height - 60), `Gig row height ${gig.box.height}`).toBeLessThanOrEqual(TOLERANCE);
    }

    console.log(`[setlists-row-overflow ${label}] ${rowBoxes.map((r) => `${r.name.slice(0, 12)}=${r.box.height}`).join(' | ')}`);
  });
}
