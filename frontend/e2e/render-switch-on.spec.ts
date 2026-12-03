import { test, expect, type Page } from '@playwright/test';

/**
 * Render on device, Task 3.5: the forced-on e2e seam for the render switch.
 *
 * Under `vite --mode e2e` there is no Firestore, so RenderSwitchProvider
 * reports the switch off for every spec. A spec that needs it on sets
 * `localStorage['e2e-force-render-switch'] = 'on'` before the app boots
 * (src/e2e/seam.ts, the same shape as `e2e-force-signed-out`). The observable
 * is Settings → Library and storage → "Library updates", which renders only on
 * the switch, signed in, with Drive connected (the in-memory Drive seed).
 *
 * Device library Phase 3, Task 1: on the switch nothing about Eric's releases
 * shows on load and nothing asks GitHub on load, with or without Drive; with
 * no Drive the sheet has no Library updates block.
 */

/** One hosted chart, so the catalog loads as live (the retired banner waited for that). */
const ONE_SONG = {
  title: 'Lush Life',
  default_key: 'af',
  format: 'standard',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
  composer: 'Billy Strayhorn',
};

/** GitHub's "latest release" answer for a bundle release with its zip. */
const RELEASE_JSON = {
  tag_name: 'bundle-12',
  published_at: '2026-11-05T00:00:00Z',
  assets: [{
    name: 'eric.musicforge.zip',
    browser_download_url: 'https://github.com/neonscribe/lilypond-lead-sheets/releases/download/bundle-12/eric.musicforge.zip',
    size: 4096,
  }],
};

async function installMocks(page: Page) {
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [], total: 0 } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [], total: 0, limit: 50, offset: 0 } })
  );
  // Only "Check now" asks GitHub for Eric's latest release, and nothing asks on
  // load; never let a spec reach the real API.
  await page.route('https://api.github.com/**', (route) => route.fulfill({ status: 404, json: {} }));
}

/** Connect the in-memory Drive: the seed's presence is what connects it. */
async function seedDrive(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
  });
}

/** Every request to GitHub's API the page makes, for the "nothing asks on load" checks. */
function githubRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith('https://api.github.com/')) seen.push(request.url());
  });
  return seen;
}

async function forceSwitchOn(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('e2e-force-render-switch', 'on');
  });
}

test('with the flag set, the Library and storage sheet shows the Library updates block', async ({ page }) => {
  await installMocks(page);
  await seedDrive(page);
  await forceSwitchOn(page);
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Library and storage' }).click();

  const block = page.getByRole('region', { name: 'Library updates' });
  await expect(block).toBeVisible();
  await expect(block.getByRole('button', { name: 'Check now' })).toBeVisible();
});

// Device library Phase 3, Task 1: Library updates needs Google Drive.
test('with the flag set and no Drive, the sheet has no Library updates block', async ({ page }) => {
  await installMocks(page);
  await forceSwitchOn(page);
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Library and storage' }).click();

  await expect(page.getByRole('region', { name: 'Offline charts' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Library updates' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check now' })).toHaveCount(0);
});

// Device library Phase 3, Task 1: nothing about Eric's releases is offered on
// load, and GitHub is asked only by "Check now".
for (const drive of [true, false]) {
  test(`with the flag set and ${drive ? 'Drive connected' : 'no Drive'}, loading Home offers no release and asks GitHub nothing`, async ({ page }) => {
    await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [ONE_SONG], total: 1 } }));
    await page.route('**/api/v2/songs?**', (route) =>
      route.fulfill({ json: { songs: [ONE_SONG], total: 1, limit: 50, offset: 0 } })
    );
    // A release newer than anything the e2e profile holds: the retired banner would have offered it.
    await page.route('https://api.github.com/**', (route) => route.fulfill({ json: RELEASE_JSON }));
    const asked = githubRequests(page);
    if (drive) await seedDrive(page);
    await forceSwitchOn(page);

    await page.goto('/');
    await expect(page.getByRole('navigation').first()).toBeVisible();
    await page.waitForLoadState('networkidle');

    await expect(page.getByText(/Eric released bundle-/)).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Library updates' })).toHaveCount(0);
    expect(asked).toEqual([]);
  });
}

test('without the flag, the switch is off and the block is absent', async ({ page }) => {
  await installMocks(page);
  await seedDrive(page);
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Library and storage' }).click();

  // The sheet has rendered (a block that shows on or off the switch) ...
  await expect(page.getByRole('region', { name: 'Offline charts' })).toBeVisible();
  // ... and the switch-only block is not there.
  await expect(page.getByRole('region', { name: 'Library updates' })).toHaveCount(0);
});
