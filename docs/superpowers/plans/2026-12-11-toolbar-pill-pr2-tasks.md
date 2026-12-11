# Task list: toolbar pill PR 2, BarStock's band becomes the shared pill

2026-12-11. Platform: **Web**. Parent plan: `docs/superpowers/plans/2026-12-08-viewer-toolbar-pill.md` (PR 2). Spec: `docs/superpowers/specs/2026-12-08-barstock-toolbar-pill-design.md` as changed by the round 2 rulings and the four 2026-12-11 rulings in `docs/decisions.md`. Where the parent plan and the spec disagree, the parent plan is right. PR 1 (the PDF viewer's pill takes the look) is merged.

## Global Constraints

- **`PDFViewer.tsx` is not edited in this PR**, nor are `pdfToolbarLayout`, `PDF_ITEM_PRIORITY`, `PDF_ROW_GEOMETRY`, `PdfToolbarItem`. The PDF viewer moves onto the shared component in PR 3. No BarStock Fullscreen (PR 4): the BarStock keyboard handler keeps dropping `toggle-fullscreen` and `exit-fullscreen`.
- **No top-left cluster.** No visible title and no Previous song / Next song buttons in the chrome. There is no `ViewerTitleCluster.tsx`, no `VIEWER_CLUSTER_GEOMETRY`, no `titleMin`, no `titleMaxPx`.
- **The pill's look ("ink C")** is PR 1's, reused and not redefined: the scope `viewer-pill-ink`, `VIEWER_PILL_SURFACE`, `VIEWER_PILL_BORDER` on a `rounded-full p-1` pill with `gap-1.5`, no `backdrop-blur`. Close is outside the pill: a 56 px round button, `bg-accent-press hover:bg-accent-strong text-on-accent shadow-lg`, `aria-label="Close"`, `data-viewer-close`. `VIEWER_CHROME_BACKDROP`, `VIEWER_CHROME_BACKDROP_FLAT` and `VIEWER_MENU_SURFACE` are not edited; the page pill, the page count toast, the metronome control and the setlist note surface keep their look.
- **Place.** The toolbar wrapper's top is `calc(env(safe-area-inset-top, 0px) + 1.5rem)`; its right is `max(1.25rem, env(safe-area-inset-right, 0px))`. The BarStock song note badge moves to the PDF viewer's place: `left: 1rem`, `top: calc(env(safe-area-inset-top, 0px) + 1rem)`.
- **Test ids and names kept:** one element carries `data-viewer-toolbar` and `data-testid="barstock-toolbar"`; the pill is `data-testid="barstock-toolbar-pill"`. "Chart Options" is the key chip's accessible name and no other element takes it. Every button sets its accessible name with its own `aria-label` (not through `Tooltip`'s copy): "Share with band" / "Sharing", "Metronome", "Print", "Add to Setlist", "More options", "Close".
- **The count** "3/12" is a plain label with no surface of its own, drawn only when the chart is open from a setlist and the chart region is 640 px or wider, visible text `aria-hidden`. A visually hidden span reads "Song 3 of 12" at every width in a setlist. It ships to the left of the pill; the other place (top left by the badge) is drawn for screenshots only, never shipped as code.
- **The ⋯ menu** is near-opaque (`viewer-floating-ink ${VIEWER_MENU_SURFACE} border-2 border-line-strong`), always present, and in this order: the "Auto-converted" header line when `derived` (every width); "Previous song" and "Next song" when open from a setlist; a divider; the items that did not fit the row and the menu-only items, in priority order; a divider; Send feedback; a divider; Delete song. No divider is first, last or doubled.
- Each viewer keeps its stacking layer (BarStock `z-30`) and its delete wording ("Delete song"). The phone dock and the setlist note panel stay where they are.
- Chrome over a chart stays translucent: a contrast failure is fixed in the foreground, never by deepening the surface.
- No `cd` in Bash: absolute paths, `git -C <worktree>`, `npm --prefix <worktree>/frontend test -- <file>`. One plain command per Bash call, no shell variables or loops. Use Read/Grep/Glob/Edit for files. Never touch port 5173; e2e in this worktree runs with `PLAYWRIGHT_PORT=5182`.
- Gates before a commit: the touched unit tests pass, `npm --prefix <worktree>/frontend run lint` passes, `npx tsc -b <worktree>/frontend/tsconfig.json` passes (confirm tsc really ran: no usage text; never `npm --prefix … exec -- tsc`, which keeps the wrong cwd). e2e runs as `PLAYWRIGHT_PORT=5182 npm --prefix <worktree>/frontend run test:e2e -- e2e/<spec>`. Known failure to ignore: `src/hooks/useIncludeStamp.import.test.tsx` (laptop only).
- Browser tests run headless on Edge. Never `--headed`, `--debug`, `--ui`.
- Pure logic goes in `*Logic.ts`; components are thin shells. Reader-facing strings that already live in copy files stay there.

