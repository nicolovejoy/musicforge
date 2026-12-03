import { test, expect, type Locator, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');
const LONG_TITLE = 'Água de Beber (Water to Drink)';

async function installMocks(page: Page) {
  await page.route('**/api/v2/catalog**', (route) =>
    route.fulfill({ json: { songs: [], total: 0 } })
  );
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [], total: 0, limit: 50, offset: 0 } })
  );
  await page.route('**/api/v2/chart-options-registry', (route) =>
    route.fulfill({
      json: {
        options: [
          { name: 'lyricsLanguage', category: 'language', type: 'choice', description: 'Specify lyrics language' },
          { name: 'alternateChords', category: 'chords', type: 'choice', description: 'Choose a different set of chords' },
        ],
        choices: [
          { option: 'lyricsLanguage', name: 'english', description: 'English' },
          { option: 'lyricsLanguage', name: 'french', description: 'French' },
          { option: 'alternateChords', name: 'simple', description: 'Simple Chords' },
          { option: 'alternateChords', name: 'newreal', description: 'New (Sher Music) Real Book Chords' },
        ],
      },
    })
  );
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } })
  );
  await page.route('**/e2e-mock.pdf', (route) =>
    route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' })
  );
}

async function rowMetrics(title: Locator) {
  return title.evaluate((element) => {
    const style = getComputedStyle(element);
    const row = element.parentElement?.parentElement?.parentElement;
    if (!row) throw new Error('Setlist row geometry was not found');
    const range = document.createRange();
    range.selectNodeContents(element);
    const textBounds = range.getBoundingClientRect();
    const bounds = element.getBoundingClientRect();
    const rowStyle = getComputedStyle(row);
    return {
      clientHeight: element.clientHeight,
      clientWidth: element.clientWidth,
      lineHeight: Number.parseFloat(style.lineHeight),
      rowHeight: row.getBoundingClientRect().height,
      scrollWidth: element.scrollWidth,
      textOverflow: style.textOverflow,
      whiteSpace: style.whiteSpace,
      top: bounds.top,
      bottom: bounds.bottom,
      textLeft: textBounds.left,
      textRight: textBounds.right,
      left: bounds.left,
      right: bounds.right,
      rowPadding: Number.parseFloat(rowStyle.paddingTop) + Number.parseFloat(rowStyle.paddingBottom),
      rowBorder: Number.parseFloat(rowStyle.borderTopWidth) + Number.parseFloat(rowStyle.borderBottomWidth),
      controlHeight: Math.max(...Array.from(row.querySelectorAll('button'), button => button.getBoundingClientRect().height)),
    };
  });
}

