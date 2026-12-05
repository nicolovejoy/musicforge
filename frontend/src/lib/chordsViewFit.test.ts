import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  CHORDS_FIT_HALF_ROW_GAIN,
  CHORDS_FIT_MIN_SQUEEZE,
  CHORDS_FIT_SAFETY,
  barSqueezes,
  barsPerRowAt,
  chooseChordsFit,
  fitMeasureWidth,
  squareDrawAt,
  type ChordsFitBlock,
} from './chordsViewFit';
import { paginateBlocks } from './printPagination';

// The real packing, except where a test replaces it.
vi.mock('./printPagination', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./printPagination')>();
  return { ...actual, paginateBlocks: vi.fn(actual.paginateBlocks) };
});

const row = (measures = 4, height = 40): ChordsFitBlock => ({ height, measures, keepWithNext: false });
const rows = (n: number, measures = 4, height = 40) => Array.from({ length: n }, () => row(measures, height));

describe('chooseChordsFit', () => {
  it('a short chart takes one column at the cap', () => {
    const fit = chooseChordsFit({ blocks: rows(8), measureWidth: 80, contentWidth: 731, columnBudget: 900, maxColumns: 2 });
    expect(fit).toEqual({ columns: 1, barsPerRow: 4, scale: 1.94, onePage: true });
  });

  it('a long chart takes two columns, limited by width', () => {
    const fit = chooseChordsFit({ blocks: rows(40), measureWidth: 80, contentWidth: 731, columnBudget: 900, maxColumns: 2 });
    expect(fit.columns).toBe(2);
    expect(fit.barsPerRow).toBe(4);
    expect(fit.scale).toBeCloseTo((731 / (2 * 320 + 35.904)) * 0.97, 2);
    expect(fit.onePage).toBe(true);
  });

  it('a phone with wide bars goes to two bars a row and pages', () => {
    const fit = chooseChordsFit({ blocks: rows(8, 4, 60), measureWidth: 120, contentWidth: 350, columnBudget: 700, maxColumns: 1 });
    expect(fit).toEqual({ columns: 1, barsPerRow: 2, scale: 0.97, onePage: false });
  });

  it('two bars a row on one page when that fits', () => {
    const fit = chooseChordsFit({ blocks: rows(4, 4, 60), measureWidth: 120, contentWidth: 350, columnBudget: 700, maxColumns: 1 });
    expect(fit).toMatchObject({ columns: 1, barsPerRow: 2, onePage: true });
    expect(fit.scale).toBeCloseTo((700 / 480) * 0.97, 2);
  });

  // Two columns of 100, bars so narrow that width never limits (widthScale
  // at two columns is 731 / (2 * 40 + 35.904) = 6.3, over the cap of 2).
  // One column cannot hold it: 200 * s <= 100 gives s = 0.5, under the
  // minimum 0.72. Blocks at scale 1: rows of 30, a label of 20, rows of 30:
  //   [30, 30, label 20, 30, 30, 30]  (200 in all).
  // Without keepWithNext the greedy fill puts 30, 30, 20 in column 1 (80;
  // the next 30 would make 110 * s) and 30, 30, 30 in column 2 (90 * s), so
  // it fits until 90 * s > 100: s = 100 / 90, times 0.97 = 1.0777, floored
  // to 1.077.
  // With the label kept with its next row, once 110 * s > 100 the label
  // moves to column 2 with its row: 20 + 30 + 30 + 30 = 110 * s in column 2,
  // which overflows. So it fits only while column 1 holds four blocks:
  // 110 * s <= 100, s = 100 / 110 = 0.9091, times 0.97 = 0.8818, floored to
  // 0.881.
  describe('a label kept with its row', () => {
    const blocks = (keepLabel: boolean): ChordsFitBlock[] => [
      row(4, 30), row(4, 30),
      { height: 20, measures: 0, keepWithNext: keepLabel },
      row(4, 30), row(4, 30), row(4, 30),
    ];
    const input = { measureWidth: 10, contentWidth: 731, columnBudget: 100, maxColumns: 2 };

    it('is not left at a column foot: the fit gets smaller', () => {
      const without = chooseChordsFit({ ...input, blocks: blocks(false) });
      const kept = chooseChordsFit({ ...input, blocks: blocks(true) });
      expect(without).toEqual({ columns: 2, barsPerRow: 4, scale: 1.077, onePage: true });
      expect(kept).toEqual({ columns: 2, barsPerRow: 4, scale: 0.881, onePage: true });
      expect(kept.scale).toBeLessThan(without.scale);
    });
  });

  // Rows of 4, 4, 4 and a last row of 2 bars: the widest row sets the bars per
  // row, so a short last row does not narrow it. Height 160 in all at scale 1
  // in one column of 900; widthScale 731 / 320 = 2.28, so the cap of 2 rules:
  // 2 * 0.97 = 1.94.
  it('a short last row does not change barsPerRow', () => {
    const blocks = [row(4), row(4), row(4), row(2)];
    const fit = chooseChordsFit({ blocks, measureWidth: 80, contentWidth: 731, columnBudget: 900, maxColumns: 1 });
    expect(fit).toEqual({ columns: 1, barsPerRow: 4, scale: 1.94, onePage: true });
  });

  // Four bars or two (#1087, fix round 1): one column 731 wide, bars 160
  // wide, so four bars a row are limited by width at 731 / 640 = 1.14219 and
  // two at 731 / 320 = 2.284 (over the cap of 2). At two bars a row each
  // four-bar row is twice as tall. Columns of 900.
  describe('four bars a row or two', () => {
    const input = { measureWidth: 160, contentWidth: 731, columnBudget: 900, maxColumns: 1 };

    it('the gain is 1.2', () => {
      expect(CHORDS_FIT_HALF_ROW_GAIN).toBe(1.2);
    });

    // Four rows of 40: 160 * s <= 900 at four bars (5.6, width rules:
    // 1.14219); 320 * s <= 900 at two (2.81, the cap rules: 2). Gain
    // 2 / 1.14219 = 1.75 > 1.2: two bars, 2 * 0.97 = 1.94.
    it('both fit, and two bars a row win by far: two', () => {
      expect(chooseChordsFit({ ...input, blocks: rows(4, 4, 40) })).toEqual({ columns: 1, barsPerRow: 2, scale: 1.94, onePage: true });
    });

    // Two rows of 157: four bars a row, 314 * s <= 900 (2.87, width rules:
    // 1.14219); two, 628 * s <= 900, so 1.43312. Gain 1.43312 / 1.14219 =
    // 1.2547 > 1.2: two bars, 1.43312 * 0.97 = 1.39013, floored to 1.39.
    it('both fit, and two bars a row gain a little over 1.2: two', () => {
      expect(chooseChordsFit({ ...input, blocks: rows(2, 4, 157) })).toEqual({ columns: 1, barsPerRow: 2, scale: 1.39, onePage: true });
    });

    // Two rows of 173: four bars a row, 346 * s <= 900 (2.60, width rules:
    // 1.14219); two, 692 * s <= 900, so 1.30058. Gain 1.30058 / 1.14219 =
    // 1.1387 < 1.2: four bars kept, 1.14219 * 0.97 = 1.10792, floored to 1.107.
    it('both fit, and two bars a row gain under 1.2: four are kept', () => {
      expect(chooseChordsFit({ ...input, blocks: rows(2, 4, 173) })).toEqual({ columns: 1, barsPerRow: 4, scale: 1.107, onePage: true });
    });

    // A phone: one column 350 wide, bars 120. Four bars a row: width
    // 350 / 480 = 0.72917, times 0.97 = 0.70729, under 0.72: not legible.
    // Two: width 350 / 240 = 1.45833; four rows of 60 are 120 each, 480 in
    // all, 700 / 480 = 1.45833. 1.45833 * 0.97 = 1.41458, floored to 1.414.
    it('only two bars a row fit: two', () => {
      const fit = chooseChordsFit({ blocks: rows(4, 4, 60), measureWidth: 120, contentWidth: 350, columnBudget: 700, maxColumns: 1 });
      expect(fit).toEqual({ columns: 1, barsPerRow: 2, scale: 1.414, onePage: true });
    });
  });

  it.each([[0, 731, 900, 2], [80, NaN, 900, 2], [80, 731, 0, 2], [80, 731, 900, 0]])(
    'unusable sizes give the guard fit (measureWidth %s, contentWidth %s, columnBudget %s, maxColumns %s)',
    (mw, cw, cb, mc) => {
      const fit = chooseChordsFit({ blocks: [row()], measureWidth: mw, contentWidth: cw, columnBudget: cb, maxColumns: mc });
      expect(fit.scale).toBe(1);
      expect(fit.barsPerRow).toBe(4);
      expect(fit.columns).toBeGreaterThanOrEqual(1);
      expect(fit.onePage).toBe(false);
    },
  );

  // Real blocks cannot give three column counts scales within a hair of each
  // other (a column count that gains 0.004 needs blocks as tall as the column,
  // and a block taller than its column counts as fitting alone), so the page
  // packing is stood in for: three rows of height 1, which fit `columns` columns
  // exactly while its scale is at most LIMIT[columns]. The scale chosen for
  // each column count is then that limit, to within 1e-7 (24 binary steps).
  describe('a tie between column counts is judged against the best', () => {
    const LIMIT: Record<number, number> = {};
    const input = { blocks: [row(4, 1), row(4, 1), row(4, 1)], measureWidth: 1, contentWidth: 731, columnBudget: 100, maxColumns: 3 };
    beforeEach(() => {
      vi.mocked(paginateBlocks).mockImplementation((blocks, _budgets, opts) =>
        blocks[0].height <= LIMIT[opts?.columns ?? 1] ? [[0]] : [[0], [0]],
      );
    });
    afterEach(() => vi.mocked(paginateBlocks).mockReset());

    // Limits 1.000, 1.004, 1.008 (width never limits: widthScale at three
    // columns is 731 / (12 + 71.808) = 8.7, over the cap). Two columns are
    // 0.004 under the best, one is 0.008 under: two win. A running comparison
    // would stay on one (1.004 is under 1.000 + 0.005), then move to three.
    // Scale 1.004 * 0.97 = 0.97388, floored to 0.973.
    it('takes the fewest columns within 0.005 of the best, not of the one before', () => {
      Object.assign(LIMIT, { 1: 1.0, 2: 1.004, 3: 1.008 });
      expect(chooseChordsFit(input)).toEqual({ columns: 2, barsPerRow: 4, scale: 0.973, onePage: true });
    });

    // Limits 0.996, 1.004, 1.012. Two columns are 0.008 under the best, over
    // 0.005: three win. Scale 1.012 * 0.97 = 0.98164, floored to 0.981.
    it('takes the larger scale when the smaller is more than 0.005 under it', () => {
      Object.assign(LIMIT, { 1: 0.996, 2: 1.004, 3: 1.012 });
      expect(chooseChordsFit(input)).toEqual({ columns: 3, barsPerRow: 4, scale: 0.981, onePage: true });
    });
  });

  // 30 rows of 4 bars, 100 high: 3000 at scale 1, 2160 at the minimum 0.72,
  // over two columns of 500 (1000), so no one-page fit at either row width.
  // widthScale(2 columns, 4 bars, measureWidth 100, content 750) =
  // 750 / (800 + 35.904) = 0.89724, under 1: 0.89724 * 0.97 = 0.87032, over
  // 0.72, so the 4 bars a row are kept; floored to 0.870.
  describe('when one page does not fit at a legible size', () => {
    const input = { blocks: rows(30, 4, 100), measureWidth: 100, contentWidth: 750, columnBudget: 500, maxColumns: 2 };

    it('keeps the widest row when its width is legible', () => {
      expect(chooseChordsFit(input)).toEqual({ columns: 2, barsPerRow: 4, scale: 0.87, onePage: false });
    });

    // Bars 240 wide in a page 731 wide, two columns allowed (#1087, final
    // review). Two columns: four bars a row give 731 / (4 * 2 * 240 + 35.904)
    // = 0.37372, two give 731 / (2 * 2 * 240 + 35.904) = 0.73400, times 0.97
    // = 0.71198: neither holds a bar at the floor 0.72. One column, four bars:
    // 731 / 960 = 0.76146, times 0.97 = 0.73861, over the floor: one column
    // of four, floored to 0.738. (The old fallback kept two columns of two at
    // 0.72, bars wider than their tracks.)
    it('drops columns before it lets a bar outgrow its track', () => {
      expect(chooseChordsFit({ ...input, measureWidth: 240, contentWidth: 731 })).toEqual({ columns: 1, barsPerRow: 4, scale: 0.738, onePage: false });
    });

    // A bar 1500 wide in a page 731 wide: no column count and no bars a row
    // hold it at the floor, so the scale goes under it, for width only: one
    // column, one bar, 731 / 1500 = 0.48733, times 0.97 = 0.47271, floored to
    // 0.472. The bar then draws 1500 * 0.472 = 708 wide, inside the 731.
    it('lets the scale go under the floor for a bar wider than the page', () => {
      const fit = chooseChordsFit({ ...input, measureWidth: 1500, contentWidth: 731 });
      expect(fit).toEqual({ columns: 1, barsPerRow: 1, scale: 0.472, onePage: false });
      expect(1500 * fit.scale).toBeLessThanOrEqual(731);
    });

    // Eight-bar rows, one column of 731. Bars 100 wide: eight give
    // 731 / 800 * 0.97 = 0.88634, legible: eight. Bars 200: eight give
    // 731 / 1600 * 0.97 = 0.443, four give 0.886: four, the half. Bars 400:
    // the half gives 0.443 too, so the row goes below the half: two give
    // 731 / 800 * 0.97 = 0.88634.
    it('goes below the half only at one column', () => {
      const eight = { ...input, blocks: rows(30, 8, 100), contentWidth: 731, maxColumns: 1 };
      expect(chooseChordsFit({ ...eight, measureWidth: 100 })).toEqual({ columns: 1, barsPerRow: 8, scale: 0.886, onePage: false });
      expect(chooseChordsFit({ ...eight, measureWidth: 200 })).toEqual({ columns: 1, barsPerRow: 4, scale: 0.886, onePage: false });
      expect(chooseChordsFit({ ...eight, measureWidth: 400 })).toEqual({ columns: 1, barsPerRow: 2, scale: 0.886, onePage: false });
    });

    it('floors a fractional column count', () => {
      expect(chooseChordsFit({ ...input, maxColumns: 2.7 })).toEqual({ columns: 2, barsPerRow: 4, scale: 0.87, onePage: false });
    });
  });

  describe('hostile sizes', () => {
    const sane = (fit: { columns: number; barsPerRow: number; scale: number }) => {
      expect(Number.isFinite(fit.scale)).toBe(true);
      expect(fit.scale).toBeGreaterThan(0);
      expect(Number.isInteger(fit.columns)).toBe(true);
      expect(fit.columns).toBeGreaterThanOrEqual(1);
      expect(fit.barsPerRow).toBeGreaterThanOrEqual(1);
    };
    const input = { measureWidth: 80, contentWidth: 731, columnBudget: 900, maxColumns: 2 };

    it.each([[NaN], [Infinity], [-3]])('measures %s counts as 0', (measures) => {
      const fit = chooseChordsFit({ ...input, blocks: [...rows(8), { height: 40, measures, keepWithNext: false }] });
      sane(fit);
      expect(fit).toEqual(chooseChordsFit({ ...input, blocks: [...rows(8), { height: 40, measures: 0, keepWithNext: false }] }));
    });

    it.each([[NaN], [Infinity], [-40]])('height %s counts as 0', (height) => {
      const fit = chooseChordsFit({ ...input, blocks: [...rows(8), { height, measures: 4, keepWithNext: false }] });
      sane(fit);
      expect(fit).toEqual(chooseChordsFit({ ...input, blocks: [...rows(8), { height: 0, measures: 4, keepWithNext: false }] }));
    });

    it('a maxColumns that is not finite gives the guard fit with one column', () => {
      expect(chooseChordsFit({ ...input, blocks: rows(8), maxColumns: Infinity })).toEqual({ columns: 1, barsPerRow: 4, scale: 1, onePage: false });
      expect(chooseChordsFit({ ...input, blocks: rows(8), maxColumns: NaN })).toEqual({ columns: 1, barsPerRow: 4, scale: 1, onePage: false });
    });

    it('a maxColumns of 2.7 is treated as 2', () => {
      const fit = chooseChordsFit({ ...input, blocks: rows(40), maxColumns: 2.7 });
      expect(fit).toEqual(chooseChordsFit({ ...input, blocks: rows(40), maxColumns: 2 }));
      expect(fit.columns).toBe(2);
    });

    it('a huge maxColumns returns without trying every count', () => {
      sane(chooseChordsFit({ ...input, blocks: rows(40), maxColumns: 1e9 }));
    });
  });

  it('no blocks gives the guard fit', () => {
    const fit = chooseChordsFit({ blocks: [], measureWidth: 80, contentWidth: 731, columnBudget: 900, maxColumns: 2 });
    expect(fit).toEqual({ columns: 2, barsPerRow: 4, scale: 1, onePage: false });
  });
});