### Task 1: The shared layout, menu order and Close decision (pure logic)

Files: `frontend/src/utils/viewerToolbarLogic.ts`, `frontend/src/utils/viewerToolbarLogic.test.ts`. Additive only: nothing existing is edited or deleted, nothing mounts the new names.

Add, in a new section "Shared by both viewers" after the BarStock section:

1. `export type ViewerToolbarItem = 'returnToSession' | 'share' | 'metronome' | 'print' | 'addToSetlist' | 'listen' | 'shareLink' | 'bandNote' | 'chordChart' | 'sheetMusic' | 'versions'`.
2. `export const VIEWER_ITEM_PRIORITY: readonly ViewerToolbarItem[]` in exactly that order. The first five are row-capable; the rest are menu-only. Export `isMenuOnlyViewerItem(item)`.
3. `export const VIEWER_PILL_GEOMETRY = { slot: 62, chartOptions: 86, reserve: 20 + 16 + 56 + 10 + 12, overflowTrigger: 56, count: 56 } as const` (the PDF pill's numbers, at a 16 px root; `count` is the label's reserved width with its gap, taken off the budget only when the count is drawn). `PDF_ROW_GEOMETRY` stays as it is.
4. `export interface ViewerChromeInput { chartWidth: number; remPx?: number; keyChip: boolean; inSetlist: boolean; present: Partial<Record<ViewerToolbarItem, boolean>> }`. `metronome` and `print` are always present whatever `present` says.
5. `export interface ViewerChromeLayout { inline: ReadonlySet<ViewerToolbarItem>; overflow: readonly ViewerToolbarItem[]; count: boolean }` and `export function viewerChromeLayout(input): ViewerChromeLayout`:
   - `count = inSetlist && chartWidth > PHONE_MAX_WIDTH`;
   - budget = `chartWidth - (reserve + (keyChip ? chartOptions : 0) + (count ? count width : 0)) * k`, `k` from the existing `remScale`;
   - row-capable present items go through `fitToolbarRow(candidates, budget, overflowTrigger * k, true)` (⋯ is always present);
   - `overflow` = every present item not inline, in priority order (menu-only items included).
   - `inSetlist` costs no width below 640 px: a phone in a setlist fits the same buttons as outside one.
6. `export type ViewerMenuRow = ViewerToolbarItem | 'prevSong' | 'nextSong' | 'fullscreen' | 'download' | 'editDetails' | 'feedback' | 'delete' | 'divider'` and `export function menuRows(input: { overflow: readonly ViewerToolbarItem[]; inSetlist: boolean; fullscreen: boolean; download: boolean; editDetails: boolean; feedback: boolean; delete: boolean }): ViewerMenuRow[]`. Groups, in order, each dropped when empty, one `'divider'` between adjacent non-empty groups: [prevSong, nextSong] when `inSetlist`; the overflow items; [fullscreen, download, editDetails, feedback] (each only when its flag is true); [delete]. Never a leading, trailing or doubled divider.
7. `export function closeTapAction(open: { metronomeOverlay: boolean; chartOptions: boolean }): 'dismiss-metronome' | 'dismiss-chart-options' | 'close'`, the metronome overlay first.

Tests (write them first, see them fail, then implement), in `viewerToolbarLogic.test.ts` under a new `describe`:

- `viewerChromeLayout` at chart widths 390, 820 and 1366, at `remPx` 16 and 20, in and out of a setlist, with and without the key chip, and "docked" (chart width 600 from a 1000 px window): which items are inline, which overflow, `count`. Pin at least: 390/16 px/chip/all five row items present gives the same `inline` in and out of a setlist; 820 and 1366 fit all five; `count` is false at 390 and at 600, true at 820 in a setlist, false outside one; at 390 with a 20 px root fewer items are inline than at 16 px; menu-only items are always in `overflow` and never `inline`; an absent item is in neither.
- For every case above, the widths add up: the inline slots plus the reserve, chip, count and ⋯ do not exceed `chartWidth`.
- `menuRows`: the full order with everything on; BarStock's shape (`fullscreen`, `download`, `editDetails` false); no leading divider outside a setlist; no trailing divider when `delete` is false; no doubled divider when `overflow` is empty; a follower (`feedback` false, `delete` false) ends on the overflow group.
- `closeTapAction`: the three results, and the metronome overlay wins when both are open.

Commit: `Web: the shared viewer toolbar's layout, menu order and Close decision.`

### Task 2: `ViewerToolbar` and `ViewerSharePanel`, the shared components

Files: new `frontend/src/components/ViewerToolbar.tsx`, `frontend/src/components/ViewerSharePanel.tsx`, `frontend/src/components/ViewerToolbar.test.tsx`. Nothing mounts them in this task; `BarstockViewer.tsx` and `PDFViewer.tsx` are not edited.

Read first, as the source of every class string and behaviour: `PDFViewer.tsx` lines 1441 to 1725 (the pill as it ships since PR 1) and its `renderMenuItem` (line 1138) and `sharePanel` (line 1292); `BarstockViewer.tsx` lines 1003 to 1180 (`renderMenuItem`, `sharePanel`) and 1221 to 1466 (the band).

1. **`ViewerSharePanel`**: BarStock's `sharePanel` block as a component (the two viewers' blocks are meant to be identical; if they differ, report the difference and take BarStock's). Props: `isLeading`, `leadingGroupName: string | null`, `followers: readonly string[]`, `groups: readonly { id: string; name: string }[]`, `onShare(groupId)`, `onStop()`. It keeps `data-share-panel`, `data-share-menu`, `viewer-floating-ink ${VIEWER_MENU_SURFACE}` and every class. It renders only the panel; the caller decides when.
2. **`ViewerToolbar`** props (names may be adjusted for type-safety; say so in the report):

```ts
interface ViewerToolbarProps {
  testIdPrefix: 'pdf' | 'barstock';          // `${prefix}-toolbar`, `${prefix}-toolbar-pill`, `${prefix}-toolbar-count`
  visible: boolean;
  onInteract: () => void;                    // pill only (pointerdown and click); never Close, never the count
  layer: 'z-[70]' | 'z-30';
  layout: ViewerChromeLayout;
  count: { n: number; of: number } | null;   // null outside a setlist
  countInk: 'viewer-floating-ink' | 'viewer-floating-ink-light';
  songNav: { onPrev: () => void; onNext: () => void } | null;
  keyChip: { chip: KeyChipParts; tooltip: string; onOpen: () => void } | null;
  returnToSession: { leaderName: string | undefined; onReturn: () => void } | null;
  share: { open: boolean; onToggle: () => void; onOpenFromMenu: () => void; isLeading: boolean; leadingGroupName: string | null; panel: ReactNode } | null;
  metronome: { onPress: () => void; sessionActive: boolean; iconTone: string };
  print: { onPress: () => void; disabled: boolean; busy: boolean };
  addToSetlist: { onOpen: () => void; expanded: boolean } | null;
  menu: { open: boolean; onToggle: () => void; onClose: () => void; triggerRef: Ref<HTMLButtonElement>; panelRef: Ref<HTMLDivElement>; header?: ReactNode };
  menuItems: Partial<Record<'listen' | 'shareLink' | 'bandNote' | 'chordChart' | 'sheetMusic' | 'versions', ReactNode | ((rowClass: string, closeMenu: () => void) => ReactNode)>>; // the menu-only rows each viewer owns
  tail: { fullscreen: { active: boolean; onToggle: () => void } | null; download: ReactNode | null; editDetails: ReactNode | null; feedback: (() => void) | null; delete: { label: 'Delete chart' | 'Delete song'; onDelete: () => void } | null };
  onClose: () => void;                       // the viewer's whole Close handler (it calls closeTapAction itself)
  children?: ReactNode;                      // portaled AddToSetlistModal and SetlistNotePanel, rendered inside the pill as today
}
```

