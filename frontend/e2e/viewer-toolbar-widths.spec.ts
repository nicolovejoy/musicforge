import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AA_NORMAL, composite, contrastRatio, parseColor } from '../src/utils/contrast';
import { ALL_OF_ME_CHANGES, ALL_OF_ME_CHANGES_TITLE, EVERY_MORNING_SONG, EVERY_MORNING_TITLE } from './fixtures/barstockSongs';
import { showViewerToolbar } from './viewerChrome.js';

/**
 * #340: the viewer toolbar at iPad and phone widths. At 390 the row used to
 * run off the screen. Which controls sit inline is decided in
 * viewerToolbarLogic.ts (a fixed row, no placement prefs, no zoom buttons,
 * ruled 2026-11-02); this spec checks the real layout that decision produces:
 * every toolbar control lies inside the viewport, the page never scrolls
 * sideways, the fixed row (Metronome, Print, Add to Setlist, key chip, ⋯,
 * Close) is inline at iPad width, and ⋯ still opens. Trumpet (a key with an
 * accidental, so the widest key chip) is the crowded case; the default
 * profile is the common one.
 */

const MOCK_PDF = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/mock.pdf');

const CROWDED = { instrument: 'trumpet' };
const PROFILES = { default: {}, crowded: CROWDED } as const;

async function openChart(page: Page, format: 'standard' | 'barstock', profile: object, beforeOpen?: () => Promise<unknown>) {
  await page.addInitScript((p) => localStorage.setItem('e2e-profile-overrides', JSON.stringify(p)), profile);
  const title = format === 'standard' ? 'Toolbar Width Chart' : 'Toolbar Width Barstock';
  const song = {
    title, default_key: 'af', format, tempo_bpm: 120, time_signature: '4/4',
    chart_content: `Title: ${title}\nKey: Ab\nTempo: 120\nTime: 4/4\n\n[A]\n| Ab | Eb7 |`,
    available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
  };
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
  await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/width.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/width.pdf', route => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }));
  await page.goto('/browse');
  await beforeOpen?.();
  await page.getByRole('heading', { name: title }).click();
  const toolbar = page.locator('[data-viewer-toolbar]');
  await expect(toolbar).toBeVisible();
  await expect(page.getByRole('button', { name: /^Close/ })).toBeVisible();
  return toolbar;
}

/** Controls whose box leaves the viewport horizontally, by name. */
async function offscreenControls(page: Page): Promise<string[]> {
  return page.locator('[data-viewer-toolbar]').evaluate((bar) => {
    const out: string[] = [];
    for (const el of bar.querySelectorAll('button, input, [role="button"]')) {
      if (el.closest('[data-overflow-menu] > div')) continue; // the ⋯ panel is closed; a trigger lives beside it
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.left < 0 || r.right > window.innerWidth) {
        out.push(`${el.getAttribute('aria-label') ?? el.textContent ?? el.tagName} [${Math.round(r.left)}, ${Math.round(r.right)}]`);
      }
    }
    return out;
  });
}

