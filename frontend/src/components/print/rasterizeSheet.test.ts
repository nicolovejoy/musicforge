// @vitest-environment happy-dom
//
// #856: rasterizeElements draws each sheet to a canvas through an SVG
// <foreignObject> image, turns it into a PNG object URL and releases the
// canvas before the next. The browser's drawing is the e2e spec's job
// (e2e/barstock-raster.spec.ts); here the canvas and image are stand-ins.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  RASTER_BLANK_ERROR,
  RASTER_LOAD_ERROR,
  RASTER_LOAD_TIMEOUT_MS,
  RASTER_TAINTED_ERROR,
  inheritedLineHeight,
  inkSampleRows,
  pixelsHaveInk,
  rasterCanvasSize,
  rasterizeElements,
  sheetStyleText,
  sheetSvgMarkup,
  standaloneClone,
} from './rasterizeSheet';
import { MAX_PRINT_CANVAS_PIXELS } from './printSurfaceLogic';

interface FakeCanvas {
  width: number;
  height: number;
  draws: number;
  rowsRead: number[];
  getContext: () => unknown;
  toBlob: (cb: (b: Blob | null) => void, type?: string) => void;
}

/**
 * `blankDraws`: how many draws come out blank (paper only) before one shows
 * the sheet. `taint`: toBlob throws a SecurityError. `inkRows`: which rows a
 * drawn sheet has ink on (default every row); the rest is paper.
 * `paper`: the paper's channel value (255 white; 249 is the screen's cream).
 */
function canvasFactory(opts: { blankDraws?: number; taint?: boolean; inkRows?: (y: number) => boolean; paper?: number } = {}) {
  const made: FakeCanvas[] = [];
  const liveAtCreate: number[] = [];
  let blankLeft = opts.blankDraws ?? 0;
  const create = () => {
    liveAtCreate.push(made.filter(c => c.width > 0 || c.height > 0).length);
    let drawnInk = false;
    const c: FakeCanvas = {
      width: 0,
      height: 0,
      draws: 0,
      rowsRead: [],
      getContext: () => ({
        fillStyle: '',
        fillRect: () => { drawnInk = false; },
        drawImage: () => {
          c.draws += 1;
          if (blankLeft > 0) blankLeft -= 1;
          else drawnInk = true;
        },
        getImageData: (_x: number, y: number, w: number) => {
          c.rowsRead.push(y);
          const ink = drawnInk && (opts.inkRows?.(y) ?? true);
          return { data: new Uint8ClampedArray(w * 4).fill(ink ? 40 : opts.paper ?? 255) };
        },
      }),
      toBlob(cb) {
        if (opts.taint) throw new DOMException('tainted', 'SecurityError');
        cb(new Blob(['png'], { type: 'image/png' }));
      },
    };
    made.push(c);
    return c as unknown as HTMLCanvasElement;
  };
  return { create, made, liveAtCreate };
}

function sheet(width = 1056, height = 816): HTMLElement {
  const el = document.createElement('div');
  el.className = 'sb-sheet sbv-page';
  el.innerHTML = '<div class="sb-sheet-inner"><h1>Title &amp; more</h1></div>';
  Object.defineProperty(el, 'offsetWidth', { value: width });
  Object.defineProperty(el, 'offsetHeight', { value: height });
  document.body.appendChild(el);
  return el;
}

let urlCount = 0;
const createObjectURL = vi.fn(() => `blob:sheet-${++urlCount}`);
const revokeObjectURL = vi.fn();
const loadImage = vi.fn(async () => ({}) as CanvasImageSource);
const nextFrame = vi.fn(async () => {});
const base = { createObjectURL, revokeObjectURL, loadImage, nextFrame, styleText: () => '.sb-sheet { color: #17130f; }' };

beforeEach(() => {
  urlCount = 0;
  vi.clearAllMocks();
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.useRealTimers();
});

