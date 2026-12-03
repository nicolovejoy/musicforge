# Home and Browse merge, Phase 2: wide Home, two panes (#1019) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** At 1024 px and up, Home is two panes: the launcher on the left, the whole catalog (`CatalogSection`) on the right, driven by Home's one search box; under 1024 px Home and `/browse` behave as today.

**Architecture:** `useSongBrowser` stays in `App`, and its one state (query, filter, sort) feeds both `/browse` and wide Home: `HomePage` gets the catalog props as one `catalogPane` object and binds its own box to the shared query when wide. A `useWideLayout` hook reads `(min-width: 1024px)` through `matchMedia` at render (`useSyncExternalStore`), and `HomePage` switches between today's tree and the two-pane tree on it. `CatalogSection` gains a `'pane'` layout that owns its scroll box, so the A–Z jump, the rail and the letter bubble live inside the pane.

**Tech Stack:** React 19, TypeScript 5.9, Tailwind 3 (default screens, `lg` = 1024 px), Vitest 4 (happy-dom for component tests), Playwright 1.65 (Edge locally, WebKit on demand).

**Spec:** `docs/superpowers/specs/2026-11-27-home-browse-merge-design.md` (Phase 2 only; read all phases). Phase 1's plan: `docs/superpowers/plans/2026-11-27-home-browse-merge-phase-1.md`.

**Web.** Branch `web/1019-phase-2-wide-home` in the worktree `/Users/nico/src/musicforge/.claude/worktrees/1019-p2`. One PR, not merged by the builder.

