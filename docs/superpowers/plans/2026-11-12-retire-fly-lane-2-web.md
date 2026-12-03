# Retire Fly, lane 2 (Web): the catalog from Firestore behind a setting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The browser builds its catalog from the `publishedSongs` listener it already opens, and reads the Include versions and the chart-options registry from `catalogMeta/current`, behind a build-time setting `VITE_CATALOG_SOURCE` (`api` | `firestore`) that defaults to `api`. The dev emulator seed writes catalog rows and the meta doc, and the dead `/api/v2/songs` prefetch and `api.previewChart` go. With the default, users see no change; the flip to `firestore` is a separate one-line task held for Nico.

**Architecture:** Pure logic first, each in a `*Logic.ts` file with vitest tests: the doc-to-row mapper and the route's exact title sort (`catalogRowLogic.ts`, pinned by the shared fixture lane 1 wrote), the meta doc reader (`catalogMetaLogic.ts`), and the Firestore source's status, timing and cache-copy rules (`firestoreCatalogLogic.ts`). A non-React subscriber opens the two listeners (`firestoreCatalogSource.ts`). `useCatalog` keeps its signature and return shape and picks between two thin source hooks: today's code moved unchanged into `useApiCatalogSource`, and the new `useFirestoreCatalogSource`. A Firestore-source session that finds no meta doc on the server switches to the route for the rest of the session. The registry reads the meta doc through a dynamic import, so no test that imports the registry module reaches `src/firebase.ts`.

**Tech Stack:** React 19, TypeScript 5.9, Firebase JS SDK 12.6 (`onSnapshot` with `includeMetadataChanges`), vitest 4 (happy-dom for hooks), the Firestore emulator suite (`npm run test:emulator`, `vitest.emulator.config.ts`), Python 3 for the one cross-language emulator test.

**Spec:** `docs/superpowers/specs/2026-11-10-retire-fly-design.md` (DRAFT 3): sections 2.2, 2.3, 5 (steps 3 to 5), 6.1 items 1, 4, 5 and 6, 6.2, and the "Frontend" line of section 7. Platform: **Web**.

**Out of scope:** Firestore rules, the backend, `tools/`, `tests/fixtures/` (read, never edited), e2e specs, `.github/workflows/ci.yml`, the release zip (lane 4, live), deleting any route or the `api` branch (lane 5), `mergeCatalog` and the second-row code (a cleanup PR on another branch). The flip (Task 11) is written here and is not executed with Tasks 1 to 10.

---

## What the code says today

Read at `50ab5da7` (main, 2026-11-12). Line numbers are at that commit.

**1. The catalog hook and its consumers.**
- `frontend/src/hooks/useCatalog.ts:37` `useCatalog(instrument, { seedMirror })`. State `apiCatalog`, `providers`, `status` (starts `'loading'`), `retrying` (`:38-43`). `fetchCatalog` (`:49-67`): `api.getCatalog()` (`:51`), then `nextCatalogStatus({ ok: true })` and `putCachedCatalog({ songs, providers })` (`:54-55`); on failure `getCachedCatalog()` (`:58`) and `nextCatalogStatus({ ok: false, cached })` (`:65`). `retry` (`:76-83`). Fetch effect on `instrument` (`:86-90`).
- The listener (`:93-110`): `query(collection(db, 'publishedSongs'), where('audiences', 'array-contains', 'public'))`, `onSnapshot(q, next)` with no options and no error callback (`:102`); it skips its first snapshot (`:100-104`) and uses later ones only to refetch on a 2 s trailing debounce (`REFETCH_DEBOUNCE_MS`, `:23`, `:101`).
- `useAuth()` is read at `:116`, `uid` at `:143`. The merge `mergeCatalog(apiCatalog, driveCharts, uid, { driveWins })` is at `:213-217`. Return (`:237`): `{ catalog, availableLetters, providers, status, retry, retrying, driveListError, retryDrive, driveListed, mirrorSyncs }`.
- One caller: `frontend/src/App.tsx:267-271`. What it needs from the return: `catalog: SongSummary[]` (Browse, search, spin, setlists), `providers: ChartProviders | undefined` (to `SetlistDetail` at `:214` and `:1262`), `status: CatalogStatus` (`browseCatalogState` at `:277`; `shelfReady={catalogStatus === 'live'}` at `:1252` and `:1342`; `followerShelfReady` needs `!== 'loading'` at `:608`, `:1351`, `:1553`, see `frontend/src/utils/grooveSyncFollowerLogic.ts:136-137`; the library offer needs `'live'` at `:1115`), `retry: () => Promise<void>` and `retrying: boolean` (`CatalogUnavailable` at `:1053`, `:1209`; `CatalogStatusNotice` at `:1089-1091`).
- `frontend/src/hooks/catalogStatusLogic.ts:27-35` `CatalogStatus = 'loading' | 'live' | 'cached' | 'unavailable'`; `nextCatalogStatus` (`:42-45`); the banner copy (`:73-89`, the `cached` line at `:78`); `browseCatalogState` (`:109-116`) returns `'ready'` whenever the catalog holds rows.
- `frontend/src/services/catalogCache.ts`: Cache API `musicforge-catalog-v1`, key `/__catalog-cache/v1` (`:25-26`), shape `{ songs, providers? }` (`:28-31`), `putCachedCatalog` (`:37`), `getCachedCatalog` (`:51`). No Firebase import. Its header (`:1-20`) says the catalog is not read from Firestore.
- `frontend/src/services/api.ts:98-102` `CatalogResponse { songs, total, providers? }`; `getCatalog` (`:335-342`) is its only fetch, and `useCatalog.ts:51` its only caller.

**2. The route's mapping.** Lane 1 pulled it into `app.catalog_row_from_published_song` (`app.py:1163-1208`); `get_catalog` (`app.py:1211-1253`) maps every public doc, sorts with `_sort_key_title` (`:1226`) and adds `providers = db.get_providers()` (`:1244`). Every field, default and condition is in the field table of Task 3. The TypeScript row type (`frontend/src/types/catalog.ts:76-168`):
- The route sends `work_title` and `title_qualifier`; `SongSummaryBase` does not declare them, and no frontend code reads them (`git grep` for `work_title`, `title_qualifier`, `workTitle`, `titleQualifier` under `frontend/src` finds nothing outside tests). Task 3 adds the two optional fields to the type.
- The type declares fields the route never sends: `pdf_file_id`, `ly_file_id` (Drive rows), `hosted_twin` (the merge). The comment on `chart_id` (`:136`) says "never by the API"; the route has sent it since the chart-ref work (`app.py:1197-1198`). Not changed here.
- The route passes explicit nulls through on its five defaulted fields, so rows can carry `null` where the type says `string[]` or `boolean`; the fixture pair "explicit nulls" pins it. The mapper reproduces that and casts.

