# Viewer toolbar: tap to hide, shorter linger, panels do not pin it

**Status:** RULED 2026-10-03 (Nico, from the #675 preview smoke). Build in progress.
**Platform:** Web. Both viewers (PDF and BarStock).

## The ask

Nico, 2026-10-03: "I should be able to tap anywhere away from the menu bar and
the X, just on the sheet music, and the menu should go away. When the
metronome modal or the chart change modal is up we should not see the overall
menu. It should just be there initially and fade away, or if you tap on the
chart. It's staying too long — reduce it by about 30 to 40%."

## What happens today

- `NAV_HIDE_MS = 4000`, `NAV_INTERACT_EXTEND_MS = 5000` (`pdfViewerLogic.ts`),
  shared by both viewers through `useAutoHide`.
- A window-level `click` (PDF) / `click` + `touchstart` (BarStock) listener
  calls `show()`: a tap on the chart REVEALS the toolbar and restarts the
  timer — the opposite of the ask.
- `canHideNav` / `canHideToolbar` pins the toolbar open while the metronome
  overlay or the note panel is open, so with the metronome up the toolbar never
  leaves. Chart Options is not in the guard; docked, it leaves the toolbar on
  its normal timer.

## Ruled behaviour

1. **A tap on the chart toggles the toolbar.** Visible → hide now. Hidden →
   show and arm the timer. Mouse movement still reveals (desktop; superseded
   2026-10-31 by #853: no mouse movement or key press reveals it, a click on
   the chart does, and Tab onto a toolbar control shows and keeps it). Swipes and
   page turns never reveal, as today. Taps inside the toolbar, its menus, the
   note panel, a floating or docked panel, or the viewer Close are not chart
   taps.
2. **One action per tap.** A tap that dismisses a floating metronome (#658
   guard, `isMetronomeDismissTap`) does only that; the toolbar is untouched
   until the next tap.
3. **Panels do not pin the toolbar.** Remove the metronome from the
   `canHide` guard in both viewers. With the metronome or Chart Options open
   (floating or docked) the toolbar shows on open, fades on the timer, and a
   chart tap hides it. The **note panel stays pinned** — it is a text field
   inside the toolbar, and hiding it mid-sentence was a real bug (see the
   comment above `canHideNav`).
4. **Timers:** `NAV_HIDE_MS` 4000 → 2500; `NAV_INTERACT_EXTEND_MS` 5000 → 3000.
5. Same behaviour in the BarStock viewer (paged and scroll), per the rule that
   the two viewers share UX patterns.

## Not in scope

Chart Options contents, the metronome, translucency (#659), phones' layout.

## Done test

PR with unit tests on the pure toggle logic, both viewers' auto-hide tests
updated to the new constants and the toggle, e2e updated where it asserted
"tap reveals", and an iPad smoke on https://preview.musicforge.org.
