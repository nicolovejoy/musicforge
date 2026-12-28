import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The metronome redesign (docs/superpowers/specs/2026-12-27-metronome-redesign-design.md):
 * the bottom sheet on a phone and a portrait tablet, the docked column on a
 * wide landscape screen, and the scrub ruler a press held on the pill's tempo
 * number raises. Both chart viewers, three sizes, five states. Each state is
 * measured and written as a screenshot to
 * docs/superpowers/specs/2026-12-27-metronome-redesign-mocks/screenshots-built/.
 *
 * Hermetic: `vite --mode e2e`, all /api traffic mocked. The real metronome
 * runs: the browser is launched with `--mute-audio` (playwright.config.ts).
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const FOUR_PAGES = path.join(here, 'fixtures/mock-4pages.pdf');
const SHOTS = path.join(here, '../../docs/superpowers/specs/2026-12-27-metronome-redesign-mocks/screenshots-built');

type Size = { width: number; height: number };
const SIZES: Size[] = [
  { width: 390, height: 844 },
  { width: 820, height: 1180 },
  { width: 1366, height: 1024 },
];
const COLUMN_WIDTH = 420;
const SHEET_MAX_WIDTH = 560;
const MIN_TARGET = 44;

const PDF_TITLE = 'Redesign PDF Chart';
const PDF_SONG = {
  title: PDF_TITLE, default_key: 'c', format: 'standard',
  tempo_bpm: 120, time_signature: '4/4',
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
};

const BARSTOCK_TITLE = 'Redesign Chord Chart';
const BARSTOCK_SONG = {
  title: BARSTOCK_TITLE, default_key: 'c', format: 'barstock', tempo_bpm: 120, time_signature: '4/4',
  chart_content: `Title: ${BARSTOCK_TITLE}\nKey: C\nTempo: 120\nTime: 4/4\n\n[A]\n${Array.from(
    { length: 48 },
    (_, i) => `| C | Am7 | Dm7 | G7 |\nLine ${i + 1} of the redesign chart, words to fill a row`,
  ).join('\n')}\n`,
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: true, composer: 'E2E Fixture',
};

async function openPdf(page: Page, size: Size) {
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [PDF_SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [PDF_SONG], total: 1 } }));
  await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/redesign.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/redesign.pdf', route => route.fulfill({ path: FOUR_PAGES, contentType: 'application/pdf' }));
  await page.setViewportSize(size);
  await page.goto('/browse');
  await page.getByRole('heading', { name: PDF_TITLE }).click();
  await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
}

async function openBarstock(page: Page, size: Size) {
  // The BarStock viewer picks its layout from the device's screen: pin it to the viewport.
  await page.addInitScript(([w, h]) => {
    Object.defineProperty(Screen.prototype, 'width', { get: () => w, configurable: true });
    Object.defineProperty(Screen.prototype, 'height', { get: () => h, configurable: true });
  }, [size.width, size.height]);
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [BARSTOCK_SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [BARSTOCK_SONG], total: 1 } }));
  await page.setViewportSize(size);
  await page.goto('/browse');
  await page.getByRole('heading', { name: BARSTOCK_TITLE }).click();
  await expect(page.getByTestId('barstock-viewer-root')).toBeVisible();
}

const VIEWERS = [
  { id: 'pdf', name: 'PDF viewer', open: openPdf },
  { id: 'barstock', name: 'BarStock viewer', open: openBarstock },
] as const;

const overlay = (page: Page) => page.locator('[data-metronome-overlay]');
const panel = (page: Page) => page.locator('[data-metronome-panel]');
const pill = (page: Page) => page.locator('[data-metronome-floating-control]');
const ruler = (page: Page) => page.locator('[data-metronome-ruler]');
const docks = (size: Size) => size.width > size.height && size.width >= 1000;
/** The toolbar auto-hides and ignores real clicks when faded; dispatch the click. */
const tapToolbar = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).dispatchEvent('click');

async function openPanel(page: Page) {
  await tapToolbar(page, 'Metronome');
  await expect(overlay(page)).toHaveCount(1);
  await expect(panel(page)).toBeVisible();
}

