/**
 * The chords view's fit (#1087, Phase 3): how many columns, how many bars to
 * a row and what type scale put a chart on one page, chosen from sizes
 * measured once. Pure arithmetic; the browser lays the page out, so every
 * chosen scale has CHORDS_FIT_SAFETY taken off. The page packing is
 * `paginateBlocks`, the same call `chooseSongbookFit` makes.
 *
 * Two row widths are tried: the widest row's bar count B, and half of it.
 * For each, the best column count is the one with the largest scale, ties to
 * fewer columns. When both fit one page at a legible size, B wins unless the
 * half gives a scale more than CHORDS_FIT_HALF_ROW_GAIN times B's: four bars
 * to a row is the look, so it wins a near tie, and clearly larger type wins
 * otherwise (a portrait page with lyrics, 2026-11-29); `preferFullRows` (the
 * phone page and any landscape page, 2026-12-05) keeps B whenever it fits one
 * page at a legible size, however much larger the half's type, and when the
 * chart pages it tries B at every column count before the half. When only
 * one fits one page, it is taken, so the half row is still taken where only
 * it fits one page (one page beats a page turn); when neither does, the
 * fallback at the end pages the chart.
 */
import { paginateBlocks } from './printPagination';
import { COLUMN_GAP_BASE } from './songbookGeometry';

export const CHORDS_FIT_MAX_SCALE = 2;
export const CHORDS_FIT_MIN_SCALE = 0.72;
/** Taken off every chosen scale: the choice is arithmetic, the page is laid out by the browser. */
export const CHORDS_FIT_SAFETY = 0.97;
/** Half the bars to a row are taken only when their scale is more than this times the full row's. */
export const CHORDS_FIT_HALF_ROW_GAIN = 1.2;

/** Candidates whose raw scales differ by less than this are a tie: fewer columns win. */
const TIE = 0.005;
/** Binary search steps over [MIN, MAX]: about 8e-8 wide at the end. */
const SEARCH_STEPS = 24;

export interface ChordsFitBlock {
  /** Design px at scale 1, margins included, with all its bars on one line. */
  height: number;
  /** Bars in a line row; 0 for a label, a gap or a note. */
  measures: number;
  keepWithNext: boolean;
}
export interface ChordsFitInput {
  blocks: ChordsFitBlock[];
  /** The widest bar at scale 1, design px, with whatever barline is drawn. */
  measureWidth: number;
  /** contentWidth(geometry). */
  contentWidth: number;
  /** One column's height; does not scale. */
  columnBudget: number;
  /** geometry.columns. */
  maxColumns: number;
  /** The phone page and any landscape page (Nico, 2026-12-03; 2026-12-05): the
   *  widest row's bar count is kept whenever it fits one page at a legible
   *  size, however much larger the half row's type would be, and when the chart
   *  pages it comes before the half row at any column count. Where only the
   *  half row fits one page, the half row is taken. A row's words run
   *  under it, so a bar needs only its chords' width, and the bars do not move
   *  when Lyrics is switched. */
  preferFullRows?: boolean;
}
export interface ChordsFit { columns: number; barsPerRow: number; scale: number; onePage: boolean }

const usable = (n: number) => Number.isFinite(n) && n > 0;

/** Rounded down to 3 decimals; the epsilon keeps 0.97 * 2 from landing on 1.939. */
const floor3 = (n: number) => Math.floor(n * 1000 + 1e-9) / 1000;

function widthScale(input: ChordsFitInput, columns: number, barsPerRow: number): number {
  return input.contentWidth / (columns * barsPerRow * input.measureWidth + COLUMN_GAP_BASE * (columns - 1));
}

