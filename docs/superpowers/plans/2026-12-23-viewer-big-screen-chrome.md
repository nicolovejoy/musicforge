# Viewer chrome on big screens Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a wide screen the chart viewers show two PDF pages beside a docked panel, put the tempo in the toolbar pill, enlarge the floating metronome control, and keep the toolbar up 4 s with a mouse-hover hold.

**Architecture:** Web only (`frontend/`). Every decision is a pure function in an existing `*Logic.ts` file with unit tests; `PDFViewer.tsx`, `BarstockViewer.tsx`, `ViewerToolbar.tsx`, `Metronome.tsx` and `useViewerChrome.ts` only wire them. Tasks run in order: all four touch `PDFViewer.tsx`.

**Tech Stack:** React, TypeScript, Tailwind, Vitest + Testing Library, Playwright (headless, `channel: 'msedge'`).

**Spec:** `docs/superpowers/specs/2026-12-23-viewer-big-screen-chrome-design.md`

## Global Constraints

- Worktree: `/Users/nico/src/musicforge/.claude/worktrees/viewer-big-screen-chrome`, branch `web/viewer-big-screen-chrome`. Never work in `/Users/nico/src/musicforge` itself.
- No `cd` in Bash, no shell variables or loops: one literal command per call, absolute paths, `git -C <worktree>`, `npm --prefix <worktree>/frontend test -- <file>`, `npm --prefix <worktree>/frontend run lint`, and for types `npm --prefix <worktree>/frontend run build` is too slow: use `npx --prefix <worktree>/frontend tsc -b <worktree>/frontend`.
- If `frontend/node_modules` is missing in the worktree, run `npm --prefix <worktree>/frontend ci` once, in the foreground.
- Never touch port 5173. Dev and e2e use 5180. Browser tests headless on Edge; never `--headed`, `--debug`, `--ui`.
- Gates for every task: the task's tests, `npm test` for the whole frontend, lint, `tsc -b`. Known failure to ignore: `src/hooks/useIncludeStamp.import.test.tsx` (laptop only). `ImportPdfsDialog.test.tsx` case (g) is flaky.
- Chrome over a chart stays translucent; fix contrast in the foreground. No element other than the floating caret and the new pill button takes the name "Metronome options".
- Reader-facing strings go in the existing copy objects (`METRONOME_CONTROL_COPY`), not inline in components.
- Commit messages: `Web: <plain sentence of what changed>.` ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Do not push.
- iOS is retired: no iOS work, no `ios-parity` notes.

## Review Focus

1. A window resized across the two-page line while a panel is docked: the page pair re-pins (no blank right page, current page stays on screen) and the scale re-fits.
2. A two-page PDF or a last odd page while docked two-up: paging, swipe and the "shown as last" state behave as in undocked landscape.
3. A touch tap on the pill (which fires compatibility mouse events) must not arm the hover hold and pin the toolbar forever on a tablet.
4. The pointer resting on the pill when the pill unmounts or the viewer is covered (Groove Sync follower): the hold is dropped, nothing leaks.
5. The Metronome item folded into ⋯ on a narrow pill while a session is live: the tempo button is not rendered in the pill, and the menu has the "Metronome options" row.

---

### Task 1: Two pages beside a docked panel

**Files:**
- Modify: `frontend/src/components/viewerSplitLogic.ts`, `frontend/src/components/viewerSplitLogic.test.ts`
- Modify: `frontend/src/components/PDFViewer.tsx` (lines near 394-410, 446-452, 573-587), `frontend/src/components/PDFViewer.splitView.test.tsx`
- Modify: `frontend/e2e/landscape-split-view.spec.ts`
- Modify: `docs/superpowers/specs/2026-10-01-landscape-side-panel.md` (mark ruling 3 superseded, one line), `docs/decisions.md` (one line, dated 2026-12-23)

**Interfaces:**
- Produces: `pdfPagesPerView(isLandscape: boolean, split: boolean, chartWidth: number, viewportH: number): number` — not split: 2 in landscape, 1 in portrait (unchanged); split: 2 when `chartWidth > viewportH`, else 1. `broadcastPagesPerView` is unchanged.

- [ ] **Step 1: Failing unit tests** in `viewerSplitLogic.test.ts`:

```ts
it('shows two pages beside a docked panel when the region is wider than tall', () => {
  expect(pdfPagesPerView(true, true, 1920 - 420, 1080)).toBe(2);
});
it('keeps one page beside a docked panel on an iPad in landscape', () => {
  expect(pdfPagesPerView(true, true, 1366 - 420, 1024)).toBe(1);
  expect(pdfPagesPerView(true, true, 1180 - 420, 820)).toBe(1);
});
it('a square region is one page', () => {
  expect(pdfPagesPerView(true, true, 1000, 1000)).toBe(1);
});
it('is unchanged when not docked', () => {
  expect(pdfPagesPerView(true, false, 1920, 1080)).toBe(2);
  expect(pdfPagesPerView(false, false, 820, 1180)).toBe(1);
});
```

