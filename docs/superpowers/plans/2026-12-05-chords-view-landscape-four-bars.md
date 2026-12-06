# Chords view: four bars a row in landscape — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a landscape page the chords view keeps four bars to a row at a smaller type size instead of dropping to two bars a row. Web only.

**Architecture:** The chords view is the BarStock viewer drawing a derived chart with `squareRows`; `useSongbookLayout` measures the bars once and asks `chooseChordsFit` for columns, bars a row and scale. `chooseChordsFit` already has a `preferFullRows` input, set only on the phone page. This plan sets it on every landscape page too, and makes the paged fallback honour it, which today tries two columns of two bars before one column of four.

**Tech Stack:** React, TypeScript, vitest, Playwright (headless Edge, port 5180).

**Spec:** `docs/superpowers/specs/2026-11-29-chords-view-and-form-file-design.md` ("Four bars to a row, always"), with the ruling of 2026-12-05 below. The bass player was shown both layouts at 1024x768 on 2026-12-04 and chose four bars a row with smaller type; Nico ruled it built next.

## Global Constraints

- Web only: every change is under `frontend/`, plus one line in `docs/decisions.md`. Commit subjects start `Web:`.
- No `cd` in any shell command: absolute paths and `git -C`. Unit tests run as `npm --prefix <worktree>/frontend test -- <paths relative to frontend/>`; e2e as `npm --prefix <worktree>/frontend run test:e2e -- e2e/chords-view.spec.ts`. Run `npm --prefix <worktree>/frontend ci` once before the first e2e run (a symlinked `node_modules` breaks e2e).
- The gate before each commit: the touched tests pass, `npm --prefix <worktree>/frontend run lint` and `npm --prefix <worktree>/frontend run build` are clean.
- Never touch port 5173. E2e uses 5180; if another lane holds it, set `PLAYWRIGHT_PORT`.
- Browser tests run headless. Never `--headed`, `--debug`, `--ui` or `PWDEBUG`.
- Pure logic stays in `chordsViewFit.ts` and `songbookGeometry.ts`; components only pass values.
- Portrait behaviour does not change: a portrait full-size page keeps the rule that the half row wins when its scale is more than `CHORDS_FIT_HALF_ROW_GAIN` times the full row's, and the portrait phone page is as it is today. No constant in `chordsViewFit.ts` changes value.
- No new props on `BarstockPagedBody`, `BarstockViewer` or `GrooveSyncFollower`: both mount sites reach the change through `useSongbookLayout`.
- Known failing test on this laptop, not caused by this work: `src/hooks/useIncludeStamp.import.test.tsx`.
- Each commit message ends with a blank line and then these two lines:
  `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`
  `Claude-Session: https://claude.ai/code/session_01Qbg5FtN4ytT65ZBPBzTVaR`

## Review Focus

1. A landscape phone (844x390) with wide bars: today two columns of two bars; expected one column of four bars, paged. Task 1 pins the arithmetic, Task 2 the page.
2. A landscape phone with narrow bars, where two columns of four bars are legible: expected unchanged (two columns, four bars). Task 1.
3. A chart whose four-bar row is not legible at the floor in any column count: expected the half row, as today, never a bar wider than its track. Task 1.
4. A panel docked beside the chart in landscape (the viewer docks panels at 1000 px and wider) narrows the page, and the page may become taller than wide while the panel is open. Expected: the fit follows the page's own shape, so the bars a row may change while the panel is open and return when it closes, and no bar overflows in either state. Task 2's e2e already switches Lyrics through the docked panel at 1024x768 and reads the fit after it closes; it adds the bars-a-row assertion after the close.
5. Portrait at 768x1024 and 390x844: bars a row and scale are what they were before this branch. Task 2 records them before the change and asserts they are equal after.

---

### Task 1: The paged fallback keeps the full row when `preferFullRows` is set

