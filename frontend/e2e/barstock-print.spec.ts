import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVERY_MORNING_SONG, MONDAY_SONG, PRINT_SONG, type CatalogSong } from './fixtures/barstockSongs';
import { printedSheets } from './printSheets';
import { MIN_INK_SHARE, pngInkShares } from './pngInk';
import { printSheetImageSize } from '../src/components/print/barstockPrintLogic';
import { SONGBOOK_SECTION_BREAK_TOLERANCE } from '../src/lib/songbookFit';
import { showViewerToolbar } from './viewerChrome.js';

/**
 * BarStock Print (#258 sheet, #753 one tap, #786 the sheet you read, #856
 * page images). Print in the BarStock viewer goes straight to the print
 * dialog. The songbook sheet the paged viewer draws is laid out fresh for
 * letter paper, its orientation following the window and the reader's Your
 * view settings (barlines, text size) carried over, in a hidden host in the
 * top document (`.print-raster-host`); each page is drawn to a PNG at 200
 * dpi, and the PNGs are printed from the shared print surface
 * (`.print-surface`) inside a hidden same-origin iframe (`iframe.print-frame`,
 * #775), whose `print()` is called once. There is no preview screen and no
 * layout picker. A print the browser starts (Cmd+P, the last tests) still
 * mounts the HTML sheet in the top document.
 *
 * The sheet is checked as it was drawn: an init script wraps the
 * rasteriser's `XMLSerializer` call and measures the live hidden host at
 * that moment (screen media, which is what the image draws: no @media print
 * rule applies inside it). The printed images are checked for their pixel
 * size and, the first, for ink (a blank image is the iPad's failure), and
 * `printedSheets` prints the frame to a real PDF for the sheet count and the
 * paper's turn.
 *
 * `print` is stubbed in the top window and the print frame to count calls
 * (no real dialog), so the surface stays mounted (it ends on afterprint,
 * which a stub never fires).
 *
 * Runs on chromium; on WebKit with `PW_WEBKIT=1 … --project=webkit`
 * (playwright.config.ts, local only), where the PDF sheet counts are skipped
 * (`page.pdf` is Chromium's).
 *
 * Hermetic: `vite --mode e2e` (auth/profile seam), API traffic mocked here.
 */

/** Everything printed lives under the surface. */
const SURFACE = '.print-surface';

/** The document the Print button prints: the print frame's. */
const printDoc = (page: Page) => page.frameLocator('iframe.print-frame');

const TMP_DIR = join(dirname(fileURLToPath(import.meta.url)), '_tmp');

type Size = { width: number; height: number };
/** A window wider than tall. On a touch tablet it prints landscape (#786); a PC always prints portrait (2026-12-26). */
const LANDSCAPE: Size = { width: 1280, height: 800 };
/** A window taller than wide (not the phone layout): prints portrait. */
const PORTRAIT: Size = { width: 820, height: 1180 };

/** One drawn sheet, measured in the hidden host when the rasteriser serialised it. */
interface DrawnPage {
  w: number;
  h: number;
  background: string;
  columns: string;
  scale: number;
  bars: number;
  h1: string;
  head: string;
  text: string;
  stage: { top: number; bottom: number } | null;
  /** The stage's top (= bottom) padding. */
  stagePad: number;
  blocks: { top: number; bottom: number }[];
  /** Each block as drawn: its box plus its margins, and whether it is a section slug. */
  drawnHeights: { h: number; slug: boolean }[];
  /** What the layout packed the page with (#864, `.sb-columns` data attributes). */
  columnBudget: number;
  packedHeights: number[];
  /** Whether the layout kept sections that fit a column whole (2026-11-03). */
  wholeSections: boolean;
}

/** The primary pointer: `coarse` is a touch tablet, `fine` a PC (mouse or trackpad). */
type Pointer = 'coarse' | 'fine';

type OpenOpts = { size?: Size; profile?: Record<string, unknown>; pointer?: Pointer };

/**
 * Opens `song` in the BarStock viewer with `window.print` stubbed, at `size`,
 * with `profile` overrides. A window wider than tall opens as a touch tablet
 * (coarse pointer) unless `pointer` says otherwise: a landscape print is the
 * tablet's (2026-12-26). The desktop Chromium here has a fine pointer. A
 * context with `hasTouch: true` makes it coarse (checked on Edge), but that
 * is per context; this init script answers `(pointer: coarse)` as true for
 * one page, so the file's other tests keep a PC context.
 */
