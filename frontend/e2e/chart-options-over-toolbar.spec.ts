import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Chart Options on a phone, both viewers: while the modal is open, nothing of the viewer toolbar shows
 * inside the modal's box and nothing of it takes a tap there. The toolbar sits at the top right of the
 * chart; the modal is centred, and on a short phone screen (390×664, a phone browser with its bars showing)
 * its top row lies across the toolbar. Measured with boxes and elementFromPoint, not pictures.
 *
 * Hermetic: `vite --mode e2e`, every /api call mocked.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const FOUR_PAGES = path.join(here, 'fixtures/mock-4pages.pdf');
const TITLE = 'All of Me';

const PDF_SONG = {
  title: TITLE, default_key: 'c', format: 'standard', composer: 'Gerald Marks',
  tempo_bpm: 120, time_signature: '4/4',
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
};

const BARSTOCK_SONG = {
  title: TITLE, default_key: 'c', format: 'barstock', tempo_bpm: 120, time_signature: '4/4',
  chart_content: `Title: ${TITLE}\nKey: C\nTempo: 120\nTime: 4/4\n\n[A]\n${Array.from(
    { length: 16 },
    (_, i) => `| C | E7 | A7 | Dm |\nLine ${i + 1} of the chord chart`,
  ).join('\n')}\n`,
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: true, composer: 'Gerald Marks',
};

type Size = { width: number; height: number };

async function openPdf(page: Page, size: Size) {
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [PDF_SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [PDF_SONG], total: 1 } }));
  await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/layer.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/layer.pdf', route => route.fulfill({ path: FOUR_PAGES, contentType: 'application/pdf' }));
  await page.setViewportSize(size);
  await page.goto('/browse');
  await page.getByRole('heading', { name: TITLE }).click();
  await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
}

async function openBarstock(page: Page, size: Size) {
  // The paged viewer scales from the device's short side; pin the viewport's.
  await page.addInitScript(([w, h]) => {
    Object.defineProperty(Screen.prototype, 'width', { get: () => w, configurable: true });
    Object.defineProperty(Screen.prototype, 'height', { get: () => h, configurable: true });
  }, [size.width, size.height]);
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [BARSTOCK_SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [BARSTOCK_SONG], total: 1 } }));
  await page.setViewportSize(size);
  await page.goto('/browse');
  await page.getByRole('heading', { name: TITLE }).click();
  await expect(page.locator('.sbv-page').first()).toBeVisible();
}

/** With the modal open and the toolbar still drawn: the toolbar's buttons that lie in the modal's box, how
 *  many of them are topmost at their own centre, how many points of an 8 px grid over the modal's box belong
 *  to something other than the modal, and the opacity of the modal's surface. */
const layering = (page: Page) => page.evaluate(() => {
  const panel = document.querySelector<HTMLElement>('[data-chart-options-frame] [role="dialog"]')!;
  const toolbar = document.querySelector<HTMLElement>('[data-viewer-toolbar]')!;
  const p = panel.getBoundingClientRect();
  const inBox: string[] = [];
  const takesTap: string[] = [];
  for (const el of toolbar.querySelectorAll('button')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const left = Math.max(r.left, p.left), right = Math.min(r.right, p.right);
    const top = Math.max(r.top, p.top), bottom = Math.min(r.bottom, p.bottom);
    if (right <= left || bottom <= top) continue;
    const name = el.getAttribute('aria-label') ?? el.textContent ?? '';
    inBox.push(name);
    if (toolbar.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))) takesTap.push(name);
  }
  let points = 0;
  let notTheModal = 0;
  for (let x = p.left + 2; x < p.right; x += 8) {
    for (let y = p.top + 2; y < p.bottom; y += 8) {
      points += 1;
      if (!panel.contains(document.elementFromPoint(x, y))) notTheModal += 1;
    }
  }
  const alpha = (color: string) => {
    const parts = color.match(/[\d.]+/g)!.map(Number);
    return parts.length > 3 ? parts[3] : 1;
  };
  const style = getComputedStyle(panel);
  return {
    toolbarShown: toolbar.classList.contains('opacity-100'),
    inBox, takesTap, points, notTheModal,
    surfaceAlpha: alpha(style.backgroundColor) * Number(style.opacity),
    panel: { left: p.left, top: p.top, right: p.right, bottom: p.bottom },
  };
});

const chip = (page: Page) => page.getByRole('button', { name: 'Chart Options', exact: true });
const frame = (page: Page) => page.locator('[data-chart-options-frame]');

for (const viewer of ['PDF', 'BarStock'] as const) {
  for (const size of [{ width: 390, height: 664 }, { width: 390, height: 844 }]) {
    test(`${viewer} viewer at ${size.width}×${size.height}: the toolbar neither shows nor takes a tap inside Chart Options`, async ({ page }) => {
      if (viewer === 'PDF') await openPdf(page, size);
      else await openBarstock(page, size);
      // The exact name is the key chip's alone, with the modal shut and with it open.
      await expect(chip(page)).toHaveCount(1);
      await chip(page).click();
      const panel = page.getByRole('dialog', { name: TITLE });
      await expect(panel).toBeVisible();
      await expect(panel.getByText('Chart Options', { exact: true })).toBeVisible();
      await expect(frame(page)).not.toHaveAttribute('data-docked', 'true');
      // Open, the name is still the chip's alone: the dialog is named by the song's title, and "Chart
      // Options" under it is a line of text, not a name.
      await expect(chip(page)).toHaveCount(1);

      const m = await layering(page);
      // The toolbar is still drawn (the chip's tap just used it), so this measures it, not its absence.
      expect(m.toolbarShown).toBe(true);
      // On the short screen the modal reaches the top of the window: the toolbar is under its top row.
      if (size.height === 664) expect(m.inBox.length, 'toolbar buttons lying in the modal\'s box').toBeGreaterThan(0);
      expect(m.takesTap, 'toolbar buttons topmost inside the modal\'s box').toEqual([]);
      expect(m.points).toBeGreaterThan(1000);
      expect(m.notTheModal, 'points in the modal\'s box that are not the modal').toBe(0);
      expect(m.surfaceAlpha, 'the modal\'s surface is opaque: nothing shows through').toBe(1);

      // A real tap where the toolbar's Metronome button lies: when that is inside the modal's box the modal
      // takes it, so no metronome opens and the modal stays.
      const metronome = (await page.locator('[data-viewer-toolbar]').getByRole('button', { name: 'Metronome', exact: true }).boundingBox())!;
      const at = { x: metronome.x + metronome.width / 2, y: metronome.y + metronome.height / 2 };
      if (at.x > m.panel.left && at.x < m.panel.right && at.y > m.panel.top && at.y < m.panel.bottom) {
        await page.mouse.click(at.x, at.y);
        await expect(page.locator('[data-metronome-overlay]')).toHaveCount(0);
        await expect(panel).toBeVisible();
      }

      // Escape closes the modal and hands focus back to the chip.
      await page.keyboard.press('Escape');
      await expect(frame(page)).toHaveCount(0);
      await expect(chip(page)).toBeFocused();
    });
  }
}
