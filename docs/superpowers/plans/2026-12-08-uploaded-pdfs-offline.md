# Uploaded PDFs offline: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a reload with no network, a person's own charts are back in Home, search and setlists; an uploaded PDF with a copy on the device opens, one without says "Not saved on this device"; Save offline on a setlist keeps its PDFs too.

**Architecture:** The last good Drive listing is kept in a second IndexedDB database beside the score mirror (`musicforge-mirror-<uid>-listing`) and feeds `useCatalog` only while Drive cannot list. The mirror's existing `pdfs` store gains a saved mark (`pinnedAt`) that Save offline sets and the 40-file eviction skips. Every decision is a pure function in a `*Logic.ts` file; hooks and components are thin shells over them.

**Tech Stack:** React 19 + TypeScript, Vitest (jsdom, `fake-indexeddb`), Playwright (headless Edge), IndexedDB, the Cache API (unchanged).

**Spec:** `docs/superpowers/specs/2026-12-08-uploaded-pdfs-offline-design.md`. Read it whole before any task. Where this plan and the spec differ, the section "Where the spec and the code differ" below says why, and this plan wins.

Platform: **Web** only. No Backend work. Two PRs, each title starting "Web: ". Neither is merged by an agent.

## Global Constraints

- The eight rulings quoted in the spec ("Ruled 2026-12-08") are binding. The spec's seventeen "Calls made in this spec" were ruled 2026-12-08 as recommended (`docs/decisions.md`), call 13 amended: "This PDF is not saved on this device. Open it again when you are online." is used only when Drive cannot be reached (the device is offline, or the read failed on the network); a reader who is online with no store keeps "Connect your storage to open this chart." That choice lives in ONE pure function, `uploadedPdfOpenFailureText` (Task 4), and nowhere else.
- No version bump of `musicforge-mirror-<uid>`. The listing lives in `musicforge-mirror-<uid>-listing` (one store, `listing`, key path `key`), opened lazily, closing itself on `onversionchange`, as `openFormsDb` does in `frontend/src/storage/scoreMirror.ts`.
- With render-on-device off there is no mirror (`useScoreMirror()` is null): no kept listing, no kept PDFs, no new text. Every new code path must do nothing when the mirror is null.
- Online with a good listing, nothing changes. The kept copy is never consulted to draw rows unless the listing source is `'kept'`.
- "Not saved on this device" applies to `pdf-upload` rows only (single PDFs and songs of a PDF with many songs). Scores keep their own behaviour.
- Pure logic goes in `*Logic.ts` / `*Helpers.ts` with Vitest tests; components and hooks are thin shells. New reader-facing strings go in `frontend/src/content/offlinePdfs.json`, never in a component. Reused strings stay where they are.
- Chrome over a chart stays translucent: this plan adds no new chrome over a chart (the "Shown as last saved" line is the existing one in `PDFViewer.tsx`).
- The BarStock viewer's code does not change. The PDF viewer's code does not change. Each PR body says so.
- A unit test must never import `src/firebase.ts` un-mocked (it fails on CI). New modules in this plan import neither `@/firebase` nor `firebase/*`.
- Shell commands: no `cd`, absolute paths, `git -C`, one literal command per call. `<worktree>` below stands for the implementer's own absolute worktree path; write it out literally. Never `npm exec` (it keeps the shell's cwd and breaks the `@/` alias).
- Gates per task: the touched test files, `npm --prefix <worktree>/frontend test -- <files>`. Known local failure to ignore: `frontend/src/hooks/useIncludeStamp.import.test.tsx`.
- Gates per phase, CI's own commands (`.github/workflows/ci.yml`, job with `working-directory: frontend`), in CI's order:
  - `npm --prefix <worktree>/frontend run lint`
  - `npm --prefix <worktree>/frontend run test:backend-readiness`
  - `npm --prefix <worktree>/frontend test`
  - `node <worktree>/frontend/scripts/lilypond-engine/fetch-engine.mjs`
  - `npm --prefix <worktree>/frontend run build` (this is `tsc -b && vite build`, the typecheck)
  - `npm --prefix <worktree>/frontend run test:sw-rule`
- e2e: headless Edge (`channel: 'msedge'`, already the local default in `frontend/playwright.config.ts`), dev server on port 5180, never 5173. Never `--headed`, `--debug`, `--ui`, `PWDEBUG`. A worktree runs `npm --prefix <worktree>/frontend ci` before its first e2e run (a symlinked `node_modules` breaks it). If another lane may be using 5180, set `PLAYWRIGHT_PORT` to a free port for the run.

## Review Focus

1. **A boot must not wipe the kept listing.** The storage status reads `'disconnected'` for a render at every boot and at sign-out (`initialStatus()` and `reset()` in `driveConnection.ts`), before the token probe sets `'connecting'`. Clearing on status alone, as the spec words it, would delete the listing every time the app starts. Task 1 pins `shouldClearKeptListing` (needs `remembered === false`), Task 3 pins the hook.
2. **A slow boot online must never flash old rows.** While the status is `'connecting'` the source is `'none'`. Task 1 pins it; Task 3 pins that a good listing replaces kept rows and the record.
3. **A reader who is online but whose Drive needs a reconnect is also on the kept listing** (status `'error'`). Their rows read "Not saved on this device", and a failed open must say "Connect your storage to open this chart.", never "…when you are online." (call 13 as amended). Task 4's function takes `online` beside the storage status and its table test names every pair.
4. **A not-saved row must not open by another door.** The card tap, the key chip, Enter on Home, search, the versions chooser, a setlist tap, next/prev in a setlist and Spin all reach an open. Tasks 7 and 8 block the taps; Task 6 makes any open that still gets through say why instead of failing silently.
5. **A full disk must not lose what was already saved, and must stop the run.** Task 11 pins `'quota'`; Task 14 pins that the run starts no new batch and ends on the usual store check.

---

## Where the spec and the code differ

Checked against `origin/main` at `6419d8d`. Everything the spec names that is not listed here exists and behaves as the spec says.

1. **Clearing on `'disconnected'` would fire at every boot** (Review Focus 1). The plan clears when the status is `'unconfigured'`, or `'disconnected'` with `remembered === false` (the server said there is no grant, or the person disconnected: `clearDisconnected()` in `driveConnection.ts`). A revoked grant reaches the client as `drive_not_connected` (`drive_oauth.py`, `invalid_grant` branch), so it clears too.
2. **There is no viewer error for an uploaded PDF.** The spec says the viewer "shows" the text. In the code a failed read of an uploaded PDF shows a 6-second toast (`showViewerError` in `App.tsx`) from a setlist tap only (`readUploadedPdf` in `useSongViewer.ts`); from Home, search, a direct link, next/prev and the versions swap the failure is `console.error` only (a direct link also lands on Home). Task 6 makes those sites report through the same toast.
3. **"Connect your storage to open this chart." is thrown in two more places for uploaded PDFs**, not only `NO_STORAGE` in `uploadedPdfSource.ts`: `readUploadedPdf` in `useSongViewer.ts` (no store and no mirror), and five open sites return silently in that state. Task 6 covers them. The same literal in the LilyPond paths (`buildLilypondOpen`, `rerenderLilypond`, `SetlistViewer.tsx` engrave) is not this work's and stays.
4. **`prefetchItem` does not mark a row `'error'`; `runPrefetch` does.** `prefetchItem` is the in-flight coordinator around it. Task 14 edits `runPrefetch`.
5. **`selectCacheableSongIndices` already has a context argument** `ctx: { driveListed?, standIn? }`. `keepsPdfs` joins `ctx` instead of becoming a new positional parameter.
6. **"Not saved on this device" needs the PDF heads in Phase 1**, but the spec lists `listPdfHeads` with the Phase 2 data. `listPdfHeads` and `PdfHead` are built in Phase 1 (Task 2); Phase 2 adds the saved fields to them.
7. **The rows are `div`s with `onClick`, not buttons** (`SongListItem.tsx`, `SearchOverlay.tsx`, the setlist row in `SetlistViewer.tsx`). The plan puts `aria-disabled="true"` on that clickable element and the words inside it. Only the versions chooser has a real button.
8. **The reconnect stripe will say something untrue.** `RECONNECT_STRIPE_TEXT` reads "Google Drive needs to be reconnected. Your Drive charts and drafts are hidden until then." It shows on Home and SongForge whenever the status is `'error'` with a known grant, which includes an offline reload. On the kept listing the charts are no longer hidden. The spec does not mention it. This plan leaves the string alone and lists it under "Open for Nico".
9. **The spec's confirm sentence covers one case of three.** `clearConfirmText` has three shapes today; the spec gives the joined text for one. Task 15 defines all of them and adds two strings for "only PDFs go" (see "Calls made writing this plan").
10. **`docs/data-model.md` has no section on the mirror at all.** Task 10 adds one, not an edit to an existing one.
11. **The e2e build has the render switch off by default** (`e2eForcedRenderSwitch()` in `frontend/src/e2e/seam.ts`). The spec's "the way the engine soak does" is `localStorage['e2e-force-render-switch'] = 'on'`; Task 9 sets it, with `e2e-force-device-library` = `'off'` so no release fill runs.

## Storage statuses (the answer the plan rests on)

`ConnectionStatus` (`frontend/src/storage/driveConnectionLogic.ts:1`) is `'unconfigured' | 'disconnected' | 'connecting' | 'connected' | 'error'`. `StorageContext` gives a store only when the status is `'connected'` (`StorageContext.tsx:88-92`).

- `'error'`: any token failure that is not one of the two below (`driveConnection.ts:162-176`). Offline is one cause. Online causes: the backend unreachable or 5xx, `oauth_storage_error` and `credential_replaced` (503), `credential_unreadable` (500), `provider_error` (502, Google refused the refresh for a reason other than `invalid_grant`), a failed Firebase ID token, a failed `connect()` start. No store. The app already prompts: the stripe on Home and SongForge with "Connect Google Drive" (`DriveReconnectBanner`, shown when `reconnectNeeded`), "Reconnect Google Drive" in Settings (`storageSectionLogic.ts:31`), "Reconnect Google Drive to export" on a setlist (`SetlistViewer.tsx:1963`).
- `'disconnected'`: the person disconnected, the server has no grant (404), or Google answered `invalid_grant` (a revoked or expired grant; the backend deletes the credential and answers 401 `drive_not_connected`, `drive_oauth.py:376-385`). Also the first render of every boot and after sign-out. Online. No store. `useCatalog` empties the Drive rows, so there is no row to tap; Settings offers Connect.
- `'unconfigured'`: the backend has no OAuth config (`oauth_not_configured`). Online. No store, no rows, no prompt (Settings hides Reconnect).
- `'connecting'`: transient, no store.
- `'connected'` with Drive failing on the read itself: a store exists; `getPdfBlob` rejects with a `DriveError` (`'network'` when the fetch threw).