**Files:**
- Modify: `frontend/src/lib/chordsViewFit.ts` (the fallback loop at lines 139-154, the header comment at lines 1-16, the `preferFullRows` doc comment at lines 49-52)
- Test: `frontend/src/lib/chordsViewFit.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `chooseChordsFit(input: ChordsFitInput): ChordsFit`, same signature. New behaviour only when `input.preferFullRows` is true and no candidate fits one page: the fallback tries the widest row at every column count (most columns first) before it tries the half row at any column count. With `preferFullRows` unset the order is as today (columns outermost).

- [ ] **Step 1: Write the failing tests**

Add to `chordsViewFit.test.ts`, using the file's own `rows` helper:

```ts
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
});
```

- [ ] **Step 2: Run and see the second test fail**

Run: `npm --prefix <worktree>/frontend test -- src/lib/chordsViewFit.test.ts`
Expected: "with it, wide bars take one column of four bars" FAILS with `columns: 2, barsPerRow: 2`; the other three pass.

- [ ] **Step 3: Reorder the fallback under `preferFullRows`**

In the loop at lines 152-154, when `raw.preferFullRows` is true iterate `barCandidates` outermost and `columns` from `columnsTried` down to 1 innermost; otherwise keep the present order. The one-column halving loop and the under-the-floor return after it are unchanged.

- [ ] **Step 4: Bring the comments up to date**

The header comment and the `preferFullRows` doc comment say "the phone page". Reword both to: the phone page and any landscape page (2026-12-05), where the widest row is kept whenever it is legible, on one page or paged.

- [ ] **Step 5: Run the file, lint, build**

Run: `npm --prefix <worktree>/frontend test -- src/lib/chordsViewFit.test.ts`
Expected: all pass, including every test that was in the file before.

- [ ] **Step 6: Commit**

Subject: `Web: the chords view's paged fit keeps four bars a row where full rows are preferred.`

---

### Task 2: A landscape page prefers full rows

**Files:**
- Modify: `frontend/src/lib/songbookGeometry.ts` (new export)
- Modify: `frontend/src/components/print/songbookLayout.tsx` (the `chooseChordsFit` call near line 610, its comment, and the header comment at lines 42-50 if it states when four bars are kept)
- Modify: `frontend/e2e/chords-view.spec.ts` (the viewport loop near lines 373-414, the header comment at lines 24-32)
- Modify: `docs/decisions.md` (one line appended)
- Test: `frontend/src/lib/songbookGeometry.test.ts` (create it if the repo has none), `frontend/src/components/print/songbookLayout.test.tsx`

**Interfaces:**
- Consumes: Task 1's `chooseChordsFit` behaviour under `preferFullRows`.
- Produces: `export function isLandscapePage(geometry: SongbookGeometry): boolean` in `songbookGeometry.ts`: true when `pageWidth > pageHeight`, false when they are equal or when either is not a finite number above zero.

- [ ] **Step 1: Record the baseline before any change**

Run the e2e spec on the branch as it stands after Task 1 and note, for the canthelp fixture with lyrics on and with lyrics off, `--sb-bars-per-row` and the first chord's font size at 1024x768, 768x1024 and 390x844 (`readFit` returns `barsPerRow` and `firstChordFontPx`). Put the six pairs in the report. If 1024x768 already reads four bars a row in both states before the change, stop and report DONE_WITH_CONCERNS: the plan's premise is wrong for this fixture.

- [ ] **Step 2: Write the failing unit tests**

`songbookGeometry.test.ts`:

```ts
describe('isLandscapePage', () => {
  it('is true only for a page wider than tall', () => {
    expect(isLandscapePage({ pageWidth: 1088, pageHeight: 816, columns: 2 })).toBe(true);
    expect(isLandscapePage({ pageWidth: 816, pageHeight: 1056, columns: 1 })).toBe(false);
    expect(isLandscapePage({ pageWidth: 800, pageHeight: 800, columns: 1 })).toBe(false);
    expect(isLandscapePage({ pageWidth: NaN, pageHeight: 800, columns: 1 })).toBe(false);
    expect(isLandscapePage({ pageWidth: 800, pageHeight: 0, columns: 1 })).toBe(false);
  });
});
```

