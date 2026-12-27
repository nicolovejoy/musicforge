# Plan: the "Changing key to …" line stays until the new drawing is in

Issue: https://github.com/nicolovejoy/musicforge/issues/55. No separate spec; the issue's Wanted line is the spec: "A status line that stays long enough to read, and stays for as long as the work it describes is going on."

## What happens today (checked on main at 2832c68)

A key pick in Chart Options runs `onUpdateRenditionWithCapsule` in `frontend/src/components/PDFViewer.tsx` (near line 1199). It shows the capsule "Changing key to A (concert G)" and at the same moment arms a timer of `KEY_CHANGE_CAPSULE_MS` (1000 ms, `frontend/src/utils/keyChangeCapsuleLogic.ts`) that hides it, then awaits `onUpdateRendition(patch)`, which resolves when the new drawing is in (or rejects when it fails). On a small tablet an engrave takes 5 to 10 seconds, and on a phone or small tablet Chart Options closes on the tap, so after one second nothing on screen says the app is working.

## Rulings made for this build

- The words do not change. The capsule reads "Changing key to …" for its whole life.
- The floor stays 1000 ms: a key change that is drawn at once looks exactly as it does today.
- A failed render hides the capsule the same way a finished one does. Showing the failure is a separate decision, not in this build.
- The chart-open capsule ("Concert F — G for trumpet", 2000 ms) is not changed.

## Global Constraints

- All work in the worktree `/Users/nico/src/musicforge/.claude/worktrees/key-capsule-stays`, branch `key-capsule-stays`. No `cd` in Bash: absolute paths, `git -C`, `npm --prefix <worktree>/frontend`. One literal command per Bash call, no shell variables or loops.
- Never touch port 5173. No dev server and no browser run is needed for this plan.
- Pure logic goes in `keyChangeCapsuleLogic.ts`; `PDFViewer.tsx` stays a thin caller.
- `KEY_CHANGE_CAPSULE_MS` stays 1000 and `CHART_OPEN_CAPSULE_MS` stays 2000. No reader-facing words change.
- The capsule component `KeyChangeCapsule.tsx` is not changed.
- A newer capsule (a second key pick, or the chart-open capsule of the next song) is never hidden by an older pick's render settling.
- Gates before each commit: the focused test while iterating (`npm --prefix <worktree>/frontend test -- <file>`), the full `npm --prefix <worktree>/frontend test` once, `npm --prefix <worktree>/frontend run lint`, and the typecheck `<worktree>/frontend/node_modules/.bin/tsc -b <worktree>/frontend`. Known failure to ignore on a laptop: `frontend/src/hooks/useIncludeStamp.import.test.tsx`.
- Commit messages are one plain sentence saying what a person sees, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Task 1: a pure helper says how long the capsule still has to show

Files: `frontend/src/utils/keyChangeCapsuleLogic.ts`, `frontend/src/utils/keyChangeCapsuleLogic.test.ts`.

Add, test first:

```ts
/**
 * How long the key-change capsule still has to show once the new drawing
 * has settled: the rest of its floor, or nothing when the work outlasted it.
 */
export function keyChangeCapsuleRemainingMs(
  shownAtMs: number,
  settledAtMs: number,
  floorMs: number = KEY_CHANGE_CAPSULE_MS,
): number {
  return Math.max(0, floorMs - (settledAtMs - shownAtMs));
}
```

Tests (in the existing `describe('keyChangeCapsuleLabel (#389)')` file, a new `describe('keyChangeCapsuleRemainingMs')`):

- settled at once (shown 5000, settled 5000) → 1000
- settled after 300 ms → 700
- settled exactly at the floor → 0
- settled after 8000 ms → 0
- a clock that went backwards (settled before shown) → never more than the floor: assert the result for shown 5000, settled 4000 is 1000 (clamp: use `Math.min(floorMs, …)` around the value so it cannot exceed the floor; add that clamp to the code above)
- a custom floor of 2000, settled after 500 → 1500

Rename the existing test `shows for one second` to `shows for at least one second`; it still asserts 1000. Update the doc comment on `KEY_CHANGE_CAPSULE_MS`: it is the shortest time the capsule shows; the capsule stays until the new drawing is in.

Done when: the focused test, full suite, lint and typecheck pass; one commit.

## Task 2: the viewer hides the capsule when the drawing settles, never before the floor

Files: `frontend/src/components/PDFViewer.tsx`, new `frontend/src/components/PDFViewer.keyChangeCapsule.test.tsx`.

Code, in `onUpdateRenditionWithCapsule`:

1. Add a ref beside `keyChangeTimerRef` (near line 191): `const keyChangePickRef = useRef(0);` with a one-line comment: each capsule shown takes the next number, so an older pick's render settling cannot hide a newer capsule.
2. When the key-change capsule is shown: clear any pending timer as today, `setKeyChangeLabel(label)`, take `const pick = ++keyChangePickRef.current` and `const shownAt = Date.now()`. Do NOT arm the hide timer here any more.
3. The chart-open capsule's microtask (near line 277) also bumps `keyChangePickRef.current` when it shows its label, so a settle from the previous song's pick cannot hide it. Its own 2000 ms timer is unchanged.
4. Wrap the await: `try { await onUpdateRendition(patch); } finally { … }`. In `finally`, only when this call showed a capsule and `keyChangePickRef.current === pick`: clear any pending timer, then `keyChangeTimerRef.current = setTimeout(() => setKeyChangeLabel(null), keyChangeCapsuleRemainingMs(shownAt, Date.now()))`. The rejection still propagates to the caller exactly as today (no catch).
5. The unmount cleanup at line 192 already clears the timer; additionally bump `keyChangePickRef.current` in that cleanup so a settle after unmount arms nothing. Mind the StrictMode note in the comment above the chart-open effect (the unmount-only cleanup also runs in the dev double-invoke): a bump there is harmless because picks only compare for equality with a value taken later.
6. Update the `#396` comment above the callback: the capsule stays until the render settles, with the floor.

Tests, new `PDFViewer.keyChangeCapsule.test.tsx`. Find how an existing PDFViewer test file mounts the viewer with an `onUpdateRendition` prop and reaches a key pick (start from `PDFViewer.driveLilypond.test.tsx` and whichever test already exercises `onUpdateRendition` or the capsule; reuse its mocks, do not invent a new mounting scheme). Use fake timers and a deferred promise for `onUpdateRendition`. Assert what the person sees (the capsule text `Changing key to …` present or absent), not refs:

1. slow render: pick a key; advance 5000 ms; the capsule is still shown; resolve the render; it is gone (after flushing timers by 0 ms).
2. fast render: pick a key; resolve at once; after 500 ms the capsule is still shown; after 1000 ms total it is gone.
3. failed render: pick a key; advance 3000 ms; reject the render; the capsule is gone; the rejection reaches the caller as it does today (no unhandled rejection noise in the test output).
4. second pick during the first render: pick key A (deferred 1), then key B (deferred 2); resolve deferred 1; the capsule still shows key B's words after 2000 ms more; resolve deferred 2; it is gone.

If the viewer cannot be driven to a key pick in a unit test without mounting Chart Options for real, say so in the report and drive the callback through the lightest existing seam the other PDFViewer tests use (a mocked `ChartOptionsModal` that exposes `onUpdateRendition` is acceptable if another test file already mocks it that way); if no such seam exists, stop and report NEEDS_CONTEXT.

Done when: the four tests pass with pristine output, the existing PDFViewer and capsule tests still pass, full suite, lint and typecheck pass; one commit.
