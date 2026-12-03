import { test, expect, type Locator } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { showViewerToolbar } from './viewerChrome.js';

const mockPdf = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/mock.pdf');

type Rect = { left: number; top: number; right: number; bottom: number };

/** #626 layering check: among `rows`, find the first whose box overlaps
 *  `panel` (where the metronome panel sat), and report whether a real tap at
 *  the centre of that overlap lands on the row — elementFromPoint, not
 *  toBeVisible or a z-index class. null when no row overlaps the panel. */
async function hitTestRowUnder(rows: Locator, panel: Rect): Promise<{ label: string; topmost: boolean } | null> {
  return rows.evaluateAll((els, p) => {
    for (const el of els) {
      const r = el.getBoundingClientRect();
      const left = Math.max(r.left, p.left), right = Math.min(r.right, p.right);
      const top = Math.max(r.top, p.top), bottom = Math.min(r.bottom, p.bottom);
      if (right <= left || bottom <= top) continue;
      const hitEl = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      return { label: el.getAttribute('aria-label') ?? el.textContent ?? '', topmost: el.contains(hitEl) };
    }
    return null;
  }, panel);
}

// Counts real hits across the viewport loop below (#626 round 3 review): the
// per-viewport skip annotation is fine for a genuine no-overlap layout at one
// viewport, but if a future layout made no row overlap at every viewport the
// spec would pass green without ever asserting anything. Failing when the
// running count is still 0 after the loop closes that hole. `serial` keeps
// these three tests in one worker so the shared counter and the afterAll
// below see every run.
let overlayHitCount = 0;

test.describe.serial('PDF floating panels layering across viewports (#624)', () => {
  test.afterAll(() => {
    expect(overlayHitCount, 'no viewport in the loop found a ⋯ row overlapping the metronome panel — the layering hit-test never actually ran').toBeGreaterThan(0);
  });

  for (const viewport of [{ width: 1440, height: 1000 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
    test(`PDF floating panels and fullscreen at ${viewport.width}px (#624)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const song = { title: 'Overlay Chart', default_key: 'c', format: 'standard', available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false };
    await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
    await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
    await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/overlay.pdf', cached: true, generation_time_ms: 1 } }));
    await page.route('**/overlay.pdf', route => route.fulfill({ path: mockPdf, contentType: 'application/pdf' }));
    await page.goto('/browse');
    await page.getByRole('heading', { name: song.title }).click();
    const more = page.getByRole('button', { name: 'More options' });
    await more.click();
    const menu = page.locator('[data-overflow-menu] > div');
    // Near-opaque so its options read over the chart (VIEWER_MENU_SURFACE,
    // ruled 2026-10-30), with medium-weight labels.
    await expect(menu).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.95)');
    await expect(menu).toHaveCSS('font-weight', '500');
    // Metronome is a fixed toolbar button now (ruled 2026-11-02); the menu
    // rows are checked on Send feedback, which always lives in ⋯.
    const menuRow = menu.getByRole('button', { name: 'Send feedback', exact: true });
    const row = page.getByRole('button', { name: 'Metronome', exact: true });
    // Dark floating ink over the white sheet (ruled 2026-09-25): the row's
    // text-ink-strong resolves to .viewer-floating-ink's #111111.
    await expect(menuRow).toHaveCSS('color', 'rgb(17, 17, 17)');
    await menuRow.hover();
    await expect(menuRow).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.2)');
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    // Open ⋯ again, so the Metronome tap below has a menu to close (#872:
    // asserted right after ⋯ was closed, this could not fail). That tap is
    // spent on the dismissal (#676: one action per tap); the next one opens
    // the metronome.
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await row.click();
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-metronome-overlay]')).toHaveCount(0);
    await row.click();
    const overlay = page.locator('[data-metronome-overlay]');
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveCSS('z-index', '90');
    // #660: 1440×1000 is landscape and ≥1000px, so the metronome docks beside
    // the chart as an opaque column (nothing is under it); the other two
    // viewports float the translucent panel over the chart as before.
    const docked = viewport.width > viewport.height && viewport.width >= 1000;
    if (docked) {
      await expect(overlay).toHaveAttribute('data-docked', 'true');
      await expect(overlay.locator(':scope > div')).toHaveClass(/\bbg-panel\b/);
    } else {
      await expect(overlay).not.toHaveAttribute('data-docked', 'true');
      await expect(overlay.locator(':scope > div')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.6)');
    }
    expect(await overlay.evaluate(el => el.parentElement === document.body)).toBe(true);
    expect(await overlay.evaluate(el => {
      const r = el.firstElementChild!.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + 20));
    })).toBe(true);
    await test.info().attach(`viewer-panels-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' });
    // #626: one floating surface at a time. Real pointer input reaches the
    // toolbar through the floating layer, and the ⋯ menu it opens is the
    // topmost thing on screen — the metronome closed rather than cover it.
    const panelRect = await overlay.evaluate(el => {
      const r = el.firstElementChild!.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    });
    await more.click();
    await expect(page.locator('[data-metronome-panel]')).toHaveCount(0);
    const hit = await hitTestRowUnder(page.locator('[data-overflow-menu] > div button'), panelRect);
    if (hit) {
      overlayHitCount++;
      expect(hit.topmost, `⋯ row "${hit.label}" is not topmost where the metronome panel was`).toBe(true);
    } else {
      test.info().annotations.push({ type: 'skip', description: `no ⋯ row overlaps the metronome panel at ${viewport.width}px; layering hit-test not applicable` });
    }
    // An outside tap dismisses the floating metronome; a docked one is beside
    // the chart, so a tap on the chart is the chart's — it hides the toolbar
    // (#676) and leaves the panel to Escape. The ⋯ menu is still open from
    // the hit-test; close it, then open the metronome from its own button.
    await more.click();
    await row.click();
    await expect(overlay).toBeVisible();
    const toolbar = page.getByTestId('pdf-toolbar');
    await page.mouse.click(5, 155);
    if (docked) {
      await expect(overlay).toBeVisible();
      // Under NAV_HIDE_MS: the tap's doing, not the timer's.
      await expect(toolbar).toHaveClass(/\bopacity-0\b/, { timeout: 1000 });
      await page.keyboard.press('Escape');
      // The faded toolbar takes no clicks; a chart click brings it back
      // (#853: mouse movement no longer does).
      await showViewerToolbar(page);
      await expect(toolbar).toHaveClass(/\bopacity-100\b/);
    } else {
      // The dismissing tap is spent on the dismissal (#676 ruling 2).
      await expect(toolbar).toHaveClass(/\bopacity-100\b/);
    }
    await expect(overlay).toHaveCount(0);
    await more.click();
    await page.getByRole('button', { name: 'Fullscreen', exact: true }).click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await row.click();
    await expect(overlay).toBeVisible();
    expect(await overlay.evaluate(el => el.parentElement === document.fullscreenElement)).toBe(true);
    expect(await overlay.evaluate(el => {
      const r = el.firstElementChild!.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + 20));
    })).toBe(true);
    });
  }
});

