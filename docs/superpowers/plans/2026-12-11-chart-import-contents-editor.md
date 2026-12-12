# Chart import Phase 2: the contents editor, Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person marks by hand where each song starts in a PDF that has no bookmarks (at import, or later from the viewer), and each marked song becomes its own chart; the same editor fixes the songs of a PDF already split.

**Architecture:** One full-screen dialog, `ContentsEditorDialog`, draws the PDF's pages as a vertical list of lazily drawn thumbnails over a pure reducer (`contentsEditorLogic.ts`) that turns marked starts into page ranges with the rule bookmarks already follow (`pdfOutlineLogic.ts`). At import its result becomes the row's `collection` draft, saved by Phase 1's path unchanged; from the viewer it is saved by two new `ChartStore` methods, one rewriting a contents file's entries and one turning a single-chart PDF into a PDF with many songs. After a save from the viewer, the owner's own setlist lines whose song moved are rewritten through the setlist write chokepoint (`mutateItems`).

**Tech Stack:** React 19 + TypeScript, Tailwind, Vitest with happy-dom, Playwright on headless Edge, `pdfjs-dist` 5.4.296 through `react-pdf` 10.2.0 (`pdfjs.getDocument`, `page.render`), Google Drive v3 with `drive.file` scope. No new dependency.

**Spec:** `docs/superpowers/specs/2026-11-30-chart-import-design.md`, section "Books" (contents come from the outline, then "a contents editor filled in by hand"; "Editing an entry's details or page range rewrites the contents file") and ruling 9 of 2026-12-05. Read with it: `docs/superpowers/plans/2026-12-05-chart-import-books.md` (Phase 1, built) and the four rulings of 2026-12-11 below.

Platform: **Web** only. No Backend work. The PR title starts "Web:".

Rulings (Nico, 2026-12-11), binding:
1. This plan is the contents editor only.
2. The editor opens from (a) "Mark the songs in this PDF" on a no-outline PDF's row in the import list, before it saves, and (b) "Edit songs in this PDF" in the PDF viewer's ⋯ menu, for a PDF imported as one chart (which is thereby split) and for a song of a PDF with many songs.
3. Editing a song's pages changes its song id. Lines with a chart id still resolve. On save the editor rewrites the owner's own setlist lines to the new id. A line nobody rewrote and with no chart id shows the usual missing-chart stand-in.
4. The editor is a vertical list of page thumbnails, drawn lazily; a tap on a page marks "a song starts here" and opens a title box; a song runs to the page before the next start. It works on a 390 px phone and on a 400-page PDF. No horizontal strip.

## Global Constraints

- Charts never touch our server: the PDF and its contents file live in the person's Drive; thumbnails are drawn on the device from bytes the device already holds (`docs/user-held-data.md`).
- Size stays `PDF_UPLOAD_MAX_BYTES = 20 * 1024 * 1024` (`frontend/src/storage/driveTypes.ts`). No new dependency.
- What the code is today, which the Phase 1 plan no longer says: an entry's song id is `drv:<file id>#p<first>-<last>.<entry id>` since 2026-12-07 (`collectionEntrySongId` in `frontend/src/types/chartRef.ts`); the plain form without `.<entry id>` is still read. The entry id (`e1`, `e2`, …, never reused) is the stable key every old-to-new match in this plan uses. There is no `pdfOutlineProbe.ts`: the probe is `holdsManySongs` in `frontend/src/utils/pdfOutlineLogic.ts`.
- Naming: the product noun is "a PDF with many songs"; code says "collection"; the editor's file and type names say "contents editor". No new identifier, copy string or test name uses "book".
- Pure logic lives in `*Logic.ts` / `*Helpers.ts` with unit tests; components are thin shells. Every reader-facing string is in `frontend/src/content/manySongsPdf.json` (keys in the tasks), never in a component or a logic file's literals.
- The PDF viewer and the BarStock viewer share UX patterns: this plan changes only the PDF viewer. A BarStock chart is text laid out by us and has no pages to mark, so the BarStock viewer gets no row and nothing in it changes; the PR body says so.
- The ⋯ row's mount site is `frontend/src/components/PDFViewer.tsx`'s own inline menu (the block that renders `onEditDetails`, around line 1647). `ViewerToolbar.tsx` and `menuRows` (`frontend/src/utils/viewerToolbarLogic.ts`) are mounted by BarStock only and are not edited here. When the toolbar pill's later PR moves the PDF viewer onto `ViewerToolbar`, it must carry this row with Edit details (a `ViewerMenuRow` `'editSongs'` after `'editDetails'`, and a `tail.editSongs`); the PR body of this plan says so.
- UI tasks name the mount site and test at the parent.
- Shell: no `cd`; absolute paths, `git -C <worktree>`; one plain command per call. Tests: `npm --prefix <worktree>/frontend test -- <files>`. Gates before each commit: the touched tests, `npm --prefix <worktree>/frontend run lint`, `<worktree>/frontend/node_modules/.bin/tsc -b <worktree>/frontend/tsconfig.json` (not `npx tsc`, which prints a banner from another directory). Known unit failure to ignore: `src/hooks/useIncludeStamp.import.test.tsx`.
- e2e: headless Edge (`channel: 'msedge'`), `PLAYWRIGHT_PORT=5183 npm --prefix <worktree>/frontend run test:e2e -- e2e/<spec>`. Never port 5173, never `--headed`, `--debug`, `--ui`.

## Review Focus

1. **A 400-page PDF must not hold 400 canvases.** Only pages near the viewport hold one; a page that scrolls away cancels its draw and frees its canvas. Pinned in Task 4 (400 rows, three draws) and Task 1 (400 marks).
2. **A page that cannot be drawn must still be markable, and a PDF that cannot be opened must not be saved over.** Pinned in Task 4.
3. **A save that half-fails in Drive leaves a whole thing behind.** Splitting a one-chart PDF writes the contents file first and flips the PDF's tag second; a failure at either step leaves the chart as it was. A contents rewrite is one write. The songs saved but a setlist not rewritten is reported and can be retried without writing the contents file again. Pinned in Tasks 2 and 6.
4. **An edit while a setlist with that song is open, or being changed elsewhere, must not erase anything.** The rewrite is a mutation over the items read inside `mutateItems`' transaction, never an array built from the editor's snapshot. Pinned in Task 3. The viewer that opened the editor closes after a save, so no stale page range stays on screen (Task 6).
5. **Two songs that start on one page.** The first is that page alone, the second runs on; two with one title on the same pages are refused; a tap on a marked page opens its title box and never adds a second start by accident; a line written in the plain id form that names two songs on one page is matched by title. Pinned in Tasks 1 and 3.

---

## File map

Created (under `frontend/src/` unless the path starts elsewhere):
- `utils/contentsEditorLogic.ts` (+ test): the editor's reducer, songs from marks, notes, the thumbnail box.
- `utils/contentsLineRewriteLogic.ts` (+ test): which entries moved, which line names which entry, the items mutation.
- `services/pdfPageThumb.ts`: opening the PDF and drawing one page to a canvas (thin; mocked in tests).
- `hooks/useNearViewport.ts`: one `IntersectionObserver` flag per row (thin; mocked in tests).
- `components/ContentsEditorDialog.tsx` (+ test): the editor.
- `services/contentsEditSave.ts` (+ test): the save from the viewer, store then lines.
- `components/EditSongsDialog.tsx` (+ test): the viewer's container around the editor.
- `frontend/e2e/contents-editor.spec.ts`.

Modified: `utils/pdfOutlineLogic.ts`, `components/pdfViewerLogic.ts`, `storage/chartStore.ts`, `storage/driveChartStore.ts`, `storage/driveFileLogic.ts`, `services/setlistFirestoreService.ts`, `utils/importReviewLogic.ts`, `components/ImportPdfsDialog.tsx`, `components/AddChartDialog.tsx`, `components/PDFViewer.tsx`, `App.tsx`, `content/manySongsPdf.json`, `test/importPdfFixtures.ts`, `docs/data-model.md`.

---

### Task 1: From marked starts to songs (pure logic)

**Files:**
- Modify: `frontend/src/utils/pdfOutlineLogic.ts`
- Create: `frontend/src/utils/contentsEditorLogic.ts`
- Test: `frontend/src/utils/pdfOutlineLogic.test.ts`, `frontend/src/utils/contentsEditorLogic.test.ts`

