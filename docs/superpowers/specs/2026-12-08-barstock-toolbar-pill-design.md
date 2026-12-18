# The BarStock viewer's toolbar becomes the PDF viewer's pill

DRAFT 1, 2026-12-08. Platform: **Web**. No Backend work. Nothing is built. The five rulings below were made on 2026-12-08; every other decision in this spec is listed under "Calls made in this spec" at the end, each one open to overrule.

**Changed by round 2 (2026-12-08, Nico, after the mock).** There is no top-left cluster, the pill takes an ember ink on a white tint with no blur, and the pill sits 24 px below the safe area. Every section below that describes the cluster, the title in the chrome, the Previous/Next buttons, the 4.5rem line or the `bg-black/25 backdrop-blur-sm` pill is superseded. The build plan, `docs/superpowers/plans/2026-12-08-viewer-toolbar-pill.md`, says what stands and what goes. The shared component, the merge of the two layouts, Close's form, "Auto-converted" in ⋯ and Fullscreen all stand.

## Why

The BarStock viewer (and the chords view, which is the BarStock viewer) carries a full-width band at the top of the screen. On a phone it covers the chart's title for about 2.5 s on open. The PDF viewer carries a floating pill at the top right with Close beside it. The two viewers share UX patterns by project rule, and the band is the largest place where they differ.

## Ruled

From `docs/decisions.md`:

> 2026-12-07 (Nico, in session, as recommended): on a phone the chords view's toolbar band keeps covering the title for about 2.5 s, as designed. The BarStock viewer's toolbar is to become the PDF viewer's pill; it needs a design first.

> 2026-12-08 (Nico, in session, as recommended): the BarStock toolbar as the PDF viewer's pill: the title and Previous/Next song sit in a small translucent cluster at the top left, the pill at the top right. The chords view inherits it.

> 2026-12-08 (Nico, in session, as recommended): the pill is one shared toolbar component for the PDF viewer and the BarStock viewer, not a restyle of BarStock's alone.

> 2026-12-08 (Nico, in session, as recommended): Close takes the PDF viewer's form in both viewers: accent-filled, outside the pill, named "Close".

> 2026-12-08 (Nico, in session, as recommended): the BarStock pill floats where the PDF viewer's floats, not hugging the top edge.

> 2026-12-08 (Nico, in session, as recommended): the BarStock viewer's menu gains Fullscreen; it stays without Download.

Standing rules this design keeps (`CLAUDE.md`, `docs/decisions.md` 2026-09-18 and 2026-10-30):

- Chrome over a chart stays translucent. A contrast failure is fixed in the foreground (label, border, ring), never by deepening the backdrop.
- Drop-down menus off a viewer toolbar are near-opaque (`VIEWER_MENU_SURFACE`, `bg-white/95`).
- "Chart Options" is the key chip's accessible name and no other element takes it.

## What exists today (read in the code)

**PDF viewer**, `frontend/src/components/PDFViewer.tsx` lines 1436 to 1716.

- One absolute wrapper, `data-testid="pdf-toolbar"`, `data-viewer-toolbar`, at the top right of the chart region: `right-5`, `top: calc(env(safe-area-inset-top, 0px) + 4.5rem)`, `z-[70]`. It fades by opacity with `showNav`.
- Inside it, the pill (`data-testid="pdf-toolbar-pill"`): `VIEWER_CHROME_BACKDROP` (`bg-black/25 backdrop-blur-sm`), `rounded-full p-1 border-2 border-line`, dark ink (`viewer-floating-ink`). A touch inside the pill extends the linger.
- In row order: Return to session, Share (with the share panel hung off it), the key chip (`KeyChipButton`, only when the chart is transposable), Metronome, Print, Add to Setlist, and ⋯, which is always present.
- ⋯ holds the items that did not fit, then a divider, then Fullscreen, Download (or Share, where Web Share exists; absent on one song of a PDF with many songs), Edit details (uploaded PDFs), Send feedback, a divider and Delete chart.
- Close sits outside the pill: a 56 px round button, `bg-accent-press`, `text-on-accent`, named "Close", `data-viewer-close`. Its taps do not extend the linger.
- The PDF viewer has no title and no Previous/Next button. In a setlist, a swipe right on the first page or a swipe left on the last page changes song (lines 977 to 989), and the arrow keys do the same through `keyboardAction`.
- The song note badge sits top left, `left: 1rem`, `top: calc(env(safe-area-inset-top) + 1rem)`, `z-[60]` (lines 1408 to 1434).

**BarStock viewer**, `frontend/src/components/BarstockViewer.tsx` lines 1221 to 1466.