for (const format of ['standard', 'barstock']) {
  test(`${format}: toolbar starts playback with the floating metronome open`, async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    const song = { title: 'Toolbar Playback', default_key: 'c', format, tempo_bpm: 120, time_signature: '4/4', chart_content: 'Title: Toolbar Playback\nKey: C\nTempo: 120\nTime: 4/4\n\n[A]\n| C | G |', available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false };
    await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
    await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
    await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/overlay.pdf', cached: true, generation_time_ms: 1 } }));
    await page.route('**/overlay.pdf', route => route.fulfill({ path: mockPdf, contentType: 'application/pdf' }));
    await page.goto('/browse');
    await page.getByRole('heading', { name: song.title }).click();
    const button = page.getByRole('button', { name: 'Metronome', exact: true });
    await button.click();
    const overlay = page.locator('[data-metronome-overlay]');
    await expect(overlay).toBeVisible();
    await page.mouse.click(5, 155);
    await expect(overlay).toHaveCount(0);
    await button.click();
    await expect(overlay).toBeVisible();
    await button.click();
    await expect(overlay).toHaveCount(0);
    // The toolbar icon's playing tone is driven by the real metronome engine.
    await expect(button.locator('svg')).toHaveCSS('color', 'rgb(51, 179, 77)');
    await button.click();
    await expect(button.locator('svg')).toHaveCSS('color', 'rgb(255, 128, 0)');
  });
}

test('barstock: a modal opened with the metronome up is the topmost surface (#626)', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  const song = { title: 'Layered Barstock', default_key: 'c', format: 'barstock', tempo_bpm: 120, time_signature: '4/4', chart_content: 'Title: Layered Barstock\nKey: C\nTempo: 120\nTime: 4/4\n\n[A]\n| C | G |', available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false };
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
  await page.goto('/browse');
  await page.getByRole('heading', { name: song.title }).click();
  const overlay = page.locator('[data-metronome-overlay]');
  await page.getByRole('button', { name: 'Metronome', exact: true }).click();
  await expect(overlay).toBeVisible();
  const panelRect = await overlay.evaluate(el => {
    const r = el.firstElementChild!.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  });
  await page.getByRole('button', { name: 'Add to Setlist' }).click();
  await expect(page.getByRole('heading', { name: 'Add to Setlist' })).toBeVisible();
  await expect(page.locator('[data-metronome-panel]')).toHaveCount(0);
  // The modal's panel (heading -> header row -> panel), where it overlaps the metronome's.
  const modalPanel = page.getByRole('heading', { name: 'Add to Setlist' }).locator('xpath=../..');
  const hit = await hitTestRowUnder(modalPanel, panelRect);
  // Final review test hygiene: a single viewport, so no overlap would mean
  // the hit-test never ran and the case passed silently. Fail instead, as the
  // PDF loop's counter does.
  expect(hit, 'the Add to Setlist panel does not overlap where the metronome panel was at 820px — the layering hit-test never ran').not.toBeNull();
  expect(hit!.topmost, 'the Add to Setlist panel is not topmost where the metronome panel was').toBe(true);
});