**Interfaces:**
- Consumes: `PageRange` (`types/chartRef.ts`), `sameSongOnPages` (`storage/collectionLogic.ts`).
- Produces, in `pdfOutlineLogic.ts`: `export function rangesFromStarts(starts: readonly number[], numPages: number): PageRange[]` (starts ascending, ties allowed). `entriesFromOutline` is changed to call it; its existing tests stay green and are not edited.
- Produces, in `contentsEditorLogic.ts`:

```ts
export interface EditorSeed { entryId: string; title: string; first: number; last: number } // a song already in the contents file
export interface SongMark { key: string; page: number; title: string; entryId?: string }    // key 'm1', 'm2', … in creation order
export interface ContentsEditorState {
  numPages: number; marks: readonly SongMark[]; seeds: readonly EditorSeed[]; openKey: string | null; nextKey: number;
}
export type ContentsEditorAction =
  | { type: 'TAP_PAGE'; page: number }      // no mark on the page: add one and open it; else open the page's first mark
  | { type: 'ADD_ON_PAGE'; page: number }   // a further start on a page that has one
  | { type: 'SET_TITLE'; key: string; title: string }
  | { type: 'SET_PAGE'; key: string; page: number } // move a start; keeps the mark's entryId
  | { type: 'REMOVE'; key: string }
  | { type: 'OPEN'; key: string } | { type: 'CLOSE' };
export function initialEditor(numPages: number, seeds?: readonly EditorSeed[]): ContentsEditorState;
export function contentsEditorReducer(state: ContentsEditorState, action: ContentsEditorAction): ContentsEditorState;
export interface EditorSong { key: string; entryId?: string; title: string; first: number; last: number }
export function editorSongs(state: ContentsEditorState): EditorSong[];
export type EditorNote = 'noTitle' | 'sameSong';
export function editorNotes(state: ContentsEditorState): ReadonlyMap<string, readonly EditorNote[]>; // by mark key
export function canSaveEditor(state: ContentsEditorState): boolean;    // at least one mark, no note
export function isEditorDirty(state: ContentsEditorState): boolean;    // editorSongs differs from the seeds (id, title, pages)
export function removedSeedCount(state: ContentsEditorState): number;  // seeds with no mark left
export function thumbBox(listWidth: number, pageWidthPt: number, pageHeightPt: number): { width: number; height: number };
```

- [ ] **Step 1: Write the failing tests.** In `pdfOutlineLogic.test.ts`:

```ts
it('gives each start the pages up to the next start', () => {
  expect(rangesFromStarts([2, 4, 4, 7], 12)).toEqual([
    { first: 2, last: 3 }, { first: 4, last: 4 }, { first: 4, last: 6 }, { first: 7, last: 12 },
  ]);
  expect(rangesFromStarts([], 12)).toEqual([]);
  expect(rangesFromStarts([1], 1)).toEqual([{ first: 1, last: 1 }]);
});
```

In `contentsEditorLogic.test.ts` (`run(state, ...actions)` folds the reducer; `twoSongs` is the state the first test ends in, with the title box closed):

```ts
it('a tap marks a start and opens it; a second tap on that page opens it and adds nothing', () => {
  let s = run(initialEditor(12), { type: 'TAP_PAGE', page: 2 });
  expect(s.marks).toEqual([{ key: 'm1', page: 2, title: '' }]);
  expect(s.openKey).toBe('m1');
  s = run(s, { type: 'SET_TITLE', key: 'm1', title: 'All of Me' }, { type: 'TAP_PAGE', page: 7 },
    { type: 'SET_TITLE', key: 'm2', title: 'Wave' }, { type: 'TAP_PAGE', page: 2 });
  expect(s.marks).toHaveLength(2);
  expect(s.openKey).toBe('m1');
  expect(editorSongs(s)).toEqual([
    { key: 'm1', title: 'All of Me', first: 2, last: 6 },   // page 1 belongs to no song
    { key: 'm2', title: 'Wave', first: 7, last: 12 },
  ]);
});
it('two starts on one page: the first is that page alone, the second runs on', () => {
  const s = run(twoSongs, { type: 'ADD_ON_PAGE', page: 2 }, { type: 'SET_TITLE', key: 'm3', title: 'Avalon' });
  expect(editorSongs(s).map((x) => [x.key, x.first, x.last])).toEqual([['m1', 2, 2], ['m3', 2, 6], ['m2', 7, 12]]);
});
it('notes: a blank title, and one title twice on the same pages', () => {
  const blank = run(initialEditor(12), { type: 'TAP_PAGE', page: 3 });
  expect(editorNotes(blank).get('m1')).toEqual(['noTitle']);
  expect(canSaveEditor(blank)).toBe(false);
  const twice = run(initialEditor(12), { type: 'TAP_PAGE', page: 12 }, { type: 'SET_TITLE', key: 'm1', title: 'Wave' },
    { type: 'ADD_ON_PAGE', page: 12 }, { type: 'SET_TITLE', key: 'm2', title: ' wave ' });
  expect(editorNotes(twice).get('m2')).toEqual(['sameSong']);   // both are 12-12
  expect(editorNotes(twice).has('m1')).toBe(false);
  expect(canSaveEditor(initialEditor(12))).toBe(false);          // no mark at all
});
it('seeded songs keep their stored pages until the person changes what bounds them', () => {
  const seeds = [
    { entryId: 'e1', title: 'A', first: 2, last: 3 },
    { entryId: 'e2', title: 'B', first: 4, last: 6 },    // pages 7-8 belong to no song (one was deleted)
    { entryId: 'e3', title: 'C', first: 9, last: 12 },
  ];
  const open = initialEditor(12, seeds);
  expect(editorSongs(open).map(({ key: _k, ...rest }) => rest)).toEqual(seeds);
  expect(isEditorDirty(open)).toBe(false);
  const cKey = open.marks.find((m) => m.entryId === 'e3')!.key;
  const moved = run(open, { type: 'SET_PAGE', key: cKey, page: 8 });
  expect(editorSongs(moved).map((x) => [x.entryId, x.first, x.last])).toEqual([['e1', 2, 3], ['e2', 4, 7], ['e3', 8, 12]]);
  expect(isEditorDirty(moved)).toBe(true);
  const bKey = open.marks.find((m) => m.entryId === 'e2')!.key;
  const gone = run(open, { type: 'REMOVE', key: bKey });
  expect(editorSongs(gone).map((x) => [x.entryId, x.first, x.last])).toEqual([['e1', 2, 8], ['e3', 9, 12]]);
  expect(removedSeedCount(gone)).toBe(1);
});
it('a seed whose first page is not in the PDF gets no mark and counts as removed', () => {
  expect(removedSeedCount(initialEditor(5, [{ entryId: 'e1', title: 'A', first: 6, last: 7 }]))).toBe(1);
});
it('SET_PAGE outside the PDF, and any action on an unknown key, return the same state object', () => {
  expect(contentsEditorReducer(twoSongs, { type: 'SET_PAGE', key: 'm1', page: 0 })).toBe(twoSongs);
  expect(contentsEditorReducer(twoSongs, { type: 'SET_PAGE', key: 'm1', page: 13 })).toBe(twoSongs);
  expect(contentsEditorReducer(twoSongs, { type: 'REMOVE', key: 'nope' })).toBe(twoSongs);
});
it('removing the open mark closes the title box', () => { /* openKey 'm2', REMOVE m2 → openKey null */ });
it('holds 400 songs on 400 pages', () => {
  let s = initialEditor(400);
  for (let p = 1; p <= 400; p++) s = run(s, { type: 'TAP_PAGE', page: p }, { type: 'SET_TITLE', key: `m${p}`, title: `Song ${p}` });
  const songs = editorSongs(s);
  expect(songs).toHaveLength(400);
  expect(songs[399]).toEqual({ key: 'm400', title: 'Song 400', first: 400, last: 400 });
  expect(canSaveEditor(s)).toBe(true);
});
it('sizes a thumbnail to the list, never wider than 360', () => {
  expect(thumbBox(390, 612, 792)).toEqual({ width: 358, height: 463 });
  expect(thumbBox(1024, 612, 792)).toEqual({ width: 360, height: 466 });
  expect(thumbBox(100, 612, 792).width).toBe(120);
});
```

- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/utils/pdfOutlineLogic.test.ts src/utils/contentsEditorLogic.test.ts`. Expected: FAIL (`rangesFromStarts` and the module do not exist).

- [ ] **Step 3: Implement.** What the signatures and tests do not settle:
  - `marks` is kept sorted by page; a tie keeps the order the marks were made in, and a `SET_PAGE` re-sorts with the moved mark last among its new page's marks. `initialEditor` makes one mark per seed whose `first` is within `1..numPages`, in `first` order then seed order, keys from `m1`.
  - `editorSongs`: derive ranges with `rangesFromStarts` over the marks' pages. A mark with an `entryId` compares that derived range with the range the same rule gave it in `initialEditor`'s marks: equal, the song keeps its seed's stored `first` and `last`; different, it takes the derived range. A mark without an `entryId` always takes the derived range. Titles are returned trimmed with inner whitespace collapsed, as `entriesFromOutline` does; a typed title is never split for a key (`splitBookmarkKey` is not called).
  - `editorNotes`: `noTitle` for a blank title; `sameSong` on the later of two songs for which `sameSongOnPages` (over `editorSongs`, earlier songs only) finds a match.
  - `thumbBox`: `width = max(120, min(listWidth - 32, 360))`, `height = round(width * pageHeightPt / pageWidthPt)`.

- [ ] **Step 4: Run** the same command. Expected: PASS, the existing `pdfOutlineLogic` cases included.

- [ ] **Step 5: Gates and commit.** Message: `Web: marked song starts read into songs with page ranges.`

### Task 2: Both stores rewrite a contents file and split a one-chart PDF

**Files:**
- Modify: `frontend/src/storage/chartStore.ts`, `frontend/src/storage/driveChartStore.ts`, `frontend/src/storage/driveFileLogic.ts`
- Test: `frontend/src/storage/chartStore.test.ts`, `frontend/src/storage/driveChartStore.test.ts`, `frontend/src/storage/driveFileLogic.test.ts`

**Interfaces:**
- Consumes: `entryIds`, `sameSongOnPages`, `serializeContents` (`collectionLogic.ts`); `mintChartId`, `isCanonicalChartId`; `contentsAppProperties`, `contentsFileName`; the Drive client's `createFile`, `updateMeta`, `updateContent`, and the store's own `trash`.
- Produces, in `chartStore.ts`:

```ts
/** One song as the contents editor saves it. `entryId`: the entry it already is; absent: a new song. */
export interface ContentsEditSong { entryId?: string; title: string; first: number; last: number }
export interface ContentsEditOptions { publisherSlug?: string; takenChartIds?: ReadonlySet<string> }
/** The entries after an edit, ordered by first page then by the order given. */
export function withEditedEntries(
  c: Pick<StoredCollection, 'entries' | 'nextEntry'>, songs: readonly ContentsEditSong[],
  mint: (title: string) => string | undefined, fresh?: { writtenFor?: WrittenFor },
): Pick<StoredCollection, 'entries' | 'nextEntry'>;
// on ChartStore:
replaceCollectionEntries(collectionId: string, songs: readonly ContentsEditSong[], opts?: ContentsEditOptions): Promise<StoredCollection>;
/** Turn an uploaded one-chart PDF into a PDF with many songs, in place: the same Drive file, now a collection. */
splitPdfIntoCollection(chartId: string, songs: readonly ContentsEditSong[], opts?: ContentsEditOptions & { pages?: number }): Promise<StoredCollection>;
```

- Produces, in `driveFileLogic.ts`: `export function splitAppProperties(pages?: number): Record<string, string | null>` → `{ mfKind: 'collection', mfChartId: null, mfDefaultKey: null, mfComposer: null, mfWrittenFor: null }` plus `mfPages: String(pages)` when `pages` is a positive integer. `mfTitle`, `mfFormat` and `mfSha256` are not named, so Drive keeps them.

- [ ] **Step 1: Write the failing tests.** The same cases against `InMemoryChartStore` and against the fake Drive client of `driveChartStore.test.ts`, starting from a collection saved with `publisherSlug: 'nico'`, `writtenFor: 'Bb'`, entries "All of Me" (2-3, key `c`) and "Wave" (7-12):
  - `replaceCollectionEntries(id, [{ entryId: 'e1', title: 'All of Me', first: 2, last: 4 }, { title: 'Corcovado', first: 5, last: 6 }, { entryId: 'e2', title: 'Wave (Jobim)', first: 7, last: 12 }], { publisherSlug: 'nico' })` returns entries in the order `e1`, `e3`, `e2`; `e1` is 2-4 and keeps `chartId: 'nico/all-of-me'`, `key: 'c'`, `writtenFor: 'Bb'`; `e3` is `{ id: 'e3', title: 'Corcovado', first: 5, last: 6, chartId: 'nico/corcovado', writtenFor: 'Bb' }`; `e2` is retitled and keeps `chartId: 'nico/wave'`; `nextEntry` is 4.
  - leaving `e2` out removes it, and a song added afterwards is `e4`, never `e2` again.
  - an unknown `entryId` rejects with `'not found'`; an empty list rejects with `'no songs'`; two songs with one title on the same pages reject with `DuplicateEntryError`; none of the three writes anything (`listCollections()` unchanged).
  - no `publisherSlug`: a new song has no `chartId`.
  - `splitPdfIntoCollection`: from an uploaded PDF chart "Gig Book" (`sha256: 'h'`, `writtenFor: 'Eb'`, `chartId: 'nico/gig-book'`, `composer: 'Various'`), splitting into "Wave" (2-3) and "Corcovado" (4-6) with `{ publisherSlug: 'nico', pages: 6 }`: `listCharts()` no longer has it; `listCollections()` has one collection whose `id` is the chart's id, `title: 'Gig Book'`, `sha256: 'h'`, `pages: 6`, entries `e1` and `e2` both `writtenFor: 'Eb'`, chart ids `nico/wave` and `nico/corcovado` (neither is `nico/gig-book`), no composer, no key; `getPdfBlob(id)` still reads the bytes. A chart that is not `pdf-upload` rejects with `'not a PDF'`; a song carrying an `entryId` rejects with `'not found'`.
  - Drive only, half-failures: (i) `replaceCollectionEntries` whose `updateContent` rejects: rejects with that error, and a following `listCollections()` shows the old entries; (ii) split whose contents `createFile` rejects: `updateMeta` is never called, `listCharts()` still has the chart, the error is the create's; (iii) split whose `updateMeta` rejects: the contents file just made is trashed, `listCharts()` still has the chart, `listCollections()` is empty, the error is `updateMeta`'s; (iv) split success: the contents file is created with `application/json` and `contentsAppProperties(<chart id>)` under the name `contentsFileName('Gig Book')`, and `updateMeta` is called once with `{ appProperties: splitAppProperties(6) }`.
  - `driveFileLogic.test.ts`: `splitAppProperties(6)` equals `{ mfKind: 'collection', mfChartId: null, mfDefaultKey: null, mfComposer: null, mfWrittenFor: null, mfPages: '6' }`; `splitAppProperties()` has no `mfPages`.

- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/storage/chartStore.test.ts src/storage/driveChartStore.test.ts src/storage/driveFileLogic.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - `withEditedEntries`: a song with an `entryId` keeps that entry's `id`, `chartId`, `composer`, `key`, `writtenFor` and takes the song's trimmed title and pages. A new song takes the next id from `entryIds(c.nextEntry, …)`, `mint(title)` as its chart id, and `fresh.writtenFor`. Then the `sameSongOnPages` check over the result. Both stores build `mint` as `newCollectionEntries` builds its own: the taken set is `takenChartIds`, every listed chart's id and every listed collection's entry ids, each minted id added.
  - `replaceCollectionEntries`: `fresh.writtenFor` is the first existing entry's. Drive: `findCollection`, then the existing `writeEntries` (one `updateContent`; the cache is set only after it resolves).
  - `splitPdfIntoCollection`, Drive, in this order: list charts and collections; build the entries with `withEditedEntries({ entries: [], nextEntry: 1 }, songs, mint, { writtenFor: chart.writtenFor })`; `createFile` the contents file; `updateMeta(chartId, { appProperties: splitAppProperties(opts.pages) })`; on a failure of the second, `trash` the contents file (a failure there is warned about, not thrown) and rethrow. The PDF's bytes and file name are never written. In memory: the chart leaves `charts` and joins `collections` under the same id; its blob stays where it is.

- [ ] **Step 4: Run** the same command. Expected: PASS, existing cases too.

- [ ] **Step 5: Gates and commit.** Message: `Web: both chart stores rewrite the songs of a PDF and split a one-chart PDF into its songs.`

### Task 3: The owner's setlist lines follow a song whose pages moved

How lines are stored and resolved today, which this task fits: a line stores `songID`, `chartId` (when the account has a publisher name), `pdfSha256` and `pdfPages` (`RowPointer`, `types/chartRef.ts`). `refFromRow` reads a line with a chart id as `kind: 'chart'`, found on the shelf by chart id whatever its song id; a line without one is `kind: 'drive'` with pages and entry id, found only by the exact song id `drv:<file>#p<first>-<last>.<entry id>` (`findShelfEntry`, `utils/chartHolding.ts`). So after a page edit a line with a chart id still opens, and a line without one does not until its `songID` is rewritten. Old and new entries are matched by entry id.

