import { test, expect, type Page } from '@playwright/test';

/**
 * #481 — a remembered Drive connection whose silent token refresh failed.
 *
 * `e2e-drive-seed` with `reconnectNeeded: true` boots `StorageProvider`
 * (src/contexts/StorageContext.tsx) into status 'error' with `remembered`
 * true and a null store, representing a known grant with unavailable access.
 * Runs on the default e2e account: reconnecting is open to every signed-in
 * account. `connect()` under the seam flips to 'connected' with the in-memory
 * store; real Google consent and callback navigation are not exercised here.
 */

const LUSH_LIFE = {
  title: 'Lush Life', default_key: 'af', format: 'standard', available_params: [],
  available_options: { toggles: [], choices: {} }, has_lyrics: false, composer: 'Billy Strayhorn',
};

test.describe('Drive reconnect needed (#481)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [], reconnectNeeded: true }));
    });
    await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [LUSH_LIFE], total: 1 } }));
    await page.route('**/api/v2/songs?**', (route) => route.fulfill({ json: { songs: [LUSH_LIFE], total: 1, limit: 50, offset: 0 } }));
  });

  test('Home, where the catalog is, shows the reconnect stripe; Connect clears it', async ({ page }) => {
    await page.goto('/');
    const stripe = page.getByRole('status').filter({ hasText: 'needs to be reconnected' });
    await expect(stripe).toBeVisible();
    await stripe.getByRole('button', { name: 'Connect Google Drive' }).click();
    await expect(stripe).toHaveCount(0);
    // Import shows in every Drive state but unconfigured, so this only shows the menu bar is intact after
    // the reconnect; it does not prove the status flipped (the stripe's disappearance above does).
    await expect(page.locator('header').getByRole('button', { name: 'Import', exact: true })).toBeVisible();
  });

  // #1019 Phase 4: wide Home's two panes fill exactly the space under the nav AND under whatever sits above
  // them in <main>. With the stripe up the page must not scroll, and the right pane's tail and the A–Z rail
  // stay on screen.
  for (const width of [1180, 1440]) {
    test.describe(`wide Home at ${width} with the stripe`, () => {
      test.use({ viewport: { width, height: 900 } });

      const MANY = Array.from({ length: 60 }, (_, i) => ({ ...LUSH_LIFE, title: `Song ${String(i + 1).padStart(2, '0')}` }));
      /** The page's own overflow (`#root` scrollHeight minus clientHeight) and the checks that need no baseline.
       *  <main> must be exactly one screen and hold both panes; the right pane's bottom (and so its tail and the
       *  A–Z rail) stays inside the screen. The page's overflow is not asserted to be 0: the ladybug launcher is
       *  `relative fixed` (the `relative` wins), so it adds its own 56 px in flow on every page, with or without
       *  the stripe. What the stripe must add is nothing. */
      async function expectPanesFit(page: Page) {
        const m = await page.evaluate(() => {
          const root = document.getElementById('root')!;
          const main = document.querySelector('main')!;
          const pane = document.getElementById('home-catalog-pane')!.getBoundingClientRect();
          const rail = document.querySelector('[data-testid="alphabet-rail"]')!.getBoundingClientRect();
          return {
            top: root.scrollTop,
            overflow: root.scrollHeight - root.clientHeight,
            mainBottom: main.getBoundingClientRect().bottom,
            mainOverflow: main.scrollHeight - main.clientHeight,
            paneBottom: pane.bottom,
            railBottom: rail.bottom,
            viewport: window.innerHeight,
          };
        });
        expect(m.top).toBe(0);
        expect(m.mainOverflow).toBe(0);
        expect(m.mainBottom).toBeLessThanOrEqual(m.viewport);
        expect(m.paneBottom).toBeLessThanOrEqual(m.viewport);
        // And the pane fills what <main> leaves: its bottom is within 40 px of main's (measured 16 px, with and without the
        // stripe), so a pane that shrank to its content, or lost the stripe's height twice, fails here.
        expect(m.paneBottom, JSON.stringify(m)).toBeGreaterThanOrEqual(m.mainBottom - 40);
        expect(m.railBottom).toBeLessThanOrEqual(m.viewport);
        return m.overflow;
      }

      test('the right pane stays inside the screen and the stripe adds no page scroll, with the stripe and after Connect', async ({ page }) => {
        await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: MANY, total: MANY.length } }));
        await page.route('**/api/v2/songs?**', (route) => route.fulfill({ json: { songs: MANY, total: MANY.length, limit: 50, offset: 0 } }));
        await page.goto('/');
        const stripe = page.getByRole('status').filter({ hasText: 'needs to be reconnected' });
        await expect(stripe).toBeVisible();
        await expect(page.getByTestId('alphabet-rail')).toBeVisible();
        const withStripe = await expectPanesFit(page);
        await stripe.getByRole('button', { name: 'Connect Google Drive' }).click();
        await expect(stripe).toHaveCount(0);
        const without = await expectPanesFit(page);
        expect(withStripe).toBe(without);
      });
    });
  }

  test('History does not show the stripe (Home and SongForge only)', async ({ page }) => {
    await page.goto('/history');
    await expect(page.getByText('needs to be reconnected')).toHaveCount(0);
  });

  // #727: New Draft opens the editor on an in-memory template and writes
  // nothing. The block lands on the first real write (a title entry, flushed
  // by Back), where the editor shows the same message and recovery.
  const editor = (page: Page) => page.getByPlaceholder(/Title: My Song/);
  async function titleDraft(page: Page, title: string) {
    const text = await editor(page).inputValue();
    await editor(page).fill(text.replace('Title:', `Title: ${title}`));
  }

  test('SongForge + New Draft: the first write is blocked until Connect, then the draft lands on Drive', async ({ page }) => {
    await page.goto('/songforge');
    await expect(page.getByText('needs to be reconnected')).toBeVisible();
    // Empty list: the only New Draft button is the empty-state one. The tap
    // opens the editor with no write.
    await page.getByRole('button', { name: /New Draft/ }).first().click();
    await expect(editor(page)).toBeVisible();
    await expect(page.getByText("Can't reach Google Drive right now.", { exact: false })).toHaveCount(0);
    // A title is the first write: refused, the text stays in the editor.
    await titleDraft(page, 'Reconnect Tune');
    await page.getByRole('button', { name: /Back/ }).click();
    await expect(page.getByText("Can't reach Google Drive right now.", { exact: false })).toBeVisible();
    await expect(editor(page)).toHaveValue(/Title: Reconnect Tune/);

    await page.getByRole('button', { name: 'Reconnect Google Drive', exact: true }).click();
    // Reconnect never resumes a pending write: the notice stays until a write
    // succeeds. Back tries again, creates the Drive draft, and its list card
    // carries the Drive tag.
    await expect(editor(page)).toHaveValue(/Title: Reconnect Tune/);
    await page.getByRole('button', { name: /Back/ }).click();
    await expect(editor(page)).toHaveCount(0);
    await expect(page.getByText("Can't reach Google Drive right now.", { exact: false })).toHaveCount(0);
    await expect(page.getByText('Reconnect Tune')).toBeVisible();
    await expect(page.getByText('Drive', { exact: true })).toBeVisible();
    await expect(page.getByText('needs to be reconnected')).toHaveCount(0);
  });

  // The Drive allowlist is gone: Settings offers the same recovery to the
  // default account, which was never on it.
  test('Settings, Library and storage: Reconnect beside Disconnect, and Reconnect connects', async ({ page }) => {
    await page.goto('/settings');
    await page.getByRole('button', { name: /^Library and storage/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Library and storage' });
    await expect(sheet.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
    await sheet.getByRole('button', { name: 'Reconnect Google Drive', exact: true }).click();
    await expect(sheet.getByText('Google Drive connected')).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Reconnect Google Drive', exact: true })).toHaveCount(0);
  });
});
