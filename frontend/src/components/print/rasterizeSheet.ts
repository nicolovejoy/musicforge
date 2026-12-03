/**
 * #856: draw a laid-out BarStock sheet to a PNG, for printing as an image.
 *
 * iPad Safari decides the layout, scale and orientation of printed HTML
 * itself, and every HTML print fix since #753 moved the failure elsewhere.
 * It cannot reflow an image: the PDF print path (renderPdfPages.ts) prints
 * page images and prints correctly on the iPad. This draws each sheet the
 * reader sees into the same `PrintPageImage` shape.
 *
 * Method: SVG `<foreignObject>`. Each element is cloned, wrapped with the
 * page's stylesheets (as text, `@font-face` stripped: the sheet uses system
 * fonts only, and an SVG image may not fetch anything anyway) in an SVG,
 * loaded as a `data:` URL image and drawn to a canvas at the print dpi. A
 * `data:` URL, not a `blob:` one: Safari has refused blob SVG images in
 * canvases. The clone loses its ancestors, so what it inherited from them
 * (the theme's custom properties, the text properties) is copied onto it,
 * and the paged viewer's on-screen placement (`.sbv-page`: absolute, scaled
 * by --sbv-scale) is undone so the sheet draws at its true size.
 *
 * WebKit can draw the image blank the first time (fonts or layout not yet
 * settled inside the image), so a first draw with no ink on it is retried
 * once after a frame. "Ink", not "not white": the printed sheet is white
 * paper. Every BarStock sheet has ink (a title at least), so a sheet still
 * blank after the retry rejects with `RASTER_BLANK_ERROR` rather than print a
 * blank sheet. A canvas tainted by the SVG makes `getImageData`/`toBlob`
 * throw a SecurityError: that rejects with `RASTER_TAINTED_ERROR`; an image
 * that will not decode, or has not loaded within RASTER_LOAD_TIMEOUT_MS
 * (`decode()` has no limit of its own), rejects with `RASTER_LOAD_ERROR`.
 * Each is a failed print for the caller (useBarstockPrint): there is no HTML
 * fallback.
 *
 * One canvas is alive at a time (sized to 0 after each sheet). The caller
 * owns the returned URLs and revokes them; on failure or abort this function
 * revokes whatever it already made.
 */
import type { PrintPageImage } from './renderPdfPages';
import { printRenderScale, readableStyleSheets } from './printSurfaceLogic';
import { SONGBOOK_UNIT_PX } from '@/lib/songbookGeometry';

/** `Error.name` of the rejection when the browser taints the canvas. */
export const RASTER_TAINTED_ERROR = 'RasterTaintedError';
/** `Error.name` of the rejection when the sheet's SVG image will not load or decode, or not in time. */
export const RASTER_LOAD_ERROR = 'RasterLoadError';
/** `Error.name` of the rejection when a sheet draws with no ink even after the retry. */
export const RASTER_BLANK_ERROR = 'RasterBlankError';
/** The longest one sheet's SVG image may take to load and decode. */
export const RASTER_LOAD_TIMEOUT_MS = 10_000;

/** A pixel is ink when any channel is darker than this (paper, white or the screen's cream, never is). */
const INK_CHANNEL_MAX = 206;
/** Rows the blank-draw check reads, spread down the whole sheet. */
const INK_SAMPLE_ROWS = 128;

const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const CSS_PX_PER_INCH = 96;
const PT_PER_INCH = 72;

/**
 * Inherited text properties copied from the live element onto the clone: in
 * the SVG it has no ancestors (no <body>, no app shell) to inherit them from.
 */
const INHERITED_TEXT_PROPERTIES = [
  'font-size',
  'font-style',
  'font-weight',
  'letter-spacing',
  'word-spacing',
  'text-rendering',
  '-webkit-font-smoothing',
  'font-kerning',
  'font-variant-ligatures',
  'font-variant-numeric',
  'font-feature-settings',
  'font-variation-settings',
  'font-synthesis',
] as const;