describe('chooseChordsFit, preferFullRows (the phone page)', () => {
  // Eight four-bar rows on a phone: four bars a row are legible, two give type more than 20% larger.
  const phone = { blocks: rows(8, 4, 40), measureWidth: 100, contentWidth: 350, columnBudget: 1400, maxColumns: 1 };

  it('without it, the half row wins on clearly larger type', () => {
    const fit = chooseChordsFit(phone);
    expect(fit.barsPerRow).toBe(2);
    expect(fit.onePage).toBe(true);
  });

  it('with it, four bars a row are kept at their own scale', () => {
    const fit = chooseChordsFit({ ...phone, preferFullRows: true });
    expect(fit).toEqual({ columns: 1, barsPerRow: 4, scale: Math.floor((350 / 400) * 0.97 * 1000) / 1000, onePage: true });
  });

  it('with it, a chart whose four-bar rows are not legible still takes the half row', () => {
    const fit = chooseChordsFit({ ...phone, measureWidth: 130, preferFullRows: true });
    expect(fit.barsPerRow).toBe(2);
    expect(fit.onePage).toBe(true);
  });
});

describe('barsPerRowAt', () => {
  // A letter column (731 px, one column): four 80px bars fit up to scale 2.28.
  const base = { columns: 1, barsPerRow: 4, measureWidth: 80, contentWidth: 731 };

  it('keeps the chosen bars a row while they fit their tracks', () => {
    expect(barsPerRowAt({ ...base, scale: 1.94 })).toBe(4);
    expect(barsPerRowAt({ ...base, scale: 2.28 })).toBe(4);
  });

  it('halves them when the scale widens a bar past its track, and again if need be', () => {
    expect(barsPerRowAt({ ...base, scale: 2.3 })).toBe(2);
    expect(barsPerRowAt({ ...base, scale: 4.6 })).toBe(1);
    // Three halves to two, then one.
    expect(barsPerRowAt({ ...base, barsPerRow: 3, scale: 3.1 })).toBe(2);
  });

  it('counts the column gaps: three columns of four 60px bars hold at scale 1 but not at 1.2', () => {
    // An 800px page in three columns: a track is (800 - 2 gaps) / 3 / 4, 60.7px at 1 and 59.5px at 1.2 (72px bars).
    expect(barsPerRowAt({ columns: 3, barsPerRow: 4, measureWidth: 60, contentWidth: 800, scale: 1 })).toBe(4);
    expect(barsPerRowAt({ columns: 3, barsPerRow: 4, measureWidth: 60, contentWidth: 800, scale: 1.2 })).toBe(2);
  });

  it('never goes under one bar, and returns the chosen count for sizes it cannot judge', () => {
    expect(barsPerRowAt({ ...base, scale: 100 })).toBe(1);
    expect(barsPerRowAt({ ...base, measureWidth: 0, scale: 2 })).toBe(4);
    expect(barsPerRowAt({ ...base, measureWidth: NaN, scale: 2 })).toBe(4);
    expect(barsPerRowAt({ ...base, scale: NaN })).toBe(4);
  });
});