/** A paused session with the panel closed: the pill is on the chart. */
async function pausedSession(page: Page) {
  await openPanel(page);
  await overlay(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect(overlay(page)).toHaveCount(0);
  await pill(page).getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(pill(page).getByRole('button', { name: 'Play', exact: true })).toBeVisible();
}

async function shot(page: Page, viewer: string, state: string, size: Size) {
  const file = path.join(SHOTS, `${viewer}-${state}-${size.width}.png`);
  const body = await page.screenshot({ path: file, fullPage: true });
  await test.info().attach(`${viewer}-${state}-${size.width}`, { body, contentType: 'image/png' });
}

async function expectNoSidewaysOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Every control in the panel under 44px in either dimension (a range input: its height;
 *  a switch: the row that is its label). */
async function smallTargets(page: Page, min: number): Promise<string[]> {
  return panel(page).evaluate((root, minPx) => {
    const out: string[] = [];
    for (const el of root.querySelectorAll<HTMLElement>('button, select, input, [role="slider"], [role="switch"]')) {
      // A switch's target is its row: the label around it and its words.
      const target = el.getAttribute('role') === 'switch' ? (el.closest('label') ?? el) : el;
      const box = target.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) continue;
      const range = el instanceof HTMLInputElement && el.type === 'range';
      const name = el.getAttribute('aria-label') ?? el.textContent?.trim() ?? el.tagName;
      if (box.height < minPx - 0.5 || (!range && box.width < minPx - 0.5)) {
        out.push(`${name}: ${Math.round(box.width)}x${Math.round(box.height)}`);
      }
    }
    return out;
  }, min);
}