async function openSong(page: Page, song: CatalogSong, opts: OpenOpts = {}) {
  const size = opts.size ?? LANDSCAPE;
  await page.setViewportSize(size);
  const pointer: Pointer = opts.pointer ?? (size.width > size.height ? 'coarse' : 'fine');
  if (pointer === 'coarse') {
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query: string) => {
        if (query.replace(/\s+/g, '') !== '(pointer:coarse)') return real(query);
        return {
          matches: true, media: query, onchange: null,
          addEventListener: () => {}, removeEventListener: () => {},
          addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
        } as MediaQueryList;
      };
    });
  }
  if (opts.profile) {
    await page.addInitScript((p) => {
      if (window === window.top) localStorage.setItem('e2e-profile-overrides', JSON.stringify(p));
    }, opts.profile);
  }
  await page.addInitScript(() => {
    // Playwright runs init scripts in child frames too; the print frame is
    // stubbed from the top window below.
    if (window !== window.top) return;
    const w = window as unknown as { __printCalls: number; __pagesAtPrint: number[]; __drawn: unknown[][] };
    w.__printCalls = 0;
    // The page count at the moment print() is called: the images must all
    // be there by then, since the browser prints what is there.
    w.__pagesAtPrint = [];
    const count = (doc: Document) => {
      w.__printCalls += 1;
      w.__pagesAtPrint.push(doc.querySelectorAll('.print-surface .print-surface-page').length);
    };
    window.print = () => count(document);
    // The app reads the frame's window once, before it prints from it.
    const get = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!.get!;
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
      configurable: true,
      get(this: HTMLIFrameElement) {
        const win = get.call(this) as Window | null;
        if (win && this.classList.contains('print-frame')) win.print = () => count(win.document);
        return win;
      },
    });
    // The sheet as drawn: the rasteriser serialises each page's clone; at
    // its first call for a host, measure every page of the live host.
    w.__drawn = [];
    const seen = new WeakSet<Element>();
    const serialize = XMLSerializer.prototype.serializeToString;
    XMLSerializer.prototype.serializeToString = function (this: XMLSerializer, node: Node) {
      const host = document.querySelector('.print-raster-host');
      if (host && !seen.has(host) && node instanceof Element && node.querySelector('.print-page')) {
        seen.add(host);
        const box = (el: Element | null) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom };
        };
        w.__drawn.push(Array.from(host.querySelectorAll('.print-page-wrap')).map((wrap) => {
          const sheet = wrap.querySelector<HTMLElement>('.print-page')!;
          const r = sheet.getBoundingClientRect();
          const columns = wrap.querySelector<HTMLElement>('.sb-columns');
          const head = wrap.querySelector('.sb-head');
          return {
            w: r.width,
            h: r.height,
            background: getComputedStyle(sheet).backgroundColor,
            columns: columns ? getComputedStyle(columns).columnCount : '',
            scale: Number(columns?.style.getPropertyValue('--sb-scale') ?? NaN),
            bars: wrap.querySelectorAll('.sb-bar').length,
            h1: head?.querySelector('h1')?.textContent ?? '',
            head: head?.textContent ?? '',
            text: sheet.textContent ?? '',
            stage: box(wrap.querySelector('.sb-stage')),
            stagePad: parseFloat(getComputedStyle(wrap.querySelector('.sb-stage')!).paddingTop),
            blocks: Array.from(wrap.querySelectorAll('.sb-columns [data-block]')).map((b) => box(b)!),
            drawnHeights: Array.from(wrap.querySelectorAll('.sb-columns [data-block]')).map((b) => {
              const cs = getComputedStyle(b);
              return { h: b.getBoundingClientRect().height + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom), slug: b.classList.contains('sb-slug') };
            }),
            columnBudget: Number(columns?.dataset.columnBudget ?? NaN),
            packedHeights: (columns?.dataset.blockHeights ?? '').split(',').filter(Boolean).map(Number),
            wholeSections: columns?.dataset.wholeSections === 'true',
          };
        }));
      }
      return serialize.call(this, node);
    };
  });
  // On Safari/WebKit @firebase/auth initialises proactively and inserts a hidden iframe at
  // https://<authDomain>/__/auth/iframe. In e2e the authDomain is e2e.local, which never resolves,
  // and an iframe inserted before `load` holds `load` for 30 s. `/browse` lands on Home now (#1019), whose
  // heavier first render flips that race. Fail the request fast.
  await page.route('https://e2e.local/**', (route) => route.abort());
  await page.route('**/api/v2/catalog**', (route) =>
    route.fulfill({ json: { songs: [song], total: 1 } })
  );
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [song], total: 1, limit: 50, offset: 0 } })
  );
  // WebKit's `load` sometimes never comes in the e2e dev server (#856 spike);
  // the song card is what the test waits for.
  await page.goto('/browse', { waitUntil: 'domcontentloaded' });
  const songCard = page.getByRole('heading', { name: song.title });
  await expect(songCard).toBeVisible();
  await songCard.click();
  await expect(page.getByTestId('barstock-toolbar')).toBeAttached();
}