for (const format of ['standard', 'barstock'] as const) {
  for (const [profileName, profile] of Object.entries(PROFILES)) {
    test(`${format} (${profileName}) at 390: nothing in the toolbar leaves the viewport, ⋯ holds the rest`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openChart(page, format, profile);
      expect(await offscreenControls(page)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      // The key chip IS Chart Options and stays in the row at every width.
      await expect(page.locator('[data-viewer-toolbar]').getByRole('button', { name: 'Chart Options', exact: true })).toBeVisible();
      // No zoom buttons in either viewer any more (pinch stays).
      await expect(page.getByRole('button', { name: /^Zoom/ })).toHaveCount(0);
      const more = page.getByRole('button', { name: 'More options' });
      // The toolbar auto-hides and ignores real clicks when faded; dispatch it.
      await more.dispatchEvent('click');
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      const panel = page.locator('[data-overflow-menu] > div');
      // Both ⋯ menus hold the rare actions, feedback among them.
      await expect(panel.getByRole('button', { name: 'Send feedback' })).toBeVisible();
      // The open panel stays on screen too.
      const box = await panel.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    });

    test(`${format} (${profileName}) at 820: the row fits, ⋯ opens where there is one`, async ({ page }) => {
      // 820 by 390 is a phone in landscape (the BarStock phone layout, #728);
      // 820 by 1180 an iPad in portrait.
      await page.setViewportSize({ width: 820, height: format === 'barstock' ? 390 : 1180 });
      await openChart(page, format, profile);
      expect(await offscreenControls(page)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(820);
      const more = page.getByRole('button', { name: 'More options' });
      // The fixed row at 820: Metronome, Print, Add to Setlist, the key chip,
      // ⋯ and Close are all inline, with either profile. A plain catalog
      // chart has no Share (no band), no Sheet music and no Delete; Listen
      // and Send feedback live in ⋯.
      await expect(page.getByRole('button', { name: /^Zoom/ })).toHaveCount(0);
      const row = page.locator('[data-viewer-toolbar]');
      for (const name of ['Metronome', 'Print', 'Add to Setlist', 'Chart Options', 'More options']) {
        await expect(row.getByRole('button', { name, exact: true }), name).toBeVisible();
      }
      await expect(row.getByRole('button', { name: /^Close/ })).toBeVisible();
      // ⋯ always holds Fullscreen (PDF), Listen and Send feedback.
      await more.click();
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByRole('button', { name: 'Send feedback', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Listen', exact: true })).toBeVisible();
      if (format === 'standard') {
        await expect(page.getByRole('button', { name: 'Fullscreen', exact: true })).toBeVisible();
      }
    });
  }
}

// An iPad in portrait gets the paged BarStock viewer, with no way back to the
// scroll viewer (#726). Its floating toolbar must fit the same width.
for (const [profileName, profile] of Object.entries(PROFILES)) {
  test(`barstock (${profileName}) paged at 820×1180: nothing in the toolbar leaves the viewport`, async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await openChart(page, 'barstock', profile);
    await expect(page.getByTestId('barstock-paged-body')).toBeVisible();
    expect(await offscreenControls(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(820);
  });
}

// The paged row is slimmer than the scroll header: at 820 even the crowded,
// transposed row fits, so only the fit is asserted.
test('barstock, crowded and transposed, paged at 820×1180: nothing leaves the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await openChart(page, 'barstock', CROWDED);
  await expect(page.getByTestId('barstock-paged-body')).toBeVisible();
  // Transpose through Chart Options (the key chip); a key tap closes it in portrait.
  // The toolbar auto-hides and ignores real clicks when faded; dispatch them.
  await page.getByRole('button', { name: 'Chart Options', exact: true }).dispatchEvent('click');
  await page.getByRole('button', { name: 'D', exact: true }).click();
  // CROWDED is a Trumpet (B♭) profile and written pitch is on by default
  // (#197), so the concert D tap draws the chords in written E.
  await expect(page.locator('.sbv-page .sb-chord').first()).toHaveText('E');
  expect(await offscreenControls(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(820);
});

// The controls are sized in rem, so a larger browser font (Chrome "Large" is
// a 20px root) widens every button at the same window width. The layout
// scales its budget by the root font size; at 390 nothing may leave the
// viewport.
for (const format of ['standard', 'barstock'] as const) {
  test(`${format} (crowded) at 390 with a 20px root font: nothing in the toolbar leaves the viewport`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // Applied before the chart opens, so the viewer mounts with a 20px rem.
    await openChart(page, format, CROWDED, () => page.addStyleTag({ content: 'html { font-size: 20px !important; }' }));
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('20px');
    expect(await offscreenControls(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    // The key chip stays in the row in both viewers (#737).
    await expect(page.locator('[data-viewer-toolbar]').getByRole('button', { name: 'Chart Options', exact: true })).toBeVisible();
    const more = page.getByRole('button', { name: 'More options' });
    await more.dispatchEvent('click');
    await expect(more).toHaveAttribute('aria-expanded', 'true');
  });
}

// With a band, Share is the pill's first button at 390; its Groove Sync panel
// opens from Share's left edge there, so it stays on screen (a right-anchored
// 200px panel would start near x −88).
test('barstock at 390 with a band: the share panel off the pill\'s Share stays inside the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('e2e-groups', JSON.stringify([{ id: 'g1', name: 'Friday Band' }])));
  const toolbar = await openChart(page, 'barstock', {});
  const share = toolbar.getByTestId('barstock-toolbar-pill').getByRole('button', { name: 'Share with band', exact: true });
  await expect(share).toHaveCount(1);
  // The toolbar auto-hides and ignores real clicks when faded; dispatch it.
  await share.dispatchEvent('click');
  const panel = page.locator('[data-share-panel]');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Friday Band' })).toBeVisible();
  const box = (await panel.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});

// #660: with a panel docked the toolbar's budget is the chart region, not the
// window. A 1024×768 iPad in landscape splits (≥1000px) and leaves the chart
// 604px — the tightest region the split allows — so a crowded row at a 20px
// root font has to fold into ⋯ rather than run off the region's left edge.
for (const format of ['standard', 'barstock'] as const) {
  test(`${format} (crowded) at 1024×768 with the metronome docked: the row stays inside the chart region`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    const PANEL = 420;
    const regionRight = 1024 - PANEL;
    await openChart(page, format, CROWDED, () => page.addStyleTag({ content: 'html { font-size: 20px !important; }' }));
    // The toolbar auto-hides and ignores real clicks when faded; dispatch it.
    await page.getByRole('button', { name: 'Metronome', exact: true }).dispatchEvent('click');
    const overlay = page.locator('[data-metronome-overlay]');
    await expect(overlay).toHaveAttribute('data-docked', 'true');
    const panelBox = (await overlay.locator('[data-metronome-panel]').boundingBox())!;
    expect(Math.round(panelBox.x)).toBe(regionRight);
    // Every control in the row lies inside the chart region.
    const outside = await page.locator('[data-viewer-toolbar]').evaluate((bar, limit) => {
      const out: string[] = [];
      for (const el of bar.querySelectorAll('button, input, [role="button"]')) {
        if (el.closest('[data-overflow-menu] > div')) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        if (r.left < 0 || r.right > limit) {
          out.push(`${el.getAttribute('aria-label') ?? el.textContent ?? el.tagName} [${Math.round(r.left)}, ${Math.round(r.right)}]`);
        }
      }
      return out;
    }, regionRight);
    expect(outside).toEqual([]);
    const bar = (await page.locator('[data-viewer-toolbar]').boundingBox())!;
    expect(Math.round(bar.x)).toBeGreaterThanOrEqual(0);
    expect(Math.round(bar.x + bar.width)).toBeLessThanOrEqual(regionRight);
    // (Opening ⋯ here would close the docked metronome — one surface at a
    // time — and widen the region again, so the menu is not measured.)
  });
}

// #737: the BarStock key chip (Chart Options) is the PDF pill's round chip,
// in the shared toolbar pill, at every width; it used to be a small badge
// beside the title.
for (const [width, height] of [[1192, 834], [390, 844]] as const) {
  test(`barstock at ${width}: the Chart Options chip sits inside the toolbar pill and opens the modal`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const toolbar = await openChart(page, 'barstock', CROWDED);
    await expect(page.getByTestId('barstock-paged-body')).toBeVisible();
    const chip = toolbar.getByRole('button', { name: 'Chart Options', exact: true });
    await expect(chip).toHaveCount(1);
    await expect(chip).toBeVisible();
    const pill = (await page.getByTestId('barstock-toolbar-pill').boundingBox())!;
    const box = (await chip.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(pill.x);
    expect(box.x + box.width).toBeLessThanOrEqual(pill.x + pill.width);
    expect(box.y).toBeGreaterThanOrEqual(pill.y);
    expect(box.y + box.height).toBeLessThanOrEqual(pill.y + pill.height);
    // The 56px round toolbar button, in the pill and never folded into ⋯.
    expect(Math.round(box.height)).toBe(56);
    expect(await chip.evaluate((el) => ({
      inPill: el.closest('[data-testid="barstock-toolbar-pill"]') !== null,
      inMenu: el.closest('[data-overflow-menu]') !== null,
    }))).toEqual({ inPill: true, inMenu: false });
    // The toolbar auto-hides and ignores real clicks when faded; dispatch it.
    await chip.dispatchEvent('click');
    await expect(page.getByText('Your view')).toBeVisible();
  });
}

// #737: the chip's label measured in the real browser on what is actually
// beneath it — its own tint, the pill's white at 72%, and the first painted
// ground under its centre (the page's sheet) — in both appearances.
for (const theme of ['light', 'dark'] as const) {
  test(`barstock key chip label clears AA on the translucent pill under ${theme} appearance`, async ({ page }) => {
    await page.setViewportSize({ width: 1192, height: 834 });
    const toolbar = await openChart(page, 'barstock', {});
    await expect(page.getByTestId('barstock-paged-body')).toBeVisible();
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    const chip = toolbar.getByRole('button', { name: 'Chart Options', exact: true });
    const measured = await chip.evaluate((button) => {
      const label = button.querySelector('span') as HTMLElement;
      const bar = button.closest('[data-viewer-toolbar]') as HTMLElement;
      const pill = button.closest('[data-testid="barstock-toolbar-pill"]') as HTMLElement;
      const r = label.getBoundingClientRect();
      const under = document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        .find((el) => !bar.contains(el) && !['rgba(0, 0, 0, 0)', 'transparent'].includes(getComputedStyle(el).backgroundColor));
      return {
        label: getComputedStyle(label).color,
        tint: getComputedStyle(label).backgroundColor,
        wash: getComputedStyle(pill).backgroundColor,
        ground: under ? getComputedStyle(under).backgroundColor : 'none',
        groundIsSheet: !!under?.classList.contains('sb-sheet'),
      };
    });
    expect(measured.groundIsSheet, JSON.stringify(measured)).toBe(true);
    expect(parseColor(measured.wash)!.a, JSON.stringify(measured)).toBeCloseTo(0.72, 2);
    const surface = composite(parseColor(measured.tint)!, composite(parseColor(measured.wash)!, parseColor(measured.ground)!));
    const ratio = contrastRatio(parseColor(measured.label)!, surface);
    expect(ratio, `${theme}: ${ratio.toFixed(2)}:1 ${JSON.stringify(measured)}`).toBeGreaterThanOrEqual(AA_NORMAL);
  });
}

// Paging the catalog: three B♭m charts, the middle one opened, so there is a
// song on each side. The catalog is paged by key and by swipe; the count and
// the Previous song / Next song rows are a setlist's and are not drawn.
const PAGING_SONGS = ['Paging One', 'Paging Two', 'Paging Three'].map((title) => ({
  title, default_key: 'bfm', format: 'barstock', tempo_bpm: 120, time_signature: '4/4',
  chart_content: `Title: ${title}\nKey: Bbm\nTempo: 120\nTime: 4/4\n\n[A]\n| Bbm | F7 |`,
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
}));

async function openPagingTwo(page: Page, remPx?: number) {
  const songs = PAGING_SONGS;
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs, total: songs.length } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs, total: songs.length } }));
  await page.goto('/browse');
  if (remPx) await page.addStyleTag({ content: `html { font-size: ${remPx}px !important; }` });
  await page.getByRole('heading', { name: 'Paging Two' }).click();
  const toolbar = page.locator('[data-viewer-toolbar]');
  await expect(toolbar).toBeVisible();
  await expect(toolbar.getByRole('button', { name: 'Chart Options', exact: true })).toHaveText('Bm');
  return toolbar;
}

