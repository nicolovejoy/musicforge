import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Browser zoom (Cmd +) and a window resize with a PDF chart open used to leave
 * the page at its old scale inside the centred, overflow-hidden chart box, so
 * the top of the page was cut off (-136, -211, -286 px at the sizes below). The
 * page re-fits instead: after a resize it sits exactly where a fresh load at
 * that size puts it. At very small windows the minimum legible scale
 * (calculateOptimalScale, deliberate) still leaves the page a few px taller
 * than the box, the same on a fresh load; this spec does not claim otherwise.
 * Opens a catalog chart the way viewer-toolbar-widths.spec.ts does (no
 * sign-in, a mocked PDF).
 */

const MOCK_PDF = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/mock.pdf');
const TITLE = 'Refit Chart';
const CANVAS = '[data-testid="pdf-content"] canvas';

type Box = { y: number; height: number };

async function mockCatalog(page: Page) {
  const song = {
    title: TITLE, default_key: 'af', format: 'standard', tempo_bpm: 120, time_signature: '4/4',
    chart_content: `Title: ${TITLE}\nKey: Ab\nTempo: 120\nTime: 4/4\n\n[A]\n| Ab | Eb7 |`,
    available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
  };
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
  await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/refit.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/refit.pdf', route => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }));
}

async function openPdfChart(page: Page) {
  await page.goto('/browse');
  await page.getByRole('heading', { name: TITLE }).click();
  await expect(page.locator(CANVAS).first()).toBeVisible();
}

/** The first page canvas's box once it has stopped moving (two equal reads in a row). */
async function settledBox(page: Page): Promise<Box> {
  let previous = '';
  let box: Box | null = null;
  await expect.poll(async () => {
    const b = await page.locator(CANVAS).first().boundingBox();
    const key = b ? `${b.y}|${b.height}` : '';
    const settled = key !== '' && key === previous;
    previous = key;
    if (settled) box = { y: b!.y, height: b!.height };
    return settled;
  }, { intervals: [250] }).toBe(true);
  return box!;
}

test('a PDF page stays inside the viewport at 1440x900', async ({ page }) => {
  await mockCatalog(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPdfChart(page);
  const box = await settledBox(page);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(900);
});

test('resizing the window puts the page where a fresh load at that size puts it', async ({ page }) => {
  const sizes = [
    { width: 960, height: 600 },
    { width: 720, height: 450 },
    { width: 480, height: 300 },
  ];
  await mockCatalog(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPdfChart(page);

  const resized: Box[] = [];
  for (const size of sizes) {
    await page.setViewportSize(size);
    // The old behaviour left the top cut off by 136 to 286 px; a re-fit is at most about 11 px over the box.
    await expect.poll(async () => (await page.locator(CANVAS).first().boundingBox())?.y ?? -9999).toBeGreaterThanOrEqual(-15);
    const box = await settledBox(page);
    console.log(`resized ${size.width}x${size.height}: y ${box.y}, height ${box.height}, bottom ${box.y + box.height}`);
    resized.push(box);
  }

  for (const [i, size] of sizes.entries()) {
    await page.setViewportSize(size);
    await openPdfChart(page);
    const fresh = await settledBox(page);
    console.log(`fresh   ${size.width}x${size.height}: y ${fresh.y}, height ${fresh.height}, bottom ${fresh.y + fresh.height}`);
    expect(Math.abs(resized[i].y - fresh.y), `y at ${size.width}x${size.height}`).toBeLessThanOrEqual(1);
    expect(Math.abs(resized[i].height - fresh.height), `height at ${size.width}x${size.height}`).toBeLessThanOrEqual(1);
  }
});
