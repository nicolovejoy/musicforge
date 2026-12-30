import { test, expect, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { showViewerToolbar } from './viewerChrome.js';
import { EVERY_MORNING_SONG, ALL_OF_ME_CHANGES, WAYFARING_STRANGER } from './fixtures/barstockSongs';

/**
 * A phone with a notch (the installed app runs under the status bar:
 * index.html has `viewport-fit=cover`): every top control the app shows must be
 * below the safe-area inset and not covered by another element. On an iPhone
 * the status bar is ~59 px tall; the e2e browser has no notch, so the inset is
 * simulated with the CDP method `Emulation.setSafeAreaInsetsOverride`, which
 * really changes `env(safe-area-inset-top)` (a stylesheet or an init script
 * cannot). It exists in Chrome 136 and later: the bundled Chromium and Edge
 * both have it. If a browser lacks it, or it does not take effect, the tests
 * skip with that reason rather than pass against a page with no inset.
 *
 * The bug this guards: on 2026-11-28 the menu bar and `<main>` were fixed to
 * clear the inset, but the open SongForge draft (no TopNav, `<main>` at `pt-4`)
 * was missed, so its Back button sat under the status bar and could not be
 * tapped. "The Back button is always visible as you click through."
 *
 * Hermetic, same seams as readability-sweep.spec.ts: the e2e seam signs in, the
 * catalog and the PDF are mocked, History is seeded in localStorage and
 * SongForge drafts come from the in-memory Drive seam.
 */

const INSET = 59;
const PHONE = { width: 390, height: 844 };

const MOCK_PDF = fileURLToPath(new URL('./fixtures/mock.pdf', import.meta.url));

const LUSH_LIFE = {
  title: 'Lush Life',
  default_key: 'af',
  format: 'standard',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
  composer: 'Billy Strayhorn',
};
const CATALOG = [LUSH_LIFE, WAYFARING_STRANGER, EVERY_MORNING_SONG, ALL_OF_ME_CHANGES];

test.use({ viewport: PHONE });

async function installMocks(page: Page) {
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: CATALOG, total: CATALOG.length } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: CATALOG, total: CATALOG.length, limit: 50, offset: 0 } }));
  await page.route('**/api/v2/chart-options-registry', (route) => route.fulfill({ json: { options: [], choices: [] } }));
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/notch-mock.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/notch-mock.pdf', (route) => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }));
  const entry = (id: string, title: string, key: string, hoursAgo: number) => ({
    id, songTitle: title, concertKey: key, instrumentId: 'trumpet', octaveOffset: 0,
    timestamp: Date.now() - hoursAgo * 3_600_000,
    chartRendition: { title, concertKey: key, octaveOffset: 0 },
  });
  const history = [entry('h1', LUSH_LIFE.title, 'af', 2), entry('h2', 'Wayfaring Stranger', 'am', 3)];
  await page.addInitScript((historyJson) => localStorage.setItem('musicforge_history_v2_e2e-test-user', historyJson), JSON.stringify(history));
}

/** SongForge drafts live in the user's Drive: seed the in-memory Drive seam. */
async function seedDrafts(page: Page) {
  const at = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const draft = (id: string, title: string, key: string) => ({
    id, title, catalogStatus: 'draft', createdAt: at, updatedAt: at,
    content: `Title: ${title}\nKey: ${key}\nTempo: 96\nTime: 4/4\n\n[A]\n| ${key} | G7 | C | C |\nWords for the line\n`,
  });
  await page.addInitScript((json) => localStorage.setItem('e2e-drive-seed', json),
    JSON.stringify({ charts: [], drafts: [draft('d1', 'Minor Draft', 'Fm')] }));
}

/** What `env(safe-area-inset-top)` is right now, measured on a probe element. */
function measureInset(page: Page): Promise<number> {
  return page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;padding-top:env(safe-area-inset-top)';
    document.body.appendChild(probe);
    const px = probe.getBoundingClientRect().height;
    probe.remove();
    return px;
  });
}

/**
 * Give the page a 59 px top inset. Called before the first navigation; the
 * override survives it. Skips the test, with the reason, when the browser has no
 * such method or the inset does not show up in `env()`.
 */
async function simulateNotch(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top: INSET } } as never);
  } catch (error) {
    test.skip(true, `this browser has no Emulation.setSafeAreaInsetsOverride (${String(error)}): the notch cannot be simulated`);
  }
}

/** Fail loudly, or skip, if the page is not really running under a 59 px inset. */
async function requireNotch(page: Page) {
  const inset = await measureInset(page);
  test.skip(inset !== INSET, `env(safe-area-inset-top) measured ${inset}px, not ${INSET}px: the simulation did not take effect`);
}

/**
 * The control is fully below the status bar and is what a tap at its centre
 * would hit (or a descendant of it), not something laid over it.
 */