**Files:**
- Create: `frontend/src/utils/contentsLineRewriteLogic.ts`
- Modify: `frontend/src/services/setlistFirestoreService.ts`
- Test: `frontend/src/utils/contentsLineRewriteLogic.test.ts`, `frontend/src/services/setlistFirestoreService.items.test.ts`

**Interfaces:**
- Consumes: `driveFileIdOf`, `entryIdOfSongId`, `pageRangeOfSongId`, `isPlainEntrySongId`, `collectionEntrySongId`, `formatPageRange`; `ItemsMutation` (`services/setlistItemsLogic.ts`); `mutateItems`; `resolveRow` (tests only).
- Produces, in `contentsLineRewriteLogic.ts`:

```ts
export interface EntryMove { entryId: string; from: PageRange; to: PageRange }
/** Entries in both lists (by id) whose first or last page differs. */
export function entryMoves(before: readonly CollectionEntry[], after: readonly CollectionEntry[]): EntryMove[];
/** The entry of `before` a line names, or null: a line on another file, a whole-PDF id, an entry that is not in `before`. */
export function entryOfLine(item: Pick<SetlistItem, 'songID' | 'songTitle'>, collectionId: string, before: readonly CollectionEntry[]): string | null;
export function rewriteLinesForMoves(collectionId: string, before: readonly CollectionEntry[], moves: readonly EntryMove[]): ItemsMutation;
/** Ids of the setlists `uid` owns in which the mutation would change a line. */
export function setlistsToRewrite(setlists: readonly Setlist[], uid: string, collectionId: string, before: readonly CollectionEntry[], moves: readonly EntryMove[]): string[];
/** Lines in setlists `uid` owns that open the file as one chart (`drv:<fileId>` with no page range). */
export function linesNamingWholePdf(setlists: readonly Setlist[], uid: string, fileId: string): number;
```

- Produces, in `setlistFirestoreService.ts`: `export async function rewriteCollectionLines(setlistId: string, collectionId: string, before: readonly CollectionEntry[], moves: readonly EntryMove[]): Promise<void>`.

- [ ] **Step 1: Write the failing tests** in `contentsLineRewriteLogic.test.ts`, with `before` = `e1` "All of Me" 2-3, `e2` "Autumn Leaves" 4-4, `e3` "Blue Bossa" 4-6, `e4` "Wave" 7-12 on file `abc`, and `moves = [{ entryId: 'e4', from: { first: 7, last: 12 }, to: { first: 8, last: 12 } }]`:

```ts
const wave = { id: 'i1', songTitle: 'Wave', songID: 'drv:abc#p7-12.e4', chartId: 'nico/wave', pdfSha256: 'h', pdfPages: '7-12', position: 0, notes: 'vamp' };
it('rewrites the id and the pages of a line whose song moved, and nothing else', () => {
  const other = { id: 'i2', songTitle: 'All of Me', songID: 'drv:abc#p2-3.e1', position: 1, notes: null };
  const next = rewriteLinesForMoves('abc', before, moves)([wave, other])!;
  expect(next[0]).toEqual({ ...wave, songID: 'drv:abc#p8-12.e4', pdfPages: '8-12' });
  expect(next[1]).toBe(other);                                   // the same object
});
it('answers null when no line changes', () => {
  expect(rewriteLinesForMoves('abc', before, moves)([{ ...wave, songID: 'drv:xyz#p7-12.e4' }])).toBeNull();
  expect(rewriteLinesForMoves('abc', before, moves)([{ ...wave, songID: 'drv:abc#p7-12.e9' }])).toBeNull(); // not in `before`
  expect(rewriteLinesForMoves('abc', before, moves)([{ ...wave, songID: 'drv:abc' }])).toBeNull();          // the whole PDF
});
it('a plain id from before 2026-12-07 is matched by its pages, then its title, and is written back with the entry id', () => {
  const plain = { ...wave, songID: 'drv:abc#p7-12' };
  expect(rewriteLinesForMoves('abc', before, moves)([plain])![0].songID).toBe('drv:abc#p8-12.e4');
});
it('two songs on one page: a plain id names the one with the line\'s title, else the lowest entry id', () => {
  expect(entryOfLine({ songID: 'drv:abc#p4-4', songTitle: 'Autumn Leaves' }, 'abc', before)).toBe('e2');
  const sharing = [...before.slice(0, 2), { ...before[2], last: 4 }, before[3]];      // e3 now 4-4 too
  expect(entryOfLine({ songID: 'drv:abc#p4-4', songTitle: 'Blue Bossa' }, 'abc', sharing)).toBe('e3');
  expect(entryOfLine({ songID: 'drv:abc#p4-4', songTitle: 'Other' }, 'abc', sharing)).toBe('e2');
});
it('entryMoves lists only entries in both lists whose pages differ', () => {
  const after = [{ ...before[0] }, { ...before[3], first: 8 }, { id: 'e5', title: 'New', first: 4, last: 7 }];
  expect(entryMoves(before, after)).toEqual(moves);
});
it('only the owner\'s own setlists are named, and only those with a line to change', () => {
  const mine = { id: 's1', ownerId: 'u', items: [wave] }, theirs = { id: 's2', ownerId: 'v', items: [wave] }, idle = { id: 's3', ownerId: 'u', items: [] };
  expect(setlistsToRewrite([mine, theirs, idle] as Setlist[], 'u', 'abc', before, moves)).toEqual(['s1']);
});
it('counts lines that open the file as one chart', () => {
  // setlist of 'u' with songIDs 'drv:abc', 'drv:abc#p2-3.e1', 'drv:abc#Old Title'; another owner's with 'drv:abc'
  expect(linesNamingWholePdf(setlists, 'u', 'abc')).toBe(2);
});
it('the premise of ruling 3: after the move, a line with a chart id resolves and an unrewritten line without one does not', () => {
  const shelf = [collectionEntryToSummary({ id: 'abc', title: 'Gig Book', sha256: 'h', /* … */ } as StoredCollection,
    { id: 'e4', title: 'Wave', first: 8, last: 12, chartId: 'nico/wave' }, 'u')];
  expect(resolveRow(wave, shelf).held).toBe(true);
  const { chartId: _c, ...bare } = wave;
  expect(resolveRow(bare, shelf).held).toBe(false);
  expect(resolveRow({ ...bare, songID: 'drv:abc#p8-12.e4' }, shelf).held).toBe(true);
});
```

In `setlistFirestoreService.items.test.ts`, with the file's fake Firestore: the document holds `[wave, late]` where `late` was added after the caller read the setlist; `rewriteCollectionLines('s1', 'abc', before, moves)` leaves `late` in place with its `notes`, rewrites `wave`, and writes once; a setlist with nothing to change is not written (`tx.update` not called); a book-bound setlist (`sourceBook` set) is rewritten, not refused.

- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/utils/contentsLineRewriteLogic.test.ts src/services/setlistFirestoreService.items.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** `entryOfLine`: the line's file id must be `collectionId` and its id must carry a page range; an entry-id form names that entry when `before` has it; a plain form names the entries of `before` with exactly those pages: one, that one; several, the one whose title equals `songTitle`, else the lowest `eN` (the order `rowsNamedBy` uses). A rewritten line gets `songID: collectionEntrySongId(collectionId, move.to, move.entryId)` and `pdfPages: formatPageRange(move.to)`; `songTitle`, `chartId`, `pdfSha256`, `pdfKey`, `rendition`, `notes`, `position` and `id` are not touched. `rewriteCollectionLines` is `mutateItems(setlistId, rewriteLinesForMoves(collectionId, before, moves), { refuseBookBound: false })`: a pointer repair is neither membership nor order.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Gates and commit.** Message: `Web: a setlist line follows its song when the song's pages change.`

### Task 4: The editor on screen

**Files:**
- Create: `frontend/src/services/pdfPageThumb.ts`, `frontend/src/hooks/useNearViewport.ts`, `frontend/src/components/ContentsEditorDialog.tsx`
- Modify: `frontend/src/content/manySongsPdf.json`
- Test: `frontend/src/components/ContentsEditorDialog.test.tsx`

**Interfaces:**
- Consumes: Task 1's reducer and helpers.
- Produces:

```ts
// services/pdfPageThumb.ts
export interface ThumbDoc { numPages: number; pageSize(n: number): Promise<{ widthPt: number; heightPt: number }>; destroy(): Promise<void> }
export function loadThumbDoc(pdfUrl: string): Promise<ThumbDoc>;   // pdfjs.getDocument({ url }) from 'react-pdf', as renderPdfPages does
export function drawPageThumb(doc: ThumbDoc, page: number, canvas: HTMLCanvasElement, cssWidth: number, dpr: number): { done: Promise<void>; cancel(): void };
// hooks/useNearViewport.ts
export function useNearViewport(row: RefObject<Element | null>, root: RefObject<Element | null>, margin?: string): boolean; // default margin '150% 0px'
// components/ContentsEditorDialog.tsx
export interface ContentsEditorDialogProps {
  pdfUrl: string;                        // a blob: URL of the whole PDF; the caller owns it
  pdfTitle: string;
  seeds: readonly EditorSeed[];          // [] for a PDF with no songs yet
  doneLabel: string;                     // editor.use or editor.save
  notice?: ReactNode;                    // the caller's lines above the buttons (warnings, a save error)
  busy?: boolean;                        // the caller is saving: every control is disabled
  onCancel: () => void;
  onDone: (songs: EditorSong[], numPages: number) => void;
  loadDoc?: typeof loadThumbDoc;         // seams for tests
  drawThumb?: typeof drawPageThumb;
}
```

Copy added to `manySongsPdf.json` under `editor`:

```json
"editor": {
  "heading": "Songs in {pdf}",
  "hint": "Tap the page where a song starts, then type its title. A song runs to the page before the next one starts.",
  "loading": "Opening the PDF…",
  "openFailed": "This PDF could not be opened.",
  "pageLabel": "Page {page}",
  "startHere": "A song starts here",
  "startHereName": "A song starts on page {page}",
  "anotherHere": "Another song starts on this page",
  "titleName": "Title of the song that starts on page {page}",
  "titlePlaceholder": "Song title",
  "startsOnPage": "Starts on page",
  "removeStart": "Remove the song that starts on page {page}",
  "pageFailed": "This page could not be drawn. You can still mark it.",
  "goToPage": "Go to page",
  "count": { "none": "No songs marked", "one": "1 song", "many": "{count} songs" },
  "notes": { "sameSong": "Another song on these pages has this title", "noSongs": "Mark at least one song" },
  "removedWarning": {
    "one": "1 song will be removed. Setlist lines that open it will show as missing.",
    "many": "{count} songs will be removed. Setlist lines that open them will show as missing."
  },
  "discard": "Discard the songs you marked?",
  "use": "Use these songs",
  "save": "Save songs",
  "cancel": "Cancel"
}
```

A blank title's note reuses `notes.noTitle` ("Give this song a title"); a song's pages line reuses `versionPages`.

**Layout (decided here, not by the implementer):** a full-screen `role="dialog"` `aria-modal` on `bg-chrome` (never over a chart), three bands in a column: a header (the heading, the hint, the count line, a number box "Go to page"), a scrolling list (`overflow-y-auto overflow-x-hidden`), a footer (the notice, Cancel, the done button). The list has one row per page, in one column at every width. A row is, top to bottom: a bar ("Page 12", and the button "A song starts here" when the page has no mark); one block per mark on the page (the title box, the pages line, the "Starts on page" number box and the remove button when the mark is open; a one-line button showing the title and pages when it is closed); the thumbnail, `thumbBox` wide and centred, itself a button with the same accessible name as the bar's button that dispatches `TAP_PAGE`. "Another song starts on this page" sits under the open mark's block. Every tap target is at least 44 px. Placeholder rows take page 1's size until their own is known, so the scroll length is right before anything is drawn.

- [ ] **Step 1: Write the failing tests** in `ContentsEditorDialog.test.tsx` (`vi.mock('@/hooks/useNearViewport')` returning whether the row's `data-page` is in a test-set `near`; fake `loadDoc` and `drawThumb` passed as props; `confirm` stubbed):
  - a 400-page fake document with `near = {1, 2, 3}`: 400 elements match `[data-page]`; `drawThumb` was called three times, for pages 1, 2 and 3; `document.querySelectorAll('canvas')` has length 3.
  - `near` changed to `{201, 202, 203}` and rerendered: the three first draws' `cancel` were each called once, and three canvases exist, for 201 to 203.
  - `drawThumb` for page 2 rejects: row 2 shows "This page could not be drawn. You can still mark it."; clicking the button named "A song starts on page 2" shows a text box named "Title of the song that starts on page 2", focused.
  - `loadDoc` rejects: the dialog shows "This PDF could not be opened.", has no "Use these songs" button, and Cancel calls `onCancel` with no `confirm`.
  - on a 12-page document: clicking page 2's thumbnail, typing "All of Me", clicking page 7's bar button, typing "Wave": the count line reads "2 songs"; the done button is enabled; clicking it calls `onDone` once with `[{ key: 'm1', title: 'All of Me', first: 2, last: 6 }, { key: 'm2', title: 'Wave', first: 7, last: 12 }]` and `12`.
  - with a mark whose title is blank, the row shows "Give this song a title" and the done button is disabled; with no mark the footer shows "Mark at least one song".
  - clicking page 2's thumbnail again opens its title box and adds no second box; "Another song starts on this page" adds one.
  - changing "Starts on page" of an open mark from 7 to 8 moves its block to row 8.
  - seeds `e1` "A" 2-3 and `e2` "B" 4-12: both titles show in closed blocks on rows 2 and 4; removing B shows "1 song will be removed. Setlist lines that open it will show as missing."
  - Cancel with a change made asks `confirm` with "Discard the songs you marked?" and calls `onCancel` only on yes; Escape does the same; Cancel with nothing changed calls `onCancel` with no `confirm`.
  - `busy`: the done button, Cancel and every row button are disabled.
  - "Go to page" 250 then Enter calls `scrollIntoView` on the row with `data-page="250"`; 0 and 401 do nothing.
  - unmounting calls the document's `destroy` once.

- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/components/ContentsEditorDialog.test.tsx`. Expected: FAIL (module missing).

- [ ] **Step 3: Implement.** The dialog is a shell over the reducer. A row that is near (the hook) mounts a `<canvas>` and calls `drawThumb` at `min(devicePixelRatio, 2)`; when it stops being near, or unmounts, it calls `cancel`, sets the canvas's width and height to 0 and unmounts it. No row far from the viewport ever holds a canvas, and no list of all pages' images is kept. `drawPageThumb` renders with `page.render({ canvas, viewport })` at `cssWidth * dpr / widthPt` and calls `page.cleanup()` when done. `useNearViewport` is one `IntersectionObserver` per row against the list's scroll element; where `IntersectionObserver` is missing it answers true. The dialog never revokes `pdfUrl`.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Gates and commit.** Message: `Web: the contents editor, a list of page thumbnails where a tap starts a song.`

### Task 5: "Mark the songs in this PDF" in the import list

**Mount sites:** `ImportPdfsDialog` (`frontend/src/components/ImportPdfsDialog.tsx`, mounted by `App.tsx` around line 1974) holds which row is being marked and mounts `ContentsEditorDialog`; the button is drawn in its `ReviewRowView` (around line 364), under the row's fields. A single picked PDF with no outline never reaches that list today: `AddChartDialog` (mounted by `App.tsx` around line 1963) keeps it in the one-file form. So `AddChartDialog` gets the same button, which hands the file to the list through its existing `onPickedMany`, and the list opens the editor on that row as soon as it is read. Tests are at `ImportPdfsDialog` and `AddChartDialog`; the App wiring is covered by Task 7's e2e.

