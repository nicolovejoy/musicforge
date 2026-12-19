import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_OF_ME_CHANGES, ALL_OF_ME_CHANGES_TITLE, EVERY_MORNING_SONG, EVERY_MORNING_TITLE } from './fixtures/barstockSongs';
import { showViewerToolbar, viewerChartClickPoint } from './viewerChrome.js';

/**
 * The song note's quiet mark, in a real browser, in both chart viewers
 * (ruled 2026-12-18): the note never opens by itself; a small round mark stays
 * top left whether the toolbar shows or not; a tap opens the whole note in a
 * card under it; the card closes on a press anywhere else or a song change.
 *
 * Both viewers are reached from the hermetic shared setlist
 * (src/e2e/setlistNoteFixture.ts: All of Me Changes, Every Morning with the
 * owner's note, All of Me Changes), served as BarStock charts for one viewer
 * and as LilyPond charts for the other, whose generate route hands back the
 * mock PDF. Only the middle row carries a note, so the neighbours draw no mark.
 */

const MOCK_PDF = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/mock.pdf');
const SHARED = '/setlist/e2e-setlist-note-shared';
const NOTE = 'from the owner: skip the second chorus';
const SHOTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../test-results/note-mark');

type Viewer = 'pdf' | 'barstock';
const VIEWERS: readonly Viewer[] = ['barstock', 'pdf'];
const SIZES = [[820, 1180], [390, 844]] as const;

async function openRow(page: Page, viewer: Viewer, width: number, height: number, { band = false } = {}) {
  await page.setViewportSize({ width, height });
  // A band in the account puts Share with band in the toolbar: the widest row the fixture draws.
  if (band) await page.addInitScript(() => localStorage.setItem('e2e-groups', JSON.stringify([{ id: 'g1', name: 'Friday Band' }])));
  const format = viewer === 'pdf' ? 'standard' : 'barstock';
  const songs = [ALL_OF_ME_CHANGES, EVERY_MORNING_SONG].map((s) => ({ ...s, format }));
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs, total: songs.length } }));
  await page.route('**/api/v2/songs?**', (route) => route.fulfill({ json: { songs, total: songs.length, limit: 50, offset: 0 } }));
  await page.route('**/api/v2/generate', (route) => route.fulfill({ json: { url: '/note-mark.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/note-mark.pdf', (route) => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }));
  await page.goto(SHARED);
  await page.getByText(EVERY_MORNING_TITLE, { exact: true }).first().click();
  await expect(page.getByTestId(`${viewer}-toolbar`)).toBeVisible();
  await expect(heading(page, viewer)).toHaveText(EVERY_MORNING_TITLE);
  await expect(badge(page)).toBeVisible();
}

const heading = (page: Page, viewer: Viewer) =>
  page.getByTestId(viewer === 'pdf' ? 'pdf-chart-region' : 'barstock-viewer-root').getByRole('heading', { level: 1 });
const badge = (page: Page) => page.getByTestId('song-note-badge');
const mark = (page: Page) => badge(page).getByRole('button', { name: /Tap to read (it|them)/ });
const card = (page: Page) => badge(page).locator('[data-note-card]');
const toolbar = (page: Page) => page.locator('[data-viewer-toolbar]');

/** Bring the toolbar up with a chart click and check it is showing. */
async function showToolbar(page: Page) {
  await showViewerToolbar(page);
  await expect(toolbar(page)).toHaveClass(/opacity-100/);
}

type Rect = { left: number; right: number; top: number; bottom: number };
const meets = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** The boxes of what the toolbar draws (the pill, every button in it, the count
 *  and Close) and of the open card, in one read. */
async function cardAndToolbar(page: Page, viewer: Viewer) {
  return page.evaluate((v) => {
    const rect = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    const bar = document.querySelector('[data-viewer-toolbar]')!;
    const items = [...bar.querySelectorAll('button, [data-testid="' + v + '-toolbar-count"]')]
      .filter((el) => !el.closest('[data-overflow-menu] > div'))
      .map(rect)
      .filter((r) => r.right > r.left);
    return {
      card: rect(document.querySelector('[data-note-card]')!),
      pill: rect(document.querySelector('[data-testid="' + v + '-toolbar-pill"]')!),
      items,
    };
  }, viewer);
}

/** The card opens 8 px below the pill's bottom line, clear of everything the
 *  toolbar draws, and its Close button is what a tap at its centre reaches. */