for (const [width, height] of [[390, 844], [820, 1180]] as const) {
  test(`barstock paging the catalog at ${width}×${height}: no count, no song position, no song rows in ⋯; the arrow key still pages`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const toolbar = await openPagingTwo(page);
    const heading = page.getByTestId('barstock-viewer-root').getByRole('heading', { level: 1 });
    await expect(heading).toHaveText('Paging Two');
    await expect(page.getByTestId('barstock-toolbar-count')).toHaveCount(0);
    await expect(toolbar.getByText(/^Song \d+ of \d+$/)).toHaveCount(0);
    const more = toolbar.getByRole('button', { name: 'More options' });
    await more.dispatchEvent('click');
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    const menu = page.locator('[data-overflow-menu] > div');
    await expect(menu.getByRole('button').first()).toBeVisible();
    await expect(menu.getByRole('button', { name: /^(Previous|Next) song$/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    // One page each, so the arrow keys move between songs.
    await page.keyboard.press('ArrowRight');
    await expect(heading).toHaveText('Paging Three');
    await page.keyboard.press('ArrowLeft');
    await expect(heading).toHaveText('Paging Two');
    await expect(page.getByTestId('barstock-toolbar-count')).toHaveCount(0);
  });
}

// A setlist: the hermetic "Wide Key Smoke" (src/e2e/setlistNoteFixture.ts),
// whose middle row is kept in B♭m, the widest chip, with a row on each side,
// so Previous song and Next song both exist.
async function openSetlistBbm(page: Page, remPx?: number) {
  const wide = {
    ...EVERY_MORNING_SONG, default_key: 'bfm',
    chart_content: `Title: ${EVERY_MORNING_TITLE}\nKey: Bbm\nTempo: 120\nTime: 4/4\n\n[A]\n| Bbm | F7 |`,
  };
  const songs = [ALL_OF_ME_CHANGES, wide];
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs, total: songs.length } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs, total: songs.length, limit: 50, offset: 0 } }));
  await page.goto('/setlist/e2e-setlist-wide-key');
  if (remPx) await page.addStyleTag({ content: `html { font-size: ${remPx}px !important; }` });
  await page.getByText(EVERY_MORNING_TITLE, { exact: true }).first().click();
  const toolbar = page.locator('[data-viewer-toolbar]');
  await expect(toolbar).toBeVisible();
  await expect(toolbar.getByRole('button', { name: 'Chart Options', exact: true })).toHaveText('Bm');
  // The song position reads at every width in a setlist.
  await expect(toolbar.getByText('Song 2 of 3', { exact: true })).toBeAttached();
  return toolbar;
}

