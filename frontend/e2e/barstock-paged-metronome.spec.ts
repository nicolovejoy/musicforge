import { test, expect, type Page } from '@playwright/test';
import { NAV_HIDE_MS } from '../src/components/pdfViewerLogic';

/**
 * BarStock paged viewer, session 2: the metronome engine's beats drive the
 * dot across songbook rows, the page turns by itself, a tap arms the start
 * and the song loops to page 1. Hermetic: API traffic is mocked. One-measure
 * rows at 240 bpm in 4/4 advance the dot one row per second.
 *
 * Sound: this spec runs the real metronome. Launch the browser with
 * `--mute-audio` (set for the chromium project in playwright.config.ts); a
 * headless browser is not silent. A script that drives this outside the
 * Playwright config (CDP smoke, MCP browser) must pass the flag itself.
 */

const PORTRAIT = { width: 768, height: 1024 };
const TITLE = 'Paged Dot Runner';
// Enough one-measure rows with a lyric under each to spill to a second page.
const CHART = `Title: ${TITLE}\nKey: C\nTempo: 240\nTime: 4/4\n\n[A]\n${Array.from(
  { length: 96 },
  (_, i) => `| ${['C', 'F', 'G', 'Am'][i % 4]} |\nRow ${i + 1} of the dot runner goes here`
).join('\n')}\n`;

const SONG = {
  title: TITLE,
  default_key: 'c',
  format: 'barstock',
  chart_content: CHART,
  tempo_bpm: 240,
  time_signature: '4/4',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: true,
  composer: 'E2E Fixture',
};

async function openSong(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(Screen.prototype, 'width', { get: () => 768, configurable: true });
    Object.defineProperty(Screen.prototype, 'height', { get: () => 1024, configurable: true });
  });
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', (route) => route.fulfill({ json: { songs: [SONG], total: 1, limit: 50, offset: 0 } }));
  await page.setViewportSize(PORTRAIT);
  await page.goto('/browse');
  const card = page.getByRole('heading', { name: TITLE });
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.locator('.sbv-page').first()).toBeVisible();
}

const indicator = (page: Page) => page.getByTestId('barstock-page-indicator');
const rows = (page: Page) => page.locator('.sbv-page .sb-line[data-measure-start]');
/**
 * The dot's box, its stage's box and whether its row starts the first column,
 * read in one pass. The dot sits left of its row, and the stage clips its
 * overflow (#258), so on a first-column row the dot shows only if it lies
 * inside the stage's box.
 */
const dotGeometry = (page: Page, dotSelector: string) =>
  page.locator(dotSelector).evaluate((dot) => {
    const row = dot.parentElement!;
    const stage = dot.closest('.sb-stage')!;
    const rowLefts = Array.from(stage.querySelectorAll('.sb-line, .sb-interlude-row')).map((r) => r.getBoundingClientRect().left);
    const d = dot.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    return {
      measureStart: Number(row.getAttribute('data-measure-start')),
      firstColumn: Math.abs(row.getBoundingClientRect().left - Math.min(...rowLefts)) < 1,
      dot: { left: d.left, right: d.right, top: d.top, bottom: d.bottom, width: d.width, height: d.height },
      stage: { left: s.left, right: s.right, top: s.top, bottom: s.bottom },
    };
  });

/** Visible: a first-column row, non-zero size, wholly inside the stage box that clips it. */
function expectDotVisible(g: Awaited<ReturnType<typeof dotGeometry>>) {
  expect(g.firstColumn).toBe(true);
  expect(g.dot.width).toBeGreaterThan(0);
  expect(g.dot.height).toBeGreaterThan(0);
  expect(g.dot.left).toBeGreaterThanOrEqual(g.stage.left);
  expect(g.dot.right).toBeLessThanOrEqual(g.stage.right);
  expect(g.dot.top).toBeGreaterThanOrEqual(g.stage.top);
  expect(g.dot.bottom).toBeLessThanOrEqual(g.stage.bottom);
}

const dotRowStart = (page: Page) =>
  page.locator('.sbv-page .sb-dot-playing').evaluate((el) => Number(el.parentElement!.getAttribute('data-measure-start')));