for (const viewport of [
  { width: 768, height: 1024, label: 'tablet portrait' },
  { width: 1280, height: 800, label: 'desktop' },
]) {
  test(`full setlist title stays readable and long chips wrap at ${viewport.label}`, async ({ page }) => {
    await installMocks(page);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/e2e/setlist-row-layout');

    const longTitle = page.getByText(LONG_TITLE, { exact: true });
    await expect(longTitle).toBeVisible();
    // #585: chips show a short label but carry the full text in title/aria-label.
    // The short label is painted aria-hidden; the full text rides in an
    // sr-only span inside the same chip, so the chip's text content (what a
    // screen reader reads) is the full description.
    const chordsChip = page.locator('[title="New (Sher Music) Real Book Chords"]').first();
    await expect(chordsChip.getByText('Sher', { exact: true })).toBeVisible();
    await expect(chordsChip.getByText('New (Sher Music) Real Book Chords', { exact: true })).toHaveClass(/sr-only/);
    const presetChip = page.locator('[title="singer preset: Astrud Gilberto Key (Am)"]').first();
    await expect(presetChip.getByText('Astrud Gilberto (Am)', { exact: true })).toBeVisible();
    await expect(presetChip.getByText('singer preset: Astrud Gilberto Key (Am)', { exact: true })).toHaveClass(/sr-only/);
    await expect(page.getByRole('button', { name: 'Tempo 164 bpm' }).first()).toBeVisible();
    await expect(page.getByText('Am', { exact: true }).first()).toBeVisible();

    const long = await rowMetrics(longTitle);
    expect(long.clientHeight).toBeLessThanOrEqual(long.lineHeight + 1);
    expect(long.scrollWidth).toBeLessThanOrEqual(long.clientWidth + 1);
    expect(long.textOverflow).not.toBe('ellipsis');
    expect(long.textLeft).toBeGreaterThanOrEqual(long.left - 1);
    expect(long.textRight).toBeLessThanOrEqual(long.right + 1);
    const chip = await page.getByText('French', { exact: true }).first().boundingBox();
    expect(chip!.y).toBeGreaterThanOrEqual(long.bottom - 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    await test.info().attach(`setlist-rows-${viewport.width}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });

  test(`plain rows and short overrides stay one line at ${viewport.label}`, async ({ page }) => {
    await installMocks(page);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/e2e/setlist-row-layout');
    await expect(page.getByText('French', { exact: true }).last()).toBeVisible();
    for (const title of ['Água de Beber — plain row', 'Samba']) {
      const metrics = await rowMetrics(page.getByText(title, { exact: true }));
      expect(metrics.clientHeight).toBeLessThanOrEqual(metrics.lineHeight + 1);
      expect(metrics.rowHeight).toBeLessThanOrEqual(Math.max(metrics.lineHeight, metrics.controlHeight) + metrics.rowPadding + metrics.rowBorder + 1);
    }
    const compact = await rowMetrics(page.getByText('Samba', { exact: true }));
    const chip = await page.getByText('French', { exact: true }).last().boundingBox();
    expect(chip!.y).toBeLessThan(compact.bottom);
    expect(chip!.y + chip!.height).toBeGreaterThan(compact.top);
  });
}

// #754: Spin lives in the sticky filter bar, so it is reachable from the
// bottom of a long setlist.
for (const viewport of [
  { width: 390, height: 844 },
  { width: 1180, height: 820 },
]) {
  test(`Spin stays reachable after scrolling a long setlist at ${viewport.width}`, async ({ page }) => {
    await installMocks(page);
    await page.setViewportSize(viewport);
    await page.goto('/e2e/setlist-row-layout-long');
    const filter = page.getByLabel('Filter this setlist');
    await expect(filter).toBeVisible();
    const scrolled = await page.evaluate(() => {
      const root = document.getElementById('root')!;
      root.scrollTop = root.scrollHeight;
      return root.scrollTop;
    });
    expect(scrolled).toBeGreaterThan(viewport.height);
    await expect(page.locator('h1')).not.toBeInViewport();
    const spin = page.getByRole('button', { name: 'Spin' });
    await expect(spin).toBeInViewport();
    await spin.click();
    expect(await page.evaluate(() => (window as unknown as { __spun?: number }).__spun)).toBe(1);
    const bar = filter.locator('xpath=ancestor::div[contains(@class,"sticky")]');
    const barMetrics = await bar.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, right: el.getBoundingClientRect().right }));
    expect(barMetrics.scrollWidth).toBeLessThanOrEqual(barMetrics.clientWidth);
    expect(barMetrics.right).toBeLessThanOrEqual(viewport.width);
    if (viewport.width === 390) {
      const box = await filter.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(160);
      const spinBox = await spin.boundingBox();
      expect(spinBox!.x + spinBox!.width).toBeLessThanOrEqual(viewport.width);
    }
  });
}

// #756: at 390px the title row's actions overflowed #root by ~55px. Below sm
// they fold into one ⋯ menu; from sm up the row is unchanged. The hermetic
// setlist is owned by the e2e user and shared with no band, so Transfer is
// not offered.
const TITLE_ACTIONS = ['Share', 'Save this setlist for offline use', 'Print', 'Export', 'Copy Link'];

test('the setlist title row fits 390px and every action is in the ⋯ menu', async ({ page }) => {
  await installMocks(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/e2e/setlist-row-layout-long');
  await expect(page.locator('h1')).toBeVisible();
  const rootWidths = () => page.evaluate(() => {
    const root = document.getElementById('root')!;
    return { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth };
  });
  const closed = await rootWidths();
  expect(closed.scrollWidth).toBe(closed.clientWidth);
  for (const name of TITLE_ACTIONS) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);

  const more = page.getByRole('button', { name: 'Setlist actions' });
  await expect(more).toHaveAttribute('aria-haspopup', 'menu');
  await more.click();
  const menu = page.locator('[data-setlist-actions-menu]');
  for (const name of TITLE_ACTIONS) await expect(menu.getByRole('button', { name, exact: true })).toBeVisible();
  const open = await rootWidths();
  expect(open.scrollWidth).toBe(open.clientWidth);
  const box = await menu.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);

  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  await expect(page).toHaveURL(/\/e2e\/setlist-row-layout-long$/);
});

test('the setlist title row keeps its inline buttons at 1280', async ({ page }) => {
  await installMocks(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/e2e/setlist-row-layout-long');
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Setlist actions' })).toHaveCount(0);
  for (const name of TITLE_ACTIONS) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
});
