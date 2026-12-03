import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AA_NORMAL, composite, contrastRatio, parseColor } from '../src/utils/contrast';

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
// in the paged toolbar's controls row, at every width; it used to be a small
// badge beside the title.
for (const [width, height] of [[1192, 834], [390, 844]] as const) {
  test(`barstock at ${width}: the Chart Options chip sits inside the toolbar row and opens the modal`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const toolbar = await openChart(page, 'barstock', CROWDED);
    await expect(page.getByTestId('barstock-paged-body')).toBeVisible();
    const chip = toolbar.getByRole('button', { name: 'Chart Options', exact: true });
    await expect(chip).toHaveCount(1);
    await expect(chip).toBeVisible();
    const bar = (await toolbar.boundingBox())!;
    const box = (await chip.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(bar.x);
    expect(box.x + box.width).toBeLessThanOrEqual(bar.x + bar.width);
    expect(box.y).toBeGreaterThanOrEqual(bar.y);
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y + bar.height);
    // The 56px round toolbar button, in the controls row (not the title's
    // group) and never folded into ⋯.
    expect(Math.round(box.height)).toBe(56);
    expect(await chip.evaluate((el) => ({
      inControls: el.closest('[data-viewer-toolbar] > div:last-child') !== null,
      inMenu: el.closest('[data-overflow-menu]') !== null,
    }))).toEqual({ inControls: true, inMenu: false });
    // The toolbar auto-hides and ignores real clicks when faded; dispatch it.
    await chip.dispatchEvent('click');
    await expect(page.getByText('Your view')).toBeVisible();
  });
}

// #737: the chip's label measured in the real browser on what is actually
// beneath it — its own tint, the toolbar's black/25 wash, and the first
// painted ground under its centre (the page's sheet) — in both appearances.
for (const theme of ['light', 'dark'] as const) {
  test(`barstock key chip label clears AA on the translucent toolbar under ${theme} appearance`, async ({ page }) => {
    await page.setViewportSize({ width: 1192, height: 834 });
    const toolbar = await openChart(page, 'barstock', {});
    await expect(page.getByTestId('barstock-paged-body')).toBeVisible();
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    const chip = toolbar.getByRole('button', { name: 'Chart Options', exact: true });
    const measured = await chip.evaluate((button) => {
      const label = button.querySelector('span') as HTMLElement;
      const bar = button.closest('[data-viewer-toolbar]') as HTMLElement;
      const r = label.getBoundingClientRect();
      const under = document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        .find((el) => !bar.contains(el) && !['rgba(0, 0, 0, 0)', 'transparent'].includes(getComputedStyle(el).backgroundColor));
      return {
        label: getComputedStyle(label).color,
        tint: getComputedStyle(label).backgroundColor,
        wash: getComputedStyle(bar).backgroundColor,
        ground: under ? getComputedStyle(under).backgroundColor : 'none',
        groundIsSheet: !!under?.classList.contains('sb-sheet'),
      };
    });
    expect(measured.groundIsSheet, JSON.stringify(measured)).toBe(true);
    const surface = composite(parseColor(measured.tint)!, composite(parseColor(measured.wash)!, parseColor(measured.ground)!));
    const ratio = contrastRatio(parseColor(measured.label)!, surface);
    expect(ratio, `${theme}: ${ratio.toFixed(2)}:1 ${JSON.stringify(measured)}`).toBeGreaterThanOrEqual(AA_NORMAL);
  });
}

// #737 final review: on a phone with catalog paging (Previous/Next song) the
// row's left group can shrink below its content, and the chip, painted on
// top, covered part of Next song at a 20px root. The phone row drops the n/N
// counter and tightens the chip, so no two controls overlap and the title
// keeps some width. B♭m is the widest chip.
for (const remPx of [16, 20] as const) {
  test(`barstock at 390 with catalog paging, ${remPx}px root: no two toolbar controls overlap, the title keeps width`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const songs = ['Paging One', 'Paging Two', 'Paging Three'].map((title) => ({
      title, default_key: 'bfm', format: 'barstock', tempo_bpm: 120, time_signature: '4/4',
      chart_content: `Title: ${title}\nKey: Bbm\nTempo: 120\nTime: 4/4\n\n[A]\n| Bbm | F7 |`,
      available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
    }));
    await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs, total: songs.length } }));
    await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs, total: songs.length } }));
    await page.goto('/browse');
    await page.addStyleTag({ content: `html { font-size: ${remPx}px !important; }` });
    await page.getByRole('heading', { name: 'Paging Two' }).click();
    const toolbar = page.locator('[data-viewer-toolbar]');
    await expect(toolbar.getByRole('button', { name: 'Next song' })).toBeVisible();
    await expect(toolbar.getByRole('button', { name: 'Chart Options', exact: true })).toHaveText('Bm');
    const { boxes, title } = await toolbar.evaluate((bar) => {
      const boxes: { name: string; l: number; r: number; t: number; b: number }[] = [];
      for (const el of bar.querySelectorAll('button')) {
        if (el.closest('[data-overflow-menu] > div')) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        boxes.push({ name: el.getAttribute('aria-label') ?? '', l: r.left, r: r.right, t: r.top, b: r.bottom });
      }
      return { boxes, title: bar.querySelector('h1')!.getBoundingClientRect().width };
    });
    const overlaps: string[] = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b && b.t < a.b) overlaps.push(`${a.name} [${a.l}, ${a.r}] × ${b.name} [${b.l}, ${b.r}]`);
      }
    }
    expect(overlaps).toEqual([]);
    expect(Math.max(...boxes.map(b => b.r))).toBeLessThanOrEqual(390);
    expect(title, `title width ${title}`).toBeGreaterThan(remPx === 16 ? 64 : 0);
  });
}
