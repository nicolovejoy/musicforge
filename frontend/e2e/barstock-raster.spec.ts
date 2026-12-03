import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { MONDAY_SONG, PRINT_SONG } from './fixtures/barstockSongs';
import { MIN_INK_SHARE, MIN_NON_WHITE_SHARE, inkShares } from './pngInk';

/**
 * #856 spike: can the laid-out BarStock sheet be drawn to an image
 * faithfully? The rasteriser (`src/components/print/rasterizeSheet.ts`,
 * reached through the e2e-only `window.__e2eRasterize`, src/e2e/rasterizeSeam.ts)
 * draws the paged viewer's displayed sheet at the screen's own pixel scale;
 * a screenshot clipped to the same sheet is the reference. Both PNGs are
 * kept under `e2e/_tmp/` (untracked) for a look by eye.
 *
 * Runs on chromium, and on WebKit with `PW_WEBKIT=1 … --project=webkit`
 * (playwright.config.ts; local only, never on CI).
 *
 * Hermetic: `vite --mode e2e` (auth/profile seam), API traffic mocked here.
 */

const TMP_DIR = join(dirname(fileURLToPath(import.meta.url)), '_tmp');

/** A pixel differs when any channel differs by more than this. */
const CHANNEL_TOLERANCE = 48;
/**
 * Pixels allowed to differ with no match within one pixel in the other
 * image, as a share of the sheet. This, not the plain differing share, is
 * asserted: WebKit sets some rows a device pixel apart from the screen (the
 * same layout, rounded differently), which the plain count reads as every
 * glyph edge differing (1.44 % on Monday, against 0 unshifted), so a longer
 * chart could cross a plain threshold with no defect. A real defect (a row
 * moved further, a glyph missing, a wrong font) is unshifted.
 */
const MAX_UNSHIFTED_SHARE = 0.001;

type MockSong = { title: string };

/**
 * A desktop window wider than tall, sized so the paged viewer draws its page
 * at screen scale 1 (`viewerGeometry`: the short side is the letter width,
 * 816 px) at the window's origin. At any other scale the screen draws the
 * page through a CSS transform and every glyph lands a sub-pixel away from
 * where the raster puts it: at 1280 x 800 (scale 0.98) that is 1 to 4 % of
 * pixels "differing" by a one-pixel shift, a measurement artefact.
 */
const LANDSCAPE = { width: 1300, height: 816 };

/** The sheet the paged viewer shows (not a hidden measuring pass). */
const SHEET = '[data-testid="barstock-paged-body"] .sbv-page.sb-sheet';

async function openSong(page: Page, song: MockSong) {
  await page.setViewportSize(LANDSCAPE);
  // On Safari/WebKit @firebase/auth initialises proactively and inserts a hidden iframe at
  // https://<authDomain>/__/auth/iframe. In e2e the authDomain is e2e.local, which never resolves,
  // and an iframe inserted before `load` holds `load` for 30 s. `/browse` lands on Home now (#1019), whose
  // heavier first render flips that race. Fail the request fast.
  await page.route('https://e2e.local/**', (route) => route.abort());
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [song], total: 1 } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [song], total: 1, limit: 50, offset: 0 } })
  );
  // WebKit's `load` sometimes never comes in the e2e dev server (1 run in 8
  // timed out in page.goto); the song card is what the test waits for.
  await page.goto('/browse', { waitUntil: 'domcontentloaded' });
  const songCard = page.getByRole('heading', { name: song.title });
  await expect(songCard).toBeVisible();
  await songCard.click();
  await expect(page.getByTestId('barstock-toolbar')).toBeAttached();
  await expect(page.locator(SHEET)).toBeVisible();
  // The sheet uses system fonts only. `fonts.ready` waits on the app's one
  // web font too, and under parallel WebKit workers that load has hung past
  // the test timeout (2 runs in 36): bounded, not awaited forever.
  await page.evaluate(() =>
    Promise.race([document.fonts.ready.then(() => undefined), new Promise<void>((resolve) => setTimeout(resolve, 3000))])
  );
}

interface RasterResult {
  base64: string;
  clip: { x: number; y: number; width: number; height: number };
  dpi: number;
  retries: number;
  layout: { width: number; height: number; dpr: number };
  widthPt: number;
  heightPt: number;
}

/** Rasterises the displayed sheet at the screen's pixel scale; returns the PNG and the sheet's on-screen box. */
async function rasterizeDisplayedSheet(page: Page): Promise<RasterResult> {
  await page.waitForFunction(() => typeof (window as unknown as { __e2eRasterize?: unknown }).__e2eRasterize === 'function');
  return page.evaluate(async (selector) => {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) throw new Error('no sheet');
    const box = el.getBoundingClientRect();
    // The page is drawn at its layout size and scaled to the screen by a
    // transform (--sbv-scale): draw it at that scale times the device pixels.
    const dpi = 96 * window.devicePixelRatio * (box.width / el.offsetWidth);
    const raster = (window as unknown as {
      __e2eRasterize: (
        els: HTMLElement[],
        o: { dpi: number; nextFrame: () => Promise<void> },
      ) => Promise<{ url: string; widthPt: number; heightPt: number }[]>;
    }).__e2eRasterize;
    // Counts the blank-first-draw retries (the rasteriser waits a frame and redraws).
    let retries = 0;
    const nextFrame = () => {
      retries += 1;
      return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    };
    const [img] = await raster([el], { dpi, nextFrame });
    const bytes = new Uint8Array(await (await fetch(img.url)).arrayBuffer());
    URL.revokeObjectURL(img.url);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return {
      base64: btoa(bin),
      clip: { x: box.x, y: box.y, width: box.width, height: box.height },
      dpi,
      retries,
      layout: { width: el.offsetWidth, height: el.offsetHeight, dpr: window.devicePixelRatio },
      widthPt: img.widthPt,
      heightPt: img.heightPt,
    };
  }, SHEET);
}