/**
 * The line height the element inherits, as it would be written: a computed
 * line height is in px, and a px value inherits as that length while a
 * number (Tailwind's preflight `line-height: 1.5` on <html>) scales with each
 * child's font size. A probe child at another font size tells them apart.
 */
export function inheritedLineHeight(el: HTMLElement): string {
  const own = getComputedStyle(el).lineHeight;
  if (!own || own === 'normal') return 'normal';
  const probe = el.ownerDocument.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;font-size:100px;';
  el.appendChild(probe);
  try {
    const probed = parseFloat(getComputedStyle(probe).lineHeight);
    if (!Number.isFinite(probed)) return own;
    // Same length at 100px type: a px value. Otherwise a ratio of the font size.
    return Math.abs(probed - parseFloat(own)) < 0.5 ? own : String(probed / 100);
  } finally {
    probe.remove();
  }
}

/** Custom properties the sheet reads from its ancestors, copied even where the computed style does not enumerate them. */
const INHERITED_CUSTOM_PROPERTIES = ['--sb-unit', '--sb-scale', '--mf-chart-meta'] as const;

export interface RasterizeOptions {
  /** Print resolution; a CSS px is 1/96 in. */
  dpi: number;
  signal?: AbortSignal;
  /** Called with (0, total) first, then after every sheet. */
  onProgress?: (done: number, total: number) => void;
  /** Seams for tests. */
  createCanvas?: () => HTMLCanvasElement;
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
  /** Loads and decodes the SVG image (default: an `Image` and `decode()`). */
  loadImage?: (url: string) => Promise<CanvasImageSource>;
  /** Resolves on the next frame (default: requestAnimationFrame). */
  nextFrame?: () => Promise<void>;
  /** The CSS to carry into the image (default: the document's readable stylesheets). */
  styleText?: () => string;
}

function abortError(): Error {
  const err = new Error('Print preparation was cancelled');
  err.name = 'AbortError';
  return err;
}

function taintedError(cause: unknown): Error {
  const err = new Error('The browser would not let the sheet be drawn to an image', { cause });
  err.name = RASTER_TAINTED_ERROR;
  return err;
}

function loadError(cause: unknown): Error {
  const detail = cause instanceof Error && cause.message ? `: ${cause.message}` : '';
  const err = new Error(`The sheet image would not load${detail}`, { cause });
  err.name = RASTER_LOAD_ERROR;
  return err;
}

function blankError(): Error {
  const err = new Error('The sheet drew blank twice');
  err.name = RASTER_BLANK_ERROR;
  return err;
}

/**
 * `load`, settled by whichever comes first: the load, an abort (AbortError),
 * or RASTER_LOAD_TIMEOUT_MS (RASTER_LOAD_ERROR). Its timer and listener go
 * either way.
 */
function loadWithin(load: Promise<CanvasImageSource>, signal: AbortSignal | undefined): Promise<CanvasImageSource> {
  return new Promise<CanvasImageSource>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => finish(() => reject(abortError()));
    const timer = setTimeout(
      () => finish(() => reject(loadError(new Error(`timed out after ${RASTER_LOAD_TIMEOUT_MS / 1000} s`)))),
      RASTER_LOAD_TIMEOUT_MS,
    );
    signal?.addEventListener('abort', onAbort);
    load.then(img => finish(() => resolve(img)), (err: unknown) => finish(() => reject(loadError(err))));
  });
}

/** C0 controls XML 1.0 forbids (all but tab, LF and CR): one in the clone makes the SVG ill-formed. */
// eslint-disable-next-line no-control-regex
const XML_FORBIDDEN_CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;

/** Drops the characters XML forbids from every text node under `root`. */
function stripXmlForbiddenControls(root: Node) {
  const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue ?? '';
    XML_FORBIDDEN_CONTROLS.lastIndex = 0;
    if (XML_FORBIDDEN_CONTROLS.test(text)) node.nodeValue = text.replace(XML_FORBIDDEN_CONTROLS, '');
  }
}