/**
 * Opens `song`, taps Print once, waits for the one print() call: the page
 * images are drawn and in the frame by then. Returns the sheets as drawn.
 */
async function printSong(page: Page, song: CatalogSong, opts: OpenOpts = {}): Promise<DrawnPage[]> {
  await openSong(page, song, opts);

  // The viewer toolbar auto-hides and ignores real clicks when faded; dispatch it.
  await page.getByLabel('Print', { exact: true }).dispatchEvent('click');
  await expect.poll(() => printCalls(page), { timeout: 20_000 }).toBe(1);

  // One tap, no intermediate screen: the old preview's heading and layout
  // picker are gone.
  await expect(page.getByRole('heading', { name: /Print preview/ })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Print layout' })).toHaveCount(0);

  // The print is page images; the hidden host is gone, the Preparing toast too.
  await expect(printDoc(page).locator(`${SURFACE} .print-surface-page img`).first()).toBeAttached();
  await expect(page.locator('.print-raster-host')).toHaveCount(0);
  await expect(page.getByText(/^Preparing/)).toHaveCount(0);

  // The first printed image carries the chart, not just paper (#856: the
  // iPad printed blank sheets).
  const { inkShare } = pngInkShares(Buffer.from(await firstImagePng(page), 'base64'));
  expect(inkShare, 'the first printed image has ink on it').toBeGreaterThan(MIN_INK_SHARE);

  const drawn = await page.evaluate(() => (window as unknown as { __drawn: DrawnPage[][] }).__drawn);
  expect(drawn).toHaveLength(1);
  return drawn[0];
}

function printCalls(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __printCalls: number }).__printCalls);
}

/** The surface's page count at each print() call (one entry per call). */
function pagesAtPrint(page: Page): Promise<number[]> {
  return page.evaluate(() => (window as unknown as { __pagesAtPrint: number[] }).__pagesAtPrint);
}

/** The text of every <style> inside the surface (a landscape print adds its own page rule). */
async function pageRules(page: Page): Promise<string> {
  return printDoc(page).locator(SURFACE).evaluate((el) =>
    Array.from(el.querySelectorAll('style')).map((st) => st.textContent ?? '').join('\n'));
}

/** Every printed image's decoded pixel size. */
async function printedImages(page: Page): Promise<{ w: number; h: number }[]> {
  return printDoc(page).locator(`${SURFACE} .print-surface-page img`).evaluateAll((els) =>
    (els as HTMLImageElement[]).map((img) => ({ w: img.naturalWidth, h: img.naturalHeight })));
}

/** The first printed image's PNG bytes, base64. */
async function firstImagePng(page: Page): Promise<string> {
  return printDoc(page).locator(`${SURFACE} .print-surface-page img`).first().evaluate(async (img) => {
    const bytes = new Uint8Array(await (await fetch((img as HTMLImageElement).src)).arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  });
}

/** Every printed sheet's box, read under print media. */
async function printedBoxes(page: Page): Promise<{ w: number; h: number }[]> {
  await page.emulateMedia({ media: 'print' });
  try {
    return await printDoc(page).locator(`${SURFACE} .print-surface-page`).evaluateAll((els) =>
      els.map((el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height }; }));
  } finally {
    await page.emulateMedia({ media: 'screen' });
  }
}

/**
 * Each image is one drawn page at 200 dpi, within rounding: the 10 x 7.5in
 * (or 7.5 x 10in) sheet, 2000 x 1500 px or 1500 x 2000 (`printSheetImageSize`).
 */
