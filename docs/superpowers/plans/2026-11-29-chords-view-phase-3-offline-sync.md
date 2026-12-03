# Chords view, Phase 3 (the rest): Lyrics per account, offline forms, the Groove Sync follower. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The chords view keeps its Lyrics choice per account, opens offline from forms held on the device, and a Groove Sync follower of a leader on the chords view shows the same chart, projected from the same form file.

**Architecture:** **Web.** The Lyrics switch is a new field of the account's `barstockDefaults`, read and written as the barlines and text step are. Forms are held in their own small IndexedDB database beside the score mirror, reached through four new `ScoreMirror` methods, filled by a form pass the device library loop runs after the Core pass, and read store-first by one function (`readCoreForm`) that both the chords view and the follower use. A leader on the chords view says so on the wire (`view: 'chords'`); the follower resolves that to the same form by the leader's Core hash and projects it with the same `chordsViewChart` the leader used, falling back to the PDF path it uses today when the form cannot be had.

**Tech Stack:** React, TypeScript, vitest (happy-dom / jsdom), fake-indexeddb.

**Spec:** `docs/superpowers/specs/2026-11-29-chords-view-and-form-file-design.md` (section 4 "Fetch, offline and a missing file", section 6 "The mount site", "Phases" item 3, open questions 6 and 10). Phase 2 (`docs/superpowers/plans/2026-11-29-chords-view-phase-2.md`) and the fit (`2026-11-29-chords-view-fit.md`) are merged.

## Global Constraints

