import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_OF_ME_CHANGES, EVERY_MORNING_SONG, EVERY_MORNING_TITLE } from './fixtures/barstockSongs';

/**
 * The song note badge and the toolbar pill on a phone. The pill sits 24 to
 * 92px below the safe area, top right, and shows for 2.5s when a chart opens,
 * just when the badge opens with the note's text. Under 640px the open badge
 * (up to 340px wide, top left) would run under the pill and Close, so it
 * opens below them, at the join badge's 100px slot (viewerNoteBadgePlace).
 * From 640px up it keeps its top-left place.
 *
 * The note is the shared fixture setlist's (src/e2e/setlistNoteFixture.ts),
 * on the Every Morning row. Served as a BarStock chart it opens the paged
 * viewer; served as a standard (engraved) chart, the PDF viewer.
 */

const MOCK_PDF = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/mock.pdf');
const SHARED = '/setlist/e2e-setlist-note-shared';
const NOTE_FROM_OWNER = 'from the owner: skip the second chorus';

async function openNoteRow(page: Page, viewer: 'pdf' | 'barstock') {
  const everyMorning = viewer === 'pdf' ? { ...EVERY_MORNING_SONG, format: 'standard' } : EVERY_MORNING_SONG;
  const songs = [ALL_OF_ME_CHANGES, everyMorning];
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs, total: songs.length } }));
  await page.route('**/api/v2/songs?**', (route) => route.fulfill({ json: { songs, total: songs.length, limit: 50, offset: 0 } }));
  await page.route('**/api/v2/generate', (route) => route.fulfill({ json: { url: '/e2e-mock.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/e2e-mock.pdf', (route) => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }));
  await page.goto(SHARED);
  await page.getByText(EVERY_MORNING_TITLE, { exact: true }).first().click();
  await expect(page.getByTestId(`${viewer}-toolbar-pill`)).toBeVisible();
  await expect(page.getByTestId('song-note-badge')).toContainText(NOTE_FROM_OWNER);
}

type R = { left: number; right: number; top: number; bottom: number };

async function boxes(page: Page, viewer: 'pdf' | 'barstock') {
  return page.evaluate((prefix) => {
    const box = (sel: string) => {
      const r = document.querySelector(sel)!.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    return {
      toolbarShowing: document.querySelector('[data-viewer-toolbar]')!.classList.contains('opacity-100'),
      stage: document.querySelector('[data-testid="song-note-badge"]')!.getAttribute('data-badge-stage'),
      badge: box('[data-testid="song-note-badge"]'),
      pill: box(`[data-testid="${prefix}-toolbar-pill"]`),
      close: box('[data-viewer-close]'),
    };
  }, viewer);
}

const meets = (a: R, b: R) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

for (const viewer of ['pdf', 'barstock'] as const) {
  test(`${viewer} viewer at 390×844: the open note sits below the pill and Close, touching neither`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openNoteRow(page, viewer);
    const b = await boxes(page, viewer);
    const why = JSON.stringify(b);
    // Both up at the moment of measuring: the note's text and the toolbar.
    expect(b.toolbarShowing, why).toBe(true);
    expect(b.stage, why).toBe('clamped');
    expect(meets(b.badge, b.pill), why).toBe(false);
    expect(meets(b.badge, b.close), why).toBe(false);
    expect(b.badge.top, why).toBeGreaterThanOrEqual(Math.max(b.pill.bottom, b.close.bottom));
    // 100px below the (zero, headless) safe area.
    expect(Math.round(b.badge.top), why).toBe(100);

    // Expanded, it is still clear of both.
    await page.getByRole('button', { name: 'Show the whole note' }).click();
    const e = await boxes(page, viewer);
    expect(e.stage, JSON.stringify(e)).toBe('expanded');
    expect(meets(e.badge, e.pill), JSON.stringify(e)).toBe(false);
    expect(meets(e.badge, e.close), JSON.stringify(e)).toBe(false);

    // Zipped to its icon, it goes back to the top left, 16px down.
    await page.getByRole('button', { name: 'Collapse the note to an icon' }).click();
    const z = await boxes(page, viewer);
    expect(z.stage, JSON.stringify(z)).toBe('pill');
    expect(Math.round(z.badge.top), JSON.stringify(z)).toBe(16);
  });

  test(`${viewer} viewer at 820×1180: the open note keeps its top-left place`, async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await openNoteRow(page, viewer);
    const b = await boxes(page, viewer);
    expect(b.stage, JSON.stringify(b)).toBe('clamped');
    expect(Math.round(b.badge.top), JSON.stringify(b)).toBe(16);
    expect(meets(b.badge, b.pill), JSON.stringify(b)).toBe(false);
  });
}
