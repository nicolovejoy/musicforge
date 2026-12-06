import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';

/**
 * #1087, Phase 2: the chords view of a LilyPond chart. In the PDF viewer the ⋯
 * row "Chord chart" fetches the Core's form file from the public bucket
 * (`neonscribe/forms/v1/<core sha256>.json`), projects it to BarStock text and
 * opens the BarStock viewer; Chart Options there has a "Lyrics" switch under
 * "Your view" that leaves the chords alone. A bucket with no form file (403)
 * leaves the sheet up with a toast.
 *
 * Hermetic, the same seam as share-song-link.spec.ts: `vite --mode e2e` mocks
 * auth and the profile, the catalog and the PDF are routed, and the form file
 * is the Can't Help Lovin' Dat Man fixture with its hash set to the row's.
 * The render switch is off under e2e, so the sheet comes from the mocked
 * `/api/v2/generate`.
 *
 * Screenshots (lyrics on, lyrics off) are written only when CHORDS_VIEW_SHOTS
 * names a folder, so CI writes no files.
 *
 * Phase 3 (the fit): the chords view draws square rows, each bar a grid
 * track of one width, in type as large as fits one page. At each viewport the
 * page is checked from the real layout: no grid row holds more bars than
 * --sb-bars-per-row (the page's own choice: four on a phone and on any
 * landscape page whenever four fit one page at a legible size or the chart
 * pages; two where only two fit one page; on a portrait full-size page, also
 * two where that makes the type clearly larger) and each row wraps onto
 * ceil(bars / that) grid rows,
 * no bar runs past its track or its row, the bars of the
 * first two rows are one width, and every row is inside the stage (nothing
 * under the footer or the page indicator). The fit's screenshots go to
 * CHORDS_FIT_SHOTS when it is set.
 */

const E2E = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(E2E, 'fixtures', 'mock.pdf');
const FORM_FIXTURES = path.join(E2E, '..', 'src', 'lib', '__fixtures__', 'coreForms');
const FORM_FIXTURE = path.join(FORM_FIXTURES, 'canthelp.json');
const SHOTS = process.env.CHORDS_VIEW_SHOTS;
const FIT_SHOTS = process.env.CHORDS_FIT_SHOTS;

/**
 * The first chord's computed font size in this chart's view at 1024 by 768
 * on main, before square rows (read 2026-11-29 from this branch with the
 * viewer's `squareRows` forced off): the ladder's full-size step, 1, in three
 * columns. Lyrics on, a lyric row's chord, 2 * 8.16 * 0.84 = 13.7088px;
 * lyrics off, an instrumental row's chord, 1.8 * 8.16 = 14.688px. The
 * comparison is made lyrics off, where the fit's margin is widest (scale
 * 1.353 on this Mac against 1.109 lyrics on), so wider fonts on a CI runner
 * do not bring it under main's.
 */
const MAIN_LYRICS_OFF_FIRST_CHORD_FONT_PX = 14.688;

/**
 * This chart's bars a row on the portrait pages. The tablet's are the values
 * from before the 2026-12-05 landscape change, which that change left as they
 * were. The phone's were two until a beat grid was measured by its chords
 * (2026-12-05): a bar of four beats (B7 / B♭7♯5 B♭7) measured four times its
 * widest chord, 194.6px, against the 126px a phone's four bars allow.
 */
const PORTRAIT_BARS: Record<string, { on: number; off: number }> = {
  '768x1024': { on: 4, off: 2 },
  '390x844': { on: 4, off: 4 },
};

const TITLE = "Can't Help Lovin' Dat Man";
const CORE_SHA = createHash('sha256').update('e2e chords view core').digest('hex');
const NOT_AVAILABLE = 'The chords view is not available for this chart yet.';

const ROW = {
  title: TITLE,
  default_key: 'ef',
  format: 'standard',
  composer: 'Jerome Kern',
  // The open chart finds its row, and so its id and version, by songID only.
  song_id: 'cant-help-lovin-dat-man',
  chart_id: 'neonscribe/cant-help-lovin-dat-man',
  chart_sha256: CORE_SHA,
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: true,
  tempo_bpm: 94,
  time_signature: '4/4',
};