type Box = { name: string; l: number; r: number; t: number; b: number };

/** The pill's controls, Close and the count (when drawn), by box. */
async function toolbarBoxes(page: Page, prefix: 'barstock' | 'pdf' = 'barstock'): Promise<Box[]> {
  return page.locator('[data-viewer-toolbar]').evaluate((bar, countId) => {
    const out: { name: string; l: number; r: number; t: number; b: number }[] = [];
    const push = (name: string, el: Element) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      out.push({ name, l: r.left, r: r.right, t: r.top, b: r.bottom });
    };
    for (const el of bar.querySelectorAll('button')) {
      if (el.closest('[data-overflow-menu] > div')) continue;
      push(el.getAttribute('aria-label') ?? '', el);
    }
    const count = bar.querySelector(`[data-testid="${countId}"]`);
    if (count) push('count', count);
    return out;
  }, `${prefix}-toolbar-count`);
}

function overlapsOf(boxes: Box[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b && b.t < a.b) {
        out.push(`${a.name} [${a.l}, ${a.r}] × ${b.name} [${b.l}, ${b.r}]`);
      }
    }
  }
  return out;
}

// #737 final review, rewritten for the shared pill: the band's title and
// Previous/Next buttons are gone (song paging is ⋯'s first two rows), so on a
// phone in a setlist the pill and Close hold the whole top-right corner. At a
// 16 and a 20px root no two controls overlap, none leaves the screen, and
// Close sits right of the pill.
for (const remPx of [16, 20] as const) {
  test(`barstock at 390 in a setlist, ${remPx}px root: no two toolbar controls overlap, none off screen, Close right of the pill`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const toolbar = await openSetlistBbm(page, remPx);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(`${remPx}px`);
    // No song paging and no count in the chrome at phone width.
    await expect(toolbar.getByRole('button', { name: /^(Previous|Next) song$/ })).toHaveCount(0);
    await expect(page.getByTestId('barstock-toolbar-count')).toHaveCount(0);
    const boxes = await toolbarBoxes(page);
    expect(boxes.map((b) => b.name)).toContain('Close');
    expect(boxes.map((b) => b.name)).toContain('More options');
    expect(overlapsOf(boxes)).toEqual([]);
    for (const b of boxes) {
      expect(b.l, `${b.name} left`).toBeGreaterThanOrEqual(0);
      expect(b.r, `${b.name} right`).toBeLessThanOrEqual(390);
    }
    const pill = (await page.getByTestId('barstock-toolbar-pill').boundingBox())!;
    const close = (await toolbar.locator('[data-viewer-close]').boundingBox())!;
    expect(close.x).toBeGreaterThanOrEqual(pill.x + pill.width);
    // ⋯ opens with the paging rows first.
    const more = toolbar.getByRole('button', { name: 'More options' });
    await more.dispatchEvent('click');
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    const rows = page.locator('[data-overflow-menu] > div').getByRole('button');
    await expect(rows.nth(0)).toHaveAccessibleName('Previous song');
    await expect(rows.nth(1)).toHaveAccessibleName('Next song');
  });
}

