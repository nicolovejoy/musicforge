import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * #452: a chart open announces its key for two seconds in the #389 capsule —
 * "Concert A♭ — B♭ for trumpet" on a transposing instrument, "Concert A♭"
 * on a C instrument. The instrument comes from the e2e profile seam
 * (localStorage['e2e-profile-overrides'], src/e2e/seam.ts), seeded before
 * app scripts run; the default e2e profile is piano. Mocks are the same
 * Lush Life (default key A♭) shape as piano-key-grid-phone-layout.spec.ts,
 * with a generate that always resolves at once.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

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

async function seedInstrument(page: Page, instrumentId: string) {
  await page.addInitScript((id) => {
    localStorage.setItem('e2e-profile-overrides', JSON.stringify({ instrument: id }));
  }, instrumentId);
}

async function openLushLife(page: Page) {
  await page.goto('/browse');
  await page.getByRole('heading', { name: 'Lush Life' }).click();
  await expect(page).toHaveURL(/\/song\/lush-life$/);
}

test.describe('chart-open key capsule (#452)', () => {
  test('trumpet: concert key, then the written key for the instrument; gone after two seconds', async ({ page }) => {
    await seedInstrument(page, 'trumpet');
    await installMocks(page);
    await openLushLife(page);
    const capsule = page.getByTestId('key-change-capsule');
    await expect(capsule).toHaveText('Concert A♭ — B♭ for trumpet');
    await expect(capsule).toHaveCount(0, { timeout: 3500 }); // 2s auto-hide
  });

  test('piano: the concert key alone', async ({ page }) => {
    await seedInstrument(page, 'piano');
    await installMocks(page);
    await openLushLife(page);
    await expect(page.getByTestId('key-change-capsule')).toHaveText('Concert A♭');
  });

  // The toolbar starts visible on open and its pill sits 24 to 92px below the
  // safe area (ruled 2026-12-08, round 2), so in the PDF viewer the capsule
  // opens below it (VIEWER_BELOW_PILL_TOP_CLASS), clear of the pill and Close.
  for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
    test(`${viewport.width}px: the capsule does not touch the toolbar pill or Close`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await seedInstrument(page, 'trumpet');
      await installMocks(page);
      await openLushLife(page);
      const capsule = page.getByTestId('key-change-capsule');
      await expect(capsule).toBeVisible();
      await expect(page.locator('[data-viewer-toolbar]')).toHaveClass(/\bopacity-100\b/);
      const boxes = await page.evaluate(() => {
        const box = (sel: string) => {
          const r = document.querySelector(sel)!.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        };
        return {
          capsule: box('[data-testid="key-change-capsule"]'),
          pill: box('[data-testid="pdf-toolbar-pill"]'),
          close: box('[data-viewer-close]'),
        };
      });
      type Box = typeof boxes.capsule;
      const intersects = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      expect(intersects(boxes.capsule, boxes.pill), `capsule ${JSON.stringify(boxes.capsule)} against pill ${JSON.stringify(boxes.pill)}`).toBe(false);
      expect(intersects(boxes.capsule, boxes.close), `capsule ${JSON.stringify(boxes.capsule)} against Close ${JSON.stringify(boxes.close)}`).toBe(false);
    });
  }
});

/**
 * The same below-pill slot over the BarStock viewer, which took the shared
 * pill in PR 2, and over the PDF viewer, which took it in PR 3. The Groove Sync join badge sits at VIEWER_BELOW_PILL_TOP_CLASS
 * whenever a chart is open (joinBadgeTopClass(true)); it needs a live leader
 * the e2e seam cannot produce, so the real GrooveSyncJoinBadge is mounted with
 * inViewer into the live viewer page, through the dev server's own copies of
 * React (the ones the app already loaded), so its place comes from the
 * component's own classes. BarStock mounts no key label capsule on open.
 */
