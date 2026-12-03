import type { Browser, Page } from '@playwright/test';

/**
 * How many sheets of paper the print frame really prints, and which way the
 * paper turns, measured by printing it to a PDF in the browser and reading
 * the PDF's pages.
 *
 * Playwright prints only a top-level document, so the frame's document
 * (its styles are inline text, #775) is serialised, with every image
 * inlined as a data URL (a `blob:` URL belongs to the app's origin), and
 * printed from a fresh page.
 *
 * This guards against extra sheets in Chromium (a spill, or a blank sheet
 * from a sub-pixel overrun). It cannot see the iPad Safari bug of
 * 2026-10-18: Chromium clips a page box taller than the page area instead of
 * spilling it, so the specs also check each printed box against an
 * iPad-like 0.4in margin. `imposedMargin` forces a margin over ours.
 */
export async function printedSheets(
  browser: Browser,
  page: Page,
  opts: { imposedMargin?: string } = {},
): Promise<{ count: number; landscape: boolean }> {
  const html = await page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe.print-frame');
    const doc = frame?.contentDocument;
    if (!doc) throw new Error('no print frame');
    const clone = doc.documentElement.cloneNode(true) as HTMLElement;
    const live = Array.from(doc.querySelectorAll('img'));
    Array.from(clone.querySelectorAll('img')).forEach((img, i) => {
      const src = live[i];
      const canvas = document.createElement('canvas');
      canvas.width = src.naturalWidth;
      canvas.height = src.naturalHeight;
      canvas.getContext('2d')!.drawImage(src, 0, 0);
      img.setAttribute('src', canvas.toDataURL('image/png'));
    });
    return '<!doctype html>' + clone.outerHTML;
  });
  const sheet = await browser.newPage();
  try {
    await sheet.setContent(html, { waitUntil: 'load' });
    if (opts.imposedMargin) {
      await sheet.addStyleTag({ content: `@page { margin: ${opts.imposedMargin} !important; }` });
    }
    const pdf = await sheet.pdf({ preferCSSPageSize: true, printBackground: true });
    const text = pdf.toString('latin1');
    // Each page object is "/Type /Page"; the page tree is "/Type /Pages".
    const count = (text.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
    // The first page's paper: [x0 y0 x1 y1] in points.
    const box = text.match(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/);
    const landscape = !!box && Number(box[3]) - Number(box[1]) > Number(box[4]) - Number(box[2]);
    return { count, landscape };
  } finally {
    await sheet.close();
  }
}