Update the existing two-argument cases to the new signature.

- [ ] **Step 2:** Run `npm --prefix <worktree>/frontend test -- src/components/viewerSplitLogic.test.ts`; expect the new cases to fail.
- [ ] **Step 3:** Implement the signature; rewrite the "Ruling 3" doc comment to cite the 2026-12-23 spec.
- [ ] **Step 4:** In `PDFViewer.tsx` pass `chartWidth` and `viewportHeight`; make `calculateOptimalScale` fit a pair when the docked region shows two (its third argument to `calcScale` is "two pages": true when `pagesPerView === 2`, read through a ref like `splitRef`). The existing orientation effect already depends on `pagesPerView`; confirm it re-pins the pair when the count changes with no orientation change, and add that dependency path if it does not.
- [ ] **Step 5: Component tests** in `PDFViewer.splitView.test.tsx`: at a 1920x1080 viewport with the metronome panel open, both page canvases of the pair render (`pagesPerView === 2` evidence the file already uses for undocked landscape); at 1366x1024 only one. Add Review Focus 1: resize 1920x1080 → 1366x1024 with the panel open on page 3 of 4: one page shows and it is page 3. Review Focus 2: a 3-page PDF docked two-up on page 3 shows the lone last page as undocked landscape does.
- [ ] **Step 6:** Update `e2e/landscape-split-view.spec.ts` where it asserts one page while docked: keep that assertion at its iPad-size viewport, add a 1920x1080 case asserting two pages. Run that spec: `npm --prefix <worktree>/frontend run test:e2e -- landscape-split-view.spec.ts --project=<the Edge project name in playwright.config>` on port 5180.
- [ ] **Step 7: BarStock check, no code expected.** In the same e2e run (or a throwaway script under `e2e/_tmp/`, not committed), open a BarStock chart at 1920x1080 with the metronome panel docked and save a screenshot to `/Users/nico/.claude/state/musicforge-big-screen-chrome-2026-12-23/barstock-docked-1920.png`. Report what it shows (columns, page count). Change BarStock code only if it shows a single narrow page with empty room beside it; otherwise report and leave it.
- [ ] **Step 8:** Docs lines, gates, commit: `Web: The PDF viewer shows two pages beside a docked panel when the space left is wider than tall.`

### Task 2: Toolbar stays 4 s, holds under a resting mouse, and the PDF viewer holds it under an open menu

**Files:**
- Modify: `frontend/src/components/pdfViewerLogic.ts` (constants and their comments), `frontend/src/components/pdfViewerLogic.test.ts`
- Modify: `frontend/src/hooks/useViewerChrome.ts`, `frontend/src/hooks/useViewerChrome.test.tsx`
- Modify: `frontend/src/components/PDFViewer.tsx` (`canHideNav`, near line 609), `frontend/src/components/PDFViewer.navLinger.test.tsx`
- Modify: any test or e2e that hard-codes 2500 or 5500 ms (`grep -rn "2500\|5500\|2_500" frontend/src frontend/e2e`), `docs/decisions.md`

**Interfaces:**
- Produces: `NAV_HIDE_MS = 4000`, `NAV_INTERACT_EXTEND_MS = 1500` (a touch on the pill is still 5.5 s in all). `useViewerChrome` keeps its signature; the hold is internal.

