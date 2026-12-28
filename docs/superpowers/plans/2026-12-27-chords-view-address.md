# Chords view in the address Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The chart's address says when the chords view is open (`?view=chords`), so a reload keeps the chords view and a shared link opens it.

**Architecture:** The rules live in one pure file, `frontend/src/utils/chordsViewAddressLogic.ts`: read and write the `view` parameter, and decide, from the address and what the viewer shows, whether to do nothing, open the chords view, or rewrite the address (always with replace). A thin hook, `frontend/src/hooks/useChordsViewAddress.ts`, runs that decision on every change and is called from `App.tsx` beside `useChordsView`. `useChordsView` gains a quiet open for the address (no notice on failure). The BarStock viewer's Share link, on the chords view, sends the sheet's link plus `view=chords`. The song viewer reducer is not changed.

**Tech Stack:** React 19, react-router-dom 7.11, Vitest with happy-dom, Testing Library.

**Spec:** https://github.com/nicolovejoy/musicforge/issues/68 and the five owner rulings below. No separate design doc.

## What the code does today (checked on the worktree at f56cb4d)

- The chords view is not a viewer of its own. `useChordsView` (`frontend/src/hooks/useChordsView.ts`) fetches the form file and calls `songViewer.switchToDerivedChart`; the reducer case `SWITCH_TO_DERIVED_CHART` (`frontend/src/hooks/songViewerReducer.ts:707`) swaps the PDF viewer for a BarStock viewer with `derived: true` and `sheetReturn` holding the PDF viewer. "Sheet music" runs `SWITCH_TO_SHEET`. Neither case emits a navigation effect, so the address never changes.
- The chart address is `/song/:slug` plus `key`, `octave`, `lyrics`, `tempo`, `ts` (from `encodeUrlSearch`) and `v` (`withVersionParam`), written by the `NAVIGATE_TO_SONG` executor in `frontend/src/hooks/useSongViewer.ts:711`. `SongRoute` (`frontend/src/routes/RouteHandlers.tsx`) reads the query with `useSearchParams` and ignores names it does not know, so `view` can ride on it. A route open with the chart already showing is skipped by title (`shouldSkipSongRoute`), so a replace of the query alone does not reopen the chart.
- A key change on the chords view (`BARSTOCK_KEY_CHANGED`, line 788) and a tempo or time change (`UPDATE_RENDITION`, line 1182) rewrite the address with replace, from the rendition only. Any `view` parameter would be dropped there; the hook in Task 4 puts it back.
- The chords view is offered only on a hosted library chart whose version is a 64-hex hash (`isChordsViewAvailable`, `chart_id` starting `neonscribe/`).
- Share link: one row in each viewer's ⋯ menu, "Share link", which opens the system share sheet or copies (`shareSongLink`). There is no separate "Copy link" row for a chart (the issue names both; they are one row). The BarStock viewer builds its link with `form: 'barstock'` (`BarstockViewer.tsx:1005`), so on the chords view today it drops the sheet's octave and lyrics language.
- Groove Sync: a follower's chart is drawn by `GrooveSyncFollower` over the app from the session document (`view: 'chords'` in the shared song) and does not read or write the address. A leader shares `view: 'chords'` from the derived BarStock viewer.
- BarStock viewer: a BarStock chart has no second view; the only view switch is "Sheet music" on the derived chart. Decision: nothing changes for BarStock charts. The chords view is drawn by the BarStock viewer, so its Share link change (Task 2) is the one BarStock viewer change.

## Global Constraints

Owner rulings (binding, verbatim):
1. The address form is the query parameter `?view=chords` on the chart's existing link. No parameter means the PDF / sheet-music view.
2. Copy link and Share, when used from the chords view, send the address with `view=chords`.
3. A link with `view=chords` to a chart that has no form file (no chords view available) opens the PDF and says nothing.
4. Entering or leaving the chords view REPLACES the history entry (no new entry), so Back leaves the chart rather than toggling the view.
5. A Groove Sync follower ignores the parameter: followers get the leader's view, and the address must not fight that.

