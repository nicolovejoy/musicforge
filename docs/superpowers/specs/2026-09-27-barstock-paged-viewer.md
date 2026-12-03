# BarStock paged viewer

**Status:** DRAFT 3, 2026-09-29. Decisions 1 to 11 accepted by Nico. Session 1
plan: `docs/superpowers/plans/2026-09-29-barstock-paged-viewer-session-1.md`.
**Platform:** Web only.
**Builds on:** `main`. The 2b viewer work merged on 2026-09-27 (#578).

## Goal

A BarStock chart opens as pages that look like the Compact Songbook print,
and behaves like the PDF viewer: page turns, two pages in landscape, the same
toolbar and menus. It stays transposable and every chart option that applies
still applies.

## Why

The Compact Songbook print is a better reading surface than the scrolling
viewer. Sheet music is read as pages. The scrolling viewer also carries about
1,200 lines that exist only because it scrolls.

## Decisions

1. **HTML pages, not a PDF.** A key change or an option change redraws at
   once, it works offline, and the metronome dot can mark a real line. A PDF
   would need a server render for every change.
2. **One renderer. Page size is the only variable.** iPad and desktop get a
   letter-shaped page with two columns. The phone is a later, separate
   session (see Deferred).
3. **Barlines are an option**, on or off, as in today's viewer.
4. **Text size stays a user control.** Auto-fit picks the starting size.
   A larger size produces more pages.
5. **Position in the song is the shared coordinate, never the page number.**
   A phone and an iPad paginate the same chart differently. The metronome dot
   and Groove Sync both track the measure, and each device shows whichever
   page holds it.
6. **Chrome over the chart stays translucent**, per the 2026-09-18 ruling.
7. **One Chart Options modal for every chart type** (Nico, 2026-09-27). This
   is the desired outcome. BarStock stops having its own key picker.
8. **Portrait is one letter-shaped page with two columns. Landscape is one
   screen-shaped page** (Nico, 2026-09-29), with as many columns as fit at
   no less than 85% of the portrait column width, never fewer than two
   (amended 2026-09-30; `MIN_COLUMN_WIDTH_RATIO` in `songbookGeometry.ts`).
   Column height is what carries content, so at full portrait width a
   1024 by 768 iPad fits two columns and holds about a quarter less than
   the portrait page; at 85% it fits three, each 89% of portrait width,
   and holds slightly more. Type stays the same size when the device
   rotates (fixed in #662, passed on iPad Safari 2026-10-01; on a touch device the portrait page may be slightly shorter than letter when the browser bars take height). Two letter pages side by
   side was rejected: on a 1024 by 768 iPad each page draws at about 63%
   of its design width, against 94% in portrait.
9. **Nothing scrolls on iPad or desktop** (Nico, 2026-09-29). A chart that
   does not fit spills to another page. The metronome page turn in session
   2 replaces auto-scroll there.
10. **Text size is an account-wide step relative to auto-fit** (Nico,
    2026-09-29), such as one step larger. It is not an absolute size and
    not per chart.
11. **The spacing slider is dropped** (Nico, 2026-09-29). The songbook
    layout sets its own spacing and the fit ladder scales it. The slider
    goes away with the scroll viewer.

## What is reused

- `printChartModel.ts` — the layout-agnostic chart model. It already takes
  the viewing key, so transposition is free.
- `printPagination.ts` and `songbookFit.ts` — block packing and the size
  ladder. Both are pure and tested.
- `CompactSongbookPrint.tsx` and `printLayouts.css` — the look.
- The PDF viewer's shell: toolbar, auto-hide, page-turn gestures, setlist
  navigation.

## What is new

- **Measures in the model.** `printChartModel` flattens measures into cells
  today, which loses barlines and the measure a line starts on. It needs to
  keep both.
- **Page size as an input.** The songbook geometry is fixed at 816 by 1056
  today. Column count and page shape become parameters.
- **Chart Options on a BarStock chart.** Today only the PDF viewer opens the
  Chart Options modal; the BarStock viewer has its own key picker. The paged
  viewer opens the same modal from the key chip, showing the fields that
  apply: key, tempo, time signature.
- **Personal view settings in the same modal.** Barlines, text size and,
  later, the Pages or Scroll switch sit in Chart Options too. They stay
  personal and never enter a `ChartRendition`, as `BarstockDefaults` does
  today. **Ruled 2026-09-29:** the modal has two sections. The first holds
  the rendition and is shared. The second is headed "Your view", carries
  the sentence "These options apply to your account only.", and holds the
  personal settings. The Settings sheet keeps the name "Chart Viewing
  Options". The naming rule now turns on data, not location: nothing in
  "Your view" ever enters a `ChartRendition`. The heading wording is easy
  to change later.

## Sessions

iPad and desktop only. Each session ends with a smoke on iPad Safari.

**1. Pages.** Songbook pages inside the viewer shell. Page turns, key
change through Chart Options, barlines, text size. Portrait and landscape
behave as ruled in decisions 8 and 9.
*Done when:* a short chart, a long chart that spills to a second page, and a
lyrics-only chart each read correctly in both orientations.

**2. Metronome.** The dot marks the current line. The page turns by itself
when the dot leaves it. Tapping a line starts playback there. **Ruled
2026-10-02 (Nico):** a tap while the metronome is idle *arms* the start (a
hollow dot marks the row; Play counts in and starts there), a tap while
playing jumps on the next downbeat; at the end of the chart the dot loops to
the top and the page turns back to page 1, with the click unbroken. Plan:
`docs/superpowers/plans/2026-10-02-barstock-barlines-fit-and-session-2.md`
(stacked on the #667 / #665 PR).
*Done when:* a chart plays from top to bottom across a page turn with no
touch.

**3. Groove Sync and cleanup.** Followers track the leader by measure. Notes
and gig notes work on pages. Pages becomes the default on iPad and desktop.
The scroll viewer stays until the phone session and the auto-scroll
discussion are done. **Ruled 2026-10-10 (Nico, #705):** Groove Sync
scroll-follow (#271) is pulled, not rethought for pages. Groove Sync on a
BarStock chart carries the song, the key and the metronome playhead, and a
following user's own BarStock viewer is no longer forced into scroll mode.
The follower view itself (`GrooveSyncFollower.tsx`) still draws its own
scrolling chart and tracks the leader's playhead by measure there; moving it
to pages is what is left of this item.
*Done when:* two iPads, one leading and one following, land on the same
line.

## Backlog effect

- **Closed by this work, once the scroll viewer goes:** #69 scroll slider,
  #182 scroll arms the restart.
- **Phone session only:** auto-scroll (#270) has no home on iPad or desktop
  after decision 9. Groove Sync scroll follow (#271) was pulled from web on
  2026-10-10 (#705).
- **Unchanged, still open:** #314 lyrics-only charts, #80 clipped rubato
  ending, #323 repeated-chords toggle, #131 dark mode.

## Deferred to later sessions

- **Phone.** Built 2026-10-16 (#728, PR #734): one column, paginated, no
  Pages or Scroll switch; ruled from a board (variant A: iPad-size type, the
  toolbar floats and auto-hides; a short desktop window is a phone; the fit
  ladder is off on the phone). The scroll viewer was removed in the same PR.
- **Auto-scroll.** Removed with the scroll viewer (#728); nothing scrolls.

## Out of scope

- The Modern Minimal print layout as a viewing mode.
- Any change to the BarStock format or parser.
- Printing. Print preview keeps working as it does today.

## Open questions

None. Portrait and landscape, the naming rule and text size were ruled on
2026-09-29 (decisions 8 to 11). Timing against merge day is moot: merge day
was 2026-09-27.