- [ ] **Step 1: Failing tests** in `useViewerChrome.test.tsx` (fake timers, a DOM node that `isInViewerToolbar` accepts — reuse the file's existing fixture):
  - `pointerenter`/`pointerover` with `pointerType: 'mouse'` on the toolbar, advance 10 000 ms: still visible.
  - then `pointerleave`/`pointerout` to outside the toolbar, advance 3999 ms: visible; 1 ms more: hidden.
  - Review Focus 3: the same enter with `pointerType: 'touch'`, advance 5501 ms: hidden.
  - Review Focus 4: mouse enters, `covered()` turns true, advance 4000 ms: the hold does not block (hidden or left to the caller's guard exactly as the keyboard hold behaves when covered); unmount with the pointer inside: no timer fires after unmount.
  - In `pdfViewerLogic.test.ts`: `navHideDelay(0, null)` is 4000; base plus extend is 5500.
- [ ] **Step 2:** Run both files; expect failures.
- [ ] **Step 3:** Change the constants; extend each constant's comment with "2026-12-23: Bill could not pick an icon in 2.5 s".
- [ ] **Step 4:** In `useViewerChrome.ts` add a `mouseOverToolbarRef` beside `keyboardFocusInToolbarRef`: set on a document-level `pointerover` whose target `isInViewerToolbar` and whose `pointerType === 'mouse'`; cleared on `pointerout` whose `relatedTarget` is not in the toolbar, then `show()` so the base delay runs from the leave. `canHideChrome` returns false while it is set and the toolbar is still in the document and not covered. Update the hook's doc comment: movement over the chart still reveals nothing; resting on the visible pill holds it.
- [ ] **Step 5: PDF menu guard, test first.** In `PDFViewer.navLinger.test.tsx`: open the ⋯ menu, advance 10 000 ms, assert the toolbar and the menu are still shown; same for the share menu. If either test passes before any code change, the viewer already holds: delete that test's premise from the commit message and report it. Otherwise add the ⋯ and share menus' open refs to `canHideNav`, the way `BarstockViewer.tsx` `canHideToolbar` does.
- [ ] **Step 6:** Fix every timing literal the grep finds. Gates. Add the `docs/decisions.md` line. Commit: `Web: The viewer toolbar stays 4 seconds, never hides under a resting mouse, and the PDF viewer keeps it up while a menu is open.`

### Task 3: The tempo in the toolbar pill

**Files:**
- Modify: `frontend/src/components/ViewerToolbar.tsx` (props near line 79, controls near 201, pill near 342, menu rows), `frontend/src/components/ViewerToolbar.test.tsx`
- Modify: `frontend/src/utils/viewerToolbarLogic.ts` and its test only if the pill's width budget needs the extra button (see Step 4)
- Modify: `frontend/src/components/PDFViewer.tsx` (near 1056-1066 and the toolbar's `metronome` prop), `frontend/src/components/BarstockViewer.tsx` (near 1017-1025)
- Modify: `frontend/src/components/PDFViewer.sharedToolbar.test.tsx`, `frontend/src/components/BarstockViewer.toolbarWidth.test.tsx` if widths move

**Interfaces:**
- Produces: `ViewerToolbar`'s `metronome` prop becomes `{ onPress: () => void; sessionActive: boolean; iconTone: string; bpm?: number; onOpenOptions?: () => void }`. Both viewers pass `bpm: metronome.bpm` and `onOpenOptions: () => openSurface('metronome')` (BarStock: its equivalent opener).

- [ ] **Step 1: Failing tests** in `ViewerToolbar.test.tsx`:
  - session active, `bpm: 132`: the pill has a button named `Metronome options` showing `132`; clicking it calls `onOpenOptions` and not `onPress`; the `Metronome` button still calls `onPress`.
  - no session: no `Metronome options` button anywhere.
  - Review Focus 5: layout with `metronome` in `overflow` and a session active: no tempo button in the pill; the open ⋯ menu has a `Metronome` row followed by a `Metronome options` row that calls `onOpenOptions`.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Render the tempo button directly after the Metronome `PillButton` when `metronome.sessionActive && metronome.bpm != null && metronome.onOpenOptions && inPill('metronome')`: the pill's button height, key-chip type (19px bold, `tabular-nums`, `text-ink-strong`), `aria-label={METRONOME_CONTROL_COPY.options}`, a `Tooltip` with the same text. Add the menu row with the same label after the Metronome row when the item is in overflow.
- [ ] **Step 4: Width.** `viewerChromeLayout` decides what folds from measured or budgeted widths. Read how it budgets an item; if the tempo button can make the pill overflow at a width where Metronome is still in the pill (check 390, 768 and 820 px with every item present and a session live), give the metronome item its extra width in that budget while a session is live, with a unit test at each width in `viewerToolbarLogic.test.ts`. If the layout is measured from the DOM and adapts by itself, add one `BarstockViewer.toolbarWidth.test.tsx` case proving it and change no logic.
- [ ] **Step 5:** Wire both viewers. In each viewer's component test assert: start a session, the pill shows the bpm, a click on it opens the metronome panel, and the two existing `within(floating)…'Metronome options'` lookups still resolve to one element each.
- [ ] **Step 6:** Check `e2e/barstock-paged-sheet-geometry.spec.ts:261` still scopes its `Metronome options` lookup to the floating control (it does, via `control.`); grep e2e for any unscoped lookup of that name and scope it. Gates. `docs/decisions.md` line. Commit: `Web: While a metronome is running or paused, the viewer toolbar shows the tempo, and a tap on it opens the metronome panel.`

### Task 4: A larger floating metronome control on a big screen

**Files:**
- Modify: `frontend/src/components/metronomeControlLogic.ts`, `frontend/src/components/metronomeControlLogic.test.ts`
- Modify: `frontend/src/components/Metronome.tsx` (`CONTROL_BUTTON`, `READOUT`, `MetronomeFloatingControl` near 786-830 and its icon sizes), `frontend/src/components/MetronomeFloatingControl.test.tsx`
- Modify: `frontend/src/components/PDFViewer.tsx` (near 1596-1608), `frontend/src/components/BarstockViewer.tsx` (near 1338-1356; the phone dock at 1313-1333 stays small), `frontend/src/components/GrooveSyncFollower.tsx` (near 1139-1150)
- Maybe modify: `frontend/src/lib/songbookGeometry.ts` (`PAGE_INDICATOR_BAND_PX`, line 227 and its use at 258) and its test
- Modify: `frontend/src/components/PDFViewer.metronomeInset.test.tsx`, `docs/decisions.md`

**Interfaces:**
- Produces, in `metronomeControlLogic.ts`:
  - `type FloatingControlSize = 'regular' | 'large'`
  - `floatingControlSize(viewportW: number, viewportH: number): FloatingControlSize` — `'large'` exactly when `splitViewportFits(viewportW, viewportH)` (landscape and at least 1000px wide).
  - `floatingControlPlacement(viewportW: number, viewportH: number): { right: number; bottom: number; height: number }` — large: `{ right: 32, bottom: 32, height: 56 }`; regular: `{ right: floatingControlInset(w, h), bottom: 16, height: 40 }`.
  - `pagedControlGround(letterboxPx: number, placement?: { bottom: number; height: number })` uses the placement's midline (defaults keep today's result).
- `MetronomeFloatingControl` gains `size?: FloatingControlSize` (default `'regular'`): large is 56px buttons (`h-14 w-14`), a 56px readout with 26px type, icons scaled to match.

- [ ] **Step 1: Failing unit tests** in `metronomeControlLogic.test.ts`:

```ts
expect(floatingControlSize(1920, 1080)).toBe('large');
expect(floatingControlSize(1366, 1024)).toBe('large');
expect(floatingControlSize(1000, 700)).toBe('large');
expect(floatingControlSize(999, 700)).toBe('regular');
expect(floatingControlSize(820, 1180)).toBe('regular');   // portrait iPad
expect(floatingControlSize(844, 390)).toBe('regular');    // phone landscape
expect(floatingControlPlacement(1920, 1080)).toEqual({ right: 32, bottom: 32, height: 56 });
expect(floatingControlPlacement(820, 1180)).toEqual({ right: 64, bottom: 16, height: 40 });
expect(floatingControlPlacement(390, 844)).toEqual({ right: 16, bottom: 16, height: 40 });
```

- [ ] **Step 2:** Run; expect failures. Implement.
- [ ] **Step 3:** `MetronomeFloatingControl.test.tsx`: with `size="large"` the Play button and readout carry the 56px classes and the readout the 26px type; default is unchanged (the existing assertions stay green untouched).
- [ ] **Step 4:** Implement the `size` prop. Each of the three hosts passes `size={floatingControlSize(viewportWidth, viewportHeight)}` and positions the anchor from `floatingControlPlacement` (inline `right`/`bottom` styles in place of `bottom-4`; BarStock still adds `panelWidth` to `right`). The BarStock phone dock and SongForge pass nothing.
- [ ] **Step 5: Keep it off the music.** `songbookGeometry.ts:258` reserves `PAGE_INDICATOR_BAND_PX` at the page's foot. Take headless screenshots with a session live and the panel closed, in both viewers, at 1920x1080 and 1366x1024, saved under `/Users/nico/.claude/state/musicforge-big-screen-chrome-2026-12-23/` (`pdf-1920.png`, `pdf-1366.png`, `barstock-1920.png`, `barstock-1366.png`). Read each image. If the larger control overlaps the BarStock page's last system or footer, make the reserved band a function of the control's placement (`bottom + height + clearance`) for large viewports, with a geometry unit test, and retake the shot. In the PDF viewer the page is fixed pixels: report whether the control covers music on a standard chart (it covers the bottom margin today); do not move page content.
- [ ] **Step 6:** Update `PDFViewer.metronomeInset.test.tsx` and any e2e that pins the control's box (`grep -rn "floating-control" frontend/e2e`) for large viewports. Gates, including `npm --prefix <worktree>/frontend run test:e2e -- barstock-paged-metronome.spec.ts barstock-paged-sheet-geometry.spec.ts`. `docs/decisions.md` line. Commit: `Web: On a wide landscape screen the floating metronome control is larger and sits further in from the corner.`
