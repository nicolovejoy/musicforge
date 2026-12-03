/**
 * Pure block-packing for print layouts (#258). Callers measure each content
 * block's rendered height (px) and hand the array here; this decides how
 * many blocks fit per page given a budget.
 *
 * Used by the songbook layout engine (songbookLayout.tsx: the paged BarStock
 * viewer, and the BarStock print since #786) to decide which type-size
 * ladder step fits one page (songbookFit.ts, #864) and, when none does, where
 * to break.
 */

export interface PaginationBlock {
  height: number;
  /** Section-label blocks must not be the last thing on a page — if placing
   *  it would leave nothing after it, defer the label (and everything past
   *  it) to the next page instead of stranding it. */
  keepWithNext?: boolean;
  /** A natural break point (a section's start): when a page would otherwise
   *  split mid-section, the split backtracks to the most recent block flagged
   *  with this, moving the whole partial section to the next page — see
   *  `preferredBreakTolerance`. */
  preferBreakBefore?: boolean;
}

export interface PaginateOptions {
  /** Max fraction of a page's budget the section-boundary backtrack may move
   *  to the next page. Bounds the whitespace the preference can leave at a
   *  page's bottom: a section longer than this still splits mid-section.
   *  0 / absent disables the preference. */
  preferredBreakTolerance?: number;
  /** Columns per page (#864), default 1. With more than one, each budget is
   *  one column's height and a page holds this many columns, filled in order
   *  with whole blocks, the way the songbook sheet's `column-count` flow with
   *  `break-inside: avoid` holds them: blocks that fill N columns in order fit
   *  N balanced columns no taller. The tolerance stays a fraction of the
   *  whole page (every column). */
  columns?: number;
  /** Keep a section whole when it fits one column (Nico, 2026-11-03: on the
   *  iPad, Monday's "VERSE" and one line sat at a column's foot, the rest of
   *  the verse at the top of the next). A section is a `keepWithNext` block
   *  (its label) and every block up to the next one. When the whole section
   *  fits one budget, it never splits across a column or page break: it
   *  moves whole to the next column. A section taller than one budget still
   *  splits, its label kept with its first line. The songbook sheet draws
   *  the same rule with a `.sb-keep` wrapper around the whole section
   *  (songbookLayout.tsx), chosen by `wholeSectionEnds` against the same
   *  budget, so the packing predicts what the browser draws. */
  wholeSections?: boolean;
}

/**
 * Each section that fits whole in one column of `budget` px, as a map from
 * its label's index (a `keepWithNext` block) to one past its last block. A
 * section runs from its label up to the next label or the end. "Fits" is the
 * section's summed heights (margins included) at most `budget`: the same
 * test, against the same column budget, that `paginateBlocks` packs by with
 * `wholeSections`, so a section the sheet wraps whole is one the packing
 * moved whole, and the reverse.
 */
export function wholeSectionEnds(blocks: readonly PaginationBlock[], budget: number): Map<number, number> {
  const ends = new Map<number, number>();
  for (let i = 0; i < blocks.length; i++) {
    if (!blocks[i].keepWithNext) continue;
    let end = i + 1;
    let height = blocks[i].height;
    while (end < blocks.length && !blocks[end].keepWithNext) height += blocks[end++].height;
    if (height <= budget) ends.set(i, end);
  }
  return ends;
}

/**
 * Pack blocks into pages. `budgets[i]` is the usable height for page i
 * (0-indexed), or for each of its columns (`opts.columns`); once `budgets` is
 * exhausted, the last entry repeats. A single block taller than its page's
 * (column's) budget is still placed alone (never dropped — that would
 * silently lose chart content).
 */
export function paginateBlocks(
  blocks: PaginationBlock[],
  budgets: number[],
  opts: PaginateOptions = {},
): number[][] {
  if (blocks.length === 0) return [[]];

  const columns = Math.max(1, opts.columns ?? 1);
  const pages: number[][] = [];
  let i = 0;
  let pageIdx = 0;

  while (i < blocks.length) {
    const budget = budgets[pageIdx] ?? budgets[budgets.length - 1] ?? Infinity;
    const page: number[] = [];
    let column = 0;
    let inColumn = 0;
    let used = 0;
    const whole = opts.wholeSections ? wholeSectionEnds(blocks, budget) : null;

    while (i < blocks.length) {
      const b = blocks[i];
      // A section that fits one column but not what is left of this one
      // starts the next column (and so, past the last column, the next page).
      const end = whole?.get(i);
      if (end !== undefined && inColumn > 0) {
        let section = 0;
        for (let k = i; k < end; k++) section += blocks[k].height;
        if (used + section > budget) {
          column++;
          inColumn = 0;
          used = 0;
        }
      }
      if (inColumn > 0 && used + b.height > budget) {
        // Keep-with-next across a column break too (#869): a label that would
        // end this column moves to the next one with its first line, as the
        // slug's `break-after: avoid` makes the browser do. Not when it opens
        // the column, nor when it and the line overflow a column anyway.
        const last = blocks[page[page.length - 1]];
        const carry = inColumn > 1 && last.keepWithNext && last.height + b.height <= budget;
        column++;
        inColumn = carry ? 1 : 0;
        used = carry ? last.height : 0;
      }
      if (column >= columns) break;
      page.push(i);
      inColumn++;
      used += b.height;
      i++;
    }

    // Section-boundary preference (#258 round 3): a page that filled
    // mid-section cuts a verse across the page boundary. Walk back to the
    // section's own start and split there instead — but only when the moved
    // run is small enough (tolerance), so an oversized section still splits
    // mid-section rather than leaving the page mostly empty. A natural break
    // already on a section's start cuts nothing: no backtrack (#869).
    const tolerance = opts.preferredBreakTolerance ?? 0;
    if (tolerance > 0 && i < blocks.length && !blocks[i].preferBreakBefore) {
      let moved = 0;
      for (let k = page.length - 1; k > 0; k--) {
        moved += blocks[page[k]].height;
        if (blocks[page[k]].preferBreakBefore) {
          if (moved <= budget * columns * tolerance) {
            i = page[k];
            page.length = k;
          }
          break;
        }
      }
    }

    // Orphan guard: a keepWithNext block (section label) must not end a page
    // when there's still content to come — push it back onto the next page.
    while (
      page.length > 1 &&
      i < blocks.length &&
      blocks[page[page.length - 1]].keepWithNext
    ) {
      const returned = page.pop()!;
      i = returned;
    }

    pages.push(page);
    pageIdx++;
  }

  return pages;
}