- Platform: **Web**. Every commit subject starts `Web:` and the message ends with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Working tree: `/Users/nico/src/musicforge/.claude/worktrees/chords-phase-3` (written `<tree>` below). File tools and absolute paths only; never `cd dir && cmd` in Bash; `git -C <tree>`. Do not touch `/Users/nico/src/musicforge` itself.
- Gates, every task: `npm --prefix <tree>/frontend test -- <files>` for the task's tests, then the whole suite `npm --prefix <tree>/frontend test`, `npm --prefix <tree>/frontend run lint`, and `<tree>/frontend/node_modules/.bin/tsc -b <tree>/frontend`. All green except `src/hooks/useIncludeStamp.import.test.tsx`, which fails on the laptop only. One commit per task.
- Extract-and-test: pure logic lives in `*Logic.ts` / `*Helpers.ts` / `lib/` files with a co-located test; hooks and components are thin shells.
- Reader-facing text goes in `frontend/src/content/*.json` (`chordsView.json` for this feature), never inline in a component. This plan adds no new reader-facing text.
- Nothing in "Your view" enters a `ChartRendition` or leaves the account. The Lyrics choice is stored on the user's own profile doc and is never written to a setlist item, a rendition, or the Groove Sync session.
- Nothing may take the accessible names "Chart Options" or "Chart Viewing Options". "Chord chart", "Sheet music", "Your view" and "Lyrics" keep their exact text.
- A UI task names its mount site: what each parent does with the callback, tested at the parent (`App` level for the chords view), per spec section 6.
- Timestamps are stored in UTC (none are added by this plan).
- Browser tests run headless with Edge. No e2e is required; `frontend/e2e/chords-view.spec.ts` must still pass unchanged (Task 9 runs it).
- The form file path stays `neonscribe/forms/v1/<core sha256>.json` (`formUrl`). A form is usable only when its `coreSha256` equals the hash it was asked for.
- Out of scope: the "chords over later verses" switch (#1090), the fit, retiring `derivedCharts` (the hook, service, rule and the follower's dead `derived` branch stay), the Phase 4 preference, any backend or `firestore.rules` change (the rules validate no `currentSong` field and no `users/{uid}` field).

## Where the spec and the code disagree (the code is today, the spec is the target)

1. **The store.** Spec section 4: a fourth store `forms` in `musicforge-mirror`, "its first version bump". Code: the database is per user, `musicforge-mirror-<uid>` (`contexts/MirrorContext.tsx`), opened at version 1 by `openDb` in `storage/scoreMirror.ts`, which sets no `onversionchange` and resolves `undefined` on `onblocked`. A tab still running today's build holds a version-1 connection it will never close (open tabs are not reloaded on deploy: `services/serviceWorkerRegistration.ts`, `onNeedReload: () => {}`), so a new tab's version-2 open would be blocked and that tab's whole mirror would become a no-op: Cores unread, and the library loop refetching every Core into nothing. This plan keeps forms in their own database (Decision 1).
2. **Which forms to fetch.** Spec: "a form is fetched for each `rel:` score whose hash has none". This plan plans from the library rows the Core pass is given (`libraryRowsOf`), which after a successful Core pass is the same set of hashes, without a second strict `listHeads` (Decision 2).
3. **The follower today.** Spec section 6 says a follower of a chords-view leader "falls back as it does today for a song with no `derivedCharts` doc (the PDF)". Code since #1138: no resolver returns `derived`; every `source: 'barstock'` share of a LilyPond row opens the PDF (`fromHolding` case `'generate'`, `resolveFollowerChartSource`), and the follower's `useDerivedChartLookup` call is dead code. `docs/GROOVE_SYNC.md` says the same.
4. **The wire.** `docs/GROOVE_SYNC.md` says the chords view added no session field. A leader on a derived chart from an older build (on `derivedCharts`) and one on the new chords view send the same `currentSong` (`source: 'barstock'`, the sheet's `chartId` and `version`), so the follower cannot tell them apart. This plan adds `view: 'chords'` (Decision 4).
5. **A latent bug found on the way.** `decodeBarstockEntry` in `services/perSongPrefsLogic.ts` keeps a `barstockDefaults` object only if it holds one of `textScale`, `spacing`, `vSpacing`, `showBarlines`. A profile whose defaults hold only `pageTextStep` or `barlineStyle` (what `BarstockViewer` writes from an empty start) decodes to `undefined`, so those settings read as the defaults on the next load. The new field has the same hole, so Task 1 fixes all three.

## Decisions made in this plan (for Nico to overrule)

1. **Forms live in their own database, `musicforge-mirror-<uid>-forms`, version 1**, reached through the same `ScoreMirror` object. Reason: no version bump of the mirror, so an old open tab can never block the new build's Cores. It opens lazily on the first form call, so no Core read waits on it, and it sets `onversionchange` to close itself so a later bump of it is safe. To overrule: bump `musicforge-mirror` to 2 in `openDb` and add `onversionchange`; Task 2's interface is unchanged.
2. **The form pass plans from the library rows**, not the `rel:` heads (see disagreement 2). A row whose Core is missing from the bucket still gets its form, so its chords view opens offline.
3. **The form pass runs after the Core pass, inside the same loop turn, and stops between chunks when the loop's inputs change** (a new row list, Include version, mirror, uid, or the switch off), so a catalog change never waits behind ~850 form GETs. Forms it did not reach are fetched on the next pass. It sends no beacon; it logs one `[forms]` console line (not `[library]`, which the existing tests count).
4. **A new wire field, `view: 'chords'`,** sent by a BarStock leader whose viewer is `derived` (only `useChordsView` ever opens one: `SWITCH_TO_DERIVED_CHART` is the only action that sets `derived: true`, and `App`'s `useChordsView` is its only caller). A leader without it, an older build on a `derivedCharts` chart included, keeps today's behaviour: the follower opens the PDF. It is not a rendition field and is not part of song identity.
5. **The follower uses the leader's `version` as the form's hash**, not its own row's `chart_sha256`, so both draw from the same file; and it upgrades to the chords view only where it holds a LilyPond copy of the chart (a hosted LilyPond row or a Drive LilyPond row: the `generate` and `render-route` outcomes with an entry). A follower who holds no copy keeps today's outcome. `userHeld` does not block the upgrade: a form exists for the hash only if it is one of Eric's published Cores.
6. **The follower's Lyrics is the follower's own stored choice** (`resolveChordsViewLyrics(getBarstockDefaults())`), read only. The leader's choice does not travel: it is a "Your view" setting, and the code sends nothing of "Your view" (`encodeSharedSong` strips the BarStock presentation keys). Leader and follower show the same bars and rows; with different Lyrics choices their pages differ, as text size already makes them differ.
7. **Lyrics is stored sparse**: on (the default) removes the key; off writes `chordsViewLyrics: false`. A session choice made before the profile loads wins over the stored value for the rest of the session.
8. **The decode fix of disagreement 5** goes in with Task 1, since the new field needs it.

## Review Focus

1. A tab of the previous build holds `musicforge-mirror-<uid>` open at version 1: the new build's Cores still read, and forms still store and read. (Task 2)
2. Offline (the network rejects), a stored form opens the chords view with no network; with none stored the toast says not available. (Task 5)
3. A form file whose `coreSha256` is not the hash it was fetched under: never stored, never opened, counted missing. (Tasks 3 and 5)
4. The catalog changes while the form pass runs: it stops at the next chunk, the next Core pass starts, the forms not reached come on the next pass. (Tasks 3 and 4)
5. A follower whose form fetch fails (offline with none stored, a 403, a multi-score form): it lands on the PDF path it would have taken without the chords view, never stuck on "Loading chart...". (Task 8)

---

## File Structure

- `frontend/src/types/userProfile.ts`: `BarstockDefaults.chordsViewLyrics`.
- `frontend/src/services/perSongPrefsLogic.ts`: the decode checks.
- `frontend/src/utils/chordsViewLogic.ts`: `resolveChordsViewLyrics`, `withChordsViewLyrics`.
- `frontend/src/hooks/useChordsView.ts`: stored Lyrics, the mirror, `readCoreForm`.
- `frontend/src/storage/scoreMirror.ts`: the four form methods and the forms database.
- `frontend/src/utils/deviceLibraryLogic.ts`: `planFormPass`, `formPassLine`. `frontend/src/utils/deviceLibraryPass.ts`: `runFormPass`.
- `frontend/src/hooks/useDeviceLibrary.ts`: runs the form pass.
- `frontend/src/services/coreFormSource.ts` (new): `readCoreForm`.
- `frontend/src/hooks/useCoreForm.ts` (new): the follower's form state.
- `frontend/src/services/grooveSyncService.ts`, `frontend/src/types/renditionCodec.ts`, `frontend/src/utils/grooveSyncLeaderSongLogic.ts`, `frontend/src/components/BarstockViewer.tsx`: the `view` field.
- `frontend/src/utils/grooveSyncFollowerLogic.ts`: the `chords` outcome and its helpers. `frontend/src/components/GrooveSyncFollower.tsx`: the mount.
- `tests/fixtures/groove-sync-contracts.json`, `docs/GROOVE_SYNC.md`.
- `frontend/src/App.tsx`: passes the stored Lyrics, its writer and the mirror to `useChordsView`.

---

### Task 1: The Lyrics switch stored per account (Web). Tier: mid

**Files:**
- Modify: `frontend/src/types/userProfile.ts`, `frontend/src/services/perSongPrefsLogic.ts` (+ `perSongPrefsLogic.test.ts`), `frontend/src/utils/chordsViewLogic.ts` (+ `chordsViewLogic.test.ts`), `frontend/src/hooks/useChordsView.ts` (+ `useChordsView.test.tsx`), `frontend/src/App.tsx`, `frontend/src/App.chordsView.test.tsx`

**Interfaces:**
- Consumes: `BarstockDefaults` (`types/userProfile.ts`); `isBarlineStyle` (`lib/songbookBarlines.ts`); `decodeBarstockDefaults` (`services/perSongPrefsLogic.ts`, exported); `useUserProfile()`'s `profile` and `setBarstockDefaults(defaults: BarstockDefaults | null): Promise<void>` (`contexts/UserProfileContext.tsx`), and `user` from `useAuth()` in `App.tsx`.
- Produces:

```ts
// types/userProfile.ts, in BarstockDefaults
/** The chords view's Lyrics switch (#1087). Account-wide, never per chart, never in a
 *  ChartRendition. Absent = on. Resolve with resolveChordsViewLyrics (utils/chordsViewLogic.ts). */
chordsViewLyrics?: boolean;
// utils/chordsViewLogic.ts
export function resolveChordsViewLyrics(defaults: BarstockDefaults | undefined): boolean   // false only for the literal false
export function withChordsViewLyrics(defaults: BarstockDefaults | undefined, on: boolean): BarstockDefaults  // a copy; on drops the key, off sets false
// hooks/useChordsView.ts, two new optional Args
storedLyrics?: boolean;                    // absent = true
onLyricsChange?: (on: boolean) => void;    // called by setLyrics, after the state change
```

**What each parent does:** `App.tsx` adds `setBarstockDefaults` to its `useUserProfile()` destructure (line 269) and passes `useChordsView` `storedLyrics: resolveChordsViewLyrics(profile?.barstockDefaults)` and `onLyricsChange: (on) => { if (user) setBarstockDefaults(withChordsViewLyrics(profile?.barstockDefaults, on)).catch(console.error); }`. The props `App` hands `BarstockViewer` (`chartContent`, `chordsViewLyrics`) are unchanged: they already read `chordsView.lyrics` and `chordsView.setLyrics`. `BarstockViewer` and `YourViewSection` are not edited.

- [ ] **Step 1: Failing tests.**
  - `perSongPrefsLogic.test.ts`, a new `describe('decodeBarstockDefaults: every web field counts')`: `{ chordsViewLyrics: false }`, `{ pageTextStep: 2 }` and `{ barlineStyle: 'chords' }` each decode to themselves; `{ barlineStyle: 'bogus' }` and `{ chordsViewLyrics: 'no' }` decode to `undefined`; `{ showBarlines: true }` still decodes to itself.
  - `chordsViewLogic.test.ts`: `resolveChordsViewLyrics(undefined)`, `({})`, `({ chordsViewLyrics: true })` are true and `({ chordsViewLyrics: false })` is false. `withChordsViewLyrics({ pageTextStep: 1 }, false)` equals `{ pageTextStep: 1, chordsViewLyrics: false }`; `withChordsViewLyrics({ pageTextStep: 1, chordsViewLyrics: false }, true)` equals `{ pageTextStep: 1 }`; `withChordsViewLyrics(undefined, true)` equals `{}`; the input object is not mutated.
  - `useChordsView.test.tsx` (its `setup` gains optional `storedLyrics` and `onLyricsChange` props): with `storedLyrics: false`, `lyrics` is false and `open()` on the good form calls `switchToDerivedChart` with `chartContent` holding no `^`; `setLyrics(true)` makes `lyrics` true and calls `onLyricsChange(true)` once; with `storedLyrics` first undefined then rerendered `false` and no `setLyrics` call, `lyrics` reads false; after `setLyrics(true)`, a rerender with `storedLyrics: false` keeps `lyrics` true. The existing case "starts with lyrics on and setLyrics changes it" still passes with no `storedLyrics`.
  - `App.chordsView.test.tsx`: the `useUserProfile` mock gains `setBarstockDefaults: h.setBarstockDefaults` (a `vi.fn` resolving undefined, reset in `beforeEach`). (f) With `h.profile.barstockDefaults` `{ chordsViewLyrics: false }` and the viewer a derived barstock viewer with a `sheetReturn` after an open (as case (c)), `BarstockViewer` receives `chordsViewLyrics.on` false and `chartContent` with no `^`. (g) In case (c), `chordsViewLyrics.onChange(false)` calls `h.setBarstockDefaults` once with `{ chordsViewLyrics: false }` (plus any other fields already in `h.profile.barstockDefaults`). (h) Signed out (the `useAuth` mock's `user` null for this case, if the file's mock allows it; otherwise skip (h) and say so in the report): `onChange(false)` writes nothing and the content still drops its `^`.
  Run the four files: FAIL.
- [ ] **Step 2: Implement.** In `BARSTOCK_FIELD_CHECKS` add `pageTextStep: (v) => typeof v === 'number'`, `barlineStyle: isBarlineStyle`, `chordsViewLyrics: (v) => typeof v === 'boolean'`. In `useChordsView`: `const [lyricsChoice, setLyricsChoice] = useState<boolean | null>(null)`; `lyrics = lyricsChoice ?? (storedLyrics ?? true)`; `setLyrics` sets the choice and then calls `latest.current.onLyricsChange?.(on)`. `ChordsView`'s shape is unchanged.
- [ ] **Step 3:** Run the four files, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: the chords view's Lyrics switch is kept per account, like the barlines and text size (#1087)`.

### Task 2: The forms store (Web). Tier: mid

**Files:**
- Modify: `frontend/src/storage/scoreMirror.ts`, `frontend/src/storage/scoreMirror.test.ts`

**Interfaces:**
- Consumes: `CoreForm`, `parseCoreForm(value: unknown): CoreForm | null` (`lib/coreForm.ts`); the fixture `lib/__fixtures__/coreForms/canthelp.json` in tests.
- Produces, on `ScoreMirror`, on `InMemoryScoreMirror`, and on the object `createScoreMirror` returns:

```ts
/** A Core's form file, keyed by `coreSha256`. Read back through parseCoreForm: a stored record that is not a form reads as undefined. */
getForm(coreSha256: string): Promise<CoreForm | undefined>;
putForms(forms: readonly CoreForm[]): Promise<void>;
/** Every held form's `coreSha256`. */
listFormKeys(): Promise<readonly string[]>;
deleteForms(coreSha256s: readonly string[]): Promise<void>;
```

**Rules:**
- `createScoreMirror(dbName)` keeps `dbName` exactly as today at version 1, with `STORES` unchanged. Forms go in a second database named `` `${dbName}-forms` ``, version 1, one object store `forms` with `keyPath: 'coreSha256'`. It is opened on the first call of any of the four methods, not when the mirror is created. Its connection sets `onversionchange` to close itself.
- Failure semantics are `withDb`'s: no IndexedDB means every method answers empty (`undefined`, `[]`) and writes nothing; a storage failure warns `Score mirror <op> failed:` and answers empty. `putForms` and `deleteForms` each run in one readwrite transaction.
- If `tsc` names other object literals typed as `ScoreMirror` (test doubles), add the four methods there as empty answers.

- [ ] **Step 1: Failing tests** in `scoreMirror.test.ts` (a helper `formOf(sha)` returns the parsed `canthelp` fixture with `coreSha256: sha`, using 64-hex `'a'.repeat(64)` and `'b'.repeat(64)`):
  - `forms round-trip`, run on `createScoreMirror('forms-' + Math.random())` and on `new InMemoryScoreMirror()`: `putForms([formOf(A), formOf(B)])`; `getForm(A)` equals `formOf(A)`; `listFormKeys()` sorted is `[A, B]`; `deleteForms([A])` leaves `[B]`; `getForm('c'.repeat(64))` is `undefined`; `putForms([{ ...formOf(A), schema: 2 } as unknown as CoreForm])` then `getForm(A)` is `undefined`.
  - `a version-1 mirror with data opens unchanged, and forms land beside it`: open `name` raw with `indexedDB.open(name, 1)`, create `scores` (keyPath `key`, index `chartId`), `includes`, `pdfs`, put one score, close. Then `createScoreMirror(name)`: `getScore` returns that score; `putForms([formOf(A)])` then `getForm(A)` returns it. Then a raw `indexedDB.open(name)` reports `version` 1 and `objectStoreNames` without `forms`.
  - `an old tab's open connection blocks nothing`: open `name` raw at version 1 with the three stores and keep the connection open; `createScoreMirror(name)`: `getScore` of a score put through the raw connection resolves to it, and `putForms` / `getForm` round-trip, all within the test's default timeout.
  - With `indexedDB` stubbed undefined (as the existing no-op test does): the four methods answer `undefined`, `[]` and resolve.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the file, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: the device keeps form files in a store of their own beside the score mirror (#1087)`.

### Task 3: The form pass: which forms to fetch and drop, and the pass (Web). Tier: mid

**Files:**
- Modify: `frontend/src/utils/deviceLibraryLogic.ts` (+ `deviceLibraryLogic.test.ts`), `frontend/src/utils/deviceLibraryPass.ts` (+ `deviceLibraryPass.test.ts`)

**Interfaces:**
- Consumes: `LibraryRow` (`deviceLibraryLogic.ts`); Task 2's four methods; `DEVICE_FILL_CHUNK` (50, `utils/bundleImport.ts`); `LIBRARY_FETCH_CONCURRENCY` (6) and `runPool` as `runLibraryPass` uses them; `CoreForm`.
- Produces:

```ts
// deviceLibraryLogic.ts
export interface FormPassPlan { fetch: string[]; drop: string[] }
export function planFormPass(rows: readonly LibraryRow[], held: readonly string[]): FormPassPlan
export interface FormPassResult { fetched: number; missing: number; dropped: number; stopped: boolean }
export function formPassLine(result: FormPassResult, ms: number): string | null
// deviceLibraryPass.ts
export interface FormPassDeps {
  mirror: ScoreMirror;
  /** A form, or null when the bucket has none or the bytes are not a form. Throws on anything else. */
  fetchForm: (sha256: string) => Promise<CoreForm | null>;
  signal?: AbortSignal;
  /** True when the loop's inputs moved on: the pass stops before its next chunk. */
  superseded?: () => boolean;
}
export function runFormPass(rows: readonly LibraryRow[], deps: FormPassDeps): Promise<FormPassResult>
```

**Rules:**
- `planFormPass`: `fetch` is each distinct `row.sha256` not in `held`, in row order. `drop` is each `held` key that no row's `sha256` names, in `held` order.
- `runFormPass`, in order. Never rejects: any throw inside it ends the pass with `stopped: true` and the counts so far.
  1. No rows: `{ fetched: 0, missing: 0, dropped: 0, stopped: false }`, the mirror untouched (the loop never runs on an empty list; this guards the pure plan's "drop everything").
  2. `listFormKeys()`, plan, then `deleteForms(plan.drop)` when it is not empty.
  3. For each slice of `DEVICE_FILL_CHUNK` of `plan.fetch`: first, if `signal?.aborted` or `superseded?.()`, set `stopped` and stop. Fetch the slice through `runPool` at `LIBRARY_FETCH_CONCURRENCY`; a form counts as good only when it is non-null and its `coreSha256` equals the hash asked for; null, a wrong hash and a throw each count `missing` and never stop the others. If the signal aborted meanwhile, stop with `stopped` and write nothing. `putForms(good)`; if the last good form does not read back through `getForm`, stop with `stopped` (the store is not holding: no more fetches into it). `fetched += good.length`.
- `formPassLine`: null when `fetched`, `missing` and `dropped` are all 0; else `` `[forms] ${fetched} fetched, ${missing} missing, ${dropped} removed, ${(ms / 1000).toFixed(1)} s` `` with `, stopped` appended when `stopped`.

- [ ] **Step 1: Failing tests.**
  - `deviceLibraryLogic.test.ts`: `planFormPass` with nothing held fetches every row's hash; with all held does nothing; a row whose hash changed from `H1` to `H2` with `H1` held gives `fetch [H2]`, `drop [H1]`; two rows with one hash fetch it once; a held hash no row names is dropped; order follows rows and held. `formPassLine({0,0,0,false}, 10)` is null; `({ fetched: 3, missing: 1, dropped: 2, stopped: false }, 1234)` is `[forms] 3 fetched, 1 missing, 2 removed, 1.2 s`; with `stopped: true` it ends `, stopped`.
  - `deviceLibraryPass.test.ts`, `describe('runFormPass')`, with `InMemoryScoreMirror`, rows from the file's `library(n)` helper, and a `fetchForm` `vi.fn` that answers `{ ...canthelpForm, coreSha256: sha }`: a first pass fetches and stores every row's form (`{ fetched: 3, missing: 0, dropped: 0, stopped: false }`, `listFormKeys` equals the row hashes); a second pass calls `fetchForm` zero times; one null, one throw and one wrong-hash answer each count missing while the others land; a changed row drops the old hash's form; no rows leaves a held form in place; a signal aborted before the pass fetches nothing and reports `stopped`; with 60 rows and `superseded` turning true after the first slice, exactly 50 forms are fetched and `stopped` is true; the most calls in flight at once never pass `LIBRARY_FETCH_CONCURRENCY`; a mirror whose `putForms` stores nothing (an `InMemoryScoreMirror` with `putForms` overridden to a no-op) stops after the first slice, with `fetchForm` called at most 50 times and `stopped` true.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run both files, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: a form pass fetches each library chart's form file and drops the ones no chart names (#1087)`.

### Task 4: The device library loop runs the form pass (Web). Tier: capable

**Files:**
- Modify: `frontend/src/hooks/useDeviceLibrary.ts`, `frontend/src/hooks/useDeviceLibrary.test.tsx`

**Interfaces:**
- Consumes: `runFormPass`, `formPassLine` (Task 3); `fetchForm(sha256, signal)` (`services/deviceLibraryFetch.ts`).
- Produces: no new export. `DeviceLibraryState` is unchanged; `lastFetch` still counts Core passes only.

**Rules:**
- In the loop, after a Core pass resolves and its line, beacon and `setHeld` are done (in that order, as today), run `runFormPass(rows, { mirror: now.mirror, fetchForm: (sha) => fetchForm(sha, signal), signal, superseded })` in its own `try { } catch { }`, then `logLine(() => formPassLine(result, elapsed))` unless the signal aborted. `superseded` is true when `latest.current` no longer has this attempt's `mirror`, `hostedRows` and `includeVersion`, or its `uid` changed, or `enabled` is false.
- A Core pass that throws (aborted or not) runs no form pass. A form pass never logs `[library] skipped`, never calls `trackLibrarySkipped`, and never touches `attempted`.
- The loop's header comment gains one sentence: the form pass, when it runs, and that it never fails or delays a Core pass by more than one slice.

- [ ] **Step 1: Failing tests** in `useDeviceLibrary.test.tsx`. The `fetchers` mock gains `fetchForm: vi.fn()`, reset in `beforeEach` to answer `{ ...canthelpForm, coreSha256: sha }`. Cases: (a) after the first pass on `ROWS`, `mirror.listFormKeys()` sorted equals the three rows' hashes and one `[forms]` line was logged; the `[library]` lines are what the existing first-pass test expects. (b) `fetchForm` rejecting every call: `lastFetch` and the `[library]` lines are as in (a), `trackLibrarySkipped` is not called. (c) A rerender with the same inputs calls `fetchForm` no more times. (d) `enabled: false` from the start: `fetchForm` is never called. (e) New `hostedRows` given while the form pass's first `fetchForm` is held on a deferred promise: once it resolves, the next Core pass runs (its `fetchCore` calls for the new rows happen) before any form of a second slice is fetched (use enough rows that the first form pass has two slices, or assert that `fetchForm` calls stop at the first slice's count).
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the file, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: the device library fills form files after the Cores, and a form never fails the fill (#1087)`.

### Task 5: The chords view reads the store first (Web). Tier: mid

**Files:**
- Create: `frontend/src/services/coreFormSource.ts`, `frontend/src/services/coreFormSource.test.ts`
- Modify: `frontend/src/hooks/useChordsView.ts` (+ test), `frontend/src/App.tsx`, `frontend/src/App.chordsView.test.tsx`

**Interfaces:**
- Consumes: `fetchForm` (`services/deviceLibraryFetch.ts`); Task 2's `getForm`, `putForms`; `scoreMirror` (`App.tsx` line 351, from `useScoreMirror()`).
- Produces:

```ts
// services/coreFormSource.ts
/** The form file of a Core: the device's copy, else one GET, written through. Null when neither has a form whose
 *  coreSha256 is `sha256`. A network failure rejects, as fetchForm does. A failed write never fails the read. */
export function readCoreForm(sha256: string, mirror: ScoreMirror | null, signal?: AbortSignal): Promise<CoreForm | null>
// hooks/useChordsView.ts, a new optional Arg
mirror?: ScoreMirror | null;
```

**What each parent does:** `App.tsx` passes `mirror: scoreMirror` to `useChordsView`. `useChordsView.open()` calls `readCoreForm(version, latest.current.mirror ?? null, signal)` where it calls `fetchForm` today; nothing else in `open()` changes (the stale check, busy, the refusal toast).

- [ ] **Step 1: Failing tests.**
  - `coreFormSource.test.ts` (mock `@/services/deviceLibraryFetch`; an `InMemoryScoreMirror`; `formOf(sha)` as in Task 2): a held form returns with `fetchForm` not called; a miss fetches, stores (`getForm` then returns it) and returns; a fetched form whose `coreSha256` differs returns null and is not stored; a null mirror fetches and returns; `putForms` rejecting still returns the form; `fetchForm` rejecting rejects; `fetchForm` answering null returns null.
  - `useChordsView.test.tsx` (`setup` gains `mirror`): with the form held in an `InMemoryScoreMirror` and `fetchForm` rejecting, `open()` calls `switchToDerivedChart` once and `onUnavailable` never (Review Focus 2); with an empty mirror and `fetchForm` rejecting, `onUnavailable` is called with `copy.notAvailable`; after a network open, `mirror.getForm(SHA)` holds the form.
  - `App.chordsView.test.tsx`: the `./contexts/MirrorContext` mock becomes `useScoreMirror: () => h.mirror` (`h.mirror` null by default). (i) With `h.mirror` an `InMemoryScoreMirror` holding the fixture under the row's hash and `h.fetchForm` rejecting, calling `onOpenChordChart` calls `h.switchToDerivedChart` with `chartContent` starting `Title: `.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the three files, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: the chords view opens from the form held on the device, offline included (#1087)`.

### Task 6: A leader on the chords view says so (Web). Tier: cheap

**Files:**
- Modify: `frontend/src/services/grooveSyncService.ts`, `frontend/src/types/renditionCodec.ts`, `frontend/src/utils/grooveSyncLeaderSongLogic.ts` (+ test), `frontend/src/components/BarstockViewer.tsx`, `frontend/src/components/BarstockViewer.grooveSyncLeader.test.tsx`, `frontend/src/services/grooveSyncContract.test.ts`, `tests/fixtures/groove-sync-contracts.json`, `docs/GROOVE_SYNC.md`

**Interfaces:**
- Produces:

```ts
// SharedSong (grooveSyncService.ts), after userHeld
/** The leader shows the chords view of this chart, projected from its form file (#1087). Absent: the chart itself,
 *  or an older leader. Not a rendition field and not part of song identity. */
view?: 'chords';
// SessionData.currentSong gains `view?: unknown`; parseSharedSong keeps only the literal 'chords';
// serializeSharedSong writes it when set.
// SharedSongCtx (renditionCodec.ts) gains `view?: 'chords'`; encodeSharedSong copies it when set.
export function barstockLeaderSong(
  rendition: ChartRendition,
  wire: Pick<SharedSong, 'chartId' | 'version' | 'userHeld'>,
  view?: 'chords',
): SharedSong
```

**What each parent does:** `BarstockViewer` builds `leaderSong` as `barstockLeaderSong(viewRendition, chartWire, derived ? 'chords' : undefined)`, with `derived` added to that `useMemo`'s deps. `sharedSongIdentity` is not changed.

- [ ] **Step 1: Failing tests.**
  - `grooveSyncLeaderSongLogic.test.ts`: `barstockLeaderSong(rendition, { chartId: 'neonscribe/x', version: V }, 'chords')` has `view: 'chords'`; with no third argument it has no `view` property.
  - Fixture: add `sharedSongs.barstockChordsView`: `{ "_description": "A leader on the chords view of one of Eric's charts (#1087): source barstock, the sheet's chart id and Core hash, view chords.", "title": "Can't Help Lovin' Dat Man", "concertKey": "ef", "source": "barstock", "chartId": "neonscribe/cant-help-lovin-dat-man", "version": "<64 a>", "view": "chords" }`. `grooveSyncContract.test.ts`: `serializeSharedSong` of it carries `view: 'chords'`, and `parseSharedSong` of that map gives back `view: 'chords'`; `parseSharedSong` of the same map with `view: 'sheet'`, `view: true` or no `view` has no `view` property.
  - `BarstockViewer.grooveSyncLeader.test.tsx`: the automatic share of `viewer({ derived: true })` carries `view: 'chords'`; of `viewer()` carries no `view`.
  Run: FAIL.
- [ ] **Step 2: Implement.** In `docs/GROOVE_SYNC.md`: add `view?` to the `currentSong` line of "Firestore" with the note `view: #1087, see "Follower chart resolution"`, and in "Follower chart resolution" replace "No session-doc field was added: the leader's broadcast is unchanged." with one sentence saying a leader on the chords view adds `view: 'chords'` and a leader without it (an older build) is followed as before.
- [ ] **Step 3:** Run the four test files, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: a Groove Sync leader on the chords view says so on the wire (#1087)`.

### Task 7: The follower's resolution: the chords outcome (Web). Tier: mid

**Files:**
- Modify: `frontend/src/utils/grooveSyncFollowerLogic.ts` (+ `grooveSyncFollowerLogic.test.ts`), `frontend/src/services/grooveSyncContract.test.ts`, `tests/fixtures/groove-sync-contracts.json`

**Interfaces:**
- Consumes: `SharedSong.view` (Task 6); `isChordsViewAvailable`, `isChordsViewForm`, `chordsViewChart` (`utils/chordsViewLogic.ts`); `derivedChartAsBarstockSong(match, chart)` (`utils/grooveSyncHelpers.ts`); `CoreForm`.
- Produces:

```ts
// FollowerChart gains:
/** The leader is on the chords view of a LilyPond chart the follower holds (#1087): the same form file, by the
 *  leader's Core hash. `fallback` is what the follower opens when the form cannot be had. */
| { kind: 'chords'; entry: SongSummary; sha256: string; holdingKind: HoldingKind; fallback: FollowerChart }
/** The leader's Core hash when it shares a chords view of one of Eric's charts, else null. */
export function chordsViewShareHash(song: Pick<SharedSong, 'source' | 'view' | 'chartId' | 'version'>): string | null
/** The chords view as the barstock row the follower's native path draws: the leader's projection, the follower's Lyrics.
 *  Null for a form the view refuses (multi-score) or a projection that throws. */
export function followerChordsSong(entry: SongSummary, form: CoreForm, lyrics: boolean): BarstockSongSummary | null
/** A chords outcome whose form settled with no chart becomes its fallback; anything else is returned as it is. */
export function followerChartAfterForm(chart: FollowerChart | null, form: { pending: boolean; song: BarstockSongSummary | null }): FollowerChart | null
```

**Rules:**
- `chordsViewShareHash`: `song.version` when `source === 'barstock'`, `view === 'chords'` and `isChordsViewAvailable(chartId, version)`; else null.
- In `fromHolding`, for the `'generate'` and `'render-route'` cases: compute the outcome as today; if `chordsViewShareHash(song)` is a hash, return `{ kind: 'chords', entry, sha256: hash, holdingKind: kind, fallback: <today's outcome> }`. `resolveByTitle`, the not-held paths and `generate` with no entry are unchanged (no chart id, or no copy held).
- `followerChordsSong`: `derivedChartAsBarstockSong(entry, chordsViewChart(form, { songID: entry.song_id, composer: entry.composer }, { lyrics }))` when `isChordsViewForm(form)`, inside a try; null otherwise.
- `followerLoadKey` and `followedViewRecording` need no change: `chords` has an `entry` and a `holdingKind`. Check their tests pass with a `chords` outcome.
- The `derived` member and its comment stay (retired with `derivedCharts`).

- [ ] **Step 1: Failing tests.**
  - `grooveSyncFollowerLogic.test.ts` (`V` is `'a'.repeat(64)`; the shelf's `hostedLy` is `neonscribe/all-of-me`): `song({ source: 'barstock', view: 'chords', chartId: 'neonscribe/all-of-me', version: V })` on the shelf resolves (shelf ready or not) to `{ kind: 'chords', entry: hostedLy, sha256: V, holdingKind: 'hosted:lilypond', fallback: { kind: 'generate', entry: hostedLy, holdingKind: 'hosted:lilypond' } }`; the same song with no `view` (an older leader) resolves to `generate id-aom (hosted:lilypond)` as today; with `version: 'abc'` to generate; with `chartId` of a song not on the shelf to `generate by title`; a Drive-won LilyPond row standing in for the twin (the existing Task 2.10 case's row) with `view: 'chords'` resolves to `chords` whose `fallback` is the `render` outcome; a BarStock row on the shelf (`hostedBs`) with `view: 'chords'` stays `native`. `followerLoadKey` of a chords outcome ends `|chords|id-aom`. `followerChordsSong(hostedLy, canthelpForm, true)` has `format: 'barstock'`, `chart_content` equal to `chordsViewChart(canthelpForm, { songID: 'id-aom', composer: undefined }, { lyrics: true }).chartContent` (the leader's text), and `default_key` `Eb`; with `false` its content holds no `^`; a form with `unresolved: ['multi-score']` gives null. `followerChartAfterForm(chords, { pending: true, song: null })` is the chords outcome; `({ pending: false, song: null })` is its fallback; `({ pending: false, song: <row> })` is the chords outcome; a `native` outcome passes through.
  - Fixture: add `followerChordsView` with `_description` ("Which leader shares are followed from the form file (#1087). Input: the leader's source, view, chartId and version. Output: the form's hash, or null for today's resolution. Web: `chordsViewShareHash` (grooveSyncFollowerLogic.ts).") and cases, each `{ name, song: {...}, expect: { formHash } }`: the chords view of `neonscribe/all-of-me` with a 64-hex version gives that version; the same with no `view` (an older build, on `derivedCharts` or the chords view) gives null; `source: 'standard'` with `view: 'chords'` gives null; `chartId` `nico/x` gives null; `version` `abc` gives null; no `chartId` gives null; `userHeld: true` with the chords view of `neonscribe/all-of-me` gives the version. In `followerChartResolution._description`, replace "the follower opens the PDF until it reads the same form file (Phase 3)" with "the title path opens the PDF; a share by chart id with `view: 'chords'` is followed from the form file (`followerChordsView`)". `grooveSyncContract.test.ts`: a `describe('followerChordsView (shared fixture cases)')` running each case through `chordsViewShareHash`.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run both test files, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: a Groove Sync follower resolves a leader's chords view to the same form file (#1087)`.

### Task 8: The follower shows the chords view (Web). Tier: capable

**Files:**
- Create: `frontend/src/hooks/useCoreForm.ts`, `frontend/src/hooks/useCoreForm.test.tsx`
- Modify: `frontend/src/components/GrooveSyncFollower.tsx`, `frontend/src/components/GrooveSyncFollower.test.tsx`, `docs/GROOVE_SYNC.md`

**Interfaces:**
- Consumes: `readCoreForm` (Task 5); Task 7's three functions; `resolveChordsViewLyrics` (Task 1); `useScoreMirror()` (`contexts/MirrorContext.tsx`).
- Produces:

```ts
// hooks/useCoreForm.ts
/** The form of `sha256` (store, then network), or null. `pending` is derived at render time, as useDerivedChartLookup does:
 *  true from the first render with a new hash until its read settles. A rejection settles as null. Null hash: no read. */
export function useCoreForm(sha256: string | null, mirror: ScoreMirror | null): { form: CoreForm | null; pending: boolean }
```

**What the component does** (`GrooveSyncFollower.tsx`):
- `const mirror = useScoreMirror();`. The `resolveFollowerChart` memo is renamed `resolvedChart` and gains `currentSong?.view` in its deps.
- `const { form: chordsForm, pending: chordsPending } = useCoreForm(resolvedChart?.kind === 'chords' ? resolvedChart.sha256 : null, mirror);`
- `const chordsLyrics = resolveChordsViewLyrics(getBarstockDefaults());` and a memo `chordsSong = resolvedChart?.kind === 'chords' && chordsForm ? followerChordsSong(resolvedChart.entry, chordsForm, chordsLyrics) : null`.
- `const followerChart = useMemo(() => followerChartAfterForm(resolvedChart, { pending: chordsPending, song: chordsSong }), [...])`: everything below reads `followerChart` as today.
- `barstockChartSong` returns `chordsSong` for a `chords` outcome.
- `const sourcePending = derivedPending || chordsPending;` replaces `derivedPending` in `wantedKey`, the load effect (and its deps) and `chartLoading`.
- `BarstockPagedBody` gets `squareRows={followerChart?.kind === 'chords'}`.

- [ ] **Step 1: Failing tests.**
  - `useCoreForm.test.tsx` (mock `@/services/coreFormSource`): a null hash never reads and is not pending; a hash is pending on the first render, then gives the form; a rejection settles as `{ form: null, pending: false }`; a new hash is pending again on the render that brings it (not one render late); a late answer for a hash no longer asked for is not shown.
  - `GrooveSyncFollower.test.tsx`: mock `@/contexts/MirrorContext` (`useScoreMirror: () => mirrorValue.current`, null by default) and `@/services/deviceLibraryFetch` (`fetchForm` a `vi.fn`). A new row `ericLyRow` `{ title: "Can't Help Lovin' Dat Man", default_key: 'ef', format: 'standard', song_id: 'id-ch', chart_id: 'neonscribe/cant-help', chart_sha256: SHA }` with `SHA` the `canthelp` fixture's `coreSha256`, and a session whose `currentSong` is `{ title: <same>, concertKey: 'ef', source: 'barstock', octaveOffset: 0, currentPage: 0, chartId: 'neonscribe/cant-help', version: SHA, view: 'chords' }`. Cases: (a) `fetchForm` resolving the fixture: the text shows `Fish` and `mockedGeneratePDF` is never called. (b) The same with `barstockDefaultsValue.current` `{ chordsViewLyrics: false }`: no `Fish`, the text still holds `maj7`, and no PDF is asked for. (c) `fetchForm` resolving null: `mockedGeneratePDF` is called once (the fallback; Review Focus 5). (d) `fetchForm` rejecting with an `InMemoryScoreMirror` holding the form: `Fish` shows, no PDF (offline). (e) The same session with no `view`: `mockedGeneratePDF` is called once and `fetchForm` never. The existing "opens the PDF and never reads derivedCharts" case still passes.
  Run: FAIL.
- [ ] **Step 2: Implement.** In `docs/GROOVE_SYNC.md`, the resolution table: the `derived` row stays "never returned"; add a `chords` row ("a hosted or Drive LilyPond chart while the leader shares its chords view (`view: 'chords'`)" / "the chords view from the same form file, by the leader's Core hash, with the follower's own Lyrics choice; the PDF path when the form cannot be had"); the `generate` row drops "or its chords view" and gains "or an older leader on its chords view"; and the "Follower chart resolution" paragraph says the follower now reads the form file, store first.
- [ ] **Step 3:** Run both test files, `GrooveSyncFollower.loadRace.test.tsx`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: a Groove Sync follower of a leader on the chords view shows the same chords view (#1087, Phase 3)`.

### Task 9: Ship to a draft PR (the controller)

- [ ] The full frontend gates; the whole-branch review; one fix wave.
- [ ] `frontend/e2e/chords-view.spec.ts` headless on Edge (the `chromium` project, which uses `channel: 'msedge'` locally), on `PLAYWRIGHT_PORT=5187`: PASS unchanged.
- [ ] Draft PR `Web: the chords view keeps its Lyrics choice, opens offline, and a Groove Sync follower sees it (#1087, Phase 3)`. Not merged. Its body carries the "Decisions made in this plan" list, the decode bug of disagreement 5, and these by-eye steps, each with its URL: on https://www.musicforge.org after merge (or https://preview.musicforge.org on this branch), signed in, (1) open Can't Help Lovin' Dat Man, tap "Chord chart", turn Lyrics off in Chart Options, close, reload, open it again: pass if Lyrics is still off; (2) on an iPad, open a few charts so the device library runs, wait a minute, turn on Airplane Mode, open All of Me and tap "Chord chart": pass if the chords view opens, fail if the toast says it is not available; (3) two accounts in one band, the leader on the chords view of I Got Rhythm: pass if the follower shows the same rows and section labels, fail if it shows the PDF.

## Not planned, and why

- **The "chords over later verses" switch**: it waits for the short form (#1090), per the brief.
- **Retiring `derivedCharts`** (the hook, the service, the materializer, the rule and the follower's dead `derived` branch): its own PR once this one is live.
- **Measuring the store's size** (open question 10): no step measures bytes; the `[forms]` line gives counts only. Old forms are dropped as their rows go, so the store tracks the catalog.
- **Include-only changes making a form stale** (open question 6): unchanged; a form is still named by its Core hash.
- **A beacon for the form pass**: none (Decision 3). Add one if the console line proves too little.
- **Anything needing a ruling before it can be built**: nothing blocks tonight, but Decision 4 (the new wire field) is the one most worth Nico's look. If he rules against a new field, drop Task 6 and have `chordsViewShareHash` ignore `view`; an older-build leader on a `derivedCharts` chart would then be followed by the form's chords view, which shows other bars than the leader's.