Repo rules:
- Worktree `/Users/nico/src/musicforge/.claude/worktrees/chords-view-address`, branch `web/chords-view-address`. Never write to `/Users/nico/src/musicforge`. No `cd`: absolute paths, `git -C`, `npm --prefix`. One plain command per Bash call: no shell variables, loops or `&&` chains around git.
- Focused test: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/chords-view-address/frontend test -- <file>`. Full: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/chords-view-address/frontend test`. Never `npm exec --`.
- Typecheck: `npx tsc -b /Users/nico/src/musicforge/.claude/worktrees/chords-view-address/frontend/tsconfig.json`. Lint: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/chords-view-address/frontend run lint` (errors fail; old warnings are tolerated).
- Known failure on this laptop, ignore: `frontend/src/hooks/useIncludeStamp.import.test.tsx`.
- Run everything in the foreground. No dev server, no browser, no port is needed. Never port 5173. No push, no merge, no deploy.
- Pure logic in `*Logic.ts` with unit tests; components and hooks stay thin. Test first: see the test fail, then write the code.
- A spec that mounts `App` mocks every context App imports, as `frontend/src/App.chordsView.test.tsx` already does; `src/firebase.ts` is never reached un-mocked.
- No new reader-facing words. Give no element the names "Chart Options" or "Chart Viewing Options".
- Every address write in this feature uses `navigate(..., { replace: true })`. Nothing in this feature pushes a history entry.
- The parameter value is the literal `chords`; the name is the literal `view`. It goes last in the query; every other parameter keeps its text and order byte for byte.
- Commit messages: one plain sentence saying what changed for the person using the app, then a blank line and these two lines:

```
Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01Qbg5FvKpbpDt2hKgdA7Bpg
```

## Review Focus

1. A key, tempo or time change while the chords view is up rewrites the address without `view`: the hook must add it back on the next render (Task 1 test "puts view back after a key change rewrote the query").
2. Paging to the next catalog chart from the chords view: for one render the new PDF can show while the address still names the old chart with `view=chords`; nothing must open on the new chart (Task 1 test "does nothing while the address names another chart").
3. Encoded parameters (`ts=6%2F8`, `lyrics=Fran%C3%A7ais`, `v=drv%3Aabc`) must survive a rewrite unchanged (Task 1 tests on `withViewParam`).
4. "Sheet music" after the chords view was opened from the menu (not from the address) must remove `view`, not reopen the chords view (Task 1 test "removes view once the chords view was shown and the PDF is back"; Task 4 mount test (c)).
5. Closing the chart from the chords view: the viewer goes away before the address does; nothing must be written (Task 1 test "does nothing with no chart shown").

---

### Task 1: The pure rules for the `view` parameter

**Files:**
- Create: `frontend/src/utils/chordsViewAddressLogic.ts`
- Test: `frontend/src/utils/chordsViewAddressLogic.test.ts`

**Interfaces:**
- Consumes: `toSongSlug` from `@/utils/songSlug` (not needed inside the logic; callers pass the slug).
- Produces:
  - `export type ChordsAddressShown = 'pdf' | 'chords' | null`
  - `export function readViewParam(search: string): 'chords' | null` — `search` is `''` or starts with `?`; true only for a `view` entry whose value is exactly `chords`.
  - `export function withViewParam(search: string, view: 'chords' | null): string` — returns `''` or a string starting with `?`. Drops every `view=…` entry (and a bare `view`), keeps every other entry's raw text in order, appends `view=chords` last when `view` is `'chords'`. Split on `&` after the `?`; do not use `URLSearchParams.toString()` (it re-encodes `/` and spaces).
  - `export function chordsAddressShown(viewer: { kind: string; derived?: boolean; sheetReturn?: unknown } | null): ChordsAddressShown` — `'pdf'` for `kind === 'pdf'`; `'chords'` for `kind === 'barstock'` with `derived` and `sheetReturn` both truthy; else `null`.
  - `export type ChordsAddressStep = { kind: 'none' } | { kind: 'open' } | { kind: 'write'; search: string }`
  - `export function chordsAddressStep(args: { pathname: string; search: string; chartSlug: string | null; shown: ChordsAddressShown; following: boolean; available: boolean; busy: boolean; tried: boolean }): ChordsAddressStep`

Rules of `chordsAddressStep`, in this order:
1. `following` → none.
2. `shown === null`, or `chartSlug` null, or `pathname !== '/song/' + chartSlug` → none.
3. `shown === 'chords'`: address already says chords → none; else write `withViewParam(search, 'chords')`.
4. `shown === 'pdf'` and the address does not say chords → none.
5. `shown === 'pdf'`, address says chords: `!tried && available` → open; `busy` → none; else write `withViewParam(search, null)`.

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, it, expect } from 'vitest';
import { readViewParam, withViewParam, chordsAddressShown, chordsAddressStep } from './chordsViewAddressLogic';

describe('readViewParam', () => {
  it('reads the literal chords only', () => {
    expect(readViewParam('?view=chords')).toBe('chords');
    expect(readViewParam('?key=f&view=chords&v=x')).toBe('chords');
    expect(readViewParam('')).toBeNull();
    expect(readViewParam('?view=pdf')).toBeNull();
    expect(readViewParam('?view=CHORDS')).toBeNull();
    expect(readViewParam('?view=')).toBeNull();
  });
});

describe('withViewParam', () => {
  it('adds view last and keeps the rest as written', () => {
    expect(withViewParam('', 'chords')).toBe('?view=chords');
    expect(withViewParam('?key=f&ts=6%2F8&lyrics=Fran%C3%A7ais&v=drv%3Aabc', 'chords'))
      .toBe('?key=f&ts=6%2F8&lyrics=Fran%C3%A7ais&v=drv%3Aabc&view=chords');
  });
  it('removes view and leaves no stray separator', () => {
    expect(withViewParam('?view=chords', null)).toBe('');
    expect(withViewParam('?key=f&view=chords&v=x', null)).toBe('?key=f&v=x');
    expect(withViewParam('?key=f', null)).toBe('?key=f');
  });
  it('never writes view twice', () => {
    expect(withViewParam('?view=chords&key=f', 'chords')).toBe('?key=f&view=chords');
    expect(withViewParam('?view=pdf', 'chords')).toBe('?view=chords');
  });
});

describe('chordsAddressShown', () => {
  it('names the PDF, the chords view, or nothing', () => {
    expect(chordsAddressShown({ kind: 'pdf' })).toBe('pdf');
    expect(chordsAddressShown({ kind: 'barstock', derived: true, sheetReturn: {} })).toBe('chords');
    expect(chordsAddressShown({ kind: 'barstock', derived: true })).toBeNull();
    expect(chordsAddressShown({ kind: 'barstock' })).toBeNull();
    expect(chordsAddressShown(null)).toBeNull();
  });
});

describe('chordsAddressStep', () => {
  const base = {
    pathname: '/song/cant-help-lovin-dat-man', search: '', chartSlug: 'cant-help-lovin-dat-man',
    shown: 'pdf' as const, following: false, available: true, busy: false, tried: false,
  };
  it('opens the chords view when the address asks and it is offered', () => {
    expect(chordsAddressStep({ ...base, search: '?view=chords' })).toEqual({ kind: 'open' });
  });
  it('removes view when the chart has no chords view, and opens nothing', () => {
    expect(chordsAddressStep({ ...base, search: '?key=f&view=chords', available: false })).toEqual({ kind: 'write', search: '?key=f' });
  });
  it('waits while the open is in flight, then removes view if the PDF is still up', () => {
    expect(chordsAddressStep({ ...base, search: '?view=chords', tried: true, busy: true })).toEqual({ kind: 'none' });
    expect(chordsAddressStep({ ...base, search: '?view=chords', tried: true })).toEqual({ kind: 'write', search: '' });
  });
  it('removes view once the chords view was shown and the PDF is back', () => {
    expect(chordsAddressStep({ ...base, search: '?view=chords', tried: true })).toEqual({ kind: 'write', search: '' });
  });
  it('adds view when the chords view is up', () => {
    expect(chordsAddressStep({ ...base, shown: 'chords' })).toEqual({ kind: 'write', search: '?view=chords' });
    expect(chordsAddressStep({ ...base, shown: 'chords', search: '?view=chords' })).toEqual({ kind: 'none' });
  });
  it('puts view back after a key change rewrote the query', () => {
    expect(chordsAddressStep({ ...base, shown: 'chords', search: '?key=f' })).toEqual({ kind: 'write', search: '?key=f&view=chords' });
  });
  it('leaves a PDF address with no view alone', () => {
    expect(chordsAddressStep({ ...base, search: '?key=f' })).toEqual({ kind: 'none' });
  });
  it('does nothing for a follower', () => {
    expect(chordsAddressStep({ ...base, search: '?view=chords', following: true })).toEqual({ kind: 'none' });
    expect(chordsAddressStep({ ...base, shown: 'chords', following: true })).toEqual({ kind: 'none' });
  });
  it('does nothing off a song address (a setlist)', () => {
    expect(chordsAddressStep({ ...base, pathname: '/setlist/abc', shown: 'chords' })).toEqual({ kind: 'none' });
  });
  it('does nothing while the address names another chart', () => {
    expect(chordsAddressStep({ ...base, pathname: '/song/other-song', search: '?view=chords' })).toEqual({ kind: 'none' });
  });
  it('does nothing with no chart shown', () => {
    expect(chordsAddressStep({ ...base, shown: null, search: '?view=chords' })).toEqual({ kind: 'none' });
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/chords-view-address/frontend test -- src/utils/chordsViewAddressLogic.test.ts`
Expected: FAIL, cannot resolve `./chordsViewAddressLogic`.

