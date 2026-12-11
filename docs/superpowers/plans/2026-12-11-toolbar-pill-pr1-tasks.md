# Task list: toolbar pill PR 1, the PDF viewer's pill takes the new look

2026-12-11. Platform: **Web**. Parent plan: `docs/superpowers/plans/2026-12-08-viewer-toolbar-pill.md` (PR 1). Spec: `docs/superpowers/specs/2026-12-08-barstock-toolbar-pill-design.md` as changed by the round 2 rulings in `docs/decisions.md`. Where the parent plan and the spec disagree, the parent plan is right.

## Global Constraints

- Only the PDF viewer's toolbar pill changes. `BarstockViewer.tsx` and every other floating surface (page pill, page count toast, metronome control, setlist note surface, the ⋯ and share menus) keep their look. `VIEWER_CHROME_BACKDROP`, `VIEWER_CHROME_BACKDROP_FLAT` and `VIEWER_MENU_SURFACE` are not edited.
- The pill's look ("ink C"), exact values: icons and labels in ember ink `#8A3D1E`; surface white at 72%, **no blur** (no `backdrop-blur` class on the pill); border `rgba(138,61,30,0.55)`, 2 px. The key chip keeps its ember tint and line. Close is unchanged (filled `bg-accent-press`, outside the pill).
- The toolbar wrapper's top is `calc(env(safe-area-inset-top, 0px) + 1.5rem)`. The song note badge stays at 1rem. Nothing else in the PDF viewer moves.
- Chrome over a chart stays translucent: a contrast failure is fixed in the foreground, never by deepening the surface.
- No `cd` in Bash: absolute paths, `git -C`, `npm --prefix <worktree>/frontend test -- <file>`. Never touch port 5173 (dev and e2e are pinned to 5180).
- Gates before a commit: the touched unit tests pass, `npm --prefix <worktree>/frontend run lint` passes, `npx tsc -b` passes from `frontend/`. Known failure to ignore: `src/hooks/useIncludeStamp.import.test.tsx` (laptop only).
- Browser tests run headless on Edge. Never `--headed`, `--debug`, `--ui`.
- Pure logic goes in `*Logic.ts`; components are thin shells.

### Task 1: The pill surface constant and the ember ink scope

Files: `frontend/src/utils/viewerToolbarLogic.ts`, `frontend/src/styles/theme.css`, a new unit test `frontend/src/utils/viewerPillInk.test.ts`.

1. In `viewerToolbarLogic.ts`, beside `VIEWER_CHROME_BACKDROP`, add:
   - `VIEWER_PILL_SURFACE_ALPHA = 0.72`
   - `VIEWER_PILL_SURFACE = 'bg-white/[0.72]'` (a literal class string; Tailwind cannot build it from the number, so a test asserts the two agree, as `PDFViewer.chromeBackdrop.test.tsx` does for the wash)
   - `VIEWER_PILL_INK = '#8A3D1E'`
   - `VIEWER_PILL_BORDER = 'border-2 border-[rgba(138,61,30,0.55)]'`
   - a doc comment: used by the toolbar pill alone; ruled 2026-12-08 round 2; no blur, so nothing blurred sits in the installed app's top strip.
2. In `theme.css`, add a scope `.viewer-pill-ink`, a sibling of `.viewer-floating-ink`, placed after it. It re-points **every token `.viewer-floating-ink` defines**. All text tiers (`--mf-text-strong`, `--mf-text`, `--mf-text-hover`, `--mf-text-muted`, `--mf-text-dim`, `--mf-text-faint`), `--mf-accent`, `--mf-accent-ink` and `--mf-live` are `#8A3D1E`. `--mf-danger` stays `#7F1D1D`. `--mf-floating-halo` stays `#FFFFFF`. `--mf-border-strong` is `#8A3D1E`. `--mf-focus` keeps the value `.viewer-floating-ink` gives it. Surface tokens that `.viewer-floating-ink` re-points to black tints become ember tints at the same alphas (`rgba(138, 61, 30, <same alpha>)`), so hover and pressed states stay translucent. A comment says what it is for and where it was ruled.
3. Unit test `viewerPillInk.test.ts` (pure maths, no DOM; reuse an existing contrast helper if the repo has one, grep `contrastRatio`):
   - the class string's alpha matches `VIEWER_PILL_SURFACE_ALPHA`;
   - `VIEWER_PILL_SURFACE` and `VIEWER_PILL_BORDER` contain no `backdrop-blur`;
   - `#8A3D1E` on white at 72% over a white page is at least 4.5:1;
   - `#8A3D1E` on white at 72% over the studio ground `#14110E` is at least 3:1 (the parent plan computes about 4.0:1; assert the real number to one decimal in the test name or a comment);
   - `theme.css` holds a `.viewer-pill-ink` block that defines every custom property `.viewer-floating-ink` defines (read the file as text and compare the property name sets).

