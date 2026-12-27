import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * The Setlists page's rows hold at 390 px, at the default text size and at a large one: a long setlist
 * name is cut with an ellipsis on one line instead of wrapping into the row below, the "Updated" date
 * and the group badge stay inside the row's text button and never paint over the action icons, no row
 * spills out of itself or onto the next, and nothing scrolls sideways. A row may grow with large text
 * (min-h-[60px]); at the default size the short `Gig` row is exactly the 60 px it was. At the default
 * size every date reads whole; at a large size the badge gives way first and the date is cut only if
 * it must be.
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

async function openSeeded(page: Page, largeText: boolean) {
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
  // A row is the ruled div inside a section's list; its first child is the text button.
  const rows = page.locator('main section > div > div');
  await expect(rows).toHaveCount(4);
  await expect(page.getByText(SHARED_NAME)).toBeVisible();
  return rows;
}

function rowFor(rows: Locator, page: Page, name: string): Locator {
  return rows.filter({ has: page.getByText(name, { exact: true }) });
}

/** Every element inside the row lies inside the row's box. */
async function expectDescendantsInRow(row: Locator, rowBox: Box, name: string) {
  const descendants = row.locator('*');
  const count = await descendants.count();
  for (let i = 0; i < count; i++) {
    const d = descendants.nth(i);
    const b = await d.boundingBox();
    if (!b) continue; // display: none
    const tag = await d.evaluate((el) => `${el.tagName.toLowerCase()}.${el.className?.toString?.().slice(0, 40) ?? ''}`);
    expectInside(b, rowBox, `"${name}" row, descendant ${i} (${tag})`);
  }
}

/**
 * The text column: the date (and the badge, when there is one) lie inside the text button, the date is
 * one line, and the button ends at or before the action group that follows it, so no text paints over
 * an icon. Returns the measured boxes for the report line.
 */
async function expectTextColumnHolds(row: Locator, name: string, withBadge: boolean) {
  const button = row.locator('button').first();
  const buttonBox = await box(button);
  const actions = button.locator('xpath=following-sibling::*[1]');
  const actionsBox = await box(actions);
  expect(buttonBox.x + buttonBox.width, `"${name}": text button ends before the actions begin`).toBeLessThanOrEqual(actionsBox.x + TOLERANCE);

  const date = row.getByText(/^Updated /);
  const dateBox = await box(date);
  expectInside(dateBox, buttonBox, `"${name}": date inside the text button`);
  const dateInfo = await date.evaluate((el) => ({
    height: el.getBoundingClientRect().height,
    lineHeight: parseFloat(getComputedStyle(el).lineHeight),
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(dateInfo.height, `"${name}": date is one line`).toBeLessThan(1.6 * dateInfo.lineHeight);

  let badgeBox: Box | null = null;
  if (withBadge) {
    const badgeText = row.getByText(/^Shared with /);
    await expect(badgeText).toHaveText('Shared with House Party Band');
    const badge = badgeText.locator('xpath=..');
    badgeBox = await box(badge);
    expectInside(badgeBox, buttonBox, `"${name}": badge inside the text button`);
    expectInside(await box(badgeText), badgeBox, `"${name}": badge text inside the badge`);
  }
  return { buttonBox, dateBox, dateInfo, badgeBox, actionsBox };
}

for (const [label, largeText] of [['default text size', false], ['large text (html font-size 150%)', true]] as const) {
  test(`rows hold at 390 px, ${label}`, async ({ page }) => {
    const rows = await openSeeded(page, largeText);

    const names = [SHARED_NAME, UNSHARED_NAME, SHORT_NAME, NOT_OWNED_NAME];
    const longOwned = new Set([SHARED_NAME, UNSHARED_NAME]);
    const rowBoxes: { name: string; box: Box }[] = [];
    const measured: string[] = [];

    for (const name of names) {
      const row = rowFor(rows, page, name);
      await expect(row).toHaveCount(1);
      const rowBox = await box(row);
      rowBoxes.push({ name, box: rowBox });

      // Every descendant lies inside the row.
      await expectDescendantsInRow(row, rowBox, name);

      // The name is one line.
      const nameEl = row.getByText(name, { exact: true });
      const { height, lineHeight, clipped } = await nameEl.evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        lineHeight: parseFloat(getComputedStyle(el).lineHeight),
        clipped: el.scrollWidth > el.clientWidth,
      }));
      expect(height, `"${name}": name height ${height} vs line height ${lineHeight}`).toBeLessThan(1.6 * lineHeight);

      // A long owned name is cut, not wrapped.
      if (longOwned.has(name)) expect(clipped, `"${name}" is cut with an ellipsis`).toBe(true);

      // Date and badge stay inside the text button; the button stops short of the icons.
      const col = await expectTextColumnHolds(row, name, name === SHARED_NAME);
      // At the default size every date reads whole (not cut).
      if (!largeText) expect(col.dateInfo.scrollWidth, `"${name}": date reads whole`).toBeLessThanOrEqual(col.dateInfo.clientWidth);
      // The badge is still there, with room for some of its text.
      if (name === SHARED_NAME && !largeText) expect(col.badgeBox!.width, 'badge is visible').toBeGreaterThan(20);
      measured.push(`${name.slice(0, 12)}: row ${rowBox.height} button ${col.buttonBox.width} date ${col.dateBox.width}${col.badgeBox ? ` badge ${col.badgeBox.width}` : ''}`);
    }

    // Consecutive rows do not overlap (page order is Mine, then Shared with me).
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
    test.info().annotations.push({ type: 'measured', description: measured.join(' | ') });
  });
}

test('the delete confirmation keeps the text column clear of Delete and Cancel, at large text', async ({ page }) => {
  const rows = await openSeeded(page, true);
  const row = rowFor(rows, page, SHARED_NAME);
  await row.getByRole('button', { name: 'Delete setlist' }).click();
  await expect(row.getByRole('button', { name: 'Cancel' })).toBeVisible();
  const rowBox = await box(row);
  await expectDescendantsInRow(row, rowBox, SHARED_NAME);
  await expectTextColumnHolds(row, SHARED_NAME, true);
});
