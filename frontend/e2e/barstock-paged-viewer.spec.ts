import { test, expect, type Page } from '@playwright/test';
import { ALL_OF_ME_CHANGES, ALL_OF_ME_CHANGES_TITLE } from './fixtures/barstockSongs';

/**
 * BarStock paged viewer, session 1: the first time the real layout engine, real
 * CSS and real page geometry run in a browser (the vitest suites stub layout).
 */

const PORTRAIT = { width: 768, height: 1024 };
const LANDSCAPE = { width: 1024, height: 768 };
const ORIENTATIONS = [
  { name: 'portrait', size: PORTRAIT },
  { name: 'landscape', size: LANDSCAPE },
] as const;

function song(title: string, chart: string) {
  return {
    title,
    default_key: 'c',
    format: 'barstock',
    chart_content: chart,
    tempo_bpm: 120,
    time_signature: '4/4',
    available_params: [],
    available_options: { toggles: [], choices: {} },
    has_lyrics: true,
    composer: 'E2E Fixture',
  };
}

const HEADER = (title: string) => `Title: ${title}\nKey: C\nTempo: 120\nTime: 4/4\n`;

const SHORT_TITLE = 'Paged Short Song';
const SHORT_CHART = `${HEADER(SHORT_TITLE)}
[A]
| C | Am7 | Dm7 | G7 |
Walking down the road on a morning bright
| Em7 | A7 | Dm7 | G7 |
Singing out a song for the coming light
| C | Am7 | Dm7 | G7 |
Every step I take brings me closer home
| Fmaj7 | G7 | C | C |
Never again will I roam
`;

// 144 rows across six sections, a lyric line under every bars line (as real
// charts have), 24 rows per section. The auto-fit ladder shrinks the type and
// then spills the remainder, so 60 or 96 rows still make only two portrait
// pages; 144 makes three or more, which the rotation test needs (its last
// portrait page must start at a measure landscape page 1 cannot hold). Chord-
// only rows would shrink to one page, so the lyric lines are what make the
// chart spill in portrait.
const LONG_TITLE = 'Paged Long Song';
const LONG_CHART = `${HEADER(LONG_TITLE)}
${['A', 'B', 'C', 'D', 'E', 'F']
  .map(
    (s, si) =>
      `[${s}]\n` +
      Array.from(
        { length: 24 },
        (_, i) => `| C | Am7 | Dm7 | G7 |\nSection ${s} line ${si * 24 + i + 1} the words go here for a full row`
      ).join('\n')
  )
  .join('\n\n')}
`;

const LYRICS_TITLE = 'Paged Lyrics Song';
const LYRICS_CHART = `${HEADER(LYRICS_TITLE)}
[Verse 1]
Woke up this morning with a cup of something strong
Thought about the road ahead and how it goes along
Nothing on my mind but a simple little song

[Chorus]
Sing it out loud for everyone to hear
Sing it out loud and hold the ones you hold dear

[Verse 2]
Evening settles in with a quiet kind of grace
Lantern light is flickering on a friendly face
`;

const SONGS = [
  song(SHORT_TITLE, SHORT_CHART),
  song(LONG_TITLE, LONG_CHART),
  song(LYRICS_TITLE, LYRICS_CHART),
];

/**
 * `<Analytics />` (main.tsx) loads its script from Vercel's host, the debug
 * build on the e2e dev server: `https://va.vercel-scripts.com/v1/script.debug.js`.
 * It is answered here with an empty script, for every test in this file (both
 * openers call this), so nothing in the file waits on, or fails with, a host
 * that is not ours.
 */
async function stubVercelAnalytics(page: Page) {
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
  );
}