**Files:**
- Modify: `frontend/src/utils/importReviewLogic.ts`, `frontend/src/components/ImportPdfsDialog.tsx`, `frontend/src/components/AddChartDialog.tsx`, `frontend/src/App.tsx`, `frontend/src/content/manySongsPdf.json`
- Test: `frontend/src/utils/importReviewLogic.markSongs.test.ts` (create), `frontend/src/components/ImportPdfsDialog.markSongs.test.tsx` (create), `frontend/src/components/AddChartDialog.test.tsx`

**Interfaces:**
- Consumes: `ContentsEditorDialog`, `EditorSong`, `EditorSeed`.
- Produces, in `importReviewLogic.ts`:

```ts
// ReviewAction gains:
| { type: 'MARK_SONGS'; id: string; songs: readonly { title: string; first: number; last: number }[] }
// CollectionDraft gains: marked: boolean   (true: the songs came from the contents editor, not from bookmarks)
// ReviewRow gains: fileTitle: Guessed<string> | null   (READ's fileTitle, kept for MARK_SONGS)
export function offersMarkSongs(row: ReviewRow): boolean;
export function markSeeds(row: ReviewRow): EditorSeed[];   // a marked row's entries, for reopening the editor
```

- Produces: `ImportPdfsDialog` prop `markSongsOnRead?: boolean`; `AddChartDialog`'s `onPickedMany: (files: File[], opts?: { markSongs?: boolean }) => void`; copy keys `markSongs`: "Mark the songs in this PDF", `songsMarked`: `{ "one": "1 song marked in this PDF", "many": "{count} songs marked in this PDF" }`.

- [ ] **Step 1: Write the failing tests.** In `importReviewLogic.markSongs.test.ts` (a PDF row READ with `pages: 6`, no outline, a page-1 title guess "Wave" and `fileTitle` "Gig Book" from the file name):
  - `offersMarkSongs` is true for it; false before the read, for a score row, for an invalid row, for a 1-page PDF, and for a row whose `collection` came from an outline (`marked: false`).
  - `MARK_SONGS` with "Wave" 2-3 and "Corcovado" 4-6 gives `collection` `{ entries: [{ key: 'e0', title: 'Wave', first: '2', last: '3', pageKey: '', included: true }, { key: 'e1', title: 'Corcovado', first: '4', last: '6', pageKey: '', included: true }], asOne: false, makeSetlist: false, dropped: 0, marked: true }`, and the row's `draft.title` becomes "Gig Book"; when the person had edited the title (`edited` includes `'title'`) it stays as typed.
  - after it, `offersMarkSongs` is still true and `markSeeds(row)` is `[{ entryId: 'e0', title: 'Wave', first: 2, last: 3 }, { entryId: 'e1', title: 'Corcovado', first: 4, last: 6 }]`; an entry whose page boxes no longer parse is left out of the seeds.
  - `MARK_SONGS` again replaces the entries and keeps `makeSetlist`; with an empty list it sets `collection` back to null.
  - `MARK_SONGS` on a row with an outline collection, or on a row not yet read, returns the same state.
  - `importItemsOf` for the marked row gives `collection.entries` `[{ title: 'Wave', first: 2, last: 3 }, { title: 'Corcovado', first: 4, last: 6 }]`, the same as an outline row would.
  - `MARK_SONGS` with one song only ("Wave" 2-6) makes a collection of one song: `importItemsOf` gives one entry.

  In `ImportPdfsDialog.markSongs.test.tsx` (the storage provider and fake readings of `ImportPdfsDialog.collection.test.tsx`; `ContentsEditorDialog` mocked to a stub that shows its `pdfTitle` and `seeds.length` and has a button calling `onDone` with two songs):
  - a 6-page no-outline row shows a button "Mark the songs in this PDF"; a `manySongs` (outline) row and a 1-page row do not.
  - clicking it mounts the editor with a `blob:` `pdfUrl`, the row's title and zero seeds; its done shows "2 songs marked in this PDF", two entry rows, and the "Import as one chart" switch; the object URL is revoked when the editor closes (done or cancel).
  - clicking the button again mounts the editor with two seeds.
  - Import then saves one collection of two entries (`listCollections()`), no chart.
  - `markSongsOnRead`: with one PDF file, the editor mounts by itself once the row is read, once only (cancelling does not reopen it).

  In `AddChartDialog.test.tsx`: after a 6-page no-outline PDF is read, the dialog shows "Mark the songs in this PDF"; clicking it calls `onPickedMany([file], { markSongs: true })`; a 1-page PDF shows no such button.

- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/utils/importReviewLogic.markSongs.test.ts src/components/ImportPdfsDialog.markSongs.test.tsx src/components/AddChartDialog.test.tsx`. Expected: FAIL.

- [ ] **Step 3: Implement.** `offersMarkSongs`: `kind === 'pdf'`, `read === 'done'`, `invalid === null`, `pages !== null && pages >= 2`, and `collection === null || collection.marked`. READ sets `marked: false` on an outline collection and stores `fileTitle`. `MARK_SONGS` leaves `skipped` as it is. The count line reads `songsMarked` when `collection.marked`, else `songsFound`. In `App.tsx`: `onPickedMany={(files, opts) => { closeAddChart(); setImportMarkSongs(!!opts?.markSongs); setImportFiles(files); }}`, a new `importMarkSongs` state passed as `markSongsOnRead` and cleared in the list's `onClose`.

- [ ] **Step 4: Run** the same command, plus `src/utils/importReviewLogic.collection.test.ts src/components/ImportPdfsDialog.collection.test.tsx src/components/ImportPdfsDialog.test.tsx`. Expected: PASS (`ImportPdfsDialog.test.tsx` case (g) is known to flake; rerun once before reporting it).

- [ ] **Step 5: Gates and commit.** Message: `Web: the import list marks the songs of a PDF that has no bookmarks.`

### Task 6: "Edit songs in this PDF" in the PDF viewer

**Mount sites:** the row is in `PDFViewer.tsx`'s inline ⋯ menu, directly after the Edit details row (around line 1647), shown when the new prop `onEditSongs` is given. `App.tsx` passes `onEditSongs` beside `onEditDetails` (around line 1769) and mounts `EditSongsDialog` beside `EditPdfDetailsDialog` (around line 1984). `ViewerToolbar.tsx`, `menuRows` and `BarstockViewer.tsx` are not edited (see Global Constraints for the coming move).

**Files:**
- Create: `frontend/src/services/contentsEditSave.ts`, `frontend/src/components/EditSongsDialog.tsx`
- Modify: `frontend/src/utils/contentsEditorLogic.ts` (`offersEditSongs`), `frontend/src/components/pdfViewerLogic.ts` (`showsEditSongsRow`), `frontend/src/components/PDFViewer.tsx`, `frontend/src/App.tsx`, `frontend/src/content/manySongsPdf.json`
- Test: `frontend/src/services/contentsEditSave.test.ts`, `frontend/src/components/EditSongsDialog.test.tsx`, `frontend/src/components/PDFViewer.editSongs.test.tsx` (create), `frontend/src/utils/contentsEditorLogic.test.ts`, `frontend/src/components/pdfViewerLogic.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 4; `useStorage` (`store`, `mutate`), `useSetlists().setlists`, the signed-in uid, the publisher slug as `ImportPdfsDialog` reads it.
- Produces:

