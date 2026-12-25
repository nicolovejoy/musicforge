# PDF viewer re-fits the page when the window's size changes

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Browser zoom (Cmd +) or a window resize with a chart open in the PDF viewer no longer cuts off the top of the page.

**Architecture:** Web only. The PDF viewer fits the page at document load and re-fits only when the orientation flips (`frontend/src/components/PDFViewer.tsx`, the resize effect near line 525). The page sits in a centred, `overflow-hidden` box, so a page left taller than the box is clipped top and bottom with no scroll. The fix re-fits on any viewport size change, unless the person has pinched to their own zoom. The decision is a pure function in `pdfViewerLogic.ts`.

**Tech Stack:** TypeScript, React, Vitest, Playwright (headless, Edge).

**Spec:** none in the repo. Reproduced 2026-12-24 in headless Edge on a 1440x900 window: at an emulated 200% (720x450) the page top sits at -211 px; a reload at that zoom fits. Approved by the owner the same day.

## Global Constraints

- The BarStock viewer is not touched: it already re-lays on every resize.
- A person's pinch zoom survives a size change: the re-fit runs only while the scale is still the last fitted scale (within 0.01) and no pinch is in progress. An orientation flip re-fits always, as today.
- The chart box keeps its classes: no scroll container is added and no backdrop changes.
- No `cd` in Bash: absolute paths, `git -C <worktree>`, `npm --prefix <worktree>/frontend`.
- Browser tests run headless on Edge; never headed, `--debug` or `--ui`. Never port 5173. The e2e port is 5180; if another checkout holds it, set `PLAYWRIGHT_PORT=5191`. Run `npm --prefix <worktree>/frontend ci` once in the worktree before any e2e run. No video and no trace screenshots locally.
- Gates before the commit: the task's test files, the whole Vitest suite, `npm --prefix <worktree>/frontend run lint`, `npm --prefix <worktree>/frontend run build`, and the new e2e spec. Known failure on a laptop, not yours: `src/hooks/useIncludeStamp.import.test.tsx`.
- Commit message: one sentence starting `Web: `, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

- The resize handler closes over state: the scale and the last fitted scale it compares must be current at the time of the event, not the values of the render that installed it.
- The wide-screen two-page layout: a size change that moves the viewer between one page and two re-fits to the new layout's scale.
- Every place that sets the scale from a fit (document load, orientation flip, the split or docked-panel width effect near line 592) records it as the last fitted scale, or the next size change is taken for a pinch.
- The swipe-down-to-close check (`scale <= calculateOptimalScale() + 0.01`, near line 963) still closes at fit after a re-fit.
- Fullscreen entry and exit change the viewport size: the page fits after each.

---

### Task 1: Re-fit on a viewport size change

**Files:**
- Modify: `frontend/src/components/pdfViewerLogic.ts`
- Modify: `frontend/src/components/PDFViewer.tsx` (the resize effect near 525-546; the fit calls near 534, 592 and 786)
- Test: `frontend/src/components/pdfViewerLogic.test.ts`
- Test: a new `frontend/src/components/PDFViewer.refitOnResize.test.tsx`, modelled on `PDFViewer.splitView.test.tsx`
- Test: a new `frontend/e2e/pdf-viewer-refit.spec.ts`, modelled on `frontend/e2e/viewer-toolbar-widths.spec.ts` (it shows how a spec opens a PDF chart with no sign-in)

**Interfaces:**
- Produces, in `pdfViewerLogic.ts`:

```ts
export const FIT_SCALE_TOLERANCE = 0.01;
export function shouldRefitOnResize(input: {
  orientationChanged: boolean;
  sizeChanged: boolean;
  scale: number;
  lastFitScale: number | null;
  pinching: boolean;
}): boolean;
```

- [ ] **Step 1: Write the failing logic tests** in `pdfViewerLogic.test.ts`:
  - `orientationChanged: true` → `true`, whatever the rest (even `pinching: true`).
  - `sizeChanged: false`, `orientationChanged: false` → `false`.
  - `sizeChanged: true`, `scale: 1.2`, `lastFitScale: 1.2`, `pinching: false` → `true`.
  - `sizeChanged: true`, `scale: 1.205`, `lastFitScale: 1.2` → `true` (inside the tolerance).
  - `sizeChanged: true`, `scale: 2`, `lastFitScale: 1.2` → `false` (a pinched zoom is kept).
  - `sizeChanged: true`, scale at fit, `pinching: true` → `false`.
  - `sizeChanged: true`, `lastFitScale: null` → `true` (nothing fitted yet).
- [ ] **Step 2: Write the failing component test** `PDFViewer.refitOnResize.test.tsx`: render the viewer with a loaded document at a 1440x900 window, read the page's rendered scale; set `window.innerWidth = 720` and `window.innerHeight = 450` and dispatch `resize`; the scale passed to the page is now smaller than before. A second case: after a two-finger pinch that raises the scale, the same resize leaves the scale as pinched.
- [ ] **Step 3: Write the failing e2e spec** `pdf-viewer-refit.spec.ts`: viewport 1440x900, open the PDF chart the way `viewer-toolbar-widths.spec.ts` does, wait for the page canvas; assert its bounding box has `y >= 0` and `y + height <= 900`. Then `page.setViewportSize({ width: 720, height: 450 })` and assert, with `expect.poll`, `y >= 0` and `y + height <= 450`. Then 480x300 and the same bounds.
- [ ] **Step 4: Run** the three; they fail (the logic function is missing, the scale does not change, the canvas top is negative).
- [ ] **Step 5: Implement** `shouldRefitOnResize`, then in `PDFViewer.tsx`: keep the last viewport size and the last fitted scale in refs, record the fitted scale wherever a fit sets the scale, and in the resize handler re-fit when `shouldRefitOnResize` says so. Read the current scale from a ref, not from the effect's closure.
- [ ] **Step 6: Run** `npm --prefix <worktree>/frontend test -- src/components/pdfViewerLogic.test.ts src/components/PDFViewer.refitOnResize.test.tsx`, then every `src/components/PDFViewer.*.test.tsx`, then `npm --prefix <worktree>/frontend run test:e2e -- e2e/pdf-viewer-refit.spec.ts e2e/viewer-toolbar-widths.spec.ts`; all pass. Then the whole suite, lint and build.
- [ ] **Step 7: Commit.** `Web: Zooming the browser or resizing the window with a PDF chart open re-fits the page instead of cutting off its top.`