**Starts from Phase 1 in full.** This plan was written on Phase 1's first commit (`0ac96611`, `CatalogSection.tsx`). It assumes Phase 1's Task 3 has landed exactly as its plan writes it: `frontend/src/components/catalogScrollLogic.ts` (`catalogScrollRootKind`, `letterJumpIndex`, `letterJumpPlan`) and a `scrollRoot?: HTMLElement | null` prop on `CatalogSection` that `handleLetterSelect` reads. The implementer starts from a branch that has it (rebase this branch on Phase 1's final commit first; Task 1 checks).

## Decisions taken here (the controller will not be asked)

1. **One `useSongBrowser`, shared by prop.** It stays in `App`; `/browse` gets it as today and `HomeRoute` passes the same values down as `catalogPane` (a `CatalogSectionProps` minus layout fields). Reason: Phase 1 already shaped `CatalogSection` for this, and a context would add a second way in for no gain.
2. **Wide Home binds its box to the shared query; narrow Home keeps its own local query and overlay.** Reason: "under 1024 px nothing changes"; a shared query at narrow width would open the overlay on Home with whatever was last typed on `/browse`.
3. **The left pane stays as it is while a query is typed** (recents, setlists, bands, live row, not dimmed). Reason: the spec, rule 4 ("Wide: typing filters the right pane and the left stays").
4. **One component switch in `HomePage`, not CSS-only.** The overlay, Enter, Escape and the footer differ in behavior, not just style, so CSS cannot carry them; and with one reading of the width the layout and the behavior cannot disagree. The width is read by `useWideLayout()`: `useSyncExternalStore` over `matchMedia('(min-width: 1024px)')`. The snapshot is read at render; the subscription is the MediaQueryList's `change` event, which fires only when the answer flips (an iPad rotating 1180 to 820), not on every resize. This is how this plan reads the spec's "read once per render, not a resize listener of our own"; a render-time read with no subscription would leave a rotated iPad in the wrong layout until something else re-renders. Say so in the PR.
5. **Wide only when the pane is wired:** `wide = useWideLayout() && catalogPane !== undefined`. Reason: a bare `HomePage` (every existing unit test; happy-dom's window is 1024 wide) stays the launcher.
6. **One ranking, Browse's.** Wide Enter opens `firstShownSong(allSongs, query)`: the first row `SongList` draws (Browse's filter and order, same-title rows collapsed). `searchLauncher` is **not** retired in this phase: narrow Home's overlay still uses it (and `getLauncherKeyAction`, `LAUNCHER_RESULT_LIMIT`, `markMatch`). Phase 3 retires them. `/browse` keeps its own Enter rule (#404, only a sole match opens) in this phase.
7. **The filter trims the query.** `filterCatalogRows` matches on `normalizeForSearch(query.trim())`; spaces alone do not filter. Reason: Home's launcher always trimmed, and a box that empties the list on a stray space reads as broken. On `/browse` this is the only behavior change besides the A–Z fix below.
8. **The query stays after an open on wide Home.** Closing the chart lands back on the same filtered pane. Reason: the pane is Browse's list, and Browse keeps its query on return.
9. **Opens from the pane close to `/`.** `openBrowseSong` takes an optional `sourceOverride`; Home passes `{ from: 'search', returnPath: '/' }`, the source Home's launcher already uses. Reason: a `catalog` source closes to `/browse` (`songViewerReducer.closeDestinationFor`), which would drop the person on the Browse page. Spin already returns to where it started.
10. **Controls stay put at the top of the pane; only the list scrolls.** The A–Z rail and its letter bubble are `absolute` inside the pane's frame (not inside the scroll box). Reason: Spin, the filter and the rail stay reachable however far the list is scrolled, and the rail cannot sit on the page.
11. **`CatalogSection` owns the pane's scroll box**, and the jump uses it as its root; the `scrollRoot` prop from Phase 1 is removed (no caller ever passed it). Reason: if `HomePage` owned the scroller the controls would scroll with the list and the rail could not be placed in the pane.
12. **Wide Home's footer drops Spin and "Browse all N songs A–Z"**; the pane has Spin and is the catalog. The what's-new line and "Start or join a band" stay. Reason: one Spin per screen (and one `Spin — pick a random song (s)` title for the specs).
13. **Left pane 400 px; the pair fills the viewport under the nav:** `h-[calc(100dvh-6rem)]` (`main` is `pt-20 pb-4`). The setlist and band grids are two columns in the left pane (their `min-[1000px]:grid-cols-4` reads the viewport and would cram four cards into 400 px).
14. **e2e pins widths per describe:** `test.use({ viewport: { width, height: 900 } })` in a `for` over the widths; Home's narrow tests run at 390 and 820, the new wide spec at 1180 and 1440. Reason: Playwright's `devices['Desktop Chrome']` is 1280 x 720, so every unpinned spec that opens `/` now sees wide Home.
15. **WebKit runs the two Home specs too:** the config's WebKit `testMatch` grows `home-(launcher|wide)`. Reason: the spec's phase gate is WebKit for the touched specs, and the pane's scroll is exactly what the iPad (Safari) needs.

## What the code says that the spec does not

- **"The type-ahead overlay" is Home's own results listbox** (`HomePage.tsx`, `id="home-launcher-results"`, the absolute panel under the box). `SearchOverlay.tsx` / `searchOverlayLogic.ts` are the `f` / Cmd+K command palette, global, and stay; Phase 4 touches `searchOverlayLogic` only for `/browse`.
- **Playwright's default viewport is 1280 x 720** (`devices['Desktop Chrome']`, `playwright.config.ts`), so wide Home reaches every spec that opens `/` without a viewport. Of those, three need edits (Task 6): `home-launcher.spec.ts` (heading count 0 on `/`, the option-based type-ahead tests), `studio-ground.spec.ts` (`getByRole('option')` before Enter, line 86), `nav-focus-ring.spec.ts` (tabs to the Browse link within 15 stops, line 111; the pane adds about six). Checked and expected unchanged: `readability-sweep.spec.ts` (runs at 834), `nav-phone-width.spec.ts` (390, 375), `device-render-notice.spec.ts` (clicks the Browse link), `device-library.spec.ts`, `direct-link-render-offline.spec.ts`, `render-switch-on.spec.ts`, `drive-reconnect.spec.ts`, `join-link-landing.spec.ts`, `consent-gate.spec.ts`, `public-pages.spec.ts`, `signup-contrast.spec.ts` (signed-out or gate-covered `/`). Task 1's full-suite baseline and Task 8's re-run settle it.
- **`#root` is the page scroller** (`frontend/src/index.css:11-37`: `html, body { overflow: hidden }`, `body { position: fixed }`, `#root { overflow-y: auto }`). `window.scrollY` is always 0; "the page did not scroll" is `#root.scrollTop === 0`.
- **`main` is `container mx-auto px-4 pt-20 pb-4`** (`App.tsx:1329`): at 1180 px the content box is 992 px (Tailwind's `lg` container), at 1440 px 1248 px. `HomePage`'s `max-w-[1072px]` is dropped when wide so the panes use the container.
- **`SongList`'s grid columns read the viewport** (`md:grid-cols-2 xl:grid-cols-3`), not the pane: two columns in a ~540 px pane at 1024 to 1279, three in ~800 px at 1440. Acceptable; noted for Phase 3.

## Global Constraints

- Web only. Visible change: Home at 1024 px and up; on `/browse`, only the A–Z landing (Task 4) and the trimmed query (Task 2). Under 1024 px Home is unchanged. The Browse tab stays.
- Pure logic in `*Logic.ts` with Vitest tests; components are thin shells.
- Reader-facing strings are not added inline. The one new string (the pane's accessible name) goes in `frontend/src/content/home.json`.
- The translucent-chrome rule does not apply (nothing here floats over a chart).
- File tools for files, absolute paths always, never `cd` in Bash. This worktree's Bash guard refuses shell variables and loops: one literal command per call, exactly as written below.
- Commands run from the frontend dir without `cd`:
  - unit: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend test -- <args>`
  - lint: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend run lint`
  - types: `/Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend/node_modules/.bin/tsc -b /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend` (the `build` script runs `tsc -b` in `frontend/`; `npm --prefix … exec -- tsc -b` would build the shell's cwd instead, so name the project path).
  - `npm --prefix … test` and `run …` run in `frontend/` (npm sets the script's cwd to the package); only `exec` keeps the shell's cwd.
- e2e: Playwright headless only, Edge (the `chromium` project uses `channel: 'msedge'` locally). Port 5180 belongs to the main checkout; this worktree uses **5184** through `PLAYWRIGHT_PORT`, which both `playwright.config.ts` (`baseURL`) and the `dev:e2e` script (`--port ${PLAYWRIGHT_PORT:-5180} --strictPort`) read. Prefix every e2e command with `env PLAYWRIGHT_PORT=5184`. Never `--headed`, `--ui`, `--debug` or `PWDEBUG`. The config already sets local traces to `screenshots: false`; add no video. Never touch port 5173.
- The worktree has no `node_modules`; it gets its own `npm ci` in `frontend/` (Task 1). A symlinked `node_modules` breaks e2e.
- Edits inside `lilypond-data` are forbidden.
- Commit messages start with "Web: " and end with the `Co-Authored-By:` trailer line the implementing session's attribution names (Phase 1 used `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`; this plan was committed with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`). In the commit commands below, `<the session's trailer>` stands for that whole line: put the line itself there, not the placeholder. Stage files by explicit path, never `git add -A` or `.`.
- Known failure on this laptop before this work: `src/hooks/useIncludeStamp.import.test.tsx`. Ignore that one in a full `npm test`.
- A test file that renders anything importing `SongList` or `BrowseNewSetlist` needs `vi.mock('@/firebase', () => ({ db: {}, auth: {} }));` (CI has no `VITE_FIREBASE_*`; see `CatalogSection.test.tsx`).

## Review Focus

1. **An iPad rotating across 1024 px** (1180 landscape to 820 portrait and back) with text typed: the layout flips without a reload; the narrow box starts empty, the shared query stays in the pane and on `/browse`; nothing throws. Pinned: Task 5's subscribe test, Task 7's resize test.
2. **A query of spaces, or no match:** Enter opens nothing, the pane shows the whole list (spaces) or "No songs found" (no match). Pinned in Task 2.
3. **A repeated title** (two renditions of one song): Enter opens the row `SongList` draws, and the A–Z jump lands on that letter's first drawn row, not one row late per duplicate. Pinned in Task 2 and Task 4.
4. **The catalog loading or unreachable on wide Home:** the pane shows the spinner or "Can't reach the server" with Try again; Enter does nothing. Pinned: Task 2 (`firstShownSong([], 'lush')` is null) and the existing `CatalogSection` unavailable test.
5. **Closing a chart opened from wide Home** (Enter, a card tap, Spin) lands on `/` with the query kept, never on `/browse`. Pinned: Task 3's close tests, Task 7's three e2e.

By eye on the preview host (not testable here): the hero's focus glow is not clipped by the left pane's scroll box (`p-1` gives it room); a banner over the routes (catalog outage, Drive error) makes `#root` scroll by the banner's height and no more.

## Seen, not fixed (for Phase 3)

- `searchLauncher`, `getLauncherKeyAction`, `LAUNCHER_RESULT_LIMIT`, `markMatch` and the results listbox serve only narrow Home now; Phase 3 moves narrow Home to the shared query and the filtered list and deletes them (and their tests in `homeLogic.test.ts`, `HomePage.test.tsx`).
- Narrow Home's local query and wide Home's shared query are two states; Phase 3 makes it one, which also fixes the box emptying on rotation.
- `/browse` still opens only a sole match on Enter (`songToOpenOnSearchSubmit`, `browse-search-return.spec.ts`), wide Home the first row. The spec's rule 4 ("Enter opens the first song shown") wins when `/browse` becomes an address (Phase 4); the #404 helper and its "many is a no-op" e2e go then.
- `CatalogSection`'s `'page'` layout has no pinned controls; Phase 3's narrow section needs them (`sticky`, under the fixed nav) with `showSearch={false}`.
- A `catalog` source still closes to `/browse` (`songViewerReducer.ts:322`); Phase 4 changes it. Wide Home avoids it with Task 3's override.
- `SongList`'s columns read the viewport, not the pane (see above).

---

### Task 1: Setup and the baseline

No commit.

- [ ] **Step 1: Check Phase 1 is in full**

Run: `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p2 log --oneline -4`
Expected: Phase 1's "the catalog's A–Z jump takes a scroll root" commit is in the list, and `/Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend/src/components/catalogScrollLogic.ts` exists and exports `letterJumpIndex`, `letterJumpPlan`, `catalogScrollRootKind`; `CatalogSection.tsx` has the `scrollRoot` prop. If not, stop and tell the controller: this plan's Task 4 edits that code.

- [ ] **Step 2: Install the worktree's own dependencies**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend ci`
Expected: ends with "added N packages"; `frontend/node_modules` is a real directory, not a symlink.

- [ ] **Step 3: Check port 5184 is free**

Run: `lsof -nP -iTCP:5184 -sTCP:LISTEN`
Expected: no output.

- [ ] **Step 4: Baseline the whole Edge suite on the unchanged code**

Run: `env PLAYWRIGHT_PORT=5184 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend run test:e2e`
Expected: write down every failing or skipped test by name here (a spec that needs the locally fetched engine may fail in a worktree that lacks `frontend/public/engine/`). Task 8 compares against this list, not against "all green".

---

### Task 2: One filter, one Enter pick

**Files:**
- Modify: `frontend/src/components/browseFilterLogic.ts` (add `filterCatalogRows`)
- Modify: `frontend/src/components/browseFilterLogic.test.ts`
- Modify: `frontend/src/hooks/useSongBrowser.ts:23-31` (the `allSongs` memo calls `filterCatalogRows`)
- Modify: `frontend/src/utils/browseSearchSubmitLogic.ts` (add `firstShownSong`)
- Modify: `frontend/src/utils/browseSearchSubmitLogic.test.ts`

**Interfaces:**
- Produces (Task 6 uses `firstShownSong`):

```ts
// browseFilterLogic.ts
/** Browse's list (#1019: also wide Home's pane): the public-domain filter, the sort,
 *  then the query on title or composer, folded by normalizeForSearch and trimmed
 *  (nothing but spaces filters nothing). */
export function filterCatalogRows(
  catalog: SongSummary[],
  opts: { query: string; publicDomainOnly: boolean; sortMode: BrowseSortMode },
): SongSummary[];

// browseSearchSubmitLogic.ts
/** Wide Home's Enter (#1019): the first row the catalog pane draws, i.e.
 *  dedupeByTitle(visibleSongs)[0]. Null when the query is empty or spaces, or nothing is shown. */
export function firstShownSong(visibleSongs: SongSummary[], query: string): SongSummary | null;
```

- [ ] **Step 1: Write the failing tests**

In `browseFilterLogic.test.ts`, a `describe('filterCatalogRows')` with:
- `it('with no query returns the pool in the sort order')`: `filterCatalogRows(catalog, { query: '', publicDomainOnly: false, sortMode: 'title' })` `toEqual(catalog)` (the file's existing `catalog`).
- `it('matches title or composer, folded, and ignores spaces around the query')`: over `[{ title: 'Água de Beber', composer: 'Antônio Carlos Jobim' }, { title: 'Lush Life', composer: 'Billy Strayhorn' }]` (with `default_key: 'c'`), `'  AGUA '` gives `['Água de Beber']`, `'strayhorn'` gives `['Lush Life']`, `'   '` gives both.

In `browseSearchSubmitLogic.test.ts`, a `describe("wide Home's Enter opens the first row shown (#1019)")`:

```ts
const ROWS = [
  { title: 'Água de Beber', default_key: 'd', composer: 'Antônio Carlos Jobim', public: false, first_published_at: '2026-01-01T00:00:00.000Z' },
  { title: 'All of Me', default_key: 'c', composer: 'Gerald Marks', public: true, first_published_at: '2026-02-01T00:00:00.000Z' },
  { title: 'Autumn Leaves', default_key: 'g', composer: 'Joseph Kosma', public: false, first_published_at: '2026-03-01T00:00:00.000Z' },
  { title: 'Lush Life', default_key: 'af', composer: 'Billy Strayhorn', public: false },
] as SongSummary[];
const opens = (query: string, publicDomainOnly = false, sortMode: BrowseSortMode = 'title') =>
  firstShownSong(filterCatalogRows(ROWS, { query, publicDomainOnly, sortMode }), query)?.title ?? null;

it('opens the first row in Browse order, title or composer: "o" opens Água de Beber (Antônio), where the old launcher ranking opened All of Me', () => {
  expect(opens('o')).toBe('Água de Beber');
});
it('folds case and diacritics', () => expect(opens('AGUA')).toBe('Água de Beber'));
it('a composer match opens', () => expect(opens('kosma')).toBe('Autumn Leaves'));
it('trims the query', () => expect(opens('  lush ')).toBe('Lush Life'));
it('follows the Public domain filter', () => expect(opens('a', true)).toBe('All of Me'));
it('follows Recently added', () => expect(opens('a', false, 'recent')).toBe('Autumn Leaves'));
it('opens nothing for no query, spaces, no match, or an empty list', () => {
  expect(opens('')).toBeNull();
  expect(opens('   ')).toBeNull();
  expect(opens('zzz')).toBeNull();
  expect(firstShownSong([], 'lush')).toBeNull();
});
it('a repeated title opens the row SongList draws (the later of the two)', () => {
  const a = { title: 'Lush Life', default_key: 'af' } as SongSummary;
  const b = { title: 'Lush Life', default_key: 'df' } as SongSummary;
  expect(firstShownSong([a, b], 'lush')).toBe(b);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend test -- src/components/browseFilterLogic.test.ts src/utils/browseSearchSubmitLogic.test.ts`
Expected: FAIL, `filterCatalogRows` and `firstShownSong` are not exported.

- [ ] **Step 3: Implement both, and have `useSongBrowser` call `filterCatalogRows`**

`filterCatalogRows` is the body of today's `allSongs` memo (`applyPublicDomainFilter`, then `sortCatalogRows`, then the title-or-composer `includes`) with the query trimmed before `normalizeForSearch`. `useSongBrowser`'s memo becomes `filterCatalogRows(catalog, { query: searchQuery, publicDomainOnly, sortMode })`; drop its now-unused imports. `firstShownSong` returns null when `query.trim()` is empty, else `dedupeByTitle(visibleSongs)[0] ?? null`.

- [ ] **Step 4: Run them to see them pass, then the suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend test -- src/components/browseFilterLogic.test.ts src/utils/browseSearchSubmitLogic.test.ts`
Expected: PASS.
Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend test`
Expected: all pass but the known `useIncludeStamp.import.test.tsx`.
Run the lint and types commands. Expected: clean.

- [ ] **Step 5: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p2 add frontend/src/components/browseFilterLogic.ts frontend/src/components/browseFilterLogic.test.ts frontend/src/hooks/useSongBrowser.ts frontend/src/utils/browseSearchSubmitLogic.ts frontend/src/utils/browseSearchSubmitLogic.test.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p2 commit -m "Web: Browse's filter becomes one pure function that trims the query, and Enter on a wide Home will open the first row it shows (#1019)" -m "Co-Authored-By: <the session's trailer>"`

---

### Task 3: An open from the catalog can say where CLOSE lands

**Files:**
- Modify: `frontend/src/hooks/useSongViewer.ts` (the `openBrowseSong` type at line 314 and the function at lines 1176-1265)
- Modify: `frontend/src/hooks/useSongViewer.openBrowseSong.test.tsx`

**Interfaces:**
- Produces: `openBrowseSong: (song: SongSummary, explicitKey?: string, sourceOverride?: OpenSource) => Promise<void>`. Absent override: today's behavior (the source resolves to `catalog`, CLOSE goes to `/browse`).

- [ ] **Step 1: Write the failing tests**

In the test file, replace the harness's inline `navigate: vi.fn() as never` with a module-level `let navigateMock: ReturnType<typeof vi.fn>` reset in `beforeEach` (`navigateMock = vi.fn()`) and passed as `navigate: navigateMock as never` (a stable identity; today's inline mock is new each render). Add:

```ts
describe('openBrowseSong source override (#1019, wide Home)', () => {
  const HOME = { from: 'search', returnPath: '/' } as const;

  it('a sheet-music open with an override closes to it', async () => {
    mockGen.mockResolvedValue({ url: 'https://test.local/x.pdf', cached: false, generation_time_ms: 1 });
    const { result } = renderHook(() => useHarness(vi.fn().mockReturnValue('af')), { wrapper });
    await act(async () => { await result.current.songViewer.openBrowseSong(lushLife, undefined, HOME); });
    act(() => result.current.songViewer.close());
    expect(navigateMock).toHaveBeenLastCalledWith('/', { replace: true });
  });

  it('a BarStock open with an override closes to it', async () => {
    const { result } = renderHook(() => useHarness(vi.fn().mockReturnValue('c')), { wrapper });
    await act(async () => { await result.current.songViewer.openBrowseSong(barstockSong, undefined, HOME); });
    act(() => result.current.songViewer.close());
    expect(navigateMock).toHaveBeenLastCalledWith('/', { replace: true });
  });

  it('without an override CLOSE still goes to /browse', async () => {
    mockGen.mockResolvedValue({ url: 'https://test.local/x.pdf', cached: false, generation_time_ms: 1 });
    const { result } = renderHook(() => useHarness(vi.fn().mockReturnValue('af')), { wrapper });
    await act(async () => { await result.current.songViewer.openBrowseSong(lushLife); });
    act(() => result.current.songViewer.close());
    expect(navigateMock).toHaveBeenLastCalledWith('/browse', { replace: true });
  });
});
```

- [ ] **Step 2: Run them to see the first two fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend test -- src/hooks/useSongViewer.openBrowseSong.test.tsx`
Expected: the two override tests FAIL (last call `'/browse'`); everything else passes.

- [ ] **Step 3: Thread the override**

Add the third parameter to the type (extend its doc comment: "`sourceOverride`: same rationale as `openFromCatalog`; wide Home's catalog pane wants CLOSE on `/` (#1019)") and to the function. Pass it as the `sourceOverride` argument of the four opens it makes: the Drive LilyPond branch's `openPdfUrl(built.pdfUrl, built.metadata, undefined, sourceOverride)`, `openBarstock(song, concertKey, sourceOverride)`, the uploaded-PDF branch's `openPdfUrl(…, undefined, sourceOverride)` and the standard branch's `openPdfUrl(result.url, metadata, undefined, sourceOverride)`. No new hook dependency.

- [ ] **Step 4: Run the file, then the suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend test -- src/hooks/useSongViewer.openBrowseSong.test.tsx`
Expected: PASS. Then the full `test`, lint and types commands: clean (but the known failure).

- [ ] **Step 5: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p2 add frontend/src/hooks/useSongViewer.ts frontend/src/hooks/useSongViewer.openBrowseSong.test.tsx`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p2 commit -m "Web: a catalog open can say where closing the chart lands, so a song opened from Home's catalog pane returns to Home (#1019)" -m "Co-Authored-By: <the session's trailer>"`

---

### Task 4: `CatalogSection` gets a pane layout; the A–Z rail sits in it and lands on drawn rows

**Files:**
- Modify: `frontend/src/components/CatalogSection.tsx`
- Modify: `frontend/src/components/CatalogSection.test.tsx`
- Modify: `frontend/src/components/AlphabetSidebar.tsx`
- Modify: `frontend/src/components/catalogScrollLogic.ts` (`letterJumpIndex`)
- Modify: `frontend/src/components/catalogScrollLogic.test.ts`

**Interfaces:**
- Consumes: Phase 1's `letterJumpIndex`, `letterJumpPlan`, `catalogScrollRootKind`.
- Produces (Task 6 relies on these names):

```ts
// CatalogSectionProps: remove `scrollRoot`; add
/** 'page' (default): the list scrolls with the page and the A–Z rail is fixed to the
 *  viewport (/browse; narrow Home in Phase 3). 'pane': fills its parent's height, the
 *  controls stay put, the list scrolls in its own box, and the rail and its letter
 *  bubble sit inside the pane (wide Home, #1019). */
layout?: 'page' | 'pane';
/** False hides the section's own search box: Home's box drives `searchQuery` (one search box, #1019). Default true. */
showSearch?: boolean;

// AlphabetSidebarProps: add
/** 'viewport' (default): fixed to the screen, as on /browse. 'pane': absolute, inside the nearest positioned ancestor. */
placement?: 'viewport' | 'pane';
```

DOM hooks the e2e and tests use: the rail's outer `div` gets `data-testid="alphabet-rail"`, the letter bubble's outer `div` `data-testid="alphabet-bubble"`; in the pane layout the frame is `data-catalog-layout="pane"` and the scroll box `data-testid="catalog-pane-scroll"`.

- [ ] **Step 1: Write the failing tests**

`catalogScrollLogic.test.ts`, in `describe('letterJumpIndex')`:

```ts
it('counts drawn rows: a repeated title is one row, as SongList draws it', () => {
  const songs = [{ title: 'Autumn Leaves' }, { title: 'Autumn Leaves' }, { title: 'Body and Soul' }];
  expect(letterJumpIndex(songs, 'B')).toBe(1);
});
```

`CatalogSection.test.tsx` (its `props()` helper already exists):
- `it('hides its own search box when showSearch is false')`: default render has `screen.getByPlaceholderText('Search songs...')`; with `showSearch: false`, `screen.queryByPlaceholderText('Search songs...')` is null and Spin is still there (`screen.getByTitle('Spin — pick a random song (s)')`).
- `it('in the page layout the A–Z rail is fixed to the viewport')`: `availableLetters: ['A', 'B']`; `screen.getByTestId('alphabet-rail').className` contains `fixed`; `screen.queryByTestId('catalog-pane-scroll')` is null.
- `it('in the pane layout the list scrolls in its own box and the rail and bubble sit inside the pane')`: `layout: 'pane'`, `availableLetters: ['A', 'B']`. The rail's class contains `absolute` and not `fixed`; `rail.closest('[data-catalog-layout="pane"]')` is not null; `screen.getByTestId('catalog-pane-scroll').contains(rail)` is false; the spinner (`catalogState: 'loading'`) is inside the scroll box (`screen.getByTestId('catalog-pane-scroll').querySelector('.animate-spin')` is not null). Then `fireEvent.click(screen.getByRole('button', { name: 'A' }))` and `screen.getByTestId('alphabet-bubble').className` contains `absolute`.

- [ ] **Step 2: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend test -- src/components/catalogScrollLogic.test.ts src/components/CatalogSection.test.tsx`
Expected: the four new tests FAIL; the existing ones pass.

- [ ] **Step 3: `letterJumpIndex` counts drawn rows**

Walk `songs`, skipping a title already seen (a `Set` of titles), counting drawn rows; return the count at the first unseen title whose `sortLetter(title)` is `letter`, else -1. Same order as `dedupeByTitle` (a `Map` keeps the first position). Update its doc comment: the index among drawn rows (`[data-song-index]`), which settles Phase 1's "Seen, not fixed" duplicate drift.

- [ ] **Step 4: `AlphabetSidebar` takes a placement**

`placement === 'pane'`: rail classes `absolute right-1 top-1/2 -translate-y-1/2 z-30 select-none`, bubble `absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 pointer-events-none`; otherwise today's `fixed …` strings unchanged. Add the two `data-testid`s. Nothing else changes (touch and mouse handlers read `getBoundingClientRect`, which is placement-agnostic).

- [ ] **Step 5: `CatalogSection` lays out per `layout`**

Build the existing JSX as three pieces, unchanged inside: `controls` (the two rows; the `SearchBar` wrapper `div` renders only when `showSearch !== false`), `body` (the unavailable / loading / list-and-"End of list" chain), `rail` (`AlphabetSidebar` with `placement={layout === 'pane' ? 'pane' : 'viewport'}`).
- `'page'`: `<>{controls}{body}{rail}</>`, the same DOM as today.
- `'pane'`:

```tsx
<div data-catalog-layout="pane" className="relative flex h-full flex-col">
  {controls}
  <div ref={setPaneScroller} data-testid="catalog-pane-scroll" className="scrollbar-thin min-h-0 flex-1 overflow-y-auto pr-8">
    {body}
  </div>
  {rail}
</div>
```

`const [paneScroller, setPaneScroller] = useState<HTMLDivElement | null>(null);` (state, so the jump's callback sees the element once mounted). In `handleLetterSelect`, the root becomes `const jumpRoot = layout === 'pane' ? paneScroller : null;` everywhere Phase 1 read `scrollRoot`, with `[songs, layout, paneScroller]` as its dependencies. Remove the `scrollRoot` prop and its doc line. `pr-8` keeps the cards clear of the rail.

- [ ] **Step 6: Tests, suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend test -- src/components/catalogScrollLogic.test.ts src/components/CatalogSection.test.tsx`
Expected: PASS. Then the full `test`, lint and types commands: clean.

- [ ] **Step 7: `/browse` still works**

Run: `env PLAYWRIGHT_PORT=5184 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend run test:e2e -- e2e/browse-search-return.spec.ts e2e/smoke.spec.ts e2e/drive-upload.spec.ts e2e/drive-reconnect.spec.ts e2e/tricky-titles.spec.ts`
Expected: as in Task 1's baseline.

- [ ] **Step 8: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p2 add frontend/src/components/CatalogSection.tsx frontend/src/components/CatalogSection.test.tsx frontend/src/components/AlphabetSidebar.tsx frontend/src/components/catalogScrollLogic.ts frontend/src/components/catalogScrollLogic.test.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p2 commit -m "Web: the catalog list can fill a pane, with its own scroll box and the A-Z rail inside it, and an A-Z jump lands on the letter's first drawn row (#1019)" -m "Co-Authored-By: <the session's trailer>"`

---

### Task 5: The wide-layout read

**Files:**
- Create: `frontend/src/hooks/wideLayoutLogic.ts`
- Create: `frontend/src/hooks/wideLayoutLogic.test.ts`
- Create: `frontend/src/hooks/useWideLayout.ts`

**Interfaces:**
- Produces (Task 6):

```ts
// wideLayoutLogic.ts
/** Tailwind's `lg` (default screens; tailwind.config.js overrides none): the two-pane Home (#1019). */
export const WIDE_LAYOUT_QUERY = '(min-width: 1024px)';
export type MatchMediaLike = (query: string) => Pick<MediaQueryList, 'matches' | 'addEventListener' | 'removeEventListener'>;
/** True at 1024 px and up. No matchMedia (SSR, an old test env) or a throw: false. */
export function readWideLayout(matchMedia?: MatchMediaLike): boolean;
/** Calls `onChange` when the answer flips (MediaQueryList `change`, not resize). Returns the unsubscribe. */
export function subscribeWideLayout(onChange: () => void, matchMedia?: MatchMediaLike): () => void;

// useWideLayout.ts
/** Read at render; re-renders only when the width crosses 1024 px. */
export function useWideLayout(): boolean; // useSyncExternalStore(subscribeWideLayout, readWideLayout, () => false)
```

The default `matchMedia` argument is `window.matchMedia` bound to `window` when `typeof window !== 'undefined'` and it exists, as `displayMode.ts` does.

- [ ] **Step 1: Write the failing tests** (`wideLayoutLogic.test.ts`, node environment)

```ts
function fakeMatchMedia(matches: boolean) {
  const listeners = new Set<() => void>();
  const mql = {
    matches,
    addEventListener: vi.fn((_: string, cb: () => void) => listeners.add(cb)),
    removeEventListener: vi.fn((_: string, cb: () => void) => listeners.delete(cb)),
  };
  const fn = vi.fn(() => mql);
  return { fn, mql, listeners };
}

it('asks for 1024 px and up, Tailwind lg', () => {
  expect(WIDE_LAYOUT_QUERY).toBe('(min-width: 1024px)');
  const { fn } = fakeMatchMedia(true);
  expect(readWideLayout(fn as never)).toBe(true);
  expect(fn).toHaveBeenCalledWith('(min-width: 1024px)');
});
it('is false under 1024 px', () => expect(readWideLayout(fakeMatchMedia(false).fn as never)).toBe(false));
it('is false with no matchMedia, or one that throws', () => {
  expect(readWideLayout(undefined)).toBe(false); // node: no window
  expect(readWideLayout((() => { throw new Error('no'); }) as never)).toBe(false);
});
it('subscribes to change and unsubscribes the same listener', () => {
  const { fn, mql, listeners } = fakeMatchMedia(true);
  const onChange = vi.fn();
  const off = subscribeWideLayout(onChange, fn as never);
  expect(mql.addEventListener).toHaveBeenCalledWith('change', onChange);
  listeners.forEach((cb) => cb());
  expect(onChange).toHaveBeenCalledTimes(1);
  off();
  expect(mql.removeEventListener).toHaveBeenCalledWith('change', onChange);
  expect(listeners.size).toBe(0);
});
it('subscribing with no matchMedia is a harmless no-op', () => {
  expect(() => subscribeWideLayout(vi.fn(), undefined)()).not.toThrow();
});
```

(In node `typeof window` is `'undefined'`, so passing `undefined` exercises the default.)

- [ ] **Step 2: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend test -- src/hooks/wideLayoutLogic.test.ts`
Expected: FAIL, cannot resolve `./wideLayoutLogic`.

- [ ] **Step 3: Implement `wideLayoutLogic.ts` and `useWideLayout.ts`**

Header comment: #1019, the one width read behind wide Home; why a MediaQueryList `change` subscription and not a resize listener (decision 4).

- [ ] **Step 4: Tests, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend test -- src/hooks/wideLayoutLogic.test.ts`
Expected: 5 passed. Then lint and types: clean.

- [ ] **Step 5: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p2 add frontend/src/hooks/wideLayoutLogic.ts frontend/src/hooks/wideLayoutLogic.test.ts frontend/src/hooks/useWideLayout.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p2 commit -m "Web: one read of whether the screen is 1024 px or wider, re-read only when it crosses (#1019)" -m "Co-Authored-By: <the session's trailer>"`

---

### Task 6: Wide Home, two panes

**Files:**
- Modify: `frontend/src/components/HomePage.tsx`
- Modify: `frontend/src/components/HomePage.test.tsx`
- Modify: `frontend/src/components/homeLogic.ts` (add `getWideSearchKeyAction`)
- Modify: `frontend/src/components/homeLogic.test.ts`
- Modify: `frontend/src/content/home.json`
- Modify: `frontend/src/App.tsx` (the Enter handler near lines 783-794; the Home handlers near 1056-1076; the `/` and `/browse` routes at 1363-1402)
- Modify: `frontend/e2e/home-launcher.spec.ts`, `frontend/e2e/studio-ground.spec.ts:86`, `frontend/e2e/nav-focus-ring.spec.ts:111`

**Interfaces:**
- Consumes: `CatalogSection`, `CatalogSectionProps` with `layout` and `showSearch` (Task 4); `useWideLayout` (Task 5); `firstShownSong` (Task 2); `openBrowseSong(song, key?, sourceOverride?)` (Task 3).
- Produces:

```ts
// HomePageProps: add
/** Wide Home's right pane (#1019): the catalog list, on App's one useSongBrowser.
 *  At 1024 px and up Home's box shows `searchQuery`, writes it through `onSearchChange`
 *  and calls `onEnterPress` on Enter. Absent: the launcher alone at every width. */
catalogPane?: Omit<CatalogSectionProps, 'layout' | 'showSearch'>;

// homeLogic.ts
/** Keys in Home's box on a wide screen: Enter opens the pane's first row (when something
 *  is typed), Escape clears (when anything is in the box). */
export function getWideSearchKeyAction(key: string, query: string): 'open' | 'clear' | null;
```

`home.json` gains `"catalog": { "paneLabel": "Catalog" }`.

- [ ] **Step 1: Write the failing unit tests**

`homeLogic.test.ts`:

```ts
describe('getWideSearchKeyAction (#1019)', () => {
  it('Enter opens when something is typed', () => {
    expect(getWideSearchKeyAction('Enter', 'lush')).toBe('open');
    expect(getWideSearchKeyAction('Enter', '   ')).toBeNull();
    expect(getWideSearchKeyAction('Enter', '')).toBeNull();
  });
  it('Escape clears anything in the box, spaces included', () => {
    expect(getWideSearchKeyAction('Escape', '  ')).toBe('clear');
    expect(getWideSearchKeyAction('Escape', '')).toBeNull();
  });
  it('other keys, arrows included, are the field\'s own', () => {
    expect(getWideSearchKeyAction('ArrowDown', 'lush')).toBeNull();
    expect(getWideSearchKeyAction('a', 'lush')).toBeNull();
  });
});
```

`HomePage.test.tsx`: add `vi.mock('@/firebase', () => ({ db: {}, auth: {} }));` under the imports (HomePage now imports `CatalogSection`), the imports `INSTRUMENTS` from `@/types/catalog` and `type CatalogSectionProps` from `./CatalogSection`, and `afterEach(() => vi.restoreAllMocks())`. Helpers:

```ts
function screenIsWide(matches: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) =>
    ({ matches, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
}
function pane(overrides: Partial<CatalogSectionProps> = {}) {
  // 'loading' keeps SongList and BrowseNewSetlist (router and setlist contexts) out of the render.
  return { songs: [], searchQuery: '', onSearchChange: vi.fn(), onEnterPress: vi.fn(), publicDomainAvailable: false,
    publicDomainOnly: false, onPublicDomainOnlyChange: vi.fn(), sortMode: 'title' as const, onSortModeChange: vi.fn(),
    catalogState: 'loading' as const, onRetryCatalog: vi.fn(), catalogRetrying: false, availableLetters: [],
    instrument: INSTRUMENTS[0], onOpenSong: vi.fn(), onSpin: vi.fn(), ...overrides };
}
```

A `describe('HomePage, 1024 px and up (#1019)')` with `beforeEach(() => screenIsWide(true))`:
- `it('puts the launcher and the catalog pane side by side, with one search box')`: `renderHome({ catalogPane: pane() })`; `screen.getByRole('region', { name: 'Catalog' })` exists; `screen.getAllByRole('textbox')` has length 1 and it is `searchField()`; `screen.queryByPlaceholderText('Search songs...')` is null.
- `it('the box shows and writes the shared query, and no type-ahead opens')`: with `pane({ searchQuery: 'lush' })` the field's value is `'lush'`; `fireEvent.change(searchField(), { target: { value: 'agua' } })` calls `onSearchChange` with `'agua'`; `screen.queryByRole('listbox')` is null.
- `it('Enter asks the pane to open its first row; Escape and the clear button empty the shared query')`: with `searchQuery: 'lush'`, `fireEvent.keyDown(searchField(), { key: 'Enter' })` calls `onEnterPress` once; `keyDown` Escape calls `onSearchChange('')`; clicking `screen.getByLabelText('Clear search')` calls `onSearchChange('')` again.
- `it('the left pane stays while a query is typed')`: with `searchQuery: 'lush'`, `screen.getByTestId('home-below').dataset.dimmed` is `'false'` and the recents heading `'Pick up where you left off'` is shown.
- `it('Spin and the catalog live in the pane, not in the launcher footer')`: `const p = pane();` then `renderHome({ catalogPane: p, onSpin: vi.fn(), onOpenBrowse: vi.fn() })`; `screen.queryByRole('button', { name: /Browse all/ })` is null; `screen.getAllByTitle('Spin — pick a random song (s)')` has length 1 and clicking it calls `p.onSpin` once.

A `describe('HomePage, under 1024 px (#1019)')` with `beforeEach(() => screenIsWide(false))`:
- `it('is the launcher as before, pane wired or not')`: `const p = pane();` then `renderHome({ catalogPane: p })`; `screen.queryByRole('region', { name: 'Catalog' })` is null; `fireEvent.change(searchField(), { target: { value: 'agua' } })` shows one `option` and `p.onSearchChange` was not called.

- [ ] **Step 2: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend test -- src/components/homeLogic.test.ts src/components/HomePage.test.tsx`
Expected: the new tests FAIL; every existing HomePage test still passes (no `catalogPane`, so narrow).

- [ ] **Step 3: Implement `getWideSearchKeyAction`, then `HomePage`**

`HomePage`:
- `const wide = useWideLayout() && catalogPane !== undefined;` The local `query` state stays for narrow; `const shownQuery = wide ? catalogPane.searchQuery : query`. The input's `value`, the clear button and "Type to jump" read `shownQuery`.
- Wide: `onChange` calls `catalogPane.onSearchChange(e.target.value)`; `onKeyDown` runs `getWideSearchKeyAction(e.key, catalogPane.searchQuery)`: `'open'` → `preventDefault()`, `catalogPane.onEnterPress()`; `'clear'` → `preventDefault()`, `catalogPane.onSearchChange('')`. The clear button calls `catalogPane.onSearchChange('')` and refocuses. No `role="combobox"`, `aria-expanded` or `aria-autocomplete`; `aria-controls="home-catalog-pane"`. Narrow: everything exactly as today.
- `searching` (the listbox and the dimming) becomes `!wide && query.trim().length > 0`; `results` is `[]` when wide (skip `searchLauncher`).
- The footer: when wide, no Spin and no Browse-all pill (decision 12); the condition that shows the footer row counts only what will render.
- The setlist and band grids use `grid grid-cols-2 gap-3` when wide, today's classes otherwise.
- Return: narrow, today's tree unchanged. Wide (the hero and the "below" block are the same elements, placed in the left pane):

```tsx
<div className="relative grid h-[calc(100dvh-6rem)] grid-cols-[400px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-6 pt-8">
  <div data-testid="home-launcher-pane" className="scrollbar-thin min-h-0 overflow-y-auto p-1 pb-16">
    {hero}{below}
  </div>
  <section id="home-catalog-pane" aria-label={homeCopy.catalog.paneLabel} className="min-h-0">
    <CatalogSection {...catalogPane} layout="pane" showSearch={false} />
  </section>
</div>
```

Keep the `relative` comment (App's fixed route photos). Extend the doc comment at the top: wide Home is two panes (#1019); the type-ahead overlay is narrow-only until Phase 3.

- [ ] **Step 4: Wire it in `App`**

- Module level, beside the imports: `const HOME_RETURN: OpenSource = { from: 'search', returnPath: '/' };` (`OpenSource` is already imported for `spinSource`; `handleHomeOpenSong` may use it too).
- Next to `handleEnterPress`: `handleHomeCatalogEnter = useCallback(async () => { const song = firstShownSong(allSongs, searchQuery); if (song) await openBrowseSong(song, undefined, HOME_RETURN); }, [allSongs, searchQuery, openBrowseSong])` and `handleHomePaneOpenSong = useCallback((song: SongSummary, explicitKey?: string) => openBrowseSong(song, explicitKey, HOME_RETURN), [openBrowseSong])`. Import `firstShownSong` from `@/utils/browseSearchSubmitLogic` (beside `songToOpenOnSearchSubmit`).
- One Upload handler for both routes: `const handleUploadPdf = storage.status === 'connected' ? () => setShowAddChart(true) : undefined;` (computed in the render, beside the other route values), used by `/browse`'s `onUploadPdf` and the pane's.
- The `/` route's `HomeRoute` gets `catalogPane={{ songs: allSongs, searchQuery, onSearchChange: setSearchQuery, onEnterPress: handleHomeCatalogEnter, publicDomainAvailable, publicDomainOnly, onPublicDomainOnlyChange: setPublicDomainOnly, sortMode, onSortModeChange: setSortMode, catalogState: browseState, onRetryCatalog: retryCatalog, catalogRetrying, availableLetters, instrument, onOpenSong: handleHomePaneOpenSong, onSpin: handleSpin, onUploadPdf: handleUploadPdf }}`. `HomeRouteProps` picks it up from `HomePage`'s props. `/browse` is otherwise unchanged.

- [ ] **Step 5: Unit suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend test`
Expected: all pass but the known failure (the `App.*.test.tsx` files mock `HomePage`, so `catalogPane` does not reach them).
Run the lint and types commands. Expected: clean.

- [ ] **Step 6: Update the three specs wide Home reaches at Playwright's default 1280 px**

`home-launcher.spec.ts`: wrap `'a cold open of / lands on the launcher, not Browse'`, `'type-ahead opens a chart, and Escape returns to home'` and `'Enter opens the top result'` in

```ts
for (const width of [390, 820]) {
  test.describe(`under 1024 px, at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });
    // the three tests, bodies unchanged
  });
}
```

and add to the cold-open test `await expect(page.getByRole('region', { name: 'Catalog' })).toHaveCount(0);`. The other three tests stay as they are (the unknown route, the 390 tab row, Browse from the nav). Add one line to the header comment: the type-ahead is the narrow Home's; wide Home is `home-wide.spec.ts` (#1019).

`studio-ground.spec.ts:86`: replace `await expect(page.getByRole('option')).toHaveCount(1);` with
`await expect(page.getByRole('region', { name: 'Catalog' }).getByRole('heading', { name: 'Lush Life' })).toBeVisible();` and a comment: at Playwright's default 1280 px Home is two panes and Enter opens the pane's first row (#1019).

`nav-focus-ring.spec.ts:111`: `tabUntil(page, 15, …)` becomes `tabUntil(page, 40, …)`, with a comment: wide Home's catalog pane (filter, sort, Spin, the cards, the rail) sits between the search box and the end of the page (#1019).

Run: `env PLAYWRIGHT_PORT=5184 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend run test:e2e -- e2e/home-launcher.spec.ts e2e/studio-ground.spec.ts e2e/nav-focus-ring.spec.ts e2e/readability-sweep.spec.ts e2e/device-render-notice.spec.ts`
Expected: all pass (or as in the baseline).

- [ ] **Step 7: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p2 add frontend/src/components/HomePage.tsx frontend/src/components/HomePage.test.tsx frontend/src/components/homeLogic.ts frontend/src/components/homeLogic.test.ts frontend/src/content/home.json frontend/src/App.tsx frontend/e2e/home-launcher.spec.ts frontend/e2e/studio-ground.spec.ts frontend/e2e/nav-focus-ring.spec.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p2 commit -m "Web: at 1024 px and up Home is two panes, the launcher and the whole catalog, and Home's one search box filters the catalog; Enter opens the first song shown (#1019)" -m "Co-Authored-By: <the session's trailer>"`

---

### Task 7: The wide Home e2e, Edge and WebKit

**Files:**
- Create: `frontend/e2e/home-wide.spec.ts`
- Modify: `frontend/playwright.config.ts` (the WebKit project's `testMatch`)

- [ ] **Step 1: Write the spec**

```ts
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toSongSlug } from '../src/utils/songSlug';

/**
 * #1019 Phase 2: at 1024 px and up Home is two panes, the launcher and the
 * whole catalog. Home's one search box filters the pane and Enter opens the
 * first row it shows; the A–Z strip scrolls the pane, never the page (#root
 * is the page's scroller, index.css). Narrow Home is home-launcher.spec.ts.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

const song = (title: string, composer: string, isPublic: boolean) => ({
  title, default_key: 'c', format: 'standard', available_params: [],
  available_options: { toggles: [], choices: {} }, has_lyrics: false, composer, public: isPublic,
});
const LUSH_LIFE = song('Lush Life', 'Billy Strayhorn', false);
const AGUA = song('Água de Beber', 'Antônio Carlos Jobim', true);
const MANY = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].flatMap((letter, i) =>
  [1, 2, 3].map((n) => song(`${letter}xyz ${n}`, `Composer ${letter}`, i % 2 === 0)));

async function installMocks(page: Page, songs: object[] = [LUSH_LIFE, AGUA]) {
  // The in-memory Drive store, so "Upload a PDF" shows (drive-upload.spec.ts).
  await page.addInitScript(() => {
    localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
  });
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs, total: songs.length } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs, total: songs.length, limit: 50, offset: 0 } }));
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } }));
  await page.route('**/e2e-mock.pdf', (route) => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }));
}

const catalogPane = (page: Page) => page.getByRole('region', { name: 'Catalog' });

async function closeChartBackHome(page: Page) {
  await expect(page.getByRole('button', { name: 'Chart Options' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/$/);
}

for (const width of [1180, 1440]) {
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('Home is two panes with one search box, focused, and the catalog controls in the pane', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      const search = page.getByLabel('Search the catalog');
      await expect(search).toBeFocused();
      const pane = catalogPane(page);
      await expect(pane.getByRole('heading', { name: 'Lush Life' })).toBeVisible();
      await expect(page.locator('[data-search-input]')).toHaveCount(0);
      await expect(pane.getByRole('group', { name: 'Filter songs' })).toBeVisible();
      await expect(pane.getByRole('group', { name: 'Sort' })).toBeVisible();
      await expect(pane.getByTitle('Spin — pick a random song (s)')).toBeVisible();
      await expect(pane.getByRole('button', { name: /Upload a PDF/ })).toBeVisible();
      await expect(page.getByTitle('Spin — pick a random song (s)')).toHaveCount(1);
      await search.fill('a');
      await expect(pane.getByRole('button', { name: 'New setlist from these 2 songs' })).toBeVisible();
    });

    test('a typed query, then Enter, opens the first row shown; closing keeps the query', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      const search = page.getByLabel('Search the catalog');
      // "a" matches both (Lush Life by its composer); Água de Beber is first in title order.
      await search.fill('a');
      const rows = catalogPane(page).locator('[data-song-index]');
      await expect(rows).toHaveCount(2);
      await expect(rows.first()).toContainText(AGUA.title);
      await search.press('Enter');
      await expect(page).toHaveURL(new RegExp(`/song/${toSongSlug(AGUA.title)}$`));
      await closeChartBackHome(page);
      await expect(page.getByLabel('Search the catalog')).toHaveValue('a');
    });

    test('a card in the pane opens its chart, and closing returns to Home', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      await catalogPane(page).getByRole('heading', { name: 'Lush Life' }).click();
      await expect(page).toHaveURL(/\/song\/lush-life$/);
      await closeChartBackHome(page);
    });

    test('Spin opens a song, and closing returns to Home', async ({ page }) => {
      await installMocks(page);
      await page.goto('/');
      await catalogPane(page).getByTitle('Spin — pick a random song (s)').click();
      await expect(page).toHaveURL(new RegExp(`/song/(lush-life|${toSongSlug(AGUA.title)})$`));
      await closeChartBackHome(page);
    });

    test('the A–Z strip sits inside the pane and scrolls the pane, not the page', async ({ page }) => {
      await installMocks(page, MANY);
      await page.goto('/');
      const pane = catalogPane(page);
      await expect(pane.getByRole('heading', { name: 'Axyz 1' })).toBeVisible();
      const rail = page.getByTestId('alphabet-rail');
      const paneBox = (await pane.boundingBox())!;
      const railBox = (await rail.boundingBox())!;
      expect(railBox.x).toBeGreaterThanOrEqual(paneBox.x);
      expect(railBox.x + railBox.width).toBeLessThanOrEqual(paneBox.x + paneBox.width + 0.5);

      await rail.getByRole('button', { name: 'M', exact: true }).click();
      const scroller = page.getByTestId('catalog-pane-scroll');
      await expect
        .poll(async () => {
          const before = await scroller.evaluate((el) => el.scrollTop);
          await page.waitForTimeout(200);
          const after = await scroller.evaluate((el) => el.scrollTop);
          return before === after ? after : -1;
        })
        .toBeGreaterThan(0);
      expect(await page.evaluate(() => ({ root: document.getElementById('root')!.scrollTop, window: window.scrollY })))
        .toEqual({ root: 0, window: 0 });
      const rowTop = (await pane.getByRole('heading', { name: 'Mxyz 1' }).boundingBox())!.y;
      const box = (await scroller.boundingBox())!;
      expect(rowTop).toBeGreaterThanOrEqual(box.y - 2);
      expect(rowTop).toBeLessThan(box.y + box.height);
    });
  });
}

test('crossing 1024 px switches the layout without a reload', async ({ page }) => {
  await installMocks(page);
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto('/');
  await expect(catalogPane(page)).toBeVisible();
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(catalogPane(page)).toHaveCount(0);
  await expect(page.getByLabel('Search the catalog')).toBeVisible();
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(catalogPane(page)).toBeVisible();
});
```

- [ ] **Step 2: Run it in Edge**

Run: `env PLAYWRIGHT_PORT=5184 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend run test:e2e -- e2e/home-wide.spec.ts`
Expected: 11 passed. A failure goes back to the task that owns the code (the pane layout is Task 4, the wiring Task 6); never loosen an assertion to pass.

- [ ] **Step 3: Let WebKit run the two Home specs**

In `playwright.config.ts`, the WebKit project's `testMatch` becomes `/barstock-(raster|print|slug-keep)|home-(launcher|wide)/`, and its comment gains: and the two Home specs (#1019: the pane's scroll is the iPad's).

Run: `env PW_WEBKIT=1 PLAYWRIGHT_PORT=5184 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend run test:e2e -- --project=webkit --workers=2 e2e/home-wide.spec.ts e2e/home-launcher.spec.ts`
Expected: all pass. If the WebKit executable is missing, run `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend exec -- playwright install webkit` once and retry. A WebKit-only failure in a `home-launcher` test this phase did not change goes in the PR body, not fixed here.

- [ ] **Step 4: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p2 add frontend/e2e/home-wide.spec.ts frontend/playwright.config.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p2 commit -m "Web: e2e for the two-pane Home at 1180 and 1440 px: Enter opens the first song shown, Spin, a card tap, and the A-Z strip scrolling the pane, in Edge and WebKit (#1019)" -m "Co-Authored-By: <the session's trailer>"`

---

### Task 8: Verification

No code changes. A failure goes back to the task that owns the code.

- [ ] **Step 1: The whole Edge suite**

Run: `env PLAYWRIGHT_PORT=5184 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend run test:e2e`
Expected: Task 1's baseline plus the new `home-wide.spec.ts`; no new failure.

- [ ] **Step 2: WebKit, the configured set**

Run: `env PW_WEBKIT=1 PLAYWRIGHT_PORT=5184 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p2/frontend run test:e2e -- --project=webkit --workers=2`
Expected: all pass (the three BarStock specs and the two Home specs).

- [ ] **Step 3: The gates on the clean tree**

Run the full unit, lint and types commands. Expected: as in Task 6, Step 5. `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p2 status --short` prints nothing.

- [ ] **Step 4: The PR body's facts**

Record: the suite against the baseline; WebKit; the fifteen decisions above in one line each (decision 4's reading of "no resize listener" in full); the two `/browse` changes (the A–Z jump lands on drawn rows; a query of spaces filters nothing); the three existing specs edited and why; the "Seen, not fixed (for Phase 3)" list. By eye on the preview host (Nico), with the steps in full: iPad landscape in Safari, the two panes, the right pane's scroll and the A–Z strip by touch, then rotate to portrait (Home as before) and back; desktop at 1440 and in a window either side of 1024 px; the hero's focus glow not clipped; Upload a PDF in the pane with Drive connected.