// At iPad width in a setlist the count "2/3" is drawn: visible, left of the
// pill, overlapping nothing.
test('barstock at 820×1180 in a setlist: the count is visible, left of the pill, overlapping nothing', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await openSetlistBbm(page);
  await expect(page.getByTestId('barstock-paged-body')).toBeVisible();
  const count = page.getByTestId('barstock-toolbar-count');
  await expect(count).toBeVisible();
  await expect(count).toHaveText('2/3');
  const boxes = await toolbarBoxes(page);
  expect(overlapsOf(boxes)).toEqual([]);
  for (const b of boxes) {
    expect(b.l, `${b.name} left`).toBeGreaterThanOrEqual(0);
    expect(b.r, `${b.name} right`).toBeLessThanOrEqual(820);
  }
  const c = (await count.boundingBox())!;
  const pill = (await page.getByTestId('barstock-toolbar-pill').boundingBox())!;
  expect(c.x + c.width).toBeLessThanOrEqual(pill.x);
  // Vertically centred on the pill, within a pixel.
  expect(Math.abs((c.y + c.height / 2) - (pill.y + pill.height / 2))).toBeLessThanOrEqual(1);
  // The count overlaps neither the page indicator nor, when one is up, the
  // Groove Sync join badge (none in this fixture). This setlist row has no
  // note, so the song note badge is not checked here.
  const hits = await count.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const others = document.querySelectorAll('[data-testid="barstock-page-indicator"], [data-testid="groove-join-badge"]');
    return [...others].filter((o) => {
      const q = o.getBoundingClientRect();
      return q.width > 0 && r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom;
    }).map((o) => o.getAttribute('data-testid'));
  });
  expect(hits).toEqual([]);
  // The count is the pill's height, so the two read as a pair.
  expect(Math.abs(c.height - pill.height)).toBeLessThanOrEqual(0.5);
});