describe('squareDrawAt', () => {
  const base = { columns: 1, barsPerRow: 4, measureWidth: 80, contentWidth: 731 };

  it('is barsPerRowAt, at the asked scale, while a bar fits its column', () => {
    expect(squareDrawAt({ ...base, scale: 1.94 })).toEqual({ barsPerRow: 4, scale: 1.94 });
    expect(squareDrawAt({ ...base, scale: 2.3 })).toEqual({ barsPerRow: 2, scale: 2.3 });
  });

  // One bar 1500 wide on a page 731 wide: at scale 0.472 it is 708 wide and
  // fits. A text step to 0.472 * 1.15 = 0.5428 would draw it 814 wide, so the
  // scale is held at 731 / 1500 * 0.97 = 0.47271.
  it('holds the scale where one bar a row still outgrows its column', () => {
    const bar = { columns: 1, barsPerRow: 1, measureWidth: 1500, contentWidth: 731 };
    expect(squareDrawAt({ ...bar, scale: 0.472 })).toEqual({ barsPerRow: 1, scale: 0.472 });
    const held = squareDrawAt({ ...bar, scale: 0.5428 });
    expect(held.barsPerRow).toBe(1);
    expect(held.scale).toBeCloseTo((731 / 1500) * 0.97, 9);
  });

  it('passes sizes it cannot judge through', () => {
    expect(squareDrawAt({ ...base, measureWidth: NaN, scale: 2 })).toEqual({ barsPerRow: 4, scale: 2 });
  });
});