Nothing mounts the new names in this task. Commit: `Web: the toolbar pill's surface constant and ember ink scope.`

### Task 2: The PDF viewer's pill takes the look, 24 px below the safe area

Files: `frontend/src/components/PDFViewer.tsx` and the tests that pin the pill.

1. `PDFViewer.tsx`, the element `data-testid="pdf-toolbar-pill"`: replace `viewer-floating-ink ${VIEWER_CHROME_BACKDROP} ... border-2 border-line` with `viewer-pill-ink ${VIEWER_PILL_SURFACE} ... ${VIEWER_PILL_BORDER}`. Keep `flex items-center gap-1.5 rounded-full p-1` and the handlers.
2. The wrapper `data-testid="pdf-toolbar"`: class `top-[4.5rem]` becomes `top-6`, the inline `top` becomes `calc(env(safe-area-inset-top, 0px) + 1.5rem)`, and the comment is rewritten to say 24 px below the safe area, ruled 2026-12-08 round 2 (it supersedes the 2026-09-02 half inch).
3. Read every child of the pill. Any child that sets its own text colour, border or hover colour that would now be wrong on the white surface is fixed in the foreground. The key chip keeps its ember tint and line. The menus hung off the pill (`VIEWER_MENU_SURFACE`, the two `viewer-floating-ink` drop-downs) keep their own scope and are not changed; confirm their ink does not inherit ember. Menus that were `VIEWER_CHROME_BACKDROP_FLAT` "because they nest inside the already-blurred pill": if any still exist in the PDF viewer, report it, do not restyle.
4. Things that assume the old 4.5rem top: `joinBadgeLogic.ts` and `GrooveSyncJoinBadge.tsx` say the toolbar row starts at 4.5rem. Read them. If the badge's offset inside the chart viewer was chosen to clear the toolbar, work out whether it still clears a 68 px pill at 24 px (covering 24 to 92 px below the inset) and adjust the number and its test, or fix only the comment if the number still holds. Grep `4.5rem`, `top-[4.5rem]` and `72` near "toolbar" across `frontend/src` and `frontend/e2e` for others.
5. Unit tests: `PDFViewer.chromeBackdrop.test.tsx` and any test that reads the pill's class string (`grep -rn "pdf-toolbar-pill" frontend/src`), `viewerFloatingHalo.test.ts` if it names the pill, `keyChipContrast.test.ts` if its assumed backdrop under the chip was the grey wash (the chip now sits on white at 72%; re-measure, and if the chip fails, fix its foreground). Add a test that the pill carries `viewer-pill-ink`, the surface and border constants, and no `backdrop-blur`.
6. e2e (the worktree needs `npm ci` in `frontend/` first; use a free port per the repo's Playwright config, never 5173): `e2e/readability-sweep.spec.ts` (its sampler must be told the PDF toolbar's new surface and ink; re-measure), `e2e/notch-top-controls.spec.ts` (the new top), and `e2e/viewer-toolbar-tap-to-hide.spec.ts`, `e2e/viewer-overlay-layering.spec.ts`, `e2e/studio-ground.spec.ts` where they read the pill's position or colour. Run each touched spec and report the pass counts.
7. Screenshots for the by-eye review, with `page.screenshot` in a scratch spec or script that is **not committed**: a PDF chart open with the toolbar showing at 390×844, 820×1180 and 1366×1024, saved to `/Users/nico/.claude/state/musicforge-pill-pr1/`. Say in the report what the pill covers at each width (title, composer line, first chord row).

Commit: `Web: the PDF viewer's toolbar pill is ember on a white tint, 24 px below the safe area.`
