# Chart import Phase 4: PDFs with many songs, Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person imports one PDF that holds many songs and has an outline (bookmarks), inside today's 20 MB limit, and each song becomes its own chart: in Browse, in the viewer (its pages only), on a setlist line and in a Groove Sync share.

**Architecture:** The PDF is uploaded once to the person's Drive, whole, tagged `mfKind: 'collection'`; beside it a small JSON contents file (`mfKind: 'collectionContents'`) lists the songs, each with an entry id, a chart id where the account has a publisher name, title, labels and a page range. The shelf turns each entry into a `pdf-upload` row whose `pdf_file_id` is the PDF and whose song id is `drv:<file id>#p<first>-<last>`; the viewer opens the PDF's bytes and shows only that range. Everything is read and written on the device; no byte reaches our server.

**Tech Stack:** React 19 + TypeScript, Vitest, `pdfjs-dist` 5.4.296 (`getOutline`, `getDestination`, `getPageIndex`), `react-pdf` 10.2.0, Google Drive v3 with `drive.file` scope.

**Spec:** `docs/superpowers/specs/2026-11-30-chart-import-design.md`, section "Books" and the rulings of 2026-12-05 at its end. Read with it: `docs/user-held-data.md` (bytes live with the user), `docs/decisions.md` 2026-11-30 (a setlist line is one rendition of one chart) and the seven 2026-12-05 lines.

Platform: **Web** only. No Backend work. The PR title starts "Web:".

## Global Constraints

