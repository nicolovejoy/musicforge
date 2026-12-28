# After an interruption, the tune plays again and the ball is back on the downbeat: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two things left out of the 2026-12-27 metronome fix (commit 2832c68, plan `docs/superpowers/plans/2026-12-27-metronome-after-interruption.md`): the melody player sounds again after a call, Siri, a lock or an app switch, and when the metronome's click restarts at beat one after an interruption, the beat count restarts with it, so the BarStock ball, its page following and the Groove Sync leader's playhead return to the downbeat.

**Architecture:**
- Melody (`frontend/src/engine/lilypond/melodyPlayer.ts`): `play()` resumes the context only when its state reads `suspended`. It will use the engine's exported `contextNeedsResume` and `RESUME_RETRY_MS` (from `frontend/src/lib/metronomeEngine.ts`, already exported, no new module). `play()` asks for a resume without awaiting it, and the look-ahead `tick` waits while the context is not running, asking again at most once per `RESUME_RETRY_MS`. iOS freezes the audio clock while the context is interrupted, so the tune picks up where it stopped once the context runs again.
- Beat count: the engine gains a `restarted` flag on the `BeatEvent` of the first beat after it restarts the measure on its own, mid-play: after an interruption, after a starved scheduler (`LATE_RESYNC_S`), and after a time-signature change. The hook passes it into the reducer's `BEAT` action. On a restarted beat the reducer rounds `totalBeatsPlayed` down to the bar line before counting the beat, and, while playing, bumps a new counter `realignments`. BarStock's leader effect adds `realignments` to its broadcast trigger, so followers get a fresh playhead from the realigned bar.
- Today the restart cannot be told apart from an ordinary downbeat: `Metronome.tsx` line 195 dispatches `{ type: 'BEAT', beat: event.beat }`, and `BeatEvent` is `{ beat, isDownbeat, isSubdivision }`. A beat-0 that arrives when the count is not on a bar line would also show it, but several existing component-test fakes fire beat 0 off the bar line (`BarstockViewer.paged.test.tsx`'s `beats()` helper restarts `i % 4` at 0 on every call), so the explicit flag is used instead of inferring it.

**Tech Stack:** TypeScript, React, Vitest 4 (fake timers also fake `performance.now()`, which the 2832c68 tests rely on).

**Spec:** none in the repo. The ask and the ruling are in the brief for this lane (2026-12-27), quoted in Global Constraints. No browser reports `interrupted` headless, so every test uses a fake context, as the 2832c68 tests do.

## What the code says that the brief did not

- The reducer is `frontend/src/components/metronomeReducer.ts` (not under `components/metronome/`). `BEAT` is at line 453.
- Line 590 is `START_PREVIEW`, not a time-signature change. `SET_TIME_SIGNATURE` (line 289) never touches `totalBeatsPlayed`, while the engine's `timeSignature` setter resets its beat index to 0. So a mid-play time-signature change does drift today, the same way. This plan flags that restart too (Task 2, Step 3); see Picks.

## Consumers of the beat count, and what each does at a realignment

1. `songMeasure` / `songBeatsPlayed` / `isCountingIn` / `countInBeatsRemaining` / `currentCountInBeat` (reducer helpers, lines 60 to 93, exposed by `useMetronome` in `frontend/src/components/Metronome.tsx` lines 342 to 349): all derive from `totalBeatsPlayed`; after the round-down they read the bar the click is restarting.
2. BarStock ball and page following (`frontend/src/components/BarstockViewer.tsx` lines 506 to 524, the beat-tick effect keyed on `metronome.totalBeatsPlayed`; `pagedMeasure` feeds `followMeasure`, which is the auto-scroll): when the count changes the effect re-runs and puts the ball on `startMeasure + songMeasure`, the bar it was in. When the round-down leaves the count unchanged (interrupted right after a bar's first beat), the effect does not re-run, and the ball is already right. A queued row-tap jump (`pagedJumpRef`) still lands on the next downbeat, since `isDownbeat` tests `songBeatsPlayed % beatsPerMeasure === 0`.
3. Count-in dots (`CountInOverlay`, fed from BarStock line 1324 and PDF viewer line 1626 via `isCountingIn` and `currentCountInBeat`): a restart during the count-in relights from the first dot of the count-in bar in progress.
4. Groove Sync leader broadcast (BarStock lines 602 to 668, `triggerChanged` / `leaderPlayhead` in `frontend/src/utils/grooveSyncLeaderPlayhead.ts`): today it writes only on start, stop, tempo, meter or a jump, so after an interruption the followers, who extrapolate from `originAt` on the wall clock, run ahead by the length of the interruption and the leader never corrects them. With `realignments` in the trigger, the effect writes a new playhead with `originMeasure` from the realigned `songMeasureRef` and `originAt` now (or projected, during a count-in).
5. Followers (`frontend/src/components/GrooveSyncFollower.tsx`, `computeCurrentMeasure` and `countInBeatsRemaining` in `frontend/src/utils/grooveSyncPlayhead.ts`; `barstockPagedPlayhead.ts`): no change. They read the leader's new playhead and jump to the leader's bar.
6. The PDF viewer and SongForge do not read the count beyond the count-in overlay, and do not broadcast a playhead.
7. The preview (`state.preview`, `previewDeadlineMs`): counted with the same `totalBeatsPlayed`; see Global Constraints and Task 2.

## Global Constraints

- **The owner's ruling (binding, verbatim):** "when the click restarts at beat one after an interruption, the beat count is realigned with it, so the BarStock ball, auto-scroll and the leader's playhead return to the downbeat."
- The count must not jump backwards past the count-in into a second count-in. Rounding down to a multiple of `beatsPerMeasure` never crosses `countInBeats`, which is itself a whole number of bars in the same meter.
- A tempo preview in progress must not be corrupted: a restarted beat during a preview rounds the count down like any other (the preview then ends on a bar line, never early), and it never bumps `realignments` (a preview is not a play session and must not trigger a Groove Sync write).
- The engine's timing while the context runs is unchanged: the existing `MetronomeEngine timing evenness` and `MetronomeEngine after an audio interruption` tests pass untouched.
- No new words on screen, no change to look or settings. "Chart Options" and "Chart Viewing Options" stay reserved.
- Worktree: `/Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers`, branch `web/audio-interruption-leftovers`. Work only there; never write to the main checkout `/Users/nico/src/musicforge`.
- No `cd` in Bash: absolute paths, `git -C /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers`, `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers/frontend ...`. One plain command per Bash call: no shell variables, no loops, no `&&` chains around git. Never `npm exec --`.
- If `frontend/node_modules` is missing in the worktree, run `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers/frontend ci` once, in the foreground.
- Focused test: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers/frontend test -- <path relative to frontend>`. Full: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers/frontend test`.
- Type check: `npx tsc -b /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers/frontend/tsconfig.json`. Lint: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers/frontend run lint` (errors fail; existing warnings are tolerated).
- Known failure on this laptop only, ignore: `src/hooks/useIncludeStamp.import.test.tsx`.
- Run every command in the foreground. No browser, no dev server, no e2e, never port 5173. No push, no merge, no deploy.
- Commit message: one plain sentence saying what changed for the person using the app, then a blank line and these two lines:

```
Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01Qbg5FvKpbpDt2hKgdA7Bpg
```

## Review Focus

- A resume that rejects or stays pending on the melody player must not throw out of `play()`, leave an unhandled rejection, or stop the retry. (Task 1, Step 1, third test.)
- `stop()` on the melody player while it waits for the context leaves no timer behind and a later `play()` starts clean. (Task 1, Step 1, fourth test.)
- A restarted beat during the count-in must keep the count-in (relight from its bar's first dot), and one in the song must never land back in the count-in. (Task 2, Step 1.)
- The leader must not write a playhead per beat: `realignments` moves only on a restarted beat while playing. (Task 2, Step 1 and Task 3, Step 1.)
- The `restarted` flag rides only on the first beat after the engine's own restart, never on the first beat after `start()`. (Task 2, Step 1, engine tests.)

---

### Task 1: The melody player plays again after an interruption

**Files:**
- Modify: `frontend/src/engine/lilypond/melodyPlayer.ts` (`play()` near line 163, `tick` near line 140, the closure's state near line 53)
- Test: `frontend/src/engine/lilypond/melodyPlayer.test.ts`

**Interfaces:**
- Consumes: `contextNeedsResume(state: string): boolean` and `RESUME_RETRY_MS` (1000) from `@/lib/metronomeEngine` (both already exported; `engine/lilypond` already imports through `@/`).
- Produces: nothing new for later tasks. `MelodyPlayer`'s type is unchanged.

- [ ] **Step 1: Write the failing tests.** In `melodyPlayer.test.ts`, widen the fake's state to `state: string = 'running';`, then add this block inside `describe('createMelodyPlayer', ...)`:

```ts
  describe('after an audio interruption (iOS reports interrupted)', () => {
    it('resumes an interrupted context on play', async () => {
      ctx.state = 'interrupted';
      const player = make();
      await player.play([note(MELODY, 0)], parts);
      expect(ctx.resumeCalls).toBe(1);
      expect(ctx.oscillators.length).toBe(1);
    });

    it('mid-play: waits with the clock frozen, asks to resume about once a second, then goes on', async () => {
      const player = make();
      await player.play([note(MELODY, 0), note(MELODY, 1), note(MELODY, 2)], parts);
      expect(ctx.oscillators.length).toBe(1);
      ctx.state = 'interrupted';
      const resume = vi.spyOn(ctx, 'resume').mockImplementation(() => Promise.reject(new Error('interrupted')));

      vi.advanceTimersByTime(3000); // the audio clock does not move while interrupted

      expect(resume.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(resume.mock.calls.length).toBeLessThanOrEqual(4);
      expect(ctx.oscillators.length).toBe(1);
      expect(player.playing).toBe(true);

      resume.mockRestore();
      ctx.state = 'running';
      advance(1);
      expect(ctx.oscillators.length).toBe(2);
      player.stop();
    });

    it('a rejected resume on play neither throws nor leaves an unhandled rejection', async () => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        ctx.state = 'interrupted';
        ctx.resume = () => Promise.reject(new Error('not allowed')) as never;
        const player = make();
        await expect(player.play([note(MELODY, 0)], parts)).resolves.toBeUndefined();
        for (let i = 0; i < 5; i++) await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
        expect(unhandled).not.toHaveBeenCalled();
        expect(ctx.oscillators.length).toBe(0);
        player.stop();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });

    it('stop while waiting leaves no retry behind', async () => {
      ctx.state = 'interrupted';
      const resume = vi.spyOn(ctx, 'resume').mockImplementation(() => Promise.reject(new Error('interrupted')));
      const player = make();
      await player.play([note(MELODY, 0)], parts);
      player.stop();
      resume.mockClear();
      vi.advanceTimersByTime(5000);
      expect(resume).not.toHaveBeenCalled();
      expect(player.playing).toBe(false);
    });
  });
```

- [ ] **Step 2: Run them and see them fail.**
Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers/frontend test -- src/engine/lilypond/melodyPlayer.test.ts`
Expected: the first fails (`resumeCalls` 0, not 1); the second fails on the resume count (0); the third fails with a rejected `play()`. The fourth may pass already; keep it.

- [ ] **Step 3: Implement.** In `melodyPlayer.ts`:
  - Import `contextNeedsResume, RESUME_RETRY_MS` from `@/lib/metronomeEngine`.
  - Add closure state `let lastResumeAt = -Infinity;` and one function `requestResume(audio: AudioContext): void` that sets `lastResumeAt = performance.now()` and calls `Promise.resolve(audio.resume()).catch(() => {})`. It is the only place `resume()` is called.
  - `play()`: replace `if (audio.state === 'suspended') await audio.resume();` with `if (contextNeedsResume(audio.state)) requestResume(audio);` (not awaited: an interrupted resume can stay pending for the length of the call, and `tick` does the waiting). Keep the `mine !== token` guard where it is.
  - `tick()`: after `current.timer = null;`, if `contextNeedsResume(audio.state)`: call `requestResume(audio)` when `performance.now() - lastResumeAt >= RESUME_RETRY_MS`, set `current.timer = setTimeout(() => tick(current, audio, partOfTrack), TICK_MS)`, and return. Nothing else in `tick` changes: once the context runs, the frozen clock means the tune goes on from where it stopped; if the clock did run on, the existing `noteSpan` skip already drops what is over.
  - `stop()`: also set `lastResumeAt = -Infinity`.
  - Update the file's header comment in one line: an interrupted or suspended context is waited for, as in `lib/metronomeEngine.ts`.

- [ ] **Step 4: Run the file and see it pass,** including the existing `resumes a suspended context on play`.
Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers/frontend test -- src/engine/lilypond/melodyPlayer.test.ts`
Expected: PASS, all tests.

- [ ] **Step 5: Commit.**

```
git -C /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers add frontend/src/engine/lilypond/melodyPlayer.ts frontend/src/engine/lilypond/melodyPlayer.test.ts
```
```
git -C /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers commit -m "The melody player plays again after a call, Siri, a lock or an app switch, from where the tune stopped." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01Qbg5FvKpbpDt2hKgdA7Bpg"
```

### Task 2: The engine flags its own restart and the reducer realigns the count

**Files:**
- Modify: `frontend/src/lib/metronomeEngine.ts` (`BeatEvent` line 88; `timeSignature` setter near line 285; `start()`, `stop()`; `scheduleNotes()` resync block and beat callback near lines 470 and 515)
- Modify: `frontend/src/components/metronomeReducer.ts` (`MetronomeState` near line 24, `createInitialState` near line 231, the `BEAT` action type line 262, `case 'BEAT'` line 453)
- Modify: `frontend/src/components/Metronome.tsx` (the hook's `MetronomeState` interface near line 84, `onBeat` dispatch line 196, the returned object near line 344)
- Test: `frontend/src/lib/metronomeEngine.test.ts`, `frontend/src/components/metronomeReducer.test.ts`

**Interfaces:**
- Produces:
  - `BeatEvent.restarted?: boolean` — true only on the first beat the engine schedules after restarting the measure by itself mid-play.
  - Reducer action `{ type: 'BEAT'; beat: number; restarted?: boolean }`.
  - `export function realignedBeatCount(totalBeatsPlayed: number, beatsPerMeasure: number): number` in `metronomeReducer.ts`: `Math.floor(total / max(n, 1)) * max(n, 1)`.
  - Reducer state `realignments: number` (initial 0), and the hook's return field `realignments?: number` (optional in the hook's interface so the 31 test doubles that build a full `MetronomeState` literal still type-check).

- [ ] **Step 1: Write the failing tests.**

In `metronomeEngine.test.ts`, inside `describe('MetronomeEngine after an audio interruption', ...)`:

```ts
  it('flags the first beat after an interruption as restarted, and only that beat', () => {
    const engine = startEngine();
    const events: { beat: number; restarted?: boolean }[] = [];
    engine.onBeat = (e) => events.push({ beat: e.beat, restarted: e.restarted });
    play(1.2);
    expect(events.every((e) => !e.restarted)).toBe(true);
    mockCtx.state = 'interrupted';
    play(2);
    const before = events.length;
    mockCtx.state = 'running';
    mockCtx.currentTime = 100;
    vi.advanceTimersByTime(30);
    play(1);
    const after = events.slice(before);
    expect(after[0]).toEqual({ beat: 0, restarted: true });
    expect(after.slice(1).every((e) => !e.restarted)).toBe(true);
    engine.stop();
  });

  it('a starved scheduler flags its restart too; a late tick under the threshold does not', () => {
    const engine = startEngine();
    const events: { beat: number; restarted?: boolean }[] = [];
    engine.onBeat = (e) => events.push({ beat: e.beat, restarted: e.restarted });
    play(1);
    mockCtx.currentTime += 1;
    vi.advanceTimersByTime(25);
    vi.advanceTimersByTime(0);
    expect(events.some((e) => e.restarted)).toBe(false);
    mockCtx.currentTime += 30;
    vi.advanceTimersByTime(25);
    vi.advanceTimersByTime(0);
    expect(events[events.length - 1]).toEqual({ beat: 0, restarted: true });
    engine.stop();
  });

  it('a time-signature change mid-play flags the restarted beat; the first beat after start() is not flagged', () => {
    const engine = new MetronomeEngine();
    engine.bpm = 120;
    const events: { beat: number; restarted?: boolean }[] = [];
    engine.onBeat = (e) => events.push({ beat: e.beat, restarted: e.restarted });
    engine.start();
    vi.advanceTimersByTime(0);
    expect(events[0]).toEqual({ beat: 0, restarted: false });
    play(1.2);
    const before = events.length;
    engine.timeSignature = '3/4';
    play(1);
    const firstNew = events.slice(before).find((e) => e.restarted);
    expect(firstNew).toEqual({ beat: 0, restarted: true });
    expect(events.slice(before).filter((e) => e.restarted)).toHaveLength(1);
    engine.stop();
  });
```

(If the first beat's `restarted` is emitted as `undefined` rather than `false`, change that one expectation to `!events[0].restarted`; the engine should emit a boolean.)

In `metronomeReducer.test.ts`, add `realignedBeatCount` to the import and a new describe after `describe('BEAT', ...)`:

```ts
describe('BEAT after the engine restarts the measure (interruption realignment)', () => {
  const playing = (over: Partial<MetronomeState> = {}) =>
    dispatch(createInitialState({ timeSignature: '4/4', ...over }), { type: 'START' });
  const beatsFrom = (state: MetronomeState, beats: number[]) =>
    beats.reduce((s, beat) => dispatch(s, { type: 'BEAT', beat }), state);

  it('realignedBeatCount rounds down to the bar line', () => {
    expect(realignedBeatCount(0, 4)).toBe(0);
    expect(realignedBeatCount(6, 4)).toBe(4);
    expect(realignedBeatCount(8, 4)).toBe(8);
    expect(realignedBeatCount(5, 3)).toBe(3);
    expect(realignedBeatCount(5, 0)).toBe(5);
  });

  it('mid-bar: the restarted beat is beat one of the bar in progress, and the ball stays on that bar', () => {
    let state = beatsFrom(playing(), [0, 1, 2, 3, 0, 1]); // bar 2, two beats in
    expect(songMeasure(state)).toBe(1);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    expect(state.totalBeatsPlayed).toBe(5);
    expect(songMeasure(state)).toBe(1);
    state = beatsFrom(state, [1, 2, 3]);
    expect(state.totalBeatsPlayed).toBe(8);
    state = beatsFrom(state, [0]);
    expect(songMeasure(state)).toBe(2);
  });

  it('on a bar line the count goes on as usual', () => {
    let state = beatsFrom(playing(), [0, 1, 2, 3]);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    expect(state.totalBeatsPlayed).toBe(5);
  });

  it('during the count-in: relights from the first dot of the count-in bar in progress, still counting in', () => {
    let state = beatsFrom(playing({ countInBars: 2 }), [0, 1, 2, 3, 0, 1]);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    expect(isCountingIn(state)).toBe(true);
    expect(currentCountInBeat(state)).toBe(4);
    expect(countInBeatsRemaining(state)).toBe(3);
  });

  it('in the song never lands back in the count-in', () => {
    let state = beatsFrom(playing({ countInBars: 1 }), [0, 1, 2, 3, 0, 1]);
    expect(isCountingIn(state)).toBe(false);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    expect(isCountingIn(state)).toBe(false);
    expect(songBeatsPlayed(state)).toBe(1);
  });

  it('bumps realignments while playing, on every restarted beat, even on a bar line', () => {
    let state = beatsFrom(playing(), [0, 1, 2, 3]);
    expect(state.realignments).toBe(0);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    expect(state.realignments).toBe(1);
    state = beatsFrom(state, [1, 2]);
    expect(state.realignments).toBe(1);
  });

  it('a preview: rounds down, never bumps realignments, and still finishes after its full count', () => {
    let state = dispatchWithEffects(createInitialState(), {
      type: 'START_PREVIEW', measures: 2, audio: true, visual: false, bpm: 132, timeSignature: '3/4',
    }).state;
    state = beatsFrom(state, [0, 1, 2, 0]);
    state = dispatch(state, { type: 'BEAT', beat: 0, restarted: true });
    expect(state.totalBeatsPlayed).toBe(4);
    expect(state.realignments).toBe(0);
    state = beatsFrom(state, [1]);
    expect(state.preview?.finished).toBe(false);
    const last = dispatchWithEffects(state, { type: 'BEAT', beat: 2 });
    expect(last.state.preview?.finished).toBe(true);
  });

  it('a beat without the flag never realigns', () => {
    let state = beatsFrom(playing(), [0, 1]);
    state = dispatch(state, { type: 'BEAT', beat: 0 });
    expect(state.totalBeatsPlayed).toBe(3);
  });
});
```

(`dispatchWithEffects` is the file's existing helper; check its name near the top of the file and use it.)

- [ ] **Step 2: Run both files and see them fail.**
Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers/frontend test -- src/lib/metronomeEngine.test.ts src/components/metronomeReducer.test.ts`
Expected: FAIL — `restarted` is undefined on every event; `realignedBeatCount` is not exported; `realignments` is undefined; the mid-bar count reads 7, not 5.

- [ ] **Step 3: Implement the engine flag.** In `metronomeEngine.ts`: add `restarted?: boolean` to `BeatEvent` with a one-line comment (the first beat after the engine restarted the measure by itself mid-play: an interruption, a starved scheduler, a time-signature change). Add `private restartPending = false;`. Set it true in the `scheduleNotes` resync block (beside `this.currentBeatIndex = 0;`) and in the `timeSignature` setter when `this._isPlaying` (after the same-value early return). Set it false in `start()`, `stop()` and `destroy()`. In the scheduling loop, read it into a `const restarted` for the beat being scheduled, clear it, and pass `restarted` in the `_onBeat` payload (always a boolean).

- [ ] **Step 4: Implement the reducer.** Add `realignments: number` to `MetronomeState` (doc comment: restarted beats counted while playing; a Groove Sync broadcast trigger, never reset), `realignments: 0` in `createInitialState`, `restarted?: boolean` on the `BEAT` action, and export `realignedBeatCount`. In `case 'BEAT'`: `const base = action.restarted ? realignedBeatCount(state.totalBeatsPlayed, beatsPerMeasure(state)) : state.totalBeatsPlayed;` then `totalBeatsPlayed = base + 1`, and `realignments: action.restarted && state.isPlaying ? state.realignments + 1 : state.realignments` in `next`. The preview check below is unchanged.

- [ ] **Step 5: Wire the hook.** In `Metronome.tsx`: dispatch `{ type: 'BEAT', beat: event.beat, restarted: event.restarted === true }`; add `realignments?: number` to the hook's `MetronomeState` interface (doc comment: why it is optional) and `realignments: state.realignments` to the returned object.

- [ ] **Step 6: Run the two files, then the metronome and BarStock specs, and see them pass.**
Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers/frontend test -- src/lib/metronomeEngine.test.ts src/components/metronomeReducer.test.ts src/components/Metronome src/components/BarstockViewer src/utils/grooveSyncLeaderPlayhead.test.ts`
Expected: PASS. If an existing test fails because its fake engine fires beats that a real engine would not, report it rather than loosening the reducer.

- [ ] **Step 7: Commit.**

```
git -C /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers add frontend/src/lib/metronomeEngine.ts frontend/src/lib/metronomeEngine.test.ts frontend/src/components/metronomeReducer.ts frontend/src/components/metronomeReducer.test.ts frontend/src/components/Metronome.tsx
```
```
git -C /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers commit -m "When the metronome's click starts again at beat one after an interruption or a time-signature change, the beat count starts that bar again with it." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01Qbg5FvKpbpDt2hKgdA7Bpg"
```

### Task 3: The BarStock ball and the leader's playhead follow the realignment

**Files:**
- Modify: `frontend/src/utils/grooveSyncLeaderPlayhead.ts` (`LeaderPlayheadTrigger`, `triggerChanged`)
- Modify: `frontend/src/components/BarstockViewer.tsx` (the trigger object near line 641, the effect's dependency list near line 668)
- Test: `frontend/src/utils/grooveSyncLeaderPlayhead.test.ts`, `frontend/src/components/BarstockViewer.paged.test.tsx`, `frontend/src/components/BarstockViewer.grooveSyncLeader.test.tsx`

**Interfaces:**
- Consumes: `BeatEvent.restarted`, the hook's `realignments` (Task 2).
- Produces: `LeaderPlayheadTrigger.realignments?: number`; `triggerChanged` compares `(prev.realignments ?? 0) !== (next.realignments ?? 0)`.

- [ ] **Step 1: Write the failing tests.**

In `grooveSyncLeaderPlayhead.test.ts`, inside `describe('triggerChanged (#186 A4)', ...)`:

```ts
  it('fires when the metronome realigned after an interruption, and treats a missing count as 0', () => {
    expect(triggerChanged(t({ realignments: 0 }), t({ realignments: 1 }))).toBe(true);
    expect(triggerChanged(t(), t({ realignments: 0 }))).toBe(false);
    expect(triggerChanged(t({ realignments: 2 }), t({ realignments: 2 }))).toBe(false);
  });
```

In `BarstockViewer.paged.test.tsx`: give the fake engine's local `Beat` type `restarted?: boolean`, and change `fireBeat` to `fireBeat(beat: number, restarted = false) { this.cb?.({ beat, isDownbeat: beat === 0, isSubdivision: false, restarted }); }`. Then add to `describe('BarstockViewer paged mode: metronome dot', ...)`:

```ts
  it('after an interruption the click restarts at beat one and the dot stays on the bar it was in, then moves on at that bar\'s end', async () => {
    renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4' });
    await play();
    const fire = async (beat: number, restarted = false) => {
      await act(async () => { fake.engines[0].fireBeat(beat, restarted); await Promise.resolve(); });
    };
    for (const b of [0, 1, 2, 3, 0, 1]) await fire(b);
    expect(dot()!.parentElement).toBe(rowAt(1));
    await fire(0, true); // the restart: beat one of bar 2 again
    await fire(1);
    await fire(2);
    expect(dot()!.parentElement).toBe(rowAt(1)); // without the realignment it is already on row 2
    await fire(3);
    await fire(0);
    expect(dot()!.parentElement).toBe(rowAt(2));
  });
```

In `BarstockViewer.grooveSyncLeader.test.tsx`: add a hoisted override, `const metronomeOver = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));`, make the mock `useMetronome: () => ({ ...playingMetronome(), ...metronomeOver.value })`, reset `metronomeOver.value = {}` in the first describe's `beforeEach`, and add:

```ts
  it('a realignment after an interruption sends the playing playhead again; a plain rerender does not', async () => {
    const view = render(viewer());
    await waitFor(() => expect(grooveSync.updatePlayhead).toHaveBeenCalledTimes(1));
    grooveSync.updatePlayhead.mockClear();

    view.rerender(viewer());
    expect(grooveSync.updatePlayhead).not.toHaveBeenCalled();

    metronomeOver.value = { realignments: 1 };
    view.rerender(viewer());
    await waitFor(() => expect(grooveSync.updatePlayhead).toHaveBeenCalledTimes(1));
    expect(playheadCalls()[0][0]).toMatchObject({ playing: true, bpm: 120, beatsPerMeasure: 4 });
  });