interface Diff {
  differingUnshifted: number;
  unshiftedShare: number;
  width: number;
  height: number;
  rasterSize: string;
  screenSize: string;
  differing: number;
  total: number;
  diffShare: number;
  nonWhiteShare: number;
  inkShare: number;
}

function compare(rasterPng: Buffer, screenPng: Buffer): Diff {
  const a = PNG.sync.read(rasterPng);
  const b = PNG.sync.read(screenPng);
  // Rounding can leave the two a pixel apart: compare the common area.
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height);
  let differing = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ia = (y * a.width + x) * 4;
      const ib = (y * b.width + x) * 4;
      let max = 0;
      for (let c = 0; c < 3; c++) max = Math.max(max, Math.abs(a.data[ia + c] - b.data[ib + c]));
      if (max > CHANNEL_TOLERANCE) differing++;
    }
  }
  // Pixels with no match within one pixel in the other image (asserted,
  // MAX_UNSHIFTED_SHARE); the plain count above is reported only.
  const matchesNear = (p: PNG, q: PNG, x: number, y: number) => {
    const ip = (y * p.width + x) * 4;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const qx = x + dx;
        const qy = y + dy;
        if (qx < 0 || qy < 0 || qx >= width || qy >= height) continue;
        const iq = (qy * q.width + qx) * 4;
        let max = 0;
        for (let c = 0; c < 3; c++) max = Math.max(max, Math.abs(p.data[ip + c] - q.data[iq + c]));
        if (max <= CHANNEL_TOLERANCE) return true;
      }
    }
    return false;
  };
  let differingUnshifted = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!matchesNear(a, b, x, y) || !matchesNear(b, a, x, y)) differingUnshifted++;
    }
  }
  const total = width * height;
  return {
    differingUnshifted,
    unshiftedShare: differingUnshifted / total,
    width,
    height,
    rasterSize: `${a.width}x${a.height}`,
    screenSize: `${b.width}x${b.height}`,
    differing,
    total,
    diffShare: differing / total,
    // The raster's, over the common area.
    ...inkShares(a, width, height),
  };
}

const SONGS: { slug: string; song: MockSong }[] = [
  { slug: 'print-preview', song: PRINT_SONG },
  { slug: 'monday', song: MONDAY_SONG },
];

// A fidelity measurement, not a feature test: it runs where the sheet's real
// fonts are (a Mac: Futura, Big Caslon, Palatino). CI's Linux Chromium has
// none of them, and its fallback fonts draw a sub-pixel apart on screen and
// in the SVG image (0.87 % unshifted on CI, 2026-11-01), which says nothing
// about the rasteriser. The print path itself is guarded on CI by
// barstock-print.spec.ts (image sizes, sheet counts, ink).
test.skip(!!process.env.CI, 'fidelity is measured locally, with the real fonts');

for (const { slug, song } of SONGS) {
  test(`the displayed sheet draws to an image that matches the screen: ${song.title}`, async ({ page }, testInfo) => {
    await openSong(page, song);
    const raster = await rasterizeDisplayedSheet(page);
    // Hide everything but the sheet (toolbar, page pill) for the reference
    // screenshot, after rasterising so the hiding rule is not in the image.
    await page.addStyleTag({
      content: 'body * { visibility: hidden !important; } .sbv-page, .sbv-page * { visibility: visible !important; }',
    });
    const screen = await page.screenshot({ clip: raster.clip, animations: 'disabled', caret: 'hide' });
    const rasterPng = Buffer.from(raster.base64, 'base64');

    const engine = testInfo.project.name;
    mkdirSync(TMP_DIR, { recursive: true });
    writeFileSync(join(TMP_DIR, `raster-${engine}-${slug}.png`), rasterPng);
    writeFileSync(join(TMP_DIR, `screen-${engine}-${slug}.png`), screen);

    const diff = compare(rasterPng, screen);
    const summary = { engine, song: slug, dpi: raster.dpi, retries: raster.retries, clip: raster.clip, layout: raster.layout, widthPt: raster.widthPt, heightPt: raster.heightPt, ...diff };
    console.log(`RASTER-DIFF ${JSON.stringify(summary)}`);
    await testInfo.attach('raster-diff.json', { body: JSON.stringify(summary, null, 2), contentType: 'application/json' });

    expect(diff.nonWhiteShare, 'the raster is not blank').toBeGreaterThan(MIN_NON_WHITE_SHARE);
    expect(diff.inkShare, 'the raster carries the chart, not just paper').toBeGreaterThan(MIN_INK_SHARE);
    expect(diff.unshiftedShare, 'differing pixels, a one-pixel row offset allowed').toBeLessThan(MAX_UNSHIFTED_SHARE);
  });
}