3. **Structure.** One wrapper: `data-testid`, `data-viewer-toolbar`, `absolute flex items-center gap-2.5 transition-opacity duration-300 print:hidden`, the layer, `opacity-100` or `opacity-0 pointer-events-none`, the top and right from Global Constraints as inline style. Inside, left to right: the count, the pill, Close.
   - The count: when `count && layout.count`, a `span` `aria-hidden` with `${n}/${of}`, `text-sm font-medium tabular-nums viewer-floating-halo pointer-events-none select-none`, inside the `countInk` scope, `text-ink-strong`. When `count` (every width), a `sr-only` span "Song {n} of {of}".
   - The pill: PR 1's classes exactly. Children in order: Return to session, Share (its panel hung off it when inline), the key chip (`KeyChipButton`, no `halo`), Metronome, Print, Add to Setlist, `children`, ⋯. An item renders in the row only when `layout.inline.has(item)` and its prop is non-null.
   - ⋯ is always rendered. Its panel: the classes in Global Constraints plus `absolute top-full right-0 mt-1 z-[60] rounded-none shadow-xl min-w-[220px] max-h-[75vh] overflow-y-auto`. `menu.header` first, then one row per `menuRows(...)` entry (`fullscreen: tail.fullscreen != null && document.fullscreenEnabled`, and so on). Rows use BarStock's `menuRow` class. Every row closes the menu, then acts. When Share has folded into ⋯ its panel hangs off the ⋯ wrapper, as today.
   - One renderer per shared item for the row and one for the menu, fed by the same prop, with the same `aria-label` in both places, so folding cannot rename or re-wire a control. "Previous song" and "Next song" rows take `PiCaretLeftBold` and `PiCaretRightBold`.
   - Close: as in Global Constraints, wrapped in `Tooltip label="Close"`, `onClick={onClose}`.
4. **Tests**, `ViewerToolbar.test.tsx` (Testing Library, written first):
   - one `[data-viewer-toolbar]` element; Close is outside the pill, named "Close", carries `bg-accent-press` and `data-viewer-close`;
   - the pill carries `viewer-pill-ink`, `VIEWER_PILL_SURFACE`, `VIEWER_PILL_BORDER` and no `backdrop-blur`;
   - a pointerdown in the pill calls `onInteract`; a click on Close does not;
   - with `layout.inline` holding only `metronome`, Print is not in the pill and is a row in ⋯ with the same accessible name, and pressing either calls the same handler;
   - in a setlist: "Song 3 of 12" is in the document at `layout.count` true and false; the visible "3/12" only when true and is `aria-hidden`; ⋯ lists "Previous song" then "Next song" first (after the header) and each calls its handler and closes the menu; outside a setlist neither row exists;
   - `menu.header` is the panel's first child; the panel carries `VIEWER_MENU_SURFACE`;
   - `tail.delete.label` is the row's accessible name; with `tail.feedback` null there is no "Send feedback" row and no orphan divider (count the dividers);
   - with `keyChip` set, exactly one element is named "Chart Options".

Commit: `Web: ViewerToolbar and ViewerSharePanel, the shared viewer toolbar.`

### Task 3: BarStock mounts the shared toolbar

Files: `frontend/src/components/BarstockViewer.tsx`, `frontend/src/components/barstockPagedLogic.ts` and its test, `frontend/src/utils/viewerToolbarLogic.ts` and its test, and the BarStock unit tests named below.