- [ ] **Step 3: Implement the five exports in `frontend/src/utils/chordsViewAddressLogic.ts`**

Signatures and rules as in the Interfaces block. A header comment naming issue #68 and the five rulings in one line each.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/chords-view-address/frontend test -- src/utils/chordsViewAddressLogic.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git -C /Users/nico/src/musicforge/.claude/worktrees/chords-view-address add frontend/src/utils/chordsViewAddressLogic.ts frontend/src/utils/chordsViewAddressLogic.test.ts
git -C /Users/nico/src/musicforge/.claude/worktrees/chords-view-address commit -m "The rules for keeping the chords view in a chart's address are in place, not yet wired." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01Qbg5FvKpbpDt2hKgdA7Bpg"
```

### Task 2: Share link from the chords view sends `view=chords`

**Files:**
- Modify: `frontend/src/utils/shareSongLinkLogic.ts` (`buildSongShareUrl`, line 57)
- Modify: `frontend/src/components/BarstockViewer.tsx:1004-1006`
- Test: `frontend/src/utils/shareSongLinkLogic.test.ts`, `frontend/src/components/BarstockViewer.shareLink.test.tsx`

**Interfaces:**
- Consumes: `withViewParam` from Task 1.
- Produces: `buildSongShareUrl(args: { origin; rendition; form; catalogDefaults?; view?: 'chords' })` — with `view: 'chords'` the returned URL's query ends `view=chords` (via `withViewParam`); without it the output is unchanged.

- [ ] **Step 1: Write the failing tests**

In `shareSongLinkLogic.test.ts`, inside `describe('buildSongShareUrl')`:

```ts
  it('from the chords view, ends with view=chords after the rendition fields', () => {
    expect(buildSongShareUrl({ origin, rendition: { ...LUSH, octaveOffset: 1 }, form: 'lilypond', view: 'chords' }))
      .toBe('https://www.musicforge.org/song/lush-life?key=af&octave=1&view=chords');
  });
  it('with no view, is unchanged', () => {
    expect(buildSongShareUrl({ origin, rendition: LUSH, form: 'lilypond' })).toBe('https://www.musicforge.org/song/lush-life?key=af');
  });
