# Chords view fit (Phase 3, PR 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A chords view (a BarStock viewer opened with `derived`) draws square rows, every bar the same width and four to a row, in type as large as fits one page.

**Architecture:** **Web.** A pure function picks the column count, the bars per row and the type scale from sizes measured once at scale 1; the layout hook measures, asks it, then measures again at the chosen scale and paginates. A row in square mode is a CSS grid of bar wrappers. Everything is behind one option, `squareRows`, which only a `derived` chart sets, so every other BarStock chart, and print, lay out exactly as today.

**Tech Stack:** React, TypeScript, vitest, Playwright (headless Edge).

**Spec:** `docs/superpowers/specs/2026-11-29-chords-view-and-form-file-design.md`, section 7 "Chords as large as they go". It leaves the fit undesigned; this plan is the design. What Nico saw on 11-29: "a lot of white space and small letters", and at tablet width a four-bar row wrapping inside one of three narrow columns.

## Global Constraints

- Scoped to charts opened as a chords view (`derived`). With `squareRows` off, the DOM, the class names, the measuring passes and the chosen scale of every other chart are byte-for-byte what they are today. Print never sets it.
- `SONGBOOK_SCALE_LADDER`, `chooseSongbookFit`, `viewerGeometry`, `phoneViewerGeometry` are not changed.
- Extract-and-test: the choice is pure logic in `frontend/src/lib/chordsViewFit.ts`; components stay thin.
- No new reader-facing text.
- Chrome over a chart stays translucent; nothing here adds chrome.
- Run frontend commands from the worktree's `frontend/` directory using `npm --prefix`, never `cd`. Gates: `npm test`, `npm run lint`, `tsc -b`.
- Browser tests run headless Edge; no WebKit frames; e2e on `PLAYWRIGHT_PORT=5187` (never 5173, and 5180 may be in use).
- Known laptop-only failure, not yours: `src/hooks/useIncludeStamp.import.test.tsx`.

## Design decisions (for Nico to overrule, they go in the PR body)

