import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogSong, routeCatalog } from './fixtures/barstockSongs';

/**
 * Share link: a "Share link" row in each viewer's ⋯ menu hands a band mate the
 * chart's address (`/song/:slug?key=`), and that address opens the chart.
 *
 *  - Both viewers (the PDF viewer for a LilyPond chart, the BarStock viewer for
 *    a BarStock chart) carry the row, in the same place, and copy the same
 *    shape of address on a desktop with no share sheet.
 *  - Opening the copied address signed in opens that chart in that key.
 *  - Signed out, the address lands on the sign-in page at the same URL; the
 *    consent gate a new account meets also leaves the address alone, and the
 *    chart opens at it once the gate is passed.
 *
 * Hermetic, same seam as direct-song-url.spec.ts: `vite --mode e2e` mocks auth
 * and the profile, and the catalog and the PDF are routed.
 */

const MOCK_PDF = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/mock.pdf');

const LILYPOND_TITLE = 'Lush Life';
const LILYPOND = {
  title: LILYPOND_TITLE,
  default_key: 'af',
  format: 'standard',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
  composer: 'Billy Strayhorn',
  // Catalog defaults, so a link leaves tempo and time signature out until they change.
  tempo_bpm: 100,
  time_signature: '4/4',
};
const BARSTOCK_TITLE = 'Share Link Barstock';
const BARSTOCK = catalogSong(
  BARSTOCK_TITLE,
  `Title: ${BARSTOCK_TITLE}\nKey: Ab\nTempo: 120\nTime: 4/4\n\n[A]\n| Ab | Eb7 |\n| Db | Ab |`,
  { default_key: 'af', has_lyrics: false },
);

/** Desktop Chromium on a Mac or Windows machine has a share sheet too; these cases are the platforms without one. */
async function withoutShareSheet(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
  });
}

async function mockCatalog(page: Page) {
  await routeCatalog(page, [LILYPOND, BARSTOCK] as never);
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } }),
  );
  await page.route('**/e2e-mock.pdf', (route) =>
    route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }),
  );
}

/** The toolbar auto-hides and ignores real clicks when faded; dispatch the clicks. */
async function openMoreMenu(page: Page) {
  const more = page.getByRole('button', { name: 'More options' });
  await more.dispatchEvent('click');
  await expect(more).toHaveAttribute('aria-expanded', 'true');
}

async function chartIsOpen(page: Page, kind: 'lilypond' | 'barstock') {
  if (kind === 'lilypond') await expect(page.locator('canvas').first()).toBeVisible({ timeout: 20_000 });
  else await expect(page.locator('.sbv-page').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-viewer-toolbar]')).toBeVisible();
}

const CHARTS = [
  { kind: 'lilypond', title: LILYPOND_TITLE, slug: 'lush-life' },
  { kind: 'barstock', title: BARSTOCK_TITLE, slug: 'share-link-barstock' },
] as const;

