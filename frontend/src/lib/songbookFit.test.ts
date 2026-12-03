import { describe, it, expect } from 'vitest';
import * as songbookFit from './songbookFit';
import { chooseSongbookFit, keepSectionsWhole } from './songbookFit';
import type { PaginationBlock } from './printPagination';

describe('chooseSongbookFit', () => {
  // A two-column page whose columns are 1000px tall.
  const column = 1000;

  it('picks the largest (index 0, 100%) step when its blocks pack into the page\'s columns', () => {
    const result = chooseSongbookFit([[500, 400, 450, 450], [400, 300, 350, 350], [300, 250, 280, 280]], column, 2);
    expect(result).toEqual({ scaleIndex: 0, overflows: false });
  });

  it('steps down to a smaller size when the full-size step needs more columns than the page has', () => {
    const result = chooseSongbookFit([[600, 600, 600], [450, 450, 450], [380, 380, 380]], column, 2);
    expect(result).toEqual({ scaleIndex: 1, overflows: false });
  });

  // #864: no safety margin. Blocks that fill both columns to the pixel fit.
  it('fits blocks that fill every column exactly, with no safety margin held back', () => {
    const result = chooseSongbookFit([[500, 500, 600, 400], [400, 400, 400, 400], [300, 300, 300, 300]], column, 2);
    expect(result).toEqual({ scaleIndex: 0, overflows: false });
    expect('SONGBOOK_CAPACITY_SAFETY_MARGIN' in songbookFit).toBe(false);
  });

  // #864: a page holds whole blocks per column, not a linear total. Three
  // 460px blocks total 1380, under two 906px columns (1812), yet only two of
  // them fit, one per column.
  it('steps down when the total fits the page but whole blocks do not pack into its columns', () => {
    const result = chooseSongbookFit([[460, 460, 460], [300, 300, 300], [250, 250, 250]], 906, 2);
    expect(result).toEqual({ scaleIndex: 1, overflows: false });
  });

  it('honours the page\'s column count', () => {
    const heights = [[600, 600, 600], [500, 500, 500], [400, 400, 400]];
    expect(chooseSongbookFit(heights, column, 3)).toEqual({ scaleIndex: 0, overflows: false });
    expect(chooseSongbookFit(heights, column, 1)).toEqual({ scaleIndex: 2, overflows: true });
  });

  // #869: a label kept with its first line across a column break (the
  // slug's `break-after: avoid`) can be what spills a step; the fit counts it.
  it('counts a label kept with its line across a column break', () => {
    // Step 0: 600 + label 300 fill column 1, the 500 line goes to column 2
    // greedy (fits); carried, label + line = 800 leaves no room for the 400.
    const heights = [[600, 300, 500, 400], [500, 250, 400, 300], [400, 200, 300, 250]];
    expect(chooseSongbookFit(heights, column, 2)).toEqual({ scaleIndex: 0, overflows: false });
    expect(chooseSongbookFit(heights, column, 2, [false, true, false, false])).toEqual({ scaleIndex: 1, overflows: false });
  });

  // 2026-11-03 ("softer is good"): whole sections never cost a step, so
  // the fit packs sections split.
  it('packs sections split: keeping them whole never steps the type down', () => {
    const heights = [[500, 100, 300, 300, 100, 500], [400, 80, 240, 240, 80, 400], [300, 60, 200, 200, 60, 300]];
    const labels = [false, true, false, false, true, false];
    expect(chooseSongbookFit(heights, column, 2, labels)).toEqual({ scaleIndex: 0, overflows: false });
  });

  it('reports overflow and falls back to the smallest step when nothing fits', () => {
    const result = chooseSongbookFit([[900, 900, 900], [800, 800, 800], [700, 700, 700]], column, 2);
    expect(result).toEqual({ scaleIndex: 2, overflows: true });
  });
});

// 2026-11-03 ("softer is good"): sections stay whole only when that costs no
// page; else they split, each label kept with its first line.
describe('keepSectionsWhole', () => {
  const pb = (heights: number[], labels: number[]): PaginationBlock[] =>
    heights.map((height, i) => ({ height, keepWithNext: labels.includes(i), preferBreakBefore: labels.includes(i) }));

  it('keeps sections whole when the page still fits', () => {
    // 400, then sections 560 and 480: column 1 holds 400 + 560, column 2 480.
    expect(keepSectionsWhole(pb([400, 80, 240, 240, 80, 400], [1, 4]), 1000, { columns: 2 }, 1)).toBe(true);
  });

  it('falls back to splitting when whole sections would spill a one-page fit', () => {
    // 500, then sections 700 and 600: whole, section 1 takes column 2 and
    // section 2 needs a third column. Split, it is one page.
    expect(keepSectionsWhole(pb([500, 100, 300, 300, 100, 500], [1, 4]), 1000, { columns: 2 }, 1)).toBe(false);
  });

  it('paginated: falls back when whole sections add a page', () => {
    // Split: one page. Whole: section 1 takes column 2, section 2 page 2.
    expect(keepSectionsWhole(pb([60, 10, 30, 30, 30, 10, 20], [1, 5]), 100, { columns: 2 })).toBe(false);
  });

  it('paginated: keeps sections whole when the page count is the same', () => {
    // Split: [60, 10, 30] [30, 30, 10, 20] | [50, 50]. Whole: [60]
    // [10, 30, 30, 30] | [10, 20] [50, 50]. Two pages either way.
    expect(keepSectionsWhole(pb([60, 10, 30, 30, 30, 10, 20, 50, 50], [1, 5, 7]), 100, { columns: 2 })).toBe(true);
  });
});
