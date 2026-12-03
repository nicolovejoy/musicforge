import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { printedSheets } from './printSheets';

/**
 * PDF viewer Print (#753): one tap draws every page from the loaded pdf.js
 * document at 200 dpi into the shared print surface (`.print-surface`) in a
 * hidden same-origin iframe (`iframe.print-frame`, #775) and calls that
 * frame's `print()` once. No new tab, no `blob:` URL opened. `print` is
 * stubbed (no real dialog). The frame outlives its own `afterprint`, which
 * the test dispatches itself (#852: iPad Safari draws the page images after
 * it), keeping its page images' `blob:` URLs live.
 * Print CSS is checked with `emulateMedia({ media: 'print' })`.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const FOUR_PAGES = path.join(here, 'fixtures/mock-4pages.pdf');
const PAGE_COUNT = 4;

const PDF_SONG = {
  title: 'Print Pdf Chart', default_key: 'c', format: 'standard',
  tempo_bpm: 120, time_signature: '4/4',
  available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false,
};

test('Print draws every page into the surface, prints once, opens no tab, and the frame and its images outlive afterprint', async ({ page, browser }) => {
  await page.addInitScript(() => {
    // Playwright runs init scripts in child frames too; the print frame is
    // stubbed from the top window below.
    if (window !== window.top) return;
    const w = window as unknown as { __printCalls: number; __topPrintCalls: number; __openCalls: number };
    w.__printCalls = 0;
    w.__topPrintCalls = 0;
    w.__openCalls = 0;
    window.print = () => { w.__topPrintCalls += 1; };
    window.open = () => { w.__openCalls += 1; return null; };
    // The app reads the frame's window once, before it prints from it.
    const get = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!.get!;
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
      configurable: true,
      get(this: HTMLIFrameElement) {
        const win = get.call(this) as Window | null;
        if (win && this.classList.contains('print-frame')) win.print = () => { w.__printCalls += 1; };
        return win;
      },
    });
  });
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [PDF_SONG], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [PDF_SONG], total: 1 } }));
  await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/print.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/print.pdf', route => route.fulfill({ path: FOUR_PAGES, contentType: 'application/pdf' }));

  await page.goto('/browse');
  await page.getByRole('heading', { name: PDF_SONG.title }).click();
  await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
  await expect(page.getByTestId('page-indicator')).toBeVisible();

  const calls = (key: '__printCalls' | '__topPrintCalls' | '__openCalls') =>
    page.evaluate((k) => (window as unknown as Record<string, number>)[k], key);

  // The toolbar auto-hides and ignores real clicks when faded; dispatch it.
  await page.getByLabel('Print', { exact: true }).dispatchEvent('click');
  await expect.poll(() => calls('__printCalls'), { timeout: 20_000 }).toBe(1);

  const printDoc = page.frameLocator('iframe.print-frame');
  const images = printDoc.locator('.print-surface img');
  await expect(images).toHaveCount(PAGE_COUNT);
  const widths = await images.evaluateAll((els) => els.map((el) => (el as HTMLImageElement).naturalWidth));
  for (const w of widths) expect(w).toBeGreaterThan(1000);
  // The frame is its own document: the app is not hidden, and not in it.
  await expect(page.locator('body')).not.toHaveClass(/print-surface-open/);
  await expect(printDoc.locator('#root')).toHaveCount(0);

  // Under print media the frame's sheets lay out one per page.
  await page.emulateMedia({ media: 'print' });
  await expect(printDoc.locator('.print-surface')).toBeVisible();
  await expect(printDoc.locator('.print-surface-page')).toHaveCount(PAGE_COUNT);
  // The frame copies the app shell's styles (html/body height 100%, overflow
  // hidden, body fixed); left in force they clip the print to one sheet.
  const flow = await printDoc.locator('body').evaluate((body) => {
    const css = getComputedStyle(body);
    return {
      position: css.position,
      overflow: css.overflow,
      htmlOverflow: getComputedStyle(body.ownerDocument.documentElement).overflow,
      scrollHeight: body.ownerDocument.documentElement.scrollHeight,
    };
  });
  expect(flow).toMatchObject({ position: 'static', overflow: 'visible', htmlOverflow: 'visible' });
  expect(flow.scrollHeight).toBeGreaterThanOrEqual(PAGE_COUNT * 10 * 96 - 1);
  await page.emulateMedia({ media: 'screen' });

  // One sheet per PDF page. iPad Safari ignores the @page margin and prints
  // inside its own (about 0.4in); a full 11in page box then spilled every
  // page onto a second sheet (Nico, 2026-10-18). Chromium clips such a box
  // instead of spilling it, so the sheet count alone cannot see that bug:
  // each page box must also fit inside an iPad-like 0.4in margin.
  const sheets = await printedSheets(browser, page);
  expect(sheets.count).toBe(PAGE_COUNT);
  // A PDF chart always prints portrait (#786 turns only BarStock prints).
  expect(sheets.landscape).toBe(false);
  await page.emulateMedia({ media: 'print' });
  const boxes = await printDoc.locator('.print-surface-page').evaluateAll((els) =>
    els.map((el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height }; }));
  for (const b of boxes) {
    expect(b.w).toBeLessThanOrEqual((8.5 - 0.8) * 96);
    expect(b.h).toBeLessThanOrEqual((11 - 0.8) * 96);
  }
  await page.emulateMedia({ media: 'screen' });

  expect(await calls('__printCalls')).toBe(1);
  expect(await calls('__topPrintCalls')).toBe(0);
  expect(await calls('__openCalls')).toBe(0);

  await page.evaluate(() => document.querySelector<HTMLIFrameElement>('iframe.print-frame')!.contentWindow!.dispatchEvent(new Event('afterprint')));
  // #852: the frame stays, and its page images' blob: URLs still resolve.
  await expect(page.locator('iframe.print-frame')).toHaveCount(1);
  await expect(printDoc.locator('.print-surface-page img')).toHaveCount(PAGE_COUNT);
  const liveUrls = await page.evaluate(async () => {
    const doc = document.querySelector<HTMLIFrameElement>('iframe.print-frame')!.contentDocument!;
    const srcs = Array.from(doc.querySelectorAll('img'), img => img.getAttribute('src') ?? '');
    const ok = await Promise.all(srcs.map(src => fetch(src).then(r => r.ok, () => false)));
    return ok.filter(Boolean).length;
  });
  expect(liveUrls).toBe(PAGE_COUNT);
  expect(await calls('__openCalls')).toBe(0);
});