test.describe('Share link, on a desktop with no share sheet: it copies', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'], viewport: { width: 1192, height: 834 } });

  for (const chart of CHARTS) {
    test(`${chart.kind}: ⋯ holds Share link, which copies the address with the key being viewed, and the address opens the chart`, async ({ page, baseURL }) => {
      await withoutShareSheet(page);
      await mockCatalog(page);
      // Opened in a key that is not the chart's default, so the key is the one being viewed.
      await page.goto(`/song/${chart.slug}?key=ef`);
      await chartIsOpen(page, chart.kind);

      await openMoreMenu(page);
      const row = page.getByRole('button', { name: 'Share link', exact: true });
      await expect(row).toBeVisible();
      // The menu surface is the shared near-opaque one, not a restyle.
      await expect(page.locator('[data-overflow-menu] > div').filter({ has: row })).toHaveClass(/bg-white\/95/);
      await row.dispatchEvent('click');

      const expected = `${baseURL}/song/${chart.slug}?key=ef`;
      await expect(page.getByTestId('share-link-notice')).toHaveText('Link copied');
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
      // The menu closed on tap.
      await expect(page.getByRole('button', { name: 'More options' })).toHaveAttribute('aria-expanded', 'false');

      // The address opens the chart, in the key it names (a fresh load, as a band mate's tap would).
      await page.goto(expected);
      await chartIsOpen(page, chart.kind);
      await expect(page).toHaveURL(expected);
    });
  }

  test('lilypond: the link follows a key change made in the viewer', async ({ page, baseURL }) => {
    await withoutShareSheet(page);
    await mockCatalog(page);
    await page.goto('/song/lush-life');
    await chartIsOpen(page, 'lilypond');
    await page.getByRole('button', { name: 'Chart Options', exact: true }).dispatchEvent('click');
    await page.getByRole('button', { name: 'D', exact: true }).click();
    await page.keyboard.press('Escape');
    await openMoreMenu(page);
    await page.getByRole('button', { name: 'Share link', exact: true }).dispatchEvent('click');
    await expect(page.getByTestId('share-link-notice')).toHaveText('Link copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${baseURL}/song/lush-life?key=d`);
  });

  test('the row never takes either protected accessible name', async ({ page }) => {
    await mockCatalog(page);
    await page.goto('/song/lush-life');
    await chartIsOpen(page, 'lilypond');
    await expect(page.getByRole('button', { name: 'Chart Options', exact: true })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Chart Viewing Options', exact: true })).toHaveCount(0);
  });
});

/** Tap ⋯ then Share link, and read what landed on the clipboard. */
async function copyLink(page: Page): Promise<string> {
  await openMoreMenu(page);
  await page.getByRole('button', { name: 'Share link', exact: true }).dispatchEvent('click');
  await expect(page.getByTestId('share-link-notice')).toHaveText('Link copied');
  return page.evaluate(() => navigator.clipboard.readText());
}

// The link carries the whole shared rendition the route reads (key, octave,
// lyrics language, tempo, time signature), each only when it is not the
// chart's default; the recipient opens the same chart state.
test.describe('Share link carries the shared rendition', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('lilypond: a key and an octave set in Chart Options ride the link, and the recipient\'s render asks for both', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 900, height: 1100 });
    await withoutShareSheet(page);
    await mockCatalog(page);
    await page.goto('/song/lush-life');
    await chartIsOpen(page, 'lilypond');

    await page.getByRole('button', { name: 'Chart Options', exact: true }).dispatchEvent('click');
    const modal = page.locator('div.fixed.inset-0.bg-black\\/80');
    await expect(modal).toBeVisible();
    await modal.getByRole('button', { name: 'Octave up' }).click();
    await expect(modal.locator('span.w-16.text-center')).toHaveText('+1');
    await modal.getByRole('button', { name: 'D', exact: true }).click();
    await expect(modal).not.toBeVisible();

    const link = await copyLink(page);
    expect(link).toBe(`${baseURL}/song/lush-life?key=d&octave=1`);

    // The recipient opens it: the render asks for that key and octave, and
    // sharing again from there gives the same link.
    const generate = page.waitForRequest((req) => {
      if (!req.url().includes('/api/v2/generate') || req.method() !== 'POST') return false;
      const body = JSON.parse(req.postData() ?? '{}') as { concert_key?: string; octave_offset?: number };
      return body.concert_key === 'd' && body.octave_offset === 1;
    });
    await page.goto(link);
    await chartIsOpen(page, 'lilypond');
    await generate;
    expect(await copyLink(page)).toBe(link);
  });

  test('lilypond: key, octave, lyrics language, tempo and time signature all survive a round trip, in the address bar\'s order', async ({ page, baseURL }) => {
    await withoutShareSheet(page);
    await mockCatalog(page);
    await page.setViewportSize({ width: 1192, height: 834 });
    await page.goto('/song/lush-life?key=ef&octave=-1&lyrics=es&tempo=132&ts=3/4');
    await chartIsOpen(page, 'lilypond');
    const link = await copyLink(page);
    expect(link).toBe(`${baseURL}/song/lush-life?key=ef&octave=-1&lyrics=es&tempo=132&ts=3%2F4`);

    const generate = page.waitForRequest((req) => {
      if (!req.url().includes('/api/v2/generate') || req.method() !== 'POST') return false;
      const body = JSON.parse(req.postData() ?? '{}') as { concert_key?: string; octave_offset?: number };
      return body.concert_key === 'ef' && body.octave_offset === -1;
    });
    await page.goto(link);
    await chartIsOpen(page, 'lilypond');
    await generate;
    expect(await copyLink(page)).toBe(link);
  });

  test('lilypond: a chart left at its defaults gets a link with the key alone', async ({ page, baseURL }) => {
    await withoutShareSheet(page);
    await mockCatalog(page);
    await page.setViewportSize({ width: 1192, height: 834 });
    await page.goto('/song/lush-life');
    await chartIsOpen(page, 'lilypond');
    expect(await copyLink(page)).toBe(`${baseURL}/song/lush-life?key=af`);
  });

  test('barstock: a key set in Chart Options plus the tempo and time signature ride the link; octave and lyrics, which the route does not apply to BarStock, do not', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await withoutShareSheet(page);
    await mockCatalog(page);
    await page.goto('/song/share-link-barstock?key=ef&octave=2&lyrics=es&tempo=140&ts=3/4');
    await chartIsOpen(page, 'barstock');

    await page.getByRole('button', { name: 'Chart Options', exact: true }).dispatchEvent('click');
    await page.getByRole('button', { name: 'D', exact: true }).click();
    await expect(page.locator('.sbv-page .sb-chord').first()).toBeVisible();

    const link = await copyLink(page);
    expect(link).toBe(`${baseURL}/song/share-link-barstock?key=d&tempo=140&ts=3%2F4`);

    await page.goto(link);
    await chartIsOpen(page, 'barstock');
    expect(await copyLink(page)).toBe(link);
  });

  test('nothing from "Your view" or the Settings sheet is in a link, whatever the viewer holds', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await withoutShareSheet(page);
    await page.addInitScript(() => localStorage.setItem('e2e-profile-overrides', JSON.stringify({
      instrument: 'trumpet', chartLayout: 'compact', barstockWrittenPitch: true,
    })));
    await mockCatalog(page);
    await page.goto('/song/share-link-barstock');
    await chartIsOpen(page, 'barstock');
    expect(await copyLink(page)).toBe(`${baseURL}/song/share-link-barstock?key=af`);
    await page.goto('/song/lush-life');
    await chartIsOpen(page, 'lilypond');
    expect(await copyLink(page)).toBe(`${baseURL}/song/lush-life?key=af`);
  });
});

