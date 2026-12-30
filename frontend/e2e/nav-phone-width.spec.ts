import { test, expect, type Page } from '@playwright/test';

/**
 * #554 final review I3: at phone widths (390 and 375) the top nav must not scroll
 * sideways, in every state a user can reach — plain, with the Band QR button
 * (a band setlist), and with the Return pill (following, outside the follower
 * view). The no-horizontal-scroll rule wins over the 8px sub-768 gap.
 *
 * Band QR and Return need a band setlist or a live Groove Sync follow, which
 * the e2e seam cannot produce, so those two states render the real TopNav
 * through a standalone fixture (e2e/fixtures/top-nav.html) with the props
 * set directly. The plain state is also checked in the full app.
 */

// 390x844 is a current iPhone; 375x667 is iPhone SE and older iPhones.
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 375, height: 667 },
];

async function navMetrics(page: Page) {
  return page.evaluate(() => {
    const nav = document.querySelector('header nav') as HTMLElement | null;
    if (!nav) throw new Error('nav not found');
    const header = nav.closest('header')!;
    // The tabs, the Band QR button and the Return pill (not the logo link,
    // which is not a nav control and was never in #554's tap-target scope).
    // A control hidden by a breakpoint class (#635: Band QR below md while
    // the Return pill is up) is not rendered, so it has no tap target to size.
    const controls = (Array.from(header.querySelectorAll('nav a[href], nav button, header > div > button')) as HTMLElement[])
      .filter((el) => el.getClientRects().length > 0);
    const navRect = nav.getBoundingClientRect();
    const navChildren = Array.from(nav.children) as HTMLElement[];
    const contentRight = Math.max(...navChildren.map((el) => el.getBoundingClientRect().right));
    return {
      navContentWidth: contentRight - navRect.left,
      navLeft: navRect.left,
      navRight: navRect.right,
      innerWidth: window.innerWidth,
      navScrollWidth: nav.scrollWidth,
      navClientWidth: nav.clientWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      controls: controls.map((el) => {
        const r = el.getBoundingClientRect();
        return {
          name: el.getAttribute('aria-label') ?? el.getAttribute('title') ?? el.textContent?.trim() ?? '',
          left: r.left,
          right: r.right,
          height: r.height,
        };
      }),
    };
  });
}

async function expectNoOverflow(page: Page, label: string) {
  const m = await navMetrics(page);
  await test.info().attach(`nav-metrics-${label}`, {
    body: JSON.stringify(m, null, 2),
    contentType: 'application/json',
  });
  console.log(
    `[nav ${label}] nav content=${m.navContentWidth.toFixed(1)} scrollWidth=${m.navScrollWidth} clientWidth=${m.navClientWidth}; ` +
      `rightmost control right=${Math.max(...m.controls.map((c) => c.right)).toFixed(1)} of ${m.innerWidth}`,
  );
  expect(m.navScrollWidth, `${label}: nav scrolls sideways`).toBeLessThanOrEqual(m.navClientWidth);
  expect(m.docScrollWidth, `${label}: page scrolls sideways`).toBeLessThanOrEqual(m.innerWidth);
  // scrollWidth rounds; the fractional content edge must sit inside the nav too.
  expect(m.navLeft + m.navContentWidth, `${label}: last nav control is past the nav edge`).toBeLessThanOrEqual(m.navRight + 0.5);
  for (const c of m.controls) {
    expect(c.right, `${label}: ${c.name} clips past the viewport`).toBeLessThanOrEqual(m.innerWidth);
    expect(c.height, `${label}: ${c.name} tap height`).toBeGreaterThanOrEqual(44);
  }
}

for (const viewport of VIEWPORTS) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test('plain nav fits in the full app', async ({ page }) => {
      // Import is in the bar only where the build has a Drive client; the seam gives the app one (#1019).
      await page.addInitScript(() => localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] })));
      await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [], total: 0 } }));
      await page.route('**/api/v2/songs?**', (route) =>
        route.fulfill({ json: { songs: [], total: 0, limit: 50, offset: 0 } }),
      );
      await page.goto('/');
      await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible();
      await expect(page.locator('header').getByRole('button', { name: 'Import', exact: true })).toBeVisible();
      await expectNoOverflow(page, `${viewport.width}-app-plain`);
    });

    // #635: the fourth state is both controls at once (a follower who stepped
    // out of the viewer onto a band setlist). Below `md` the Band QR button
    // yields to the Return pill, so the row fits and the QR button is simply
    // absent, not clipped.
    // `offer` and `bandQrOffer`: the pill as the offer to follow. Below `md`
    // it is an icon alone, the same width as the Return pill, whatever the
    // leader's name (the harness gives it a long one).
    for (const state of ['plain', 'bandQr', 'return', 'bandQrReturn', 'offer', 'bandQrOffer'] as const) {
      test(`nav fits with no horizontal scroll: ${state}`, async ({ page }) => {
        await page.goto(`/e2e/fixtures/top-nav.html?state=${state}`);
        await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible();
        await expect(page.locator('header').getByRole('button', { name: 'Import', exact: true })).toBeVisible();
        if (state === 'bandQr') await expect(page.getByRole('button', { name: 'Show band join QR' })).toBeVisible();
        if (state === 'return' || state === 'bandQrReturn') await expect(page.getByRole('button', { name: 'Groove Sync session' })).toBeVisible();
        if (state === 'offer' || state === 'bandQrOffer') await expect(page.getByRole('button', { name: /^Follow Bartholomew/ })).toBeVisible();
        if (state === 'bandQrReturn' || state === 'bandQrOffer') await expect(page.getByRole('button', { name: 'Show band join QR' })).toBeHidden();
        await expectNoOverflow(page, `${viewport.width}-${state}`);
      });
    }
  });
}
