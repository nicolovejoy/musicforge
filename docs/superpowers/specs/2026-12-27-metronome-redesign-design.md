# Metronome redesign: a bottom sheet, a docked column, and a scrub ruler on the pill

Ruled by Nico 2026-12-27 from the mocks in `docs/superpowers/specs/2026-12-27-metronome-redesign-mocks/` (start at its `README.md`; the markup this design copies is `mockCPage`, `dockedPanel`, `panelBody`, `advancedPanel` and `ruler` in its `build.mjs`). He picked panel mock C and pill P2, and ruled that a tap away from the open panel returns to the pill at every size. Everything else in this document that is a choice is listed under "Claude's calls, to confirm".

Plan: `docs/superpowers/plans/2026-12-27-metronome-redesign.md`.

## Intent and why

The metronome is set while reading the chart: a tempo is tried against the bar it is for. Today's panel works against that in four ways (README section 1, with line numbers):

1. It is one unfolded list. On an 844 px phone it is 684 px tall and Play is reached only by scrolling, after every setting.
2. On a big screen it docks and a tap on the chart does not close it; on a small screen the same tap does. Chart Options closes on a chart tap at every size.
3. Nothing shows that the pill's tempo number slides. The only cue is a mouse cursor.
4. Its −, +, volume buttons and sliders have no accessible names, its option pills do not say which is selected, and several targets are 32 to 36 px.

The redesign keeps the two pieces (the panel, `MetronomeOverlay`, and the pill, `MetronomeFloatingControl`, both in `frontend/src/components/Metronome.tsx`) and changes how each is drawn and dismissed.

## Goals

1. On a phone, a portrait tablet and any viewport that does not dock, the panel is an opaque bottom sheet: the chart stays readable above it and the everyday controls fit without scrolling.
2. On a landscape viewport at least 1000 px wide (`splitViewportFits`, where panels dock today) the panel is the opaque 420 px column with a sticky header that names the song.
3. Everyday controls first: tempo number with − and +, tempo slider, Tap, Play or Stop, volume, time signature. Behind "Show more": Feel, Sound, Visual, Count-In, Beats, Auto-start with song, Preview on chart open, in that order.
4. A tap away from the open panel closes it at every size, and that tap does nothing else.
5. Press and hold on the pill's tempo number raises a scrub ruler, and the ruler also shows during any slide, so the slide can be seen.
6. Every control has an accessible name, every option says whether it is pressed, and every target is at least 44 px on the sheet and in the column.

## Non-goals

- No change to the metronome engine, `metronomeReducer.ts`, what is saved per song, or what a Groove Sync leader sends and a follower applies.
- No change to when a panel docks, to the column's width, or to how many pages the PDF viewer shows beside it (2026-12-23).
- No change to the pill at rest: its size, placement, wash, ink, buttons and names are today's.
- No drag on the sheet: the grab bar is drawn, and neither a drag nor a swipe on the sheet resizes or closes it.
- No change to Space, the arrow keys, Escape, the toolbar's Metronome button, auto-start, count-in or the preview on chart open.
- No new setting and no change to any setting's values.
- The sheet does not move or re-lay the chart. The chart has no bottom inset while the sheet is open (see "The chart under the sheet").

## Anti-goals

- The sheet must not become a modal: no scrim, no focus trap, the chart above it stays live for reading. A tap on the chart closes the sheet; it never lands on a page-turn zone or a BarStock row while the sheet is up.
- The pill must not grow at rest (P1 was not picked) and nothing may appear over the chart by itself (P3 was not picked; the ruling that nothing opens by itself over an open chart stands). The ruler shows only while a finger or the mouse button is down on the number.
- No second accessible name for an existing control: the e2e specs match "Metronome" (the toolbar button, exact), "Metronome options", "End metronome", "Play", "Close metronome" and `/^Tempo \d+ BPM/` and must keep matching one element each.
- The Groove Sync follower's metronome and the SongForge editor's metronome must not lose a control or change how they open and close.

## Constraints

