# Groove Sync follower: one load state, one load at a time (#1073, steps 1 and 2)

**Platform:** Web.

**Spec:** issue #1073, the comment "Investigated 2026-11-23" (https://github.com/nicolovejoy/musicforge/issues/1073). It holds the three confirmed faults, the ruling and the approved order of work. This plan covers steps 1 and 2 of that order. Steps 3 to 6 (the leader's single writer, the playhead counter, the edges, the two-client tests) are not in this plan.

**The rule (Nico, 2026-11-23):** a follower sees the same chart, the same rendition and, for a paged PDF, the same page as the leader. BarStock followers keep turning their own pages, Hide lyrics stays personal unless the leader set it on the chart, and Page 2 mode stays.

## Context

`frontend/src/components/GrooveSyncFollower.tsx` holds the follower's PDF view as six loose pieces: `pdfUrl`, `pdfUrlRef`, `shownPdfKey`, `isLoading`, `error` (with `errorTone`), `loadedSongKeyRef`, `failedSongKeyRef`. The PDF load effect (about lines 626 to 824) starts a load per load key (`songKey = followerLoadKey(currentSong, followerChart)`) and marks a superseded load with a closure flag `stale`. Three faults are disagreements among those pieces:

1. A shown, leader goes to B and back to A before B loads: stuck on "Loading chart..." (A is skipped as loaded; B's superseded load never clears `isLoading`).
2. B fails to load: A's pages stay up beside B's error under B's title.
3. That error survives the return to A.

Three failing tests reproduce them: `frontend/src/components/GrooveSyncFollower.raceRepro.test.tsx` (untracked in the worktree; it fails by design until Task 2).

Superseded loads also run to the end, so quick song changes queue engraves on the follower's device.

## Design

One reducer state replaces the six pieces. What is on screen is a pure function of that state and the key the leader is sharing now ("wanted"), which the component computes on every render and never stores. A document is drawn only when its key equals the wanted key.

At most one load runs. While one runs, no other starts; when it settles, the load for the key wanted at that moment starts, if it still needs one. Keys the leader passed through in between are never requested. `renderChart` is not changed.

Kept on purpose: a failed key is not retried until another document has loaded (as today); the loaded document is held while another loads, so going back to it shows it at once.

Known cost: one load at a time means a load that never settles would block every later load. The download and the Drive reads have no deadline, so the follower sets a ceiling of 120 s (a load still wanted then fails with "Failed to load PDF") and frees the slot 30 s after a load is superseded (`FOLLOWER_LOAD_CEILING_MS`, `FOLLOWER_SUPERSEDED_GRACE_MS` in `followerLoadLogic.ts`). A follower whose load hangs therefore waits up to 30 s for the chart the leader moved on to.

## Global Constraints

- Web only. No backend change, no change to `frontend/src/services/renderChart.ts`, no change to what the leader writes.
- File tools only, absolute paths, no `cd` in Bash. Run frontend commands with `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/987-layout-phase-3/frontend ...` (for example `npm --prefix <frontend> test -- src/utils/followerLoadLogic.test.ts`). One literal command per Bash call: no shell variables, no loops.
- Never use port 5173. No browser is needed for this plan.
- Gates before each commit: the touched test files pass, `npm --prefix <frontend> run lint` passes, and the TypeScript build passes (`npm --prefix <frontend> run build`, or the project's `tsc -b` script if `package.json` has one).
- Known failure to ignore: `frontend/src/hooks/useIncludeStamp.import.test.tsx` fails on this laptop only.
- Extract-and-test pattern: pure logic lives in a `*Logic.ts` file with its own test; the component is a thin shell.
- Reader-facing text does not change: "Loading chart...", the error panel and its tones stay as they are.
- Chrome over a chart stays translucent; this plan changes no styling.
- Commit messages start with `Web:` and say what a person sees. End each with the two attribution lines:
  `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` and
  `Claude-Session: https://claude.ai/code/session_01Qbg5FxSzWB5LM2HgypRJbW`
- Do not push, do not open a PR, do not touch `lilypond-data`.

## Task 1: the pure load state

**Files:** create `frontend/src/utils/followerLoadLogic.ts` and `frontend/src/utils/followerLoadLogic.test.ts`. Touch nothing else.

Write the tests first, watch them fail, then add the module. The module, verbatim:

```ts
// The Groove Sync follower's PDF load state (#1073). One state, and what is on
// screen is a pure function of it and the key the leader is sharing now
// ("wanted"). A document is drawn only when its key is the wanted key.

export type FollowerLoadTone = 'danger' | 'notice';

export interface FollowerLoadState {
  /** Key of the one load in flight, or null. No load starts while this is set. */
  running: string | null;
  /** The last document that loaded, held while another loads. */
  doc: { key: string; url: string } | null;
  /** The last failure. Forgotten when a document loads. */
  failure: { key: string; text: string; tone: FollowerLoadTone } | null;
}

export const initialFollowerLoadState: FollowerLoadState = { running: null, doc: null, failure: null };

export type FollowerLoadAction =
  | { type: 'started'; key: string }
  | { type: 'loaded'; key: string; url: string }
  | { type: 'failed'; key: string; text: string; tone: FollowerLoadTone }
  /** The load for `key` settled after the leader moved on; its result was thrown away. */
  | { type: 'superseded'; key: string }
  /** The viewer could not read the document at `url`. */
  | { type: 'docFailed'; url: string; text: string }
  /** Take the document off screen and forget it and any failure. */
  | { type: 'dropped' };

function settle(state: FollowerLoadState, key: string): string | null {
  return state.running === key ? null : state.running;
}

export function followerLoadReducer(state: FollowerLoadState, action: FollowerLoadAction): FollowerLoadState {
  switch (action.type) {
    case 'started':
      return { ...state, running: action.key };
    case 'loaded':
      return { running: settle(state, action.key), doc: { key: action.key, url: action.url }, failure: null };
    case 'failed':
      return { ...state, running: settle(state, action.key), failure: { key: action.key, text: action.text, tone: action.tone } };
    case 'superseded':
      return { ...state, running: settle(state, action.key) };
    case 'docFailed':
      if (state.doc?.url !== action.url) return state;
      return { ...state, failure: { key: state.doc.key, text: action.text, tone: 'danger' } };
    case 'dropped':
      if (state.doc === null && state.failure === null) return state;
      return { ...state, doc: null, failure: null };
  }
}

export interface FollowerLoadView {
  /** The document to draw, or null. */
  docUrl: string | null;
  loading: boolean;
  error: { text: string; tone: FollowerLoadTone } | null;
}

const NOTHING: FollowerLoadView = { docUrl: null, loading: false, error: null };

/** What the follower shows. `wanted` is the load key of the chart the leader
 *  is sharing when that chart is drawn from a PDF, and null otherwise. */
export function followerLoadView(state: FollowerLoadState, wanted: string | null): FollowerLoadView {
  if (wanted === null) return NOTHING;
  if (state.failure?.key === wanted) {
    return { docUrl: null, loading: false, error: { text: state.failure.text, tone: state.failure.tone } };
  }
  if (state.doc?.key === wanted) return { docUrl: state.doc.url, loading: false, error: null };
  return { docUrl: null, loading: true, error: null };
}

/** The key to start loading now, or null. One load at a time: nothing starts
 *  while one runs, and a key that loaded or failed is not asked for again. */
export function nextFollowerLoad(state: FollowerLoadState, wanted: string | null): string | null {
  if (wanted === null || state.running !== null) return null;
  if (state.doc?.key === wanted || state.failure?.key === wanted) return null;
  return wanted;
}
```

Tests to write (each as its own `it`, driving the reducer through action sequences and asserting `followerLoadView` and `nextFollowerLoad`):

1. Initial state, wanted A: view is loading, next load is A. Wanted null: view is nothing, next load is null.
2. `started A`, `loaded A url-a`, wanted A: draws `url-a`, not loading, no error, next load null.
3. Fault 1. A loaded; `started B`; wanted goes back to A: view draws `url-a`, not loading. Then `superseded B`: `running` is null, view unchanged, next load null.
4. Fault 2. A loaded; `started B`; `failed B "render failed" danger`; wanted B: `docUrl` is null, error text "render failed", not loading.
5. Fault 3. Same state as 4, wanted A: draws `url-a`, error is null.
6. One at a time. A loaded; `started B`; wanted C: view loading, next load null. After `superseded B`: next load is C.
7. A loaded; `started B`; `loaded B url-b`; wanted A: view loading (A's document was replaced), next load A.
8. A failed key is not asked for again: `started B`, `failed B`, wanted B: next load null. After `started C`, `loaded C url-c`, wanted B: next load B (the failure was forgotten).
9. `docFailed` with the held document's url, wanted A: error with tone `danger`, `docUrl` null. `docFailed` with another url: state is the same object.
10. `dropped` with a document held and a load running: doc and failure null, `running` kept. `dropped` on the initial state returns the same object.
11. A settle for a key that is not running leaves `running` alone: `started B`, `superseded A`: `running` is B.
12. The 'notice' tone passes through `failed` to the view.

Commit: `Web: the Groove Sync follower's load state as one pure reducer (#1073)`.

## Task 2: the follower draws from the reducer, one load at a time

**Files:** `frontend/src/components/GrooveSyncFollower.tsx`; rename `frontend/src/components/GrooveSyncFollower.raceRepro.test.tsx` to `frontend/src/components/GrooveSyncFollower.loadRace.test.tsx` (it is untracked: move it, then add it); `frontend/src/components/GrooveSyncFollower.test.tsx` only where an existing test pinned the old behaviour; `docs/GROOVE_SYNC.md` (one short paragraph).

Start by running the three repro tests and confirming all three fail.

**What changes in the component**

1. Remove `pdfUrl`, `pdfUrlRef`, `shownPdfKey`, `isLoading`, `error`, `errorTone`, `loadedSongKeyRef`, `failedSongKeyRef`. Add `const [load, dispatchLoad] = useReducer(followerLoadReducer, initialFollowerLoadState)`.
2. Compute on every render, never store: `wantedKey` is `songKey` when the chart is drawn from a PDF by this effect, and null otherwise. It is null in exactly the cases where today's load effect returns before loading: no `songKey`, no song, no `instrument`, `useNativeBarstock`, `followerKind` of `pending` or `not-held`, or `derivedPending`. Then `const view = followerLoadView(load, wantedKey)`.
3. Every read of the old pieces in the render and in other effects reads `view` instead: `pdfUrl` becomes `view.docUrl`, `isLoading` becomes `view.loading`, `error` and `errorTone` become `view.error?.text` and `view.error?.tone`. `ownCopyShown`'s PDF branch becomes `view.docUrl !== null`. `Document`'s `onLoadError` dispatches `{ type: 'docFailed', url, text: err.message }` with the url it was given.
4. The cases that call `dropShownPdf()` today (native BarStock; `pending` or `not-held`, which also resets `recordedSongKeyRef`) dispatch `{ type: 'dropped' }` and keep their other effects. `derivedPending` drops nothing, as today.
5. The load effect starts a load only when `nextFollowerLoad(load, wantedKey)` equals the current render's `wantedKey` (it is that key or null). It dispatches `started` with the key and reads the song, the resolution and the Drive functions from the existing refs at that moment, as today.
6. A load no longer closes over a `stale` flag set by the effect's cleanup, because the effect now re-runs whenever the state changes. Keep a `wantedKeyRef` updated on every render and a `mountedRef` cleared on unmount. Where today's code checks `stale`, check `!mountedRef.current || wantedKeyRef.current !== key`. Every one of today's stale branches keeps its cleanup (`takePdfLoadTiming`, `releaseOwnedUrl`, `URL.revokeObjectURL`) and then dispatches `{ type: 'superseded', key }` when still mounted. A superseded load that throws records no error and sends no failure beacon, as today, and dispatches `superseded`.
7. A load that is still wanted dispatches `loaded` (then `recordFollowedView` and `setScale(calculateOptimalScale())`, as `showPdf` does today) or `failed` with the same text and tone today's code sets, and keeps the `trackPdfLoadFailed` beacon logic unchanged.
8. Blob URLs: revoke a document's url when it leaves the state, and on unmount. One effect keyed on `load.doc?.url` whose cleanup revokes that url does both. Nothing else revokes the held document.
9. The three PDF paths (hosted through `renderChart`, the Drive LilyPond render, the uploaded Drive PDF) all go through the same start, superseded, loaded and failed handling.

**Tests**

- The three renamed repro tests pass unchanged, except: update the file's header comment (they are regression tests now, not a repro), and in the first test add an assertion that the document on screen after the return is A's (`data-file` equals the first blob url, `blob:mock-1`).
- Add to that file, "one load at a time": A shown; B's load held open; the leader goes to C, then D; assert `api.generatePDF` has been called twice (A and B). Resolve B: assert the third call is for D's title and no call was ever made for C's title, and that D's document ends on screen.
- Add: A shown, B held open, the leader goes to a song the follower does not hold or back to A, then unmount before B settles; resolving B afterwards throws nothing and revokes B's blob url.
- Run the whole of `GrooveSyncFollower.test.tsx` and every other `GrooveSyncFollower.*.test.tsx`. A test that fails because it pinned one of the three faults or the old concurrent loading is updated to the rule and listed in the report with the reason. A test that fails for any other reason means the change is wrong: fix the component, not the test.

**Docs:** in `docs/GROOVE_SYNC.md`, add a short paragraph on the follower's load state (one reducer in `followerLoadLogic.ts`, a document is drawn only for the wanted key, one load at a time, latest wins). Do not rewrite the rest of the file.

Commit: `Web: a Groove Sync follower no longer sticks on "Loading chart..." or shows the wrong chart when the leader goes forward and back (#1073)`.

## Not in this plan

The page debounce that names no song, the automatic share that sends page 0, the listener error, the 15-minute cleanup, a leader's reload, the playhead, the emulator test, and any abort signal through `renderChart`.

## For Nico, after the merge

A two-device smoke of forward and back while the follower's chart is still engraving; the PR body carries the steps.
