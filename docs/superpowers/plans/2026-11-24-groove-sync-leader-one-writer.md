# Groove Sync leader: one writer, and the playhead carries the song counter (#1073, steps 3 and 4)

**Platform:** Web.

**Spec:** issue #1073 (https://github.com/nicolovejoy/musicforge/issues/1073), the comment "Investigated 2026-11-23" (the faults found by reading, the ruling, the approved order of work) and the test-audit comment (tests 2 and 4 are this plan's tests (a) and (b)). Steps 1 and 2 (the follower's load state) are merged (#1076). This plan covers step 3 (the leader: one writer) and step 4 (the playhead carries that counter). Steps 5 and 6 are later PRs.

**The rule (Nico, 2026-11-23):** a follower sees the same chart, the same rendition and, for a paged PDF, the same page as the leader. BarStock followers keep turning their own pages, Hide lyrics stays personal unless the leader set it on the chart, and Page 2 mode stays.

## Context: the faults, checked against the code

All four were confirmed by reading on 2026-11-24 (none reproduced by a test yet; Tasks 4 to 6 write the tests first).

1. **The page write names no song. Confirmed, and wider than the issue says.** `GrooveSyncContext.syncPage` (`frontend/src/contexts/GrooveSyncContext.tsx:470-483`) arms a 100 ms timer that writes dotted `currentSong.currentPage`, `pageCount`, `visiblePages` (`frontend/src/services/grooveSyncService.ts:633-648`). Nothing cancels it on a song change: `shareSong` (`GrooveSyncContext.tsx:379-436`) never touches `syncPageTimerRef`, the timer outlives the viewer's unmount, and `PDFViewer`'s page effect (`frontend/src/components/PDFViewer.tsx:968-980`) is gated on `numPages > 0`, so after the reset on a new `pdfUrl` (`PDFViewer.tsx:395-401`) it neither re-arms nor cancels. A page turn followed by a song change inside 100 ms therefore lands the old page and count on the new song.
   - Sharper case the issue does not name: the share effect (`PDFViewer.tsx:1000-1036`) runs in the same commit as the one where `pdfUrl` and `metadata` change together (`frontend/src/hooks/songViewerReducer.ts:584-586`, `879-881`; App mounts one unkeyed `PDFViewer`, `frontend/src/App.tsx:1540-1542`), while `numPages` still holds the old document's count (the reset's `setNumPages(0)` lands one render later). So **every** PDF to PDF song change in the same viewer first writes the new song with the old song's `pageCount` (`PDFViewer.tsx:1031`), with no page turn involved. It corrects 100 ms after the new document loads. A follower in Page 2 mode reads that count (`GrooveSyncFollower.tsx:316`, `computeIsWaitingForNextPage`).
   - PDF to BarStock: the pending timer survives the `PDFViewer` unmount and writes the PDF's page and count onto the BarStock song after `BarstockViewer`'s share (`BarstockViewer.tsx:660`).
