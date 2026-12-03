// Mirrors MusicForgeTests/BarstockLineFitTests.swift (#129 fit ladder) so the
// two ports keep identical semantics, plus web-specific per-slot-width cases.
import { describe, it, expect } from 'vitest';
import { fitLyricLine } from './barstockLineFit';

const slot = (fragmentWidth: number, slotWidth: number, charCount = 10) =>
  ({ fragmentWidth, slotWidth, charCount });

describe('fitLyricLine', () => {
  it('everything fits: natural', () => {
    const fit = fitLyricLine([slot(80, 120), slot(100, 120), slot(60, 120)]);
    expect(fit).toEqual({ mode: 'natural', scale: 1 });
  });

  it('mild overflow: uniform shrink to exactly fit the widest fragment', () => {
    // widest 150 into 120 -> scale 0.8
    const fit = fitLyricLine([slot(90, 120), slot(150, 120)]);
    expect(fit.mode).toBe('scaled');
    expect(fit.scale).toBeCloseTo(0.8);
  });

  it('shrink floor is 0.6 — never smaller', () => {
    // widest 250 into 120 would need 0.48; at the 0.6 floor overflow is
    // 250*0.6-120 = 30 > allowance (4 chars * 25 * 0.6 with charCount 40
    // -> charWidth 6.25 -> 15) -> wrap rather than lose words.
    const fit = fitLyricLine([slot(250, 120, 40)]);
    expect(fit).toEqual({ mode: 'scaledWrapped', scale: 0.6 });
  });

  it('small residual overflow at the floor: clip the tail', () => {
    // widest 210 into 120: needs 0.57 < floor; at 0.6 overflow is 6.
    // Allowance: charWidth 210/20=10.5 -> 4*10.5*0.6 = 25.2 >= 6 -> clip.
    const fit = fitLyricLine([slot(210, 120, 20)]);
    expect(fit).toEqual({ mode: 'scaledClipped', scale: 0.6 });
  });

  it('empty and zero-width slots are natural', () => {
    expect(fitLyricLine([])).toEqual({ mode: 'natural', scale: 1 });
    expect(fitLyricLine([slot(0, 120), slot(0, 120)])).toEqual({ mode: 'natural', scale: 1 });
    expect(fitLyricLine([slot(100, 0)])).toEqual({ mode: 'natural', scale: 1 });
  });

  it('per-slot widths: the worst pair drives the whole line', () => {
    // Slot A comfortably fits; slot B needs 120/160 = 0.75.
    const fit = fitLyricLine([slot(100, 200), slot(160, 120)]);
    expect(fit.mode).toBe('scaled');
    expect(fit.scale).toBeCloseTo(0.75);
  });

  it('scale is relative to each fragment/slot pair, not the widest fragment', () => {
    // Wider fragment in a wide slot (fits); shorter fragment in a tiny slot
    // (ratio 2 -> would need 0.5 < floor; overflow at floor 60*0.6-30=6,
    // allowance 4*(60/6)*0.6=24 -> clip).
    const fit = fitLyricLine([slot(180, 200, 30), slot(60, 30, 6)]);
    expect(fit).toEqual({ mode: 'scaledClipped', scale: 0.6 });
  });
});
