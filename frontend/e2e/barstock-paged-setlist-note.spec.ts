import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_OF_ME_CHANGES, ALL_OF_ME_CHANGES_TITLE, EVERY_MORNING_SONG, EVERY_MORNING_TITLE } from './fixtures/barstockSongs';
import { AA_NORMAL, composite, contrastRatio, parseColor } from '../src/utils/contrast';

/**
 * #742: the Setlist note in the paged BarStock viewer, in a real browser, on
 * the real path — a setlist row tap, App's openBarstock, the viewer's ⋯ menu,
 * the portaled panel and the autosaving editor. The setlist documents are
 * the hermetic fixtures in src/e2e/setlistNoteFixture.ts (an in-memory store
 * behind `useSetlist`, so a write made here reads back); the catalog is the
 * usual /api/v2 mock.
 */

const MOCK_PDF = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/mock.pdf');
const OWNED = '/setlist/e2e-setlist-note';
const SHARED = '/setlist/e2e-setlist-note-shared';
const NOTE_FROM_OWNER = 'from the owner: skip the second chorus';

async function installMocks(page: Page) {
  // The fixture setlists hold Every Morning between two All of Me Changes rows.
  const songs = [ALL_OF_ME_CHANGES, EVERY_MORNING_SONG];
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs, total: songs.length } }));
  await page.route('**/api/v2/songs?**', (route) => route.fulfill({ json: { songs, total: songs.length, limit: 50, offset: 0 } }));
  await page.route('**/api/v2/generate', (route) => route.fulfill({ json: { url: '/e2e-mock.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/e2e-mock.pdf', (route) => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }));
}

/** Open the BarStock row of a fixture setlist; the paged viewer is up when this returns. */
async function openBarstockRow(page: Page, setlistPath: string) {
  await installMocks(page);
  await page.goto(setlistPath);
  await page.getByText(EVERY_MORNING_TITLE, { exact: true }).first().click();
  await expect(page.getByTestId('barstock-paged-body')).toBeVisible();
  await expect(page.locator('[data-viewer-toolbar]')).toBeVisible();
}

