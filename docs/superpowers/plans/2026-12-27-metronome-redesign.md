# The metronome panel is a bottom sheet or a docked column, and holding the pill's tempo raises a scrub ruler

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a phone and a portrait tablet the metronome panel is an opaque bottom sheet with the everyday controls first and the rest behind "Show more". On a landscape screen at least 1000 px wide it is the docked column with the song's title. A tap on the chart closes it at every size. Press and hold on the pill's tempo number raises a scrub ruler.

**Spec:** `docs/superpowers/specs/2026-12-27-metronome-redesign-design.md`. Read it first, with the mocks' `docs/superpowers/specs/2026-12-27-metronome-redesign-mocks/build.mjs` (`mockCPage`, `dockedPanel`, `panelHeader`, `panelBody`, `advancedPanel`, `ruler`, and the class constants `BTN`, `ICON_BTN`, `PANEL_CHOICE`, `PANEL_LABEL`, `PANEL_RANGE`) and the screenshots `screenshots/mock-c-*.png` and `screenshots/pill-820.png`. Where this plan and the mock's markup differ, this plan wins; where this plan is silent, copy the mock.

**Architecture:** Two components in `frontend/src/components/Metronome.tsx`: `MetronomeOverlay` (the panel) and `MetronomeFloatingControl` (the pill). Four hosts mount them: `PDFViewer.tsx`, `BarstockViewer.tsx`, `GrooveSyncFollower.tsx`, `SongwriterView.tsx`. The panel gets three layouts chosen by a pure function from its existing props (`sheet`, `column`, `modal`), one shared body, and a fold. Dismissal on a small viewport is today's pointer-down rule and is not touched; the docked column gains the click rule Chart Options has (`chartTapAction` in `viewerSplitLogic.ts`). The pill gains a hold timer and a ruler; its rest state is not touched.

**Tech stack:** TypeScript, React, Tailwind, Vitest, Playwright.

`<wt>` below is `/Users/nico/src/musicforge/.claude/worktrees/metronome-redesign`. Branch `web/metronome-redesign`.

## Global constraints

- Work only in `<wt>`. No `cd` in Bash: absolute paths, `git -C <wt>`, `npm --prefix <wt>/frontend`. One literal command per Bash call, no shell variables or loops.
- Run `npm --prefix <wt>/frontend ci` once before the first test run (a symlinked `node_modules` breaks e2e).
- Test first in every task: write the named tests, see each fail for the stated reason, then implement.
- Pure logic goes in `metronomePanelLogic.ts` (new), `metronomeControlLogic.ts`, `viewerSplitLogic.ts`; the components only wire it.
- Reader-facing text goes in `metronomeCopy.ts`. No string literal a person reads or a screen reader speaks is added to a component.
- These stay exactly as they are: `data-metronome-overlay`, `data-metronome-panel`, `data-docked="true"`, `data-metronome-floating-control`, `data-testid="metronome-floating-control-anchor"`, the `z-[90]` layer, the portal to `floatingSurfaceHost(document)`, the accessible names "Metronome options", "End metronome", "Play", "Pause", "Close metronome", "Reset", "Count-in N bars", `data-testid="count-in-bars-N"` and the readout's "Tempo N BPM, drag or use arrow keys to change".
- No change to `metronomeReducer.ts`, `metronomeEngine.ts`, `MetronomeState`, Groove Sync, or any host's open and close state.
- No new raw colour classes. The existing raw greens, grey and ember (Play, Stop, sliders, beat dots, the auto-start switch) may be kept as written.
- Every control on the sheet and in the column is at least 44 px (`h-11`, `min-h-11`, `w-11`).
- Never a headed browser, never port 5173, and every browser launch has `--mute-audio` (the Playwright config already sets `channel: 'msedge'` and the flag). E2E runs use port 5186: `env PLAYWRIGHT_PORT=5186 npm --prefix <wt>/frontend run test:e2e -- <spec>`.
- Gates before each commit: the task's test files (`npm --prefix <wt>/frontend test -- <file>`), the whole suite (`npm --prefix <wt>/frontend test`), `npm --prefix <wt>/frontend run lint`, `npm --prefix <wt>/frontend run build` (it runs `tsc -b`). Known failure on a laptop, not yours: `src/hooks/useIncludeStamp.import.test.tsx`.
- Commit message: one plain sentence saying what a person now sees, no prefix, ending with these two lines exactly:

```
Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01Qbg5FvKpbpDt2hKgdA7Bpg
```

## Review focus