function isSecurityError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'SecurityError';
}

/** The document's stylesheets as one string, `@font-face` rules dropped, media-scoped sheets kept scoped. */
export function sheetStyleText(host: Document = document): string {
  return readableStyleSheets(host)
    .map(({ css, media }) => {
      const text = css.replace(/@font-face\s*\{[^}]*\}/g, '');
      return media && media !== 'all' ? `@media ${media} {\n${text}\n}` : text;
    })
    .join('\n');
}

/**
 * Canvas size for a sheet `widthPx` x `heightPx` CSS px at `dpi`, shrunk
 * like a PDF page if it would pass MAX_PRINT_CANVAS_PIXELS.
 */
export function rasterCanvasSize(widthPx: number, heightPx: number, dpi: number): { width: number; height: number } {
  const widthPt = (widthPx * PT_PER_INCH) / CSS_PX_PER_INCH;
  const heightPt = (heightPx * PT_PER_INCH) / CSS_PX_PER_INCH;
  const scale = printRenderScale(widthPt, heightPt, dpi);
  return { width: Math.max(1, Math.floor(widthPt * scale)), height: Math.max(1, Math.floor(heightPt * scale)) };
}

/**
 * A detached copy of `el` that draws the same with no ancestors: inherited
 * custom and text properties copied on, its on-screen placement undone, and
 * its text cleared of the control characters XML forbids (a lyric pasted
 * from elsewhere can carry one).
 */
export function standaloneClone(el: HTMLElement, widthPx: number, heightPx: number): HTMLElement {
  const clone = el.cloneNode(true) as HTMLElement;
  stripXmlForbiddenControls(clone);
  const computed = getComputedStyle(el);
  const copy = (prop: string) => {
    if (clone.style.getPropertyValue(prop)) return;
    const value = computed.getPropertyValue(prop);
    if (value) clone.style.setProperty(prop, value.trim());
  };
  for (let i = 0; i < computed.length; i++) {
    const prop = computed.item(i);
    if (prop.startsWith('--')) copy(prop);
  }
  for (const prop of INHERITED_CUSTOM_PROPERTIES) copy(prop);
  for (const prop of INHERITED_TEXT_PROPERTIES) copy(prop);
  if (!clone.style.getPropertyValue('line-height')) clone.style.setProperty('line-height', inheritedLineHeight(el));
  // `1cqw` of the letter page; a non-letter page already pins it inline.
  if (!clone.style.getPropertyValue('--sb-unit')) clone.style.setProperty('--sb-unit', `${SONGBOOK_UNIT_PX}px`);
  // The paged viewer places the true-size page absolutely and scales it to
  // the screen (`.sbv-page`); the image draws it unscaled at the origin.
  clone.style.setProperty('position', 'relative');
  clone.style.setProperty('left', '0');
  clone.style.setProperty('top', '0');
  clone.style.setProperty('margin', '0');
  clone.style.setProperty('transform', 'none');
  clone.style.setProperty('width', `${widthPx}px`);
  clone.style.setProperty('height', `${heightPx}px`);
  return clone;
}

/** The SVG document that draws `clone` with `css`, `widthPx` x `heightPx`. */
export function sheetSvgMarkup(clone: HTMLElement, css: string, widthPx: number, heightPx: number): string {
  const doc = clone.ownerDocument;
  const root = doc.createElementNS(XHTML_NS, 'div');
  root.setAttribute('style', `width:${widthPx}px;height:${heightPx}px;margin:0;padding:0;`);
  const style = doc.createElementNS(XHTML_NS, 'style');
  style.textContent = css;
  root.append(style, clone);
  const body = new XMLSerializer().serializeToString(root);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}"><foreignObject x="0" y="0" width="100%" height="100%">${body}</foreignObject></svg>`;
}

export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

async function defaultLoadImage(url: string): Promise<CanvasImageSource> {
  const img = new Image();
  img.decoding = 'sync';
  img.src = url;
  await img.decode();
  return img;
}