/** The fixture's form, as the bucket would hold it for this row's Core. */
const FORM = { ...JSON.parse(readFileSync(FORM_FIXTURE, 'utf8')), coreSha256: CORE_SHA };

/** Another fixture's form (`coreForms/<name>.json`), served as this row's Core. */
function formFixture(name: string): object {
  return { ...JSON.parse(readFileSync(path.join(FORM_FIXTURES, `${name}.json`), 'utf8')), coreSha256: CORE_SHA };
}

/** The form with bar `index`'s chords and both verses' words replaced, at eight places in the bar. */
function withDenseBar(index: number, chords: { root: string; text: string; bass?: string }[], words: string[]) {
  const form = JSON.parse(JSON.stringify(FORM));
  const at = ['0', '1/8', '1/4', '3/8', '1/2', '5/8', '3/4', '7/8'];
  form.measures[index].harmony = at.map((a, i) => ({ at: a, kind: 'x', pitches: [], intervalSet: '', ...chords[i] }));
  const verse = at.map((a, i) => ({ at: a, text: words[i], syllabic: 'single' }));
  form.measures[index].lyrics = { '1': verse, '2': verse };
  return form;
}

/** A dense bar the page can still hold: eight chords over eight short words (bar 3). */
const DENSE_FORM = withDenseBar(
  2,
  [['Eb', 'maj7'], ['C', 'm7'], ['F', 'm7'], ['Bb', '7'], ['G', 'm7'], ['C', '7'], ['F', 'm7'], ['Bb', '7']].map(([root, text]) => ({ root, text })),
  ['I', 'got', 'to', 'love', 'one', 'man', 'till', 'I'],
);

/** A bar too wide for any legible size: eight X7♯11/G♭ over "wonderful" (bar 1). */
const WIDE_FORM = withDenseBar(
  0,
  ['Eb', 'F', 'G', 'Ab', 'Bb', 'C', 'D', 'Db'].map((root) => ({ root, text: '7#11', bass: 'Gb' })),
  Array.from({ length: 8 }, () => 'wonderful'),
);

async function installMocks(page: Page, form: 'present' | 'missing', body: object = FORM) {
  // Deny all non-local traffic, so nothing reaches production.
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [ROW], total: 1 } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [ROW], total: 1, limit: 50, offset: 0 } }),
  );
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } }),
  );
  await page.route('**/e2e-mock.pdf', (route) => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }));
  await page.route('**/neonscribe/forms/v1/*.json', (route) => {
    const headers = { 'access-control-allow-origin': '*' };
    if (form === 'missing' || !route.request().url().endsWith(`/forms/v1/${CORE_SHA}.json`)) {
      return route.fulfill({ status: 403, headers, body: '' });
    }
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(body) });
  });
}

async function openSheet(page: Page) {
  await page.goto('/browse');
  await page.getByRole('heading', { name: TITLE }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-viewer-toolbar]')).toBeVisible();
}

/** The toolbar auto-hides and ignores real clicks when faded; dispatch the clicks. */
async function openMoreMenu(page: Page) {
  const more = page.getByRole('button', { name: 'More options' });
  await more.dispatchEvent('click');
  await expect(more).toHaveAttribute('aria-expanded', 'true');
}

async function tapChordChart(page: Page) {
  await openMoreMenu(page);
  await page.getByRole('button', { name: 'Chord chart', exact: true }).dispatchEvent('click');
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name) });
}

// The BarStock viewer draws a flat as ♭; either spelling passes.
const EB_MAJ7 = /E[♭b]\s*maj7/;

async function fitShot(page: Page, name: string) {
  if (!FIT_SHOTS) return;
  mkdirSync(FIT_SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(FIT_SHOTS, name) });
}

