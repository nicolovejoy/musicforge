# Task list: toolbar pill PR 3, the PDF viewer moves onto the shared component

2026-12-17. Platform: **Web**. Parent plan: `docs/superpowers/plans/2026-12-08-viewer-toolbar-pill.md` (PR 3). Spec: `docs/superpowers/specs/2026-12-08-barstock-toolbar-pill-design.md` as changed by the round 2 rulings of 2026-12-08 and the four rulings of 2026-12-11 in `docs/decisions.md`. Where the parent plan and the spec disagree, the parent plan is right. PR 1 (the look), PR 2 (BarStock mounts `ViewerToolbar`) and the count's own surface are merged.

## Global Constraints

- **One toolbar.** After this PR `PDFViewer.tsx` draws its toolbar only through `<ViewerToolbar testIdPrefix="pdf" layer="z-[70]" …>`, and its share panel only through `<ViewerSharePanel>`. `pdfToolbarLayout`, `PDF_ITEM_PRIORITY`, `PDF_ROW_GEOMETRY`, `PdfToolbarItem`, `PdfToolbarInput` are gone.
- **What a reader gains in the PDF viewer:** the count ("3/12") left of the pill when `setlistNav` is set and the chart region is 640 px or wider, with "Song 3 of 12" read at every width; "Previous song" and "Next song" as the first two rows of ⋯ when `setlistNav` is set; one `h1` with the chart's title, `sr-only`. The Fullscreen row shows only where `document.fullscreenEnabled` is true.
- **What must not change in the PDF viewer:** every control's availability gate, handler, accessible name and disabled state; the ⋯ rows' order apart from the two new first rows (folded and menu-only items in priority order, then Fullscreen, Share/Download, Edit details, Edit songs, Send feedback, then Delete chart); "Delete chart" as the delete label and the same confirm text; the floating surfaces' rules (one open at a time, outside tap, Escape); the pill's linger (a touch in the pill extends it, Close does not); Close dismisses an open metronome, then an open Chart Options, then closes; `pdf-toolbar`, `pdf-toolbar-pill`, `data-viewer-toolbar`, `data-viewer-close`; the toolbar's layer `z-[70]` and place (24 px below the safe area); the song note badge's place and layer (`z-[60]`); the leader's indicator at the bottom left with its own small share menu.
- BarStock's behaviour does not change. It gets no Fullscreen (PR 4).
- No visible title, no Previous/Next buttons and no top-left cluster in the chrome.
- "Chart Options" is the key chip's accessible name, and no other element takes it.
- Chrome over a chart stays translucent: a contrast failure is fixed in the foreground, never by deepening the surface. `VIEWER_PILL_SURFACE`, `VIEWER_CHROME_BACKDROP` and `VIEWER_MENU_SURFACE` are not edited.
- Comments describe what is there now. A comment that carries a reason still in force moves with the code it explains.
- Pure logic goes in `*Logic.ts`; components are thin shells. Reader-facing strings that live in copy files stay there.
- No `cd` in Bash: absolute paths, `git -C <worktree>`, `npm --prefix <worktree>/frontend test -- <file>`. One plain command per Bash call, no shell variables or loops. Never touch port 5173; e2e in this worktree runs with `PLAYWRIGHT_PORT=5183`.
- Gates before a commit: the touched unit tests pass, `npm --prefix <worktree>/frontend run lint` passes, `<worktree>/frontend/node_modules/.bin/tsc -b <worktree>/frontend/tsconfig.json` passes. e2e runs as `PLAYWRIGHT_PORT=5183 npm --prefix <worktree>/frontend run test:e2e -- e2e/<spec>`. Known failure to ignore: `src/hooks/useIncludeStamp.import.test.tsx` (laptop only).
- Browser tests run headless on Edge. Never `--headed`, `--debug`, `--ui`.

### Task 1: The shared menu gains the "Edit songs" row

Files: `frontend/src/utils/viewerToolbarLogic.ts`, `frontend/src/utils/viewerToolbarLogic.test.ts`, `frontend/src/components/ViewerToolbar.tsx`, `frontend/src/components/ViewerToolbar.test.tsx`, `frontend/src/components/BarstockViewer.tsx` (one line).

The PDF viewer's ⋯ has a row the shared menu does not know: the contents editor's, between Edit details and Send feedback.