function defaultNextFrame(): Promise<void> {
  return new Promise(resolve => requestAnimationFrame(() => resolve()));
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Could not encode the page image'))), 'image/png');
  });
}

/** Whether any RGBA pixel in `data` is ink (a channel below 207). */
export function pixelsHaveInk(data: Uint8ClampedArray): boolean {
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] <= INK_CHANNEL_MAX || data[i + 1] <= INK_CHANNEL_MAX || data[i + 2] <= INK_CHANNEL_MAX) return true;
  }
  return false;
}

/**
 * The rows the blank-draw check reads: evenly down the whole canvas, at most
 * INK_SAMPLE_ROWS (about every 16 px of a 2000 px sheet, finer than a line of
 * type at 200 dpi), so a sheet whose only ink is its title is still seen.
 */
export function inkSampleRows(height: number): number[] {
  const n = Math.min(height, INK_SAMPLE_ROWS);
  const rows: number[] = [];
  for (let i = 0; i < n; i++) rows.push(Math.floor(((i + 0.5) * height) / n));
  return rows;
}

/** Whether the drawn sheet shows any ink (a blank draw is only paper). */
function sheetHasInk(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  return inkSampleRows(height).some(y => pixelsHaveInk(ctx.getImageData(0, y, width, 1).data));
}

function paint(ctx: CanvasRenderingContext2D, image: CanvasImageSource, width: number, height: number) {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
}

export async function rasterizeElements(elements: readonly HTMLElement[], options: RasterizeOptions): Promise<PrintPageImage[]> {
  const {
    dpi,
    signal,
    onProgress,
    createCanvas = () => document.createElement('canvas'),
    createObjectURL = blob => URL.createObjectURL(blob),
    revokeObjectURL = url => URL.revokeObjectURL(url),
    loadImage = defaultLoadImage,
    nextFrame = defaultNextFrame,
    styleText = () => sheetStyleText(document),
  } = options;

  const images: PrintPageImage[] = [];
  const total = elements.length;
  try {
    onProgress?.(0, total);
    const css = total > 0 ? styleText() : '';
    for (let n = 0; n < total; n++) {
      if (signal?.aborted) throw abortError();
      const el = elements[n];
      // Layout size, before any transform: the sheet's true size.
      const widthPx = el.offsetWidth;
      const heightPx = el.offsetHeight;
      const svg = sheetSvgMarkup(standaloneClone(el, widthPx, heightPx), css, widthPx, heightPx);
      // The default loader cannot be cancelled; an abort or the time limit
      // stops the wait, and a late image is dropped.
      const image = await loadWithin(loadImage(svgDataUrl(svg)), signal);
      if (signal?.aborted) throw abortError();
      const size = rasterCanvasSize(widthPx, heightPx, dpi);
      const canvas = createCanvas();
      try {
        canvas.width = size.width;
        canvas.height = size.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Could not draw the page image');
        try {
          paint(ctx, image, size.width, size.height);
          if (!sheetHasInk(ctx, size.width, size.height)) {
            await nextFrame();
            if (signal?.aborted) throw abortError();
            paint(ctx, image, size.width, size.height);
            if (!sheetHasInk(ctx, size.width, size.height)) throw blankError();
          }
          const blob = await canvasToPng(canvas);
          images.push({
            url: createObjectURL(blob),
            widthPt: (widthPx * PT_PER_INCH) / CSS_PX_PER_INCH,
            heightPt: (heightPx * PT_PER_INCH) / CSS_PX_PER_INCH,
          });
        } catch (err) {
          throw isSecurityError(err) ? taintedError(err) : err;
        }
      } finally {
        // Release the backing store now, not at GC: never N live canvases.
        canvas.width = 0;
        canvas.height = 0;
      }
      onProgress?.(n + 1, total);
    }
    if (signal?.aborted) throw abortError();
    return images;
  } catch (err) {
    for (const img of images) revokeObjectURL(img.url);
    throw err;
  }
}