test.describe('Share link, on a phone with a share sheet', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const chart of CHARTS) {
    test(`${chart.kind}: the share sheet gets a title and the address only, and dismissing it says nothing`, async ({ page, baseURL }) => {
      await page.addInitScript(() => {
        const w = window as unknown as { __shares: unknown[]; __cancel: boolean };
        w.__shares = [];
        w.__cancel = false;
        Object.defineProperty(navigator, 'share', {
          configurable: true,
          value: async (data: unknown) => {
            w.__shares.push(data);
            if (w.__cancel) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
          },
        });
      });
      await mockCatalog(page);
      await page.goto(`/song/${chart.slug}`);
      await chartIsOpen(page, chart.kind);

      await openMoreMenu(page);
      await page.getByRole('button', { name: 'Share link', exact: true }).dispatchEvent('click');
      await expect.poll(() => page.evaluate(() => (window as unknown as { __shares: unknown[] }).__shares.length)).toBe(1);
      expect(await page.evaluate(() => (window as unknown as { __shares: unknown[] }).__shares[0])).toEqual({
        title: chart.title,
        url: `${baseURL}/song/${chart.slug}?key=af`,
      });
      // The share sheet is its own confirmation: no toast, no by-hand panel.
      await expect(page.getByTestId('share-link-notice')).toHaveCount(0);
      await expect(page.getByTestId('share-link-manual')).toHaveCount(0);

      // Dismissing the sheet (AbortError) is not an error.
      await page.evaluate(() => { (window as unknown as { __cancel: boolean }).__cancel = true; });
      await openMoreMenu(page);
      await page.getByRole('button', { name: 'Share link', exact: true }).dispatchEvent('click');
      await expect.poll(() => page.evaluate(() => (window as unknown as { __shares: unknown[] }).__shares.length)).toBe(2);
      await expect(page.getByTestId('share-link-notice')).toHaveCount(0);
      await expect(page.getByTestId('share-link-manual')).toHaveCount(0);
    });
  }
});