const more = (page: Page) => page.getByRole('button', { name: 'More options' });
const panel = (page: Page) => page.locator('[data-note-panel].fixed');
/** ⋯ is always present now; open it, assert no Setlist note row, close it. */
async function expectNoNoteInMenu(page: Page) {
  await more(page).dispatchEvent('click');
  await expect(more(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('[data-overflow-menu] > div').getByRole('button', { name: /note about this song/i })).toHaveCount(0);
  await expect(page.locator('[data-overflow-menu]').getByText('Setlist note')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(more(page)).toHaveAttribute('aria-expanded', 'false');
}
/** The mark opens the card: the note never opens by itself (ruled 2026-12-18). */
async function openBadgeCard(page: Page) {
  const badge = page.getByTestId('song-note-badge');
  await expect(badge).toHaveAttribute('data-badge-stage', 'mark');
  await badge.getByRole('button', { name: /Tap to read (it|them)/ }).click();
  await expect(badge).toHaveAttribute('data-badge-stage', 'open');
  return badge;
}
const noteControls = (page: Page) => page.getByRole('button', { name: /note about this song/i });

/** The viewer's title: no title in the chrome; the viewer's one level-1
 *  heading is the page's own (the setlist page under the viewer keeps its own). */
const viewerTitle = (page: Page) => page.getByTestId('barstock-viewer-root').getByRole('heading', { level: 1 });

/** Previous song / Next song are ⋯'s first rows in a setlist, not toolbar buttons. */
async function changeSong(page: Page, name: 'Previous song' | 'Next song') {
  await more(page).dispatchEvent('click');
  await expect(more(page)).toHaveAttribute('aria-expanded', 'true');
  await page.locator('[data-overflow-menu]').getByRole('button', { name, exact: true }).click();
  await expect(more(page)).toHaveAttribute('aria-expanded', 'false');
}

/** The toolbar auto-hides and ignores real clicks when faded; dispatch the open. */
async function openNoteFromMenu(page: Page, label: RegExp) {
  await more(page).dispatchEvent('click');
  await expect(more(page)).toHaveAttribute('aria-expanded', 'true');
  const item = page.locator('[data-overflow-menu] > div').getByRole('button', { name: label });
  await expect(item).toContainText('Setlist note');
  await item.click();
  await expect(more(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(panel(page)).toBeVisible();
}

test('owner: ⋯ → Setlist note, type, close, reopen — the text is there, on this song only', async ({ page }) => {
  await openBarstockRow(page, OWNED);
  // The row fits at this width; the ⋯ exists for the note (its default home, #611).
  await expect(page.locator('[data-viewer-toolbar]').getByRole('button', { name: /note about this song/i })).toHaveCount(0);

  await openNoteFromMenu(page, /^Add a note about this song/);
  // The panel names the song and does not open straight into the editor.
  await expect(panel(page).getByText(EVERY_MORNING_TITLE)).toBeVisible();
  await panel(page).getByRole('button', { name: 'Add a setlist note for this song' }).click();
  const editor = panel(page).getByRole('textbox', { name: 'Setlist note for this song in this setlist' });
  await editor.fill('smoke 742');
  // Typing is saving (autosave): the row's note icon elsewhere is not what we
  // check; the badge comes back with the text once the panel closes.
  await panel(page).getByRole('button', { name: 'Close the note panel' }).click();
  await expect(panel(page)).toHaveCount(0);
  // The badge is back as its mark, closed; a tap on it opens the card with the text.
  await expect(page.getByTestId('song-note-badge')).toBeVisible();
  await expect(page.getByTestId('song-note-badge')).not.toContainText('smoke 742');
  await expect(await openBadgeCard(page)).toContainText('smoke 742');

  // Reopen: the stored text is there, with the icon now saying a note exists.
  await openNoteFromMenu(page, /^Notes about this song/);
  await expect(panel(page).getByRole('button', { name: 'Edit the setlist note for this song' })).toHaveText('smoke 742');
  await panel(page).getByRole('button', { name: 'Close the note panel' }).click();

  // Next song, then back: the note stayed on the BarStock row, not the neighbour.
  await changeSong(page, 'Next song');
  await expect(viewerTitle(page)).toHaveText(ALL_OF_ME_CHANGES_TITLE);
  await expect(page.getByTestId('song-note-badge')).toHaveCount(0);
  await more(page).dispatchEvent('click');
  await expect(page.locator('[data-overflow-menu] > div').getByRole('button', { name: /^Add a note about this song/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await changeSong(page, 'Previous song');
  await expect(viewerTitle(page)).toHaveText(EVERY_MORNING_TITLE);
  await expect(await openBadgeCard(page)).toContainText('smoke 742');
});

test('owner: Escape closes the panel and the chart stays; a tap on the page closes it too', async ({ page }) => {
  await openBarstockRow(page, OWNED);
  await openNoteFromMenu(page, /note about this song/);
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByTestId('barstock-paged-body')).toBeVisible();

  await openNoteFromMenu(page, /note about this song/);
  await page.getByTestId('barstock-paged-body').click({ position: { x: 40, y: 300 } });
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByTestId('barstock-paged-body')).toBeVisible();
});

test('reader with a note: the control shows a read-only panel; reader with no note: no control', async ({ page }) => {
  await openBarstockRow(page, SHARED);
  await expect(page.getByTestId('song-note-badge')).not.toContainText(NOTE_FROM_OWNER);
  await expect(await openBadgeCard(page)).toContainText(NOTE_FROM_OWNER);
  await openNoteFromMenu(page, /^Notes about this song/);
  await expect(panel(page).getByText(NOTE_FROM_OWNER)).toBeVisible();
  await expect(panel(page).getByRole('button', { name: /setlist note for this song/ })).toHaveCount(0);
  await expect(panel(page).getByRole('textbox')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // The neighbour row has no note and the reader does not own the setlist:
  // nothing to tap, in the row or in ⋯ (which is always present but holds no note row).
  await changeSong(page, 'Next song');
  await expect(viewerTitle(page)).toHaveText(ALL_OF_ME_CHANGES_TITLE);
  await expect(noteControls(page)).toHaveCount(0);
  await expectNoNoteInMenu(page);
});

test('catalog browse: no Setlist note control, in the row or in ⋯', async ({ page }) => {
  await installMocks(page);
  await page.goto('/browse');
  await page.getByRole('heading', { name: EVERY_MORNING_TITLE }).click();
  await expect(page.getByTestId('barstock-paged-body')).toBeVisible();
  await expect(noteControls(page)).toHaveCount(0);
  await expect(page.locator('[data-note-panel]')).toHaveCount(0);
  // ⋯ is always present, but a catalog song has no Setlist note row in it.
  await expectNoNoteInMenu(page);
});

test('phone (390×844): the panel is a bottom sheet inside the viewport, and the toolbar stays while it is open', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openBarstockRow(page, OWNED);
  await openNoteFromMenu(page, /note about this song/);
  const box = (await panel(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(Math.round(box.y + box.height)).toBeLessThanOrEqual(844);
  expect(box.width).toBeGreaterThan(300);
  // No page interaction for longer than the auto-hide delay: the toolbar is
  // still there (the guard the PDF viewer has; typing fires no page events).
  await page.waitForTimeout(2600);
  await expect(page.locator('[data-viewer-toolbar]')).toHaveClass(/opacity-100/);
  await expect(panel(page)).toBeVisible();
});

// The note never opens by itself: the mark is there on arrival and is still
// the mark after the toolbar has come and gone (it used to open, then shrink
// to an icon after 3 s).
test('phone (390×844): the note is closed on arrival and still closed 4 s later', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openBarstockRow(page, SHARED);
  const badge = page.getByTestId('song-note-badge');
  await expect(badge).toHaveAttribute('data-badge-stage', 'mark');
  await expect(page.getByText(NOTE_FROM_OWNER)).toHaveCount(0);
  await page.waitForTimeout(4000);
  await expect(badge).toHaveAttribute('data-badge-stage', 'mark');
  await expect(page.getByText(NOTE_FROM_OWNER)).toHaveCount(0);
});

// On a phone the open card (top left, 300 px wide) reaches under the pill. The
// card sits under the toolbar's layer, so a tap there lands on the toolbar, not
// on the card (which stops the tap and would swallow it). With the toolbar
// hidden the card is still open and on top.
test('phone (390×844): where the open card meets the toolbar, the toolbar takes the tap', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openBarstockRow(page, SHARED);
  const badge = await openBadgeCard(page);
  const toolbar = page.locator('[data-viewer-toolbar]');
  const hits = await page.evaluate(() => {
    type R = { left: number; right: number; top: number; bottom: number };
    const rectOf = (el: Element): R => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    const meet = (a: R, b: R): R | null => {
      const o = { left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) };
      return o.left < o.right && o.top < o.bottom ? o : null;
    };
    const cardEl = document.querySelector('[data-testid="song-note-badge"] [role="group"]')!.parentElement!;
    const cardBox = rectOf(cardEl);
    const pillBox = rectOf(document.querySelector('[data-testid="barstock-toolbar-pill"]')!);
    const chipBox = rectOf(document.querySelector('[data-testid="barstock-toolbar-pill"] [aria-label="Chart Options"]')!);
    const atPill = meet(cardBox, pillBox);
    // The key chip's upper half only.
    const atChip = meet(cardBox, { ...chipBox, bottom: (chipBox.top + chipBox.bottom) / 2 });
    const hit = (o: R | null) => {
      if (!o) return null;
      const el = document.elementFromPoint((o.left + o.right) / 2, (o.top + o.bottom) / 2);
      return {
        inPill: !!el?.closest('[data-testid="barstock-toolbar-pill"]'),
        inBadge: !!el?.closest('[data-testid="song-note-badge"]'),
      };
    };
    return {
      toolbarShowing: document.querySelector('[data-viewer-toolbar]')!.classList.contains('opacity-100'),
      badgeStage: document.querySelector('[data-testid="song-note-badge"]')!.getAttribute('data-badge-stage'),
      cardBox, pillBox, chipBox,
      atPill: hit(atPill),
      atChip: hit(atChip),
      pillPoint: atPill && { x: (atPill.left + atPill.right) / 2, y: (atPill.top + atPill.bottom) / 2 },
    };
  });
  const why = JSON.stringify(hits);
  // Both shown at the moment of measuring: the open card and the toolbar.
  expect(hits.toolbarShowing, why).toBe(true);
  expect(hits.badgeStage, why).toBe('open');
  // The card does reach the pill (else this proves nothing), and there the pill wins.
  expect(hits.atPill, why).toEqual({ inPill: true, inBadge: false });
  expect(hits.atChip, why).toEqual({ inPill: true, inBadge: false });

  // The toolbar hides on its own; the card is still open, on top, and takes a tap there.
  await expect(toolbar).toHaveClass(/opacity-0/, { timeout: 5000 });
  await expect(badge).toHaveAttribute('data-badge-stage', 'open');
  const atCard = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-testid="song-note-badge"]'), hits.pillPoint!);
  expect(atCard).toBe(true);
});

// Ruling 4: the panel floats over the chart on the shared translucent wash;
// its ink is measured on what is actually beneath it in this viewer.
for (const theme of ['light', 'dark'] as const) {
  test(`the panel's title clears AA over the paged chart under ${theme} appearance`, async ({ page }) => {
    await openBarstockRow(page, OWNED);
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await openNoteFromMenu(page, /note about this song/);
    const measured = await panel(page).evaluate((p) => {
      const title = p.querySelector('[data-note-stack-title]') as HTMLElement;
      const r = title.getBoundingClientRect();
      const under = document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        .find((el) => !p.contains(el) && !['rgba(0, 0, 0, 0)', 'transparent'].includes(getComputedStyle(el).backgroundColor));
      return {
        ink: getComputedStyle(title).color,
        wash: getComputedStyle(p).backgroundColor,
        ground: under ? getComputedStyle(under).backgroundColor : 'none',
        groundIs: under ? `${under.tagName.toLowerCase()}.${under.className}` : 'none',
      };
    });
    const surface = composite(parseColor(measured.wash)!, parseColor(measured.ground)!);
    const ratio = contrastRatio(parseColor(measured.ink)!, surface);
    expect(ratio, `${theme}: ${ratio.toFixed(2)}:1 ${JSON.stringify(measured)}`).toBeGreaterThanOrEqual(AA_NORMAL);
  });
}