async function openSong(page: Page, title: string, size: { width: number; height: number }, screenWidth = 768) {
  await stubVercelAnalytics(page);
  // The viewer scales from the device's short side. Playwright's `screen` option
  // is reset to the viewport by every setViewportSize, so pin the iPad's here.
  await page.addInitScript((w) => {
    Object.defineProperty(Screen.prototype, 'width', { get: () => w, configurable: true });
    Object.defineProperty(Screen.prototype, 'height', { get: () => 1024, configurable: true });
  }, screenWidth);
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: SONGS, total: SONGS.length } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: SONGS, total: SONGS.length, limit: 50, offset: 0 } })
  );
  await page.setViewportSize(size);
  await page.goto('/browse');
  const card = page.getByRole('heading', { name: title });
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.locator('.sbv-page').first()).toBeVisible();
  await expect(page.getByTestId('barstock-page-indicator')).toBeVisible();
}

const indicator = (page: Page) => page.getByTestId('barstock-page-indicator');

async function pageCount(page: Page): Promise<number> {
  const text = (await indicator(page).textContent()) ?? '';
  if (/\(1 page\)/.test(text)) return 1;
  const m = text.match(/\(page \d+ of (\d+)\)/);
  if (!m) throw new Error(`Unrecognised page indicator: "${text}"`);
  return Number(m[1]);
}

/** Chart Options' own surface. The viewer's Close is also named "Close" and
 *  is always in the toolbar, so Chart Options' Close is found inside it. */
const chartOptionsFrame = (page: Page) => page.locator('[data-chart-options-frame]');
const chartOptionsClose = (page: Page) =>
  chartOptionsFrame(page).getByRole('button', { name: 'Close', exact: true });

/** Toolbar may be auto-hidden and ignore real clicks; dispatch the click. */
async function openChartOptions(page: Page) {
  await page.getByRole('button', { name: 'Chart Options', exact: true }).dispatchEvent('click');
  await expect(chartOptionsClose(page)).toBeVisible();
}

const sbvScale = (page: Page) =>
  page.locator('.sbv-page').evaluate((el) => (el as HTMLElement).style.getPropertyValue('--sbv-scale'));

const firstLyricHeight = (page: Page) =>
  page.locator('.sbv-page .sb-lyric').first().evaluate((el) => el.getBoundingClientRect().height);

/** Every [data-block] in the visible .sb-columns lies within .sb-stage, within 1px. */
async function overflowingBlocks(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const stage = document.querySelector('.sbv-page .sb-stage');
    const columns = document.querySelector('.sbv-page .sb-columns');
    if (!stage || !columns) return ['missing .sb-stage or .sb-columns'];
    const s = stage.getBoundingClientRect();
    const bad: string[] = [];
    const blocks = columns.querySelectorAll('[data-block]');
    // An empty page would pass vacuously.
    if (blocks.length === 0) return ['no [data-block] inside the visible .sb-columns'];
    blocks.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      if (r.left < s.left - 1 || r.right > s.right + 1 || r.top < s.top - 1 || r.bottom > s.bottom + 1) {
        bad.push(
          `block ${i} [${r.left.toFixed(1)},${r.top.toFixed(1)},${r.right.toFixed(1)},${r.bottom.toFixed(1)}] ` +
            `outside stage [${s.left.toFixed(1)},${s.top.toFixed(1)},${s.right.toFixed(1)},${s.bottom.toFixed(1)}]`
        );
      }
    });
    return bad;
  });
}