- One full-width band, `data-testid="barstock-toolbar"`, `data-viewer-toolbar`, `absolute top-[env(safe-area-inset-top)] inset-x-0 z-30`, `px-4 py-3`, with `VIEWER_CHROME_BACKDROP` across its whole width. It fades by opacity with `showToolbar`.
- Left group: Previous song, the "n/N" count (hidden below 640 px), Next song, the title (`h1`, truncated), and the "Auto-converted" tag when `derived` is set (hidden below 640 px; the ⋯ menu shows it at that width instead).
- Right group: Return to session, Share, the key chip (always shown, with `halo`), Metronome, Print, Add to Setlist, ⋯ (rendered only when something overflows; in practice always, since Listen is menu-only and always present), and Close.
- Close is a plain `TOOLBAR_BUTTON` inside the band. Its accessible name "Close (Esc)" comes from the `Tooltip` label, which `Tooltip.tsx` copies onto the button as `aria-label` when the button has none. Previous song, Next song, Metronome and Print get their names the same way.
- The ink switches by what is under the band's text line: `pagedChromeInk(pagedToolbarGround(pagedLetterbox))` in `frontend/src/components/barstockPagedLogic.ts`. The text midline is `PAGED_TOOLBAR_TEXT_MIDLINE_PX` = 40 px below the body's top. A portrait page shorter than the body leaves a dark letterbox above it; at 834×1194 the letterbox is 57 px and the band reads light ink, at 826×1110 it is 20 px and the band reads dark ink.
- The song note badge sits in a strip at `top-20` plus `top-3`, about 92 px below the root's top (lines 1472 to 1490).
- The phone dock (`data-testid="barstock-phone-dock"`, lines 1545 to 1564) is a strip under the page holding the page indicator and, during a metronome session, the metronome control. It is separate from the band.
- The root carries the safe-area top inset and, when docked, `right: panelWidth`. Its comment reads "No fullscreen here, so the inset can live on the root itself"; the keyboard handler drops `toggle-fullscreen` and `exit-fullscreen` (around line 896).

**Shared already:** `KeyChipButton`; the constants in `frontend/src/utils/viewerToolbarLogic.ts` (`TOOLBAR_BUTTON`, `TOOLBAR_ICON`, `VIEWER_CHROME_BACKDROP`, `VIEWER_MENU_SURFACE`, `SETLIST_NAV_BUTTON`) and `fitToolbarRow`; `useViewerChrome` (`frontend/src/hooks/useViewerChrome.ts`); `NAV_HIDE_MS` (2500) and `NAV_INTERACT_EXTEND_MS` (3000) in `frontend/src/components/pdfViewerLogic.ts`; `swipeCloseBlocked`; `keyboardAction`.

**Duplicated:** `pdfToolbarLayout` and `barstockToolbarLayout`; `PDF_ITEM_PRIORITY` and `BARSTOCK_ITEM_PRIORITY`; `PDF_ROW_GEOMETRY` and `BARSTOCK_ROW_GEOMETRY`; each viewer's `renderMenuItem`, `sharePanel` block and `handleMetronomeButton`.

**The chords view** is the BarStock viewer with `derived` set (`App.tsx` line 1788). It inherits everything here.

## What a reader sees

Sketches are the top of the screen, not to scale. `( … )` is a translucent pill, `[X]` the accent-filled Close, `[n]` the song note badge, `▒` the full-width band.

### Today

Phone, 390 px portrait, BarStock in a setlist:

```
+--------------------------------------+
|▒‹ › Wayfaring Str…  Bm  ⋮  ✕        ▒|
|  [n]                                 |
|   WAYFARING STRANGER (page head)     |
```

Phone, 390 px, PDF:

```
+--------------------------------------+
| [n]                                  |
|                                      |
|            ( Share  Met  Bm  ⋮ ) [X] |
```

Tablet portrait, 820 px, BarStock in a setlist:

```
+------------------------------------------------------------------+
|▒‹ 3/12 › Wayfaring Stranger  AUTO-CONVERTED  Shr Bm Met Prt + ⋮ ✕▒|
|  [n]                                                             |
```

Tablet portrait, 820 px, PDF:

```
+------------------------------------------------------------------+
| [n]                                                              |
|                                                                  |
|                      ( Shr  Bm  Met  Prt  +  ⋮ ) [X]             |
```

Wide landscape, 1366 px, BarStock: the band runs the full width with the title at the left and every control at the right. PDF: as at 820, further right.

### After

Both viewers, the same shape. Cluster and pill share one top line, 4.5rem below the safe area. The badge sits above that line at the PDF viewer's place.

Phone, 390 px portrait, in a setlist:

```
+--------------------------------------+
| [n]                                  |
|   WAYFARING STRANGER (page head)     |
| ( ‹  › )              ( Bm  ⋮ )  [X] |
```

