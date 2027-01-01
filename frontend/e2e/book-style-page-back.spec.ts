import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAV_HIDE_MS } from '../src/components/pdfViewerLogic';
import { ALL_OF_ME_CHANGES, ALL_OF_ME_CHANGES_TITLE, EVERY_MORNING_SONG, EVERY_MORNING_TITLE } from './fixtures/barstockSongs';

/**
 * Book-style page back, both viewers (asked by Nico and Eric, 2026-12-31):
 * paging back from the first page of a chart opens the previous chart on its
 * last page; paging forward still opens the next chart on its first page.
 *
 * Mostly driven by catalog paging: a chart opened from /browse pages through
 * the catalog by key and swipe with no setlist. The last test opens the
 * hermetic shared setlist (src/e2e/setlistNoteFixture.ts, as
 * viewer-note-mark.spec.ts does) with its rows served as PDFs, for the pedal's
 * main use and for the ⋯ menu's Previous song, which shows only from a setlist.
 *
 * Hermetic: runs under `vite --mode e2e`, all /api traffic mocked. The catalog
 * is three songs in this order: a BarStock chart of three or more portrait
 * pages, then two four-page PDFs, each served at its own URL. Test 1 serves the
 * second PDF from the one-page fixture, so its page indicator cannot be read as
 * the first PDF's "(page 1 of 4)". Tests 12 and 13 use a phone catalog (two
 * BarStock charts, then a PDF) at 390 by 844, where the BarStock body counts
 * its pages more than once while it lays out. Both also hold that no "Page 1 of N"
 * toast shows at any count of the arrival, and test 13 that a plain open shows
 * it once, ending on the settled count.
 *
 * Public issue 156: a song change by key that opens the chart in the other
 * viewer leaves that viewer's toolbar down (tests 3, 4, 14 and 16); a chart
 * opened by a click shows it (tests 15 and 16).
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const FOUR_PAGES = path.join(here, 'fixtures/mock-4pages.pdf');
const ONE_PAGE = path.join(here, 'fixtures/mock.pdf');
const PORTRAIT = { width: 768, height: 1024 };
const LANDSCAPE = { width: 1180, height: 820 };

const BARSTOCK_TITLE = 'Aa Page Back Barstock';
const PDF_B = 'Bb Page Back PDF';
const PDF_C = 'Cc Page Back PDF';

const pdfSong = (title: string) => ({
  title, default_key: 'c', format: 'standard', tempo_bpm: 120, time_signature: '4/4',
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
});

// 144 rows with a lyric line under each, as pedal-key-sink.spec.ts's BarStock
// chart: three or more portrait pages at 768 by 1024.
const BARSTOCK_SONG = {
  title: BARSTOCK_TITLE, default_key: 'c', format: 'barstock', tempo_bpm: 120, time_signature: '4/4',
  chart_content: `Title: ${BARSTOCK_TITLE}\nKey: C\nTempo: 120\nTime: 4/4\n\n${['A', 'B', 'C', 'D', 'E', 'F']
    .map((sec, si) => `[${sec}]\n${Array.from(
      { length: 24 },
      (_, i) => `| C | Am7 | Dm7 | G7 |\nSection ${sec} line ${si * 24 + i + 1} the words go here for a full row`,
    ).join('\n')}`)
    .join('\n\n')}\n`,
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: true, composer: 'E2E Fixture',
};

const SONGS = [BARSTOCK_SONG, pdfSong(PDF_B), pdfSong(PDF_C)];

// The phone catalog: two long BarStock charts, then a PDF. On a 390 by 844
// screen each BarStock chart is many pages, and the body counts its pages more
// than once while it lays out.
const PHONE = { width: 390, height: 844 };
const BARSTOCK_2_TITLE = 'Ab Page Back Barstock';
const BARSTOCK_SONG_2 = {
  ...BARSTOCK_SONG,
  title: BARSTOCK_2_TITLE,
  chart_content: BARSTOCK_SONG.chart_content.replace(BARSTOCK_TITLE, BARSTOCK_2_TITLE),
};
const PHONE_SONGS = [BARSTOCK_SONG, BARSTOCK_SONG_2, pdfSong(PDF_B)];

const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** `onePageC`: the second PDF (Cc) is served from the one-page fixture. */
async function mockCatalog(page: Page, { onePageC = false, songs = SONGS as object[], screen = PORTRAIT } = {}) {
  // The paged BarStock viewer scales from the device's short side; pin an iPad's
  // (or the phone's, for the phone catalog).
  await page.addInitScript(({ width, height }) => {
    Object.defineProperty(Screen.prototype, 'width', { get: () => width, configurable: true });
    Object.defineProperty(Screen.prototype, 'height', { get: () => height, configurable: true });
  }, screen);
  await page.route('https://va.vercel-scripts.com/**', route =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs, total: songs.length } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs, total: songs.length } }));
  // One URL per song, so a PDF-to-PDF page back loads a new document.
  await page.route('**/api/v2/generate', route => {
    const body = route.request().postDataJSON?.() as { song?: string } | undefined;
    return route.fulfill({ json: { url: `/page-back-${slug(body?.song ?? 'unknown')}.pdf`, cached: true, generation_time_ms: 1 } });
  });
  await page.route('**/page-back-*.pdf', route => route.fulfill({
    path: onePageC && route.request().url().endsWith(`/page-back-${slug(PDF_C)}.pdf`) ? ONE_PAGE : FOUR_PAGES,
    contentType: 'application/pdf',
  }));
}