async function expectReachable(target: Locator, label: string) {
  await expect(target, `${label}: visible`).toBeVisible();
  const result = await target.evaluate((el, inset) => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    const covering = hit && !el.contains(hit)
      ? `${hit.tagName.toLowerCase()}${hit.getAttribute('aria-label') ? `[${hit.getAttribute('aria-label')}]` : ''}.${String(hit.className).slice(0, 60)}`
      : null;
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, covering, inset, width: window.innerWidth };
  }, INSET);
  expect(result.top, `${label}: top edge ${result.top}px is above the ${result.inset}px status bar`).toBeGreaterThanOrEqual(INSET - 0.5);
  expect(result.covering, `${label}: covered by ${result.covering}`).toBeNull();
  expect(result.left, `${label}: off the left edge`).toBeGreaterThanOrEqual(-0.5);
  expect(result.right, `${label}: off the right edge`).toBeLessThanOrEqual(result.width + 0.5);
}

/**
 * Every visible heading and actionable control in `root` that starts within the
 * top 220 px of the screen: the page's first heading or first control, and
 * anything else up there, must clear the status bar and be uncovered. Returns
 * how many it checked, so a page with nothing up there cannot pass.
 */
async function expectTopOfPageReachable(page: Page, root: string, label: string) {
  const found = await page.evaluate(({ rootSelector, inset }) => {
    const scope = document.querySelector(rootSelector) ?? document.body;
    const candidates = Array.from(scope.querySelectorAll<HTMLElement>(
      'h1, h2, h3, a[href], button, input, select, textarea, [role="button"], [role="tab"], [role="link"]'));
    const problems: string[] = [];
    let checked = 0;
    for (const el of candidates) {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width < 8 || r.height < 8 || style.visibility === 'hidden' || style.display === 'none') continue;
      if (style.pointerEvents === 'none') continue;
      if (el.closest('[aria-hidden="true"], [inert]')) continue;
      if (r.bottom <= 0 || r.top >= 220) continue;
      checked += 1;
      const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40) || el.tagName.toLowerCase();
      if (r.top < inset - 0.5) problems.push(`"${name}" starts at ${Math.round(r.top)}px, under the ${inset}px status bar`);
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (hit && !el.contains(hit)) {
        const cover = hit.closest('header[data-app-nav]') ? 'the menu bar' : `${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 50)}`;
        problems.push(`"${name}" (top ${Math.round(r.top)}px) is covered by ${cover}`);
      }
    }
    return { checked, problems };
  }, { rootSelector: root, inset: INSET });
  expect(found.checked, `${label}: nothing found in the top 220px to check`).toBeGreaterThan(0);
  expect(found.problems, `${label}: top controls under the status bar or covered`).toEqual([]);
}

/** The menu bar itself: its controls start below the status bar and nothing is over them. */
async function expectNavReachable(page: Page, label: string) {
  const nav = page.locator('header[data-app-nav]');
  await expect(nav).toBeVisible();
  const height = await nav.evaluate((el) => el.getBoundingClientRect().height);
  // 3.5rem bar and its border (57px at the 16px root) plus the whole inset.
  expect(height, `${label}: the menu bar did not grow by the inset`).toBeGreaterThanOrEqual(INSET + 56);
  await expectTopOfPageReachable(page, 'header[data-app-nav]', `${label} menu bar`);
}

