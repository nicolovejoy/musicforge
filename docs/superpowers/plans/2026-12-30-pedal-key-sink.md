# Pedal key sink

**Goal:** a gamepad-class page-turner pedal (Joyo JSP-01) turns pages in both chart viewers on an iPad. Public issue 156.

**Spec:** none. This plan is the authority.

**What is known (2026-12-30, from five runs of `/engine/pedal-test.html` on Eric's iPad, Chrome and Safari):**
- With nothing focused, the pedal delivers nothing to the page: no key events, nothing on the Gamepad API.
- With an editable field focused, left is `ArrowLeft` and right is `ArrowRight`, keydown and keyup, seen at `window`.
- A field with `inputmode="none"` takes focus by code with no tap (`el.focus({ preventScroll: true })` at load), receives the keys, and no on-screen keyboard comes up. A read-only field receives them too.
- In those runs the field held ten characters. Whether an empty field, or a caret already at the end of the text, still gets the key is not known.
- Both viewers already route keys through `keyboardAction` (`frontend/src/components/pdfViewerLogic.ts`), from a `window` keydown listener. It returns `none` when `textEntryFocused` is true, and both viewers set that from `capturesArrowKeys(document.activeElement)` (`frontend/src/utils/textEntry.ts`), which is true for any `input`. So a focused field today blocks the page turn.

**Design:** each viewer mounts one hidden text field, the "pedal key sink". On a touch device it holds focus whenever nothing else does, so the pedal's arrows reach the existing `window` listener. The key guards treat the sink as "nothing focused". No new key routing.

## Global Constraints

- Work only in the worktree `/Users/nico/src/musicforge/.claude/worktrees/pedal-key-sink`, branch `web/pedal-key-sink`. No `cd` in Bash: absolute paths, `git -C`, `npm --prefix`. One literal command per Bash call, no shell variables or loops.
- Run `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/pedal-key-sink/frontend ci` once before any test (a symlinked `node_modules` breaks e2e). Run long commands in the foreground.
- Pure logic goes in a `*Logic.ts` file with unit tests; components are thin shells. Reader-facing strings (the accessible name included) live in a copy file, not a component.
- The sink never takes focus from a real element. It focuses itself only when `document.activeElement` is `document.body`, `null`, or the sink itself.
- The sink is active only where `navigator.maxTouchPoints > 0`. On a device with no touch points it is rendered but never focused, and nothing else changes there.
- The sink is an `<input type="text" inputmode="none">` carrying `data-pedal-sink`, `tabindex="-1"`, `autocomplete="off"`, `autocapitalize="off"`, `autocorrect="off"`, `spellcheck="false"`. It is not `aria-hidden` (a focused element must not be) and takes its accessible name from the copy file: `Page turner`. It is not `readonly` and not `display: none` or `visibility: hidden` (neither can hold focus).
- The sink is invisible and inert to touch: `position: fixed`, top left, 1px by 1px, `opacity: 0`, `pointer-events: none`, `caret-color: transparent`, `font-size: 16px` (below 16px iOS zooms the page on focus). Every `focus()` call passes `{ preventScroll: true }`.
- Both viewers get the same behaviour. A change to one is made to the other.
- The pedal test page (`frontend/engine/pedal-test.html` and `frontend/src/engine/pedalTest/`) stays untouched.
- Gates, all from the worktree's `frontend/`: `npm test`, `npm run lint`, `npx tsc -b`, `npm run build`. With `npm --prefix`, use `test --` to pass arguments, and never `npm --prefix … exec` for tsc (it runs in the wrong directory): call `/Users/nico/src/musicforge/.claude/worktrees/pedal-key-sink/frontend/node_modules/.bin/tsc -b /Users/nico/src/musicforge/.claude/worktrees/pedal-key-sink/frontend`. Known laptop-only failure to ignore: `src/hooks/useIncludeStamp.import.test.tsx`.
- Browser tests run headless on Edge (`channel: 'msedge'`) with `--mute-audio`. Never headed. Use port 5184 for this lane's dev server and e2e; never touch 5173.
- Commit on the branch; do not push, do not open a pull request, do not merge.

## Task 1: the sink, its logic and the guard exemption

**Files:**
- new `frontend/src/components/pedalKeySinkLogic.ts`, `frontend/src/components/pedalKeySinkLogic.test.ts`
- new `frontend/src/components/pedalKeySinkCopy.ts`
- new `frontend/src/components/PedalKeySink.tsx`, `frontend/src/components/PedalKeySink.test.tsx`
- edit `frontend/src/utils/textEntry.ts` and its test file (create one if none exists)

**1. The exemption (`textEntry.ts`).** Export `PEDAL_SINK_ATTR = 'data-pedal-sink'` and `isPedalSink(el: Element | null): boolean` (true when the element carries the attribute). `isTextEntryElement` returns false for the sink, so `capturesArrowKeys` does too and every caller (`browseNavigationLogic.ts`, `dialogChromeLogic.ts`, `SetlistViewer.tsx`, both viewers) reads a focused sink as "nobody is typing". Tests: an `input` is text entry; an `input` with the attribute is not; `capturesArrowKeys` is false for the sink and still true for a `select`.

**2. Space ownership.** Both viewers compute `controlFocusedByKeyboard: spaceActivatesFocusedControl(focusArrivedBy(document.activeElement), document.activeElement)`. Find `spaceActivatesFocusedControl` and make sure it returns false when the active element is the sink, whatever the modality, with a unit test. If it already does, add only the test.

**3. Logic (`pedalKeySinkLogic.ts`).**

```ts
/** What the sink holds, with the caret parked in the middle, so an arrow in
 *  either direction always has somewhere to go. Not known from the device
 *  runs: whether an empty field, or a caret at the end, still gets the key. */
export const SINK_VALUE = '\u00a0\u00a0\u00a0\u00a0'; // four no-break spaces
export const SINK_CARET = 2;

export interface SinkFocusInput {
  /** navigator.maxTouchPoints > 0 */
  touchDevice: boolean;
  /** The viewer's say: false under a modal, a menu or the follower view. */
  enabled: boolean;
  /** document.activeElement is body, null, or the sink itself. */
  focusIsFree: boolean;
  /** document.visibilityState === 'visible' */
  pageVisible: boolean;
}

/** True when the sink should hold focus now. */
export function sinkShouldHoldFocus(i: SinkFocusInput): boolean {
  return i.touchDevice && i.enabled && i.focusIsFree && i.pageVisible;
}

/** True when the sink holds focus and must give it up (the viewer disabled it). */
export function sinkShouldRelease(i: { enabled: boolean; sinkHasFocus: boolean }): boolean {
  return !i.enabled && i.sinkHasFocus;
}
```

Unit-test every input of each function (one false at a time gives false; all true gives true).

**4. Component (`PedalKeySink.tsx`).** Props: `{ enabled: boolean }`. It renders the input described in Global Constraints with `defaultValue={SINK_VALUE}` and the accessible name from `pedalKeySinkCopy.ts` (`export const PEDAL_SINK_LABEL = 'Page turner'`). Behaviour, all through one `sync()` function that reads the four inputs live and calls `sinkShouldHoldFocus` / `sinkShouldRelease`:
- `sync()` runs on mount, whenever `enabled` changes, on `window` `focus`, on `document` `visibilitychange`, and on `document` `focusout` (deferred with `setTimeout(…, 0)`, because `document.activeElement` is still the old element during `focusout`). All listeners are removed on unmount, and the pending timer cleared.
- When it should hold focus and does not: restore `value` to `SINK_VALUE`, call `focus({ preventScroll: true })`, then `setSelectionRange(SINK_CARET, SINK_CARET)`.
- When it should release: `blur()`.
- On the sink's own `input` event (a stray printable key): restore `SINK_VALUE` and the caret.
- On the sink's own `keyup`: restore the caret (an arrow the viewer did not take may have moved it).
- It adds no keydown listener and calls no `preventDefault`: the viewers' `window` listeners do the routing.

Component tests (`PedalKeySink.test.tsx`, jsdom, with `navigator.maxTouchPoints` stubbed):
- touch device, enabled, nothing focused: the sink is `document.activeElement` after mount, value `SINK_VALUE`, caret at `SINK_CARET`.
- no touch points: the sink is rendered and not focused.
- a focused `<button>` elsewhere in the document at mount: the sink does not take focus.
- that button blurs to body: after the timer the sink has focus.
- `enabled` goes false while the sink has focus: it blurs; back to true: it refocuses.
- typing a character into the sink leaves value `SINK_VALUE`.
- unmount removes the listeners (a later `focusout` does not throw or refocus).
- the input has `inputmode="none"`, `data-pedal-sink`, `tabindex="-1"`, the accessible name `Page turner`, and no `aria-hidden`.

Commit when the gates pass.

## Task 2: mount it in both viewers, and prove a key turns the page

**Files:**
- edit `frontend/src/components/PDFViewer.tsx`, `frontend/src/components/BarstockViewer.tsx`
- edit or add the viewers' existing component tests (find the tests that already drive `keydown` on each viewer and extend them)
- new `frontend/e2e/pedal-key-sink.spec.ts`

**1. Mount.** Each viewer renders `<PedalKeySink enabled={…} />` once, inside its root element. `enabled` is `!covered && !modalOpen`, where `modalOpen` is the same expression each viewer already passes to `keyboardAction` as `modalOpen` (lift it into one `const` and use it in both places, so the two cannot drift). The metronome overlay does not disable the sink: arrows still turn pages under it.

**2. Tests at the mount site** (each viewer, touch points stubbed, the viewer rendered as its existing key tests render it):
- with the chart up and nothing else focused, the sink is the active element, and an `ArrowRight` keydown dispatched on the sink turns the page (the same assertion the existing arrow-key test makes); `ArrowLeft` turns it back.
- with the sink focused, Space still toggles the metronome and Escape still closes the viewer (the existing assertions).
- opening the ⋯ menu (or Chart Options) takes focus off the sink; closing it returns focus to the sink.
- with no touch points, the sink is not the active element and the existing key tests pass unchanged.

**3. e2e (`pedal-key-sink.spec.ts`).** Model it on an existing spec that opens a chart of more than one page in each viewer. Use a context with `hasTouch: true` (so `navigator.maxTouchPoints > 0`). For the PDF viewer and for the BarStock viewer:
- open the chart; `document.activeElement` has `data-pedal-sink`.
- `page.keyboard.press('ArrowRight')` turns to page 2; `ArrowLeft` returns to page 1.
- tap the chart; after the tap the sink has focus again and `ArrowRight` still turns the page.
- the page did not scroll and the viewport did not zoom when the sink took focus (`window.scrollY === 0`, `visualViewport.scale === 1`).
- in a second context with `hasTouch: false`, the sink exists and is not focused, and `ArrowRight` turns the page as before.

Run the new spec, plus every existing spec whose name contains `keyboard`, `viewer`, `barstock`, `notch` or `metronome`, with `--mute-audio`, headless Edge, port 5184. Report anything that fails with its output; a failure that also fails on `origin/main` is reported as pre-existing, not fixed.

**4. Report, do not fix:** anything in either viewer that reads `document.activeElement` and would now see the sink (focus restore after a modal closes, `useFocusModality`, a focus trap, the search field's own focus logic). List each site with file and line and say what it does when the active element is the sink.

Commit when the gates pass.

## By-eye steps for the pull request body (Eric's iPad, the Joyo paired)

1. Open https://www.musicforge.org, sign in, open a chart of two or more pages. Press the pedal's right button. Pass: the page turns. Fail: nothing.
2. Press left. Pass: back one page.
3. Tap the chart once, then press right. Pass: the page turns. Fail: nothing until the chart is reopened.
4. Open the ⋯ menu and close it, then press right. Pass: the page turns.
5. Throughout: Pass: no on-screen keyboard, no zoom, no caret or box visible. Fail: any of them appears.
6. Repeat step 1 on a chord chart (BarStock viewer).