`songbookLayout.test.tsx`, beside the existing square-row tests and in their style (spy on `chooseChordsFit`): three cases asserting the `preferFullRows` argument of the call.
- `ladder` on, a landscape geometry (`pageWidth: 1088, pageHeight: 816`): `true`.
- `ladder` on, a portrait geometry (`pageWidth: 816, pageHeight: 1056`): `false`.
- `ladder` off, a portrait geometry: `true` (the phone page, as today).

- [ ] **Step 3: Run and see them fail**

Expected: `isLandscapePage` is not exported; the landscape case reads `false`.

- [ ] **Step 4: Implement**

Add `isLandscapePage`. At the call site pass `preferFullRows: !ladder || isLandscapePage(geometry)` and reword the comment above it to name both cases.

- [ ] **Step 5: E2e: assert bars a row, and add the landscape phone**

In `chords-view.spec.ts`:
- Add `{ width: 844, height: 390, name: '844x390' }` to the viewport list. If the Lyrics switch or the "wait for the full width back" poll does not hold at that size, fix the helper for that viewport, do not drop the case.
- After each `readFit` in the loop (lyrics on, and lyrics off after the panel closes), assert `barsPerRow`: `4` at 1024x768 and at 844x390; at 768x1024 and 390x844 the value recorded in Step 1.
- At 768x1024 and 390x844 also assert `firstChordFontPx` is within 0.5 px of Step 1's value.
- Replace the header comment's "(the page's own choice: four, or two where that makes the type clearly larger)" with: "(the page's own choice: four on a phone and on any landscape page whenever four are legible; on a portrait full-size page, two where that makes the type clearly larger)".

Run: `npm --prefix <worktree>/frontend run test:e2e -- e2e/chords-view.spec.ts`
Expected: all pass. With the Step 4 change reverted, the 1024x768 or the 844x390 case fails on `barsPerRow`; say in the report which one you saw fail.

- [ ] **Step 6: Pictures for the by-eye check**

Run the spec once more with `CHORDS_FIT_SHOTS=/Users/nico/.claude/state/musicforge-landscape-2026-12-05` set, and list the files written in the report. Nothing from that folder is committed.

- [ ] **Step 7: Record the ruling**

Append one line to `docs/decisions.md`, in the file's own form:

`- 2026-12-05 (Nico, in session, on the bass player's answer of the same day to two pictures at 1024x768): on a landscape page the chords view keeps four bars to a row at a smaller type size; it no longer takes two bars a row for larger type there, and a chart that pages in landscape takes one column of four bars before two columns of two. A portrait full-size page keeps the rule of 2026-11-29 (two bars a row where that makes the type clearly larger). Plan: docs/superpowers/plans/2026-12-05-chords-view-landscape-four-bars.md.`

- [ ] **Step 8: Gate and commit**

Run the unit files touched, plus `src/components/BarstockPagedBody.test.tsx`, `src/components/BarstockViewer.paged.test.tsx`, `src/components/GrooveSyncFollower.test.tsx` and `src/App.chordsView.test.tsx`; then lint and build.
Subject: `Web: the chords view keeps four bars a row on a landscape page.`

---

## Not in this plan

The three tunes that draw two bars a row at 390 px in portrait (Can't Help Lovin' Dat Man, The Man I Love, How Long). Their four-bar row is not legible at the floor: by arithmetic a bar wider than about 126 design px forces the half row at that width. The remedy is a choice of look (a lower floor, a harder squeeze of crowded bars, or two bars a row as now), so it goes to Nico as measured widths and pictures of each option, the same way the landscape question went to the bass player. That spike runs after this branch merges and commits nothing.

Also seen and left: How Long at 390 px draws smaller with Lyrics off than on, because a chart that fits one page shrinks to fit it while a chart that pages draws at full size.
