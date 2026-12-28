# A follower's first hosted chart waits briefly for the catalog and the on-device renderer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Groove Sync follower who taps Follow before the catalog, the render switch and the on-device renderer are ready waits up to 2 seconds for them before drawing a hosted chart, so the chart is drawn on the device (and works offline) instead of being fetched from the server by title.

**Architecture:** A pure decision (`followerAwaitsReady`) says whether the follower must hold its first draw: only for a `generate` resolution (a hosted chart), only while the shelf or the renderer is not ready, and only until one 2-second bound per follower mount has run out. A small hook (`useFollowerReadyWait`) owns the one timer. `GrooveSyncFollower`'s load effect returns early while the hook says wait, with "Loading chart..." on screen; App passes the follower a `renderReady` prop built with the existing `renderReadyForRoute` (#970).

**Tech Stack:** React 19, TypeScript, Vitest 4, @testing-library/react 16 (happy-dom).

**Spec:** https://github.com/nicolovejoy/musicforge/issues/44 plus the owner's ruling, quoted in Global Constraints. No separate design doc.

## What recon found (checked on `web/follower-catalog-wait` at f56cb4d)

The bug exists, in the shape the issue describes, with one addition (the renderer itself, not only the catalog).

1. Held. A hosted chart resolves to `generate` whatever the shelf's state: `frontend/src/utils/grooveSyncFollowerLogic.ts:286` (with an id, nothing in the pool, not user-held), `:204` and `:208` (no id, the title path). Before the shelf is ready `sameChartPool` (`:76`) returns an empty pool unless the hosted copy already landed, so the resolution is `generate` with no entry. Deliberate (rule 3, comment at `:243-246`).
2. Held. The load effect (`frontend/src/components/GrooveSyncFollower.tsx:765-1006`) waits only on `pending`/`not-held` (`:773`) and the chords form (`:781`); nothing on the catalog, the render switch or the renderer.
3. Held. With no catalog row, the installed renderer finds no entry and no chart id and goes to the server with the crumb `[render] <title>: server (not in your library)`: `frontend/src/services/renderChart.ts:562-566` (and `:557` when a chart id is known but the device has no score). Added by recon: before App installs the renderer (`App.tsx:420-440`, needs the mirror and the uid) `renderChart` uses the hosted-only renderer (`renderChart.ts:619-621`), and while the switch is unknown `renderSwitch` reads off and the installed renderer takes the off-switch path (`renderChart.ts:402`). Both go to the server with no crumb at all. So the wait must cover the renderer, not only the catalog.
4. Held. `followerLoadKey` (`grooveSyncFollowerLogic.ts:307-314`) keys a `generate` on the title it asks for, so `generate` with no entry and `generate` with the entry under the same title share a key on purpose (no double fetch), and `nextFollowerLoad` (`GrooveSyncFollower.tsx:792`) never loads a loaded key again. Nothing redraws when the entry lands. The existing component test "a hosted song whose catalog entry lands after the first load is not fetched again" (`GrooveSyncFollower.test.tsx:1835`) pins exactly this and stays as it is.

A BarStock hosted chart is not affected: once its entry lands it resolves to `native`, the key changes and it draws natively. The bug is LilyPond hosted charts.

## Shape: wait before the first load (a), not redraw later (b)