describe('fitMeasureWidth', () => {
  const bars = (n: number, width: number) => Array.from({ length: n }, () => width);

  it('no bars, or none with a width, is 0', () => {
    expect(fitMeasureWidth([])).toBe(0);
    expect(fitMeasureWidth([0, NaN, -5, Infinity])).toBe(0);
  });

  it('one bar, or bars all alike, is that width', () => {
    expect(fitMeasureWidth([88])).toBe(88);
    expect(fitMeasureWidth(bars(12, 100))).toBe(100);
  });

  it('a few crowded bars do not set the size: the bar at 85% of the chart does', () => {
    expect(fitMeasureWidth([...bars(17, 100), ...bars(3, 120)])).toBe(100);
    expect(fitMeasureWidth([10, 20, 30, 40, 50, 60, 70, 80, 90, 100])).toBe(90);
  });

  it('more than 15% of the bars crowded: the crowded width is the size', () => {
    expect(fitMeasureWidth([...bars(16, 100), ...bars(4, 120)])).toBe(120);
  });

  it('never under the floor of the widest bar, so no bar condenses further', () => {
    expect(fitMeasureWidth([...bars(19, 100), 200])).toBe(200 * CHORDS_FIT_MIN_SQUEEZE);
  });

  it('does not depend on the order of the bars, and skips unmeasured ones', () => {
    expect(fitMeasureWidth([200, 0, ...bars(19, 100), NaN])).toBe(140);
  });
});

