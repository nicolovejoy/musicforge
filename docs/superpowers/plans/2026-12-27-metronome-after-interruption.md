# The metronome sounds again after an interruption, and a tap on the tempo opens the panel

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a phone call, Siri, a lock or an app switch on an iPad or iPhone, the metronome clicks again without a reload. A tap on the tempo number of the small control opens the metronome panel.

**Architecture:** `frontend/src/lib/metronomeEngine.ts` owns one `AudioContext` and a 25 ms `setTimeout` scheduler. It resumes the context only when its state reads `suspended` (`ensureContext`, `resume`). iOS Safari sets the state to `interrupted` after an interruption, which the engine never resumes, so `start()` and the scheduler run against a frozen clock and nothing sounds. The fix treats every state but `running` and `closed` as resumable, retries from the scheduler while playing, and restarts the measure at the context's current time once it runs again. The tap is a pure decision in `frontend/src/components/metronomeControlLogic.ts`, called from the readout's pointer-up in `MetronomeFloatingControl` (`frontend/src/components/Metronome.tsx`).

**Tech Stack:** TypeScript, React, Vitest.

**Spec:** none in the repo. The ask (2026-12-27): "the metronome broke after several interruptions". Not reproduced on a device: no headless browser reports `interrupted`. Task 1's first test is the reproduction, with the fake context's state set to `interrupted`. The tap on the number was approved with the plan of 2026-12-27.

## Global Constraints

- No change to the metronome's look, copy or settings, and none to `metronomeReducer.ts` state shape.
- The engine's timing while the context runs is unchanged: the existing `MetronomeEngine timing evenness` tests pass untouched.
- A drag on the tempo number still changes the tempo and never opens the panel.
- No `cd` in Bash: absolute paths, `git -C <worktree>`, `npm --prefix <worktree>/frontend`. One literal command per Bash call, no shell variables or loops.
- Run `npm --prefix <worktree>/frontend ci` once before the first test run.
- Never start a browser that can make sound; no e2e spec is part of this plan. Never touch port 5173.
- Gates before each commit: the task's test files, the whole Vitest suite (`npm --prefix <worktree>/frontend test`), `npm --prefix <worktree>/frontend run lint`, `npm --prefix <worktree>/frontend run build`. Known failure on a laptop, not yours: `src/hooks/useIncludeStamp.import.test.tsx`.
- Commit message: one plain sentence saying what a person now sees or hears, no prefix, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

- A `resume()` that rejects (iOS refuses it while the interruption lasts) must not throw, must not leave an unhandled rejection, and must be tried again.
- The retry from the scheduler is limited in rate; it must not call `resume()` every 25 ms.
- Nothing is scheduled while the context is not running, and no burst of late clicks plays when it runs again.
- `destroy()` and `stop()` leave no timer and no retry behind.
- The readout keeps its keyboard behaviour (arrow keys) and gives focus back after a pointer interaction, as today.

---

### Task 1: The engine recovers from an interrupted audio context

**Files:**
- Modify: `frontend/src/lib/metronomeEngine.ts`
- Test: `frontend/src/lib/metronomeEngine.test.ts` (it already has a fake `AudioContext` with a settable `state`, and a `MetronomeEngine.resume` describe block to model on)

Test first. Write each test, see it fail for the stated reason, then implement.