- **Both chart viewers.** `PDFViewer.tsx` (panel mounted at lines 1719 to 1728, pill at 1684 to 1697) and `BarstockViewer.tsx` (panel at 1410 to 1419, pill at 1368 to 1390, and in the phone dock at 1357 to 1363) mount the same two components and must behave the same. The chords view is the BarStock viewer.
- **Two more hosts mount the same components** and are in scope only so they keep working: `GrooveSyncFollower.tsx` (pill in its header at line 1160, panel at 1451 with no `docked`, no `songTitle`, no `previewSettings`) and `SongwriterView.tsx` (pill at 1103, panel at 1113 with `variant="editor"`).
- **Groove Sync is unchanged.** The leader's tempo and time signature still travel as rendition fields; the follower's metronome still applies them; a docked panel still does not change the page count a leader broadcasts.
- **E2E specs match accessible names and data attributes.** `data-metronome-overlay`, `data-metronome-panel`, `data-docked="true"`, `data-metronome-floating-control` and `data-testid="metronome-floating-control-anchor"` stay where they are.
- **Tap targets are at least 44 px** on the sheet and in the column (`h-11`, `min-h-11`). The pill keeps its 40 px and 56 px buttons, as ruled 2026-10-24 and 2026-12-23.
- **Pure logic in `*Logic.ts` with tests; components are thin.** The layout choice, the fold's default, the hold rule and the ruler's marks are pure functions.
- **Reader-facing text lives in `metronomeCopy.ts`.**
- **Appearance tokens only.** No new raw colour classes (the raw-colour guard); the existing raw greens, grey and ember of Play, Stop, the sliders and the beat dots are kept as they are.

## Approaches

### The panel

- **A, the Chart Options twin.** The centred square `bg-panel` box over the `bg-black/80` scrim on a small viewport, the docked column on a big one. Cheapest: the frame exists. Not picked: the scrim hides the chart, so a tempo cannot be set while reading the bar it is for and the beat flash is not seen.
- **B, a card that grows from the pill.** A 340 px translucent card over the pill, never docked. Keeps the 2026-10-28 surface and reverses nothing. Not picked: no large tempo number, the most new layout code, and with "Show more" open at 1366 x 1024 the card covers about two thirds of the right page.
- **C, a bottom sheet. Picked by Nico.** It is the only one that is both opaque enough to read and leaves the chart in view: 238 px of an 844 px phone (28%), 186 px of an 1180 px tablet (16%). On a big landscape screen it is A's docked column. Its price is an opaque surface over a chart, recorded as an exception (call 9).

### The pill

- **P1, chevrons either side of the number.** Visible before any touch and adds a one-BPM step. Not picked: the pill grows by about 80 px over the last staff.
- **P2, press and hold raises a scrub ruler. Picked by Nico.** The pill at rest is today's.
- **P3, a one-line hint the first three sessions.** Not picked: a line that appears by itself over a chart, and a stored count.

## The design

### Three layouts, one body

`MetronomeOverlay` keeps its props. A pure function picks the layout from `variant` and `docked`:

- `column`: `variant` is `chart` and `docked` is true. Only the PDF and BarStock viewers pass `docked`, and they pass `split`, which is true on a landscape viewport at least 1000 px wide.
- `sheet`: `variant` is `chart` and `docked` is false. A phone, a portrait tablet, a landscape viewport under 1000 px wide, and the Groove Sync follower at every size (it never docks today).
- `modal`: `variant` is `editor` (SongForge). Its outer shell is today's: the `bg-black/20` scrim, bottom of the screen on a phone and right-aligned from 640 px, closed by a tap on the scrim. Inside, it takes the column's header and body, so the fold, the names and the 44 px targets reach it too. It keeps `data-ground="paper"`.

All three are portaled to `floatingSurfaceHost(document)` at `z-[90]`, as today, and keep `data-metronome-overlay` on the outer element and `data-metronome-panel` on the box.

### The sheet