1. **Every bar in the chart is one width**: the widest bar's. Rows line up as a grid from top to bottom. Wide lyrics under one bar therefore set the size of the whole chart.
2. **The fit picks columns too**: from 1 up to what the page's geometry gives (2 in portrait, 3 on a landscape iPad). The largest type wins; a tie goes to fewer columns.
3. **Type grows to at most 2x** the songbook's full size and shrinks to no less than 0.72x (the ladder's floor).
4. **Two bars to a row** when four do not fit one page at 0.72x or more (a phone, or long lyrics). Still a grid.
5. **More than one page** when even that does not fit: type no larger than full size, pages as today.
6. **Each orientation is fitted alone.** Type may change size on rotation (the ladder's rotation agreement is not carried over).
7. **The Text size setting still applies** on top, and a changed text size paginates, as today.
8. **Print is unchanged** in this PR.

## Review Focus

1. A bar holding eight chord positions with lyrics (cut time): the widest bar must not push rows past the column edge; expect two bars to a row, not clipped text.
2. A not-resolved form's instruction lines (`sb-note`) and long section labels wrap more at large type, so their height does not scale linearly: the page must paginate, never overdraw the footer.
3. A chart whose last row has fewer than four bars (a pickup, a 2-bar tag): its bars keep the grid's width and sit at the left.
4. Barlines off, on, and "chords only": the bar width measured must include what is drawn, in all three.
5. Zero or non-finite measurements before the first real layout (jsdom, a hidden tab): the function returns a usable fit, never NaN or 0 columns.

---

### Task 1: The fit choice, pure logic

**Files:**
- Create: `frontend/src/lib/chordsViewFit.ts`
- Test: `frontend/src/lib/chordsViewFit.test.ts`

**Interfaces:**
- Consumes: `paginateBlocks(blocks, [columnBudget], { columns })` from `./printPagination` (as `chooseSongbookFit` in `./songbookFit.ts` uses it); `COLUMN_GAP_BASE` from `./songbookGeometry` (35.904).
- Produces:

```ts
export const CHORDS_FIT_MAX_SCALE = 2;
export const CHORDS_FIT_MIN_SCALE = 0.72;
/** Taken off every chosen scale: the choice is arithmetic, the page is laid out by the browser. */
export const CHORDS_FIT_SAFETY = 0.97;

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
}
export interface ChordsFit { columns: number; barsPerRow: number; scale: number; onePage: boolean }
export function chooseChordsFit(input: ChordsFitInput): ChordsFit;
```

The rule, which the signature does not determine:

- `B` = the largest `measures` in `blocks` (at least 1). Bars-per-row candidates, in order: `B`, then `Math.ceil(B / 2)` if it differs.
- For `c` columns and `b` bars per row, `widthScale = contentWidth / (c * b * measureWidth + COLUMN_GAP_BASE * (c - 1))`.
- At `b` bars per row a line block's height is `height * Math.ceil(measures / b)`; other blocks keep theirs.
- `heightScale(c, b)` = the largest `s` in `[CHORDS_FIT_MIN_SCALE, CHORDS_FIT_MAX_SCALE]` at which the blocks, each height times `s`, paginate to one page in `c` columns of `columnBudget` (binary search, 24 steps; none if it does not fit at the minimum).
- A candidate `(c, b)` has `raw = min(CHORDS_FIT_MAX_SCALE, widthScale, heightScale)` and is valid when `raw * CHORDS_FIT_SAFETY >= CHORDS_FIT_MIN_SCALE`.
- For the first `b` that has a valid candidate: return the valid candidate with the largest `raw` (tie within 0.005: fewer columns), `scale = raw * CHORDS_FIT_SAFETY`, `onePage: true`.
- No valid candidate at either `b`: `columns = maxColumns`; `b` = `B` if `min(1, widthScale(maxColumns, B)) * CHORDS_FIT_SAFETY >= CHORDS_FIT_MIN_SCALE`, else the half; `scale = max(CHORDS_FIT_MIN_SCALE, min(1, widthScale) * CHORDS_FIT_SAFETY)`; `onePage: false`.
- Guard: `measureWidth`, `contentWidth` or `columnBudget` not finite or not above 0, `maxColumns` under 1, or no blocks: return `{ columns: Math.max(1, Math.floor(maxColumns) || 1), barsPerRow: 4, scale: 1, onePage: false }`.
- `scale` is rounded down to 3 decimals.

- [ ] **Step 1: Write the failing tests**

```ts
const row = (measures = 4, height = 40): ChordsFitBlock => ({ height, measures, keepWithNext: false });

it('a short chart takes one column at the cap', () => {
  const fit = chooseChordsFit({ blocks: Array.from({ length: 8 }, () => row()), measureWidth: 80, contentWidth: 731, columnBudget: 900, maxColumns: 2 });
  expect(fit).toEqual({ columns: 1, barsPerRow: 4, scale: 1.94, onePage: true });
});
it('a long chart takes two columns, limited by width', () => {
  const fit = chooseChordsFit({ blocks: Array.from({ length: 40 }, () => row()), measureWidth: 80, contentWidth: 731, columnBudget: 900, maxColumns: 2 });
  expect(fit.columns).toBe(2);
  expect(fit.barsPerRow).toBe(4);
  expect(fit.scale).toBeCloseTo((731 / (2 * 320 + 35.904)) * 0.97, 2);
  expect(fit.onePage).toBe(true);
});
it('a phone with wide bars goes to two bars a row and pages', () => {
  const fit = chooseChordsFit({ blocks: Array.from({ length: 8 }, () => row(4, 60)), measureWidth: 120, contentWidth: 350, columnBudget: 700, maxColumns: 1 });
  expect(fit).toEqual({ columns: 1, barsPerRow: 2, scale: 0.97, onePage: false });
});
it('two bars a row on one page when that fits', () => {
  const fit = chooseChordsFit({ blocks: Array.from({ length: 4 }, () => row(4, 60)), measureWidth: 120, contentWidth: 350, columnBudget: 700, maxColumns: 1 });
  expect(fit).toMatchObject({ columns: 1, barsPerRow: 2, onePage: true });
  expect(fit.scale).toBeCloseTo((700 / 480) * 0.97, 2);
});
it('a label kept with its row is not left at a column foot', () => { /* two columns, a label block (measures 0, keepWithNext true) placed where a split would strand it: the fit's heightScale is lower than without keepWithNext */ });
it('a short last row does not change barsPerRow', () => { /* rows of 4 plus one of 2: barsPerRow 4 */ });
it.each([[0, 731, 900, 2], [80, NaN, 900, 2], [80, 731, 0, 2], [80, 731, 900, 0]])('unusable sizes give the guard fit', (mw, cw, cb, mc) => {
  const fit = chooseChordsFit({ blocks: [row()], measureWidth: mw, contentWidth: cw, columnBudget: cb, maxColumns: mc });
  expect(fit.scale).toBe(1);
  expect(fit.columns).toBeGreaterThanOrEqual(1);
  expect(fit.onePage).toBe(false);
});
it('no blocks gives the guard fit', () => { /* blocks: [] */ });
```

Fill in the two commented tests with concrete numbers you derive by hand and state in a comment.

- [ ] **Step 2: Run** `npm --prefix frontend test -- src/lib/chordsViewFit.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `chooseChordsFit` per the rule above.
- [ ] **Step 4: Run the same command.** Expected: PASS. Then `npm --prefix frontend run lint` and `npx --prefix frontend tsc -b frontend` clean (if the `tsc` invocation trips on the working directory, use the `frontend/package.json` script that CI uses).
- [ ] **Step 5: Commit** `Web: the chords view's fit choice: columns, bars per row and type size from sizes measured once (#1087)`.

### Task 2: Square rows in the sheet

**Files:**
- Modify: `frontend/src/components/print/songbookLayout.tsx` (the line-row renderer near line 180 to 240, `SongbookSheet` near line 570)
- Modify: `frontend/src/components/print/printLayouts.css`
- Test: `frontend/src/components/print/songbookLayout.test.tsx`

**Interfaces:**
- Produces: `SongbookSheet` takes an optional `squareRows?: { barsPerRow: number; columns: number }`. When set: the sheet adds the class `sb-square`, sets `--sb-bars-per-row` on the columns element, and lays its columns out with `squareRows.columns` in place of `geometry.columns`. Each line row (`.sb-line` and `.sb-interlude-row`) groups its cells into one `<span class="sb-measure" data-measure>` per bar (a new bar starts at each cell with `barBefore`; the row's first cell starts the first bar). The barline span, when drawn, is the first child of its bar wrapper. A helper `splitRowIntoMeasures(cells: PrintCell[]): PrintCell[][]` is exported from `frontend/src/lib/printChartModel.ts` and unit tested there.
- CSS, all under `.sb-square`: the row is `display: grid; grid-template-columns: repeat(var(--sb-bars-per-row, 4), minmax(0, 1fr))`; `.sb-measure` is `white-space: nowrap; min-width: 0`; the metronome dot keeps its place (`.sb-dot` is absolutely placed and must not take a grid cell).
- With `squareRows` unset the rendered markup is unchanged: no `.sb-measure` wrapper, no class.

- [ ] **Step 1: Failing tests.** `splitRowIntoMeasures`: four bars of two cells each give four groups; a row whose first cell has no `barBefore` still starts a group; an empty row gives `[]`. Sheet: with `squareRows={{ barsPerRow: 4, columns: 1 }}` a four-bar row renders four `[data-measure]` children and the sheet has `sb-square`; without it, `container.innerHTML` equals a snapshot taken before your change (take it first, on the unchanged code, and commit it with the test).
- [ ] **Step 2: Run** `npm --prefix frontend test -- src/components/print/songbookLayout.test.tsx src/lib/printChartModel.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run again**, then the whole suite, lint and `tsc -b`. Expected: PASS apart from the known laptop-only failure.
- [ ] **Step 5: Commit** `Web: a sheet can draw square rows, each bar a grid cell (#1087)`.

### Task 3: The hook fits, and the chords view asks for it

**Files:**
- Modify: `frontend/src/components/print/songbookLayout.tsx` (`SongbookLayoutOptions`, `SongbookLayout`, `useSongbookLayout`)
- Modify: `frontend/src/components/BarstockPagedBody.tsx`, `frontend/src/components/BarstockViewer.tsx` (the `<BarstockPagedBody` mount near line 1465)
- Test: `frontend/src/components/print/songbookLayout.test.tsx`, the paged body's and the viewer's existing test files, `frontend/e2e/chords-view.spec.ts`

**Interfaces:**
- Consumes: `chooseChordsFit` (Task 1), `SongbookSheet`'s `squareRows` (Task 2).
- Produces: `SongbookLayoutOptions.squareRows?: boolean` (default false). `SongbookLayout` gains `columns?: number` and `barsPerRow?: number`, set only in square mode. `BarstockPagedBody` takes `squareRows?: boolean` and passes `layout.columns` and `layout.barsPerRow` to every `SongbookSheet` it draws. `BarstockViewer` passes `squareRows={!!derived}`. State at each mount what the parent does: `BarstockViewer` is the only mount of `BarstockPagedBody`; if you find another, it passes nothing.

In square mode the hook:
1. Skips the ladder passes and `fitAlsoFor`.
2. Renders one hidden natural pass at `--sb-scale: 1`, square, with `--sb-bars-per-row` set to the chart's largest bar count and each bar at its `max-content` width; reads each `[data-block]` height (`blockHeight`) and the widest `[data-measure]`.
3. Calls `chooseChordsFit` with those, `contentWidth(geometry)`, the column budget it already computes, and `geometry.columns`.
4. Renders a second hidden pass, square, at the chosen `barsPerRow`, at width `columnWidth({ ...geometry, columns: fit.columns }, scale)` and `--sb-scale: scale`, where `scale = fit.scale * textStepFactor(textStep)`; reads the real heights; always paginates from them with `columns: fit.columns` (a chart that fits paginates to one page).
5. Sets the layout with `scale`, `columns`, `barsPerRow`.

- [ ] **Step 1: Failing tests.** Hook (follow the file's existing way of faking measurements): with `squareRows`, eight four-bar rows on a letter page give `layout.columns === 1`, `layout.barsPerRow === 4`, `layout.scale > 1`, one page; a chart too long for one page at the floor gives more than one page and `scale <= 1`; without `squareRows`, the layout for the same chart is what it was (existing tests untouched and passing). Viewer: mounted with `derived`, the paged body receives `squareRows` true; without, false or absent.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: e2e**, in `frontend/e2e/chords-view.spec.ts`, after the view opens, at 1024x768 and at 390x844: every `.sb-line` has at most `--sb-bars-per-row` bars on one visual line and no `[data-measure]` extends past its row's right edge (bounding boxes); all `[data-measure]` in the first two rows have the same width within 1px; at 1024x768 the computed font size of the first `.sb-chord` is larger than it is for the same chart on `main` (read the `main` value once and write it into the spec as a number with a comment). Save one screenshot per viewport with `page.screenshot` to the path in `CHORDS_FIT_SHOTS` when that variable is set (never into the repo).
- [ ] **Step 5: Run** the unit suite, lint, `tsc -b`, and `PLAYWRIGHT_PORT=5187 npm --prefix frontend run test:e2e -- chords-view.spec.ts` (check `frontend/package.json` for the e2e script's real name). Expected: PASS.
- [ ] **Step 6: Commit** `Web: the chords view draws square rows in type as large as fits one page (#1087, Phase 3)`.