const pdfIndicator = (page: Page) => page.getByTestId('page-indicator');
const barstockIndicator = (page: Page) => page.getByTestId('barstock-page-indicator');
const pdfTitle = (page: Page) => page.getByTestId('pdf-chart-region').getByRole('heading', { level: 1 });
const barstockRoot = (page: Page) => page.getByTestId('barstock-viewer-root');
const pdfToolbar = (page: Page) => page.getByTestId('pdf-toolbar');
const barstockToolbar = (page: Page) => page.getByTestId('barstock-toolbar');

async function openPdf(page: Page, title: string, size = PORTRAIT, { onePageC = false } = {}) {
  await mockCatalog(page, { onePageC });
  await page.setViewportSize(size);
  await page.goto('/browse');
  await page.getByRole('heading', { name: title }).click();
  await expect(pdfTitle(page)).toHaveText(title);
  await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
  await expect(pdfIndicator(page)).toHaveText(onePageC && title === PDF_C ? '(1 page)' : '(page 1 of 4)');
}

const pageCountToast = (page: Page) => page.getByTestId('page-count-toast');

/** Reads "(page N of M)" into its two numbers. */
async function readBarstockIndicator(page: Page): Promise<{ page: number; of: number }> {
  const text = (await barstockIndicator(page).textContent()) ?? '';
  const m = /^\(page (\d+) of (\d+)\)$/.exec(text.trim());
  expect(m, `barstock indicator "${text}"`).not.toBeNull();
  return { page: Number(m![1]), of: Number(m![2]) };
}

interface Snapshot {
  t: number;
  title: string | null;
  pdfIndicator: string | null;
  barstockIndicator: string | null;
  pdfToolbarShown: boolean | null;
  barstockToolbarShown: boolean | null;
  toast: boolean;
}

/**
 * Records every state the viewer takes from now on: the title, both page
 * indicators, whether each toolbar shows, and whether the "Page 1 of N" toast is
 * up. A MutationObserver on the body sees every committed DOM change, so a page
 * that showed for one commit is in the record even if no poll could catch it.
 */
