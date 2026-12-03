import { describe, it, expect } from 'vitest';
import { cropFromRaster } from './cropLogic';

function blank(w: number, h: number): Uint8ClampedArray {
  return new Uint8ClampedArray(w * h * 4).fill(255);
}
function setPx(r: Uint8ClampedArray, w: number, x: number, y: number, v: number) {
  const i = (y * w + x) * 4;
  r[i] = v;
  r[i + 1] = v;
  r[i + 2] = v;
}

describe('cropFromRaster', () => {
  it('black rectangle at (10,10)-(20,20) in 100x100: trims scaled x2 minus 20 pt padding, floored at 0', () => {
    const r = blank(100, 100);
    for (let y = 10; y <= 20; y++) for (let x = 10; x <= 20; x++) setPx(r, 100, x, y, 0);
    expect(cropFromRaster(r, 100, 100)).toEqual({ top: 0, bottom: 138, left: 0, right: 138 });
  });

  it('all white: zero trims, not null', () => {
    expect(cropFromRaster(blank(100, 100), 100, 100)).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
  });

  it('a lone grey pixel at 249 counts as content; 250 does not', () => {
    const a = blank(100, 100);
    setPx(a, 100, 40, 40, 249);
    expect(cropFromRaster(a, 100, 100)).toEqual({ top: 60, bottom: 98, left: 60, right: 98 });
    const b = blank(100, 100);
    setPx(b, 100, 40, 40, 250);
    expect(cropFromRaster(b, 100, 100)).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
  });

  it('content only in a column the 4-pixel stride skips is still found by the orthogonal scan', () => {
    const r = blank(100, 100);
    // x=41 is skipped by the row scans (top/bottom stay 0, as in Python); the column scans sample y=40,44 and hit it
    for (let y = 40; y <= 44; y++) setPx(r, 100, 41, y, 0);
    expect(cropFromRaster(r, 100, 100)).toEqual({ top: 0, bottom: 0, left: 62, right: 96 });
  });

  it('rounds to one decimal', () => {
    const r = blank(100, 100);
    setPx(r, 100, 40, 40, 0);
    expect(cropFromRaster(r, 100, 100, { threshold: 250, step: 4, scale: 2.07, padding: 20 }).left).toBe(62.8);
  });
});
