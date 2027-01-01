# One Drive listing, one update

**Goal:** a change in a person's Drive reaches the app as one state value, complete and tagged with the store and the account it was listed for. Today it arrives in pieces held in six separate `useState` cells, and a chart write downloads every Song Forge draft's text again.

**Status:** a plan. No code is written. Nothing here is decided until the decisions in section 6 are answered.

**Source:** `docs/superpowers/specs/2026-12-31-state-management-review.md` (on the branch `docs/overnight-2026-12-31-brief`, not on `main`), its third recommended change: findings C1, C2, C3, C5 and B8, with D1 and D6 behind them. The review ran nothing and was written before pull request 196 merged (https://github.com/nicolovejoy/musicforge/pull/196).

**How the findings were checked:** every status below was read from the code at `origin/main` (`3aa13e4`) on 2026-12-31. Nothing was run: no test, no browser, no production data, no real Drive. Paths are under `frontend/src` unless they start with `docs/` or name a file at the repo root.

## 1. What is true on main today

### C1. A Drive listing and its mirror sync started two held copy refreshes. GONE.

- `hooks/useCatalog.ts:173-180`: when a listing's sync completes, the sync count (`setMirrorSyncs`, line 178) and the listing it ran for (`setSyncedListing`, line 179) are set in one step.
- `hooks/useCatalog.ts:270`: `syncedDriveCharts` is the listing only once its sync has completed, for the connected store and this session's account; null before that.
- `hooks/useDeviceLibrary.ts:143, 171-173`: the refresh is keyed on the settled Core pass, the store and the listing. There is no sync count input any more (`HeldCopiesInput`, lines 83-100).
- `App.tsx:406`: the refresh is handed `syncedDriveCharts`.
- `hooks/useDeviceLibrary.catalogFeed.test.tsx:108, 123`: the two hooks run together in a test. A plain load sends one beacon; a load that rewrote sends two.

What is left of it, all CONFIRMED in code:

1. The listing and its sync are still two state updates for every other reader (`setDriveCharts` at `useCatalog.ts:160`, then lines 178-179). That is right: the rows must show before a sync that may download for many seconds. Only the refresh needed them joined.
2. The join is spread over four cells: `driveCharts` (line 64), `listedStore` (line 87), `listedUid` (line 90) and `syncedListing` (line 81), compared by hand at line 270.
3. A gap recorded on public issue 193 (https://github.com/nicolovejoy/musicforge/issues/193) after the merge: a re-list cancels the running sync's completion (`cancelled` at line 194, read at line 174), and if that re-list then fails (line 190-193) the old listing stays on screen with no completed sync, so `syncedDriveCharts` stays null and no refresh runs until the next good listing. Nothing wrong is written.

### C2. One Drive change is two listings in two effects. CONFIRMED.

- `hooks/useCatalog.ts:135-195`: the charts effect. It lists on `[store, version, storageStatus, driveAttempt, mirror, seedMirror]` and sets four cells in one step at line 160.
- `hooks/useCatalog.ts:204-222`: the collections effect (the PDFs with many songs). It lists on `[store, version, driveAttempt, mirror]` and sets `driveCollections` at line 213 and `collectionsSettledStore` at line 220.
- `hooks/useCatalog.ts:246-250`: `catalog` is a memo over `shownCharts` and `shownCollections`. Each listing returns a new array even when nothing changed (`storage/driveChartStore.ts:250-255`), so `catalog` is rebuilt once when the charts answer and once when the collections answer, and everything keyed on `catalog` runs twice per Drive change.
- The split is deliberate. The comment at `useCatalog.ts:197-202` says the charts never wait on the collections, because each collection reads a contents file.

### C3. A held copy refresh that wrote re-lists everything, drafts included. CONFIRMED.

- `hooks/useDeviceLibrary.ts:200`: a refresh that wrote at least one chart calls `onRefreshed`.
- `App.tsx:393-396, 408`: `onRefreshed` is `relistDrive`, a `mutate` that does nothing in Drive.
- `contexts/StorageContext.tsx:138-143`: every `mutate` adds one to `version` (line 141). `version` is one counter for all Drive data (line 85).
- `contexts/SongwriterContext.tsx:47, 105`: the drafts list re-runs on every `version`.
- `storage/driveChartStore.ts:495-500`: `listDrafts` downloads the text of every draft, every time. Chart text is cached by file id and modified time (lines 63-73) and so are contents files (lines 151-159). Draft text is not.
- The same cost follows every other `mutate`. There are 19 call sites outside tests, counted by following every alias and ref of `mutate`: `components/EditPdfDetailsDialog.tsx:41, 45`, `components/SetlistViewer.tsx:1816, 1849`, `components/AddChartDialog.tsx:241`, `components/SongwriterView.tsx:618, 1298`, `components/ImportPdfsDialog.tsx:250-252`, `hooks/useBundleImport.ts:81`, `hooks/useViewerDelete.ts:50, 71`, `hooks/useSongViewer.ts:544` (through `mutateRef`, lines 508-509 and 542; it records an uploaded PDF's hash), `App.tsx:395`, `services/contentsEditSave.ts:112, 125`, `services/removeBook.ts:35`, `contexts/SongwriterContext.tsx:162`. Three of them touch a draft: `SongwriterContext.tsx:162` (deletes one), `SongwriterView.tsx:618` (saves a chart and marks its draft saved) and `useViewerDelete.ts:71` (trashes a chart and makes its draft editable again).
- The drafts code already avoids the counter for its own writes (`SongwriterContext.tsx:133-139, 148-154`), for this reason.
- The new listing then runs another refresh pass with its own beacon: `useCatalog.ts:195` (the `version` dependency), line 160, line 179, line 270, then `useDeviceLibrary.ts:172`.

### C5. Drive is listed twice at boot when the mirror arrives after the store. CONFIRMED by the dependency lists; the order at boot was not established.

- `mirror` is a dependency of both listing effects (`useCatalog.ts:195, 222`).
- The mirror exists once the account's render switch is known to be on (`contexts/MirrorContext.tsx:18`). The store exists once the Drive connection reads connected (`contexts/StorageContext.tsx:88-92`). They come from two different requests and either can answer first.
- When the store is first, the first listing runs with no mirror: it keeps no listing on the device (line 161) and runs no sync (line 165). The second listing does both. So the first listing is spent on showing rows a moment earlier.
- `seedMirror` is also a dependency of the charts effect (line 195), with a comment that it must be a stable callback (lines 36-40). It is a `useCallback` (`hooks/useIncludeFill.ts:63`); its dependencies were not read.

### B8. The account tag of a listing is never reset, while the list is. CONFIRMED.

- `hooks/useCatalog.ts:90-91`: `listedUid` is set only at line 160 and never cleared. `listedThisSession` is `uid !== null && listedUid === uid`.
- `hooks/useCatalog.ts:142-145`: `driveCharts` is emptied when the store is gone and the status reads disconnected. At sign-out there is no connection, and that reads disconnected (`contexts/StorageContext.tsx:61, 69-71`).
- `storage/keptListingLogic.ts:68-79`: `listedThisSession` is the first test (line 74) and answers `'drive'`.
- So: sign out and sign in again as the same account in one tab. The tag matches again at once, the source reads `'drive'`, and the list is empty. If the Drive token then fails (status `error`), the kept listing is never shown (line 76 is not reached) and `driveListed` stays false (`useCatalog.ts:242-244`).
- Narrow, as the review says: it needs the same account twice in one tab and a Drive failure.

### D6. "Which store or account is this for" is a separate cell per fact. CONFIRMED.

`useCatalog.ts`: `mirrorSyncState` (line 77), `syncedListing` (line 81), `listedStore` (line 87), `listedUid` (line 90), `keptState` (line 95), `collectionsSettledStore` (line 203). B8 is one of them out of step with the data it describes.

### D1. The two hooks are not tested together. CHANGED.

`hooks/useDeviceLibrary.catalogFeed.test.tsx` is on `main` with two cases (lines 108 and 123). It mocks `StorageContext` (lines 14-17) and hands `hostedRows` in by hand (line 100), so the version counter and the drafts list are outside it. The end to end specs cannot cover the refresh: it is off in the e2e build (`contexts/RenderSwitchProvider.tsx:234`).

## 2. The target shape

### One value per listing

One state cell in `useCatalog`, replacing `driveCharts`, `driveCollections`, `listedStore`, `listedUid`, `collectionsSettledStore` and `syncedListing`:

```ts
// frontend/src/hooks/driveListingLogic.ts (new, pure)
export interface DriveListing<S> {
  /** The store this was listed from. */
  store: S;
  /** The account it was listed for. */
  uid: string;
  charts: readonly StoredChart[];
  /** Null until the collections half has answered for this store at least once. */
  collections: readonly StoredCollection[] | null;
  /** The collections half has answered or failed for this store. */
  collectionsSettled: boolean;
  /** The mirror sync that follows these charts has completed: the device holds them. */
  synced: boolean;
}
```

Rules, each a case of a pure reducer with a unit test:

1. A value is shown only when its `store` is the connected store and its `uid` is the signed-in account. Everything the hook returns today is derived from the one value and those two comparisons: `driveListed`, `driveListingSource`, the rows, `syncedDriveCharts`.
2. A listing lands as one update holding charts and collections together (see decision 1 for the first listing of a store).
3. `synced` turns true as a second update on the same value. The `charts` and `collections` arrays keep their identity across it, so `catalog` is not rebuilt. `syncedDriveCharts` is `charts` when `synced`, else null, exactly as line 270 does today.
4. A failed re-list keeps the last value, as today (the banner and `driveListError` are unchanged).
5. Disconnected or not set up drops the whole value, tag included. That is what fixes B8: the tag cannot outlive the list.
6. `mirrorSyncState` and `keptState` stay as they are. They are already single tagged values, and the sync log is append-only across listings by design (`useCatalog.ts:72-76`).

So one Drive change is at most two updates, and only the first changes what is on screen. "One update" in the title is the first; the second is the sync flag.

### Drafts get their own counter

`StorageContext` keeps `version` for charts and collections and gains `draftsVersion`. `mutate` is told what the write touched. `SongwriterContext.tsx:105` follows `draftsVersion`; `useCatalog` follows `version`. A chart write then costs no draft request at all, and a draft delete costs no chart listing.

## 3. Steps

Each step is one pull request. The order matters for steps 1 to 3; step 4 stands alone and may go first.

Step 4 is the one a person can feel (fewer Drive requests after every chart write). Steps 1 to 3 change no behaviour a person sees except B8.

### Step 1. The charts listing, its tags and its sync flag become one value

- New `hooks/driveListingLogic.ts` with the reducer of section 2 (charts half; `collections` stays in its own cell until step 2).
- `useCatalog` replaces `driveCharts`, `listedStore`, `listedUid` and `syncedListing` with it. Its return value is unchanged, so `App.tsx` and every consumer are untouched.
- Fixes B8. Settles D6 for the charts half.

Failing test first:

- `hooks/useCatalog.keptListing.test.tsx`, new case "the same account signs out and in again, and Drive then fails: the kept listing shows". Today the source reads `'drive'` with no rows.
- `hooks/driveListingLogic.test.ts` (new): one case per rule in section 2.

The joint test. The first one is already on `main`, so this step extends `hooks/useDeviceLibrary.catalogFeed.test.tsx` and does not create it. Its new cases hold the seam still while the state moves; they pass before and after, and say so in their names:

1. A sign-out while the sync runs: no refresh pass and no beacon for that listing.
2. A second listing that lands while the first one's sync runs: one pass, for the second listing.
3. The refresh switch turned off between the listing and the end of its sync: no pass.
4. The same account signs out and in again: one pass for the new listing, none against the old list.

### Step 2. Collections join the value

- One listing effect lists charts and collections and lands them together. `driveCollections` and `collectionsSettledStore` go away.
- A failed collections half keeps the last collections and shows no banner, as today. A failed charts half shows the banner and still lands the collections that answered.
- Fixes C2.

Failing test first:

- `hooks/useCatalog.collections.test.tsx`, new case "a Drive change rebuilds the catalog once": after one version bump with both halves answering, `catalog` takes one new identity. Today it takes two.
- The existing cases of that file (a failed collections list keeps the last one; `driveListed` waits for both) must pass unchanged. That assumes decision 1 is answered B. Under A, any case that shows charts before the collections answer changes with it, and the pull request names each one.

### Step 3. A mirror that arrives after the store does not list Drive again

- When the mirror appears and the value for the current store is already held, the hook lists nothing. From the held value it does everything a listing does today once it has a mirror, in the same order:
  1. writes the kept charts record (`useCatalog.ts:161-164`) and the kept collections record (`useCatalog.ts:214-217`);
  2. offers the release fill, `seedMirror?.({ mirror, listed: charts, signal })`, and waits for it at most `SEED_WAIT_MS` (`useCatalog.ts:181-187`; the contract is at lines 36-40);
  3. then runs the sync.
- The fill is the part that is easy to lose. Today a boot where the store answers first gets the fill only because the mirror's arrival lists Drive again. A step 3 that started the sync directly would plan over a mirror the fill has not written to, and on a new device would download from Drive what the release already holds.
- Fixes C5. Do this step only if decision 3 finds that the store does answer first in production.

Failing test first:

- `hooks/useCatalog.mirror.test.tsx`, new case "the store first, the mirror later": `listCharts` is called once (today twice), both kept records (charts and collections) are written, `seedMirror` is called once with the held charts before the sync starts, the sync waits for it, and `syncedDriveCharts` is handed over.

### Step 4. Drafts get their own counter

- `StorageContext`: `draftsVersion` beside `version`; `mutate(fn, touches)` where `touches` is `'charts'`, `'drafts'` or `'both'`.
- The 19 call sites name what they touch: `SongwriterContext.tsx:162` is `'drafts'`; `SongwriterView.tsx:618` and `useViewerDelete.ts:71` are `'both'`; the other 16 are `'charts'`, including the two that write nothing and only ask for a fresh listing (`App.tsx:395`, `SetlistViewer.tsx:1816`).
- `SongwriterContext.tsx:105` follows `draftsVersion`.
- Fixes C3.

Failing test first:

- `contexts/StorageContext.test.tsx`, new cases: a `'charts'` write moves `version` and not `draftsVersion`; `'drafts'` the reverse; `'both'` moves both.
- `contexts/SongwriterContext.test.tsx`, new case "a chart write does not list the drafts again": after a `'charts'` write, `store.listDrafts` has been called once in all. Today twice.
- `hooks/useDeviceLibrary.catalogFeed.test.tsx`, new case over a real `StorageProvider` in place of the mock, with the drafts provider mounted: a load that rewrote copies lists charts twice and drafts once. Today drafts twice. If the real provider cannot be mounted in that file without the e2e seam, the case moves to its own file and the pull request says so.

### Step 5. Only if decision 4 says so: the beacon says which pass it is

- `heldCopyRefreshFields` gains one field, `attempt`: `'1'` for the first finished pass of this page load and account, counting up.
- Failing test first: `utils/heldCopyRefreshLogic.test.ts` for the field, and the two existing joint cases change their expected rows to `attempt: '1'` and `attempt: '1'`, `'2'`.
- No backend change: `attempt` is already on the server's list of stored fields (`app.py:813`, eight characters). It is an existing field shared with other events (the PDF load events). Whether the usage dashboard reads `attempt` with that other meaning, without looking at the event, was not checked; check it before this step, and pick a new field (a backend change) if it does.

### Step 6. Only if decision 5 says so: a sync is not lost to a re-list that fails

- A listing's sync counts as completed until a newer listing has landed, not from the moment a re-list starts.
- Failing test first, joint, in `hooks/useDeviceLibrary.catalogFeed.test.tsx`: a listing, a slow sync, a version bump whose `listCharts` rejects. One refresh pass runs against the first listing when its sync ends. Today none.

## 4. What each step does to the held copy refresh

The refresh is on in production for every account that has render on device on, and so has a mirror (`hooks/useDeviceLibrary.ts:170`, `contexts/MirrorContext.tsx:18`); the device library must be on too. It is turned off by setting `heldCopyRefresh` to `false` in the Firestore doc `catalogMeta/switches`; an open page stops before its next write (`hooks/useDeviceLibrary.ts:185-191`, `utils/heldCopyRefreshPass.ts:104-110`).

What protects a person's file in every step: the refresh reads each Drive file again just before writing it and leaves one that is not what the listing showed (`utils/heldCopyRefreshPass.ts:125-129`), and it compares the device's copy with the plan first (line 117). A wrong listing handed to it therefore shows up as counts, not as a wrong write.

| Step | What it touches | If it goes wrong | What the person sees | How it shows in `held_copy_refresh` rows |
|---|---|---|---|---|
| 1 | The refresh's only trigger, `syncedDriveCharts`, is rebuilt from the new value. | The flag never turns true: no refresh runs. Or it turns true for a listing the device has not caught up with: the pass plans against copies the device does not hold yet. | Nothing breaks. In the first case a Drive copy of a catalog chart keeps its old engraving after a catalog correction. In the second nothing at all. | First case: no rows for loads that used to send one. Second: rows with `notReady` above 0, or two rows with the same counts. |
| 2 | When the sync starts: after both halves answer, not after the charts alone (decision 1). The sync still takes charts only. | A failed collections half is treated as a failed listing: no sync, no refresh. | An account with a PDF whose contents file cannot be read gets no refresh. Rows on the shelf are as today. | No rows for such an account. |
| 3 | A second way to start the release fill and then the sync: from the held value when the mirror arrives. | The sync is never started on that path, or is started twice. Or the fill is not offered before it. | Nothing breaks. No refresh on a load where the store answered first; or one wasted pass. With the fill skipped, a new device downloads its charts from Drive one by one, so the first sync is slow and the refresh comes late. | No row on those loads; or two rows with the same counts. A skipped fill does not show in these rows at all: it shows as a slow first load. |
| 4 | Only the re-list that a writing pass asks for (`onRefreshed`). The pass itself is untouched. | The re-list no longer moves the charts counter. | After a refresh that wrote, the shelf's rows keep the old version until the next listing. The chart still draws from the device's copy, which the pass updated in the same step. | One row on a load that wrote, where two are expected: the second pass never runs, so a failed write is not tried again in that load. |
| 4 | The drafts list. | A call site is marked `'charts'` and also changes a draft. | Song Forge's list shows a deleted draft, or an old "saved" mark, until a reload. | Not at all. |
| 5 | The row's fields only. | The counter is wrong. | Nothing. | Rows with a wrong `attempt`. |
| 6 | Adds a pass where there is none today. | The pass runs against a listing older than the Drive it writes to. | Nothing wrong is written (the read before the write). Writes may fail while Drive is failing. | Rows with `changed` or `failed` above 0 on loads whose re-list failed. |

The first step at which a fault could stop the refresh is step 1. It is also the step with the most cover: the joint cases and the existing `useDeviceLibrary.heldCopies.test.tsx`. Check after each of steps 1 to 3 merges: one production load with Drive connected sends one `held_copy_refresh` request (the by-eye step in pull request 196's body).

## 5. What each step does to the count of `held_copy_refresh` beacons

### Today

One row per finished pass (`hooks/useDeviceLibrary.ts:195-199`). The backend stores one row per request (`app.py:938`). A row carries the counts, the build, a device id and the account; nothing in it names the page load (`services/usageBeacon.ts:90-95`).

- A load with nothing to rewrite: one row.
- A load that rewrote: two rows. The pass that wrote, then one pass over the re-list it asked for.
- More rows in the same page load, each CONFIRMED as a trigger in code and none counted in production: any chart write re-lists Drive and so runs a pass (19 call sites, section 1); a catalog publish is a new Core pass and so a new refresh (`useDeviceLibrary.ts:216-224`); a retry after a failed listing. A tab left open for a day sends a row for each.

The two or three rows per load that issue 193 reports are from before pull request 196. Its fix has not been checked in the stored rows (the issue says so).

### By step

| Step | Plain load | Load that rewrote | Note |
|---|---|---|---|
| Today | 1 | 2 | |
| 1 | 1 | 2 | No change. The joint cases hold it. |
| 2 | 1 | 2 | No change. |
| 3 | 1 | 2 | No change: the first listing at boot has no sync today, so it never started a pass. |
| 4 | 1 | 2 | No change. The second pass still runs; it costs no draft requests any more. |
| 5 | 1 | 2 | The same rows, now told apart by `attempt`. |
| 6 | 1 | 2 | One row more on a load whose re-list failed (none today). |

No step removes the second row of a load that rewrote. Removing it means removing the second pass, which is how a failed write is tried again in the same load (pull request 196, first pick).

### The open question on issue 193: one row per load, or one per pass

**One row per pass, with a way to tell the first from a rerun (recommended).** Step 5: the field `attempt`. Loads are counted as rows with `attempt` of `'1'`; a load that rewrote is a first row with `refreshed` above 0, as today. Cost: one field, no backend change, no row lost.

**One row per page load.** The client holds the first pass's counts, waits for the follow-up pass, and sends one row with the sums. Costs: a row is lost when the tab closes during the wait; "the load is over" has no natural end, because a chart write an hour later runs another pass (so a timer or a cap is needed, and a rule for what the later passes send); and the row no longer says which pass failed.

Why per pass: a pass is the thing that writes to a person's Drive, so it is the thing to count and the thing to see fail. A page load is not one pass in a tab that stays open, so "one row per load" would be a second rule on top of the first, not a replacement.

## 6. Decisions for Nico

1. **Do the charts wait for the collections?** Today the charts show as soon as they answer. One update per listing means they wait for the collections half. Contents files are cached by modified time, so after the first listing the wait is two list requests made side by side (`storage/driveChartStore.ts:175-177`); the first listing of a store downloads each contents file.
   - A. Always together.
   - B. Together on every re-list; on the first listing of a store the charts land first, as today.
   - Recommendation: B. The cost C2 names is per Drive change, and the first rows at boot are what a person waits for. B cannot make boot slower.
2. **Is the write's scope required?** In step 4, `mutate` either requires `'charts'`, `'drafts'` or `'both'`, or defaults to `'both'`.
   - Recommendation: required. A default of `'both'` is safe but brings C3 back with the next call site nobody thought about. All 19 sites are listed in section 1.
3. **Is step 3 worth doing?** It only helps if the store answers before the mirror at boot, which was not established.
   - Recommendation: decide from one production load. Open https://www.musicforge.org signed in with Drive connected, DevTools on the Network tab, filter on `googleapis.com/drive/v3/files`, reload, and count the listing requests for charts in the first ten seconds. Two sets means do step 3; one means drop it.
4. **Issue 193: one row per load or one per pass?** Section 5.
   - Recommendation: one per pass, plus the `attempt` field (step 5). Then close the issue once a production load shows one row with `attempt` of `'1'`.
5. **Should a sync survive a re-list that fails (step 6)?** Today such a load runs no refresh until the next good listing. Nothing wrong is written either way.
   - Recommendation: not now. It is the only step that adds a write pass, on a path that only runs while Drive is failing. Leave the gap recorded on issue 193 and revisit if the rows show loads with no refresh.
6. **Cache draft text as chart text is cached?** `listDrafts` could keep each draft's text by file id and modified time (`storage/driveChartStore.ts:63-73` is the pattern). It would make a drafts re-list one request however many drafts there are.
   - Recommendation: not in this plan. After step 4 a drafts re-list happens only after a draft delete or a save to the shelf. It also touches finding A2 (a draft open in two places), which is not in scope here.
7. **Which first, step 1 or step 4?** Step 4 is the saving a person can feel and is independent. Step 1 is the one the later steps stand on.
   - Recommendation: step 4 first, then 1, 2 and 3.

## 7. Not looked at

1. Nothing was run. Every status is read from code at `3aa13e4`.
2. The order in which the store and the mirror arrive at boot (C5, decision 3).
3. Whether `seedMirror` is a stable callback. It is a `useCallback` (`hooks/useIncludeFill.ts:63`); its dependency list was not read. A new identity would re-list Drive.
4. How many memos and effects are keyed on `catalog` in `App.tsx`, Browse and the setlist views. The review says "every memo"; they were not counted, and no render cost was measured.
5. The stored `held_copy_refresh` rows in production since pull request 196 merged.
6. Whether the first cached snapshot and the first server snapshot of the hosted catalog each start a Core pass at boot, and so a refresh each (`hooks/useFirestoreCatalogSource.ts`, review finding C4). If they do, a plain load is two rows, not one. Section 5's "plain load: 1" rests on pull request 196's test, where the rows are handed in once.
7. The kept listing's clear at sign-out (`useCatalog.ts:111-116`, `storage/keptListingLogic.ts:83-86`): with no connection the status reads disconnected and `remembered` reads false, which is the clear signal, and only the missing mirror stops it. Read, not traced through a real sign-out.
8. The other readers of `useStorage` (`hooks/useIncludeFill.ts`, `hooks/useLibraryOfferGate.ts`, `hooks/useLibrarySheetContents.ts`, the dialogs): checked only that none reads `version`.
9. The mirror sync's own coalescing (`storage/mirrorSync.ts:19-56`) beyond its header comment, and the release fill itself (`hooks/useIncludeFill.ts`, `seedMirrorFromRelease`) beyond its call in `useCatalog.ts:181-187`. Steps 3 and 6 start a fill and a sync from a new place and must be read against both.
10. The end to end specs, and the `InMemoryChartStore` the e2e build uses in place of Drive.
11. The backend beyond the telemetry route's field list (`app.py:779, 855-862, 892-914, 938`).
12. How the usage dashboard reads the `attempt` field (step 5).
13. `musicforge-ops/STATE.md` was not in context, so nothing here is checked against work in flight.