1. `BarstockViewer.tsx`: the band (the `barstock-toolbar` element and everything in it) is replaced by `<ViewerToolbar testIdPrefix="barstock" layer="z-30" …>`.
   - `layout = viewerChromeLayout({ chartWidth: viewportWidth - panelWidth, remPx: rootFontPx, keyChip: true, inSetlist: !!setlistNav, present: { share, addToSetlist: true, listen: true, shareLink, bandNote, sheetMusic, versions, returnToSession } })` with today's gates.
   - `count` and `songNav` from `setlistNav`; `menu.header` is the "Auto-converted" line when `derived`, at every width (drop `sm:hidden`); `tail = { fullscreen: null, download: null, editDetails: null, feedback: isFollowing ? null : open feedback, delete: canDelete ? { label: 'Delete song', onDelete: handleDeleteSong } : null }`.
   - Close: `onClose` switches on `closeTapAction({ metronomeOverlay: showMetronomeOverlay, chartOptions: chartOptionsOpen })`; the `'close'` branch still stops a playing metronome first.
   - The share panel is `<ViewerSharePanel …>`; the local `sharePanel` and `renderMenuItem` go. The portaled `AddToSetlistModal` and `SetlistNotePanel` become the toolbar's `children`, unchanged.
   - One `h1` with `songTitle`, `sr-only`, in the viewer root. No visible title, no Previous song / Next song buttons, no visible "Auto-converted" tag.
   - The song note badge: the `top-20` strip goes; the badge sits in one `absolute z-30 print:hidden` box at the place in Global Constraints, `ground="dark"` kept. Rewrite its comment (it no longer clears a band).
   - Comments that describe the band (the root's "toolbar is absolute and carries its own inset", the `#1142` note, the ⋯ comments) are rewritten to describe what is there now. The `#1142` rule still holds: nothing with a backdrop-filter sits in the top strip.
2. **Ink.** The pill takes `viewer-pill-ink` on every ground (ember on white at 72% over the studio ground measures 4.02:1, and the pill holds no small text), so the pill has no ink switch. The count does: `pagedToolbarGround` becomes `pagedToolbarGround(letterboxPx, remPx)` and measures the count's midline, the pill's vertical centre, 3.625rem below the body's top (1.5rem + 34 px at a 16 px root); `PAGED_TOOLBAR_TEXT_MIDLINE_PX` is replaced by a rem constant. `countInk = pagedChromeInk(pagedToolbarGround(pagedLetterbox, rootFontPx))`. `barstockPagedLogic.test.ts`: at 834×1194 (57 px letterbox) the result is now `'sheet'`... check the arithmetic against 58 px and pin what is true; add a 120 px letterbox as `'ground'` and a 20 px root case.
3. `viewerToolbarLogic.ts`: delete `barstockToolbarLayout`, `BarstockToolbarInput`, `BarstockToolbarItem`, `BARSTOCK_ITEM_PRIORITY`, `BARSTOCK_ROW_GEOMETRY`, and `SETLIST_NAV_BUTTON` / `SETLIST_NAV_ICON` if nothing else imports them (grep). Fix the file's comments that name them. Remove their cases from `viewerToolbarLogic.test.ts`; any behaviour they pinned that still exists must already be pinned by Task 1's cases, or add it.
4. Unit tests to move (grep again for `Close (Esc)`, `Previous song`, `Next song`, `Auto-converted`, `SETLIST_NAV_BUTTON`, `pagedToolbarGround`, `top-[env(safe-area-inset-top)]` under `frontend/src`):
   - `BarstockViewer.toolbarWidth.test.tsx`: "Close (Esc)" becomes "Close" found by `[data-viewer-close]`; "in the row" means inside `barstock-toolbar-pill`; the `SETLIST_NAV_BUTTON` case becomes "Previous song and Next song are rows in ⋯ in a setlist and call the handlers".
   - `BarstockViewer.paged.test.tsx`: the class assertions on the band become assertions on the wrapper's inline top and right; "Close (Esc)" becomes `[data-viewer-close]`.
   - `BarstockViewer.autoHide.test.tsx`, `BarstockViewer.setlistNote.test.tsx`: "Close (Esc)" and Previous/Next by name move the same way.
   - `chartSwitcher.test.tsx`: "Auto-converted" is asserted inside ⋯ after opening it.
   - `viewerFloatingHalo.test.ts`: the title and tag matches go; the count's halo is matched in `ViewerToolbar.tsx`.
   - `keyChipContrast.test.ts`: if it assumes the BarStock chip sits on the grey wash with a halo, re-measure on white at 72% over the sheet and over the studio ground; a failure is fixed on the chip's foreground.
   - `src/e2e/setlistNoteFixture.ts` and `shareSongLinkLogic.test.ts` if their matches are affected.
   - Add to `BarstockViewer.toolbarWidth.test.tsx` or `paged.test.tsx`: the viewer has exactly one `h1`, it holds the title and is `sr-only`; the badge box's inline `left` and `top`; exactly one element named "Chart Options".
5. Run the whole unit suite, lint and `tsc -b`.

Commit: `Web: the BarStock viewer's band is the shared toolbar pill.`

### Task 4: e2e, the measurements, and the review screenshots

Files: specs under `frontend/e2e/`. Run `npm --prefix <worktree>/frontend ci` first if `node_modules` is missing or a symlink. Every Playwright run sets `PLAYWRIGHT_PORT=5182`.

1. Grep `frontend/e2e` for `Close (Esc)`, `Previous song`, `Next song`, `Auto-converted`, `barstock-toolbar`, and `name: 'Close'` in specs that open a BarStock chart. Fix each:
   - `barstock-paged-viewer.spec.ts` (lines 136, 350, 422, 433): Chart Options' Close is scoped to `[data-chart-options-frame]`, as `chords-view.spec.ts` line 331 is.
   - `barstock-paged-setlist-note.spec.ts` (88, 94, 123): the song changes through ⋯ → "Next song" / "Previous song".
   - `viewer-toolbar-widths.spec.ts`: the "title keeps width" case is rewritten: at 390 px in a setlist, at a 16 px and a 20 px root, no two controls of the pill and Close overlap, none is off screen, Close is right of the pill. Add 820×1180 in a setlist: the count is visible, left of the pill, overlapping nothing.
   - `readability-sweep.spec.ts`: the BarStock toolbar surface is the pill (white at 72%, ember ink); at 390 px the title it reads is the page head's; add a tablet BarStock surface (820×1180, in a setlist) measuring the pill's icons and the count.
   - `notch-top-controls.spec.ts`, `barstock-phone-pages.spec.ts`, `viewer-toolbar-tap-to-hide.spec.ts`, `viewer-overlay-layering.spec.ts`, `studio-ground.spec.ts`, `chords-view.spec.ts`, `barstock-paged-metronome.spec.ts`, `barstock-print.spec.ts`: run; fix what the new place or names break.
2. **The join badge over BarStock** (it has sat at 100 px in both viewers since PR 1). Add an e2e pin beside PR 1's PDF pin: in a BarStock chart at 390 and 820 px with the toolbar showing, the join badge's box and the toolbar's box do not overlap. If BarStock shows the key label capsule (`KeyChangeCapsule`) on open, pin that it clears the pill too; if it is covered, move it to `VIEWER_BELOW_PILL_TOP_CLASS` as PR 1 did for the PDF viewer.
3. **Measurements for the PR body** (report the numbers; no code): on three BarStock charts at 390, 820 and 1366 px, what the pill (24 to 92 px below the safe area) covers: title, composer line, first chord row. Whether an expanded song note badge lies under the pill at 390 px, with the two boxes.
4. **Screenshots**, by `page.screenshot` in a scratch spec that is **not committed**, saved to `/Users/nico/.claude/state/musicforge-pill-pr2/`:
   - a BarStock chart with the toolbar showing at 390×844 and 820×1180 in a setlist, 1366×1024 in a setlist, 820×1180 with a tall letterbox if one can be made, and the chords view of a LilyPond chart at 390×844 with ⋯ open ("AUTO-CONVERTED" first, then Previous song, Next song);
   - **the count both ways** at 820×1180 and 1366×1024: as shipped (left of the pill), and at the top left beside the song note badge. Draw the second by moving the count element with `page.evaluate` in the scratch spec (same type, same ink rule, `left` just right of the collapsed badge, vertically centred on it), once with a badge present and once in a chart with no badge. File names say which is which.
5. Report the pass counts of every spec run.

Commit: `Web: e2e for the shared toolbar pill over BarStock.`
