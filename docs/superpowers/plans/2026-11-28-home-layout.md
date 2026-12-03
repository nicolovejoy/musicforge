# Home and Browse merge, Phase 5: Home's layout (#1019) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Builders: Sonnet, one task each. Review: Opus, once per batch (Batch 1 = Tasks 2 and 3, Batch 2 = Tasks 4 to 6), then once over the whole branch before Task 7's PR facts.

**Goal:** Upload a PDF is an icon in the menu bar on every page; Spin sits beside Home's search box at every width; the box says "Search for a song"; wide Home puts the box and Spin over a 560 px, two-column catalog and gives the rest to the launcher; recents are a compact grid (title, composer, key); bands are one line.

**Architecture:** `TopNav` takes `onUploadPdf` and `uploadNeedsDrive` from App, which already runs `useUploadPdf`; the intent that hook keeps is live on any page the menu bar shows on, not only Home. A connect that fails shows an App-level alert banner. `HomePage` takes `onSpin` at the top level and draws Spin in its hero. Home's frame becomes three siblings (hero, launcher, catalog section) in one DOM order at every width; wide Home places them with CSS grid (hero top right, launcher left over both rows, catalog bottom right), so the box keeps its node across a rotation. `CatalogSection` loses Spin, Upload and `folded`.

**Tech Stack:** React 19, React Router 7.11, TypeScript 5.9, Tailwind 3 (`lg` = 1024 px, `sm` = 640 px, `max-sm:` variant), Vitest 4 (happy-dom), Playwright 1.65 (Edge locally, WebKit on demand).

**Spec:** `docs/superpowers/specs/2026-11-28-home-layout-and-lyrics-search-design.md` (rulings A to G bind; H is the lyrics plan). Plan of record: `docs/superpowers/specs/2026-11-27-home-browse-merge-design.md` (this is its Phase 5; "words and docs" moved to Phase 6).

**Web.** Branch `web/1019-phase-5-home-layout` in the worktree `/Users/nico/src/musicforge/.claude/worktrees/1019-p5`, stacked on `web/1019-phase-4-browse-address` (draft #1117). One PR, not merged by the builder. If Phase 4 gains commits before this starts, rebase this branch onto it first (Task 1).

## Decisions taken here (the controller will not be asked)

1. **One DOM shape at every width: `frame > [hero, launcher, section]`.** Wide places them by grid (`hero`: column 2, row 1; `launcher`: column 1, rows 1 to 2; `section`: column 2, row 2). Reason: the box keeps its element across the 1024 px switch, which `home-wide.spec.ts`'s rotation test pins (text and focus kept). Cost, on wide only: Tab from the box goes to Spin, then the left pane, then the catalog's controls. Narrow keeps reading order and focus order the same.
2. **The catalog column is a fixed 560 px** (`grid-cols-[minmax(0,1fr)_560px]`, `gap-x-6`). Reason: two list columns need 552 px of pane (2 × 16rem + `gap-2` + the `pr-8` rail gutter) and three need 816, so 560 is two at every wide width; a share of the screen would reach three again at 1920.
3. **Wide Home's `<main>` gets `max-w-[1440px]`** (utilities beat the `container` component class). Reason: the container caps the page at 1024 px from 1024 to 1279 px of screen, so iPad landscape (1180) would give the launcher 408 px; lifted, it gets 564, close to the mock's.
4. **Recents counts:** `RECENT_SONG_LIMIT` 9. Wide shows 8 (two across, four rows). Under 1024 px all 9 render, three across from 640 px; under 640 px one a row, and cards 6 to 9 are `max-sm:hidden` (five show). Reason: B's "about eight", G's three across and the mock's five on a phone, from one list, with CSS for the phone so a rotation does not re-render.
5. **Spin under 640 px is the dice alone**, `aria-label="Spin"` at every width, the tooltip as today ("Spin — pick a random song (s)"). Reason: the approved mock, and at 390 the placeholder fits only without the word. This reverses Phase 3's "the word at every width" (`CatalogSection.tsx:143-144`; `home-narrow.spec.ts:92-93`); For Nico 3 in the spec.
6. **Spin's button is as tall as the box** (`self-stretch`), the hero's row is `flex items-stretch gap-2.5`, and its strings move to `home.json` (`spin.label`, `spin.title`).
7. **Upload a PDF in the menu bar:** a `<button>` after `</nav>`, before the Return pill; `aria-label` "Upload a PDF", `title` as in Phase 4 (connected, or "Connect Google Drive, then…"); the classes of an idle tab plus `border border-line ml-1` (a new `navActionClass()` in `topNavLayoutLogic.ts`). Icon `PiUploadSimpleBold text-lg`. Reason: an action, not a place, so not in `<nav>`; the same 44 px target as the tabs.
8. **Upload's strings move to a new `frontend/src/content/nav.json`** (`upload.label`, `upload.title`, `upload.needsDriveTitle`, `upload.connectFailed`, `upload.dismiss`). Reason: they belong to the menu bar on every page now, not to Home's catalog.
9. **The pending upload intent is live on any page the menu bar shows on:** `uploadIntentLive({ chartOpen, chartLoading, editorOpen })` drops the `pathname === '/'` test and adds `!editorOpen` (the SongForge editor hides the bar, `App.tsx:1301`); `useUploadPdf`'s `onHome` input is renamed `live`. A pending intent survives a move between two such pages. Reason: the button is on every page and the dialog is App's (`App.tsx:1727`), so "Home only" would drop a tap made on Setlists. `uploadReturnPath(window.location)` already returns Google to the page tapped, and the backend takes any same-origin path (Phase 4, decision 12).
10. **A failed connect is an alert banner at the top of `<main>`,** right after the Drive OAuth error banner (`App.tsx:1334-1339`), the same classes, with a dismiss button. `useUploadPdf` gains `dismissConnectFailed`. A new tap clears it, as today. Reason: a line under a menu-bar icon has nowhere to sit.
11. **The e2e seam gets `connectFails: true`**: the seed's `connect()` rejects (`StorageContext.tsx:115`). Reason: the banner is App's, so its test is at the parent (the real App, e2e).
12. **`CatalogSection`'s `folded` goes;** `HomePage` mounts `CatalogSection` only when `wide || view.listShown`. Reason: folded, the section drew only Spin and Upload, and both left it.
13. **`HomePage` takes `onSpin` at the top level,** out of `catalogPane`. App passes `onSpin={handleSpin}` on `HomeRoute`, whose props spread into `HomePage` (`routes/HomeRoute.tsx:41`). Reason: Spin is the hero's now.
14. **Bands line:** `<section aria-labelledby="home-bands-heading">` with the `h2` "Bands" (eyebrow style), the names as plain text joined by " · " and truncated to one line, and a small link at the end: "Manage bands" with bands, "Start or join a band" without (both existing strings in `home.json`). Reason: B; names as text, since every card opened the same sheet as the link.
15. **Setlists on wide:** `grid-cols-[repeat(auto-fill,minmax(12rem,1fr))]` (two to four across as the pane widens). Narrow keeps today's classes. Reason: the mock's three on a 1280 screen without crowding the 408 px pane.
16. **The empty-state line** becomes "Search for a song to open it. Songs you open show up here." in `home.json` (`empty`). Reason: "Search above" is wrong on wide, where the box is on the right.
17. **On wide, the left pane's first block has no top margin,** so the recents heading is level with the eyebrow on the right.
18. **Recent card:** a row: title (one line, truncated) over composer (one line, truncated), the key on the right with the octave mark as today (`+1 oct` in `text-pref`); `px-3.5 py-2.5`, the shared card border and fill. Reason: C, and the mock's row.
19. **`formatRecentTime` and its tests are deleted:** only the dropped tempo line used it.
20. **The mock's two-row phone nav is not taken:** one row fits (the spec's arithmetic; Task 2 measures it).