```

- [ ] **Step 2: Run the three files and see them fail.**
Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers/frontend test -- src/utils/grooveSyncLeaderPlayhead.test.ts src/components/BarstockViewer.paged.test.tsx src/components/BarstockViewer.grooveSyncLeader.test.tsx`
Expected: FAIL — `triggerChanged` ignores `realignments`; no second playhead goes out. The paged dot test should already pass after Task 2 (it is the mount-site proof of Task 2's wiring through `Metronome.tsx`); if it fails, Task 2's hook wiring is wrong.

- [ ] **Step 3: Implement.** Add `realignments?: number` to `LeaderPlayheadTrigger` (doc comment: restarted beats while playing; a realignment re-anchors the followers, whose wall-clock extrapolation ran on through the interruption) and the comparison to `triggerChanged`. In `BarstockViewer.tsx`, add `realignments: metronome.realignments ?? 0` to the trigger object and `metronome.realignments` to the effect's dependency list. Update the block comment above the effect: the trigger set now includes a realignment.

- [ ] **Step 4: Run the three files and see them pass.**
Run: the command in Step 2.
Expected: PASS.

- [ ] **Step 5: Commit.**

```
git -C /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers add frontend/src/utils/grooveSyncLeaderPlayhead.ts frontend/src/utils/grooveSyncLeaderPlayhead.test.ts frontend/src/components/BarstockViewer.tsx frontend/src/components/BarstockViewer.paged.test.tsx frontend/src/components/BarstockViewer.grooveSyncLeader.test.tsx
```
```
git -C /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers commit -m "After an interruption a Groove Sync leader's band follows the ball back to the bar the leader's click restarted." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01Qbg5FvKpbpDt2hKgdA7Bpg"
```

### Task 4: Gates

**Files:** none changed unless a gate fails.

- [ ] **Step 1: Full test suite.**
Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers/frontend test`
Expected: PASS, except `src/hooks/useIncludeStamp.import.test.tsx` (laptop only).

- [ ] **Step 2: Lint.**
Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers/frontend run lint`
Expected: no errors.

- [ ] **Step 3: Type check.**
Run: `npx tsc -b /Users/nico/src/musicforge/.claude/worktrees/audio-interruption-leftovers/frontend/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 4: If a gate needed a fix, commit it** with a one-sentence message and the two trailer lines. Do not push.

## By-eye steps

Melody playback ships only on the spike page, https://www.musicforge.org/engine/melody-spike.html (nothing in the app links to it). These run after the branch is merged and deployed.

1. On an iPhone or iPad in Safari, open https://www.musicforge.org/engine/melody-spike.html, pick any song and key, tap Prepare, then Play. While the tune plays, ask Siri the time (or lock the device for ten seconds and unlock). Pass: within about two seconds of Siri closing, the tune sounds again from about where it stopped. Fail: silence while the page still shows it playing.
2. On the same page, with the tune stopped, lock the device for ten seconds, unlock, and tap Play. Pass: the tune plays from its start. Fail: silence.
3. On an iPad in Safari, open https://www.musicforge.org, open a BarStock chart (one that shows chord rows with a ball, not a PDF page; this plan names no title), set the metronome count-in to off, and start the metronome. Let it run into the second bar, then lock the iPad for ten seconds mid-bar and unlock. Pass: when the click returns its first click is the accented one, and the ball returns to the start of the bar the click restarted in and moves on at the end of that bar, as it does in any other bar. Fail: the ball moves to the next row in the middle of the click's bar.
4. Same chart, count-in set to one bar. Start, and lock the iPad during the count-in. Pass: on unlock the count-in dots start again from the first dot and the ball starts on the first bar after them. Fail: the ball starts before the count-in dots finish, or the dots go round twice after the song had started.
5. Same chart, metronome playing, change the time signature in the metronome panel mid-bar. Pass: the ball stays on its bar and moves on at the next accented click.
6. Two devices in one Groove Sync session: the leader on an iPad plays the BarStock chart, a follower watches. Lock the leader's iPad for twenty seconds, then unlock. Pass: within about two seconds of the leader's click returning, the follower's ball jumps back to the leader's bar. Fail: the follower's ball stays bars ahead of the leader's.

## Picks made in this plan

1. **Round the count down to the bar line, not up.** The restarted beat counts as beat one of the bar in progress, so the ball stays on the bar it was on. Down can never leave a count-in early and never re-enters one; up could cut a count-in short by a bar. Cost if wrong: the ball replays the bar the interruption cut, one bar behind a player who kept playing through the silence.
2. **An explicit `restarted` flag from the engine, not inferred from a beat 0 off the bar line.** Inference needs no engine change but would misfire on test fakes that fire beat 0 off the bar line and on beats already queued under the old meter. Cost if wrong: one optional field on `BeatEvent` and one on the action.
3. **The time-signature restart is flagged too.** The brief's "line 590 resets already" is the preview start; a mid-play meter change drifts the same way, and the flag covers it for three lines. Cost if wrong: on a mid-play meter change the count rounds down in the new meter (the ball may move back one bar if the past bars no longer divide evenly), and a leader writes twice (meter, then realignment).
4. **The leader re-broadcasts on every restarted beat while playing, even when the count did not change.** The followers' extrapolation ran on through the interruption whether or not the count moved. Cost if wrong: one extra playhead write per interruption.
5. **`realignments` is optional on the hook's interface** so the 31 test files that build a full `MetronomeState` literal need no edit. Cost if wrong: a consumer that forgets `?? 0` reads undefined; only `BarstockViewer` reads it.
6. **The melody player waits and goes on from where it stopped,** rather than stopping playback, and `play()` no longer awaits `resume()`. Waiting matches the metronome, needs no new words, and lets the frozen iOS audio clock carry the tune on. Cost if wrong: on a desktop the first note can start up to 50 ms later than today, and a tune interrupted for a long time resumes mid-phrase instead of from the start (Stop, then Play, starts over).
7. **Reuse the engine's exported `contextNeedsResume` and `RESUME_RETRY_MS`** from `@/lib/metronomeEngine` rather than a new shared module. Cost if wrong: the spike page's bundle imports the engine module (tree-shaken to the two exports).
8. **A preview rounds down like play but bumps no counter.** It then ends on a bar line, never early; a long interruption ends it by its existing watchdog anyway. Cost if wrong: a preview cut by an interruption plays up to one bar more than asked.