for (const viewer of VIEWERS) {
  for (const size of SIZES) {
    test.describe(`${viewer.name} at ${size.width}x${size.height}`, () => {
      test.use({ hasTouch: viewer.id === 'barstock' });

      test('closed: a paused session shows the pill and no panel', async ({ page }) => {
        await viewer.open(page, size);
        await pausedSession(page);
        await expect(pill(page)).toBeVisible();
        await expect(overlay(page)).toHaveCount(0);
        await expect(ruler(page)).toHaveCount(0);
        await shot(page, viewer.id, 'closed', size);
      });

      test('open: the sheet at the bottom edge, or the docked column, with 44px controls', async ({ page }) => {
        await viewer.open(page, size);
        await openPanel(page);
        const box = (await panel(page).boundingBox())!;
        if (docks(size)) {
          await expect(overlay(page)).toHaveAttribute('data-docked', 'true');
          expect(Math.round(box.width)).toBe(COLUMN_WIDTH);
          expect(Math.round(box.x + box.width)).toBe(size.width);
        } else {
          await expect(overlay(page)).not.toHaveAttribute('data-docked', 'true');
          expect(Math.round(box.y + box.height)).toBe(size.height);
          expect(Math.round(box.width)).toBe(Math.min(size.width, SHEET_MAX_WIDTH));
          // Centred, and opaque: the panel's own ground.
          expect(Math.round(box.x)).toBe(Math.round((size.width - box.width) / 2));
          await expect(panel(page)).toHaveClass(/\bbg-panel\b/);
        }
        await expect(panel(page).getByRole('button', { name: 'Show more', exact: true })).toBeVisible();
        expect(await smallTargets(page, MIN_TARGET)).toEqual([]);
        await expectNoSidewaysOverflow(page);
        // The pill is not drawn while the panel is open.
        await expect(pill(page)).toHaveCount(0);
        await shot(page, viewer.id, 'open', size);
      });

      test('more: Show more opens the advanced settings inside 85% of the screen', async ({ page }) => {
        await viewer.open(page, size);
        await openPanel(page);
        await panel(page).getByRole('button', { name: 'Show more', exact: true }).click();
        await expect(panel(page).getByRole('button', { name: 'Show less', exact: true })).toBeVisible();
        await expect(panel(page).getByText('Preview on chart open')).toHaveCount(1);
        const box = (await panel(page).boundingBox())!;
        if (!docks(size)) {
          expect(box.height).toBeLessThanOrEqual(size.height * 0.85 + 1);
          expect(Math.round(box.y + box.height)).toBe(size.height);
        }
        expect(await smallTargets(page, MIN_TARGET)).toEqual([]);
        await expectNoSidewaysOverflow(page);
        await shot(page, viewer.id, 'more', size);
      });

      test('playing: Play in the panel closes it and the pill shows its beat dots', async ({ page }) => {
        await viewer.open(page, size);
        await openPanel(page);
        await overlay(page).getByRole('button', { name: 'Play', exact: true }).click();
        await expect(overlay(page)).toHaveCount(0);
        await expect(pill(page)).toBeVisible();
        await expect(pill(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
        // Four beat dots in 4/4, between the number and the caret.
        await expect(pill(page).locator('div.rounded-full.transition-all')).toHaveCount(4);
        await shot(page, viewer.id, 'playing', size);
        await pill(page).getByRole('button', { name: 'Pause', exact: true }).click();
      });

      test('held: a press held on the tempo number raises the ruler; release lowers it and opens nothing', async ({ page }) => {
        await viewer.open(page, size);
        await pausedSession(page);
        const readout = pill(page).getByRole('slider', { name: /^Tempo \d+ BPM/ });
        const r = (await readout.boundingBox())!;
        await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
        await page.mouse.down();
        await page.waitForTimeout(450);
        await expect(ruler(page)).toBeVisible();
        const box = (await ruler(page).boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(size.width);
        expect(box.y + box.height).toBeLessThanOrEqual(size.height);
        // Nothing clips it: the pixel at its centre is the ruler's own.
        const onTop = await page.evaluate(([x, y]) => {
          const hit = document.elementFromPoint(x, y);
          // The ruler takes no pointer input, so the hit is what lies under it; check it is painted instead.
          const el = document.querySelector<HTMLElement>('[data-metronome-ruler]')!;
          let clipped = false;
          for (let p = el.parentElement; p; p = p.parentElement) {
            const style = getComputedStyle(p);
            if (style.overflow === 'visible' && style.overflowX === 'visible' && style.overflowY === 'visible') continue;
            const b = p.getBoundingClientRect();
            const e = el.getBoundingClientRect();
            if (e.left < b.left - 0.5 || e.top < b.top - 0.5 || e.right > b.right + 0.5 || e.bottom > b.bottom + 0.5) clipped = true;
          }
          return { clipped, hit: !!hit };
        }, [box.x + box.width / 2, box.y + box.height / 2]);
        expect(onTop.clipped).toBe(false);
        await shot(page, viewer.id, 'held', size);

        // A slide moves the tempo and the ruler's number with it.
        await page.mouse.move(r.x + r.width / 2 + 40, r.y + r.height / 2, { steps: 4 });
        await expect(ruler(page).locator('[data-metronome-ruler-bpm]')).toHaveText('130');
        await page.mouse.up();
        await expect(ruler(page)).toHaveCount(0);
        await expect(overlay(page)).toHaveCount(0);
        await expect(pill(page)).toBeVisible();
      });

      test('a click on the chart closes the open panel', async ({ page }) => {
        await viewer.open(page, size);
        await openPanel(page);
        // Left of the column, or above the sheet; clear of the toolbar.
        await page.mouse.click(Math.min(300, size.width / 2), size.height * 0.4);
        await expect(overlay(page)).toHaveCount(0);
      });
    });
  }
}

// The cost named with the redesign (design doc, call 1): with the panel open a
// real tap on a BarStock row closes the panel and is spent on that, at every
// size, so a start row cannot be armed before the first Play. Once a session
// is live (played, then paused) the rows arm with the panel closed.
for (const size of SIZES) {
  test.describe(`BarStock rows at ${size.width}x${size.height}`, () => {
    test.use({ hasTouch: true });

    test('a tap on a row with the panel open closes the panel and arms nothing; with a paused session it arms the row', async ({ page }) => {
      await openBarstock(page, size);
      // Scoped to the drawn page: the viewer keeps measuring copies off screen.
      const rows = page.locator('.sbv-page .sb-line[data-measure-start]');
      const armed = page.locator('.sbv-page .sb-dot-armed');
      const tapRow = async (n: number) => {
        const box = (await rows.nth(n).boundingBox())!;
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      };

      // No session, panel closed: a row tap is a chart tap.
      await tapRow(2);
      await expect(armed).toHaveCount(0);
      await expect(overlay(page)).toHaveCount(0);

      // Panel open, before any Play: the tap closes the panel and arms nothing.
      await openPanel(page);
      await tapRow(2);
      await expect(overlay(page)).toHaveCount(0);
      await expect(armed).toHaveCount(0);

      // A session, paused, panel closed: the tap arms the row.
      await pausedSession(page);
      await tapRow(2);
      await expect(armed).toHaveCount(1);
      await expect(overlay(page)).toHaveCount(0);
    });
  });
}
