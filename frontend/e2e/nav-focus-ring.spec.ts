import { test, expect, type Page } from '@playwright/test';

/**
 * #421 — the app has one focus ring, and it is visible.
 *
 * The nav tabs carried no focus styling at all, so tabbing across the header
 * moved a ring nobody could see (the browser default is a thin blue that
 * disappears on this dark chrome). The fix is a single `--mf-focus` token and
 * one global `:focus-visible` rule in index.css — only a real browser can
 * settle whether that rule actually paints, which is why this is an e2e and
 * not a unit test (vitest does not process CSS).
 *
 * The second test doubles as the #416 proof: opening a Settings sheet has to
 * put focus somewhere inside it, and that focus has to be visible.
 *
 * Hermetic, same seam as smoke.spec.ts — `vite --mode e2e` mocks auth/profile,
 * so only `/api/*` needs stubbing.
 */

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
}

/** The outline the browser is really painting on the focused element. */
async function focusedOutline(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el) return null;
    const s = getComputedStyle(el);
    // Resolve the inherited token through a separate CSS property. Comparing
    // the outline to itself would miss a stale, hard-coded focus rule.
    const probe = document.createElement('span');
    probe.style.color = 'var(--mf-focus)';
    probe.style.backgroundColor = 'var(--mf-ground)';
    el.append(probe);
    const tokenStyle = getComputedStyle(probe);
    const tokenColor = tokenStyle.color;
    const groundColor = tokenStyle.backgroundColor;
    probe.remove();
    return {
      tokenColor,
      groundColor,
      label: el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40) ?? '',
      color: s.outlineColor,
      style: s.outlineStyle,
      width: s.outlineWidth,
    };
  });
}

/** Tab until `match` describes the focused element, or give up after `limit`. */
async function tabUntil(page: Page, limit: number, match: () => boolean | Promise<boolean>) {
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab');
    if (await match()) return true;
  }
  return false;
}

async function expectVisibleOutline(page: Page) {
  const outline = await focusedOutline(page);
  expect(outline).not.toBeNull();
  expect(outline!.color).toBe(outline!.tokenColor);
  expect(outline!.style).toBe('solid');
  expect(outline!.width).toBe('2px');

  // A matching token alone could still be transparent or indistinguishable
  // from its ground. Require opaque paint and visible contrast as well.
  const luminance = (color: string) => {
    expect(color).toMatch(/^rgba?\(/);
    const [r, g, b, alpha = 1] = color.match(/[\d.]+/g)!.map(Number);
    expect(alpha, 'focus and ground colors must be opaque').toBe(1);
    const linear = [r, g, b].map((channel) => {
      const c = channel / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  };
  const ring = luminance(outline!.color);
  const ground = luminance(outline!.groundColor);
  expect((Math.max(ring, ground) + 0.05) / (Math.min(ring, ground) + 0.05)).toBeGreaterThanOrEqual(3);
}

for (const appearance of [{ name: 'Paper', theme: 'light' }, { name: 'Studio', theme: 'dark' }]) {
  test.describe(appearance.name, () => {
    test.beforeEach(async ({ page }) => {
      await installMocks(page);
    });

    test('a keyboard user can see which nav tab has focus', async ({ page }) => {
      await page.goto('/');
      await page.evaluate((theme) => document.documentElement.setAttribute('data-theme', theme), appearance.theme);

      const setlists = page.getByRole('link', { name: 'Setlists' });
      await expect(setlists).toBeVisible();

      // Start at the logo, the first stop in the header, so the count measures the nav and not how long
      // Home's page is (#1019).
      await page.getByRole('link', { name: 'MusicForge' }).focus();
      const reached = await tabUntil(page, 15, async () => {
        const el = await focusedOutline(page);
        return el?.label === 'Setlists';
      });
      expect(reached, 'Setlists should be reachable by Tab from the logo').toBe(true);

      await expectVisibleOutline(page);
    });

    test('the ring is visible on the Settings rows too (#416 focus move)', async ({ page }) => {
      await page.goto('/settings');
      await page.evaluate((theme) => document.documentElement.setAttribute('data-theme', theme), appearance.theme);

      const instrument = page.getByRole('button', { name: /^Instrument/ });
      await expect(instrument).toBeVisible();

      const reached = await tabUntil(page, 20, async () => {
        const el = await focusedOutline(page);
        return !!el && el.label.startsWith('Instrument');
      });
      expect(reached, 'the first Settings row should be reachable by Tab').toBe(true);

      await expectVisibleOutline(page);
    });
  });
}