test.describe('the below-pill slot over the BarStock and PDF viewers', () => {
  const BARSTOCK = {
    title: 'Below Pill Song',
    default_key: 'bf',
    format: 'barstock',
    tempo_bpm: 120,
    time_signature: '4/4',
    chart_content: 'Title: Below Pill Song\nKey: Bb\nTempo: 120\nTime: 4/4\n\n[A]\n| Bb | Eb7 | F7 | Bb |\nWords along the line\n',
    available_params: [],
    available_options: { toggles: [], choices: {} },
    has_lyrics: true,
    composer: 'E2E Fixture',
  };

  async function openBarstock(page: Page) {
    await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [BARSTOCK], total: 1 } }));
    await page.route('**/api/v2/songs?**', (route) =>
      route.fulfill({ json: { songs: [BARSTOCK], total: 1, limit: 50, offset: 0 } }));
    await page.goto('/browse');
    await page.getByRole('heading', { name: BARSTOCK.title }).click();
    await expect(page.locator('.sbv-page').first()).toBeVisible();
  }

  /** Mount the real join badge, as App does while a chart is open. */
  async function mountJoinBadge(page: Page) {
    await page.evaluate(async () => {
      const urls = performance.getEntriesByType('resource').map((e) => e.name);
      const dep = (name: string) => {
        const url = urls.find((u) => new RegExp(`/\\.vite/deps/${name}\\.js(\\?|$)`).test(u));
        if (!url) throw new Error(`the app has not loaded ${name}`);
        return url;
      };
      const React = (await import(/* @vite-ignore */ dep('react'))).default;
      const { createRoot } = (await import(/* @vite-ignore */ dep('react-dom_client'))).default;
      const { GrooveSyncJoinBadge } = await import(/* @vite-ignore */ '/src/components/GrooveSyncJoinBadge.tsx');
      const host = document.createElement('div');
      host.setAttribute('data-e2e-join-badge-host', '');
      document.body.appendChild(host);
      const session = { groupId: 'g', leaderId: 'l', leaderName: 'Eric', songTitle: 'Below Pill Song' };
      createRoot(host).render(React.createElement(GrooveSyncJoinBadge, {
        state: { kind: 'single', session },
        onFollow: () => {},
        onChoose: () => {},
        inViewer: true,
      }));
    });
    await expect(page.getByTestId('groove-join-badge')).toBeVisible();
  }

  for (const viewer of ['barstock', 'pdf'] as const) for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
    const what = viewer === 'barstock' ? 'the BarStock toolbar, and no key capsule shows' : 'the PDF viewer\'s toolbar';
    test(`${viewport.width}px: the join badge does not touch ${what}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await seedInstrument(page, 'trumpet');
      if (viewer === 'barstock') {
        await openBarstock(page);
        // BarStock announces no key on open (the PDF viewer does, above).
        await expect(page.getByTestId('key-change-capsule')).toHaveCount(0);
      } else {
        await installMocks(page);
        await openLushLife(page);
        await expect(page.getByTestId('pdf-toolbar-pill')).toBeVisible();
      }
      await mountJoinBadge(page);
      await expect(page.locator('[data-viewer-toolbar]')).toHaveClass(/\bopacity-100\b/);
      const boxes = await page.evaluate((v) => {
        const box = (sel: string) => {
          const r = document.querySelector(sel)!.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        };
        return {
          badge: box('[data-testid="groove-join-badge"]'),
          toolbar: box(`[data-testid="${v}-toolbar"]`),
          pill: box(`[data-testid="${v}-toolbar-pill"]`),
          close: box('[data-viewer-close]'),
        };
      }, viewer);
      type Box = typeof boxes.badge;
      const intersects = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      test.info().annotations.push({ type: 'boxes', description: JSON.stringify(boxes) });
      expect(intersects(boxes.badge, boxes.toolbar), `badge ${JSON.stringify(boxes.badge)} against toolbar ${JSON.stringify(boxes.toolbar)}`).toBe(false);
      expect(intersects(boxes.badge, boxes.pill), `badge ${JSON.stringify(boxes.badge)} against pill ${JSON.stringify(boxes.pill)}`).toBe(false);
      expect(intersects(boxes.badge, boxes.close), `badge ${JSON.stringify(boxes.badge)} against Close ${JSON.stringify(boxes.close)}`).toBe(false);
      // Below the pill, not beside it.
      expect(boxes.badge.top).toBeGreaterThanOrEqual(boxes.pill.bottom);
      console.log(`[join badge ${viewer} ${viewport.width}] ${JSON.stringify(boxes)}`);
    });
  }
});