2. **The automatic share sends page 0. Confirmed.** `PDFViewer.tsx:1028-1035` always sends `currentPage: 0`. A chart id that arrives late changes `chartWire` (`PDFViewer.tsx:1021-1023`), song identity includes the chart id (`frontend/src/utils/grooveSyncHelpers.ts:114-126`), so the context replaces `currentSong` (`grooveSyncService.ts:586-592`) at page 0 and re-stamps `songStartedAt`; followers also get the song-change banner and reload (that part follows from the #683 identity rule and is not changed here). The recreate after a failed `updateSong` (`GrooveSyncContext.tsx:405-412`) writes the same page-0 song through `setDoc` (`grooveSyncService.ts:542-558`).
3. **Four writers, three memos, no statement of what the doc holds. Confirmed.** Song share in each viewer (`PDFViewer.tsx:1000-1036` and `1050-1068`, `BarstockViewer.tsx:644-663` and `666-673`), the page debounce (`GrooveSyncContext.tsx:470-483`), the playhead (`BarstockViewer.tsx:526-585` through `GrooveSyncContext.tsx:490-496`), the heartbeat (`GrooveSyncContext.tsx:266-287`). Memos: `lastShareRef` in `PDFViewer.tsx:999`, `lastShareRef` in `BarstockViewer.tsx:643`, `lastSharedSongRef` in `GrooveSyncContext.tsx:376` (and the playhead trigger memo, `BarstockViewer.tsx:524`). The leader's stale-participant cleanup (`grooveSyncService.ts:404-412`) also writes the leader's doc, but only `participants.*`.
4. **A playing playhead survives BarStock, PDF, BarStock. Confirmed by reading.** The playhead trigger effect (`BarstockViewer.tsx:526-567`) has no cleanup and sends no clear on a mount with nothing to clear (`554-556`); the song-change clear skips the mount (`574-579`); the metronome is destroyed with the viewer (`frontend/src/components/Metronome.tsx:283-292`); a song change through `updateSong` never touches `playhead` (`grooveSyncService.ts:586-592`); a native-BarStock follower draws it (`GrooveSyncFollower.tsx:255`). So C's followers see A's moving dot. Same root, also found: closing a BarStock chart while playing leaves `playing: true` on the doc.

Nothing in the issue's account is contradicted by the code. `firestore.rules:175-181` lets the doc's leader write any field, so a new field needs no rules change.

## Design

**What the session doc holds** (the leader's per-leader doc, `groups/{groupId}/session/{leaderUid}`), as written by a leader on this build:

- `currentSong`: the whole map for what the leader's viewer shows now, page included, plus `songSeq`, a positive integer. `songSeq` starts at 1 when leading starts, goes up by 1 on every song change (a change of song identity: chart id + title + user-held, `isSameSharedSong`) and on every recreate, and is unchanged for a same-song change (a page turn, a key, octave, options or tempo change). For a PDF while the leader's document is still loading: `currentPage: 0` and no `pageCount`. For BarStock: `currentPage: 0`, no `pageCount`, as today.
- `songStartedAt`: stamped with every song change, never by a same-song change (as today).
- `playhead`: absent, or the leader's playhead for the song in `currentSong`, carrying the same `songSeq`. A song change write sets it (the new song's playhead) or deletes it, in the same write.
- `lastActivityAt`: stamped by every leader write and by the heartbeat.
- `participants`, `leaderId`, `leaderName`, `startedAt`: as today.

**The one writer** (`useLeaderWriter`, over the pure `grooveSyncLeaderWriterLogic.ts`). Viewers say what they show: `shareSong(groupId, song)` with the whole song state (page included, from a pure function of the viewer state), and `updatePlayhead(playhead, forSong)`. The writer alone decides what to write:

- *What:* it compares what it wants with what it last wrote (`written`) and issues one write: a `create` (setDoc, the whole doc) when nothing is known to be on the doc, a `song` write when the identity changed, an `update` for a same-song change, or nothing when they match. Every write carries `currentSong` whole, so a page can never ride on another song.
- *When (coalescing):* a create, a song change and any playhead change are issued at once (on a microtask, so one React commit's calls make one write). A same-song change waits in a fixed window of `LEADER_WRITE_WINDOW_MS` (100 ms, today's page debounce) from the first pending change; the window is not extended, so constant turning still writes every 100 ms. Whatever is wanted when a write is issued is what goes: latest wins.
- *Ordering:* writes are issued in order and not awaited (Firestore keeps one client's writes in order; awaiting an acknowledgement would stall a leader on a slow network). `written` is updated when a write is issued.
- *Failure and recreate:* a failed `song` or `update` write sets `written` to null and issues a `create` of the latest wanted state at once, if this client still leads that group. A failure of a write issued before the latest create, or in an earlier run, is ignored. A failed `create` is not retried by itself (the next change retries), so a permission error cannot loop. The menu's Share still awaits its create and sees its error, as today. A recreate resets `participants` and stamps `songStartedAt`, as today.
- *Stop:* Stop Sharing, or this client's doc vanishing (the reducer clears leading), stops the writer: the pending window is cancelled and the run is forgotten.
- *Heartbeat:* stays outside the writer. It writes only `participants.{uid}.*` and `lastActivityAt`, fields the writer's updates never touch (both stamp `lastActivityAt` with the server time, so their order does not matter). The page write's heartbeat piggyback is dropped.

**Version skew.** Old builds ignore `songSeq` on read (`parseSharedSong` and `parsePlayhead` copy only known fields), so:

- New leader, old follower: the follower reads the whole map as before and gets the right page with the right song. The playhead is deleted in every song-change write, so fault 4 is gone for old followers too. A counter-only change (A, B, A coalesced back to A) is not delivered to them, and there is nothing in it for them.
- Old leader, new follower: no `songSeq` anywhere. The follower treats an absent counter on both sides as a match and behaves exactly as today. Faults 1, 2 and 4 remain for that leader until it updates; a follower cannot repair them.
- A follower on this build draws a playhead only when `(playhead.songSeq ?? null) === (currentSong.songSeq ?? null)`; otherwise there is no playhead (no dot, no page turn by the dot). From a leader on this build a mismatch cannot happen (the playhead is written with or after its song in order); the check guards against anything else.
- A page needs no counter check: it travels inside the map that holds the counter. An old leader's dotted page write cannot be checked and behaves as today.
- One account leading from two devices on different builds writes one doc from two writers. That is broken today and stays out of scope.

## Global Constraints

- Web only. No backend change, no `firestore.rules` change (the leader may write any field, `firestore.rules:175-181`), no change to `frontend/src/services/renderChart.ts`.
- File tools only where possible, absolute paths, no `cd` in Bash, one literal command per Bash call (no shell variables, no loops). The frontend is `/Users/nico/src/musicforge/.claude/worktrees/987-layout-phase-3/frontend`. Run tests with `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/987-layout-phase-3/frontend test -- src/path/to/file.test.ts`, lint with `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/987-layout-phase-3/frontend run lint`, build with `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/987-layout-phase-3/frontend run build`.
- Gates before each commit: the touched test files pass, the whole unit suite passes (`npm --prefix ... test`), lint passes (CI blocks on it), the build passes. Known failure to ignore: `frontend/src/hooks/useIncludeStamp.import.test.tsx` fails on this laptop only.
- Never use port 5173. No browser is needed.
- Extract-and-test: pure logic in `*Logic.ts` with its own test, components and the context stay thin.
- Behaviour that must not change: a BarStock follower turns its own pages (the leader shares `currentPage: 0`); Hide lyrics is personal unless set on the chart (nothing here touches `params`); Page 2 mode stays (`computeFollowerPage`, `isWaitingForNextPage` unchanged); the follower load key (`buildFollowerSongKey`) does not include `songSeq`, so going back to a chart shows the held document at once.
- No reader-facing text changes.
- Commit messages start with `Web: `, say what a person sees, and end with `(#1073)`. End each with the two attribution lines your session gives; in this session they are `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_01Qbg5FxSzWB5LM2HgypRJbW`.
- Do not push, do not open a PR, do not touch `lilypond-data`.

## Rulings made while planning

Each is a decision the issue does not settle: what was chosen, why, and the cost if wrong.

1. **The counter is `songSeq` inside `currentSong`, and on `playhead`.** Inside the map, so the one field write that carries a page carries its song's counter; no rules change. Per run, from 1. If wrong: nothing breaks for old builds (ignored on read); renaming later is a parser change.
2. **Every leader write replaces `currentSong` whole.** No dotted merge, no dotted page write. Makes fault 1 impossible by construction and carries the real page through a rendition edit. Cost: slightly larger writes; a same-song rendition edit now writes the page too (the leader's own page, which is right).
3. **A song change sets or deletes the playhead in the same write.** Fixes fault 4 for every follower build. Cost: none known.
4. **Timing: song change, create and playhead at once; same-song changes in a fixed 100 ms window.** Keeps today's latencies (song share immediate, page debounce 100 ms) and keeps a playhead's server-stamped origin tight. Cost: quick paging through songs is one write per song, not coalesced; the follower's one-load-at-a-time (step 2) absorbs it.
5. **Writes are not awaited.** Firestore keeps one client's writes in order. Cost: `written` is optimistic; a failure is handled when it arrives (ruling 6).
6. **Failure: one recreate from the latest state, only for a failed update or song write issued after the latest create, only while still leading that group; a failed create is not retried by itself.** Avoids a write loop on permission-denied and a stale recreate. Cost: a create that failed once waits for the leader's next change.
7. **A PDF leader shares a new song as soon as it is on screen, with `currentPage: 0` and no `pageCount` until its own document's count is known** (the count counts only when `countedUrl === pdfUrl`). Followers start their own load a little earlier than waiting would allow, and no write can carry another document's count. Cost: one more write per song change.
8. **The page write's heartbeat piggyback is dropped.** Liveness comes from `lastActivityAt` on every leader write plus the 60 s heartbeat. Cost: the leader's own participant entry is refreshed only by the heartbeat, well inside the 2 min stale limit.
9. **Closing a BarStock chart while leading clears the playhead.** The metronome dies with the viewer, so the doc should not say playing. Behaviour change: followers' dot stops when the leader closes the chart.
10. **The context keeps the name `shareSong` for "this is what I show now" and drops `syncPage`; `updatePlayhead` gains `forSong`.** About thirty viewer test files mock `useGrooveSync` with `shareSong`; a rename would churn all of them for no behaviour. Cost: the name undersells what it does; its doc comment says it.
11. **`sharedSongEqual` and `playheadEqual` compare `songSeq`.** Otherwise the snapshot delivery gate swallows a counter-only change, and a follower holding A(1) would then ignore A(3)'s playhead.
12. **A late chart id stays a song change** (#683's identity rule): followers still get the banner and a reload; only the page is fixed. Changing identity is out of scope.
13. **The old writers are deleted in the last task** (`updateSong`, `syncPage`, `updatePlayhead` and `shareSong` in the service, `serializeSharedSongMerge`, `SHARED_SONG_FIELD_OWNER`), and the emulator test moves to the new function. Cost: the emulator test runs on CI if it cannot run on the laptop.

## Task 1: the song counter on the wire

**Files:** `frontend/src/services/grooveSyncService.ts`, `frontend/src/utils/grooveSyncHelpers.ts`, and their tests `frontend/src/services/grooveSyncService.test.ts`, `frontend/src/utils/grooveSyncHelpers.test.ts`. Touch nothing else.

Write the tests first and watch them fail.

**Changes**

1. `SharedSong` gains `songSeq?: number` with the doc comment: "The leader's song counter (#1073): a positive integer that changes with every song change in a session and not with a page turn or a rendition edit. Written by leaders since #1073; absent from an older leader. Never part of song identity or of the follower's load key."
2. `Playhead` gains `songSeq?: number`: "The `songSeq` of the song this playhead was written for (#1073). Absent from an older leader."
3. `SessionData.currentSong` gains `songSeq?: unknown`; `SessionData.playhead` gains `songSeq?: unknown`.
4. `parseSharedSong`: set `song.songSeq` only when `Number.isInteger(raw.songSeq) && raw.songSeq > 0`.
5. `parsePlayhead`: after the existing checks, add `songSeq` to the result only when it is a positive integer. A malformed `songSeq` leaves it off; it never rejects the playhead.
6. `serializeSharedSong`: `if (song.songSeq !== undefined) out.songSeq = song.songSeq;`. `serializePlayhead`: include `songSeq` when defined.
7. `SHARED_SONG_FIELD_OWNER`: add `songSeq: 'page'` (the merge, still in use until Task 4, then deleted in Task 7, never touches it).
8. `grooveSyncHelpers.ts`: export `sharedSongEqual` (it is module-private today) and add `(a.songSeq ?? null) === (b.songSeq ?? null)` to it; add `(aa.songSeq ?? null) === (bb.songSeq ?? null)` to `playheadEqual`. `sharedSongIdentity`, `isSameSharedSong` and `buildFollowerSongKey` do not change.

**Tests**

- `parseSharedSong` keeps `songSeq: 3`; drops `0`, `-1`, `1.5`, `'3'`; a map without it has no `songSeq` key.
- `parsePlayhead` keeps `songSeq: 2`; a playhead with `songSeq: 'x'` still parses, without the key.
- `serializeSharedSong` and `serializePlayhead` write it when present and omit the key when absent.
- `sessionContentEqual`: two sessions equal but for `currentSong.songSeq` are not equal; equal but for `playhead.songSeq` are not equal.
- `buildFollowerSongKey` is the same string for a song with and without `songSeq`; `isSameSharedSong` is true across different `songSeq`.

Commit: `Web: a Groove Sync session can name the song a page and a playhead belong to; older builds ignore it (#1073)`.

## Task 2: the leader's one writer, as pure logic

**Files:** create `frontend/src/utils/grooveSyncLeaderWriterLogic.ts` and `frontend/src/utils/grooveSyncLeaderWriterLogic.test.ts`. Touch nothing else. Depends on Task 1.

Write the tests first. The module:

```ts
// The Groove Sync leader's one writer (#1073, step 3). The leader's viewers say
// what they show (wantSong, wantPlayhead); this decides what to write so the
// session doc holds exactly that: the whole currentSong map, page included, in
// one field write; a song counter (songSeq) that changes with every song
// change; the playhead set or deleted in the same write as a song change.
import type { Playhead, SharedSong } from '@/services/grooveSyncService';
import { isSameSharedSong, sharedSongEqual, sharedSongIdentity } from './grooveSyncHelpers';

/** A same-song change (a page turn, a rendition edit) waits at most this long,
 *  from the first pending change, so a burst of turns is one write. */
export const LEADER_WRITE_WINDOW_MS = 100;

export type LeaderWrite =
  /** setDoc: the whole session doc; songStartedAt stamped. */
  | { kind: 'create'; song: SharedSong; playhead: Playhead | null }
  /** updateDoc, another song: currentSong whole, songStartedAt stamped, playhead set (null: deleted). */
  | { kind: 'song'; song: SharedSong; playhead: Playhead | null }
  /** updateDoc, the same song: each part written whole, or left as it is ('keep'). */
  | { kind: 'update'; song: SharedSong | 'keep'; playhead: Playhead | null | 'keep' };

/** A write with the run it belongs to and its number in that run. */
export interface IssuedLeaderWrite { run: number; n: number; write: LeaderWrite }

export interface LeaderWriterState {
  leading: boolean;
  /** Goes up each time leading starts; a result from an older run is ignored. */
  run: number;
  /** What the leader's viewer shows now, page included. Never carries songSeq. */
  wanted: SharedSong | null;
  /** The playhead the viewer wants, and the identity (sharedSongIdentity) of the song it was made for. */
  playheadIntent: { song: string; playhead: Playhead | null } | null;
  /** A playhead intent not yet written. */
  playheadDirty: boolean;
  /** The song this client last wrote, with its songSeq; null: the next write creates the doc. */
  written: SharedSong | null;
  /** The last songSeq used in this run. */
  seq: number;
  /** Writes issued in this run. */
  issued: number;
  /** The number of the latest create issued in this run, 0 if none. */
  lastCreate: number;
}

export const initialLeaderWriterState: LeaderWriterState = {
  leading: false, run: 0, wanted: null, playheadIntent: null, playheadDirty: false,
  written: null, seq: 0, issued: 0, lastCreate: 0,
};

export type LeaderWriterAction =
  | { type: 'started' }
  | { type: 'stopped' }
  | { type: 'wantSong'; song: SharedSong }
  | { type: 'wantPlayhead'; forSong: SharedSong; playhead: Playhead | null }
  | { type: 'issued'; issued: IssuedLeaderWrite }
  | { type: 'failed'; run: number; n: number };

export function leaderWriterReducer(state: LeaderWriterState, action: LeaderWriterAction): LeaderWriterState;
export function nextLeaderWrite(state: LeaderWriterState): IssuedLeaderWrite | null;
export function leaderWriteTiming(write: LeaderWrite): 'now' | 'window';
```

Behaviour (implement exactly):

- `started`: `{ ...initialLeaderWriterState, leading: true, run: state.run + 1 }`. `stopped`: `{ ...initialLeaderWriterState, run: state.run }`.
- `wantSong`: `wanted` is the song without its `songSeq` key (strip it; do not set it to undefined).
- `wantPlayhead`: `playheadIntent = { song: sharedSongIdentity(forSong), playhead }`, `playheadDirty = true`. Kept even when `forSong` is not the wanted song: a viewer's effects may say the playhead before the song in one commit.
- `nextLeaderWrite`: null when not leading or nothing is wanted. Let `intent` be `playheadIntent` when its `song` equals `sharedSongIdentity(wanted)`, else null; `n = issued + 1`.
  - `written` null: `create` with `song = { ...wanted, songSeq: seq + 1 }` and `playhead = intent ? { ...intent.playhead, songSeq: seq + 1 } : null` (a null intent playhead stays null).
  - `!isSameSharedSong(written, wanted)`: `song` write, same shape as `create`.
  - Same song: `song = { ...wanted, songSeq: written.songSeq }`; the song part is `'keep'` when `sharedSongEqual(written, song)`, else `song`; the playhead part is the intent's playhead stamped with that `songSeq` when `playheadDirty && intent`, else `'keep'`. Both `'keep'`: null.
- `issued` (ignored when `issued.run !== state.run`): `issued = n`. For `create` and `song`: `written = write.song`, `seq = write.song.songSeq`, `lastCreate = n` for a create, `playheadIntent` kept only if it is for `write.song`'s identity (else null), `playheadDirty = false`. For `update`: `written` replaced when the song part is not `'keep'`; `playheadDirty = false` when the playhead part is not `'keep'`.
- `failed`: ignored when not leading, when `run` differs, or when `n < lastCreate`; otherwise `written = null`.
- `leaderWriteTiming`: `'window'` for an `update` whose playhead part is `'keep'`, else `'now'`.

**Tests** (each its own `it`; `A` has 3 pages, `B` 2 pages, `C` is BarStock; build songs with a small helper):

1. Not leading: `nextLeaderWrite` is null. After `started` and `wantSong A p0 c3`: a `create`, `songSeq` 1, playhead null, timing `now`.
2. After issuing it, `wantSong` with the same state: null.
3. Same song on page 1: `update`, song part `A p1 c3` with `songSeq` 1, playhead `'keep'`, timing `window`.
4. `wantSong B`: a `song` write, `songSeq` 2, timing `now`.
5. Playhead for A (playing) issued while on A; then `wantSong B`: the song write's playhead is null (B's followers get it deleted).
6. `wantPlayhead(B, playing)` before `wantSong B`: B's song write carries it, stamped `songSeq` 2.
7. On A, `wantPlayhead(A, ph)`: `update` with song `'keep'` and the playhead stamped `songSeq` 1, timing `now`; issuing it and saying the same playhead again writes again (a fresh intent always writes).
8. On A, `wantPlayhead(B, ph)`: null.
9. Same song, octave 1: the update carries the whole song, `songSeq` unchanged.
10. `wantSong` with `songSeq: 9` on its input: the write's `songSeq` is the writer's own.
11. After the create, an `update` fails: next is a `create` of the latest wanted state with `songSeq` 2 and the matching playhead.
12. A failure of a write numbered below the latest create is ignored; a failure from before `stopped` then `started` is ignored; after `stopped` nothing is written.
13. A written; `wantSong B` then `wantSong A` with no write between: one `update` of A (or null if A is unchanged), never a write of B, no `songSeq` change.
14. Random sequences: a seeded generator (a small linear congruential function in the test file; add no dependency), 300 runs of 40 steps over: show a song (A, B or C; a page within its count; loaded or still loading), say a playhead (for a random one of the three songs, playing or null), flush. A flush takes `nextLeaderWrite`, dispatches `issued`, then fails it one time in ten (and always when the model doc does not exist and the write is not a create), else applies it to a model doc (`create` makes `{ currentSong, playhead }`; `song` replaces both; `update` replaces the parts that are not `'keep'`); a failure dispatches `failed`. After every step assert:
    - the model doc's playhead is null or has the doc's `songSeq`;
    - the doc's `pageCount` is absent or the page count of the doc's song;
    - after a successful flush, `nextLeaderWrite` is null and the doc's song without `songSeq` deep-equals `wanted`;
    - after a successful flush, when the intent is for the wanted song, the doc's playhead deep-equals the intent's playhead stamped with the doc's `songSeq`;
    - across successful writes that carry a song, `songSeq` changes exactly when the identity changed or the write was a create.

Commit: `Web: the Groove Sync leader decides what to write in one place, so a page can never land on another song (#1073)`.

## Task 3: one leader write function in the service

**Files:** `frontend/src/services/grooveSyncService.ts`, `frontend/src/services/grooveSyncService.test.ts`. Depends on Tasks 1 and 2.

Write the tests first.

**Add**

```ts
import type { LeaderWrite } from '@/utils/grooveSyncLeaderWriterLogic';

/** The `playhead` field value for a write: originAt is server-stamped for
 *  PLACEHOLDER_ORIGIN, written as-is otherwise (a count-in projection, #260). */
function playheadField(playhead: Playhead): Record<string, unknown>;

/** The updateDoc fields for a `song` or `update` write (#1073): lastActivityAt
 *  always; currentSong whole when written; songStartedAt for a song change;
 *  playhead set, or deleted for null, unless 'keep'. Exported for tests. */
export function leaderUpdateFields(write: Exclude<LeaderWrite, { kind: 'create' }>): Record<string, unknown>;

/** Every leader write to the session doc (#1073): the one function the leader's
 *  writer calls. A create is the setDoc shareSong does today, plus the playhead
 *  when there is one; the others are one updateDoc of leaderUpdateFields. */
export async function writeLeaderSession(groupId: string, leaderId: string, leaderName: string, write: LeaderWrite): Promise<void>;
```

- `playheadField` is the body of today's `updatePlayhead` field building, moved; `updatePlayhead` calls it (it stays until Task 7).
- The create's `setDoc` payload is today's `shareSong` payload (`grooveSyncService.ts:542-558`) with `currentSong: serializeSharedSong(write.song)` and, when `write.playhead` is not null, `playhead: playheadField(write.playhead)`.
- `song`: `{ currentSong, songStartedAt: serverTimestamp(), lastActivityAt: serverTimestamp(), playhead: write.playhead ? playheadField(write.playhead) : deleteField() }`.
- `update`: `{ lastActivityAt: serverTimestamp() }`, plus `currentSong` when the song part is not `'keep'`, plus `playhead` (field or `deleteField()`) when the playhead part is not `'keep'`. No dotted `currentSong.*` key, no `participants.*` key, no `songStartedAt`.

**Tests** (the file's existing `firebase/firestore` mock):

1. A create calls `setDoc` once on `groups/g1/session/leader1` with `currentSong.songSeq` 1, `songStartedAt` and `startedAt` `'SERVER_TS'`, the leader's participant entry, and no `playhead` key; with a playhead, `playhead.originAt` is `'SERVER_TS'` and `playhead.songSeq` is set.
2. A song write: `currentSong` whole, `songStartedAt` `'SERVER_TS'`, `playhead` `'DELETE_FIELD'` for null.
3. An update with only a song: keys are exactly `lastActivityAt` and `currentSong`. With only a playhead: exactly `lastActivityAt` and `playhead`. A playhead with a future `originAt` is written as-is.
4. No key of any update starts with `currentSong.` or `participants.`.
5. Add `writeLeaderSession` (one case per kind) to the existing "every leader write goes to the per-leader doc and no other (#1055)" table.

Commit: `Web: every Groove Sync leader write goes through one function that writes the whole song (#1073)`.

## Task 4: the context's one writer

**Files:** create `frontend/src/test/fakeSessionFirestore.ts` and `frontend/src/test/fakeSessionFirestore.test.ts`, create `frontend/src/contexts/useLeaderWriter.ts`, create `frontend/src/contexts/GrooveSyncContext.leaderWriter.test.tsx`; change `frontend/src/contexts/GrooveSyncContext.tsx`, `frontend/src/contexts/GrooveSyncContext.test.tsx`, `frontend/src/contexts/GrooveSyncContext.telemetry.test.tsx`, `frontend/src/contexts/GrooveSyncContext.currentDoc.test.tsx`. No viewer changes in this task. Depends on Tasks 1 to 3.

**Mount site.** `GrooveSyncProvider` is mounted once in `frontend/src/main.tsx:99`; `PDFViewer` (`App.tsx:1542`) and `BarstockViewer` (`App.tsx:1575`) call `shareSong`, `syncPage` and `updatePlayhead` from `useGrooveSync`. Their calls do not change in this task; what the context does with them does.

**The fake** (`fakeSessionFirestore.ts`): an in-memory Firestore for the session subcollection that applies writes, used as `vi.mock('firebase/firestore', async () => (await import('@/test/fakeSessionFirestore')).firestoreModule)` next to `vi.mock('../firebase', () => ({ db: {} }))` (or `'@/firebase'` from outside `contexts/`).

```ts
export interface FakeWrite { op: 'set' | 'update' | 'delete'; path: string; data?: Record<string, unknown>; failed?: true }
export const fakeFirestore: {
  /** Stored docs by path; timestamps are stored as { toDate } objects. */
  docs: Map<string, Record<string, unknown>>;
  /** Every write in the order it was made, with the data as sent (sentinels shown as 'SERVER_TS' and 'DELETE_FIELD'). */
  writes: FakeWrite[];
  /** The next write of this kind rejects (code 'unavailable') and is not applied. */
  rejectNext(op: 'set' | 'update'): void;
  /** Delete a doc as another client would, and deliver the snapshot. */
  removeDoc(path: string): void;
  reset(): void;
};
export const firestoreModule: { doc; collection; onSnapshot; setDoc; updateDoc; deleteDoc; deleteField; serverTimestamp; runTransaction };
```

Rules of the fake: `doc` and `collection` return `{ path }`. `serverTimestamp()` and `deleteField()` return sentinels; on apply, a timestamp becomes `{ toDate: () => <Date at write time> }` and a delete removes the key. `setDoc` stores the resolved data. `updateDoc` on a missing doc rejects with code `'not-found'` and applies nothing; otherwise each key is applied (a dotted key sets or deletes the nested field; a plain key replaces the whole value). `onSnapshot(collectionRef, next)` delivers the current direct children on a microtask, then again after every applied write under that path, as `{ docs: [{ id, data: () => copy }] }` (copy plain objects and arrays, keep `{ toDate }` objects as they are). `runTransaction` supports `get`, `update` and `delete` on the stored docs. Its own test covers: a dotted update, a whole-map update, a delete sentinel, an update on a missing doc rejecting, `rejectNext`, and a listener receiving each change.

**The writer hook** (`useLeaderWriter.ts`):

```ts
export interface LeaderWriter {
  /** A new run, then the create, issued now; resolves or rejects with it. */
  start(groupId: string, song: SharedSong): Promise<void>;
  /** What the leader's viewer shows now, page included. */
  want(song: SharedSong): void;
  /** The playhead for `forSong`. This task: `forSong` defaults to the wanted song. Task 6 makes it required. */
  wantPlayhead(playhead: Playhead | null, forSong?: SharedSong): void;
  /** For the `syncPage` shim only; removed in Task 5. */
  wanted(): SharedSong | null;
  /** Cancel the pending window and forget the run. Writes nothing. */
  stop(): void;
}
export function useLeaderWriter(
  leader: { uid: string; name: string } | null,
  isLeadingGroup: (groupId: string) => boolean,
): LeaderWriter;
```

- Identity-stable (one object for the provider's life). The writer state lives in a ref driven by `leaderWriterReducer`; nothing here re-renders. The leader and `isLeadingGroup` are read through refs updated on every render.
- After every `want` and `wantPlayhead`: take `nextLeaderWrite`; if null do nothing; if its timing is `now`, queue one microtask flush (at most one queued); if `window` and no timer is armed, arm one of `LEADER_WRITE_WINDOW_MS`. A timer is never re-armed by a later change.
- A flush clears the timer, takes `nextLeaderWrite`, dispatches `issued`, and calls `writeLeaderSession(groupId, uid, name, write)`. On rejection: log, dispatch `failed`; if the write was not a `create`, `written` is now null, the writer is still leading and `isLeadingGroup(groupId)` holds, queue a flush (the recreate).
- `start`: dispatch `started` and `wantSong`, then issue the create synchronously (not on a microtask) and return its promise; on rejection dispatch `failed` and rethrow.
- `stop`: clear the timer, dispatch `stopped`; a queued microtask finds nothing to write.

**The context** (`GrooveSyncContext.tsx`):

1. `const writer = useLeaderWriter(user && profile ? { uid: user.uid, name: profile.displayName } : null, (g) => stateRef.current.leadingGroupId === g)`.
2. `shareSong(groupId, song)`: read `stateRef.current.leadingGroupId`, not the render's state. Leading this group: `writer.want(song)` and return a resolved promise. Otherwise as today: clear following, dispatch `STARTED_LEADING`, `await writer.start(groupId, song)`, then the `groove_lead` telemetry unchanged. The doc comment on `shareSong` says: "What the leader shows now, page included: the whole song state. Coalesced; only a new session's create is awaited."
3. `syncPage(page, pageCount, visiblePages = 1)` becomes a shim: if leading and `writer.wanted()` is set, `writer.want({ ...wanted, currentPage: page, pageCount, visiblePages })`. Marked `@deprecated`, removed in Task 5.
4. `updatePlayhead(playhead, forSong?)`: if leading, `writer.wantPlayhead(playhead, forSong)`.
5. `stopSharing`: `writer.stop()` before the delete.
6. An effect: when `state.leadingGroupId` is null, `writer.stop()` (the doc vanished, or leading never started).
7. Remove `lastSharedSongRef`, `syncPageTimerRef` and the imports of `updateSong`, `syncPage`, `updatePlayhead` and `shareSong` from the service.

**Tests first** in `GrooveSyncContext.leaderWriter.test.tsx`: the real provider (`renderHook` with `GrooveSyncProvider`, auth and profile mocked as in `GrooveSyncContext.currentDoc.test.tsx`, profile groups `['group1']`) over the fake, fake timers. Run them on the unchanged context and confirm 1, 3, 6 and 7 fail.

1. **Issue test (a).** Lead on A (`currentPage: 0, pageCount: 3`); `syncPage(1, 3)`; advance 50 ms; `shareSong('group1', B with currentPage 0, pageCount 2)`; advance 200 ms. The doc holds B, `currentPage` 0, `pageCount` 2, `songSeq` 2; no write after B's carries `pageCount` 3.
2. Three `syncPage` calls inside 100 ms are one update, with the last page.
3. A song change is written before any timer advances (after a microtask), stamps `songStartedAt`, and deletes the playhead in the same write.
4. A, then B, then A: the doc ends on A with `songSeq` 3.
5. A same-song octave change keeps `songSeq` and `songStartedAt` and carries the page the leader is on.
6. `updatePlayhead(ph, A)` while on A writes at once with `songSeq` 1; a BarStock A with a playing playhead, then a PDF B, then a BarStock C: after each change the doc has no playhead (fault 4, the context half).
7. `fakeFirestore.rejectNext('update')`, then a page turn: the next write is a `set` of the latest state with the real page and `songSeq` 2.
8. `rejectNext('set')` on the start: `shareSong` rejects; nothing retries until the next `shareSong`, which creates.
9. Stop Sharing inside the window: no write after the delete.
10. The doc removed by another client (`removeDoc`): leading clears, the pending window writes nothing, and nothing recreates the doc.
11. Sharing the same state twice writes once.

**Existing tests**

- `GrooveSyncContext.test.tsx`: add `writeLeaderSession: vi.fn().mockResolvedValue(undefined)` to the service mock; delete the describe blocks "rendition-only re-share (rendition propagation review)" and "page and playhead writes" (their cases are now in tests 2, 3, 5 and 6 above and in Task 2's tests 3, 4, 7, 9). Everything else must pass unchanged.
- `GrooveSyncContext.telemetry.test.tsx`: add the same mock entry; all cases pass unchanged.
- `GrooveSyncContext.currentDoc.test.tsx`: the test "leading writes only the per-leader doc" keeps its op list (`set`, then four `update`, then `delete`) and its single path. Replace the bare op-list assertion with ops and paths together, in order.

Commit: `Web: a Groove Sync follower no longer gets the previous chart's page when the leader turns a page and changes song at once (#1073)`.

## Task 5: the PDF leader shares what is on screen

**Files:** create `frontend/src/utils/grooveSyncLeaderSongLogic.ts` and `frontend/src/utils/grooveSyncLeaderSongLogic.test.ts`; create `frontend/src/components/PDFViewer.grooveSyncLeader.test.tsx`; change `frontend/src/components/PDFViewer.tsx`, `frontend/src/contexts/GrooveSyncContext.tsx`, `frontend/src/contexts/useLeaderWriter.ts`, `frontend/src/contexts/GrooveSyncContext.leaderWriter.test.tsx`, `frontend/src/contexts/GrooveSyncContext.currentDoc.test.tsx`, `frontend/src/components/PDFViewer.grooveSyncShare.test.tsx`, `frontend/src/components/PDFViewer.grooveSyncUploaded.test.tsx`, `frontend/src/components/PDFViewer.splitView.test.tsx`. Depends on Task 4.

**Mount site.** `PDFViewer` is mounted in `App.tsx:1542`, unkeyed, so it stays mounted across PDF song changes. No prop changes; App passes the same props and does nothing new. The viewer calls `useGrooveSync().shareSong` (the context's writer); no callback goes to a parent.

**The pure function** (`grooveSyncLeaderSongLogic.ts`):

```ts
export interface PdfLeaderView {
  rendition: ChartRendition;
  source: 'standard' | 'pdf';
  wire: Pick<SharedSong, 'chartId' | 'version' | 'userHeld'>;
  layout: ChartLayout | undefined;
  /** The 1-indexed left page on screen. */
  page: number;
  /** Pages of the document on screen; 0 while it loads, or when the count belongs to another document. */
  pageCount: number;
  /** Pages the leader would show with no panel docked (#660 ruling 4). */
  broadcastPages: number;
}
/** What a PDF leader shares (#1073): the page pinned as today
 *  (pageForOrientation, 0-indexed); with no count yet, page 0 and no pageCount. */
export function pdfLeaderSong(v: PdfLeaderView): SharedSong;
```

It calls `encodeSharedSong(v.rendition, { source, currentPage, pageCount, visiblePageCount: broadcastPages, ...wire, layout })`, where `currentPage = pageCount > 0 ? pageForOrientation(page, pageCount, broadcastPages) - 1 : 0` (`pageForOrientation` from `@/components/pdfViewerLogic`).

Tests: page 2 of 3, one page per view: `currentPage` 1, `pageCount` 3, `visiblePages` 1. Count 0 on page 3: `currentPage` 0, no `pageCount` key. Two per view on page 3 of 3: `currentPage` 1. Layout, source `'pdf'` and the wire fields pass through. No `songSeq`.

**The viewer** (`PDFViewer.tsx`):

1. Remove `syncPage` from the `useGrooveSync` destructure and delete the page effect (`PDFViewer.tsx:968-980`); keep `broadcastPages`.
2. Replace `lastShareRef` and the share effect (`PDFViewer.tsx:999-1036`) with:

```ts
const leaderSong = useMemo(() => pdfLeaderSong({
  rendition: shareRendition, source: shareSource, wire: chartWire, layout: shareLayout,
  page: currentPage, pageCount: countedUrl === pdfUrl ? numPages : 0, broadcastPages,
}), [shareRendition, shareSource, chartWire, shareLayout, currentPage, countedUrl, pdfUrl, numPages, broadcastPages]);

useEffect(() => {
  if (!isLeading || !leadingGroupId || !viewCaps.grooveSyncShare || !metadata?.songTitle) return;
  shareSong(leadingGroupId, leaderSong).catch((err) => console.error('[GrooveSync] Failed to share song:', err));
}, [isLeading, leadingGroupId, viewCaps.grooveSyncShare, metadata?.songTitle, leaderSong, shareSong]);
```

   The comments that explained the old effects are rewritten to say this: the viewer says what it shows, the context's writer decides what to write. Keep the #987 and #660 notes that still apply (`drawnChartLayout`, the broadcast page count).
3. `handleShare` shares `leaderSong`.

**The context:** remove the `syncPage` shim from the type, the value and its deps; remove `wanted()` from `useLeaderWriter`. In `GrooveSyncContext.leaderWriter.test.tsx` and `GrooveSyncContext.currentDoc.test.tsx`, a page turn becomes `shareSong` of the same song with the new page.

**Tests first** in `PDFViewer.grooveSyncLeader.test.tsx`: the real `GrooveSyncProvider` around a real `PDFViewer`, over the fake. Mocks: `@/firebase`, `firebase/firestore` (the fake), `AuthContext` (`user: { uid: 'user1' }`), `UserProfileContext` (`profile: { displayName: 'Nico', instrument: 'piano', groups: ['g1'] }`, `loading: false`, plus the viewer's fields as in `PDFViewer.grooveSyncShare.test.tsx`), `GroupsContext` (`[{ id: 'g1', name: 'Test Band' }]`), `SetlistContext`, `StorageContext`, `api`, `usageBeacon`, `Metronome` and `react-pdf` as in that file, except the `Document` mock reports `numPages` from a map by `file` (`url-a`: 3, `url-b`: 2), asynchronously. Portrait viewport (`setViewport` as in `PDFViewer.splitView.test.tsx`), real timers, `waitFor`. Start leading through the share menu: click the first button named "Share with band", then the button "Test Band". Turn a page with a `keydown` of `ArrowRight` on `window`. Run on the unchanged viewer first and confirm tests 1 to 3 fail.

1. **Issue test (b).** A (`url-a`, 3 pages) on page 2; wait until the doc holds `currentPage` 1; rerender with B (`url-b`, 2 pages: new `pdfUrl`, `metadata` and `rendition` together, as App does); wait for B's count; rerender back to A (`url-a`). The ordered `currentSong` writes are: A p0 count 3 seq 1 (the create), A p1 count 3 seq 1, B p0 no count seq 2, B p0 count 2 seq 2, A p0 no count seq 3, A p0 count 3 seq 3. No write carries the other song's page count. The final doc is A, page 0, count 3, `songSeq` 3, no playhead.
2. **Fault 2, a late chart id.** Lead on A on page 2, then rerender with `chartId="neonscribe/a"`: the song write carries `currentPage` 1 and `pageCount` 3.
3. **Fault 2, the recreate.** Lead on A on page 2; `fakeFirestore.rejectNext('update')`; change the tempo through the `rendition` prop (same `pdfUrl`): the next write is a `set` with `currentPage` 1, the new tempo, `pageCount` 3.
4. A key change re-engraves: the leader goes back to page 1 and the doc follows, with no write carrying a count while the new document loads.

**Existing tests to update** (they asserted the removed `syncPage`; each now asserts the same fact on `shareSong`'s song):

- `PDFViewer.grooveSyncShare.test.tsx`: drop `syncPage` from the mock; the cases at lines 322-339 and 341-358 wait for a share whose song has `pageCount: 1`, and the octave case expects `currentPage: 0, pageCount: 1` after the regenerate. Every other assertion stays.
- `PDFViewer.grooveSyncUploaded.test.tsx` lines 275-293: "syncs its page" becomes a share with `currentPage: 0, pageCount: 1`.
- `PDFViewer.splitView.test.tsx` lines 191-192: delete the `syncPage` lines; the `visiblePages` 2 assertion on the share stays.
- Any other test that fails is a sign the change is wrong: fix the viewer, not the test.

Commit: `Web: Groove Sync followers stay on the leader's page when the leader's chart is re-shared, and never get another chart's page count (#1073)`.

## Task 6: BarStock leader and follower: the playhead carries the song counter (step 4)

**Files:** `frontend/src/utils/grooveSyncLeaderSongLogic.ts` (+ test), `frontend/src/components/BarstockViewer.tsx`, create `frontend/src/components/BarstockViewer.grooveSyncLeader.test.tsx`, `frontend/src/contexts/GrooveSyncContext.tsx`, `frontend/src/contexts/useLeaderWriter.ts`, `frontend/src/contexts/GrooveSyncContext.currentDoc.test.tsx`, `frontend/src/utils/grooveSyncHelpers.ts` (+ test), `frontend/src/components/GrooveSyncFollower.tsx`, `frontend/src/components/GrooveSyncFollower.test.tsx`. Depends on Task 5.

**Mount sites.** `BarstockViewer` is mounted in `App.tsx:1575`, unkeyed; no prop changes, App does nothing new. `GrooveSyncFollower` is mounted in `App.tsx:1747`; no prop changes. Both read the context only.

**Leader**

1. `barstockLeaderSong(rendition: ChartRendition, wire: Pick<SharedSong, 'chartId' | 'version' | 'userHeld'>): SharedSong` in `grooveSyncLeaderSongLogic.ts`: `encodeSharedSong(rendition, { source: 'barstock', currentPage: 0, pageCount: 0, ...wire })`. Test: `currentPage` 0, no `pageCount`, wire fields, no `songSeq`.
2. In `BarstockViewer.tsx`: `const leaderSong = useMemo(() => barstockLeaderSong(viewRendition, chartWire), [viewRendition, chartWire])`. Replace `lastShareRef` and the share effect (`BarstockViewer.tsx:643-663`) with one that calls `shareSong(leadingGroupId, leaderSong)` when leading, `canShare` and `songTitle` hold (same `.catch`). `handleShare` shares `leaderSong`.
3. Keep a `leaderSongRef` (assigned during render, as `songMeasureRef` is) and an `updatePlayheadRef`. The trigger effect calls `updatePlayhead(desired, leaderSongRef.current)`; the song-change clear calls `updatePlayhead(null, leaderSongRef.current)`. Neither effect's deps change.
4. Add an unmount effect: `useEffect(() => () => updatePlayheadRef.current(null, leaderSongRef.current), [])`. The context ignores it when not leading. Under StrictMode's dev double mount it writes one harmless delete.
5. Context: `updatePlayhead: (playhead: Playhead | null, forSong: SharedSong) => void`; `forSong` is required in the type and in `useLeaderWriter.wantPlayhead`. `GrooveSyncContext.currentDoc.test.tsx` passes `song('Blue Moon')`.

**Follower**

6. In `grooveSyncHelpers.ts`:

```ts
/** The playhead a follower may draw (#1073): the session's playhead only when
 *  it was written for the song now on the session (equal songSeq). Both absent,
 *  a leader on an older build, counts as equal. No song: none. */
export function followedPlayhead(session: Pick<GrooveSyncSession, 'currentSong' | 'playhead'> | null | undefined): Playhead | null;
```

7. `GrooveSyncFollower.tsx:255`: `const playhead = useNativeBarstock ? followedPlayhead(followingSession) : null;`. Nothing else in the follower changes.

**Tests first**

- `followedPlayhead`: both counters absent: the playhead; equal: the playhead; different: null; song has one and the playhead none: null; the playhead has one and the song none: null; no song: null; no playhead: null.
- `GrooveSyncFollower.test.tsx`, in the paged-sheet describe: a session whose `currentSong.songSeq` is 2 and whose playing playhead has `songSeq` 1 shows no dot; with both 2 the dot shows (the existing dot tests cover both absent).
- `BarstockViewer.grooveSyncLeader.test.tsx` (mocked `useGrooveSync` with `isLeading: true` and spies, the other mocks as in `BarstockViewer.grooveSyncDriveHeld.test.tsx`): a playing metronome (mocked `useMetronome` with `sessionActive` and `isPlaying` true) calls `updatePlayhead` with a playhead and the viewer's song (title, `source: 'barstock'`); unmounting calls `updatePlayhead(null, that song)`; the share carries no `pageCount`.
- Run the whole suite. `GrooveSyncContext.leaderWriter.test.tsx` test 6 already pins the doc side of fault 4.

Commit: `Web: a Groove Sync follower's bar dot stops when the leader leaves or closes the BarStock chart, and never runs on another chart (#1073)`.

## Task 7: remove the old writers; the docs

**Files:** `frontend/src/services/grooveSyncService.ts`, `frontend/src/services/grooveSyncService.test.ts`, `frontend/src/services/grooveSyncService.emulator.test.ts`, `frontend/src/services/grooveSyncContract.test.ts` (only if it imports a removed name), `rules-tests/grooveSync.rules.test.ts` (one case), `docs/GROOVE_SYNC.md`. Depends on Task 6.

1. Delete from the service, after checking with grep that nothing outside tests uses them: `shareSong`, `updateSong`, `UpdateSongOptions`, `updatePlayhead`, `syncPage`, `serializeSharedSongMerge`, `SHARED_SONG_FIELD_OWNER`. Delete their unit tests, or move a test to `writeLeaderSession` when it pins a fact still true (key normalization at the write site, #240; `originAt` stamping, #260; the one write path, #1055).
2. `grooveSyncService.emulator.test.ts`: the leader's setup creates through `writeLeaderSession(... { kind: 'create', song: { ...SONG, songSeq: 1 }, playhead: null })`; "changes the song..." becomes a `song` write, a same-song `update` with a new key and page, an `update` setting and then deleting a playhead, and asserts the doc holds the song, page and `songSeq` and keeps the follower's participant entry; the follower's "cannot write the leader's song or page" uses `writeLeaderSession` updates. Run `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/987-layout-phase-3/frontend run test:emulator` if the emulator runs on this laptop; if it does not, say so in the report and leave it to CI.
3. `rules-tests/grooveSync.rules.test.ts`: add one case, the leader replacing `currentSong` whole with `songSeq` and writing a `playhead` with `songSeq`, allowed; the same as a follower, denied. It runs on CI when `rules-tests/` changes; run it locally only if its emulator setup works here.
4. `docs/GROOVE_SYNC.md`: in "Firestore", add `songSeq` to `currentSong` and `playhead`; rewrite the "Rendition fields" paragraph's write rules (the whole map on every leader write, no merge, no `syncPage`); add a short paragraph "Leader writes (#1073, 2026-11-24, Web)" stating the Design section's contract in four sentences (one writer, the timing, failure and recreate, the follower's counter check); correct the two places the audit found wrong that this touches: the playhead is written and read, and the song change now clears it (in the write itself). Do not rewrite the rest.

Commit: `Web: the old Groove Sync leader writes are gone; the docs say what a leader writes (#1073)`.

## Not in this plan

Steps 5 and 6 of the order of work: resubscribe on a listener error, the 15-minute reader-side cleanup on server time, what a leader's reload does, and the two-client emulator test. Also out: an abort signal through `renderChart`; the song-change banner and follower reload on a late chart id (#683's identity rule); a Share into a second group while leading one, which leaves the first group's doc until its timeout; one account leading from two devices.

## For Nico, after the merge

A two-device smoke of quick forward and back in Spin, with page turns, on a PDF and a BarStock chart; the PR body carries the steps.