async function expectCardClearOfToolbar(page: Page, viewer: Viewer) {
  const m = await cardAndToolbar(page, viewer);
  const why = JSON.stringify({ card: m.card, pill: m.pill });
  expect(Math.abs(m.card.top - (m.pill.bottom + 8)), why).toBeLessThanOrEqual(1);
  expect(meets(m.card, m.pill), why).toBe(false);
  expect(m.items.length, why).toBeGreaterThan(2);
  for (const item of m.items) expect(meets(m.card, item), JSON.stringify({ item, card: m.card })).toBe(false);
  const close = badge(page).getByRole('button', { name: 'Close the note', exact: true });
  const topmost = await close.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') === el;
  });
  expect(topmost, 'the Close button is the element at its own centre').toBe(true);
  return close;
}

/** Open the card with the toolbar up (a chart click shows the toolbar, and
 *  closes a card, so the toolbar is shown first and the mark tapped after; if
 *  the toolbar faded in between, go again). */
async function openCardWithToolbarShowing(page: Page) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await showToolbar(page);
    await mark(page).click();
    const state = await page.evaluate(() => ({
      stage: document.querySelector('[data-testid="song-note-badge"]')?.getAttribute('data-badge-stage'),
      showing: document.querySelector('[data-viewer-toolbar]')?.classList.contains('opacity-100'),
    }));
    if (state.stage === 'open' && state.showing) {
      await expect(badge(page)).toContainText(NOTE);
      return;
    }
  }
  throw new Error('the card did not open with the toolbar showing');
}

/** A tap on the mark opens the card, and the note's text is in it. */
async function openCard(page: Page) {
  await mark(page).click();
  await expect(badge(page)).toHaveAttribute('data-badge-stage', 'open');
  await expect(badge(page)).toContainText(NOTE);
}