```ts
// contentsEditorLogic.ts
export function offersEditSongs(row: Pick<SongSummary, 'format' | 'pdf_file_id' | 'pdf_pages' | 'collection_id' | 'collection_entry_id'> | undefined,
  ctx: { following: boolean; connected: boolean }): boolean;
// components/pdfViewerLogic.ts (a Browse row has no page count for a one-chart PDF; the viewer's loaded document does)
export function showsEditSongsRow(hasHandler: boolean, pageRange: PageRange | undefined, docPages: number): boolean;
// services/contentsEditSave.ts
export type ContentsEditTarget = { kind: 'collection'; collection: StoredCollection } | { kind: 'chart'; chartId: string; pages: number };
export interface ContentsEditDeps {
  mutate: <T>(fn: (s: ChartStore) => Promise<T>) => Promise<T>;
  rewriteLines: typeof rewriteCollectionLines;
  setlists: readonly Setlist[]; uid: string;
  publisherSlug?: string; takenChartIds?: ReadonlySet<string>;
}
export interface ContentsEditSaved { collection: StoredCollection; before: readonly CollectionEntry[]; moves: readonly EntryMove[]; failedSetlists: string[] }
export function saveContentsEdit(target: ContentsEditTarget, songs: readonly ContentsEditSong[], deps: ContentsEditDeps): Promise<ContentsEditSaved>;
export function rewriteMovedLines(collectionId: string, before: readonly CollectionEntry[], moves: readonly EntryMove[],
  setlistIds: readonly string[], rewriteLines: typeof rewriteCollectionLines): Promise<string[]>;   // the ids that failed
// components/EditSongsDialog.tsx
export function EditSongsDialog(props: { chart: SongSummary; pdfUrl: string; takenChartIds: ReadonlySet<string>; onClose: () => void; onSaved: () => void }): JSX.Element;
// PDFViewer: onEditSongs?: () => void
```

Copy added: `editSongs`: "Edit songs in this PDF"; under `editor`: `splitNote`: "Saving turns this PDF into its songs. It will no longer open as one chart."; `splitWarning`: `{ "one": "1 setlist line opens this PDF as one chart. After you save, it will show as missing.", "many": "{count} setlist lines open this PDF as one chart. After you save, they will show as missing." }`; `saveFailed`: "Couldn't save the songs: {reason}"; `linesNotUpdated`: `{ "one": "The songs are saved. 1 setlist could not be updated.", "many": "The songs are saved. {count} setlists could not be updated." }`; `retryLines`: "Try again"; `close`: "Close"; `saved`: "Songs saved. Find them in Browse."

- [ ] **Step 1: Write the failing tests.**
  - `offersEditSongs`: true for a song of a collection (`pdf_pages` and `collection_entry_id` set) and for an uploaded one-chart PDF; false for a song of a collection with no `collection_entry_id`, for a row that is not an uploaded PDF, for `undefined`, while `following`, and when not `connected`.
  - `showsEditSongsRow` (in `pdfViewerLogic.test.ts`): `(true, undefined, 6)` true; `(true, undefined, 1)` false; `(true, undefined, 0)` false (not loaded yet); `(true, { first: 3, last: 3 }, 1)` true (a song of a PDF with many songs, whatever its length); `(false, undefined, 6)` false.
  - `contentsEditSave.test.ts`, with an `InMemoryChartStore` holding the Task 2 collection and fake setlists: (i) saving `e2` "Wave" moved from 7-12 to 8-12 returns `moves` of that one entry, calls `rewriteLines` once, for the one setlist of `uid` that has a Wave line, with `before` as it was, and `failedSetlists: []`; (ii) a save that moves nothing calls `rewriteLines` never; (iii) the store call rejects: `rewriteLines` is never called and the rejection is the store's; (iv) `rewriteLines` rejects for one of two setlists: the save resolves with that id in `failedSetlists` and the collection saved; `rewriteMovedLines` with those ids calls only `rewriteLines`, never the store; (v) target `chart`: calls `splitPdfIntoCollection(chartId, songs, { publisherSlug, takenChartIds, pages })`, returns `before: []`, `moves: []`, and never `rewriteLines`.
  - `EditSongsDialog.test.tsx` (`ContentsEditorDialog` mocked to a stub exposing its props; an `InMemoryChartStore` through the test storage provider): for a song of a collection it passes the collection's title, one seed per entry and `doneLabel` "Save songs"; for a one-chart PDF, no seeds, and the notice holds the split note, plus "2 setlist lines open this PDF as one chart. After you save, they will show as missing." when the owner's setlists hold two such lines (none when zero); done saves and calls `onSaved` once; a rejected store save keeps the editor open with "Couldn't save the songs: …" and `onSaved` not called; a failed line rewrite shows "The songs are saved. 1 setlist could not be updated." with "Try again" (which calls the rewrite for that setlist only) and "Close" (which calls `onSaved`); `busy` is true while the save runs.
  - `PDFViewer.editSongs.test.tsx` (mocks as `PDFViewer.pageRange.test.tsx`, the mocked document reporting 10 pages): with `onEditSongs`, the ⋯ menu has a button named "Edit songs in this PDF" directly after "Edit details", and clicking it closes the menu and calls the prop once; without the prop there is no such button; with the prop and a document of 1 page and no `metadata.pageRange` there is no such button.

- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/utils/contentsEditorLogic.test.ts src/components/pdfViewerLogic.test.ts src/services/contentsEditSave.test.ts src/components/EditSongsDialog.test.tsx src/components/PDFViewer.editSongs.test.tsx`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - `saveContentsEdit`, target `collection`: `after = await deps.mutate((s) => s.replaceCollectionEntries(…))`; `moves = entryMoves(before, after.entries)`; `ids = setlistsToRewrite(deps.setlists, deps.uid, collection.id, before, moves)`; `failedSetlists = await rewriteMovedLines(…)`, which runs the setlists one after another and collects, never throws.
  - `EditSongsDialog`: reads the collection with `store.listCollections()` when `chart.collection_id` is set (not found: the `saveFailed` line and no editor); maps `EditorSong` to `ContentsEditSong` (`entryId`, `title`, `first`, `last`); the split's `pages` is the `numPages` the editor hands to `onDone`.
  - `PDFViewer.tsx`: the row renders when `showsEditSongsRow(!!onEditSongs, pageRange, docPages)`; its label and accessible name are `manySongsCopy.editSongs`.
  - `App.tsx`: `editingSongs` state (a `SongSummary`); `onEditSongs` is given when `songViewer.viewer.metadata.uploaded && offersEditSongs(actionEntry, { following: isFollowing, connected: !!storage.store })`; `EditSongsDialog` gets `pdfUrl={songViewer.viewer.pdfUrl}` (the whole PDF's blob URL the viewer already holds, so nothing is downloaded again) and `onSaved={() => { setEditingSongs(null); songViewer.close(); showViewerNotice({ text: manySongsCopy.editor.saved }); }}`.

- [ ] **Step 4: Run** the same command, plus `npm --prefix <worktree>/frontend test -- src/components/PDFViewer` (every PDFViewer test file) and `src/App.editPdfDetails.test.tsx`. Expected: PASS.

- [ ] **Step 5: Gates and commit.** Message: `Web: Edit songs in this PDF, from the PDF viewer's menu.`

### Task 7: The whole path at 390 px, and the data model doc

**Files:**
- Modify: `frontend/src/test/importPdfFixtures.ts` (`IMPORT_FIXTURES.gigBook`: 6 pages, no outline, file name `Gig Book.pdf`)
- Create: `frontend/e2e/contents-editor.spec.ts`
- Modify: `docs/data-model.md`