interface FitReport {
  rows: number;
  /** Grid rows (visual lines) holding more bars than --sb-bars-per-row. */
  overfullLines: string[];
  /** Rows not drawn on ceil(bars / --sb-bars-per-row) visual lines. */
  wrongLineCounts: string[];
  /** Bars whose content is wider than their box, or that end past their row. */
  overflowingBars: string[];
  /** Rows not wholly inside the stage (over the footer, or clipped at a page edge). */
  rowsOutsideStage: string[];
  /** Tracks whose bars' first chords do not start the same distance into the bar. */
  misalignedTracks: string[];
  /** Beat grids whose every chord fits an equal share: chords not standing at
   *  that share (chord i of n at i/n). A bar too narrow for equal shares gives
   *  its wider chords their own width and is not checked here. */
  offBeatChords: string[];
  /** Beat grids: a chord that starts before the chord ahead of it ends. */
  overlappingChords: string[];
  /** How many chords-only bars (beat grids) the page holds. */
  beatGrids: number;
  /** The font family the square measuring passes resolve, and the sheet's. */
  passFont: string;
  sheetFont: string;
  firstTwoRowsBarWidths: number[];
  barsPerRow: number;
  firstChordFontPx: number;
  /** The running lines of words under the rows, and any that leave their row. */
  wordLines: number;
  wordsOutsideRow: string[];
  /** Bars that hold a lyric: none, since a row's words read beneath it. */
  lyricsInBars: number;
}