1. `ViewerMenuRow` gains `'editSongs'`. `menuRows`'s input gains `editSongs: boolean` (required); the row comes directly after `editDetails` and before `feedback`, in the same group.
2. `ViewerToolbarProps['tail']` gains `editSongs: ViewerMenuAction | null` (required). `ViewerToolbar` passes `editSongs: tail.editSongs != null` to `menuRows` and draws the row as it draws `editDetails`.
3. `BarstockViewer.tsx` passes `editSongs: null`.
4. Tests first. `menuRows`: the full order with everything on now includes `editSongs` between `editDetails` and `feedback`; with only `editSongs` on, its group is that one row with no stray divider. `ViewerToolbar`: with `tail.editSongs` set, ⋯ lists its label directly after Edit details, and pressing it closes the menu, then calls `onPress`; with null there is no such row.

Commit: `Web: the shared viewer menu has a row for a PDF's songs.`

### Task 2: The PDF viewer mounts the shared toolbar

Files: `frontend/src/components/PDFViewer.tsx`, the `PDFViewer.*.test.tsx` files and `SongNoteBadge.viewers.test.tsx` where their assertions are affected, and a new `frontend/src/components/PDFViewer.sharedToolbar.test.tsx`.

Read first: `BarstockViewer.tsx`'s `<ViewerToolbar …>` mount and the `viewerChromeLayout` call above it. It is the model for this one.

1. `layout = viewerChromeLayout({ chartWidth, remPx: rootFontPx, keyChip, inSetlist: !!setlistNav, present })`, with today's gates moved over unchanged: `share`, `addToSetlist`, `chordChart`, `versions`, `bandNote`, `listen`, `shareLink`, `returnToSession`. `keyChip` is today's `chartOptions` gate (`instrument && onUpdateRendition && metadata && keyChip`).
2. `<ViewerToolbar testIdPrefix="pdf" layer="z-[70]" visible={showNav} onInteract={extendNavLinger} …>` replaces the whole `pdf-toolbar` element. Each prop comes from the code it replaces:
   - `count` and `songNav` from `setlistNav`, as in BarStock.
   - `share.panel` renders `<ViewerSharePanel anchor={anchor} …>` with today's `handleShare` and Stop Sharing handlers.
   - `print.disabled` is `printPreparing || !pagesActions.print`; `print.busy` is `printPreparing`.
   - `menu.header` is not passed.
   - `menuItems`: `listen`, `shareLink`, `bandNote` (as BarStock renders `SetlistNoteMenuItem`), `chordChart` (with `busy: chordChartBusy`), `versions`. Icons as today.
   - `tail`: `fullscreen: { active: isFullscreen, onToggle: toggleFullscreen }`; `download` null when `pageRange` is set, else its label stays `'share' in navigator ? 'Share' : 'Download'`; `editDetails` when `onEditDetails`; `editSongs` when `showsEditSongsRow(!!onEditSongs, pageRange, docPages)`; `feedback` null while `isFollowing`; `delete` with the label "Delete chart" when `onDelete`.
   - `onClose` switches on `closeTapAction({ metronomeOverlay: showMetronomeOverlay, chartOptions: showChartOptionsModal })`.
   - `children`: the portaled `AddToSetlistModal` and the `SetlistNotePanel`, with their gates unchanged.
3. Delete the local `renderMenuItem`, `sharePanel`, `menuRow`, `inPill`, `inMenu`, `row`, and every import nothing uses any more.
4. One `h1` in the chart region with `metadata.songTitle`, `className="sr-only"`, rendered when `metadata` is set. The PDF page is a canvas, so without it the viewer has no heading.
5. The song note badge box takes its place from `VIEWER_NOTE_BADGE_PLACE`. Its comment keeps the open item (an open note lies under the pill at phone width, unruled).
6. `viewerToolbarLogic.ts` is not edited in this task: the old PDF names stay, unused, until Task 3.
7. Tests.
   - New `PDFViewer.sharedToolbar.test.tsx`, written first and seen to fail: in a setlist at a wide window the count reads "3/12" and "Song 3 of 12" is in the document; at 390 px only the hidden line is; ⋯ lists "Previous song" then "Next song" first, each calls its handler and closes the menu; outside a setlist there is no count and neither row; there is exactly one `h1`, it holds the title and is `sr-only`; with `document.fullscreenEnabled` false or undefined ⋯ has no Fullscreen row, and with it true it has one; for an uploaded PDF with Edit details, Edit songs, feedback and delete all available, the tail rows come in the Global Constraints' order; exactly one element is named "Chart Options" when there is a key chip, and none for an uploaded PDF.
   - Existing tests that look for the Fullscreen row need `document.fullscreenEnabled` set to true. The test DOM does not define it. Use one small shared test helper that sets it and puts it back, not a copy per file. A test that used "Fullscreen" only to find the menu's container, or to tell that the menu is open or closed, must still fail if the menu is in the wrong state: where it asserts the row is absent, make sure the row would be present were the menu open.
   - Tests that read the old `right-5` / `top-6` classes or the old inline `top` read the shared place instead. The test DOM may drop `env()` from inline style; `BarstockViewer.paged.test.tsx` shows how that is read.
   - No test is deleted because it fails. If one pins behaviour the Global Constraints say must not change, the code is wrong.