// The count used to take its ink from the ground under its midline, and that
// flipped on a 1px margin between 834×1194 (sheet) and 820×1180 (studio
// ground). On its own surface it is the same ink on the same tint at both.
test('barstock in a setlist: the count\'s ink and surface are the same at 834×1194 and 820×1180', async ({ page }) => {
  const looks: string[] = [];
  for (const viewport of [{ width: 834, height: 1194 }, { width: 820, height: 1180 }]) {
    await page.setViewportSize(viewport);
    if (looks.length === 0) await openSetlistBbm(page);
    const count = page.getByTestId('barstock-toolbar-count');
    await expect(count).toBeVisible();
    const look = await count.evaluate((el) => {
      const s = getComputedStyle(el);
      return { ink: s.color, fill: s.backgroundColor, border: s.borderTopColor, weight: s.fontWeight, size: s.fontSize };
    });
    expect(look.ink).toBe('rgb(138, 61, 30)');
    expect(parseColor(look.fill)!.a).toBeCloseTo(0.72, 2);
    looks.push(JSON.stringify(look));
  }
  expect(looks[1]).toBe(looks[0]);
});

// PR 3: the PDF viewer draws the same shared toolbar. Both viewers, opened
// from a row of the hermetic setlist (src/e2e/setlistNoteFixture.ts: All of
// Me Changes, Every Morning, All of Me Changes), so `setlistNav` is set and
// the count is drawn where the chart region is 640px or wider. Every Morning
// is the row opened (the middle one); for the PDF case the three rows are
// served as LilyPond charts and the generate route hands back the mock PDF.
const SETLIST_OWNED = '/setlist/e2e-setlist-note';
const SETLIST_SHARED = '/setlist/e2e-setlist-note-shared';
type Viewer = 'pdf' | 'barstock';