describe('rasterizeElements', () => {
  it('draws each sheet at the dpi, reports progress, and sizes each image in points', async () => {
    const canvases = canvasFactory();
    const progress: [number, number][] = [];
    const images = await rasterizeElements([sheet(), sheet(816, 1056)], {
      ...base,
      dpi: 192,
      createCanvas: canvases.create,
      onProgress: (d, t) => progress.push([d, t]),
    });
    expect(progress).toEqual([[0, 2], [1, 2], [2, 2]]);
    expect(images).toEqual([
      { url: 'blob:sheet-1', widthPt: 792, heightPt: 612 },
      { url: 'blob:sheet-2', widthPt: 612, heightPt: 792 },
    ]);
    // A data: URL, never a blob: one (Safari refuses blob SVG images in canvases).
    expect(loadImage.mock.calls.map(c => (c as unknown as [string])[0].slice(0, 32))).toEqual([
      'data:image/svg+xml;charset=utf-8',
      'data:image/svg+xml;charset=utf-8',
    ]);
  });

  it('keeps one canvas alive at a time and frees each one', async () => {
    const canvases = canvasFactory();
    await rasterizeElements([sheet(), sheet(), sheet()], { ...base, dpi: 200, createCanvas: canvases.create });
    expect(canvases.liveAtCreate).toEqual([0, 0, 0]);
    for (const c of canvases.made) expect([c.width, c.height]).toEqual([0, 0]);
  });

  it('redraws once after a frame when the first draw comes out blank (WebKit)', async () => {
    const canvases = canvasFactory({ blankDraws: 1 });
    await rasterizeElements([sheet()], { ...base, dpi: 200, createCanvas: canvases.create });
    expect(nextFrame).toHaveBeenCalledTimes(1);
    expect(canvases.made[0].draws).toBe(2);
  });

  // White paper (the print's, #856) reads like a blank draw to a "not pure
  // white" test, so the check looks for ink, down the whole sheet.
  it('treats paper with no ink as blank, white or cream, and redraws once', async () => {
    for (const paper of [255, 249]) {
      nextFrame.mockClear();
      const canvases = canvasFactory({ blankDraws: 1, paper });
      await rasterizeElements([sheet()], { ...base, dpi: 200, createCanvas: canvases.create });
      expect(nextFrame).toHaveBeenCalledTimes(1);
      expect(canvases.made[0].draws).toBe(2);
    }
  });

  it('finds a sheet whose only ink is a title near the top: no retry', async () => {
    // 1700 x 2200 at 200 dpi; ink on rows 100 to 160 only (a title), none mid-sheet.
    const canvases = canvasFactory({ inkRows: y => y >= 100 && y < 160 });
    await rasterizeElements([sheet(816, 1056)], { ...base, dpi: 200, createCanvas: canvases.create });
    expect(nextFrame).not.toHaveBeenCalled();
    expect(canvases.made[0].draws).toBe(1);
  });

  it('does not wait a frame when the first draw shows the sheet', async () => {
    const canvases = canvasFactory();
    await rasterizeElements([sheet()], { ...base, dpi: 200, createCanvas: canvases.create });
    expect(nextFrame).not.toHaveBeenCalled();
  });

  it('rejects a tainted canvas with a named error and revokes what it made', async () => {
    let n = 0;
    const good = canvasFactory();
    const tainted = canvasFactory({ taint: true });
    const create = () => (n++ === 0 ? good.create() : tainted.create());
    const err = await rasterizeElements([sheet(), sheet()], { ...base, dpi: 200, createCanvas: create }).then(() => new Error("resolved"), (e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe(RASTER_TAINTED_ERROR);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:sheet-1');
    expect(tainted.made[0].width).toBe(0);
  });

  it('stops on an abort during the blank-draw wait, without encoding the sheet', async () => {
    const controller = new AbortController();
    const canvases = canvasFactory({ blankDraws: 1 });
    const err = await rasterizeElements([sheet()], {
      ...base,
      dpi: 200,
      createCanvas: canvases.create,
      signal: controller.signal,
      nextFrame: async () => { controller.abort(); },
    }).then(() => new Error('resolved'), (e: unknown) => e as Error);
    expect(err.name).toBe('AbortError');
    expect(canvases.made[0].draws).toBe(1);
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(canvases.made[0].width).toBe(0);
  });

  it('rejects an image that will not decode with a named error and revokes what it made', async () => {
    const canvases = canvasFactory();
    let n = 0;
    const failing = vi.fn(async () => {
      if (n++ === 1) throw new DOMException('The source image cannot be decoded.', 'EncodingError');
      return {} as CanvasImageSource;
    });
    const err = await rasterizeElements([sheet(), sheet()], { ...base, loadImage: failing, dpi: 200, createCanvas: canvases.create })
      .then(() => new Error('resolved'), (e: unknown) => e as Error);
    expect(err.name).toBe(RASTER_LOAD_ERROR);
    expect(err.message).toMatch(/cannot be decoded/);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:sheet-1');
  });

  // #856 review: a sheet still paper-only after the retry would print a
  // blank sheet with no word to the reader. Every BarStock sheet has ink.
  it('rejects a sheet still blank after the one retry with a named error, encoding nothing and revoking what it made', async () => {
    let n = 0;
    const good = canvasFactory();
    const blank = canvasFactory({ blankDraws: 2 });
    const create = () => (n++ === 0 ? good.create() : blank.create());
    const err = await rasterizeElements([sheet(), sheet()], { ...base, dpi: 200, createCanvas: create })
      .then(() => new Error('resolved'), (e: unknown) => e as Error);
    expect(err.name).toBe(RASTER_BLANK_ERROR);
    expect(blank.made[0].draws).toBe(2);
    expect(nextFrame).toHaveBeenCalledTimes(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:sheet-1');
    expect(blank.made[0].width).toBe(0);
  });

  // #856 review: WebKit's decode() has no time limit of its own. A sheet
  // image that never loads fails the print after RASTER_LOAD_TIMEOUT_MS,
  // instead of leaving "Preparing…" up for good.
  it('rejects an image that never loads after the time limit with the load error, and revokes what it made', async () => {
    vi.useFakeTimers();
    const canvases = canvasFactory();
    let n = 0;
    const stuck = vi.fn(() => (n++ === 0 ? Promise.resolve({} as CanvasImageSource) : new Promise<CanvasImageSource>(() => {})));
    let settled = false;
    const result = rasterizeElements([sheet(), sheet()], { ...base, loadImage: stuck, dpi: 200, createCanvas: canvases.create })
      .then(() => new Error('resolved'), (e: unknown) => e as Error)
      .finally(() => { settled = true; });
    expect(RASTER_LOAD_TIMEOUT_MS).toBe(10_000);
    await vi.advanceTimersByTimeAsync(RASTER_LOAD_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const err = await result;
    expect(err.name).toBe(RASTER_LOAD_ERROR);
    expect(err.message).toMatch(/10 s/);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:sheet-1');
    expect(canvases.made).toHaveLength(1);
  });

  it('leaves no load timer behind when the images load', async () => {
    vi.useFakeTimers();
    const canvases = canvasFactory();
    await rasterizeElements([sheet(), sheet()], { ...base, dpi: 200, createCanvas: canvases.create });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops at once on an abort while an image is loading', async () => {
    const controller = new AbortController();
    const canvases = canvasFactory();
    const stuck = vi.fn(() => {
      queueMicrotask(() => controller.abort());
      return new Promise<CanvasImageSource>(() => {});
    });
    const err = await rasterizeElements([sheet()], {
      ...base,
      loadImage: stuck,
      dpi: 200,
      createCanvas: canvases.create,
      signal: controller.signal,
    }).then(() => new Error('resolved'), (e: unknown) => e as Error);
    expect(err.name).toBe('AbortError');
    expect(canvases.made).toHaveLength(0);
  });

  it('stops on abort and revokes the images already made', async () => {
    const controller = new AbortController();
    const canvases = canvasFactory();
    const err = await rasterizeElements([sheet(), sheet()], {
      ...base,
      dpi: 200,
      createCanvas: canvases.create,
      signal: controller.signal,
      onProgress: d => { if (d === 1) controller.abort(); },
    }).then(() => new Error("resolved"), (e: unknown) => e as Error);
    expect(err.name).toBe('AbortError');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:sheet-1');
    expect(canvases.made).toHaveLength(1);
  });
});

describe('the ink check', () => {
  it('counts a pixel as ink when any channel is below 207', () => {
    const px = (r: number, g: number, b: number) => new Uint8ClampedArray([r, g, b, 255]);
    expect(pixelsHaveInk(px(255, 255, 255))).toBe(false);
    expect(pixelsHaveInk(px(255, 253, 249))).toBe(false); // the screen's cream paper
    expect(pixelsHaveInk(px(210, 210, 210))).toBe(false); // faint anti-aliasing
    expect(pixelsHaveInk(px(206, 255, 255))).toBe(true);
    expect(pixelsHaveInk(px(23, 19, 15))).toBe(true);
  });

  it('samples rows down the whole sheet, at most 128, never the same row twice', () => {
    const rows = inkSampleRows(2200);
    expect(rows.length).toBeLessThanOrEqual(128);
    expect(rows.length).toBeGreaterThan(64);
    expect(new Set(rows).size).toBe(rows.length);
    expect(rows[0]).toBeLessThan(20);
    expect(rows[rows.length - 1]).toBeGreaterThan(2180);
    expect(Math.max(...rows.slice(1).map((r, i) => r - rows[i]))).toBeLessThanOrEqual(18);
    expect(inkSampleRows(3)).toEqual([0, 1, 2]);
  });
});

// #862: the clone's line height. A unitless line height (Tailwind's
// preflight 1.5 on <html>) must stay a ratio, so each child scales it with
// its own font size; a px one stays that length. happy-dom does not resolve
// a computed line height to px, so the browser's answer is stood in: the
// inherited value, a ratio times the element's own font size.
describe('inheritedLineHeight', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  /** The line height `el` (20px type) computes under an inherited `lineHeight`, and the probe child's (100px type). */
  const inherited = (lineHeight: string) => {
    vi.stubGlobal('getComputedStyle', (node: HTMLElement) => {
      const fontSize = parseFloat(node.style.fontSize);
      const ratio = Number(lineHeight);
      return { lineHeight: Number.isFinite(ratio) ? `${fontSize * ratio}px` : lineHeight };
    });
    const el = document.createElement('div');
    el.style.fontSize = '20px';
    return { value: inheritedLineHeight(el), childrenAfter: el.childNodes.length };
  };

  it('keeps an inherited ratio a ratio: 30px at 20px type, 150px at 100px', () => {
    expect(inherited('1.5')).toEqual({ value: '1.5', childrenAfter: 0 });
  });

  it('keeps an inherited length that length', () => {
    expect(inherited('24px')).toEqual({ value: '24px', childrenAfter: 0 });
  });

  it('is normal where nothing sets it', () => {
    expect(inherited('normal').value).toBe('normal');
  });

  it("keeps the element's own value when the probe reads as no number", () => {
    vi.stubGlobal('getComputedStyle', (node: HTMLElement) => ({ lineHeight: node.style.fontSize === '20px' ? '30px' : '' }));
    const el = document.createElement('div');
    el.style.fontSize = '20px';
    expect(inheritedLineHeight(el)).toBe('30px');
    expect(el.childNodes.length).toBe(0);
  });
});

describe('rasterCanvasSize', () => {
  it('scales css px by dpi / 96', () => {
    expect(rasterCanvasSize(816, 1056, 200)).toEqual({ width: 1700, height: 2200 });
  });

  it('shrinks a sheet that would pass the canvas pixel cap', () => {
    const { width, height } = rasterCanvasSize(4000, 4000, 400);
    expect(width * height).toBeLessThanOrEqual(MAX_PRINT_CANVAS_PIXELS);
    expect(width).toBe(height);
  });
});

describe('the SVG image', () => {
  it('undoes the viewer placement and pins the unit on the clone, leaving the live sheet alone', () => {
    const el = sheet();
    el.style.setProperty('--sbv-scale', '0.9');
    const clone = standaloneClone(el, 1056, 816);
    expect(clone.style.getPropertyValue('--sb-unit')).toBe('8.16px');
    expect(clone.style.getPropertyValue('--sbv-scale')).toBe('0.9');
    expect(clone.style.transform).toBe('none');
    expect(clone.style.width).toBe('1056px');
    expect(clone.className).toBe('sb-sheet sbv-page');
    expect(el.style.transform).toBe('');
    expect(el.querySelectorAll('span')).toHaveLength(0);
  });

  it('keeps a pinned unit (a non-letter page)', () => {
    const el = sheet();
    el.style.setProperty('--sb-unit', '9px');
    expect(standaloneClone(el, 1056, 816).style.getPropertyValue('--sb-unit')).toBe('9px');
  });

  // XML 1.0 forbids C0 controls but tab, LF and CR: one in a lyric (a paste
  // from elsewhere) made the SVG ill-formed and the image would not load.
  it('drops the control characters XML forbids from the clone\'s text, leaving the live sheet alone', () => {
    const el = sheet();
    el.querySelector('h1')!.textContent = 'Bell\u0007 tab\there\u000B\nnext\u001F';
    const clone = standaloneClone(el, 1056, 816);
    expect(clone.querySelector('h1')!.textContent).toBe('Bell tab\there\nnext');
    expect(el.querySelector('h1')!.textContent).toContain('\u0007');
  });

  it('wraps the clone and the styles as XHTML in a foreignObject the size of the sheet', () => {
    const el = sheet();
    const svg = sheetSvgMarkup(standaloneClone(el, 1056, 816), '.a > .b { color: red; }', 1056, 816);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="1056" height="816">')).toBe(true);
    expect(svg).toContain('<foreignObject');
    expect(svg).toContain('xmlns="http://www.w3.org/1999/xhtml"');
    expect(svg).toContain('.a > .b { color: red; }');
    expect(svg).toContain('Title &amp; more');
    expect(el.parentElement).toBe(document.body);
  });

  it('drops @font-face rules from the carried styles', () => {
    const style = document.createElement('style');
    style.textContent = '@font-face { font-family: X; src: url(x.woff2); } .sb-sheet { color: red; }';
    document.head.appendChild(style);
    const css = sheetStyleText(document);
    style.remove();
    expect(css).not.toContain('@font-face');
    expect(css).toContain('.sb-sheet');
  });
});