async function startRecorder(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __pageBackLog: Snapshot[]; __pageBackObserver?: MutationObserver };
    w.__pageBackLog = [];
    const text = (sel: string) => document.querySelector(sel)?.textContent?.trim() ?? null;
    const shown = (sel: string) => {
      const el = document.querySelector(sel);
      return el ? el.classList.contains('opacity-100') : null;
    };
    const snap = (): Snapshot => ({
      t: performance.now(),
      title: text('[data-testid="pdf-chart-region"] h1, [data-testid="barstock-viewer-root"] h1, [data-testid="barstock-viewer-root"] [role="heading"][aria-level="1"]'),
      pdfIndicator: text('[data-testid="page-indicator"]'),
      barstockIndicator: text('[data-testid="barstock-page-indicator"]'),
      pdfToolbarShown: shown('[data-testid="pdf-toolbar"]'),
      barstockToolbarShown: shown('[data-testid="barstock-toolbar"]'),
      toast: /Page 1 of \d+/.test(document.body.textContent ?? ''),
    });
    const same = (a: Snapshot, b: Snapshot) =>
      a.title === b.title && a.pdfIndicator === b.pdfIndicator && a.barstockIndicator === b.barstockIndicator
      && a.pdfToolbarShown === b.pdfToolbarShown && a.barstockToolbarShown === b.barstockToolbarShown && a.toast === b.toast;
    const record = () => {
      const s = snap();
      const last = w.__pageBackLog[w.__pageBackLog.length - 1];
      if (!last || !same(last, s)) w.__pageBackLog.push(s);
    };
    record();
    w.__pageBackObserver?.disconnect();
    w.__pageBackObserver = new MutationObserver(record);
    w.__pageBackObserver.observe(document.body, {
      subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'],
    });
  });
}

const readLog = (page: Page) =>
  page.evaluate(() => (window as unknown as { __pageBackLog: Snapshot[] }).__pageBackLog);

/**
 * A song change by key, pedal or swipe that opens the chart in the other
 * viewer leaves that viewer's toolbar down (public issue 156): it is down now,
 * it was never up in the record since startRecorder, and it is still down a
 * moment later.
 */
async function expectToolbarNeverShown(page: Page, which: 'pdf' | 'barstock') {
  const toolbar = page.getByTestId(`${which}-toolbar`);
  await expect(toolbar).toHaveClass(/\bopacity-0\b/);
  await page.waitForTimeout(500);
  await expect(toolbar).toHaveClass(/\bopacity-0\b/);
  const log = await readLog(page);
  const key = which === 'pdf' ? 'pdfToolbarShown' : 'barstockToolbarShown';
  expect(log.some(s => s[key] === false), JSON.stringify(log)).toBe(true);
  expect(log.filter(s => s[key] === true), JSON.stringify(log)).toEqual([]);
}

/**
 * Test 1's journey: open Cc, optionally wait out the toolbar, record, press the
 * key on page 1, and land on Bb at page 4 of 4. Returns the record.
 */
async function pageBackPdfToPdf(page: Page, key: string, opts: { waitForToolbarHide?: boolean; onePageC?: boolean } = {}) {
  await openPdf(page, PDF_C, PORTRAIT, { onePageC: opts.onePageC });
  // The opening toast for Cc goes first, so a toast seen after the press is the
  // arrival's: it mounts after the count is known, so wait for it, then for it
  // to go. A one-page Cc shows none.
  if (!opts.onePageC) {
    await expect(pageCountToast(page)).toBeVisible();
    await expect(pageCountToast(page)).toHaveCount(0);
  }
  if (opts.waitForToolbarHide) {
    await expect(pdfToolbar(page)).toHaveClass(/\bopacity-0\b/, { timeout: NAV_HIDE_MS + 1500 });
  }
  await startRecorder(page);
  await page.keyboard.press(key);
  await expect(pdfTitle(page)).toHaveText(PDF_B);
  await expect(pdfIndicator(page)).toHaveText('(page 4 of 4)');
  await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
  return readLog(page);
}

/**
 * The indicator never read page 1 for Bb. When Cc was on "(page 1 of 4)" too,
 * the title (metadata) changes one commit before the viewer drops the old
 * document's count, so the record's first Bb entries can still carry Cc's own
 * "(page 1 of 4)". The song has changed for the indicator once it first leaves
 * Cc's text (it goes blank while Bb's document loads): from there on it must
 * never read page 1, and it must end on Bb's last page. With a one-page Cc
 * (`from` is "(1 page)") nothing in the record may read "(page 1 of 4)".
 */
