// #856: the decisions behind BarStock Print as page images that need no DOM.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { printSheetImageSize, settledWithin } from './barstockPrintLogic';
import { PRINT_DPI } from './printSurfaceLogic';

describe('printSheetImageSize', () => {
  // The sheet is the area inside the 0.5in page margin (printGeometry):
  // 7.5 x 10in, so 720 x 960 css px, drawn at PRINT_DPI / 96 per css px.
  it('draws a portrait sheet 1500 x 2000 and a landscape one 2000 x 1500 at 200 dpi', () => {
    expect(PRINT_DPI).toBe(200);
    expect(printSheetImageSize('portrait')).toEqual({ width: 1500, height: 2000 });
    expect(printSheetImageSize('landscape')).toEqual({ width: 2000, height: 1500 });
  });

  it('scales css px by dpi / 96', () => {
    expect(printSheetImageSize('portrait', 96)).toEqual({ width: 720, height: 960 });
    expect(printSheetImageSize('landscape', 192)).toEqual({ width: 1920, height: 1440 });
  });
});

describe('settledWithin', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('resolves when the promise does', async () => {
    await expect(settledWithin(Promise.resolve('x'), 3000)).resolves.toBeUndefined();
  });

  // WebKit's web font load has stalled under load (#856 spike): the sheet
  // uses system fonts only, so the wait is bounded and never fails the print.
  it('resolves after the bound when the promise never settles, and when it rejects', async () => {
    vi.useFakeTimers();
    let done = false;
    const p = settledWithin(new Promise(() => {}), 3000).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(2999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(done).toBe(true);
    await expect(settledWithin(Promise.reject(new Error('font')), 3000)).resolves.toBeUndefined();
  });

  it('resolves at once with nothing to wait on', async () => {
    await expect(settledWithin(undefined, 3000)).resolves.toBeUndefined();
  });
});