/** The square page's geometry, read from the real layout of the visible page. */
async function readFit(page: Page): Promise<FitReport> {
  return page.evaluate(() => {
    const sheet = document.querySelector<HTMLElement>('.sbv-page')!;
    const stage = sheet.querySelector<HTMLElement>('.sb-stage')!.getBoundingClientRect();
    const rows = Array.from(sheet.querySelectorAll<HTMLElement>('.sb-line, .sb-interlude-row'));
    const barsPerRow = Number(getComputedStyle(sheet.querySelector('.sb-columns')!).getPropertyValue('--sb-bars-per-row'));
    const report = {
      rows: rows.length,
      overfullLines: [] as string[],
      wrongLineCounts: [] as string[],
      overflowingBars: [] as string[],
      rowsOutsideStage: [] as string[],
      misalignedTracks: [] as string[],
      offBeatChords: [] as string[],
      overlappingChords: [] as string[],
      beatGrids: sheet.querySelectorAll('.sb-square-beats').length,
      passFont: getComputedStyle(document.querySelector('.sb-square-pass .sb-line, .sb-square-pass .sb-interlude-row')!).fontFamily,
      sheetFont: getComputedStyle(rows[0]).fontFamily,
      firstTwoRowsBarWidths: [] as number[],
      barsPerRow,
      firstChordFontPx: parseFloat(getComputedStyle(sheet.querySelector('.sb-chord')!).fontSize),
      wordLines: sheet.querySelectorAll('.sb-square-words').length,
      wordsOutsideRow: [] as string[],
      lyricsInBars: sheet.querySelectorAll('[data-measure] .sb-lyric').length,
    };
    const offsets = new Map<number, number[]>();
    rows.forEach((row, r) => {
      const id = `row ${r} (measure ${row.dataset.measureStart})`;
      const box = row.getBoundingClientRect();
      if (box.top < stage.top - 1 || box.bottom > stage.bottom + 1 || box.left < stage.left - 1 || box.right > stage.right + 1) {
        report.rowsOutsideStage.push(id);
      }
      for (const words of Array.from(row.querySelectorAll<HTMLElement>(':scope > .sb-square-words'))) {
        const text = words.firstElementChild!.getBoundingClientRect();
        if (text.left < box.left - 1 || text.right > box.right + 1 || text.bottom > box.bottom + 1) report.wordsOutsideRow.push(`${id}: "${words.textContent}"`);
      }
      const bars = Array.from(row.querySelectorAll<HTMLElement>(':scope > [data-measure]'));
      const byLine = new Map<number, number>();
      bars.forEach((bar, b) => {
        const bb = bar.getBoundingClientRect();
        const top = Math.round(bb.top);
        byLine.set(top, (byLine.get(top) ?? 0) + 1);
        if (bar.scrollWidth > bar.clientWidth + 1) report.overflowingBars.push(`${id} bar ${b}: scroll ${bar.scrollWidth} > client ${bar.clientWidth}`);
        if (bb.right > box.right + 1) report.overflowingBars.push(`${id} bar ${b}: ends past its row`);
        for (const child of Array.from(bar.querySelectorAll<HTMLElement>('.sb-cell, .sb-bar, .sb-chord, .sb-lyric'))) {
          const cb = child.getBoundingClientRect();
          if (cb.width > 0 && (cb.right > bb.right + 1 || cb.left < bb.left - 1)) {
            report.overflowingBars.push(`${id} bar ${b}: ${child.className} "${child.textContent}" outside its bar`);
          }
        }
        const beats = bar.querySelector<HTMLElement>(':scope > .sb-square-beats');
        if (beats) {
          const gb = beats.getBoundingClientRect();
          const cells = Array.from(beats.querySelectorAll<HTMLElement>(':scope > .sb-cell'));
          const chords = cells.map((c) => c.querySelector<HTMLElement>('.sb-chord')!);
          // What each chord needs: its own width and the gap after it.
          const needs = chords.map((ch) => ch.getBoundingClientRect().width + (parseFloat(getComputedStyle(ch).marginRight) || 0));
          const share = gb.width / cells.length;
          if (needs.every((w) => w <= share + 0.5)) {
            cells.forEach((c, i) => {
              const want = gb.left + share * i;
              if (Math.abs(c.getBoundingClientRect().left - want) > 1) report.offBeatChords.push(`${id} bar ${b} chord ${i} of ${cells.length}`);
            });
          }
          chords.forEach((ch, i) => {
            if (i > 0 && ch.getBoundingClientRect().left < chords[i - 1].getBoundingClientRect().right - 0.5) {
              report.overlappingChords.push(`${id} bar ${b} chord ${i} of ${cells.length}`);
            }
          });
        }
        if (r < 2) report.firstTwoRowsBarWidths.push(bb.width);
        // A bar whose first cell holds a chord: where that chord starts in the bar.
        const cell = bar.querySelector<HTMLElement>('.sb-cell');
        const chord = cell?.querySelector<HTMLElement>('.sb-chord');
        if (chord) {
          const track = b % barsPerRow;
          const list = offsets.get(track) ?? [];
          list.push(chord.getBoundingClientRect().left - bb.left);
          offsets.set(track, list);
        }
      });
      for (const [top, n] of byLine) if (n > barsPerRow) report.overfullLines.push(`${id} at ${top}: ${n} bars`);
      if (bars.length > 0 && byLine.size !== Math.ceil(bars.length / barsPerRow)) {
        report.wrongLineCounts.push(`${id}: ${bars.length} bars on ${byLine.size} lines at ${barsPerRow} a row`);
      }
    });
    for (const [track, list] of offsets) {
      if (Math.max(...list) - Math.min(...list) > 1) report.misalignedTracks.push(`track ${track}: ${list.map(Math.round).join(',')}`);
    }
    return report;
  });
}

function expectSquare(fit: FitReport) {
  expect(fit.rows).toBeGreaterThan(0);
  expect(fit.barsPerRow).toBeGreaterThanOrEqual(1);
  expect(fit.overfullLines).toEqual([]);
  expect(fit.wrongLineCounts).toEqual([]);
  expect(fit.overflowingBars).toEqual([]);
  expect(fit.rowsOutsideStage).toEqual([]);
  expect(fit.misalignedTracks).toEqual([]);
  expect(fit.offBeatChords).toEqual([]);
  expect(fit.overlappingChords).toEqual([]);
  expect(fit.wordsOutsideRow).toEqual([]);
  // The hidden passes measure in the font the sheet draws with.
  expect(fit.passFont).toBe(fit.sheetFont);
  const widths = fit.firstTwoRowsBarWidths;
  expect(widths.length).toBeGreaterThan(1);
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
}