async function openSetlistRow(page: Page, viewer: Viewer, setlistPath = SETLIST_OWNED) {
  const format = viewer === 'pdf' ? 'standard' : 'barstock';
  const songs = [ALL_OF_ME_CHANGES, EVERY_MORNING_SONG].map((s) => ({ ...s, format }));
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs, total: songs.length } }));
  await page.route('**/api/v2/songs?**', (route) => route.fulfill({ json: { songs, total: songs.length, limit: 50, offset: 0 } }));
  await page.route('**/api/v2/generate', (route) => route.fulfill({ json: { url: '/setlist-width.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/setlist-width.pdf', (route) => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }));
  await page.goto(setlistPath);
  await page.getByText(EVERY_MORNING_TITLE, { exact: true }).first().click();
  const toolbar = page.getByTestId(`${viewer}-toolbar`);
  await expect(toolbar).toBeVisible();
  await expect(viewerHeading(page, viewer)).toHaveText(EVERY_MORNING_TITLE);
  await expect(toolbar.getByText('Song 2 of 3', { exact: true })).toBeAttached();
  return toolbar;
}

/** The viewer's own level-1 heading (the setlist page under it keeps its own). */
const viewerHeading = (page: Page, viewer: Viewer) =>
  page.getByTestId(viewer === 'pdf' ? 'pdf-chart-region' : 'barstock-viewer-root').getByRole('heading', { level: 1 });

/** Bring the toolbar up with a chart click and check it is showing (it fades
 *  and ignores real clicks otherwise). */
async function showToolbar(page: Page) {
  await showViewerToolbar(page);
  await expect(page.locator('[data-viewer-toolbar]')).toHaveClass(/opacity-100/);
}

/** No two of the pill's controls, the count and Close overlap; all on screen
 *  (left of `width`, inside the viewport's top and bottom); Close right of the pill. */
async function expectToolbarClear(page: Page, viewer: Viewer, width: number) {
  const boxes = await toolbarBoxes(page, viewer);
  const height = page.viewportSize()!.height;
  expect(boxes.map((b) => b.name)).toEqual(expect.arrayContaining(['Chart Options', 'More options', 'Close']));
  expect(overlapsOf(boxes)).toEqual([]);
  for (const b of boxes) {
    expect(b.l, `${b.name} left`).toBeGreaterThanOrEqual(0);
    expect(b.r, `${b.name} right`).toBeLessThanOrEqual(width);
    expect(b.t, `${b.name} top`).toBeGreaterThanOrEqual(0);
    expect(b.b, `${b.name} bottom`).toBeLessThanOrEqual(height);
  }
  const pill = (await page.getByTestId(`${viewer}-toolbar-pill`).boundingBox())!;
  const close = (await page.locator('[data-viewer-toolbar] [data-viewer-close]').boundingBox())!;
  expect(close.x).toBeGreaterThanOrEqual(pill.x + pill.width);
  return { boxes, pill, close };
}