- The pill at rest is byte-for-byte today's: `MetronomeFloatingControl.test.tsx`'s existing tests pass unedited.
- A tap on the chart with the sheet open still does one thing only (close), and with the column open does one thing only (close): no toolbar toggle, no page turn, no row armed.
- The hold timer is cleared on pointer-up, pointer-cancel and unmount; a second finger does not start a second timer; a hold never opens the panel.
- No accessible name is duplicated on screen in any state (the sheet's Play and number exist only while the pill is not drawn).
- The follower and SongForge still open and close their metronome, and the follower shows no Preview on chart open block.
- The fold's stored value is read once on mount and written on change; a failed `localStorage` does not throw.
- Text on `bg-panel` clears AA on both grounds (the contrast test measures it).

## The owner's unconfirmed calls and where each lives

So one can be overruled without unpicking the rest (numbers are the spec's):

- Call 1, a chart tap closes the docked metronome: task 9, constant `DOCKED_METRONOME_CLOSES_ON_CHART_TAP`.
- Call 2, Play closes the panel: no task; the two existing effects stay.
- Call 3, time signature as a menu in the sheet: task 7, `timeSignatureControl`.
- Call 4, Tap as a plain button: tasks 6 and 7.
- Call 5, Show more remembered: task 5, constant `SHOW_MORE_REMEMBERED`.
- Call 6, names and pressed state: task 4.
- Call 7, the hold rule: tasks 10 and 11, constant `READOUT_HOLD_MS`.
- Call 8, strings: task 2.
- Call 9, the exception recorded: task 12.
- Call 13, the sheet's number slides: task 8, droppable.

---

### Task 1: Tests find the panel by its attribute, not by its "BPM" caption

The sheet has no "BPM" caption, and nine places find the panel with `getByText('BPM')`. Change them first, against today's code, so later tasks do not break them. Tests only.

**Files:**
- Modify: `frontend/src/components/Metronome.appearance.test.tsx` (lines 97 and 175)
- Modify: `frontend/src/components/PDFViewer.metronomeOverlay.test.tsx` (lines 195 to 243)
- Modify: `frontend/src/components/PDFViewer.download.test.tsx` (line 796)
- Modify: `frontend/src/components/BarstockViewer.autoHide.test.tsx` (lines 343, 350, 369, 433, 436, 442)

- [ ] **Step 1:** In each, replace `screen.getByText('BPM').closest('.fixed')` and `screen.queryByText('BPM')` with `document.querySelector('[data-metronome-overlay]')` (present or null, as the assertion needs). Change nothing else.
- [ ] **Step 2:** Run the four files; all pass against today's component.
- [ ] **Step 3:** Gates, then commit: "The metronome's tests find its panel by the panel's own marker."

### Task 2: Every panel string is in the copy file

**Files:**
- Modify: `frontend/src/components/metronomeCopy.ts`
- Create: `frontend/src/components/metronomeCopy.test.ts`
- Modify: `frontend/src/components/Metronome.tsx` (the panel's literals, lines 541 to 771)

- [ ] **Step 1: failing tests** in `metronomeCopy.test.ts`, describe `METRONOME_PANEL_COPY`:
  - `'keeps today's words as written'`: `close` is "Close metronome", `reset` "Reset", `bpm` "BPM", `play` "Play", `stop` "Stop", `tap` "Tap", `timeSignature` "Time Signature", `feel` "Feel", `sound` "Sound", `visual` "Visual", `countIn` "Count-In", `autoStart` "Auto-start with song", `beats` "Beats — tap to accent or silence", `countInOff` "Off — song starts immediately".
  - `'the functions read as today'`: `songDefault(112)` is "song default 112"; `countInBarsName(1)` is "Count-in 1 bars"; `countInLine(1)` is "1 bar before the song starts" and `countInLine(2)` is "2 bars before the song starts"; `beatName(1, 'mute')` is "Beat 1: silent — tap to change" and `beatName(2, 'accent')` is "Beat 2: accent — tap to change".
  - `'the new words'`: `subtitle` "Metronome", `panelName` "Metronome panel", `showMore` "Show more", `showLess` "Show less", `slower` "One BPM slower", `faster` "One BPM faster", `tempoSlider` "Tempo", `volumeSlider` "Volume", `mute` "Mute", `fullVolume` "Full volume", `rulerSlower` "slower", `rulerFaster` "faster".
- [ ] **Step 2:** Add `METRONOME_PANEL_COPY` to `metronomeCopy.ts`. Replace the panel's literals in `Metronome.tsx` with it. The rendered text does not change in this task; the new words are not used yet.
- [ ] **Step 3:** Run `metronomeCopy.test.ts`, `Metronome.appearance.test.tsx`, `Metronome.previewSettings.test.tsx`.
- [ ] **Step 4:** Gates, then commit: "The metronome panel's words are kept in its copy file."

### Task 3: The layout rules, as pure functions

**Files:**
- Create: `frontend/src/components/metronomePanelLogic.ts`
- Create: `frontend/src/components/metronomePanelLogic.test.ts`

Nothing uses these yet.

- [ ] **Step 1: failing tests.**
  - `metronomePanelLayout`: `'the editor is a modal whether or not docked is passed'` (`{ variant: 'editor', docked: false }` and `true` give `'modal'`); `'a chart viewer's docked panel is the column'` (`{ variant: 'chart', docked: true }` gives `'column'`); `'every other chart panel is the sheet'` (`{ variant: 'chart', docked: false }` gives `'sheet'`).
  - `timeSignatureControl`: `'a menu in the sheet, buttons in the column and the modal'`.
  - `PANEL_SECTIONS`: `'everyday controls, in order'` (`EVERYDAY_SECTIONS` equals `['tempo', 'tempoSlider', 'transport', 'volume', 'timeSignature']`); `'advanced settings, in order'` (`ADVANCED_SECTIONS` equals `['feel', 'sound', 'visual', 'countIn', 'beats', 'autoStart', 'previewOnOpen']`).
  - `initialShowMore`: `'closed when nothing is stored'` (`undefined` gives false); `'open when true is stored'`; `'closed for any stored value that is not true'` (`'yes'`, `1`, `null`); `'always closed when SHOW_MORE_REMEMBERED is off'` (the function takes the flag as a second argument defaulting to the constant, so the test passes `false`).
  - Constants: `SHOW_MORE_SETTING` is `'showMore'`; `SHEET_MAX_WIDTH_PX` is 560; `SHEET_MAX_HEIGHT` is `'85dvh'`.
- [ ] **Step 2:** Implement. Export `type MetronomePanelLayout = 'sheet' | 'column' | 'modal'` and `SHOW_MORE_REMEMBERED = true` with a comment that it is the owner's unconfirmed call 5.
- [ ] **Step 3:** Run the new test file. Gates, then commit: "The metronome panel's layout rules are written down as tested functions."

### Task 4: Every panel control has a name, and every option says whether it is pressed

On today's panel, before it is reshaped.

**Files:**
- Modify: `frontend/src/components/Metronome.tsx` (`PillRow`, the panel's buttons and inputs)
- Create: `frontend/src/components/Metronome.panel.test.tsx` (scaffold as `Metronome.appearance.test.tsx`: jsdom, the `UserProfileContext` mock, an `Overlay` using the real `useMetronome`; clear `localStorage` after each)

- [ ] **Step 1: failing tests**, describe `MetronomeOverlay names and pressed state`:
  - `'− and + are named and step the tempo by one'`: `getByRole('button', { name: 'One BPM slower' })` and `'One BPM faster'` exist; clicking each moves the shown tempo from 120 to 119 and back.
  - `'the two sliders are named'`: `getByRole('slider', { name: 'Tempo' })` and `{ name: 'Volume' }`.
  - `'the volume buttons are named'`: `'Mute'` and `'Full volume'`; clicking Mute sets the Volume slider's value to 0.
  - `'each option reports aria-pressed and one per group is pressed'`: for Feel, Sound, Visual, Count-In and Time Signature, exactly one button in the group has `aria-pressed="true"`; after clicking "Cowbell" it is the pressed one and "Wood Block" reads `false`.
  - `'every button in the panel has an accessible name'`: no `button` inside `[data-metronome-panel]` has an empty name (`aria-label` or text).
- [ ] **Step 2:** Add the `aria-label`s from `METRONOME_PANEL_COPY`, `aria-pressed` on every option button (`PillRow`, time signature, count-in), and `type="button"` on every panel button.
- [ ] **Step 3:** Run `Metronome.panel.test.tsx` and `Metronome.appearance.test.tsx`. Gates, then commit: "The metronome panel's buttons and sliders have names, and its options say which one is chosen."

### Task 5: Everyday controls first, the rest behind "Show more"

Still on today's surface. The order and the fold change; the look does not.

**Files:**
- Modify: `frontend/src/components/Metronome.tsx`
- Modify: `frontend/src/components/Metronome.panel.test.tsx`
- Modify (existing tests that reach an advanced setting): `Metronome.appearance.test.tsx`, `Metronome.previewSettings.test.tsx`, `PDFViewer.metronomeOverlay.test.tsx`, `BarstockViewer.paged.test.tsx`

- [ ] **Step 1: failing tests** in `Metronome.panel.test.tsx`, describe `MetronomeOverlay fold`:
  - `'opens folded: the everyday controls show and the advanced ones do not'`: the tempo, the Tempo slider, Play, Tap, the Volume slider and Time Signature are present; "Feel", "Sound", "Count-In", "Auto-start with song" and the Beats row are not in the document.
  - `'everyday controls come in the ruled order'`: by `compareDocumentPosition`, One BPM slower precedes the Tempo slider, which precedes Play, which precedes the Volume slider, which precedes the Time Signature control, which precedes Show more.
  - `'Show more opens the advanced settings in the ruled order and reads Show less'`: after a click the button's text is "Show less" and `aria-expanded` is `true`; Feel, Sound, Visual, Count-In, Beats, Auto-start with song appear in that document order; with `previewSettings` the Preview on chart open heading follows Auto-start.
  - `'Show more names the block it opens'`: the button's `aria-controls` is the id of the element that holds the advanced settings.
  - `'the choice is remembered on the device'`: after a click `localStorage.getItem('metronome.showMore')` is `'true'`; a fresh render opens unfolded; clicking Show less stores `'false'`.
  - `'a stored value that is not true opens folded'`: with `'"yes"'` stored the panel opens folded.
- [ ] **Step 2:** Reorder the body to `EVERYDAY_SECTIONS` then the Show more button then `ADVANCED_SECTIONS`. Play and Tap move up to the transport position; the Beats row moves into the advanced block before Auto-start. The fold's state starts from `initialShowMore(loadSetting(SHOW_MORE_SETTING, undefined))` and is written with `saveSetting`.
- [ ] **Step 3: update the existing tests that now need the fold open.** Each sets `localStorage.setItem('metronome.showMore', 'true')` before rendering (or clicks Show more), and nothing else in it changes:
  - `Metronome.appearance.test.tsx`: `'outlines selected choices across every pill group'` and `'uses appearance-aware ink for captions and unselected choices on its panel'`.
  - `Metronome.previewSettings.test.tsx`: `'shows under the Auto-Start toggle when the viewer asks for it (PDF and BarStock viewers)'`.
  - `PDFViewer.metronomeOverlay.test.tsx`: `'the metronome panel carries the Preview on chart open block (the viewer passes previewSettings)'`.
  - `BarstockViewer.paged.test.tsx`: `'the metronome panel carries the Preview on chart open block (the viewer passes previewSettings)'` (line 647).
- [ ] **Step 4:** Run those five files and `Metronome.panel.test.tsx`. Gates, then commit: "The metronome panel shows tempo, Tap, Play, volume and time signature first, and the other settings open with Show more."

### Task 6: The docked column: the song's title, square 44 px controls, twelve time-signature buttons

Also the SongForge modal, which takes the same header and body inside its own shell.

**Files:**
- Modify: `frontend/src/components/Metronome.tsx`
- Modify: `frontend/src/components/MetronomePreviewSettings.tsx` (square 44 px options, the rule above the block, the two switches side by side; `advancedPanel` in the mock)
- Modify: `frontend/src/components/Metronome.panel.test.tsx`
- Modify: `frontend/src/components/Metronome.appearance.test.tsx`
- Modify: `frontend/src/components/MetronomePreviewSettings.test.tsx`
- Modify: `frontend/src/components/metronomeControlContrast.test.ts`

- [ ] **Step 1: failing tests** in `Metronome.panel.test.tsx`, describe `MetronomeOverlay column` (render with `docked` and `songTitle="Blue Monk"`):
  - `'is a complementary region named Metronome panel'`: `getByRole('complementary', { name: 'Metronome panel' })` is the `[data-metronome-overlay]` element and carries `data-docked="true"`.
  - `'its header names the song, then Metronome, and stays at the top'`: a heading "Blue Monk"; the text "Metronome" follows it; the header element has `sticky` and `top-0` and `bg-panel`.
  - `'with no song title the headline is Metronome'`: render without `songTitle`: a heading "Metronome" and no second line.
  - `'Reset shows only with an override'`: absent by default; present when the state has `hasUserOverride: true`, and a click calls `resetToDefaults`.
  - `'the song default shows under the number only when the tempo differs'`: with `catalogBpm: 112` and `bpm: 120` the text "song default 112" is present; with both 120 it is not.
  - `'the time signature is twelve buttons'`: twelve buttons named for `TIME_SIGNATURES`, no `combobox` in the panel.
  - `'Play is a wide button with its word, Tap a button beside it'`: `getByRole('button', { name: 'Play' })` has visible text "Play"; while `isPlaying` it reads "Stop"; `getByRole('button', { name: 'Tap' })` calls `tap`.
  - `'every control is at least 44 px'`: every `button`, `select` and range `input` in the panel carries one of `h-11`, `min-h-11`, `h-12`, `min-h-12` (the switch rows are checked on their `label`).
  - `'does not draw the tempo style'`: with `tempoStyle: 'Swing'` the text "Swing" appears only as the Feel option, not as a `p`.
  - describe `MetronomeOverlay modal (SongForge)`: `'keeps its scrim and paper ground and takes the column's header and body'`: `variant="editor"`: `data-ground="paper"`, the outer element has `bg-black/20`, the box has `bg-panel`, a heading with the song title, twelve time-signature buttons, a Show more button; a click on the scrim calls `onClose` and a click in the box does not.
- [ ] **Step 2:** Implement the column and the modal from `panelHeader`, `panelBody` and `advancedPanel` in the mock. Layout from `metronomePanelLayout`. Option buttons take `PANEL_CHOICE` with `choiceClasses`; grids are six (time signature), three (Feel, Sound), four (Visual) and five (Count-In, Measures) to a row. Remove the tempo style line and the per-variant ink ternaries. Until task 7 the not-docked chart panel keeps today's translucent box around the same folded body; it need not look finished between the two commits, but every test passes.
- [ ] **Step 3: update existing tests.**
  - `Metronome.appearance.test.tsx`: delete the `it.each` `'recolours tempo style, Reset, song-default and +/- for the %s variant only where intended'` (the elements it measures are gone; `Metronome.panel.test.tsx` covers their replacements). Rewrite `'#660 docked: an opaque full-height column on the right, no scrim, no tap-outside dismissal, its own X still closes'`: keep every class assertion and the `'Close metronome'` click; keep `fireEvent.pointerDown(document.body)` not closing (the column's chart tap is the viewer's, task 9); add `p-6`. `'outlines selected choices across every pill group'` renders `docked` (it clicks the "3/4" button) and also expects `aria-pressed="true"` on each clicked choice. `'uses appearance-aware ink for captions and unselected choices on its panel'` renders `docked`.
  - `MetronomePreviewSettings.test.tsx`: replace `'stays see-through: no opaque surface or border card behind the block'` with `'sits on the panel under a rule, with no card of its own'`: the block's root has `border-t-2` and no `bg-` surface class at rest; its Measures options have `min-h-11` and `aria-pressed`.
  - `metronomeControlContrast.test.ts`, describe `the metronome overlay labels`: replace `'the editor variant labels take the token ember, the chart variant the floating body ink'` with `'the panel has no raw ember text and no per-variant ink'` (the source contains neither `text-[rgb(255,128,0)]` nor `variant === 'editor' ? 'text-`). Replace the two per-appearance tests with `'<appearance> appearance, panel text on bg-panel: text-ink-strong, text-ink and text-ink-muted clear AA'`, measured for the editor on that appearance's `--mf-panel` and for the chart layouts on the studio ground's `--mf-panel`. If a tier fails on Paper, keep `text-accent-ink` for that element in the modal only and assert that instead (spec call 16); say so in the commit body.
- [ ] **Step 4:** Run `Metronome.panel.test.tsx`, `Metronome.appearance.test.tsx`, `MetronomePreviewSettings.test.tsx`, `metronomeControlContrast.test.ts`, `SongwriterView.newDraft.test.tsx`, `BarstockViewer.paged.test.tsx`, `PDFViewer.splitView.test.tsx`.
- [ ] **Step 5:** Gates, then commit: "On a wide landscape screen the docked metronome is headed by the song's title, with larger square controls."

### Task 7: The bottom sheet

**Files:**
- Modify: `frontend/src/components/Metronome.tsx`
- Modify: `frontend/src/components/Metronome.panel.test.tsx`
- Modify: `frontend/src/components/Metronome.appearance.test.tsx`
- Modify: `frontend/src/components/BarstockViewer.autoHide.test.tsx`
- Modify: `frontend/src/components/PDFViewer.splitView.test.tsx` (names only)
- Modify: `frontend/src/components/BarstockViewer.paged.test.tsx` (name only)
- Modify: `frontend/e2e/landscape-split-view.spec.ts`, `frontend/e2e/viewer-overlay-layering.spec.ts`

- [ ] **Step 1: failing tests** in `Metronome.panel.test.tsx`, describe `MetronomeOverlay sheet` (the default render: chart variant, not docked):
  - `'is an opaque sheet at the bottom edge with no scrim'`: the outer element has `fixed`, `inset-x-0`, `bottom-0`, `z-[90]`, `pointer-events-none`, not `inset-0`, not `bg-black/20`, `data-ground="studio"`, no `data-docked`; the box has `bg-panel`, `pointer-events-auto`, `border-line-strong`, and none of `bg-black/60`, `backdrop-blur-md`, `viewer-floating-ink-light`.
  - `'is full width up to 560 px and at most 85% of the height'`: the box has `w-full`, `max-w-[560px]`, `max-h-[85dvh]`, `overflow-y-auto`.
  - `'is a group named Metronome panel'`: `getByRole('group', { name: 'Metronome panel' })` is the box.
  - `'has a grab bar that is not a control'`: one `aria-hidden` element at the top of the box, holding no button.
  - `'clears the home indicator and the notch'`: the box's class has `pb-[max(1rem,env(safe-area-inset-bottom))]`, `pl-[max(1rem,env(safe-area-inset-left))]` and `pr-[max(1rem,env(safe-area-inset-right))]`.
  - `'row one is Play, −, the tempo, +, Tap and the X'`: document order of `'Play'`, `'One BPM slower'`, the tempo text, `'One BPM faster'`, `'Tap'`, `'Close metronome'`; Play is a round button (`rounded-full`, `h-11`, `w-11`) whose name is "Play" and, while `isPlaying`, "Stop".
  - `'the time signature is a menu'`: `getByRole('combobox', { name: 'Time Signature' })` has twelve options and the current one selected; choosing "3/4" calls `setTimeSignature('3/4')`; no button named "3/4" exists.
  - `'the song default and Reset sit beside the tempo slider when the tempo differs'`: with an override, "song default 112" and Reset follow the Tempo slider and precede the Volume slider.
  - `'shows no header and no song title'`: with `songTitle="Blue Monk"` there is no heading in the sheet.
  - `'a tap outside closes it and a tap inside does not'`: `fireEvent.click` on the box, then `pointerDown` on the box, do not call `onClose`; `pointerDown` on `document.body` calls it once.
  - `'every control is at least 44 px'`: as in task 6.
- [ ] **Step 2:** Implement the sheet from `mockCPage`. `timeSignatureControl(layout)` picks the native `select` (the pattern of `PdfDetailsFields.tsx`). The tempo number is plain text in this task. Update the header comment of `Metronome.tsx`'s "Three presentations" block and the `docked` prop's doc.
- [ ] **Step 3: update existing tests.**
  - `Metronome.appearance.test.tsx`: replace `'portals a translucent studio surface above viewer panels without a chart scrim and dismisses on outside pointer input'` with `'portals an opaque studio sheet above viewer panels without a chart scrim and dismisses on outside pointer input'`: body parent, `data-ground="studio"`, `z-[90]`, `pointer-events-none` on the outer element, the box `bg-panel` and none of the three old classes, then the two dismissal assertions as they are.
  - `BarstockViewer.autoHide.test.tsx`: rename `'portals the real metronome outside the viewer stacking context; the metronome stays translucent and the share menu is near-opaque'` to `'...; the metronome sheet is opaque and the share menu is near-opaque'` and replace `expectTranslucent(overlay.firstElementChild, ['bg-black/60', 'backdrop-blur-md'])` with an assertion that the box has `bg-panel` and not `bg-black/60`.
  - `PDFViewer.splitView.test.tsx`: rename `'portrait is unchanged: one page, no inset, the panel floats'` and `'landscape under 1000px is unchanged: two pages, no inset, the panel floats'` to end "the panel is the bottom sheet"; their assertions hold.
  - `BarstockViewer.paged.test.tsx`: rename `'portrait is unchanged: the panel floats, no inset, a tap outside closes it'` to "portrait: the bottom sheet, no inset, a tap outside closes it".
- [ ] **Step 4: update the e2e specs that read the old wash.**
  - `e2e/landscape-split-view.spec.ts`, `'PDF viewer: two pages, translucent floating metronome, a tap outside dismisses it'` (line 311): rename to "…the metronome is the bottom sheet…"; replace the `rgba(0, 0, 0, 0.6)` check (line 318) with `toHaveClass(/\bbg-panel\b/)` on `[data-metronome-panel]` and a check that the panel's bottom edge is the viewport's.
  - `e2e/viewer-overlay-layering.spec.ts` (line 92): the not-docked branch expects `toHaveClass(/\bbg-panel\b/)`, as the docked branch does; fix the comment above it.
  - Read every other spec that opens the panel (`barstock-paged-metronome.spec.ts`, `metronome-autostart-countin.spec.ts`, `viewer-toolbar-tap-to-hide.spec.ts`, `viewer-toolbar-widths.spec.ts`, `add-to-setlist-tap-open.spec.ts`, `chart-options-over-toolbar.spec.ts`) for a click on a control that is now behind Show more or a time-signature button on a small viewport, and seed `metronome.showMore` or use the menu where one is found. Say in the commit body which were touched.
- [ ] **Step 5:** Run the unit files above, then: `env PLAYWRIGHT_PORT=5186 npm --prefix <wt>/frontend run test:e2e -- e2e/landscape-split-view.spec.ts e2e/viewer-overlay-layering.spec.ts e2e/barstock-paged-metronome.spec.ts e2e/metronome-autostart-countin.spec.ts e2e/viewer-toolbar-widths.spec.ts`. Two tests in these specs still expect a chart tap to leave the docked panel open and pass until task 9.
- [ ] **Step 6:** Gates, then commit: "On a phone and a portrait tablet the metronome opens as a sheet at the bottom edge, with the chart readable above it."

### Task 8: The sheet's tempo number slides (droppable: spec call 13)

**Files:**
- Modify: `frontend/src/components/Metronome.tsx` (extract the readout's pointer and key handling from `MetronomeFloatingControl` into one `TempoReadout` used by the pill and the sheet)
- Modify: `frontend/src/components/Metronome.panel.test.tsx`
- Untouched and passing: `frontend/src/components/MetronomeFloatingControl.test.tsx`

- [ ] **Step 1: failing tests**, describe `MetronomeOverlay sheet tempo number`:
  - `'is a slider named from the pill's copy'`: `getByRole('slider', { name: 'Tempo 120 BPM, drag or use arrow keys to change' })` inside the sheet, with `aria-valuemin`, `aria-valuemax`, `aria-valuenow`.
  - `'a horizontal slide sets the tempo at 1 BPM per 4 px'`: pointer down, move 40 px right, up: the shown tempo is 130.
  - `'a tap on it does nothing'`: down and up with no travel, then a click: `onClose` is not called and the tempo is unchanged.
  - `'arrow keys step it and do not reach the viewer'`: ArrowRight gives 121, Shift+ArrowLeft gives 111; a `keydown` listener on `window` sees neither.
  - `'the column's number is plain text'`: with `docked`, no slider with that name exists in the panel.
- [ ] **Step 2:** Extract `TempoReadout` (props: `state`, `className`, `onTap?`). The pill passes `onTap={onExpand}` and its `READOUT[size]` classes; the sheet passes no `onTap` and `h-11 min-w-16 text-3xl font-light` with the same `select-none touch-none cursor-ew-resize`.
- [ ] **Step 3:** Run `Metronome.panel.test.tsx` and `MetronomeFloatingControl.test.tsx` (unedited, all passing). Gates, then commit: "The tempo number on the metronome sheet can be slid to change the tempo."

### Task 9: A tap on the chart closes the docked metronome (spec call 1)

**Files:**
- Modify: `frontend/src/components/viewerSplitLogic.ts`, `frontend/src/components/viewerSplitLogic.test.ts`
- Modify: `frontend/src/components/PDFViewer.tsx` (lines 689 to 706)
- Modify: `frontend/src/components/BarstockViewer.tsx` (lines 836 to 853)
- Modify: `frontend/src/components/PDFViewer.splitView.test.tsx`, `frontend/src/components/BarstockViewer.paged.test.tsx`
- Modify: `frontend/e2e/landscape-split-view.spec.ts`, `frontend/e2e/viewer-toolbar-tap-to-hide.spec.ts`
- Modify (comments only): `frontend/src/components/Metronome.tsx` (the `docked` prop's doc), `frontend/src/components/toolbarVisibilityLogic.ts` (the `PANEL_SELECTOR` comment)

- [ ] **Step 1: failing tests** in `viewerSplitLogic.test.ts`, describe `chartTapAction`:
  - `'a docked metronome closes on a chart tap'`: `{ docked: true, chartOptionsOpen: false, metronomeOpen: true }` gives `'close-metronome'`.
  - `'a docked Chart Options still closes on a chart tap'`: gives `'close-chart-options'`.
  - `'not docked, a chart tap is a chart tap whatever is open'`: both flags, `docked: false`, give `'chart-tap'` (the sheet closes by its own pointer-down rule).
  - `'nothing open: a chart tap'`.
  - `'with DOCKED_METRONOME_CLOSES_ON_CHART_TAP off the docked metronome stays'`: the function takes the flag as an optional last argument defaulting to the constant; passed `false` it gives `'chart-tap'`.
  Update the four existing `chartTapAction (#752)` assertions for the new field.
- [ ] **Step 2: failing viewer tests.**
  - `PDFViewer.splitView.test.tsx`: replace `'a docked panel has no scrim and no tap-outside dismissal: a tap on the chart leaves it open'` with `'a docked metronome has no scrim; a tap on the chart closes it and is spent'`: after `pointerDown` alone it is still open; after the `click` on `pdf-content` it is closed and the toolbar's visibility is what it was before the tap. Add `'the docked metronome's own X still closes it'` with the old test's last two lines.
  - `BarstockViewer.paged.test.tsx`, `'iPad landscape: the metronome docks and the chart region takes a 420px right inset; the root, the fullscreen element, takes none'`: keep it to the docking and Escape; move the tap into a new test `'docked: a tap on the page closes the metronome and arms no row'`: a `click` on a `[data-measure-start]` row closes the overlay, removes the 420 px inset, and leaves no `.sb-dot-armed`.
- [ ] **Step 3:** Implement. `chartTapAction` gains `metronomeOpen` and the `'close-metronome'` result; export `DOCKED_METRONOME_CLOSES_ON_CHART_TAP = true` with a comment that it is the owner's unconfirmed call 1 and what it amends (2026-10-03, as 2026-10-17 did for Chart Options). Each viewer's `chartTapRef` carries `metronomeOpen: showMetronomeOverlay`, and its capture handler closes the metronome on `'close-metronome'` exactly as it closes Chart Options (same `classifyViewerTap` filter, `stopPropagation`, `preventDefault`). `MetronomeOverlay`'s own pointer-down listener still returns early when docked. Rewrite the two comments named above, and the `ChartTapAction` doc.
- [ ] **Step 4: update the e2e specs.**
  - `e2e/landscape-split-view.spec.ts`, `'metronome: chart narrows to one page, no scrim, a chart tap does not close it, Escape does and restores the pair'` (line 87): rename to "…a chart tap closes it and restores the pair; Escape does too"; after the chart click expect the overlay gone and two pages; reopen for the ArrowRight and Escape half.
  - `e2e/viewer-toolbar-tap-to-hide.spec.ts`, `'ruling 3: metronome docked (1180×820) — the toolbar shows on open, fades on the timer, a chart tap hides it'` (line 131): rename to "…a chart tap closes the panel and leaves the toolbar as it was"; assert as the portrait test beside it does.
- [ ] **Step 5:** Run `viewerSplitLogic.test.ts`, `PDFViewer.splitView.test.tsx`, `BarstockViewer.paged.test.tsx`, `toolbarVisibilityLogic.test.ts`, then `env PLAYWRIGHT_PORT=5186 npm --prefix <wt>/frontend run test:e2e -- e2e/landscape-split-view.spec.ts e2e/viewer-toolbar-tap-to-hide.spec.ts`.
- [ ] **Step 6:** Gates, then commit: "On a wide landscape screen a tap on the chart closes the docked metronome, as it closes Chart Options."

### Task 10: The hold rule and the ruler's marks, as pure functions (spec call 7)

**Files:**
- Modify: `frontend/src/components/metronomeControlLogic.ts`, `frontend/src/components/metronomeControlLogic.test.ts`

- [ ] **Step 1: failing tests.**
  - `READOUT_HOLD_MS`: `'is 350'`.
  - `readoutHoldBegins(elapsedMs, dx, dy, bpmChanged)`: `'true at 350 ms with the pointer still and the tempo unchanged'`; `'false before 350 ms'` (349); `'false once the pointer has travelled one drag step on either axis'` (dx 4, then dy -4); `'true just under one step'` (dx 3, dy -3); `'false when the tempo already changed'`.
  - `readoutRulerShown({ held, bpmChanged })`: `'hidden at rest'`; `'shown while held'`; `'shown once a slide has changed the tempo, without a hold'`.
  - `isReadoutTap(dx, dy, bpmChanged, held)`: `'a hold is never a tap, even with no travel'` (`isReadoutTap(0, 0, false, true)` is false); the three existing tests pass unedited (the fourth argument defaults to false).
  - `RULER_PX_PER_BPM`: `'is the drag's step'` (equals `BPM_DRAG_PX_PER_STEP`). `RULER_HALF_SPAN_BPM`: `'is 30'`.
  - `rulerMarks(bpm)`: `'at 120: ticks every 2 BPM from 90 to 150, labels at each 10, the centre at 120 px'` (31 ticks; the tick for 90 at x 0, for 120 at x 120, for 150 at x 240; `major` true and `label` set for 90, 100, …, 150 only); `'at 125 the marks shift by the slide's distance'` (the tick for 120 is at x 100; the first tick is 96 at x 4); `'no mark below 20 or above 420'` (at 30 the first tick is 20 at x 80; at 410 the last is 420 at x 160).
- [ ] **Step 2:** Implement and export them, with a doc comment on `READOUT_HOLD_MS` that it is the owner's unconfirmed call 7.
- [ ] **Step 3:** Run `metronomeControlLogic.test.ts`. Gates, then commit: "The rule for a press held on the tempo number, and the marks of its ruler, are written as tested functions."

### Task 11: Press and hold on the pill's tempo raises the scrub ruler

**Files:**
- Modify: `frontend/src/components/Metronome.tsx` (`MetronomeFloatingControl`, or `TempoReadout` if task 8 was done; a small `TempoRuler`)
- Modify: `frontend/src/components/MetronomeFloatingControl.test.tsx` (new tests only; every existing test passes unedited)
- Modify: `frontend/src/components/GrooveSyncFollower.tsx` (line 1160: pass `rulerPlacement="below"`)

- [ ] **Step 1: failing tests** (fake timers), describe `MetronomeFloatingControl scrub ruler`:
  - `'no ruler at rest'`: `[data-metronome-ruler]` is absent.
  - `'a press held still for 350 ms raises the ruler'`: pointer down, advance 349 ms: absent; advance 1 ms: present, showing the tempo, "slower" and "faster", and `aria-hidden="true"`.
  - `'releasing lowers it and does not open the panel'`: pointer up then click: the ruler is gone and `onExpand` was not called.
  - `'a slide during a hold changes the tempo at 1 BPM per 4 px and the ruler follows'`: after the hold, move 40 px right: `setBpm(130)`; rerender with `bpm: 130`: the ruler's number is 130.
  - `'a plain slide raises the ruler as soon as the tempo changes'`: pointer down, move 8 px at once (no timer advance): `setBpm(122)` and the ruler is present.
  - `'a quick tap still opens the panel and raises nothing'`: down, up at 100 ms, click: `onExpand` once, the ruler never present.
  - `'a press that drifts past the slop before 350 ms does not become a hold'`: down, move 5 px down (vertical), advance 400 ms: no ruler.
  - `'a cancelled pointer lowers the ruler'`.
  - `'unmounting during a press leaves no timer'`: down, unmount, advance 400 ms: no error and `vi.getTimerCount()` is 0.
  - `'a second finger does not restart the hold'`: down with pointer 1, at 200 ms down with pointer 2, at 350 ms from the first: the ruler is present.
  - `'arrow keys raise nothing'`.
  - `'the ruler sits above the pill and takes no pointer input'`: it has `absolute`, `bottom-full`, `right-0`, `pointer-events-none`; with `rulerPlacement="below"` it has `top-full` and not `bottom-full`.
  - `'the large pill's ruler shows the number at text-5xl, the regular at text-4xl'`.
  - `'a long press does not raise the browser's menu'`: a `contextmenu` event on the readout is default-prevented.
- [ ] **Step 2:** Implement. A `setTimeout` of `READOUT_HOLD_MS` from pointer-down, kept in a ref and cleared on up, cancel and unmount; when it fires, `readoutHoldBegins` with the travel so far decides. `readoutRulerShown` decides rendering; the tap decision passes `held` to `isReadoutTap`. The pill's root becomes `relative` so the ruler anchors to it without moving it (check `floatingControlSurface`'s tests still pass; if the class must not change, wrap instead). The ruler is the mock's `ruler(size)`, drawn from `rulerMarks`, with `data-metronome-ruler` and the two words from the copy file.
- [ ] **Step 3:** Run `MetronomeFloatingControl.test.tsx`, `metronomeControlLogic.test.ts`, `GrooveSyncFollower.test.tsx`, `PDFViewer.metronomeInset.test.tsx` (unedited: the pill's place does not move).
- [ ] **Step 4:** Gates, then commit: "Pressing and holding the tempo number on the small metronome control raises a ruler that shows the tempo while it is slid."

### Task 12: The decisions are recorded

**Files:**
- Modify: `docs/decisions.md` (new lines at the top, newest first, each one line, dated 2026-12-27)
- Modify: `CLAUDE.md` (the "Chrome over a chart stays translucent" bullet)
- Modify: `docs/superpowers/specs/2026-12-27-metronome-redesign-mocks/README.md` (one line under the "Decided" paragraph pointing to the design and this plan)

- [ ] **Step 1:** Add to `docs/decisions.md`, one line each:
  - (Nico, from the mocks) the metronome panel is mock C: an opaque `bg-panel` bottom sheet on a phone and a portrait tablet, the docked 420 px column with the song's title on a landscape viewport at least 1000 px wide; everyday controls first, the rest behind "Show more"; a tap away returns to the pill at every size. Names the spec.
  - (Nico) the pill is P2: press and hold on the tempo number raises a scrub ruler.
  - (Claude's call, to confirm) the opaque sheet is an exception to the 2026-09-18 translucent-chrome rule, and it retires the 2026-10-28 ruling that the viewer metronome panel keeps `bg-black/60 backdrop-blur-md`.
  - (Claude's call, to confirm) a tap on the chart closes the docked metronome and is spent on that; this amends 2026-10-03 for the metronome as 2026-10-17 did for Chart Options. Costs named: no page turn or toolbar toggle by tap while it is open, and a BarStock row is not armed by that tap.
  - (Claude's calls, to confirm) one line listing the rest by name: Play still closes the panel; time signature is a menu in the sheet; Tap is a plain button; Show more is remembered on the device (`metronome.showMore`); the hold is 350 ms within the 4 px slop and a hold is never a tap; the X keeps "Close metronome"; the grab bar is decorative; the follower gets the sheet at every size; the tempo style line is gone from the panel.
  Amend the 2026-10-28 line and the 2026-10-03 line in place with a short "(retired 2026-12-27 …)" and "(amended 2026-12-27 …)" note, as the file already does for 2026-10-17.
- [ ] **Step 2:** In `CLAUDE.md` the bullet lists the exceptions to translucent chrome, so it is incomplete without the sheet. Change "Exceptions: drop-down menus off a viewer toolbar and the open song note card are near-opaque (`VIEWER_MENU_SURFACE`);" to add "the metronome's bottom sheet is opaque (`bg-panel`, 2026-12-27);". Nothing else in `CLAUDE.md`.
- [ ] **Step 3:** Commit: "The metronome redesign's rulings and open calls are in the decisions log."

### Task 13: Everything green, and a screenshot of every state

**Files:**
- Create: `frontend/e2e/metronome-redesign.spec.ts` (model the chart-opening helpers on `e2e/landscape-split-view.spec.ts`: `openPdf` and its BarStock twin, the mocked catalog)

- [ ] **Step 1:** The spec, for the PDF viewer and the BarStock viewer, at 390 x 844, 820 x 1180 and 1366 x 1024, in five states, each with one or two assertions and a full-page screenshot attached with `test.info().attach` and written to `/Users/nico/.claude/state/musicforge-2026-12-28-metronome-redesign/<viewer>-<state>-<width>.png`:
  - `closed`: a session paused, the panel closed: the pill is visible, no `[data-metronome-overlay]`.
  - `open`: the panel open, folded: at the two small sizes the panel's bottom edge is the viewport's, its width is the viewport's (390) or 560 (820), and it is not `data-docked`; at 1366 it is `data-docked` and 420 px wide. No control in the panel is under 44 px in either dimension (range inputs: height). No sideways overflow of the document.
  - `more`: Show more open: the panel's height is at most 85% of the viewport at the small sizes; "Preview on chart open" is in the panel.
  - `playing`: Play pressed in the panel: the overlay is gone and the pill shows its beat dots.
  - `held`: paused, `page.mouse.move` to the readout, `page.mouse.down()`, wait 450 ms: `[data-metronome-ruler]` is visible and inside the viewport; screenshot; `page.mouse.up()`: it is gone and the overlay did not open.
  And once per viewer at each size: with the panel open, a click on the chart closes it.
- [ ] **Step 2:** `env PLAYWRIGHT_PORT=5186 npm --prefix <wt>/frontend run test:e2e -- e2e/metronome-redesign.spec.ts`. Headless Edge, muted, from the config; do not pass `--headed`, `--debug` or `--ui`.
- [ ] **Step 3:** Read every screenshot (the Read tool shows images) beside the mock's `screenshots/mock-c-<state>-<width>.png` and `pill-820.png`. Check: the sheet is opaque and the chart above it is sharp; nothing is clipped at 390; the ruler is not cut by the screen edge or by the BarStock phone dock; the column's header shows the song title. Fix what is wrong and rerun.
- [ ] **Step 4:** The whole e2e suite once: `env PLAYWRIGHT_PORT=5186 npm --prefix <wt>/frontend run test:e2e`. Fix any spec that still expects the old panel and name it in the commit body.
- [ ] **Step 5:** Full gates: `npm --prefix <wt>/frontend test`, `npm --prefix <wt>/frontend run lint`, `npm --prefix <wt>/frontend run build`.
- [ ] **Step 6:** Commit: "The metronome's sheet, column and ruler are checked in a browser at three sizes in both viewers." Push. The pull request's body carries the spec's by-eye steps in full, the list of Claude's calls to confirm, and the path of the screenshots.

## By-eye steps for the pull request

Copy the fifteen numbered steps of the spec's "By-eye steps for Nico" section into the body, unchanged.