function expectImagesMatch(images: { w: number; h: number }[], drawn: DrawnPage[], orientation: 'landscape' | 'portrait') {
  const size = printSheetImageSize(orientation);
  expect(images).toHaveLength(drawn.length);
  for (const img of images) {
    expect(Math.abs(img.w - size.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(img.h - size.height)).toBeLessThanOrEqual(2);
  }
}

const isChromium = (page: Page) => page.context().browser()?.browserType().name() === 'chromium';

test.describe('The songbook sheet, laid out for letter paper, printed as page images (#786, #856)', () => {
  test('a touch tablet in a landscape window prints a landscape sheet: the viewer\'s header, three columns, 10 x 7.5in pages, white paper, no app', async ({ page, browser }) => {
    const drawn = await printSong(page, PRINT_SONG, { size: LANDSCAPE });

    // The viewer's header: the title and the Key / tempo / time meta.
    expect(drawn[0].h1).toContain('Print Preview Song');
    expect(drawn[0].head).toContain('Key of C');
    expect(drawn[0].head).toContain('4/4');
    // Three columns, pages the area inside the margin, on white paper.
    expect(drawn[0].columns).toBe('3');
    for (const d of drawn) expect({ w: d.w, h: d.h }).toEqual({ w: 960, h: 720 });
    for (const d of drawn) expect(d.background).toBe('rgb(255, 255, 255)');

    // One 2000 x 1500 image per page, on landscape paper.
    expectImagesMatch(await printedImages(page), drawn, 'landscape');
    expect(await pageRules(page)).toContain('size: letter landscape');
    for (const b of await printedBoxes(page)) expect(b).toEqual({ w: 960, h: 720 });
    expect(await pagesAtPrint(page)).toEqual([drawn.length]);

    // The print is the frame's document, which holds only the images: no
    // app, no viewer, no toolbar (#775), no HTML sheet.
    await expect(printDoc(page).locator('#root')).toHaveCount(0);
    await expect(printDoc(page).getByTestId('barstock-toolbar')).toHaveCount(0);
    await expect(printDoc(page).locator('.sb-sheet')).toHaveCount(0);
    expect(await printCalls(page)).toBe(1);

    // A real PDF of the frame: one landscape letter sheet per image.
    if (isChromium(page)) {
      const sheets = await printedSheets(browser, page);
      expect(sheets).toEqual({ count: drawn.length, landscape: true });
    }
  });

  test('a PC in a landscape window prints a portrait sheet: two columns, 7.5 x 10in pages, no landscape rule (2026-12-26)', async ({ page, browser }) => {
    const drawn = await printSong(page, PRINT_SONG, { size: LANDSCAPE, pointer: 'fine' });
    expect(drawn[0].columns).toBe('2');
    for (const d of drawn) expect({ w: d.w, h: d.h }).toEqual({ w: 720, h: 960 });
    expectImagesMatch(await printedImages(page), drawn, 'portrait');
    expect(await pageRules(page)).not.toContain('landscape');
    if (isChromium(page)) {
      expect(await printedSheets(browser, page)).toEqual({ count: drawn.length, landscape: false });
    }
  });

  test('a portrait window prints a portrait sheet: two columns, 7.5 x 10in pages, no landscape rule', async ({ page, browser }) => {
    const drawn = await printSong(page, PRINT_SONG, { size: PORTRAIT });
    expect(drawn[0].columns).toBe('2');
    for (const d of drawn) expect({ w: d.w, h: d.h }).toEqual({ w: 720, h: 960 });
    expectImagesMatch(await printedImages(page), drawn, 'portrait');
    expect(await pageRules(page)).not.toContain('landscape');
    for (const b of await printedBoxes(page)) expect(b).toEqual({ w: 720, h: 960 });
    if (isChromium(page)) {
      expect(await printedSheets(browser, page)).toEqual({ count: drawn.length, landscape: false });
    }
  });

  // #857: page 1 drew the viewer's vertically centred setting, so a page the
  // chart did not fill printed an empty band under the title (Monday: 136px
  // portrait, 102px landscape) and the same again at the foot. On paper the
  // chart starts under the header: the first row sits at the stage's own
  // top padding (1.4 units, 11.4px), whatever the page shape.
  for (const [label, size] of [['landscape', LANDSCAPE], ['portrait', PORTRAIT]] as const) {
    test(`page 1 starts right under the header, no centred band, ${label}`, async ({ page }) => {
      const drawn = await printSong(page, MONDAY_SONG, { size });
      const { stage, blocks } = drawn[0];
      expect(stage && blocks[0]).toBeTruthy();
      expect(blocks[0].top - stage!.top).toBeLessThanOrEqual(12);
    });
  }

  test('Your view carries into the print: no barlines, and larger text than the default', async ({ page, browser }) => {
    const plain = await printSong(page, EVERY_MORNING_SONG, { size: LANDSCAPE });
    expect(plain[0].bars).toBeGreaterThan(0);
    const plainPng = await firstImagePng(page);

    const other = await browser.newPage();
    try {
      const styled = await printSong(other, EVERY_MORNING_SONG, {
        size: LANDSCAPE,
        profile: { barstockDefaults: { barlineStyle: 'none', pageTextStep: 1 } },
      });
      expect(styled.reduce((n, d) => n + d.bars, 0)).toBe(0);
      expect(styled[0].scale).toBeGreaterThan(plain[0].scale);
      // And the image is not the default one.
      expect(await firstImagePng(other)).not.toBe(plainPng);
    } finally {
      await other.close();
    }
  });
});

test.describe('Real-length regression (#258): mid-word joins', () => {
  // "at^tention" must read as "at" + "tention" with NO whitespace between —
  // checked as a regex over the page's raw textContent rather than a plain
  // substring match for "attention": the chord badge for the "tention" cell
  // (e.g. "F") is legitimately interposed in DOM text order between "at"
  // and "tention" (it's positioned above the word via CSS, not removed from
  // the text stream), so a literal toContainText('attention') is too
  // fragile. /at\s+tention/ targets exactly the reported defect — a
  // whitespace character where none belongs — and can't false-match across
  // the (non-whitespace) chord badge text.
  test('a mid-word caret split draws with no space', async ({ page }) => {
    const drawn = await printSong(page, EVERY_MORNING_SONG);
    expect(drawn[0].text).toMatch(/at\S*tention/);
    expect(drawn[0].text).not.toMatch(/at\s+tention/);
  });
});

type PackedBlock = { h: number; slug: boolean };

/**
 * #864: the fewest columns of `budget` px that hold `blocks` in order, whole
 * blocks to a column. #869: a slug that would end a column goes to the next
 * one with its first line (`break-after: avoid`), as paginateBlocks packs it.
 * 2026-11-03: with `whole` (the layout's `data-whole-sections`, set only when
 * it cost no type step or page), a section (a slug up to the next) that fits
 * one column but not what is left of this one starts the next column whole,
 * as paginateBlocks packs it with `wholeSections` and the sheet's `.sb-keep`
 * wrapper draws it.
 */
function columnsNeeded(blocks: PackedBlock[], budget: number, whole: boolean): number {
  let columns = 1;
  let used = 0;
  let inColumn = 0;
  blocks.forEach((b, k) => {
    if (whole && b.slug && inColumn > 0) {
      let section = b.h;
      for (let j = k + 1; j < blocks.length && !blocks[j].slug; j++) section += blocks[j].h;
      if (section <= budget && used + section > budget) {
        columns++;
        used = 0;
        inColumn = 0;
      }
    }
    if (inColumn > 0 && used + b.h > budget) {
      const last = blocks[k - 1];
      const carry = inColumn > 1 && last.slug && last.h + b.h <= budget;
      columns++;
      used = carry ? last.h : 0;
      inColumn = carry ? 1 : 0;
    }
    used += b.h;
    inColumn++;
  });
  return columns;
}

/**
 * #864: whether the break after a page was needed. Returns the blocks at the
 * start of the next page that came before the first one that could not join
 * the page (what the section-boundary preference moved), or null when the
 * whole next page would have fitted: an early spill.
 */
function movedBeforeOverflow(page: PackedBlock[], next: PackedBlock[], budget: number, columns: number, whole: boolean): PackedBlock[] | null {
  for (let j = 0; j < next.length; j++) {
    if (columnsNeeded([...page, ...next.slice(0, j + 1)], budget, whole) > columns) return next.slice(0, j);
  }
  return null;
}

test.describe('Long-song overflow (#258): paginate, never bleed off the sheet', () => {
  // Bounding-box slack for sub-pixel rounding in getBoundingClientRect/transform math.
  const EPS = 1;

  // #864: Monday's pages, packed column by column at the 72% step: one
  // portrait page (its two columns about 854 of 881px); landscape's three
  // columns hold all but the Outro, which takes page 2. Pinned where the
  // sheet's fonts are the Mac's and the iPad's (Futura): CI's Linux fonts set
  // the lines at other widths, so there only the fill below is checked.
  const MONDAY_PAGES = { landscape: 2, portrait: 1 } as const;

  for (const [label, size] of [['landscape', LANDSCAPE], ['portrait', PORTRAIT]] as const) {
    test(`a long song paginates, keeps every block inside its page, and prints one image per page, ${label}`, async ({ page }, testInfo) => {
      const drawn = await printSong(page, MONDAY_SONG, { size });
      expect(drawn.length).toBeGreaterThanOrEqual(1);
      expect(await pagesAtPrint(page)).toEqual([drawn.length]);
      expectImagesMatch(await printedImages(page), drawn, label);
      test.info().annotations.push({ type: 'Monday pages', description: `${label}: ${drawn.length}` });
      if (process.platform === 'darwin') expect(drawn.length, 'Monday\'s page count').toBe(MONDAY_PAGES[label]);

      drawn.forEach(({ stage, blocks }, i) => {
        expect(stage, `page ${i} has a stage`).toBeTruthy();
        expect(blocks.length, `page ${i} has content`).toBeGreaterThan(0);
        for (const b of blocks) {
          expect(b.top).toBeGreaterThanOrEqual(stage!.top - EPS);
          expect(b.bottom).toBeLessThanOrEqual(stage!.bottom + EPS);
        }
      });

      // #864: a page that spills is full first. Its columns reach to within
      // the section-break tolerance of the stage's foot (they stopped about
      // 72% down while a fixed per-block gap and a 6% margin budgeted it).
      drawn.slice(0, -1).forEach(({ stage, blocks }, i) => {
        const fill = (Math.max(...blocks.map((b) => b.bottom)) - stage!.top) / (stage!.bottom - stage!.top);
        expect(fill, `page ${i + 1} fill`).toBeGreaterThanOrEqual(1 - SONGBOOK_SECTION_BREAK_TOLERANCE);
      });

      // #864, on any fonts: the layout packed the heights that were drawn, its
      // column budget is the stage the last page draws, and every page break
      // was needed (the next page's start did not fit the page's columns, and
      // what the section-boundary preference moved is within its tolerance,
      // and was a section the natural break would have split, #869).
      const columnCount = Number(drawn[0].columns);
      drawn.forEach(({ drawnHeights, packedHeights }, i) => {
        expect(packedHeights, `page ${i + 1} packed heights`).toHaveLength(drawnHeights.length);
        drawnHeights.forEach(({ h, slug }, k) => {
          // A page's first slug draws without its rule and padding (first-child).
          if (k === 0 && slug) expect(h, `page ${i + 1} block ${k}`).toBeLessThanOrEqual(packedHeights[k] + 0.5);
          else expect(Math.abs(h - packedHeights[k]), `page ${i + 1} block ${k}`).toBeLessThanOrEqual(0.5);
        });
      });
      const last = drawn[drawn.length - 1];
      const lastColumn = last.stage!.bottom - last.stage!.top - 2 * last.stagePad;
      expect(Math.abs(lastColumn - last.columnBudget), 'column budget against the last page\'s stage').toBeLessThanOrEqual(1);
      for (let i = 0; i + 1 < drawn.length; i++) {
        const { columnBudget } = drawn[i];
        const packed = (p: (typeof drawn)[number]) => p.packedHeights.map((h, k) => ({ h, slug: p.drawnHeights[k].slug }));
        const next = packed(drawn[i + 1]);
        const moved = movedBeforeOverflow(packed(drawn[i]), next, columnBudget, columnCount, drawn[i].wholeSections);
        expect(moved, `the break after page ${i + 1} was needed`).not.toBeNull();
        // The preference moves one section's start, never more.
        expect(moved!.slice(1).some((b) => b.slug), `page ${i + 2} moved more than one section`).toBe(false);
        expect(moved!.reduce((a, b) => a + b.h, 0), `page ${i + 2} moved within the tolerance`)
          .toBeLessThanOrEqual(SONGBOOK_SECTION_BREAK_TOLERANCE * columnBudget * columnCount);
        if (moved!.length > 0) {
          // #869: what moved is a section's start, and the natural break fell
          // inside that section (the block that did not fit is not a slug): a
          // break already on a section boundary moves nothing.
          expect(moved![0].slug, `page ${i + 2} moved from a section's start`).toBe(true);
          expect(next[moved!.length].slug, `page ${i + 2}: the natural break split the section it moved`).toBe(false);
        }
      }

      // The first printed image, kept for a look by eye (untracked).
      mkdirSync(TMP_DIR, { recursive: true });
      const name = label === 'landscape' ? `print-${testInfo.project.name}-monday.png` : `print-${testInfo.project.name}-monday-${label}.png`;
      writeFileSync(join(TMP_DIR, name), Buffer.from(await firstImagePng(page), 'base64'));
    });
  }
});

// iPad Safari ignores the page's @page margin and prints inside its own. A
// sheet drawn a full 11in tall then spilled a sliver onto an extra page:
// Monday's pages printed doubled (Nico, iPad, 2026-10-18, #785).
test.describe('Printed sheet count: one page per sheet, with or without the browser\'s own margins', () => {
  for (const [label, size] of [['landscape', LANDSCAPE], ['portrait', PORTRAIT]] as const) {
    test(`Monday prints one sheet per page image, and each fits inside an iPad-like 0.4in margin, ${label}`, async ({ page, browser }) => {
      const drawn = await printSong(page, MONDAY_SONG, { size });
      const pages = await printDoc(page).locator(`${SURFACE} .print-surface-page`).count();
      expect(pages).toBe(drawn.length);
      if (isChromium(page)) {
        // At our own margin, and at an imposed iPad-like one: no spill, and no
        // blank sheet from a sub-pixel overrun.
        expect((await printedSheets(browser, page)).count).toBe(pages);
        expect((await printedSheets(browser, page, { imposedMargin: '0.4in' })).count).toBe(pages);
      }
      // Chromium clips an overflowing page box rather than spilling it, so the
      // count cannot see the iPad bug: each printed box must fit inside an
      // iPad-like 0.4in margin itself, the paper turned the print's way.
      const [across, down] = label === 'landscape' ? [11, 8.5] : [8.5, 11];
      const boxes = await printedBoxes(page);
      expect(boxes).toHaveLength(pages);
      for (const b of boxes) {
        expect(b.w).toBeLessThanOrEqual((across - 0.8) * 96);
        expect(b.h).toBeLessThanOrEqual((down - 0.8) * 96);
      }
    });
  }
});

test.describe('Browser-started print (Cmd+P, the browser menu)', () => {
  test('beforeprint with no Print tap mounts the songbook sheet in the surface, prints only it, and afterprint releases it', async ({ page }) => {
    await openSong(page, MONDAY_SONG);
    await expect(page.locator(SURFACE)).toHaveCount(0);

    // What the browser does on Cmd+P: beforeprint, snapshot, afterprint.
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await page.emulateMedia({ media: 'print' });
    expect(await printCalls(page)).toBe(0);
    await expect(page.locator(`${SURFACE} .print-page.sb-sheet`).first()).toBeVisible();
    expect(await page.locator(`${SURFACE} .print-page-wrap`).count()).toBeGreaterThanOrEqual(1);
    await expect(page.locator('#root')).toBeHidden();
    await expect(page.getByTestId('barstock-toolbar')).toBeHidden();

    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.locator(SURFACE)).toHaveCount(0);
    await page.emulateMedia({ media: 'screen' });
    await expect(page.getByTestId('barstock-toolbar')).toBeAttached();
  });

  // #862: the HTML sheet is now printed only here, so its print-media checks
  // live here: no mid-word join (#258, Every Morning), and each page fits one
  // sheet inside an iPad-like 0.4in margin (#785, Monday: more than one page).
  test('under print media the sheet has no mid-word join, and each page fits one sheet inside an iPad-like 0.4in margin', async ({ page, browser }) => {
    /** Cmd+P on `song` in a portrait window: the sheet's text and page boxes under print media, and (Chromium) its real sheet count at a 0.4in margin. */
    const browserPrinted = async (p: Page, song: CatalogSong) => {
      await openSong(p, song, { size: PORTRAIT });
      await p.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      await p.emulateMedia({ media: 'print' });
      const sheets = p.locator(`${SURFACE} .print-page.sb-sheet`);
      await expect(sheets.first()).toBeVisible();
      const text = (await sheets.allTextContents()).join('\n');
      const boxes = await p.locator(`${SURFACE} .print-page-wrap`).evaluateAll((els) =>
        els.map((el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height }; }));
      let sheetCount: number | null = null;
      if (isChromium(p)) {
        await p.addStyleTag({ content: '@page { margin: 0.4in !important; }' });
        const pdf = (await p.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1');
        sheetCount = (pdf.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
      }
      return { text, boxes, sheetCount };
    };

    const morning = await browserPrinted(page, EVERY_MORNING_SONG);
    expect(morning.text).toMatch(/at\S*tention/);
    expect(morning.text).not.toMatch(/at\s+tention/);

    const other = await browser.newPage();
    try {
      for (const { boxes, sheetCount } of [morning, await browserPrinted(other, MONDAY_SONG)]) {
        expect(boxes.length).toBeGreaterThanOrEqual(1);
        for (const b of boxes) {
          expect(b.w).toBeLessThanOrEqual((8.5 - 0.8) * 96);
          expect(b.h).toBeLessThanOrEqual((11 - 0.8) * 96);
        }
        if (sheetCount !== null) expect(sheetCount).toBe(boxes.length);
      }
    } finally {
      await other.close();
    }
  });

  // The print frame stays mounted until its afterprint (a stub never fires
  // one, as on an iPad that never reports it). On iOS the frame's own print
  // raises beforeprint on the top window after print() has returned
  // (2026-10-19): the frame must stay, or the print sheet draws a removed
  // frame and prints blank. (#777 took the job over here; reversed.)
  test('beforeprint after the print frame has printed keeps the frame and mounts nothing in the top document', async ({ page }) => {
    await printSong(page, MONDAY_SONG);
    await expect(page.locator('iframe.print-frame')).toHaveCount(1);
    await expect(page.locator(SURFACE)).toHaveCount(0);

    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await expect(page.locator('iframe.print-frame')).toHaveCount(1);
    await expect(printDoc(page).locator(`${SURFACE} .print-surface-page img`).first()).toBeAttached();
    await expect(page.locator(SURFACE)).toHaveCount(0);
    expect(await printCalls(page)).toBe(1);

    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.locator(SURFACE)).toHaveCount(0);
    await page.emulateMedia({ media: 'screen' });
    await expect(page.getByTestId('barstock-toolbar')).toBeAttached();
  });

  // #856: once the frame has seen its afterprint, a top-window beforeprint
  // may still be iOS printing that frame, so the frame stays; it may also be
  // Cmd+P, so the top document prints the sheet and nothing else (#777).
  test('beforeprint after the frame saw its afterprint keeps the frame and prints only the sheet from the top document', async ({ page }) => {
    await printSong(page, MONDAY_SONG);
    await page.evaluate(() => document.querySelector<HTMLIFrameElement>('iframe.print-frame')!.contentWindow!.dispatchEvent(new Event('afterprint')));
    await expect(page.locator('iframe.print-frame')).toHaveCount(1);

    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await expect(page.locator('iframe.print-frame')).toHaveCount(1);
    await expect(printDoc(page).locator(`${SURFACE} .print-surface-page img`).first()).toBeAttached();
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator(`body > ${SURFACE} .print-page.sb-sheet`).first()).toBeVisible();
    await expect(page.locator('#root')).toBeHidden();
    await expect(page.locator('iframe.print-frame')).toBeHidden();
    expect(await printCalls(page)).toBe(1);

    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.locator(`body > ${SURFACE}`)).toHaveCount(0);
    await expect(page.locator('iframe.print-frame')).toHaveCount(1);
    await page.emulateMedia({ media: 'screen' });
    await expect(page.getByTestId('barstock-toolbar')).toBeAttached();
  });
});

