# Build plan: one toolbar pill for both viewers

2026-12-08. Platform: **Web**. No Backend work. Nothing is built.

This plan builds the design in `docs/superpowers/specs/2026-12-08-barstock-toolbar-pill-design.md` as changed by Nico's round 2 rulings of 2026-12-08 (`docs/decisions.md`, the four lines "after the round 2 mock"). Where this plan and the spec disagree, this plan is right.

It is an outline: four PRs, what each holds, what it is tested by, and the questions still open. It is not yet cut into tasks with code. The next session reads the code named here, answers "To check first", and writes the task list before building.

Mock, round 2 page: https://claude.ai/artifact/E9Poq3SZe6Pe9dTgnfi7aL. It was drawn from numbers on a made-up lead sheet, not rendered from the app. PR 1 exists to put the look on real charts early.

## What a reader sees after

Both viewers, every width: one translucent pill at the top right with Close beside it, 24 px below the safe area. Nothing at the top left but the song note badge. The chart's title is read off the page.

- **Phone.** The pill holds what fits (Share, the key chip, Metronome, ⋯). In and out of a setlist look the same.
- **640 px and wider, in a setlist.** A plain "3/12" with no surface of its own. No arrows.
- **Changing song.** A swipe at the first or last page, or the arrow keys. Both viewers do this today (`handleEdgeSwipe` in `BarstockViewer.tsx`, lines 977 to 989 of `PDFViewer.tsx`, `prev-song` and `next-song` in `keyboardAction`).
- **The pill's look ("ink C").** Icons and labels in the ember ink `#8A3D1E`. Surface white at 72%, no blur. Border the ember line, `rgba(138,61,30,0.55)`, 2 px. The key chip keeps its ember tint and line. Close is unchanged: filled `bg-accent-press`, outside the pill.

## What stands from the spec, and what goes

**Stands:** one shared `ViewerToolbar` and `ViewerSharePanel`; one layout function, one priority list, one geometry, one menu (`menuRows`), one `closeTapAction`; Close outside the pill, named "Close"; "Auto-converted" as the first line of ⋯ at every width; each viewer keeps its stacking layer and its delete wording; the phone dock and the setlist note panel stay put; BarStock gains Fullscreen with an inner chart region; the Fullscreen row shows only where `document.fullscreenEnabled` is true.

**Goes:** `ViewerTitleCluster.tsx`; `VIEWER_CLUSTER_GEOMETRY`, `titleMin`, `titleMaxPx`, the title cap; `SETLIST_NAV_BUTTON` once nothing uses it; the Previous song and Next song buttons in BarStock; the visible title in BarStock's chrome; the 4.5rem top line; the 106 px ink line; "The PDF viewer gains the cluster".

**Changes:**

- `viewerChromeLayout` returns `inline`, `overflow` and `count: boolean` only. With no arrows to reserve, a phone in a setlist fits the same buttons as outside one.
- The wrapper's top is `calc(env(safe-area-inset-top, 0px) + 1.5rem)`.
- The pill's surface is a new constant in `frontend/src/utils/viewerToolbarLogic.ts`, beside `VIEWER_CHROME_BACKDROP`, used by the toolbar pill alone. `VIEWER_CHROME_BACKDROP` itself is not edited: the page count toast, the page pill, the metronome control and the setlist note surface keep it (see question 3).
- The pill's ink is a new scope in `frontend/src/styles/theme.css` (a sibling of `.viewer-floating-ink`) that points the text tokens at the ember ink, so the buttons need no per-element colour.
- Each viewer keeps one `h1` with the chart's title, visually hidden (`sr-only`), so a screen reader still gets a heading. BarStock's visible `h1` goes; the PDF viewer gains the hidden one.

## To check first (before the task list is written)

1. **The ember on a dark letterbox.** In BarStock a portrait page shorter than the body leaves the studio ground `#14110E` above it. White at 72% over that ground is about `#BDBDBD`, where `#8A3D1E` computes to about 4.0:1. That clears 3:1 for the icons and the 19 px bold key label, and fails 4.5:1 for small text. The pill holds no small text, so it may pass as is; confirm with the readability sweep. If it holds, the BarStock pill no longer needs an ink switch at all, and `pagedToolbarGround` serves only the count and the page pill.
2. **The count on a dark letterbox.** The count sits outside the pill, on whatever is under it. Ember with a white halo on `#14110E` will not read. It takes the existing light/dark switch (`pagedChromeInk`), measured at its own midline.
3. **Where the pill lands at 24 px.** With the pill 68 px tall, it covers 24 to 92 px below the safe area. Measure on three real charts per viewer at 390, 820 and 1366 px what that covers (title, composer line, first chord row). The mock says: title on a chord chart, title plus the first chord symbols on a PDF.
4. **The installed app's top strip.** Since the blur fix of 12-04 no backdrop-filter may sit in the strip under the status bar. Ink C has no blur and the pill starts 24 px below the inset, so this should be clear; confirm on the installed app after PR 1.
5. **Tests that press Previous song or Next song.** `frontend/e2e/barstock-paged-setlist-note.spec.ts` (lines 88, 94, 123) and `BarstockViewer.toolbarWidth.test.tsx` (the `SETLIST_NAV_BUTTON` case) find the arrows by name. They move to the arrow keys or to the ⋯ rows of question 1. Grep again for both names before cutting tasks.

## The four PRs

Each ships alone and leaves both viewers working. Each PR body carries its by-eye steps, written to stand alone.

### PR 1. The PDF viewer's pill takes the new look

The small one, so the look is judged on real charts before the larger work.

