import { describe, it, expect } from 'vitest';
import { paginateBlocks, wholeSectionEnds, type PaginationBlock } from './printPagination';

function blocks(heights: number[], keepWithNextIdx: number[] = []): PaginationBlock[] {
  return heights.map((height, i) => ({ height, keepWithNext: keepWithNextIdx.includes(i) }));
}

describe('paginateBlocks', () => {
  it('returns a single empty page for no blocks', () => {
    expect(paginateBlocks([], [100])).toEqual([[]]);
  });

  it('packs everything onto one page when it fits the budget', () => {
    const pages = paginateBlocks(blocks([10, 20, 30]), [100]);
    expect(pages).toEqual([[0, 1, 2]]);
  });

  it('splits onto a new page once the budget is exceeded', () => {
    const pages = paginateBlocks(blocks([40, 40, 40]), [100]);
    // 40+40=80 fits, +40 more would be 120 > 100 -> new page
    expect(pages).toEqual([[0, 1], [2]]);
  });

  it('reuses the last budget entry once the budgets array is exhausted', () => {
    const pages = paginateBlocks(blocks([50, 50, 50, 50, 50]), [60, 100]);
    // page0 budget 60: only one 50 fits (two would be 100 > 60)
    // page1+ budget 100 (repeats): two 50s fit per page
    expect(pages).toEqual([[0], [1, 2], [3, 4]]);
  });

  it('always places an oversized single block alone rather than dropping it', () => {
    const pages = paginateBlocks(blocks([500, 10]), [100]);
    expect(pages).toEqual([[0], [1]]);
  });

  it('never strands a keepWithNext block alone at the end of a page', () => {
    // block0(80) + label(10) fits the page (90<=100); block2(15) would push
    // it to 105>100 so the fill stops there with the label last. The orphan
    // guard defers just the label to the next page, where it fits fine
    // alongside block2 (10+15=25).
    const pages = paginateBlocks(blocks([80, 10, 15], [1]), [100]);
    expect(pages).toEqual([[0], [1, 2]]);
  });

  it('leaves a keepWithNext block in place when it is genuinely the last block overall', () => {
    const pages = paginateBlocks(blocks([10, 10], [1]), [100]);
    expect(pages).toEqual([[0, 1]]);
  });
});

describe('paginateBlocks — section-boundary preference (#258 round 3)', () => {
  // Two sections: label(5) + 3 rows(20) each. Labels are both keepWithNext
  // and preferBreakBefore, matching the songbook caller.
  function twoSections(): PaginationBlock[] {
    return [5, 20, 20, 20, 5, 20, 20, 20].map((height, i) => ({
      height,
      keepWithNext: i === 0 || i === 4,
      preferBreakBefore: i === 0 || i === 4,
    }));
  }

  it('backtracks a mid-section split to the section boundary within tolerance', () => {
    // Budget 100 fills through the second label and its first row (total 90),
    // splitting section 2 after one row. Moving the partial section (label 5
    // + row 20 = 25) fits 0.3 * 100, so the split backs up to the boundary.
    const pages = paginateBlocks(twoSections(), [100], { preferredBreakTolerance: 0.3 });
    expect(pages).toEqual([[0, 1, 2, 3], [4, 5, 6, 7]]);
  });

  it('keeps the mid-section split when the backtrack would exceed tolerance', () => {
    // Same shape, tolerance 0.2: the moved run (25) exceeds 20, so the page
    // keeps its greedy fill and section 2 splits mid-section.
    const pages = paginateBlocks(twoSections(), [100], { preferredBreakTolerance: 0.2 });
    expect(pages).toEqual([[0, 1, 2, 3, 4, 5], [6, 7]]);
  });

  it('is off by default — no opts reproduces the greedy split', () => {
    const pages = paginateBlocks(twoSections(), [100]);
    expect(pages).toEqual([[0, 1, 2, 3, 4, 5], [6, 7]]);
  });

  it('never backtracks past the start of the page (single oversized section splits mid-section)', () => {
    // One section taller than a page: its label opens the page, so there is
    // no in-page boundary to back up to — the section must split rather than
    // loop or emit an empty page.
    const oversized: PaginationBlock[] = [5, 50, 50, 50].map((height, i) => ({
      height,
      keepWithNext: i === 0,
      preferBreakBefore: i === 0,
    }));
    const pages = paginateBlocks(oversized, [100], { preferredBreakTolerance: 0.3 });
    expect(pages).toEqual([[0, 1], [2, 3]]);
  });

  it('still applies the orphan guard when the boundary run exceeds tolerance', () => {
    // Page fills with exactly the second label last (80 + 5 = 85 <= 90;
    // next row would overflow). Tolerance too small to move the whole
    // preceding run is irrelevant here — the label itself must still not
    // strand at the page bottom.
    const b: PaginationBlock[] = [80, 5, 20].map((height, i) => ({
      height,
      keepWithNext: i === 1,
      preferBreakBefore: i === 1,
    }));
    const pages = paginateBlocks(b, [90], { preferredBreakTolerance: 0.02 });
    expect(pages).toEqual([[0], [1, 2]]);
  });
});