- [ ] **Step 1: Write the spec** on the in-memory seam of `e2e/drive-upload.spec.ts` (same `beforeEach`: `e2e-drive-seed`, the `e2e.local` abort, the two catalog routes), viewport 390 x 844. One test, "a PDF with no bookmarks is marked into songs, then edited from the viewer":
  1. Import, pick `gigBook`; the one-file dialog shows "Mark the songs in this PDF"; click it.
  2. The editor opens: `expect(page.getByRole('dialog', { name: 'Songs in Gig Book' })).toBeVisible()`; the page is not wider than the screen (`document.documentElement.scrollWidth <= 390`, and the list's `scrollWidth <= clientWidth`); at most 6 canvases exist.
  3. Click "A song starts on page 2", fill "Wave"; click "A song starts on page 4", fill "Corcovado"; click "Use these songs".
  4. The list shows "2 songs marked in this PDF"; Import; Done. Browse shows headings "Wave" and "Corcovado" and no "Gig Book".
  5. Open "Wave"; ⋯ (dispatched clicks, as `openViewerVersions` does); "Edit songs in this PDF". The editor shows two titles. Click "A song starts on page 6", fill "Desafinado"; "Save songs".
  6. The viewer is closed, the notice reads "Songs saved. Find them in Browse.", and Browse shows three headings.
- [ ] **Step 2: Run** `PLAYWRIGHT_PORT=5183 npm --prefix <worktree>/frontend run test:e2e -- e2e/contents-editor.spec.ts`. Expected: PASS (it fails only if an earlier task is wrong; fix there).
- [ ] **Step 3: `docs/data-model.md`:** in the section Phase 1 added for a PDF with many songs, three short paragraphs: the song id's current form with the entry id; that a one-chart PDF can become a collection in place (same file id, `mfKind` flipped, contents file added); that a page edit rewrites the owner's own lines by entry id and nothing else.
- [ ] **Step 4:** Run the whole suite once: `npm --prefix <worktree>/frontend test`, lint, `tsc -b`. Expected: only the known failures in `CLAUDE.md`.
- [ ] **Step 5: Commit.** Message: `Web: the contents editor end to end at phone width, and the data model doc.`

### Task 8: The PR body

Not a file in the repo. The body holds: the calls made while building; "The BarStock viewer is unchanged: a BarStock chart has no pages to mark."; "When the PDF viewer moves onto `ViewerToolbar`, carry the row 'Edit songs in this PDF' with Edit details."; and these by-eye steps. Each runs on prod after merge, signed in with Drive connected, with a PDF under 20 MB that has no bookmarks and at least six pages.

1. On a phone at https://www.musicforge.org, tap Import and pick the PDF, then tap "Mark the songs in this PDF". Pass: a full-screen list of the PDF's pages, one under another, each readable enough to see a title, nothing cut off at the sides. Fail: a sideways strip, a blank screen, or pages wider than the screen.
2. At https://www.musicforge.org, in that list, tap the page where the second song starts, type its title, then do the same for two more songs and tap "Use these songs". Pass: the import list says "3 songs marked in this PDF" with one row per song and the right pages. Fail: one row for the file, or wrong page numbers.
3. At https://www.musicforge.org, tap Import in that list, then open Browse. Pass: each marked song is its own row and opens on its own first page. Fail: one row for the whole PDF, or a song that opens on page 1 of the PDF.
4. At https://www.musicforge.org, import a PDF of 300 pages or more that has no bookmarks (under 20 MB), tap "Mark the songs in this PDF" and scroll fast to the end, then type 250 in "Go to page". Pass: pages draw as they come into view, the list stays smooth and the tab does not reload. Fail: a frozen list, pages that never draw, or the tab reloading.
5. At https://www.musicforge.org, add one of the marked songs to a setlist you own, open that song, tap ⋯ then "Edit songs in this PDF", open the song's title box, change "Starts on page" by one and tap "Save songs". Then open the setlist. Pass: the viewer closed with "Songs saved. Find them in Browse.", and the setlist line opens the song on its new first page. Fail: the line shows as missing, or opens the old page.
6. At https://www.musicforge.org, import a PDF with several songs as one chart (the ordinary one-file dialog, Add), open it, tap ⋯ then "Edit songs in this PDF", mark two songs and save. Pass: before saving the editor says the PDF will no longer open as one chart; afterwards Browse has the two songs and no row for the whole PDF, and the file in Drive is the same one file. Fail: the PDF was uploaded again, or the old row is still there.
7. At https://www.musicforge.org, open a chart that is not a PDF you uploaded (any catalog song, and one text chart). Pass: its ⋯ menu has no "Edit songs in this PDF". Fail: the row shows.

---

## Out of scope

The text guesser that pre-fills this editor; the larger size limit, the Drive range-read spike and the resumable upload; a PDF with bookmarks out; chord text. Also not here: an "ends on page" control in the editor (the import list's To page box covers it at import); turning a PDF with many songs back into one chart; rewriting anything but setlist lines when a song's pages move.

## Calls made writing this plan

Each is a choice the spec and the rulings left open, with what it costs if wrong; Nico can overrule any.

1. **Old and new entries are matched by entry id.** The contents file has had a stable per-entry key since Phase 1 (`e1`, `e2`, …), and since 2026-12-07 the song id carries it. A line in the older plain form is matched by its pages, then its title, then the lowest entry id. Cost if wrong: a plain-form line on a page two songs share follows the wrong one of the two.
2. **To move a song's start the person edits "Starts on page" in its title box;** removing a mark and tapping another page makes a new song with a new entry id and chart id. Cost: someone who fixes a start by remove-and-retap breaks every line to that song, with only the "will be removed" warning to tell them.
3. **A song already in the contents file keeps its stored pages unless the edit changes what bounds it** (its own start or the next start). Phase 1 lets ranges be typed by hand and a deleted song leaves a gap, so recomputing every range on every save would move songs the person never touched and change their ids. Cost: a hand-set last page is silently replaced by the rule the first time a neighbour moves.
4. **Removing a mark gives its pages to the song before it** (the bookmark rule), unlike Delete in the viewer, which leaves a gap. Cost: the previous song grows by pages that are not its music.
5. **Pages before the first mark belong to no song,** and there is no "ends on page" control: a song runs to the next start or the end. Cost: trailing pages (an index, an advert) ride with the last song; at import the To page box can cut them, later nothing can.
6. **A typed title is not split for a key** ("Wave - D" stays the title). Bookmarks are split because Eric's engine writes them that way; a person typing is not that engine. Cost: no key label on marked songs until Edit details sets one.
7. **One marked song is enough** to make a PDF with many songs (bookmarks need two). It lets a person skip a cover page. Cost: a one-song collection where a plain chart would have done; it cannot be turned back.
8. **"Edit songs in this PDF" is offered on every uploaded PDF of two or more pages and on every song of a PDF with many songs,** bookmarks or not. Nothing stored says whether a PDF had an outline, and a collection read from bookmarks is the one "whose entries need fixing". Cost: the row shows on ordinary two-page charts where it is noise.
9. **Splitting a one-chart PDF happens in place:** the same Drive file, its `mfKind` changed to `collection` and its chart id, key, composer and written-for tags cleared; written-for is copied to each song, composer and key are dropped. Nothing is uploaded again. Cost: the chart's own chart id is retired, so anything that named the whole PDF by it stops resolving; there is no way back in the app.
10. **Lines that opened the PDF as one chart are not rewritten when it is split;** the editor counts them and says they will show as missing before the save. The other choice was to point them at the first song. Cost: the owner re-adds those lines by hand.
11. **Only setlists the person owns are rewritten, book-bound ones included,** and only the line's `songID` and `pdfPages`; its title, chart id and rendition are left. Cost: a retitle in the editor leaves the old title on the line, as Edit details does today.
12. **The contents file is written first, the lines second, and a failed line rewrite is reported with a retry that lasts while the dialog is open.** Nothing remembers the pending rewrite across a reload. Cost: a person who closes after a failure keeps lines that, without a chart id, show as missing.
13. **Nothing else keyed by song id is rewritten:** the pinned version, per-song preferences, song notes, history entries, an open Groove Sync share. The notes and preferences fall back to the title (read from their code comments, not traced end to end). Cost: after a page edit a pinned version is forgotten and a history row no longer opens that song.
14. **After a save from the viewer the viewer closes** with "Songs saved. Find them in Browse." Reopening the song in place needs the re-listed shelf row and, after a split, there is no one song to reopen. Cost: one extra tap to get back to the song.
15. **A single picked PDF reaches the editor through the one-file dialog,** which gets the same button and hands the file to the import list with the editor opening by itself. The ruling names only the import list, which a single no-outline PDF never reaches today. Cost: one more control in the one-file dialog.
16. **The button is not offered on a 1-page PDF,** at import or in the viewer. A Browse row carries no page count for a one-chart PDF, so in the viewer the row waits for the document to load. Cost: none known.
17. **A new song added to an existing PDF takes the written-for of the PDF's first song** and no key; its chart id is minted where the account has a publisher name. Cost: wrong written-for in a PDF whose songs differ, fixed in Edit details.
18. **Thumbnails are one column at every width, at most 360 px wide, drawn only near the viewport, with a "Go to page" box.** No grid on a wide screen. Cost: a long scroll on a desktop for a 400-page PDF.
19. **A song whose first page is not in the PDF gets no mark and is removed on save,** counted in the "will be removed" line. Cost: none known; such a song already shows "This song's pages are not in the PDF."
20. **The e2e spec runs on the in-memory store,** so the Drive half-failures are covered by unit tests on the fake Drive client only, and the setlist rewrite by unit tests on the fake Firestore only. Cost: a Drive or Firestore behaviour the fakes do not model is found by eye.
