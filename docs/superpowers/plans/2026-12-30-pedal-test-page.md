# Pedal test page

**Goal:** a page at `/engine/pedal-test.html` that shows on screen what a page-turner pedal delivers to a web page, so one screenshot from Eric's iPad says how a gamepad-class pedal (Joyo JSP-01) differs from a keyboard-class one (PageFlip Firefly). Public issue 156.

**Spec:** none. This plan is the authority. It is a diagnostic page: delete it once the question is answered.

**What is known (2026-12-30):**
- Both viewers listen with `window.addEventListener('keydown', …)` (`frontend/src/components/PDFViewer.tsx:817`).
- The Firefly pairs as a Bluetooth keyboard and turns pages. The Joyo pairs as a Bluetooth gamepad and does not, though Eric reports text fields in the app do react to its left and right.
- Not known: whether a gamepad press reaches the page as key events with nothing focused, as key events only inside a text field, as caret movement with no key event, or only through the Gamepad API.

## Global Constraints

- Work only in the worktree `/Users/nico/src/musicforge/.claude/worktrees/pedal-test-page`, branch `web/pedal-test-page`. No `cd` in Bash: absolute paths, `git -C`, `npm --prefix`. One literal command per Bash call, no shell variables or loops.
- Run `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/pedal-test-page/frontend ci` once before any test (a symlinked `node_modules` breaks e2e).
- Follow the pattern of the melody spike exactly: a thin HTML entry in `frontend/engine/`, a Vite input in `frontend/vite.config.ts` (`build.rollupOptions.input`), a page shell in TypeScript, every string the page shows in a copy file, pure logic in a `*Logic.ts` with unit tests. Read `frontend/engine/melody-spike.html`, `frontend/src/engine/lilypond/melodySpikeCopy.ts` and `melodySpikePage.ts` first.
- The page imports nothing from the app: no Firebase, no auth, no React, no engine. It must load signed out and offline-tolerant is not required.
- Nothing in the app links to the page. `<meta name="robots" content="noindex">`.
- No audio. No network requests after load.
- Gates, all from the worktree's `frontend/`: `npm test`, `npm run lint`, `npx tsc -b`, `npm run build`. Known laptop-only failure to ignore: `src/hooks/useIncludeStamp.import.test.tsx`.
- Browser tests run headless on Edge (`channel: 'msedge'`), with `--mute-audio`. Never headed. Dev and e2e port is 5180; never touch 5173.
- Commit on the branch; do not push, do not open a pull request, do not merge.

## Task 1: the page

**Files (new):**
- `frontend/engine/pedal-test.html`
- `frontend/src/engine/pedalTest/pedalTestCopy.ts`
- `frontend/src/engine/pedalTest/pedalTestLogic.ts`
- `frontend/src/engine/pedalTest/pedalTestLogic.test.ts`
- `frontend/src/engine/pedalTest/pedalTestPage.ts`
- `frontend/e2e/engine-pedal-test-page.spec.ts`

**Files (changed):** `frontend/vite.config.ts` (one input, key `engine-pedal-test`, with a one-line comment naming public issue 156 and that the page goes when the question is answered).

**What the page shows, top to bottom, sized to fit one iPad screenshot in portrait (768 wide) without scrolling for the first three blocks:**

1. A heading and three numbered instructions: press each pedal button once with nothing tapped; tap the text field and press each button once; send a screenshot.
2. An environment block: the user agent string; whether the page runs as an installed app or in a browser tab (`matchMedia('(display-mode: standalone)')` or `navigator.standalone`); `'getGamepads' in navigator`; the build id (`__BUILD_ID__`, defined in `vite.config.ts`).
3. Three live counters with the last value seen, each in large type:
   - **Keys at the window:** count of `keydown` heard on `window` (capture phase) while `document.activeElement` is `body`; last event as `key / code / keyCode`.
   - **Keys in a field:** count of `keydown` heard while an input, textarea or the focusable box has focus; last event the same way, plus which element.
   - **Gamepad:** count of button presses and axis moves read from the Gamepad API; last as `button 14` or `axis 0 = -1.00`; and the connected pad's `id` and `mapping`.
4. A single-line text input holding the text `0123456789` and a `div` with `tabindex="0"` labelled as a focusable box. The page logs `selectionchange` on the input so that a caret that moves with no key event shows as its own line.
5. A log, newest first, capped at 60 lines, in monospace. One line per event, each starting with seconds since load to one decimal: `keydown`, `keyup`, `gamepadconnected`, `gamepaddisconnected`, gamepad button down and up, gamepad axis crossing ±0.5 (one line per crossing, not per frame), `focusin`, `selectionchange` on the input (with the new caret offset).
6. Two buttons: Copy log (writes the environment block and the whole log to the clipboard as text; falls back to selecting a read-only textarea when the clipboard API refuses) and Clear.

**Behaviour:**
- The page never calls `preventDefault` on a key event, so it reports what the platform does unaided.
- The Gamepad API is polled on `requestAnimationFrame` from page load, not only after `gamepadconnected` (some browsers fire that event only after the first button press, and some never). Polling stops while the document is hidden.
- Key repeat (`event.repeat`) does not add to the counters and logs as one line marked `repeat` at most once per held key.

**Pure logic (`pedalTestLogic.ts`), unit tested:**
- `describeKey(e: { key?: string; code?: string; keyCode?: number; repeat?: boolean })` → the `key / code / keyCode` text, with a visible placeholder for an empty or missing part.
- `keyBucket(activeTag: string, isFocusableBox: boolean)` → `'window' | 'field'`.
- `diffGamepad(prev, next)` → the list of edge events (button down, button up, axis crossing ±0.5 in either direction and back to rest) between two snapshots `{ buttons: boolean[]; axes: number[] }`; a first snapshot against `null` reports buttons already held.
- `appendLog(lines, line, cap = 60)` → newest first, capped.
- Tests cover: each function's ordinary case; an unnamed key (`key: 'Unidentified'`, `keyCode: 39`); a missing `code`; a held axis producing one line, not one per frame; return to rest; cap overflow.

**e2e (`engine-pedal-test-page.spec.ts`), modelled on `engine-melody-spike-page.spec.ts`:**
- The page loads at `/engine/pedal-test.html` signed out with no console error.
- Pressing ArrowRight with nothing focused raises "Keys at the window" to 1 and shows `ArrowRight / ArrowRight / 39`, and "Keys in a field" stays 0.
- Clicking the input then pressing ArrowLeft raises "Keys in a field" to 1 and logs a `selectionchange` line.
- With a stubbed `navigator.getGamepads` returning a pad whose button 14 goes down, the Gamepad counter reaches 1 and shows `button 14`.

**Done when:** the four gates pass; `frontend/dist/engine/pedal-test.html` exists after the build; the new e2e spec passes on headless Edge; a screenshot of the page at 768 by 1024 after the three e2e interactions is saved to `/Users/nico/.claude/state/musicforge-2026-12-30-pedal-test-page/page-768.png` and the implementer has looked at it and confirms blocks 1 to 3 are on screen without scrolling.