// #864: the songbook page is two (or three) columns the browser fills with
// whole blocks (`break-inside: avoid`). `budgets` is then one column's height
// and a page holds `columns` of them, filled in order.
describe('paginateBlocks — columns (#864)', () => {
  it('a page holds `columns` column budgets, each filled in order', () => {
    const pages = paginateBlocks(blocks([60, 60, 60, 60, 60]), [100], { columns: 2 });
    // One 60 per column (two would be 120 > 100): two per page.
    expect(pages).toEqual([[0, 1], [2, 3], [4]]);
  });

  it('fills columns with whole blocks, not one linear page budget', () => {
    // 70 + 70 + 50 = 190 fits a 200px linear budget, but 70 and 70 take a
    // column each and 50 does not fit beside either.
    expect(paginateBlocks(blocks([70, 70, 50]), [100], { columns: 2 })).toEqual([[0, 1], [2]]);
    expect(paginateBlocks(blocks([50, 50, 70, 30]), [100], { columns: 2 })).toEqual([[0, 1, 2, 3]]);
  });

  it('columns: 1 is the single-budget behaviour', () => {
    expect(paginateBlocks(blocks([40, 40, 40]), [100], { columns: 1 })).toEqual(paginateBlocks(blocks([40, 40, 40]), [100]));
  });

  it('places an oversized block alone in its column and nothing goes missing', () => {
    expect(paginateBlocks(blocks([500, 10, 10]), [100], { columns: 2 })).toEqual([[0, 1, 2]]);
    expect(paginateBlocks(blocks([10, 500, 10]), [100], { columns: 2 })).toEqual([[0, 1], [2]]);
  });

  it('a zero column budget still makes progress: one block per column, every block placed', () => {
    // A layout with no geometry yet (or a test DOM) reports a 0 budget.
    const pages = paginateBlocks(blocks([30, 30, 30, 30, 30]), [0], { columns: 2, preferredBreakTolerance: 0.3 });
    expect(pages).toEqual([[0, 1], [2, 3], [4]]);
    // Zero-height blocks (no layout at all) never overflow a zero budget: one page.
    expect(paginateBlocks(blocks([0, 0, 0]), [0], { columns: 2 })).toEqual([[0, 1, 2]]);
  });

  it('the section-boundary tolerance is a fraction of the whole page (every column)', () => {
    // Columns of 50: [5, 20, 20] and [20, 5, 20] fill page 1, splitting
    // section 2 after one row. The moved run (25) is over 0.3 of one column
    // (15) but within 0.3 of the page (30), so the split backs up.
    const b: PaginationBlock[] = [5, 20, 20, 20, 5, 20, 20, 20].map((height, i) => ({
      height,
      keepWithNext: i === 0 || i === 4,
      preferBreakBefore: i === 0 || i === 4,
    }));
    expect(paginateBlocks(b, [50], { columns: 2, preferredBreakTolerance: 0.3 })).toEqual([[0, 1, 2, 3], [4, 5, 6, 7]]);
  });

  // #869: the slug carries `break-after: avoid`, so the browser never leaves
  // it at a column's foot. The packing keeps it with its lines the same way.
  it('a label is never the last block in a column: it moves to the next column with its lines', () => {
    // Column 1 holds 60 + label 30 = 90; the label's first line (50) does
    // not fit beside them. Greedy, the label ends column 1 and all four fit
    // one page; kept with its line, column 2 is label + 50 = 80 and the 40
    // goes over.
    expect(paginateBlocks(blocks([60, 30, 50, 40], [1]), [100], { columns: 2 })).toEqual([[0, 1, 2], [3]]);
    // Not a label: nothing to carry, all four fit.
    expect(paginateBlocks(blocks([60, 30, 50, 40]), [100], { columns: 2 })).toEqual([[0, 1, 2, 3]]);
  });

  it('a label is not carried into a column that cannot hold it with its line', () => {
    // Label 30 + line 90 overflow any column: the line is an oversized
    // block, placed alone, and moving the label would only overflow more.
    expect(paginateBlocks(blocks([60, 30, 90], [1]), [100], { columns: 2 })).toEqual([[0, 1, 2]]);
  });

  // #869: the section-boundary backtrack is for a page the natural break
  // cut mid-section. A natural break already on a boundary moves nothing.
  it('a break already on a section boundary does not backtrack', () => {
    // Columns of 50 hold one section each (6 + 20 + 20 = 46); section 3's
    // label would make 52. Greedy already breaks on the boundary, so
    // section 2 (46, within 0.5 of the page) stays on page 1.
    const b: PaginationBlock[] = [6, 20, 20, 6, 20, 20, 6, 20].map((height, i) => ({
      height,
      keepWithNext: i % 3 === 0,
      preferBreakBefore: i % 3 === 0,
    }));
    expect(paginateBlocks(b, [50], { columns: 2, preferredBreakTolerance: 0.5 })).toEqual([[0, 1, 2, 3, 4, 5], [6, 7]]);
    // Single column, same rule: 92 + label 6 = 98 overflows 95.
    expect(paginateBlocks(b, [95], { preferredBreakTolerance: 0.5 })).toEqual([[0, 1, 2, 3, 4, 5], [6, 7]]);
  });
});