/** Waits until the page and its layout stop changing (a re-fit after a panel closes). */
async function settle(page: Page) {
  const snapshot = () => page.evaluate(() => {
    const sheet = document.querySelector<HTMLElement>('.sbv-page');
    if (!sheet) return '';
    const cols = sheet.querySelector<HTMLElement>('.sb-columns');
    return JSON.stringify([sheet.getBoundingClientRect().toJSON(), cols?.getAttribute('style'), sheet.textContent?.length]);
  });
  // The same for four reads in a row, 200ms apart.
  let last = await snapshot();
  let steady = 0;
  await expect.poll(async () => {
    const now = await snapshot();
    steady = now !== '' && now === last ? steady + 1 : 0;
    last = now;
    return steady >= 3;
  }, { intervals: [200] }).toBe(true);
}

/** Chart Options, Lyrics, Close: the docked panel at 1024 wide, the modal below. */
async function switchLyrics(page: Page) {
  await page.getByRole('button', { name: 'Chart Options', exact: true }).dispatchEvent('click');
  const frame = page.locator('[data-chart-options-frame]');
  await expect(frame.getByRole('heading', { name: 'Your view' })).toBeVisible();
  const lyrics = frame.getByRole('button', { name: 'Lyrics', exact: true });
  const was = await lyrics.getAttribute('aria-pressed');
  await lyrics.click();
  await expect(lyrics).toHaveAttribute('aria-pressed', was === 'true' ? 'false' : 'true');
  await frame.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(frame).toHaveCount(0);
}