What `readUploadedPdfBlob` gives today: with no store, the kept copy when the mirror holds one of the row's version, else `Error('Connect your storage to open this chart.')`; with a store and a non-`not_found` failure, the kept copy, else Drive's own error (for `'network'`, the browser's "Failed to fetch" / "Load failed"). Whether the reader sees that message depends on the open site (difference 2 above).

---

## File map

Created:
- `frontend/src/content/offlinePdfs.json`: every new string.
- `frontend/src/storage/keptListingLogic.ts` (+ test): the two records, parse, source, clear rule.
- `frontend/src/utils/offlinePdfLogic.ts` (+ test): row state, the open-failure text, save targets, saved check, size.
- `frontend/src/hooks/useKeptPdfs.ts` and `frontend/src/contexts/KeptPdfsContext.tsx` (+ test): the PDF heads and the listing source, for every row.
- `frontend/e2e/uploaded-pdfs-offline.spec.ts`.

Modified: `storage/scoreMirrorLogic.ts`, `storage/scoreMirror.ts`, `hooks/useCatalog.ts`, `services/uploadedPdfSource.ts`, `hooks/useSongViewer.ts`, `App.tsx`, `components/SongListItem.tsx`, `components/SearchOverlay.tsx`, `components/SongVersionsDialog.tsx`, `components/SetlistViewer.tsx`, `components/setlistPrefetch.ts`, `components/settings/offlineChartsLogic.ts`, `components/settings/OfflineChartsSection.tsx`, `docs/data-model.md`, and their tests. Paths are under `frontend/src/` unless they start with `docs/` or `frontend/e2e/`.

Not modified: `components/PDFViewer.tsx`, every BarStock viewer file, `components/setlistTitleActionsLogic.ts` (it gains a test only), `components/setlistRowLogic.ts`, `components/pdfCacheStorage.ts`, any Groove Sync file, `storage/driveReconnectLogic.ts`.

---

## Phase 1: the kept listing (PR 1)

Branch `web/offline-pdfs-kept-listing` from `origin/main`, in a worktree.

### Task 1: The strings file and the kept-listing logic

**Files:**
- Create: `frontend/src/content/offlinePdfs.json`
- Create: `frontend/src/storage/keptListingLogic.ts`
- Test: `frontend/src/storage/keptListingLogic.test.ts`

**Interfaces:**
- Produces, in `offlinePdfs.json`, exactly the keys and texts of the spec's "Reader-facing strings" section (`row.notSaved`, `viewer.notSaved`, `setlist.keptSize`, `setlist.outOfSpace`, `settings.heading`, `settings.summary`, `settings.pdfOne`, `settings.pdfs`, `settings.empty`, `settings.savedMark`, `settings.untitled`, `settings.confirmPdfs`, `settings.confirmPdfOne`), nested by the part before the dot, plus two more: `settings.confirmOnlyPdfs`: "{count} kept PDFs" and `settings.confirmOnlyPdfOne`: "1 kept PDF". Phase 2's strings are written now so the file is made once.
- Produces, in `keptListingLogic.ts`:
  - `export interface KeptChartsRecord { key: 'charts'; uid: string; listedAt: number; charts: StoredChart[] }`
  - `export interface KeptCollectionsRecord { key: 'collections'; uid: string; listedAt: number; collections: StoredCollection[] }`
  - `export function keptChartsRecord(uid: string, charts: readonly StoredChart[], now: number): KeptChartsRecord`
  - `export function keptCollectionsRecord(uid: string, collections: readonly StoredCollection[], now: number): KeptCollectionsRecord`
  - `export function parseKeptCharts(raw: unknown, uid: string): StoredChart[] | null`
  - `export function parseKeptCollections(raw: unknown, uid: string): StoredCollection[] | null`
  - `export type DriveListingSource = 'drive' | 'kept' | 'none'`
  - `export function driveListingSource(input: { status: ConnectionStatus; listedThisSession: boolean; listFailed: boolean; hasKept: boolean }): DriveListingSource`
  - `export function shouldClearKeptListing(status: ConnectionStatus, remembered: boolean | null | undefined): boolean`

- [ ] **Step 1: Write the failing tests** in `keptListingLogic.test.ts`:

```ts
const chart = { id: 'f1', title: 'Blue Bossa', format: 'pdf-upload', createdAt: '', updatedAt: '' } as StoredChart;
const coll = { id: 'c1', title: 'Fake Book', contentsId: 'k1', entries: [{ id: 'e1', title: 'Wave', first: 3, last: 5 }], nextEntry: 2, createdAt: '', updatedAt: '' } as StoredCollection;

it('a record round-trips for its own uid', () => {
  expect(parseKeptCharts(keptChartsRecord('u1', [chart], 5), 'u1')).toEqual([chart]);
  expect(parseKeptCollections(keptCollectionsRecord('u1', [coll], 5), 'u1')).toEqual([coll]);
});
it('another uid, or a record that does not parse, reads as absent', () => {
  expect(parseKeptCharts(keptChartsRecord('u1', [chart], 5), 'u2')).toBeNull();
  for (const bad of [undefined, null, 'x', {}, { key: 'charts', uid: 'u1', listedAt: 5 }, { key: 'charts', uid: 'u1', listedAt: 5, charts: 'no' },
    { key: 'charts', uid: 'u1', listedAt: 5, charts: [{ title: 'no id' }] }, { key: 'collections', uid: 'u1', listedAt: 5, charts: [chart] }]) {
    expect(parseKeptCharts(bad, 'u1')).toBeNull();
  }
  expect(parseKeptCollections({ key: 'collections', uid: 'u1', listedAt: 5, collections: [{ id: 'c1', title: 'x' }] }, 'u1')).toBeNull();
});
it('an empty good listing is kept as empty, not as absent', () => {
  expect(parseKeptCharts(keptChartsRecord('u1', [], 5), 'u1')).toEqual([]);
});
describe('driveListingSource', () => {
  const base = { listedThisSession: false, listFailed: false, hasKept: true };
  it("is 'kept' on 'error' with a record", () => expect(driveListingSource({ ...base, status: 'error' })).toBe('kept'));
  it("is 'none' on 'error' with no record", () => expect(driveListingSource({ ...base, status: 'error', hasKept: false })).toBe('none'));
  it("is 'none' while 'connecting', record or not", () => expect(driveListingSource({ ...base, status: 'connecting' })).toBe('none'));
  it("is 'kept' when a connected store's listing rejected before any good one", () =>
    expect(driveListingSource({ ...base, status: 'connected', listFailed: true })).toBe('kept'));
  it("is 'none' while a connected store is still listing", () => expect(driveListingSource({ ...base, status: 'connected' })).toBe('none'));
  it("is 'drive' once a listing came back this session, whatever happens after", () => {
    for (const status of ['connected', 'error', 'connecting'] as const) {
      expect(driveListingSource({ status, listedThisSession: true, listFailed: true, hasKept: true })).toBe('drive');
    }
  });
  it("is 'none' when disconnected or unconfigured", () => {
    expect(driveListingSource({ ...base, status: 'disconnected' })).toBe('none');
    expect(driveListingSource({ ...base, status: 'unconfigured' })).toBe('none');
  });
});
describe('shouldClearKeptListing', () => {
  it('clears when the server said there is no grant', () => expect(shouldClearKeptListing('disconnected', false)).toBe(true));
  it('clears when Drive is not set up', () => expect(shouldClearKeptListing('unconfigured', null)).toBe(true));
  it('does not clear on the boot or sign-out blip', () => {
    expect(shouldClearKeptListing('disconnected', null)).toBe(false);
    expect(shouldClearKeptListing('disconnected', undefined)).toBe(false);
    expect(shouldClearKeptListing('disconnected', true)).toBe(false);
  });
  it('never clears on error, connecting or connected', () => {
    for (const s of ['error', 'connecting', 'connected'] as const) expect(shouldClearKeptListing(s, false)).toBe(false);
  });
});
```

- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/storage/keptListingLogic.test.ts`. Expected: FAIL (the module does not exist).

- [ ] **Step 3: Implement.** A chart parses when it is an object with string `id`, `title`, `format`; a collection when it has string `id`, `title`, `contentsId` and an array `entries`. One bad element makes the whole record absent (a half listing would show a setlist line as "Not in your library" wrongly). Imports: types from `./driveTypes` and `./driveConnectionLogic` only.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Commit.**

```bash
git -C <worktree> add frontend/src/content/offlinePdfs.json frontend/src/storage/keptListingLogic.ts frontend/src/storage/keptListingLogic.test.ts
git -C <worktree> commit -m "Web: the kept Drive listing's records, and when it is used and cleared."
```

### Task 2: The listing database and the PDF heads, in both mirrors

**Files:**
- Modify: `frontend/src/storage/scoreMirrorLogic.ts` (add `PdfHead`)
- Modify: `frontend/src/storage/scoreMirror.ts` (`ScoreMirror`, `InMemoryScoreMirror`, `createScoreMirror`)
- Test: `frontend/src/storage/scoreMirror.test.ts`

**Interfaces:**
- Produces, in `scoreMirrorLogic.ts`: `export interface PdfHead { fileId: string; version?: string; bytes: number; lastUsedAt: number }` and `export function pdfHeadOf(pdf: MirroredPdf): PdfHead` (`bytes` is `pdf.blob.size`). Re-export the type from `scoreMirror.ts` beside `MirroredPdf`.
- Produces, on `ScoreMirror`:
  - `listPdfHeads(): Promise<readonly PdfHead[]>` (empty on failure or no IndexedDB)
  - `getKeptListing(): Promise<{ charts?: unknown; collections?: unknown }>` (the two stored records, raw; `{}` on failure, no IndexedDB or nothing stored)
  - `putKeptListing(record: KeptChartsRecord | KeptCollectionsRecord): Promise<void>`
  - `clearKeptListing(): Promise<void>`

- [ ] **Step 1: Write the failing tests**, each run against both mirrors with the file's existing `[['in memory', …], ['fake-indexeddb', …]]` table:
  - `listPdfHeads` after `putPdf` of two PDFs returns two heads with `bytes` equal to each blob's size and no `blob` property.
  - `putKeptListing(keptChartsRecord('u1', [chart], 5))` then `getKeptListing()` gives `{ charts: <that record> }` with `collections` undefined; a second `putKeptListing` of a charts record replaces the first; a collections record does not disturb the charts record.
  - `clearKeptListing()` leaves `getKeptListing()` equal to `{}` and leaves `getPdf` and `getScore` results untouched.
  - fake-indexeddb only: a mirror named `n` opens a database named `n-listing` only on the first listing call (after `createScoreMirror(n)` and a `getPdf`, `indexedDB.databases()` does not list it; after `getKeptListing()` it does), and the mirror's own database is still version 1.
  - With `indexedDB` undefined (the file's existing `'none'` pattern): `listPdfHeads()` resolves `[]`, `getKeptListing()` resolves `{}`, `putKeptListing` and `clearKeptListing` resolve.

- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/storage/scoreMirror.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** Add `openListingDb(name)` beside `openFormsDb`, the same shape with store `listing`, key path `key`, and a `withListingDb` wrapper like `withFormsDb`, opened on first use as `${dbName}-listing`. `listPdfHeads` reads `pdfs` with a cursor and maps through `pdfHeadOf` so no caller holds every blob at once. Keep the comment above `openFormsDb` true for both databases.

- [ ] **Step 4: Run** the same command. Expected: PASS, the whole file.

- [ ] **Step 5: Commit.**

```bash
git -C <worktree> add frontend/src/storage/scoreMirrorLogic.ts frontend/src/storage/scoreMirror.ts frontend/src/storage/scoreMirror.test.ts
git -C <worktree> commit -m "Web: the mirror keeps the Drive listing in its own database and lists its PDFs' heads."
```

### Task 3: `useCatalog` writes, reads and clears the kept listing

**Files:**
- Modify: `frontend/src/hooks/useCatalog.ts`
- Test: `frontend/src/hooks/useCatalog.keptListing.test.tsx` (new; copy the mocks at the top of `useCatalog.drive.test.ts`, which already mock `@/firebase`)

**Interfaces:**
- Consumes: Task 1's functions, Task 2's three listing methods, `useStorage().remembered`.
- Produces: `useCatalog` also returns `driveListingSource: DriveListingSource`. `driveListed` is additionally true while the source is `'kept'`. The catalog is built from the kept charts and collections while the source is `'kept'`, and from state otherwise.

**What the hook does, in order of the existing code:**
- New state: the kept charts and collections read from the mirror, tagged with the mirror they came from (as `mirrorSyncState` is), so a new uid's mirror starts at none. Read once per mirror in an effect keyed on `[mirror, uid]`: `mirror.getKeptListing()` then `parseKeptCharts(raw.charts, uid)` and `parseKeptCollections(raw.collections, uid)`.
- New state: `listedThisSession` (a good charts listing came back for this uid; reset when the uid changes).
- In the `.then` of `store.listCharts()`, after `setDriveCharts`: set `listedThisSession`, and when there is a mirror `void mirror.putKeptListing(keptChartsRecord(uid, charts, Date.now()))` with a `.catch` that `console.warn`s. The same in the `.then` of `store.listCollections()` with `keptCollectionsRecord`.
- In the existing `!store` branch: replace nothing of what it does; add `if (shouldClearKeptListing(storageStatus, remembered)) { void mirror?.clearKeptListing(); … forget the kept state }`. The existing `setDriveCharts([])` on `'disconnected'` or `'unconfigured'` stays as it is.
- `hasKept` is true when either kept list is non-null. A kept list that is null is used as `[]`.
- `listFailed` is `driveListError !== null`.

- [ ] **Step 1: Write the failing tests** with an `InMemoryScoreMirror` handed in through `MirrorProvider` (`@/contexts/MirrorContext`) as the `renderHook` wrapper, and the file's `storage` mock given a `remembered` field:
  - `a good listing writes both records`: connected store listing one chart and one collection; then `mirror.getKeptListing()` parses to those lists for `'uid-1'`, and `driveListingSource` is `'drive'`.
  - `'error' with records gives rows and driveListed true`: seed the mirror with both records, `storage.status = 'error'`, `storage.store = null`; the catalog holds the PDF's title and the collection entry's title; `driveListed` is true; `driveListingSource` is `'kept'`.
  - `'connecting' with records shows none of them`: `driveListingSource` is `'none'`, `driveListed` false, the catalog is the hosted rows only.
  - `'error' with no mirror is today's behaviour`: no wrapper; `driveListingSource` `'none'`, `driveListed` false.
  - `a disconnect clears the records`: seed, `status = 'disconnected'`, `remembered = false`; `getKeptListing()` becomes `{}` and the kept rows are gone.
  - `the boot blip clears nothing`: seed, `status = 'disconnected'`, `remembered = null`; after the effects settle `getKeptListing()` still holds both records.
  - `a good listing after the kept one replaces it`: start on `'error'` with a record listing "Old Tune"; switch to `'connected'` with a store listing "New Tune"; the catalog has "New Tune" and not "Old Tune", the source is `'drive'`, and the stored record now lists "New Tune".
  - `a rejected first listing on a connected store uses the record`: `listCharts` rejects; source `'kept'`, kept rows shown, and `driveListError` is still set (the banner's own business).
  - `a failed write costs nothing`: `putKeptListing` rejects; the catalog still shows the listed chart.

- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/hooks/useCatalog.keptListing.test.tsx`. Expected: FAIL.

- [ ] **Step 3: Implement** as described above. Do not change `syncMirror`, the seed wait, or `mirrorSyncs`.

- [ ] **Step 4: Run** `npm --prefix <worktree>/frontend test -- src/hooks/useCatalog.keptListing.test.tsx src/hooks/useCatalog.drive.test.ts src/hooks/useCatalog.collections.test.tsx src/hooks/useCatalog.mirror.test.tsx src/hooks/useCatalog.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit.**

```bash
git -C <worktree> add frontend/src/hooks/useCatalog.ts frontend/src/hooks/useCatalog.keptListing.test.tsx
git -C <worktree> commit -m "Web: your own charts are listed from the device when Drive cannot list."
```

### Task 4: The row state and the open-failure text (the one place for call 13)

**Files:**
- Create: `frontend/src/utils/offlinePdfLogic.ts`
- Test: `frontend/src/utils/offlinePdfLogic.test.ts`

**Interfaces:**
- Consumes: `PdfHead`, `DriveListingSource`, `ConnectionStatus`, `DriveErrorKind` (`@/storage/driveTypes`), `isUploadedPdfSong` (`@/types/catalog`), `offlinePdfs.json`.
- Produces:
  - `export function keptFileIds(heads: readonly Pick<PdfHead, 'fileId'>[]): ReadonlySet<string>`
  - `export function pdfRowOfflineState(row: Pick<SongSummary, 'format' | 'pdf_file_id'>, kept: ReadonlySet<string>, source: DriveListingSource): 'opens' | 'notSaved'`
  - `export type PdfReadFailure = { cause: 'noStore' } | { cause: 'drive'; kind: DriveErrorKind }`
  - `export const CONNECT_STORAGE_TEXT = 'Connect your storage to open this chart.'` (the literal moves here from `NO_STORAGE` in `uploadedPdfSource.ts`, which Task 6 deletes; it stays a `.ts` literal, as the spec rules for reused strings)
  - `export function uploadedPdfOpenFailureText(failure: PdfReadFailure, ctx: { status: ConnectionStatus; online: boolean }): string | null`, where null means "show Drive's own message".

**This function is the whole of call 13, as amended 2026-12-08.** The rule:
- `{ cause: 'drive', kind: 'network' }` (a store exists and the read failed on the network): `viewer.notSaved`, whatever `online` says. Drive could not be reached.
- `{ cause: 'noStore' }` with `online` false: `viewer.notSaved`. The device is offline; this is the offline reload.
- `{ cause: 'noStore' }` with `online` true: `CONNECT_STORAGE_TEXT`, under every status. Online with no store means the status is `'error'` from an online cause, `'disconnected'` or `'unconfigured'` (or `'connecting'` for a moment); each needs a connect or reconnect, not a network.
- any other Drive error kind: null.

**How it tells offline from an online `'error'`:** the status cannot (an offline reload and a 502 from the token route both give `'error'`), so the caller passes `online`, read from `navigator.onLine` at the moment of the failure. The code already reads it that way (`isOnline: () => navigator.onLine` in `useSongViewer.ts`, and `setlistRouteLogic.ts`, `firestoreCatalogLogic.ts`). `navigator.onLine` is true on a network with no route out (a captive portal); such a reader gets the connect text, and a tap on Connect then fails with its own message. `status` stays in the signature, unused by the rule today, so a later per-status wording is a change to this body and its table only. No other task holds either text.

- [ ] **Step 1: Write the failing tests:**

```ts
const NOT_SAVED = 'This PDF is not saved on this device. Open it again when you are online.';
const CONNECT = 'Connect your storage to open this chart.';
const STATUSES = ['error', 'disconnected', 'unconfigured', 'connecting', 'connected'] as const;
describe('uploadedPdfOpenFailureText (call 13 as amended)', () => {
  it('the connect text is the old sentence, unchanged', () => expect(CONNECT_STORAGE_TEXT).toBe(CONNECT));
  it.each(STATUSES)('no store, offline, status %s: not saved', (status) => {
    expect(uploadedPdfOpenFailureText({ cause: 'noStore' }, { status, online: false })).toBe(NOT_SAVED);
  });
  it.each(STATUSES)('no store, online, status %s: connect your storage', (status) => {
    expect(uploadedPdfOpenFailureText({ cause: 'noStore' }, { status, online: true })).toBe(CONNECT);
  });
  it.each([true, false])('a network failure with a store, online %s: not saved', (online) => {
    expect(uploadedPdfOpenFailureText({ cause: 'drive', kind: 'network' }, { status: 'connected', online })).toBe(NOT_SAVED);
  });
  it.each(['unauthorized', 'quota', 'invalid', 'unknown', 'not_found'] as const)('Drive error %s keeps its own message', (kind) => {
    expect(uploadedPdfOpenFailureText({ cause: 'drive', kind }, { status: 'connected', online: true })).toBeNull();
  });
});
describe('pdfRowOfflineState', () => {
  const pdf = { format: 'pdf-upload', pdf_file_id: 'f1' } as const;
  it('notSaved only for an uploaded PDF with no kept copy while on the kept listing', () => {
    expect(pdfRowOfflineState(pdf, new Set(), 'kept')).toBe('notSaved');
    expect(pdfRowOfflineState(pdf, new Set(['f1']), 'kept')).toBe('opens');
    expect(pdfRowOfflineState(pdf, new Set(), 'drive')).toBe('opens');
    expect(pdfRowOfflineState(pdf, new Set(), 'none')).toBe('opens');
  });
  it('a song of a PDF with many songs follows the PDF file', () => {
    expect(pdfRowOfflineState({ format: 'pdf-upload', pdf_file_id: 'book' }, new Set(['book']), 'kept')).toBe('opens');
  });
  it('a score is never notSaved', () => {
    for (const format of ['standard', 'custom', 'barstock'] as const) expect(pdfRowOfflineState({ format, pdf_file_id: undefined }, new Set(), 'kept')).toBe('opens');
  });
  it('a kept copy of another version still opens (it shows as last saved)', () => {
    expect(pdfRowOfflineState(pdf, keptFileIds([{ fileId: 'f1' }]), 'kept')).toBe('opens');
  });
});
```

- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/utils/offlinePdfLogic.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** No React, no storage imports beyond types.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit.**

```bash
git -C <worktree> add frontend/src/utils/offlinePdfLogic.ts frontend/src/utils/offlinePdfLogic.test.ts
git -C <worktree> commit -m "Web: which PDF rows are not saved on this device, and the words for a PDF that cannot be read."
```

### Task 5: The kept PDFs, shared with every row

**Files:**
- Create: `frontend/src/hooks/useKeptPdfs.ts`
- Create: `frontend/src/contexts/KeptPdfsContext.tsx`
- Modify: `frontend/src/App.tsx`
- Test: `frontend/src/contexts/KeptPdfsContext.test.tsx`

**Interfaces:**
- Produces, in `useKeptPdfs.ts`: `export interface KeptPdfs { source: DriveListingSource; heads: readonly PdfHead[]; kept: ReadonlySet<string>; refresh: () => Promise<readonly PdfHead[]> }` and `export function useKeptPdfsState(source: DriveListingSource): KeptPdfs`. It reads `useScoreMirror()`; with no mirror `heads` is `[]` and `refresh` resolves `[]`. It reads the heads when the mirror arrives and whenever `source` changes; `refresh` reads again and returns what it read. A read that answers after the mirror changed is dropped.
- Produces, in `KeptPdfsContext.tsx`: `export function KeptPdfsProvider({ source, children })` and `export function useKeptPdfs(): KeptPdfs`. Outside a provider `useKeptPdfs()` returns `{ source: 'none', heads: [], kept: empty set, refresh: async () => [] }`, so every existing component test passes unwrapped. The file imports no Firebase.

**Mount site:** `App.tsx` takes `driveListingSource` from its one `useCatalog(...)` call (around line 313) and wraps everything its `return` renders in `<KeptPdfsProvider source={driveListingSource}>`. Nothing else in `App.tsx` changes in this task. `main.tsx` already puts `SwitchedMirrorProvider` above `App`, so the provider sees the mirror. Settings' `LibraryStorageSheet` and `SetlistDetail` both render under `App`, so they are inside it.

- [ ] **Step 1: Write the failing tests** (jsdom, `MirrorProvider` with an `InMemoryScoreMirror` holding one PDF `f1`):
  - a consumer under `<KeptPdfsProvider source="kept">` sees `kept.has('f1')` and `source === 'kept'`;
  - after `mirror.deletePdf('f1')` and `await refresh()`, `kept.has('f1')` is false and `refresh` resolved `[]`;
  - with `MirrorProvider mirror={null}`: `heads` is `[]`, `refresh` resolves `[]`;
  - a consumer with no provider gets `source: 'none'` and an empty set;
  - swapping the mirror for another one (a new uid) drops the first mirror's heads.
- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/contexts/KeptPdfsContext.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement**, then mount in `App.tsx`.
- [ ] **Step 4: Run** `npm --prefix <worktree>/frontend test -- src/contexts/KeptPdfsContext.test.tsx src/App.versions.test.tsx src/App.importPdfs.test.tsx`. Expected: PASS (the two App files prove the wrap broke nothing).
- [ ] **Step 5: Commit.**

```bash
git -C <worktree> add frontend/src/hooks/useKeptPdfs.ts frontend/src/contexts/KeptPdfsContext.tsx frontend/src/contexts/KeptPdfsContext.test.tsx frontend/src/App.tsx
git -C <worktree> commit -m "Web: the PDFs kept on this device, read once and shared with every list."
```

### Task 6: The reader says "last saved", and every failed open says why

**Files:**
- Modify: `frontend/src/services/uploadedPdfSource.ts`
- Modify: `frontend/src/hooks/useSongViewer.ts`
- Test: `frontend/src/services/uploadedPdfSource.test.ts`, `frontend/src/hooks/useSongViewer.uploaded.test.ts`, `frontend/src/hooks/useSongViewer.integration.test.tsx`

**Interfaces:**
- Consumes: `uploadedPdfOpenFailureText`, `PdfReadFailure` (Task 4).
- Produces, in `uploadedPdfSource.ts`:
  - `readUploadedPdfBlob(ref, deps): Promise<{ blob: Blob; lastSaved: boolean }>`
  - `UploadedPdfReadDeps` gains `storageStatus?: ConnectionStatus` (absent reads as `'error'`) and `isOnline?: () => boolean` (absent reads `navigator.onLine`, and true where there is no `navigator`); the reader calls it once, when the read has failed, and hands the answer to `uploadedPdfOpenFailureText` as `online`
  - `export class UploadedPdfNotKeptError extends Error` (its `message` is the text from `uploadedPdfOpenFailureText`, either sentence; `cause` holds Drive's error when there was one). `NO_STORAGE` is deleted; the sentence is `CONNECT_STORAGE_TEXT` from Task 4.
- Produces, in `useSongViewer.ts`: `openUploadedPdfAction`'s second parameter becomes `(id: string) => Promise<{ blob: Blob; lastSaved: boolean }>` and it sets `metadata.shownAsLastSaved = true` when `lastSaved`. The hook's `readPdfBlob` passes `storageStatus` from a ref fed by `useStorage().status`.

**Reader rules** (the Drive-first order does not change):
- Drive answers: `{ blob, lastSaved: false }`, and `keep()` as today.
- Drive fails (not `not_found`, not an abort) or there is no store, and the mirror holds a copy: when the row names no version or the same one, `{ blob, lastSaved: false }`; when the copy is of another version, `{ blob, lastSaved: true }` (ruling 6). Today the other-version copy is refused; `usableCopy` goes.
- No copy: ask `uploadedPdfOpenFailureText`; a string rejects with `UploadedPdfNotKeptError`, null rejects with Drive's own error as today.
- `not_found` and an abort: unchanged.

**Open sites in `useSongViewer.ts`** (each is an uploaded-PDF branch; line numbers at `6419d8d`):
- `readUploadedPdf` (602): drop the pre-check that throws "Connect your storage to open this chart." when there is no store and no mirror; the reader now answers that case. It already reports `errorMessage(error)`.
- `openFromCatalog` (891), the browse open inside the function that defines `failOpen` (1341), the catalog next/prev (1629), and the two route opens (974, 1074): drop the early `return` on "no store and no mirror" so the reader runs, and in each `catch` call `onOpenErrorRef.current?.(errorMessage(error))` beside the existing `console.error`. The route open at 1074 still navigates to `CATALOG_ADDRESS`. A version swap keeps its own rule (`swap.stillWanted()`).
- The stale-blob refresh (1443): use `.blob`; a failure stays quiet as today (the viewer's own error UI stands), and it never sets `shownAsLastSaved`.
- Spin (`App.tsx` 1011) calls `readUploadedPdf(pick, { report: false })` and keeps its own silent catch; do not change it here.

- [ ] **Step 1: Write the failing tests.** In `uploadedPdfSource.test.ts` (update the existing cases to read `.blob`):
  - `Drive down and a copy of the row's version: lastSaved false`.
  - `Drive down and a copy of another version: the copy, lastSaved true` (replaces today's case that expects a rejection with Drive's error).
  - `no store and a copy of another version: the copy, lastSaved true`.
  - `no store, no copy, offline (isOnline: () => false): rejects with UploadedPdfNotKeptError and the viewer.notSaved text`.
  - `no store, no copy, online: rejects with UploadedPdfNotKeptError and "Connect your storage to open this chart."`.
  - `isOnline is not called when Drive answers or a kept copy serves`.
  - `a network failure, no copy: the same error and text, with Drive's error as cause`.
  - `a 403 from Drive, no copy: rejects with Drive's own error`.
  - `Drive answers: lastSaved false even when an older copy is held`.
  In `useSongViewer.uploaded.test.ts` and `useSongViewer.integration.test.tsx`: keep the two "Connect your storage to open this chart." expectations (jsdom's `navigator.onLine` is true, and the sentence now comes from the reader, not the deleted pre-check); add the same case with `navigator.onLine` stubbed false (`vi.spyOn(navigator, 'onLine', 'get')`), expecting the `viewer.notSaved` text; add `openUploadedPdfAction` sets `metadata.shownAsLastSaved` only when the reader said `lastSaved`; add `a failed open from the catalog calls onOpenError with the text` (store null, mirror null, `openFromCatalog`).
- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/services/uploadedPdfSource.test.ts src/hooks/useSongViewer.uploaded.test.ts src/hooks/useSongViewer.integration.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command plus `src/components/SetlistViewer.uploadedPdfGuard.test.tsx src/App.spinUploadedPdf.test.tsx src/hooks/useSongViewer.versions.test.tsx src/hooks/useSongViewer.openBrowseSong.test.tsx src/components/PDFViewer.shownAsLastSaved.test.tsx`. Expected: PASS. `SetlistViewer.uploadedPdfGuard.test.tsx` mocks a rejection with the old sentence as an arbitrary message; leave it.
- [ ] **Step 5: Commit.**

```bash
git -C <worktree> add frontend/src/services/uploadedPdfSource.ts frontend/src/services/uploadedPdfSource.test.ts frontend/src/hooks/useSongViewer.ts frontend/src/hooks/useSongViewer.uploaded.test.ts frontend/src/hooks/useSongViewer.integration.test.tsx
git -C <worktree> commit -m "Web: a kept PDF whose Drive file changed opens as last saved, and a PDF that cannot be read says so."
```

### Task 7: "Not saved on this device" in Home, search and the versions chooser

**Files:**
- Modify: `frontend/src/components/SongListItem.tsx`, `frontend/src/components/SearchOverlay.tsx`, `frontend/src/components/SongVersionsDialog.tsx`
- Test: `frontend/src/components/SongList.notSaved.test.tsx` (new), `frontend/src/components/SearchOverlay.notSaved.test.tsx` (new), `frontend/src/components/SongVersionsDialog.notSaved.test.tsx` (new)

**Interfaces:**
- Consumes: `useKeptPdfs()` (Task 5), `pdfRowOfflineState` (Task 4), `offlinePdfs.json` `row.notSaved`. No component gains a prop.

**Mount sites and what each parent does:**
- `SongListItem` is mounted only by `SongList` (`SongList.tsx:90`), which is mounted only by `CatalogSection` (`CatalogSection.tsx:167`). Neither passes anything new. `SongList`'s Enter key clicks the card's root element, so blocking the card's `onClick` blocks Enter too. The versions button on the card stays live.
- `SearchOverlay` is mounted only by `App.tsx` (1842). No new prop.
- `SongVersionsDialog` is mounted by `SongList` (103, from Home) and by `App.tsx` (1981, from the viewer). No new prop; both parents keep calling `onOpen` only for a version the dialog lets through.

**Behaviour:**
- `SongListItem`: when the row is `notSaved`, the words replace `pdfKeyLabel` in the same `<span className="shrink-0 text-sm text-ink-muted">`; the card root gets `aria-disabled="true"` and `cursor-default` in place of `cursor-pointer`; `handleCardClick` returns without calling `onOpenSong`.
- `SearchOverlay`: for a `notSaved` result the words replace `keyText`; the row `div` gets `aria-disabled="true"`; `handlePrimaryClick` and the secondary action buttons do nothing for it (in a setlist context too: a PDF that cannot open is not added).
- `SongVersionsDialog`: a `notSaved` version's button gets `aria-disabled="true"`, its text is the version line followed by the words in a `text-sm text-ink-muted` span, and its click does not call `onOpen`. "Make default" stays.

- [ ] **Step 1: Write the failing tests**, each wrapping in `MirrorProvider` (an `InMemoryScoreMirror`) and `KeptPdfsProvider`:
  - `SongList.notSaved.test.tsx`, rendering `<SongList>` (the parent) with two `pdf-upload` songs, `f1` kept and `f2` not: under `source="kept"` the `f2` card contains "Not saved on this device", has `aria-disabled="true"`, a click calls `onOpenSong` zero times, and Enter with that card highlighted calls it zero times; the `f1` card has no such text and a click calls `onOpenSong` with it. Under `source="drive"` neither card has the text and both open. A BarStock row under `source="kept"` opens.
  - `SearchOverlay.notSaved.test.tsx`: the same two songs, query matching both; the `f2` row shows the words, a click calls `onAction` zero times; the `f1` row calls it once.
  - `SongVersionsDialog.notSaved.test.tsx`: a group of a hosted score and PDF `f2`; under `source="kept"` the PDF's button is `aria-disabled`, shows the words, and a click does not call `onOpen`; the score's button calls it.
  Copy the provider mocks each sibling test file already uses (`SongList.versions.test.tsx`, `SongVersionsDialog`'s own tests, the existing `SearchOverlay` tests).
- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/components/SongList.notSaved.test.tsx src/components/SearchOverlay.notSaved.test.tsx src/components/SongVersionsDialog.notSaved.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command plus `src/components/SongList.test.tsx src/components/SongList.versions.test.tsx`. Expected: PASS.
- [ ] **Step 5: Commit.**

```bash
git -C <worktree> add frontend/src/components/SongListItem.tsx frontend/src/components/SearchOverlay.tsx frontend/src/components/SongVersionsDialog.tsx frontend/src/components/SongList.notSaved.test.tsx frontend/src/components/SearchOverlay.notSaved.test.tsx frontend/src/components/SongVersionsDialog.notSaved.test.tsx
git -C <worktree> commit -m "Web: a PDF with no copy on this device says so in Home, search and the versions chooser."
```

### Task 8: A setlist's lines on the kept listing

**Files:**
- Modify: `frontend/src/components/SetlistViewer.tsx`
- Test: `frontend/src/components/SetlistViewer.notSaved.test.tsx` (new; copy the mocks of `SetlistViewer.uploadedPdfGuard.test.tsx`)

**Interfaces:**
- Consumes: `useKeptPdfs()`, `pdfRowOfflineState`, `row.notSaved`. `SetlistViewer` gains no prop.

**Mount site:** `SetlistViewer` is mounted by `SetlistDetail` in `App.tsx` (255), which already passes `driveListed` from `useCatalog`; on the kept listing that is now true (Task 3), so a `drv:` line routes to `pdf` or `not-held` as online with no change here. `SetlistDetail` passes nothing new.

**Behaviour**, for a line whose `routeRow(...)` is `{ route: 'pdf' }` (own PDF or stand-in) and whose `route.entry` is `notSaved`:
- the row shows the words in a `<span className="shrink-0 whitespace-nowrap text-ink-muted text-sm">`, placed where "Not in your library" is drawn (2147), and the stand-in line is not drawn beside it;
- the row's click does nothing and the row is `cursor-default` with `aria-disabled="true"` (extend the `rowNotHere` condition at 2104);
- `loadSong` returns before `setLoading` for it, so next/prev and the keyboard stop there as they do for `not-held` (1123);
- Spin inside the setlist leaves it out (the pool built around 1425).
A `not-held` line keeps "Not in your library". A kept PDF line opens through `onOpenUploadedPdf` as today.

- [ ] **Step 1: Write the failing tests**, rendering `<SetlistViewer>` inside `KeptPdfsProvider source="kept"` and a `MirrorProvider` holding `f1`, with `driveListed` true and a catalog of PDFs `f1`, `f2`:
  - a line on `drv:f2` shows "Not saved on this device", a click calls `onOpenUploadedPdf` zero times;
  - a line on `drv:f1` has no such text and a click calls `onOpenUploadedPdf` once;
  - a line on `drv:gone` (not on the shelf) shows "Not in your library";
  - a stand-in line (the row's chart not held, the reader's own PDF `f2` of that title) shows "Not saved on this device" and does not open;
  - under `source="drive"` the `drv:f2` line opens.
- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/components/SetlistViewer.notSaved.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command plus `src/components/SetlistViewer.uploadedPdfGuard.test.tsx src/components/SetlistViewer.missingChart.test.tsx src/components/SetlistViewer.titleActions.test.tsx`. Expected: PASS.
- [ ] **Step 5: Commit.**

```bash
git -C <worktree> add frontend/src/components/SetlistViewer.tsx frontend/src/components/SetlistViewer.notSaved.test.tsx
git -C <worktree> commit -m "Web: a setlist line whose PDF is not on this device says so and does not open."
```

### Task 9: The e2e spec

**Files:**
- Create: `frontend/e2e/uploaded-pdfs-offline.spec.ts`

**Setup the spec uses** (all verified in the code): `localStorage['e2e-drive-seed'] = { charts: [], drafts: [], reconnectNeeded: true }` boots the storage status at `'error'` with no store (`StorageContext.tsx:67`); `localStorage['e2e-force-render-switch'] = 'on'` gives a mirror; `localStorage['e2e-force-device-library'] = 'off'` stops the release fill; the e2e uid is `e2e-test-user` (`src/e2e/seam.ts`), so the databases are `musicforge-mirror-e2e-test-user` and `musicforge-mirror-e2e-test-user-listing`. The catalog routes are mocked as `e2e/drive-reconnect.spec.ts` mocks them. The dev server has no service worker, so "offline" is the seeded `'error'` status, not `context.setOffline`.

- [ ] **Step 1: Write the spec.** `test.beforeEach`: `page.addInitScript` sets the three keys; mock `**/api/v2/catalog**` and `**/api/v2/songs?**`. Then, in the test:
  1. `page.goto('/')` once so the app creates the mirror database at version 1 with its own stores.
  2. `page.evaluate` (given the bytes of `e2e/fixtures/mock.pdf` as a number array): open `musicforge-mirror-e2e-test-user-listing` at version 1, creating store `listing` with key path `key` in `onupgradeneeded` if the app has not; put `{ key: 'charts', uid: 'e2e-test-user', listedAt: 1, charts: [<pdf-upload "Kept Tune", id "kept1">, <pdf-upload "Other Tune", id "other1">] }`; open `musicforge-mirror-e2e-test-user` with no version argument and put `{ fileId: 'kept1', blob: new Blob([bytes], { type: 'application/pdf' }), lastUsedAt: 1 }` into `pdfs`. Close both.
  3. `page.reload()`.
  4. Expect a card "Kept Tune" and a card "Other Tune" on Home.
  5. The "Other Tune" card contains "Not saved on this device"; click it; expect the address unchanged and no PDF viewer.
  6. Click "Kept Tune"; expect the PDF viewer to show (assert it the way `e2e/drive-upload.spec.ts` asserts an opened uploaded PDF) and no "Shown as last saved" line.
- [ ] **Step 2: Install and run.** `npm --prefix <worktree>/frontend ci`, then `npm --prefix <worktree>/frontend run test:e2e -- e2e/uploaded-pdfs-offline.spec.ts --project=chromium`. Expected: PASS, headless.
- [ ] **Step 3: Run the neighbours** that share the seed and the switch: `npm --prefix <worktree>/frontend run test:e2e -- e2e/drive-reconnect.spec.ts e2e/render-switch-on.spec.ts --project=chromium`. Expected: PASS.
- [ ] **Step 4: Commit.**

```bash
git -C <worktree> add frontend/e2e/uploaded-pdfs-offline.spec.ts
git -C <worktree> commit -m "Web: an e2e check that a kept PDF opens and another says it is not saved, with Drive unreachable."
```

### Task 10: The data model doc, the phase gates and PR 1

**Files:**
- Modify: `docs/data-model.md`

- [ ] **Step 1: Write a new section**, "On the device", after "Device rendering": the mirror database `musicforge-mirror-<uid>` and its `pdfs` store (`fileId`, `version`, `blob`, `lastUsedAt`; at most 40, oldest first); the listing database `musicforge-mirror-<uid>-listing` (store `listing`, the two records and their fields); when each is written, used and cleared, including the clear rule of Task 1; that nothing here leaves the device or reaches our server. Point at the spec and this plan.
- [ ] **Step 2: Run the phase gates**, every command of "Gates per phase" in Global Constraints, in order. Expected: all pass except the known local failure `src/hooks/useIncludeStamp.import.test.tsx`.
- [ ] **Step 3: Commit.**

```bash
git -C <worktree> add docs/data-model.md
git -C <worktree> commit -m "Docs: what the device keeps of a person's Drive listing and PDFs."
```

- [ ] **Step 4: Push and open PR 1. Do not merge.** Title: "Web: your own charts are listed offline, and a PDF not on this device says so." The body, written to a file and passed with `--body-file`, holds: the change in two sentences; "Web only; no Backend change; the BarStock viewer's and the PDF viewer's code are unchanged"; the list "Where the spec and the code differ" items 1, 2, 3, 6, 7, 8 and 11; the "Open for Nico" items of this plan; any call made while building; the by-eye steps below, copied whole.

**By-eye steps for PR 1** (on prod after the deploy; the gmail rig account, which has render-on-device on and Drive connected; it needs at least one uploaded PDF opened in the last session, one uploaded PDF never opened on this device, and one BarStock chart of its own in Drive):

1. Open https://www.musicforge.org signed in on the gmail account with the network on, and open one uploaded PDF from Home, then close it. Turn the network off (Wi-Fi off, or Airplane Mode) and reload https://www.musicforge.org. Pass: Home lists your own charts beside the catalog's. Fail: only the catalog's charts are listed.
2. Still offline on https://www.musicforge.org, find an uploaded PDF you did not open on this device. Pass: its row reads "Not saved on this device" and a tap does nothing. Fail: the row opens a blank viewer, shows an error, or is missing.
3. Still offline on https://www.musicforge.org, tap the PDF you opened in step 1. Pass: it opens and shows its pages. Fail: nothing happens, or an error.
4. Still offline on https://www.musicforge.org, open one of your Drive BarStock charts from Home. Pass: it opens in the BarStock viewer with its chords. Fail: the row is missing or does not open.
5. Turn the network on and reload https://www.musicforge.org. Pass: no row reads "Not saved on this device", and the PDF from step 2 opens. Fail: the words stay, or it does not open.
6. Sign in on https://www.musicforge.org as `smoke-ipad@musicforge.org` (render-on-device off), turn the network off and reload. Pass: the app looks as it did before this change (the catalog's charts only, no "Not saved on this device" anywhere). Fail: the words appear, or the page does not load.

---

## Phase 2: Save offline keeps PDFs (PR 2)

Branch `web/offline-pdfs-save-offline` from `origin/main` after PR 1 is merged, in a worktree. If PR 1 is not merged yet, stop and say so; do not stack the branch.

### Task 11: The saved mark in the mirror

**Files:**
- Modify: `frontend/src/storage/scoreMirrorLogic.ts`, `frontend/src/storage/scoreMirror.ts`
- Test: `frontend/src/storage/scoreMirrorLogic.test.ts`, `frontend/src/storage/scoreMirror.test.ts`

**Interfaces:**
- Produces: `MirroredPdf` gains `pinnedAt?: number`, `title?: string`, `bytes?: number`. `PdfHead` gains `pinnedAt?: number`, `title?: string`; `pdfHeadOf` copies them and uses `pdf.bytes ?? pdf.blob.size`.
- `pdfsToEvict(pdfs: readonly Pick<MirroredPdf, 'fileId' | 'lastUsedAt' | 'pinnedAt'>[], max: number): string[]`: only records with no `pinnedAt` are counted and returned.
- On `ScoreMirror` (both mirrors):
  - `savePdf(pdf: MirroredPdf): Promise<'saved' | 'quota' | 'failed'>` (writes the record as given; the caller sets `pinnedAt`; runs the same eviction as `putPdf`; `'failed'` with no IndexedDB)
  - `pinPdf(fileId: string, title: string, now?: number): Promise<boolean>` (false when no copy is held; never rewrites the blob's bytes; an already saved copy keeps its `pinnedAt`)
  - `deletePdfs(fileIds: readonly string[]): Promise<void>`

- [ ] **Step 1: Write the failing tests.**
  - `pdfsToEvict`: 45 unsaved and 10 saved with `max` 40 returns the 5 oldest unsaved and no saved id; 40 unsaved and 200 saved returns `[]`; a saved record older than every unsaved one is never returned.
  - Both mirrors: `savePdf` of a pinned record answers `'saved'` and `getPdf` returns it with `pinnedAt`; 41 further `putPdf` calls leave it in place and leave 40 unsaved; `pinPdf('f1', 'Wave')` on a held unsaved copy returns true, sets `pinnedAt` and `title`, and the stored `blob` is the same object (in memory) or has the same size (IndexedDB); `pinPdf` on an absent id returns false; `listPdfHeads` carries `pinnedAt`, `title` and `bytes`, and for a record written with no `bytes` field falls back to the blob's size; `deletePdfs(['a', 'b'])` removes both and nothing else.
  - fake-indexeddb only: `savePdf` answers `'quota'` when the transaction aborts with a `DOMException` named `QuotaExceededError`, and `'failed'` for any other error. Stub `IDBObjectStore.prototype.put` with `vi.spyOn` to throw each, and restore it after.
- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/storage/scoreMirrorLogic.test.ts src/storage/scoreMirror.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `savePdf` does not go through `withDb` (which swallows the error); it catches and classifies itself. Quota can surface as the thrown error, the request's error or the transaction's `error` on abort: check the `name` of whichever arrives.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit.**

```bash
git -C <worktree> add frontend/src/storage/scoreMirrorLogic.ts frontend/src/storage/scoreMirrorLogic.test.ts frontend/src/storage/scoreMirror.ts frontend/src/storage/scoreMirror.test.ts
git -C <worktree> commit -m "Web: a PDF saved offline is marked in the device store and never evicted."
```

### Task 12: Saving one PDF, and a read that keeps the mark

**Files:**
- Modify: `frontend/src/services/uploadedPdfSource.ts`
- Test: `frontend/src/services/uploadedPdfSource.test.ts`

**Interfaces:**
- Produces: `export async function saveUploadedPdf(ref: { fileId: string; version?: string }, title: string, deps: { store: Pick<ChartStore, 'getPdfBlob'> | null; mirror: Pick<ScoreMirror, 'getPdf' | 'savePdf' | 'pinPdf'> | null; hash?: (blob: Blob) => Promise<string>; now?: () => number }): Promise<'saved' | 'quota' | 'failed'>`
- `UploadedPdfReadDeps.mirror` stays `Pick<ScoreMirror, 'getPdf' | 'putPdf' | 'deletePdf'>`.

**Rules:**
- `saveUploadedPdf`: no mirror answers `'failed'`. A held copy that serves the row needs no download: `ref.version` given and equal to the copy's, or `ref.version` absent and the copy already saved; then `pinPdf` and `'saved'`. Otherwise read Drive (no store, or a rejected read, answers `'failed'`), and `savePdf({ fileId, version: ref.version ?? hash(blob), blob, lastUsedAt: now, pinnedAt: now, title, bytes: blob.size })`, returning its answer. It never rejects.
- `keep()`: when it replaces a held record with new bytes, the new record carries the old one's `pinnedAt` and `title`, and sets `bytes`. When the held version equals the new one it still writes nothing.

- [ ] **Step 1: Write the failing tests:** `a held copy of the row's version is pinned with no Drive read` (`getPdfBlob` not called); `no copy: one Drive read and a saved record with title, bytes and pinnedAt`; `a held copy of an older version is replaced by Drive's bytes`; `a row with no version and a saved copy: no Drive read`; `a row with no version and an unsaved copy: Drive is read and the version is the blob's hash`; `Drive fails: 'failed', nothing written`; `the mirror answers 'quota': 'quota'`; `no mirror: 'failed'`; and for `keep()`: `a good read of new bytes over a saved copy keeps pinnedAt and title`, `over an unsaved copy leaves it unsaved`.
- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/services/uploadedPdfSource.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit.**

```bash
git -C <worktree> add frontend/src/services/uploadedPdfSource.ts frontend/src/services/uploadedPdfSource.test.ts
git -C <worktree> commit -m "Web: one PDF saved to the device, and a later read that keeps it saved."
```

### Task 13: Counting PDF rows in Save offline (pure)

**Files:**
- Modify: `frontend/src/utils/offlinePdfLogic.ts`, `frontend/src/components/setlistPrefetch.ts`
- Test: `frontend/src/utils/offlinePdfLogic.test.ts`, `frontend/src/components/setlistPrefetch.test.ts`, `frontend/src/components/setlistTitleActionsLogic.test.ts`

**Interfaces:**
- Produces, in `offlinePdfLogic.ts`:
  - `export interface PdfRowRef { fileId: string; version?: string }`
  - `export function pdfRowRef(entry: Pick<SongSummary, 'pdf_file_id' | 'chart_sha256'>): PdfRowRef | null`
  - `export function pdfRowSaved(row: PdfRowRef, heads: readonly PdfHead[]): boolean` (a head of that file with `pinnedAt`, and the row's version when it names one)
  - `export function pdfSaveTargets<T extends PdfRowRef>(rows: readonly T[]): { fileId: string; rows: T[] }[]` (first-seen order)
  - `export function keptSizeBytes(rows: readonly PdfRowRef[], heads: readonly PdfHead[]): number` (saved heads of the rows' files, each file once)
- In `setlistPrefetch.ts`:
  - `selectCacheableSongIndices`'s `ctx` gains `keepsPdfs?: boolean`; a `pdf` route is counted when it is true.
  - `ExpectedCacheEntry` gains `pdf?: PdfRowRef`; for such an entry `key` is `''`.
  - `summarizeOfflineCache(expected, presentKeys, heads: readonly PdfHead[] = [])`: an entry with `pdf` is present when `pdfRowSaved(entry.pdf, heads)`.

- [ ] **Step 1: Write the failing tests:**
  - `selectCacheableSongIndices`: a setlist of three PDF lines, two of them songs of one collection, gives three indices with `keepsPdfs: true` and none without; a mixed setlist gives the union; a `not-held` PDF line is never counted; a stand-in PDF line is counted with `keepsPdfs` and a `standIn` context.
  - `pdfSaveTargets`: those two collection songs group into one target with two rows.
  - `summarizeOfflineCache`: two scores present in the cache and two songs of one saved collection give `{ status: 'saved', done: 4, total: 4 }` and `offlineCacheLabel` reads "Saved offline (4)"; a saved copy of an older version than the row's is a miss named by its title; an unsaved (kept on open) copy is a miss; a row with no version and any saved copy is present; existing callers passing two arguments behave as before.
  - `keptSizeBytes`: two songs of one 10 MB collection and one 2 MB PDF give 12 MB; an unsaved head counts nothing.
  - `setlistTitleActions`: with `cacheableCount: 3` on an all-PDF setlist the `offline` action is enabled; with `cacheableCount: 0` it is disabled (the logic file is unchanged; this pins the behaviour).
- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/utils/offlinePdfLogic.test.ts src/components/setlistPrefetch.test.ts src/components/setlistTitleActionsLogic.test.ts`. Expected: FAIL (the `setlistTitleActions` case passes already; that is fine).
- [ ] **Step 3: Implement.** Update the long comment above `selectCacheableSongIndices`: an uploaded PDF is counted when the account keeps PDFs.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit.**

```bash
git -C <worktree> add frontend/src/utils/offlinePdfLogic.ts frontend/src/utils/offlinePdfLogic.test.ts frontend/src/components/setlistPrefetch.ts frontend/src/components/setlistPrefetch.test.ts frontend/src/components/setlistTitleActionsLogic.test.ts
git -C <worktree> commit -m "Web: Save offline's count and status take in a setlist's PDFs."
```

### Task 14: Save offline keeps a setlist's PDFs

**Files:**
- Modify: `frontend/src/hooks/useSongViewer.ts`, `frontend/src/App.tsx`, `frontend/src/components/SetlistViewer.tsx`
- Test: `frontend/src/components/SetlistViewer.saveOfflinePdfs.test.tsx` (new), `frontend/src/hooks/useSongViewer.uploaded.test.ts`

**Interfaces:**
- Consumes: `saveUploadedPdf` (Task 12), Task 13's functions, `useKeptPdfs()` (`heads`, `refresh`), `approxSizeLabel` (`settings/offlineChartsLogic.ts`), strings `setlist.keptSize`, `setlist.outOfSpace`.
- Produces, on `useSongViewer`'s return: `saveUploadedPdfOffline: (song: SongSummary) => Promise<'saved' | 'quota' | 'failed'>`. It calls `saveUploadedPdf({ fileId: song.pdf_file_id, version: song.chart_sha256 ?? undefined }, song.collection_title ?? song.title, { store, mirror })` and shares one in-flight promise per file id, so two songs of one PDF in the same batch make one download.
- `SetlistViewerProps` gains `onSaveUploadedPdf?: (song: SongSummary) => Promise<'saved' | 'quota' | 'failed'>`.

**Mount sites:** `App.tsx` passes `onSaveUploadedPdf={songViewer.saveUploadedPdfOffline}` to `SetlistDetail` beside `onOpenUploadedPdf`; `SetlistDetail` (`App.tsx` 186) adds it to its props and hands it straight to `SetlistViewer` (255). `frontend/src/e2e/SetlistRowLayoutHarness.tsx` mounts `SetlistViewer` without it and needs no change (absent means PDFs are not kept).

**In `SetlistViewer.tsx`:**
- `keepsPdfs = useScoreMirror() !== null && !!onSaveUploadedPdf`. Pass `keepsPdfs` in the `ctx` of `selectCacheableSongIndices` (1528). With render-on-device off the mirror is null, so an all-PDF setlist keeps `cacheableCount === 0` and the disabled button (ruling 8).
- `expectedCacheEntries` (1536): a line that routes to `pdf` gives `{ index, title, key: '', pdf: pdfRowRef(route.entry) }`.
- The two places that call `summarizeOfflineCache` (`verifyOfflineCache` 1565 and the on-open effect 1587) pass fresh heads: `await refresh()` beside `listCachedPdfKeys()`.
- `runPrefetch` (812): before the `route.route !== 'generate'` refusal, a `pdf` route with `opts.pin` and `keepsPdfs` calls `onSaveUploadedPdf(route.entry)`; `'saved'` sets the row's prefetch status `'done'` and returns true; `'quota'` sets a ref the run reads and returns false; `'failed'` returns false. Without `pin` (the window prefetch) a `pdf` route behaves as today.
- `cacheAllForOffline` (1598): clear the out-of-space state at the start; after each batch, if the quota ref is set, start no further batch; the run still ends with `sweepPdfCache()` and `verifyOfflineCache()`. The counter "Caching {done}/{total}…" counts songs of both kinds because `cacheableCount` does.
- Under the title row, beside `offlineCacheDetail` (1979): the line `setlist.keptSize` with `approxSizeLabel(keptSizeBytes(pdfRows, heads))`, shown when the status is `saved` or `partial` and the setlist has at least one `pdf` route; and the line `setlist.outOfSpace` (`role="status"`) from a quota stop until the next run starts.

- [ ] **Step 1: Write the failing tests** in `SetlistViewer.saveOfflinePdfs.test.tsx` (mocks from `SetlistViewer.titleActions.test.tsx`; a real `InMemoryScoreMirror` in `MirrorProvider` and `KeptPdfsProvider`; `onSaveUploadedPdf` a spy that writes a pinned record into that mirror and resolves `'saved'`):
  - `an all-PDF setlist enables Save offline with a mirror` and `keeps it disabled with MirrorProvider mirror={null}`;
  - `two scores and two songs of one collection end at "Saved offline (4)"`, and `onSaveUploadedPdf` was called for both songs;
  - `the size line reads "PDFs kept for this setlist: about …" once, counting the collection once`;
  - `a saved copy of an older version shows "Save 1 missing"`;
  - `'quota' on the first batch: no later batch starts, the out-of-space line shows, the status is partial and names the missing songs` (nine PDF lines so there are three batches; the spy answers `'quota'` for the first call);
  - `a second tap clears the out-of-space line and tries only the missing ones`;
  - `the window prefetch never calls onSaveUploadedPdf` (render, wait, no tap).
  In `useSongViewer.uploaded.test.ts`: `saveUploadedPdfOffline for two songs of one PDF at once reads Drive once`; `a collection song is saved under the PDF's title`.
- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/components/SetlistViewer.saveOfflinePdfs.test.tsx src/hooks/useSongViewer.uploaded.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command plus `src/components/SetlistViewer.titleActions.test.tsx src/components/SetlistViewer.offlineLayoutFallback.test.tsx src/components/SetlistViewer.notSaved.test.tsx src/components/setlistPrefetch.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.**

```bash
git -C <worktree> add frontend/src/hooks/useSongViewer.ts frontend/src/hooks/useSongViewer.uploaded.test.ts frontend/src/App.tsx frontend/src/components/SetlistViewer.tsx frontend/src/components/SetlistViewer.saveOfflinePdfs.test.tsx
git -C <worktree> commit -m "Web: Save offline on a setlist keeps its uploaded PDFs on the device."
```

### Task 15: Settings' logic for kept PDFs

**Files:**
- Modify: `frontend/src/components/settings/offlineChartsLogic.ts`
- Test: `frontend/src/components/settings/offlineChartsLogic.test.ts`

**Interfaces:**
- Produces:
  - `export interface KeptPdfsSummary { total: number; pinned: number; unpinned: number; bytes: number }`
  - `export function summarizeKeptPdfs(heads: readonly PdfHead[]): KeptPdfsSummary`
  - `export function keptPdfsSummaryText(s: KeptPdfsSummary): string` ("3 PDFs kept · 2 saved offline · about 61 MB", "1 PDF kept · …", or `settings.empty`)
  - `export interface KeptPdfLine { fileId: string; title: string; size: string; saved: boolean }`
  - `export function keptPdfLines(heads: readonly PdfHead[]): KeptPdfLine[]` (newest first by `pinnedAt ?? lastUsedAt`; `title` falls back to `settings.untitled`)
  - `export function pdfClearPlan(heads: readonly PdfHead[], includePinned: boolean): string[]`
  - `clearConfirmText(s: OfflineChartsSummary, includePinned: boolean, pdfs?: KeptPdfsSummary): string`
- `OFFLINE_CHARTS_COPY.covers` becomes the spec's new sentence.

**The confirm's text**, with `c` the charts that go, `p` the PDFs that go (`pdfClearPlan`'s count), and the existing "stay" sentence unchanged and about charts only:
- `p === 0` or `pdfs` absent: exactly today's text.
- plain Clear, `c > 0`, `p > 0`: "Remove 5 cached charts and 2 kept PDFs from this device? {stay}" (`settings.confirmPdfs` / `confirmPdfOne` joined before " from this device").
- plain Clear, `c === 0`, `p > 0`: "Remove 2 kept PDFs from this device? {stay}" (`settings.confirmOnlyPdfs` / `confirmOnlyPdfOne`).
- with the tick and anything saved among charts or PDFs: "Remove all 5 cached charts and 2 kept PDFs from this device, including 3 saved offline? A saved-offline setlist will need Save offline again before it opens without a network." where 3 is saved charts plus saved PDFs; with `c === 0`, "Remove all 2 kept PDFs from this device, including …".

- [ ] **Step 1: Write the failing tests**: one per text shape above with the exact sentence; `keptPdfsSummaryText` for 0, 1 and 3 PDFs; `keptPdfLines` order, the untitled fallback and `saved`; `pdfClearPlan` without the tick leaves saved PDFs and with it takes all; every existing `clearConfirmText` test still passes with two arguments; `OFFLINE_CHARTS_COPY.covers` equals the spec's sentence.
- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/components/settings/offlineChartsLogic.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Strings from `offlinePdfs.json`; `{count}`, `{saved}`, `{size}`, `{n}` filled with `.replace`, as `songVersions.json`'s users do.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit.**

```bash
git -C <worktree> add frontend/src/components/settings/offlineChartsLogic.ts frontend/src/components/settings/offlineChartsLogic.test.ts
git -C <worktree> commit -m "Web: the Offline charts panel's words and Clear plan cover kept PDFs."
```

### Task 16: Settings shows and clears kept PDFs

**Files:**
- Modify: `frontend/src/components/settings/OfflineChartsSection.tsx`
- Test: `frontend/src/components/settings/OfflineChartsSection.test.tsx`, `frontend/src/components/settings/LibraryStorageSheet.test.tsx`

**Interfaces:**
- Consumes: Task 15's functions, `useScoreMirror()` (`listPdfHeads`, `deletePdfs`), `useKeptPdfs().refresh`, `settings.heading`, `settings.savedMark`.

**Mount site:** `OfflineChartsSection` is mounted only by `LibraryStorageSheet` (`LibraryStorageSheet.tsx:34`) with no props, and stays so: it reads the mirror and the kept-PDFs context itself. `LibraryStorageSheet` is mounted by `SettingsPage` under `App`, inside `KeptPdfsProvider`.

**Behaviour:**
- With a mirror: under the charts' summary line, a sub-heading `settings.heading` ("Kept PDFs"), the line `keptPdfsSummaryText`, and a list of `keptPdfLines`: title, size, and `settings.savedMark` when saved. With no mirror: none of it, and the panel is exactly today's.
- The panel reads the heads itself at mount and again when Clear is opened (as it re-reads the cache entries), so the confirm's counts are current.
- Clear is enabled when either part has something. The confirm shows the tick when either part has something saved, passes the PDF summary to `clearConfirmText`, and its Clear is disabled only when nothing of either part would go. Confirming runs `deletePdfCacheEntries(...)` as today and `mirror.deletePdfs(pdfClearPlan(heads, includePinned))`, then re-reads both and calls the context's `refresh()` so rows elsewhere follow.
- When the Cache API is unavailable (`listing.status === 'unavailable'`) the PDF part still shows; there is no Clear in that state, as today.

- [ ] **Step 1: Write the failing tests** (an `InMemoryScoreMirror` with one saved 2 MB PDF "Fake Book" and one unsaved PDF with no title, in `MirrorProvider`):
  - the region "Offline charts" shows "Kept PDFs", "2 PDFs kept · 1 saved offline · about …", a line "Fake Book" with "Saved offline", and a line "A PDF no longer in your library";
  - with `MirrorProvider mirror={null}` there is no "Kept PDFs" text and the existing tests' output is unchanged;
  - Clear with no charts cached is enabled, the confirm reads "Remove 1 kept PDF from this device? …", and confirming leaves "Fake Book" listed and removes the other;
  - ticking "Also remove saved-offline charts" and confirming ends at "No PDFs are kept on this device.";
  - `deletePdfCacheEntries` is still called with the charts' plan.
  In `LibraryStorageSheet.test.tsx` (the parent): rendered inside the same providers, the sheet shows the "Kept PDFs" part.
- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/components/settings/OfflineChartsSection.test.tsx src/components/settings/LibraryStorageSheet.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command plus `src/components/settings/SettingsPage.test.tsx`. Expected: PASS.
- [ ] **Step 5: Commit.**

```bash
git -C <worktree> add frontend/src/components/settings/OfflineChartsSection.tsx frontend/src/components/settings/OfflineChartsSection.test.tsx frontend/src/components/settings/LibraryStorageSheet.test.tsx
git -C <worktree> commit -m "Web: Settings lists the PDFs kept on this device and clears them with the charts."
```

### Task 17: The data model doc, the phase gates and PR 2

**Files:**
- Modify: `docs/data-model.md`

- [ ] **Step 1: Extend "On the device"**: the three new `pdfs` fields; that a saved record is outside the 40 and is never evicted; the three things that remove a saved PDF (Settings' Clear with the tick, a delete in the app through `useViewerDelete.ts`, Drive's "not found" on a read) and that nothing else does.
- [ ] **Step 2: Run the phase gates**, every command of "Gates per phase", in order, then the e2e spec of Task 9 again: `npm --prefix <worktree>/frontend run test:e2e -- e2e/uploaded-pdfs-offline.spec.ts --project=chromium` (after `npm --prefix <worktree>/frontend ci` in this worktree). Expected: all pass except the known local failure.
- [ ] **Step 3: Commit.**

```bash
git -C <worktree> add docs/data-model.md
git -C <worktree> commit -m "Docs: a PDF saved offline in the data model."
```

- [ ] **Step 4: Push and open PR 2. Do not merge.** Title: "Web: Save offline keeps a setlist's uploaded PDFs." The body (`--body-file`) holds: the change in two sentences; "Web only; no Backend change; the BarStock viewer's and the PDF viewer's code are unchanged"; differences 4, 5 and 9; the calls made writing this plan that touch Phase 2; any call made while building; the by-eye steps below, copied whole.

**By-eye steps for PR 2** (on prod after the deploy; the gmail rig account, render-on-device on, Drive connected, holding a setlist with two catalog charts, one single uploaded PDF and two songs of one PDF with many songs, plus one more uploaded PDF that is not on the setlist):

1. Open https://www.musicforge.org signed in on the gmail account, open the setlist, tap Save offline. Pass: the button ends at "Saved offline (5)" and a line reads "PDFs kept for this setlist: about …". Fail: a count other than 5, or no size line.
2. Still online, open https://www.musicforge.org/settings, open Library and storage, and find Offline charts. Pass: a "Kept PDFs" part lists the single PDF and the PDF with many songs once, each marked "Saved offline". Fail: either missing, or the PDF with many songs listed twice.
3. Turn the network off (Wi-Fi off, or Airplane Mode), reload https://www.musicforge.org, open the setlist from Setlists and tap each of the five songs in turn. Pass: every one opens; the two songs of the PDF with many songs show their own pages. Fail: any line that does nothing, reads "Not saved on this device", or shows an error.
4. Still offline on https://www.musicforge.org, find on Home the uploaded PDF that is not on the setlist. Pass: it reads "Not saved on this device" (unless you opened it in the last session) and a tap does nothing. Fail: it opens a blank viewer or shows an error.
5. Turn the network on, open https://www.musicforge.org/settings, open Library and storage, tap Clear in Offline charts, tick "Also remove saved-offline charts", confirm. Pass: the Kept PDFs part reads "No PDFs are kept on this device." Fail: any PDF still listed.
6. Back on the setlist at https://www.musicforge.org with the network on. Pass: the button reads "Save 5 missing" or "Save offline", not "Saved offline (5)". Fail: it still reads "Saved offline (5)".
7. Sign in on https://www.musicforge.org as `smoke-ipad@musicforge.org` (render-on-device off) and open a setlist that holds only uploaded PDFs. Pass: Save offline is greyed out, and Settings' Offline charts shows no Kept PDFs part. Fail: the button can be tapped, or the part shows.

---

## Open for Nico

Each has a recommendation; none blocks Phase 1's build except where it says so.

1. **Call 13: ruled 2026-12-08, amended.** The new text is used only when Drive cannot be reached; a reader who is online with no store keeps "Connect your storage to open this chart." Task 4 builds that rule. Left open by the amendment: the row label. A reader who is online but needs a reconnect is still on the kept listing, so a PDF with no copy reads "Not saved on this device" and does not open, while the stripe on Home offers Connect. Recommendation: keep; the label is true of the device, and the stripe names the fix.
2. **The reconnect stripe's second sentence** ("Your Drive charts and drafts are hidden until then.") is untrue on the kept listing, and it shows on Home on every offline reload for an account that has connected Drive. Recommendation: reword to "Google Drive needs to be reconnected." plus nothing, in its own small PR after Phase 1; it is `RECONNECT_STRIPE_TEXT` in `frontend/src/storage/driveReconnectLogic.ts` and two e2e specs match on "needs to be reconnected" only.
3. **Failed opens of an uploaded PDF now show a toast from every door** (Task 6), where today most are silent. This follows the spec's intent ("the viewer's error reads…") but is a visible change beyond its letter. Recommendation: keep.

## Calls made writing this plan

Each is a choice the spec left open; Nico can overrule any.

1. **The listing is cleared only on a known disconnect** (`'unconfigured'`, or `'disconnected'` with `remembered === false`), not on the status alone, which every boot passes through.
2. **`'drive'` is sticky for the session.** Once Drive has listed, a later token failure keeps the session's own list (as `useCatalog` does today) and never swaps to the kept record; rows then carry no "Not saved on this device".
3. **A kept listing where one element does not parse is absent whole**, not partly used.
4. **`listPdfHeads` moves to Phase 1**, since the row label needs it.
5. **The heads and the listing source reach rows through a context** (`KeptPdfsContext`), not props through `CatalogSection`, `SongList` and `SetlistDetail`; outside a provider it reads as "nothing kept, source none", so existing tests need no wrapper.
6. **The open-failure text function returns null for Drive errors that are not network failures** (a 403, a 400), so those keep Drive's own message rather than "open it again when you are online". **Offline is `navigator.onLine === false`** at the moment the read fails, passed in by the caller; a network failure on a read with a store counts as "Drive cannot be reached" whatever `navigator.onLine` says.
7. **A row with no recorded hash counts as saved when any saved copy of its file is held**, and Save offline then makes no download for it (the spec says this for the count; the plan applies it to the save too).
8. **Two new strings** for a Clear that removes only PDFs: `settings.confirmOnlyPdfs` "{count} kept PDFs" and `settings.confirmOnlyPdfOne` "1 kept PDF". The "stay" sentence still speaks of charts only.
9. **A not-saved PDF found by search inside a setlist cannot be added** to that setlist while offline: its row is disabled like every other.
10. **Spin inside a setlist skips a not-saved line**; Spin on Home may still pick a not-saved PDF and then closes quietly, as it does today for any PDF it cannot read.
11. **When the Cache API is unavailable the Kept PDFs part shows with no Clear**, as the charts part has none in that state.
12. **A Home card whose preferred version is a not-saved PDF is disabled** even when the song has another version that would open; the versions button on the card still opens the chooser.

## Not verified

- Whether a `QuotaExceededError` from IndexedDB surfaces on the request, the transaction or the `put` call in Safari; Task 11 checks all three, and only a full device proves it.
- Whether `vite build` needs the engine fetched in a fresh worktree; the plan runs CI's `fetch-engine.mjs` first, as CI does.
- That `e2e/drive-upload.spec.ts` holds an assertion for an open uploaded PDF that Task 9 can copy; if not, assert on the viewer's page canvas as `e2e/smoke.spec.ts` does.
- IndexedDB storing a `Blob` under Playwright's Edge profile was not run here; `direct-link-render-offline.spec.ts` relies on the mirror under e2e, but with scores, not blobs.