/** The largest scale in [MIN, MAX] at which the blocks paginate to one page, or null. */
function heightScale(input: ChordsFitInput, columns: number, barsPerRow: number): number | null {
  const base = input.blocks.map((b) => ({
    height: b.measures > 0 ? b.height * Math.ceil(b.measures / barsPerRow) : b.height,
    keepWithNext: b.keepWithNext,
  }));
  const fits = (s: number) =>
    paginateBlocks(
      base.map((b) => ({ height: b.height * s, keepWithNext: b.keepWithNext })),
      [input.columnBudget],
      { columns },
    ).length === 1;
  if (!fits(CHORDS_FIT_MIN_SCALE)) return null;
  if (fits(CHORDS_FIT_MAX_SCALE)) return CHORDS_FIT_MAX_SCALE;
  let lo = CHORDS_FIT_MIN_SCALE;
  let hi = CHORDS_FIT_MAX_SCALE;
  for (let i = 0; i < SEARCH_STEPS; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

const nonNegative = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

export function chooseChordsFit(raw: ChordsFitInput): ChordsFit {
  const { measureWidth, contentWidth, columnBudget, maxColumns } = raw;
  // A column count that is not a finite number cannot be tried; 1 is the safe answer.
  const guardColumns = Number.isFinite(maxColumns) ? Math.max(1, Math.floor(maxColumns)) : 1;
  const guard: ChordsFit = { columns: guardColumns, barsPerRow: 4, scale: 1, onePage: false };
  if (!usable(measureWidth) || !usable(contentWidth) || !usable(columnBudget) || !(maxColumns >= 1) || !Number.isFinite(maxColumns) || raw.blocks.length === 0) {
    return guard;
  }
  // A block size that is not a finite number, or is negative, counts as 0.
  const input: ChordsFitInput = {
    ...raw,
    blocks: raw.blocks.map((b) => ({ height: nonNegative(b.height), measures: nonNegative(b.measures), keepWithNext: b.keepWithNext })),
  };
  const { blocks } = input;
  const columnsMax = Math.floor(maxColumns);
  // More columns than blocks never fits a chart that fewer do not, and a huge
  // count would otherwise be tried one by one.
  const columnsTried = Math.min(columnsMax, blocks.length);
  const widest = Math.max(1, ...blocks.map((b) => b.measures));
  const half = Math.ceil(widest / 2);
  const barCandidates = half === widest ? [widest] : [widest, half];

  /** The best one-page candidate at `barsPerRow`, or null when none is legible. */
  const bestAt = (barsPerRow: number): { columns: number; barsPerRow: number; raw: number } | null => {
    const valid: { columns: number; raw: number }[] = [];
    for (let columns = 1; columns <= columnsTried; columns++) {
      const byHeight = heightScale(input, columns, barsPerRow);
      if (byHeight === null) continue;
      const rawScale = Math.min(CHORDS_FIT_MAX_SCALE, widthScale(input, columns, barsPerRow), byHeight);
      if (rawScale * CHORDS_FIT_SAFETY >= CHORDS_FIT_MIN_SCALE) valid.push({ columns, raw: rawScale });
    }
    if (valid.length === 0) return null;
    // The fewest columns whose scale is within TIE of the best one (columns are in ascending order).
    const top = Math.max(...valid.map((v) => v.raw));
    const best = valid.find((v) => v.raw >= top - TIE)!;
    return { columns: best.columns, barsPerRow, raw: best.raw };
  };
  const full = bestAt(widest);
  const halved = barCandidates.length > 1 ? bestAt(half) : null;
  // Four bars to a row win a near tie; clearly larger type wins otherwise.
  const chosen = full && halved
    ? (!raw.preferFullRows && halved.raw > full.raw * CHORDS_FIT_HALF_ROW_GAIN ? halved : full)
    : (full ?? halved);
  if (chosen) {
    return { columns: chosen.columns, barsPerRow: chosen.barsPerRow, scale: floor3(chosen.raw * CHORDS_FIT_SAFETY), onePage: true };
  }

  // Nothing fits one page at a legible size, so the chart pages. The most
  // columns at which the widest bar fits its track at the floor, the widest
  // row first; columns are dropped before the bars a row go below the half
  // (#1087, final review: a bar wider than its column drew over the next
  // one). The scale is the largest up to 1 the width allows.
  const legible = (columns: number, barsPerRow: number) =>
    widthScale(input, columns, barsPerRow) * CHORDS_FIT_SAFETY >= CHORDS_FIT_MIN_SCALE;
  const paged = (columns: number, barsPerRow: number): ChordsFit => ({
    columns,
    barsPerRow,
    scale: floor3(Math.min(1, widthScale(input, columns, barsPerRow)) * CHORDS_FIT_SAFETY),
    onePage: false,
  });
  if (raw.preferFullRows) {
    // The widest row at any column count before the half row at any.
    for (const barsPerRow of barCandidates) {
      for (let columns = columnsTried; columns >= 1; columns--) if (legible(columns, barsPerRow)) return paged(columns, barsPerRow);
    }
  } else {
    for (let columns = columnsTried; columns >= 1; columns--) {
      for (const barsPerRow of barCandidates) if (legible(columns, barsPerRow)) return paged(columns, barsPerRow);
    }
  }
  // One column: fewer bars a row, halving down to one.
  for (let barsPerRow = Math.ceil(half / 2); barsPerRow < half; barsPerRow = Math.ceil(barsPerRow / 2)) {
    if (legible(1, barsPerRow)) return paged(1, barsPerRow);
    if (barsPerRow === 1) break;
  }
  // One bar is wider than the page at the floor: the scale goes under it, for
  // width only, so the bar is never wider than its column.
  const under = widthScale(input, 1, 1) * CHORDS_FIT_SAFETY;
  return { columns: 1, barsPerRow: 1, scale: under >= 0.001 ? floor3(under) : under, onePage: false };
}

export interface BarsPerRowAtInput {
  columns: number;
  /** The fit's bars a row. */
  barsPerRow: number;
  /** The widest bar at scale 1, design px, as measured for the fit. */
  measureWidth: number;
  contentWidth: number;
  /** The scale the page is drawn at: the fit's, times the text step. */
  scale: number;
}

/**
 * The bars a row at `scale`: the fit's own while the widest bar fits its
 * track, else halved (rounded up) until it does, never under one. The fit's
 * scale always fits; a larger text step, or the fit's fallback at the floor,
 * may not, and a bar wider than its track would run into the next one.
 * Sizes that cannot be judged keep the fit's count.
 */
export function barsPerRowAt({ columns, barsPerRow, measureWidth, contentWidth, scale }: BarsPerRowAtInput): number {
  const bars = Math.max(1, Math.floor(barsPerRow));
  if (!usable(measureWidth) || !usable(contentWidth) || !usable(scale) || !(columns >= 1) || !Number.isFinite(columns)) return bars;
  const cols = Math.floor(columns);
  const column = (contentWidth - COLUMN_GAP_BASE * scale * (cols - 1)) / cols;
  const bar = measureWidth * scale;
  let n = bars;
  while (n > 1 && column / n < bar) n = Math.ceil(n / 2);
  return n;
}

export type SquareDrawAtInput = BarsPerRowAtInput;

/**
 * What the page is drawn at: barsPerRowAt's bars a row at `scale`, and the
 * scale itself unless even one bar a row outgrows its column there (a text
 * step up on a bar the fit could hold only under the floor). Then the scale is
 * held at the largest that fits one bar a column, with the fit's safety, so a
 * bar is never wider than its column.
 */
export function squareDrawAt(input: SquareDrawAtInput): { barsPerRow: number; scale: number } {
  const barsPerRow = barsPerRowAt(input);
  const { columns, measureWidth, contentWidth, scale } = input;
  if (barsPerRow > 1 || !usable(measureWidth) || !usable(contentWidth) || !usable(scale) || !(columns >= 1) || !Number.isFinite(columns)) {
    return { barsPerRow, scale };
  }
  const cols = Math.floor(columns);
  const column = (contentWidth - COLUMN_GAP_BASE * scale * (cols - 1)) / cols;
  if (measureWidth * scale <= column) return { barsPerRow, scale };
  const fits = contentWidth / (cols * measureWidth + COLUMN_GAP_BASE * (cols - 1));
  return { barsPerRow, scale: fits * CHORDS_FIT_SAFETY };
}

/** The share of a chart's bars the type is sized to hold at full size; the rest may condense. */
export const CHORDS_FIT_FULL_SIZE_SHARE = 0.85;
/** A crowded bar condenses to no less than this. */
export const CHORDS_FIT_MIN_SQUEEZE = 0.7;

/**
 * The bar width the type is sized to (Nico, 2026-12-03: one crowded bar set
 * the size of a whole chart). The bar at CHORDS_FIT_FULL_SIZE_SHARE of the
 * chart's bars by width, so at least that share draw at full size, and never
 * less than CHORDS_FIT_MIN_SQUEEZE of the widest, so no bar condenses further.
 */
export function fitMeasureWidth(widths: number[]): number {
  const sorted = widths.filter(usable).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const typical = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * CHORDS_FIT_FULL_SIZE_SHARE) - 1)];
  return Math.max(typical, sorted[sorted.length - 1] * CHORDS_FIT_MIN_SQUEEZE);
}

/**
 * Each bar's type factor at the drawn scale: 1 when the bar fits its track,
 * else what brings it inside, with the fit's safety. `fixed` is the part of
 * a bar's width that does not condense (the barline's room), at scale 1.
 * By block, as `barWidths`.
 */
export function barSqueezes(barWidths: number[][], track: number, scale: number, fixed = 0): (number[] | undefined)[] {
  if (!usable(track) || !usable(scale)) return barWidths.map(() => undefined);
  const room = track - fixed * scale;
  return barWidths.map((bars) => {
    if (bars.length === 0) return undefined;
    const factors = bars.map((w) => {
      if (!usable(w) || w * scale <= track) return 1;
      const content = (w - fixed) * scale;
      return content > 0 && room > 0 ? floor3((room / content) * CHORDS_FIT_SAFETY) : 1;
    });
    return factors.some((f) => f < 1) ? factors : undefined;
  });
}