test.describe('BarStock paged viewer: metronome', () => {
  test.use({ hasTouch: true });

  test('tap arms the start, Play turns the page by itself, the song loops to page 1', async ({ page }) => {
    await openSong(page);
    await expect(indicator(page)).toHaveText(/^\(page 1 of \d+\)$/);
    // Only the current page's rows are in the DOM, so count - 3 is a page-1 row.
    const count = await rows(page).count();
    expect(count).toBeGreaterThan(4);

    // Rows arm only once the metronome is invoked (2026-10-09): open the
    // overlay first. With it closed and no session, a row tap is a chart tap.
    await rows(page).first().dispatchEvent('click');
    await expect(page.locator('.sbv-page .sb-dot-armed')).toHaveCount(0);
    await page.getByLabel('Metronome').dispatchEvent('click');
    await expect(page.locator('[data-metronome-overlay]')).toHaveCount(1);

    // Arm the first row of page 1 (the top of column 1): the armed dot is
    // drawn in the gutter left of the column and must not be clipped.
    await rows(page).first().dispatchEvent('click');
    await expect(page.locator('.sbv-page .sb-dot-armed')).toHaveCount(1);
    const armed = await dotGeometry(page, '.sbv-page .sb-dot-armed');
    expect(armed.measureStart).toBe(0);
    expectDotVisible(armed);

    // Arm the third-from-last row of page 1: an armed dot, no sound yet.
    const target = rows(page).nth(count - 3);
    const targetStart = Number(await target.getAttribute('data-measure-start'));
    await target.dispatchEvent('click');
    await expect(page.locator('.sbv-page .sb-dot-armed')).toHaveCount(1);
    await expect(page.locator('.sbv-page .sb-dot-playing')).toHaveCount(0);
    await expect(indicator(page)).toHaveText(/^\(page 1 of \d+\)$/);

    // Play (the overlay is already open; auto-start is off in the seam
    // profile). The overlay closes and the dot is solid on the armed row.
    await page.getByRole('button', { name: 'Play' }).click();
    await expect(page.locator('[data-metronome-overlay]')).toHaveCount(0);
    // Retrying check that the solid dot sits inside the armed row (no read-after-wait race).
    await expect(target.locator('.sb-dot-playing')).toHaveCount(1, { timeout: 5000, intervals: [50] });
    expect(targetStart).toBeGreaterThan(0);

    // Three one-bar rows later the dot leaves page 1 and the page turns on its own.
    await expect(indicator(page)).toHaveText(/^\(page 2 of \d+\)$/, { timeout: 10000 });
    await expect(page.locator('.sbv-page .sb-dot-playing')).toHaveCount(1);

    // Tap the last row of the last page: the jump lands on the next downbeat,
    // then the song loops and the page turns back to page 1.
    const total = Number(((await indicator(page).textContent()) ?? '').match(/of (\d+)\)/)![1]);
    // Auto-follow may move the page meanwhile, so press until the last page shows.
    for (let attempt = 0; attempt < total + 3; attempt++) {
      if (((await indicator(page).textContent()) ?? '') === `(page ${total} of ${total})`) break;
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(100);
    }
    await expect(indicator(page)).toHaveText(`(page ${total} of ${total})`);
    const last = rows(page).last();
    await last.dispatchEvent('click');
    // The jump lands on the next downbeat: the solid dot is inside the tapped row.
    await expect(rows(page).last().locator('.sb-dot-playing')).toHaveCount(1, { timeout: 5000, intervals: [50] });
    // Then the real loop: page 1 returns and the dot is on measure 0.
    await expect(indicator(page)).toHaveText(/^\(page 1 of \d+\)$/, { timeout: 10000 });
    await expect.poll(() => dotRowStart(page).catch(() => -1), { timeout: 5000 }).toBe(0);
    // The solid dot on measure 0 (top of column 1) is visible too. Read
    // atomically with its row, retried while the dot is still on measure 0.
    let playing: Awaited<ReturnType<typeof dotGeometry>> | null = null;
    await expect.poll(async () => {
      const g = await dotGeometry(page, '.sbv-page .sb-dot-playing').catch(() => null);
      if (g?.measureStart === 0) playing = g;
      return playing !== null;
    }, { timeout: 5000, intervals: [20] }).toBe(true);
    expectDotVisible(playing!);
  });

  // #725: Chrome leaves focus on a toolbar button after a click. Space after
  // that tap is the metronome's (start, pause, resume) — never a second press
  // of the button — and while the overlay is up Space is swallowed, not left
  // to re-activate the focused Metronome button.
  test('Space after a toolbar tap starts, pauses and resumes the metronome; Escape alone closes the overlay', async ({ page }) => {
    await openSong(page);
    const toolbarMetronome = page.getByTestId('barstock-toolbar').getByRole('button', { name: 'Metronome', exact: true });
    const playing = page.locator('.sbv-page .sb-dot-playing');

    // Tap Metronome: the overlay opens and the button keeps focus. Space is
    // swallowed here (Escape alone closes the overlay; arrows still page).
    await toolbarMetronome.click();
    await expect(page.locator('[data-metronome-overlay]')).toHaveCount(1);
    // Record whether the app prevented each key's default (registered after
    // the app's own listener, so it sees the final state).
    await page.evaluate(() => {
      const log: { key: string; prevented: boolean }[] = [];
      (window as unknown as { __keyLog: typeof log }).__keyLog = log;
      window.addEventListener('keydown', (e) => log.push({ key: e.key, prevented: e.defaultPrevented }));
    });
    const keyLog = () => page.evaluate(() => (window as unknown as { __keyLog: { key: string; prevented: boolean }[] }).__keyLog);
    await page.keyboard.press('Space');
    await expect.poll(keyLog).toEqual([{ key: ' ', prevented: true }]);
    await expect(page.locator('[data-metronome-overlay]')).toHaveCount(1);
    await expect(playing).toHaveCount(0);

    // #735: arrows still turn pages under the overlay, as in the PDF viewer.
    await expect(indicator(page)).toHaveText(/^\(page 1 of \d+\)$/);
    await page.keyboard.press('ArrowRight');
    await expect(indicator(page)).toHaveText(/^\(page 2 of \d+\)$/);
    await page.keyboard.press('ArrowLeft');
    await expect(indicator(page)).toHaveText(/^\(page 1 of \d+\)$/);

    // Escape closes the overlay; Space starts a session with the button
    // still focused from the tap.
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-metronome-overlay]')).toHaveCount(0);
    await expect(toolbarMetronome).toBeFocused();
    await page.keyboard.press('Space');
    await expect(playing).toHaveCount(1, { timeout: 5000 });

    // Space pauses, Space resumes.
    await page.keyboard.press('Space');
    await expect(playing).toHaveCount(0, { timeout: 5000 });
    await page.keyboard.press('Space');
    await expect(playing).toHaveCount(1, { timeout: 5000 });

    // A toolbar tap mid-session (Chart Options, closed with Escape) puts
    // focus back on the Chart Options button; Space is still the metronome's.
    const chartOptions = page.getByRole('button', { name: 'Chart Options' });
    await chartOptions.click();
    await expect(page.getByText('Your view')).toBeVisible();
    // #751: Space under the modal closes it and toggles the metronome:
    // playing now pauses.
    await page.evaluate(() => { (window as unknown as { __keyLog: unknown[] }).__keyLog.length = 0; });
    await page.keyboard.press('Space');
    await expect.poll(keyLog).toEqual([{ key: ' ', prevented: true }]);
    await expect(page.getByText('Your view')).toHaveCount(0);
    await expect(playing).toHaveCount(0, { timeout: 5000 });
    await page.keyboard.press('Space');
    await expect(playing).toHaveCount(1, { timeout: 5000 });
    await chartOptions.click();
    await expect(page.getByText('Your view')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Your view')).toHaveCount(0);
    await expect(chartOptions).toBeFocused();
    await page.keyboard.press('Space');
    await expect(playing).toHaveCount(0, { timeout: 5000 });
  });

  // #739: with the toolbar auto-hidden, the first key press revealed it, and
  // that re-render swapped the shortcut listener mid-dispatch, so Space and
  // Escape did nothing. No click before the key: nothing leaves the toolbar
  // visible or a button focused, which is what hid this from the tests above.
  // #853: no key press reveals the toolbar any more (as in the PDF viewer);
  // the keys must still work with it hidden.
  test('Space and Escape work while the toolbar is auto-hidden (#739)', async ({ page }) => {
    await openSong(page);
    const toolbar = page.getByTestId('barstock-toolbar');
    const playing = page.locator('.sbv-page .sb-dot-playing');

    // Wait out the auto-hide (NAV_HIDE_MS), no pointer movement.
    await page.waitForTimeout(NAV_HIDE_MS + 700);
    await expect(toolbar).toHaveCSS('opacity', '0');

    await page.keyboard.press('Space');
    await expect(playing).toHaveCount(1, { timeout: 5000 });
    // The key did not reveal the toolbar.
    await expect(toolbar).toHaveCSS('opacity', '0');
    await page.keyboard.press('Escape');
    await expect(page.locator('.sbv-page')).toHaveCount(0);
  });

  // #751: Space under the ⋯ menu closes it and starts the metronome; the
  // mouse-focused ⋯ button is not re-clicked (the menu would reopen).
  test('Space with the ⋯ menu open closes it and starts the metronome', async ({ page }) => {
    await openSong(page);
    // Narrow enough that the toolbar folds items into ⋯.
    await page.setViewportSize({ width: 390, height: 844 });
    const more = page.getByRole('button', { name: 'More options' });
    await more.click();
    const menu = page.locator('[data-overflow-menu]');
    await expect(menu.getByRole('menuitem').or(menu.getByRole('button')).first()).toBeVisible();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('.sbv-page .sb-dot-playing')).toHaveCount(0);
    await page.keyboard.press('Space');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.sbv-page .sb-dot-playing')).toHaveCount(1, { timeout: 5000 });
    await expect(more).toHaveAttribute('aria-expanded', 'false');
  });
});
