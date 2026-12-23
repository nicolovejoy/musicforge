# Landscape: chart on the left, panel on the right

**Status:** RULED 2026-10-03 (Nico accepted all six proposals below as written; `docs/decisions.md`). Build in progress. Issue #660.
**Platform:** Web. Both viewers.

## The ask

Nico, 2026-10-01: "In landscape mode when viewing the chart change modal or the
metronome modal it would be very slick if the chart went to the left and the
modal went to the right so you had full visibility."

Today a panel covers part of the chart. The translucency rule (2026-09-18)
makes the music readable through it, but not comfortable. In landscape there is
width to spare, so the panel can stop covering the chart at all.

## What happens today

- **PDF viewer, landscape.** Two pages side by side (`pagesPerView = 2`,
  `PDFViewer.tsx`). The metronome panel is 420px wide, right-aligned, floating
  over the right page (`Metronome.tsx`, viewer variant). Chart Options is a
  centred modal over a `bg-black/80` blurred scrim (`ChartOptionsModal.tsx`),
  which hides most of both pages.
- **BarStock paged viewer, landscape.** One screen-shaped page with as many
  columns as fit (`songbookGeometry.ts`). The same two panels sit over it.
- **BarStock scroll viewer** (phones, and everyone while `mf.barstockPages` is
  off). Same panels over a scrolling chart.

## Proposed behaviour

In landscape, on a viewport wide enough (see open question 1), opening the
metronome or Chart Options splits the screen:

- The **panel** takes a fixed-width column on the right, full height, with no
  scrim over the chart.
- The **chart** re-lays into the space on the left:
  - PDF viewer: one page, fitted to the left region's height. The page shown is
    the one being read (the left page of the pair; see open question 3).
  - BarStock paged viewer: the page geometry is recomputed for the narrower
    region, so it shows fewer columns at the same type size. The reader stays
    on the same measure (`pageForMeasure` already does this on re-layout).
- Closing the panel returns the chart to the full width and, in the PDF viewer,
  to the pair that contains the page being read (`pageForOrientation`, #657).
- Portrait and narrow viewports are unchanged: the panel floats as today.

A key change in Chart Options is then visible as it happens, with the whole
page in view, which the modal today prevents by closing on each key tap.

## What it touches

- `PDFViewer.tsx`: `pagesPerView` becomes a function of orientation **and**
  whether a side panel is open; the page region gets a right inset. The Groove
  Sync leader broadcasts `visiblePageCount`, so a leader opening the metronome
  would change what followers see (open question 4).
- `ChartOptionsModal.tsx`: a docked presentation next to the centred modal.
  The file is about 900 lines and is already due a split.
- `Metronome.tsx`: the viewer variant is already right-aligned at `sm` and up;
  docking means reserving its width rather than floating over the chart.
- `BarstockViewer.tsx` / `BarstockPagedBody.tsx`: the body already re-lays on a
  `ResizeObserver`, so narrowing its container may be most of the work.
- `metronomeDismissLogic.ts`: tap-outside closes the panel today. With the
  chart beside the panel instead of under it, a tap on the chart is no longer
  an obvious "dismiss" (open question 2).
- The Close guard (#658) and the translucency work (#659) land first; a docked
  panel no longer sits over the chart, so it could be opaque without breaking
  the 2026-09-18 rule.

## Open questions for Nico

1. **How wide before it splits?** A 420px panel beside a letter page fitted to
   an iPad's landscape height (about 768px tall, so about 590px wide) fits on an
   11-inch iPad (1180px) with room, and on a 1024px iPad with about 14px to
   spare. Proposal: split when the viewport is landscape and at least 1000px
   wide; otherwise float as today.
2. **Does a tap on the chart still close the panel?** Proposal: no. In split
   mode the panel closes by its own X, by Escape, or by the viewer Close; a
   tap or swipe on the chart turns pages as usual.
3. **Which page stays in the PDF viewer?** Proposal: the left page of the
   current pair, with page turns moving one page at a time while the panel is
   open.
   Superseded 2026-12-23 for the page count: two pages show beside the panel
   when the region left of it is wider than the viewport is tall
   (`2026-12-23-viewer-big-screen-chrome-design.md`).
4. **Groove Sync leader.** Should a leader opening the metronome change the
   followers' page count? Proposal: no; the leader keeps broadcasting the
   two-page view it would have without the panel.
5. **Chart Options stays open across key taps in split mode?** Proposal: yes,
   since seeing the change is the point; it still closes on tap in the centred
   modal.
6. **Both panels at once?** Today opening one closes the other
   (`openViewerSurface`). Proposal: keep that.

## Not in scope

Phones, portrait, the BarStock scroll viewer, and any change to what the panels
contain.