describe('barSqueezes', () => {
  it('a block whose bars all fit their track has no factors', () => {
    expect(barSqueezes([[80, 100], [100]], 100, 1)).toEqual([undefined, undefined]);
  });

  it('a block with no bars (a label, a note) has none either', () => {
    expect(barSqueezes([[], [150]], 100, 1)).toEqual([undefined, [0.646]]);
  });

  it('a crowded bar condenses to its track with the safety; its neighbours stay at 1', () => {
    expect(barSqueezes([[100, 150, 60]], 100, 1)).toEqual([[1, 0.646, 1]]);
    expect(0.646).toBeLessThanOrEqual((100 / 150) * CHORDS_FIT_SAFETY);
  });

  it('is judged at the drawn scale', () => {
    // 60 * 1.5 = 90 fits a 100 track; 90 * 1.5 = 135 does not.
    expect(barSqueezes([[60, 90]], 100, 1.5)).toEqual([[1, 0.718]]);
    expect(barSqueezes([[60, 90]], 100, 1)).toEqual([undefined]);
  });

  it('the barline room does not condense, so the words and chords give up more', () => {
    const [factors] = barSqueezes([[150]], 100, 1, 20);
    expect(factors).toEqual([0.596]);
    // The fixed part at full size plus the rest condensed is inside the track.
    expect(20 + (150 - 20) * factors![0]).toBeLessThanOrEqual(100);
  });

  it('the fixed part scales with the type', () => {
    const [factors] = barSqueezes([[90]], 100, 1.5, 20);
    expect(20 * 1.5 + (90 - 20) * 1.5 * factors![0]).toBeLessThanOrEqual(100);
    expect(factors![0]).toBeLessThan(1);
  });

  it('a bar exactly as wide as its track is left alone', () => {
    expect(barSqueezes([[100]], 100, 1)).toEqual([undefined]);
  });

  it('an unmeasured bar is left at 1', () => {
    expect(barSqueezes([[0, NaN, 150]], 100, 1)).toEqual([[1, 1, 0.646]]);
  });

  it('no track or no scale: nothing condenses', () => {
    expect(barSqueezes([[150], [200]], 0, 1)).toEqual([undefined, undefined]);
    expect(barSqueezes([[150]], 100, NaN)).toEqual([undefined]);
  });

  it('a track the barline room fills is left alone rather than given a nonsense factor', () => {
    expect(barSqueezes([[150]], 20, 1, 20)).toEqual([undefined]);
  });

  it('sized by fitMeasureWidth, the widest bar condenses to about the floor and no further', () => {
    const widths = [...Array.from({ length: 19 }, () => 100), 200];
    const track = fitMeasureWidth(widths);
    const [factors] = barSqueezes([widths], track, 1);
    expect(factors![19]).toBeCloseTo(CHORDS_FIT_MIN_SQUEEZE * CHORDS_FIT_SAFETY, 3);
    expect(factors!.slice(0, 19).every((f) => f === 1)).toBe(true);
  });
});