- Charts never touch our server: the PDF and its contents file live in the person's Drive; reading the outline happens on the device (`docs/user-held-data.md`).
- Size: Phase 1 keeps `PDF_UPLOAD_MAX_BYTES = 20 * 1024 * 1024` (`frontend/src/storage/driveTypes.ts`) for a PDF with many songs too; the same one-request multipart upload. No resumable upload in Phase 1.
- Naming (ruling 4): the product noun is "a PDF with many songs". "Book" is a published setlist and already names `bookBound` setlists in code (`frontend/src/types/app.ts`); no new identifier, tag value, copy string or test name uses "book" for the imported thing. Code says "collection". The one exception is the ruled offer text, copied verbatim: "Also make a setlist in the book's order".
- Identity (ruling 3): a setlist line or Groove Sync share of an entry stores the entry's chart id (when it has one), the PDF's hash and the entry's page range. The hash alone never names an entry.
- Import list (ruling 5): every entry included by default; only title and pages editable per entry; one switch per file, "Import as one chart", collapses the file to a single chart (today's PDF row).
- Key label (ruling 7): an entry's key label is the key on the page, through the same `pdfRowKeyLabel` and `searchRowKeyText` every PDF row uses. Another lane is changing those two functions now; this plan calls them and does not edit them.
- A setlist line is one rendition of one chart (`docs/decisions.md` 2026-11-30): an entry is a chart; two entries of one title are two charts.
- Pure logic lives in `*Logic.ts` / `*Helpers.ts` with unit tests; components are thin shells. Reader-facing strings live in `frontend/src/content/*.json`, never in a component or a logic file's literals (new file: `frontend/src/content/manySongsPdf.json`).
- Gates per task: `npm test -- <files>` from `frontend/`, then before each commit `npm run lint` and `npx tsc -b` from `frontend/`. Never run vitest or tsc from the repo root (it breaks the `@/` alias).
- e2e, where a task adds one: headless Edge (`channel: 'msedge'`), port 5180, never 5173. Phase 1 adds no e2e spec (every flow needs a connected Drive); the by-eye steps in Task 14 cover it.
- The PDF viewer and the BarStock viewer share UX patterns: this plan changes only the PDF viewer. The BarStock viewer gets no page ranges (it lays out its own pages from text); nothing in it changes, and the plan says so in the PR body.
- No `cd` in any shell command: absolute paths and `git -C`.

## Review Focus

1. **Delete on an entry must never trash the whole PDF.** Today `viewerDeletePlan` takes `driveFileIdOf(songID)`, which for `drv:<pdf>#p3-5` is the PDF's id, so Delete on one song would trash all 400. Task 13 adds the entry branch and pins it.
2. **Edit details on an entry must never rename the PDF.** `App.tsx` offers Edit details for any `isUploadedPdfSong` row and the dialog calls `updatePdfDetails(<pdf id>)`. Task 13 routes an entry to the contents file and pins it.
3. **A match by bytes must also match the page range.** `standInFor` (setlists) and `pdfByHash` (Groove Sync) pick the first shelf row with the same `chart_sha256`; every entry of one PDF shares it, so every song would open song 1. Tasks 7 and 8 pin the range match.
4. **Bundle export must not ship the whole PDF for one entry.** `rowDriveFileId` resolves an entry to the PDF's file id with `bundleBytes` true. Task 7 makes it leave entries out, as the spec's Risks section says.
5. **A half-saved import leaves nothing behind.** The PDF uploads, then its contents file fails: the PDF is trashed and the row fails (Task 5). A contents file that does not parse on a later listing skips that one PDF with a warning and the rest of the shelf loads (Task 5).

---

## File map

Created:
- `frontend/src/utils/pdfOutlineLogic.ts` (+ test): outline tree to entries; bookmark key suffix.
- `frontend/src/storage/collectionLogic.ts` (+ test): the contents file's JSON form.
- `frontend/src/utils/collectionSetlistLogic.ts` (+ test): setlist items in the PDF's order.
- `frontend/src/content/manySongsPdf.json`: every new string.

Modified (main ones): `types/chartRef.ts`, `utils/chartHolding.ts`, `services/pdfImportReading.ts`, `services/importGuess.ts`, `test/importPdfFixtures.ts`, `storage/driveTypes.ts`, `storage/driveFileLogic.ts`, `storage/chartStore.ts`, `storage/driveChartStore.ts`, `storage/catalogMergeLogic.ts`, `types/catalog.ts`, `hooks/useCatalog.ts`, `utils/songVersionsLogic.ts`, `utils/chartRowPointer.ts`, `types/setlist.ts`, `services/setlistFirestoreService.ts`, `components/browseSetlistLogic.ts`, `utils/standInLogic.ts`, `components/setlistRowLogic.ts`, `utils/bundleExport.ts`, `services/grooveSyncService.ts`, `utils/grooveSyncHelpers.ts`, `utils/grooveSyncFollowerLogic.ts`, `utils/grooveSyncLeaderSongLogic.ts`, `utils/importReviewLogic.ts`, `utils/importQueueLogic.ts`, `hooks/useImportQueue.ts`, `components/ImportPdfsDialog.tsx`, `components/AddChartDialog.tsx`, `types/app.ts`, `hooks/useSongViewer.ts`, `components/pdfViewerLogic.ts`, `components/PDFViewer.tsx`, `components/print/renderPdfPages.ts`, `components/print/usePdfPrint.tsx`, `utils/viewerDeleteLogic.ts`, `App.tsx`, `components/EditPdfDetailsDialog.tsx`, `docs/data-model.md`. All paths under `frontend/src/` unless they start with `docs/`.

---

## Phase 1: a PDF with an outline, inside 20 MB

### Task 1: Page ranges in the chart reference

**Files:**
- Modify: `frontend/src/types/chartRef.ts`
- Modify: `frontend/src/utils/chartHolding.ts` (`findShelfEntry`, case `'drive'`)
- Test: `frontend/src/types/chartRef.test.ts`, `frontend/src/utils/chartHolding.test.ts`

**Interfaces:**
- Produces, in `chartRef.ts` (it owns every parse and build of a `drv:` id):
  - `export interface PageRange { first: number; last: number }` (1-based, inclusive, `first <= last`)
  - `export function formatPageRange(r: PageRange): string` → `"12-13"`, `"7-7"`
  - `export function parsePageRange(text: string | null | undefined): PageRange | null`
  - `export function collectionEntrySongId(fileId: string, r: PageRange): string` → `drv:<fileId>#p<first>-<last>`
  - `export function pageRangeOfSongId(songID: string | null | undefined): PageRange | null`
  - `ChartRef`'s drive member becomes `{ kind: 'drive'; fileId: string; title: string; pages?: PageRange }`; `refFromRow` sets `pages` from the song id.

- [ ] **Step 1: Write the failing tests** in `chartRef.test.ts`:

```ts
describe('page ranges', () => {
  it('formats and parses', () => {
    expect(formatPageRange({ first: 12, last: 13 })).toBe('12-13');
    expect(parsePageRange('12-13')).toEqual({ first: 12, last: 13 });
    expect(parsePageRange('7-7')).toEqual({ first: 7, last: 7 });
    for (const bad of ['13-12', '0-3', 'p1-2', '1-', '', null, undefined, '1.5-2']) expect(parsePageRange(bad)).toBeNull();
  });
  it('builds and reads an entry song id', () => {
    expect(collectionEntrySongId('abc', { first: 3, last: 5 })).toBe('drv:abc#p3-5');
    expect(pageRangeOfSongId('drv:abc#p3-5')).toEqual({ first: 3, last: 5 });
    expect(driveFileIdOf('drv:abc#p3-5')).toBe('abc');
    for (const id of ['drv:abc#Wave', 'drv:abc', 'id-1', 'drv:abc#p3-5x', 'drv:abc#p5-3', null]) expect(pageRangeOfSongId(id)).toBeNull();
  });
  it('a row naming an entry gives a drive ref with its pages; a legacy rendition id does not', () => {
    expect(refFromRow({ songTitle: 'Wave', songID: 'drv:abc#p3-5' })).toEqual({ kind: 'drive', fileId: 'abc', title: 'Wave', pages: { first: 3, last: 5 } });
    expect(refFromRow({ songTitle: 'Wave', songID: 'drv:abc#Wave' })).toEqual({ kind: 'drive', fileId: 'abc', title: 'Wave' });
  });
});
```

and in `chartHolding.test.ts`, with a shelf of three `pdf-upload` rows on file `abc`: `drv:abc#p1-2` "Autumn Leaves", `drv:abc#p3-5` "Wave", `drv:abc#p6-6` "Wave":

```ts
it('a drive ref with pages finds that entry and no other', () => {
  expect(findShelfEntry({ kind: 'drive', fileId: 'abc', title: 'Wave', pages: { first: 6, last: 6 } }, shelf)?.song_id).toBe('drv:abc#p6-6');
  expect(findShelfEntry({ kind: 'drive', fileId: 'abc', title: 'Wave', pages: { first: 7, last: 8 } }, shelf)).toBeUndefined();
});
```

- [ ] **Step 2: Run** `npm test -- src/types/chartRef.test.ts src/utils/chartHolding.test.ts` from `frontend/`. Expected: FAIL (the new exports do not exist).

- [ ] **Step 3: Implement** the five functions and the `pages` field. `parsePageRange` accepts only `^([1-9]\d*)-([1-9]\d*)$` with first <= last. `pageRangeOfSongId` reads the part after the `#` of a `drv:` id and accepts only `p` followed by a valid range. In `findShelfEntry` case `'drive'`, when `ref.pages` is set, return the row whose `song_id` equals `collectionEntrySongId(ref.fileId, ref.pages)` and nothing else (no title fallback: another range is another chart). Leave every other branch as it is.

- [ ] **Step 4: Run** the same command. Expected: PASS, and the rest of both files still passes.

- [ ] **Step 5: Gates and commit.** `npm run lint`, `npx tsc -b`, then:

```bash
git add frontend/src/types/chartRef.ts frontend/src/types/chartRef.test.ts frontend/src/utils/chartHolding.ts frontend/src/utils/chartHolding.test.ts
git commit -m "Web: a page range in a Drive song id, read by the chart resolver."
```

### Task 2: From an outline to entries

**Files:**
- Create: `frontend/src/utils/pdfOutlineLogic.ts`
- Test: `frontend/src/utils/pdfOutlineLogic.test.ts`

**Interfaces:**
- Consumes: `pageKeyChoice` from `frontend/src/utils/pdfDetailsLogic.ts`.
- Produces:
  - `export interface OutlineNode { title: string; page: number | null; children: OutlineNode[] }` (page 1-based; null when the destination could not be resolved)
  - `export interface OutlineEntry { title: string; first: number; last: number; pageKey: string }` (`pageKey` a `PAGE_KEY_CHOICES` entry or `''`)
  - `export function entriesFromOutline(nodes: readonly OutlineNode[], numPages: number): { entries: OutlineEntry[]; dropped: number }`
  - `export function splitBookmarkKey(title: string): { title: string; pageKey: string }`
  - `export const COLLECTION_MIN_ENTRIES = 2`

- [ ] **Step 1: Write the failing tests:**

```ts
const leaf = (title: string, page: number | null): OutlineNode => ({ title, page, children: [] });

it('takes the leaves in page order; each runs to the page before the next one starts', () => {
  const nodes = [
    { title: 'A', page: 1, children: [leaf('All of Me', 2), leaf('Autumn Leaves', 4)] },
    leaf('Blue Bossa', 4),
    leaf('Wave', 7),
  ];
  expect(entriesFromOutline(nodes, 12)).toEqual({ dropped: 0, entries: [
    { title: 'All of Me', first: 2, last: 3, pageKey: '' },
    { title: 'Autumn Leaves', first: 4, last: 4, pageKey: '' },   // the next starts on the same page
    { title: 'Blue Bossa', first: 4, last: 6, pageKey: '' },
    { title: 'Wave', first: 7, last: 12, pageKey: '' },           // the last runs to the end
  ] });
});
it('drops unresolved, out-of-range and blank leaves and counts them', () => {
  expect(entriesFromOutline([leaf('X', null), leaf('Y', 13), leaf('  ', 2), leaf('Z', 3)], 12))
    .toEqual({ dropped: 3, entries: [{ title: 'Z', first: 3, last: 12, pageKey: '' }] });
});
it('sorts by start page, keeping outline order on a tie', () => {
  expect(entriesFromOutline([leaf('Late', 9), leaf('Early', 2), leaf('Early 2', 2)], 10).entries.map((e) => e.title))
    .toEqual(['Early', 'Early 2', 'Late']);
});
it('collapses whitespace in titles', () => {
  expect(entriesFromOutline([leaf('  Body  and\tSoul ', 1)], 1).entries[0].title).toBe('Body and Soul');
});
it('reads a key written at the end of a bookmark, as Eric writes them', () => {
  expect(splitBookmarkKey('All of Me - C')).toEqual({ title: 'All of Me', pageKey: 'c' });
  expect(splitBookmarkKey('Autumn Leaves - Gm')).toEqual({ title: 'Autumn Leaves', pageKey: 'gm' });
  expect(splitBookmarkKey('Blue Bossa - Cm')).toEqual({ title: 'Blue Bossa', pageKey: 'cm' });
  expect(splitBookmarkKey('Stella - Bb')).toEqual({ title: 'Stella', pageKey: 'bf' });
  expect(splitBookmarkKey('Song - Fs')).toEqual({ title: 'Song', pageKey: 'gf' });
  expect(splitBookmarkKey('Take Five - Ebm')).toEqual({ title: 'Take Five', pageKey: 'efm' });
  expect(splitBookmarkKey('Rhythm-a-Ning')).toEqual({ title: 'Rhythm-a-Ning', pageKey: '' });
  expect(splitBookmarkKey('Opus - One')).toEqual({ title: 'Opus - One', pageKey: '' });
});
it('entries carry the bookmark key', () => {
  expect(entriesFromOutline([leaf('Wave - D', 1)], 3).entries[0]).toEqual({ title: 'Wave', first: 1, last: 3, pageKey: 'd' });
});
it('handles 400 leaves', () => {
  const nodes = Array.from({ length: 400 }, (_, i) => leaf(`Song ${i + 1}`, i + 1));
  const { entries } = entriesFromOutline(nodes, 400);
  expect(entries).toHaveLength(400);
  expect(entries[399]).toEqual({ title: 'Song 400', first: 400, last: 400, pageKey: '' });
});
```

- [ ] **Step 2: Run** `npm test -- src/utils/pdfOutlineLogic.test.ts`. Expected: FAIL (module missing).

- [ ] **Step 3: Implement.** Leaves are nodes with no children, collected depth-first in outline order; a parent with children is a section and gives no entry. A leaf is dropped (and counted) when its page is null, outside `1..numPages`, or its title is blank after trimming. Stable sort by page. `last` is `next.first - 1` when the next entry starts on a later page, `first` when it starts on the same page, `numPages` for the last. `splitBookmarkKey` matches ` - ` then `^[A-G](b|s|#)?m?$` at the end of the title, maps the letter to lower case, `b` to `f`, `s` or `#` to `s`, keeps `m`, and passes the result through `pageKeyChoice`; anything else returns the title unchanged and `pageKey: ''`.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Gates and commit.**

```bash
git add frontend/src/utils/pdfOutlineLogic.ts frontend/src/utils/pdfOutlineLogic.test.ts
git commit -m "Web: a PDF's outline read into songs with page ranges."
```

### Task 3: Reading the outline on the device

**Files:**
- Modify: `frontend/src/test/importPdfFixtures.ts` (an `outline` option and a `manySongs` fixture)
- Modify: `frontend/src/services/pdfImportReading.ts`
- Modify: `frontend/src/services/importGuess.ts`
- Test: `frontend/src/services/pdfImportReading.test.ts`, `frontend/src/services/importGuess.test.ts`

**Interfaces:**
- Consumes: `OutlineNode` (Task 2).
- Produces:
  - `PdfReading` gains `outline: OutlineNode[] | null` (null: the PDF has no outline, or it could not be read).
  - `ImportPdfDoc` gains optional `getOutline?(): Promise<RawOutlineItem[] | null>`, `getDestination?(id: string): Promise<unknown[] | null>`, `getPageIndex?(ref: unknown): Promise<number>`, where `export interface RawOutlineItem { title: string; dest: string | unknown[] | null; items: RawOutlineItem[] }`.
  - `ReadResult` (importGuess) gains `outline: OutlineNode[] | null`.
  - `fixturePdf(opts)` gains `outline?: readonly FixtureOutlineItem[]` with `export interface FixtureOutlineItem { title: string; page: number; children?: readonly FixtureOutlineItem[] }`; `IMPORT_FIXTURES.manySongs`: 12 pages, file name `Standards Vol 1.pdf`, outline `[{ title: 'A', page: 2, children: [{ title: 'All of Me - C', page: 2 }, { title: 'Autumn Leaves - Gm', page: 4 }] }, { title: 'Blue Bossa', page: 4 }, { title: 'Wave', page: 7 }]`.

- [ ] **Step 1: Write the failing tests** in `pdfImportReading.test.ts`:

```ts
it('reads the outline of a PDF with many songs, pages resolved', async () => {
  const reading = await read('manySongs');
  expect(reading.pages).toBe(12);
  expect(reading.outline).toEqual([
    { title: 'A', page: 2, children: [
      { title: 'All of Me - C', page: 2, children: [] },
      { title: 'Autumn Leaves - Gm', page: 4, children: [] },
    ] },
    { title: 'Blue Bossa', page: 4, children: [] },
    { title: 'Wave', page: 7, children: [] },
  ]);
});
it('a PDF with no outline reads null', async () => {
  expect((await read('stLouisBlues')).outline).toBeNull();
});
it('resolves a named destination and leaves an unresolvable one null', async () => {
  // A fake ImportPdfDoc, as the file's other fake-doc tests build one:
  // getOutline → [{ title: 'Named', dest: 'd1', items: [] }, { title: 'Broken', dest: [{ num: 9 }], items: [] }]
  // getDestination('d1') → [{ num: 5 }]; getPageIndex({ num: 5 }) → 2; getPageIndex({ num: 9 }) rejects.
  expect(reading.outline).toEqual([
    { title: 'Named', page: 3, children: [] },
    { title: 'Broken', page: null, children: [] },
  ]);
});
it('a doc without getOutline reads null, and a timed-out read reads null', async () => { /* both paths */ });
```

and in `importGuess.test.ts`: `readAndGuess` passes the reader's `outline` through unchanged (a fake `read` returning a two-node outline).

- [ ] **Step 2: Run** `npm test -- src/services/pdfImportReading.test.ts src/services/importGuess.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** In `fixturePdf`, when `outline` is given, write an `/Outlines` dictionary in the catalog and one outline item object per node (`/Title`, `/Parent`, `/Prev`, `/Next`, `/First`, `/Last`, `/Count`, `/Dest [ <page object> 0 R /Fit ]`), numbering the objects after the pages; titles ASCII only. In `pdfImportReading.ts`, after the metadata read, call `readOutline(doc)`: none of the three methods, or `getOutline` resolving null or empty, gives null. A string `dest` goes through `getDestination`; an array's first element is passed to `getPageIndex` (result + 1), or used as a 0-based index when it is a number. Any failure on one node gives that node `page: null` and the rest go on. Read at most 2000 nodes; past that, the rest are left out. The outline read lives inside the existing timeout; a timed-out read returns `outline: null`. `readAndGuess` returns the reading's `outline`.

- [ ] **Step 4: Run** the same command. Expected: PASS, the file's existing cases too.

- [ ] **Step 5: Gates and commit.**

```bash
git add frontend/src/test/importPdfFixtures.ts frontend/src/services/pdfImportReading.ts frontend/src/services/pdfImportReading.test.ts frontend/src/services/importGuess.ts frontend/src/services/importGuess.test.ts
git commit -m "Web: import reads a PDF's outline on the device."
```

### Task 4: The contents file and the Drive tags

**Files:**
- Create: `frontend/src/storage/collectionLogic.ts`
- Modify: `frontend/src/storage/driveTypes.ts`, `frontend/src/storage/driveFileLogic.ts`
- Test: `frontend/src/storage/collectionLogic.test.ts`, `frontend/src/storage/driveFileLogic.test.ts`

**Interfaces:**
- Produces, in `driveTypes.ts`:
  - `StoredKind` becomes `'chart' | 'draft' | 'collection' | 'collectionContents'`.
  - `export interface CollectionEntry { id: string; title: string; first: number; last: number; chartId?: string; composer?: string; key?: string; writtenFor?: WrittenFor }` (`id` is `e1`, `e2`, … unique in its PDF and never reused; `key` concert, API form, as `StoredChart.defaultKey`)
  - `export interface StoredCollection { id: string; title: string; sha256?: string; pages?: number; contentsId: string; entries: CollectionEntry[]; nextEntry: number; updatedAt: string; createdAt: string }`
- Produces, in `collectionLogic.ts`:
  - `export const CONTENTS_FORMAT = 'musicforge.pdfContents'` and `export const CONTENTS_VERSION = 1`
  - `export function serializeContents(c: Pick<StoredCollection, 'sha256' | 'pages' | 'entries' | 'nextEntry'>): string`
  - `export function parseContents(text: string): Pick<StoredCollection, 'sha256' | 'pages' | 'entries' | 'nextEntry'> | null`
  - `export function entryIds(nextEntry: number, count: number): { ids: string[]; nextEntry: number }`
- Produces, in `driveFileLogic.ts`:
  - `export function collectionAppProperties(title: string, input: { sha256?: string; pages?: number }): Record<string, string>` → `{ mfKind: 'collection', mfFormat: 'pdf-upload', mfTitle, mfSha256?, mfPages? }`
  - `export function contentsAppProperties(collectionId: string): Record<string, string>` → `{ mfKind: 'collectionContents', mfCollectionOf: collectionId }`
  - `export function contentsFileName(title: string): string` → `<safe title>.contents.json`
  - `export function metaToCollectionHead(meta: DriveFileMeta): Omit<StoredCollection, 'contentsId' | 'entries' | 'nextEntry'> | null`
  - `export function contentsOf(meta: DriveFileMeta): { id: string; collectionId: string; updatedAt: string } | null`

The contents JSON, version 1:

```json
{ "format": "musicforge.pdfContents", "version": 1, "pdfSha256": "<hex>", "pages": 12, "nextEntry": 5,
  "entries": [ { "id": "e1", "title": "All of Me", "first": 2, "last": 3, "chartId": "nico/all-of-me", "key": "c", "writtenFor": "Bb" } ] }
```

- [ ] **Step 1: Write the failing tests.** In `collectionLogic.test.ts`: a round trip of two entries through `serializeContents` and `parseContents` is equal; `parseContents` returns null for `'not json'`, for `{"format":"other","version":1}` and for version `2`; drops an entry with a blank title, one with `first > last`, one with `first < 1`, one whose id repeats an earlier entry's, and one with a `writtenFor` outside `C`, `Bb`, `Eb`, `bass` (the field alone is dropped there, the entry kept); a missing `nextEntry` reads as one more than the highest `eN` id; `entryIds(5, 3)` gives `{ ids: ['e5', 'e6', 'e7'], nextEntry: 8 }`. In `driveFileLogic.test.ts`: `collectionAppProperties('Standards Vol 1', { sha256: 'h', pages: 12 })` equals `{ mfKind: 'collection', mfFormat: 'pdf-upload', mfTitle: 'Standards Vol 1', mfSha256: 'h', mfPages: '12' }`; `metaToChart` of a file with those tags is null (a collection never lists as a chart); `metaToCollectionHead` of a chart's meta is null; `contentsFileName('A/B')` is `'A-B.contents.json'`; `contentsOf` reads `mfCollectionOf`.

- [ ] **Step 2: Run** `npm test -- src/storage/collectionLogic.test.ts src/storage/driveFileLogic.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** as specified. `safeName` in `driveFileLogic.ts` is reused, not copied. `mfTitle` goes through `fitAppPropertyValue`.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Gates and commit.**

```bash
git add frontend/src/storage/collectionLogic.ts frontend/src/storage/collectionLogic.test.ts frontend/src/storage/driveTypes.ts frontend/src/storage/driveFileLogic.ts frontend/src/storage/driveFileLogic.test.ts
git commit -m "Web: the contents file of a PDF with many songs, and its Drive tags."
```

### Task 5: Saving, listing, editing and deleting a collection in both stores

**Files:**
- Modify: `frontend/src/storage/chartStore.ts` (interface, `InMemoryChartStore`, `DuplicateCollectionError`)
- Modify: `frontend/src/storage/driveChartStore.ts`
- Test: `frontend/src/storage/chartStore.test.ts`, `frontend/src/storage/driveChartStore.test.ts`

**Interfaces:**
- Consumes: Task 4's types and functions; `mintChartId`, `isCanonicalChartId` (`utils/bundleManifest.ts`).
- Produces on `ChartStore`:

```ts
export interface CollectionSaveInput {
  title: string;
  file: Blob;
  sha256?: string;
  pages?: number;
  writtenFor: WrittenFor;
  entries: readonly { title: string; first: number; last: number; key?: string }[]; // key: concert, API form
  publisherSlug?: string;
  takenChartIds?: ReadonlySet<string>;
}
listCollections(): Promise<StoredCollection[]>;
saveCollection(input: CollectionSaveInput): Promise<StoredCollection>;
updateCollectionEntry(collectionId: string, entryId: string, details: PdfDetails & { title: string }): Promise<StoredCollection>;
removeCollectionEntry(collectionId: string, entryId: string): Promise<StoredCollection | null>; // null: that was the last entry and the PDF is gone
deleteCollection(collectionId: string): Promise<void>;
export class DuplicateCollectionError extends Error {} // name 'DuplicateCollectionError'
```

- [ ] **Step 1: Write the failing tests** (the same cases against `InMemoryChartStore` in `chartStore.test.ts` and against the fake Drive client already used in `driveChartStore.test.ts`):
  - saving two entries "All of Me" (2-3, key `c`) and "Wave" (7-12) with `writtenFor: 'Bb'`, `publisherSlug: 'nico'` lists one collection with entries `e1`, `e2`, `nextEntry: 3`, both `writtenFor: 'Bb'`, chart ids `nico/all-of-me` and `nico/wave`;
  - two entries both titled "Wave" get two different chart ids, both starting `nico/wave`;
  - a chart id already in `takenChartIds`, or held by a chart or another collection's entry, is not reused;
  - no `publisherSlug`: entries have no `chartId`;
  - `listCharts()` does not include the collection;
  - saving the same `sha256` again throws `DuplicateCollectionError` and writes nothing;
  - `updateCollectionEntry(id, 'e2', { title: 'Wave (Jobim)', key: 'd', composer: 'Jobim' })` changes that entry's title, key and composer, clears its `writtenFor` (absent in the details), and leaves `first`, `last`, `chartId` and entry `e1` as they were;
  - `removeCollectionEntry(id, 'e1')` leaves one entry; removing the last returns null and `listCollections()` is empty;
  - `deleteCollection(id)` empties `listCollections()`; `getPdfBlob(id)` reads the PDF's bytes before the delete;
  - Drive only: the contents file is created with `application/json` and `contentsAppProperties(<pdf id>)`; when that create rejects, the PDF is trashed and `saveCollection` rejects with the create's error; a contents file whose text does not parse leaves that collection out of `listCollections()` (with a `console.warn`) and the other collection listed; a PDF with no contents file is left out; an unchanged contents file (same `modifiedTime`) is not downloaded again by a second `listCollections()`; a trashed collection is not listed again before Drive's index catches up (tombstones, as charts).

- [ ] **Step 2: Run** `npm test -- src/storage/chartStore.test.ts src/storage/driveChartStore.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** Chart ids: one `taken` set built from `takenChartIds`, the listed charts' ids and every listed collection's entry ids; `mintChartId(slug, entry.title, taken)` per entry in order, each added to `taken`; only when `isCanonicalChartId(\`${slug}/x\`)`, as `mintUploadChartId` does. Drive `saveCollection`: `createFile` the PDF with `collectionAppProperties` and `application/pdf`, then `createFile` the contents with `serializeContents`; on a contents failure, `trash` the PDF (a failure there is logged, not thrown) and rethrow. Drive `listCollections`: two `client.list` calls in parallel (`kindQuery(roots, 'collection')` and `kindQuery(roots, 'collectionContents')`), joined on `mfCollectionOf`, tombstones dropped, contents text cached by `(contents id, modifiedTime)` like `textFor`. Edits write the whole contents file with `client.updateContent(contentsId, json, 'application/json')`. `deleteCollection` trashes the PDF, then the contents file.

- [ ] **Step 4: Run** the same command. Expected: PASS, existing cases too.

- [ ] **Step 5: Gates and commit.**

```bash
git add frontend/src/storage/chartStore.ts frontend/src/storage/chartStore.test.ts frontend/src/storage/driveChartStore.ts frontend/src/storage/driveChartStore.test.ts
git commit -m "Web: both chart stores save, list, edit and delete a PDF with many songs."
```

### Task 6: Each entry as a row on the shelf

**Files:**
- Modify: `frontend/src/types/catalog.ts` (`SongSummary` fields, `isCollectionEntry`)
- Modify: `frontend/src/storage/catalogMergeLogic.ts`
- Modify: `frontend/src/hooks/useCatalog.ts`
- Modify: `frontend/src/utils/songVersionsLogic.ts` (`versionLine`), `frontend/src/content/manySongsPdf.json` (create)
- Test: `frontend/src/storage/catalogMergeLogic.test.ts`, `frontend/src/utils/songVersionsLogic.test.ts`, `frontend/src/hooks/useCatalog.mirror.test.tsx` (or a new `useCatalog.collections.test.tsx` beside it)

**Interfaces:**
- Consumes: `StoredCollection` (Task 4), `collectionEntrySongId`, `PageRange` (Task 1), `listCollections` (Task 5).
- Produces:
  - `SongSummary` gains `pdf_pages?: PageRange; collection_id?: string; collection_title?: string; collection_entry_id?: string`.
  - `export function isCollectionEntry(song: Pick<SongSummary, 'pdf_pages' | 'collection_id'>): boolean`
  - `export function collectionEntryToSummary(c: StoredCollection, e: CollectionEntry, uid: string): SongSummary` in `catalogMergeLogic.ts`
  - `mergeCatalog(apiSongs, driveCharts, uid, opts?: { driveWins?: boolean; collections?: readonly StoredCollection[] })`
  - `manySongsPdf.json` key `versionPages`: `{ "one": "p. {first}", "many": "pp. {first}–{last}" }`

- [ ] **Step 1: Write the failing tests:**
  - `collectionEntryToSummary` of collection `{ id: 'abc', title: 'Standards Vol 1', sha256: 'h', createdAt: 't' }` and entry `{ id: 'e2', title: 'Wave', first: 7, last: 12, chartId: 'nico/wave', key: 'd', writtenFor: 'Bb' }` equals a row with `title: 'Wave'`, `song_id: 'drv:abc#p7-12'`, `format: 'pdf-upload'`, `pdf_file_id: 'abc'`, `default_key: 'd'`, `written_for: 'Bb'`, `chart_id: 'nico/wave'`, `chart_sha256: 'h'`, `added_at: 't'`, `pdf_pages: { first: 7, last: 12 }`, `collection_id: 'abc'`, `collection_title: 'Standards Vol 1'`, `collection_entry_id: 'e2'`, `owner_id: uid`; `isUploadedPdfSong` and `isCollectionEntry` are both true for it; an entry with no key gives `default_key: ''`.
  - `mergeCatalog(api, [], 'u', { collections: [c] })` interleaves the entries into the API order by title, like Drive rows; `mergeCatalog(api, [], 'u')` still returns `api` itself.
  - `versionLine` of an entry ends with `pp. 7–12` (and `p. 7` for a one-page entry) after the key and whose word; a plain PDF row's line is unchanged.
  - `useCatalog` with a store holding one chart and one collection of two entries: `catalog` holds three Drive rows; a store whose `listCollections` rejects still shows the chart, with no Drive list error banner.

- [ ] **Step 2: Run** `npm test -- src/storage/catalogMergeLogic.test.ts src/utils/songVersionsLogic.test.ts src/hooks/useCatalog.mirror.test.tsx`. Expected: FAIL.

- [ ] **Step 3: Implement.** In `useCatalog.ts`, list collections beside `store.listCharts()` in the same effect, into a `driveCollections` state reset with `driveCharts`; a rejected `listCollections` logs a warning and sets `[]`. The mirror sync keeps receiving charts only. `versionLine` appends the pages part from the new copy file when `row.pdf_pages` is set.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Gates and commit.**

```bash
git add frontend/src/types/catalog.ts frontend/src/storage/catalogMergeLogic.ts frontend/src/storage/catalogMergeLogic.test.ts frontend/src/hooks/useCatalog.ts frontend/src/hooks/useCatalog.mirror.test.tsx frontend/src/utils/songVersionsLogic.ts frontend/src/utils/songVersionsLogic.test.ts frontend/src/content/manySongsPdf.json
git commit -m "Web: each song of a PDF with many songs is a row in Browse."
```

### Task 7: The setlist line, the stand-in and bundle export

**Files:**
- Modify: `frontend/src/types/chartRef.ts` (`RowPointer.pdfPages`), `frontend/src/types/setlist.ts` (`SetlistItem.pdfPages`, `AddSetlistItemInput.pdfPages`)
- Modify: `frontend/src/utils/chartRowPointer.ts`, `frontend/src/services/setlistFirestoreService.ts` (`buildItem`), `frontend/src/components/browseSetlistLogic.ts` (`itemsFromBrowseRows`)
- Modify: `frontend/src/utils/standInLogic.ts` (`standInFor`), `frontend/src/components/setlistRowLogic.ts` (its `standInFor` call)
- Modify: `frontend/src/utils/bundleExport.ts` (`rowDriveFileId`)
- Test: `frontend/src/utils/chartRowPointer.test.ts`, `frontend/src/components/browseSetlistLogic.test.ts`, `frontend/src/utils/standInLogic.test.ts`, `frontend/src/components/setlistRowLogic.test.ts`, `frontend/src/utils/bundleExport.test.ts`

**Interfaces:**
- Consumes: `formatPageRange`, `pageRangeOfSongId` (Task 1), `isCollectionEntry` (Task 6).
- Produces: `RowPointer.pdfPages?: string` (`formatPageRange` form); `rowPointer(fields)` accepts `pdfPages`; `rowPointerForEntry` and `rowPointerForOpenChart` write it for an entry; `standInFor(wanted: { title; sha256?; theirKey?; pages?: string | null }, shelf, ctx)`.

- [ ] **Step 1: Write the failing tests:**
  - `rowPointerForEntry(waveEntry)` equals `{ songTitle: 'Wave', songID: 'drv:abc#p7-12', chartId: 'nico/wave', pdfSha256: 'h', pdfKey: 'd', pdfPages: '7-12' }`; a plain PDF row's pointer has no `pdfPages`.
  - `itemsFromBrowseRows([waveEntry])[0].pdfPages` is `'7-12'`.
  - `standInFor({ title: 'Wave', sha256: 'h', pages: '7-12' }, shelf)` with a shelf holding entries `drv:abc#p1-6` "All of Me" and `drv:abc#p7-12` "Wave" (both `chart_sha256: 'h'`) and another reader's copy `drv:xyz#p7-12` "Wave" (same hash) returns a hash match on a `p7-12` row, never `p1-6`; `standInFor({ title: 'All of Me', sha256: 'h' })` (no pages) matches no entry by hash and falls to the song step; a plain PDF with hash `h` is matched only when `pages` is absent.
  - the setlist row path passes the row's `pdfPages` (a row `{ songTitle: 'Wave', pdfSha256: 'h', pdfPages: '7-12' }` whose own id is not held resolves to the reader's `p7-12` entry).
  - `rowDriveFileId` is null for a row naming an entry (resolved or not), so `setlistNeedsPublisher` is false for a setlist of entries only and `setlistNeedsBundle` stays true (its `drv:` id is still stripped).

- [ ] **Step 2: Run** `npm test -- src/utils/chartRowPointer.test.ts src/components/browseSetlistLogic.test.ts src/utils/standInLogic.test.ts src/components/setlistRowLogic.test.ts src/utils/bundleExport.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** `standInFor`'s hash step filters on `wanted.pages` set: rows with `pdf_pages` whose `formatPageRange` equals it; unset: rows with no `pdf_pages`. `rowDriveFileId` returns null when the resolved holding's entry `isCollectionEntry`, or when the row is not resolved and `pageRangeOfSongId(row.songID)` is not null. No Firestore rule change: setlist items have no field allow-list (`firestore.rules` checked 2026-12-05).

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Gates and commit.**

```bash
git add frontend/src/types/chartRef.ts frontend/src/types/setlist.ts frontend/src/utils/chartRowPointer.ts frontend/src/utils/chartRowPointer.test.ts frontend/src/services/setlistFirestoreService.ts frontend/src/components/browseSetlistLogic.ts frontend/src/components/browseSetlistLogic.test.ts frontend/src/utils/standInLogic.ts frontend/src/utils/standInLogic.test.ts frontend/src/components/setlistRowLogic.ts frontend/src/components/setlistRowLogic.test.ts frontend/src/utils/bundleExport.ts frontend/src/utils/bundleExport.test.ts
git commit -m "Web: a setlist line of a song in a PDF with many songs stores its page range."
```

### Task 8: The Groove Sync reference

**Files:**
- Modify: `frontend/src/services/grooveSyncService.ts` (`SharedSong.pages`, `parseSharedSong`, `serializeSharedSong`)
- Modify: `frontend/src/utils/grooveSyncHelpers.ts` (`sharedSongIdentity`)
- Modify: `frontend/src/utils/grooveSyncFollowerLogic.ts` (`pdfByHash`)
- Modify: `frontend/src/utils/grooveSyncLeaderSongLogic.ts` (`PdfLeaderView.pages`)
- Modify: `frontend/src/components/PDFViewer.tsx` (the `leaderSong` memo passes `pages`)
- Test: `frontend/src/services/grooveSyncService.test.ts`, `frontend/src/utils/grooveSyncHelpers.test.ts`, `frontend/src/utils/grooveSyncFollowerLogic.test.ts`, `frontend/src/utils/grooveSyncLeaderSongLogic.test.ts`

**Interfaces:**
- Consumes: `parsePageRange`, `formatPageRange` (Task 1); `metadata.pageRange` (the field is added here, to `PdfMetadata` in `frontend/src/types/app.ts`, if Task 12 has not added it yet; Task 12 sets it, and until then the leader sends no `pages`).
- Produces: `SharedSong.pages?: string` (`formatPageRange` form; written only for a PDF entry); `PdfLeaderView.pages?: string`.

- [ ] **Step 1: Write the failing tests:**
  - `serializeSharedSong` writes `pages: '7-12'` when set and leaves it off when not; `parseSharedSong` reads `'7-12'` and drops `'12-7'`, `7` and `'x'`.
  - `sharedSongIdentity` of two shares with the same title, same `version`, no chart id, pages `'1-6'` and `'7-12'` differ; with chart ids they also differ by pages; a share with no `pages` keeps exactly today's identity string.
  - `pdfByHash({ source: 'pdf', version: 'h', title: 'Wave', pages: '7-12' }, shelf)` picks the follower's `p7-12` entry from a shelf holding `p1-6` and `p7-12` of the same hash; with `pages` absent it never picks an entry.
  - `pdfLeaderSong({ ..., pages: '7-12' })` includes `pages: '7-12'`; the page numbers it sends are those of the view (page 1 is the entry's first page), unchanged by `pages`.

- [ ] **Step 2: Run** `npm test -- src/services/grooveSyncService.test.ts src/utils/grooveSyncHelpers.test.ts src/utils/grooveSyncFollowerLogic.test.ts src/utils/grooveSyncLeaderSongLogic.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** `sharedSongIdentity` appends `\u0000p<pages>` when `pages` is set, after today's string. In `PDFViewer.tsx`, the `leaderSong` memo passes `pages: metadata?.pageRange ? formatPageRange(metadata.pageRange) : undefined` (and lists it in the deps). No Firestore rule change: the session's `currentSong` has no field allow-list.

- [ ] **Step 4: Run** the same command, plus `npm test -- src/components/PDFViewer.grooveSyncUploaded.test.tsx`. Expected: PASS.

- [ ] **Step 5: Gates and commit.**

```bash
git add frontend/src/services/grooveSyncService.ts frontend/src/services/grooveSyncService.test.ts frontend/src/utils/grooveSyncHelpers.ts frontend/src/utils/grooveSyncHelpers.test.ts frontend/src/utils/grooveSyncFollowerLogic.ts frontend/src/utils/grooveSyncFollowerLogic.test.ts frontend/src/utils/grooveSyncLeaderSongLogic.ts frontend/src/utils/grooveSyncLeaderSongLogic.test.ts frontend/src/components/PDFViewer.tsx frontend/src/types/app.ts
git commit -m "Web: a Groove Sync share of a song in a PDF with many songs carries its page range."
```

### Task 9: The import list's logic for a PDF with many songs

**Files:**
- Modify: `frontend/src/utils/importReviewLogic.ts`
- Modify: `frontend/src/storage/chartStore.ts` (`TitleClashCandidate.inCollection`, `findPdfClash` skips it)
- Modify: `frontend/src/content/manySongsPdf.json`
- Test: `frontend/src/utils/importReviewLogic.collection.test.ts` (create), `frontend/src/storage/chartStore.test.ts`

**Interfaces:**
- Consumes: `entriesFromOutline`, `splitBookmarkKey`, `COLLECTION_MIN_ENTRIES` (Task 2); `ReadResult.outline` (Task 3); `concertKeyOfPageKey`.
- Produces:

```ts
export interface CollectionEntryDraft { key: string; title: string; first: string; last: string; pageKey: string; included: boolean }
export interface CollectionDraft { entries: CollectionEntryDraft[]; asOne: boolean; makeSetlist: boolean; dropped: number }
// ReviewRow gains: collection: CollectionDraft | null
// ReviewAction 'READ' gains: outline: OutlineNode[] | null
// New actions:
| { type: 'ENTRY_EDIT'; id: string; entryKey: string; field: 'title' | 'first' | 'last'; value: string }
| { type: 'ENTRY_SKIP' | 'ENTRY_INCLUDE'; id: string; entryKey: string }
| { type: 'AS_ONE'; id: string; asOne: boolean }
| { type: 'MAKE_SETLIST'; id: string; on: boolean }
export type EntryNote = { kind: 'noTitle' } | { kind: 'badPages' };
export function entryNotes(row: ReviewRow): ReadonlyMap<string, readonly EntryNote[]>;
// RowNote gains { kind: 'noEntries' } (blocking)
// ImportItem gains: collection?: { writtenFor: WrittenFor; makeSetlist: boolean; entries: { title: string; first: number; last: number; key?: string }[] }
// heldChartsOfShelf marks a collection entry's candidate inCollection: true
```

  Copy keys added to `manySongsPdf.json`: `songsFound` ("{count} songs found in this PDF"), `dropped` ("{count} bookmarks did not point at a page and are left out"), `asOne` ("Import as one chart"), `makeSetlist` ("Also make a setlist in the book's order"), `entryColumns` (`{ "title": "Title", "first": "From page", "last": "To page" }`), `leaveOutEntry` ("Leave this song out"), `includeEntry` ("Include this song"), `notes` (`{ "noTitle": "Give this song a title", "badPages": "Pages must be between 1 and {pages}, first before last", "noEntries": "Include at least one song, or import it as one chart" }`).

- [ ] **Step 1: Write the failing tests** in `importReviewLogic.collection.test.ts` (a READ with `pages: 12` and the `manySongs` outline of Task 3 as nodes):
  - the row gets `collection` with four included entries in page order, titles `All of Me`, `Autumn Leaves`, `Blue Bossa`, `Wave`, page strings `2`/`3`, `4`/`4`, `4`/`6`, `7`/`12`, `pageKey` `c`, `gm`, `''`, `''`, `asOne: false`, `makeSetlist: false`, `dropped: 0`; the row is not skipped;
  - an outline with one usable leaf gives `collection: null` (an ordinary PDF row);
  - a 400-leaf outline on a 400-page file gives 400 included entries;
  - `ENTRY_EDIT` first `'0'` gives that entry `badPages`, last `'13'` too, first `'5'` with last `'4'` too, `'x'` too; title `'  '` gives `noTitle`; with any of those on an included entry `reviewSummary(...).canImport` is false; `ENTRY_SKIP` on that entry makes it true; skipping all four gives the row `noEntries` and `canImport` false;
  - `ENTRY_EDIT` on `pageKey` is refused (state unchanged): only title and pages are editable;
  - `AS_ONE` true: `importItemsOf` gives an item with no `collection` and the row's ordinary notes (title clash, same bytes) apply as for any PDF; `AS_ONE` false again restores the entries as they were;
  - `importItemsOf` for the row gives `collection.entries` of the included entries only, in order, numbers parsed, `key` converted with the row's written for (`writtenFor: 'Bb'`, `pageKey: 'gm'` gives `key: 'fm'`), `makeSetlist` from `MAKE_SETLIST`;
  - same bytes as a held entry (a shelf entry with `chart_sha256` equal to the row's) gives `alreadyHeld`; a single PDF row titled "Wave" with the same labels as a held entry "Wave" is not blocked (`inCollection` skipped by `findPdfClash`).
  In `chartStore.test.ts`: `findPdfClash` ignores a candidate with `inCollection: true`.

- [ ] **Step 2: Run** `npm test -- src/utils/importReviewLogic.collection.test.ts src/storage/chartStore.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** In READ, a PDF row whose outline gives at least `COLLECTION_MIN_ENTRIES` entries gets its `collection`, entry keys `e0`, `e1`, … in order, and is not checked by the title rule (it is not one chart); the same-bytes check still runs. The row keeps its `draft.title` (the PDF's own title, the file name in Drive and the setlist name) and its `draft.writtenFor` (applies to every entry). In `rowNotes`, a collection row not `asOne` gets only the same-bytes note or `noEntries`; `entryNotes` checks included entries: blank title is `noTitle`; first or last not a whole number, first > last, or outside `1..row.pages` is `badPages`. `reviewSummary` counts a collection row blocked when any included entry has a note.

- [ ] **Step 4: Run** the same command, plus `npm test -- src/utils/importReviewLogic.test.ts src/utils/importReviewLogic.score.test.ts`. Expected: PASS.

- [ ] **Step 5: Gates and commit.**

```bash
git add frontend/src/utils/importReviewLogic.ts frontend/src/utils/importReviewLogic.collection.test.ts frontend/src/storage/chartStore.ts frontend/src/storage/chartStore.test.ts frontend/src/content/manySongsPdf.json
git commit -m "Web: the import list's logic for a PDF with many songs."
```

### Task 10: Saving it from the queue, and the setlist in the PDF's order

**Files:**
- Create: `frontend/src/utils/collectionSetlistLogic.ts`
- Modify: `frontend/src/utils/importQueueLogic.ts` (`QueueItem.saved`, `SAVED` carries a collection, `DuplicateCollectionError` is `'duplicate'`)
- Modify: `frontend/src/hooks/useImportQueue.ts`
- Modify: `frontend/src/content/manySongsPdf.json`
- Test: `frontend/src/utils/collectionSetlistLogic.test.ts`, `frontend/src/utils/importQueueLogic.test.ts`, `frontend/src/hooks/useImportQueue.test.ts`

**Interfaces:**
- Consumes: `CollectionSaveInput`, `saveCollection` (Task 5), `collectionEntryToSummary` (Task 6), `itemsFromBrowseRows` with `pdfPages` (Task 7), `ImportItem.collection` (Task 9).
- Produces:
  - `export function setlistItemsOfCollection(c: StoredCollection, uid: string): SetlistItem[]` (entries ordered by first page, then entry order)
  - `ImportQueueDeps.saveCollection?: (input: CollectionSaveInput) => Promise<StoredCollection>`
  - `QueueAction 'SAVED'` gains `collection?: StoredCollection`; `QueueItem` gains `savedCollection?: StoredCollection`
  - `importFailureOf` maps an error named `DuplicateCollectionError` to `'duplicate'`
  - copy key `setlistNotMade`: "Saved. The setlist could not be made."

- [ ] **Step 1: Write the failing tests:**
  - `setlistItemsOfCollection` of a collection with entries `e2` Wave (7-12) and `e1` All of Me (2-3) gives two items, All of Me first, each with `songID` `drv:abc#p…`, `chartId`, `pdfSha256: 'h'`, `pdfPages`, `position` 0 and 1, the plain rendition `{ title, concertKey: '', octaveOffset: 0 }`;
  - `queueReducer` SAVED with a collection stores it on the item; `importFailureOf` of a `DuplicateCollectionError` is `'duplicate'`;
  - `useImportQueue` with an item carrying `collection` calls `saveCollection` once with the title, the file, the facts' `sha256` and `pages`, `writtenFor`, the entries, `publisherSlug` and `takenChartIds`, never calls `upload`, and the item ends `saved` with `savedCollection`; a rejected `saveCollection` fails only that item and the queue goes on to the next.

- [ ] **Step 2: Run** `npm test -- src/utils/collectionSetlistLogic.test.ts src/utils/importQueueLogic.test.ts src/hooks/useImportQueue.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** In the loop, an item with `collection` reads facts as a PDF does, then `d.saveCollection`; a missing `saveCollection` fails the item with `'other'`.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Gates and commit.**

```bash
git add frontend/src/utils/collectionSetlistLogic.ts frontend/src/utils/collectionSetlistLogic.test.ts frontend/src/utils/importQueueLogic.ts frontend/src/utils/importQueueLogic.test.ts frontend/src/hooks/useImportQueue.ts frontend/src/hooks/useImportQueue.test.ts frontend/src/content/manySongsPdf.json
git commit -m "Web: the import queue saves a PDF with many songs."
```

### Task 11: The import list on screen, and one picked PDF that holds many songs

**Files:**
- Modify: `frontend/src/components/ImportPdfsDialog.tsx`
- Modify: `frontend/src/components/AddChartDialog.tsx`
- Create: `frontend/src/services/pdfOutlineProbe.ts` (a thin reader: does this one PDF hold many songs)
- Test: `frontend/src/components/ImportPdfsDialog.collection.test.tsx` (create), `frontend/src/components/AddChartDialog.test.tsx`, `frontend/src/services/pdfOutlineProbe.test.ts`

**Interfaces:**
- Consumes: Tasks 9 and 10; `readPdfForImport` (Task 3); `entriesFromOutline`; `createSetlist` (`services/setlistFirestoreService.ts`); the signed-in uid from `useAuth` (as `App.tsx` reads it).
- Produces:
  - `ImportPdfsDialog` gains an optional prop `makeSetlist?: (name: string, items: SetlistItem[]) => Promise<void>`; when absent it calls `createSetlist(name, uid, undefined, { items })`.
  - `export async function holdsManySongs(file: File, deps?: { read?: typeof readPdfForImport; timeoutMs?: number }): Promise<boolean>` in `pdfOutlineProbe.ts` (true when `entriesFromOutline` gives at least `COLLECTION_MIN_ENTRIES`; false on any failure; default timeout 5000 ms)
  - `AddChartDialog` gains an optional prop `probeManySongs?: typeof holdsManySongs` (tests inject it).

**Mount sites:** `App.tsx` mounts `ImportPdfsDialog` (around line 1933) and `AddChartDialog` (just above it). App passes no new prop to either: the dialog makes the setlist itself through `createSetlist`, and `AddChartDialog` already hands a list-bound pick to App through `onPickedMany`, which closes it and sets `importFiles` (App's existing handler, unchanged). Nothing new flows back to App.

- [ ] **Step 1: Write the failing tests** (`ImportPdfsDialog.collection.test.tsx`, with an `InMemoryChartStore` through the test storage provider the existing `ImportPdfsDialog.test.tsx` uses, and a fake reading of the `manySongs` fixture):
  - one file with an outline shows its file line ("Standards Vol 1.pdf"), "4 songs found in this PDF", a switch labelled "Import as one chart" (off), a checkbox "Also make a setlist in the book's order" (unchecked), and four entry rows each with a Title text box and From page / To page number boxes, and no Composer, Key or Written for control on an entry row; the file line keeps its Title and Written for controls;
  - editing an entry's To page to 13 shows "Pages must be between 1 and 12, first before last" and disables Import; "Leave this song out" on it enables Import;
  - turning on "Import as one chart" hides the entry rows and shows the row as an ordinary PDF row;
  - Import saves one collection with four entries (the store's `listCollections()` has it) and no chart (`listCharts()` empty);
  - with the setlist box checked, `makeSetlist` is called once with "Standards Vol 1" and four items in page order; when it rejects, the saved row reads "Saved. The setlist could not be made.";
  - with the box unchecked, `makeSetlist` is not called.
  In `AddChartDialog.test.tsx`: picking one PDF for which `probeManySongs` resolves true calls `onPickedMany([file])`; false keeps today's one-file dialog; the same holds for `initialFile`. In `pdfOutlineProbe.test.ts`: true for the `manySongs` fixture, false for `stLouisBlues`, false when the read rejects or times out.

- [ ] **Step 2: Run** `npm test -- src/components/ImportPdfsDialog.collection.test.tsx src/components/AddChartDialog.test.tsx src/services/pdfOutlineProbe.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** The dialog is a shell over Task 9's reducer actions: every string from `manySongsPdf.json` or the existing copy files, no logic beyond wiring. Entry rows are a plain list, no windowing (400 rows of three inputs). The `useImportQueue` deps gain `saveCollection: (input) => mutate((s) => s.saveCollection(input))`. When the queue ends, for each saved item with `makeSetlist` and a `savedCollection`, call `makeSetlist(c.title, setlistItemsOfCollection(c, uid))` once; a rejection marks that row with `setlistNotMade`. `AddChartDialog` awaits `probeManySongs` on a single picked or dropped PDF (not a MusicXML file, which already opens the list) before it shows the one-file form; while it waits, the dialog shows its existing reading state.

- [ ] **Step 4: Run** the same command, plus `npm test -- src/components/ImportPdfsDialog.test.tsx src/components/ImportPdfsDialog.scores.test.tsx`. Expected: PASS.

- [ ] **Step 5: Gates and commit.**

```bash
git add frontend/src/components/ImportPdfsDialog.tsx frontend/src/components/ImportPdfsDialog.collection.test.tsx frontend/src/components/AddChartDialog.tsx frontend/src/components/AddChartDialog.test.tsx frontend/src/services/pdfOutlineProbe.ts frontend/src/services/pdfOutlineProbe.test.ts frontend/src/content/manySongsPdf.json
git commit -m "Web: the import list shows the songs of a PDF with many songs."
```

### Task 12: The viewer shows an entry's pages only

**Files:**
- Modify: `frontend/src/types/app.ts` (`PdfMetadata.pageRange`)
- Modify: `frontend/src/hooks/useSongViewer.ts` (`openUploadedPdfAction`)
- Modify: `frontend/src/components/pdfViewerLogic.ts`
- Modify: `frontend/src/components/PDFViewer.tsx`
- Modify: `frontend/src/components/print/renderPdfPages.ts`, `frontend/src/components/print/usePdfPrint.tsx`
- Modify: `frontend/src/content/manySongsPdf.json`
- Test: `frontend/src/components/pdfViewerLogic.test.ts`, `frontend/src/hooks/useSongViewer.uploaded.test.ts`, `frontend/src/components/print/renderPdfPages.test.ts`, `frontend/src/components/PDFViewer.pageRange.test.tsx` (create)

**Interfaces:**
- Consumes: `PageRange` (Task 1), `SongSummary.pdf_pages` (Task 6).
- Produces:
  - `PdfMetadata.pageRange?: PageRange`
  - `export function rangePageCount(range: PageRange | undefined, docPages: number): number` (no range: `docPages`; else `max(0, min(range.last, docPages) - range.first + 1)`)
  - `export function docPageOf(range: PageRange | undefined, viewPage: number): number` (no range: `viewPage`; else `range.first + viewPage - 1`)
  - `RenderPdfPagesOptions.pageRange?: PageRange`; `usePdfPrint(pdfUrl: string, pageRange?: PageRange)`
  - copy key `pagesMissing`: "This song's pages are not in the PDF."

- [ ] **Step 1: Write the failing tests:**
  - `rangePageCount(undefined, 10)` 10; `({3,4}, 10)` 2; `({9,12}, 10)` 2; `({11,12}, 10)` 0. `docPageOf({3,4}, 1)` 3, `(…, 2)` 4, `(undefined, 2)` 2.
  - `openUploadedPdfAction` of an entry row sets `metadata.pageRange` to `{ first: 7, last: 12 }`; of a plain PDF row, leaves it unset.
  - `renderPdfPages` with `pageRange: { first: 2, last: 3 }` on a 4-page document draws pages 2 and 3 only.
  - `PDFViewer` with `metadata.pageRange: { first: 3, last: 4 }` and the mocked react-pdf (as `PDFViewer.covered.test.tsx` mocks it) reporting 10 pages renders `<Page pageNumber={3}>` first, shows the page indicator for page 1 of 2, and after a page forward renders page 4; Download is not offered; Print draws pages 3 and 4; a range past the end shows "This song's pages are not in the PDF.".

- [ ] **Step 2: Run** `npm test -- src/components/pdfViewerLogic.test.ts src/hooks/useSongViewer.uploaded.test.ts src/components/print/renderPdfPages.test.ts src/components/PDFViewer.pageRange.test.tsx`. Expected: FAIL.

- [ ] **Step 3: Implement.** In `PDFViewer.tsx`, `onDocumentLoadSuccess` sets `numPages` to `rangePageCount(metadata.pageRange, doc.numPages)`, so every existing use of `numPages` (swipe, landscape pairs, the page count toast, the Groove Sync page count) counts the entry's pages; each `<Page pageNumber=…>` goes through `docPageOf`. The Download button and its ⋯ row are not rendered when `metadata.pageRange` is set. `usePdfPrint` receives `metadata?.pageRange`. The BarStock viewer is not touched.

- [ ] **Step 4: Run** the same command, plus `npm test -- src/components/PDFViewer` (every PDFViewer test file). Expected: PASS.

- [ ] **Step 5: Gates and commit.**

```bash
git add frontend/src/types/app.ts frontend/src/hooks/useSongViewer.ts frontend/src/hooks/useSongViewer.uploaded.test.ts frontend/src/components/pdfViewerLogic.ts frontend/src/components/pdfViewerLogic.test.ts frontend/src/components/PDFViewer.tsx frontend/src/components/PDFViewer.pageRange.test.tsx frontend/src/components/print/renderPdfPages.ts frontend/src/components/print/renderPdfPages.test.ts frontend/src/components/print/usePdfPrint.tsx frontend/src/content/manySongsPdf.json
git commit -m "Web: the PDF viewer shows only a song's own pages."
```

### Task 13: Edit details and delete on an entry

**Files:**
- Modify: `frontend/src/utils/viewerDeleteLogic.ts`
- Modify: `frontend/src/hooks/useViewerDelete.ts` (it runs the plan)
- Modify: `frontend/src/components/EditPdfDetailsDialog.tsx`
- Modify: `frontend/src/App.tsx` (`viewerDeletePlanValue`, `onEditDetails`)
- Modify: `frontend/src/content/manySongsPdf.json`
- Test: `frontend/src/utils/viewerDeleteLogic.test.ts`, `frontend/src/components/EditPdfDetailsDialog.test.tsx`, `frontend/src/hooks/useViewerDelete.test.ts`

**Interfaces:**
- Consumes: `pageRangeOfSongId` (Task 1), `isCollectionEntry` and the entry row fields (Task 6), `updateCollectionEntry`, `removeCollectionEntry` (Task 5).
- Produces:
  - `ViewerDeletePlan` gains `| { kind: 'collectionEntry'; collectionId: string; entryId: string; confirmText: string }`
  - `viewerDeletePlan` input gains `collectionEntryId?: string | null`
  - `EditPdfDetailsDialog` saves an entry row (its `chart` prop has `collection_id` and `collection_entry_id`) through `updateCollectionEntry`, and a plain PDF through `updatePdfDetails` as today
  - copy key `removeEntryConfirm`: `Remove "{title}" from {pdf}? The PDF stays in your Drive.`

**Mount sites:** `App.tsx` builds `viewerDeletePlanValue` (around line 568) and passes `collectionEntryId: openEntry?.collection_entry_id ?? null`; `useViewerDelete` runs the `collectionEntry` kind with `mutate((s) => s.removeCollectionEntry(...))`, then closes the viewer and shows the existing deleted notice. `onEditDetails` (around line 1728) keeps its condition; `openEditDetails(openEntry)` hands the entry row to the dialog, which picks the store call. `onSaved` is unchanged: `songViewer.applyPdfDetails(songID, title, key)` with the entry's song id.

- [ ] **Step 1: Write the failing tests:**
  - `viewerDeletePlan({ holding: 'drive:pdf', songID: 'drv:abc#p7-12', title: 'Wave', collectionEntryId: 'e2' })` equals `{ kind: 'collectionEntry', collectionId: 'abc', entryId: 'e2', confirmText: <removeEntryConfirm filled> }`, and it is never `{ kind: 'drive', fileId: 'abc' }`; a page-range song id with no entry id gives null (no Delete offered); while following, null.
  - running a `collectionEntry` plan calls `removeCollectionEntry('abc', 'e2')` and never `deleteChart`.
  - `EditPdfDetailsDialog` with an entry row saves through `updateCollectionEntry('abc', 'e2', …)` and never `updatePdfDetails`; with a plain PDF row, as today.

- [ ] **Step 2: Run** `npm test -- src/utils/viewerDeleteLogic.test.ts src/components/EditPdfDetailsDialog.test.tsx src/hooks/useViewerDelete.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** `viewerDeletePlan` checks `pageRangeOfSongId(songID)` before the `drive` branch. The confirm text names the entry and the PDF's title (`collection_title`); App passes it through the plan's input (`collectionTitle?: string | null`).

- [ ] **Step 4: Run** the same commands, plus `npm test -- src/components/PDFViewer.delete.test.tsx`. Expected: PASS.

- [ ] **Step 5: Gates and commit.**

```bash
git add frontend/src/utils/viewerDeleteLogic.ts frontend/src/utils/viewerDeleteLogic.test.ts frontend/src/components/EditPdfDetailsDialog.tsx frontend/src/components/EditPdfDetailsDialog.test.tsx frontend/src/hooks/useViewerDelete.ts frontend/src/hooks/useViewerDelete.test.ts frontend/src/App.tsx frontend/src/content/manySongsPdf.json
git commit -m "Web: Edit details and Delete on a song in a PDF with many songs touch only that song."
```

### Task 14: The data model doc and the by-eye steps

**Files:**
- Modify: `docs/data-model.md` (a short section: the two Drive file kinds, their tags, the contents JSON of Task 4, the entry song id, the `pdfPages` item field and the `pages` share field)
- The PR body (not a file in the repo): the by-eye steps below, the calls made while building, and the line that the BarStock viewer is unchanged.

- [ ] **Step 1:** Write the `docs/data-model.md` section, one paragraph per item, pointing at this plan.
- [ ] **Step 2:** Run the whole suite once: `npm test`, `npm run lint`, `npx tsc -b` from `frontend/`. Expected: only the known failures listed in `CLAUDE.md`.
- [ ] **Step 3:** Commit:

```bash
git add docs/data-model.md
git commit -m "Docs: a PDF with many songs in the data model."
```

By-eye steps for the PR body (each on prod after merge, on a Drive-connected account no other account uses, with a PDF under 20 MB that has an outline of at least three songs):
1. https://www.musicforge.org: Import, pick the PDF. Pass: the list shows "N songs found in this PDF" and one row per song, every one included. Fail: one row for the file, or a dialog with one title.
2. In the list, change one song's To page to a page past the end. Pass: the row says why and Import is greyed; "Leave this song out" frees it. Fail: Import stays live.
3. Check "Also make a setlist in the book's order" and Import. Pass: Browse shows each song as its own row; Setlists has a new setlist named after the PDF with the songs in page order. Fail: one row for the whole PDF, or no setlist.
4. Open the second song from Browse. Pass: its first page is the song's own first page, the page indicator counts only its pages, swiping past its last page does nothing, and Download is not in the menu. Fail: page 1 of the PDF, or the whole PDF's page count.
5. Print it. Pass: only its pages print. Fail: the whole PDF.
6. Edit details on it: change the title. Pass: Browse shows the new title; the PDF's own file in Drive keeps its name. Fail: the PDF's file is renamed.
7. Delete it. Pass: the confirm says the PDF stays; afterwards the other songs still open. Fail: every song of the PDF is gone.
8. Groove Sync, two accounts in one band that both imported the same PDF: lead on the third song. Pass: the follower opens its own third song, on the same page. Fail: the follower opens the first song.

---

## Later phases (outline only)

Each is its own plan file, written when its turn comes, in this order (rulings 1 and 2).

**Phase 2: the contents editor by hand.** For a PDF with no outline, or to fix one: after the import list (and from the viewer's menu for an entry, "Edit songs in this PDF"), a page-strip editor where the person marks where each song starts and types its title, writing the same contents file. Page-range edits after import land here, with what happens to setlist lines whose `#p` song id goes stale (they still resolve by chart id; a line with no chart id needs a ruling). Size: medium.

**Phase 3: the text guesser.** Pre-fills the Phase 2 editor: a page whose top quarter has title-sized text starts a song (spec "How a guess is made", step 4, run on every page, not page 1 only), titles read from that text, always shown for review, never imported unseen. Runs only on PDFs with text; a scan falls to the editor alone. Tuned on a fixture set of real files kept outside the public repo. Size: medium.

**Phase 4: the Drive range-read spike, then the limit near 100 MB.** First a half-day spike: can the viewer read a page range from Drive with `Range` requests (so a 90 MB PDF is not downloaded whole to show two pages), and what pdfjs needs for that (`disableAutoFetch`, a range transport). Then, by the spike's answer: a resumable Drive upload for files over 20 MB; a streaming SHA-256 that reads the file in slices instead of `arrayBuffer()` of the whole (the hash must not hold the file twice); the limit raised to near 100 MB for a PDF with many songs only (20 MB stays for a single chart). Size: medium to large.

**Phase 5: the oldest-iPad measurement.** Import, open, page-turn and print a near-100 MB PDF on the oldest iPad in use (Safari), with memory and time written down; the limit is raised past 100 MB only on that measurement (ruling 2). Includes the offline copy's size line ("Save offline" says how big the PDF is, spec "Offline"). Size: small.

---

## Calls made writing this plan

Each is a choice the spec and the rulings left open; Nico can overrule any.

1. **Code says "collection", tags say `mfKind: 'collection'`.** "Book" already names book-bound setlists in code (`SetlistNavigation.bookBound`), and ruling 4 keeps "Book" for a published setlist; the spec's `mfKind: 'book'` would collide.
2. **The ruled offer text is used verbatim**, "Also make a setlist in the book's order", although ruling 4 keeps "book" out of the UI elsewhere. "book" there reads as the printed book the PDF came from. The other choice is "in the PDF's order".
3. **The song id is the spec's `drv:<file id>#p<first>-<last>`,** not an entry-id form (`#e2`). The range then travels in every row and history entry that stores only a song id; the price is that a page-range edit (Phase 2) changes the id, and old lines fall back to the chart id.
4. **A drive reference with a page range matches that exact range only,** with no title fallback: another range is another chart (ruling of 2026-11-30, one line one chart).
5. **Chart ids per entry follow the upload rule:** minted only where the account has a publisher name. An account with none still resolves its own lines by song id, and other readers by hash plus range.
6. **Outline leaves are the songs; a bookmark with children is a section** and gives no entry. A song runs to the page before the next song's start; two songs that start on one page share it.
7. **A key at the end of a bookmark ("All of Me - C", as Eric's engine writes them) is split off** and kept as the entry's key on the page. It is not shown in the list (ruling 5 allows only title and pages there); it is editable afterwards through Edit details.
8. **"Written for" is chosen once per file** in the list, on the file's line, and applies to every entry; so does the file's own title (its Drive file name and the setlist name). Neither is an entry field.
9. **No composer is filled in at import** for entries (no catalog lookup per entry); Edit details sets it later.
10. **An entry can be left out of the import** with a per-entry button, although every entry starts included. A list of 400 with no way to drop a table-of-contents bookmark would force "Import as one chart".
11. **Two entries with one title in one PDF are allowed** and are not checked against held charts by title; the versions chooser tells them apart by page ("pp. 7–12"). The same bytes as a held PDF or a held entry still block.
12. **The "Import as one chart" switch starts off;** "Also make a setlist" starts unchecked.
13. **One picked PDF with an outline of two or more songs opens the import list,** not the one-file dialog; the outline probe waits at most 5 seconds and falls back to the one-file dialog.
14. **Download is not offered on an entry** in Phase 1: it would hand over the whole PDF, and cutting pages out needs a PDF writer (`pdf-lib` is allowed for the bookmarks-out export only). Print is offered and prints only the entry's pages.
15. **Groove Sync page numbers count within the entry** (page 1 is the entry's first page), so leader and follower agree whatever their PDF's other pages are.
16. **Delete on an entry removes it from the contents file and leaves the PDF;** removing the last entry trashes the PDF and its contents file. Deleting a whole PDF with many songs has no button in Phase 1 (the store method exists for that last-entry case).
17. **A half-saved import is undone:** if the contents file fails after the PDF uploaded, the PDF is trashed and the row fails. A contents file that cannot be read later hides only that PDF.
18. **No virtualized list** for 400 entry rows in Phase 1; the by-eye steps watch for slowness on an iPad.
19. **Bundle export leaves entries out,** as the spec's Risks section says; their rows still export with the `drv:` id stripped.