test.describe('BarStock paged viewer', () => {
  // The device-side scale applies to a coarse primary pointer (a tablet).
  test.use({ hasTouch: true });

  for (const o of ORIENTATIONS) {
    test(`short chart is one page, ${o.name}`, async ({ page }) => {
      await openSong(page, SHORT_TITLE, o.size);
      await expect(indicator(page)).toHaveText('(1 page)');
      await expect(page.locator('.overflow-y-auto .bs-chart-line')).toHaveCount(0);
      await expect(page.locator('[data-testid="barstock-paged-body"] .overflow-y-auto')).toHaveCount(0);
    });

    test(`lyrics-only chart renders without bars, ${o.name}`, async ({ page }) => {
      const errors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
      });
      page.on('pageerror', (err) => errors.push(err.message));
      // This test fails on any console error, so the page-view beacon, a
      // script on another site, is answered here with an empty one: an outage
      // there (2026-10-18, ~20 min of responses without a CORS header) must
      // not read as a MusicForge error. Every other spec loads the real one.
      await page.route('https://prompt-labs.org/**', (route) =>
        route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
      );
      await openSong(page, LYRICS_TITLE, o.size);
      // Lyric lines with no bars line above them render as plain text rows
      // (.sb-note), not as .sb-line cells.
      await expect(page.locator('.sbv-page .sb-note').first()).toBeVisible();
      await expect(page.locator('.sb-bar')).toHaveCount(0);
      expect(errors).toEqual([]);
    });

    for (const [label, title] of [
      ['short', SHORT_TITLE],
      ['long', LONG_TITLE],
      ['lyrics-only', LYRICS_TITLE],
    ] as const) {
      test(`nothing overflows the page: ${label}, ${o.name}`, async ({ page }) => {
        await openSong(page, title, o.size);
        const n = await pageCount(page);
        for (let p = 1; p <= n; p++) {
          await expect(indicator(page)).toHaveText(n === 1 ? '(1 page)' : `(page ${p} of ${n})`);
          expect(await overflowingBlocks(page), `page ${p} of ${n}`).toEqual([]);
          if (p < n) await page.keyboard.press('ArrowRight');
        }
      });
    }
  }

  test('long chart pages with the arrow keys, portrait', async ({ page }) => {
    await openSong(page, LONG_TITLE, PORTRAIT);
    expect(await pageCount(page)).toBeGreaterThanOrEqual(2);
    await expect(indicator(page)).toHaveText(/^\(page 1 of \d+\)$/);
    await page.keyboard.press('ArrowRight');
    await expect(indicator(page)).toHaveText(/^\(page 2 of \d+\)$/);
    await page.keyboard.press('ArrowLeft');
    await expect(indicator(page)).toHaveText(/^\(page 1 of \d+\)$/);
  });

  test('landscape has three columns, portrait has two', async ({ page }) => {
    await openSong(page, SHORT_TITLE, PORTRAIT);
    await expect(page.locator('.sbv-page .sb-columns')).toHaveCSS('column-count', '2');
    await page.setViewportSize(LANDSCAPE);
    await expect(page.locator('.sbv-page .sb-columns')).toHaveCSS('column-count', '3');
  });

  test('type is the same size across rotation', async ({ page }) => {
    // iPad Safari: the browser bars take height, never width, so the viewport's
    // short side differs between orientations (#655). Mirror-image sizes hid it.
    await openSong(page, SHORT_TITLE, { width: 768, height: 950 });
    const portrait = await firstLyricHeight(page);
    const portraitScale = await sbvScale(page);
    await page.setViewportSize({ width: 1024, height: 700 });
    await expect(page.locator('.sbv-page .sb-columns')).toHaveCSS('column-count', '3');
    const landscape = await firstLyricHeight(page);
    const landscapeScale = await sbvScale(page);
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    expect(landscapeScale).toBe(portraitScale);
    expect(portrait).toBeGreaterThan(0);
    expect(Math.abs(portrait - landscape)).toBeLessThanOrEqual(0.5);
  });

  test('type size is the same in both orientations at every chart length (#665)', async ({ browser, baseURL }) => {
    // Twelve fresh contexts (six lengths, real device and control); CI needs
    // well over the 30s default.
    test.setTimeout(240_000);
    // Same browser chrome in both orientations (74px), as iPad Safari has.
    const portrait = { width: 768, height: 950 };
    const landscape = { width: 1024, height: 694 };
    // A fresh context per pass: a second page in one context opens onto a first-run overlay.
    // screenWidth 768 is the real device (the other orientation is predicted);
    // 770 is the control: a 2px mismatch makes the prediction return null, so
    // only the current orientation is fitted.
    const scalesAt = async (title: string, screenWidth: number) => {
      const context = await browser.newContext({ baseURL, hasTouch: true });
      try {
        const page = await context.newPage();
        const scaleOfPage = () =>
          page.locator('.sbv-page .sb-columns').evaluate((el) => (el as HTMLElement).style.getPropertyValue('--sb-scale'));
        await openSong(page, title, portrait, screenWidth);
        expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
        const p = await scaleOfPage();
        await page.setViewportSize(landscape);
        await expect(page.locator('.sbv-page .sb-columns')).toHaveCSS('column-count', '3');
        // Let the landscape layout settle before reading the scale.
        await page.waitForTimeout(300);
        const l = await scaleOfPage();
        return { p, l };
      } finally {
        await context.close();
      }
    };
    const lengths = [16, 20, 24, 28, 32, 36];
    const controlDiffers: number[] = [];
    const evidence: string[] = [];
    for (const rows of lengths) {
      const title = `Paged Boundary ${rows}`;
      const chart = `${HEADER(title)}\n[A]\n${Array.from(
        { length: rows },
        (_, i) => `| C | Am7 | Dm7 | G7 |\nBoundary line ${i + 1} the words go here for a full row`
      ).join('\n')}\n`;
      SONGS.push(song(title, chart));
      const control = await scalesAt(title, 770);
      const real = await scalesAt(title, 768);
      evidence.push(`${rows} rows: control portrait ${control.p} landscape ${control.l}; real portrait ${real.p} landscape ${real.l}`);
      if (control.p !== control.l) controlDiffers.push(rows);
      expect(real.l, `${rows} rows: real landscape scale equals portrait ${real.p}`).toBe(real.p);
    }
    // The control shows the sweep crossed a boundary on this machine's fonts
    // (it did at 28 rows on a Mac; CI's Linux fonts crossed none of the six).
    // It is evidence, not a gate: the mechanism itself is pinned by the
    // songbookLayout and BarstockPagedBody unit tests, and the invariant here
    // is the `real` equality asserted inside the loop.
    console.log(`${evidence.join('\n')}\ncontrol differed at: ${controlDiffers.length ? controlDiffers.join(', ') : 'no length'}`);
  });

  test('rotation keeps the measure the reader is on', async ({ page }) => {
    await openSong(page, LONG_TITLE, PORTRAIT);
    // Start from the LAST portrait page. With three or more pages, the last
    // one starts at a measure landscape page 1 cannot hold, so a reset to
    // page 1 fails this test.
    const n = await pageCount(page);
    expect(n).toBeGreaterThanOrEqual(3);
    for (let p = 1; p < n; p++) await page.keyboard.press('ArrowRight');
    await expect(indicator(page)).toHaveText(`(page ${n} of ${n})`);
    const startsOnPage = () =>
      page.locator('.sbv-page .sb-line[data-measure-start]').evaluateAll((els) =>
        els.map((e) => Number(e.getAttribute('data-measure-start')))
      );
    const before = await startsOnPage();
    expect(before.length).toBeGreaterThan(0);
    const m = before[0];
    expect(m).toBeGreaterThan(0);

    await page.setViewportSize(LANDSCAPE);
    await expect(page.locator('.sbv-page .sb-columns')).toHaveCSS('column-count', '3');
    // The reader must land on the page that holds measure m, not page 1.
    await expect
      .poll(
        async () => {
          const starts = await startsOnPage();
          return starts.length > 0 && Math.min(...starts) <= m && Math.max(...starts) >= m - 4;
        },
        { message: `a landscape page holding measure ${m}` }
      )
      .toBe(true);
    await expect(indicator(page)).not.toHaveText(/^\(page 1 of/);
  });

  test('a key change through Chart Options re-renders in place', async ({ page }) => {
    const generate: string[] = [];
    page.on('request', (req) => {
      if (/\/api\/v2\/generate/.test(req.url())) generate.push(req.url());
    });
    await openSong(page, SHORT_TITLE, PORTRAIT);
    await expect(page.locator('.sbv-page .sb-chord').first()).toHaveText('C');
    await openChartOptions(page);
    await expect(page.getByText('Published key: C')).toBeVisible();
    await page.getByRole('button', { name: 'D', exact: true }).click();
    await expect(page.locator('.sbv-page .sb-chord').first()).toHaveText('D');
    await expect(chartOptionsFrame(page)).toHaveCount(0);
    expect(generate).toEqual([]);
  });

  // #197: BarStock chords in the player's written pitch. The e2e profile is
  // Piano (seam.ts), so the cases above hold with the setting on by default;
  // a Bb profile is seeded through `e2e-profile-overrides`. Trumpet is Bb,
  // interval +2: concert C is written D, concert D is written E. The chip's
  // accessible name is always "Chart Options" (naming ruling 2026-09-29), so
  // the key is read from its visible label.
  test('a Trumpet profile reads written pitch: chords D, chip D, Chart Options names both keys, a concert tap on D gives E', async ({ page }) => {
    await page.addInitScript(
      (p) => localStorage.setItem('e2e-profile-overrides', JSON.stringify(p)),
      { instrument: 'trumpet' },
    );
    const generate: string[] = [];
    page.on('request', (req) => {
      if (/\/api\/v2\/generate/.test(req.url())) generate.push(req.url());
    });
    await openSong(page, SHORT_TITLE, PORTRAIT);
    await expect(page.locator('.sbv-page .sb-chord').first()).toHaveText('D');
    await expect(page.locator('.sbv-page .sb-head .sb-meta').first()).toContainText('Key of D (Concert C)');
    const chip = page.getByRole('button', { name: 'Chart Options', exact: true });
    await expect(chip).toHaveText('D');
    await openChartOptions(page);
    await expect(page.getByText('Concert Key', { exact: true })).toBeVisible();
    await expect(page.getByText('Published key: C')).toBeVisible();
    await expect(page.getByText('Written key: D (Concert C)')).toBeVisible();
    await page.getByRole('button', { name: 'D', exact: true }).click();
    await expect(page.locator('.sbv-page .sb-chord').first()).toHaveText('E');
    await expect(chip).toHaveText('E');
    await expect(page.locator('.sbv-page .sb-head .sb-meta').first()).toContainText('Key of E (Concert D)');
    expect(generate).toEqual([]);
  });

  test('a Trumpet profile with the setting off reads concert pitch', async ({ page }) => {
    await page.addInitScript(
      (p) => localStorage.setItem('e2e-profile-overrides', JSON.stringify(p)),
      { instrument: 'trumpet', barstockWrittenPitch: false },
    );
    await openSong(page, SHORT_TITLE, PORTRAIT);
    await expect(page.locator('.sbv-page .sb-chord').first()).toHaveText('C');
    await expect(page.getByRole('button', { name: 'Chart Options', exact: true })).toHaveText('C');
    await expect(page.locator('.sbv-page .sb-head .sb-meta').first()).toContainText('Key of C');
    await expect(page.locator('.sbv-page .sb-head .sb-meta').first()).not.toContainText('Concert');
    await openChartOptions(page);
    await expect(page.getByText('Key', { exact: true })).toBeVisible();
    await expect(page.getByText(/Written key/)).toHaveCount(0);
  });

  test('Barlines in Your view: None clears the bars, Chords only shortens them, Full restores them', async ({ page }) => {
    await openSong(page, SHORT_TITLE, PORTRAIT);
    await openChartOptions(page);
    const group = page.getByRole('radiogroup', { name: 'Barlines' });
    await group.getByRole('radio', { name: 'None' }).click();
    await expect(page.locator('.sbv-page .sb-bar')).toHaveCount(0);

    await group.getByRole('radio', { name: 'Full' }).click();
    await expect(page.locator('.sbv-page .sb-bar').first()).toBeAttached();
    const fullHeight = await page.locator('.sbv-page .sb-line .sb-bar').first().evaluate((el) => el.getBoundingClientRect().height);
    const lyricTop = await page.locator('.sbv-page .sb-line .sb-lyric').first().evaluate((el) => el.getBoundingClientRect().top);

    await group.getByRole('radio', { name: 'Chords only' }).click();
    await expect(page.locator('.sb-sheet.sbv-page')).toHaveClass(/sb-bars-chords/);
    const bar = page.locator('.sbv-page .sb-line .sb-bar').first();
    const chordsHeight = await bar.evaluate((el) => el.getBoundingClientRect().height);
    const chordsBottom = await bar.evaluate((el) => el.getBoundingClientRect().bottom);
    expect(chordsHeight).toBeLessThan(fullHeight * 0.65);
    // The short bar ends above the lyric: it lives in the chord row. The full
    // bar runs ~2em below this point, so a 2px tolerance still tells the two
    // apart; CI's fonts put the bar's bottom 1.2px under the lyric's box top.
    expect(chordsBottom).toBeLessThanOrEqual(lyricTop + 2);
    await expect(chartOptionsClose(page)).toBeVisible();
  });

  test('Larger text keeps the page count and grows the type', async ({ page }) => {
    await openSong(page, LONG_TITLE, PORTRAIT);
    const before = await pageCount(page);
    const heightBefore = await firstLyricHeight(page);
    await openChartOptions(page);
    const larger = page.getByRole('button', { name: 'Larger text', exact: true });
    await larger.click();
    await larger.click();
    await expect(chartOptionsClose(page)).toBeVisible();
    await expect.poll(() => firstLyricHeight(page)).toBeGreaterThan(heightBefore);
    expect(await pageCount(page)).toBeGreaterThanOrEqual(before);
  });

  // The band is gone: the toolbar is a floating pill, white at 72% with no
  // blur, and the wrapper around it paints nothing of its own.
  test('the toolbar is translucent over the page', async ({ page }) => {
    await openSong(page, SHORT_TITLE, PORTRAIT);
    const toolbar = page.getByTestId('barstock-toolbar');
    const pill = page.getByTestId('barstock-toolbar-pill');
    await expect(toolbar).toBeAttached();
    await expect(pill).toBeAttached();
    const look = (el: Element) => {
      const s = getComputedStyle(el);
      const m = s.backgroundColor.match(/rgba?\(([^)]+)\)/);
      const parts = m ? m[1].split(/[ ,/]+/).filter(Boolean).map(Number) : [];
      return {
        rgb: parts.slice(0, 3),
        alpha: parts.length >= 4 ? parts[3] : parts.length === 3 ? 1 : NaN,
        backdrop: s.backdropFilter || (s as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter || 'none',
      };
    };
    const wrap = await toolbar.evaluate(look);
    expect(wrap.alpha).toBe(0);
    expect(wrap.backdrop).toBe('none');
    const p = await pill.evaluate(look);
    expect(p.rgb).toEqual([255, 255, 255]);
    expect(p.alpha).toBeCloseTo(0.72, 2);
    expect(p.backdrop).toBe('none');
  });
});