Phone, 390 px portrait, outside a setlist:

```
+--------------------------------------+
| [n]                                  |
|   WAYFARING STRANGER (page head)     |
|              ( Shr  Bm  Met  ⋮ ) [X] |
```

Tablet portrait, 820 px, in a setlist:

```
+------------------------------------------------------------------+
| [n]                                                              |
|                                                                  |
| ( ‹ 3/12 › Wayfaring St… )  ( Shr  Bm  Met  Prt  +  ⋮ ) [X]      |
```

Tablet portrait, 820 px, outside a setlist:

```
+------------------------------------------------------------------+
| [n]                                                              |
|                                                                  |
| ( Wayfaring Stranger )      ( Shr  Bm  Met  Prt  +  ⋮ ) [X]      |
```

Wide landscape, 1366 px, in a setlist:

```
+------------------------------------------------------------------------------------------+
| [n]                                                                                      |
|                                                                                          |
| ( ‹ 3/12 › Wayfaring Stranger )                       ( Shr  Bm  Met  Prt  +  ⋮ ) [X]    |
```

Wide landscape with Chart Options or the metronome docked (landscape, 1000 px and wider): the cluster, pill and Close sit inside the chart region, left of the panel.

```
+------------------------------------------------------------+-----------------------------+
| [n]                                                        | Chart Options               |
|                                                            |                             |
| ( ‹ 3/12 › Wayfaring Str… )  ( Shr  Bm  Met  Prt  ⋮ ) [X]  |                             |
```

The chords view looks the same as a BarStock chart; "Auto-converted" moves into ⋯.

## The top-left cluster

**What it holds**, left to right:

1. Previous song, when the chart is open from a setlist (`setlistNav` set).
2. The count "3/12", between the arrows, at 640 px and wider. Below 640 px it is not drawn.
3. Next song, with Previous song.
4. The title, one line, `h1`, when there is room (see the phone rule below).

The "Auto-converted" tag moves into ⋯ at every width, as the first line of the menu, the form it already takes on a phone (`BarstockViewer.tsx` lines 1417 to 1421). The cluster stays small.

**Look.** The pill's own frame: `VIEWER_CHROME_BACKDROP`, `rounded-full`, `p-1`, `border-2 border-line`. The arrows are `SETLIST_NAV_BUTTON` (34 px below 640 px, 56 px from 640 px up). The title is `text-ink-strong font-medium` with `viewer-floating-halo`, `px-2`. The count is `text-xs text-ink-muted viewer-floating-halo`.

**Truncation.** The title takes the width the layout gives it (`titleMaxPx`, below), capped at 28rem, and ends in an ellipsis (`truncate`). The full title is the `h1`'s text, read whole by a screen reader, and printed at the head of the page in both viewers.

**Ink.** The cluster and the pill take one ink, chosen once per viewer (see "The ink switch").

**Auto-hide.** The cluster, the pill and Close sit in one wrapper and fade together, on the same `useViewerChrome` timer. A tap in the cluster extends the linger as a tap in the pill does. A tap on Close does not, as today in the PDF viewer.

**Outside a setlist** the cluster holds the title alone. Where the title has no room (a phone) the cluster is not drawn.

**Accessible names.**

- Previous song: `aria-label="Previous song"`, set on the button itself.
- Next song: `aria-label="Next song"`.
- The count: visible "3/12" is `aria-hidden`; a visually hidden span reads "Song 3 of 12". It is present at every width, so a phone screen reader still hears the position.
- The arrows and the count sit in `<nav aria-label="Setlist">`.
- The title: an `h1` with the chart's title, as the BarStock band has today.

**On a phone.** Cluster and pill share one line. At 390 px, pill plus Close take 240 px (20 px inset, Close 56, gap 10, pill frame 12, the widest key chip 86, ⋯ 56). The cluster with arrows takes 104 px (20 px inset, frame 12, two 34 px arrows and a 4 px gap). With an 8 px gap between them, 38 px remain: no pill button fits beside the chip and the title has no room. The rule, at every width, in `viewerChromeLayout`:

1. Reserve Close, the chip, ⋯ and the pill's frame on the right.
2. Reserve the cluster's arrows (and the count from 640 px) on the left, when in a setlist.
3. From 640 px up, also reserve 64 px for the title (`titleMin`, today's value).
4. Fit the pill's row buttons in priority order into what is left (`fitToolbarRow`).
5. Give the title whatever remains, up to 28rem. Below `titleMin` the title is not drawn.

So on a phone the pill fits first and the title is not drawn; the title is at the head of the page, which the chrome no longer covers. From 640 px up the title keeps at least 64 px, as today.

## The PDF viewer gains the cluster

Decided: yes. The PDF viewer shows the same cluster: its title (`metadata.songTitle`) and, in a setlist, Previous song, the count and Next song.

What it costs: one more translucent surface over the top left of the page for the 2.5 s the chrome is up, and, in a setlist at mid widths, one or two pill buttons fold into ⋯ sooner (the arrows take 80 px on a phone, 144 px from 640 px up). The song note badge stays where it is in the PDF viewer.

What not doing it would cost: a branch in the shared component for a viewer with no cluster, and a PDF reader in a setlist keeps no button to change song (a swipe at the first or last page, or the arrow keys, are the only ways today). The two viewers would still differ at the top left.

## The shared component

**Files.**

- `frontend/src/components/ViewerToolbar.tsx`: the wrapper, the pill, ⋯ and its menu, Close. Thin.
- `frontend/src/components/ViewerTitleCluster.tsx`: the cluster. Thin.
- `frontend/src/components/ViewerSharePanel.tsx`: the Groove Sync share panel, today's two identical `sharePanel` blocks as one component.
- `frontend/src/utils/viewerToolbarLogic.ts`: the pure logic, extended (it is already the shared logic file both viewers read).

**Props of `ViewerToolbar`** (names final in the plan):

```ts
interface ViewerToolbarProps {
  /** 'pdf' -> pdf-toolbar, pdf-toolbar-pill, pdf-toolbar-cluster; 'barstock' -> barstock-toolbar, … */
  testIdPrefix: 'pdf' | 'barstock';
  visible: boolean;                      // useViewerChrome().visible
  onInteract: () => void;                // extend the linger; pill and cluster, not Close
  ink: 'viewer-floating-ink' | 'viewer-floating-ink-light';
  layer: 'z-[70]' | 'z-30';              // each viewer's current stacking, unchanged
  layout: ViewerChromeLayout;            // viewerChromeLayout(...)
  title: string;
  setlistNav: SetlistNavigation | null;
  keyChip: { chip: KeyChipParts; tooltip: string; onOpen: () => void; halo?: boolean } | null;
  items: ViewerToolbarItems;             // one spec per shared item: handler, disabled, busy, tone
  share: ViewerShareState | null;        // null: no Share
  menu: { open: boolean; onToggle: () => void; triggerRef: Ref<HTMLButtonElement>; panelRef: Ref<HTMLDivElement>; header?: ReactNode };
  viewerRows: { chordChart?: ReactNode; sheetMusic?: ReactNode; download?: ReactNode; editDetails?: ReactNode };
  fullscreen: { active: boolean; onToggle: () => void } | null;
  deleteLabel: 'Delete chart' | 'Delete song';
  onClose: () => void;
  children?: ReactNode;                  // the portaled AddToSetlistModal and SetlistNotePanel
}
```

**What each viewer passes in.**

- PDF: `testIdPrefix="pdf"`, `layer="z-[70]"`, `ink="viewer-floating-ink"` (the PDF page is always white), `keyChip` only when transposable, `viewerRows.chordChart`, `viewerRows.download` (absent for one song of a PDF with many songs), `viewerRows.editDetails` (uploaded PDFs), `deleteLabel="Delete chart"`.
- BarStock: `testIdPrefix="barstock"`, `layer="z-30"`, `ink` from the letterbox rule, `keyChip` always with `halo`, `viewerRows.sheetMusic` (the chords view), `menu.header` = the "Auto-converted" line when `derived`, `deleteLabel="Delete song"`.

**The wrapper.** One element carries `data-viewer-toolbar`, the testid `${prefix}-toolbar`, the opacity, `print:hidden` and the layer. It spans the chart region's width (`absolute inset-x-0`, `top: calc(env(safe-area-inset-top, 0px) + 4.5rem)`) with `pointer-events-none`; the cluster, the pill and Close take pointer events only while visible. A tap in the gap between them reaches the chart and toggles the chrome, as today. One wrapper keeps every test that selects `[data-viewer-toolbar]` or `pdf-toolbar` / `barstock-toolbar` pointing at one element, and keeps `classifyViewerTap` and `isInViewerToolbar` unchanged.

**What merges.**

- One layout function, `viewerChromeLayout`, replaces `pdfToolbarLayout` and `barstockToolbarLayout`. Input: `chartWidth` (the chart region, already `chartWidth` in the PDF viewer and `viewportWidth - panelWidth` in BarStock), `remPx`, `present` (which items this chart has), `keyChip`, `setlistNav`. Output: `inline`, `overflow`, `title: boolean`, `titleMaxPx`, `count: boolean`.
- One item type and one priority list, `VIEWER_ITEM_PRIORITY`: Return to session, Share, Metronome, Print, Add to Setlist (row-capable, in that order); then menu-only Listen, Share link, Setlist note, Chord chart or Sheet music, Versions. Both lists already share this order.
- One geometry, `VIEWER_PILL_GEOMETRY` (the PDF's: 62 px slot, 86 px chip, 56 px ⋯, Close and insets) and `VIEWER_CLUSTER_GEOMETRY` (arrows 34 px and 56 px, count 24 px, frame 12, `titleMin` 64, title cap 28rem). `BARSTOCK_ROW_GEOMETRY` goes; its `derivedTag` width goes with the tag.
- One menu: overflowed items in priority order, a divider, then the fixed tail Fullscreen, the viewer's Download and Edit details, Send feedback, a divider, Delete. The order is a pure function, `menuRows(layout, present)`, so dividers never orphan (BarStock's filter today).
- One `renderMenuItem` and one inline renderer for the shared items, both from the same item spec, so a control cannot change what it does by folding.
- One share panel, `ViewerSharePanel`.
- One `handleMetronomeButton` shape: the viewers already both call `metronomeButtonAction`; the item spec takes the handler.
- One Close decision, `closeTapAction({ metronomeOverlay, chartOptions })` → `'dismiss-metronome' | 'dismiss-chart-options' | 'close'`, in `viewerToolbarLogic.ts`. Each viewer's `onClose` keeps what it does today: BarStock's stops a playing metronome before closing; the PDF viewer's closes.

**What stays per viewer.** Chord chart and Sheet music rows, Download, Edit details, the delete wording, the key chip's presence, the ink, the stacking layer, and the song note badge. The phone dock stays BarStock's own, at the bottom, unchanged: it holds the page indicator and the metronome control and never meets the top chrome.

**Docked split.** At landscape 1000 px and wider, Chart Options or the metronome docks on the right. Both viewers already lay their row out against the chart region's width, and the wrapper sits inside that region, so the pill and Close end left of the panel and the cluster starts at the region's left. Nothing new.

**Fullscreen in BarStock.** The menu gains the Fullscreen row (and Exit Fullscreen), and the keyboard's `f` and Escape-exits-fullscreen follow `keyboardAction` as in the PDF viewer. The browser pins a fullscreen element to the screen edges, so the docked inset cannot stay on the root: BarStock gains an inner chart region like the PDF viewer's `pdf-chart-region`, which takes `right: panelWidth`, while the root becomes the fullscreen element. Portaled surfaces already go to `floatingSurfaceHost`, which returns the fullscreen element. The Fullscreen row shows only where `document.fullscreenEnabled` is true, in both viewers (an iPhone browser has no element fullscreen).

## The ink switch

The PDF viewer keeps `viewer-floating-ink` (dark): its page is white under the pill at every size.

BarStock keeps the rule that the ink follows what is under the chrome's text line, with the line moved. The pill's text midline is now 4.5rem + 4 px padding + 2 px border + 28 px, 106 px below the body's top at a 16 px root. `pagedToolbarGround` takes `remPx` and measures against that line. At 834×1194 (57 px letterbox) the chrome now sits over the sheet and reads dark ink; at 826×1110 it reads dark ink as before; landscape and the phone page read dark ink as before. A portrait window whose letterbox passes 106 px reads light ink. The cluster and the pill share the line, so one ink serves both.

The backdrop stays `bg-black/25 backdrop-blur-sm`. A contrast failure found in the sweep is fixed on the label: the `viewer-floating-halo` already on the title and count, a border, or the ink token.

## Tests that change

Found by `grep -rn "Close (Esc)\|barstock-toolbar\|Previous song\|Next song\|Auto-converted"` and a second grep for `name: 'Close'` and `pagedToolbarGround`. The wrapper keeps the `barstock-toolbar` and `pdf-toolbar` testids, so every test that only finds controls inside it passes unchanged.

**Vitest**

1. `frontend/src/utils/viewerToolbarLogic.test.ts`: the `pdfToolbarLayout` and `barstockToolbarLayout` cases, including "the Auto-converted tag only costs width above phone size" (line 228), are rewritten against `viewerChromeLayout`.
2. `frontend/src/components/BarstockViewer.toolbarWidth.test.tsx`: "Close (Esc)" at lines 129 and 225 becomes "Close"; the `SETLIST_NAV_BUTTON` test (lines 253 to 258) reads the buttons inside the cluster; "in the row" means inside `barstock-toolbar-pill`.
3. `frontend/src/components/BarstockViewer.paged.test.tsx`: the class assertions at lines 251, 259 and 268 (`absolute top-[env(safe-area-inset-top)]`, the phone's left padding) become assertions on the wrapper's top offset and the pill's `right-5`; "Close (Esc)" at lines 305, 352, 355, 775, 776 and 893 becomes the button found by `[data-viewer-close]`, since Chart Options has its own "Close".
4. `frontend/src/components/BarstockViewer.autoHide.test.tsx`: "Close (Esc)" at lines 554 and 576 becomes `[data-viewer-close]`. The testid reads at 146, 213, 303, 629 and the `.z-40` root check at 413 stay.
5. `frontend/src/components/chartSwitcher.test.tsx` lines 150 and 156: "Auto-converted" is asserted inside ⋯ after opening it.
6. `frontend/src/components/viewerFloatingHalo.test.ts` lines 55 to 59: the source match moves to `ViewerTitleCluster.tsx` for the title and count; the tag in the near-opaque menu drops its halo.
7. `frontend/src/components/barstockPagedLogic.test.ts` lines 14 to 26: `pagedToolbarGround` at 834×1194 now reads `'sheet'`; a new case pins a letterbox past 106 px as `'ground'`.
8. Unchanged, by the kept testid: `BarstockViewer.chordNumerals.test.tsx` (273), `BarstockViewer.print.test.tsx` (100), `BarstockViewer.addToSetlist.test.tsx` (132), `BarstockViewer.setlistNote.test.tsx` (183), `BarstockViewer.versions.test.tsx` (112), and the PDF viewer's tests that select `pdf-toolbar`, `pdf-toolbar-pill` or "Close" (`PDFViewer.fixedToolbar`, `navLinger`, `chromeBackdrop`, `download`, `metronomeOverlay`, `grooveSyncShare`, `addToSetlist`, `splitView`, `versions`). Any of these that reads a class string off `pdf-toolbar` is moved to the pill.

**Playwright (headless Edge)**

1. `frontend/e2e/barstock-paged-viewer.spec.ts` lines 136, 350, 422, 433 find Chart Options' Close by `{ name: 'Close', exact: true }` on the whole page. Once the viewer's Close is also "Close", 136, 422 and 433 hit two buttons and 350 counts one. Each is scoped to `[data-chart-options-frame]`, as `chords-view.spec.ts` line 331 already is. Line 440 stays.
2. `frontend/e2e/viewer-toolbar-widths.spec.ts` lines 262 to 290 ("the title keeps width" at 390 with paging): rewritten. At 390 px with paging the cluster holds the arrows alone; no two controls overlap across cluster, pill and Close at a 16 px and 20 px root.
3. `frontend/e2e/readability-sweep.spec.ts` lines 306 to 320: at 390 px the title it expects is the page head's; a tablet-size BarStock surface is added so the cluster's title and count are measured on the sheet.
4. `frontend/e2e/barstock-phone-pages.spec.ts` (toolbar at line 45, `offscreenControls`): unchanged; it now also covers Close outside the pill.
5. `frontend/e2e/notch-top-controls.spec.ts` lines 284 to 301: unchanged; one `[data-viewer-toolbar]` element per viewer.
6. `frontend/e2e/viewer-toolbar-tap-to-hide.spec.ts` lines 110 and 192 (`chartX: 12`): unchanged; x = 12 is left of the cluster's 20 px inset.
7. Unchanged: `barstock-paged-setlist-note.spec.ts` (Previous/Next by name, 88, 94, 123), `barstock-paged-metronome.spec.ts` (162, 234), `barstock-raster.spec.ts` (70), `barstock-print.spec.ts` (175, 288, 537, 542, 606, 630), `chords-view.spec.ts`, `viewer-overlay-layering.spec.ts`, `studio-ground.spec.ts` (rerun; its Studio and Paper pictures must still match each other).

## Risks

- **Safe-area insets on an installed app.** Since #1142 the strip under the status bar must be the BarStock root's own opaque ground: no backdrop-filter may sit in it. The band sat directly under the inset; the pill, cluster and Close sit 4.5rem below it, which keeps them clear. On a phone in landscape the left and right insets apply: the cluster's left offset and the pill's right offset become `max(1.25rem, env(safe-area-inset-left/right))`. The installed app cannot sign in on the preview host, so this is checked on prod.
- **The chords view on a phone.** The 12-07 ruling accepted the band covering the title for 2.5 s. After this change the chrome covers the first chord row's two ends, 72 px to 136 px below the safe area, for the same 2.5 s, and the title is clear. The middle of that row reads through the gap.
- **The song note badge in BarStock.** Its strip at about 92 px collides with the cluster. It moves to the PDF viewer's place: top left, 1rem below the safe area, above the cluster's line. Since 2026-12-18 the badge is a quiet mark that opens a card on a tap; the card opens 8 px below the pill's bottom line at every width, so the chrome never covers it, and it closes on a press elsewhere, not on a clock.
- **Groove Sync follower chrome.** The follower view covers the viewer and makes it `inert`; the toolbar's focus and tap handling are unchanged. Return to session stays first in the pill. A follower opens charts without `setlistNav`, so the cluster shows the title alone; on a phone, nothing.
- **The setlist note panel.** It is portaled to the floating host, and from 640 px up it sits at `top: calc(env(safe-area-inset-top) + 7.25rem)`, right 1rem (`SetlistNoteSurface.tsx` line 104), which is under the pill's line. It stays where it is. On a phone it is a bottom sheet.
- **Print.** The wrapper is `print:hidden`, as the band is. BarStock prints through `useBarstockPrint`, the PDF viewer through its iframe. Print from fullscreen in BarStock is a new path and gets a by-eye step.
- **Stacking.** BarStock's chrome stays at `z-30` under its Chart Options scrim (`z-50`); the PDF's stays at `z-[70]` above its own. The shared component takes the layer as a prop, so neither viewer's dismiss behaviour changes.
- **Fullscreen in BarStock** moves the docked inset off the root. The docked Chart Options and metronome, the floating metronome control's `right: panelWidth + …` and the phone dock are rechecked by the split tests.

## Build: three PRs

Each is shippable alone and leaves both viewers working. Each PR body carries its by-eye steps.

1. **BarStock's top becomes cluster, pill and Close.** Web. Adds `ViewerToolbar`, `ViewerTitleCluster`, `ViewerSharePanel`, `viewerChromeLayout`, `closeTapAction`, the moved ink line and the badge's new place. Only the BarStock viewer (and so the chords view) mounts the new component; the PDF viewer is untouched. "Close (Esc)" becomes "Close". "Auto-converted" moves into ⋯. The tests in the list above that touch BarStock are rescoped here. This is the change a person can look at.
2. **The PDF viewer moves onto the shared component and gains the cluster.** Web. `pdfToolbarLayout`, `barstockToolbarLayout`, both priority lists, both geometries, both `renderMenuItem`s and the PDF's inline pill are deleted. The PDF viewer shows its title and, in a setlist, Previous song, the count and Next song. The Fullscreen row is gated on `document.fullscreenEnabled`.
3. **BarStock gains Fullscreen.** Web. The inner chart region, the Fullscreen row, `f` and Escape through `keyboardAction`. Download stays absent.

## Tests

**Vitest pins**

- `viewerChromeLayout` at 390, 820 and 1366 px, at a 16 px and a 20 px root, in and out of a setlist, with and without the key chip, docked and not: which items are inline, which overflow, whether the title shows and its width, whether the count shows.
- The title is dropped below 64 px and capped at 28rem.
- `menuRows`: the fixed tail order, no orphan divider, Fullscreen absent when not offered.
- `closeTapAction`: the metronome overlay first, then Chart Options, then close.
- `pagedToolbarGround(letterbox, remPx)` at 834×1194, 826×1110, a 120 px letterbox, landscape and the phone page.
- `ViewerToolbar`: Close is outside the pill, named "Close", `bg-accent-press`; one `data-viewer-toolbar` element; a pill or cluster tap extends the linger and a Close tap does not; Previous and Next carry their own `aria-label`; "Song 3 of 12" is in the accessible text at every width.
- Both viewers: the key chip is the only element named "Chart Options".

**Playwright pins (headless Edge)**

- At 390×844, 820×1180 and 1366×1024, in both viewers: no two controls of cluster, pill and Close overlap; every control is on screen; Close is right of the pill.
- The cluster and the pill fade together and come back together on a chart tap.
- Next song in the cluster moves to the next setlist item in both viewers.
- Docked Chart Options at 1366×1024: Close's right edge is left of the panel.
- BarStock fullscreen (PR 3): Fullscreen in ⋯ enters it, Escape leaves it, docked Chart Options still sits on the right in fullscreen.
- The readability sweep: the cluster's title and the pill's icons meet AA over the sheet and over the dark letterbox.

**By-eye steps** (on prod after each merge; each stands alone)

1. Phone, chords view, in a setlist. On an iPhone in Safari, open https://www.musicforge.org/setlists, open any setlist with a LilyPond chart, tap that chart, tap ⋯, tap "Chord chart". Pass: the chart's title at the head of the page is readable while the chrome is up; at the top left a small round cluster shows ‹ and ›; at the top right a round pill holds the key and ⋯, with a separate round Close filled in the ember accent colour to its right; all three fade after about 2.5 s and come back on one tap on the chart. Fail: a full-width band across the top, Close inside the pill, or the cluster and pill touching.
2. Phone, Next song. Same screen as step 1. Tap › in the cluster. Pass: the next song in the setlist opens. Fail: nothing happens, or the toolbar hides first and the tap lands on the chart.
3. Tablet portrait, BarStock, in a setlist. On an iPad held upright, open https://www.musicforge.org/setlists, open a setlist, open its chart and switch to the chords view as in step 1. Pass: the cluster reads ‹ 3/12 › and the title (cut with "…" if long), the pill holds Share (if you are in a band), the key, Metronome, Print, Add to Setlist and ⋯, and Close sits outside the pill. The text in the cluster and pill reads clearly against the page. Fail: any text hard to read, or the cluster covering the pill.
4. Auto-converted. Same screen as step 3. Tap ⋯. Pass: the menu's first line reads "AUTO-CONVERTED" and the menu is near-white, the music not showing through it. Fail: the tag missing, or the tag still beside the title.
5. Wide landscape, docked. On a laptop browser window at least 1000 px wide and wider than tall, open https://www.musicforge.org, open any chart, tap the key chip. Pass: Chart Options docks on the right and Close sits left of it, inside the chart's part of the screen. Fail: Close under the panel or off screen.
6. PDF viewer, in a setlist (after PR 2). On an iPad, open https://www.musicforge.org/setlists, open a setlist, tap a song that opens as a PDF. Pass: the top left shows ‹, the count, ›, and the song title; › opens the next song. Fail: no cluster, or › does nothing.
7. Installed app (after PR 1). On an iPad, open MusicForge from the Home Screen icon, open a chart in the chords view. Pass: the strip under the status bar is plain, with no blur, and the cluster and pill sit below it. Fail: a blur at the top edge, or the chrome under the clock.
8. Fullscreen in BarStock (after PR 3). On a laptop browser, open https://www.musicforge.org, open any chart, switch to the chords view, tap ⋯, tap Fullscreen. Pass: the chart fills the screen; ⋯ now reads Exit Fullscreen; Escape leaves fullscreen and a second Escape closes the chart. Fail: the menu has no Fullscreen row, or Escape closes the chart while in fullscreen.
9. Print from fullscreen (after PR 3). Same as step 8, then tap ⋯, tap Print. Pass: the print preview shows the chart pages with no toolbar on them. Fail: the toolbar printed, or nothing happens.
10. Phone in landscape (after PR 1). On an iPhone turned sideways, open the chords view as in step 1. Pass: the cluster and Close are clear of the notch and the rounded corners. Fail: either one under the notch.

## Calls made in this spec

- The PDF viewer gains the cluster (title, and Previous/Next in a setlist): one shape for both viewers, and a button to change song where there was none.
- The count "n/N" sits between the arrows from 640 px up and is dropped below, as today; a hidden "Song n of N" is read at every width.
- "Auto-converted" moves into ⋯ at every width, as its first line: keeps the cluster small, and phones already show it there.
- On a phone the pill fits first and the title goes; the page head shows the title, now uncovered.
- From 640 px up the title keeps at least 64 px before the pill's buttons fit, today's BarStock reserve.
- The title is capped at 28rem: on a wide screen the cluster stays small.
- Cluster and pill share one top line, 4.5rem below the safe area, and the cluster mirrors the pill's 20 px inset.
- The cluster, pill and Close fade together on one timer; a cluster tap extends the linger, a Close tap does not.
- One wrapper element carries `data-viewer-toolbar` and the old testids, with `pointer-events-none` between its children: tests and tap handling keep one element to find.
- The BarStock song note badge moves to the PDF viewer's place, above the cluster's line.
- Each viewer keeps its stacking layer (`z-30`, `z-[70]`): unifying them would change how Close dismisses Chart Options.
- Each viewer keeps its delete wording ("Delete chart", "Delete song"): a copy change is its own ruling.
- The PDF pill's geometry (62 px slot, 6 px gap) is the shared one; BarStock's 8 px gap goes.
- The Fullscreen row shows only where the browser offers element fullscreen, in both viewers.
- BarStock's Fullscreen comes with an inner chart region like the PDF viewer's, so the docked panel survives fullscreen.
- `f` toggles fullscreen and Escape leaves it first in BarStock, through the existing `keyboardAction`.
- The ink line moves to the pill's midline (106 px at a 16 px root) and takes the root font size.
- Close's dismiss order becomes one pure function shared by both viewers.
- The phone dock stays BarStock's own and unchanged.
- The setlist note panel keeps its place.
- On a phone in landscape the cluster and pill insets grow to the side safe-area insets (`max(1.25rem, env(safe-area-inset-left/right))`), as the band's padding does today.
- The cluster's title stays an `h1`, as the BarStock band's is today.
- Three PRs: BarStock first (the visible change), then the PDF viewer and the merge, then Fullscreen.
