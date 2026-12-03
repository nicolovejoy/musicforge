import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const song = {
  title: 'Spring Is Here', default_key: 'c', format: 'standard', composer: 'Richard Rodgers',
  available_params: [], has_lyrics: true,
  available_options: {
    toggles: ['noIntro'],
    choices: { alternateChords: ['hlrb', 'billevans'], lyricsLanguage: ['english', 'french'] },
  },
};

for (const theme of ['light', 'dark'] as const) {
  test(`Chart Options selected choices — ${theme}`, async ({ page }, testInfo) => {
    // Deny all non-local traffic, including API fallbacks: no production access.
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.hostname === 'localhost' || url.hostname === '127.0.0.1'
        ? route.continue() : route.abort();
    });
    await page.route('**/api/**', route => route.fulfill({ json: {} }));
    await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
    await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [song], total: 1, limit: 50, offset: 0 } }));
    await page.route('**/api/v2/chart-options-registry', route => route.abort());
    await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } }));
    await page.route('**/e2e-mock.pdf', route => route.fulfill({ path: fileURLToPath(new URL('./fixtures/mock.pdf', import.meta.url)), contentType: 'application/pdf' }));
    await page.setViewportSize({ width: 960, height: 1100 });
    await page.goto('/browse');
    await page.getByRole('heading', { name: song.title }).click();
    await page.getByRole('button', { name: 'Chart Options', exact: true }).click();
    await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
    const modal = page.locator('div.fixed.inset-0.bg-black\\/80');
    await expect(modal.getByRole('button', { name: 'Hal Leonard Real Book Chords', exact: true })).toBeVisible();
    const screenshot = testInfo.outputPath(`${theme}.png`);
    await modal.screenshot({ path: screenshot });
    await testInfo.attach(`${theme} Chart Options`, { path: screenshot, contentType: 'image/png' });

    const selected = modal.getByRole('button', { name: 'Hal Leonard Real Book Chords', exact: true });
    const alternative = modal.getByRole('button', { name: 'Bill Evans Chords', exact: true });
    await expect(selected).toHaveClass(/outline-accent-strong/);
    await expect(alternative).not.toHaveClass(/outline-accent-strong/);
    await expect(selected).toHaveCSS('outline-width', '2px');
    await expect(selected).toHaveCSS('outline-offset', '-2px');
    await expect(selected).toHaveCSS('font-weight', '600');
    await expect(selected).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    // Verify the real viewer's pinned Studio ground, then the same component
    // on the root theme to exercise the paper tokens too (test harness only).
    const originalParent = await modal.evaluateHandle(el => el.parentElement!);
    for (const standalone of [false, true]) {
      if (standalone) await modal.evaluate(el => document.body.append(el));
      const tokens = await selected.evaluate(el => {
        const probe = document.createElement('span');
        probe.style.color = 'var(--mf-accent-strong)';
        probe.style.backgroundColor = 'var(--mf-text-strong)';
        el.append(probe);
        const style = getComputedStyle(probe);
        const result = { ember: style.color, ink: style.backgroundColor };
        probe.remove();
        return result;
      });
      await expect(selected).toHaveCSS('outline-color', tokens.ember);
      await expect(selected).toHaveCSS('color', tokens.ink);
      await page.keyboard.press('Tab');
      await selected.focus();
      await expect(selected).toBeFocused();
      await expect(selected).toHaveCSS('outline-color', tokens.ember);
      await expect(selected).not.toHaveCSS('box-shadow', 'none');
    }
    await modal.evaluate((el, parent) => parent.append(el), originalParent);
    await alternative.click();
    await expect(alternative).toHaveClass(/outline-accent-strong/);
    await expect(selected).not.toHaveClass(/outline-accent-strong/);
  });
}