test.describe('Print from fullscreen (BarStock Fullscreen)', () => {
  test('Print in fullscreen prints the page images and no toolbar, and the viewer stays fullscreen', async ({ page }) => {
    await openSong(page, PRINT_SONG, { size: LANDSCAPE });
    await showViewerToolbar(page);
    await page.getByRole('button', { name: 'More options', exact: true }).click();
    await page.getByRole('button', { name: 'Fullscreen', exact: true }).click();
    const fullscreenId = () => page.evaluate(() => document.fullscreenElement?.getAttribute('data-testid') ?? null);
    await expect.poll(fullscreenId).toBe('barstock-viewer-root');

    await page.getByLabel('Print', { exact: true }).dispatchEvent('click');
    await expect.poll(() => printCalls(page), { timeout: 20_000 }).toBe(1);
    await expect(printDoc(page).locator(`${SURFACE} .print-surface-page img`).first()).toBeAttached();
    const { inkShare } = pngInkShares(Buffer.from(await firstImagePng(page), 'base64'));
    expect(inkShare, 'the first printed image has ink on it').toBeGreaterThan(MIN_INK_SHARE);
    // The printed document is the frame's: no app, no toolbar.
    await expect(printDoc(page).locator('#root')).toHaveCount(0);
    await expect(printDoc(page).locator('[data-viewer-toolbar]')).toHaveCount(0);
    await expect(printDoc(page).getByTestId('barstock-toolbar')).toHaveCount(0);
    expect(await fullscreenId()).toBe('barstock-viewer-root');
  });
});
