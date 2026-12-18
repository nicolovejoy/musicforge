import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { AA_LARGE, AA_NORMAL, composite, contrastRatio, parseColor } from '../src/utils/contrast';

const SONG = {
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
    route.fulfill({ json: { songs: [SONG], total: 1 } })
  );
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [SONG], total: 1, limit: 50, offset: 0 } })
  );
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } })
  );
  await page.route('**/e2e-mock.pdf', (route) =>
    route.fulfill({
      path: fileURLToPath(new URL('./fixtures/mock.pdf', import.meta.url)),
      contentType: 'application/pdf',
    })
  );
}

for (const ground of ['light', 'dark'] as const) {
  test(`real ${ground} song-note mark and card clear AA inside a Studio viewer`, async ({ page }) => {
    await installMocks(page);
    await page.goto('/');
    await expect(page.getByLabel('Search the catalog')).toBeVisible();
    await page.evaluate(async (badgeGround) => {
      const reactPath = '/node_modules/.vite/deps/react.js';
      const domPath = '/node_modules/.vite/deps/react-dom_client.js';
      const badgePath = '/src/components/SongNoteBadge.tsx';
      const [{ default: React }, { default: ReactDOM }, { SongNoteBadge }] = await Promise.all([
        import(reactPath), import(domPath), import(badgePath),
      ]);
      const host = document.createElement('div');
      host.setAttribute('data-ground', 'studio');
      host.style.backgroundColor = badgeGround === 'light' ? '#FFFFFF' : 'var(--mf-deep)';
      host.style.position = 'fixed';
      host.style.inset = '0';
      host.style.zIndex = '9999';
      host.setAttribute('data-testid', 'badge-ground');
      document.body.append(host);
      ReactDOM.createRoot(host).render(React.createElement(SongNoteBadge, {
        band: 'Skip the second chorus', docId: 'contrast-proof',
      }));
    }, ground);
    const badge = page.getByTestId('song-note-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('data-badge-stage', 'mark');
    const background = parseColor(
      await page.getByTestId('badge-ground').evaluate((el) => getComputedStyle(el).backgroundColor)
    )!;

    // The mark: its glyph (a glyph alone, so the 3:1 floor) against its own translucent surface laid over the ground.
    const mark = badge.getByRole('button', { name: /Tap to read it/ });
    const markInk = parseColor(await mark.evaluate((el) => getComputedStyle(el).color))!;
    const markSurface = composite(
      parseColor(await mark.evaluate((el) => getComputedStyle(el).backgroundColor))!,
      background
    );
    expect(contrastRatio(markInk, markSurface)).toBeGreaterThanOrEqual(AA_LARGE);

    // The open card: the note's text against the card's near-opaque surface.
    await mark.click();
    await expect(badge).toHaveAttribute('data-badge-stage', 'open');
    const text = badge.getByText('Skip the second chorus');
    const textInk = parseColor(await text.evaluate((el) => getComputedStyle(el).color))!;
    const cardSurface = composite(
      parseColor(
        await text.evaluate((el) => {
          const card = el.closest('.absolute') as HTMLElement;
          return getComputedStyle(card).backgroundColor;
        })
      )!,
      background
    );
    expect(contrastRatio(textInk, cardSurface)).toBeGreaterThanOrEqual(AA_NORMAL);
  });
}

test('a fresh shell paints Paper ground and ink', async ({ page }) => {
  await installMocks(page);
  await page.goto('/');
  await expect(page.getByLabel('Search the catalog')).toBeVisible();
  const shell = page.locator('#root > div').first();
  await expect(shell).toHaveCSS('background-color', 'rgb(247, 244, 238)');
  await expect(shell).toHaveCSS('color', 'rgb(27, 24, 21)');
});

for (const theme of ['light', 'dark']) {
  test(`PDF toolbar descendants take the pill's ember ink under ${theme} appearance`, async ({ page }) => {
    await installMocks(page);
    await page.goto('/');
    const search = page.getByLabel('Search the catalog');
    await expect(search).toBeVisible();
    await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
    await search.fill('lush');
    // At Playwright's default 1280 px Home is two panes and Enter opens the pane's first row (#1019).
    await expect(page.getByRole('region', { name: 'Catalog' }).getByRole('heading', { name: 'Lush Life' })).toBeVisible();
    await search.press('Enter');

    const pill = page.getByTestId('pdf-toolbar-pill');
    await expect(pill).toBeVisible();
    // A real toolbar icon proves that the pill's `viewer-pill-ink` block
    // (ember ink on white at 72%, ruled 2026-12-08 round 2) reaches inside its
    // buttons, and that the light/dark appearance toggle does not disturb it:
    // the ink is chosen by the pill's own white surface, not by the app theme.
    const icon = pill.getByRole('button', { name: 'More options', exact: true }).locator('svg');
    await expect(icon).toBeVisible();
    await expect(icon).toHaveCSS('color', 'rgb(138, 61, 30)');
    expect(await icon.evaluate((element) => ({
      ground: element.closest('[data-ground]')?.getAttribute('data-ground'),
      strong: getComputedStyle(element).getPropertyValue('--mf-text-strong').trim().toUpperCase(),
      appearance: document.documentElement.getAttribute('data-theme'),
    }))).toEqual({ ground: 'studio', strong: '#8A3D1E', appearance: theme });
  });
}

/**
 * Every visible text inside Chart Options reads against the panel. The body
 * paints Paper's dark ink, and a computed `color` inherits as a value, so a
 * label with no ink class of its own inside the Studio viewer inherits dark
 * ink onto the dark panel (the Barlines label, 2026-10-19, 1.0:1). This
 * sweeps the whole dialog so the next bare label fails here, not on a smoke.
 */
test('every text in Chart Options clears AA on the panel under Paper', async ({ page }) => {
  const title = 'Ink Sweep Song';
  const song = {
    title,
    default_key: 'c',
    format: 'barstock',
    chart_content: `Title: ${title}\nKey: C\nTempo: 120\nTime: 4/4\n[A]\n| C | Am7 | Dm7 | G7 |\nWalking down the road\n`,
    tempo_bpm: 120,
    time_signature: '4/4',
    available_params: [],
    available_options: { toggles: [], choices: {} },
    has_lyrics: true,
    composer: 'E2E Fixture',
  };
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [song], total: 1 } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [song], total: 1, limit: 50, offset: 0 } })
  );
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/browse');
  await page.getByRole('heading', { name: title }).click();
  await expect(page.locator('.sbv-page').first()).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: /^Chart Options/ }).click();
  const dialog = page.getByRole('dialog', { name: title });
  await expect(dialog.getByRole('radiogroup', { name: 'Barlines' })).toBeVisible();

  const failures = await dialog.evaluate((root) => {
    const panel = getComputedStyle(root).backgroundColor;
    const out: Array<{ text: string; color: string; panel: string }> = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim();
      const el = node.parentElement;
      if (!text || !el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      out.push({ text, color: getComputedStyle(el).color, panel });
    }
    return out;
  });
  expect(failures.length).toBeGreaterThan(10);
  const dim = failures.filter(
    ({ color, panel }) => contrastRatio(parseColor(color)!, parseColor(panel)!) < 4.5
  );
  expect(dim.map(({ text, color }) => `${text} (${color})`)).toEqual([]);
});

