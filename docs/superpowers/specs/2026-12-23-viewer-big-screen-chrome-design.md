# Viewer chrome on big screens, and the metronome by the toolbar (Web)

Ruled by Nico 2026-12-23, from his BarStock Fullscreen smoke the same day and Bill's ask that the toolbar stay longer. Both chart viewers (PDF and BarStock, with the chords view) share this code, so every part applies to both unless it says otherwise.

## Why

On a wide monitor the viewer wastes room and hides controls: a docked panel drops the PDF to one page with space for two, the metronome's tempo and options are reachable only from a small control in the bottom right corner, and the toolbar leaves before a new user can pick an icon.

## Goals

1. **Two pages beside a docked panel when they fit.** The PDF viewer shows two pages while the metronome or Chart Options is docked if the chart region (viewport width less the 420px panel) is wider than the viewport is tall; otherwise one, as now. This replaces ruling 3 of `2026-10-01-landscape-side-panel.md` ("one page while docked"). A 1920x1080 window gets two pages beside the panel; a 1366x1024 iPad keeps one.
2. **The tempo sits in the toolbar pill while a metronome session is live.** Beside the Metronome icon the pill shows the tempo number. The icon still plays and pauses, as now. A tap on the number opens the metronome panel. With no session the pill is as it is today.
3. **A larger floating metronome control on a big screen.** In landscape at 1000px and wider (the line where panels dock, `splitViewportFits`), the control is about 1.4 times its size (56px buttons, 26px tempo type) and sits 32px in from the right edge and, in BarStock, 32px up. The PDF viewer's sits 16px up, as the regular one does: checked by screenshot over a real engraved page (2026-12-23), 32px up covered the last characters of the page's footer at 1366x1024. Everywhere else it is unchanged, the portrait iPad's 64px right inset included.
4. **The toolbar stays 4 s** after it appears (was 2.5 s). A touch on it still keeps it 5.5 s in all. It never hides while a mouse pointer rests on it, and it hides the base delay after the pointer leaves.
5. **The PDF viewer's toolbar does not hide under an open menu.** Its hide guard gains the ⋯ menu and the share menu, as BarStock's has. Write the failing test first; if the PDF viewer turns out to hold the toolbar already, drop this goal and say so.

## Non-goals

- No change to when a panel docks (landscape, 1000px) or to its width.
- No change to what a Groove Sync leader broadcasts: still the page count it would have with no panel (ruling 4 of the 10-01 spec).
- Mouse movement over the chart still never reveals the toolbar (ruled 2026-10-31). Only resting on the visible pill holds it.
- The floating control stays bottom right; no new controls on it; SongForge's editor control is unchanged.
- The metronome still does not pin the toolbar open.

## Anti-goals

- The larger control must never sit over music. The paged BarStock page reserves a band at its foot for a 40px control (`metronomeControlLogic.ts`, `PAGE_INDICATOR_BAND_PX`); where the control grows, what it floats over is checked by screenshot in both viewers at 1920x1080 and 1366x1024, and the band grows with it if that is what keeps the footer and last system clear.
- Chrome over a chart stays translucent; contrast is fixed in the foreground.

## Approaches

- **Page count while docked.** (a) Decide from the chart region's shape: chosen, one rule, and BarStock already lays out from its measured box. (b) A fixed viewport width (say 1600px): simpler to state, wrong on short wide windows. (c) Always two when docked: unreadable on an iPad.
- **Metronome by the toolbar.** (a) Icon plays and pauses, number opens the panel: chosen, keeps the one-tap pause and Space. (b) Icon opens the panel: loses the one-tap pause from the toolbar. (c) Move the whole floating control into the pill: the pill hides, a running metronome needs a control that stays.
- **Toolbar time.** (a) 4 s plus a hover hold: chosen. (b) Bill's 5.5 s base: lingers over the chart on a tablet, where there is no hover.

## Decided

- `pdfPagesPerView` and the scale fit take the chart region's width and the viewport height; pure logic stays in `viewerSplitLogic.ts` with tests. The page pair re-pins as it does on an orientation change.
- BarStock is expected to need no code for goal 1: confirm by screenshot at 1920x1080 with each panel docked, and fix only if it shows a single narrow page.
- The tempo number in the pill is a second button, accessible name "Metronome options" (the floating caret's existing name is the same action; the e2e specs that match it by name are checked and scoped). When the Metronome item folds into the ⋯ menu, the row plays and pauses as today and a "Metronome options" row follows it while a session is live.
- Timing constants: `NAV_HIDE_MS` 4000, `NAV_INTERACT_EXTEND_MS` 1500 (so a touch is still 5.5 s). The hover hold is for `pointerType === 'mouse'` only and lives in `useViewerChrome`, next to the keyboard-focus hold.
- The big-screen size applies to the control in both chart viewers. The Groove Sync follower keeps the regular control and the regular foot band: its control sits in its header bar, not the bottom right corner, so the larger one would buy nothing and make the bar taller. The taller band is opt-in (`largeControlBand`) and only the BarStock viewer passes it.
- `docs/decisions.md` gets one line per ruling; the 10-01 spec's ruling 3 is marked superseded.

## Claude's calls, to confirm on the smoke

- The ⋯ menu's extra "Metronome options" row.
- 56px and 26px as "about 1.4 times".

## Left to the builder

Class names, where the size switch is threaded (a prop or a helper beside `floatingControlInset`), test file layout, and whether the band constant becomes a function of the viewport.

## By-eye steps (for the pull request)

1. 1920 wide, a PDF with three or more pages, open the metronome panel: two pages beside it. Same with Chart Options.
2. iPad landscape, same: one page.
3. Start the metronome, close the panel: the pill shows the tempo; the icon pauses; the number opens the panel.
4. Wide screen: the floating control is larger, clear of the corner, over no music, in both viewers.
5. Open a chart: the toolbar stays about 4 s. Rest the mouse on it: it stays. Move off: it goes after about 4 s.
6. PDF viewer: open ⋯ and wait 10 s: the toolbar and menu stay.