// 2026-11-03 (Nico, Monday on the iPad): a section that fits one column is
// never split across a column or page; it moves whole to the next column.
describe('paginateBlocks — whole sections', () => {
  it('a section that fits a column moves whole to the next column', () => {
    // Two labels: [label 10, 30, 30, 30] (100) and [label 10, 20] (30).
    // Column 1: 60 + section 1 (100) does not fit: section 1 takes column 2
    // whole, so section 2 goes to page 2. Without the rule, column 1 holds
    // 60 + label 10 + 30 and the verse runs on at the top of column 2.
    const b = blocks([60, 10, 30, 30, 30, 10, 20], [1, 5]);
    expect(paginateBlocks(b, [100], { columns: 2 })).toEqual([[0, 1, 2, 3, 4, 5, 6]]);
    expect(paginateBlocks(b, [100], { columns: 2, wholeSections: true })).toEqual([[0, 1, 2, 3, 4], [5, 6]]);
  });

  it('a section that fits a column is never split across a page', () => {
    // One column per page: 60 + section (label 10, 30, 30 = 70) overflows
    // 100; the whole section goes to page 2, not label + line.
    const b = blocks([60, 10, 30, 30], [1]);
    expect(paginateBlocks(b, [100])).toEqual([[0, 1, 2], [3]]);
    expect(paginateBlocks(b, [100], { wholeSections: true })).toEqual([[0], [1, 2, 3]]);
  });

  it('a section taller than a column still splits, its label kept with its first line', () => {
    // Section [label 10, 50, 50, 50] = 160 > 100: it splits. Column 1:
    // 30 + label 10 + 50 = 90; then 50, 50 in column 2.
    const b = blocks([30, 10, 50, 50, 50], [1]);
    expect(paginateBlocks(b, [100], { columns: 2, wholeSections: true })).toEqual([[0, 1, 2, 3, 4]]);
    // Column 1 too full for label + line (85 + 10 + 50): both move to
    // column 2 together (60), the next 50 to page 2.
    const c = blocks([85, 10, 50, 50, 50], [1]);
    expect(paginateBlocks(c, [100], { columns: 2, wholeSections: true })).toEqual([[0, 1, 2], [3, 4]]);
  });

  it('wholeSectionEnds marks the sections that fit one budget', () => {
    const b = blocks([5, 10, 30, 30, 10, 50, 50, 10, 20], [1, 4, 7]);
    // [1..4) = 70 fits, [4..7) = 110 does not, [7..9) = 30 fits.
    expect([...wholeSectionEnds(b, 100)]).toEqual([[1, 4], [7, 9]]);
    // Exactly the budget fits, as the packing's `<=`.
    expect([...wholeSectionEnds(b, 110)]).toEqual([[1, 4], [4, 7], [7, 9]]);
  });
});
