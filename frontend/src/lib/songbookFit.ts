/**
 * Songbook page-fit ladder (#258). The songbook layout targets one
 * page, two columns. Long songs won't always fit at full size, so we step
 * density down through a small ladder before giving up and spilling the
 * overflow onto a second page (same two-column format, smallest step).
 *
 * Ladder: 100% -> 85% -> 72% of nominal type size + line/section spacing.
 * Three steps ("a small ladder" per the spec) — big enough to rescue most
 * long songs onto one page, small enough that the smallest step is still
 * legible on a printed 8.5x11 sheet.
 *
 * A step fits when its blocks, in order, fill the page's columns (#864):
 * the browser lays a page out with `column-count` and `break-inside: avoid`,
 * so a column holds whole blocks, and blocks that fill N columns of height H
 * in order also fit N balanced columns no taller than H. That check replaces
 * a 6% safety margin on a single-column total, which stood in for the same
 * whole-block error; with a fixed 8px per block on top it spilled Monday
 * Comes too Early onto a second page with page 1 three quarters full.
 *
 * No epsilon: the heights are read from the same layout the page draws (each
 * block's box plus its margins, 0.7px over the real flow across Monday's 60
 * blocks, never under), and a column that still ran a fraction of a pixel
 * long would draw into the stage's 1.4-unit padding, inside its clip.
 */
import { paginateBlocks, type PaginateOptions, type PaginationBlock } from './printPagination';

export const SONGBOOK_SCALE_LADDER = [1, 0.85, 0.72] as const;

/** Page splits prefer a section boundary (#258 round 3: never cut a verse
 *  across the page boundary) as long as the section run moved to the next
 *  page stays within this fraction of a page's budget — bounding the
 *  whitespace the preference can leave at a page's bottom. Real chart
 *  sections run well under this; only a section spanning a quarter page
 *  would still split mid-verse. */
export const SONGBOOK_SECTION_BREAK_TOLERANCE = 0.25;

export interface SongbookFitResult {
  /** Index into SONGBOOK_SCALE_LADDER — the largest step that fits one page,
   *  or the ladder's last (smallest) step if none do. */
  scaleIndex: number;
  /** True when even the smallest step overflows one page — caller must
   *  spill the remainder onto page 2 at that same smallest scale. */
  overflows: boolean;
}

/**
 * Pick the largest ladder step whose blocks pack into one page's `columns`
 * columns of `columnBudget` px each. `heightsAtScale[i]` holds every block's
 * measured height (margins included) when rendered at
 * `SONGBOOK_SCALE_LADDER[i]`, in a single column at that step's width.
 * `keepWithNext[j]` marks block j a section label, kept with its first line
 * across a column break as the slug's `break-after: avoid` keeps it (#869).
 * Sections are packed split here: keeping them whole never costs a step
 * (`keepSectionsWhole` decides that afterwards, at the step chosen).
 */
export function chooseSongbookFit(
  heightsAtScale: number[][],
  columnBudget: number,
  columns: number,
  keepWithNext: readonly boolean[] = [],
): SongbookFitResult {
  for (let i = 0; i < heightsAtScale.length; i++) {
    const blocks = heightsAtScale[i].map((height, j) => ({ height, keepWithNext: keepWithNext[j] ?? false }));
    if (paginateBlocks(blocks, [columnBudget], { columns }).length === 1) {
      return { scaleIndex: i, overflows: false };
    }
  }
  return { scaleIndex: heightsAtScale.length - 1, overflows: true };
}

/**
 * Whether a page keeps each section that fits one column whole (Nico,
 * 2026-11-03: "softer is good"). Only when it costs nothing: at the step
 * already chosen (packed split, `chooseSongbookFit`), the whole-section
 * packing needs no more pages than the split one, `maxPages` when the layout
 * draws a fixed page count (1 for a ladder fit that did not overflow). Else
 * the sections split as before, each label kept with its first line. The
 * caller packs and draws with the answer, so the CSS wrapper and the
 * pagination agree.
 */
export function keepSectionsWhole(
  blocks: PaginationBlock[],
  columnBudget: number,
  opts: PaginateOptions,
  maxPages?: number,
): boolean {
  const whole = paginateBlocks(blocks, [columnBudget], { ...opts, wholeSections: true }).length;
  const limit = maxPages ?? paginateBlocks(blocks, [columnBudget], { ...opts, wholeSections: false }).length;
  return whole <= limit;
}