/**
 * #563: the shell's appearance is now a Settings choice, and the chart's
 * studio ground must not notice it. Open the paged BarStock viewer with the
 * device set to Studio, then to Paper (each painted through the real boot
 * path from localStorage), and every studio token on the viewer's ground plus
 * the colour of every visible text under that ground (sheet, page pill,
 * toolbar) must be byte-identical.
 */
test('the paged BarStock viewer is identical under Studio and Paper appearances', async ({ page }) => {
  const title = 'Ground Invariance Song';
  const song = {
    title,
    default_key: 'c',
    format: 'barstock',
    chart_content: `Title: ${title}\nKey: C\nTempo: 120\nTime: 4/4\n[A]\n| C | Am7 | Dm7 | G7 |\nWalking down the road\n[B]\n| F | Fm | C/E | A7 |\nHome again tonight\n`,
    tempo_bpm: 120,
    time_signature: '4/4',
    available_params: [],
    available_options: { toggles: [], choices: {} },
    has_lyrics: true,
    composer: 'E2E Fixture',
  };
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [song], total: 1 } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [song], total: 1, limit: 50, offset: 0 } })
  );
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/browse');

  const snapshot = async (stored: 'dark' | 'light') => {
    await page.evaluate((value) => localStorage.setItem('mf.appearance', value), stored);
    await page.goto('/browse');
    await expect(page.locator('html')).toHaveAttribute('data-theme', stored);
    await page.getByRole('heading', { name: title }).click();
    const sheet = page.locator('.sbv-page').first();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText('Walking', { exact: true })).toBeVisible();
    return sheet.evaluate((el) => {
      const ground = el.closest('[data-ground="studio"]');
      if (!ground) return { error: 'no studio ground above the page' };
      // Every custom property the studio block declares, read off the live sheet.
      const names = new Set<string>();
      for (const sheetRule of Array.from(document.styleSheets)) {
        let rules: CSSRuleList;
        try { rules = sheetRule.cssRules; } catch { continue; }
        for (const rule of Array.from(rules)) {
          if (rule instanceof CSSStyleRule && rule.selectorText.includes("[data-ground=\"studio\"]")) {
            for (const name of Array.from(rule.style)) if (name.startsWith('--mf-')) names.add(name);
          }
        }
      }
      const groundStyle = getComputedStyle(ground);
      const sheetStyle = getComputedStyle(el);
      const tokens = Object.fromEntries([...names].sort().map((n) => [n, sheetStyle.getPropertyValue(n).trim()]));
      // Every text under the whole studio ground, not just the sheet: the page
      // pill, the toolbar and the menus sit beside it (review, 2026-10-24: the
      // pill inherited the body's ink and read 1.8:1 under Studio). The
      // engine's hidden measurers (`sb-measure`) are visibility: hidden.
      const texts: string[] = [];
      const walker = document.createTreeWalker(ground, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        const text = node.textContent?.trim();
        if (!parent || !text) continue;
        const rect = parent.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        // Screen-reader-only text (the viewer's h1 title, "Song n of N") is
        // clipped to a 1px box and paints nothing; it inherits the shell's
        // ink, which is not chart ink.
        if (parent.closest('.sr-only')) continue;
        const s = getComputedStyle(parent);
        if (s.visibility !== 'visible') continue;
        texts.push(`${text} | ${s.color} | ${s.backgroundColor}`);
      }
      return {
        tokenCount: names.size,
        tokens,
        // The ground's background only: its `color` is inherited from the
        // body as a value, so it is the shell's ink (Paper dark, Studio light).
        // Every chart text below sets its own, which is what must not move.
        ground: groundStyle.backgroundColor,
        sheet: `${sheetStyle.backgroundColor} | ${sheetStyle.color}`,
        texts,
      };
    });
  };

  const studio = await snapshot('dark');
  const paper = await snapshot('light');
  expect(studio).not.toHaveProperty('error');
  expect((studio as { tokenCount: number }).tokenCount).toBeGreaterThan(30);
  expect((studio as { texts: string[] }).texts.length).toBeGreaterThan(5);
  // The page pill is in the sweep and takes the floating dark ink over the sheet.
  expect((studio as { texts: string[] }).texts).toContain('(1 page) | rgb(17, 17, 17) | rgba(0, 0, 0, 0.25)');
  expect(paper).toEqual(studio);
});
