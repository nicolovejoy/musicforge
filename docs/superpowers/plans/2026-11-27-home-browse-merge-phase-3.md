# Home and Browse merge, Phase 3: narrow Home, the folded Browse section (#1019) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Under 1024 px Home stacks the launcher and a Browse section (`CatalogSection`), folded by default and remembered per device once unfolded; Home's one search box drives the catalog at every width, the type-ahead listbox and its ranking are deleted, and `/browse` and the Browse tab work as today.

**Architecture:** App's one `useSongBrowser` now defers the query the list is filtered by (`shownQuery`), and both Enter handlers read the live query's rows (`rowsForTypedQuery()`). `HomePage` loses its local query and listbox: one tree shape at both widths (a frame, the launcher column, a `Catalog` section), so the box keeps its DOM node across 1024 px. Under 1024 px the section is a disclosure bar plus `CatalogSection` in a new `'section'` layout: the list scrolls with the page (`#root`), the controls pin under the fixed nav with the A–Z rail hanging under them, and `folded` mounts only Spin and Upload a PDF. A small logic module owns the stored fold and how it composes with typing and with Phase 4's "open for this visit".

**Tech Stack:** React 19 (`useDeferredValue`, `useSyncExternalStore` via `useWideLayout`), TypeScript 5.9, Tailwind 3 (default screens, `lg` = 1024 px), Vitest 4 (happy-dom for component tests), Playwright 1.65 (Edge locally, WebKit on demand).

**Spec:** `docs/superpowers/specs/2026-11-27-home-browse-merge-design.md` (Phase 3 only; read all phases, Phase 4 especially). Phase 2's plan: `docs/superpowers/plans/2026-11-27-home-browse-merge-phase-2.md`.

**Web.** Branch `web/1019-phase-3-narrow-fold` in the worktree `/Users/nico/src/musicforge/.claude/worktrees/1019-p3`. One PR, not merged by the builder.