test.describe('the chords view of a LilyPond chart (#1087)', () => {
  test.use({ viewport: { width: 1024, height: 768 } });

  test('Chord chart opens the form file as a chart, Lyrics off leaves the chords, Sheet music goes back', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await installMocks(page, 'present');
    await openSheet(page);

    await tapChordChart(page);
    const pages = page.locator('.sbv-page');
    await expect(pages.first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect(pages.first()).toContainText(EB_MAJ7);
    await expect(pages.first()).toContainText('Fish');
    await expect(pages.first()).toContainText('A1');
    await expect(pages.first()).toContainText('A2');
    // Square rows (#1087, Phase 3), in type larger than the ladder's full size.
    await expect(pages.first()).toHaveClass(/\bsb-square\b/);
    expectSquare(await readFit(page));
    await shot(page, 'lyrics-on.png');

    await page.getByRole('button', { name: 'Chart Options', exact: true }).dispatchEvent('click');
    // At 1024 wide Chart Options docks as a side panel, not the modal.
    const panel = page.getByRole('complementary', { name: 'Chart Options panel' });
    await expect(panel.getByRole('heading', { name: 'Your view' })).toBeVisible();
    const lyrics = panel.getByRole('button', { name: 'Lyrics', exact: true });
    await expect(lyrics).toHaveAttribute('aria-pressed', 'true');
    await lyrics.click();
    await expect(lyrics).toHaveAttribute('aria-pressed', 'false');
    await panel.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(panel).toHaveCount(0);

    await expect(pages.first()).toBeVisible();
    await expect(page.getByText('Fish', { exact: false })).toHaveCount(0);
    await expect(pages.first()).toContainText(EB_MAJ7);
    await expect(pages.first()).toContainText('A1');
    // The page re-fits once the docked panel is gone: for a moment it is a
    // narrow portrait page, then it takes the width again. Shoot the settled page,
    // with the pointer off the Close button's spot (its tooltip).
    await expect.poll(async () => (await pages.first().boundingBox())?.width ?? 0).toBeGreaterThan(900);
    await settle(page);
    // Chords only, in type larger than main drew them.
    const off = await readFit(page);
    expectSquare(off);
    expect(off.firstChordFontPx).toBeGreaterThan(MAIN_LYRICS_OFF_FIRST_CHORD_FONT_PX);
    await page.mouse.move(512, 600);
    await shot(page, 'lyrics-off.png');

    await openMoreMenu(page);
    await page.getByRole('button', { name: 'Sheet music', exact: true }).dispatchEvent('click');
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 20_000 });
    await expect(pages).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  for (const vp of [
    { width: 1024, height: 768, name: '1024x768' },
    { width: 768, height: 1024, name: '768x1024' },
    { width: 390, height: 844, name: '390x844' },
    { width: 844, height: 390, name: '844x390' },
  ]) {
    /** Four bars a row on a landscape page; a portrait page as PORTRAIT_BARS says. */
    const expectBars = (fit: FitReport, lyrics: 'on' | 'off') => {
      const before = PORTRAIT_BARS[vp.name];
      if (!before) {
        expect(fit.barsPerRow).toBe(4);
        return;
      }
      expect(fit.barsPerRow).toBe(before[lyrics]);
    };
    test(`at ${vp.name} the chords view draws square rows that fit, lyrics on and off`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (err) => errors.push(err.message));
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await installMocks(page, 'present');
      await openSheet(page);
      await tapChordChart(page);
      const sheet = page.locator('.sbv-page').first();
      await expect(sheet).toBeVisible({ timeout: 20_000 });
      await expect(sheet).toHaveClass(/\bsb-square\b/);
      await expect(sheet).toContainText('Fish');
      // A settled page: its size stops changing.
      await settle(page);
      const withWords = await readFit(page);
      expectSquare(withWords);
      expectBars(withWords, 'on');
      // With words, the bars are the same beat grids and each row's words read beneath it.
      expect(withWords.beatGrids).toBeGreaterThan(0);
      expect(withWords.wordLines).toBeGreaterThan(0);
      expect(withWords.lyricsInBars).toBe(0);
      await page.mouse.move(1, vp.height - 1);
      await fitShot(page, `lyrics-on-${vp.name}.png`);

      await switchLyrics(page);
      await expect(page.getByText('Fish', { exact: false })).toHaveCount(0);
      await expect(sheet).toContainText(EB_MAJ7);
      // A docked panel narrows the page while it is open; wait for the full width back.
      await expect.poll(async () => (await sheet.boundingBox())?.width ?? 0).toBeGreaterThan(vp.width * 0.9);
      await settle(page);
      const chordsOnly = await readFit(page);
      expectSquare(chordsOnly);
      expectBars(chordsOnly, 'off');
      // Chords alone, every bar is a beat grid (expectSquare checks each chord's place).
      expect(chordsOnly.beatGrids).toBeGreaterThan(0);
      await page.mouse.move(1, vp.height - 1);
      await fitShot(page, `lyrics-off-${vp.name}.png`);
      expect(errors).toEqual([]);
    });
  }

  // 2026-12-05: a landscape page keeps four bars a row whenever four are
  // legible. I Got Rhythm at 1024x768 with lyrics off drew three columns of
  // two bars a row before this ruling; it now draws four. The catalog row, its
  // title, key and tempo are Can't Help Lovin' Dat Man's; only the form served
  // is I Got Rhythm's.
  test('on a landscape page I Got Rhythm keeps four bars a row, lyrics on and off', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.setViewportSize({ width: 1024, height: 768 });
    await installMocks(page, 'present', formFixture('rhythm'));
    await openSheet(page);
    await tapChordChart(page);
    const sheet = page.locator('.sbv-page').first();
    await expect(sheet).toBeVisible({ timeout: 20_000 });
    await expect(sheet).toHaveClass(/\bsb-square\b/);
    await settle(page);
    const withWords = await readFit(page);
    expectSquare(withWords);
    expect(withWords.wordLines).toBeGreaterThan(0);
    expect(withWords.barsPerRow).toBe(4);

    // Lyrics off with Chart Options docked beside the chart: the narrowed page
    // still keeps every bar inside its track (its bars a row are its own).
    await page.getByRole('button', { name: 'Chart Options', exact: true }).dispatchEvent('click');
    const panel = page.getByRole('complementary', { name: 'Chart Options panel' });
    await expect(panel.getByRole('heading', { name: 'Your view' })).toBeVisible();
    const lyrics = panel.getByRole('button', { name: 'Lyrics', exact: true });
    await expect(lyrics).toHaveAttribute('aria-pressed', 'true');
    await lyrics.click();
    await expect(lyrics).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => (await sheet.boundingBox())?.width ?? Infinity).toBeLessThan(1024 * 0.9);
    await settle(page);
    const docked = await readFit(page);
    expectSquare(docked);
    expect(docked.wordLines).toBe(0);
    await panel.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(panel).toHaveCount(0);
    await expect.poll(async () => (await sheet.boundingBox())?.width ?? 0).toBeGreaterThan(1024 * 0.9);
    await settle(page);
    const chordsOnly = await readFit(page);
    expectSquare(chordsOnly);
    expect(chordsOnly.wordLines).toBe(0);
    expect(chordsOnly.barsPerRow).toBe(4);
    expect(errors).toEqual([]);
  });

  // 2026-12-05: a beat grid is measured by its own chords, not its beats times
  // its widest chord. The Man I Love ([Cm Cm/B♭ Am7♭5 /], 197.3px) and How
  // Long Has This Been Going On ([Cmaj7 / C♯m7♭5 F♯7], 221.6px) drew two bars
  // a row on a phone before; they now draw four, lyrics on and off. Only the
  // form served changes; the catalog row is Can't Help Lovin' Dat Man's.
  for (const name of ['manilove', 'howlong']) {
    test(`at 390x844 ${name} draws four bars a row, lyrics on and off`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (err) => errors.push(err.message));
      await page.setViewportSize({ width: 390, height: 844 });
      await installMocks(page, 'present', formFixture(name));
      await openSheet(page);
      await tapChordChart(page);
      const sheet = page.locator('.sbv-page').first();
      await expect(sheet).toBeVisible({ timeout: 20_000 });
      await expect(sheet).toHaveClass(/\bsb-square\b/);
      await settle(page);
      const withWords = await readFit(page);
      expectSquare(withWords);
      expect(withWords.wordLines).toBeGreaterThan(0);
      expect(withWords.barsPerRow).toBe(4);
      await page.mouse.move(1, 843);
      await fitShot(page, `${name}-lyrics-on-390x844.png`);

      await switchLyrics(page);
      await expect.poll(async () => (await sheet.boundingBox())?.width ?? 0).toBeGreaterThan(390 * 0.9);
      await settle(page);
      const chordsOnly = await readFit(page);
      expectSquare(chordsOnly);
      expect(chordsOnly.wordLines).toBe(0);
      expect(chordsOnly.barsPerRow).toBe(4);
      await page.mouse.move(1, 843);
      await fitShot(page, `${name}-lyrics-off-390x844.png`);
      expect(errors).toEqual([]);
    });
  }

  // #1087, final review: a dense bar the page holds, and a bar too wide for
  // any legible size (the fallback: fewer columns, then fewer bars a row,
  // then a scale under the floor). Neither may outgrow its track, reach past
  // its row into the next column, or be clipped at the page edge.
  for (const [name, body] of [['dense', DENSE_FORM], ['wide', WIDE_FORM]] as const) {
    for (const vp of [
      { width: 1024, height: 768, name: '1024x768' },
      { width: 768, height: 1024, name: '768x1024' },
      { width: 390, height: 844, name: '390x844' },
    ]) {
      test(`a ${name} bar at ${vp.name} stays inside its track, its row and the page`, async ({ page }) => {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await installMocks(page, 'present', body);
        await openSheet(page);
        await tapChordChart(page);
        const sheet = page.locator('.sbv-page').first();
        await expect(sheet).toBeVisible({ timeout: 20_000 });
        await expect(sheet).toHaveClass(/\bsb-square\b/);
        await settle(page);
        expectSquare(await readFit(page));
        await page.mouse.move(1, vp.height - 1);
        await fitShot(page, `${name}-bar-${vp.name}.png`);
      });
    }
  }

  test('a chart with no form file stays on the sheet and says the chords view is not available', async ({ page }) => {
    await installMocks(page, 'missing');
    await openSheet(page);

    await tapChordChart(page);
    await expect(page.getByText(NOT_AVAILABLE)).toBeVisible();
    await expect(page.locator('canvas').first()).toBeVisible();
    await expect(page.locator('.sbv-page')).toHaveCount(0);
  });
});