## What the code says that the spec does not

- **The intent was Home-only:** `uploadIntentLive` tests `pathname === '/'` (`frontend/src/storage/uploadAfterConnectLogic.ts:56-60`) and `useUploadPdf` drops a pending intent off Home (`frontend/src/hooks/useUploadPdf.ts:73-79`). F on every page needs decision 9.
- **`drive-upload.spec.ts:72-86` pins a visible text label** on Upload ("The regression is the text being hidden on touch screens"). F's icon reverses it; the name and tooltip carry the meaning.
- **"Three columns to two" is only true from 1280 px:** at 1024 to 1279 the pane is 568 px and the list is already two columns.
- **`RECENT_SONG_LIMIT` is 6** (`frontend/src/components/homeLogic.ts:17`).
- **Today the hero sits inside the launcher pane** (`HomePage.tsx:532-535`); the move to the right column on wide is why decision 1 is needed.
- **`HomePage.rerender.test.tsx:44`** passes `onSpin` in `catalogPane`; it moves with decision 13.

## Global Constraints

- Web only. Visible change: the menu bar's Upload icon on every page; Spin beside the box; the placeholder; wide Home's columns; the recents grid and cards; the Bands line; the folded section is the bar alone.
- Pure logic in `*Logic.ts` with Vitest tests; components are thin shells.
- No new inline reader-facing strings: `home.json` and `nav.json`. Strings this plan moves go with it; Home's other inline strings stay (spec, "Not in scope").
- Nothing here floats over a chart: the translucent-chrome rule does not apply. The PDF and BarStock viewers are not touched. The accessible names "Chart Options" and "Chart Viewing Options" are not touched.
- No raw palette colours (`src/styles/rawColorGuard.test.ts`; `rawColorAllowlist.json` only shrinks). Use the tokens the files already use (`border-line`, `text-ink-dim`, `bg-surface`, `text-danger`, `border-danger-line`, `bg-danger-tint`).
- A moved callback names its mount site and its test is at the parent (Mount sites below).
- File tools for files, absolute paths, never `cd` in Bash; one literal command per Bash call, no shell variables or loops.
- Commands (npm sets the script's cwd to `frontend/`):
  - unit: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend test -- <args>`
  - lint: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend run lint`
  - types: `/Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend/node_modules/.bin/tsc -b /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend`
- e2e: headless only, Edge locally (the `chromium` project uses `channel: 'msedge'`). This worktree uses port **5187** (`env PLAYWRIGHT_PORT=5187`; 5180 is the main checkout's, 5186 Phase 4's). Never `--headed`, `--ui`, `--debug` or `PWDEBUG`; no video; the config already sets local traces to `screenshots: false`. Never touch port 5173. WebKit: `env PW_WEBKIT=1 PLAYWRIGHT_PORT=5187 … -- --project=webkit --workers=2 <specs>`.
- e2e conventions: widths pinned per describe (`test.use({ viewport: { width, height: 900 } })`); page scroll is `#root.scrollTop`; every spec WebKit runs aborts `https://e2e.local/**` with the reason in a comment; position checks within 2 px; no fixed sleep in place of an assertion.
- The worktree has no `node_modules`: Task 1 runs `npm ci` in `frontend/` (a symlink breaks e2e).
- Edits inside `lilypond-data` are forbidden.
- Commits start "Web: ", end with the `Co-Authored-By:` trailer line the implementing session's attribution names (`<the session's trailer>` below stands for that whole line), and stage files by explicit path.
- Known failure on this laptop: `src/hooks/useIncludeStamp.import.test.tsx`.
- A test that renders `SongList` or `BrowseNewSetlist` needs `vi.mock('@/firebase', () => ({ db: {}, auth: {} }))` and the profile and `BrowseNewSetlist` mocks `HomePage.test.tsx:12-15` has.

## Mount sites

- **Upload a PDF.** Today: App runs `useUploadPdf` (`App.tsx:1065-1075`) and passes `onUploadPdf`, `uploadNeedsDrive`, `uploadFailed` in the `/` route's `catalogPane` (`App.tsx:1392-1394`); `HomePage` spreads `catalogPane` into `CatalogSection` (`HomePage.tsx:190`, `:539-546`), which draws the button (`CatalogSection.tsx:146-155`) and the alert (`:159-162`, `:193`, `:272`). After: App passes `onUploadPdf={handleUploadPdf}` and `uploadNeedsDrive={uploadNeedsDrive}` to `<TopNav>` (`App.tsx:1302-1308`), which draws the button; App draws `<UploadFailedBanner show={uploadFailed} onDismiss={dismissUploadFailed} />` in `<main>` after the OAuth banner. The three `catalogPane` fields go. The hook's tap opens App's `AddChartDialog` (`App.tsx:1727`) or starts the connect. Tested at the parent by `drive-upload.spec.ts` (the real App and the seam's `connect`).
- **Spin.** Today: App passes `catalogPane.onSpin: handleSpin` (`App.tsx:1391`); `HomePage` wraps it as `paneSpin` (leave the box, then spin; `HomePage.tsx:216-219`) and hands it to `CatalogSection`. After: App passes `onSpin={handleSpin}` on `HomeRoute`; `HomePage` wraps it the same way and draws the button in the hero. `handleSpin` and the `s` shortcut are unchanged. Tested at the parent by `HomePage.test.tsx` (the wrap) and `home-wide`/`home-narrow` e2e (the real App).

---

### Task 1: Setup and the baseline

No commit.

- [ ] **Step 1: The branch is on Phase 4's tip**

Run: `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 fetch origin`
Run: `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 log --oneline -1 origin/web/1019-phase-4-browse-address`
Run: `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 merge-base --is-ancestor origin/web/1019-phase-4-browse-address HEAD`
Expected: exit 0. If not, stop and ask the controller to rebase this branch onto Phase 4.

- [ ] **Step 2: Dependencies and the port**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend ci`
Run: `lsof -nP -iTCP:5187 -sTCP:LISTEN`
Expected: "added N packages"; no listener.

- [ ] **Step 3: Baseline**

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend test`
Run: `env PLAYWRIGHT_PORT=5187 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend run test:e2e`
Expected: write every failing or skipped test down here; Task 7 compares against this list.

---

### Task 2: Upload a PDF moves to the menu bar

**Files:**
- Create: `frontend/src/content/nav.json`
- Modify: `frontend/src/storage/uploadAfterConnectLogic.ts:56-60`, `frontend/src/storage/uploadAfterConnectLogic.test.ts:57-64`
- Modify: `frontend/src/hooks/useUploadPdf.ts`, `frontend/src/hooks/useUploadPdf.test.ts`
- Modify: `frontend/src/components/topNavLayoutLogic.ts`, `frontend/src/components/topNavLayoutLogic.test.ts`
- Modify: `frontend/src/components/TopNav.tsx`, `frontend/src/components/TopNav.test.tsx`
- Create: `frontend/src/components/UploadFailedBanner.tsx`, `frontend/src/components/UploadFailedBanner.test.tsx`
- Modify: `frontend/src/contexts/StorageContext.tsx:42`, `:63-66`, `:115`
- Modify: `frontend/src/App.tsx` (`:1065-1075`, `:1302-1308`, after `:1339`, `:1392-1394`)
- Modify: `frontend/src/components/CatalogSection.tsx` (`:2`, `:41-46`, `:88-90`, `:146-155`, `:159-162`, `:193`, `:271-272`), `frontend/src/components/CatalogSection.test.tsx` (`:39-82`)
- Modify: `frontend/src/content/home.json` (the four `catalog.upload*` lines go)
- Modify: `frontend/src/components/HomePage.test.tsx` (`:427-435`, `:480-496`: the Upload assertions)
- Modify: `frontend/src/e2e/TopNavHarness.tsx`, `frontend/e2e/nav-phone-width.spec.ts`, `frontend/e2e/drive-upload.spec.ts`, `frontend/e2e/home-launcher.spec.ts`, `frontend/e2e/home-wide.spec.ts:83`, `frontend/e2e/home-narrow.spec.ts:94`

**Interfaces:**

```ts
// content/nav.json
{ "upload": {
    "label": "Upload a PDF",
    "title": "Upload a PDF from this device to your own charts",
    "needsDriveTitle": "Connect Google Drive, then upload a PDF from this device to your own charts",
    "connectFailed": "Couldn't reach Google Drive to connect it, so the upload didn't start. Try again.",
    "dismiss": "Dismiss the upload message" } }

// storage/uploadAfterConnectLogic.ts
/** The intent may still act: the menu bar is up (not the SongForge editor), no chart is open and none is on its way. */
export function uploadIntentLive(x: { chartOpen: boolean; chartLoading: boolean; editorOpen: boolean }): boolean;

// hooks/useUploadPdf.ts: input `onHome` is renamed `live` (same meaning: not live drops a pending intent); output gains
/** Hide the failed-connect line until the next failure. */
dismissConnectFailed: () => void;

// topNavLayoutLogic.ts
/** Upload a PDF in the menu bar (#1019): an idle tab's target and colours, bordered to read as an action. */
export function navActionClass(): string; // `${navTabClass(false)} border border-line ml-1`

// TopNavProps gains
/** Upload a PDF (#1019): absent hides the button (a build with no Drive client). */
onUploadPdf?: () => void;
/** Drive is not connected: the tooltip says it connects Google Drive first. Default false. */
uploadNeedsDrive?: boolean;

// UploadFailedBanner.tsx
export function UploadFailedBanner(props: { show: boolean; onDismiss: () => void }): JSX.Element | null;

// StorageContext E2eSeed gains `connectFails?: boolean`: the seam's connect() rejects.
```

- [ ] **Step 1: Write the failing unit tests**

- `uploadAfterConnectLogic.test.ts`, the `uploadIntentLive` test becomes `'is live on any page with the menu bar, no chart open or loading'`: `{ chartOpen: false, chartLoading: false, editorOpen: false }` true; each of the three set true alone gives false.
- `useUploadPdf.test.ts`: every `onHome:` becomes `live:`; add `it('a failed connect can be dismissed; the next failure shows again')`: `connect` rejects; tap; flush; `connectFailed` true; `act(() => result.current.dismissConnectFailed())`: false; tap again, flush: true.
- `topNavLayoutLogic.test.ts`: `navActionClass()` contains `min-h-[44px]`, `border` and `border-line`, and not `bg-accent-tint` (it never reads as the current tab).
- `TopNav.test.tsx`, inside `describe('TopNav')`:
  - `it('draws Upload a PDF in the menu bar, outside the tabs, named and titled, and calls onUploadPdf (#1019)')`: render with `onUploadPdf={fn}`; `screen.getByRole('button', { name: navCopy.upload.label })` has `title` `navCopy.upload.title`; it is not inside `screen.getByRole('navigation')`; click calls `fn` once; its class contains `min-h-[44px]`.
  - `it('its tooltip says it connects Drive first when uploadNeedsDrive')`: title `navCopy.upload.needsDriveTitle`.
  - `it('no onUploadPdf, no button')`: `queryByRole('button', { name: navCopy.upload.label })` is null.
  - `it('the tab list is still five links')`: the existing five-tab test passes with `onUploadPdf` set (add the prop to it).
- `UploadFailedBanner.test.tsx` (happy-dom): `show` false renders nothing; `show` true renders `getByRole('alert')` with text `navCopy.upload.connectFailed` and a button named `navCopy.upload.dismiss` that calls `onDismiss`.
- `CatalogSection.test.tsx`: delete the three Upload tests (`:39-82`); add `it('draws no Upload a PDF of its own (it is in the menu bar, #1019)')`: `queryByRole('button', { name: /Upload a PDF/ })` is null in `layout: 'pane'` and `'section'`.
- `HomePage.test.tsx`: in `'a fresh device lands folded…'` (`:427`) and `'typing draws only the list…'` (`:480`) drop `onUploadPdf` from the overrides and every Upload assertion.

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend test -- src/storage/uploadAfterConnectLogic.test.ts src/hooks/useUploadPdf.test.ts src/components/topNavLayoutLogic.test.ts src/components/TopNav.test.tsx src/components/UploadFailedBanner.test.tsx src/components/CatalogSection.test.tsx`
Expected: the new and changed tests FAIL; the rest pass.

- [ ] **Step 2: Implement**

- `nav.json` as its interface. `home.json`: delete `upload`, `uploadTitle`, `uploadNeedsDriveTitle`, `uploadConnectFailed` from `catalog`.
- `uploadAfterConnectLogic.ts`: `return !x.chartOpen && !x.chartLoading && !x.editorOpen;`, its doc as the interface.
- `useUploadPdf.ts`: rename `onHome` to `live` in the input, its doc ("The menu bar is up with no chart open or on its way. Not live drops a pending intent, never pauses it: nothing opens by itself over a chart (#977)."), the destructure and the effect; add `const dismissConnectFailed = useCallback(() => setConnectFailed(false), []);` and return it. The header comment: Upload a PDF in the menu bar, on every page (#1019 Phase 5).
- `topNavLayoutLogic.ts`: `navActionClass` with a doc line.
- `TopNav.tsx`: the two props with their docs; after `</nav>` (`:86`) and before `{showReturn && …}`: `{onUploadPdf && (<button type="button" onClick={onUploadPdf} className={navActionClass()} aria-label={navCopy.upload.label} title={uploadNeedsDrive ? navCopy.upload.needsDriveTitle : navCopy.upload.title}><PiUploadSimpleBold className="text-lg" /></button>)}`; import `PiUploadSimpleBold` and `navCopy from '@/content/nav.json'`. The sizing comment (`:33-41`) gains: "Upload a PDF sits after the tabs and takes back the width Browse freed (#1019 Phase 5); `nav-phone-width.spec.ts` measures it."
- `UploadFailedBanner.tsx`: `if (!show) return null;` else the same element as App's OAuth banner (`App.tsx:1335-1338`): `<div role="alert" className="mb-4 flex items-center gap-3 border border-danger-line bg-danger-tint px-4 py-2.5 text-sm text-ink print:hidden"><span className="flex-1">{navCopy.upload.connectFailed}</span><button type="button" onClick={onDismiss} aria-label={navCopy.upload.dismiss}>×</button></div>`.
- `StorageContext.tsx`: `E2eSeed` gains `connectFails?: boolean`; the seam's connect becomes `if (e2e) { if (e2e.connectFails) throw new Error('e2e: Drive connect failed'); setStatus('connected'); return; }`; the comment at `:63-65` names the new seed.
- `App.tsx`:
  - the hook call: `live: uploadIntentLive({ chartOpen, chartLoading: songViewer.isLoadingFromRoute || spinOverlay !== null, editorOpen: isSongwriterEditing })` and destructure `dismissConnectFailed: dismissUploadFailed`. `isSongwriterEditing` is declared at `:1078`, after the hook: move its two lines (`:1077-1078`) above the hook call.
  - the comment above `openAddChart` (`:1065-1066`): Upload a PDF is in the menu bar on every page (#1019 Phase 5); without Drive it connects first.
  - `<TopNav … onUploadPdf={handleUploadPdf} uploadNeedsDrive={uploadNeedsDrive} />`.
  - after the OAuth banner: `<UploadFailedBanner show={uploadFailed} onDismiss={dismissUploadFailed} />`.
  - delete `onUploadPdf`, `uploadNeedsDrive`, `uploadFailed` from `catalogPane`.
- `CatalogSection.tsx`: delete the Upload button from `actions`, `uploadAlert` and its two uses, the three props and their docs, the `PiUploadSimpleFill` import. (Spin stays until Task 3.) The component doc: Spin and the list; Upload a PDF is the menu bar's.

- [ ] **Step 3: Tests, suite, lint, types**

Run the Step 1 command: PASS. Then the full unit, lint and types commands: clean but the known failure.

- [ ] **Step 4: The e2e**

- `TopNavHarness.tsx`: pass `onUploadPdf={() => {}}` in every state, with the comment "Upload a PDF is in the bar on every page of a configured build (#1019), so every state is measured with it."
- `nav-phone-width.spec.ts`: in `'plain nav fits in the full app'` and the harness loop, `await expect(page.getByRole('button', { name: 'Upload a PDF', exact: true })).toBeVisible();` before `expectNoOverflow`. The full-app test needs the Drive seed for the button: add `await page.addInitScript(() => localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] })));` with a comment.
- `home-launcher.spec.ts` `'every nav tab fits a 390px phone…'`: seed the Drive store as above; after the geometry check, the header's Upload button's `boundingBox` right edge is at most 390 and its height at least 44.
- `home-wide.spec.ts:83` and `home-narrow.spec.ts:94`: the Upload line becomes `await expect(page.locator('header').getByRole('button', { name: 'Upload a PDF', exact: true })).toBeVisible();` and add `await expect(catalogPane(page).getByRole('button', { name: /Upload a PDF/ })).toHaveCount(0);` (`section(page)` in the narrow file). Their header comments' "Spin and Upload a PDF" (narrow `:9`) read "Spin" until Task 3.
- `drive-upload.spec.ts`:
  - the `copy` reader reads `../src/content/nav.json` as `{ upload: { label: string; needsDriveTitle: string; connectFailed: string; dismiss: string } }`; the header comment's "Browse's "Upload a PDF" button" becomes "the menu bar's Upload a PDF".
  - `const upload = (page: Page) => page.locator('header').getByRole('button', { name: copy.upload.label, exact: true });` (import `type Page`).
  - `:72-86` becomes `'Upload a PDF is an icon in the menu bar on a 375px phone: named, inside the screen, a 44 px target, and it opens the upload dialog'`: `goto('/')`; `upload(page)` visible; its box inside 0 to 375 and height at least 44; `document.documentElement.scrollWidth` at most 375; click; the dialog's `PDF file` and `Title` labels visible.
  - the other `getByRole('button', { name: /Upload a PDF/ })` calls in the first describe become `upload(page)`.
  - the without-Drive describe: its `for` test uses `upload(page)` and `copy.upload.needsDriveTitle`; add `test('on Setlists too: the tap connects Drive, then opens the upload dialog there')`: `goto('/setlists')`, `upload(page).click()`, the dialog's `PDF file` visible, `toHaveURL(/\/setlists$/)`.
  - add `test('back from Google on Setlists, the upload dialog opens there and the URL is clean')`: the connected seed as in `:203-205`; `goto('/setlists?drive=connected&afterConnect=upload-pdf')`; `PDF file` visible; `toHaveURL(/\/setlists$/)`.
  - add a describe `'Upload a PDF whose connect fails before Google (#1019)'`: seed `{ charts: [], drafts: [], disconnected: true, connectFails: true }`, the abort and catalog routes as the without-Drive describe; `goto('/history')`; click `upload(page)`; `page.getByRole('alert').filter({ hasText: copy.upload.connectFailed })` visible; `PDF file` count 0; click the button named `copy.upload.dismiss`: the alert count 0.

Run: `env PLAYWRIGHT_PORT=5187 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend run test:e2e -- e2e/drive-upload.spec.ts e2e/nav-phone-width.spec.ts e2e/home-launcher.spec.ts e2e/home-wide.spec.ts e2e/home-narrow.spec.ts e2e/drive-reconnect.spec.ts e2e/nav-focus-ring.spec.ts`
Expected: all pass. If `nav-phone-width` overflows at 375 in a state, stop and report the logged widths to the controller (the spec's arithmetic said it fits); do not shrink the tabs on your own.
Run: `env PW_WEBKIT=1 PLAYWRIGHT_PORT=5187 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend run test:e2e -- --project=webkit --workers=2 e2e/drive-upload.spec.ts`
Expected: all pass.

- [ ] **Step 5: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 add frontend/src/content/nav.json frontend/src/content/home.json frontend/src/storage/uploadAfterConnectLogic.ts frontend/src/storage/uploadAfterConnectLogic.test.ts frontend/src/hooks/useUploadPdf.ts frontend/src/hooks/useUploadPdf.test.ts frontend/src/components/topNavLayoutLogic.ts frontend/src/components/topNavLayoutLogic.test.ts frontend/src/components/TopNav.tsx frontend/src/components/TopNav.test.tsx frontend/src/components/UploadFailedBanner.tsx frontend/src/components/UploadFailedBanner.test.tsx frontend/src/contexts/StorageContext.tsx frontend/src/App.tsx frontend/src/components/CatalogSection.tsx frontend/src/components/CatalogSection.test.tsx frontend/src/components/HomePage.test.tsx frontend/src/e2e/TopNavHarness.tsx frontend/e2e/nav-phone-width.spec.ts frontend/e2e/drive-upload.spec.ts frontend/e2e/home-launcher.spec.ts frontend/e2e/home-wide.spec.ts frontend/e2e/home-narrow.spec.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 commit -m "Web: Upload a PDF is an icon in the menu bar on every page, connects Google Drive first as before, and says so in a banner when the connect cannot start (#1019)" -m "<the session's trailer>"`

---

### Task 3: Spin beside the box at every width, and the placeholder

**Files:**
- Modify: `frontend/src/content/home.json` (`search.placeholder`, `spin.label`, `spin.title`)
- Modify: `frontend/src/components/HomePage.tsx` (props `:54-89`; `:190-219`; the hero `:279-318`; the section `:537-547`), `frontend/src/components/HomePage.test.tsx`, `frontend/src/components/HomePage.rerender.test.tsx:44`
- Modify: `frontend/src/components/CatalogSection.tsx` (`actions`, `onSpin`, `folded`, `DiceIcon` import, the `controls` actions row `:190-192`, the folded branch `:267-274`), `frontend/src/components/CatalogSection.test.tsx`
- Modify: `frontend/src/components/homeCatalogFoldLogic.ts` (the `resultsOnlyControls` and `listShown` docs)
- Modify: `frontend/src/App.tsx` (`:1362-1373` gains `onSpin`; `:1391` goes)
- Modify: `frontend/e2e/home-wide.spec.ts`, `frontend/e2e/home-narrow.spec.ts`

**Interfaces:**

```ts
// home.json: "search": { "hint": "Type to filter", "placeholder": "Search for a song" },
//            "spin": { "label": "Spin", "title": "Spin — pick a random song (s)" }

// HomePageProps gains (and catalogPane's type no longer carries it, since CatalogSectionProps drops it):
/** Spin (#1019 Phase 5): beside the box at every width. HomePage leaves the box first, then calls this. */
onSpin: () => void;
// CatalogSectionProps: onSpin and folded go.
```

- [ ] **Step 1: Write the failing tests**

`HomePage.test.tsx`:
- `pane()` (`:58-65`) drops `onSpin`; `homeProps()` gains `onSpin: vi.fn()`.
- Replace `'Spin is in the catalog section, once'` (`:254`), `'Spin and the catalog live in the pane…'` (`:399`) and the narrow `'Spin'` case (`:678`) with, in a `describe('Spin beside the box (#1019 Phase 5)')` run at both widths (`for (const wide of [false, true])`, `screenIsWide(wide)`):
  - `it('one Spin, beside the box, outside the Catalog region; a tap leaves the box and spins')`: `screen.getAllByRole('button', { name: 'Spin' })` has length 1; it is not inside `screen.getByRole('region', { name: 'Catalog' })`; it shares a parent with the box's wrapper (`searchField().closest('[data-testid="home-search-row"]')` contains it); click: `onSpin` once and `document.activeElement` is not `searchField()`.
  - `it('stays while something is typed')`: `catalogPane: pane({ searchQuery: 'autumn' })`: the Spin button is present.
  - `it('has the tooltip and the name Spin')`: `title` is `homeCopy.spin.title`; `aria-label` `homeCopy.spin.label`.
- `it('the box says Search for a song')`: `searchField().getAttribute('placeholder')` is `homeCopy.search.placeholder`.
- The folded tests (`:427`, `:606`): Spin is not in the region; the region holds the bar and no `[data-catalog-layout]` element.
- `'Spin and a recents card do not touch the query'` (`:573`) clicks `screen.getByRole('button', { name: 'Spin' })`.
- Every other `getByTitle('Spin — pick a random song (s)')` in the file becomes `getByRole('button', { name: 'Spin' })`.

`HomePage.rerender.test.tsx:44`: `onSpin` moves from the `catalogPane` object to the top-level props.

`CatalogSection.test.tsx`: `props()` drops `onSpin`; delete `'Spin calls onSpin'` (`:92`), the three Spin-label tests (`:242-258`) and the folded test (`:136-155`); `'typing before the list mounts (folded and resultsOnly)…'` (`:213`) is deleted with `folded`; `'draws the list alone: no Spin, Upload, Sort…'` (`:192`) keeps its Sort, rail and pinned-block assertions; add `it('draws no Spin of its own (it is beside Home's box, #1019)')`: no button named `Spin` in either layout.

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend test -- src/components/HomePage.test.tsx src/components/HomePage.rerender.test.tsx src/components/CatalogSection.test.tsx`
Expected: the new and changed tests FAIL.

- [ ] **Step 2: Implement**

- `home.json`: the three strings.
- `HomePage.tsx`:
  - the `onSpin` prop and its doc; `paneSpin` becomes `spin` over the new prop (`const spin = useCallback(() => { leaveBox(); onSpin(); }, [leaveBox, onSpin]);`); the `catalogPane.onSpin` line (`:193`) goes.
  - the hero: the box's wrapper and a Spin button share a row `<div data-testid="home-search-row" className="flex items-stretch gap-2.5">`: the box wrapper takes `min-w-0 flex-1`; Spin is `<button type="button" onClick={spin} aria-label={homeCopy.spin.label} title={homeCopy.spin.title} className="flex shrink-0 items-center justify-center gap-2 rounded-md border-2 border-line-strong bg-surface px-4 text-ink-muted transition-colors hover:border-accent-line hover:text-accent"><DiceIcon className="h-5 w-5" /><span className="text-[15px] font-medium max-sm:hidden">{homeCopy.spin.label}</span></button>`.
  - the input's `placeholder={homeCopy.search.placeholder}`.
  - the section: `{(wide || view.listShown) && <CatalogSection … />}` without `onSpin` and `folded`.
  - the header comment (`:42-48`): Spin beside the box at every width; the folded section is its bar alone.
- `CatalogSection.tsx`: delete `actions`, the `max-w-md` row in `controls`, `onSpin`, `folded` and its doc and branch, `DiceIcon`; `resultsOnly`'s doc loses "no Spin, Upload". The 'section' layout's root keeps `data-catalog-layout="section"`.
- `homeCatalogFoldLogic.ts`: `listShown`'s doc reads "The section's body mounts (the filter, sort, list and rail); folded, the bar is all there is"; `resultsOnlyControls`' doc drops "No Spin, Upload".
- `App.tsx`: `onSpin={handleSpin}` on `<HomeRoute>`; `onSpin: handleSpin` leaves `catalogPane`.

- [ ] **Step 3: Tests, suite, lint, types**

Run the Step 1 command: PASS. Then the full unit, lint and types commands.

- [ ] **Step 4: The e2e**

A shared helper in each of `home-wide.spec.ts` and `home-narrow.spec.ts`:

```ts
const spin = (page: Page) => page.getByRole('button', { name: 'Spin', exact: true });
/** Spin sits in the box's row: its vertical middle inside the box's top and bottom. */
async function expectSpinBesideBox(page: Page) {
  const box = (await page.getByLabel('Search the catalog').locator('xpath=ancestor::*[@data-testid="home-search-row"]').boundingBox())!;
  const s = (await spin(page).boundingBox())!;
  expect(s.y + s.height / 2).toBeGreaterThanOrEqual(box.y);
  expect(s.y + s.height / 2).toBeLessThanOrEqual(box.y + box.height);
}
```

- `home-wide.spec.ts`: in the first test, the two `pane.getByTitle('Spin…')` lines become `await expect(spin(page)).toHaveCount(1); await expect(pane.getByRole('button', { name: 'Spin' })).toHaveCount(0); await expectSpinBesideBox(page);`. `'Spin opens a song…'` clicks `spin(page)`.
- `home-narrow.spec.ts`: the first test (`:85-99`) is renamed `'a fresh device lands with the Browse section folded to its bar: Spin beside the box, no rows'`; its Spin lines become `expectSpinBesideBox(page)`, `spin(page)` count 1 and `section(page).getByRole('button', { name: 'Spin' })` count 0; the word: at 390 `spin(page).getByText('Spin', { exact: true })` is hidden, at 820 visible (`if (width < 640) … else …`); the line `:97` goes. `'typing puts the first row right under the box…'` (`:154`): `spin(page)` stays visible. `'Spin opens a song from the folded section…'` (`:203`) is renamed `'Spin beside the box opens a song, and closing returns to Home'` and clicks `spin(page)`. Add, in the width loop, `test('the box says Search for a song')`: `toHaveAttribute('placeholder', 'Search for a song')`. Header comment (`:9`): "folded on a fresh device (the bar alone, no rows)…; Spin sits beside the box".

Run: `env PLAYWRIGHT_PORT=5187 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend run test:e2e -- e2e/home-wide.spec.ts e2e/home-narrow.spec.ts e2e/home-browse-address.spec.ts e2e/home-launcher.spec.ts e2e/smoke.spec.ts e2e/studio-ground.spec.ts`
Expected: all pass (the rotation test unedited).

- [ ] **Step 5: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 add frontend/src/content/home.json frontend/src/components/HomePage.tsx frontend/src/components/HomePage.test.tsx frontend/src/components/HomePage.rerender.test.tsx frontend/src/components/CatalogSection.tsx frontend/src/components/CatalogSection.test.tsx frontend/src/components/homeCatalogFoldLogic.ts frontend/src/App.tsx frontend/e2e/home-wide.spec.ts frontend/e2e/home-narrow.spec.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 commit -m "Web: Spin sits beside Home's search box at every width, the box says Search for a song, and the folded Browse section is its bar alone (#1019)" -m "<the session's trailer>"`

**Batch 1 review (Opus):** Tasks 2 and 3. Focus: Review Focus 1, 2 and 5.

---

### Task 4: Wide Home: the box over a 560 px, two-column catalog

**Files:**
- Modify: `frontend/src/components/HomePage.tsx` (`WIDE_FRAME`, `WIDE_LAUNCHER` `:91-97`; the return `:528-549`)
- Create: `frontend/src/components/homeFrameLogic.ts`, `frontend/src/components/homeFrameLogic.test.ts`
- Modify: `frontend/src/components/HomePage.test.tsx` (`'puts the launcher and the catalog pane side by side…'`, `:267`)
- Modify: `frontend/src/App.tsx:1327`
- Modify: `frontend/e2e/home-wide.spec.ts`

**Interfaces:**

```ts
// homeFrameLogic.ts: the class strings of Home's three frame parts, one place for both widths (#1019 Phase 5).
export const WIDE_CATALOG_PX = 560;
export interface HomeFrameClasses { frame: string; hero: string; launcher: string; section: string }
/** Wide: a grid, the launcher `minmax(0,1fr)` left over both rows, the hero then the catalog in a 560 px column.
 *  Narrow: one column in DOM order (hero, launcher, section), as today. `typing` is narrow's launcherHidden. */
export function homeFrameClasses(input: { wide: boolean; typing: boolean }): HomeFrameClasses;
```

Wide values: `frame` `relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_560px] grid-rows-[auto_minmax(0,1fr)] gap-x-6 pt-8`; `hero` `col-start-2 row-start-1 p-1 pb-4`; `launcher` `col-start-1 row-span-2 row-start-1 scrollbar-thin min-h-0 overflow-y-auto p-1 pb-16`; `section` `col-start-2 row-start-2 min-h-0`. Narrow: `frame` today's `NARROW_FRAME`; `hero` and `launcher` `''`; `section` `mt-4` when typing, else `mt-10 md:mt-12`.

- [ ] **Step 1: Write the failing tests**

- `homeFrameLogic.test.ts` (node): wide `frame` contains `grid-cols-[minmax(0,1fr)_560px]` and `grid-rows-[auto_minmax(0,1fr)]`; `hero` `col-start-2 row-start-1`; `launcher` `col-start-1 row-span-2` and `overflow-y-auto`; `section` `col-start-2 row-start-2`; narrow `frame` contains `max-w-[1072px]` and no `grid`; narrow `section` is `mt-4` typing and `mt-10 md:mt-12` not; `WIDE_CATALOG_PX` is 560 and appears in the wide frame's class.
- `HomePage.test.tsx`, the wide side-by-side test becomes `'wide: the hero and the catalog in the right column, the launcher on the left, the box one element in DOM order hero, launcher, catalog'`: the frame's three children in order are `[data-testid="home-hero"]`, `[data-testid="home-launcher-pane"]` and `#home-catalog-pane`; the box is inside the first; the Catalog region does not contain the box; rerender narrow (`screenIsWide(false)` and rerender): the same three children in the same order and `searchField()` is the same node as before.

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend test -- src/components/homeFrameLogic.test.ts src/components/HomePage.test.tsx`
Expected: FAIL.

- [ ] **Step 2: Implement**

- `homeFrameLogic.ts` as its interface; header comment: decisions 1 and 2 (one DOM shape across the switch; 560 px holds exactly two list columns).
- `HomePage.tsx`: `WIDE_FRAME`, `WIDE_LAUNCHER` and `NARROW_FRAME` go to the logic file; `const frame = homeFrameClasses({ wide, typing: launcherHidden });` the return becomes `<div className={frame.frame}><div data-testid="home-hero" className={frame.hero}>{hero}</div><div ref={launcherRef} data-testid="home-launcher-pane" className={frame.launcher}>{below}</div><section ref={sectionRef} id="home-catalog-pane" aria-label={homeCopy.catalog.paneLabel} className={frame.section}>…</section></div>`; delete the `pt-1` comment (the hero now carries the glow room on wide); the `relative` comment stays on the frame.
- On wide the left pane's first block has no top margin (decision 17): the live session rows take `lg:first:mt-0`, and each section in `home-launcher-sections` takes `lg:first:mt-0` when no live row precedes it (pass `sessions.length === 0` into the class).
- `useCatalogReveal` (narrow only) still observes `launcherRef`; on narrow the hero is above the launcher and never changes size, so nothing more is needed.
- `App.tsx:1327`: `${wideHome ? 'flex h-[100dvh] max-w-[1440px] flex-col' : ''}` and the comment above it (`:1323-1326`) gains: "Wide Home also lifts the container's width cap to 1440 px, so an iPad in landscape gets its full width (#1019 Phase 5)."

- [ ] **Step 3: Tests, suite, lint, types**

Run the Step 1 command: PASS. Then full unit, lint and types.

- [ ] **Step 4: The e2e** (`home-wide.spec.ts`, in the 1180/1440 describe)

- `test('the box and Spin head the catalog column, which is 560 px wide, and the launcher has the rest')`: `installMocks(page)`; `goto('/')`; the hero (`page.getByTestId('home-hero')`) box: its `x` within 2 px of the Catalog region's `x`, its bottom at most the region's top; the region's width within 1 px of 560; the launcher pane's width at least 560 (564 at 1180, 824 at 1440) and its right edge left of the region's `x`.
- `test('the list draws two columns')`: `installMocks(page, MANY)`; the first six `[data-song-index]` rows' distinct `x` values (rounded) number exactly 2.
- In the first test, `await expect(pane.getByRole('textbox')).toHaveCount(0);` stays (the box is not in the region).
- The rotation test stays unedited and passes.

Run: `env PLAYWRIGHT_PORT=5187 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend run test:e2e -- e2e/home-wide.spec.ts e2e/home-browse-address.spec.ts e2e/home-narrow.spec.ts e2e/drive-reconnect.spec.ts e2e/readability-sweep.spec.ts`
Expected: all pass.
Run: `env PW_WEBKIT=1 PLAYWRIGHT_PORT=5187 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend run test:e2e -- --project=webkit --workers=2 e2e/home-wide.spec.ts`
Expected: all pass.

- [ ] **Step 5: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 add frontend/src/components/homeFrameLogic.ts frontend/src/components/homeFrameLogic.test.ts frontend/src/components/HomePage.tsx frontend/src/components/HomePage.test.tsx frontend/src/App.tsx frontend/e2e/home-wide.spec.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 commit -m "Web: wide Home puts the search box and Spin over a 560 px catalog of two columns and gives the launcher the rest of a page up to 1440 px wide (#1019)" -m "<the session's trailer>"`

---

### Task 5: Recents are a compact grid

**Files:**
- Modify: `frontend/src/components/homeLogic.ts` (`:17`; `formatRecentTime` `:141-152` goes), `frontend/src/components/homeLogic.test.ts` (`:13`, `:242-255` go)
- Modify: `frontend/src/components/HomePage.tsx` (imports `:13-21`; `tempoLine` `:110-116` goes; recents `:349-395`)
- Modify: `frontend/src/components/HomePage.test.tsx`
- Modify: `frontend/e2e/home-wide.spec.ts`, `frontend/e2e/home-narrow.spec.ts`

**Interfaces:**

```ts
// homeLogic.ts
export const RECENT_SONG_LIMIT = 9;
/** How many recents wide Home shows (two across, four rows) and how many a phone shows (one a row) (#1019 Phase 5). */
export const WIDE_RECENT_COUNT = 8;
export const PHONE_RECENT_COUNT = 5;
/** The recents Home draws: wide, the first WIDE_RECENT_COUNT; narrow, all (CSS hides past PHONE_RECENT_COUNT under 640 px). */
export function recentsToDraw<T>(recents: readonly T[], wide: boolean): T[];
```

- [ ] **Step 1: Write the failing tests**

- `homeLogic.test.ts`: `recentsToDraw` of 9 items: wide 8, narrow 9; of 3: 3 at both. `recentSongs` with 12 distinct songs in history returns 9. Delete the `formatRecentTime` describe and import.
- `HomePage.test.tsx`, a `describe('recents (#1019 Phase 5)')` with a 10-song catalog and history (`song-0` to `song-9`, composer `Composer n`, keys `c`, history newest first, one entry with `octaveOffset: 1`):
  - `it('wide: eight cards, two across, title, composer and key, no tempo line')`: `screenIsWide(true)`; within the section labelled `Pick up where you left off`, 8 buttons; the grid's class contains `grid-cols-2`; the first card's text contains its title, `Composer 0` and `C`; no card's text matches `/·|ago/`.
  - `it('narrow: nine cards, three across from 640 px, the sixth to ninth hidden on a phone')`: 9 buttons; the grid's class contains `sm:grid-cols-3`; cards 0 to 4 have no `max-sm:hidden`, cards 5 to 8 do.
  - `it('the octave mark stays beside the key')`: the card with `octaveOffset: 1` contains `+1 oct`.
  - `it('nothing scrolls sideways: no snap rail')`: the grid's class has no `overflow-x-auto` and no `snap-x`.

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend test -- src/components/homeLogic.test.ts src/components/HomePage.test.tsx`
Expected: FAIL.

- [ ] **Step 2: Implement**

- `homeLogic.ts`: the constants, `recentsToDraw`, delete `formatRecentTime`.
- `HomePage.tsx`: delete `tempoLine` and the `formatRecentTime` import; `const drawn = recentsToDraw(recents, wide);` the grid `<div className={wide ? 'grid grid-cols-2 gap-2.5' : 'grid grid-cols-1 gap-2.5 sm:grid-cols-3'}>`; each card (decision 18): `<button … className={`${CARD_ROW} ${i >= PHONE_RECENT_COUNT && !wide ? 'max-sm:hidden' : ''}`}>` with `<span className="min-w-0 flex-1"><span className="block truncate text-[16px] font-medium leading-[1.3] tracking-[-0.01em] text-ink">{song.title}</span>{song.composer && <span className="mt-0.5 block truncate text-[13px] text-ink-dim">{song.composer}</span>}</span><span className="shrink-0 text-[14px] text-ink-muted">{formatKey(entry.concertKey)}{octave mark as today}</span>`, where `CARD_ROW = 'flex min-w-0 items-center gap-3 rounded border-2 border-line bg-surface px-3.5 py-2.5 text-left transition-colors hover:border-accent-line hover:bg-surface-hover'`. The `CARD` doc: "shared by the setlist grid" (recents have their own row).

- [ ] **Step 3: Tests, suite, lint, types**

Run the Step 1 command: PASS. Then full unit, lint and types.

- [ ] **Step 4: The e2e**

A seed of nine recents (nine distinct titles from a nine-song catalog `R1` to `R9`) in an `installRecents(page)` helper beside each file's `installMocks`, using the history key `musicforge_history_v2_e2e-test-user` (`home-narrow.spec.ts:42`).

- `home-wide.spec.ts`, 1180/1440 describe: `test('recents are a grid of two columns, eight cards, nothing to scroll sideways, the heading level with the catalog's eyebrow')`: the recents section (`page.getByRole('region', { name: 'Pick up where you left off' })`, labelled by its heading) has 8 buttons; their distinct `x` values number 2; the grid's `scrollWidth <= clientWidth`; `Math.abs(heading.y - eyebrow.y) <= 2` with `eyebrow = page.getByText(/songs in your catalog/)`.
- `home-narrow.spec.ts`, width loop: `test('recents are rows on a phone and three across on an iPad')`: at 390, 5 visible buttons in the recents section and one distinct `x`; at 820, 9 and three distinct `x`; at both, the grid's `scrollWidth <= clientWidth`.

Run: `env PLAYWRIGHT_PORT=5187 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend run test:e2e -- e2e/home-wide.spec.ts e2e/home-narrow.spec.ts e2e/readability-sweep.spec.ts`
Expected: all pass.

- [ ] **Step 5: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 add frontend/src/components/homeLogic.ts frontend/src/components/homeLogic.test.ts frontend/src/components/HomePage.tsx frontend/src/components/HomePage.test.tsx frontend/e2e/home-wide.spec.ts frontend/e2e/home-narrow.spec.ts`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 commit -m "Web: recents are a grid of compact cards with title, composer and key: two across on wide, three on an iPad, rows on a phone, no sideways scroll (#1019)" -m "<the session's trailer>"`

---

### Task 6: Bands are one line; setlists and the empty line on wide

**Files:**
- Modify: `frontend/src/components/HomePage.tsx` (setlists `:397-441`, bands `:443-469`, the empty state `:471-476`, the footer `:478-503`, `gridCols` and `showFooter` `:276-277`)
- Modify: `frontend/src/content/home.json` (`empty`)
- Modify: `frontend/src/components/HomePage.test.tsx` (`describe('HomePage bands')` `:92-122`, `'a fresh account with no recents…'` `:249`)

- [ ] **Step 1: Write the failing tests**

`describe('HomePage bands')` becomes `describe('HomePage bands, one line (#1019 Phase 5)')`:
- `it('names each band on one line under its heading, and the link opens the Bands sheet')`: the heading `Bands`; the section's text contains `Friday Band · Friday Trio`; no button named `Friday Band`; click `Manage bands`: `onOpenBands` once.
- `it('with no bands, the same line holds the small Start or join a band link, and no pill in the footer')`: the heading `Bands` shows; click `Start or join a band`: once; that button's class has no `rounded-full`.
- `it('shows nothing about bands when the way to the sheet is not wired')`: as today.
- `it('wide: setlists fill as many 12rem columns as fit')`: `screenIsWide(true)`: the setlist grid's class contains `grid-cols-[repeat(auto-fill,minmax(12rem,1fr))]`.
- `'a fresh account with no recents…'` checks the text `homeCopy.empty`.

Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend test -- src/components/HomePage.test.tsx`
Expected: FAIL.

- [ ] **Step 2: Implement**

- `home.json`: `"empty": "Search for a song to open it. Songs you open show up here."`.
- `HomePage.tsx`:
  - setlists: `const setlistCols = wide ? 'grid gap-3 grid-cols-[repeat(auto-fill,minmax(12rem,1fr))]' : 'grid grid-cols-1 gap-3 min-[560px]:grid-cols-2 min-[1000px]:grid-cols-4';` (narrow unchanged) replaces `gridCols`.
  - bands (`onOpenBands` wired, any count): `<section className="mt-8 flex items-baseline gap-3 text-[13px] text-ink-muted" aria-labelledby="home-bands-heading"><h2 id="home-bands-heading" className={EYEBROW}>{homeCopy.bands.heading}</h2><span className="min-w-0 flex-1 truncate">{bands.map((b) => b.name).join(' · ')}</span><button type="button" onClick={onOpenBands} className={SEC_LINK}>{bands.length > 0 ? homeCopy.bands.manage : homeCopy.bands.startOrJoin}</button></section>`; the comment says why one line (B) and that every name opened the same sheet.
  - the empty state reads `homeCopy.empty`.
  - the footer: `showFooter = Boolean(whatsNew)`; the band pill and its `div` go.

- [ ] **Step 3: Tests, suite, lint, types**

Run the Step 1 command: PASS. Then full unit, lint and types.

- [ ] **Step 4: e2e** (bands come from Firestore, gated off in e2e, so the line is unit-tested only)

Run: `env PLAYWRIGHT_PORT=5187 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend run test:e2e -- e2e/home-wide.spec.ts e2e/home-narrow.spec.ts e2e/home-launcher.spec.ts e2e/readability-sweep.spec.ts`
Expected: all pass.

- [ ] **Step 5: Commit**

`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 add frontend/src/components/HomePage.tsx frontend/src/components/HomePage.test.tsx frontend/src/content/home.json`
`git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 commit -m "Web: Home's bands are one small line of names and a link, setlists fill the wider launcher, and the empty line no longer says the box is above (#1019)" -m "<the session's trailer>"`

**Batch 2 review (Opus):** Tasks 4 to 6. Focus: Review Focus 3 and 4. Then the whole-branch review (dispatched on its own; a fork lane cannot spawn it).

---

### Task 7: Verification and the PR facts

No code changes. A failure goes back to the task that owns the code.

- [ ] **Step 1: The whole Edge suite**

Run: `env PLAYWRIGHT_PORT=5187 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend run test:e2e`
Expected: Task 1's baseline plus the new tests; no new failure.

- [ ] **Step 2: WebKit, the configured set**

Run: `env PW_WEBKIT=1 PLAYWRIGHT_PORT=5187 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-p5/frontend run test:e2e -- --project=webkit --workers=2`
Expected: all pass (the BarStock three, the Home specs, `drive-upload`).

- [ ] **Step 3: Nothing left behind**

Run: `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 grep -n -E "Play something|tempoLine|formatRecentTime|uploadNeedsDriveTitle|catalog\.upload|snap-x|folded=|onHome:" -- frontend/src frontend/e2e`
Expected: no output.

- [ ] **Step 4: The gates on the clean tree**

The full unit, lint and types commands: clean but the known failure. `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-p5 status --short` prints nothing.

- [ ] **Step 5: The PR body's facts**

Record: the suite against the baseline; WebKit; the twenty decisions, one line each; "What the code says that the spec does not"; the specs edited and why. By eye on the preview host (Nico), each with its steps in full:

1. On an iPad in landscape in Safari, open https://preview.musicforge.org/ . Pass: the search box and Spin sit on top of the right-hand column, the songs under them in two columns; the left column starts with "Pick up where you left off" level with "N songs in your catalog", recents two across, then setlists, then one line "Bands …". The menu bar has an upload icon after the tabs. Fail: a third column of songs, recents scrolling sideways, or the box on the left.
2. Turn the iPad to portrait with text typed in the box. Pass: the box keeps the text and the caret; recents (once cleared) three across; the folded "Browse all N songs A–Z" bar has nothing under it.
3. On a phone in Safari, open https://preview.musicforge.org/ . Pass: the dice button beside the box, "Search for a song" readable in full; recents one a row, five at most; the upload icon in the menu bar, every tab on screen. Tap the upload icon. Pass: the upload dialog (or, signed in with no Drive, Google's page). Fail: the menu bar scrolls sideways.
4. On a desktop at 1440 wide and in a window just over and just under 1024 px, open https://preview.musicforge.org/ . Pass: over 1024, two panes with the catalog the narrower; under, the stacked page.

After merge, on prod (the preview's staging backend answers Drive connect with 401), with an account that has never connected Google Drive and shares Google with no other MusicForge account:

5. Open https://www.musicforge.org/setlists in Safari and tap the upload icon in the menu bar. Pass: Google asks for Drive access; agree; you come back to Setlists with the upload dialog open. Fail: you come back to Home, or with no dialog.

## Review Focus

1. **The intent off Home** (decision 9): a tap on Setlists connects and returns there with the dialog; a chart opened while the probe runs drops the intent; the SongForge editor drops it. Pinned: Task 2's `uploadIntentLive` table, the renamed hook tests and the two Setlists e2e.
2. **The menu bar at 375 and 390 px** in all four harness states with the icon: no sideways scroll, every control 44 px tall. Pinned: `nav-phone-width.spec.ts`.
3. **The rotation** keeps the box's node, text and focus now that the hero is a sibling of the launcher (decision 1). Pinned: `home-wide.spec.ts`'s rotation test (unedited) and Task 4's same-node unit test.
4. **Wide geometry:** the catalog is 560 px and two columns at 1180 and 1440; the launcher gains the width; recents eight, two across, no sideways scroll; the heading level with the eyebrow. Pinned: Tasks 4 and 5 e2e.
5. **Spin's one home:** exactly one Spin on Home at every width, beside the box, there while typing, leaving the box before it spins. Pinned: Task 3's unit tests at both widths and e2e.

By eye only: the upload icon's border against the tabs in both themes; the dice alone on a phone; the Bands line truncating with three bands at 390.

## Seen, not fixed (for Phase 6)

- Home's inline strings: "Pick up where you left off", "Setlists", "All setlists", "History", the eyebrow, "Join session" (`HomePage.tsx`).
- `frontend/src/content/features.json` `items[0].title` "Browse & Play"; `frontend/src/storage/disconnectConfirmLogic.ts:3`; `frontend/public/manifest.json:4`; `home.json`'s `catalog.browseAll` and `browseEmpty` (accurate; decide with the rest).
- Tab order on wide Home (decision 1): box, Spin, the left pane, then the catalog's controls.