/** #740: a desktop window (fine pointer, no touch), the size of the prod repro. */
test.describe('desktop window 1192×774 (#740)', () => {
  const DESKTOP = { width: 1192, height: 774 };
  type Box = { x: number; y: number; width: number; height: number };
  const intersects = (a: Box, b: Box) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  async function openDesktop(page: Page, title: string, size = DESKTOP) {
    const songs = [...SONGS, ALL_OF_ME_CHANGES];
    await stubVercelAnalytics(page);
    await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs, total: songs.length } }));
    await page.route('**/api/v2/songs?**', (route) =>
      route.fulfill({ json: { songs, total: songs.length, limit: 50, offset: 0 } })
    );
    await page.setViewportSize(size);
    await page.goto('/browse');
    await page.getByRole('heading', { name: title }).click();
    await expect(page.locator('.sbv-page').first()).toBeVisible();
    await expect(indicator(page)).toBeVisible();
  }

  const footer = (page: Page) => page.locator('.sbv-page .sb-foot');

  test('the footer and the "(1 page)" indicator never share pixels', async ({ page }) => {
    await openDesktop(page, ALL_OF_ME_CHANGES_TITLE);
    await expect(indicator(page)).toHaveText('(1 page)');
    await expect(footer(page)).toBeVisible();
    const f = (await footer(page).boundingBox())!;
    const i = (await indicator(page).boundingBox())!;
    expect(intersects(f, i), `footer ${JSON.stringify(f)} indicator ${JSON.stringify(i)}`).toBe(false);
    expect(f.y + f.height).toBeLessThanOrEqual(i.y);
  });

  test('on the last of several pages, the footer and the tall "(page n of m)" pill never share pixels, nor does a row', async ({ page }) => {
    await openDesktop(page, LONG_TITLE);
    const n = await pageCount(page);
    expect(n).toBeGreaterThanOrEqual(2);
    for (let p = 1; p < n; p++) await page.keyboard.press('ArrowRight');
    await expect(indicator(page)).toHaveText(`(page ${n} of ${n})`);
    await expect(footer(page)).toBeVisible();
    const f = (await footer(page).boundingBox())!;
    const i = (await indicator(page).boundingBox())!;
    expect(intersects(f, i), `footer ${JSON.stringify(f)} indicator ${JSON.stringify(i)}`).toBe(false);
    expect(f.y + f.height).toBeLessThanOrEqual(i.y);
    // Nor does the pill cover a row: the last row ends above it.
    const lastRowBottom = await page
      .locator('.sbv-page .sb-columns [data-block]')
      .evaluateAll((els) => Math.max(...els.map((e) => e.getBoundingClientRect().bottom)));
    expect(lastRowBottom).toBeLessThanOrEqual(i.y);
  });

  // Section C, bar 3 is `Cmaj7 Em7b5/Bb` over a short lyric; bar 4 is A7.
  // The chord sat over its lyric and added no width, so "Em7♭5/B♭" ran over
  // the barline into "A7" (#740). At the prod repro size and both phone sizes.
  for (const size of [DESKTOP, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    test(`a wide chord ends before the next bar's barline, ${size.width}×${size.height}`, async ({ page }) => {
      await openDesktop(page, ALL_OF_ME_CHANGES_TITLE, size);
      const wide = page.locator('.sbv-page .sb-chord', { hasText: 'Em7' });
      // Turn to the page that holds section C (page 2 on a landscape phone).
      const n = await pageCount(page);
      for (let p = 1; p < n && (await wide.count()) === 0; p++) {
        await page.keyboard.press('ArrowRight');
        await expect(indicator(page)).toHaveText(`(page ${p + 1} of ${n})`);
      }
      await expect(wide).toHaveText('Em7♭5/B♭');
      const g = await wide.evaluate((chord) => {
        const cell = chord.parentElement!;
        let el = cell.nextElementSibling;
        while (el && !el.classList.contains('sb-bar')) el = el.nextElementSibling;
        const bar = el!;
        const next = bar.nextElementSibling!.querySelector('.sb-chord')!;
        const r = (e: Element) => e.getBoundingClientRect();
        return {
          chordRight: r(chord).right,
          barLeft: r(bar).left,
          nextText: next.textContent,
          nextLeft: r(next).left,
          // A wrap between the bars leaves nothing to run into.
          sameLine: Math.abs(r(bar).bottom - r(cell).bottom) < 2,
        };
      });
      expect(g.nextText).toBe('A7');
      expect(g.sameLine, 'the two bars share a line at this size').toBe(true);
      expect(g.chordRight, `chord right ${g.chordRight}, barline left ${g.barLeft}`).toBeLessThanOrEqual(g.barLeft);
      expect(g.chordRight).toBeLessThan(g.nextLeft);
    });
  }
});