```

In `BarstockViewer.shareLink.test.tsx`, a new case:

```ts
  it('on the chords view, copies the sheet link with its octave and view=chords', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } });
    renderChart({
      songID: 'nico/share-me', derived: true, onBackToSheet: vi.fn(),
      rendition: { title: 'Share Me', concertKey: 'c', octaveOffset: -1 } as React.ComponentProps<typeof BarstockViewer>['rendition'],
    });
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByRole('button', { name: 'Share link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/song/share-me?key=c&octave=-1&view=chords`));
  });
```

If `ChartRendition` requires more fields than given, fill them from `frontend/src/types/chartRendition.ts` with neutral values (no tempo, no time signature) so the expected URL stays as written.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/chords-view-address/frontend test -- src/utils/shareSongLinkLogic.test.ts src/components/BarstockViewer.shareLink.test.tsx`
Expected: FAIL (no `view=chords`; the BarStock case also lacks `octave=-1`).

- [ ] **Step 3: Implement**

`buildSongShareUrl`: take `view?: 'chords'`, pass the built search through `withViewParam(search, args.view ?? null)`. Add one line to the file's header comment: from the chords view the link carries `view=chords`.
`BarstockViewer.tsx:1005`: when `derived` is true, call with `form: 'lilypond'` (the derived chart is the sheet's song, and the link opens the sheet first) and `view: 'chords'`; otherwise unchanged.

- [ ] **Step 4: Run the tests to verify they pass**

Same command as Step 2. Expected: PASS, including the existing cases in both files.

- [ ] **Step 5: Commit**

```bash
git -C /Users/nico/src/musicforge/.claude/worktrees/chords-view-address add frontend/src/utils/shareSongLinkLogic.ts frontend/src/utils/shareSongLinkLogic.test.ts frontend/src/components/BarstockViewer.tsx frontend/src/components/BarstockViewer.shareLink.test.tsx
git -C /Users/nico/src/musicforge/.claude/worktrees/chords-view-address commit -m "Share link on the chords view sends a link that opens the chords view, with the sheet's octave and lyrics." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01Qbg5FvKpbpDt2hKgdA7Bpg"
```

### Task 3: A quiet open of the chords view, for the address

**Files:**
- Modify: `frontend/src/hooks/useChordsView.ts`
- Test: `frontend/src/hooks/useChordsView.test.tsx`

**Interfaces:**
- Produces: `ChordsView.openFromAddress: () => void` — the same as `open()` (same guards, same busy, same stale-drop, same switch on success) except that it never calls `onUnavailable`. `open()` is unchanged.

- [ ] **Step 1: Write the failing tests** (use the file's `setup()` and `fetchForm`)

```ts
  it('openFromAddress opens a good form like open()', async () => {
    fetchForm.mockResolvedValue(form);
    const { result, switchToDerivedChart, onUnavailable } = setup();
    await act(async () => { result.current.openFromAddress(); });
    await waitFor(() => expect(switchToDerivedChart).toHaveBeenCalledTimes(1));
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it('openFromAddress says nothing for a null form, a rejected fetch or a multi-score form', async () => {
    const multi = { ...form, unresolved: [...form.unresolved, 'multi-score'] };
    for (const outcome of [Promise.resolve(null), Promise.reject(new Error('offline')), Promise.resolve(multi)]) {
      fetchForm.mockReset();
      fetchForm.mockReturnValue(outcome);
      const { result, switchToDerivedChart, onUnavailable, unmount } = setup();
      await act(async () => { result.current.openFromAddress(); });
      await waitFor(() => expect(result.current.busy).toBe(false));
      expect(switchToDerivedChart).not.toHaveBeenCalled();
      expect(onUnavailable).not.toHaveBeenCalled();
      unmount();
    }
  });
```

Match the multi-score form to how the existing test "says not available for a multi-score form" builds one, if it differs.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/chords-view-address/frontend test -- src/hooks/useChordsView.test.tsx`
Expected: FAIL, `openFromAddress is not a function`.

- [ ] **Step 3: Implement**

Move the body of `open` into an inner `run(quiet: boolean)` (a `useCallback` on `[lyrics]` as today); `open = () => run(false)`, `openFromAddress = () => run(true)`; in `run`, the `onUnavailable` call happens only when `!quiet`. Add `openFromAddress` to the `ChordsView` interface with a one-line doc: a link asked for the chords view; if it cannot open, the PDF stays and nothing is said (ruling 3).

- [ ] **Step 4: Run the tests to verify they pass**

Same command. Expected: PASS, all old cases too.

- [ ] **Step 5: Commit**

```bash
git -C /Users/nico/src/musicforge/.claude/worktrees/chords-view-address add frontend/src/hooks/useChordsView.ts frontend/src/hooks/useChordsView.test.tsx
git -C /Users/nico/src/musicforge/.claude/worktrees/chords-view-address commit -m "The chords view can be opened from a link without a notice when it is not there." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01Qbg5FvKpbpDt2hKgdA7Bpg"
```

### Task 4: The address follows the chords view, and a link opens it

**Files:**
- Create: `frontend/src/hooks/useChordsViewAddress.ts`
- Modify: `frontend/src/App.tsx` (call the hook right after `useChordsView`, near line 583)
- Test: `frontend/src/App.chordsView.test.tsx` (mount site)

**Interfaces:**
- Consumes: `chordsAddressStep`, `chordsAddressShown`, `ChordsAddressShown` (Task 1); `ChordsView.openFromAddress`, `available`, `busy` (Task 3).
- Produces: `export function useChordsViewAddress(args: { shown: ChordsAddressShown; chartSlug: string | null; chartVersion: string | undefined; available: boolean; busy: boolean; following: boolean; openFromAddress: () => void }): void`

Hook behaviour: reads `useLocation()` and `useNavigate()` itself. A ref `triedFor: string | null`; the chart key is `` `${chartSlug}|${chartVersion ?? ''}` ``; `tried = triedFor.current === key`. In one `useEffect` on `[location.pathname, location.search, shown, chartSlug, chartVersion, available, busy, following]`: if `shown === 'chords'` set `triedFor.current = key`; then take `chordsAddressStep(...)`; on `open`, set `triedFor.current = key` and call `openFromAddress()`; on `write`, `navigate({ pathname: location.pathname, search: step.search, hash: location.hash }, { replace: true, state: location.state })`. Read `openFromAddress` through a ref updated in a layout effect, so it is not a dependency.

App call:

```ts
useChordsViewAddress({
  shown: chordsAddressShown(songViewer.viewer),
  chartSlug: openSongTitle ? toSongSlug(openSongTitle) : null,
  chartVersion: openChartVersion,
  available: chordsView.available,
  busy: chordsView.busy,
  following: isFollowing,
  openFromAddress: chordsView.openFromAddress,
});
```

Import `toSongSlug` from `@/utils/songSlug` if App does not already. A two-line comment above the call: the address says when the chords view is open (#68); every write replaces, and a follower's address is left alone.

- [ ] **Step 1: Write the failing mount-site tests in `App.chordsView.test.tsx`**

Changes to the harness:
- add `following: false`, `location: ''`, `navType: ''` to `h`; reset them in `beforeEach`;
- the GrooveSync mock returns `isFollowing: h.following` (a getter or a factory read at call time, as `h.profile` is);
- add `openFromRoute: vi.fn(), setLoadingFromRoute: vi.fn()` to the `useSongViewer` mock (SongRoute mounts on `/song/...`);
- a probe and an address-taking `ui`:

```tsx
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import { toSongSlug } from '@/utils/songSlug';

const SLUG = toSongSlug(TITLE); // 'cant-help-lovin-dat-man'
function LocationProbe() {
  const loc = useLocation();
  h.location = `${loc.pathname}${loc.search}`;
  h.navType = useNavigationType();
  return null;
}
const ui = (at = '/') => <MemoryRouter initialEntries={[at]}><App /><LocationProbe /></MemoryRouter>;
```

Existing cases keep calling `ui()`. New `describe('App: the chords view in the address (#68)')`:

```tsx
  it('(a) a link with view=chords opens the chords view, saying nothing', async () => {
    render(ui(`/song/${SLUG}?view=chords`));
    await waitFor(() => expect(h.switchToDerivedChart).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(copy.notAvailable)).toBeNull();
  });

  it('(b) the chords view up puts view=chords in the address, replacing', async () => {
    h.viewer = barstockViewer({ derived: true, sheetReturn: pdfViewer });
    render(ui(`/song/${SLUG}?key=f`));
    await waitFor(() => expect(h.location).toBe(`/song/${SLUG}?key=f&view=chords`));
    expect(h.navType).toBe('REPLACE');
  });

  it('(c) Sheet music takes view out of the address, replacing, and does not reopen', async () => {
    h.viewer = barstockViewer({ derived: true, sheetReturn: pdfViewer });
    const { rerender } = render(ui(`/song/${SLUG}`));
    await waitFor(() => expect(h.location).toBe(`/song/${SLUG}?view=chords`));
    h.viewer = pdfViewer;
    rerender(ui(`/song/${SLUG}`));
    await waitFor(() => expect(h.location).toBe(`/song/${SLUG}`));
    expect(h.navType).toBe('REPLACE');
    expect(h.fetchForm).not.toHaveBeenCalled();
    expect(h.switchToDerivedChart).not.toHaveBeenCalled();
  });

  it('(d) a link to a chart with no chords view opens the PDF, says nothing, and drops view', async () => {
    h.catalog = [row({ chart_sha256: undefined })];
    render(ui(`/song/${SLUG}?view=chords`));
    await waitFor(() => expect(h.location).toBe(`/song/${SLUG}`));
    expect(h.fetchForm).not.toHaveBeenCalled();
    expect(h.switchToDerivedChart).not.toHaveBeenCalled();
    expect(screen.queryByText(copy.notAvailable)).toBeNull();
  });

  it('(e) a link whose form does not come says nothing and drops view once the fetch settles', async () => {
    h.fetchForm.mockResolvedValue(null);
    render(ui(`/song/${SLUG}?view=chords`));
    await waitFor(() => expect(h.location).toBe(`/song/${SLUG}`));
    expect(h.fetchForm).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(copy.notAvailable)).toBeNull();
  });

  it('(f) a follower: the address is neither read nor written', async () => {
    h.following = true;
    render(ui(`/song/${SLUG}?view=chords`));
    await act(async () => {});
    expect(h.fetchForm).not.toHaveBeenCalled();
    expect(h.location).toBe(`/song/${SLUG}?view=chords`);
    expect(h.navType).toBe('POP');
  });

  it('(g) a chart open from a setlist keeps the setlist address', async () => {
    h.viewer = barstockViewer({ derived: true, sheetReturn: pdfViewer });
    render(ui('/setlist/abc'));
    await act(async () => {});
    expect(h.location).toBe('/setlist/abc');
  });
```

`(c)` mounts with the derived viewer first, so the chords view was shown before the PDF came back; that is what marks it tried. If the `/setlist/abc` route in `(g)` reaches an un-mocked context, mock `./components/SetlistViewer` to `() => null` in this file.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/chords-view-address/frontend test -- src/App.chordsView.test.tsx`
Expected: the new cases (a) to (e) FAIL (no open, no address change); (f) and (g) may already pass. The old cases still pass.

- [ ] **Step 3: Implement `useChordsViewAddress` and the App call** as in the Interfaces block.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/chords-view-address/frontend test -- src/App.chordsView.test.tsx`
Expected: PASS, all cases.

Also run the neighbouring App specs that share the `useSongViewer` mock shape, since App now calls one more hook:
Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/chords-view-address/frontend test -- src/App.`
Expected: PASS (except nothing; if an App spec mocks `useChordsView` without `openFromAddress`, add `openFromAddress: vi.fn()` to that mock).

- [ ] **Step 5: Commit**

```bash
git -C /Users/nico/src/musicforge/.claude/worktrees/chords-view-address add frontend/src/hooks/useChordsViewAddress.ts frontend/src/App.tsx frontend/src/App.chordsView.test.tsx
git -C /Users/nico/src/musicforge/.claude/worktrees/chords-view-address commit -m "The chart's address says when the chords view is open, so a reload keeps it and a link opens it." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01Qbg5FvKpbpDt2hKgdA7Bpg"
```

(Add any other App spec touched in Step 4 to the `git add`.)

### Task 5: Gates

**Files:** none new.

- [ ] **Step 1: Full test suite**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/chords-view-address/frontend test`
Expected: all pass except the known laptop failure `src/hooks/useIncludeStamp.import.test.tsx`.

- [ ] **Step 2: Lint**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/chords-view-address/frontend run lint`
Expected: no errors (old warnings tolerated; no new warning in the files this plan touched).

- [ ] **Step 3: Typecheck**

Run: `npx tsc -b /Users/nico/src/musicforge/.claude/worktrees/chords-view-address/frontend/tsconfig.json`
Expected: exit 0, no output.

- [ ] **Step 4: Fix and commit only if a gate failed**

Fix in the file the failure names, rerun that gate, commit with a plain sentence and the two trailer lines. Do not push.

## By-eye steps

1. Signed in on https://www.musicforge.org, open https://www.musicforge.org/song/cant-help-lovin-dat-man and, in the chart's ⋯ menu, tap Chord chart. Pass: the chords view shows and the address bar ends in `view=chords` (after any `key=` or other part). Fail: the address bar is unchanged. (If this chart has no Chord chart row on prod, use any catalog chart whose ⋯ menu offers Chord chart, and that chart's address, in every step below.)
2. With the chords view from step 1 up, reload the page. Pass: the chart reopens on the chords view (it may show the sheet for a moment first). Fail: it stays on the sheet music.
3. From the chords view, tap Sheet music in the ⋯ menu. Pass: the sheet music shows and `view=chords` is gone from the address. Fail: the address still says `view=chords`, or the chords view comes back by itself.
4. Open https://www.musicforge.org (Home), then open https://www.musicforge.org/song/cant-help-lovin-dat-man, tap Chord chart, then press the browser's Back button once. Pass: Back leaves the chart (Home shows). Fail: Back shows the sheet music of the same chart.
5. On the chords view, tap Share link in the ⋯ menu (on a desktop it copies; "Link copied" shows). Paste the link into a new tab. Pass: the pasted link ends in `view=chords`, and the new tab opens the same chart on its chords view in the same key. Fail: no `view=chords` in the link, or the new tab shows the sheet music.
6. Open a PDF you imported into your own Drive from Home, then add `?view=chords` to the end of its address in the address bar and press Enter. Pass: the PDF opens, no message about the chords view appears, and `view=chords` is gone from the address. Fail: a message appears, or anything other than the PDF shows.
7. Two devices on one band's Groove Sync session: the leader opens https://www.musicforge.org/song/cant-help-lovin-dat-man and shares it; the follower joins. The leader taps Chord chart, then Sheet music. Pass: the follower's chart switches to the chords view and back with the leader, and the follower's address bar does not change. Fail: the follower's view flickers, does not follow, or its address changes.

## Picks made in this plan

1. The address is written by a small hook in App that watches what the viewer shows, not by the song viewer reducer. Cost if wrong: a key or tempo change on the chords view writes the address twice (the reducer drops `view`, the hook puts it back), both as replaces; harmless unless something reads the address between the two.
2. Only `/song/:slug` addresses carry the view. A chart opened from a setlist (address `/setlist/:id`) keeps no view, so reloading a setlist shows the sheet music. Cost: a setlist reader who reloads loses the chords view, as today.
3. Ruling 3 is extended to every case where a link's chords view cannot open (the form file does not come, is a multi-score Core, or cannot be drawn): the PDF shows, nothing is said, and `view` is removed from the address. Cost: someone offline who follows a link sees the PDF with no word why.
4. Whether the chords view is offered is judged when the PDF first shows. If the chart's version reaches the catalog only later, `view` has already been removed. Cost: a rare link opens on the PDF; a reload fixes it.
5. Share link from the chords view sends the sheet's whole link (octave and lyrics language too, not only key, tempo and time) plus `view=chords`. Cost: none known; the receiver's route reads all five.
6. `view` is written last in the query and only the exact value `chords` counts; any other `view=` value is left in the address and ignored while the PDF shows. Cost: a hand-typed `view=Chords` opens the PDF.
7. A BarStock chart (not the chords view of a LilyPond chart) ignores `view=chords` and leaves it in the address. Cost: a stray parameter in that address; nothing changes on screen.
8. Nothing changes in the BarStock viewer's own behaviour; it has no second view. The one BarStock viewer change is its Share link on the chords view. The PDF viewer's Share link is unchanged: the PDF view carries no parameter.
9. On a reload, the sheet music shows for the time the form file takes to load, then the chords view. Cost: a short flash of the sheet; drawing the chords view first would mean opening the derived chart before the PDF, a larger change.
10. No end-to-end browser spec is added; the mount-site tests in `App.chordsView.test.tsx` and the by-eye steps cover it. Cost: the real router and the real song viewer are not exercised together until a person runs the by-eye steps.