- Add the pill surface constant and the ember ink scope.
- `PDFViewer.tsx`: the pill (`pdf-toolbar-pill`, about line 1453) takes the new surface, border and ink; the wrapper's top becomes 1.5rem.
- Nothing else in the PDF viewer moves. The song note badge stays at 1rem.
- Tests: `PDFViewer.chromeBackdrop` and any test reading the pill's class string; `viewerFloatingHalo.test.ts` if it names the pill; the readability sweep's PDF toolbar surface, re-measured with the new ink (its sampler must be told the new surface); `notch-top-controls.spec.ts` for the new top.
- By eye: a PDF on a phone and on an iPad. The icons read in ember against the notes, the notes show faintly through the pill, nothing is blurred, and the pill is easy to tap without hitting the browser's own bar.

### PR 2. BarStock's band becomes the shared pill

The visible change for the chords view.

- Add `ViewerToolbar.tsx`, `ViewerSharePanel.tsx`, `viewerChromeLayout`, `menuRows`, `closeTapAction`, `VIEWER_ITEM_PRIORITY`, `VIEWER_PILL_GEOMETRY`. Props as in the spec, less `title` as a visible element and less `setlistNav` (it takes `count: { n: number; of: number } | null`).
- `BarstockViewer.tsx` mounts it in place of the band (lines 1221 to 1466): no arrows, no visible title, "Auto-converted" as `menu.header`, Close outside the pill named "Close".
- The count: a plain label from 640 px up, with "Song 3 of 12" read at every width from a visually hidden span.
- The song note badge moves to the PDF viewer's place (top left, 1rem below the safe area).
- `barstockToolbarLayout`, `BARSTOCK_ITEM_PRIORITY`, `BARSTOCK_ROW_GEOMETRY` are deleted. The PDF viewer is untouched in this PR.
- Tests: the BarStock items in the spec's "Tests that change" list, less everything about the cluster. "Close (Esc)" becomes `[data-viewer-close]` or "Close" scoped as the spec says. `barstock-paged-viewer.spec.ts` scopes Chart Options' Close to `[data-chart-options-frame]`. `viewer-toolbar-widths.spec.ts`: at 390 px no two controls overlap and none is off screen, at a 16 px and a 20 px root. The readability sweep gains a tablet BarStock surface.
- By eye: the chords view on a phone in a setlist (title readable at the head of the page, pill and Close at the top right, a swipe at the last page opens the next song); a tablet in a setlist (the count reads, no arrows); ⋯ opens with "AUTO-CONVERTED" first; the installed app's top strip is plain.

### PR 3. The PDF viewer moves onto the shared component

- `PDFViewer.tsx` mounts `ViewerToolbar`. `pdfToolbarLayout`, `PDF_ITEM_PRIORITY`, `PDF_ROW_GEOMETRY`, both `renderMenuItem`s and both `sharePanel` blocks are deleted.
- The PDF viewer gains the count in a setlist and the hidden `h1`.
- The Fullscreen row is gated on `document.fullscreenEnabled`.
- Tests: the PDF viewer's toolbar tests pass by the kept testids (`pdf-toolbar`, `pdf-toolbar-pill`); any that read a class off `pdf-toolbar` move to the pill. One Playwright pin per viewer at 390×844, 820×1180 and 1366×1024: no overlap, everything on screen, Close right of the pill; docked Chart Options at 1366×1024 keeps Close left of the panel.
- By eye: a PDF in a setlist on an iPad shows the count; a laptop with Chart Options docked keeps Close in the chart's part of the screen.

### PR 4. BarStock gains Fullscreen

As the spec's PR 3, unchanged: the inner chart region, the Fullscreen row, `f` and Escape through `keyboardAction`, no Download. By eye: Fullscreen from ⋯ on a laptop, Escape leaves it and a second Escape closes the chart; Print from fullscreen prints no toolbar.

## Questions for Nico (ruled 2026-12-11)

All four ruled by Nico on 2026-12-11, in session, as recommended; the lines are in `docs/decisions.md`. Question 2 is still picked by eye in PR 2; question 3 is looked at again after PR 2.

1. **A way to change song without a swipe or a keyboard.** With the arrows gone, a person using VoiceOver or switch control on a tablet has no control to press. Recommended: "Previous song" and "Next song" as two rows in ⋯ when the chart is open from a setlist. They cost no width and keep the tests that press them.
2. **Where the count sits.** Nico's note on the mock: "maybe left align with the print button or the red dot". Read here as: at the top left beside the song note badge. Recommended: draw it both ways in PR 2's review screenshots (left of the pill; top left by the badge) and pick by eye. In catalog browse there is a count and no badge, so the top-left place must stand alone too.
3. **The other floating chrome.** The page pill, the page count toast, the metronome's floating control and the setlist note surface keep black ink on the blurred grey wash. Recommended: leave them for now, look at them beside the new pill after PR 2, and rule then.
4. **The pill's button size on a phone.** 56 px buttons make a 68 px pill, a sixth of a phone's width in height terms over the chart's head. Not raised by Nico; noted because the mock shows it. Recommended: no change.

## Risks

- **A PDF with a dark or coloured page.** The white tint assumes nothing about the page, unlike the old dark ink, so a scanned chart on grey paper reads better than today. Not measured.
- **The ember key chip inside an ember-outlined pill** may read as one more button, not as the chart's key. Judge in PR 1.
- **Between PR 2 and PR 3** BarStock has the count and the shared menu and the PDF viewer does not. Both already share the look after PR 1 and PR 2, so the gap is small.
- The spec's risks on print, stacking, the Groove Sync follower and Fullscreen stand as written. Its risks about the cluster and the badge colliding with it are moot.