- [ ] **Step 1: the reproduction.** With the fake context's state set to `interrupted` after a first `start()` and `stop()`, a second `start()` calls the context's `resume()`. Today it does not: this is the bug.
- [ ] **Step 2: `resume()`** (the public method) calls the context's `resume()` when the state is `interrupted`, as it does for `suspended`; it does nothing when the state is `running` or `closed`, and nothing before the first `start()`.
- [ ] **Step 3: one exported pure helper** `contextNeedsResume(state: string): boolean`, true for every state but `running` and `closed`. `ensureContext` and `resume()` both use it. The state is read as a string, because TypeScript's `AudioContextState` may not list `interrupted`.
- [ ] **Step 4: a rejected resume is swallowed.** Both call sites go through one private method that wraps the call as `Promise.resolve(ctx.resume()).catch(() => {})`. Test: a fake `resume` that returns a rejected promise causes no unhandled rejection and no throw from `start()`.
- [ ] **Step 5: the scheduler waits and retries.** While playing, a scheduler tick that finds the context not running schedules no click and fires no beat callback. It calls the context's `resume()` on the first such tick and then at most once per `RESUME_RETRY_MS = 1000` (exported constant, measured with `performance.now()`), for as long as the state stays not running. Test with fake timers: state goes `interrupted` mid-play; over 3 seconds no buffer source is created and `resume` is called 3 or 4 times, not 120.
- [ ] **Step 6: the measure restarts when the context runs again.** On the first tick that finds the context running after one or more ticks that found it not running, set `nextNoteTime` to the context's `currentTime` and the beat index to 0 before scheduling. Test: after the state returns to `running` with the fake `currentTime` moved far ahead, exactly one click is scheduled on that tick at the new `currentTime`, and the next beat callback reports beat 0 and `isDownbeat: true`.
- [ ] **Step 7: a starved scheduler does not burst.** If a tick finds `nextNoteTime` more than `LATE_RESYNC_S = 2` seconds behind the context's `currentTime` (the timer was frozen while the context kept running, as after an app switch), it restarts the measure the same way instead of scheduling every missed beat. Test: jump the fake `currentTime` ahead by 30 seconds between ticks at 120 beats per minute; one click is scheduled, not 60. A tick 1 second late still schedules every missed beat, as today.
- [ ] **Step 8: `stop()` and `destroy()` clear the "was not running" memory and the retry clock**, so a later `start()` begins clean. Test: interrupt, stop, set the state to `running`, start: the first beat is scheduled at `currentTime` with no extra `resume` call.
- [ ] **Step 9: gates, then commit.**

### Task 2: A tap on the tempo number opens the panel

**Files:**
- Modify: `frontend/src/components/metronomeControlLogic.ts`
- Modify: `frontend/src/components/Metronome.tsx` (`MetronomeFloatingControl`, the readout's pointer handlers near lines 852 to 880)
- Test: `frontend/src/components/metronomeControlLogic.test.ts`
- Test: `frontend/src/components/MetronomeFloatingControl.test.tsx`

Test first.

- [ ] **Step 1: pure decision** `isReadoutTap(dx: number, dy: number, bpmChanged: boolean): boolean` in `metronomeControlLogic.ts`: true when the tempo did not change during the press and the pointer ended less than `BPM_DRAG_PX_PER_STEP` px from where it went down on both axes. Unit tests: (0, 0, false) true; (3, 3, false) true; (4, 0, false) false; (0, 4, false) false; (0, 0, true) false.
- [ ] **Step 2: wire it.** The drag record also keeps the start `clientY`. On pointer-up (not on pointer-cancel), after the drag is ended and the readout blurred as today, call `onExpand()` when `isReadoutTap` is true.
- [ ] **Step 3: component tests** in `MetronomeFloatingControl.test.tsx`, on the rendered control: a pointer-down and pointer-up at one point on the readout calls `onExpand` once; a pointer-down, a move of 40 px and a pointer-up changes the tempo and does not call `onExpand`; a pointer-down then pointer-cancel does not call `onExpand`; an arrow key on the focused readout still changes the tempo and does not call `onExpand`.
- [ ] **Step 4: the readout's accessible name is unchanged** (`METRONOME_CONTROL_COPY.readout`); no new copy.
- [ ] **Step 5: gates, then commit.**

## By-eye steps for the pull request

1. On an iPad in Safari, open https://www.musicforge.org, open any chart, start the metronome. Ask Siri the time, or lock the iPad for ten seconds and unlock. Pass: the clicks return by themselves within about two seconds, or at the latest on one tap of pause and play. Fail: silence until the page is reloaded.
2. Repeat step 1 five times in a row without reloading. Pass: it recovers every time.
3. With the small metronome control showing, tap the tempo number once. Pass: the metronome panel opens. Fail: nothing happens.
4. Hold the tempo number and slide right. Pass: the tempo rises and the panel stays closed.
