import { test, expect, type Page, type Request } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * #302 regression — key tap must close the Chart Options modal even while a
 * chart generation is in flight (real-browser pin).
 *
 * The other chart-options e2es (placement-octave, smoke) fulfill the generate
 * mock in ~1ms, so they never separate "modal closed" from "generation
 * settled" — a regression that deferred the close until the render finished
 * (or gated it on the #301 isGenerating dismissal guard) would have passed
 * them on a fast mock and only misbehaved against prod latency. Here the
 * generate route stalls for seconds and the not-visible assertions use a
 * timeout strictly SMALLER than the stall, so the close is proven to happen
 * while the render is still pending, in both in-flight shapes:
 *
 *   A. the key tap's own generation is still pending;
 *   B. a PREVIOUS control's generation is pending (coalescing runner busy,
 *      "Updating..." showing) when the key is tapped.
 *
 * Hermetic: runs under `vite --mode e2e`, all /api traffic mocked.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

const GENERATE_STALL_MS = 3000;
const CLOSE_DEADLINE_MS = 1500; // must stay < GENERATE_STALL_MS to prove the point

// #660: in landscape at ≥1000px Chart Options docks beside the chart and a key
// tap keeps it open by design, so the close-on-key-tap pin below is about the
// centred modal and runs portrait. landscape-split-view.spec.ts covers docking.
test.use({ viewport: { width: 900, height: 1100 } });

const LUSH_LIFE = {
  title: 'Lush Life',
  default_key: 'af',
  format: 'standard',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
  composer: 'Billy Strayhorn',
};

async function installMocks(page: Page) {
  await page.route('**/api/v2/catalog**', (route) =>
    route.fulfill({ json: { songs: [LUSH_LIFE], total: 1 } })
  );
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [LUSH_LIFE], total: 1, limit: 50, offset: 0 } })
  );
  let firstGenerate = true;
  await page.route('**/api/v2/generate', async (route) => {
    // The initial song-open generate returns fast so the viewer comes up;
    // every generate after that (the modal's live-applies) stalls.
    if (!firstGenerate) {
      await new Promise((r) => setTimeout(r, GENERATE_STALL_MS));
    }
    firstGenerate = false;
    await route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } });
  });
  await page.route('**/e2e-mock.pdf', (route) =>
    route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' })
  );
}

/** Open Lush Life and bring up the Chart Options modal. */
async function openModal(page: Page) {
  await page.goto('/browse');
  const songCard = page.getByRole('heading', { name: 'Lush Life' });
  await expect(songCard).toBeVisible();
  await songCard.click();
  await expect(page).toHaveURL(/\/song\/lush-life$/);
  await page.getByRole('button', { name: 'Chart Options' }).click();
  const modal = page.locator('div.fixed.inset-0.bg-black\\/80');
  await expect(modal).toBeVisible();
  return modal;
}

/** The generate POST for a given concert key (proves the apply fired). */
function generateFor(page: Page, concertKey: string): Promise<Request> {
  return page.waitForRequest(
    (req) =>
      req.url().includes('/api/v2/generate') &&
      req.method() === 'POST' &&
      (JSON.parse(req.postData() ?? '{}') as { concert_key?: string }).concert_key === concertKey,
  );
}

test('#302 A: key tap closes while its own slow generation is still in flight', async ({ page }) => {
  await installMocks(page);
  const modal = await openModal(page);
  const gen = generateFor(page, 'c');
  await modal.getByRole('button', { name: 'C', exact: true }).click();
  // Applied…
  await gen;
  // …and closed well before the generate settles (deadline < stall).
  await expect(modal).not.toBeVisible({ timeout: CLOSE_DEADLINE_MS });
});

test('#302 B: key tap closes while a previous apply is in flight (Updating... showing)', async ({ page }) => {
  await installMocks(page);
  const modal = await openModal(page);
  // Kick off a live-apply that keeps the modal open (octave nudge) and let
  // the runner enter its in-flight state.
  await modal.getByRole('button', { name: 'Octave down' }).click();
  await expect(modal.getByText('Updating...')).toBeVisible();
  // Tap a key while that render is still generating: must close immediately,
  // not when the pipeline drains.
  await modal.getByRole('button', { name: 'C', exact: true }).click();
  await expect(modal).not.toBeVisible({ timeout: CLOSE_DEADLINE_MS });
});