test.describe('Share link, when the clipboard is refused', () => {
  test.use({ viewport: { width: 1192, height: 834 } });

  for (const chart of CHARTS) {
    test(`${chart.kind}: the address is shown to copy by hand, selected, and can be dismissed`, async ({ page, baseURL }) => {
      await withoutShareSheet(page);
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: async () => { throw new DOMException('denied', 'NotAllowedError'); } },
        });
      });
      await mockCatalog(page);
      await page.goto(`/song/${chart.slug}`);
      await chartIsOpen(page, chart.kind);

      await openMoreMenu(page);
      await page.getByRole('button', { name: 'Share link', exact: true }).dispatchEvent('click');

      const panel = page.getByTestId('share-link-manual');
      await expect(panel).toBeVisible();
      const field = panel.getByLabel('Song link');
      await expect(field).toHaveValue(`${baseURL}/song/${chart.slug}?key=af`);
      expect(await field.evaluate((el: HTMLInputElement) => el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0))).toBe(`${baseURL}/song/${chart.slug}?key=af`);
      await expect(page.getByTestId('share-link-notice')).toHaveCount(0);
      await panel.getByRole('button', { name: 'Done' }).click();
      await expect(panel).toHaveCount(0);
    });
  }
});

test.describe('a person who opens the link without being signed in', () => {
  test.use({ viewport: { width: 1192, height: 834 } });

  test('signed out: the sign-in page answers at the same address, and the chart opens at it after sign-in', async ({ page, baseURL }) => {
    await mockCatalog(page);
    // The init script runs on every load; once "signed in" it leaves the flag alone.
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('e2e-signed-in')) localStorage.setItem('e2e-force-signed-out', 'true');
    });
    await page.goto('/song/lush-life?key=ef');

    // Not an error and not a blank page: the ordinary sign-in screen.
    await expect(page.getByText('Sign in for your charts, setlists, and bands')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
    await expect(page.getByTestId('song-not-found')).toHaveCount(0);
    // The address is untouched by the wall.
    await expect(page).toHaveURL(`${baseURL}/song/lush-life?key=ef`);
    // No chart, so nothing of a copyrighted chart is on the page.
    await expect(page.locator('canvas')).toHaveCount(0);

    // The page stays put (no redirect to Home) while the person looks at it.
    await page.waitForTimeout(1_000);
    await expect(page).toHaveURL(`${baseURL}/song/lush-life?key=ef`);

    // Sign-in is simulated by the seam (no real Firebase here): a signed-in load of the same address.
    await page.evaluate(() => {
      sessionStorage.setItem('e2e-signed-in', 'true');
      localStorage.removeItem('e2e-force-signed-out');
    });
    await page.reload();
    await chartIsOpen(page, 'lilypond');
    await expect(page).toHaveURL(`${baseURL}/song/lush-life?key=ef`);
  });

  test('a new account meets the consent gate at the song address, and lands on the song after agreeing', async ({ page, baseURL }) => {
    await mockCatalog(page);
    await page.addInitScript(() => localStorage.setItem('e2e-profile-overrides', JSON.stringify({ acceptedTermsVersion: null })));
    await page.goto('/song/lush-life?key=ef');

    await expect(page.getByRole('heading', { name: 'Before you play' })).toBeVisible();
    await expect(page).toHaveURL(`${baseURL}/song/lush-life?key=ef`);
    await page.getByLabel('A web search').check({ force: true });
    await page.getByRole('button', { name: 'Agree and continue' }).click();

    await chartIsOpen(page, 'lilypond');
    await expect(page).toHaveURL(`${baseURL}/song/lush-life?key=ef`);
  });

  test('a new account meets onboarding at the song address and the address is not touched', async ({ page, baseURL }) => {
    await mockCatalog(page);
    await page.addInitScript(() => localStorage.setItem('e2e-force-no-profile', 'true'));
    await page.goto('/song/lush-life?key=ef');

    await expect(page.getByRole('heading', { level: 1, name: 'Welcome to MusicForge' })).toBeVisible();
    await page.waitForTimeout(1_000);
    await expect(page).toHaveURL(`${baseURL}/song/lush-life?key=ef`);
  });
});