- Outer: `fixed inset-x-0 bottom-0 z-[90] flex justify-center pointer-events-none`, `data-ground="studio"`. No scrim.
- Box: `pointer-events-auto w-full max-w-[560px] max-h-[85dvh] overflow-y-auto bg-panel border-2 border-b-0 border-line-strong`, `role="group"`, accessible name "Metronome panel". Full width up to 560 px, then 560 px and centred.
- Safe areas: bottom padding `max(1rem, env(safe-area-inset-bottom))`; left and right padding `max(1rem, env(safe-area-inset-left))` and the same for the right, so a landscape phone's notch and the home indicator are clear.
- Grab bar: a 40 x 4 px rounded bar, `aria-hidden`, centred at the top. Decorative (call 10).
- Row 1: Play or Stop (a 44 px round button, the pill's green and grey, named "Play" or "Stop"), − ("One BPM slower"), the tempo number, + ("One BPM faster"), Tap, and at the right edge the X ("Close metronome").
- Row 2: the tempo slider ("Tempo"); when the tempo differs from the song's, "song default N" and beside it Reset. Reset shows on today's condition, `hasUserOverride`, which is also true for a changed time signature, feel or beat pattern.
- Row 3: Mute, the volume slider ("Volume"), Full volume.
- Row 4: Time Signature as a menu, and "Show more". From 640 px wide rows 3 and 4 share one line.
- Closed heights: 238 px under 640 px wide (four rows), 186 px from 640 px (three rows).
- "Show more" opens the advanced block beneath row 4 and the button reads "Show less". The box grows to at most 85% of the viewport height (`85dvh`) and scrolls inside. Nothing is sticky: on a 390 px tall landscape phone a sticky block would leave no room to scroll.
- The tempo number in the sheet is a slider like the pill's: a horizontal slide changes the tempo at 1 BPM per 4 px and the arrow keys step it. A tap on it does nothing and it raises no ruler. Its accessible name is the pill's ("Tempo N BPM, drag or use arrow keys to change"); the pill is not on screen while the sheet is, so the name stays unique.
- The tempo style line of today's header ("Medium Swing") is not shown: the chart says it, a few hundred pixels above.

### The column

- Outer: `fixed inset-y-0 right-0 z-[90] flex`, `role="complementary"`, accessible name "Metronome panel", `data-docked="true"`.
- Box: `bg-panel border-l-2 border-line-strong p-6 w-[420px] max-w-[95vw] h-full overflow-y-auto`, the Chart Options column's classes.
- Sticky header (`sticky top-0 z-10 bg-panel`): the song title as the headline, "Metronome" beneath, then Reset (same condition as the sheet) and the X. With no song title the headline is "Metronome" and the second line is left out.
- Body, in order: − , the tempo number at `text-5xl`, +, with "BPM" and, when it differs, "· song default N" beneath; the tempo slider; Play or Stop as a wide button with its word, and Tap as a 96 px button beside it; the volume row; Time Signature as twelve buttons, six to a row; "Show more" across the full width; the advanced block.
- The number here is plain text. The slider and − and + are beside it.

### The advanced block (all three layouts)

Feel (three to a row), Sound (three), Visual (four), Count-In (five, with today's line beneath), Beats (44 px buttons), Auto-start with song, then, under a rule, Preview on chart open (heading, help line, Audio and Visual switches side by side, Measures five to a row). Preview on chart open shows only where it does today (`previewSettings`: the two chart viewers). Options are square 44 px buttons with a 2 px border, styled by `choiceClasses`, each with `aria-pressed`.

### Breakpoints

- 1000 px wide and landscape: column, in the two chart viewers. Otherwise sheet.
- 640 px (`sm`): the sheet's rows 3 and 4 merge.
- 560 px: the sheet stops growing and centres.
- The pill's own breakpoints are unchanged: large at 1000 px landscape, 64 px right inset on a portrait tablet.

### Opening

Unchanged: the toolbar's Metronome button with no session (or the tempo number in the toolbar pill, the pill's caret, a tap on the pill's number, the ⋯ menu's rows). Opening closes every other surface (`openViewerSurface`) and shows the toolbar once.

### Closing, per size

What each input does while the panel is open. "Spent" means the input does nothing else: no toolbar toggle, no page turn, no BarStock row armed.

Sheet (phone, portrait tablet, landscape under 1000 px):

1. Escape: closes the sheet. Unchanged (`keyboardAction`, `close-overlay`).
2. The X: closes it.
3. The grab bar: nothing.
4. A tap on the chart, or anywhere outside the sheet and the toolbar: closes it, spent. This is today's rule and code (`isMetronomeDismissTap` on pointer-down, `swallowNextClick`).
5. A tap where the pill sits: the pill is not drawn while the sheet is open, so this is a tap on the chart or on the sheet, whichever is there.
6. Play, in the sheet or from the toolbar's Metronome button: playback starts and the sheet closes (call 2). The pill appears with its beat dots.
7. A tap on the toolbar: the sheet stays; the button does what it does (the Metronome button plays or pauses). The viewer's Close: the first tap closes the sheet, the second closes the chart (2026-10-01).
8. Space: swallowed. Arrow keys and page keys: turn pages, the sheet stays.
9. Another surface opening, a song change that covers the viewer, the follower view coming up: closes it, as today.

Column (landscape, 1000 px and wider, the two chart viewers):

1. Escape, the X, Play, the toolbar, the viewer's Close, Space, the arrow keys: as on the sheet.
2. A tap on the chart or on a BarStock row: closes the column, spent (call 1). It is caught as Chart Options catches it, on the click in the capture phase (`chartTapAction`), so a swipe that turns a page does not close the column, and a tap on other chrome (the note mark, the page pill) does what it did.
3. No grab bar.

Modal (SongForge): the scrim tap, the X and Escape, as today.

After closing: with a session running or paused the pill is there. With no session (the panel was opened and closed without Play) there is no pill, as today, and the toolbar's Metronome button opens the panel again.

### The pill while the panel is open

Not drawn, as today (`!showMetronomeOverlay` at each mount site). The sheet has its own Play and tempo number in the same corner of the hand. In the BarStock phone layout the dock under the page (page indicator and pill) is covered by the sheet while it is open.

### The chart under the sheet

The chart keeps its size and place; nothing is inset. `PDFViewer.metronomeInset.test.tsx` tests the pill's place (16, 32 or 64 px from the right edge, 16 px up), not a chart inset: there is none in the code, and this design adds none. While open the sheet covers the bottom 238 px (phone) or 186 px (tablet) of the viewport: the last system or the footer of a page that reaches the foot, the page pill, and in BarStock the reserved band. It is open only while a setting is being changed, and the first tap on the chart closes it. A page turn by arrow key or pedal still works under it. Re-laying the page above the sheet was not chosen: the PDF page would re-fit and jump on every open and close.

In the column layout the chart region is inset by 420 px, as today.

### The pill and the ruler (P2)

At rest the pill is unchanged. The readout gains a hold:

- Pointer down starts a 350 ms timer.
- If the timer fires while the tempo has not changed and the pointer is within the tap slop (under 4 px on both axes, today's `BPM_DRAG_PX_PER_STEP`), the press is a hold and the ruler rises.
- A slide changes the tempo exactly as today, 1 BPM per 4 px from the pointer-down point, whether or not the ruler is up. The first tempo change of a press also raises the ruler, so a plain slide shows it too.
- Release or cancel lowers the ruler at once.
- A press released before 350 ms with no tempo change and under the slop is a tap and opens the panel, as today. A hold that never slid is not a tap: on release nothing opens.
- Arrow keys on the focused readout are unchanged and raise nothing.

The ruler is the mock's: `viewer-floating-ink-light bg-black/60 backdrop-blur-md rounded-xl`, 240 px of scale. The number enlarged (`text-4xl`, `text-5xl` on the large pill), "‹ slower" at the left end and "faster ›" at the right, a tick every 2 BPM, a taller tick and a label every 10, and a fixed ember mark at the centre for the current tempo. The scale is the slide's: 4 px per BPM, 30 BPM each side, so the marks move under the centre mark by exactly the finger's travel. Marks below 20 or above 420 are not drawn. It is `aria-hidden` (the slider already reports its value) and takes no pointer input.

It sits above the pill, right edges aligned, 8 px clear, positioned absolutely so the pill does not move. In the Groove Sync follower the pill is in the header at the top of the screen, so there the ruler drops below it. It is translucent, on screen only while the pointer is down, and so stays inside the translucent-chrome rule.

On a touch screen a long press must not raise the system's callout or context menu on the number: the readout already has `select-none touch-none`; the build adds a suppressed `contextmenu` and `-webkit-touch-callout: none`.

## Claude's calls, to confirm

**Confirmed by Nico 2026-12-28:** all sixteen calls below ("fine with your calls"), and the six questions the plan raised: a BarStock row tap with the column open closes it and does not arm the row; a chart tap with the column open never turns a page or toggles the toolbar; the open sheet covers the foot of the page and the page does not re-fit; the grab bar is decorative; the follower gets the 560 px sheet on a wide landscape screen; the tempo style line is dropped.

Each is isolated in the plan (the task or constant is named) so it can be overruled alone.

1. **A chart tap closes the docked metronome, and that tap does not also toggle the toolbar.** Amends 2026-10-03 for the metronome as 2026-10-17 did for Chart Options. Two prices: with the column open a tap never turns a page or toggles the toolbar (a swipe and the keys still turn pages); and in BarStock a tap on a row closes the column and does not arm that row. Constant `DOCKED_METRONOME_CLOSES_ON_CHART_TAP` in `viewerSplitLogic.ts`; plan task 9.
2. **Play still closes the panel in both viewers.** No code: the two effects that do it today stay (`PDFViewer.tsx` lines 533 to 537, `BarstockViewer.tsx` lines 488 to 492). To overrule, delete those two calls.
3. **Time signature is a menu in the sheet and twelve buttons in the column.** The menu is a native `select`, the pattern the app already uses (`ImportPdfsDialog.tsx`, `PdfDetailsFields.tsx`, `SetlistViewer.tsx`). `timeSignatureControl(layout)` in `metronomePanelLogic.ts`; plan task 7.
4. **Tap is a plain square button**, not the round target with rings, in all three layouts.
5. **"Show more" is remembered on the device**: `localStorage` key `metronome.showMore`, through the `loadSetting` and `saveSetting` helpers that already hold sound, volume, visual and count-in. One value for all three layouts and both viewers. Constant `SHOW_MORE_REMEMBERED` in `metronomePanelLogic.ts`; plan task 5.
6. **Names and pressed state.** −, +, the two volume buttons and the two sliders get accessible names; every option button gets `aria-pressed`. The option pills already use `choiceClasses` today (`Metronome.tsx` lines 416 to 418, 635 to 637, 682 to 684), so only the shape changes. Plan task 4.
7. **The P2 gesture rule** above: 350 ms, the existing 4 px slop, the ruler on hold and on any slide, a hold is never a tap. `READOUT_HOLD_MS` and the functions beside it in `metronomeControlLogic.ts`; plan tasks 10 and 11.
8. **Strings**, listed below. The X keeps the name "Close metronome", not the README's "Close": two unit tests and one e2e spec match it (`Metronome.appearance.test.tsx` line 165, `PDFViewer.splitView.test.tsx` line 167, `e2e/landscape-split-view.spec.ts` line 136), and a bare "Close" would sit beside the viewer's own Close button.
9. **The opaque sheet is a recorded exception** to "chrome over a chart stays translucent" (2026-09-18) and retires the 2026-10-28 ruling that the viewer metronome panel keeps `bg-black/60 backdrop-blur-md`. The argument: it covers the foot of the page, not the page; the chart above stays readable; and 2026-10-28 found a see-through form this dense stacks on the music. Plan task 12 adds the lines to `docs/decisions.md` and one clause to the CLAUDE.md sentence, which lists the exceptions and would otherwise be incomplete.
10. **The grab bar is decorative.** No drag to resize or dismiss, and the 2026-10-31 swipe down that closes the viewer still does nothing under the metronome.
11. **The Groove Sync follower gets the sheet at every size**, a wide landscape screen included, because it has no docked layout today. Its ruler drops below the pill.
12. **The SongForge editor keeps its shell** (scrim, position, paper ground) and takes the column's header and body.
13. **The sheet's tempo number slides** (the mock draws it as a slider) but does not open anything on a tap and raises no ruler. Plan task 8, which can be dropped alone: the number is then plain text.
14. **The tempo style line is dropped from the panel** in all three layouts. Today it is the only thing in the header.
15. **The docked column and the sheet are both named "Metronome panel"** (the column is named "Metronome" today). The toolbar button keeps the exact name "Metronome".
16. **The editor's special inks go.** Today the editor variant recolours the tempo style, Reset, the song default and − and + (`text-accent-ink`, `text-on-accent`) because they sat on raw dark circles. On square bordered buttons on `bg-panel` the plain ink tokens are used in every layout; the contrast test measures them on Paper and Studio and is the judge. If a tier fails AA on Paper's panel the editor keeps `text-accent-ink` for that element.

## Strings

All in `frontend/src/components/metronomeCopy.ts`. New:

1. "Metronome" (the line under the song title; the headline when there is no title)
2. "Metronome panel" (accessible name of the sheet and the column)
3. "Show more" and "Show less"
4. "One BPM slower" and "One BPM faster" (− and +)
5. "Tempo" and "Volume" (the two sliders)
6. "Mute" and "Full volume" (the two volume buttons)
7. "slower" and "faster" (the ends of the ruler, drawn as "‹ slower" and "faster ›")

Kept as written, and moved into the copy file from the component: "Close metronome", "Reset", "BPM", "song default N", "Play", "Stop", "Tap", "Time Signature", "Feel", "Sound", "Visual", "Count-In", "Count-in N bars", "Off — song starts immediately", "N bar(s) before the song starts", "Auto-start with song", "Beats — tap to accent or silence", "Beat N: level — tap to change". The preview block's strings are already there. The pill's strings stay in `METRONOME_CONTROL_COPY`.

Not used: the README's item 3 ("Close"), item 8 (mock B) and item 9 (P3).

## Left to the builder

- Class names beyond those quoted here, and how the body is split into components inside `Metronome.tsx` (or files beside it).
- Whether the time-signature menu's label is a visible caption with a wrapped `select` (the mock) or a caption and an `aria-label`.
- How the ruler's ticks are drawn (the mock uses two repeating gradients; elements are as good).
- Whether the ruler is clipped anywhere (the BarStock phone dock, the follower's header, SongForge) and the fix if it is.
- The exact form of the screenshot spec.
- If `text-ink-muted` or another tier fails AA on Paper's panel (call 16), which element keeps the ember ink.

## By-eye steps for Nico

Each step stands alone. "The pill" is the small metronome control at the bottom right of a chart. Blue Monk opens in the PDF viewer; Sin City is a chord chart and opens in the BarStock viewer (any chord chart will do).

1. On an iPhone in portrait (about 390 x 844), open https://www.musicforge.org, open Blue Monk and tap the Metronome button in the toolbar. Pass: a dark opaque sheet rises from the bottom edge, full width, with a small grab bar; Play, −, the tempo, +, Tap and an X are on its first row; the tempo slider, the volume row and a Time Signature menu with "Show more" are beneath; the chart above it can be read and nothing is dimmed. Fail: a see-through panel, a dimmed chart, or Play not visible without scrolling.
2. Same phone and chart, sheet open: tap the chart above the sheet once. Pass: the sheet closes, the page does not turn and the toolbar does not appear or disappear because of that tap. Fail: the sheet stays, or the page turns.
3. Same phone, on https://www.musicforge.org with Blue Monk open: open the sheet, tap "Show more". Pass: Feel, Sound, Visual, Count-In, Beats, Auto-start with song and Preview on chart open appear in that order, the sheet grows to no more than about five sixths of the screen and scrolls inside, and the button reads "Show less". Close the sheet and open it again. Pass: it opens with the advanced settings still showing. Fail: it opens folded, or the sheet runs off the top of the screen.
4. Same phone and chart, sheet open: tap Play. Pass: the click starts, the sheet closes, and the pill shows at the bottom right with its beat dots. Fail: the sheet stays open over the chart.
5. Same phone and chart, metronome paused, pill showing: tap the tempo number on the pill once, quickly. Pass: the sheet opens. Then close it, press the number and keep the finger still for half a second. Pass: a ruler rises above the pill with the tempo large, tick marks, "slower" on the left and "faster" on the right; sliding right raises the tempo and the marks move with the finger; lifting the finger removes the ruler and the sheet does not open. Fail: no ruler, the sheet opens after a hold, or the phone's copy or share menu appears.
6. Same phone and chart, pill showing: slide the tempo number left without waiting. Pass: the tempo falls at once and the ruler shows while the finger moves. Fail: the tempo does not change until after a pause.
7. On an iPad in portrait (about 820 x 1180), open https://www.musicforge.org, open Blue Monk and open the metronome. Pass: the sheet is about two thirds of the screen wide, centred at the bottom edge, three rows tall, with the volume, the Time Signature menu and "Show more" on one row. Fail: it spans the full width or sits at the right edge.
8. Same iPad in portrait, open Sin City (the BarStock viewer) and repeat steps 1, 2 and 4 there. Pass: the same sheet, the same close on a chart tap with no row armed by that tap, the same close on Play. Fail: any difference from Blue Monk.
9. On an iPad in landscape or a Mac window at least 1000 px wide (for example 1366 x 1024), open https://www.musicforge.org, open Blue Monk and open the metronome. Pass: an opaque column 420 px wide docks on the right with "Blue Monk" as its headline, "Metronome" beneath, and an X; the tempo is large with − and +; Play is a wide green button with Tap beside it; the time signature is twelve buttons in two rows; the chart is beside the column, not under it. Change the tempo. Pass: "Reset" appears in the header and "song default" under the number. Fail: a sheet at this size, or no song title.
10. Same wide screen and chart, column open: tap the chart once. Pass: the column closes, the chart returns to full width, and the toolbar is as it was before the tap. Fail: the column stays open, or the toolbar toggles.
11. Same wide screen, open Sin City, open the metronome and tap a line of the chart. Pass: the column closes and no start dot is armed on that line. Then with the column open press ArrowRight. Pass: the page turns and the column stays.
12. Same wide screen, Blue Monk, metronome paused and the column closed: press and hold the tempo number on the large pill with the mouse. Pass: the ruler rises above the pill and is not cut off by the screen edge; dragging changes the tempo; releasing removes it.
13. On a phone held in landscape (about 844 x 390), open https://www.musicforge.org, open Blue Monk and open the metronome. Pass: the sheet is centred, three rows tall, clear of the notch and the home bar, and at least the top of the page can be read above it. Tap "Show more". Pass: it scrolls inside and the X can be reached by scrolling up. Fail: controls under the notch, or no way to reach the X or close by tapping the chart.
14. With two accounts in one band, lead Blue Monk from one device and follow on a phone. On the follower open the metronome. Pass: the sheet, with no Preview on chart open block. Start it, close the sheet, hold the tempo number in the follower's header. Pass: the ruler drops below the pill and is fully on screen. Change the tempo on the leader. Pass: the follower's tempo follows, as before.
15. On a Mac, open https://www.musicforge.org, open SongForge, open a draft, start the metronome and open its options. Pass: a centred or right-aligned panel on the page's own ground (light in Paper) with the song title, the same everyday controls, twelve time-signature buttons and "Show more"; every label can be read. Fail: pale text on a pale panel.
