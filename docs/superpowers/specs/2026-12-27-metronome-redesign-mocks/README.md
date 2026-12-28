# Metronome redesign: mocks

2026-12-27. Mocks only: no production component, logic file or test is changed.

**Decided 2026-12-27 (Nico): mock C, the bottom sheet, and P2 for the pill (press and hold raises a scrub ruler).** Mocks A and B and pills P1 and P3 are kept as the record of what was not chosen. Not built yet. Open questions 2 and 4 to 8 in section 5 are not answered: their recommendations are Claude's, to confirm.

The design is `docs/superpowers/specs/2026-12-27-metronome-redesign-design.md` and the plan is `docs/superpowers/plans/2026-12-27-metronome-redesign.md`.

The metronome is two pieces in `frontend/src/components/Metronome.tsx`: the panel (`MetronomeOverlay`) and the pill that stays on the chart while the panel is closed (`MetronomeFloatingControl`). The mocks answer four asks: a tap away from the open panel returns to the pill at every size; the slide on the pill's tempo number should be discoverable; advanced settings fold behind "Show more"; opening and closing behave like Chart Options, with a cleaner look.

Files here:

- `index.html`: links to every mock and state. Start there.
- `today.html`: a copy of today's panel and pill, as the baseline.
- `mock-a-chart-options-twin.html`, `mock-b-card-from-pill.html`, `mock-c-bottom-sheet.html`: one self-contained file per panel mock. The state comes from the URL hash (`#closed`, `#open`, `#more`, `#playing`) and the controls work: the caret or a tap on the number opens the panel, the X or a tap on the chart closes it, "Show more" folds and unfolds, − and + and a slide on the number change the tempo. Nothing makes sound.
- `pill.html`: three ways to show that the number slides.
- `screenshots/`: every state of today and of mocks A to C at 390 x 844, 820 x 1180 and 1366 x 1024, and `pill.html` at 820 wide, taken headless on Edge at 2x.
- `build.mjs` writes the HTML from the app's own `tailwind.config.js` and `src/index.css` (so the tokens, focus ring, type and font are the app's). `shots.cjs` takes the screenshots, and warns on sideways overflow, on a control with no accessible name, and on a tap target under 44 px at the two small sizes (40 px where a control copies today's pill). Its last run printed no warnings. Both need `npm ci` in `frontend/` first.

Every mock shows 120 BPM in 4/4 on a chart whose own tempo is 112, so the "song default 112" line and Reset show. The chart is a drawing, not notation.

## 1. What is hard today

Found by reading the code. Line numbers are in `frontend/src/components/Metronome.tsx` unless another file is named.

1. **A docked panel does not close on a chart tap.** The dismissal listener returns early when `docked` is set (line 463), so on a landscape viewport at least 1000 px wide (`splitViewportFits`, `viewerSplitLogic.ts` line 22) only the X and Escape close it. This is as ruled 2026-10-03; the 2026-10-17 amendment made a chart tap close the docked Chart Options panel and left the metronome alone (`chartTapAction`, `viewerSplitLogic.ts` lines 70 to 77).
2. **Nothing on the pill shows that the number slides.** The readout's only cue is `cursor-ew-resize` (lines 816 and 817), which a touch screen never shows. The words "drag or use arrow keys to change" exist only in its accessible name (`metronomeControlLogic.ts` line 23). A slide is 1 BPM per 4 px (`metronomeControlLogic.ts` line 28).
3. **The panel is one unfolded list** (lines 566 to 771), in this order: tempo, tempo slider, volume, Time Signature, Feel, Sound, Visual, Count-In, Auto-start, Preview on chart open, then Play and Tap, then the Beats row. Play and Tap come after every setting. In the copy here the floating panel is 684 px of an 844 px phone and 1020 px of an 1180 px tablet, and on the phone Play is reached only by scrolling.
4. **It does not look or behave like Chart Options.** Chart Options is a square `bg-panel` box with a 2 px border over a `bg-black/80` scrim, headed by the song title (`chartOptions/ChartOptionsFrame.tsx` lines 63, 75, 87 and 88). The metronome panel on a small viewport is a translucent rounded box with no scrim and no title; its header shows the tempo style and never the song (lines 520, 523, 541 to 546). On a phone it is full width against the bottom edge; the right-aligned rounded form starts at 640 px wide.
5. **Small targets.** − and + are 36 px (lines 571 and 585), the option pills are `text-xs` with `py-1.5` (line 416), the X is an 18 px icon with 6 px of padding (line 559), the Beats buttons are 32 px (line 764).
6. **Controls with no accessible name.** −, + and the two volume icon buttons have none (lines 569 to 588, 605 to 624). The option pills do not say which one is selected: no `aria-pressed` (lines 413 to 421 and 632 to 640). `today.html` adds names to the four buttons so the copy passes the check; it is otherwise as today.
7. **The panel closes when playback starts.** Both viewers close it on the rising edge of playing (`PDFViewer.tsx` lines 530 to 537), so Play in the panel already returns to the pill. Every mock keeps this.

Today, open, at the three sizes:

<img src="screenshots/today-open-390.png" width="170" alt="Today's panel, 390 px wide"> <img src="screenshots/today-open-820.png" width="260" alt="Today's panel, 820 px wide"> <img src="screenshots/today-open-1366.png" width="400" alt="Today's panel docked, 1366 px wide">

Today's other states (`today-more-*` is the panel scrolled to its end, since today has no "Show more"):

<img src="screenshots/today-closed-390.png" width="170" alt="Today's pill, stopped, 390 px wide"> <img src="screenshots/today-more-390.png" width="170" alt="Today's panel scrolled to its end, 390 px wide"> <img src="screenshots/today-playing-390.png" width="170" alt="Today's pill, playing, 390 px wide"> <img src="screenshots/today-closed-1366.png" width="400" alt="Today's pill, stopped, 1366 px wide">

## 2. The mocks

In all three the everyday controls are the tempo number with − and +, the tempo slider, Tap, Play or Stop, volume and time signature. Behind "Show more" are Feel, Sound, Visual, Count-In, Beats, Auto-start with song and Preview on chart open, in that order. The button reads "Show more" closed and "Show less" open. A tap on the chart closes the panel at every size. Play closes it, as today. Every control is a real button or input with an accessible name, and selected options use `choiceClasses`.

### Mock A: the Chart Options twin

File: `mock-a-chart-options-twin.html`

The panel takes the Chart Options shell. On a phone or a portrait tablet it is the centred square `bg-panel` box with the 2 px `border-line-strong` border over the `bg-black/80` scrim; a tap on the scrim or the X closes it. On a landscape viewport at least 1000 px wide it is the opaque 420 px column docked on the right, and a tap on the chart closes it. Both have the sticky header: "Blue Monk" as the headline, "Metronome" beneath, Reset (only when the tempo differs from the song's) and the X. "Show more" lengthens the box, which scrolls inside when it reaches the viewport's height.

**Closed**

<img src="screenshots/mock-a-closed-390.png" width="170" alt="Mock A, closed, 390 px wide"> <img src="screenshots/mock-a-closed-820.png" width="260" alt="Mock A, closed, 820 px wide"> <img src="screenshots/mock-a-closed-1366.png" width="400" alt="Mock A, closed, 1366 px wide">

**Open**

<img src="screenshots/mock-a-open-390.png" width="170" alt="Mock A, open, 390 px wide"> <img src="screenshots/mock-a-open-820.png" width="260" alt="Mock A, open, 820 px wide"> <img src="screenshots/mock-a-open-1366.png" width="400" alt="Mock A, open, 1366 px wide">

**Show more open**

<img src="screenshots/mock-a-more-390.png" width="170" alt="Mock A, show more open, 390 px wide"> <img src="screenshots/mock-a-more-820.png" width="260" alt="Mock A, show more open, 820 px wide"> <img src="screenshots/mock-a-more-1366.png" width="400" alt="Mock A, show more open, 1366 px wide">

**Playing**

<img src="screenshots/mock-a-playing-390.png" width="170" alt="Mock A, playing, 390 px wide"> <img src="screenshots/mock-a-playing-820.png" width="260" alt="Mock A, playing, 820 px wide"> <img src="screenshots/mock-a-playing-1366.png" width="400" alt="Mock A, playing, 1366 px wide">

### Mock B: a card that grows from the pill

File: `mock-b-card-from-pill.html`

A card 340 px wide grows upward from the pill. Its bottom row is the pill itself, in the same place, with Tap added on its left and the caret turned down to close; nothing moves when it opens. It keeps today's `bg-black/60 backdrop-blur-md` and light ink. There is no scrim and it never docks, so the chart keeps its full width at every size (two pages at 1366 x 1024). On the big landscape viewport the card is 442 px wide with type and targets 1.3 times larger. "Show more" lengthens the card upward; when it would pass the top it scrolls inside, with "Show less" brought to the top of the scroll. The tempo number lives only in the bottom row, at the pill's size.

**Closed**

<img src="screenshots/mock-b-closed-390.png" width="170" alt="Mock B, closed, 390 px wide"> <img src="screenshots/mock-b-closed-820.png" width="260" alt="Mock B, closed, 820 px wide"> <img src="screenshots/mock-b-closed-1366.png" width="400" alt="Mock B, closed, 1366 px wide">

**Open**

<img src="screenshots/mock-b-open-390.png" width="170" alt="Mock B, open, 390 px wide"> <img src="screenshots/mock-b-open-820.png" width="260" alt="Mock B, open, 820 px wide"> <img src="screenshots/mock-b-open-1366.png" width="400" alt="Mock B, open, 1366 px wide">

**Show more open**

<img src="screenshots/mock-b-more-390.png" width="170" alt="Mock B, show more open, 390 px wide"> <img src="screenshots/mock-b-more-820.png" width="260" alt="Mock B, show more open, 820 px wide"> <img src="screenshots/mock-b-more-1366.png" width="400" alt="Mock B, show more open, 1366 px wide">

**Playing**

<img src="screenshots/mock-b-playing-390.png" width="170" alt="Mock B, playing, 390 px wide"> <img src="screenshots/mock-b-playing-820.png" width="260" alt="Mock B, playing, 820 px wide"> <img src="screenshots/mock-b-playing-1366.png" width="400" alt="Mock B, playing, 1366 px wide">

### Mock C: a bottom sheet

File: `mock-c-bottom-sheet.html`

On a phone or a portrait tablet an opaque `bg-panel` sheet rises from the bottom edge, full width on a phone and 560 px wide and centred on a tablet, with a grab bar and no scrim. The chart stays visible and readable above it. Closed it is 238 px tall on the phone (four rows) and 186 px on the tablet (three rows). "Show more" raises it to at most 85% of the height and it scrolls inside. To hold that height the time signature is a menu, not twelve buttons. On the big landscape viewport it is the docked column of mock A.

**Closed**

<img src="screenshots/mock-c-closed-390.png" width="170" alt="Mock C, closed, 390 px wide"> <img src="screenshots/mock-c-closed-820.png" width="260" alt="Mock C, closed, 820 px wide"> <img src="screenshots/mock-c-closed-1366.png" width="400" alt="Mock C, closed, 1366 px wide">

**Open**

<img src="screenshots/mock-c-open-390.png" width="170" alt="Mock C, open, 390 px wide"> <img src="screenshots/mock-c-open-820.png" width="260" alt="Mock C, open, 820 px wide"> <img src="screenshots/mock-c-open-1366.png" width="400" alt="Mock C, open, 1366 px wide">

**Show more open**

<img src="screenshots/mock-c-more-390.png" width="170" alt="Mock C, show more open, 390 px wide"> <img src="screenshots/mock-c-more-820.png" width="260" alt="Mock C, show more open, 820 px wide"> <img src="screenshots/mock-c-more-1366.png" width="400" alt="Mock C, show more open, 1366 px wide">

**Playing**

<img src="screenshots/mock-c-playing-390.png" width="170" alt="Mock C, playing, 390 px wide"> <img src="screenshots/mock-c-playing-820.png" width="260" alt="Mock C, playing, 820 px wide"> <img src="screenshots/mock-c-playing-1366.png" width="400" alt="Mock C, playing, 1366 px wide">

### The pill: three ways to show that the number slides

File: `pill.html`

- **P1.** Faint chevrons either side of the number. Always shown; each is also a button for one BPM slower or faster, 44 px wide. The number still slides and a tap on it still opens the panel.
- **P2.** The pill at rest is today's. Press and hold on the number raises a scrub ruler above the pill: the number enlarged, tick marks, "slower" and "faster" at the ends. The mock shows the held state only; holding is not wired.
- **P3.** The pill is today's. One line above it, "Slide the number to change tempo", the first three times a session starts.

<img src="screenshots/pill-820.png" width="560" alt="The three pill variants on the regular and large pill, stopped and playing">

## 3. What each costs or reverses

**The tap away on a big screen (all three).** In A and C the docked panel closes on a chart tap. That reverses, for the metronome, the 2026-10-03 ruling that in split mode a tap on the chart does not dismiss the panel; the 2026-10-17 amendment reversed it for Chart Options only and says "the metronome panel is unchanged". The cost is one behaviour: with the docked metronome open, a chart tap no longer toggles the toolbar, it closes the panel (one action per tap, also 2026-10-03). B avoids the question by never docking.

**Mock A.** On a phone and a portrait tablet the scrim hides the chart while the panel is open: the tempo cannot be set while reading the bar it is for, and the beat flash on the chart is not seen. It retires the 2026-10-28 ruling that the floating panel keeps `bg-black/60 backdrop-blur-md`, because the panel no longer floats translucent. An opaque modal over a chart is an exception to the standing rule that chrome over a chart stays translucent (2026-09-18); the argument for it is that Chart Options is already that exception and this is the same shell, and that 2026-10-28 found a see-through form stacks on the music. The 2026-12-23 ruling (two pages beside a docked panel when there is room) applies unchanged. Build cost is the lowest: the frame exists, and the fold is one piece of state.

**Mock B.** Reverses nothing on translucency: it keeps the 2026-10-28 surface, and the folded card is about half the area of today's panel on a phone. It removes the dock for the metronome, so the 2026-12-23 two-page ruling stops applying to it (the chart never narrows) and the 2026-10-03 question does not arise. Costs: no large tempo number anywhere; Tap is a flat text button, not the big round target; with "Show more" open at 1366 x 1024 the card covers about two thirds of the right page; the 1.3 times size is done here with CSS `zoom`, which a build would replace with sized classes. It is the most new layout code, and the viewers would need to stop treating the metronome as a dockable surface.

**Mock C.** An opaque sheet over a chart is an exception to the translucent-chrome rule to argue for. The argument: it covers the bottom 238 px of a phone (28%) and 186 px of a portrait tablet (16%), not the page; the chart above stays fully readable and usable; and 2026-10-28 found that a translucent form this dense does not read. It retires the 2026-10-28 surface. It covers the last system and the page's footer while open. The time signature as a menu is the one option that does not use the `choiceClasses` look; twelve 44 px buttons in two rows would add about 52 px. Docked behaviour and its costs are mock A's.

**P1.** The pill grows by about 80 px, from about 180 to about 260 on the regular size. The control's band and placement were sized for today's width on 2026-12-23, and a wider pill covers more of the last staff where a page reaches the foot. The chevrons are 44 px wide on a 40 px pill, so their hit area is 2 px taller than the pill on each side.

**P2.** Nothing shows before the first touch, so it helps only a person who already presses the number. A hold has to be told from a tap (which opens the panel) and from a slide; that is a timing rule the readout does not have today (`isReadoutTap`).

**P3.** Needs a stored count and a rule for where it lives (the device or the profile). A line that appears by itself over an open chart sits close to the ruling that nothing opens by itself over an open chart; it is one short line and not a panel, but it is the owner's call.

## 4. New reader-facing strings

Existing copy is kept as written wherever it is used. New:

1. "Metronome" (the line under the song title in the header, mocks A and C docked)
2. "Metronome panel" (accessible name of the docked column, after "Chart Options panel")
3. "Close" (the X in the header and on the sheet; today's X is named "Close metronome")
4. "Show more" and "Show less"
5. "One BPM slower" and "One BPM faster" (names of − and +, and of P1's chevrons)
6. "Tempo" and "Volume" (names of the two sliders)
7. "Mute" and "Full volume" (names of the two volume icon buttons)
8. "Close metronome options" (the down caret in mock B's bottom row)
9. "Slide the number to change tempo" (P3)
10. "slower" and "faster" (the ends of P2's ruler)

"song default 112" is today's line; A shows it after "BPM", B after the tempo style, C beside the slider.

## 5. Open questions

1. **Which panel on a phone and a portrait tablet?** Recommendation: C. The metronome is set while looking at the chart, and C is the only one that is both opaque enough to read and leaves the chart in view. A is the literal answer to "behave like Chart Options" and the cheapest to build, at the price of hiding the chart. B is the least intrusive and keeps the 2026-10-28 surface, but gives up the large number and the dock.
2. **Does a chart tap close the docked metronome?** Recommendation: yes, amending 2026-10-03 the way 2026-10-17 did for Chart Options, so the two docked panels behave the same.
3. **Which pill?** Recommendation: P1. It is the only one visible before any touch, and it adds a one-BPM step that the pill lacks. If the extra width is not wanted, P3 is the cheapest; P2 alone does not answer the ask.
4. **Does Play in the panel still close it?** Recommendation: keep it, as today in both viewers.
5. **Time signature in the sheet: a menu, or twelve buttons?** Recommendation: the menu on a phone, where it keeps the sheet at 238 px; twelve buttons in the docked column, as drawn.
6. **Is Tap everyday?** The brief says yes and the mocks follow. In B and C it is a plain button; if the large round target matters for tapping a tempo in, it needs its own row.
7. **Where does the fold's state live?** Recommendation: remembered on the device, so a person who uses Count-In every time opens to it; not drawn.
8. **The − and + buttons, the volume buttons and the option pills need names and a pressed state whichever mock is chosen** (problem 6). Recommendation: do it with the build, or before it.