test.describe('top controls clear the status bar of a phone with a notch', () => {
  test.beforeEach(async ({ page }) => {
    await simulateNotch(page);
    await installMocks(page);
  });

  test('the simulation is real: the menu bar grows by the inset', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.locator('header[data-app-nav]')).toBeVisible();
    const withInset = await page.locator('header[data-app-nav]').evaluate((el) => el.getBoundingClientRect().height);
    // Clear the override on this page and measure the same bar with no inset.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top: 0 } } as never);
    await expect.poll(() => measureInset(page)).toBe(0);
    const without = await page.locator('header[data-app-nav]').evaluate((el) => el.getBoundingClientRect().height);
    console.log(`[notch] menu bar height with ${INSET}px inset: ${withInset}px; without: ${without}px`);
    test.info().annotations.push({ type: 'menu bar height', description: `with ${INSET}px inset: ${withInset}px; without: ${without}px` });
    expect(withInset - without).toBe(INSET);
  });

  test('Home', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByLabel('Search the catalog')).toBeVisible();
    await requireNotch(page);
    await expectNavReachable(page, 'Home');
    await expectTopOfPageReachable(page, 'main', 'Home');
  });

  test('Setlists', async ({ page }) => {
    await page.goto('/setlists');
    await expect(page.locator('main').getByText(/setlist/i).first()).toBeVisible();
    await requireNotch(page);
    await expectNavReachable(page, 'Setlists');
    await expectTopOfPageReachable(page, 'main', 'Setlists');
  });

  test('an open setlist', async ({ page }) => {
    await page.goto('/setlist/e2e-setlist-note');
    await expect(page.getByRole('heading', { name: 'Note Smoke' })).toBeVisible();
    await requireNotch(page);
    await expectNavReachable(page, 'open setlist');
    await expectTopOfPageReachable(page, 'main', 'open setlist');
  });

  test('History', async ({ page }) => {
    await page.goto('/history');
    await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
    await requireNotch(page);
    await expectNavReachable(page, 'History');
    await expectTopOfPageReachable(page, 'main', 'History');
  });

  test('SongForge list', async ({ page }) => {
    await seedDrafts(page);
    await page.goto('/songforge');
    await expect(page.getByText('Minor Draft')).toBeVisible();
    await requireNotch(page);
    await expectNavReachable(page, 'SongForge list');
    await expectTopOfPageReachable(page, 'main', 'SongForge list');
  });

  test('an open SongForge draft: Back is reachable', async ({ page }) => {
    await seedDrafts(page);
    await page.goto('/songforge');
    await page.getByText('Minor Draft').click();
    const back = page.getByRole('button', { name: /^Back$/ });
    await expect(back).toBeVisible();
    await requireNotch(page);
    await expectReachable(back, 'SongForge editor Back');
    await expectTopOfPageReachable(page, 'main', 'SongForge editor');
  });

  test('a new SongForge draft: Back is reachable', async ({ page }) => {
    await seedDrafts(page);
    await page.goto('/songforge');
    await page.getByRole('button', { name: /New Draft/ }).first().click();
    const back = page.getByRole('button', { name: /^Back$/ });
    await expect(back).toBeVisible();
    await requireNotch(page);
    await expectReachable(back, 'new SongForge draft Back');
    await expectTopOfPageReachable(page, 'main', 'new SongForge draft');
  });

  test('Settings', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await requireNotch(page);
    await expectNavReachable(page, 'Settings');
    await expectTopOfPageReachable(page, 'main', 'Settings');
  });

  for (const sheet of ['Chart Viewing Options', 'Bands', 'Library and storage', 'Account']) {
    test(`Settings sheet: ${sheet}`, async ({ page }) => {
      await seedDrafts(page);
      await page.goto('/settings');
      await page.getByRole('button', { name: new RegExp(`^${sheet}`) }).click();
      const dialog = page.getByRole('dialog', { name: sheet });
      await expect(dialog).toBeVisible();
      await requireNotch(page);
      await expectReachable(dialog.getByRole('button', { name: 'Close', exact: true }), `${sheet} sheet Close`);
      await expectReachable(dialog.getByRole('heading', { name: sheet }), `${sheet} sheet title`);
    });
  }

  test('signed-in About', async ({ page }) => {
    await page.goto('/about');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await requireNotch(page);
    await expectNavReachable(page, 'About');
    await expectTopOfPageReachable(page, 'main', 'About');
  });

  test('PDF viewer: Close and the toolbar', async ({ page }) => {
    await page.goto('/song/lush-life');
    await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible({ timeout: 30_000 });
    await showViewerToolbar(page);
    await expect(page.locator('[data-viewer-toolbar]')).toHaveClass(/\bopacity-100\b/);
    await requireNotch(page);
    await expectReachable(page.locator('[data-viewer-close]'), 'PDF viewer Close');
    await expectTopOfPageReachable(page, '[data-viewer-toolbar]', 'PDF viewer toolbar');
    // The pill sits 24px below the safe area (ruled 2026-12-08, round 2).
    const pillTop = await page.getByTestId('pdf-toolbar-pill').evaluate((el) => el.getBoundingClientRect().top);
    expect(pillTop, 'PDF toolbar pill: 24px below the inset').toBeCloseTo(INSET + 24, 0);
  });

  test('BarStock viewer: Close and the toolbar', async ({ page }) => {
    await page.goto('/song/wayfaring-stranger');
    await expect(page.locator('.sbv-page').first()).toBeVisible({ timeout: 30_000 });
    await showViewerToolbar(page);
    await expect(page.locator('[data-viewer-toolbar]')).toHaveClass(/\bopacity-100\b/);
    await requireNotch(page);
    await expectReachable(page.locator('[data-viewer-close]'), 'BarStock viewer Close');
    await expectTopOfPageReachable(page, '[data-viewer-toolbar]', 'BarStock viewer toolbar');
    // The shared pill: 24px below the safe area, as in the PDF viewer.
    const pillTop = await page.getByTestId('barstock-toolbar-pill').evaluate((el) => el.getBoundingClientRect().top);
    expect(pillTop, 'BarStock toolbar pill: 24px below the inset').toBeCloseTo(INSET + 24, 0);
  });

  test('the Groove Sync join badge sits below the status bar', async ({ page }) => {
    // The badge needs a live leader the e2e seam cannot produce, so the real
    // badge is rendered in a standalone fixture. It shows only where no nav
    // is drawn (on a page the nav's session pill is the offer), so the
    // fixture draws it alone, in the `top-14` slot. Since #185 the app draws
    // no offer in the open SongForge editor, the one place that used this slot.
    await page.goto('/e2e/fixtures/top-nav.html?state=badge');
    await expect(page.getByTestId('groove-join-badge')).toBeVisible();
    await requireNotch(page);
    await expectReachable(page.getByTestId('groove-join-badge'), 'join badge');
  });
});