for (const viewer of ['pdf', 'barstock'] as const) {
  for (const [width, height] of [[390, 844], [820, 1180], [1366, 1024]] as const) {
    test(`${viewer} in a setlist at ${width}×${height}, toolbar showing: pill, count and Close clear of each other and on screen`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openSetlistRow(page, viewer);
      await showToolbar(page);
      const { boxes } = await expectToolbarClear(page, viewer, width);
      const count = page.getByTestId(`${viewer}-toolbar-count`);
      if (width >= 640) {
        await expect(count).toBeVisible();
        await expect(count).toHaveText('2/3');
        expect(boxes.map((b) => b.name)).toContain('count');
        const c = (await count.boundingBox())!;
        const pill = (await page.getByTestId(`${viewer}-toolbar-pill`).boundingBox())!;
        expect(c.x + c.width).toBeLessThanOrEqual(pill.x);
      } else {
        await expect(count).toHaveCount(0);
      }
    });
  }
}

// Chart Options docks beside a PDF on a wide iPad in landscape: the chart
// region narrows, and the toolbar (count, pill, Close) moves left with it.
test('pdf in a setlist at 1366×1024 with Chart Options docked: Close and the pill are left of the panel', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 1024 });
  const toolbar = await openSetlistRow(page, 'pdf');
  await showToolbar(page);
  await toolbar.getByRole('button', { name: 'Chart Options', exact: true }).click();
  const frame = page.locator('[data-chart-options-frame]');
  await expect(frame).toHaveAttribute('data-docked', 'true');
  await expect(page.locator('[data-viewer-toolbar]')).toHaveClass(/opacity-100/);
  const panel = (await frame.boundingBox())!;
  expect(panel.x).toBeLessThan(1366);
  const { pill, close } = await expectToolbarClear(page, 'pdf', panel.x);
  expect(pill.x + pill.width).toBeLessThanOrEqual(panel.x);
  expect(close.x + close.width).toBeLessThanOrEqual(panel.x);
  // The region is still wider than 640, so the count stays.
  await expect(page.getByTestId('pdf-toolbar-count')).toBeVisible();
});

// Song paging in the PDF viewer is ⋯'s first two rows.
test('pdf in a setlist: ⋯ → Next song opens the next song, ⋯ → Previous song comes back', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  const toolbar = await openSetlistRow(page, 'pdf');
  const more = toolbar.getByRole('button', { name: 'More options' });
  const rows = page.locator('[data-overflow-menu] > div').getByRole('button');
  const pick = async (name: 'Previous song' | 'Next song') => {
    await showToolbar(page);
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await expect(rows.nth(0)).toHaveAccessibleName('Previous song');
    await expect(rows.nth(1)).toHaveAccessibleName('Next song');
    await page.locator('[data-overflow-menu]').getByRole('button', { name, exact: true }).click();
    await expect(more).toHaveAttribute('aria-expanded', 'false');
  };
  await pick('Next song');
  await expect(viewerHeading(page, 'pdf')).toHaveText(ALL_OF_ME_CHANGES_TITLE);
  await expect(toolbar.getByText('Song 3 of 3', { exact: true })).toBeAttached();
  await expect(page.getByTestId('pdf-toolbar-count')).toHaveText('3/3');
  await pick('Previous song');
  await expect(viewerHeading(page, 'pdf')).toHaveText(EVERY_MORNING_TITLE);
  await expect(toolbar.getByText('Song 2 of 3', { exact: true })).toBeAttached();
});

// Below 640px Share is the pill's first button and its Groove Sync panel opens
// rightward from Share's left edge. Before the shared component the PDF
// viewer's panel was right-anchored and opened about 90px off the left edge.
test('pdf at 390 with a band: the share panel off the pill\'s Share stays inside the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('e2e-groups', JSON.stringify([{ id: 'g1', name: 'Friday Band' }])));
  const toolbar = await openSetlistRow(page, 'pdf');
  const share = toolbar.getByTestId('pdf-toolbar-pill').getByRole('button', { name: 'Share with band', exact: true });
  await expect(share).toHaveCount(1);
  await showToolbar(page);
  await share.click();
  const panel = page.locator('[data-share-panel]');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Friday Band' })).toBeVisible();
  await expect(page.locator('[data-viewer-toolbar]')).toHaveClass(/opacity-100/);
  const box = (await panel.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(844);
});