for (const viewer of VIEWERS) {
  for (const [width, height] of SIZES) {
    test(`${viewer} at ${width}×${height}: the mark is there with the toolbar showing and with it gone, and the note is not open`, async ({ page }) => {
      await openRow(page, viewer, width, height);
      // On arrival, before anything is pressed (a press on the chart would close
      // a card that had opened by itself): the note is closed.
      await expect(badge(page)).toHaveAttribute('data-badge-stage', 'mark');
      await expect(mark(page)).toBeVisible();
      await expect(mark(page)).toHaveAttribute('aria-expanded', 'false');
      // Closed means the note's text is not in the page at all.
      await expect(page.getByText(NOTE)).toHaveCount(0);
      await showToolbar(page);
      await expect(badge(page)).toHaveAttribute('data-badge-stage', 'mark');

      // The toolbar fades on its own; the mark stays, still closed, and takes the tap.
      await expect(toolbar(page)).toHaveClass(/opacity-0/, { timeout: 6000 });
      await expect(badge(page)).toHaveAttribute('data-badge-stage', 'mark');
      await expect(mark(page)).toBeVisible();
      await expect(page.getByText(NOTE)).toHaveCount(0);
      const hit = await mark(page).evaluate((el) => {
        const r = el.getBoundingClientRect();
        return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[data-testid="song-note-badge"]');
      });
      expect(hit).toBe(true);
    });

    test(`${viewer} at ${width}×${height}: a tap opens the note below the pill, and a tap on the chart closes it`, async ({ page }) => {
      await openRow(page, viewer, width, height);
      const m = (await mark(page).boundingBox())!;
      await openCard(page);
      const pillBox = (await page.getByTestId(`${viewer}-toolbar-pill`).boundingBox())!;
      // The mark stays; the card hangs under it from its left edge, inside the screen.
      await expect(mark(page)).toBeVisible();
      await expect(mark(page)).toHaveAttribute('aria-expanded', 'true');
      const c = (await card(page).boundingBox())!;
      expect(c.y, 'card top is below the mark bottom').toBeGreaterThanOrEqual(m.y + m.height);
      expect(Math.abs(c.y - (pillBox.y + pillBox.height + 8)), 'card top is 8 px below the pill').toBeLessThanOrEqual(1);
      expect(Math.abs(c.x - m.x), 'card left edge is the mark left edge').toBeLessThanOrEqual(1);
      expect(c.x + c.width, 'card right edge is inside the viewport').toBeLessThanOrEqual(width);
      expect(c.width).toBeLessThanOrEqual(301);

      // Its own Close button, named exactly, closes it too; open it again for the chart tap.
      await badge(page).getByRole('button', { name: 'Close the note', exact: true }).click();
      await expect(badge(page)).toHaveAttribute('data-badge-stage', 'mark');
      await openCard(page);

      const point = await page.evaluate(viewerChartClickPoint);
      expect(point).not.toBeNull();
      const inBadge = await page.evaluate(
        ({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-testid="song-note-badge"]'),
        point!
      );
      expect(inBadge, 'the chart point is not on the badge').toBe(false);
      await page.mouse.click(point!.x, point!.y);
      await expect(badge(page)).toHaveAttribute('data-badge-stage', 'mark');
      await expect(page.getByText(NOTE)).toHaveCount(0);
    });
  }

  test(`${viewer}: the next setlist song does not inherit an open card, and coming back shows the mark closed`, async ({ page }) => {
    await openRow(page, viewer, 820, 1180);
    await openCard(page);
    await page.keyboard.press('ArrowRight');
    await expect(heading(page, viewer)).toHaveText(ALL_OF_ME_CHANGES_TITLE);
    // The neighbour has no note, so it draws no mark and nothing of the card.
    await expect(badge(page)).toHaveCount(0);
    await expect(page.getByText(NOTE)).toHaveCount(0);
    await page.keyboard.press('ArrowLeft');
    await expect(heading(page, viewer)).toHaveText(EVERY_MORNING_TITLE);
    await expect(badge(page)).toHaveAttribute('data-badge-stage', 'mark');
    await expect(page.getByText(NOTE)).toHaveCount(0);
  });

  test(`${viewer}: Escape closes the open card and nothing else, and focus is back on the mark; a second Escape closes the viewer`, async ({ page }) => {
    await openRow(page, viewer, 820, 1180);
    await openCard(page);
    await page.keyboard.press('Escape');
    await expect(badge(page)).toHaveAttribute('data-badge-stage', 'mark');
    await expect(mark(page)).toBeFocused();
    await expect(heading(page, viewer)).toHaveText(EVERY_MORNING_TITLE);
    await page.keyboard.press('Escape');
    await expect(heading(page, viewer)).toHaveCount(0);
  });

  test(`${viewer}: with the card open and the toolbar showing, a press on a toolbar button closes the card`, async ({ page }) => {
    await openRow(page, viewer, 820, 1180);
    await openCardWithToolbarShowing(page);
    // First press only: ⋯ opens a menu, which is not what is asserted.
    await toolbar(page).getByRole('button', { name: 'More options' }).click();
    await expect(badge(page)).toHaveAttribute('data-badge-stage', 'mark');
    await expect(page.getByText(NOTE)).toHaveCount(0);
  });

  for (const [width, height, band] of [[390, 844, false], [820, 1180, true]] as const) {
    test(`${viewer} at ${width}×${height}${band ? ' with a band' : ''}: the open card sits below the toolbar, and its Close button takes the tap`, async ({ page }) => {
      await openRow(page, viewer, width, height, { band });
      if (band) {
        // The widest row the fixture draws: Share with band is in the pill or its menu.
        await expect(toolbar(page).getByRole('button', { name: 'Share with band', exact: true })).toHaveCount(1);
      }
      await openCardWithToolbarShowing(page);
      const close = await expectCardClearOfToolbar(page, viewer);
      await close.click();
      await expect(badge(page)).toHaveAttribute('data-badge-stage', 'mark');
    });
  }

  test(`${viewer} at 1024×768 with Chart Options docked: the open card is clear of the toolbar`, async ({ page }) => {
    await openRow(page, viewer, 1024, 768);
    await showToolbar(page);
    await toolbar(page).getByRole('button', { name: 'Chart Options', exact: true }).click();
    await expect(page.locator('[data-chart-options-frame]')).toHaveAttribute('data-docked', 'true');
    // A chart click would close the dock, so the card is opened straight from
    // the mark. Positions do not depend on the toolbar still showing.
    await openCard(page);
    await expect(page.locator('[data-chart-options-frame]')).toHaveAttribute('data-docked', 'true');
    const close = await expectCardClearOfToolbar(page, viewer);
    await close.click();
    await expect(badge(page)).toHaveAttribute('data-badge-stage', 'mark');
  });

  test(`${viewer} at 390×844: the mark's right edge is left of the pill while the toolbar shows`, async ({ page }) => {
    await openRow(page, viewer, 390, 844);
    await showToolbar(page);
    const m = (await mark(page).boundingBox())!;
    const pill = (await page.getByTestId(`${viewer}-toolbar-pill`).boundingBox())!;
    expect(m.x + m.width, `mark ${JSON.stringify(m)} pill ${JSON.stringify(pill)}`).toBeLessThan(pill.x);
  });

  test(`${viewer}: screenshots of the mark and the open card, tablet and phone`, async ({ page }) => {
    const prefix = viewer === 'barstock' ? '' : 'pdf-';
    for (const [name, width, height] of [['tablet', 820, 1180], ['phone', 390, 844]] as const) {
      await openRow(page, viewer, width, height);
      // The picture should show a chart under the mark, not the loading state.
      if (viewer === 'pdf') await expect(page.locator('.react-pdf__Page canvas').first()).toBeVisible();
      await showToolbar(page);
      await page.screenshot({ path: path.join(SHOTS, `${prefix}${name}-mark.png`) });
      await openCard(page);
      await page.screenshot({ path: path.join(SHOTS, `${prefix}${name}-open.png`) });
    }
  });
}