**Starts from Phase 2 in full, fix wave included.** This plan was written on Phase 2's last feature commit (`baacf7eb`), while Phase 2's final-review fix wave (`/Users/nico/src/musicforge/.claude/worktrees/1019-p2/.superpowers/sdd/2026-11-27-home-browse-merge-phase-2/fix-wave.md`) was still landing. It assumes that wave has landed: `SongList` is `memo`; `HomePage` has one blur helper (the wave's draft names it `leaveBoxThen`; use whatever name landed) that the pane's `onOpenSong` and `onSpin` wrappers, the recents cards and Join session go through, gated on `wide`; Enter blurs through it; `CatalogSection`'s rail is `visible={!searchQuery.trim() && …}`; `HomePage.rerender.test.tsx` exists; both Home specs abort `https://e2e.local/**` with the Safari auth-iframe comment; `home-wide.spec.ts`'s Enter test uses `lush`, its A–Z checks are tightened, and `closeChartBackHome` is in its measured form. Task 1 checks; where this plan quotes Phase 2 code, the landed version wins on anything the wave changed.

## Decisions taken here (the controller will not be asked)

1. **The fold state is per device, in `localStorage['musicforge-home-catalog-open']`** (`'open'` or `'folded'`; anything else, missing, or a storage that throws reads as folded), read and written only through `frontend/src/components/homeCatalogFoldLogic.ts`, and held in `HomePage` state read once on mount. Reason: the spec says per device; the key follows `musicforge-browse-sort`; Home is its only reader and remounts on every return from a chart.
2. **One pure function composes fold, typing and the visit override** (`homeCatalogLayout`): something typed (live query, trimmed) hides the launcher sections and the bar; the list mounts when the section is expanded **or the deferred query** is non-empty; `expanded = storedOpen || openForVisit`. Typing never writes the stored state. Reason: one place decides, unit-tested as a table; keying the list on the deferred query means the first keystroke never mounts the whole catalog.
3. **Phase 4's seam exists now:** `HomePage` takes `openCatalogForVisit?: boolean` (App passes nothing in this phase; Phase 4's `/browse` passes `true`). It seeds a local `openForVisit` state; the bar's toggle writes `!expanded` to storage and clears `openForVisit`. Reason: Phase 4 then only adds a prop at the route and the scroll-to, with no redesign, and folding from `/browse` works.
4. **The narrow scroller is the page (`#root`), not a box of its own.** `CatalogSection` gets a third layout, `'section'`; `/browse` keeps `'page'` unchanged. Reason: a nested scroll box inside a scrolling page traps touch scrolling on iOS; `#root` is already the page scroller (`index.css:33-37`).
5. **Controls pin with `sticky` flush under the fixed nav:** `top-[calc(3.5rem_+_1px_+_env(safe-area-inset-top))]` (TopNav is `h-14` + `border-b` + `pt-[env(safe-area-inset-top)]`, `TopNav.tsx:51-52`), surface `bg-chrome backdrop-blur-lg border-b border-line`, `z-20`. Reason: `bg-chrome` is the nav's own 95% ground (`theme.css:118`, `:205`), the near-opaque surface the nav and `SetlistViewer`'s sticky bar already use; no new colours (the raw-colour allowlist only shrinks).
6. **The A–Z rail on a phone hangs under the pinned controls** (`AlphabetSidebar` placement `'section'`: `absolute right-0 top-full`, inside the sticky block), and mounts only with the list. Reason: it then shows exactly while the list is on screen, never over recents or the bar, and never under the controls; a viewport-fixed rail (as on `/browse`) would float over the launcher. Its letters shrink to fit a short screen (`max-h-[calc(100dvh-16rem)]`, `flex-1 basis-5`).
7. **The A–Z jump lands under the controls by an explicit `#root` scroll:** `letterJumpPlan` takes `pinnedOffset` (the sticky block's computed `top` plus its height). Reason: `scroll-margin-top` cannot know the controls' height, which wraps with the filter row and the New setlist offer.
8. **The list takes a deferred query.** `useSongBrowser` filters by `shownQuery = useDeferredValue(searchQuery)`; the box shows `searchQuery`. Both Enter handlers (Home's and `/browse`'s #404 one) read `rowsForTypedQuery()`: the live query through the same `filterCatalogRows`, computed on the keystroke, so Enter can never open a row from before the last keystroke, and once the list settles it is the list shown. Reason: hundreds of cards per keystroke on an old iPad; narrow Home deferred before.
9. **The folded bar is a full-width disclosure `<button aria-expanded>`** named by its text, "Browse all N songs A–Z" ("Browse the catalog A–Z" with no catalog), with a caret that turns. It stays as the section's header when unfolded, and focus stays on it (WAI-ARIA disclosure: the shown content follows it in tab order). No `aria-controls`: its target is not mounted while folded.
10. **A fold-back exists: the same bar folds it again** (and that is remembered). Reason: "stays unfolded on that device" is about remembering the choice; a one-way switch would leave a phone with no way back to a light landing page.
11. **Folded mounts no rows:** `CatalogSection folded` draws Spin and Upload a PDF only: no `SongList`, rail, filter, sort or New setlist offer. Reason: a phone's landing page stays light.
12. **One query at both widths.** `HomePage`'s local `query`, `highlighted`, `results`, the listbox and `markMatch` go; the box always reads and writes App's shared query. Consequences, both deliberate: rotating keeps the text, and the query stays after an open at every width (Phase 2 decision 8), so closing a chart lands on the same filtered list.
13. **One element shape at both widths:** `<div frame><div data-testid="home-launcher-pane">{hero}{below}</div><section id="home-catalog-pane" aria-label="Catalog">{bar or false}<CatalogSection/></section></div>`; only classes and the `layout` prop differ. Reason: React keeps the input's DOM node, so its text, caret and focus survive a rotation.
14. **While something is typed on narrow Home:** kept: the hero and the live Groove Sync rows; hidden (the `hidden` attribute on one wrapper, so recents keep their scroll position): recents, setlists, bands, the empty-state line and the footer; the bar hides; the section shows its controls and the list. Reason: the spec names recents, setlists and bands; the live row is the most time-critical line on Home and an existing test pins it visible while searching.
15. **The section goes after the footer** (what's new, Start or join a band), not between bands and the footer. Reason: under an unfolded list the footer would sit below every song in the catalog.
16. **Spin lives in the section at both widths** (folded and unfolded). `HomePage`'s `onSpin`, `onOpenBrowse` and `onOpenSong` (catalog index) props go, with App's `handleHomeOpenSong`, `handleHomeOpenBrowse` and the `openFromCatalog` destructure; `catalogPane` becomes required. Reason: one Spin per screen; the bar replaces Browse-all; nothing else used the catalog-index open.
17. **The blur helper applies at every width,** and Enter blurs only when a song opens: Home's `onEnterPress` returns `boolean` (App's handler opens and reports). Reason: with a deferred list, `songs.length > 0` no longer says whether Enter opens anything; on Safari a focused box eats the chart's Escape.
18. **`SongList`'s window `keydown` acts only when focus is on the page itself or inside the list** (`getBrowseNavAction` gets the list's root). Applies on `/browse` too. Reason: on Home it took ArrowUp/Down and Enter from a focused recents card or the bar.
19. **`SongList` columns fit their container in the pane and the section** (`columns="container"`: `grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]`); `/browse` keeps `md:grid-cols-2 xl:grid-cols-3`. Reason: it settles the pane's viewport-read columns without a plugin and without moving `/browse` a pixel before Phase 4 retires its page.
20. **Retired, with their tests:** `searchLauncher`, `LauncherResult`, the rank tiers, `getLauncherKeyAction`, `LauncherKeyAction`, `LAUNCHER_RESULT_LIMIT`, `markMatch`, the `home-launcher-results` listbox. `git grep` finds no other user (`computeNextHighlightIndex` stays: `browseNavigationLogic` uses it). `getWideSearchKeyAction` becomes `getHomeSearchKeyAction` (it serves both widths now).
21. **e2e:** a new `home-narrow.spec.ts` at 390 and 820; `home-launcher.spec.ts` drops its narrow type-ahead block; `home-wide.spec.ts`'s crossing test becomes the rotation test (text and focus kept); `nav-focus-ring.spec.ts` starts its Tab walk at the logo (fix wave C: its count measured the mock); WebKit's `testMatch` grows `narrow`.

## What the code says that the spec does not

- **"The overlay" at this width is Home's results listbox** (`HomePage.tsx`, `id="home-launcher-results"`), as Phase 2 found; `SearchOverlay` (the `f` / Cmd+K palette) stays.
- **"Under bands":** Home's footer (what's new, Start or join a band, today also Spin and Browse-all) sits between bands and the section; see decision 15. "As today" for the launcher loses the footer's Spin and Browse-all pills: Spin is in the section, the bar replaces the pill.
- **Rule 4 names recents, setlists and bands as what typing hides;** the spec is silent on the live Groove Sync row and the footer (decision 14).
- **The pinned controls sit under a fixed nav whose height includes the safe-area inset,** and the page scroller is `#root` (`window.scrollY` is always 0), so "pinned" is `sticky` within `#root` and every scroll assertion reads `#root.scrollTop`.
- **e2e default viewport is 1280 x 720** (`devices['Desktop Chrome']`), so only specs that pin a width under 1024 reach narrow Home. Checked: `home-launcher.spec.ts` (its 390/820 block, and the 390 tab-row test, which only measures the nav), `nav-phone-width.spec.ts` (390/375, an empty catalog: the folded bar must not widen the page), `readability-sweep.spec.ts` (`/` at 834: the folded bar's text joins the contrast sweep; expects `Lush Life` from recents and `Browse` from the nav, both still there). No other spec uses the listbox, an `option` role on Home, or the Browse-all pill (`git grep` over `frontend/e2e`).

## Global Constraints

- Web only. Visible change: Home under 1024 px (the folded section, one search box, no type-ahead) and, at 1024 px and up, only what decisions 16 to 19 move (Spin and blur behaviour identical; `SongList` columns at 1536 px and up). `/browse` and the Browse tab stay as they are.
- Pure logic in `*Logic.ts` with Vitest tests; components are thin shells.
- Reader-facing strings are not added inline. The new strings (the bar's two labels) go in `frontend/src/content/home.json`, filled with `.replace('{count}', () => …)` as `ConsentGate.tsx:141` does.
- The translucent-chrome rule does not apply (nothing here floats over a chart). The pinned controls use `bg-chrome` (decision 5); no raw palette colours (`src/styles/rawColorGuard.test.ts`: no file may exceed its allowance in `rawColorAllowlist.json`, and the list only shrinks).
- A UI change names its mount site: every new prop or callback below says what the parent passes and does, and its test is at the parent.
- File tools for files, absolute paths always, never `cd` in Bash. This worktree's Bash guard refuses shell variables and loops: one literal command per call, exactly as written below.
- Commands run from the frontend dir without `cd`:
  - unit: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend test -- <args>`
  - lint: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend run lint`
  - types: `/Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend/node_modules/.bin/tsc -b /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend` (the `build` script runs `tsc -b` in `frontend/`; `npm --prefix … exec -- tsc -b` would build the shell's cwd instead, so name the project path).
  - `npm --prefix … test` and `run …` run in `frontend/` (npm sets the script's cwd to the package); only `exec` keeps the shell's cwd.
- e2e: Playwright headless only, Edge (the `chromium` project uses `channel: 'msedge'` locally). Port 5180 belongs to the main checkout; this worktree uses **5185** through `PLAYWRIGHT_PORT`, which both `playwright.config.ts` (`baseURL`) and the `dev:e2e` script (`--port ${PLAYWRIGHT_PORT:-5180} --strictPort`) read. Prefix every e2e command with `env PLAYWRIGHT_PORT=5185`. Never `--headed`, `--ui`, `--debug` or `PWDEBUG`. The config already sets local traces to `screenshots: false`; add no video. Never touch port 5173.
- e2e conventions (Phase 2's): widths are pinned per describe (`test.use({ viewport: { width, height: 900 } })` in a `for` over the widths); "the page scrolled" or "did not scroll" is `document.getElementById('root')!.scrollTop`, never `window.scrollY` (`#root` is the page scroller); every spec WebKit runs aborts `https://e2e.local/**` in its mocks, with the reason in a comment (on Safari `@firebase/auth` inserts a hidden iframe at `https://<authDomain>/__/auth/iframe`; in e2e the authDomain is `e2e.local`, which never resolves, and an iframe inserted before `load` holds `load` for 30 s).
- The worktree has no `node_modules`; it gets its own `npm ci` in `frontend/` (Task 1). A symlinked `node_modules` breaks e2e.
- Edits inside `lilypond-data` are forbidden.
- Commit messages start with "Web: " and end with the `Co-Authored-By:` trailer line the implementing session's attribution names (this plan was committed with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`). In the commit commands below, `<the session's trailer>` stands for that whole line: put the line itself there, not the placeholder. Stage files by explicit path, never `git add -A` or `.`.
- Known failure on this laptop before this work: `src/hooks/useIncludeStamp.import.test.tsx`. Ignore that one in a full `npm test`.
- A test file that renders anything importing `SongList` or `BrowseNewSetlist` needs `vi.mock('@/firebase', () => ({ db: {}, auth: {} }));` (CI has no `VITE_FIREBASE_*`; see `CatalogSection.test.tsx`). Rendering rows also needs the `UserProfileContext` and `BrowseNewSetlist` mocks `HomePage.test.tsx` already has.

## Review Focus

1. **A fast typist on an old iPad presses Enter at once:** Enter opens the first song the typed query shows, never a row from the previous keystroke, and never nothing when a match exists. Pinned: Task 3's `rowsForTypedQuery` test; Task 8's e2e presses Enter straight after `fill`.
2. **An iPad rotating across 1024 px with text typed** (820 portrait to 1180 landscape and back): the layout flips, the box keeps its text and its focus, and the narrow fold state is what it was. Pinned: Task 6's rotation unit test (same input node); Task 8's rotation e2e in Edge and WebKit.
3. **Storage blocked** (Safari private window, denied site data, quota): Home lands folded, the bar still toggles for the visit, nothing throws. Pinned: Task 2's throwing-storage tests; Task 6's `HomePage` test with a throwing `Storage.prototype`.
4. **A keyboard on Home with the list mounted:** ArrowDown and Enter on a focused recents card, setlist tile or the bar do what that control does; the list's highlight moves only from the page itself or inside the list. Pinned: Task 4's `getBrowseNavAction` and `SongList` tests.
5. **The A–Z jump on a phone:** the letter's first row lands just below the pinned controls, not under them and not a letter early; the rail is never over the launcher (it does not exist while folded). Pinned: Task 5's `letterJumpPlan` test; Task 8's e2e at 390 and 820.

Also checked by the tasks: a query of spaces is not typing (Task 2 table, Task 6); the catalog loading or unreachable with the section unfolded or a query typed shows the spinner or "Can't reach the server" under the box (existing `CatalogSection` tests; `folded` hides both).

By eye on the preview host (not testable here): the pinned controls under the nav on an iPhone with a notch (the safe-area inset); the rail's letters on a short phone; rows passing under the pinned block show nothing through it.

## Seen, not fixed (for Phase 4)

- `/browse` is still its own page. Phase 4 renders Home there and passes `openCatalogForVisit` (Task 6's prop; App passes nothing yet), then scrolls the section into view; the toggle already clears the visit override and leaves storage alone until tapped.
- `CatalogSection`'s `'page'` layout and `SongList`'s `'viewport'` columns serve only `/browse` now; Phase 4 can delete both, with the route photo.
- One query now joins `/browse` and Home at every width: text typed on `/browse` shows on narrow Home as a filtered list with the launcher hidden. Phase 4 makes them one page, which ends it.
- `nav-focus-ring.spec.ts` Tabs to the Browse tab, which Phase 4 removes: retarget it to another tab there.
- `/browse` still opens only a sole match on Enter (`songToOpenOnSearchSubmit`, `browse-search-return.spec.ts`); it now reads the live rows (Task 3). Phase 4 retires the #404 rule.
- `SongList`'s keyboard highlight scrolls with `scrollIntoView({ block: 'nearest' })`; moving up on narrow Home can leave the highlighted row under the pinned controls.
- ArrowDown in Home's box no longer moves into results (the listbox is gone); from the box a keyboard reaches the list by Tab or by leaving the box. Unchanged at 1024 px and up since Phase 2.
- `HomePage`'s prop is still called `catalogPane` though it now feeds the narrow section too; rename it with Phase 4's prop work if wanted.
- Upload a PDF still needs Drive connected (`handleUploadPdf`); Phase 4 makes it always show.

---

### Task 1: Setup and the baseline

No commit.

- [ ] **Step 1: Check Phase 2 and its fix wave are in this branch**

Run: `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 log --oneline -14`
Expected: the fix wave's commits sit above `baacf7eb` (`SongList` memo, the blur helper, the `e2e.local` abort), and `/Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend/src/components/HomePage.rerender.test.tsx` exists. If not, stop and ask the controller to rebase this branch onto `web/1019-phase-2-wide-home` once the wave has landed: Tasks 4 and 6 edit that code.

- [ ] **Step 2: Install the worktree's own dependencies**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend ci`
Expected: ends with "added N packages"; `frontend/node_modules` is a real directory, not a symlink.

- [ ] **Step 3: Check port 5185 is free**

Run: `lsof -nP -iTCP:5185 -sTCP:LISTEN`
Expected: no output.

- [ ] **Step 4: Baseline the whole Edge suite on the unchanged code**

Run: `env PLAYWRIGHT_PORT=5185 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend run test:e2e`
Expected: write down every failing or skipped test by name here (the fix wave's report said 394 passed, 2 skipped). Task 9 compares against this list, not against "all green".

---

### Task 2: The fold state and how it composes

**Files:**
- Create: `frontend/src/components/homeCatalogFoldLogic.ts`
- Create: `frontend/src/components/homeCatalogFoldLogic.test.ts`

**Interfaces:**
- Produces (Task 6 uses all of it):

```ts
/** Narrow Home's Browse section (#1019): once unfolded it stays unfolded on this device. */
export const HOME_CATALOG_OPEN_STORAGE_KEY = 'musicforge-home-catalog-open';
type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
/** True only for a stored 'open'. Missing, unknown, or a storage (or its getter) that throws: false (folded). */
export function readHomeCatalogOpen(getStorage?: () => StorageLike): boolean;
/** Writes 'open' or 'folded'. Never throws (private mode, quota, no window). */
export function writeHomeCatalogOpen(open: boolean, getStorage?: () => StorageLike): void;

export interface HomeCatalogLayout {
  /** Recents, setlists, bands, the empty line and the footer step aside: something is typed. */
  launcherHidden: boolean;
  /** The "Browse all N songs A–Z" bar shows: nothing is typed. */
  barShown: boolean;
  /** The filter, sort, list and rail mount (CatalogSection's `folded` is its negation). */
  listShown: boolean;
  /** The bar's aria-expanded: unfolded by the stored choice or for this visit. */
  expanded: boolean;
}
/** `query` is the box's live text; `shownQuery` the deferred query the list is filtered by. Both trimmed. */
export function homeCatalogLayout(input: {
  storedOpen: boolean;
  openForVisit: boolean;
  query: string;
  shownQuery: string;
}): HomeCatalogLayout;
```

The default getter is `() => window.localStorage`, evaluated **inside** the `try` (unlike `browseSortLogic`'s `storage: Storage = localStorage` default, which is evaluated before its `try`): a Safari with blocked site data throws on the `localStorage` access itself.

- [ ] **Step 1: Write the failing tests** (node environment; reuse `browseSortLogic.test.ts`'s `memoryStorage` helper, copied into this file)

```ts
describe('the stored fold (#1019)', () => {
  it('a fresh device is folded; unfolding and folding are both remembered', () => {
    const storage = memoryStorage();
    const get = () => storage;
    expect(readHomeCatalogOpen(get)).toBe(false);
    writeHomeCatalogOpen(true, get);
    expect(storage.getItem(HOME_CATALOG_OPEN_STORAGE_KEY)).toBe('open');
    expect(readHomeCatalogOpen(get)).toBe(true);
    writeHomeCatalogOpen(false, get);
    expect(storage.getItem(HOME_CATALOG_OPEN_STORAGE_KEY)).toBe('folded');
    expect(readHomeCatalogOpen(get)).toBe(false);
  });
  it('an unknown stored value reads as folded', () => {
    expect(readHomeCatalogOpen(() => memoryStorage({ [HOME_CATALOG_OPEN_STORAGE_KEY]: 'true' }))).toBe(false);
  });
  it('storage that throws, or no storage at all, reads as folded and a write does not throw', () => {
    const broken = memoryStorage();
    broken.getItem = () => { throw new Error('denied'); };
    broken.setItem = () => { throw new Error('quota'); };
    expect(readHomeCatalogOpen(() => broken)).toBe(false);
    expect(() => writeHomeCatalogOpen(true, () => broken)).not.toThrow();
    const blocked = () => { throw new DOMException('blocked', 'SecurityError'); };
    expect(readHomeCatalogOpen(blocked)).toBe(false);
    expect(() => writeHomeCatalogOpen(true, blocked)).not.toThrow();
    // node has no window: the default getter throws inside the try.
    expect(readHomeCatalogOpen()).toBe(false);
    expect(() => writeHomeCatalogOpen(true)).not.toThrow();
  });
});

describe('homeCatalogLayout (#1019)', () => {
  const at = (storedOpen: boolean, openForVisit: boolean, query: string, shownQuery: string) =>
    homeCatalogLayout({ storedOpen, openForVisit, query, shownQuery });
  it('a fresh device: the bar, folded, the launcher in view', () => {
    expect(at(false, false, '', '')).toEqual({ launcherHidden: false, barShown: true, listShown: false, expanded: false });
  });
  it('unfolded by the stored choice, or for this visit, the same way', () => {
    const open = { launcherHidden: false, barShown: true, listShown: true, expanded: true };
    expect(at(true, false, '', '')).toEqual(open);
    expect(at(false, true, '', '')).toEqual(open);
  });
  it('typing while folded hides the launcher and the bar and shows the list, and is not a fold change', () => {
    expect(at(false, false, 'lush', 'lush')).toEqual({ launcherHidden: true, barShown: false, listShown: true, expanded: false });
  });
  it('the first keystroke, before the deferred query catches up, mounts no list', () => {
    expect(at(false, false, 'l', '')).toEqual({ launcherHidden: true, barShown: false, listShown: false, expanded: false });
  });
  it('a query of spaces is not typing', () => {
    expect(at(false, false, '   ', '   ')).toEqual(at(false, false, '', ''));
  });
  it('clearing brings the launcher and the bar back at once, still folded', () => {
    expect(at(false, false, '', 'lush')).toMatchObject({ launcherHidden: false, barShown: true, expanded: false });
    expect(at(false, false, '', '')).toMatchObject({ listShown: false });
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend test -- src/components/homeCatalogFoldLogic.test.ts`
Expected: FAIL, cannot resolve `./homeCatalogFoldLogic`.

- [ ] **Step 3: Implement `homeCatalogFoldLogic.ts`**

Header comment: #1019 Phase 3, the stored fold and its composition with typing and Phase 4's open-for-visit (decisions 1 to 3). `expanded = storedOpen || openForVisit`; `launcherHidden = query.trim() !== ''`; `barShown = !launcherHidden`; `listShown = expanded || shownQuery.trim() !== ''`.

- [ ] **Step 4: Tests, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend test -- src/components/homeCatalogFoldLogic.test.ts`
Expected: 9 passed. Then the lint and types commands: clean.

- [ ] **Step 5: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 add frontend/src/components/homeCatalogFoldLogic.ts frontend/src/components/homeCatalogFoldLogic.test.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 commit -m "Web: narrow Home's Browse section remembers on the device whether it was unfolded, and one rule says what typing shows (#1019)" -m "Co-Authored-By: <the session's trailer>"`

---

### Task 3: The list follows a deferred query; Enter reads the typed one

**Files:**
- Modify: `frontend/src/hooks/useSongBrowser.ts`
- Modify: `frontend/src/hooks/useSongBrowser.test.ts`
- Modify: `frontend/src/components/CatalogSection.tsx` (a `shownQuery` prop)
- Modify: `frontend/src/components/CatalogSection.test.tsx`
- Modify: `frontend/src/App.tsx` (the `useSongBrowser` destructure at lines 417-429, `handleEnterPress` and `handleHomeCatalogEnter` at 793-804, the `/` route's `catalogPane` and the `/browse` route at 1395-1437)

**Interfaces:**
- Produces (Task 5 and Task 6 rely on these names):

```ts
// useSongBrowser() returns, in addition:
/** The query `allSongs` is filtered by: `useDeferredValue(searchQuery)` (#1019: keystrokes never wait on the list). */
shownQuery: string;
/** The rows the typed query shows (the live `searchQuery` through the same filterCatalogRows), computed on call.
 *  Enter reads this, so it can never open a row from before the last keystroke. */
rowsForTypedQuery: () => SongSummary[];

// CatalogSectionProps: add
/** The query `songs` was filtered by (`useSongBrowser().shownQuery`, deferred). The list, the New setlist
 *  offer and the A–Z rail read it so they agree with `songs`; the search box reads `searchQuery`.
 *  Default: `searchQuery`. */
shownQuery?: string;
```

- [ ] **Step 1: Write the failing tests**

`useSongBrowser.test.ts`: add `// @vitest-environment happy-dom` as the file's first line (the existing pure tests run there unchanged), import `renderHook, act` from `@testing-library/react` and `useSongBrowser`, and add:

```ts
describe('useSongBrowser, the typed and the shown query (#1019)', () => {
  const rows: SongSummary[] = [
    { title: 'All Blues', default_key: 'g', composer: 'Miles Davis' },
    { title: 'Autumn Leaves', default_key: 'g', composer: 'Kosma' },
  ];
  it('rowsForTypedQuery follows the live query through the same filter, trimmed', () => {
    const { result } = renderHook(() => useSongBrowser(rows));
    act(() => result.current.setSearchQuery('  kosma '));
    expect(result.current.searchQuery).toBe('  kosma ');
    expect(result.current.rowsForTypedQuery().map((s) => s.title)).toEqual(['Autumn Leaves']);
  });
  it('once settled, the shown query and allSongs agree with the typed one', () => {
    const { result } = renderHook(() => useSongBrowser(rows));
    act(() => result.current.setSearchQuery('miles'));
    expect(result.current.shownQuery).toBe('miles');
    expect(result.current.allSongs).toEqual(result.current.rowsForTypedQuery());
  });
});
```

`CatalogSection.test.tsx`:

```ts
it('the box reads the typed query; the A–Z rail reads the shown one', () => {
  const { unmount } = render(<CatalogSection {...props({ searchQuery: 'lu', shownQuery: '', availableLetters: ['A'] })} />);
  expect((screen.getByPlaceholderText('Search songs...') as HTMLInputElement).value).toBe('lu');
  expect(screen.getByTestId('alphabet-rail')).toBeTruthy();
  unmount();
  render(<CatalogSection {...props({ searchQuery: 'lu', shownQuery: 'lu', availableLetters: ['A'] })} />);
  expect(screen.queryByTestId('alphabet-rail')).toBeNull();
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend test -- src/hooks/useSongBrowser.test.ts src/components/CatalogSection.test.tsx`
Expected: the new tests FAIL (`rowsForTypedQuery` is not a function; `shownQuery` is ignored, so the rail hides on `searchQuery`).

- [ ] **Step 3: Implement**

`useSongBrowser`: `const shownQuery = useDeferredValue(searchQuery);` the `allSongs` memo filters by `shownQuery`; `rowsForTypedQuery` is a `useCallback` over `filterCatalogRows(catalog, { query: searchQuery, publicDomainOnly, sortMode })` (the same raw `publicDomainOnly` the memo uses). Return both.

`CatalogSection`: `const shown = shownQuery ?? searchQuery;` `SongList`'s `searchQuery`, `BrowseNewSetlist`'s `searchQuery` and the rail's `visible={!shown.trim() && sortMode === 'title'}` read `shown`; `SearchBar` keeps `searchQuery`.

`App`: destructure `shownQuery` and `rowsForTypedQuery`. `handleEnterPress` becomes `songToOpenOnSearchSubmit(rowsForTypedQuery())` with `[rowsForTypedQuery, openBrowseSong]`; `handleHomeCatalogEnter` becomes `firstShownSong(rowsForTypedQuery(), searchQuery)` with `[rowsForTypedQuery, searchQuery, openBrowseSong]`. Add a line to the #404 comment: Enter reads the typed query's rows, the list a deferred one (#1019). Pass `shownQuery` to `/browse`'s `CatalogSection` and in the `/` route's `catalogPane` object.

- [ ] **Step 4: Tests, suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend test -- src/hooks/useSongBrowser.test.ts src/components/CatalogSection.test.tsx`
Expected: PASS. Then the full `test`, lint and types commands: clean but the known failure.

- [ ] **Step 5: `/browse` and wide Home still open on Enter**

Run: `env PLAYWRIGHT_PORT=5185 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend run test:e2e -- e2e/browse-search-return.spec.ts e2e/home-wide.spec.ts`
Expected: as in Task 1's baseline.

- [ ] **Step 6: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 add frontend/src/hooks/useSongBrowser.ts frontend/src/hooks/useSongBrowser.test.ts frontend/src/components/CatalogSection.tsx frontend/src/components/CatalogSection.test.tsx frontend/src/App.tsx`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 commit -m "Web: the catalog list redraws behind the typing instead of on every keystroke, and Enter opens what the typed text shows (#1019)" -m "Co-Authored-By: <the session's trailer>"`

---

### Task 4: `SongList` keeps its keys to itself and can fit its container

**Files:**
- Modify: `frontend/src/components/browseNavigationLogic.ts` (`getBrowseNavAction`)
- Modify: `frontend/src/components/browseNavigationLogic.test.ts`
- Modify: `frontend/src/components/SongList.tsx`
- Modify: `frontend/src/components/SongList.test.tsx`

**Interfaces:**
- Produces (Task 5 passes `columns`):

```ts
// browseNavigationLogic.ts
/** …existing doc… #1019: only while focus is on the page itself (null, body, html) or inside
 *  `listRoot`; a focused control elsewhere on the page (a Home card, a toggle) keeps its keys. */
export function getBrowseNavAction(
  key: string, activeElement: Element | null, highlightedIndex: number | null, count: number,
  commandModifier?: boolean, listRoot?: Element | null,
): BrowseNavAction | null;

// SongListProps: add
/** 'viewport' (default): md:2, xl:3 columns by screen width (/browse). 'container': as many 16rem columns
 *  as the list's own width holds (Home's pane and section, #1019). */
columns?: 'viewport' | 'container';
```

- [ ] **Step 1: Write the failing tests**

`browseNavigationLogic.test.ts`, in `describe('getBrowseNavAction')`:

```ts
it('#1019: a focused control outside the list keeps its keys', () => {
  const button = el('button');
  expect(getBrowseNavAction('ArrowDown', button, null, 5)).toBeNull();
  expect(getBrowseNavAction('Enter', button, 2, 5)).toBeNull();
  expect(getBrowseNavAction('Escape', button, 2, 5)).toBeNull();
});
it('#1019: focus on the page itself or inside the list drives the highlight', () => {
  const list = el('div');
  const chip = el('button');
  list.append(chip);
  expect(getBrowseNavAction('ArrowDown', chip, null, 5, false, list)).toEqual({ type: 'move', index: 0 });
  expect(getBrowseNavAction('ArrowDown', document.body, null, 5)).toEqual({ type: 'move', index: 0 });
  expect(getBrowseNavAction('ArrowDown', document.documentElement, null, 5)).toEqual({ type: 'move', index: 0 });
});
```

`SongList.test.tsx`:

```ts
it('#1019: arrows and Enter on a focused button outside the list are that button\'s', () => {
  const onOpenSong = vi.fn();
  render(<><button data-testid="outside">Recent</button><SongList songs={SONGS} searchQuery="" instrument={PIANO} onOpenSong={onOpenSong} /></>);
  fireEvent.keyDown(window, { key: 'ArrowDown' }); // from the page: highlights row 0
  expect(highlightedCard()?.textContent).toContain('Autumn Leaves');
  screen.getByTestId('outside').focus();
  fireEvent.keyDown(window, { key: 'ArrowDown' });
  fireEvent.keyDown(window, { key: 'Enter' });
  expect(highlightedCard()?.textContent).toContain('Autumn Leaves');
  expect(onOpenSong).not.toHaveBeenCalled();
});
it('#1019: columns follow the screen by default, or the list\'s own width', () => {
  const { unmount } = render(<SongList songs={SONGS} searchQuery="" instrument={PIANO} onOpenSong={vi.fn()} />);
  expect(document.querySelector('.grid')!.className).toContain('md:grid-cols-2');
  unmount();
  render(<SongList songs={SONGS} searchQuery="" instrument={PIANO} onOpenSong={vi.fn()} columns="container" />);
  const grid = document.querySelector('.grid')!;
  expect(grid.className).toContain('grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]');
  expect(grid.className).not.toContain('md:grid-cols-2');
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend test -- src/components/browseNavigationLogic.test.ts src/components/SongList.test.tsx`
Expected: the new tests FAIL; the existing ones pass.

- [ ] **Step 3: Implement**

`getBrowseNavAction`: after the existing early return, return null when `activeElement` is not null, not its `ownerDocument.body` or `ownerDocument.documentElement`, and not inside `listRoot` (`listRoot?.contains(activeElement)`). `SongList`: a `listRootRef` on the grid's outer `div`, passed as the sixth argument; the grid's classes are `grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2` for `'viewport'` and `grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-2` for `'container'`. Keep the fix wave's `memo`.

- [ ] **Step 4: Tests, suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend test -- src/components/browseNavigationLogic.test.ts src/components/SongList.test.tsx`
Expected: PASS. Then the full `test`, lint and types commands: clean but the known failure.

- [ ] **Step 5: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 add frontend/src/components/browseNavigationLogic.ts frontend/src/components/browseNavigationLogic.test.ts frontend/src/components/SongList.tsx frontend/src/components/SongList.test.tsx`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 commit -m "Web: the catalog list's arrow keys and Enter act only from the page or inside the list, and its columns can fit the list's own width (#1019)" -m "Co-Authored-By: <the session's trailer>"`

---

### Task 5: `CatalogSection` gets a section layout: folded, pinned controls, the rail under them

**Files:**
- Modify: `frontend/src/components/CatalogSection.tsx`
- Modify: `frontend/src/components/CatalogSection.test.tsx`
- Modify: `frontend/src/components/AlphabetSidebar.tsx`
- Modify: `frontend/src/components/catalogScrollLogic.ts` (`letterJumpPlan`)
- Modify: `frontend/src/components/catalogScrollLogic.test.ts`

**Interfaces:**
- Consumes: `SongList`'s `columns` (Task 4); `shownQuery` (Task 3).
- Produces (Task 6 mounts it; Task 8's e2e uses the test ids):

```ts
// CatalogSectionProps: `layout` gains 'section'; add `folded`
/** …'page' and 'pane' as before… 'section': narrow Home (#1019): the list scrolls with the page (#root);
 *  the controls pin under the fixed nav (`data-testid="catalog-pinned-controls"`) and the A–Z rail hangs
 *  under them. */
layout?: 'page' | 'pane' | 'section';
/** 'section' only. True: Spin and Upload a PDF alone; no filter, sort, New setlist offer, list or rail
 *  mounts (narrow Home folded, #1019). Default false. */
folded?: boolean;

// AlphabetSidebarProps.placement gains 'section':
/** …'section': inside the pinned controls, hanging under them (absolute, top-full); its letters shrink to fit a short screen. */
placement?: 'viewport' | 'pane' | 'section';

// catalogScrollLogic.ts, letterJumpPlan's input gains
/** Height pinned over the root's top (narrow Home's sticky controls: their sticky `top` plus their height); 0 by default. */
pinnedOffset?: number;
```

In the `'section'` layout the root is `data-catalog-layout="section"`; the A–Z jump's root is `document.getElementById('root')` (the page scroller, `index.css:33-37`) and its `pinnedOffset` is `parseFloat(getComputedStyle(pinned).top) + pinned.offsetHeight`, read from the sticky block when the letter is tapped.

- [ ] **Step 1: Write the failing tests**

`catalogScrollLogic.test.ts`, in `describe('letterJumpPlan')`:

```ts
it('#1019: lands the row under a pinned header, not beneath it', () => {
  expect(letterJumpPlan({ root: 'element', rowTop: 900, rootTop: 0, rootScrollTop: 300, pinnedOffset: 200 }))
    .toEqual({ kind: 'scrollRoot', top: 1000 });
  expect(letterJumpPlan({ root: 'element', rowTop: 100, rootTop: 0, rootScrollTop: 50, pinnedOffset: 200 }))
    .toEqual({ kind: 'scrollRoot', top: 0 });
});
```

`CatalogSection.test.tsx`: add the `UserProfileContext` and `BrowseNewSetlist` mocks from `HomePage.test.tsx` (lines 14-15) under the firebase mock, then:

- `it('folded, the section shows only Spin and Upload a PDF, and no row mounts')`: `props({ layout: 'section', folded: true, catalogState: 'ready', songs: [{ title: 'Lush Life', default_key: 'c' } as SongSummary], onUploadPdf: vi.fn(), availableLetters: ['L'] })`; `getByTitle('Spin — pick a random song (s)')` and `getByRole('button', { name: /Upload a PDF/ })` exist; `queryByRole('group', { name: 'Sort' })`, `queryByTestId('alphabet-rail')`, `queryByTestId('catalog-pinned-controls')` and `document.querySelector('[data-song-index]')` are all null; so is `queryByPlaceholderText('Search songs...')` (folded draws no search box, whatever `showSearch` says).
- `it('unfolded, the controls pin with the rail hanging under them, and the list scrolls with the page')`: `layout: 'section'`, `availableLetters: ['A', 'B']` (loading). `const pinned = screen.getByTestId('catalog-pinned-controls')`; its class contains `sticky`, `bg-chrome` and `top-[calc(3.5rem_+_1px_+_env(safe-area-inset-top))]`; `pinned.contains(screen.getByRole('group', { name: 'Sort' }))`; `const rail = screen.getByTestId('alphabet-rail')`: `pinned.contains(rail)`, its class contains `absolute` and `top-full` and not `fixed`; `pinned.querySelector('.animate-spin')` is null (the body is under the block, not in it); `screen.queryByTestId('catalog-pane-scroll')` is null.
- `it('the pane and the section draw the list in columns that fit their own width; the page keeps the screen\'s')`: with `catalogState: 'ready'` and one song, `document.querySelector('[data-song-index]')!.parentElement!.className` contains `auto-fill` for `layout: 'pane'` and `'section'`, and `md:grid-cols-2` for the default.

- [ ] **Step 2: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend test -- src/components/catalogScrollLogic.test.ts src/components/CatalogSection.test.tsx`
Expected: the new tests FAIL; the existing ones pass.

- [ ] **Step 3: `letterJumpPlan` takes `pinnedOffset`**

The element case becomes `Math.max(0, rootScrollTop + rowTop - rootTop - (pinnedOffset ?? 0))`.

- [ ] **Step 4: `AlphabetSidebar` takes the `'section'` placement**

Rail: `absolute right-0 top-full mt-2 z-30 select-none`; its letter column adds `max-h-[calc(100dvh-16rem)]` and each letter button is `w-5 min-h-0 flex-1 basis-5` in place of `w-5 h-5`. Bubble: `fixed`, as `'viewport'`. The touch and mouse handlers already divide the rail's height by the letter count, so shrunken letters stay hittable.

- [ ] **Step 5: `CatalogSection` lays out `'section'`**

Split today's first controls row into `actions` (Spin, then Upload a PDF when wired, unchanged) and the row that wraps it with the optional `SearchBar`. Pass `columns={layout === 'page' ? 'viewport' : 'container'}` to `SongList`, and `placement` `'section'` to the rail in that layout. The `'section'` return:

```tsx
<div data-catalog-layout="section">
  {folded ? (
    <div className="mt-3 flex items-center gap-3">{actions}</div>
  ) : (
    <>
      <div
        ref={setPinned}
        data-testid="catalog-pinned-controls"
        className="sticky top-[calc(3.5rem_+_1px_+_env(safe-area-inset-top))] z-20 mt-3 border-b border-line bg-chrome pt-3 backdrop-blur-lg"
      >
        {controls}
        {rail}
      </div>
      <div className="pr-8 pt-3">{body}</div>
    </>
  )}
</div>
```

`const [pinned, setPinned] = useState<HTMLDivElement | null>(null);` In `handleLetterSelect`: `const jumpRoot = layout === 'pane' ? paneScroller : layout === 'section' ? document.getElementById('root') : null;` and `pinnedOffset: layout === 'section' && pinned ? (parseFloat(getComputedStyle(pinned).top) || 0) + pinned.offsetHeight : 0`; add `pinned` to the dependencies. Comment the `#root` read (the page scroller; `index.css`). `'page'` and `'pane'` render as before. Update the component's doc comment: three layouts, and `folded`.

- [ ] **Step 6: Tests, suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend test -- src/components/catalogScrollLogic.test.ts src/components/CatalogSection.test.tsx src/styles/rawColorGuard.test.ts`
Expected: PASS (no file's raw-colour count moved). Then the full `test`, lint and types commands: clean but the known failure.

- [ ] **Step 7: `/browse` and the pane still work**

Run: `env PLAYWRIGHT_PORT=5185 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend run test:e2e -- e2e/home-wide.spec.ts e2e/browse-search-return.spec.ts e2e/smoke.spec.ts e2e/tricky-titles.spec.ts`
Expected: as in Task 1's baseline.

- [ ] **Step 8: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 add frontend/src/components/CatalogSection.tsx frontend/src/components/CatalogSection.test.tsx frontend/src/components/AlphabetSidebar.tsx frontend/src/components/catalogScrollLogic.ts frontend/src/components/catalogScrollLogic.test.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 commit -m "Web: the catalog list can sit in a page as a section: folded to Spin and Upload, or with its controls pinned under the nav and the A-Z strip under them, landing a letter's row below the controls (#1019)" -m "Co-Authored-By: <the session's trailer>"`

---

### Task 6: Narrow Home, one search box, the folded section

**Files:**
- Modify: `frontend/src/components/HomePage.tsx`
- Modify: `frontend/src/components/HomePage.test.tsx`
- Modify: `frontend/src/components/HomePage.rerender.test.tsx` (the fix wave's: only what this task's prop changes require)
- Modify: `frontend/src/content/home.json`
- Modify: `frontend/src/App.tsx` (`handleHomeCatalogEnter`; the Home handlers at lines 1070-1090; the `/` route at 1380-1415)
- Modify: `frontend/e2e/home-launcher.spec.ts`, `frontend/e2e/home-wide.spec.ts` (the crossing test only)

**Interfaces:**
- Consumes: `readHomeCatalogOpen`, `writeHomeCatalogOpen`, `homeCatalogLayout` (Task 2); `shownQuery`, `rowsForTypedQuery` (Task 3); `layout="section"`, `folded` (Task 5).
- Produces:

```ts
// HomePageProps: remove onOpenSong (catalog index), onOpenBrowse, onSpin. Change and add:
/** Home's catalog at every width (#1019), on App's one useSongBrowser: Home's box shows `searchQuery`,
 *  writes it through `onSearchChange`, and Enter calls `onEnterPress`, which opens the first song the
 *  typed text shows and says whether one opened. Wide: the right pane. Narrow: the Browse section. */
catalogPane: Omit<CatalogSectionProps, 'layout' | 'showSearch' | 'folded' | 'onEnterPress'> & { onEnterPress: () => boolean };
/** Unfold the narrow Browse section for this visit without changing the stored choice. App passes nothing
 *  in Phase 3; Phase 4's /browse passes true. Tapping the bar clears it. */
openCatalogForVisit?: boolean;
```

`home.json`'s `catalog` gains `"browseAll": "Browse all {count} songs A–Z"` and `"browseEmpty": "Browse the catalog A–Z"` (the en dash, as today's pill).

Mount site: `HomeRoute` passes `catalogPane` from App (always now); App's `handleHomeCatalogEnter` returns `true` when it found a song and started the open, `false` otherwise; `HomePage` blurs its box on `true`.

- [ ] **Step 1: Write the failing unit tests** (`HomePage.test.tsx`)

Setup changes: move `screenIsWide` and `pane()` above `renderHome`; `pane()`'s `onEnterPress` is `vi.fn(() => true)` and it gains `shownQuery` from `searchQuery` (`shownQuery: overrides.searchQuery ?? ''` before the spread); factor `renderHome`'s props into `homeProps(overrides)` with `catalogPane: pane()` by default, `renderHome` renders it and returns the props; drop `onOpenSong` from the defaults. A file-level `beforeEach(() => screenIsWide(false))` (happy-dom's window is 1024 wide, and the pane is now always wired) and `localStorage.clear()` in the file's `afterEach`. Import `HOME_CATALOG_OPEN_STORAGE_KEY` and `act`.

Delete, superseded: `'type-ahead uses the shared folding…'`, `'opens a result by its catalog index'`, `'arrow keys move the highlight and Enter opens it'`, `'Enter with no highlight opens the top result'`, `'says so when nothing matches'`, `'accents the matched part of a result title'`, `'shows no Spin button when onSpin is omitted'`, and the narrow describe's `'is the launcher as before, pane wired or not'`. Rewrite: `'Escape clears the query…'` → `'Escape in the box empties the shared query'` (`keyDown` Escape with `searchQuery: 'autumn'` calls `onSearchChange('')`); `'offers a live session row that stays visible while searching'` (render with `pane({ searchQuery: 'autumn' })`; the row and Join session still show and Join calls `onJoinSession`); `'sizes the catalog in the eyebrow and the browse-all pill'` (the bar: `getByRole('button', { name: 'Browse all 3 songs A–Z' })`); `'offers a Spin button when wired…'` → `'Spin is in the catalog section, once'` (`getAllByTitle('Spin — pick a random song (s)')` has length 1 and clicking it calls the pane's `onSpin`); `'opens a recent through the history entry, not a fresh catalog open'` drops its `props.onOpenSong` line (the prop is gone); in the wide describe, `'the left pane stays while a query is typed'` reads `screen.getByTestId('home-launcher-sections').hidden` as false, `'Spin and the catalog live in the pane…'` drops the removed props, and `'a row in the pane opens through the pane\'s onOpenSong, not the launcher\'s'` drops its `props.onOpenSong` line.

A `describe('HomePage, under 1024 px: the Browse section (#1019)')`, with `const ready = (o = {}) => pane({ catalogState: 'ready' as never, songs: CATALOG, ...o });` and `const bar = () => screen.getByRole('button', { name: 'Browse all 3 songs A–Z' });`:

- `it('a fresh device lands folded: the bar, Spin and Upload, no rows, one search box')`: `renderHome({ catalogPane: ready({ onUploadPdf: vi.fn() }) })`; `bar()` has `aria-expanded="false"`; inside `getByRole('region', { name: 'Catalog' })`: Spin and `/Upload a PDF/`; `document.querySelectorAll('[data-song-index]')` is empty; `queryByRole('group', { name: 'Sort' })` is null; `getAllByRole('textbox')` is `[searchField()]`.
- `it('unfolding shows the controls and the list, keeps focus on the bar, and is remembered on this device')`: `bar().focus(); fireEvent.click(bar());` then `aria-expanded="true"`, three `[data-song-index]` rows, the Sort group, `document.activeElement` is `bar()`, `localStorage.getItem(HOME_CATALOG_OPEN_STORAGE_KEY)` is `'open'`; `cleanup()` and `renderHome({ catalogPane: ready() })` again: `aria-expanded="true"`.
- `it('the bar folds it again, and that is remembered too')`: storage `'open'` before render; click → `aria-expanded="false"`, no rows, storage `'folded'`.
- `it('typing hides recents, setlists and bands, shows the list under the box, and does not unfold')`: `renderHome({ bands: [{ id: 'g1', name: 'Friday Band' }], onOpenBands: vi.fn(), catalogPane: ready({ searchQuery: 'autumn', songs: [CATALOG[1]] }) })`; `getByTestId('home-launcher-sections').hidden` is true; `queryByRole('button', { name: /Browse all/ })` is null; one `[data-song-index]` row; the hero (`searchField()`) shows `'autumn'`; storage is null.
- `it('the first keystroke, before the shown query catches up, mounts no list')`: `pane({ searchQuery: 'a', shownQuery: '', catalogState: 'ready' as never, songs: CATALOG })`: sections hidden, no rows.
- `it('clearing brings the sections and the folded bar back')`: `const { rerender } = render(<HomePage {...homeProps({ catalogPane: ready({ searchQuery: 'autumn' }) })} />)`; then `rerender(<HomePage {...homeProps({ catalogPane: ready() })} />)`: sections not hidden, `bar()` with `aria-expanded="false"`, no rows.
- `it('a query of spaces is not typing')`: `ready({ searchQuery: '   ' })`: sections not hidden, `bar()` shows.
- `it('Enter opens through the pane and leaves the box only when a song opened')`: `searchQuery: 'autumn'`, `onEnterPress: vi.fn(() => true)`: focus the box, `keyDown` Enter, called once, the box is not `document.activeElement`. Again with `vi.fn(() => false)`: the box keeps focus.
- `it('a row, Spin and a recent leave the box first at this width too')`: storage `'open'`; for each of: `within(region).getByRole('heading', { name: 'Autumn Leaves' })` (calls the pane's `onOpenSong` once), the region's Spin (`onSpin` once), the recents card `within(screen.getByTestId('home-launcher-sections')).getByText('All of Me').closest('button')` (`onOpenHistoryEntry` once; the unfolded list also has an `All of Me` heading, so scope it): focus the box, click, the box is not `document.activeElement`.
- `it('open for this visit unfolds without touching the stored choice; the bar then folds it')`: `renderHome({ openCatalogForVisit: true, catalogPane: ready() })`: `aria-expanded="true"`, rows, storage null; click the bar: `aria-expanded="false"`, storage `'folded'`.
- `it('storage that throws: lands folded and the bar still unfolds for the visit')`: `vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); })` and the same for `setItem`; render: `aria-expanded="false"`; `expect(() => fireEvent.click(bar())).not.toThrow()`; `aria-expanded="true"`.

And `it('rotating across 1024 px keeps the box element, its text and its focus (#1019)')`, with a rotatable stub:

```ts
function rotatableScreen(initialWide: boolean) {
  let matches = initialWide;
  const listeners = new Set<() => void>();
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    get matches() { return matches; }, media: query,
    addEventListener: (_: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
  }) as unknown as MediaQueryList);
  return (wide: boolean) => act(() => { matches = wide; listeners.forEach((cb) => cb()); });
}
// rotate = rotatableScreen(false); renderHome({ catalogPane: pane({ searchQuery: 'lush' }) });
// const box = searchField(); box.focus();
// rotate(true): searchField() is box, document.activeElement is box, box.value is 'lush',
//   document.querySelector('[data-catalog-layout="pane"]') is not null.
// rotate(false): the same three, and '[data-catalog-layout="section"]' is not null.
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend test -- src/components/HomePage.test.tsx`
Expected: the new and rewritten tests FAIL (no bar, the listbox still opens, no `home-launcher-sections`); the unchanged ones pass.

- [ ] **Step 3: Implement `HomePage`**

- `const wide = useWideLayout();` (the pane is always wired). Remove the local `query`, `highlighted`, `deferredQuery`, `results`, `activeIndex`, `openResult`, `handleKeyDown`, `searching`, `selectedIndex`, `markMatch`, the listbox JSX, the combobox attributes, the footer's Spin and Browse-all pills, and the now-unused imports (`useDeferredValue`, `normalizeForSearch`, `searchLauncher`, `getLauncherKeyAction`, `DiceIcon`).
- The box: `value={catalogPane.searchQuery}`, `onChange` → `catalogPane.onSearchChange(e.target.value)`, `aria-controls="home-catalog-pane"`; the clear button calls `onSearchChange('')` and refocuses. The key handler (today's `handleWideKeyDown`, renamed `handleSearchKeyDown`, its `if (!wide) return` gone) on `'open'`: `if (catalogPane.onEnterPress()) inputRef.current?.blur();` with a comment: the open is async and the route change commits after this returns, so the blur still lands before the chart (the Safari Escape reason of the blur helper).
- The fix wave's blur helper wraps the pane's `onOpenSong` and `onSpin`, the recents' `onOpenHistoryEntry` and `onJoinSession` at **every** width: drop its `wide ?` gates and the `?.`/`??` fallbacks (`catalogPane` is required). Reword its comment: every control on Home that opens a chart.
- Fold: `const [storedOpen, setStoredOpen] = useState(() => readHomeCatalogOpen());`, `const [openForVisit, setOpenForVisit] = useState(openCatalogForVisit);` (default `false`), `const view = homeCatalogLayout({ storedOpen, openForVisit, query: catalogPane.searchQuery, shownQuery: catalogPane.shownQuery ?? catalogPane.searchQuery });`, `const launcherHidden = !wide && view.launcherHidden;`. The toggle: `const next = !view.expanded; setStoredOpen(next); setOpenForVisit(false); writeHomeCatalogOpen(next);`.
- `below`: `<div data-testid="home-below">{live rows}<div data-testid="home-launcher-sections" hidden={launcherHidden}>{recents}{setlists}{bands}{empty line}{footer}</div></div>`; no `data-dimmed`, no opacity. `showFooter = Boolean(whatsNew || (onOpenBands && bands.length === 0))`.
- The bar (narrow only):

```tsx
<button
  type="button"
  aria-expanded={view.expanded}
  onClick={toggleCatalog}
  className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded border-2 border-line bg-surface px-[18px] py-3 text-left text-[15px] font-medium text-ink transition-colors hover:border-accent-line hover:bg-surface-hover"
>
  <span>{catalog.length > 0 ? homeCopy.catalog.browseAll.replace('{count}', () => String(catalog.length)) : homeCopy.catalog.browseEmpty}</span>
  <PiCaretDownBold aria-hidden="true" className={`h-4 w-4 shrink-0 text-ink-dim transition-transform ${view.expanded ? 'rotate-180' : ''}`} />
</button>
```

- One return for both widths (decision 13); keep the `relative` comment (App's fixed route photos):

```tsx
<div className={wide ? WIDE_FRAME : NARROW_FRAME}>
  <div data-testid="home-launcher-pane" className={wide ? WIDE_LAUNCHER : undefined}>
    {hero}
    {below}
  </div>
  <section id="home-catalog-pane" aria-label={homeCopy.catalog.paneLabel} className={wide ? 'min-h-0 pt-1' : 'mt-10 md:mt-12'}>
    {!wide && view.barShown && bar}
    <CatalogSection
      {...catalogPane}
      onOpenSong={paneOpenSong}
      onSpin={paneSpin}
      layout={wide ? 'pane' : 'section'}
      folded={!wide && !view.listShown}
      showSearch={false}
    />
  </section>
</div>
```

`WIDE_FRAME`, `WIDE_LAUNCHER` and `NARROW_FRAME` are today's three class strings (the wide grid frame, the wide left pane, the narrow `relative mx-auto max-w-[1072px] pt-4 pb-16 md:pt-8`), as module constants. Rewrite the top doc comment: one search box over the catalog at every width; wide is two panes, narrow stacks the launcher and a Browse section folded per device; no type-ahead (#1019).

- [ ] **Step 4: Wire it in `App`**

- `handleHomeCatalogEnter = useCallback((): boolean => { const song = firstShownSong(rowsForTypedQuery(), searchQuery); if (!song) return false; void openBrowseSong(song, undefined, HOME_RETURN); return true; }, [rowsForTypedQuery, searchQuery, openBrowseSong])`.
- Remove `handleHomeOpenSong`, `handleHomeOpenBrowse` and `openFromCatalog: songViewerOpenFromCatalog` from the destructure (keep `openFromHistory`); remove `onOpenSong`, `onOpenBrowse` and `onSpin` from `<HomeRoute>`. Update the comment above the handlers (Home opens recents through history and the catalog through `openBrowseSong` with `HOME_RETURN`).
- `HomePage.rerender.test.tsx`: drop any prop this task removed; it must still pass unchanged otherwise.

- [ ] **Step 5: Unit suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend test`
Expected: all pass but the known failure (the `App.*.test.tsx` files mock `HomePage`).
Run the lint and types commands. Expected: clean. `homeLogic`'s retired exports are now unused but still exported; Task 7 deletes them.

- [ ] **Step 6: The existing specs this reaches**

`home-launcher.spec.ts`: delete the `for (const width of [390, 820])` block (its three tests are rewritten for the section in Task 8's `home-narrow.spec.ts`) and replace the header's last line with: narrow Home is `home-narrow.spec.ts`, wide Home `home-wide.spec.ts` (#1019). The three tests left (an unknown route, the 390 tab row, Browse from the nav) stay as they are.
`home-wide.spec.ts`, `'crossing 1024 px switches the layout without a reload'`: at 820 the `Catalog` region now exists, so its two `toHaveCount(0)` and `toBeVisible()` checks on `catalogPane(page)` read `page.locator('[data-catalog-layout="pane"]')` instead (Task 8 replaces this test).

Run: `env PLAYWRIGHT_PORT=5185 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend run test:e2e -- e2e/home-launcher.spec.ts e2e/home-wide.spec.ts e2e/readability-sweep.spec.ts e2e/nav-phone-width.spec.ts e2e/studio-ground.spec.ts e2e/device-render-notice.spec.ts`
Expected: all pass (or as in the baseline). A `readability-sweep` contrast failure on the bar's text is fixed in the bar's classes (tokens only).

- [ ] **Step 7: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 add frontend/src/components/HomePage.tsx frontend/src/components/HomePage.test.tsx frontend/src/components/HomePage.rerender.test.tsx frontend/src/content/home.json frontend/src/App.tsx frontend/e2e/home-launcher.spec.ts frontend/e2e/home-wide.spec.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 commit -m "Web: under 1024 px Home has one search box over the catalog and a Browse section below, folded until someone unfolds it on that device; typing shows the list in place of recents, setlists and bands, and the type-ahead goes (#1019)" -m "Co-Authored-By: <the session's trailer>"`

---

### Task 7: Delete the retired launcher code

**Files:**
- Modify: `frontend/src/components/homeLogic.ts`
- Modify: `frontend/src/components/homeLogic.test.ts`
- Modify: `frontend/src/components/HomePage.tsx` (the import of the renamed function)

**Interfaces:**
- Produces: `export function getHomeSearchKeyAction(key: string, query: string): 'open' | 'clear' | null;` (today's `getWideSearchKeyAction`, renamed; doc: Home's box at every width, #1019).

- [ ] **Step 1: Delete and rename**

`homeLogic.ts`: delete `LAUNCHER_RESULT_LIMIT`, `LauncherResult`, the `RANK_*` constants, `words`, `rankSong`, `searchLauncher`, `LauncherKeyAction`, `getLauncherKeyAction`, and the imports only they used (`normalizeForSearch`, `computeNextHighlightIndex`). Rename `getWideSearchKeyAction` to `getHomeSearchKeyAction`. Rewrite the header comment: Home's recents, setlists, live row and what's-new assembly, and the box's keys; the catalog search is `filterCatalogRows` (#1019).
`homeLogic.test.ts`: delete `describe('searchLauncher')` and `describe('getLauncherKeyAction')` and their imports; rename the `getWideSearchKeyAction` describe and calls.
`HomePage.tsx`: import and call `getHomeSearchKeyAction`.

- [ ] **Step 2: Nothing else names them**

Run: `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 grep -n -E "searchLauncher|getLauncherKeyAction|LAUNCHER_RESULT_LIMIT|LauncherResult|LauncherKeyAction|markMatch|home-launcher-results|getWideSearchKeyAction" -- frontend`
Expected: no output.

- [ ] **Step 3: Suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend test -- src/components/homeLogic.test.ts src/components/HomePage.test.tsx`
Expected: PASS. Then the full `test`, lint and types commands: clean but the known failure.

- [ ] **Step 4: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 add frontend/src/components/homeLogic.ts frontend/src/components/homeLogic.test.ts frontend/src/components/HomePage.tsx`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 commit -m "Web: delete Home's type-ahead ranking and key handling, which nothing uses now that Home's box filters the catalog list (#1019)" -m "Co-Authored-By: <the session's trailer>"`

---

### Task 8: The narrow Home e2e, rotation, Edge and WebKit

**Files:**
- Create: `frontend/e2e/home-narrow.spec.ts`
- Modify: `frontend/e2e/home-wide.spec.ts` (the crossing test becomes the rotation test)
- Modify: `frontend/e2e/nav-focus-ring.spec.ts:105-121`
- Modify: `frontend/playwright.config.ts` (the WebKit project's `testMatch` and comment)

- [ ] **Step 1: Write `home-narrow.spec.ts`**

Header comment: #1019 Phase 3, what narrow Home does (folded per device, `musicforge-home-catalog-open`; typing shows the list; Enter opens the first shown; the controls pin under the nav and the A–Z jump lands below them; `#root` is the page scroller). Its constants (`song`, `LUSH_LIFE`, `AGUA`, `MANY`, `MOCK_PDF`) and `closeChartBackHome` are copied from `home-wide.spec.ts` as they stand after the fix wave. Its mocks:

```ts
const OPEN_KEY = 'musicforge-home-catalog-open';
const RECENT = { id: 'h1', songTitle: 'Lush Life', concertKey: 'c', instrumentId: 'trumpet', octaveOffset: 0,
  timestamp: Date.now() - 3_600_000, chartRendition: { title: 'Lush Life', concertKey: 'c', octaveOffset: 0 } };

async function installMocks(page: Page, songs: object[] = [AGUA, LUSH_LIFE]) {
  // A recent, so the launcher's sections show (readability-sweep.spec.ts seeds the same key); the in-memory
  // Drive store, so "Upload a PDF" shows (drive-upload.spec.ts).
  await page.addInitScript((recent) => {
    localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
    localStorage.setItem('musicforge_history_v2_e2e-test-user', JSON.stringify([recent]));
  }, RECENT);
  // (the e2e.local abort, with the fix wave's comment, verbatim from home-wide.spec.ts)
  // (the catalog, songs, generate and PDF routes, as home-wide.spec.ts)
}
const section = (page: Page) => page.getByRole('region', { name: 'Catalog' });
const recentsHeading = (page: Page) => page.getByRole('heading', { name: 'Pick up where you left off' });
const stored = (page: Page) => page.evaluate((key) => localStorage.getItem(key), OPEN_KEY);
```

In `for (const width of [390, 820])`, `test.describe(\`at ${width}\`)` with `test.use({ viewport: { width, height: 900 } })`:

1. `'a fresh device lands with the Browse section folded: the bar, Spin and Upload a PDF, and no rows'`: `goto('/')`; the box is focused; `recentsHeading` visible; `section(page).getByRole('button', { name: 'Browse all 2 songs A–Z' })` has `aria-expanded` `false`; the section's Spin title and `/Upload a PDF/` button visible; `page.locator('[data-song-index]')` and `page.getByTestId('alphabet-rail')` have count 0; `page.getByTitle('Spin — pick a random song (s)')` has count 1; `stored(page)` is null.
2. `'unfolding shows the controls and the list, and a reload keeps it unfolded'`: click the bar; `aria-expanded` `true`; the section's `Lush Life` heading and `group` `Sort` visible; `stored(page)` is `'open'`; `page.reload()`; the bar again `aria-expanded` `true` and the `Lush Life` heading visible.
3. `'typing shows the list under the box, Enter opens the first song shown, and clearing brings the sections back, still folded'`:

```ts
await installMocks(page);
await page.goto('/');
const search = page.getByLabel('Search the catalog');
await search.fill('lush');
// At once: Enter must open what the typed text shows, not a row from before the last keystroke.
// "lush" leaves Água de Beber, the first row unfiltered, out.
await search.press('Enter');
await expect(page).toHaveURL(/\/song\/lush-life$/);
await closeChartBackHome(page);
await expect(search).toHaveValue('lush');
await expect(recentsHeading(page)).toBeHidden();
await expect(section(page).getByRole('button', { name: /Browse all/ })).toHaveCount(0);
const rows = section(page).locator('[data-song-index]');
await expect(rows).toHaveCount(1);
await expect(rows.first()).toContainText(LUSH_LIFE.title);
await page.getByLabel('Clear search').click();
await expect(recentsHeading(page)).toBeVisible();
await expect(section(page).getByRole('button', { name: 'Browse all 2 songs A–Z' })).toHaveAttribute('aria-expanded', 'false');
await expect(page.locator('[data-song-index]')).toHaveCount(0);
expect(await stored(page)).toBeNull();
```

4. `'Spin opens a song from the folded section, and closing returns to Home'`: click the section's Spin; URL `/song/(lush-life|<Água's slug>)$`; `closeChartBackHome`.
5. `'the controls pin under the nav, and the A–Z jump lands the letter\'s first row just below them'`:

```ts
await installMocks(page, MANY);
await page.goto('/');
await section(page).getByRole('button', { name: 'Browse all 78 songs A–Z' }).click();
const pinned = page.getByTestId('catalog-pinned-controls');
const rail = pinned.getByTestId('alphabet-rail');
await expect(rail).toBeVisible();
await rail.getByRole('button', { name: 'M', exact: true }).click();
await expect
  .poll(async () => {
    const before = await page.evaluate(() => document.getElementById('root')!.scrollTop);
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => document.getElementById('root')!.scrollTop);
    return before === after ? after : -1;
  })
  .toBeGreaterThan(0);
const nav = (await page.locator('header').boundingBox())!;
const pin = (await pinned.boundingBox())!;
expect(Math.abs(pin.y - (nav.y + nav.height))).toBeLessThanOrEqual(1); // pinned flush under the nav
const pinnedBottom = pin.y + pin.height;
const card = (await section(page).locator('[data-song-index]').filter({ hasText: 'Mxyz 1' }).boundingBox())!;
expect(card.y).toBeGreaterThanOrEqual(pinnedBottom - 2);
expect(card.y).toBeLessThan(pinnedBottom + card.height);
// One letter early would leave L's rows below the controls.
const earlier = (await section(page).locator('[data-song-index]').filter({ hasText: 'Lxyz 3' }).boundingBox())!;
expect(earlier.y + earlier.height).toBeLessThanOrEqual(pinnedBottom + 2);
```

- [ ] **Step 2: The rotation test in `home-wide.spec.ts`**

Replace `'crossing 1024 px switches the layout without a reload'` with:

```ts
test('rotating 820 to 1180 and back with text typed switches the layout and keeps the text and the focus', async ({ page }) => {
  await installMocks(page);
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('/');
  const search = page.getByLabel('Search the catalog');
  await search.fill('lush');
  await expect(search).toBeFocused();
  const pane = page.locator('[data-catalog-layout="pane"]');
  await expect(pane).toHaveCount(0);
  await expect(catalogPane(page).locator('[data-song-index]')).toHaveCount(1);
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(pane).toBeVisible();
  await expect(search).toHaveValue('lush');
  await expect(search).toBeFocused();
  await expect(pane.locator('[data-song-index]')).toHaveCount(1);
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(pane).toHaveCount(0);
  await expect(search).toHaveValue('lush');
  await expect(search).toBeFocused();
  await expect(catalogPane(page).locator('[data-song-index]')).toHaveCount(1);
});
```

- [ ] **Step 3: `nav-focus-ring.spec.ts` starts at the logo**

In `'a keyboard user can see which nav tab has focus'`, before `tabUntil`: `await page.getByRole('link', { name: 'MusicForge' }).focus();`, the limit back to `15`, and the comment becomes: start at the logo, the first stop in the header, so the count measures the nav and not how long Home's page is (#1019).

- [ ] **Step 4: Run them in Edge**

Run: `env PLAYWRIGHT_PORT=5185 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend run test:e2e -- e2e/home-narrow.spec.ts e2e/home-wide.spec.ts e2e/home-launcher.spec.ts e2e/nav-focus-ring.spec.ts`
Expected: all pass (home-narrow: 10). A failure goes back to the task that owns the code (the pinned block and the jump are Task 5, the fold and the box Task 6, Enter Task 3); never loosen an assertion to pass.

- [ ] **Step 5: Let WebKit run the narrow spec too**

In `playwright.config.ts`, the WebKit project's `testMatch` becomes `/barstock-(raster|print|slug-keep)|home-(launcher|wide|narrow)/`, and its comment's "the two Home specs" becomes "the three Home specs (#1019: the pane's scroll, the pinned controls and the rotation are the iPad's)".

Run: `env PW_WEBKIT=1 PLAYWRIGHT_PORT=5185 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend run test:e2e -- --project=webkit --workers=2 e2e/home-narrow.spec.ts e2e/home-wide.spec.ts e2e/home-launcher.spec.ts`
Expected: all pass. If the WebKit executable is missing, run `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend exec -- playwright install webkit` once and retry. If the sticky block's computed `top` does not read as px in WebKit, the jump test fails there: fix the read in Task 5's `pinnedOffset` (use `document.querySelector('header')!.getBoundingClientRect().bottom` in place of the computed `top`, with a comment why), not the test.

- [ ] **Step 6: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 add frontend/e2e/home-narrow.spec.ts frontend/e2e/home-wide.spec.ts frontend/e2e/nav-focus-ring.spec.ts frontend/playwright.config.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 commit -m "Web: e2e for narrow Home at 390 and 820 px: folded on a fresh device and remembered once unfolded, typing and Enter, the pinned controls and the A-Z jump, and a rotation that keeps the text and focus, in Edge and WebKit (#1019)" -m "Co-Authored-By: <the session's trailer>"`

---

### Task 9: Verification

No code changes. A failure goes back to the task that owns the code.

- [ ] **Step 1: The whole Edge suite**

Run: `env PLAYWRIGHT_PORT=5185 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend run test:e2e`
Expected: Task 1's baseline plus `home-narrow.spec.ts`, minus the three narrow `home-launcher` tests it replaced; no new failure.

- [ ] **Step 2: WebKit, the configured set**

Run: `env PW_WEBKIT=1 PLAYWRIGHT_PORT=5185 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p3/frontend run test:e2e -- --project=webkit --workers=2`
Expected: all pass (the three BarStock specs and the three Home specs).

- [ ] **Step 3: The gates on the clean tree**

Run the full unit, lint and types commands. Expected: as in Task 6, Step 5. `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p3 status --short` prints nothing.

- [ ] **Step 4: The PR body's facts**

Record: the suite against the baseline; WebKit; the twenty-one decisions above in one line each; what changed at 1024 px and up (Spin and Enter's blur rule; `SongList` columns from 1536 px; the list redraws behind typing) and on `/browse` (Enter reads the typed rows; the list's arrow keys act only from the page or inside the list); the existing specs edited and why (`home-launcher` lost its narrow block to `home-narrow`; `home-wide`'s crossing test became the rotation test; `nav-focus-ring` starts at the logo); the "Seen, not fixed (for Phase 4)" list. By eye on the preview host (Nico), with the steps in full each time: on a phone in Safari at https://preview.musicforge.org, Home lands folded with "Browse all N songs A–Z", Spin and (Drive connected) Upload a PDF; tap the bar, the list shows and the controls stay under the nav while scrolling with nothing showing through them; tap a letter, its first song lands just below the controls; reload, still unfolded; tap the bar, folded again; type a title, recents, setlists and bands go and the list shows under the box, Return opens the first song; clear, everything comes back. On an iPad in portrait the same, then rotate to landscape with text typed (two panes, the text and the keyboard focus kept) and back.
