# Home and Browse merge, Phase 4: the Browse tab goes, `/browse` becomes an address (#1019) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The nav has five tabs; `/browse` stops being a page and lands on Home with the catalog in view; a chart opened from Home's catalog list closes back to it; Upload a PDF always shows and connects Google Drive first when it has to; the Browse page's own layout, search box, Enter rule and photo are deleted.

**Architecture:** `/browse` is a redirect (`replace`) to `/` that carries `{ catalogInView: true }` in router state. `HomeRoute` (moved to its own file) reads that state, passes `openCatalogForVisit` (Phase 3's seam) and keys `HomePage` per arrival, so each arrival mounts a fresh Home. Narrow Home, mounted that way, scrolls `#root` so the Browse section sits under the nav and keeps it there while the launcher above finishes loading. The viewer's catalog-origin close keeps returning `/browse`, now meaning "Home with the catalog in view". Upload a PDF goes through a small intent machine (`uploadAfterConnectLogic.ts`, `useUploadPdf`): an intent rides the OAuth return URL (`?afterConnect=upload-pdf`), `useDriveOAuthResult` consumes it, and the dialog opens once Drive reads as connected.

**Tech Stack:** React 19, React Router 7.11 (`Navigate`, router state), TypeScript 5.9, Tailwind 3 (`lg` = 1024 px), Vitest 4 (happy-dom, jsdom for router hook tests), Playwright 1.65 (Edge locally, WebKit on demand).

**Spec:** `docs/superpowers/specs/2026-11-27-home-browse-merge-design.md` (Phase 4 only; "What was ruled" 1, 5 and 6 bind). Phase 3's plan: `docs/superpowers/plans/2026-11-27-home-browse-merge-phase-3.md`.

**Web.** Branch `web/1019-phase-4-browse-address` in the worktree `/Users/nico/src/musicforge/.claude/worktrees/1019-p4`. One PR, not merged by the builder.

**Starts from Phase 3 in full.** This plan was written on Phase 3's Task 6 commit (`309bc93b`) while Phase 3's last batch was still landing in `web/1019-phase-3-narrow-fold`. It assumes that batch has landed and this branch sits on it: Step 0 (`2a678131`: the letter bubble portals to `<body>` on narrow Home, a component test pins the A–Z offset, rows get a `scroll-margin-top` under the pinned controls, the rail gutter drops while typing), Task 7 (`searchLauncher`, `getLauncherKeyAction`, `LAUNCHER_RESULT_LIMIT` and `markMatch` deleted; `getWideSearchKeyAction` renamed `getHomeSearchKeyAction`), Task 8 (`frontend/e2e/home-narrow.spec.ts` at 390 and 820, the rotation test in `home-wide.spec.ts`, `nav-focus-ring.spec.ts` starting at the logo, WebKit's `testMatch` with `home-(launcher|wide|narrow)`) and Task 9. Task 1 checks. Where this plan quotes Phase 3 code, the landed version wins on anything that batch changed.

## Decisions taken here (the controller will not be asked)

1. **`/browse` redirects to `/`, replacing itself, with `{ ...previousState, catalogInView: true }` in router state; search and hash ride along.** Reason: one address for Home in the bar; the viewer's close keeps a plain path (`closeDestinationFor` returns a string, no state plumbing through the reducer's effects); bookmarks and links land. **Back** from Home reached that way goes to the page before `/browse` (its entry was replaced). **Reload** keeps the catalog in view: the history entry still carries the state.
2. **Each arrival by the address mounts a fresh `HomePage`:** `HomeRoute` keys it `catalog:<location.key>` when the state says catalog in view, `home` otherwise. Reason: `openCatalogForVisit` only seeds `useState`; a key re-reads it on every arrival (already on Home, a link to `/browse`, the viewer closing) and the Home tab, a plain `/`, mounts a plain Home. A prop sync would have to tell "a new arrival" from "a re-render".
3. **`HomeRoute` and `CatalogAddressRedirect` move to `frontend/src/routes/HomeRoute.tsx`.** Reason: the keying and the redirect are tested at the parent (`HomeRoute.test.tsx`, a `MemoryRouter`); in `App.tsx` they cannot be rendered alone.
4. **"In view" on narrow Home:** after mount, `#root` scrolls so the section's top (`#home-catalog-pane`, the bar) sits at the nav's bottom edge, instantly. It places again whenever the launcher pane or the section changes size (recents, setlists and bands arrive after mount; the list mounts when the catalog loads) until the person's first `wheel`, `touchstart`, `pointerdown` or `keydown`, or `CATALOG_REVEAL_SETTLE_MS` (3000 ms). Reason: one scroll at mount lands short or long while the content above is still arriving; stopping at the first input means the page never moves under a person. **Catalog still loading:** the section is unfolded (controls and spinner) and the reveal targets the section, not a row, so it lands the same way.
5. **No reveal with something typed** (the filtered list is already under the box) **and none on wide** (the pane is always in view). Narrow, while revealing, the box does **not** take the caret on mount: it is scrolled off screen, and a focused box off screen takes the keys. **Wide `/browse`:** Home as usual; the mount focus already puts the caret in the box.
6. **The nav's Home tab is current on `/` and on `/browse`** (`isNavTabActive`). The Browse case goes.
7. **Where closing a chart lands:**
   - The catalog origin (`{ from: 'catalog' }`: the `f` palette's Open, the viewer's previous/next song) closes to `CATALOG_ADDRESS` (`'/browse'`), so Home with the catalog in view. Unchanged in code, new in meaning.
   - A tap on a row of Home's catalog list (pane or section) closes to the address when nothing is typed, and to `/` when something is (`catalogListReturn(query)`), so a person who tapped a row in the unfolded section gets the section back, and a person who typed gets, wide, the box with its text and list, and under 1024 px a clean launcher (the query clears when the chart opens, Phase 3).
   - Enter in Home's box closes to `/` (`HOME_RETURN`, unchanged: Enter always has text typed).
   - Spin closes to where it was spun (`location.pathname`, unchanged).
   - The three `navigate('/browse')` in `useSongViewer` are the failure fallbacks of `openFromRoute` (a `/song/:slug` link that could not open); they go to the address too.
   Reason: "returns to where the person was: `/` with the catalog in view" means the catalog list for the list's own opens, and the box for the box's.
8. **The row-tap handler reads the query through a ref** (`useLayoutEffect` writes it), so `handleHomePaneOpenSong` keeps one identity. Reason: `SongList` is `memo`; a handler that changed per keystroke would redraw the whole list per keystroke, which Phase 3's deferred query exists to avoid.
9. **The `f` palette:** `getSearchContext` reads `/` and the address as the `'browse'` context (Open only, as `'other'`); its Open still uses `openFromCatalog`, so closing lands on Home with the catalog in view, not on the page where `f` was pressed (today it landed on the `/browse` page). Reason: changing the palette's return is outside the merge.
10. **"Search the whole catalog" from a setlist does not touch `/browse`:** it opens the palette (`onOpenCatalogSearch={search.openSearch}`) in the `'setlist'` context, whose Add comes from App's `searchContext` and `currentSetlistSearchAccess`, read from the setlist route. Nothing to change; the existing `SearchOverlay.setlistFallthrough` tests stay green.
11. **The Drive reconnect stripe moves with the catalog to Home** (`showReconnectStripe('/')` is true and the address is false, since no frame of `/browse` is ever drawn; SongForge stays), and the setlist's "Reconnect Google Drive to export" goes to `/`, not `/browse`. Reason: the spec's "new home of each"; the stripe says the catalog's Drive charts are hidden, and the catalog lives on Home now; narrow `/browse` would scroll past a stripe at the top of `<main>`.
12. **Upload a PDF without Drive:**
    - **Shown** in every state but `'unconfigured'` (a build with no OAuth client cannot connect; a dead button is worse than none). Folded, unfolded and in the pane, as today.
    - **Name:** "Upload a PDF" in every state (its visible text). Its `title` (the description) is "Upload a PDF from this device to your own charts" when connected, "Connect Google Drive, then upload a PDF from this device to your own charts" otherwise.
    - **Tap:** connected opens the dialog. Disconnected or `'error'` calls `storage.connect(uploadReturnPath(window.location))`, whose return path carries `afterConnect=upload-pdf`. Tapped while Drive's probe is running (`'connecting'`), it waits for the probe and then does one of the two.
    - **Safari's back-forward cache:** `StorageProvider`'s `pageshow` re-probes Drive and `useUploadPdf`'s `pageshow` drops a pending intent, so a Back from Google's page leaves neither a stuck `'connecting'` nor a flag.
    - **A chart on its way is a chart:** the intent acts only while `uploadIntentLive` (on `/`, no viewer open, none loading, no Spin overlay), the same rule as the device-render notice.
    - **The round trip:** the backend's `_return_path` (`drive_oauth.py:171`) accepts any same-origin path with a query and `_frontend_redirect` appends `drive=connected` or `drive=error`, so no backend change. `useDriveOAuthResult` strips `afterConnect` with `drive` and reports `pendingUploadAfterConnect` only for `drive=connected`; `useUploadPdf` then waits for the page's own Drive probe and opens the dialog once the status reads `'connected'`.
    - **Cancelled at Google** (`drive=error`): no dialog; the existing banner says "Google Drive connection was cancelled or could not be completed. Try connecting again." **Back from Google's page:** the old page, no intent. **The start call fails** (offline): no redirect, no dialog, and a line under the button: "Couldn't reach Google Drive to connect it, so the upload didn't start. Try again." **Never a second trip to Google** from one tap: after a return, any status but `'connected'` drops the intent.
    - Why the URL and not `sessionStorage`: the intent then exists only on the page Google returns to; a flag in `sessionStorage` would survive a Back from Google's page and fire on some later connect.
13. **How the two Drive rulings read together.** #1049 ("Drive connect stays in the Storage block") is about offers: nothing offers to connect Drive on load, outside Settings. Upload a PDF (ruled 11-27) offers an upload; it connects Drive only when tapped, as part of the upload the person asked for. Nothing new appears on load: the button reads "Upload a PDF" whether Drive is connected or not.
14. **Enter's sole-match rule (#404) retires** with the page: `handleBrowseEnter`, `songToOpenOnSearchSubmit`, their tests and `browse-search-return.spec.ts` (its "many is a no-op" test) go; the spec's rule 4 wins. Its zero-match and Escape checks move to the new `home-browse-address.spec.ts`.
15. **Deleted as dead once `/browse` renders Home:** `CatalogSection`'s `'page'` layout, `showSearch`, `onEnterPress` prop and `SearchBar` (and `SearchBar.tsx`, its test and its allowlist line); `AlphabetSidebar`'s `'viewport'` placement; `SongList`'s `columns` prop and its `'viewport'` classes; the route photo (`App.tsx:1275-1280`) and `frontend/public/images/browse-bg.jpg` (nothing else names it). `catalogScrollLogic`'s `'window'` kind stays: it is the null-root fallback.
16. **Phase 3's "Seen, not fixed", settled:** `/browse` as its own page, its `'page'` layout and `'viewport'` columns, its sole-match Enter, the Browse tab in `nav-focus-ring` and Upload needing Drive are this plan's tasks; the one query shared by `/browse` and Home ends because they are one page. Kept: `HomePage`'s prop stays `catalogPane` (a rename churns every Home test for no behaviour); ArrowDown in Home's box still does not move into the list (a keyboard reaches it by Tab, as since Phase 2); the keyboard highlight under the pinned controls was settled by Phase 3's Step 0 (`scroll-margin-top`).
17. **The song-not-found link** (`RouteHandlers.tsx`) points at `CATALOG_ADDRESS`. Reworded to "Go to the catalog" in `home.json` (`catalog.notFoundLink`) in Task 8, from review; the four places that pinned "Go to Browse" follow it.
18. **e2e:** a new `frontend/e2e/home-browse-address.spec.ts` (390, 820, 1180, 1440); `browse-search-return.spec.ts` is deleted; specs that used the Browse tab as a "the app's TopNav is here" probe use `Forge Songs` (a label no other surface has); `nav-focus-ring` Tabs to Setlists. Of the 34 specs that `goto('/browse')`, 26 keep that visit with no edit (they click a row heading; at the default 1280 x 720 they land on wide Home's pane, at a phone width on the unfolded section); the other 8 are edited below or deleted.
19. **WebKit:** its `testMatch` grows `home-browse-address` and `drive-upload` (the Upload flow is the iPad's); the three BarStock specs WebKit runs now land on Home through the address, so they get the `https://e2e.local/**` abort route with its comment.

## What the code says that the spec does not

- **"Search the whole catalog" never visited `/browse`** (decision 10). The add-to-setlist context is the palette's, read from the setlist route.
- **The three `navigate('/browse')` in `useSongViewer`** (lines 1000, 1017, 1061) are failure fallbacks of `openFromRoute`, not closes. Closes go through `closeDestinationFor` (`songViewerReducer.ts:318-329`) and the `NAVIGATE_TO_PATH` effect (`useSongViewer.ts:593-595`, always `replace`).
- **The catalog origin has more callers than Browse cards:** the palette's Open (`App.tsx:1004-1006`, `openFromCatalog`) and the viewer's previous/next (`songViewerReducer.ts:884`, `:927` rewrite the source to `{ from: 'catalog' }`), so a chart opened from Home and stepped to the next song closed to the `/browse` page before this phase.
- **The spec says the viewer returns to "`/` with the catalog in view";** the code reaches that through the address (`/browse` → `/` with state), so the bar reads `/`.
- **The reconnect stripe's ruling** ("Browse and SongForge only", #481) has an e2e that pins "Home does not show the stripe" (`drive-reconnect.spec.ts:38-41`). Decision 11 reverses that test, following the spec's "new home of each".
- **Drive's status starts `'disconnected'`** (`driveConnectionLogic.ts:10`) and `StorageProvider` resets to it before every probe, so after an OAuth return "disconnected" means "not probed yet"; the intent machine waits through it (decision 12).
- **WebKit runs only the specs its `testMatch` names**, so "WebKit for the touched specs" is read as the Home specs, the new address spec, `drive-upload` and the three BarStock specs; the label-probe swaps in `consent-gate`, `public-pages` and `readability-sweep` are not iPad behaviour and stay Edge-only.
- **The Phase 1 plan counted 36 specs naming `/browse`;** 37 files do now (`home-wide.spec.ts` joined).
- **The preview host cannot smoke the OAuth round trip:** staging's backend is stale and Drive connect answers 401 there (CLAUDE.md, Deployment). The e2e seam's `connect()` flips to connected without a redirect; the real round trip is checked on prod after merge (Task 9).

## Global Constraints

- Web only. Visible change: no Browse tab at any width; `/browse` lands on Home (narrow: the Browse section unfolded and scrolled to; wide: as usual, the box focused); a chart opened from Home's list closes with the catalog in view; Upload a PDF shows without Drive and connects it first; the reconnect stripe shows on Home; the `/browse` photo is gone.
- Pure logic in `*Logic.ts` with Vitest tests; components are thin shells.
- Reader-facing strings are not added inline. New strings (and the Upload button's label and title, which move with them) go in `frontend/src/content/home.json` under `catalog`.
- The translucent-chrome rule does not apply (nothing here floats over a chart). No raw palette colours (`src/styles/rawColorGuard.test.ts`: no file may exceed its allowance in `rawColorAllowlist.json`, and the list only shrinks: deleting `SearchBar.tsx` deletes its line).
- A UI change names its mount site: every new prop or callback below says what the parent passes and does, and its test is at the parent.
- File tools for files, absolute paths always, never `cd` in Bash. This worktree's Bash guard refuses shell variables and loops: one literal command per call, exactly as written below.
- Commands run from the frontend dir without `cd`:
  - unit: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test -- <args>`
  - lint: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend run lint`
  - types: `/Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend/node_modules/.bin/tsc -b /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend` (the `build` script runs `tsc -b` in `frontend/`; `npm --prefix … exec -- tsc -b` would build the shell's cwd instead, so name the project path).
  - `npm --prefix … test` and `run …` run in `frontend/` (npm sets the script's cwd to the package); only `exec` keeps the shell's cwd.
- e2e: Playwright headless only, Edge (the `chromium` project uses `channel: 'msedge'` locally). Port 5180 belongs to the main checkout; this worktree uses **5186** through `PLAYWRIGHT_PORT`, which both `playwright.config.ts` (`baseURL`) and the `dev:e2e` script (`--port ${PLAYWRIGHT_PORT:-5180} --strictPort`) read. Prefix every e2e command with `env PLAYWRIGHT_PORT=5186`. Never `--headed`, `--ui`, `--debug` or `PWDEBUG`. The config already sets local traces to `screenshots: false`; add no video. Never touch port 5173.
- e2e conventions (Phase 2's): widths are pinned per describe (`test.use({ viewport: { width, height: 900 } })` in a `for` over the widths); "the page scrolled" or "did not scroll" is `document.getElementById('root')!.scrollTop`, never `window.scrollY` (`#root` is the page scroller); every spec WebKit runs aborts `https://e2e.local/**` in its mocks, with the reason in a comment (on Safari `@firebase/auth` inserts a hidden iframe at `https://<authDomain>/__/auth/iframe`; in e2e the authDomain is `e2e.local`, which never resolves, and an iframe inserted before `load` holds `load` for 30 s); A–Z and position checks are tight (within 2 px or one row, never "somewhere on screen"); no fixed sleep stands in for an assertion (a `waitForTimeout` only inside a `poll` that compares two readings).
- The worktree has no `node_modules`; it gets its own `npm ci` in `frontend/` (Task 1). A symlinked `node_modules` breaks e2e.
- Edits inside `lilypond-data` are forbidden.
- Commit messages start with "Web: " and end with the `Co-Authored-By:` trailer line the implementing session's attribution names (this plan was committed with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`). In the commit commands below, `<the session's trailer>` stands for that whole line: put the line itself there, not the placeholder. Stage files by explicit path, never `git add -A` or `.`.
- Known failure on this laptop before this work: `src/hooks/useIncludeStamp.import.test.tsx`. Ignore that one in a full `npm test`.
- A test file that renders anything importing `SongList` or `BrowseNewSetlist` needs `vi.mock('@/firebase', () => ({ db: {}, auth: {} }));` (CI has no `VITE_FIREBASE_*`; see `CatalogSection.test.tsx`). Rendering rows also needs the `UserProfileContext` and `BrowseNewSetlist` mocks `HomePage.test.tsx` already has.

## Review Focus

1. **Narrow `/browse` while the launcher is still loading** (setlists and bands arrive from Firestore after mount, recents from history): the Browse section ends just under the nav, not pushed down by content that arrived late, and never yanked while the person is already scrolling or typing. Pinned: Task 2's resize and keydown tests; Task 3's e2e polls the bar's position.
2. **Arriving by the address while already on Home** (a "Go to Browse" link, the viewer closing a catalog-origin chart, Back to a flagged entry): a fresh Home unfolds and scrolls every time, and the Home tab after it gives a plain Home. Pinned: Task 3's `HomeRoute.test.tsx` mount counts.
3. **Back, reload and bookmarks:** Back from Home reached by `/browse` goes to the page before it; reload keeps the catalog in view; a bookmark of `/browse?x#y` keeps its query and hash. Pinned: Task 3's `HomeRoute.test.tsx` and e2e.
4. **Upload a PDF whose connect is cancelled at Google, fails to start, or returns to a probe that fails:** no dialog, a visible reason, and never a second trip to Google from one tap. Pinned: Task 6's tables and hook tests, Task 7's `CatalogSection` alert test.
5. **A chart closed back to Home:** a row tapped in the unfolded section returns to the section; a song opened by Enter with text typed returns, wide, to the box with its text and list; under 1024 px, to a clean launcher (the query clears when the chart opens, Phase 3). Pinned: Task 4's e2e.

By eye on the preview host (not testable here): the section landing under the nav on an iPhone with a notch; the reconnect stripe above wide Home's panes (the panes' frame is `100dvh - 6rem`, so the page gains the stripe's height of scroll). On prod after merge (Task 9): the real Google round trip from Upload a PDF.

## Seen, not fixed (for Phase 5)

Reader-facing words that still say Browse after this phase:

- `frontend/src/content/features.json`, `items[0].title`: "Browse & Play" (How it works).
- `frontend/src/storage/disconnectConfirmLogic.ts:3`: "…so nothing will disappear from Browse." (Settings' Disconnect dialog).
- `frontend/src/content/home.json`, `catalog.browseAll` and `catalog.browseEmpty`: "Browse all {count} songs A–Z", "Browse the catalog A–Z". Accurate (the section's own bar); listed so Phase 5 decides with the rest.
- `frontend/public/manifest.json:4`, the PWA description: "Browse Eric's LilyPond jazz lead sheet collection…" (a verb, not the tab).

Also seen, not fixed:

- Code comments and names still say Browse (`BrowseNewSetlist`, `browseSortLogic`, `useSongBrowser`, `openBrowseSong`, `browseCatalogState`); renaming is not this phase's.
- `docs/architecture.md` and `docs/technical-reference.md` describe the Browse page (Phase 5).

---

### Task 1: Setup and the baseline

No commit.

- [ ] **Step 1: Check Phase 3 has landed in this branch**

Run: `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 log --oneline -8`
Expected: above `309bc93b`, Phase 3's Step 0 ("the letter bubble centres on the screen…", `2a678131`) and its Tasks 7 to 9 commits ("delete Home's type-ahead ranking…", "e2e for narrow Home at 390 and 820 px…"). Then:

Run: `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 grep -n -E "getHomeSearchKeyAction|home-\(launcher\|wide\|narrow\)" -- frontend/src/components/homeLogic.ts frontend/playwright.config.ts`
Expected: both found, and `frontend/e2e/home-narrow.spec.ts` exists. If not, stop and ask the controller to rebase this branch onto `web/1019-phase-3-narrow-fold` once its last batch has landed.

- [ ] **Step 2: Install the worktree's own dependencies**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend ci`
Expected: ends with "added N packages"; `frontend/node_modules` is a real directory, not a symlink.

- [ ] **Step 3: Check port 5186 is free**

Run: `lsof -nP -iTCP:5186 -sTCP:LISTEN`
Expected: no output.

- [ ] **Step 4: Baseline the unit suite and the whole Edge suite on the unchanged code**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test`
Run: `env PLAYWRIGHT_PORT=5186 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend run test:e2e`
Expected: write down every failing or skipped test by name here. Task 9 compares against this list, not against "all green".

---

### Task 2: Narrow Home reveals the Browse section when it arrives by the address

**Files:**
- Modify: `frontend/src/components/homeCatalogFoldLogic.ts`, `frontend/src/components/homeCatalogFoldLogic.test.ts`
- Create: `frontend/src/components/useCatalogReveal.ts`
- Modify: `frontend/src/components/HomePage.tsx`, `frontend/src/components/HomePage.test.tsx`

**Interfaces:**
- Consumes: `letterJumpPlan` (`catalogScrollLogic.ts`), with `pinnedOffset` as the nav's bottom edge.
- Produces (Task 3 passes the prop):

```ts
// homeCatalogFoldLogic.ts
/** How long the reveal keeps the section under the nav while the launcher above it finishes loading. */
export const CATALOG_REVEAL_SETTLE_MS = 3000;
/** Narrow Home arrived by the catalog's address: scroll the Browse section under the nav on mount.
 *  Not on wide (the pane is always in view), not while something is typed (the list is under the box). */
export function revealCatalogOnMount(input: { wide: boolean; openForVisit: boolean; query: string }): boolean;

// useCatalogReveal.ts
/** While `active`: scroll #root so `section` sits at the fixed nav's bottom edge (`header`), and again on every
 *  resize of `section` or `launcher`, until the first wheel, touchstart, pointerdown or keydown on window
 *  (capture, passive) or CATALOG_REVEAL_SETTLE_MS. Placing is a no-op once stopped. */
export function useCatalogReveal(active: boolean, section: RefObject<HTMLElement | null>, launcher: RefObject<HTMLElement | null>): void;

// HomePageProps.openCatalogForVisit, doc becomes:
/** The person arrived by the catalog's address (`/browse`, through HomeRoute). Narrow: the Browse section unfolds for
 *  this visit without changing the stored choice, scrolls under the nav, and the box does not take the caret.
 *  Wide: nothing changes. Tapping the bar clears the visit's unfold. */
```

- [ ] **Step 1: Write the failing logic tests** (`homeCatalogFoldLogic.test.ts`)

```ts
describe('revealCatalogOnMount (#1019 Phase 4)', () => {
  it('narrow, by the address, nothing typed: reveal', () => {
    expect(revealCatalogOnMount({ wide: false, openForVisit: true, query: '' })).toBe(true);
    expect(revealCatalogOnMount({ wide: false, openForVisit: true, query: '   ' })).toBe(true);
  });
  it('wide, not by the address, or something typed: no reveal', () => {
    expect(revealCatalogOnMount({ wide: true, openForVisit: true, query: '' })).toBe(false);
    expect(revealCatalogOnMount({ wide: false, openForVisit: false, query: '' })).toBe(false);
    expect(revealCatalogOnMount({ wide: false, openForVisit: true, query: 'lush' })).toBe(false);
  });
});
```

- [ ] **Step 2: Write the failing `HomePage` tests**

A `describe('HomePage, arrived by the catalog address (#1019 Phase 4)')` in `HomePage.test.tsx`. Its setup, in the describe's `beforeEach`/`afterEach`: append a `<div id="root">` (its `scrollTo` a `vi.fn()`) and a `<header>` to `document.body`, remove both after; stub `ResizeObserver` with `vi.stubGlobal` by a class that pushes its callback into an `observers` array (`observe` and `disconnect` do nothing) and `vi.unstubAllGlobals()` after; a helper `layout(sectionTop: number, navBottom = 57)` spies `HTMLElement.prototype.getBoundingClientRect` to return `top: sectionTop` for `#home-catalog-pane`, `bottom: navBottom` for the `HEADER`, zeros otherwise. `const ready = () => pane({ catalogState: 'ready' as never, songs: CATALOG });`

- `it('narrow: the section scrolls under the nav on mount, unfolded for the visit, the box without the caret and the stored fold untouched')`: `layout(700); renderHome({ openCatalogForVisit: true, catalogPane: ready() })`; `root.scrollTo` called with `{ top: 643 }`; the bar (`Browse all 3 songs A–Z`) has `aria-expanded="true"`; `document.activeElement` is not `searchField()`; `localStorage.getItem(HOME_CATALOG_OPEN_STORAGE_KEY)` is null.
- `it('content growing above it before any input places it again; a key ends that')`: as above, then `layout(900)` and call every observer: last call `{ top: 843 }`; `fireEvent.keyDown(window, { key: 'a' })`, `layout(1000)`, call every observer: call count unchanged.
- `it('stops by itself after CATALOG_REVEAL_SETTLE_MS')`: `vi.useFakeTimers()`; render as above; `act(() => vi.advanceTimersByTime(CATALOG_REVEAL_SETTLE_MS))`; `layout(900)`, call every observer: one call only; `vi.useRealTimers()` in a `finally`.
- `it('wide: no scroll, and the box has the caret')`: `screenIsWide(true)`; `scrollTo` not called; `document.activeElement` is `searchField()`.
- `it('with something typed: no scroll, and the box has the caret')`: narrow, `ready()` with `searchQuery: 'lush'`: not called; box focused.
- `it('without the address: no scroll')`: `openCatalogForVisit` omitted: not called.

- [ ] **Step 3: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test -- src/components/homeCatalogFoldLogic.test.ts src/components/HomePage.test.tsx`
Expected: the new tests FAIL (no export; no scroll; the box focused); the rest pass.

- [ ] **Step 4: Implement**

`homeCatalogFoldLogic.ts`: `revealCatalogOnMount = !wide && openForVisit && query.trim() === ''`, and the constant.

`useCatalogReveal.ts`: one `useEffect` on `[active]`: find `#root` and `section.current` (return if either is missing); `place()` does nothing once stopped, else computes `letterJumpPlan({ root: 'element', rowTop: section.getBoundingClientRect().top, rootTop: root.getBoundingClientRect().top, rootScrollTop: root.scrollTop, pinnedOffset: document.querySelector('header')?.getBoundingClientRect().bottom ?? 0 })` and, for `'scrollRoot'`, `root.scrollTo({ top })` (no `behavior`: instant). Call it once, observe `section` and `launcher` with a `ResizeObserver` when one exists, add the four window listeners, set the timer; `stop()` sets the flag, disconnects, clears the timer and removes the listeners; the effect returns `stop`. Header comment: why it re-places (decision 4) and why `letterJumpPlan` (the same arithmetic as the A–Z jump: a target under something pinned over `#root`).

`HomePage.tsx`: refs on the launcher pane `div` and the `section`; `const [reveal] = useState(() => revealCatalogOnMount({ wide, openForVisit: openCatalogForVisit, query: catalogPane.searchQuery }));` (read once, on mount, like the fold); the mount focus becomes `if (!reveal) inputRef.current?.focus();` with a comment (decision 5); `useCatalogReveal(reveal, sectionRef, launcherRef);`; the prop's new doc.

- [ ] **Step 5: Tests, suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test -- src/components/homeCatalogFoldLogic.test.ts src/components/HomePage.test.tsx src/components/HomePage.rerender.test.tsx`
Expected: PASS. Then the full unit, lint and types commands: clean but the known failure.

- [ ] **Step 6: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 add frontend/src/components/homeCatalogFoldLogic.ts frontend/src/components/homeCatalogFoldLogic.test.ts frontend/src/components/useCatalogReveal.ts frontend/src/components/HomePage.tsx frontend/src/components/HomePage.test.tsx`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 commit -m "Web: narrow Home opened for the catalog scrolls its Browse section under the nav and keeps it there while the page above finishes loading, until the person scrolls or types (#1019)" -m "<the session's trailer>"`

---

### Task 3: `/browse` lands on Home

**Files:**
- Create: `frontend/src/routes/homeAddressLogic.ts`, `frontend/src/routes/homeAddressLogic.test.ts`
- Create: `frontend/src/routes/HomeRoute.tsx`, `frontend/src/routes/HomeRoute.test.tsx`
- Modify: `frontend/src/App.tsx` (the local `HomeRoute` and `HomeRouteProps` at lines 260-277 go, with the `BandsSheet`, `useGroups` and `useSetlists` imports if nothing else uses them; `HOME_RETURN` at 139-140 moves; the route photo at 1275-1280; the `/browse` route at 1403-1425; the `useCatalogEnterHandlers` destructure at 793)
- Modify: `frontend/src/hooks/useCatalogEnterHandlers.ts`, `frontend/src/hooks/useCatalogEnterHandlers.test.ts`
- Modify: `frontend/src/utils/browseSearchSubmitLogic.ts`, `frontend/src/utils/browseSearchSubmitLogic.test.ts`
- Modify: `frontend/src/storage/driveReconnectLogic.ts`, `frontend/src/storage/driveReconnectLogic.test.ts`
- Modify: `frontend/src/components/SetlistViewer.tsx:185-188` (the prop doc), `:1925`; `frontend/src/components/SetlistViewer.exportBundle.test.tsx:405-413`
- Delete: `frontend/public/images/browse-bg.jpg`, `frontend/e2e/browse-search-return.spec.ts`
- Create: `frontend/e2e/home-browse-address.spec.ts`
- Modify: `frontend/e2e/home-wide.spec.ts` (the `on /browse (the page layout)` describe), `frontend/e2e/home-launcher.spec.ts` (`'Browse is still reachable from the nav'`), `frontend/e2e/direct-song-url.spec.ts:93-94`, `frontend/e2e/device-render-notice.spec.ts:87-91`, `frontend/e2e/drive-reconnect.spec.ts:28-41`, `frontend/e2e/barstock-raster.spec.ts`, `frontend/e2e/barstock-print.spec.ts`, `frontend/e2e/barstock-slug-keep.spec.ts`, `frontend/playwright.config.ts`

**Interfaces:**
- Consumes: `HomePage`'s `openCatalogForVisit` (Task 2).
- Produces (Tasks 4 and 5 use them):

```ts
// routes/homeAddressLogic.ts
import type { OpenSource } from '@/hooks/songViewerReducer';
/** The catalog's address (#1019). Not a page: it lands on Home (`/`) with the catalog in view. Links, bookmarks,
 *  the viewer's catalog-origin close and a song link that failed to open go here. */
export const CATALOG_ADDRESS = '/browse';
/** The router state Home reads: the person arrived by the catalog's address. */
export interface CatalogInViewState { catalogInView: true }
export function catalogInViewFrom(state: unknown): boolean;
/** The state `/browse` lands on `/` with: what the location carried (an object, else nothing), plus catalogInView. */
export function withCatalogInView(state: unknown): Record<string, unknown> & CatalogInViewState;
/** HomePage's key: `catalog:<locationKey>` for an arrival by the address (each one mounts a fresh Home), else 'home'. */
export function homeMountKey(catalogInView: boolean, locationKey: string): string;
/** Closing a chart opened by Enter in Home's box: back to `/`, the typed text and its list under the box. */
export const HOME_RETURN: OpenSource; // { from: 'search', returnPath: '/' }
/** Closing a chart opened by a tap on a row of Home's list: with something typed, HOME_RETURN; with nothing typed,
 *  back to the catalog in view: { from: 'search', returnPath: CATALOG_ADDRESS }. Task 4 wires it. */
export function catalogListReturn(query: string): OpenSource;

// routes/HomeRoute.tsx
export type HomeRouteProps = Omit<React.ComponentProps<typeof HomePage>, 'setlists' | 'bands' | 'onOpenBands' | 'openCatalogForVisit'>;
/** Home (#278): pulls setlists and bands in here so their snapshots re-render this route alone; owns the Bands sheet;
 *  reads catalogInView from router state, passes openCatalogForVisit, keys HomePage by homeMountKey. */
export function HomeRoute(props: HomeRouteProps): JSX.Element;
/** `/browse`: <Navigate replace to={{ pathname: '/', search, hash }} state={withCatalogInView(location.state)} />. */
export function CatalogAddressRedirect(): JSX.Element;

// driveReconnectLogic.ts: showReconnectStripe(pathname) is true for '/', CATALOG_ADDRESS, '/songforge', '/songwriter'.
// useCatalogEnterHandlers returns { handleHomeEnter } only.
```

Mount site: App's `<Route path="/">` renders `<HomeRoute …/>` with the props it passes today; `<Route path={CATALOG_ADDRESS} element={<CatalogAddressRedirect />} />`. `HomeRoute` passes `openCatalogForVisit` itself; App passes nothing new.

- [ ] **Step 1: Write the failing logic tests** (`homeAddressLogic.test.ts`, node environment)

```ts
describe('the catalog address (#1019 Phase 4)', () => {
  it('reads catalogInView only from an object that says true', () => {
    for (const state of [null, undefined, 'x', 1, {}, { catalogInView: false }, { catalogInView: 'yes' }]) {
      expect(catalogInViewFrom(state)).toBe(false);
    }
    expect(catalogInViewFrom({ catalogInView: true, other: 1 })).toBe(true);
  });
  it('lands with what the location carried, plus catalogInView', () => {
    expect(withCatalogInView({ from: 'setlist' })).toEqual({ from: 'setlist', catalogInView: true });
    expect(withCatalogInView(null)).toEqual({ catalogInView: true });
    expect(withCatalogInView('x')).toEqual({ catalogInView: true });
  });
  it('a fresh Home per arrival by the address; one Home for plain /', () => {
    expect(homeMountKey(false, 'a1')).toBe('home');
    expect(homeMountKey(false, 'b2')).toBe('home');
    expect(homeMountKey(true, 'a1')).toBe('catalog:a1');
    expect(homeMountKey(true, 'b2')).not.toBe(homeMountKey(true, 'a1'));
  });
  it('a row tapped with nothing typed closes to the catalog; with something typed, to the box', () => {
    expect(catalogListReturn('')).toEqual({ from: 'search', returnPath: '/browse' });
    expect(catalogListReturn('   ')).toEqual({ from: 'search', returnPath: '/browse' });
    expect(catalogListReturn('lush')).toEqual(HOME_RETURN);
    expect(HOME_RETURN).toEqual({ from: 'search', returnPath: '/' });
  });
});
```

- [ ] **Step 2: Write the failing `HomeRoute` tests** (`HomeRoute.test.tsx`, happy-dom)

Mocks (`vi.hoisted` for the array): `@/components/HomePage` → a `HomePage` that pushes `Boolean(props.openCatalogForVisit)` into `mounts` in a `useEffect(…, [])` and renders `<p data-testid="home" />`; `@/contexts/SetlistContext` → `useSetlists: () => ({ setlists: [] })`; `@/contexts/GroupsContext` → `useGroups: () => ({ groups: [] })`; `@/components/settings/BandsSheet` → `BandsSheet: () => null`. A `Probe` shows `location.pathname + search + hash` in `data-testid="where"` and `JSON.stringify(location.state)` in `data-testid="state"`, with three buttons: `to-browse` (`navigate('/browse')`), `to-home` (`navigate('/')`), `back` (`navigate(-1)`). The harness: `<MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}><Routes><Route path="/" element={<><HomeRoute {...({} as HomeRouteProps)} /><Probe /></>} /><Route path="/browse" element={<CatalogAddressRedirect />} /><Route path="/history" element={<Probe />} /></Routes></MemoryRouter>`.

- `it('/browse lands on / with its query and hash, and Home opens the catalog for the visit')`: entries `['/browse?x=1#h']`: `where` is `/?x=1#h`; `mounts` is `[true]`.
- `it('a plain / does not')`: `['/']`: `mounts` `[false]`.
- `it('already on Home, each arrival by the address mounts a fresh Home; the Home tab mounts a plain one')`: `['/']`; click `to-browse`: `mounts` `[false, true]`; click `to-browse` again: `[false, true, true]`; click `to-home`: `[false, true, true, false]`.
- `it('Back from Home reached by the address goes to the page before it')`: `['/history', '/browse']`: `where` is `/`; click `back`: `where` is `/history`.
- `it('state the location carried survives the address')`: `[{ pathname: '/browse', state: { from: 'x' } }]`: `state` is `{"from":"x","catalogInView":true}`.

- [ ] **Step 3: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test -- src/routes/homeAddressLogic.test.ts src/routes/HomeRoute.test.tsx`
Expected: FAIL, cannot resolve `./homeAddressLogic` and `./HomeRoute`.

- [ ] **Step 4: Implement the logic and the route**

`homeAddressLogic.ts` as its interface; header comment: #1019 Phase 4, decisions 1, 2 and 7. `HomeRoute.tsx`: today's `HomeRoute` body from `App.tsx:260-277` (its comments with it), plus `const location = useLocation(); const catalogInView = catalogInViewFrom(location.state);` and `<HomePage key={homeMountKey(catalogInView, location.key)} {...props} openCatalogForVisit={catalogInView} …/>`; `CatalogAddressRedirect` as its interface, with a comment (replace: Back skips the address; search and hash ride along, so an OAuth result or a bookmark's query survives).

- [ ] **Step 5: Retire `/browse`'s page in `App` and its Enter rule**

- `App.tsx`: import `HomeRoute`, `CatalogAddressRedirect` from `./routes/HomeRoute` and `CATALOG_ADDRESS`, `HOME_RETURN` from `./routes/homeAddressLogic`; delete the local `HomeRoute`, `HomeRouteProps`, `HOME_RETURN` and the imports only they used; the `/browse` route becomes `<Route path={CATALOG_ADDRESS} element={<CatalogAddressRedirect />} />` under a `{/* The catalog's address: Home with the catalog in view (#1019) */}` comment; delete the `/browse` photo block (1275-1280) and drop "/browse," from the `<main>` comment at 1325-1332; the destructure becomes `const { handleHomeEnter: handleHomeCatalogEnter } = useCatalogEnterHandlers(…)` and its comment drops the #404 half. `CatalogSection` is no longer imported by App (Task 8 deletes what only `/browse` used).
- `useCatalogEnterHandlers.ts`: delete `handleBrowseEnter` and the doc's #404 bullet; return `{ handleHomeEnter }`. Its test: drop every `handleBrowseEnter` call and assertion, the "/browse opens the sole match" comments, and rename the last test `'an empty or spaces-only query opens nothing; many matches open the first'`.
- `browseSearchSubmitLogic.ts`: delete `songToOpenOnSearchSubmit` and its doc; its test: delete `describe('songToOpenOnSearchSubmit (#404)')`.
- `git rm` the photo: `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 rm frontend/public/images/browse-bg.jpg`

- [ ] **Step 6: The reconnect stripe follows the catalog to Home**

`driveReconnectLogic.ts`: `showReconnectStripe` is true for `'/'`, `CATALOG_ADDRESS`, `'/songforge'` and `'/songwriter'`; its doc: where the catalog is (Home since #1019) and SongForge (#481's ruling), nowhere else. Its test, renamed `'shows on Home (the catalog's page since #1019), the catalog address and SongForge only'`: `'/'`, `'/browse'`, `'/songforge'` true; `'/settings'`, `'/setlists'`, `'/history'` false.
`SetlistViewer.tsx:1925`: `navigate('/')`; the `reconnectNeeded` doc (185-188): "the reconnect stripe lives on Home, not here". `SetlistViewer.exportBundle.test.tsx:405-413`: title `'…with a way to Home where the reconnect stripe is…'`, `expect(h.navigate).toHaveBeenCalledWith('/')`.
App's comment at 1347 ("Browse + SongForge only (ruling)") becomes "Home (the catalog) and SongForge (#481, #1019)".

- [ ] **Step 7: Unit suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test`
Expected: all pass but the known failure (the `App.*.test.tsx` files mock `./components/HomePage`, which `HomeRoute`'s `@/components/HomePage` resolves to). Then lint and types: clean.

- [ ] **Step 8: The e2e that pinned the old page**

- `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 rm frontend/e2e/browse-search-return.spec.ts`
- `home-wide.spec.ts`: delete the `on /browse (the page layout), at the default viewport` describe and its comment (the page layout is gone; the address spec covers `/browse`).
- `home-launcher.spec.ts`: delete `'Browse is still reachable from the nav'` (Task 5 adds the five-tab test).
- `direct-song-url.spec.ts:93-94`: after clicking "Go to Browse", `await expect(page).toHaveURL(/\/$/);` and `await expect(page.getByLabel('Search the catalog')).toBeVisible();`.
- `device-render-notice.spec.ts:87-91`: "another page" becomes History: click `page.getByRole('link', { name: 'History' })`, `toHaveURL(/\/history$/)`, and the notice has count 0 (drop the Lush Life heading line).
- `drive-reconnect.spec.ts`: the first test becomes `'Home, where the catalog is, shows the reconnect stripe; Connect clears it'` with `goto('/')` (body unchanged); the second becomes `'History does not show the stripe (Home and SongForge only)'` with `goto('/history')`.
- `barstock-raster.spec.ts` (`openSong`), `barstock-print.spec.ts` (the function that routes the catalog, before its `page.route` calls) and `barstock-slug-keep.spec.ts` (`openMonday`, before `routeCatalog`): add `await page.route('https://e2e.local/**', (route) => route.abort());` with the comment from `home-wide.spec.ts`'s mocks, its last sentence reading "`/browse` lands on Home now (#1019), whose heavier first render flips that race."

- [ ] **Step 9: Write `home-browse-address.spec.ts`**

Header comment: #1019 Phase 4, what the address does (decisions 1, 4, 5), `#root` is the page scroller. Constants and `installMocks` copied from `home-narrow.spec.ts` (the recent, the Drive seed, the `e2e.local` abort with its comment, the routes, `song`, `LUSH_LIFE`, `AGUA`, `MANY`, `MOCK_PDF`, `OPEN_KEY`, `stored`, the `toSongSlug` import), plus:

```ts
const section = (page: Page) => page.getByRole('region', { name: 'Catalog' });
const bar = (page: Page, count: number) => section(page).getByRole('button', { name: `Browse all ${count} songs A–Z` });
const rootTop = (page: Page) => page.evaluate(() => document.getElementById('root')!.scrollTop);
/** The bar's distance from the fixed nav's bottom edge, once the page has stopped moving. */
async function barGapUnderNav(page: Page, count: number) {
  const navBottom = await page.locator('header').first().evaluate((el) => el.getBoundingClientRect().bottom);
  return Math.abs((await bar(page, count).boundingBox())!.y - navBottom);
}
```

In `for (const width of [390, 820])`, `test.describe(\`at ${width}\`)` with `test.use({ viewport: { width, height: 900 } })`:

1. `'/browse lands on Home with the Browse section unfolded and under the nav, the box without the caret, the stored fold untouched'`: `installMocks(page, MANY)`; `goto('/browse')`; `toHaveURL(/\/$/)`; `bar(page, 156)` has `aria-expanded` `true`; `section(page).getByRole('heading', { name: 'Axyz 1' })` visible; `await expect.poll(() => barGapUnderNav(page, 156)).toBeLessThanOrEqual(2)`; the box is not focused; `stored(page)` is null. Then `goto('/')`: `bar(page, 156)` `aria-expanded` `false` and `rootTop(page)` is 0.
2. `'a reload keeps the catalog in view (the history entry carries it)'`: `goto('/browse')`, `page.reload()`, the bar `aria-expanded` `true`, the gap poll as above.
3. `'Back from Home reached by /browse goes to the page before it'`: `goto('/history')`, `goto('/browse')`, `toHaveURL(/\/$/)`, `page.goBack()`, `toHaveURL(/\/history$/)`.

In `for (const width of [1180, 1440])`, same pattern:

4. `'/browse lands on Home as usual: two panes, the box focused, the page not scrolled'`: `goto('/browse')`; `toHaveURL(/\/$/)`; `page.locator('[data-catalog-layout="pane"]')` visible; the box focused; `rootTop(page)` is 0.

At the default viewport:

5. `'Enter with no match opens nothing and keeps the box'`: `goto('/browse')`; fill `no such song`; `section(page).getByText('No songs found')` visible; press Enter; `toHaveURL(/\/$/)`; the box focused.
6. `'Escape in the box clears it'`: fill `Lush`, press Escape, value `''`.

- [ ] **Step 10: Let WebKit run it**

`playwright.config.ts`: the WebKit `testMatch` becomes `/barstock-(raster|print|slug-keep)|home-(launcher|wide|narrow|browse-address)/`; its comment's "the three Home specs" becomes "the Home specs (#1019: the pane's scroll, the pinned controls, the rotation and the address are the iPad's)".

- [ ] **Step 11: Run them**

Run: `env PLAYWRIGHT_PORT=5186 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend run test:e2e -- e2e/home-browse-address.spec.ts e2e/home-wide.spec.ts e2e/home-narrow.spec.ts e2e/home-launcher.spec.ts e2e/direct-song-url.spec.ts e2e/device-render-notice.spec.ts e2e/drive-reconnect.spec.ts e2e/smoke.spec.ts e2e/readability-sweep.spec.ts e2e/drive-upload.spec.ts`
Expected: all pass (or as in the baseline). A failure goes back to the step that owns the code; never loosen an assertion to pass.
Run: `env PW_WEBKIT=1 PLAYWRIGHT_PORT=5186 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend run test:e2e -- --project=webkit --workers=2 e2e/home-browse-address.spec.ts e2e/barstock-slug-keep.spec.ts`
Expected: all pass. If the WebKit executable is missing, run `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend exec -- playwright install webkit` once and retry.

- [ ] **Step 12: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 add frontend/src/routes/homeAddressLogic.ts frontend/src/routes/homeAddressLogic.test.ts frontend/src/routes/HomeRoute.tsx frontend/src/routes/HomeRoute.test.tsx frontend/src/App.tsx frontend/src/hooks/useCatalogEnterHandlers.ts frontend/src/hooks/useCatalogEnterHandlers.test.ts frontend/src/utils/browseSearchSubmitLogic.ts frontend/src/utils/browseSearchSubmitLogic.test.ts frontend/src/storage/driveReconnectLogic.ts frontend/src/storage/driveReconnectLogic.test.ts frontend/src/components/SetlistViewer.tsx frontend/src/components/SetlistViewer.exportBundle.test.tsx frontend/e2e/home-browse-address.spec.ts frontend/e2e/home-wide.spec.ts frontend/e2e/home-launcher.spec.ts frontend/e2e/direct-song-url.spec.ts frontend/e2e/device-render-notice.spec.ts frontend/e2e/drive-reconnect.spec.ts frontend/e2e/barstock-raster.spec.ts frontend/e2e/barstock-print.spec.ts frontend/e2e/barstock-slug-keep.spec.ts frontend/playwright.config.ts`
(The two `git rm` calls already staged their deletions.)
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 commit -m "Web: /browse is an address, not a page: it lands on Home with the catalog in view, Back skips it, Enter opens the first song shown there too, and the Drive reconnect stripe moves to Home with the catalog (#1019)" -m "<the session's trailer>"`

---

### Task 4: Where closing a chart lands, and what else pointed at Browse

**Files:**
- Modify: `frontend/src/App.tsx` (`handleHomePaneOpenSong` at 799-802 and its comment block at 1064-1065)
- Modify: `frontend/src/hooks/songViewerReducer.ts:313-329`
- Modify: `frontend/src/hooks/useSongViewer.ts:304-307`, `:1000`, `:1017`, `:1061`
- Modify: `frontend/src/components/searchOverlayLogic.ts:91-97`, `frontend/src/components/searchOverlayLogic.test.ts:22-29`
- Modify: `frontend/src/routes/RouteHandlers.tsx:125-130`
- Modify: `frontend/e2e/home-browse-address.spec.ts`

**Interfaces:**
- Consumes: `CATALOG_ADDRESS`, `HOME_RETURN`, `catalogListReturn` (Task 3).
- Produces: `getSearchContext('/', …)` and `getSearchContext(CATALOG_ADDRESS, …)` return `'browse'`.

Mount site: `handleHomePaneOpenSong` is what App passes as `catalogPane.onOpenSong`; `HomePage` wraps it (`paneOpenSong`, the blur first) and hands it to `CatalogSection`'s rows at both widths.

- [ ] **Step 1: Write the failing unit test** (`searchOverlayLogic.test.ts`)

```ts
it('Home and the catalog address are the catalog context (#1019)', () => {
  expect(getSearchContext('/', null)).toBe('browse');
  expect(getSearchContext('/browse', null)).toBe('browse');
});
```
(Replacing the `'/browse → browse'` test.)

- [ ] **Step 2: Run it to see it fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test -- src/components/searchOverlayLogic.test.ts`
Expected: FAIL on `'/'` (`'other'`).

- [ ] **Step 3: Implement**

- `searchOverlayLogic.ts`: `if (pathname === '/' || pathname === CATALOG_ADDRESS || pathname.startsWith('/song/')) return 'browse';`.
- `songViewerReducer.ts`: `case 'catalog': return CATALOG_ADDRESS;` and a line in the doc: the catalog's address, Home with the catalog in view (#1019). `songViewerReducer.test.ts` stays as it is (the address is still `'/browse'`).
- `useSongViewer.ts`: the three fallbacks `navigate(CATALOG_ADDRESS, { replace: true })`; the doc at 304-307 reads "…opens catalog songs but wants Esc to return to `/`, not the catalog address".
- `RouteHandlers.tsx`: the link's `to={CATALOG_ADDRESS}`; its text unchanged (Phase 5).
- `App.tsx`: above `handleHomePaneOpenSong`, `const typedQueryRef = useRef(searchQuery); useLayoutEffect(() => { typedQueryRef.current = searchQuery; });` with a comment (decision 8); `handleHomePaneOpenSong` becomes `openBrowseSong(song, explicitKey, catalogListReturn(typedQueryRef.current))` with `[openBrowseSong]`. The comment at 1064-1065: recents close to `/`; a row of the catalog list closes to the catalog in view, or to the box when something is typed; Enter to the box.

- [ ] **Step 4: Unit suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test`
Expected: all pass but the known failure (`SongRoute.race.test.tsx` still closes a catalog-origin chart onto its own `/browse` stub). Then lint and types: clean.

- [ ] **Step 5: The e2e for where closing lands** (`home-browse-address.spec.ts`)

Copy `closeChartBackHome` from `home-narrow.spec.ts` (its comment with it). In the 390/820 describe:

7. `'a row tapped in the unfolded list closes back to Home with the catalog in view'`:

```ts
await installMocks(page, MANY);
await page.goto('/');
await bar(page, 156).click();
await section(page).getByRole('heading', { name: 'Mxyz 1' }).click();
await expect(page).toHaveURL(new RegExp(`/song/${toSongSlug('Mxyz 1')}$`));
await closeChartBackHome(page);
await expect(bar(page, 156)).toHaveAttribute('aria-expanded', 'true');
await expect.poll(() => barGapUnderNav(page, 156)).toBeLessThanOrEqual(2);
```

8. `'a song opened by Enter with text typed closes back to the box and its list, at the top of the page'`: `installMocks(page)`; `goto('/')`; fill `lush`; Enter; `toHaveURL(/\/song\/lush-life$/)`; `closeChartBackHome`; the box has value `lush`; `section(page).locator('[data-song-index]')` count 1; `await expect.poll(async () => { const a = await rootTop(page); await page.waitForTimeout(200); return a === (await rootTop(page)) ? a : -1; }).toBe(0)`.

Run: `env PLAYWRIGHT_PORT=5186 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend run test:e2e -- e2e/home-browse-address.spec.ts e2e/home-wide.spec.ts e2e/home-narrow.spec.ts e2e/direct-song-url.spec.ts e2e/smoke.spec.ts`
Expected: all pass. `home-wide.spec.ts`'s closes still land on `/` with the box focused (a card closes through the address and the redirect; the fresh Home focuses its box).

- [ ] **Step 6: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 add frontend/src/App.tsx frontend/src/hooks/songViewerReducer.ts frontend/src/hooks/useSongViewer.ts frontend/src/components/searchOverlayLogic.ts frontend/src/components/searchOverlayLogic.test.ts frontend/src/routes/RouteHandlers.tsx frontend/e2e/home-browse-address.spec.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 commit -m "Web: a chart opened from Home's catalog list closes back to the list in view, one opened by Enter back to the box, and the palette, the viewer and the not-found link name the catalog's address (#1019)" -m "<the session's trailer>"`

---

### Task 5: The nav lists five tabs

**Files:**
- Modify: `frontend/src/components/TopNav.tsx:2`, `:24-40`; `frontend/src/components/TopNav.test.tsx:138-152`
- Modify: `frontend/src/components/topNavLayoutLogic.ts:26-37`; `frontend/src/components/topNavLayoutLogic.test.ts:28-43`
- Modify: `frontend/src/components/HomePage.tsx` (the header comment's "Browse stays a nav tab" sentence)
- Modify: `frontend/e2e/home-browse-address.spec.ts`, `frontend/e2e/home-launcher.spec.ts:68-90`, `frontend/e2e/nav-focus-ring.spec.ts` (`'a keyboard user can see which nav tab has focus'`), `frontend/e2e/consent-gate.spec.ts:30,41,52,65`, `frontend/e2e/public-pages.spec.ts:82,133,160`, `frontend/e2e/readability-sweep.spec.ts:179`

**Interfaces:**
- Consumes: `CATALOG_ADDRESS` (Task 3).
- Produces: `isNavTabActive('/', '/browse') === true`; the tab list Home, Setlists, History, Forge Songs, Settings.

- [ ] **Step 1: Write the failing unit tests**

`TopNav.test.tsx`: in the `it.each` at 138-152 the loop's names lose `'Browse'`; add:

```ts
it('lists five tabs, in order, and no Browse (#1019)', () => {
  render(<MemoryRouter initialEntries={['/']}><TopNav /></MemoryRouter>);
  const names = within(screen.getByRole('navigation')).getAllByRole('link').map((a) => a.getAttribute('aria-label'));
  expect(names).toEqual(['Home', 'Setlists', 'History', 'Forge Songs', 'Settings']);
});
it('marks Home current on the catalog address', () => {
  render(<MemoryRouter initialEntries={['/browse']}><TopNav /></MemoryRouter>);
  expect(screen.getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBe('page');
});
```

`topNavLayoutLogic.test.ts`: the public-page loop's tabs lose `'/browse'`; the rules test becomes `'Home owns / and the catalog address, Setlists owns /setlist/*, others match by prefix'`: `isNavTabActive('/', '/')` and `isNavTabActive('/', '/browse')` true, `isNavTabActive('/', '/history')` false, the Setlists and SongForge lines as they are, `isNavTabActive('/settings', '/browse')` false.

- [ ] **Step 2: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test -- src/components/TopNav.test.tsx src/components/topNavLayoutLogic.test.ts`
Expected: the new and changed tests FAIL (six tabs; Home not current on `/browse`).

- [ ] **Step 3: Implement**

`TopNav.tsx`: delete the Browse tab and the `PiMusicNotesFill` import; the sizing comment says "All five tabs". `topNavLayoutLogic.ts`: Home's line becomes `return pathname === '/' || pathname === CATALOG_ADDRESS;`, the Browse line goes, and the doc: Home owns `/` and the catalog's address (#1019); there is no Browse tab. `HomePage.tsx`'s header: "Browse is no longer a tab: its list is Home's catalog section (#1019)."

- [ ] **Step 4: Tests, suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test -- src/components/TopNav.test.tsx src/components/topNavLayoutLogic.test.ts`
Expected: PASS. Then the full unit, lint and types commands: clean but the known failure.

- [ ] **Step 5: The e2e**

- `home-browse-address.spec.ts`, a top-level `for (const width of [390, 820, 1180, 1440])` describe: `'the nav lists five tabs and no Browse'`: `goto('/')`; `page.locator('header nav a')` evaluated to their `aria-label`s equals `['Home', 'Setlists', 'History', 'Forge Songs', 'Settings']`; `page.getByRole('link', { name: 'Browse' })` count 0.
- `home-launcher.spec.ts`: `tabs: 6` becomes `tabs: 5`; the comment's "six tabs" and "all six" become five (#1019 dropped Browse).
- `nav-focus-ring.spec.ts`: the target is `page.getByRole('link', { name: 'Setlists' })`, the predicate `el?.label === 'Setlists'`, the message `'Setlists should be reachable by Tab from the top of the page'`.
- `consent-gate.spec.ts` (four lines) and `public-pages.spec.ts` (three): the TopNav probe `getByRole('link', { name: 'Browse' })` becomes `getByRole('link', { name: 'Forge Songs' })`.
- `readability-sweep.spec.ts:179`: the `'/'` surface expects `['Lush Life', 'Forge Songs']` (the nav's label at 834; 'Browse' was the retired tab's).

Run: `env PLAYWRIGHT_PORT=5186 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend run test:e2e -- e2e/home-browse-address.spec.ts e2e/home-launcher.spec.ts e2e/nav-focus-ring.spec.ts e2e/consent-gate.spec.ts e2e/public-pages.spec.ts e2e/readability-sweep.spec.ts e2e/nav-phone-width.spec.ts`
Expected: all pass.

- [ ] **Step 6: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 add frontend/src/components/TopNav.tsx frontend/src/components/TopNav.test.tsx frontend/src/components/topNavLayoutLogic.ts frontend/src/components/topNavLayoutLogic.test.ts frontend/src/components/HomePage.tsx frontend/e2e/home-browse-address.spec.ts frontend/e2e/home-launcher.spec.ts frontend/e2e/nav-focus-ring.spec.ts frontend/e2e/consent-gate.spec.ts frontend/e2e/public-pages.spec.ts frontend/e2e/readability-sweep.spec.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 commit -m "Web: the menu has five tabs, Home, Setlists, History, Forge Songs and Settings; Home is current on the catalog's address (#1019)" -m "<the session's trailer>"`

---

### Task 6: Upload a PDF without Drive: the intent and the OAuth return

**Files:**
- Create: `frontend/src/storage/uploadAfterConnectLogic.ts`, `frontend/src/storage/uploadAfterConnectLogic.test.ts`
- Modify: `frontend/src/hooks/useDriveOAuthResult.ts`, `frontend/src/hooks/useDriveOAuthResult.test.tsx`
- Create: `frontend/src/hooks/useUploadPdf.ts`, `frontend/src/hooks/useUploadPdf.test.ts`

**Interfaces:**
- Produces (Task 7 wires it):

```ts
// storage/uploadAfterConnectLogic.ts
import type { ConnectionStatus } from './driveConnectionLogic';
export const UPLOAD_AFTER_CONNECT_PARAM = 'afterConnect';
export const UPLOAD_AFTER_CONNECT_VALUE = 'upload-pdf';
/** Where Google sends the person back after a connect Upload a PDF started: this page, with the intent in its query
 *  (replacing any earlier afterConnect), search and hash kept. */
export function uploadReturnPath(location: { pathname: string; search: string; hash: string }): string;
/** The callback landed with drive=connected and the intent. */
export function uploadAfterConnectFromCallback(params: URLSearchParams): boolean;
/** 'tapped': tapped while Drive's probe ran. 'returned': back from Google with Drive connected, this page's probe not
 *  seen yet (the status starts 'disconnected', and StorageProvider resets to it before probing). 'connecting': a probe
 *  is under way after a return, or a connect finished in this page. */
export type UploadIntent = 'tapped' | 'returned' | 'connecting' | null;
export interface UploadStep { intent: UploadIntent; act: 'open-dialog' | 'connect' | null }
export function nextUploadStep(intent: UploadIntent, status: ConnectionStatus): UploadStep;
/** Upload a PDF shows unless this build has no Drive OAuth client. */
export function uploadPdfOffered(status: ConnectionStatus): boolean;

// hooks/useDriveOAuthResult.ts: DriveOAuthResult gains
/** Back from Google with Drive connected, sent there by Upload a PDF (`afterConnect=upload-pdf`). */
pendingUploadAfterConnect: boolean;
consumeUploadAfterConnect: () => void;

// hooks/useUploadPdf.ts
export function useUploadPdf(input: {
  status: ConnectionStatus;
  connect: (returnTo?: string) => Promise<void>;   // useStorage().connect
  returnedFromConnect: boolean;                    // useDriveOAuthResult().pendingUploadAfterConnect
  consumeReturn: () => void;                       // useDriveOAuthResult().consumeUploadAfterConnect
  openDialog: () => void;                          // App's openAddChart
}): {
  /** Absent only when uploadPdfOffered(status) is false. */
  onUploadPdf: (() => void) | undefined;
  /** Drive is not connected: the button's title says it connects first. */
  needsDrive: boolean;
  /** The last connect this hook started failed before reaching Google. A new tap clears it. */
  connectFailed: boolean;
};
```

- [ ] **Step 1: Write the failing logic tests** (`uploadAfterConnectLogic.test.ts`, node)

```ts
const S = ['connected', 'connecting', 'disconnected', 'error', 'unconfigured'] as const;
describe('nextUploadStep (#1019)', () => {
  it('no intent does nothing; any intent opens the dialog once Drive reads connected', () => {
    for (const s of S) expect(nextUploadStep(null, s)).toEqual({ intent: null, act: null });
    for (const i of ['tapped', 'returned', 'connecting'] as const) {
      expect(nextUploadStep(i, 'connected')).toEqual({ intent: null, act: 'open-dialog' });
    }
  });
  it('a tap waits for a running probe, connects when Drive is not connected, and gives up on a build without Drive', () => {
    expect(nextUploadStep('tapped', 'connecting')).toEqual({ intent: 'tapped', act: null });
    expect(nextUploadStep('tapped', 'disconnected')).toEqual({ intent: null, act: 'connect' });
    expect(nextUploadStep('tapped', 'error')).toEqual({ intent: null, act: 'connect' });
    expect(nextUploadStep('tapped', 'unconfigured')).toEqual({ intent: null, act: null });
  });
  it('back from Google, it waits through the unprobed status and the probe, and never connects again', () => {
    expect(nextUploadStep('returned', 'disconnected')).toEqual({ intent: 'returned', act: null });
    expect(nextUploadStep('returned', 'connecting')).toEqual({ intent: 'connecting', act: null });
    expect(nextUploadStep('connecting', 'connecting')).toEqual({ intent: 'connecting', act: null });
    for (const s of ['disconnected', 'error', 'unconfigured'] as const) {
      expect(nextUploadStep('connecting', s)).toEqual({ intent: null, act: null });
    }
    expect(nextUploadStep('returned', 'error')).toEqual({ intent: null, act: null });
    expect(nextUploadStep('returned', 'unconfigured')).toEqual({ intent: null, act: null });
  });
});
describe('the upload intent in the return path (#1019)', () => {
  it('rides the return path, keeping the query and hash', () => {
    expect(uploadReturnPath({ pathname: '/', search: '', hash: '' })).toBe('/?afterConnect=upload-pdf');
    expect(uploadReturnPath({ pathname: '/', search: '?a=1&afterConnect=old', hash: '#h' })).toBe('/?a=1&afterConnect=upload-pdf#h');
  });
  it('counts only with drive=connected', () => {
    expect(uploadAfterConnectFromCallback(new URLSearchParams('drive=connected&afterConnect=upload-pdf'))).toBe(true);
    expect(uploadAfterConnectFromCallback(new URLSearchParams('drive=error&afterConnect=upload-pdf'))).toBe(false);
    expect(uploadAfterConnectFromCallback(new URLSearchParams('afterConnect=upload-pdf'))).toBe(false);
    expect(uploadAfterConnectFromCallback(new URLSearchParams('drive=connected'))).toBe(false);
  });
  it('is offered unless the build has no Drive', () => {
    expect(S.filter(uploadPdfOffered)).toEqual(['connected', 'connecting', 'disconnected', 'error']);
  });
});
```

- [ ] **Step 2: Write the failing hook tests**

`useDriveOAuthResult.test.tsx`: `Probe` also renders `<output data-testid="pending-upload">{String(pendingUploadAfterConnect)}</output>` and a button `Upload consumed` calling `consumeUploadAfterConnect`. Add:

- `it('a successful return sent by Upload a PDF strips the intent and reports it once')`: `replaceState({}, '', '/?drive=connected&afterConnect=upload-pdf&x=1#h')`; location becomes `/?x=1#h`; `pending-upload` `true`; click `Upload consumed`: `false`.
- `it('a cancelled return strips the intent and reports nothing but the error')`: `'/?drive=error&afterConnect=upload-pdf'`: location `/`, the alert shows, `pending-upload` `false`.
- `it('an intent with no callback result is stripped and ignored')`: `'/?afterConnect=upload-pdf'`: location `/`, no alert, `pending-upload` `false`.

`useUploadPdf.test.ts` (happy-dom; `renderHook` with `initialProps`, `rerender` to move the status; `window.history.replaceState({}, '', '/')` in `beforeEach`; `connect` a `vi.fn` resolving unless a test makes it reject):

- `it('connected: a tap opens the dialog and does not connect')`.
- `it('not connected: a tap connects with the intent in the return path, then opens the dialog once Drive reads connected')`: `connect` returns a promise the test resolves by hand; status `'disconnected'`; tap; `connect` called with `'/?afterConnect=upload-pdf'`; `rerender` with `'connected'` (the e2e seam flips the status before its promise settles): `openDialog` not yet called; resolve the promise inside `await act(async () => …)`: called once; `needsDrive` was true before and false after. (A promise that settles while the status still reads `'disconnected'` drops the intent: in production the page is leaving for Google by then.)
- `it('a connect that fails before Google: no dialog, connectFailed until the next tap')`: `connect` rejects; tap; flush; `connectFailed` true, `openDialog` not called; rerender `'error'`: still not called; tap again: `connectFailed` false at once.
- `it('tapped during the probe: waits, then opens or connects by what the probe found')`: status `'connecting'`, tap, `connect` not called; rerender `'connected'`: `openDialog` once. Fresh hook: `'connecting'`, tap, rerender `'error'`: `connect` called once.
- `it('back from Google: waits through the unprobed status and the probe, then opens the dialog')`: `returnedFromConnect: true`, status `'disconnected'`: `consumeReturn` called once; rerender `'connecting'`, then `'connected'` with `returnedFromConnect: false`: `openDialog` once; `connect` never.
- `it('back from Google to a probe that fails: no dialog, and never a second connect')`: returned, then `'connecting'`, then `'error'`: neither `openDialog` nor `connect`.
- `it('a build without Drive offers no upload')`: `'unconfigured'`: `onUploadPdf` undefined.

- [ ] **Step 3: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test -- src/storage/uploadAfterConnectLogic.test.ts src/hooks/useDriveOAuthResult.test.tsx src/hooks/useUploadPdf.test.ts`
Expected: FAIL (missing modules; `pending-upload` absent; the intent left in the URL).

- [ ] **Step 4: Implement**

`uploadAfterConnectLogic.ts` per the tables; header comment: #1019, decision 12 (why the URL, never a second trip).

`useDriveOAuthResult.ts`: `const uploadIntent = searchParams.has(UPLOAD_AFTER_CONNECT_PARAM);` joins the early-return guard (`!hasLegacyDriveCreate && !uploadIntent && driveResult !== 'connected' && driveResult !== 'error'`); inside the `startTransition`, `if (uploadAfterConnectFromCallback(searchParams)) setPendingUploadAfterConnect(true);`; `next.delete(UPLOAD_AFTER_CONNECT_PARAM)` with the other two; return the flag and `consumeUploadAfterConnect = useCallback(() => setPendingUploadAfterConnect(false), [])`. The hook's doc gains a line: a return sent by Upload a PDF is reported once, for the caller to open the upload.

`useUploadPdf.ts`: state `intent` and `connectFailed`. `startConnect()`: `setConnectFailed(false)`, `connect(uploadReturnPath(window.location)).then(() => setIntent('connecting'), () => setConnectFailed(true))` (in production the page is leaving for Google when the promise settles; under the e2e seam it is already connected). `run(step)`: `setIntent(step.intent)`, then `openDialog()` or `startConnect()` by `step.act`. The tap: `setConnectFailed(false); run(nextUploadStep('tapped', status))`. One effect on `[intent, returnedFromConnect, status]`: `const current = intent ?? (returnedFromConnect ? 'returned' : null)`; if none, return; if `returnedFromConnect`, `consumeReturn()`; `run(nextUploadStep(current, status))`, with `// eslint-disable-next-line react-hooks/set-state-in-effect -- the step follows Drive's status, an external store with no event of its own to hook (as SongRoute's catalog resolve)`. `needsDrive = status !== 'connected'`; `onUploadPdf` is the tap when `uploadPdfOffered(status)`.

- [ ] **Step 5: Tests, suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test -- src/storage/uploadAfterConnectLogic.test.ts src/hooks/useDriveOAuthResult.test.tsx src/hooks/useUploadPdf.test.ts`
Expected: PASS. Then the full unit, lint and types commands: clean but the known failure.

- [ ] **Step 6: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 add frontend/src/storage/uploadAfterConnectLogic.ts frontend/src/storage/uploadAfterConnectLogic.test.ts frontend/src/hooks/useDriveOAuthResult.ts frontend/src/hooks/useDriveOAuthResult.test.tsx frontend/src/hooks/useUploadPdf.ts frontend/src/hooks/useUploadPdf.test.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 commit -m "Web: Upload a PDF can connect Google Drive first: the intent rides Google's return address, the upload opens once Drive reads connected, and a cancelled or failed connect never sends the person back to Google on its own (#1019)" -m "<the session's trailer>"`

---

### Task 7: Upload a PDF always shows

**Files:**
- Modify: `frontend/src/App.tsx` (`openAddChart` and `handleUploadPdf` at 1078-1080; the `/` route's `catalogPane`)
- Modify: `frontend/src/components/CatalogSection.tsx` (the Upload button in `actions`; the alert), `frontend/src/components/CatalogSection.test.tsx`
- Modify: `frontend/src/content/home.json`
- Modify: `frontend/src/contexts/StorageContext.tsx:40-49`, `:65` (the e2e seed)
- Modify: `frontend/e2e/drive-upload.spec.ts`, `frontend/playwright.config.ts`

**Interfaces:**
- Consumes: `useUploadPdf` (Task 6).
- Produces:

```ts
// CatalogSectionProps: onUploadPdf's doc becomes "Absent hides Upload a PDF (a build without Drive, #1019)." Add:
/** Drive is not connected: the button's title says it connects Google Drive first. Default false. */
uploadNeedsDrive?: boolean;
/** The connect Upload a PDF started failed before reaching Google: a line under the button says so. Default false. */
uploadFailed?: boolean;

// home.json, catalog: add
"upload": "Upload a PDF",
"uploadTitle": "Upload a PDF from this device to your own charts",
"uploadNeedsDriveTitle": "Connect Google Drive, then upload a PDF from this device to your own charts",
"uploadConnectFailed": "Couldn't reach Google Drive to connect it, so the upload didn't start. Try again."

// StorageContext's e2e seed gains `disconnected?: true`: the seam boots 'disconnected' and connect() flips it to 'connected'.
```

Mount site: App calls `useUploadPdf({ status: storage.status, connect: storage.connect, returnedFromConnect: driveOAuthResult.pendingUploadAfterConnect, consumeReturn: driveOAuthResult.consumeUploadAfterConnect, openDialog: openAddChart })` and passes `onUploadPdf`, `uploadNeedsDrive: needsDrive` and `uploadFailed: connectFailed` in the `/` route's `catalogPane`; `HomePage` spreads `catalogPane` into `CatalogSection` at both widths. The parent-level test is the e2e in Step 5 (the real App, the seam's connect).

- [ ] **Step 1: Write the failing `CatalogSection` tests**

- `it('Upload a PDF keeps its name; its title says when it connects Google Drive first')`: with `onUploadPdf`, the button named exactly `Upload a PDF` has `title` `uploadTitle`; with `uploadNeedsDrive: true` too, `uploadNeedsDriveTitle`.
- `it('a failed connect shows its line under the button, folded and unfolded')`: `uploadFailed: true` with `layout: 'section'`, `folded: true`: `getByRole('alert')` has text `uploadConnectFailed`; the same unfolded and in `layout: 'pane'`; without `uploadFailed`, no alert.

(Import the strings from `@/content/home.json` in the test.)

- [ ] **Step 2: Run them to see them fail**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test -- src/components/CatalogSection.test.tsx`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

- `CatalogSection.tsx`: the button's text and `title` come from `homeCopy.catalog` (`uploadNeedsDrive ? uploadNeedsDriveTitle : uploadTitle`); `const uploadAlert = uploadFailed ? <p role="alert" className="mb-3 text-sm text-danger">{homeCopy.catalog.uploadConnectFailed}</p> : null;` follows the actions row in `controls` and the folded row in the `'section'` layout.
- `home.json`: the four strings.
- `StorageContext.tsx`: `E2eSeed` gains `disconnected?: boolean`; the seam's initial status is `e2e?.reconnectNeeded ? 'error' : e2e?.disconnected ? 'disconnected' : 'connected'`; the comment at 63-64 gains the new seed.
- `App.tsx`: the comment above `openAddChart`: Upload a PDF on Home at every width; without Drive it connects first (#1019, ruled 11-27; `useUploadPdf`). `handleUploadPdf` goes; the hook call and the three `catalogPane` fields as in the mount site.

- [ ] **Step 4: Unit suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test`
Expected: all pass but the known failure. Then lint and types: clean. (`App.*.test.tsx` mock `useDriveOAuthResult` or `useStorage` in places: a missing `pendingUploadAfterConnect` reads as false; fix a mock only if its test fails, adding the two fields.)

- [ ] **Step 5: The e2e** (`drive-upload.spec.ts`)

A new top-level `test.describe('Upload a PDF without Google Drive connected (#1019)')` whose `beforeEach` seeds `{ charts: [], drafts: [], disconnected: true }`, aborts `https://e2e.local/**` with the comment from `home-wide.spec.ts`, and routes the catalog as the file's first describe does. Import `home.json`'s strings. For `width` of `[390, 1180]`:

```ts
test(`at ${width}, the button shows, connects Google Drive, then opens the upload dialog`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/');
  const upload = page.getByRole('region', { name: 'Catalog' }).getByRole('button', { name: copy.catalog.upload, exact: true });
  await expect(upload).toHaveAttribute('title', copy.catalog.uploadNeedsDriveTitle);
  await upload.click();
  await expect(page.getByLabel('PDF file')).toBeVisible();
  await expect(page.getByLabel('Title', { exact: true })).toBeVisible();
});
```
(At 390 a fresh device is folded, so this is the folded section's button.) The file's first describe also gets the `e2e.local` abort with its comment (WebKit runs the file now).

`playwright.config.ts`: the WebKit `testMatch` becomes `/barstock-(raster|print|slug-keep)|home-(launcher|wide|narrow|browse-address)|drive-upload/`; its comment adds "and Upload a PDF, which connects Drive first on the iPad too".

Run: `env PLAYWRIGHT_PORT=5186 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend run test:e2e -- e2e/drive-upload.spec.ts e2e/drive-reconnect.spec.ts e2e/home-narrow.spec.ts e2e/home-wide.spec.ts`
Expected: all pass.
Run: `env PW_WEBKIT=1 PLAYWRIGHT_PORT=5186 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend run test:e2e -- --project=webkit --workers=2 e2e/drive-upload.spec.ts`
Expected: all pass.

- [ ] **Step 6: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 add frontend/src/App.tsx frontend/src/components/CatalogSection.tsx frontend/src/components/CatalogSection.test.tsx frontend/src/content/home.json frontend/src/contexts/StorageContext.tsx frontend/e2e/drive-upload.spec.ts frontend/playwright.config.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 commit -m "Web: Upload a PDF shows on Home whether or not Google Drive is connected; without it, the tap connects Drive and then opens the upload, and says so in the button's description (#1019)" -m "<the session's trailer>"`

---

### Task 8: Delete what only the Browse page used

**Files:**
- Modify: `frontend/src/components/CatalogSection.tsx`, `frontend/src/components/CatalogSection.test.tsx`
- Delete: `frontend/src/components/SearchBar.tsx`, `frontend/src/components/SearchBar.test.tsx`
- Modify: `frontend/src/styles/rawColorAllowlist.json` (the `SearchBar.tsx` line)
- Modify: `frontend/src/components/AlphabetSidebar.tsx`
- Modify: `frontend/src/components/SongList.tsx`, `frontend/src/components/SongList.test.tsx`
- Modify: `frontend/src/components/HomePage.tsx` (the `catalogPane` type and the `CatalogSection` call)
- Modify: `frontend/src/components/browseNavigationLogic.ts:1-5` (comment), `frontend/src/components/catalogScrollLogic.ts:1-10` (comments)

**Interfaces:**
- Produces:

```ts
// CatalogSectionProps: `onEnterPress` and `showSearch` go; `layout` is required:
/** 'pane': wide Home's right pane (a box that scrolls; the rail and bubble inside it). 'section': narrow Home's Browse
 *  section (scrolls with the page, #root; controls pinned under the nav, the rail under them). */
layout: 'pane' | 'section';
// AlphabetSidebarProps.placement: required, 'pane' | 'section'.
// SongListProps: `columns` goes; the grid is always `grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-2`.
// HomePageProps.catalogPane: Omit<CatalogSectionProps, 'layout' | 'folded'> & { onEnterPress: () => boolean }
```

- [ ] **Step 1: Change the tests first**

`CatalogSection.test.tsx`: `props()` drops `onEnterPress` and adds `layout: 'section'`; delete `'hides its own search box when showSearch is false'` and `'in the page layout the A–Z rail is fixed to the viewport'`; `'the box reads the typed query; the A–Z rail reads the shown one'` becomes `'the A–Z rail reads the shown query, not the typed one'` (the two rail assertions only); the folded test loses its last line and comment (no search box exists); the columns test becomes `'the list draws in columns that fit its own width, in the pane and the section'` (the `for` over both layouts, no page half); add `it('draws no search box of its own (Home's box drives it)')`: `queryByRole('textbox')` is null for both layouts.
`SongList.test.tsx`: the columns test becomes `'#1019: columns fit the list's own width'`: the grid's class contains `grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]` and not `md:grid-cols-2`; no `columns` prop anywhere in the file.

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test -- src/components/CatalogSection.test.tsx src/components/SongList.test.tsx`
Expected: FAIL only where the old default still draws the search box or the screen's columns.

- [ ] **Step 2: Delete**

- `CatalogSection.tsx`: remove the `SearchBar` import, `onEnterPress`, `showSearch`, the search half of the controls' first row (the row keeps `actions`), the final page-layout `return`, and the `'viewport'` arms (`columns`, the rail's placement is `layout === 'pane' ? 'pane' : 'section'`); `layout` has no default; the component doc lists two layouts.
- `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 rm frontend/src/components/SearchBar.tsx frontend/src/components/SearchBar.test.tsx`; delete `"frontend/src/components/SearchBar.tsx": 1,` from `rawColorAllowlist.json`.
- `AlphabetSidebar.tsx`: `placement` required, `'pane' | 'section'`; the rail's classes `placement === 'section' ? 'absolute right-0 top-full mt-2' : 'absolute right-1 top-1/2 -translate-y-1/2'`; the bubble `absolute` for `'pane'`, `fixed` and portalled for `'section'` (Step 0's); the rail comment's "under Browse's 12% photo wash" becomes "under the route photos' 12% wash (there is none on Home now; the opaque rail stays)".
- `SongList.tsx`: remove `columns` and its doc; one grid class string.
- `HomePage.tsx`: the `catalogPane` type above; `const { onEnterPress: onCatalogEnter, ...catalogSection } = catalogPane;` (the key handler calls `onCatalogEnter()`), `<CatalogSection {...catalogSection} …/>` without `showSearch`.
- Comments: `browseNavigationLogic.ts`'s header names Home's box, not Browse's `SearchBar`; `catalogScrollLogic.ts`'s header and `CatalogScrollRoot` doc: the list scrolls in `#root` on narrow Home and in the pane on wide Home; `'window'` is the no-root fallback.

- [ ] **Step 3: Nothing else names them**

Run: `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 grep -n -E "SearchBar|songToOpenOnSearchSubmit|handleBrowseEnter|showSearch|browse-bg|= 'viewport'|'viewport' [|]|columns=" -- frontend/src frontend/e2e`
Expected: no output.

- [ ] **Step 4: Suite, lint, types**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend test`
Expected: all pass but the known failure (`rawColorGuard.test.ts` included: the allowlist lost exactly the deleted file's line). Then lint and types: clean.

- [ ] **Step 5: The Home specs still pass**

Run: `env PLAYWRIGHT_PORT=5186 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend run test:e2e -- e2e/home-wide.spec.ts e2e/home-narrow.spec.ts e2e/home-browse-address.spec.ts e2e/smoke.spec.ts e2e/tricky-titles.spec.ts`
Expected: all pass.

- [ ] **Step 6: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 add frontend/src/components/CatalogSection.tsx frontend/src/components/CatalogSection.test.tsx frontend/src/styles/rawColorAllowlist.json frontend/src/components/AlphabetSidebar.tsx frontend/src/components/SongList.tsx frontend/src/components/SongList.test.tsx frontend/src/components/HomePage.tsx frontend/src/components/browseNavigationLogic.ts frontend/src/components/catalogScrollLogic.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 commit -m "Web: delete the Browse page's own layout, search box, screen-wide A-Z strip and screen-sized columns, which nothing uses now that the catalog lives on Home (#1019)" -m "<the session's trailer>"`

---

### Task 9: Verification

No code changes. A failure goes back to the task that owns the code.

- [ ] **Step 1: The whole Edge suite**

Run: `env PLAYWRIGHT_PORT=5186 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend run test:e2e`
Expected: Task 1's baseline, minus `browse-search-return.spec.ts` (deleted), the `/browse` page-layout test and "Browse is still reachable from the nav", plus `home-browse-address.spec.ts` and the two Upload tests; no new failure. A spec that `goto('/browse')` and now fails on wide Home (a heading matched twice, a row behind the pane's scroll box) is fixed in the spec's selector, scoped to `getByRole('region', { name: 'Catalog' })`, and listed in the PR body.

- [ ] **Step 2: WebKit, the configured set**

Run: `env PW_WEBKIT=1 PLAYWRIGHT_PORT=5186 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p4/frontend run test:e2e -- --project=webkit --workers=2`
Expected: all pass (the three BarStock specs, the four Home specs and `drive-upload`).

- [ ] **Step 3: No Browse tab, anywhere**

Run: `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 grep -n -E "label: 'Browse'|to: '/browse'" -- frontend/src`
Expected: no output. (Step 1's `home-browse-address.spec.ts` checked the nav at 390, 820, 1180 and 1440.)

- [ ] **Step 4: The gates on the clean tree**

Run the full unit, lint and types commands. Expected: clean but the known failure. `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p4 status --short` prints nothing.

- [ ] **Step 5: The PR body's facts**

Record: the suite against the baseline; WebKit; the nineteen decisions in one line each; "What the code says that the spec does not"; the specs edited and why (one deleted, one new, thirteen edited: five for the address (`home-wide`, `home-launcher`, `direct-song-url`, `device-render-notice`, `drive-reconnect`), four for the nav (`nav-focus-ring`, `consent-gate`, `public-pages`, `readability-sweep`, plus `home-launcher`'s tab count), three BarStock specs for the WebKit abort, and `drive-upload` for Upload without Drive); "Seen, not fixed (for Phase 5)". By eye on the preview host (Nico), with the steps in full each time:

1. On a phone in Safari, open https://preview.musicforge.org/browse. Pass: the address bar shows https://preview.musicforge.org/ ; the Browse section is unfolded and its "Browse all N songs A–Z" bar sits right under the menu; the menu has five tabs and no Browse. Tap the Home tab. Pass: Home at the top, folded (a fresh device) or as you left it. Fail: the page stays at the top on /browse, or the bar sits under the menu.
2. On the same phone, unfold the section, scroll down and tap a song, then close the chart. Pass: back on Home with the section's bar under the menu. Type a title in the box, press Return, close the chart. Pass: Home at the top, the box empty, recents, setlists and bands back. Close each chart with the X, not a swipe back: a swipe back goes to the entry before the chart, which is the top of a plain Home.
3. On an iPad in landscape in Safari, open https://preview.musicforge.org/browse. Pass: Home's two panes, the caret in the search box, the address https://preview.musicforge.org/ .

After merge, on prod (the preview's staging backend answers Drive connect with 401), with an account that has never connected Google Drive (one that no other MusicForge account shares):

4. Open https://www.musicforge.org/ in Safari. Pass: "Upload a PDF" shows beside Spin. Tap it. Pass: Google asks for Drive access; agree; you come back to Home and the upload dialog is open. Fail: you come back with no dialog, or Google asks a second time.
5. Disconnect Google Drive in Settings, Library and storage. Tap Upload a PDF on Home again and cancel on Google's page. Pass: back on Home, the message "Google Drive connection was cancelled or could not be completed. Try connecting again.", no dialog.