function expectNoFirstPageForB(log: Snapshot[], last = '(page 4 of 4)', from = '(page 1 of 4)') {
  const old = log[0];
  expect(old.title).toBe(PDF_C);
  expect(old.pdfIndicator).toBe(from);
  if (from !== '(page 1 of 4)') {
    expect(log.map(s => s.pdfIndicator), JSON.stringify(log)).not.toContain('(page 1 of 4)');
  }
  const left = log.findIndex(s => s.pdfIndicator !== old.pdfIndicator);
  expect(left, JSON.stringify(log)).toBeGreaterThan(0);
  const after = log.slice(left);
  expect(after.every(s => s.title === PDF_B), JSON.stringify(log)).toBe(true);
  const texts = after.map(s => s.pdfIndicator);
  expect(texts, JSON.stringify(log)).not.toContain('(page 1 of 4)');
  expect(texts.filter(t => t !== null).every(t => t === last), JSON.stringify(log)).toBe(true);
  expect(texts).toContain(last);
}

test.describe('PDF to PDF, portrait', () => {
  test('1. ArrowLeft on page 1 opens the previous PDF on its last page, never showing its page 1', async ({ page }) => {
    const log = await pageBackPdfToPdf(page, 'ArrowLeft', { onePageC: true });
    expectNoFirstPageForB(log, '(page 4 of 4)', '(1 page)');
    test.info().annotations.push({ type: 'indicator record', description: JSON.stringify(log.map(s => [s.title, s.pdfIndicator])) });
  });

  test('2. forward is unchanged: ArrowRight from the last page opens the next PDF on page 1', async ({ page }) => {
    await pageBackPdfToPdf(page, 'ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await expect(pdfTitle(page)).toHaveText(PDF_C);
    await expect(pdfIndicator(page)).toHaveText('(page 1 of 4)');
  });

  for (const key of ['PageUp', 'ArrowUp']) {
    test(`6. ${key} on page 1 does what ArrowLeft does`, async ({ page }) => {
      const log = await pageBackPdfToPdf(page, key);
      expectNoFirstPageForB(log);
    });
  }

  test('9. the toolbar, hidden before the press, stays hidden through the arrival', async ({ page }) => {
    const log = await pageBackPdfToPdf(page, 'ArrowLeft', { waitForToolbarHide: true });
    await expect(pdfToolbar(page)).toHaveClass(/\bopacity-0\b/);
    expect(log.filter(s => s.pdfToolbarShown === true), JSON.stringify(log)).toEqual([]);
  });

  test('10. no "Page 1 of 4" toast on the arrival', async ({ page }) => {
    const log = await pageBackPdfToPdf(page, 'ArrowLeft');
    await expect(page.getByText('Page 1 of 4', { exact: true })).toHaveCount(0);
    expect(log.filter(s => s.toast), JSON.stringify(log)).toEqual([]);
  });
});

test.describe('PDF and BarStock, portrait', () => {
  /** Test 3's journey: Bb page 1, ArrowLeft, the BarStock chart at N of N. */
  async function pageBackPdfToBarstock(page: Page) {
    await openPdf(page, PDF_B);
    await startRecorder(page);
    await page.keyboard.press('ArrowLeft');
    await expect(barstockRoot(page)).toBeVisible();
    await expect(page.locator('.sbv-page').first()).toBeVisible();
    await expect(barstockIndicator(page)).toHaveText(/^\(page (\d+) of \1\)$/);
    const at = await readBarstockIndicator(page);
    expect(at.page).toBe(at.of);
    expect(at.of).toBeGreaterThanOrEqual(3);
    return at;
  }

  test('3. ArrowLeft on page 1 of a PDF opens the BarStock chart on its last page, its toolbar down until a tap on the chart', async ({ page }) => {
    await pageBackPdfToBarstock(page);
    await expectToolbarNeverShown(page, 'barstock');
    await page.locator('[data-viewer-chart]').click();
    await expect(barstockToolbar(page)).toHaveClass(/\bopacity-100\b/);
  });

  test('4. forward from the BarStock last page opens the next PDF on page 1, its toolbar down until a tap on the chart', async ({ page }) => {
    await pageBackPdfToBarstock(page);
    await startRecorder(page);
    await page.keyboard.press('ArrowRight');
    await expect(pdfTitle(page)).toHaveText(PDF_B);
    await expect(pdfIndicator(page)).toHaveText('(page 1 of 4)');
    await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
    await expectToolbarNeverShown(page, 'pdf');
    await page.getByTestId('pdf-content').click();
    await expect(pdfToolbar(page)).toHaveClass(/\bopacity-100\b/);
  });

  test('14. PageDown and PageUp cross between the viewers with the toolbar down both ways', async ({ page }) => {
    await pageBackPdfToBarstock(page);
    await startRecorder(page);
    await page.keyboard.press('PageDown');
    await expect(pdfTitle(page)).toHaveText(PDF_B);
    await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
    await expectToolbarNeverShown(page, 'pdf');
    await startRecorder(page);
    await page.keyboard.press('PageUp');
    await expect(barstockRoot(page)).toBeVisible();
    await expect(page.locator('.sbv-page').first()).toBeVisible();
    await expectToolbarNeverShown(page, 'barstock');
  });

  test('15. a chart opened by a click from the list shows its toolbar, in either viewer', async ({ page }) => {
    await openPdf(page, PDF_B);
    await expect(pdfToolbar(page)).toHaveClass(/\bopacity-100\b/);
    await page.keyboard.press('Escape');
    await expect(pdfToolbar(page)).toHaveCount(0);
    await page.getByRole('heading', { name: BARSTOCK_TITLE }).click();
    await expect(barstockRoot(page)).toBeVisible();
    await expect(barstockToolbar(page)).toHaveClass(/\bopacity-100\b/);
  });

  test('5. the arrival is the BarStock chart\'s own last page: back one page and forward again', async ({ page }) => {
    const at = await pageBackPdfToBarstock(page);
    await page.keyboard.press('ArrowLeft');
    await expect(barstockIndicator(page)).toHaveText(`(page ${at.of - 1} of ${at.of})`);
    await page.keyboard.press('ArrowRight');
    await expect(barstockIndicator(page)).toHaveText(`(page ${at.of} of ${at.of})`);
  });
});

test.describe('BarStock on a phone, 390 by 844', () => {
  /**
   * Every BarStock indicator the record holds for `title` is a last page:
   * "(1 page)" or "(page N of N)", whatever N was at that moment. The count
   * may grow while the body lays out; the reader is never on an earlier page.
   */
  function expectAlwaysLastPage(log: Snapshot[], title: string) {
    const texts = log.filter(s => s.title === title && s.barstockIndicator !== null).map(s => s.barstockIndicator!);
    expect(texts.length, JSON.stringify(log)).toBeGreaterThan(0);
    for (const t of texts) expect(t, JSON.stringify(log)).toMatch(/^\((1 page|page (\d+) of \2)\)$/);
    test.info().annotations.push({ type: 'indicator record', description: JSON.stringify(texts) });
  }

  /**
   * No "Page 1 of N" toast at any moment `title` was on screen, whatever its
   * page count was then. The chart paged back from may still have its own
   * opening toast up when the record starts; that one is not the arrival's.
   */
  function expectNoToastFor(log: Snapshot[], title: string) {
    expect(log.filter(s => s.title === title && s.toast), JSON.stringify(log)).toEqual([]);
  }

  /** Records every text the page-count toast takes from now on, null while it is down. */
  async function startToastRecorder(page: Page) {
    await page.evaluate(() => {
      const w = window as unknown as { __toastLog: (string | null)[] };
      w.__toastLog = [];
      const record = () => {
        const text = document.querySelector('[data-testid="page-count-toast"]')?.textContent ?? null;
        if (w.__toastLog.length === 0 || w.__toastLog[w.__toastLog.length - 1] !== text) w.__toastLog.push(text);
      };
      record();
      new MutationObserver(record).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
  }
  const readToastLog = (page: Page) =>
    page.evaluate(() => (window as unknown as { __toastLog: (string | null)[] }).__toastLog);

  /** Waits for the page count to stop changing, then reads it. */
  async function settledIndicator(page: Page) {
    let last = '';
    await expect(async () => {
      const now = (await barstockIndicator(page).textContent()) ?? '';
      const same = now === last;
      last = now;
      expect(same).toBe(true);
    }).toPass({ intervals: [500] });
    return readBarstockIndicator(page);
  }

  async function openPhone(page: Page, title: string) {
    await mockCatalog(page, { songs: PHONE_SONGS, screen: PHONE });
    await page.setViewportSize(PHONE);
    await page.goto('/browse');
    await page.getByRole('heading', { name: title }).click();
  }

  test('12. ArrowLeft on page 1 of a PDF opens the BarStock chart on its last page, at every count', async ({ page }) => {
    await openPhone(page, PDF_B);
    await expect(pdfTitle(page)).toHaveText(PDF_B);
    await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
    await expect(pdfIndicator(page)).toHaveText('(page 1 of 4)');
    await startRecorder(page);
    await page.keyboard.press('ArrowLeft');
    await expect(barstockRoot(page)).toBeVisible();
    await expect(page.locator('.sbv-page').first()).toBeVisible();
    const at = await settledIndicator(page);
    expect(at.page).toBe(at.of);
    expect(at.of).toBeGreaterThanOrEqual(4);
    expectAlwaysLastPage(await readLog(page), BARSTOCK_2_TITLE);
    expectNoToastFor(await readLog(page), BARSTOCK_2_TITLE);
    await expect(pageCountToast(page)).toHaveCount(0);

    // The arrival is a real last page: back one and forward again.
    await page.keyboard.press('ArrowLeft');
    await expect(barstockIndicator(page)).toHaveText(`(page ${at.of - 1} of ${at.of})`);
    await page.keyboard.press('ArrowRight');
    await expect(barstockIndicator(page)).toHaveText(`(page ${at.of} of ${at.of})`);
  });

  test('13. ArrowLeft on page 1 of a BarStock chart opens the previous BarStock chart on its last page, at every count', async ({ page }) => {
    await mockCatalog(page, { songs: PHONE_SONGS, screen: PHONE });
    await page.setViewportSize(PHONE);
    await page.goto('/browse');
    await expect(page.getByRole('heading', { name: BARSTOCK_2_TITLE })).toBeVisible();
    await startToastRecorder(page);
    await page.getByRole('heading', { name: BARSTOCK_2_TITLE }).click();
    await expect(barstockRoot(page)).toBeVisible();
    await expect(page.locator('.sbv-page').first()).toBeVisible();
    const opened = await settledIndicator(page);
    expect(opened.page).toBe(1);
    // A plain open shows "Page 1 of N" once, and the count it ends on is the
    // settled one, however many times the body counted on the way. It goes
    // before the page back, so a toast in the record below is the arrival's.
    await expect(pageCountToast(page)).toHaveCount(0);
    const toasts = await readToastLog(page);
    const shown = toasts.filter(t => t !== null);
    expect(shown[shown.length - 1], JSON.stringify(toasts)).toBe(`Page 1 of ${opened.of}`);
    expect(toasts.filter((t, i) => t !== null && (i === 0 || toasts[i - 1] === null)).length, JSON.stringify(toasts)).toBe(1);
    await startRecorder(page);
    await page.keyboard.press('ArrowLeft');
    await expect(barstockRoot(page).getByRole('heading', { level: 1 })).toHaveText(BARSTOCK_TITLE);
    const at = await settledIndicator(page);
    expect(at.page).toBe(at.of);
    expect(at.of).toBeGreaterThanOrEqual(4);
    expectAlwaysLastPage(await readLog(page), BARSTOCK_TITLE);
    expectNoToastFor(await readLog(page), BARSTOCK_TITLE);
    await expect(pageCountToast(page)).toHaveCount(0);

    // Forward is unchanged: the next chart on its first page.
    await page.keyboard.press('ArrowRight');
    await expect(barstockRoot(page).getByRole('heading', { level: 1 })).toHaveText(BARSTOCK_2_TITLE);
    const next = await settledIndicator(page);
    expect(next.page).toBe(1);
  });
});

test('7. landscape: the previous PDF opens on its last pair, pages 3 and 4', async ({ page }) => {
  await openPdf(page, PDF_C, LANDSCAPE);
  await expect(page.locator('.react-pdf__Page')).toHaveCount(2);
  await startRecorder(page);
  await page.keyboard.press('ArrowLeft');
  await expect(pdfTitle(page)).toHaveText(PDF_B);
  await expect(pdfIndicator(page)).toHaveText('(page 3 of 4)');
  await expect(page.locator('.react-pdf__Page__canvas')).toHaveCount(2);
  await expect(page.locator('.react-pdf__Page__canvas').nth(0)).toBeVisible();
  await expect(page.locator('.react-pdf__Page__canvas').nth(1)).toBeVisible();
  await expect(page.locator('.react-pdf__Page').nth(0)).toHaveAttribute('data-page-number', '3');
  await expect(page.locator('.react-pdf__Page').nth(1)).toHaveAttribute('data-page-number', '4');
  expectNoFirstPageForB(await readLog(page), '(page 3 of 4)');
});

test.describe('touch', () => {
  test.use({ hasTouch: true });

  test('8. a swipe right on page 1 opens the previous PDF on its last page', async ({ page }) => {
    await openPdf(page, PDF_C);
    const box = (await page.getByTestId('pdf-content').boundingBox())!;
    const y = box.y + box.height / 2;
    // One event per evaluate: the viewer keeps the swipe's start and end in
    // React state, so each step must render before the next reads it.
    const fire = (type: 'touchstart' | 'touchmove' | 'touchend', x: number) =>
      page.evaluate(([t, px, py]) => {
        const el = document.querySelector('[data-testid="pdf-content"]')!;
        const touch = new Touch({ identifier: 1, target: el, clientX: px as number, clientY: py as number });
        const active = t === 'touchend' ? [] : [touch];
        el.dispatchEvent(new TouchEvent(t as string, { touches: active, targetTouches: active, changedTouches: [touch], bubbles: true }));
      }, [type, x, y] as const);
    await fire('touchstart', 150);
    await fire('touchmove', 400);
    await fire('touchmove', 600);
    await fire('touchend', 600);
    await expect(pdfTitle(page)).toHaveText(PDF_B);
    await expect(pdfIndicator(page)).toHaveText('(page 4 of 4)');
  });
});

test.describe('from a setlist, across the two viewers', () => {
  // The shared setlist's rows: All of Me Changes (a BarStock chart), Every
  // Morning (served as a one-page PDF), All of Me Changes.
  test('16. keys cross with the toolbar down both ways; the ⋯ menu\'s Previous song opens the other viewer with its toolbar up', async ({ page }) => {
    const songs = [ALL_OF_ME_CHANGES, { ...EVERY_MORNING_SONG, format: 'standard' }];
    await page.setViewportSize(PORTRAIT);
    await page.route('https://va.vercel-scripts.com/**', route =>
      route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
    await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs, total: songs.length } }));
    await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs, total: songs.length, limit: 50, offset: 0 } }));
    await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/page-back-crossing.pdf', cached: true, generation_time_ms: 1 } }));
    await page.route('**/page-back-crossing.pdf', route => route.fulfill({ path: ONE_PAGE, contentType: 'application/pdf' }));
    await page.goto('/setlist/e2e-setlist-note-shared');
    await page.getByText(EVERY_MORNING_TITLE, { exact: true }).first().click();
    await expect(pdfTitle(page)).toHaveText(EVERY_MORNING_TITLE);
    await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
    // Opened by a click: the toolbar is up.
    await expect(pdfToolbar(page)).toHaveClass(/\bopacity-100\b/);

    // Back by key to the BarStock row: its toolbar never shows.
    await startRecorder(page);
    await page.keyboard.press('ArrowLeft');
    await expect(barstockRoot(page)).toBeVisible();
    await expectToolbarNeverShown(page, 'barstock');

    // Forward by key from its last page (the page back arrived there) to the PDF row: its toolbar never shows.
    await expect(page.locator('.sbv-page').first()).toBeVisible();
    await startRecorder(page);
    await page.keyboard.press('ArrowRight');
    await expect(pdfTitle(page)).toHaveText(EVERY_MORNING_TITLE);
    await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
    await expectToolbarNeverShown(page, 'pdf');

    // Back through the menu row, a click: the BarStock viewer opens with its toolbar up.
    const more = page.getByRole('button', { name: 'More options' });
    await more.dispatchEvent('click');
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await page.locator('[data-overflow-menu]').getByRole('button', { name: 'Previous song', exact: true }).click();
    await expect(barstockRoot(page)).toBeVisible();
    await expect(barstockToolbar(page)).toHaveClass(/\bopacity-100\b/);
  });
});