describe('chooseChordsFit, preferFullRows when the chart pages', () => {
  // A landscape phone: two columns allowed, 20 four-bar rows never fit one page.
  const land = { blocks: rows(20, 4, 60), contentWidth: 857.7, columnBudget: 300, maxColumns: 2 };

  it('without it, wide bars take two columns of two bars', () => {
    expect(chooseChordsFit({ ...land, measureWidth: 200 })).toEqual({ columns: 2, barsPerRow: 2, scale: 0.97, onePage: false });
  });

  it('with it, wide bars take one column of four bars', () => {
    expect(chooseChordsFit({ ...land, measureWidth: 200, preferFullRows: true })).toEqual({ columns: 1, barsPerRow: 4, scale: 0.97, onePage: false });
  });

  it('with it, narrow bars still take two columns of four bars', () => {
    expect(chooseChordsFit({ ...land, measureWidth: 120, preferFullRows: true })).toEqual({ columns: 2, barsPerRow: 4, scale: 0.835, onePage: false });
  });

  it('with it, bars too wide for four a row at the floor take the half row', () => {
    expect(chooseChordsFit({ ...land, measureWidth: 320, preferFullRows: true })).toEqual({ columns: 1, barsPerRow: 2, scale: 0.97, onePage: false });
  });

  // A landscape tablet page, three columns allowed: four bars a row page this
  // chart at a legible size, three columns of two fit it on one page. One page
  // beats a page turn (2026-12-05), so the half row is kept.
  it('with it, a chart that fits one page only at the half row keeps the one page', () => {
    const fit = chooseChordsFit({ blocks: rows(16, 4, 60), measureWidth: 180, contentWidth: 1003.1, columnBudget: 630, maxColumns: 3, preferFullRows: true });
    expect(fit.columns).toBe(3);
    expect(fit.barsPerRow).toBe(2);
    expect(fit.onePage).toBe(true);
    expect(fit.scale).toBeCloseTo(0.844, 2);
  });
});
