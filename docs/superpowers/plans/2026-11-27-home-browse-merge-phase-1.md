# Home and Browse merge, Phase 1: lift Browse into a component (#1019) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The `/browse` route's inline JSX in `frontend/src/App.tsx` becomes `frontend/src/components/CatalogSection.tsx`, with a scroll-root seam for the A–Z jump, and `/browse` looks and behaves exactly as before.

**Architecture:** `useSongBrowser` stays in `App` (Phase 2 needs Home's search box and the catalog pane to share its state), so `CatalogSection` takes the hook's values as props. The A–Z letter jump moves into `CatalogSection` and asks a pure `catalogScrollLogic.ts` where to scroll: the window today (the same `scrollIntoView` call as now), an element later (the Phase 2 pane).

**Tech Stack:** React 19, TypeScript 5.9, Vitest 4 (happy-dom for component tests), Playwright 1.65 (Edge locally).

**Spec:** `docs/superpowers/specs/2026-11-27-home-browse-merge-design.md` (Phase 1 only; read all phases, the props below are shaped for 2 to 4).

**Web.** Branch `web/1019-phase-1-catalog-section` in the worktree `/Users/nico/src/musicforge/.claude/worktrees/1019-p1`. One PR, not merged by the builder.

## What the code says that the spec does not

- **There is no infinite scroll.** `useSongBrowser` returns `hasMore: false`, `isError: false`, `isFetching: false` as constants and `observerTarget` as a fresh `{ current: null }` that nothing observes (no `IntersectionObserver` anywhere in `frontend/src`). The whole list renders at once. The only scrolling Browse does is the A–Z jump (`handleLetterSelect`, `App.tsx:674-687`, `scrollIntoView({ behavior: 'smooth', block: 'start' })`). So "the infinite scroll takes a scroll root" is built as **the letter jump takes a scroll root**, and the dead infinite-scroll fields and branches are deleted (no visible change: the observer `<div>` and the "Error loading songs" block can never render today).
- The route is `App.tsx:1411-1514` (comment line plus `<Route path="/browse">`). The route background photo (`App.tsx:1301-1306`) stays in `App` in this phase; Phase 4 removes it.

## Global Constraints

- Web only. No visible change. No e2e spec edits.
- Pure logic in `*Logic.ts` with Vitest tests; components are thin shells.
- Reader-facing strings are not added inline (none should be needed; moved JSX keeps its existing strings as they are).
- File tools for files, absolute paths always, never `cd` in Bash. This worktree's Bash guard refuses shell variables and loops: one literal command per call, exactly as written below.
- Commands run from the frontend dir without `cd`:
  - unit: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend test -- <args>`
  - lint: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend run lint`
  - types: `/Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend/node_modules/.bin/tsc -b /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend` (the `build` script runs `tsc -b` in `frontend/`; `npm --prefix … exec -- tsc -b` would build the shell's cwd instead, so name the project path).
  - `npm --prefix … test` and `run …` run in `frontend/` (npm sets the script's cwd to the package); only `exec` keeps the shell's cwd.
- e2e: Playwright headless only, Edge (the `chromium` project uses `channel: 'msedge'` locally). Port 5180 belongs to the main checkout; this worktree uses **5183** through `PLAYWRIGHT_PORT`, which both `playwright.config.ts` (`baseURL`) and the `dev:e2e` script (`--port ${PLAYWRIGHT_PORT:-5180} --strictPort`) read. Prefix every e2e command with `env PLAYWRIGHT_PORT=5183`. Never `--headed`, `--ui`, `--debug` or `PWDEBUG`. The config already sets local traces to `screenshots: false`; add no video. Never touch port 5173.
- The worktree has no `node_modules`; it gets its own `npm ci` in `frontend/` (Task 1). A symlinked `node_modules` breaks e2e.
- Edits inside `lilypond-data` are forbidden.
- Commit messages start with "Web: " and end with the trailer line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Stage files by explicit path, never `git add -A` or `.` (the scratch gate below must never be committed).
- Known failure on this laptop before this work: `src/hooks/useIncludeStamp.import.test.tsx`. Ignore that one in a full `npm test`.

## Review Focus

1. A letter in the rail with no row in the list (the rail's letters come from the whole catalog, `availableLetters`, while the list can be cut to Public domain): tapping it does nothing, no throw, no jump to the top. Pinned in Task 3 (`letterJumpIndex` returns -1, `letterJumpPlan` returns `none`).
2. Titles that start with an article, a parenthetical, a diacritic or a digit: the jump lands where the rail letter says ("The Sun Rises" under S, "Água" under A, "500 Miles High" under none). Pinned in Task 3.
3. A pane scrolled partway with the target row above its visible top: the target is the pane's `scrollTop` plus the row's offset, never negative. Pinned in Task 3 (the element branch has no caller until Phase 2, so the unit test is its only guard).
4. Drive not connected: no Upload a PDF button (today's rule, now carried by whether `onUploadPdf` is passed). Pinned in Task 2's render test.
5. Catalog unreachable with nothing cached on `/browse`: "Can't reach the server" with Try again, which retries. Pinned in Task 2's render test.

## Seen, not fixed (for Phase 2, which rewrites the jump for the pane)

- The jump finds the index in the undeduped `songs` but picks the n-th rendered row, and `SongList` renders `dedupeByTitle(songs)`. With a duplicate title above the target letter it lands one row late per duplicate. Phase 1 keeps this exactly (no visible change).
- `AlphabetSidebar` and its letter bubble are `fixed` to the viewport (`right-1 top-1/2`, `left-1/2 top-1/2`). In a pane they sit on the page, not the pane; Phase 2 must position them inside it.
- `SearchBar` autofocuses on non-touch devices (`autoFocus = true`). With two search boxes on one wide Home, Phase 2 must decide which one keeps it (likely: Home's box drives the filter and `CatalogSection` gains a prop to hide its own; not added now).

---

### Task 1: Setup and the baseline

No commit: nothing tracked changes. This task records what "unchanged" means before any code moves.

**Files:**
- Create (scratch, never committed): `/Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend/e2e/_tmp/catalog-section-pixels.spec.ts` (`frontend/e2e/_tmp/` is git-ignored, root `.gitignore:66`; ESLint ignores `e2e/**`)

- [ ] **Step 1: Install the worktree's own dependencies**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend ci`
Expected: ends with "added N packages"; `/Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend/node_modules` is a real directory, not a symlink.

- [ ] **Step 2: Check port 5183 is free**

Run: `lsof -nP -iTCP:5183 -sTCP:LISTEN`
Expected: no output. (The config reuses an existing server locally, so a stranger on 5183 would be tested instead of this checkout.)

- [ ] **Step 3: Write the scratch pixel gate**

The existing specs never click the A–Z rail and never compare pixels, so this gate is what proves "no visible change" at the spec's four widths. Write exactly:

```ts
import { test, expect, type Page } from '@playwright/test';

// Scratch gate for #1019 Phase 1. Never committed; deleted in Task 4.
const SONGS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].flatMap((letter, i) =>
  [1, 2, 3].map((n) => ({
    title: `${letter}xyz ${n}`,
    default_key: 'c',
    format: 'standard',
    available_params: [],
    available_options: { toggles: [], choices: {} },
    has_lyrics: false,
    composer: `Composer ${letter}`,
    public: i % 2 === 0,
  })),
);

async function open(page: Page) {
  // Seeds the in-memory Drive store so "Upload a PDF" shows (see drive-upload.spec.ts).
  await page.addInitScript(() => {
    localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
  });
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: SONGS, total: SONGS.length } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: SONGS, total: SONGS.length, limit: 50, offset: 0 } }),
  );
  await page.goto('/browse');
  await expect(page.getByRole('heading', { name: 'Axyz 1' })).toBeVisible();
}

for (const width of [390, 820, 1180, 1440]) {
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('the page', async ({ page }) => {
      await open(page);
      await expect(page).toHaveScreenshot(`browse-${width}.png`, { fullPage: true });
    });

    test('a typed query', async ({ page }) => {
      await open(page);
      await page.getByPlaceholder('Search songs...').fill('Mxyz');
      await expect(page.getByRole('heading', { name: 'Axyz 1' })).toBeHidden();
      await expect(page).toHaveScreenshot(`typed-${width}.png`, { fullPage: true });
    });

    test('the M jump', async ({ page }) => {
      await open(page);
      await page.getByRole('button', { name: 'M', exact: true }).click();
      await expect
        .poll(async () => {
          const before = await page.evaluate(() => window.scrollY);
          await page.waitForTimeout(200);
          const after = await page.evaluate(() => window.scrollY);
          return before === after ? after : -1;
        })
        .toBeGreaterThan(0);
      const y = await page.evaluate(() => Math.round(window.scrollY));
      expect(String(y)).toMatchSnapshot(`jump-${width}.txt`);
    });
  });
}
```

- [ ] **Step 4: Record the baseline images and jump positions on the unchanged code**

Run: `env PLAYWRIGHT_PORT=5183 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend run test:e2e -- e2e/_tmp/catalog-section-pixels.spec.ts --update-snapshots`
Expected: 12 passed; `frontend/e2e/_tmp/catalog-section-pixels.spec.ts-snapshots/` holds 8 PNGs and 4 `.txt` files. Then run the same command without `--update-snapshots`: 12 passed (the gate is stable before anything changes; if a shot flakes, find why before going on).

- [ ] **Step 5: Record which Browse specs pass before the change**

These are the 36 specs that visit `/browse` (`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p1 grep -l /browse -- frontend/e2e`).

Run: `env PLAYWRIGHT_PORT=5183 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend run test:e2e -- e2e/add-to-setlist-tap-open.spec.ts e2e/barstock-paged-metronome.spec.ts e2e/barstock-paged-setlist-note.spec.ts e2e/barstock-paged-sheet-geometry.spec.ts e2e/barstock-paged-viewer.spec.ts e2e/barstock-phone-pages.spec.ts e2e/barstock-print.spec.ts e2e/barstock-raster.spec.ts e2e/barstock-slug-keep.spec.ts e2e/browse-search-return.spec.ts e2e/chart-open-key-capsule.spec.ts e2e/chart-options-focus.spec.ts e2e/chart-options-inflight-close.spec.ts e2e/chart-options-key-row.spec.ts e2e/chart-options-selection.spec.ts e2e/device-library.spec.ts e2e/device-render-notice.spec.ts e2e/direct-song-url.spec.ts e2e/drive-reconnect.spec.ts e2e/drive-upload.spec.ts e2e/home-launcher.spec.ts e2e/join-link-landing.spec.ts e2e/landscape-split-view.spec.ts e2e/metronome-autostart-countin.spec.ts e2e/note-panel-mobile.spec.ts e2e/pdf-error-state.spec.ts e2e/pdf-print.spec.ts e2e/piano-key-grid-phone-layout.spec.ts e2e/placement-octave.spec.ts e2e/readability-sweep.spec.ts e2e/smoke.spec.ts e2e/studio-ground.spec.ts e2e/tricky-titles.spec.ts e2e/viewer-overlay-layering.spec.ts e2e/viewer-toolbar-tap-to-hide.spec.ts e2e/viewer-toolbar-widths.spec.ts`
Expected: all pass. Write down any that fail or skip here, with the test name: those are the baseline, and Task 4 compares against this list, not against "all green".

---

### Task 2: `CatalogSection` takes the `/browse` JSX

**Files:**
- Create: `frontend/src/components/CatalogSection.tsx`
- Create: `frontend/src/components/CatalogSection.test.tsx`
- Modify: `frontend/src/App.tsx` (imports at lines 8-14, 50, 63; the `useSongBrowser` destructure at 422-438; `songListRef` and `handleLetterSelect` at 671-687; the route at 1411-1514)
- Modify: `frontend/src/hooks/useSongBrowser.ts:46-50`

**Interfaces:**
- Produces (Task 3 and Phases 2 to 4 rely on these names):

```ts
export interface CatalogSectionProps {
  /** `useSongBrowser().allSongs`: filtered and sorted, before same-title rows collapse. */
  songs: SongSummary[];
  searchQuery: string;
  onSearchChange: (query: string) => void;
  /** Return in the search box (App's `handleEnterPress`, #404). */
  onEnterPress: () => void;
  publicDomainAvailable: boolean;
  publicDomainOnly: boolean;
  onPublicDomainOnlyChange: (only: boolean) => void;
  sortMode: BrowseSortMode;
  onSortModeChange: (mode: BrowseSortMode) => void;
  /** `browseCatalogState(...)` from `hooks/catalogStatusLogic`. */
  catalogState: BrowseCatalogState;
  onRetryCatalog: () => void;
  catalogRetrying: boolean;
  /** For the A–Z rail; from `useCatalog`. */
  availableLetters: string[];
  instrument: Instrument;
  /** `useSongViewer().openBrowseSong`. */
  onOpenSong: (song: SongSummary, explicitKey?: string) => Promise<void>;
  onSpin: () => void;
  /** Absent hides "Upload a PDF". Today App passes it only with Drive connected; Phase 4 always passes it. */
  onUploadPdf?: () => void;
}
export function CatalogSection(props: CatalogSectionProps); // returns the moved fragment
```

Task 3 adds `scrollRoot?: HTMLElement | null`.

- [ ] **Step 1: Write the failing render test** (`frontend/src/components/CatalogSection.test.tsx`)

First line `// @vitest-environment happy-dom` (as `BrowseSortControl.test.tsx`), `afterEach(cleanup)` from `@testing-library/react`. A `props(overrides: Partial<CatalogSectionProps>)` helper with `catalogState: 'loading'`, `songs: []`, `availableLetters: []`, `sortMode: 'title'`, `publicDomainAvailable: false`, `instrument: INSTRUMENTS[0]` (from `@/types/catalog`) and `vi.fn()` callbacks (`'loading'` keeps `SongList` and `BrowseNewSetlist`, which need router and setlist contexts, out of the render). Tests:
- `it('shows Upload a PDF only when onUploadPdf is wired, and calls it')`: with no `onUploadPdf`, `screen.queryByRole('button', { name: /Upload a PDF/ })` is `null`; with `onUploadPdf: fn`, clicking that button calls `fn` once.
- `it("shows Can't reach the server with Try again when the catalog is unavailable")`: `catalogState: 'unavailable'`; `screen.getByText("Can't reach the server")` exists; clicking `screen.getByRole('button', { name: 'Try again' })` calls `onRetryCatalog` once.
- `it('Spin calls onSpin')`: clicking `screen.getByTitle('Spin — pick a random song (s)')` calls `onSpin` once.

- [ ] **Step 2: Run it to see it fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend test -- src/components/CatalogSection.test.tsx`
Expected: FAIL, cannot resolve `./CatalogSection`.

- [ ] **Step 3: Create `CatalogSection.tsx` by moving the JSX**

Cut `App.tsx:1413-1513` (the fragment inside `element={...}`) into the component's return, unchanged except these renames, so the DOM, classes, titles and strings stay identical:
- `setSearchQuery` → `onSearchChange`; `handleEnterPress` → `onEnterPress`; `handleSpin` → `onSpin`
- `{storage.status === 'connected' && (` → `{onUploadPdf && (`; `onClick={() => setShowAddChart(true)}` → `onClick={onUploadPdf}`
- `setPublicDomainOnly(only)` → `onPublicDomainOnlyChange(only)`; `setSortMode` → `onSortModeChange`
- `allSongs` → `songs`; `browseState` → `catalogState`; `retryCatalog` → `onRetryCatalog`; `songViewer.openBrowseSong` → `onOpenSong`
- The dead branches go: the `isError ? (…"Error loading songs"…) :` arm (the chain now starts at `catalogState === 'unavailable'`), `!isError && ` in front of the `BrowseNewSetlist` condition, the whole `{hasMore && (…observerTarget…)}` block, and `!hasMore && ` in front of the "End of list" condition.

Move `songListRef` (`useRef<HTMLDivElement>(null)`) and `handleLetterSelect` (`App.tsx:671-687`) into the component as they are, reading `songs` for `allSongs`. Its imports move with it: `SearchBar`, `choiceClasses`, `BrowseSortControl`, `BrowseNewSetlist`, `AlphabetSidebar`, `sortLetter`, `SongList`, `CatalogUnavailable`, `DiceIcon`, `PiUploadSimpleFill` from `react-icons/pi`; types `SongSummary`, `Instrument` from `@/types/catalog`, `BrowseSortMode` from `./browseSortLogic`, `BrowseCatalogState` from `@/hooks/catalogStatusLogic`. A short doc comment above the component: Browse's catalog list, lifted out of `App` for #1019 so Home can host it.

- [ ] **Step 4: Render it from `/browse` and trim `App`**

`App.tsx` route becomes `<Route path="/browse" element={<CatalogSection … />} />` with: `songs={allSongs} searchQuery={searchQuery} onSearchChange={setSearchQuery} onEnterPress={handleEnterPress} publicDomainAvailable={publicDomainAvailable} publicDomainOnly={publicDomainOnly} onPublicDomainOnlyChange={setPublicDomainOnly} sortMode={sortMode} onSortModeChange={setSortMode} catalogState={browseState} onRetryCatalog={retryCatalog} catalogRetrying={catalogRetrying} availableLetters={availableLetters} instrument={instrument} onOpenSong={songViewer.openBrowseSong} onSpin={handleSpin} onUploadPdf={storage.status === 'connected' ? () => setShowAddChart(true) : undefined}`. Keep the `{/* Browse */}` comment.

In `App.tsx` delete: the imports of `SearchBar`, `choiceClasses`, `BrowseSortControl`, `BrowseNewSetlist`, `AlphabetSidebar`, `sortLetter`, `SongList`, `PiUploadSimpleFill`, `DiceIcon` (each is used only by the moved code; `CatalogUnavailable` stays, line 1326 uses it); `hasMore`, `isError`, `isFetching`, `observerTarget` from the `useSongBrowser` destructure; the `// Refs` comment, `songListRef` and `handleLetterSelect`. Add `import { CatalogSection } from './components/CatalogSection';`.

In `useSongBrowser.ts` delete the return fields `hasMore`, `isError`, `isFetching`, `observerTarget` (no reader left). Leave `isLoading` and `page`, and leave the four `App.*.test.tsx` mocks alone (an extra key in a `vi.mock` factory is harmless).

- [ ] **Step 5: Run the render test, the suite, lint and types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend test -- src/components/CatalogSection.test.tsx`
Expected: 3 passed.
Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend test`
Expected: all pass but the known `useIncludeStamp.import.test.tsx`.
Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend run lint`
Expected: no errors (an unused import left in `App.tsx` fails here).
Run: `/Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend/node_modules/.bin/tsc -b /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend`
Expected: no output, exit 0.

- [ ] **Step 6: The pixel gate**

Run: `env PLAYWRIGHT_PORT=5183 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend run test:e2e -- e2e/_tmp/catalog-section-pixels.spec.ts`
Expected: 12 passed, no diff images. A diff means the move changed something: fix the component, never update the snapshots.

- [ ] **Step 7: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p1 add frontend/src/components/CatalogSection.tsx frontend/src/components/CatalogSection.test.tsx frontend/src/App.tsx frontend/src/hooks/useSongBrowser.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p1 commit -m "Web: Browse's list becomes CatalogSection, rendered unchanged at /browse, and the infinite-scroll leftovers that never ran go (#1019)" -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`

---

### Task 3: The A–Z jump takes a scroll root

**Files:**
- Create: `frontend/src/components/catalogScrollLogic.ts`
- Create: `frontend/src/components/catalogScrollLogic.test.ts`
- Modify: `frontend/src/components/CatalogSection.tsx` (props; `handleLetterSelect`)

**Interfaces:**
- Consumes: `CatalogSectionProps` from Task 2; `sortLetter` from `@/utils/textNormalize`.
- Produces:

```ts
/** Where the catalog list scrolls: the page (`/browse` today) or an element (the Phase 2 pane). */
export type CatalogScrollRoot = 'window' | 'element';
export function catalogScrollRootKind(root: HTMLElement | null | undefined): CatalogScrollRoot;
/** Index of the first song whose sortLetter(title) is `letter`; -1 if none. */
export function letterJumpIndex(songs: readonly Pick<SongSummary, 'title'>[], letter: string): number;
export type LetterJump =
  | { kind: 'none' }
  | { kind: 'intoView' }              // row.scrollIntoView({ behavior: 'smooth', block: 'start' }), today's call
  | { kind: 'scrollRoot'; top: number }; // root.scrollTo({ top, behavior: 'smooth' })
export function letterJumpPlan(input: {
  root: CatalogScrollRoot;
  /** The row's getBoundingClientRect().top, or null when there is no row. */
  rowTop: number | null;
  /** The root's getBoundingClientRect().top and scrollTop; 0 and 0 for the window. */
  rootTop: number;
  rootScrollTop: number;
}): LetterJump;
```
- `CatalogSectionProps` gains: `/** Where the list scrolls. Absent or null: the window. Phase 2 passes the right pane. */ scrollRoot?: HTMLElement | null;`

- [ ] **Step 1: Write the failing tests** (`frontend/src/components/catalogScrollLogic.test.ts`, node environment)

```ts
describe('catalogScrollRootKind', () => {
  it('is the window with no element', () => {
    expect(catalogScrollRootKind(null)).toBe('window');
    expect(catalogScrollRootKind(undefined)).toBe('window');
  });
  it('is the element when one is given', () => {
    expect(catalogScrollRootKind({} as HTMLElement)).toBe('element');
  });
});

describe('letterJumpIndex', () => {
  const songs = [{ title: '500 Miles High' }, { title: 'The Sun Rises' }, { title: 'Água' }, { title: 'Autumn Leaves' }, { title: '(Je Suis) Seul ce Soir' }];
  it('finds the first row under the letter, by the rail’s rules', () => {
    expect(letterJumpIndex(songs, 'S')).toBe(1);
    expect(letterJumpIndex(songs, 'A')).toBe(2);
  });
  it('is -1 for a letter with no row (the rail is the whole catalog; the list may be Public domain only)', () => {
    expect(letterJumpIndex(songs, 'Z')).toBe(-1);
    expect(letterJumpIndex([], 'A')).toBe(-1);
  });
});

describe('letterJumpPlan', () => {
  it('does nothing without a row, on either root', () => {
    expect(letterJumpPlan({ root: 'window', rowTop: null, rootTop: 0, rootScrollTop: 0 })).toEqual({ kind: 'none' });
    expect(letterJumpPlan({ root: 'element', rowTop: null, rootTop: 120, rootScrollTop: 300 })).toEqual({ kind: 'none' });
  });
  it('keeps today’s scrollIntoView on the window', () => {
    expect(letterJumpPlan({ root: 'window', rowTop: 640, rootTop: 0, rootScrollTop: 0 })).toEqual({ kind: 'intoView' });
  });
  it('scrolls an element root to the row, from its own scroll position', () => {
    expect(letterJumpPlan({ root: 'element', rowTop: 640, rootTop: 120, rootScrollTop: 300 })).toEqual({ kind: 'scrollRoot', top: 820 });
  });
  it('scrolls an element root back up to a row above its visible top', () => {
    expect(letterJumpPlan({ root: 'element', rowTop: 50, rootTop: 120, rootScrollTop: 300 })).toEqual({ kind: 'scrollRoot', top: 230 });
  });
  it('never asks for a negative top', () => {
    expect(letterJumpPlan({ root: 'element', rowTop: 0, rootTop: 120, rootScrollTop: 50 })).toEqual({ kind: 'scrollRoot', top: 0 });
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend test -- src/components/catalogScrollLogic.test.ts`
Expected: FAIL, cannot resolve `./catalogScrollLogic`.

- [ ] **Step 3: Implement `catalogScrollLogic.ts`**

`letterJumpIndex` is the `findIndex` that `handleLetterSelect` does today (`sortLetter(song.title) === letter`). `letterJumpPlan`'s element top is `Math.max(0, rootScrollTop + rowTop - rootTop)`. A header comment: #1019, the root is the window on `/browse` and the right pane on wide Home (Phase 2).

- [ ] **Step 4: Run them to see them pass**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend test -- src/components/catalogScrollLogic.test.ts`
Expected: 9 passed.

- [ ] **Step 5: `CatalogSection` jumps through the logic**

Add `scrollRoot` to the props (App passes nothing). Replace the moved `handleLetterSelect` body with:

```ts
const handleLetterSelect = useCallback((letter: string) => {
  const index = letterJumpIndex(songs, letter);
  const rows = songListRef.current?.querySelectorAll<HTMLElement>('[data-song-index]');
  const row = index >= 0 ? rows?.[index] : undefined;
  const root = catalogScrollRootKind(scrollRoot);
  const rootBox = root === 'element' && scrollRoot ? scrollRoot.getBoundingClientRect() : null;
  const plan = letterJumpPlan({
    root,
    rowTop: row ? row.getBoundingClientRect().top : null,
    rootTop: rootBox?.top ?? 0,
    rootScrollTop: root === 'element' && scrollRoot ? scrollRoot.scrollTop : 0,
  });
  if (plan.kind === 'intoView') row?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  else if (plan.kind === 'scrollRoot') scrollRoot?.scrollTo({ top: plan.top, behavior: 'smooth' });
}, [songs, scrollRoot]);
```

The `sortLetter` import leaves `CatalogSection.tsx` (the logic file owns it). The row lookup keeps today's n-th `[data-song-index]` rule (see "Seen, not fixed").

- [ ] **Step 6: Suite, lint, types, the pixel gate**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend test`
Expected: all pass but the known `useIncludeStamp.import.test.tsx`.
Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend run lint`
Expected: no errors.
Run: `/Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend/node_modules/.bin/tsc -b /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend`
Expected: exit 0.
Run: `env PLAYWRIGHT_PORT=5183 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend run test:e2e -- e2e/_tmp/catalog-section-pixels.spec.ts`
Expected: 12 passed; the four `jump-*.txt` positions match the baseline.

- [ ] **Step 7: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p1 add frontend/src/components/catalogScrollLogic.ts frontend/src/components/catalogScrollLogic.test.ts frontend/src/components/CatalogSection.tsx`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p1 commit -m "Web: the catalog's A–Z jump takes a scroll root, the window on /browse today and a pane once Home hosts the catalog (#1019)" -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`

---

### Task 4: Verification

No code changes. A failure here goes back to the task that owns the code.

- [ ] **Step 1: The Browse e2e in Edge**

Run the Task 1, Step 5 command again, unchanged.
Expected: the same result as the baseline written down there; no new failure. `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p1 status --short frontend/e2e` prints nothing (no spec edited; `_tmp/` is ignored).

- [ ] **Step 2: WebKit for the specs the config runs there**

The config's `webkit` project exists only with `PW_WEBKIT=1` and matches only `barstock-(raster|print|slug-keep)`, all three of which visit `/browse`. It already records no trace screenshots locally and no video.

Run: `env PW_WEBKIT=1 PLAYWRIGHT_PORT=5183 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend run test:e2e -- --project=webkit --workers=2 e2e/barstock-raster.spec.ts e2e/barstock-print.spec.ts e2e/barstock-slug-keep.spec.ts`
Expected: all pass. If Playwright says the WebKit executable is missing, run `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend exec -- playwright install webkit` once and retry.

- [ ] **Step 3: The pixel gate, last time, then remove it**

Run: `env PLAYWRIGHT_PORT=5183 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend run test:e2e -- e2e/_tmp/catalog-section-pixels.spec.ts`
Expected: 12 passed.
Then delete `/Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend/e2e/_tmp/catalog-section-pixels.spec.ts` and its `catalog-section-pixels.spec.ts-snapshots/` directory, and remove `_tmp/` if it is then empty. `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p1 status --short` shows a clean tree.

- [ ] **Step 4: The gates once more on the clean tree**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend test`, then `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend run lint`, then `/Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend/node_modules/.bin/tsc -b /Users/nico/src/musicforge/.claude/worktrees/1019-p1/frontend`.
Expected: as in Task 3, Step 6.

- [ ] **Step 5: The PR body's facts**

For the PR (opened by the controller, not merged by the builder), record: the 36 specs' result against the baseline; the WebKit three; the pixel gate at 390, 820, 1180 and 1440 (12 checks, no diff); that the infinite scroll never existed and its leftovers went; the three "Seen, not fixed" items for Phase 2. By eye on the preview host (Nico): `/browse` on a phone and on the iPad looks as it did, and an A–Z tap jumps as it did.