test.describe('from a setlist', () => {
  // The shared setlist's rows (All of Me Changes, Every Morning, All of Me
  // Changes) served as PDFs: Every Morning from the one-page fixture, All of Me
  // Changes from the four-page one, so the two indicators never read alike.
  async function openSetlistRow(page: Page) {
    const songs = [ALL_OF_ME_CHANGES, EVERY_MORNING_SONG].map(s => ({ ...s, format: 'standard' }));
    await page.setViewportSize(PORTRAIT);
    await page.route('https://va.vercel-scripts.com/**', route =>
      route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
    await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs, total: songs.length } }));
    await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs, total: songs.length, limit: 50, offset: 0 } }));
    await page.route('**/api/v2/generate', route => {
      const body = route.request().postDataJSON?.() as { song?: string } | undefined;
      return route.fulfill({ json: { url: `/page-back-setlist-${slug(body?.song ?? 'unknown')}.pdf`, cached: true, generation_time_ms: 1 } });
    });
    await page.route('**/page-back-setlist-*.pdf', route => route.fulfill({
      path: route.request().url().endsWith(`/page-back-setlist-${slug(EVERY_MORNING_TITLE)}.pdf`) ? ONE_PAGE : FOUR_PAGES,
      contentType: 'application/pdf',
    }));
    await page.goto('/setlist/e2e-setlist-note-shared');
    await page.getByText(EVERY_MORNING_TITLE, { exact: true }).first().click();
    await expect(pdfTitle(page)).toHaveText(EVERY_MORNING_TITLE);
    await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
    await expect(pdfIndicator(page)).toHaveText('(1 page)');
  }

  test('11. ArrowLeft on page 1 opens the previous setlist song on its last page; the ⋯ menu\'s Previous song opens page one', async ({ page }) => {
    await openSetlistRow(page);
    await startRecorder(page);
    await page.keyboard.press('ArrowLeft');
    await expect(pdfTitle(page)).toHaveText(ALL_OF_ME_CHANGES_TITLE);
    await expect(pdfIndicator(page)).toHaveText('(page 4 of 4)');
    await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
    const log = await readLog(page);
    expect(log.map(s => s.pdfIndicator), JSON.stringify(log)).not.toContain('(page 1 of 4)');

    // Forward to Every Morning, then back through the menu row: page one.
    await page.keyboard.press('ArrowRight');
    await expect(pdfTitle(page)).toHaveText(EVERY_MORNING_TITLE);
    await expect(pdfIndicator(page)).toHaveText('(1 page)');
    const more = page.getByRole('button', { name: 'More options' });
    await more.dispatchEvent('click');
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await page.locator('[data-overflow-menu]').getByRole('button', { name: 'Previous song', exact: true }).click();
    await expect(pdfTitle(page)).toHaveText(ALL_OF_ME_CHANGES_TITLE);
    await expect(pdfIndicator(page)).toHaveText('(page 1 of 4)');
  });
});