**3. Sort.** The route's key (`app.py:1655-1671`): lowercase, fold quote look-alikes (`db.QUOTE_FOLD_MAP`, `db.py:95-103`), NFD, then drop every character with no ASCII form (`encode('ascii', 'ignore')`), strip one leading `(...)` group only when the key starts with `(` and then left-strip whitespace, strip one leading `the `, `an ` or `a `; Python compares code points and its sort is stable. The browser's `titleSortKey` (`frontend/src/storage/catalogMergeLogic.ts:18-21`) strips only combining marks (`textNormalize.ts:5-7`), trims before the parenthesis (`textNormalize.ts:50-56`), and is compared with `localeCompare` (`catalogMergeLogic.ts:186`, `browseSortLogic.ts:16`). They disagree:
- On the shared fixture (`tests/fixtures/catalog-row-contract.json`, `titleOrder`): only the Hebrew title, whose route key is a single space (first) and whose `localeCompare` place is last. Checked in Node 20 while planning.
- On the real catalog (the 848 titles of the laptop's `catalog.db`, both sorts run while planning): exactly one title, "The “In” Crowd". Curly double quotes are not in the fold table; the route drops them ("in crowd", right after "In a Sentimental Mood"), `localeCompare` keeps them as punctuation and puts the row near the top.
- So the Firestore source must not reuse `titleSortKey`: Task 3 adds `routeTitleSortKey`, an exact port, pinned by the fixture's `titleOrder` and by the "In" Crowd case. `mergeCatalog` keeps its own sort (it runs only for an account with Drive charts and returns its input untouched otherwise, `catalogMergeLogic.ts:141`); that is today's behaviour for both groups (open question 1). Browse's Title mode returns its input as is (`browseSortLogic.ts:20-21`).
- `tests/fixtures/tricky-titles.json` holds no order; its consumers are slug and filename tests (`test_tricky_titles.py`, `frontend/e2e/tricky-titles.spec.ts`, `pdfFilenameLogic.test.ts`). It does not pin sort.

**4. `updated_at`.** Read at `App.tsx:1013-1015` (the open BarStock viewer's catalog row, passed as `updatedAt` at `:1425`) and `GrooveSyncFollower.tsx:359` (the follower's own catalog row, `grooveSyncFollowerLogic.ts:85`, `:109`; passed at `:1096`). Both reach one use: `songbookFooterText` (`frontend/src/components/print/songbookLayout.tsx:338-341`), `new Date(updatedAt).toLocaleDateString('en-US', …)` in the page footer, on screen and in print (`useBarstockPrint.tsx:105-137`, `BarstockPrintSheet.tsx:27-57`). Nothing compares it with a held string; Drive rows already carry Drive's own form (`catalogMergeLogic.ts:66`). Either form displays the same date. The plan emits Python's exact form anyway (decision 1 below): rows then come out byte-identical from either source, so the Cache API copy, the route fallback mid-session and the footer's memo dependency (`useBarstockPrint.tsx:137`) see no change, and the contract test is one exact equality with no exception.

**5. `providers`.** One consumer: `chartVersionToken` (`frontend/src/components/setlistPrefetch.ts:75-81`), `core_modified|includeVersion`, inside every `itemFetchSignature` in `SetlistViewer.tsx` (`:643`, `:740`, `:1082`, `:1339`). Missing providers give `|` plus an empty version: a different signature, so a PDF saved offline is not found. The Cache API copy stores the providers next to the rows (`catalogCache.ts:30`). Lane 1 refuses to write a meta doc with empty providers or a provider without an Include version (`catalog_sync.catalog_meta_content`, lane 1 plan Task 5). The spec's rule (2.2 item 5): a missing meta doc must never read as "no Include version"; while the route exists, such a session uses the route.

**6. The registry.** `frontend/src/services/chartOptionsRegistry.ts`: `FALLBACK` (`:20-60`), a module-level promise cache (`:62`), `getChartOptionsRegistry()` (`:64-76`) fetches `/api/v2/chart-options-registry` (`:11-12`, `:68`) and caches `FALLBACK` on any failure; `useChartOptionsRegistry()` (`:119-129`). Users: `ChartOptionsModal.tsx:24-27` import and `:168` call, `SetlistViewer.tsx:36` and `:380`, `HistoryView.tsx:8` and `:39`. The module imports no Firebase code, and tests rely on that: `chartOptionsRegistry.test.ts`, `chartOptionsRegistry.contract.test.ts`, `RenditionChips.test.tsx`, `renditionPipeline.test.ts`, `renditionChipLogic.test.ts` and `SetlistViewer.navReemission.test.tsx` import the real module (`FALLBACK` or `importOriginal`) without mocking `@/firebase`. A static import of `@/firebase` there would fail those six on CI (no `VITE_FIREBASE_*`), so Task 8 reads the doc through a dynamic import. The function already returns a promise, so its users do not change.

**7. Firebase and e2e.** `frontend/src/e2e/seam.ts:14` `IS_E2E = import.meta.env.MODE === 'e2e'`, a compile-time constant. `frontend/src/firebase.ts:77-82`: `persistentLocalCache` with `persistentMultipleTabManager` for real builds, `memoryLocalCache` under e2e and the emulator; dummy config under e2e (`:26-35`); the emulator on 9099 and 8080 under `VITE_USE_EMULATOR=true` (`:21`, `:86-90`). Under e2e, 39 files in `frontend/e2e/` name `/api/v2/catalog` (the specs mock `**/api/v2/catalog**`). Task 2 forces the setting to `api` under e2e.

**8. Dead calls (spec 2.3), each confirmed by `git grep` at this commit.**
- `/api/v2/songs`: the prefetch at `frontend/src/main.tsx:88-92` (with `import { api }` at `:17`, used nowhere else in the file), `frontend/src/hooks/useSongsV2.ts` (imported nowhere), `api.getSongsV2` (`api.ts:126-141`, with `SongListResponse` imported at `api.ts:1` and declared at `types/catalog.ts:186-191`), and the invalidation `queryClient.invalidateQueries({ queryKey: ['songs'] })` at `SongwriterView.tsx:593` (its `useQueryClient` at `:3`, `:406`, and the `queryClient` dependency at `:606` exist only for it).
- `api.previewChart` (`api.ts:344-362`) and `PreviewResponse` (`api.ts:104-107`): no caller.
- Two tests only exercise the mock of `getSongsV2` (`useCatalog.test.ts:149-182`, "search count consistency"); the mock factories name it at `useCatalog.test.ts:13` and `useCatalog.status.test.ts:18`.
- After this, `@tanstack/react-query` has no consumer left except the provider in `main.tsx:75`, `:108-111`. Removing the package is not in this lane.
- Still live and not touched: `api.getCachedKeys` (`SetlistViewer.tsx:778`, `:1118`). No web code calls `songwriter/metadata` or `cached-keys`.

**9. Emulator.** `frontend/scripts/seed-emulator.mjs` seeds one Auth account and writes no Firestore doc; `npm run dev:emulator` runs it (`frontend/package.json:8`, ports 9099 and 8080 from `firebase.json`). The CI `emulator` job (`.github/workflows/ci.yml:176-223`) installs Node, Java, Python 3.11, `firebase-admin` and `pytest` (`:205`), then runs `npm run test:emulator` (`:207`), which starts the emulator on 8181 (`firebase.emulator.json`) and runs `scripts/run-emulator-tests.mjs`: vitest with `vitest.emulator.config.ts` (every `src/**/*.emulator.test.ts`, no file parallelism) and then one pytest file. `src/test/firestoreEmulator.ts` gives clients as a user, signed out, or as the rules-bypassing owner. Spec 6.1 item 4 is feasible as written: a new `*.emulator.test.ts` is picked up by the existing step, and the job already has Python with `firebase-admin`, which `tools/sync_catalog.py` needs (it uses the emulator when `FIRESTORE_EMULATOR_HOST` is set, which `emulators:exec` sets). No `ci.yml` change.

**10. Build-time settings.** No `vite-env.d.ts` and no `ImportMetaEnv` augmentation exist; `import.meta.env.*` is typed loosely by `vite/client` (`tsconfig.app.json:8`). Settings are read inline (`apiBase.ts:9`, `firebase.ts:21`, `:47-58`). Vite inlines `VITE_*` values at build time from the build's environment, so Vercel's per-environment variables (Production, Preview, optionally one Preview branch) give Production and Preview builds different values. The CI `frontend` job sets no env at all (`ci.yml:107-138`), so CI builds and tests read `VITE_CATALOG_SOURCE` as unset, which is `api`. The known CI trap: CI has no `VITE_FIREBASE_*`, so any test whose module graph reaches `src/firebase.ts` unmocked dies with `auth/invalid-api-key`; existing `useCatalog` tests mock `@/firebase` and `firebase/firestore` (`useCatalog.test.ts:24-33`, `useCatalog.status.test.ts:26-32`). A fresh worktree has no `frontend/.env`, so the laptop suite in the worktree already runs the way CI does.

**11. Offline and the Cache API copy.** Today the copy is written after each successful fetch and read only after a failed one (`useCatalog.ts:55`, `:58`). The rules for the Firestore source are the table in Task 5. The copy keeps its name, key and shape, so the copy one source wrote is read by the other, and `tools/smoke/readability-sweep.mjs:47-60` (which falls back to the copy when it sees no catalog request) keeps working after the flip.

## Drift from the spec

The spec cites `768501c0`. Facts follow the code; intent follows the spec.

1. **Line numbers.** The listener is `useCatalog.ts:93-110` (spec `:89-106`), its error-less call `:102` (spec `:98`), the instrument wait `:86-90` (spec `:82-86`). `browseSortLogic.ts:21` is `:20-21`. `App.tsx:1465` is now a `findIndex`, not an index; `:864` still indexes. The route mapping is `app.py:1163-1208` in `catalog_row_from_published_song` (spec `:1319-1358`), its sort `:1226` (spec `:1359`). `ChartOptionsModal.tsx:27` is the import; the call is `:168`. Everything else cited for lane 2 matches.
2. **The sort cannot be `titleSortKey`.** The spec sorts with `titleSortKey` and brings it to the server's order where they disagree. They disagree on the fixture's Hebrew title and on the real catalog's "The “In” Crowd". The plan follows the intent with an exact port of the route's key, used by the Firestore source only (fact 3; open question 1).
3. **`updated_at` is only displayed.** The spec's condition for matching Python's form (a comparison with a string held from the route) does not occur. The plan still emits Python's form (fact 4, decision 1).
4. **The emulator test needs no `ci.yml` step.** It is one more file in the vitest emulator suite the CI job already runs.
5. **Registry on a missing doc.** Spec 2.2 item 6 says `FALLBACK`. While the route exists, the plan asks the route first and uses `FALLBACK` only when that fails too, the same rule as spec 2.2 item 5 for the rows.
6. **"Three dead calls"** are two calls and their trimmings: the `/api/v2/songs` prefetch (with `useSongsV2`, `getSongsV2`, `SongListResponse` and the invalidation) and `api.previewChart` (with `PreviewResponse`), plus two tests of a mock (fact 8).
7. **Spec 6.2 step 3 does not publish to the catalog on a Drive-connected account.** A new SongForge draft goes to Drive when Drive is connected (`frontend/src/storage/draftDestination.ts:17-29`), and its button reads "Save to my charts", not "Add to Catalog" (`songwriterSaveLogic.ts:4-8`). That never writes `publishedSongs`. The restated smoke uses an account whose button reads "Add to Catalog".
8. **Status before the 5 s grace.** The spec says cache-only rows show "with no banner". The plan's status for them is `'loading'` (no banner, and Browse shows the rows because `browseCatalogState` returns `'ready'` for any rows), so the `shelfReady` gates that need `'live'` stay closed until the server answers, as they do today until the route answers (open question 3).
9. **A null `defaultKey`** makes the route raise for the whole catalog (`normalize_lily_key(None)`); the mapper reads it as `'c'`, the route's own catalog.db branch rule (`app.py:1234`).
10. **The meta doc's `providers` shape** matches `ChartProviders` exactly; nothing to convert.

## Open questions for Nico

**All three ruled by Nico, 2026-11-12, each as recommended:** (1) not yet: Browse and `mergeCatalog` keep their sort in this lane; (2) one Preview branch, `preview/retire-fly-lane-2`, as "For Nico" step 3 spells out; (3) `'loading'`. The questions are kept below as the record.

1. **Should `mergeCatalog` and Browse's Title sort use the route's exact key too?** Today an account with Drive charts sees `localeCompare` order and one without sees the route's; they differ on one real title ("The “In” Crowd"). Recommendation: not in this lane. The flip changes neither group's order, and the cleanup PR is editing `catalogMergeLogic.ts`. A follow-up after that PR can point both at `routeTitleSortKey`.
2. **Preview: one branch or every preview?** Recommendation: scope `VITE_CATALOG_SOURCE=firestore` to one Preview branch, `preview/retire-fly-lane-2`, and repoint https://preview.musicforge.org to it, so every other PR preview stays on the route. It moves the preview pin off `feat/bundle-lane-a`; the `CLAUDE.md` Deployment line needs the new branch name. The other answer, Preview-wide, puts every PR preview on staging's Firestore catalog at once.
3. **Status of rows read from the device cache before the server answers: `'loading'` or `'live'`?** Recommendation: `'loading'`. It shows the rows with no banner, and keeps "the shelf is ready" (setlist missing-chart marks, the library offer) waiting for the server, as today. `'live'` would let a stale cache mark a just-published chart as missing for a moment.

## Global Constraints

- **Worktree.** `ROOT` below is the absolute path of the worktree. The controller creates it once, before Task 1:
  - `git -C /Users/nico/src/musicforge fetch origin`
  - `git -C /Users/nico/src/musicforge worktree add /Users/nico/src/musicforge-wt/fly2 -b web/retire-fly-lane-2 origin/main`
  - `npm --prefix /Users/nico/src/musicforge-wt/fly2/frontend ci`
  Work only there. Never touch `/Users/nico/src/musicforge` (the main checkout) or another worktree.
- **Bash.** Absolute paths, never `cd`, `git -C ROOT`, one literal command per call, no shell variables or loops. Never read a `.env` file or key material.
- **Scope.** Files under `ROOT/frontend/` only. No change to `firestore.rules`, `rules-tests/`, any Python file, `tools/`, `tests/fixtures/`, `frontend/e2e/`, or `.github/`. If the shared fixture disagrees with the route's behaviour, stop and report: it is lane 1's contract.
- **The default stays `api`** in every task until Task 11. With the default, the app makes the same requests it makes today, except that the `/api/v2/songs` prefetch is gone.
- **Pure logic** goes in `*Logic.ts` files with their own vitest file. Hooks and the subscriber stay thin. No reader-facing string is added; the banner copy stays `catalogOutageNotice`'s. Console lines are named where they are introduced.
- **No new static path to `src/firebase.ts`** from a module a test imports without mocking it. Only `useFirestoreCatalogSource.ts` (reached from `useCatalog.ts`, whose tests mock `@/firebase`) and `catalogMetaRead.ts` (reached only through a dynamic import) import `@/firebase`.
- **React lint.** `react-hooks/set-state-in-effect` is on. No synchronous `setState` or `dispatch` in an effect body; state changes come from callbacks, timers and promises.
- **Gates, every task**, run from anywhere (npm runs scripts in the package directory):
  - the task's own test files: `npm --prefix ROOT/frontend test -- <paths>`
  - the whole suite: `npm --prefix ROOT/frontend test`
  - `npm --prefix ROOT/frontend run build`
  - `npm --prefix ROOT/frontend run lint`
  Expected: all green, except `src/hooks/useIncludeStamp.import.test.tsx`, which fails on the laptop on unmodified main (a SubtleCrypto `TypeError`) and passes on CI. Do not count it and do not fix it.
- **Browsers.** Any Playwright run is headless, Edge, on `PLAYWRIGHT_PORT=5191`. Never port 5173. No `--headed`, `--debug`, `--ui`.
- **No task deploys, pushes, changes Vercel settings, or writes to any Firebase project.** The emulator is the only Firestore a task may write to.
- **Commits.** One per task, message `Web: <sentence>`, ending with the single line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Do not push. Do not dispatch subagents.
- **No overlap with the second-row cleanup PR** (#938; checked in the plan review 11-12): it touches neither `useCatalog.ts` nor `types/catalog.ts`, and no task here modifies its 12 files. If it has merged, only the line numbers cited for `catalogMergeLogic.ts` shift. In Task 7 keep the `mergeCatalog` call's uid argument exactly as the code has it (`user?.uid ?? ''`).
- **Env in front of a command** is written `env NAME=value npm …`, never `NAME=value npm …` (the worktree Bash guard may refuse a bare assignment).

## Review Focus

Conditions most likely to be wrong, first. Each is pinned in the task named.

1. **The copy written with no providers.** A server snapshot can arrive before the meta doc. Writing the Cache API copy then stores rows with no Include version, and an offline device later builds every PDF signature with an empty version and finds none of its saved charts. Expected: the copy is written only when both a server snapshot and the meta doc's providers are in hand (Tasks 5 and 7, "no copy is written while the meta providers are unknown").
2. **A missing meta doc read as "no Include version".** Expected: a meta doc that the server says is missing, or one without valid providers, or a meta listener error, moves the session to the route; a doc missing only from the device cache waits (Tasks 4 and 7).
3. **The first server answer held back by the debounce.** The 2 s debounce is for bursts of data changes. Expected: the first snapshot, the first server snapshot and any metadata-only snapshot apply at once; a metadata-only snapshot keeps the rows array (same reference) and never drops a pending data change (Tasks 5 and 7).
4. **The sort disagreeing with the route.** Expected: the fixture's `titleOrder` and "The “In” Crowd" sort exactly as `_sort_key_title` does (Task 3).
5. **Python truthiness and `get` defaults.** `public: []` is false in Python and true in JavaScript; an explicit `null` on a defaulted field passes through; an empty `chartId` is omitted (Task 3).
6. **A listener error leaving the status at `'loading'` forever** (a sign-out race, a rule not deployed). Expected: an error reads the Cache API copy or reports `'unavailable'`, and Retry re-subscribes (Tasks 5 and 7).
7. **e2e reaching Firestore.** Expected: the setting is `api` under `vite --mode e2e` whatever the variable says (Task 2), and the registry under e2e still asks the (mocked or aborted) route (Task 8).
8. **The CI Firebase trap.** Expected: the registry-importing tests (26 files; only `src/types/renditionPipeline.test.ts` mocks `@/firebase`) and the four `useCatalog` test files pass unedited in the worktree, which has no `.env` (Tasks 7 and 8).

## Decisions the plan makes

Each: the choice, why, and the cost if wrong.

1. **`updated_at` in Python's `isoformat()` form**, built from the Timestamp's seconds and nanoseconds (microseconds, and no fraction when they are zero, `+00:00`). Why: rows identical from both sources; one exact contract check. Cost if wrong: none for readers (only a date is displayed); switching to `toISOString()` later is one function.
2. **The route fallback covers the whole session.** On the meta rule above, `useCatalog` switches to the route hook until reload. Why: the spec's rule, and no mixed rows-from-one, providers-from-another state. Cost: a session on staging without the meta doc never shows Firestore rows; the preview smoke checks for exactly that.
3. **The status machine of Task 5**, including `'cached'` (not `'live'`) for the last server rows after a listener error, since nothing is listening any more.
4. **A doc with a non-string `defaultKey` maps to `'c'`** instead of failing the catalog.
5. **Rows are mapped on every snapshot that changed a doc**, about 850 small objects, well under a frame; a metadata-only snapshot maps nothing.
6. **The emulator seed's docs live in a JSON file generated from `tools/seed_staging_barstock.py`'s fixture set**, so the seed and its test share one source and nobody hand-types 300 lines of chart.

---

### Task 1: Remove the dead calls (`/api/v2/songs` prefetch, `getSongsV2`, `previewChart`)

**Files:**
- Modify: `ROOT/frontend/src/main.tsx:17` (delete `import { api } from './services/api';`) and `:88-92` (delete the comment and the `queryClient.prefetchQuery` call)
- Delete: `ROOT/frontend/src/hooks/useSongsV2.ts`
- Modify: `ROOT/frontend/src/services/api.ts:1` (drop `SongListResponse` from the type import), `:104-107` (delete `PreviewResponse`), `:126-141` (delete `getSongsV2`), `:344-362` (delete `previewChart`)
- Modify: `ROOT/frontend/src/types/catalog.ts:186-191` (delete `SongListResponse`, now unused)
- Modify: `ROOT/frontend/src/components/SongwriterView.tsx:3` (delete the `useQueryClient` import), `:406` (delete `const queryClient = useQueryClient();`), `:593` (delete the invalidation), `:606` (drop `queryClient` from the dependency list)
- Modify: `ROOT/frontend/src/hooks/useCatalog.test.ts:13` (drop `getSongsV2: vi.fn(),` from the mock) and `:149-182` (delete the `describe('search count consistency', …)` block); `ROOT/frontend/src/hooks/useCatalog.status.test.ts:18` (drop `getSongsV2: vi.fn()` from the mock)

**Interfaces:** none produced. `api.getCatalog`, `api.getCachedKeys`, `api.getReleaseZipUrl` and the `QueryClientProvider` in `main.tsx` stay.

Read each site before editing; the line numbers are at `50ab5da7`.

- [ ] **Step 1: Delete.** Make the edits above and nothing else. Keep `QueryClient` and `QueryClientProvider` in `main.tsx`.

- [ ] **Step 2: Prove nothing refers to the removed names**

Run: `git -C ROOT grep -n -e getSongsV2 -e useSongsV2 -e previewChart -e PreviewResponse -e SongListResponse -e "queryKey: \['songs'" -- frontend/src`
Expected: no output.

Run: `git -C ROOT grep -n -e waitForRequest -e waitForResponse -- frontend/e2e`
Expected: no line mentions `v2/songs`. (The e2e specs still mock `**/api/v2/songs?**`; an unused mock is harmless and e2e is out of scope.)

- [ ] **Step 3: Gates**

Run: `npm --prefix ROOT/frontend test -- src/hooks/useCatalog.test.ts src/hooks/useCatalog.status.test.ts src/components`
Expected: PASS.
Then the whole suite, `run build`, `run lint` (Global Constraints). `tsc -b` inside the build is what proves no other file used the deleted types.

- [ ] **Step 4: One e2e run, to prove no spec waited on the prefetch**

Run: `env PLAYWRIGHT_PORT=5191 npm --prefix ROOT/frontend run test:e2e -- e2e/smoke.spec.ts e2e/browse-search-return.spec.ts`
Expected: all pass.

- [ ] **Step 5: Commit**

`git -C ROOT add -A frontend/src/main.tsx frontend/src/hooks/useSongsV2.ts frontend/src/services/api.ts frontend/src/types/catalog.ts frontend/src/components/SongwriterView.tsx frontend/src/hooks/useCatalog.test.ts frontend/src/hooks/useCatalog.status.test.ts`
`git -C ROOT commit -m "Web: remove the unused /api/v2/songs prefetch, getSongsV2 and previewChart." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`

---

### Task 2: The `VITE_CATALOG_SOURCE` setting

**Files:**
- Create: `ROOT/frontend/src/services/catalogSourceSetting.ts`
- Create: `ROOT/frontend/src/services/catalogSourceSetting.test.ts`
- Modify: `ROOT/frontend/vitest.config.ts` (add `env: { VITE_CATALOG_SOURCE: 'api' }` inside the `test` block)

**The unit suite is pinned to the route** (plan review, 11-12). Vitest runs in mode `test`, so without the pin the Task 11 flip would put every unit test that does not mock this module on the Firestore source: the four `useCatalog` test files mock no subscriber, and 26 test files import the real registry module without mocking `@/firebase`. With `test.env` set, `CATALOG_SOURCE` is `'api'` in every unit test before and after the flip; tests of the Firestore path mock this module (Tasks 7 and 8). `vitest.emulator.config.ts` is not changed.

**Interfaces (produced, relied on by Tasks 7, 8 and 11):**

```ts
export type CatalogSource = 'api' | 'firestore';
/** The one line Task 11 flips. */
export const DEFAULT_CATALOG_SOURCE: CatalogSource = 'api';
/** e2e always reads the route (its specs mock /api/v2/catalog). Then a known
 *  value, trimmed and case-folded. Anything else, unset included, is the default. */
export function parseCatalogSource(raw: unknown, mode: string | undefined): CatalogSource;
/** Read once at module load: a build-time constant, like IS_E2E. */
export const CATALOG_SOURCE: CatalogSource = parseCatalogSource(import.meta.env.VITE_CATALOG_SOURCE, import.meta.env.MODE);
```

The module imports nothing. Header comment: what the setting chooses (the catalog rows, the Include versions and the chart-options registry from Firestore, or from the Fly routes), that Vercel sets it per environment at build time, that e2e is always `api`, and that lane 5 deletes the setting with the `api` branch (`docs/superpowers/specs/2026-11-10-retire-fly-design.md`, section 5).

- [ ] **Step 1: Write the failing test** `catalogSourceSetting.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { CATALOG_SOURCE, DEFAULT_CATALOG_SOURCE, parseCatalogSource } from './catalogSourceSetting';

describe('parseCatalogSource', () => {
  it.each([
    ['firestore', 'production', 'firestore'],
    [' Firestore ', 'development', 'firestore'],
    ['api', 'production', 'api'],
    ['API', 'production', 'api'],
  ] as const)('%j in %s mode is %s', (raw, mode, want) => {
    expect(parseCatalogSource(raw, mode)).toBe(want);
  });

  it.each([undefined, '', 'fire', 'firestore,api', true, 1])('%j is the default', (raw) => {
    expect(parseCatalogSource(raw, 'production')).toBe(DEFAULT_CATALOG_SOURCE);
  });

  it('e2e is always the route, whatever the variable says', () => {
    expect(parseCatalogSource('firestore', 'e2e')).toBe('api');
  });

  it('defaults to the route until the flip', () => {
    expect(DEFAULT_CATALOG_SOURCE).toBe('api');
  });

  it('the unit suite is pinned to the route (vitest.config.ts test.env)', () => {
    expect(CATALOG_SOURCE).toBe('api');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm --prefix ROOT/frontend test -- src/services/catalogSourceSetting.test.ts`
Expected: FAIL, `./catalogSourceSetting` cannot be resolved.

- [ ] **Step 3: Implement** as specified under Interfaces, and add the `env` line to `vitest.config.ts`.

- [ ] **Step 4: Run** the Step 2 command. Expected: PASS. Then the gates.

- [ ] **Step 5: Commit**

`git -C ROOT add frontend/src/services/catalogSourceSetting.ts frontend/src/services/catalogSourceSetting.test.ts frontend/vitest.config.ts`
`git -C ROOT commit -m "Web: a build-time setting, VITE_CATALOG_SOURCE, that chooses the catalog's source (default: the route)." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`

---

### Task 3: The row mapper and the route's title sort, pinned by the shared fixture

**Files:**
- Create: `ROOT/frontend/src/hooks/catalogRowLogic.ts`
- Create: `ROOT/frontend/src/hooks/catalogRowLogic.test.ts`
- Modify: `ROOT/frontend/src/types/catalog.ts:76-78` (add two optional fields to `SongSummaryBase`, after `title`)

**Interfaces (produced, relied on by Tasks 6, 9 and 10):**

```ts
export type PublishedSongDoc = Record<string, unknown>;
/** One publishedSongs doc as the route's catalog_row_from_published_song maps it (app.py:1163-1208). */
export function publishedSongToSummary(doc: PublishedSongDoc): SongSummary;
/** app._sort_key_title (app.py:1655-1671), exactly. */
export function routeTitleSortKey(title: unknown): string;
/** A stable sort by routeTitleSortKey; a new array, the input untouched. */
export function sortByRouteTitle<T extends { title?: unknown }>(rows: readonly T[]): T[];
/** Map, then sort: what the route returns for the same docs. */
export function snapshotToCatalogRows(docs: readonly PublishedSongDoc[]): SongSummary[];
/** Python truthiness for Firestore values. */
export function pyTruthy(value: unknown): boolean;
/** A Firestore Timestamp from the JS SDK (duck-typed: no firebase import here). */
export function isFirestoreTimestamp(value: unknown): value is { seconds: number; nanoseconds: number; toDate(): Date };
/** datetime.isoformat() of a UTC instant: microseconds when non-zero, then +00:00. */
export function pythonUtcIsoformat(seconds: number, nanoseconds: number): string;
```

Type change in `types/catalog.ts`, inside `SongSummaryBase` after `title: string;`:

```ts
  /** Sent by the catalog route (Eric's work title and title qualifier); nothing reads them yet. */
  work_title?: string | null;
  title_qualifier?: string | null;
```

**The field table** (the route's mapping, `app.py:1170-1208`). "get" is Python's `d.get(k)`: absent or `undefined` reads as `null`, an explicit `null` stays `null`. "get or X" is `d.get(k, X)`: absent reads as X, an explicit `null` stays `null`.

| Row field | Doc field | Rule |
|---|---|---|
| `title` | `title` | get |
| `work_title` | `workTitle` | get |
| `title_qualifier` | `titleQualifier` | get |
| `default_key` | `defaultKey` | get or `'c'`, then `normalizeKeyToApi` (`utils/keyConvert.ts:84`, the mirror of `normalize_lily_key`, pinned by `key-form-contracts.json`). A non-string (an explicit `null`) reads as `'c'` (the route would raise; drift 9) |
| `whatkey_octave` | `whatkeyOctave` | get or `0` |
| `composer` | `composer` | get |
| `low_note_midi` | `lowNoteMidi` | get |
| `high_note_midi` | `highNoteMidi` | get |
| `score_id` | `scoreId` | get |
| `part_name` | `partName` | get |
| `tempo_style` | `tempoStyle` | get |
| `tempo_source` | `tempoSource` | get |
| `tempo_bpm` | `tempoBpm` | get |
| `tempo_note_value` | `tempoNoteValue` | get |
| `time_signature` | `timeSignature` | get |
| `available_params` | `availableParams` | get or `[]` |
| `available_options` | `availableOptions` | get (raw; readers normalize, `types/catalog.ts:100-107`) |
| `presets` | `presets` | get or `[]` |
| `has_lyrics` | `hasLyrics` | get or `true` |
| `song_id` | `songID` | get |
| `core_modified` | `coreModified` | get |
| `public` | `public` | `pyTruthy(get)`: absent, `null`, `false`, `0`, `''`, `[]`, `{}` are false |
| `format` | `format` | get or `'standard'` |
| `owner_id` | `ownerId` | get |
| `chart_id` | `chartId` | only when `pyTruthy`; then the value |
| `chart_sha256` | `chartSha256` | only when `pyTruthy`; then the value |
| `first_published_at` | `firstPublishedAt` | only when `pyTruthy`; then the value |
| `chart_content` | `chartContent` | only when `format === 'barstock'` (exact); get or `''` |
| `updated_at` | `updatedAt` | only when `format === 'barstock'` and `pyTruthy`; a Timestamp gives `pythonUtcIsoformat(seconds, nanoseconds)`, a string passes through, anything else is `String(value)` |

Never in a row: `coreFiles`, `s3SourceKey`, `draftId`, `audiences`, `syncedFrom`, and `updatedAt` or `chartContent` on a non-BarStock doc. The mapper never mutates the doc.

The code where the code is the decision:

```ts
import type { SongSummary } from '@/types/catalog';
import { foldQuotes } from '@/utils/textNormalize';
import { normalizeKeyToApi } from '@/utils/keyConvert';

export type PublishedSongDoc = Record<string, unknown>;

const present = (d: PublishedSongDoc, k: string) => Object.prototype.hasOwnProperty.call(d, k) && d[k] !== undefined;
const get = (d: PublishedSongDoc, k: string): unknown => (present(d, k) ? d[k] : null);
const getOr = (d: PublishedSongDoc, k: string, fallback: unknown): unknown => (present(d, k) ? d[k] : fallback);

export function isFirestoreTimestamp(v: unknown): v is { seconds: number; nanoseconds: number; toDate(): Date } {
  const t = v as { seconds?: unknown; nanoseconds?: unknown; toDate?: unknown } | null;
  return typeof v === 'object' && v !== null && typeof t!.seconds === 'number'
    && typeof t!.nanoseconds === 'number' && typeof t!.toDate === 'function';
}

export function pyTruthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  if (isFirestoreTimestamp(v)) return true;
  if (typeof v === 'object') return Object.keys(v as object).length > 0;
  return true;
}

export function pythonUtcIsoformat(seconds: number, nanoseconds: number): string {
  const base = new Date(seconds * 1000).toISOString().slice(0, 19);
  const micros = Math.floor(nanoseconds / 1000);
  return micros === 0 ? `${base}+00:00` : `${base}.${String(micros).padStart(6, '0')}+00:00`;
}

// Python's str.isspace() over ASCII, which str.lstrip() strips.
const PY_ASCII_SPACE = new Set([9, 10, 11, 12, 13, 28, 29, 30, 31, 32]);

export function routeTitleSortKey(title: unknown): string {
  let t = foldQuotes((typeof title === 'string' ? title : '').toLowerCase());
  // encode('ascii', 'ignore') after NFD: every code point above 127 goes.
  t = Array.from(t.normalize('NFD')).filter((c) => c.charCodeAt(0) < 128).join('');
  if (t.startsWith('(')) {
    const close = t.indexOf(')');
    if (close >= 0) {
      let i = close + 1;
      while (i < t.length && PY_ASCII_SPACE.has(t.charCodeAt(i))) i++;
      t = t.slice(i);
    }
  }
  for (const article of ['the ', 'an ', 'a ']) {
    if (t.startsWith(article)) return t.slice(article.length);
  }
  return t;
}

export function sortByRouteTitle<T extends { title?: unknown }>(rows: readonly T[]): T[] {
  return rows
    .map((row, i) => ({ row, i, key: routeTitleSortKey(row.title) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.i - b.i))
    .map((x) => x.row);
}
```

The key is ASCII only, so `<` on it compares code points, as Python does. A regex such as `/[^\x00-\x7F]/` would trip `no-control-regex`; the filter above does the same without one. `publishedSongToSummary` follows the field table in that order with `get`, `getOr` and `pyTruthy`, builds a `Record<string, unknown>`, and returns it `as unknown as SongSummary` (the route already hands the app these values, nulls included). `snapshotToCatalogRows(docs)` is `sortByRouteTitle(docs.map(publishedSongToSummary))`. Header comment: the route it mirrors, the fixture that pins it, that lane 5 keeps it (the route goes, the mapping stays), and why it does not use `titleSortKey` (fact 3).

- [ ] **Step 1: Write the failing test** `catalogRowLogic.test.ts`. The fixture path from `src/hooks/` is `../../../tests/fixtures/catalog-row-contract.json` (the same depth `src/utils/pdfFilenameLogic.test.ts:3` uses). `revive` turns `{"__timestamp__": iso}` into a real SDK Timestamp; `firebase/firestore` is the SDK package itself and needs no env (only `src/firebase.ts` does).

```ts
import { describe, it, expect } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import contract from '../../../tests/fixtures/catalog-row-contract.json';
import { titleSortKey } from '@/storage/catalogMergeLogic';
import {
  isFirestoreTimestamp, publishedSongToSummary, pyTruthy, pythonUtcIsoformat,
  routeTitleSortKey, snapshotToCatalogRows, sortByRouteTitle,
} from './catalogRowLogic';

function revive(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(revive);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Object.keys(o).length === 1 && typeof o.__timestamp__ === 'string') return Timestamp.fromMillis(Date.parse(o.__timestamp__));
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, revive(x)]));
  }
  return v;
}
const doc = (d: unknown) => revive(d) as Record<string, unknown>;

describe('the shared contract (tests/fixtures/catalog-row-contract.json)', () => {
  it.each(contract.rows.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(publishedSongToSummary(doc(c.doc))).toEqual(c.row);
  });

  it('a snapshot of the fixture docs comes back mapped, in the route order', () => {
    const rows = snapshotToCatalogRows(contract.rows.map((c) => doc(c.doc)));
    expect(rows.map((r) => r.title)).toEqual([
      'All of Me', 'Bare', 'Blues for Camp', 'Explicit Nulls', 'Minor Blues', 'Monday Comes too Early', 'No Public Field',
    ]);
  });

  it('titleOrder: arrival order sorts to the route order (Hebrew first, equal keys stable)', () => {
    const got = sortByRouteTitle(contract.titleOrder.docIdOrder.map((title) => ({ title })));
    expect(got.map((r) => r.title)).toEqual(contract.titleOrder.routeOrder);
  });

  it.each(contract.updatedAtForms.map((f) => [f.timestamp, f.route] as const))('updatedAt %s gives %s', (ts, route) => {
    const row = publishedSongToSummary(doc({ title: 'T', format: 'barstock', updatedAt: { __timestamp__: ts } }));
    expect(row).toMatchObject({ updated_at: route });
  });
});

describe('routeTitleSortKey', () => {
  it('the real catalog\'s one disagreement: curly double quotes are dropped, as the route does', () => {
    expect(routeTitleSortKey('The “In” Crowd')).toBe('in crowd');
    expect(titleSortKey('The “In” Crowd')).not.toBe('in crowd');
    expect(sortByRouteTitle(['The “In” Crowd', 'In a Sentimental Mood', 'Imagination', 'Impressions'].map((title) => ({ title })))
      .map((r) => r.title)).toEqual(['Imagination', 'Impressions', 'In a Sentimental Mood', 'The “In” Crowd']);
  });
  it('strips a parenthesis only at the very start, then Python whitespace', () => {
    expect(routeTitleSortKey('(Je Suis) \tSeul ce Soir')).toBe('seul ce soir');
    expect(routeTitleSortKey(' (x) y')).toBe(' (x) y');
    expect(routeTitleSortKey('(unclosed')).toBe('(unclosed');
  });
  it('drops letters with no ASCII form and keeps their spaces', () => {
    expect(routeTitleSortKey('Søndag i Oslo')).toBe('sndag i oslo');
    expect(routeTitleSortKey('יוסף יוסף')).toBe(' ');
  });
  it('folds the apostrophe look-alikes, then strips one article', () => {
    expect(routeTitleSortKey('Ain’t She Sweet')).toBe("ain't she sweet");
    expect(routeTitleSortKey('A Day in the Life')).toBe('day in the life');
    expect(routeTitleSortKey('Anna')).toBe('anna');
  });
  it('a missing title sorts as the empty string', () => {
    expect(routeTitleSortKey(null)).toBe('');
  });
});

describe('publishedSongToSummary, beyond the fixture', () => {
  it('Python truthiness on public', () => {
    expect(publishedSongToSummary({ title: 'T', public: [] }).public).toBe(false);
    expect(publishedSongToSummary({ title: 'T', public: 'yes' }).public).toBe(true);
  });
  it('an empty chartId, chartSha256 or firstPublishedAt is omitted', () => {
    const row = publishedSongToSummary({ title: 'T', chartId: '', chartSha256: null, firstPublishedAt: '' });
    expect(row).not.toHaveProperty('chart_id');
    expect(row).not.toHaveProperty('chart_sha256');
    expect(row).not.toHaveProperty('first_published_at');
  });
  it('a null defaultKey reads as c', () => {
    expect(publishedSongToSummary({ title: 'T', defaultKey: null }).default_key).toBe('c');
  });
  it('a string updatedAt passes through; a number is stringified; nanoseconds truncate to microseconds', () => {
    expect(publishedSongToSummary({ title: 'T', format: 'barstock', updatedAt: '2026-01-01' })).toMatchObject({ updated_at: '2026-01-01' });
    expect(publishedSongToSummary({ title: 'T', format: 'barstock', updatedAt: 5 })).toMatchObject({ updated_at: '5' });
    expect(pythonUtcIsoformat(1759320000, 123456789)).toBe('2025-10-01T12:00:00.123456+00:00');
    expect(pythonUtcIsoformat(1759320000, 999)).toBe('2025-10-01T12:00:00+00:00');
  });
  it('doc-only fields never reach a row, and the doc is not changed', () => {
    const d = { title: 'T', coreFiles: ['a.ly'], s3SourceKey: 'k', draftId: 'd', audiences: ['public'], syncedFrom: 'catalog.db', updatedAt: Timestamp.fromMillis(0) };
    const before = JSON.stringify(d);
    const row = publishedSongToSummary(d) as unknown as Record<string, unknown>;
    for (const k of ['coreFiles', 's3SourceKey', 'draftId', 'audiences', 'syncedFrom', 'updatedAt', 'updated_at', 'chart_content']) expect(row).not.toHaveProperty(k);
    expect(JSON.stringify(d)).toBe(before);
  });
});

describe('helpers', () => {
  it('pyTruthy', () => {
    for (const v of [null, undefined, false, 0, '', [], {}]) expect(pyTruthy(v)).toBe(false);
    for (const v of ['x', [0], { a: 1 }, 1, true, Timestamp.fromMillis(0)]) expect(pyTruthy(v)).toBe(true);
  });
  it('isFirestoreTimestamp recognises the SDK class and nothing else', () => {
    expect(isFirestoreTimestamp(Timestamp.now())).toBe(true);
    expect(isFirestoreTimestamp({ seconds: 1, nanoseconds: 0 })).toBe(false);
    expect(isFirestoreTimestamp('2026-01-01')).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm --prefix ROOT/frontend test -- src/hooks/catalogRowLogic.test.ts`
Expected: FAIL, `./catalogRowLogic` cannot be resolved.

- [ ] **Step 3: Implement** `catalogRowLogic.ts` and the type change as specified. If a fixture row disagrees with the field table, the mapper is wrong (the fixture is pinned against the route by `test_catalog_row_contract.py`); never edit the fixture.

- [ ] **Step 4: Run** the Step 2 command. Expected: PASS. Then the gates.

- [ ] **Step 5: Commit**

`git -C ROOT add frontend/src/hooks/catalogRowLogic.ts frontend/src/hooks/catalogRowLogic.test.ts frontend/src/types/catalog.ts`
`git -C ROOT commit -m "Web: map a publishedSongs doc to the catalog row and sort as the route does, pinned by the shared fixture." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`

---

### Task 4: Reading `catalogMeta/current`

**Files:**
- Create: `ROOT/frontend/src/hooks/catalogMetaLogic.ts`
- Create: `ROOT/frontend/src/hooks/catalogMetaLogic.test.ts`

**Interfaces (produced, relied on by Tasks 6, 7, 8, 9 and 10):**

```ts
import type { ChartProviders } from '@/components/setlistPrefetch';
import type { ChartOptionsRegistry } from '@/types/catalog';

export const CATALOG_META_COLLECTION = 'catalogMeta';
export const CATALOG_META_DOC = 'current';

export interface CatalogMeta {
  /** null unless every provider carries a non-empty includeVersion and there is at least one. */
  providers: ChartProviders | null;
  /** null unless options is a non-empty array of {name: string, type: string} and choices an array of {option: string, name: string}. */
  registry: ChartOptionsRegistry | null;
}
export function catalogMetaFromDoc(data: unknown): CatalogMeta;

export type MetaSnapshot = { exists: boolean; fromCache: boolean; meta: CatalogMeta | null };
/** 'use': providers are known. 'wait': nothing decisive yet (missing or invalid, from the device cache only).
 *  'route': the server says there is no usable doc, or the listener failed; this session reads the route. */
export function metaVerdict(snapshot: MetaSnapshot | 'error'): 'use' | 'wait' | 'route';
```

Rules: `catalogMetaFromDoc` keeps valid parts as given (the providers object and the registry object, unchanged, labels included) and never throws. `metaVerdict`: `'error'` is `'route'`; `exists && meta?.providers` is `'use'`; otherwise `fromCache` is `'wait'` and a server answer is `'route'`. The registry's validity does not affect the verdict (a bad registry falls back on its own, Task 8). Header comment: the doc lane 1 writes (`catalog_sync.write_catalog_meta`), and the spec's rule that a missing doc must never read as "no Include version" (spec 2.2 item 5).

- [ ] **Step 1: Write the failing test.** Use this doc, the shape lane 1 writes on prod (providers `standard` and `custom`, the registry with labels):

```ts
const LANE1 = {
  providers: {
    standard: { id: 'standard', name: 'Eric Royer', includeVersion: 'abc123' },
    custom: { id: 'custom', name: 'Custom Charts', includeVersion: 'abc123' },
  },
  chartOptionsRegistry: {
    options: [{ name: 'noIntro', category: 'structure', type: 'toggle', description: 'Skip the intro', label: 'Skip intro' }],
    choices: [{ option: 'alternateChords', name: 'simple', description: 'Simple Chords' }],
  },
  catalogDbHash: 'h1', builtAt: '2026-11-09T16:51:00', syncedAt: { seconds: 1, nanoseconds: 0 },
};
```

Cases, each an `it`:
1. "lane 1's doc gives both parts unchanged": `catalogMetaFromDoc(LANE1)` equals `{ providers: LANE1.providers, registry: LANE1.chartOptionsRegistry }`.
2. "empty providers are no providers": `providers: {}` gives `providers: null`.
3. "one provider without an Include version voids them all": `custom: { id: 'custom' }` gives `providers: null`; so do `includeVersion: ''` and `includeVersion: 5`.
4. "a provider that is not an object voids them all": `custom: null` gives `providers: null`.
5. "no registry, or an empty or malformed one, is no registry": missing `chartOptionsRegistry`, `options: []`, `options: [{ name: 'x' }]` (no `type`), `choices` missing, `choices: [{ option: 'a' }]` (no `name`) each give `registry: null` and keep the providers.
6. "anything that is not an object gives nulls": `undefined`, `null`, `'x'`, `[]` each give `{ providers: null, registry: null }`.
7. `metaVerdict`, as a table: `'error'` to `'route'`; `{ exists: true, fromCache: true, meta: valid }` to `'use'`; `{ exists: true, fromCache: false, meta: valid }` to `'use'`; `{ exists: false, fromCache: true, meta: null }` to `'wait'`; `{ exists: false, fromCache: false, meta: null }` to `'route'`; `{ exists: true, fromCache: true, meta: { providers: null, registry: R } }` to `'wait'`; `{ exists: true, fromCache: false, meta: { providers: null, registry: R } }` to `'route'`.

- [ ] **Step 2: Run to verify it fails**

Run: `npm --prefix ROOT/frontend test -- src/hooks/catalogMetaLogic.test.ts`
Expected: FAIL, the module cannot be resolved.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run** the Step 2 command. Expected: PASS. Then the gates.

- [ ] **Step 5: Commit**

`git -C ROOT add frontend/src/hooks/catalogMetaLogic.ts frontend/src/hooks/catalogMetaLogic.test.ts`
`git -C ROOT commit -m "Web: read catalogMeta/current (providers and the chart-options registry) and decide when its absence sends a session to the route." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`

---

### Task 5: The Firestore source's status, timing and cache-copy rules

**Files:**
- Create: `ROOT/frontend/src/hooks/firestoreCatalogLogic.ts`
- Create: `ROOT/frontend/src/hooks/firestoreCatalogLogic.test.ts`

**Interfaces (produced, relied on by Task 7):**

```ts
import type { CatalogStatus } from './catalogStatusLogic';
import type { SongSummary } from '@/types/catalog';
import type { ChartProviders } from '@/components/setlistPrefetch';
import type { CachedCatalog } from '@/services/catalogCache';

export const CACHE_GRACE_MS = 5000;
export const LATER_SNAPSHOT_DEBOUNCE_MS = 2000;

export type SnapshotSource = 'none' | 'cache' | 'server';
export type CopyRead = 'unread' | 'found' | 'missing';
export interface FirestoreCatalogSignals {
  latest: SnapshotSource;   // the last rows snapshot applied in this subscription
  latestRows: number;       // rows it holds
  error: boolean;           // the rows listener ended with an error
  online: boolean;          // navigator.onLine
  graceElapsed: boolean;    // CACHE_GRACE_MS since this subscription opened
  copy: CopyRead;           // the Cache API copy, read only when needsFallbackCopy says so
}
export function firestoreCatalogStatus(s: FirestoreCatalogSignals): CatalogStatus;
export function needsFallbackCopy(s: FirestoreCatalogSignals): boolean;

export function shownCatalog(input: { latest: SnapshotSource; rows: SongSummary[]; copy: CachedCatalog | null; metaProviders: ChartProviders | undefined }):
  { songs: SongSummary[]; providers: ChartProviders | undefined };

export type IncomingRows = { fromCache: boolean; rows: SongSummary[] | null }; // rows null: metadata only
export function snapshotApplyTiming(applied: SnapshotSource, incoming: IncomingRows): 'now' | 'debounce';
/** A metadata-only snapshot applied now must not drop a data change still waiting in the debounce. */
export function rowsToApply(incoming: IncomingRows, pending: IncomingRows | null): SongSummary[] | null;
export function shouldWriteCopy(s: { latest: SnapshotSource; error: boolean; providers: ChartProviders | undefined }): boolean;

export interface FirestoreSourceState {
  key: string;              // the subscription this state belongs to
  latest: SnapshotSource;
  rows: SongSummary[];
  error: boolean;
  graceElapsed: boolean;
  copyRead: CopyRead;
  copy: CachedCatalog | null;
  metaProviders: ChartProviders | undefined;
}
export type FirestoreSourceAction =
  | { type: 'rows'; key: string; fromCache: boolean; rows: SongSummary[] | null }
  | { type: 'rowsError'; key: string }
  | { type: 'grace'; key: string }
  | { type: 'copyRead'; key: string; copy: CachedCatalog | null }
  | { type: 'metaProviders'; key: string; providers: ChartProviders };
export function initialFirestoreSourceState(key: string): FirestoreSourceState;
export function firestoreSourceReducer(state: FirestoreSourceState, action: FirestoreSourceAction): FirestoreSourceState;
/** What a render reads: the state when it belongs to `key`, else the initial state for `key`. */
export function stateFor(state: FirestoreSourceState, key: string): FirestoreSourceState;
```

`CachedCatalog` and `ChartProviders` are type-only imports; this file imports nothing at run time except `./catalogStatusLogic` types (erased). Every function is pure.

**The status rules.** "Settled" means `error || !online || graceElapsed`. "Holds rows" means `latest === 'server' || latestRows > 0`.

```ts
export function firestoreCatalogStatus(s: FirestoreCatalogSignals): CatalogStatus {
  const settled = s.error || !s.online || s.graceElapsed;
  if (s.latest === 'server') return s.error ? 'cached' : 'live';
  if (s.latestRows > 0) return settled ? 'cached' : 'loading';
  if (!settled) return 'loading';
  if (s.copy === 'found') return 'cached';
  if (s.copy === 'missing') {
    // Online, no snapshot yet, no error: a first download still in progress.
    // The SDK raises nothing until the server answers or it decides it is
    // offline, and then it delivers an empty cache snapshot (rows 5 and 12).
    if (s.latest === 'none' && s.online && !s.error) return 'loading';
    return 'unavailable';
  }
  return 'loading'; // settled, nothing held, the copy not read yet
}
export function needsFallbackCopy(s: FirestoreCatalogSignals): boolean {
  const settled = s.error || !s.online || s.graceElapsed;
  return settled && !(s.latest === 'server' || s.latestRows > 0) && s.copy === 'unread';
}
```

The table the tests pin, one row each ("any" means the value does not change the result):

| # | Latest snapshot | Rows in it | Listener error | Online | 5 s passed | Copy | Status | Rows shown |
|---|---|---|---|---|---|---|---|---|
| 1 | none | 0 | no | yes | no | unread | loading | none |
| 2 | none | 0 | no | yes | yes | found | cached | the copy |
| 3 | none | 0 | no | yes | yes | missing | loading (a first download still running) | none |
| 4 | none | 0 | no | no | no | found | cached | the copy |
| 5 | none | 0 | no | no | no | missing | unavailable | none |
| 6 | none | 0 | no | no | no | unread | loading (read the copy) | none |
| 7 | cache | 3 | no | yes | no | unread | loading | the snapshot |
| 8 | cache | 3 | no | yes | yes | unread | cached | the snapshot |
| 9 | cache | 3 | no | no | no | unread | cached | the snapshot |
| 10 | cache | 0 | no | yes | no | unread | loading | none |
| 11 | cache | 0 | no | yes | yes | found | cached | the copy |
| 12 | cache | 0 | no | no | any | missing | unavailable | none |
| 13 | server | 3 | no | any | any | unread | live | the snapshot |
| 14 | server | 0 | no | any | any | unread | live | none (a real empty answer) |
| 15 | server | 3 | yes | any | any | unread | cached | the last server rows |
| 16 | cache | 3 | yes | yes | no | unread | cached | the snapshot |
| 17 | none | 0 | yes | yes | no | found | cached | the copy |
| 18 | none | 0 | yes | yes | no | missing | unavailable | none |

Row 3 changed in the plan review (11-12): on a device with an empty Firestore cache that is online, the SDK raises no snapshot until the server has answered or it has decided it is offline, so a first load of about 850 docs that takes more than 5 s must not read as an outage. The grace timer still triggers the copy read (row 2 shows a copy when one exists). When the SDK gives up it delivers an empty cache snapshot, and rows 5 and 12 report the outage.

Row 9 is the offline reload of a returning device; going back online brings a server snapshot, row 13. A device that loses its connection while live gets a cache snapshot (row 9), and recovers to row 13 by itself.

**Rows and providers shown.** `shownCatalog`: when `latest === 'server'` or `rows.length > 0`, `{ songs: rows, providers: metaProviders }` (the same `rows` reference); else, when `copy` is not null, `{ songs: copy.songs, providers: metaProviders ?? copy.providers }`; else `{ songs: rows, providers: metaProviders }`.

**Timing.** `snapshotApplyTiming`: `'now'` when `applied === 'none'`, when the incoming snapshot is from the server and `applied !== 'server'`, or when `incoming.rows === null`; otherwise `'debounce'`. `rowsToApply`: `incoming.rows ?? pending?.rows ?? null`.

**The copy.** `shouldWriteCopy`: `latest === 'server' && !error && providers !== undefined`.

**The reducer.** Every action first takes `s = state.key === action.key ? state : initialFirestoreSourceState(action.key)`. `rows`: `latest` becomes `fromCache ? 'cache' : 'server'`, `rows` becomes `action.rows ?? s.rows` (same reference when null). `rowsError`: `error: true`, rows and latest kept. `grace`: `graceElapsed: true`. `copyRead`: `copy`, and `copyRead` is `'found'` or `'missing'`. `metaProviders`: `metaProviders`, except that when `JSON.stringify` of the incoming providers equals that of the held ones the reducer returns the same state object (each meta snapshot builds a new object, and a new identity would re-render `SetlistDetail` and rewrite the Cache API copy for no change). The initial state is `latest: 'none'`, `rows` one shared empty array (`Object.freeze([])`), `error` and `graceElapsed` false, `copyRead: 'unread'`, `copy: null`, `metaProviders: undefined`. `stateFor(state, key)` returns `state` when the keys match, else the initial state for `key`.

- [ ] **Step 1: Write the failing test** `firestoreCatalogLogic.test.ts`:
1. `it.each` over the 18 table rows: build the signals, expect `firestoreCatalogStatus` to be the Status column, and (for rows 6 only) `needsFallbackCopy` to be true; for rows 1, 7 to 18 it is false. Rows 2 to 5, 11, 12, 17 and 18 have the copy already read, so `needsFallbackCopy` is false there too.
2. "rows shown": for rows 2, 7, 13, 14 and 15 call `shownCatalog` with `rows = [A, B, C]` (or `[]` for 14) and a copy `{ songs: [X], providers: P0 }`; expect the Rows shown column. Also: "the snapshot's own array is returned" (`toBe` the input), and "the copy's providers stand in only while the meta doc is unknown" (`metaProviders: P` gives `P` even with a copy).
3. `snapshotApplyTiming`: `('none', cache with rows)` now; `('cache', server with rows)` now; `('cache', server null)` now; `('server', server with rows)` debounce; `('server', cache with rows)` debounce; `('server', cache null)` now.
4. `rowsToApply`: `({ rows: R1 }, null)` R1; `({ rows: null }, { rows: R2 })` R2; `({ rows: null }, null)` null.
5. `shouldWriteCopy`: true only for `{ latest: 'server', error: false, providers: P }`; false for `latest: 'cache'`, for `error: true`, and for `providers: undefined`.
6. Reducer: "an action for another key starts from that key's initial state" (state key `a` with rows `[X]` and `error: true`, then `rows` for key `b` with `[Y]` from cache, gives key `b`, `latest: 'cache'`, rows `[Y]`, `error: false`); "rows null keeps the same array" (`toBe`); "an error keeps rows and latest"; "grace", "copyRead found", "copyRead missing", "metaProviders" each set only their field; "metaProviders with equal content returns the same state" (`toBe`); `stateFor` with a matching and a different key.

- [ ] **Step 2: Run to verify it fails**

Run: `npm --prefix ROOT/frontend test -- src/hooks/firestoreCatalogLogic.test.ts`
Expected: FAIL, the module cannot be resolved.

- [ ] **Step 3: Implement.** Header comment: the table above in words, why `'loading'` and not `'live'` before the server answers (the `shelfReady` gates), and that the copy is never written without providers (spec 2.2 item 5).

- [ ] **Step 4: Run** the Step 2 command. Expected: PASS. Then the gates.

- [ ] **Step 5: Commit**

`git -C ROOT add frontend/src/hooks/firestoreCatalogLogic.ts frontend/src/hooks/firestoreCatalogLogic.test.ts`
`git -C ROOT commit -m "Web: status, timing and cache-copy rules for reading the catalog from Firestore, as pure functions." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`

---

### Task 6: The Firestore subscriber

**Files:**
- Create: `ROOT/frontend/src/services/firestoreCatalogSource.ts`
- Create: `ROOT/frontend/src/services/firestoreCatalogSource.test.ts`

**Interfaces:**
- Consumes: `snapshotToCatalogRows` (Task 3), `catalogMetaFromDoc`, `CATALOG_META_COLLECTION`, `CATALOG_META_DOC`, `MetaSnapshot` (Task 4).
- Produces (relied on by Tasks 7 and 10):

```ts
import type { Firestore, FirestoreError } from 'firebase/firestore';
export interface CatalogRowsSnapshot { fromCache: boolean; rows: SongSummary[] | null } // null: no doc changed
export interface FirestoreCatalogHandlers {
  onRows(snapshot: CatalogRowsSnapshot): void;
  onRowsError(error: FirestoreError): void;
  onMeta(snapshot: MetaSnapshot): void;
  onMetaError(error: FirestoreError): void;
}
/** Opens both listeners; the returned function closes both. */
export function subscribeFirestoreCatalog(db: Firestore, handlers: FirestoreCatalogHandlers): () => void;
```

The module takes the `Firestore` as an argument and imports from `firebase/firestore` only, never `@/firebase`. Behaviour:
- Rows: `onSnapshot(query(collection(db, 'publishedSongs'), where('audiences', 'array-contains', 'public')), { includeMetadataChanges: true }, next, handlers.onRowsError)`, the same query as `useCatalog.ts:95-98`. `next` passes `fromCache: snap.metadata.fromCache` and `rows`: on the listener's first snapshot, or when `snap.docChanges().length > 0`, `snapshotToCatalogRows(snap.docs.map((d) => d.data()))`; otherwise `null`. (The first snapshot of an empty collection gives `[]`, not `null`.)
- Meta: `onSnapshot(doc(db, CATALOG_META_COLLECTION, CATALOG_META_DOC), { includeMetadataChanges: true }, next, handlers.onMetaError)`. `next` passes `{ exists: snap.exists(), fromCache: snap.metadata.fromCache, meta: snap.exists() ? catalogMetaFromDoc(snap.data()) : null }`.
- The returned function calls both unsubscribes.

- [ ] **Step 1: Write the failing test** with `firebase/firestore` mocked: `collection`, `query`, `where` and `doc` return tagged objects (`{ kind: 'where', args }` and so on); `onSnapshot` records `(target, options, next, error)` and returns a `vi.fn()`. Fake snapshots: `{ metadata: { fromCache }, docs: [{ data: () => d }], docChanges: () => changes }` and `{ exists: () => bool, data: () => d, metadata: { fromCache } }`. Cases:
1. "opens two listeners, both with metadata changes": `onSnapshot` called twice; both `options` equal `{ includeMetadataChanges: true }`; the first target is the query built from `collection(db, 'publishedSongs')` and `where('audiences', 'array-contains', 'public')`; the second is `doc(db, 'catalogMeta', 'current')`.
2. "the first snapshot is mapped and sorted, even with no doc changes reported": docs `[{ title: 'Body and Soul' }, { title: 'All of Me' }]` give `rows` titled `['All of Me', 'Body and Soul']`, `fromCache: true`.
3. "an empty first snapshot gives an empty list, not null".
4. "a later metadata-only snapshot gives rows null": a second call with `docChanges: () => []` and `fromCache: false` gives `{ fromCache: false, rows: null }`.
5. "a later snapshot with a changed doc is mapped again".
6. "the meta doc is read through catalogMetaFromDoc": a valid lane 1 doc (as in Task 4) gives `{ exists: true, fromCache: false, meta: { providers, registry } }`; a missing one gives `{ exists: false, fromCache: true, meta: null }`.
7. "errors go to their own handlers": calling each recorded `error` callback with `{ code: 'permission-denied' }` reaches `onRowsError` and `onMetaError` once each.
8. "the returned function closes both listeners".

- [ ] **Step 2: Run to verify it fails**

Run: `npm --prefix ROOT/frontend test -- src/services/firestoreCatalogSource.test.ts`
Expected: FAIL, the module cannot be resolved.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run** the Step 2 command. Expected: PASS. Then the gates.

- [ ] **Step 5: Commit**

`git -C ROOT add frontend/src/services/firestoreCatalogSource.ts frontend/src/services/firestoreCatalogSource.test.ts`
`git -C ROOT commit -m "Web: one subscriber for the publishedSongs and catalogMeta listeners, mapping rows only when a doc changed." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`

---

### Task 7: Two catalog sources behind `useCatalog`

**Files:**
- Create: `ROOT/frontend/src/hooks/useApiCatalogSource.ts` (today's code, moved)
- Create: `ROOT/frontend/src/hooks/useFirestoreCatalogSource.ts`
- Create: `ROOT/frontend/src/hooks/useCatalog.firestore.test.tsx`
- Modify: `ROOT/frontend/src/hooks/useCatalog.ts:1-111` (imports, the state, `fetchCatalog`, `retry` and both effects move out), `:116` and `:143` (read `useAuth` and `uid` before the sources), `:213-217` (the merge reads the chosen source's rows)
- Modify, comment only: `ROOT/frontend/src/services/catalogCache.ts:1-20` (the header: the copy is written from the route or from a Firestore server snapshot with its providers, and read when neither answers)

**Interfaces:**
- Consumes: `CATALOG_SOURCE`, `CatalogSource` (Task 2); `subscribeFirestoreCatalog`, `FirestoreCatalogHandlers` (Task 6); `metaVerdict` (Task 4); everything in Task 5; `getCachedCatalog`, `putCachedCatalog`.
- Produces:

```ts
// useApiCatalogSource.ts
export interface CatalogSourceState {
  songs: SongSummary[];
  providers: ChartProviders | undefined;
  status: CatalogStatus;
  retry: () => Promise<void>;
  retrying: boolean;
}
export function useApiCatalogSource(instrument: Instrument | null | undefined, opts: { enabled: boolean }): CatalogSourceState;

// useFirestoreCatalogSource.ts
export function useFirestoreCatalogSource(
  instrument: Instrument | null | undefined,
  opts: { enabled: boolean; uid: string | null; onRouteFallback: () => void },
): CatalogSourceState;
```

- `useCatalog(instrument, { seedMirror })`: signature and return value unchanged (fact 1).

**`useApiCatalogSource`** is `useCatalog.ts:21-23` and `:38-110` moved unchanged, with one change: both effects return early unless `enabled` (`if (!enabled || !instrument) return;`) and list `enabled` in their dependencies. It returns `{ songs: apiCatalog, providers, status, retry, retrying }`. Its listener keeps today's call exactly (`onSnapshot(q, next)`, no options), because `useCatalog.test.ts:25-33` captures that handler.

**`useFirestoreCatalogSource`** (thin; all decisions are Task 5's):
- `active = enabled && !!instrument && !!uid`. `subKey = active ? `${uid}|${attempt}` : 'off'`, where `attempt` is a `useState` counter that `retry()` bumps. State: `useReducer(firestoreSourceReducer, 'off', initialFirestoreSourceState)`; every read goes through `const view = stateFor(state, subKey)`.
- `online`: `useSyncExternalStore` over the window `online` and `offline` events, `() => navigator.onLine`, server snapshot `() => true`.
- The subscribe effect, deps `[active, subKey, uid]`: when not active, return. Otherwise `console.info('[catalog] reading publishedSongs from Firestore')`; locals `let live = true`, `let applied: SnapshotSource = 'none'`, `let pending: IncomingRows | null = null`, `let routed = false`; `apply(incoming)` dispatches `{ type: 'rows', key: subKey, fromCache: incoming.fromCache, rows: rowsToApply(incoming, pending) }`, sets `applied`, clears `pending`; a `trailingDebounce` (`utils/debounce.ts`) of `LATER_SNAPSHOT_DEBOUNCE_MS` applies `pending`; a `setTimeout` of `CACHE_GRACE_MS` dispatches `grace`. Handlers, each starting with `if (!live) return;`:
  - `onRows(s)`: `snapshotApplyTiming(applied, s) === 'now'` cancels the debounce and applies `s` (with any pending rows, by `rowsToApply`); otherwise `pending = s` and the debounce is called.
  - `onRowsError(err)`: `console.warn('[catalog] publishedSongs listener failed:', err.code)`, cancel the debounce, dispatch `rowsError`.
  - `onMeta(m)`: `metaVerdict(m)` `'use'` dispatches `metaProviders` with `m.meta.providers`; `'route'` calls `toRoute('no catalogMeta/current from the server')`.
  - `onMetaError(err)`: `toRoute(`catalogMeta/current listener failed (${err.code})`)`.
  - `toRoute(reason)`: once (`routed`), `console.warn(`[catalog] ${reason}; using /api/v2/catalog for this session`)` and `onRouteFallback()` (held in a ref so a new callback identity does not re-subscribe).
  Cleanup: `live = false`, clear the timer, cancel the debounce, unsubscribe.
- The copy-read effect, deps `[needs, subKey]` where `needs = needsFallbackCopy(signals)`: when `needs`, `getCachedCatalog().then((copy) => { if (live) dispatch({ type: 'copyRead', key: subKey, copy }); })` with its own `live` flag.
- The copy-write effect, deps `[view.rows, view.latest, view.error, view.metaProviders]`: when `shouldWriteCopy(...)`, `void putCachedCatalog({ songs: view.rows, providers: view.metaProviders })`.
- `retry()`: `setAttempt((n) => n + 1)` and `setRetryKey(nextKey)` (the key the bumped attempt gives), then resolve. `retrying = retryKey === subKey && view.latest === 'none' && !view.error && !view.graceElapsed`, derived, no effect.
- Return `{ ...shownCatalog({ latest: view.latest, rows: view.rows, copy: view.copy, metaProviders: view.metaProviders }), status: firestoreCatalogStatus(signals), retry, retrying }`, where `signals` is `{ latest: view.latest, latestRows: view.rows.length, error: view.error, online, graceElapsed: view.graceElapsed, copy: view.copyRead }`.
- No `setState` or `dispatch` runs synchronously in an effect body (Global Constraints).

**`useCatalog`** after the change, the part that is the decision:

```ts
const { user } = useAuth();
const uid = user?.uid ?? null;
// The build's setting, until a Firestore session finds no meta doc (spec 2.2 item 5).
const [source, setSource] = useState<CatalogSource>(CATALOG_SOURCE);
const toRoute = useCallback(() => setSource('api'), []);
const firestore = useFirestoreCatalogSource(instrument, { enabled: source === 'firestore', uid, onRouteFallback: toRoute });
const route = useApiCatalogSource(instrument, { enabled: source === 'api' });
const { songs: hostedRows, providers, status, retry, retrying } = source === 'firestore' ? firestore : route;
```

Both hooks are called on every render (hook order is fixed). The rest of `useCatalog` is unchanged except that `mergeCatalog` takes `hostedRows` and the later `uid` declaration (`:143`) and `useAuth` call (`:116`) are the ones above.

- [ ] **Step 1: Prove the move first.** Create `useApiCatalogSource.ts` with the moved code and make `useCatalog` call only it (`enabled: true`), with no Firestore code yet.

Run: `npm --prefix ROOT/frontend test -- src/hooks/useCatalog.test.ts src/hooks/useCatalog.status.test.ts src/hooks/useCatalog.drive.test.ts src/hooks/useCatalog.mirror.test.tsx`
Expected: PASS, with none of the four files edited since Task 1. This is the proof that the move changed nothing.

- [ ] **Step 2: Write the failing test** `useCatalog.firestore.test.tsx` (`// @vitest-environment happy-dom`, fake timers). Mocks:

```ts
const h = vi.hoisted(() => ({
  source: 'firestore' as 'api' | 'firestore',
  uid: 'u1' as string | null,
  handlers: [] as import('@/services/firestoreCatalogSource').FirestoreCatalogHandlers[],
  unsubscribe: vi.fn(),
}));
vi.mock('@/services/catalogSourceSetting', () => ({ get CATALOG_SOURCE() { return h.source; } }));
vi.mock('@/services/firestoreCatalogSource', () => ({
  subscribeFirestoreCatalog: vi.fn((_db: unknown, handlers: (typeof h.handlers)[number]) => { h.handlers.push(handlers); return h.unsubscribe; }),
}));
vi.mock('@/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), query: vi.fn(), where: vi.fn(), onSnapshot: vi.fn(() => vi.fn()) }));
vi.mock('@/services/api', () => ({ api: { getCatalog: vi.fn() } }));
vi.mock('@/services/catalogCache', () => ({ getCachedCatalog: vi.fn(async () => null), putCachedCatalog: vi.fn(async () => {}) }));
vi.mock('@/contexts/StorageContext', () => ({
  useStorage: () => ({ status: 'disconnected', store: null, version: 0, error: null, connect: vi.fn(), disconnect: vi.fn(), mutate: vi.fn() }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: h.uid ? { uid: h.uid } : null }) }));
```

Helpers: `last()` is the newest handler set; `rows(titles, fromCache)` emits `{ fromCache, rows: titles.map((title) => ({ title, default_key: 'c' })) }`; `P = { standard: { includeVersion: 'abc123' } }`; `meta(P)` emits `{ exists: true, fromCache: false, meta: { providers: P, registry: null } }`; `offline()` stubs `navigator.onLine` false and dispatches `offline`. Cases and expected values:
1. "subscribes once per instrument and signed-in user, and not without either": `useCatalog(null)` and `h.uid = null` each leave `subscribeFirestoreCatalog` uncalled; with both, one call.
2. "a first cache snapshot shows its rows at once, status loading, no route call": `rows(['B', 'A'], true)` gives `catalog` titles `['B', 'A']` (the subscriber sorts, the mock did not), `status` `'loading'`, `api.getCatalog` not called.
3. "the first server answer is live at once": then `last().onRows({ fromCache: false, rows: null })` gives `'live'` with no timer advanced, and the same `catalog` array (`toBe`).
4. "cache rows turn cached after 5 s with no server answer": advance 4999 ms, `'loading'`; 1 ms more, `'cached'`.
5. "offline, cache rows are cached at once".
6. "an empty cache snapshot offline shows the Cache API copy and its providers": `getCachedCatalog` resolves `{ songs: [{ title: 'X', default_key: 'c' }], providers: P0 }`; `offline()`, `rows([], true)`; after the promise, `catalog` titles `['X']`, `providers` `P0`, `status` `'cached'`.
7. "nothing anywhere, online, stays loading after 5 s; the SDK's offline answer makes it unavailable": copy `null`, advance 5000 ms, `'loading'`, `catalog` `[]`, `getCachedCatalog` called once; then `offline()` and `rows([], true)`; `'unavailable'`.
8. "later data snapshots wait 2 s and the newest wins": server `['A', 'B']`, then server `['A', 'B', 'C']` and server `['A', 'C']` inside 2 s; still `['A', 'B']`; advance 2000 ms, `['A', 'C']`.
9. "a metadata-only snapshot during the wait keeps the pending change": server `['A']`, then server `['A', 'B']` (debounced), then `{ fromCache: true, rows: null }`; at once `['A', 'B']`.
10. "no copy is written while the meta providers are unknown": server `['A']` gives no `putCachedCatalog` call; then `meta(P)` gives one call with `{ songs: [A], providers: P }`.
11. "a cache snapshot never writes the copy": `meta(P)`, `rows(['A'], true)`; no call.
12. "a listener error after live keeps the rows and reports cached": server `['A']`, `last().onRowsError({ code: 'permission-denied' })`; `['A']`, `'cached'`.
13. "an error with nothing shown reads the copy; Retry re-subscribes and recovers": copy `null`, error, then `'unavailable'`; `await act(() => result.current.retry())`; two subscriptions, `retrying` true; server `['A']`; `'live'`, `retrying` false, the first subscription's unsubscribe called.
14. "a meta doc missing on the server moves the session to the route": `api.getCatalog` resolves `{ songs: [R], total: 1, providers: P }`; `last().onMeta({ exists: false, fromCache: false, meta: null })`; the Firestore unsubscribe called, `api.getCatalog` called once, `catalog` `[R]`, `providers` `P`, `'live'`; later Firestore handlers change nothing.
15. "a meta doc missing only from the device cache waits": `{ exists: false, fromCache: true, meta: null }`; `api.getCatalog` not called.
16. "a meta listener error moves to the route": `last().onMetaError({ code: 'permission-denied' })`; `api.getCatalog` called once.
17. "a new uid re-subscribes and starts clean": server `['A']`, rerender with `h.uid = 'u2'`; two subscriptions, `catalog` `[]`, `'loading'`.
18. "on the api setting the subscriber is never called": `h.source = 'api'`; `subscribeFirestoreCatalog` not called, `api.getCatalog` called once.

- [ ] **Step 3: Run to verify it fails**

Run: `npm --prefix ROOT/frontend test -- src/hooks/useCatalog.firestore.test.tsx`
Expected: FAIL (no Firestore source yet: case 1 sees no subscription).

- [ ] **Step 4: Implement** `useFirestoreCatalogSource.ts` and the `useCatalog` wiring, and the `catalogCache.ts` comment.

- [ ] **Step 5: Run**

Run: `npm --prefix ROOT/frontend test -- src/hooks/useCatalog.firestore.test.tsx src/hooks/useCatalog.test.ts src/hooks/useCatalog.status.test.ts src/hooks/useCatalog.drive.test.ts src/hooks/useCatalog.mirror.test.tsx src/hooks/firestoreCatalogLogic.test.ts`
Expected: PASS. The four older files are still unedited since Task 1. If one fails only because its `firebase/firestore` mock factory lacks an export the new code names (vitest reports `No "doc" export is defined on the mock`), add that one `vi.fn()` to the factory, say so in the task report, and change nothing else.
Then the gates.

- [ ] **Step 6: e2e still reads the route**

Run: `env PLAYWRIGHT_PORT=5191 npm --prefix ROOT/frontend run test:e2e -- e2e/smoke.spec.ts e2e/home-launcher.spec.ts e2e/settings-offline-charts.spec.ts`
Expected: all pass.

- [ ] **Step 7: Commit**

`git -C ROOT add frontend/src/hooks/useApiCatalogSource.ts frontend/src/hooks/useFirestoreCatalogSource.ts frontend/src/hooks/useCatalog.ts frontend/src/hooks/useCatalog.firestore.test.tsx frontend/src/services/catalogCache.ts`
`git -C ROOT commit -m "Web: useCatalog reads the route or Firestore by the build setting, and a session with no meta doc falls back to the route." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`

---

### Task 8: The chart-options registry from the meta doc

**Files:**
- Create: `ROOT/frontend/src/services/catalogMetaRead.ts`
- Create: `ROOT/frontend/src/services/chartOptionsRegistry.source.test.ts`
- Modify: `ROOT/frontend/src/services/chartOptionsRegistry.ts:1-6` (header), `:62-76` (`getChartOptionsRegistry`)

**Interfaces:**
- Consumes: `CATALOG_SOURCE` (Task 2), `catalogMetaFromDoc`, `CATALOG_META_COLLECTION`, `CATALOG_META_DOC` (Task 4).
- Produces: `readCatalogMetaRegistry(): Promise<ChartOptionsRegistry | null>` in `catalogMetaRead.ts` (relied on by Task 10): `getDoc(doc(db, 'catalogMeta', 'current'))`, then `snap.exists() ? catalogMetaFromDoc(snap.data()).registry : null`. It imports `db` from `@/firebase`.
- `getChartOptionsRegistry()`, `useChartOptionsRegistry()`, `FALLBACK`, `__resetChartOptionsRegistryCache()` keep their names and signatures.

The change, which is the decision:

```ts
async function fromRoute(): Promise<ChartOptionsRegistry> {
  try {
    const response = await fetch(ENDPOINT);
    if (!response.ok) throw new Error(`registry fetch ${response.status}`);
    return (await response.json()) as ChartOptionsRegistry;
  } catch {
    return FALLBACK;
  }
}

// Dynamic, so a test that imports this module (for FALLBACK) never loads src/firebase.ts.
async function fromMetaDoc(): Promise<ChartOptionsRegistry | null> {
  try {
    const { readCatalogMetaRegistry } = await import('./catalogMetaRead');
    return await readCatalogMetaRegistry();
  } catch {
    return null;
  }
}

export async function getChartOptionsRegistry(): Promise<ChartOptionsRegistry> {
  if (cache) return cache;
  cache = (async () => (CATALOG_SOURCE === 'firestore' ? await fromMetaDoc() : null) ?? fromRoute())();
  return cache;
}
```

The new header says where the registry comes from under each setting, that a missing or unreadable doc asks the route and then uses `FALLBACK` while the route exists (drift 5), and that lane 5 removes `fromRoute`. The stale "endpoint ships in Stage 4 Phase 2" sentences go.

- [ ] **Step 1: Write the failing test** `chartOptionsRegistry.source.test.ts`:

```ts
const h = vi.hoisted(() => ({ source: 'firestore' as 'api' | 'firestore', read: vi.fn() }));
vi.mock('./catalogSourceSetting', () => ({ get CATALOG_SOURCE() { return h.source; } }));
vi.mock('./catalogMetaRead', () => ({ readCatalogMetaRegistry: h.read }));
```

`beforeEach`: `__resetChartOptionsRegistryCache()`, `h.read.mockReset()`, `h.source = 'firestore'`, stub `fetch` with `vi.fn()`. `R = { options: [{ name: 'noIntro', category: 'structure', type: 'toggle', description: 'Skip the intro', label: 'Skip intro' }], choices: [] }`. Cases:
1. "the meta doc's registry, with no request": `h.read` resolves `R`; the result is `R`; `fetch` not called.
2. "no doc: the route": `h.read` resolves `null`; `fetch` resolves `{ ok: true, json: async () => R2 }`; the result is `R2`; `fetch` called once with a URL ending `/api/v2/chart-options-registry`.
3. "the read fails and the route fails: FALLBACK": `h.read` rejects, `fetch` rejects; the result is `FALLBACK` (`toBe`).
4. "three callers, one read": three concurrent calls; `h.read` called once; all three results are `R`.
5. "on the api setting the doc is never read": `h.source = 'api'`, `fetch` resolves `R`; `h.read` not called.

- [ ] **Step 2: Run to verify it fails**

Run: `npm --prefix ROOT/frontend test -- src/services/chartOptionsRegistry.source.test.ts`
Expected: FAIL (cases 1 and 4 see a `fetch` call; `./catalogMetaRead` cannot be resolved).

- [ ] **Step 3: Implement** `catalogMetaRead.ts` and the change above.

- [ ] **Step 4: Run**

Run: `npm --prefix ROOT/frontend test -- src/services/chartOptionsRegistry.source.test.ts src/services/chartOptionsRegistry.test.ts src/services/chartOptionsRegistry.contract.test.ts src/components/RenditionChips.test.tsx src/types/renditionPipeline.test.ts src/utils/renditionChipLogic.test.ts src/components/SetlistViewer.navReemission.test.tsx src/components/SetlistViewer.filterBar.test.tsx`
Expected: PASS, the seven older files unedited. They import the real module without mocking `@/firebase`; passing in the worktree (no `.env`) is the proof the dynamic import keeps Firebase out of their graph.
Then the gates.

- [ ] **Step 5: e2e on the registry route**

Run: `env PLAYWRIGHT_PORT=5191 npm --prefix ROOT/frontend run test:e2e -- e2e/chart-options-key-row.spec.ts e2e/chart-options-selection.spec.ts e2e/setlist-row-layout.spec.ts`
Expected: all pass (these abort or answer `**/api/v2/chart-options-registry`, which e2e still asks).

- [ ] **Step 6: Commit**

`git -C ROOT add frontend/src/services/catalogMetaRead.ts frontend/src/services/chartOptionsRegistry.ts frontend/src/services/chartOptionsRegistry.source.test.ts`
`git -C ROOT commit -m "Web: on the Firestore setting the chart-options registry comes from catalogMeta/current, then the route, then the bundled copy." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`

---

### Task 9: The dev emulator seed writes catalog rows and the meta doc

**Files:**
- Create: `ROOT/frontend/scripts/emulator-catalog-seed.json`
- Create: `ROOT/frontend/src/hooks/emulatorCatalogSeed.test.ts`
- Modify: `ROOT/frontend/scripts/seed-emulator.mjs:1-8` (header), `:9-25` (imports and the Firestore client), `:27-38` (write the docs before `process.exit(0)`)

**Interfaces:**
- Consumes: `publishedSongToSummary`, `snapshotToCatalogRows` (Task 3), `catalogMetaFromDoc`, `metaVerdict` (Task 4).
- Produces: under `npm run dev:emulator`, the emulator holds three public BarStock charts and `catalogMeta/current`, so `VITE_CATALOG_SOURCE=firestore npm run dev:emulator` shows a Browse list. Nothing else reads the JSON.

The JSON's shape: `{ "publishedSongs": { "<docId>": { …doc… } }, "catalogMeta": { "current": { …doc… } } }`. No timestamps in the file: the seed adds `updatedAt: serverTimestamp()` to each song and `syncedAt: serverTimestamp()` to the meta doc.

- [ ] **Step 1: Generate the song docs, do not type them.** They are the three e2e charts of `tools/seed_staging_barstock.py:98-180` (doc ids `fixture-paged-short-song`, `fixture-paged-long-song`, `fixture-paged-lyrics-song`). This prints them with a fixed date and without `updatedAt`:

Run: `/Library/Frameworks/Python.framework/Versions/3.10/bin/python3 -c "import json, sys; from datetime import datetime, timezone; sys.path.insert(0, 'ROOT/tools'); sys.path.insert(0, 'ROOT'); import seed_staging_barstock as s; docs = s.fixture_docs(datetime(2026, 11, 12, tzinfo=timezone.utc)); [d.pop('updatedAt') for d in docs.values()]; print(json.dumps(docs, indent=2, ensure_ascii=False))"`
Expected: a JSON object with the three ids, each with `"format": "barstock"`, `"audiences": ["public"]`, `"coreModified": "2026-11-12T00:00:00+00:00"`, `"firstPublishedAt": "2026-11-12T00:00:00.000Z"` and a `chartContent` starting `Title: Paged`.

Write `emulator-catalog-seed.json` with that object as `publishedSongs` and this `catalogMeta`:

```json
"catalogMeta": {
  "current": {
    "providers": {
      "standard": {"id": "standard", "name": "Eric Royer", "includeVersion": "emulator-seed"},
      "custom": {"id": "custom", "name": "Custom Charts", "includeVersion": "emulator-seed"}
    },
    "chartOptionsRegistry": {
      "options": [{"name": "noIntro", "category": "structure", "type": "toggle", "description": "Skip the intro", "label": "Skip intro"}],
      "choices": []
    },
    "catalogDbHash": "emulator-seed",
    "builtAt": "2026-11-12T00:00:00"
  }
}
```

- [ ] **Step 2: Write the failing test** `emulatorCatalogSeed.test.ts`, importing `../../scripts/emulator-catalog-seed.json`:
1. "three public BarStock rows, in route order": `snapshotToCatalogRows(Object.values(seed.publishedSongs))` titles are `['Paged Long Song', 'Paged Lyrics Song', 'Paged Short Song']`; every row passes `isBarstockSong` (`types/catalog.ts:171`) and has `default_key` `'c'`; every doc's `audiences` is `['public']`.
2. "the meta doc is one a client uses": `catalogMetaFromDoc(seed.catalogMeta.current)` has non-null `providers` and `registry`, and `metaVerdict({ exists: true, fromCache: false, meta })` is `'use'`.
3. "no timestamps in the file": no song doc has `updatedAt` and the meta doc has no `syncedAt` (the seed adds them).

- [ ] **Step 3: Run it red, then green.** Write the test before saving the JSON's `catalogMeta` block (save `publishedSongs` only), run it, and see case 2 fail; then add the block and run it again.

Run: `npm --prefix ROOT/frontend test -- src/hooks/emulatorCatalogSeed.test.ts`
Expected: FAIL on case 2 without the block; PASS with it.

- [ ] **Step 4: Change the seed.** After the Auth account, the script reads the JSON (`fs.readFileSync(new URL('./emulator-catalog-seed.json', import.meta.url))`), connects Firestore with `connectFirestoreEmulator(getFirestore(app), 'localhost', 8080, { mockUserToken: 'owner' })` (the owner token bypasses rules, as `src/test/firestoreEmulator.ts:34-35` does; `publishedSongs` and `catalogMeta` allow no client write), and `setDoc`s each song with `updatedAt: serverTimestamp()` and the meta doc with `syncedAt: serverTimestamp()`, awaited, before `process.exit(0)`. It prints `✅ Seeded emulator catalog: 3 charts and catalogMeta/current`. A failed write prints the error and exits 1. The header comment says what it seeds and that the rows show only under `VITE_CATALOG_SOURCE=firestore`. `package.json` is not changed: `dev:emulator` keeps the build's setting.

- [ ] **Step 5: Gates.** The seed itself runs only under `npm run dev:emulator`, which starts Vite on 5180 and is for Nico (For Nico, optional check); no task runs it.

- [ ] **Step 6: Commit**

`git -C ROOT add frontend/scripts/emulator-catalog-seed.json frontend/scripts/seed-emulator.mjs frontend/src/hooks/emulatorCatalogSeed.test.ts`
`git -C ROOT commit -m "Web: the dev emulator seed writes three catalog charts and catalogMeta/current, so the Firestore source has rows locally." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`

---

### Task 10: The Firestore source against the emulator, including what the sync tool writes

**Files:**
- Create: `ROOT/frontend/src/services/firestoreCatalogSource.emulator.test.ts`

**Interfaces:**
- Consumes: `subscribeFirestoreCatalog` (Task 6), `readCatalogMetaRegistry` (Task 8), `createEmulatorClients` (`src/test/firestoreEmulator.ts`), lane 1's `tools/sync_catalog.py` and `test_catalog_sync_emulator.song_rows` (read-only, run as a child process).
- Produces: spec 6.1 item 4 (the frontend half). It runs inside the existing `npm run test:emulator` (`vitest.emulator.config.ts` includes `src/**/*.emulator.test.ts`), which CI's `emulator` job already runs with Python and `firebase-admin` installed. No `ci.yml` change.

Structure (follow `src/services/setlistFirestoreService.emulator.test.ts:9-55`): `const clients = createEmulatorClients()`, `fixtureDb = clients.fixtures()`, `let emulatorDb = clients.asUser('reader')`, and `vi.mock('@/firebase', () => ({ get db() { return emulatorDb; }, auth: {} }))` before a dynamic `await import('./catalogMetaRead')`. `beforeEach`: `await clients.clear()`. `afterAll`: `await clients.cleanup()`. A helper `firstServerRows(db)` subscribes and resolves on the first `onRows` with `fromCache: false` (a 10 s timeout fails the test), then unsubscribes; `firstServerMeta(db)` likewise for `onMeta`.

Part A, docs written by the test (revive the contract fixture's `__timestamp__` values with `Timestamp.fromMillis(Date.parse(iso))`, as in Task 3):
1. "a signed-in reader gets the public rows, mapped and in route order": fixtures write the contract docs "a standard chart, every field set" (id `all-of-me`), "a BarStock chart with content and an edit time" (id `monday`) and "a doc missing every optional field" (id `bare`), plus `publishedSongs/hidden` `{ title: 'Hidden', audiences: [] }`. Expected rows: exactly the three fixture `row`s in the order All of Me, Bare, Monday Comes too Early (`toEqual`); `Hidden` absent. This also proves the Timestamp round trip gives the route's `updated_at` string `2026-10-01T12:00:00.123000+00:00`.
2. "the meta doc arrives with its providers and registry": fixtures write the Task 4 `LANE1` doc (with `syncedAt: Timestamp.now()`); `firstServerMeta` gives `exists: true`, `meta.providers` equal to `LANE1.providers`, `meta.registry` equal to `LANE1.chartOptionsRegistry`.
3. "no meta doc reads as missing from the server": nothing written; `{ exists: false, fromCache: false, meta: null }`.
4. "readCatalogMetaRegistry reads the registry through the app's db": with `LANE1` written, `await readCatalogMetaRegistry()` equals `LANE1.chartOptionsRegistry`; with nothing written, `null`.
5. "a signed-out client is refused on both listeners": subscribe with `clients.unauthenticated()`; `onRowsError` and `onMetaError` each receive an error whose `code` is `'permission-denied'`.

Part B, docs written by lane 1's tool (timeout 120 s):
6. "what tools/sync_catalog.py --apply writes maps to the rows and providers the route would serve". Find the repo root as `fileURLToPath(new URL('../../../', import.meta.url))` and the interpreter as `process.env.PYTHON || 'python3'` (the rule of `scripts/run-emulator-tests.mjs:12-13`). Make a temp dir (`mkdtempSync`). Run Python once with this program to build a three-song `catalog.db` and a `Wrappers/` beside it, exactly as `test_catalog_sync_emulator.py:96-111` does (argv 1 is the repo root, argv 2 the temp dir):

```python
import json, sys
from pathlib import Path
root, out = Path(sys.argv[1]), Path(sys.argv[2])
sys.path.insert(0, str(root))
import build_catalog
from test_catalog_sync_emulator import song_rows
conn = build_catalog.create_database(out / 'catalog.db')
for row in song_rows():
    build_catalog.insert_song(conn, row)
conn.execute("INSERT INTO metadata (key, value) VALUES ('providers', ?)", (json.dumps({'standard': {'id': 'standard', 'name': 'Eric Royer', 'includeVersion': 'abc123'}, 'custom': {'id': 'custom', 'name': 'Custom Charts', 'includeVersion': 'abc123'}}),))
conn.execute("INSERT INTO metadata (key, value) VALUES ('built_at', '2026-11-09T16:51:00')")
conn.commit()
conn.close()
(out / 'Wrappers').mkdir()
(out / 'Wrappers' / 'options.json').write_text('[{"name": "noIntro", "type": "toggle", "description": "Skip the intro"}]')
(out / 'Wrappers' / 'choices.json').write_text('[]')
```

Then run `tools/sync_catalog.py --project demo-musicforge --db <tmp>/catalog.db --wrappers <tmp>/Wrappers --apply --min-rows 3` with `env: process.env` (it carries `FIRESTORE_EMULATOR_HOST` from `emulators:exec`). Expect exit 0 and stdout containing `target: emulator at` and `read-back passed`; on failure the assertion message carries the last 2,000 characters of stdout and stderr. Then read as `reader`:
- rows titled `['All of Me', 'Body and Soul', 'Cherokee']`, every `format` `'standard'`, none with `chart_content` or `updated_at`;
- All of Me: `default_key` `'c'`, `whatkey_octave` `-1`, `has_lyrics` `false`, `public` `false`, `available_params` `['key', 'octave', 'noIntro']`, `available_options` `{ toggles: ['noIntro', 'noOutro'], choices: { singerGender: ['male', 'female'], clef: ['treble', 'bass'] } }`, `presets` equal to `song_rows()`'s two presets, `tempo_bpm` `132`, no `chart_id`;
- Body and Soul: `default_key` `'df'`, `public` `true`, `song_id` `'song-123'`, `chart_id` `'chart-456'`, `chart_sha256` `'ab'` repeated 32 times, `first_published_at` `'2025-03-04T05:06:07.123Z'`, `whatkey_octave` `1`;
- Cherokee: `default_key` `'bf'`, `whatkey_octave` `0`, `has_lyrics` `true`, `public` `false`;
- the meta doc: `meta.providers.standard.includeVersion` and `meta.providers.custom.includeVersion` both `'abc123'`; `meta.registry.options[0]` matches `{ name: 'noIntro', label: 'Skip intro' }`.

If a value differs, compare it with what lane 1 wrote (read the doc with the fixtures client) before changing the mapper: the mapper must equal the route's mapping, and the route's mapping is pinned by the shared fixture.

- [ ] **Step 1: Write the test file** as above.

- [ ] **Step 2: Run it under the emulator.** Port 8181 must be free. Java comes from `scripts/test-emulator.mjs:9-15` on macOS.

Run: `env PYTHON=/Library/Frameworks/Python.framework/Versions/3.10/bin/python3 npm --prefix ROOT/frontend run test:emulator`
Expected: every emulator suite passes, the new file with 6 tests, then the pytest file `test_band_unshare_emulator.py` passes. This command was assembled from `package.json:21`, `scripts/test-emulator.mjs` and `scripts/run-emulator-tests.mjs` and was not run while planning. If the emulator cannot start, report the first error line; do not change the scripts.

- [ ] **Step 3: Gates** (the unit suite excludes `*.emulator.test.ts`, `vitest.config.ts:9`).

- [ ] **Step 4: Commit**

`git -C ROOT add frontend/src/services/firestoreCatalogSource.emulator.test.ts`
`git -C ROOT commit -m "Web: the Firestore catalog source against the emulator, including the rows and meta doc lane 1's sync tool writes." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`

---

### Task 11: The flip (held for Nico; not executed with Tasks 1 to 10)

Run this task only when Nico says so, after the preview smoke in "For Nico" passed. It is its own branch and PR, cut from `origin/main` after a fetch.

**Files:**
- Modify: `ROOT/frontend/src/services/catalogSourceSetting.ts` (the `DEFAULT_CATALOG_SOURCE` line)
- Modify: `ROOT/frontend/src/services/catalogSourceSetting.test.ts` (the "defaults to the route until the flip" case)

- [ ] **Step 1: Change the test** to `it('defaults to Firestore since the flip', () => { expect(DEFAULT_CATALOG_SOURCE).toBe('firestore'); });`.

- [ ] **Step 2: Run to verify it fails**

Run: `npm --prefix ROOT/frontend test -- src/services/catalogSourceSetting.test.ts`
Expected: FAIL on that case only.

- [ ] **Step 3: Flip the line** to `export const DEFAULT_CATALOG_SOURCE: CatalogSource = 'firestore';`.

- [ ] **Step 4: Run** the Step 2 command. Expected: PASS. Then the gates. The e2e suite is unaffected (always `api`), and so is the rest of the unit suite (pinned to `api` in `vitest.config.ts`, Task 2).

- [ ] **Step 5: Commit**

`git -C ROOT add frontend/src/services/catalogSourceSetting.ts frontend/src/services/catalogSourceSetting.test.ts`
`git -C ROOT commit -m "Web: the catalog, its Include versions and the chart-options registry come from Firestore by default." -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`

---

## Not in this lane

- Lane 5 deletes the routes, the `api` branch, `useApiCatalogSource`, the route fallback of Task 7, `fromRoute` in the registry, and `api.getCatalog` (or moves it behind the e2e seam), and changes `tools/smoke/readability-sweep.mjs` and the docs (spec section 7).
- `mergeCatalog`'s sort (open question 1) and the second-row code (the cleanup PR).
- The `publishedSongs` read rule (spec 2.2, "given up" item 4).
- Removing `@tanstack/react-query`: it still has a consumer after Task 1 (`ChartOptionsModal.tsx` uses `useQueryClient`).
- The silent session-wide fallback to the route (a missing or invalid meta doc, or a meta listener error): lane 5 deletes the route, so lane 5 must decide what replaces the fallback.

## For Nico

**Order.**
1. Merge the lane 2 PR (Tasks 1 to 10). Vercel deploys it; the default is the route, so readers see nothing new. Run smoke 1.
2. Bring staging's catalog and meta doc up to date (step 2).
3. Point https://preview.musicforge.org at a branch built with the Firestore setting (step 3) and run smoke 2 there.
4. When smoke 2 passes, tell the session "run the flip" (Task 11). Merging that PR deploys the flip. Run smoke 3.
5. Afterwards: remove the Preview variable and update the preview line in `CLAUDE.md` (step 5).

Prod already has what the flip needs: lane 1 wrote `catalogMeta/current` on prod (11-12). To look again: https://console.firebase.google.com/project/jazz-picker/firestore/data/~2FcatalogMeta~2Fcurrent shows `providers` and `chartOptionsRegistry`.

### Smoke 1: prod after the lane 2 merge (nothing should change)

Needs: Edge, signed in at https://www.musicforge.org, about three minutes after the merge (Vercel deploys on push to main).

1. Open https://www.musicforge.org/browse in Edge. Open DevTools, Network tab, type `api/v2` in the filter box.
2. Reload the page once.

**Pass:** the song list fills; the Network list shows one request to `/api/v2/catalog` with status 200, and none to `/api/v2/songs`.
**Fail:** the list stays empty, or a request to `/api/v2/catalog` fails. A request to `/api/v2/songs` means the tab still runs the old build: reload once more and look again.

### Step 2: staging's catalog rows and meta doc

Staging's `publishedSongs` is synced by hand (its backend is stale). These use Application Default Credentials (on the laptop since 11-11). The dry run was run in the plan review on 11-12 with the laptop's Nov 10 `catalog.db`: reads work, and it reported `rows: 6 to create, 842 to update, 0 unchanged, 0 duplicates to prune, 0 to remove` and `meta: catalogMeta/current would be written`, so `--apply` will rewrite almost every staging row. A write was not attempted; if `--apply` stops with a permission error for `musicforge-staging`, tell me.

================

📋 **COPY THE BELOW** (prod's catalog.db, which staging also loads):

```
aws s3 cp s3://musicforge-pdfs/catalog.db /Users/nico/src/musicforge/catalog.db
```

================

================

📋 **COPY THE BELOW** (dry run against staging, writes nothing):

```
/Library/Frameworks/Python.framework/Versions/3.10/bin/python3 /Users/nico/src/musicforge/tools/sync_catalog.py --project musicforge-staging --db /Users/nico/src/musicforge/catalog.db --wrappers /Users/nico/src/musicforge/lilypond-data/Wrappers
```

================

Read the output. **Go on** when it ends with `(re-run with --apply to write)` and shows a `rows:` line and a `meta:` line. **Stop and tell me** on a `refused:` line, an `--apply would be refused` line (more than 25 synced charts would be removed), or a traceback.

================

📋 **COPY THE BELOW** (writes staging):

```
/Library/Frameworks/Python.framework/Versions/3.10/bin/python3 /Users/nico/src/musicforge/tools/sync_catalog.py --project musicforge-staging --db /Users/nico/src/musicforge/catalog.db --wrappers /Users/nico/src/musicforge/lilypond-data/Wrappers --apply
```

================

**Pass:** the last line starts `read-back passed:`, and https://console.firebase.google.com/project/musicforge-staging/firestore/data/~2FcatalogMeta~2Fcurrent shows the doc with `providers` and `chartOptionsRegistry`.
**Fail:** a `read-back FAILED:` line, or the console says "No such document". Tell me before step 3.

### Step 3: a preview built with the Firestore setting

The variable is scoped to one Preview branch, so other PR previews stay on the route (open question 2). Order matters (changed in the plan review 11-12): the branch first, because Vercel may refuse a variable or a domain pin for a branch it cannot find (not verified either way); then the variable; then the domain; then an empty commit so a build runs with the variable (the first build ran without it). The `vercel env` commands use the flags that Vercel CLI 65.12.1 documents in `vercel env add --help`; they have not been run.

================

📋 **COPY THE BELOW** (create the branch from main, one line at a time):

```
git -C /Users/nico/src/musicforge fetch origin
git -C /Users/nico/src/musicforge push origin origin/main:refs/heads/preview/retire-fly-lane-2
```

================

================

📋 **COPY THE BELOW** (the setting, for that one preview branch):

```
vercel env add VITE_CATALOG_SOURCE --environment preview --git-branch preview/retire-fly-lane-2 --value firestore --no-sensitive --yes --cwd /Users/nico/src/musicforge
```

================

================

📋 **COPY THE BELOW** (point the preview host at that branch):

```
vercel api -X PATCH "/v9/projects/prj_LcLE4ARpN3p8HRFtTb3iXzztfsYw/domains/preview.musicforge.org?teamId=team_7gdEQHM9IVq1laZKkNPOGOws" -f gitBranch=preview/retire-fly-lane-2
```

================

================

📋 **COPY THE BELOW** (an empty commit on that branch, so a build runs with the setting; one line at a time):

```
git -C /Users/nico/src/musicforge worktree add /Users/nico/src/musicforge-wt/preview-fly2 preview/retire-fly-lane-2
git -C /Users/nico/src/musicforge-wt/preview-fly2 commit --allow-empty -m "Preview: build with VITE_CATALOG_SOURCE=firestore"
git -C /Users/nico/src/musicforge-wt/preview-fly2 push origin preview/retire-fly-lane-2
git -C /Users/nico/src/musicforge worktree remove /Users/nico/src/musicforge-wt/preview-fly2
```

================

Wait about three minutes for the preview build.

### Smoke 2: the preview, before the flip

Self-contained. Preview runs against staging Firebase and the stale staging backend, so the account there is a staging account (a first sign-in asks for an instrument: pick any).

Needs: Edge. Sign in at https://preview.musicforge.org with Google.

1. Open https://preview.musicforge.org/browse. Open DevTools: the Network tab with `api/v2` in the filter box, and the Console. Reload once.
   **Pass:** the list fills (about 850 songs); with Sort set to Title it runs in title order from the first row to the last; the Console shows `[catalog] reading publishedSongs from Firestore`; the Network list shows no request to `/api/v2/catalog`, `/api/v2/songs` or `/api/v2/chart-options-registry`. Then open https://preview.musicforge.org/browse in a second tab with DevTools open: it passes the same three checks.
   **Fail:** the list is empty or out of order; or a request to `/api/v2/catalog` appears, together with a Console line ending `using /api/v2/catalog for this session` (the client found no `catalogMeta/current` on staging: redo step 2).
2. With Sort set to Title and nothing in the search box, scroll the list to the titles starting with "In".
   **Pass:** "The “In” Crowd" comes right after "In a Sentimental Mood" (the route's order).
   **Fail:** "The “In” Crowd" sits near the top of the list instead. (Only if this staging account has Google Drive connected with charts in it is that today's order and not a fail: open question 1.)
3. Open All of Me from the list, then open Chart Options from the key chip.
   **Pass:** the modal opens with its options (chords, lyrics and so on), and still no request to `/api/v2/chart-options-registry` appears.
   **Fail:** the modal is empty or shows an error. (The chart itself is drawn by the stale staging backend; if the chart fails to open but Chart Options works, that is not this lane.)
4. Set Network throttling to Offline and reload https://preview.musicforge.org/browse.
   **Pass:** the list still fills, and within about five seconds the notice that starts "Can't reach the server" and ends "Some may be out of date." appears. Then set throttling back to No throttling: the notice clears by itself within a few seconds, with no reload.
   **Fail:** an empty list, the notice "Can't reach the server, and this device has no saved copy of the catalog yet.", or a notice that stays after going back online.
5. Optional on preview (the staging backend is stale; smoke 3 covers it on prod). Open https://preview.musicforge.org/browse in a second window. In the first, open https://preview.musicforge.org/songforge, tap New Draft, change the `Title:` line to `Smoke Lane 2`, and tap "Add to Catalog".
   **Pass:** within five seconds the second window lists "Smoke Lane 2", with no reload. Then in the first window, on the "Smoke Lane 2" row of the drafts list, tap the × titled "Remove from catalog": within five seconds it leaves the second window's list.
   **Skip:** the button reads "Save to my charts" (this account's drafts go to Drive), or "Add to Catalog" shows an error.

Optional, local: `VITE_CATALOG_SOURCE=firestore npm --prefix /Users/nico/src/musicforge/frontend run dev:emulator`, then http://localhost:5180/browse signed in as `dev@example.com` / `devpassword123` lists "Paged Long Song", "Paged Lyrics Song" and "Paged Short Song".

### Smoke 3: prod after the flip

This is spec 6.2, restated and corrected where the code moved (drift 7). Run it about three minutes after the flip PR merges.

Needs: Edge, signed in at https://www.musicforge.org on the owner's account, DevTools open: the Network tab with `api/v2` in the filter box, and the Console.

1. Open https://www.musicforge.org/browse and reload once.
   **Pass:** the list fills and, with Sort set to Title, runs in title order from the first row to the last; the Console shows `[catalog] reading publishedSongs from Firestore`; the Network list shows no request to `/api/v2/catalog`, `/api/v2/songs` or `/api/v2/chart-options-registry`. Repeat this step signed in on the device-path smoke account.
   **Fail:** any of the three requests appears, a Console line ending `using /api/v2/catalog for this session` appears, the list is empty, or rows are out of order. (An account with Drive charts orders "The “In” Crowd" near the top, as it did before the flip: open question 1. That alone is not a fail.)
2. Open All of Me from the list, then open Chart Options from the key chip.
   **Pass:** the modal opens with the same options it showed before the flip, and no request to `/api/v2/chart-options-registry` appears.
   **Fail:** it is empty or errors.
3. Open https://www.musicforge.org/browse in a second window. In the first, open https://www.musicforge.org/songforge, tap New Draft, change the `Title:` line to `Smoke Lane 2`, and look at the publish button.
   - If it reads "Save to my charts", this account's drafts go to Drive and this step cannot test the catalog: delete the draft, sign in as an account without Google Drive connected whose button reads "Add to Catalog", and start this step again.
   - Tap "Add to Catalog".
   **Pass:** the second window lists "Smoke Lane 2" within five seconds, with no reload.
   **Fail:** it appears only after a reload, or not at all.
4. In the first window, on the "Smoke Lane 2" row of the SongForge drafts list, tap the × titled "Remove from catalog".
   **Pass:** it leaves the second window's list within five seconds, with no reload.
   **Fail:** it stays until a reload.
5. In DevTools set Network throttling to Offline and reload https://www.musicforge.org/browse.
   **Pass:** the list still fills, and within about five seconds the notice that starts "Can't reach the server" and ends "Some may be out of date." appears (`frontend/src/hooks/catalogStatusLogic.ts:78`). Set throttling back to No throttling: the notice clears by itself within a few seconds, with no reload.
   **Fail:** an empty list, the other notice ("…has no saved copy of the catalog yet."), or a notice that stays.
6. Online, open https://www.musicforge.org/setlists and open "Nico tunes". If it is not saved offline, save it offline now. Set Network throttling to Offline and open a chart from it.
   **Pass:** the chart opens. If the setlist was saved offline before the flip, this also proves the Include version reaches the cache key the same way from either source (`frontend/src/components/setlistPrefetch.ts:80`).
   **Fail:** it reports that it cannot load.

### The way back

Before lane 5 the route still answers. The one-step way back is to revert the flip PR (tell the session "revert the flip"; the revert deploys on merge). The other way is two steps, the Production variable and then a redeploy, and the variable must be removed again later or it silently overrides the code default:

================

📋 **COPY THE BELOW** (the route for production builds):

```
vercel env add VITE_CATALOG_SOURCE --environment production --value api --no-sensitive --yes --cwd /Users/nico/src/musicforge
```

================

Then redeploy the current production deployment from the Vercel dashboard (Deployments, the newest Production row, its menu, Redeploy); the variable takes effect at build time only. The Cache API copy is shared by both sources, so offline behaviour is the same either way.

### Step 5: after the flip

The preview variable is no longer needed once production defaults to Firestore.

================

📋 **COPY THE BELOW** (remove the preview-only variable):

```
vercel env rm VITE_CATALOG_SOURCE --environment preview --git-branch preview/retire-fly-lane-2 --yes --cwd /Users/nico/src/musicforge
```

================

Owed in `CLAUDE.md`: the Deployment paragraph names `feat/bundle-lane-a` as the preview pin; it is now `preview/retire-fly-lane-2` (repoint it again with the same `vercel api` command if wanted). Also a Docs line for this plan.

**Known risks, plainly.**
- A first load on a device with an empty Firestore cache while Firestore is unreachable shows the Cache API copy if this browser has one after five seconds, else stays on loading until the SDK decides it is offline and then shows "unavailable"; it recovers by itself when Firestore answers. The route did better only on a network that blocks Firestore but not the app, and such a network already stops sign-in from loading a profile, so the catalog never loads there today either.
- A sync that rewrites many rows commits in batches of 500; an open tab may show a half-applied catalog for up to two seconds after the last batch. Lane 1's changed-only writes make that rare (one doc per chart push).
- Memory: the SDK holds whole docs (`coreFiles`, `chartContent`) for the listener, as it already does today; the app keeps only mapped rows, which replace the route's rows of the same shape.
- A staging client with no `catalogMeta/current` reads the stale staging route for the session (smoke 2, step 1 catches it).
- A tab opened before the flip keeps calling the route until it reloads; that works until lane 5 deletes the route, and lane 5 waits seven quiet days for this reason.
