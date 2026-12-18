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

async function openRow(page: Page, viewer: Viewer, width: number, height: number) {
  await page.setViewportSize({ width, height });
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
/** The card is the scroll region's parent; the region is the one `group` in the badge. */
const card = (page: Page) => badge(page).getByRole('group').locator('..');
const toolbar = (page: Page) => page.locator('[data-viewer-toolbar]');

/** Bring the toolbar up with a chart click and check it is showing. */
async function showToolbar(page: Page) {
  await showViewerToolbar(page);
  await expect(toolbar(page)).toHaveClass(/opacity-100/);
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
      // a card that had opened by itself): the toolbar is up, the note is closed.
      await expect(toolbar(page)).toHaveClass(/opacity-100/);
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

    test(`${viewer} at ${width}×${height}: a tap opens the note under the mark, and a tap on the chart closes it`, async ({ page }) => {
      await openRow(page, viewer, width, height);
      const m = (await mark(page).boundingBox())!;
      await openCard(page);
      // The mark stays; the card hangs under it from its left edge, inside the screen.
      await expect(mark(page)).toBeVisible();
      await expect(mark(page)).toHaveAttribute('aria-expanded', 'true');
      const c = (await card(page).boundingBox())!;
      expect(c.y, 'card top is below the mark bottom').toBeGreaterThanOrEqual(m.y + m.height);
      expect(Math.abs(c.x - m.x), 'card left edge is the mark left edge').toBeLessThanOrEqual(1);
      expect(c.x + c.width, 'card right edge is inside the viewport').toBeLessThanOrEqual(width);
      expect(c.width).toBeLessThanOrEqual(301);
      if (width >= 640) {
        expect(Math.abs(c.y - (m.y + m.height + 8)), 'from 640 px up the card is 8 px under the mark').toBeLessThanOrEqual(1);
      }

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

  test(`${viewer}: with the card open and the toolbar showing, a press on a toolbar button closes the card`, async ({ page }) => {
    await openRow(page, viewer, 820, 1180);
    await showToolbar(page);
    await openCard(page);
    // First press only: ⋯ opens a menu, which is not what is asserted.
    await toolbar(page).getByRole('button', { name: 'More options' }).click();
    await expect(badge(page)).toHaveAttribute('data-badge-stage', 'mark');
    await expect(page.getByText(NOTE)).toHaveCount(0);
  });

  test(`${viewer} at 390×844: the open card sits below the pill, and its Close button takes the tap`, async ({ page }) => {
    await openRow(page, viewer, 390, 844);
    await showToolbar(page);
    await openCard(page);
    await expect(toolbar(page)).toHaveClass(/opacity-100/);
    const c = (await card(page).boundingBox())!;
    const pill = (await page.getByTestId(`${viewer}-toolbar-pill`).boundingBox())!;
    const close = badge(page).getByRole('button', { name: 'Close the note', exact: true });
    const x = (await close.boundingBox())!;
    const why = JSON.stringify({ card: c, pill });
    // Under 640 px the card starts 8 px below the pill's bottom line: no overlap.
    const meets = c.x < pill.x + pill.width && pill.x < c.x + c.width && c.y < pill.y + pill.height && pill.y < c.y + c.height;
    expect(meets, why).toBe(false);
    expect(Math.abs(c.y - (pill.y + pill.height + 8)), why).toBeLessThanOrEqual(1);
    // The Close button is what a tap at its centre reaches (nothing floats over it).
    const topmost = await close.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit?.closest('button') === el;
    });
    expect(topmost, JSON.stringify(x)).toBe(true);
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