8. Run the whole unit suite, lint and `tsc -b`.

Commit: `Web: the PDF viewer's toolbar is the shared pill, with the setlist count and song rows.`

### Task 3: The PDF viewer's own toolbar layout goes

Files: `frontend/src/utils/viewerToolbarLogic.ts` and its test, `frontend/src/utils/shareSongLinkLogic.test.ts`, and any file whose comment names what is deleted.

1. Delete `pdfToolbarLayout`, `PdfToolbarInput`, `PdfToolbarItem`, `PDF_ITEM_PRIORITY`, `PDF_ROW_GEOMETRY`. Grep `frontend/src` and `frontend/e2e` for each name; none may remain, in code or in a comment.
2. `viewerToolbarLogic.test.ts`: for each case in the `pdfToolbarLayout` block, either an existing `viewerChromeLayout` case already pins the same behaviour (delete the old one) or it does not (port it to `viewerChromeLayout`). The report lists every deleted case with the case that covers it.
3. `shareSongLinkLogic.test.ts`: its `pdfToolbarLayout` cases move to `viewerChromeLayout`.
4. The file's comments: the header, the section titles and the notes on `TOOLBAR_BUTTON`, `VIEWER_CHROME_BACKDROP`, `VIEWER_PILL_GEOMETRY` and `VIEWER_NOTE_BADGE_PLACE` describe one shared toolbar. The reason the numbers are what they are (measured 2026-09-24, the 86 px key chip, the parts of the reserve) moves to `VIEWER_PILL_GEOMETRY`. `ViewerToolbar.tsx`'s "the PDF viewer's layer, once it mounts this" is now simply the PDF viewer's layer.
5. Run the whole unit suite, lint and `tsc -b`.

Commit: `Web: one layout function for both viewers' toolbars.`

### Task 4: e2e pins, the wider run, and the screenshots

Files: specs under `frontend/e2e/`. No change to `frontend/src` unless a spec shows a real fault; then say so in the report.

1. Pins, in `viewer-toolbar-widths.spec.ts` or beside PR 2's: for **each** viewer at 390×844, 820×1180 and 1366×1024, with the toolbar showing, no two controls of the pill, the count and Close overlap, every one is on screen, and Close is right of the pill. The PDF cases open the chart from a setlist where the fixtures allow it, so the count is drawn at 820 and 1366 and is not drawn at 390. With Chart Options docked at 1366×1024 over a PDF, Close and the pill are left of the panel.
2. In a PDF opened from a setlist: ⋯ → "Next song" opens the next song, and "Previous song" comes back.
3. At 390 px, the PDF viewer's share panel is wholly on screen when Share is in the pill (it opened about 90 px off the left edge before the shared component).
4. The join badge and the key label still clear the pill in the PDF viewer (existing pins pass).
5. Run every spec that names `pdf-toolbar`, `viewerChrome`, `More options` or `Fullscreen`, or that opens a PDF chart: at least `notch-top-controls`, `studio-ground`, `viewer-overlay-layering`, `readability-sweep`, `viewer-toolbar-tap-to-hide`, `viewer-toolbar-widths`, `chart-open-key-capsule`. The engine files are not in a worktree, so a spec that needs them cannot run here; name each one skipped for that reason. A failure is checked against `origin/main` before it is called pre-existing.
6. Screenshots by `page.screenshot` in a scratch spec that is **not committed**, saved to `/Users/nico/.claude/state/musicforge-pill-pr3/`: a PDF in a setlist with the toolbar showing at 390×844, 820×1180 and 1366×1024; ⋯ open at 390×844 and 820×1180 in a setlist; Chart Options docked at 1366×1024; the share panel at 390×844; an open song note at 820×1180 beside the count. Look at each one and report anything that overlaps or is cut.

Commit: `Web: e2e for the shared toolbar pill over a PDF.`