(a) is what the ruling asks, and recon finds it the smaller and safer one:
- (a) touches one early return in the load effect, plus a prop. The load key, the one-load-at-a-time guard (#1073), History recording (#367) and the give-up timer are untouched.
- (b) would have to change `followerLoadKey` so the entry landing reloads, which the #683 work chose against (double fetch, a second History check, a chart swapped under the reader's eyes) and which `GrooveSyncFollower.test.tsx:1835` pins. Offline, (b) still shows a failure first and only then the chart.

No concern to record against (a).

## Global Constraints

- The owner's ruling, verbatim: "A hosted follower waits, for a bounded time of 2 seconds (the same bound the render switch already uses; find and reuse that constant or name a sibling), for the catalog, the render switch and the on-device renderer to be ready before the first draw of a hosted chart. After the bound it does exactly what it does today: the title-only server request. A degraded catalog must still never cost the follower a hosted chart. The wait applies only when something is not yet ready; the common path (Follow tapped long after load) must not gain any delay."
- The bound is `GLOBAL_SWITCH_WAIT_MS` (2000) from `frontend/src/contexts/globalSwitchLogic.ts`, re-exported under the sibling name `FOLLOWER_READY_WAIT_MS`. Never a literal 2000.
- `resolveFollowerChart`, `followerLoadKey`, `followerShelfReady` and `renderReadyForRoute` do not change. No existing test is deleted or loosened.
- No reader-facing words change: during the wait the follower shows the existing "Loading chart..." line.
- Work only in `/Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait`, branch `web/follower-catalog-wait`. Never write to the main checkout `/Users/nico/src/musicforge`.
- No `cd` in Bash. Absolute paths, `git -C /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait`, `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait/frontend ...`. One plain command per Bash call: no shell variables, no loops, no `&&` chains around git. Run everything in the foreground. Never `npm exec --`.
- Focused test: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait/frontend test -- <file>`. Full: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait/frontend test`. Typecheck: `npx tsc -b /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait/frontend/tsconfig.json`. Lint: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait/frontend run lint` (errors fail; pre-existing warnings are tolerated).
- Known failure on this laptop, ignore: `frontend/src/hooks/useIncludeStamp.import.test.tsx`.
- Never touch port 5173. No dev server, no browser run, no e2e (Groove Sync is skipped under e2e). No push, no merge, no deploy.
- Specs that import a component reaching `src/firebase.ts` mock it, as neighbouring specs do.
- Commit messages: one plain sentence saying what changed for the person using the app, ending with these two lines:

```
Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01Qbg5FvKpbpDt2hKgdA7Bpg
```

## Review Focus

1. Follow tapped long after load (everything ready): the first draw starts in the same render, with no timer armed. Pinned by Task 2 test "ready: no wait and no timer" and Task 3 test D.
2. A degraded catalog (`catalogStatus` `'cached'` or `'unavailable'`, a Drive that cannot list): `followerShelfReady` already reads settled, so no wait from the shelf; the chart opens by title as today. Pinned by the existing `followerShelfReady` tests plus Task 1's "everything ready" rows.
3. A renderer that never installs (the mirror never opens): the follower waits 2 seconds once per mount, then every hosted chart goes straight to the server. Pinned by Task 2 test "after the bound, a later chart does not wait again".
4. The leader moves on during the wait: the stale chart is never requested, the current one draws once. Pinned by Task 3 test C.
5. User-held charts and BarStock never wait (their own pending rules stand). Pinned by Task 1's non-`generate` rows.

---

### Task 1: the pure decision: wait or draw, and for how long

**Files:**
- Create: `frontend/src/utils/followerReadyWaitLogic.ts`
- Test: `frontend/src/utils/followerReadyWaitLogic.test.ts`

**Interfaces:**
- Consumes: `GLOBAL_SWITCH_WAIT_MS` from `@/contexts/globalSwitchLogic`; `type FollowerChart` from `./grooveSyncFollowerLogic`.
- Produces:
  - `export const FOLLOWER_READY_WAIT_MS: number` (= `GLOBAL_SWITCH_WAIT_MS`)
  - `export interface FollowerReadySignals { chart: FollowerChart | null; shelfReady: boolean; renderReady: boolean }`
  - `export function followerAwaitsReady(signals: FollowerReadySignals & { waitExpired: boolean }): boolean`
  - `export function followerReadyWaitMsLeft(startedAt: number, now: number): number`

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, it, expect } from 'vitest';
import { GLOBAL_SWITCH_WAIT_MS } from '@/contexts/globalSwitchLogic';
import type { SongSummary, BarstockSongSummary } from '@/types/catalog';
import type { FollowerChart } from './grooveSyncFollowerLogic';
import { FOLLOWER_READY_WAIT_MS, followerAwaitsReady, followerReadyWaitMsLeft } from './followerReadyWaitLogic';

const entry = { title: 'All of Me', default_key: 'c', song_id: 'id-aom', chart_id: 'neonscribe/all-of-me' } as SongSummary;
const bsEntry = { title: 'Blues', default_key: 'c', format: 'barstock', song_id: 'id-b', chart_content: '| C |' } as BarstockSongSummary;
const generateByTitle: FollowerChart = { kind: 'generate' };
const generateWithEntry: FollowerChart = { kind: 'generate', entry, holdingKind: 'hosted:lilypond' };

describe('FOLLOWER_READY_WAIT_MS', () => {
  it('is the render switch bound, 2 seconds', () => {
    expect(FOLLOWER_READY_WAIT_MS).toBe(GLOBAL_SWITCH_WAIT_MS);
    expect(FOLLOWER_READY_WAIT_MS).toBe(2000);
  });
});

describe('followerAwaitsReady', () => {
  const awaits = (chart: FollowerChart | null, shelfReady: boolean, renderReady: boolean, waitExpired = false) =>
    followerAwaitsReady({ chart, shelfReady, renderReady, waitExpired });

  it.each([
    ['generate by title', generateByTitle],
    ['generate with its entry', generateWithEntry],
  ])('%s: everything ready means no wait', (_name, chart) => {
    expect(awaits(chart, true, true)).toBe(false);
  });

  it.each([
    ['shelf not ready', false, true],
    ['renderer not ready', true, false],
    ['neither ready', false, false],
  ])('a hosted chart waits while the %s', (_name, shelfReady, renderReady) => {
    expect(awaits(generateByTitle, shelfReady, renderReady)).toBe(true);
    expect(awaits(generateWithEntry, shelfReady, renderReady)).toBe(true);
  });

  it('once the bound has run out, a hosted chart is drawn whatever is not ready (today\'s server route)', () => {
    expect(awaits(generateByTitle, false, false, true)).toBe(false);
  });

  it.each<[string, FollowerChart | null]>([
    ['no chart', null],
    ['pending', { kind: 'pending' }],
    ['not held', { kind: 'not-held' }],
    ['native BarStock', { kind: 'native', entry: bsEntry, holdingKind: 'hosted:barstock', differs: false }],
    ['a Drive LilyPond render', { kind: 'render', entry, holdingKind: 'drive:lilypond', differs: false }],
    ['a Drive PDF', { kind: 'drive-pdf', entry, holdingKind: 'drive:pdf', differs: false }],
    ['the chords view', { kind: 'chords', entry, sha256: 'h', holdingKind: 'hosted:lilypond', fallback: generateWithEntry }],
  ])('%s never waits on this', (_name, chart) => {
    expect(awaits(chart, false, false)).toBe(false);
  });
});

describe('followerReadyWaitMsLeft', () => {
  it.each([
    [1000, 1000, 2000],
    [1000, 1500, 1500],
    [1000, 3000, 0],
    [1000, 5000, 0],
    [1000, 900, 2000], // a clock that went backwards never gives more than the bound
  ])('started %i, now %i → %i ms left', (startedAt, now, left) => {
    expect(followerReadyWaitMsLeft(startedAt, now)).toBe(left);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait/frontend test -- src/utils/followerReadyWaitLogic.test.ts`
Expected: FAIL, cannot resolve `./followerReadyWaitLogic`.

- [ ] **Step 3: Implement `frontend/src/utils/followerReadyWaitLogic.ts`**

Pure, type-only import of `FollowerChart`. Header comment: what the wait is for (issue #44: a hosted chart drawn before the catalog and the renderer are in goes to the server by title and is never redrawn on the device, because its load key does not change when the entry lands), and the ruling's three limits (2 seconds, only when something is not ready, after the bound today's request).
- `followerAwaitsReady`: true only when `chart?.kind === 'generate'` and `!(shelfReady && renderReady)` and `!waitExpired`.
- `followerReadyWaitMsLeft`: `startedAt + FOLLOWER_READY_WAIT_MS - now`, clamped to `[0, FOLLOWER_READY_WAIT_MS]`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait/frontend test -- src/utils/followerReadyWaitLogic.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```
git -C /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait add frontend/src/utils/followerReadyWaitLogic.ts frontend/src/utils/followerReadyWaitLogic.test.ts
git -C /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait commit -m "<sentence + trailer>"
```

Message sentence: "A follower's first hosted chart can now tell whether to wait a moment for the catalog and the on-device renderer."

---

### Task 2: one bounded timer per follower view

**Files:**
- Create: `frontend/src/hooks/useFollowerReadyWait.ts`
- Test: `frontend/src/hooks/useFollowerReadyWait.test.ts`

**Interfaces:**
- Consumes: Task 1's `FollowerReadySignals`, `followerAwaitsReady`, `followerReadyWaitMsLeft`, `FOLLOWER_READY_WAIT_MS`.
- Produces: `export function useFollowerReadyWait(signals: FollowerReadySignals): boolean` — true while the follower must hold the first draw.

Semantics (decided here): the clock starts the first time the hook says wait in this mount and is never restarted; a chart change during the wait keeps the same clock; once the bound has run out the hook never says wait again in this mount (a renderer that never installs costs 2 seconds once, not on every song).

- [ ] **Step 1: Write the failing tests**

```ts
// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { SongSummary, BarstockSongSummary } from '@/types/catalog';
import type { FollowerChart } from '@/utils/grooveSyncFollowerLogic';
import { FOLLOWER_READY_WAIT_MS, type FollowerReadySignals } from '@/utils/followerReadyWaitLogic';
import { useFollowerReadyWait } from './useFollowerReadyWait';

const songA: FollowerChart = { kind: 'generate' };
const songB: FollowerChart = { kind: 'generate', entry: { title: 'B', default_key: 'c', song_id: 'id-b' } as SongSummary };
const native: FollowerChart = {
  kind: 'native', holdingKind: 'hosted:barstock', differs: false,
  entry: { title: 'N', default_key: 'c', format: 'barstock', song_id: 'id-n', chart_content: '| C |' } as BarstockSongSummary,
};
const notReady = (chart: FollowerChart): FollowerReadySignals => ({ chart, shelfReady: false, renderReady: false });
const ready = (chart: FollowerChart): FollowerReadySignals => ({ chart, shelfReady: true, renderReady: true });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('useFollowerReadyWait', () => {
  it('ready: no wait and no timer', () => {
    const { result } = renderHook(() => useFollowerReadyWait(ready(songA)));
    expect(result.current).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('not ready: waits, and the bound running out ends the wait', () => {
    const { result } = renderHook(() => useFollowerReadyWait(notReady(songA)));
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(FOLLOWER_READY_WAIT_MS - 1); });
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe(false);
  });

  it('ready arriving mid-wait ends it at once and clears the timer', () => {
    const { result, rerender } = renderHook((p: FollowerReadySignals) => useFollowerReadyWait(p), { initialProps: notReady(songA) });
    act(() => { vi.advanceTimersByTime(500); });
    rerender(ready(songA));
    expect(result.current).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a chart change during the wait keeps the same clock', () => {
    const { result, rerender } = renderHook((p: FollowerReadySignals) => useFollowerReadyWait(p), { initialProps: notReady(songA) });
    act(() => { vi.advanceTimersByTime(1500); });
    rerender(notReady(songB));
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(500); });
    expect(result.current).toBe(false);
  });

  it('after the bound, a later chart does not wait again', () => {
    const { result, rerender } = renderHook((p: FollowerReadySignals) => useFollowerReadyWait(p), { initialProps: notReady(songA) });
    act(() => { vi.advanceTimersByTime(FOLLOWER_READY_WAIT_MS); });
    rerender(notReady(songB));
    expect(result.current).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a native chart never waits', () => {
    const { result } = renderHook(() => useFollowerReadyWait(notReady(native)));
    expect(result.current).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('unmount during the wait clears the timer', () => {
    const { unmount } = renderHook(() => useFollowerReadyWait(notReady(songA)));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait/frontend test -- src/hooks/useFollowerReadyWait.test.ts`
Expected: FAIL, cannot resolve `./useFollowerReadyWait`.

- [ ] **Step 3: Implement `frontend/src/hooks/useFollowerReadyWait.ts`**

State `expired` (boolean, starts false) and a ref `startedAt` (number | null). `awaiting = followerAwaitsReady({ ...signals, waitExpired: expired })`. One effect keyed on `[awaiting]` only: when `awaiting`, set `startedAt` if it is null, arm `setTimeout(() => setExpired(true), followerReadyWaitMsLeft(startedAt, Date.now()))`, and return a cleanup that clears it. Return `awaiting`. Read the ref only inside the effect (the react-hooks v7 `refs` rule rejects reads during render).

- [ ] **Step 4: Run the test to verify it passes**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait/frontend test -- src/hooks/useFollowerReadyWait.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

Same `git add` / `git commit` form as Task 1, for the two new files. Sentence: "The follower's short wait for the catalog and the renderer runs at most 2 seconds and is cleared when the view closes."

---

### Task 3: the follower holds its first hosted draw; App says when the renderer is ready

**Files:**
- Modify: `frontend/src/components/GrooveSyncFollower.tsx` (props interface near `:125-152`, destructure near `:155-161`, after `followerChart` near `:276`, the load effect near `:765-792` and its deps at `:1006`, the comment block near `:623-636`)
- Modify: `frontend/src/App.tsx` (the `<GrooveSyncFollower` mount near `:2127-2133`)
- Test: `frontend/src/components/GrooveSyncFollower.test.tsx` (new describe at the end)
- Test: `frontend/src/App.deviceRenderNotice.test.tsx` (record the follower's props; new describe)

**Interfaces:**
- Consumes: Task 2's `useFollowerReadyWait(signals): boolean`; Task 1's `FOLLOWER_READY_WAIT_MS`; `renderReadyForRoute({ switchKnown, switchOn, rendererInstalled }): boolean` from `frontend/src/routes/songRouteLogic.ts` (already imported in App).
- Produces: `GrooveSyncFollowerProps.renderReady?: boolean`, default `true` (a bare render behaves as before, so every existing follower test is unchanged).

- [ ] **Step 1: Write the failing component tests**

Append to `GrooveSyncFollower.test.tsx` (its mocks, `makeSession`, `setSession`, `hostedBlueBossaLy` and `installChartRenderer` are already in the file; `hostedBlueBossaLy` is declared near `:1649`, so the new describe goes after it):

```ts
// --- A hosted chart's first draw waits for the catalog and the renderer (#44) ---

describe('GrooveSyncFollower waits for the catalog and the on-device renderer before a hosted chart\'s first draw (#44)', () => {
  const engraved = (url: string): RenderChartResult => ({ url, cached: false, generation_time_ms: 1, engravedHere: true, ownsObjectUrl: true });
  const hostedWithId = (over: Partial<NonNullable<GrooveSyncSession['currentSong']>> = {}) => makeSession({
    currentSong: {
      title: 'Blue Bossa', concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2,
      chartId: 'neonscribe/blue-bossa', ...over,
    },
  });
  const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => {}); };
  let renderer: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    renderer = vi.fn(async () => engraved('blob:engraved'));
    installChartRenderer({ renderChart: renderer });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, blob: () => Promise.resolve(new Blob(['pdf'])) }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
    installChartRenderer(null);
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('A: waits on "Loading chart..." and asks for nothing, then draws once with the catalog entry when everything lands', async () => {
    setSession(hostedWithId());
    const { container, rerender } = render(<GrooveSyncFollower catalog={[]} shelfReady={false} renderReady={false} />);
    await flush();
    expect(renderer).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Loading chart...');

    rerender(<GrooveSyncFollower catalog={[hostedBlueBossaLy]} shelfReady renderReady />);
    await waitFor(() => expect(renderer).toHaveBeenCalledTimes(1));
    expect(renderer.mock.calls[0][0]).toMatchObject({ title: 'Blue Bossa', entry: hostedBlueBossaLy });
  });

  it('B: when the bound runs out it asks by title as today, and the entry landing later does not redraw', async () => {
    vi.useFakeTimers();
    setSession(hostedWithId());
    const { rerender } = render(<GrooveSyncFollower catalog={[]} shelfReady={false} renderReady={false} />);
    await flush();
    await act(async () => { vi.advanceTimersByTime(FOLLOWER_READY_WAIT_MS - 1); });
    await flush();
    expect(renderer).not.toHaveBeenCalled();

    await act(async () => { vi.advanceTimersByTime(1); });
    await flush();
    expect(renderer).toHaveBeenCalledTimes(1);
    expect(renderer.mock.calls[0][0]).toMatchObject({ title: 'Blue Bossa', entry: undefined });

    rerender(<GrooveSyncFollower catalog={[hostedBlueBossaLy]} shelfReady renderReady />);
    await flush();
    expect(renderer).toHaveBeenCalledTimes(1);
  });

  it('C: the leader moving on during the wait: only the current chart is drawn, once', async () => {
    setSession(hostedWithId());
    const { rerender } = render(<GrooveSyncFollower catalog={[]} shelfReady={false} renderReady={false} />);
    await flush();
    act(() => {
      setSession(makeSession({
        currentSong: { title: 'All of Me', concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2 },
      }));
    });
    rerender(<GrooveSyncFollower catalog={[]} shelfReady={false} renderReady={false} />);
    await flush();
    expect(renderer).not.toHaveBeenCalled();

    rerender(<GrooveSyncFollower catalog={[hostedBlueBossaLy]} shelfReady renderReady />);
    await waitFor(() => expect(renderer).toHaveBeenCalledTimes(1));
    expect(renderer.mock.calls[0][0]).toMatchObject({ title: 'All of Me' });
  });

  it('D: everything ready at Follow: the draw starts with no timer run', async () => {
    vi.useFakeTimers();
    setSession(hostedWithId());
    render(<GrooveSyncFollower catalog={[hostedBlueBossaLy]} shelfReady renderReady />);
    await flush();
    expect(renderer).toHaveBeenCalledTimes(1);
  });
});
```

Add `FOLLOWER_READY_WAIT_MS` to the file's imports (`from '@/utils/followerReadyWaitLogic'`). If `waitFor` stalls under fake timers in B or D, keep to `flush()` and synchronous `expect`s as written; do not switch those two to real timers.

- [ ] **Step 2: Write the failing App mount-site test**

In `App.deviceRenderNotice.test.tsx`: add `followerProps: null as Record<string, unknown> | null` to the hoisted `h`, reset it to `null` in `beforeEach`, and change the `./components/GrooveSyncFollower` mock to record its props:

```ts
vi.mock('./components/GrooveSyncFollower', () => ({
  GrooveSyncFollower: (props: Record<string, unknown>) => {
    h.followerProps = props;
    return <div data-testid="follower-view" />;
  },
}));
```

New describe:

```ts
describe('App: the Groove Sync follower is told when the on-device renderer is ready (#44)', () => {
  it('on the switch with no renderer installed (no mirror here), renderReady is false', () => {
    h.following = true;
    renderAt('/');
    expect(screen.getByTestId('follower-view')).toBeTruthy();
    expect(h.followerProps?.renderReady).toBe(false);
  });

  it('off the switch there is no renderer to wait for: renderReady is true', () => {
    h.following = true;
    h.switchOn = false;
    renderAt('/');
    expect(h.followerProps?.renderReady).toBe(true);
  });
});
```

- [ ] **Step 3: Run both to verify they fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait/frontend test -- src/components/GrooveSyncFollower.test.tsx src/App.deviceRenderNotice.test.tsx`
Expected: A, B (first half), C fail because the renderer is called at once; the two App tests fail with `renderReady` undefined. D passes already.

- [ ] **Step 4: Implement**

`GrooveSyncFollower.tsx`:
- Prop `renderReady?: boolean` with a doc comment beside `shelfReady`'s: the render switch has settled and, with it on, the on-device renderer is installed (App passes `renderReadyForRoute(…)`, #970); until then, and until the shelf is ready, the first draw of a hosted chart waits at most `FOLLOWER_READY_WAIT_MS` (#44). Default `true`.
- After `followerChart` and `followerKind` (near `:276`): `const awaitingReady = useFollowerReadyWait({ chart: followerChart, shelfReady, renderReady });`
- In the load effect, directly after the `sourcePending` early return (near `:781-788`): `if (awaitingReady) return;` with a two-line comment (#44: the catalog, the switch or the renderer is not in yet; drawn now, a hosted chart goes to the server by title and is not redrawn when they land, because its load key does not change). Add `awaitingReady` to the effect's dependency array at `:1006`.
- Leave `wantedKey` as it is, so "Loading chart..." shows during the wait.
- In the comment block near `:623-636`, add one sentence: the entry landing does not reload, which is why the first draw of a hosted chart waits for it (`useFollowerReadyWait`).

`App.tsx`, the `<GrooveSyncFollower` mount near `:2127-2133`: add `renderReady={renderReadyForRoute({ switchKnown: renderSwitchKnown, switchOn: renderSwitch, rendererInstalled })}` (the same expression the `/song/:slug` route passes near `:1805`).

- [ ] **Step 5: Run the focused tests to verify they pass**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait/frontend test -- src/components/GrooveSyncFollower.test.tsx src/App.deviceRenderNotice.test.tsx src/components/GrooveSyncFollower.loadRace.test.tsx src/components/GrooveSyncFollower.standIn.test.tsx`
Expected: PASS, including the unchanged "a hosted song whose catalog entry lands after the first load is not fetched again".

- [ ] **Step 6: Commit**

Same form as Task 1, adding the four files. Sentence: "A follower who taps Follow right after opening the app gets the first chart drawn on their device, after a wait of at most 2 seconds, instead of fetched from the server."

---

### Task 4: gates

**Files:** none changed unless a gate fails.

- [ ] **Step 1: Full suite**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait/frontend test`
Expected: all pass except the known `src/hooks/useIncludeStamp.import.test.tsx`.

- [ ] **Step 2: Lint**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait/frontend run lint`
Expected: no errors (pre-existing warnings tolerated; none new in the touched files).

- [ ] **Step 3: Typecheck**

Run: `npx tsc -b /Users/nico/src/musicforge/.claude/worktrees/follower-catalog-wait/frontend/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 4: Commit only if a gate needed a fix**, in the form above. Do not push.

---

## By-eye steps

Two accounts, two browsers (or a laptop and a tablet), both on https://www.musicforge.org after this is merged and deployed. The leader is any account on a computer; the follower is an account on the render switch (any signed-in account, unless its own flag was turned off) whose browser has opened at least one engraved catalog chart before, so the device library is filled.

1. Leader: sign in at https://www.musicforge.org, open any LilyPond catalog chart (for example "All of Me"), and start leading Groove Sync.
2. Follower: sign in at https://www.musicforge.org in Chrome or Edge on a computer, open DevTools, Console tab, and type `[render]` in the console filter.
3. Follower, common path first: wait until Home has fully loaded (10 seconds), then tap the Groove Sync join badge to follow. Pass: the chart shows with no visible pause beyond today's, and the console shows `[render] All of Me: engraved here … ms`. Fail: a `server (…)` line.
4. Follower, the late catalog: stop following and go Home. In DevTools, Network tab, set throttling to "Slow 4G" (or "3G"). Hard-reload (Cmd+Shift+R), and tap the join badge the moment it appears. Pass: "Loading chart..." shows for up to about 2 seconds, then the chart; the console shows `[render] All of Me: engraved here …`. Fail: `[render] All of Me: server (not in your library)`, or no `[render]` line at all with a `generate` request in the Network tab (the server drew it).
5. Follower, the bound: stop following, go Home. In DevTools, Network tab, add a custom throttling profile with a latency high enough to make the catalog late (3 to 5 seconds is enough; a much longer one, such as 20000 ms, can also hold back the session itself, so the join badge may not show) and select it. Hard-reload and tap the join badge the moment it appears. Pass: "Loading chart..." for about 2 seconds, then a `generate` request shows in the Network tab (today's route by title; on this slow a line it may end in the load error panel, as it did before this change). Fail: "Loading chart..." for much longer than 2 seconds with no `generate` request made.
6. Leader, while the follower is still in step 4's state: change song. Pass: the follower shows the new chart once, and the console has no line for the old song after the change. Fail: the old song's chart flashes before the new one.
7. Turn DevTools throttling back to "No throttling" when done.

## Picks made in this plan

1. The "catalog" signal is the follower's existing `shelfReady` (`followerShelfReady`: the API catalog settled and the Drive list settled or unable to list), not the API catalog alone. Reason: a Drive-won row can replace the hosted row when the Drive list lands, which would change the resolution and draw the chart a second time. Cost if wrong: up to 2 seconds more on a slow Drive list when the API catalog is already in.
2. The renderer signal reuses `renderReadyForRoute` (#970) as is. Cost if wrong: none known; it is what the direct-link route already trusts.
3. One 2-second clock per follower view: it starts at the first wait, a chart change does not restart it, and after it runs out no later chart in that view waits. Reason: a renderer that never installs (the mirror cannot open) costs 2 seconds once, not on every song. Cost if wrong: a catalog that lands at 3 seconds leaves the first chart and any chart in the next moments on the server route, as today.
4. Only a `generate` resolution waits. `chords`, `render`, `drive-pdf`, `native` and the pending rules are untouched. Cost if wrong: a chords-view fallback opened before the renderer is in could still go to the server; that path already needs the entry, so the catalog is in by then.
5. During the wait the screen shows the existing "Loading chart..." line; no new words. Cost if wrong: none beyond a reader wanting a reason shown.
6. After the bound, the first chart is not redrawn on the device when the catalog lands later. This is "exactly what it does today" per the ruling. Cost if wrong: on a very slow start the first chart can still fail offline; shape (b) would be a follow-up.
7. Leaving and re-opening the follower view (a remount) gets a fresh clock. Cost if wrong: at most 2 seconds per remount while something is not ready.
