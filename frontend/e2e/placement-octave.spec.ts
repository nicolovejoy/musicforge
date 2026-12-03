import { test, expect, type Page, type Request } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Phase 2c smoke — the placement-octave flag, observed live through the
 * one-click Chart Options modal (pure React, no backend). Lush Life's default
 * key is A-flat (pc 8) with NO presets, so the default anchor is the only
 * anchor. Per #230 (daf700c), the default anchor never extrapolates an octave —
 * nearest-pitch only fires between real authored (preset) anchors. So
 * transposing Lush Life to C holds the placement octave at 0 with the flag ON,
 * same as the flag OFF (hold-constant) case, just via a different code path.
 * The flag DEFAULTS ON (#190); flag-off is the explicit `mf.placementOctave='0'`
 * override.
 *
 * One-click Chart Options: a key tap applies immediately (fires the generate)
 * and closes the modal, so the octave assertion reads the /api/v2/generate
 * request body rather than the modal's readout. Octave nudges apply
 * immediately too, but keep the modal open. Nonzero placement adoption (via a
 * preset anchor) is covered at the unit level in placement.test.ts — this
 * fixture has no presets, so it cannot exercise that branch. Hermetic: runs
 * under `vite --mode e2e`.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

// #660: in landscape at ≥1000px Chart Options docks beside the chart and a key
// tap keeps it open. These cases are about the centred modal (scrim, close on
// key tap), so they run portrait; landscape-split-view.spec.ts covers docking.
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
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } })
  );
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

/** The octave readout — the span between the Octave up/down buttons. */
function octaveReadout(modal: ReturnType<Page['locator']>) {
  return modal.locator('span.w-16.text-center');
}

/** Wait for the generate POST fired by a key tap to a given concert key. */
function generateFor(page: Page, concertKey: string): Promise<Request> {
  return page.waitForRequest(
    (req) =>
      req.url().includes('/api/v2/generate') &&
      req.method() === 'POST' &&
      (JSON.parse(req.postData() ?? '{}') as { concert_key?: string }).concert_key === concertKey,
  );
}

test('flag OFF (explicit override): key tap applies one-click, octave held constant', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('mf.placementOctave', '0'));
  await installMocks(page);
  const modal = await openModal(page);
  await expect(octaveReadout(modal)).toHaveText('0');
  const gen = generateFor(page, 'c');
  await modal.getByRole('button', { name: 'C', exact: true }).click();
  // One-click: the tap fires the regeneration and closes the modal itself.
  await expect(modal).not.toBeVisible();
  const body = JSON.parse((await gen).postData() ?? '{}');
  // No placement adoption — octave stays put.
  expect(body.octave_offset).toBe(0);
});

test('flag ON (default): transpose holds octave at the default anchor (#230)', async ({ page }) => {
  await installMocks(page);
  const modal = await openModal(page);
  await expect(octaveReadout(modal)).toHaveText('0');
  const gen = generateFor(page, 'c');
  await modal.getByRole('button', { name: 'C', exact: true }).click();
  await expect(modal).not.toBeVisible();
  const body = JSON.parse((await gen).postData() ?? '{}');
  // No presets → the only anchor is the default, which never extrapolates (#230).
  expect(body.octave_offset).toBe(0);
});

test('flag ON (default): a user nudge rides along across the transpose', async ({ page }) => {
  await installMocks(page);
  const modal = await openModal(page);
  // Nudge down 1 at the home key first (offset = -1 relative to placement 0).
  // One-click: the nudge itself applies immediately but keeps the modal open.
  // (Its own generate at 'af' isn't asserted here — the initial song open also
  // generates at 'af', so matching on it would race; the 'c' request below is
  // unambiguous and carries the value that matters.)
  await modal.getByRole('button', { name: 'Octave down' }).click();
  await expect(octaveReadout(modal)).toHaveText('-1');
  await expect(modal).toBeVisible();
  // Transpose to C: placement holds at 0 (#230, no presets) and carries the -1 nudge.
  const gen = generateFor(page, 'c');
  await modal.getByRole('button', { name: 'C', exact: true }).click();
  await expect(modal).not.toBeVisible();
  const body = JSON.parse((await gen).postData() ?? '{}');
  expect(body.octave_offset).toBe(-1);
});

test('#301: backdrop click dismisses the modal, inside clicks do not', async ({ page }) => {
  await installMocks(page);
  const modal = await openModal(page);
  // A click inside the panel (an octave nudge — key taps close by design now)
  // must not dismiss. It fires an immediate apply; wait for it to settle so
  // the backdrop click below isn't suppressed by the in-flight guard.
  await modal.getByRole('button', { name: 'Octave down' }).click();
  await expect(modal).toBeVisible();
  await expect(modal.getByText('Updating...')).toHaveCount(0);
  // A click on the backdrop itself — top-left corner, well outside the
  // centered max-w-md panel — dismisses, like iOS light-dismiss.
  await modal.click({ position: { x: 8, y: 8 } });
  await expect(modal).not.toBeVisible();
});
