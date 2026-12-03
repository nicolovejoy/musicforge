# Chart import, Phase 1: details on a PDF. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An uploaded PDF carries a composer, a key, what it is written for, its page count, its hash and a chart id; the upload dialog asks for them, "Edit details" in the viewer changes them (rename included), the Browse row shows the real key or none, a Groove Sync follower who holds the same file opens it, and the PDF is kept on the device for when Drive cannot be reached.

**Architecture:** **Web.** The details are Drive `appProperties` on the file, written by two store methods (`uploadPdf` with a new optional input, and a new `updatePdfDetails`, metadata only). Pure logic for keys and "written for" lives in `utils/pdfDetailsLogic.ts`; one shared fields component serves the upload dialog and the new Edit details dialog. One reader, `readUploadedPdfBlob` (`services/uploadedPdfSource.ts`), replaces the seven direct `getPdfBlob` calls in `useSongViewer`: Drive first, the score mirror's `pdfs` store written after a good read and read when Drive cannot be reached. The Groove Sync follower matches an uploaded PDF by the hash of its bytes when the chart id is absent or not held.

**Tech Stack:** React, TypeScript, vitest (jsdom / node), fake-indexeddb, pdfjs-dist 5.4.296 (already a dependency), Playwright on Edge.

**Spec:** `docs/superpowers/specs/2026-11-30-chart-import-design.md`, Phase 1 only ("Phases" item 1, "What an imported PDF carries", "Offline"). Phases 2 to 7 are out of scope. The 2026-10-26 "written for" ruling is in `docs/decisions.md`.

## Global Constraints

- Platform: **Web** only. No backend change, no `firestore.rules` change, no new npm dependency.
- Every commit subject starts `Web:`; the message ends with a `Co-Authored-By:` trailer naming the implementer's own model, as `Co-Authored-By: Claude <model and version> <noreply@anthropic.com>`.
- Working tree: the build's own worktree (the controller creates `/Users/nico/src/musicforge/.claude/worktrees/chart-import-phase-1` on branch `web/chart-import-phase-1` from an up-to-date `origin/main`; written `<tree>` below). File tools and absolute paths only; never `cd dir && cmd` in Bash; `git -C <tree>`. Never read a `.env` file.
- Gates, every task: `npm --prefix <tree>/frontend test -- <files>` for the task's tests, then the whole suite `npm --prefix <tree>/frontend test`, `npm --prefix <tree>/frontend run lint`, and `<tree>/frontend/node_modules/.bin/tsc -b <tree>/frontend`. All green except `src/hooks/useIncludeStamp.import.test.tsx`, which fails on the laptop only. One commit per task.
- Extract-and-test: pure logic in `*Logic.ts` files (or a `services/` module with no React) with a co-located test; hooks and components are thin shells.
- Reader-facing text for this feature goes in a new `frontend/src/content/pdfDetails.json` (Task 1), imported as `import copy from '@/content/pdfDetails.json'` as `useChordsView.ts` imports `chordsView.json`. The upload dialog's existing inline strings ("Upload a PDF", "Title", "Add", the duplicate and failure lines) stay where they are; do not move them.
- Nothing about a user's chart leaves the device except to their own Drive. No new telemetry: no beacon, no `sendTelemetry`, no `reportHandledError` call, no GA event for upload, edit, the kept copy or the hash match (`drive:pdf` has `telemetry: false` in `types/songFormat.ts`). Console lines may name a file id, never a title.
- The accessible names "Chart Options" and "Chart Viewing Options" are not taken. The upload dialog keeps a field labelled exactly "Title" and the buttons "Add" and "Cancel" (`e2e/drive-upload.spec.ts` selects them).
- Drive caps each appProperty at 124 bytes, key and value together. Tags written: `mfComposer`, `mfDefaultKey` (the key; Decision 1), `mfWrittenFor`, `mfPages`, `mfSha256`, `mfChartId`, beside today's `mfKind`, `mfFormat`, `mfTitle`.
- e2e runs headless on Edge (the `chromium` project, `channel: 'msedge'` locally) with `PLAYWRIGHT_PORT=5189`; never port 5173.
- Out of scope: many files at once, guessing, the review list (Phase 2); grouping by title and the relaxed duplicate rule (Phase 3); books, page ranges, resumable upload (Phase 4); bookmarks out (Phase 5); MusicXML, text (Phases 6, 7); any transposition of a PDF; the key chip on a PDF.

## Where the spec, the brief and the code disagree (the code is today, the spec is the target)

1. **`mfKey`.** The spec names a new tag `mfKey`. The code already has `mfDefaultKey` ("the chart's own key, API form ('ef')"): `metaToChart` reads it into `StoredChart.defaultKey` for every format, `setChartIdentity` writes it, and `storedChartToSummary` reads it for LilyPond. This plan stores a PDF's key there (Decision 1).
2. **Where the offline copy can be read.** The mirror exists only while the account's render switch is on (`UserMirrorProvider` in `contexts/MirrorContext.tsx`, on by default, off for the server-path smoke account). And the Drive listing is not kept across a reload (`useCatalog` starts `driveCharts` at `[]`; an offline reload leaves `store` null), so after an offline reload no uploaded PDF is on the shelf to open. The kept copy serves a session that loses its connection after listing, which is what the spec's "read when Drive cannot be reached" covers. See Open question 1.
3. **"A chart id at upload so Groove Sync followers resolve."** A follower resolves by chart id only if their copy carries the same id, which happens only through a bundle (and a bundle export already writes the id back today). Two people who each upload the same file get two ids (each under their own publisher), and an account with no publisher name gets none; most accounts have none. So the id alone does not make "a follower who holds the same file" resolve. This plan adds a match by the hash of the bytes (Decision 10).
4. **The leader's wire.** `chartWireFields` (`utils/grooveSyncHelpers.ts`) sends `version` only with a `chartId`, and `docs/GROOVE_SYNC.md` says so. Decision 10 changes that for an uploaded PDF.
5. **Seven open sites, not one.** `useSongViewer.ts` reads an uploaded PDF at seven places, each with its own `storeRef.current` check and `s.getPdfBlob` call (`openFromCatalog`, two route opens, `openBrowseSong`, `readUploadedPdf`, `handleRefresh`, catalog navigation). The mirror read must go through one function at all seven (Task 6).
6. **Pointers.** `AddChartDialog` mounts at `App.tsx` line 1759 (not 1751). The follower's "user-held with no id is not held" rule is `resolveFollowerChart` line ~221, not line 161 (161 is the `chords` union member). The follower reads an uploaded PDF through `readUploadedPdf` (`GrooveSyncFollower.tsx` ~920, `loadDriveCopy`), so the mirror read reaches it for free. Bundle export mints at `bundleExport.ts` ~290-317 with a private `unusedId`.
7. **Setlist rows.** Rows store `songID: 'drv:<fileId>'` (`utils/chartRowPointer.ts`), and `findShelfEntry`'s `drive` and `chart` branches resolve by file id, never by title; History rows carry `songID` too (`types/history.ts`). A rename keeps the file id, so setlists, History and Groove Sync keep resolving. A row keeps the title text it was added under. Rows added after this phase also carry the PDF's `chartId` (`rowPointerForOpenChart` takes the entry's `chart_id`), so a reader of a shared setlist who lacks the chart sees "Get this chart from <publisher>" where today they see a plain missing row.
8. **`default_key` placeholder.** `storedChartToSummary` gives every PDF `'c'`. Its readers for a PDF row are guarded or unaffected: `SearchOverlay` shows a key only when `default_key` is truthy; `rowKeyLabel` (setlist) returns null on the `pdf` route; `setlistPrintLogic` skips non-transposable formats; `concertKeyLabel` returns null for `source: 'pdf'`; `PDFViewer`'s key capsule and key chip are gated on `viewCaps.transposable` (false for `drive:pdf`). So `''` for "no key" is safe (Decision 3).

## Decisions made in this plan (for Nico to overrule)

1. **The key is stored in `mfDefaultKey`, not a new `mfKey`.** Same meaning as the existing tag, already read into `StoredChart.defaultKey`; one tag per meaning. Cost if wrong: every PDF uploaded after merge carries `mfDefaultKey` and a later reader of `mfKey` would need a fallback. To overrule: rename the key in `pdfDetailsProperties` and `metaToChart` (Task 2) before merge.
2. **The dialog asks the key as written on the page; the tag holds the concert key.** The person is looking at the PDF, and on a B♭ part the page says G where concert is F. `concertKeyOfPageKey(pageKey, writtenFor)` converts on save; Edit details shows it back with `pageKeyOfConcertKey`. Changing "written for" in Edit details keeps the page key and recomputes the concert key (the page did not change, its label did). Cost if wrong: someone who types the concert key on a B♭ part stores a key two semitones off; the row shows it in their instrument's pitch, so a B♭ player would notice at once.
3. **A PDF row's `default_key` is its concert key, or `''` when none is set**, replacing the `'c'` placeholder. Readers audited above (disagreement 8). The Browse row shows the key in the reader's own pitch (`writtenKey` through their instrument, as every row does) with the "written for" label after it ("F Major · B♭ part" for a pianist, "G Major · B♭ part" for a trumpet); no key shows nothing; there is no preferred-key badge on a PDF.
4. **"Written for" is `WrittenFor = 'C' | 'Bb' | 'Eb' | 'bass'`** (new in `types/catalog.ts`), mapped onto the existing types by `writtenForParts`: `'bass'` is concert pitch, bass clef; the others are treble with that `Transposition`. The dialog writes `'C'` when chosen; absent (older uploads) reads as concert treble. The upload dialog preselects from the person's instrument (`writtenForDefault`: a B♭ or E♭ instrument its own, a bass-clef instrument `'bass'`, else `'C'`), since people mostly hold parts for their own instrument. Phase 1 shows it only as a label (the Browse row and the dialogs); the viewer shows nothing new and nothing transposes.
5. **A rename is metadata only:** one `updateMeta` with the new file name (`chartFileName`) and `mfTitle`, plus the three detail tags (absent ones deleted with `null`). It never writes bytes, `mfSha256`, `mfChartId` or `mfPages`. The duplicate-title rule is today's (`findDuplicateTitle`, case-insensitive, trimmed, the chart itself excluded).
6. **The chart id is minted at upload** with export's rule (`<publisher>/<slugify(title)>`, `-2`, `-3` on a clash with any chart id the store lists or the shelf shows), moved into `utils/bundleManifest.ts` as `mintChartId` so export and upload share it. A rename never changes it (ids are opaque). No publisher name, a publisher still loading, or a failed publisher read: no id, and the upload is not delayed; a later export mints one as today.
7. **The hash and page count are computed by the caller** (`readPdfFacts` in `services/pdfFacts.ts`, run when Add is tapped) and handed to the store, which writes what it is given. Reason: WebCrypto under jsdom fails on the laptop (`useIncludeStamp.import.test.tsx`), and many jsdom tests call `store.uploadPdf`; the stores stay hash-free. The hash is over the exact `File` uploaded. Older uploads get `mfSha256` on their first open (Task 6), as #682 backfills a LilyPond key.
8. **Page count reads the document, never a page:** `pdfjs.getDocument({ data }).promise` then `numPages`, then `destroy()`, with `measureCrop.ts`'s worker guard. A PDF pdfjs cannot open (damaged, password) uploads anyway, with no `mfPages`. Nothing reads `mfPages` in Phase 1.
9. **The kept copy:**
   - Written after every good Drive read whose copy is absent or of another version (`MirroredPdf.version` against the row's `chart_sha256`; a row with no hash has its bytes hashed). Not written when the held version already matches. Written after the blob is returned, never awaited by the open. `lastUsedAt` is the store time, so the 40-entry eviction drops the least recently stored.
   - Read when there is no store (storage in `'error'` or `'connecting'` mid-session) or the Drive read fails for any reason except `not_found` or an abort. A copy is used only when its version equals the row's hash, or the row has no hash.
   - Dropped on Delete (Task 6, through `useViewerDelete`) and when Drive answers `not_found`. Per-uid database, so another account never sees it.
   - Only when the mirror exists (render switch on). No byte cap: a write that hits the quota fails soft (`withDb` warns) and the open is unaffected.
10. **Groove Sync matches an uploaded PDF by the hash of its bytes.** The leader sends `version` for a `drive:pdf` chart even with no `chartId` (all other kinds as today). The follower, for a `source: 'pdf'` share with a `version`, opens a Drive PDF row whose `chart_sha256` equals it when the chart id is absent or not held (the row with the leader's title first, else the first in shelf order). Reason: disagreement 3. Cost if wrong: one more optional field on the wire for PDFs (`parseSharedSong` already reads `version` alone, so older followers ignore it). To overrule: drop Task 7; followers then resolve only bundle copies.
11. **Edit details is offered** only for an uploaded PDF in the PDF viewer, with Drive connected (`storage.store` set) and not while following a session (as Delete). While its dialog is open App passes the viewer `covered`, so the viewer's keys do nothing.
12. **After a save, the open viewer takes the new title and key** through a new reducer action `PDF_DETAILS_EDITED` (metadata title and key, rendition title and concert key), so Add to Setlist and a Groove Sync share use them; the catalog row follows from the re-list `mutate` already triggers.

## Review Focus

1. A PDF with no key shows no key anywhere it showed "C Major" or "C" before: the Browse row, the search overlay, a setlist row, the follower's key line. (Tasks 3, 5)
2. Rename onto another chart's title (other case, extra spaces) is refused with the duplicate line and writes nothing; rename to the same title in another case is allowed. (Tasks 2, 5)
3. Drive unreachable mid-session (store gone, or the read rejects): the kept copy of the same version opens; a copy of another version does not; a file deleted in Drive answers with the error and its copy is dropped. (Task 6)
4. A PDF pdfjs cannot open, and a hash that fails, still upload; the upload carries no `mfPages` / `mfSha256`, nothing more. (Task 4)
5. A follower holding the same bytes under another title and no publisher opens their copy; a different PDF with the leader's title is never opened. (Task 7)

---

## File Structure

- `frontend/src/types/catalog.ts`: `WrittenFor`, `isWrittenFor`, `SongSummary.written_for`.
- `frontend/src/utils/pdfDetailsLogic.ts` (new): written-for mapping, page-key choices and conversion, the dialog draft.
- `frontend/src/content/pdfDetails.json` (new): every new string.
- `frontend/src/storage/driveTypes.ts`, `driveFileLogic.ts`, `chartStore.ts`, `driveChartStore.ts`: the tags, `uploadPdf`'s input, `updatePdfDetails`.
- `frontend/src/utils/bundleManifest.ts`, `bundleExport.ts`: `unusedChartId`, `mintChartId`, shared.
- `frontend/src/storage/catalogMergeLogic.ts`, `frontend/src/components/songListItemLogic.ts` (new), `SongListItem.tsx`: the row.
- `frontend/src/services/pdfFacts.ts` (new), `components/PdfDetailsFields.tsx` (new), `AddChartDialog.tsx`, `App.tsx`: upload.
- `frontend/src/components/EditPdfDetailsDialog.tsx` (new), `PDFViewer.tsx`, `hooks/songViewerReducer.ts`, `hooks/useSongViewer.ts`, `App.tsx`: Edit details.
- `frontend/src/services/uploadedPdfSource.ts` (new), `storage/scoreMirror.ts`, `hooks/useSongViewer.ts`, `hooks/useViewerDelete.ts`, `App.tsx`: the kept copy.
- `frontend/src/utils/grooveSyncHelpers.ts`, `utils/grooveSyncFollowerLogic.ts`, `tests/fixtures/groove-sync-contracts.json`, `docs/GROOVE_SYNC.md`: the hash match.
- `frontend/e2e/drive-upload.spec.ts`: end to end.

Order: 1, 2, 3, 4, 5, then 6 and 7 (either order, both after 2), then 8.

---

### Task 1: Pure details logic and the copy file (Web). Tier: Sonnet

**Files:**
- Modify: `frontend/src/types/catalog.ts`
- Create: `frontend/src/utils/pdfDetailsLogic.ts`, `frontend/src/utils/pdfDetailsLogic.test.ts`, `frontend/src/content/pdfDetails.json`

**Interfaces:**
- Consumes: `Transposition`, `Clef`, `Instrument`, `SongSummary` (`types/catalog.ts`); `writtenKey`, `transposeRoot` (`utils/writtenKey.ts`); `normalizeKeyToApi` (`utils/keyConvert.ts`).
- Produces:

```ts
// types/catalog.ts, beside Transposition and Clef
/** What an uploaded PDF is written for (2026-10-26 ruling; chart import Phase 1). 'bass' is concert pitch in bass
 *  clef. Absent on a file means concert, treble. */
export type WrittenFor = 'C' | 'Bb' | 'Eb' | 'bass';
export function isWrittenFor(v: unknown): v is WrittenFor;
// SongSummaryBase gains:
/** An uploaded PDF's "written for", set by the catalog merge from `mfWrittenFor`. A label only: nothing transposes. */
written_for?: WrittenFor | null;

// utils/pdfDetailsLogic.ts
export const WRITTEN_FOR_VALUES: readonly WrittenFor[];                 // ['C', 'Bb', 'Eb', 'bass']
export function writtenForParts(w: WrittenFor | null | undefined): { transposition: Transposition; clef: Clef };
export function writtenForDefault(instrument: Pick<Instrument, 'transposition' | 'clef'> | null): WrittenFor;
/** The 24 keys the key select offers, API form, in this order:
 *  c df d ef e f gf g af a bf b, then cm csm dm efm em fm fsm gm gsm am bfm bm. */
export const PAGE_KEY_CHOICES: readonly string[];
/** A key respelled to the choice that names it (cs→df, fs→gf, gs→af, ds→ef, as→bf; dfm→csm, gfm→fsm,
 *  afm→gsm, dsm→efm, asm→bfm); chart or word forms normalised first ('Eb'→'ef'). '' stays ''. */
export function pageKeyChoice(key: string): string;
/** The concert key of a key read off the page. '' for ''. */
export function concertKeyOfPageKey(pageKey: string, writtenFor: WrittenFor): string;
/** The page's key of a concert key, as a PAGE_KEY_CHOICES entry. '' for ''. */
export function pageKeyOfConcertKey(concertKey: string, writtenFor: WrittenFor): string;
export interface PdfDetailsDraft { title: string; composer: string; writtenFor: WrittenFor; pageKey: string /* '' = not set */ }
export function draftFromRow(row: Pick<SongSummary, 'title' | 'composer' | 'default_key' | 'written_for'>): PdfDetailsDraft;
/** What a save writes: title and composer trimmed, an empty composer or key left out, the key as concert. */
export function detailsFromDraft(d: PdfDetailsDraft): { title: string; composer?: string; key?: string; writtenFor: WrittenFor };
```

**Rules:**
- `concertKeyOfPageKey`: `transposeRoot(root, -interval)` with the mode kept, interval `C` 0, `Bb` 2, `Eb` 9 from `writtenForParts(w).transposition`; `'bass'` and `'C'` are the identity after `normalizeKeyToApi`. `pageKeyOfConcertKey`: `pageKeyChoice(writtenKey(concert, writtenForParts(w).transposition))`.
- `content/pdfDetails.json`, exactly these keys (Tasks 3 to 5 read them):

```json
{
  "fields": {
    "composer": "Composer",
    "writtenFor": "Written for",
    "key": "Key, as written on the page",
    "keyNotSet": "Not set",
    "major": "Major",
    "minor": "Minor"
  },
  "writtenFor": { "C": "Concert (C)", "Bb": "B♭ instruments", "Eb": "E♭ instruments", "bass": "Bass clef" },
  "rowLabel": { "Bb": "B♭ part", "Eb": "E♭ part", "bass": "Bass clef" },
  "edit": {
    "menuRow": "Edit details",
    "heading": "Edit details",
    "save": "Save",
    "saving": "Saving…",
    "cancel": "Cancel",
    "duplicate": "You already have a chart called {title}",
    "failed": "Couldn't save the details. Check your connection and try again."
  }
}
```

- [ ] **Step 1: Failing tests** in `pdfDetailsLogic.test.ts`:
  - `writtenForParts`: `'C'` and `undefined` give `{ transposition: 'C', clef: 'treble' }`; `'Bb'` B♭ treble; `'Eb'` E♭ treble; `'bass'` `{ 'C', 'bass' }`. `isWrittenFor('F')`, `isWrittenFor('')`, `isWrittenFor(2)` are false.
  - `writtenForDefault`: trumpet `'Bb'`, alto sax `'Eb'`, bass `'bass'`, trombone `'bass'`, piano `'C'`, `null` `'C'` (use `getInstrumentById`).
  - `PAGE_KEY_CHOICES` has 24 distinct entries in the order above. `pageKeyChoice`: `cs`→`df`, `fs`→`gf`, `gs`→`af`, `ds`→`ef`, `as`→`bf`, `dfm`→`csm`, `gfm`→`fsm`, `afm`→`gsm`, `dsm`→`efm`, `asm`→`bfm`, `Eb`→`ef`, `ef`→`ef`, `''`→`''`.
  - `concertKeyOfPageKey('g', 'Bb')` is `'f'`; `('c', 'Eb')` `'ef'`; `('em', 'Bb')` `'dm'`; `('d', 'bass')` `'d'`; `('d', 'C')` `'d'`; `('', 'Bb')` `''`. `pageKeyOfConcertKey('f', 'Bb')` is `'g'`; `('ef', 'Eb')` `'c'`; `('e', 'Bb')` `'gf'`. Round trip: for every choice `k` and every `w` in `WRITTEN_FOR_VALUES`, `pageKeyOfConcertKey(concertKeyOfPageKey(k, w), w) === k`.
  - `draftFromRow({ title: 'Wave', composer: null, default_key: 'f', written_for: 'Bb' })` is `{ title: 'Wave', composer: '', writtenFor: 'Bb', pageKey: 'g' }`; with `written_for` absent and `default_key: ''` the draft has `writtenFor: 'C'`, `pageKey: ''`. `detailsFromDraft({ title: ' Wave ', composer: '  ', writtenFor: 'Bb', pageKey: 'g' })` is `{ title: 'Wave', writtenFor: 'Bb', key: 'f' }` with no `composer` property; with `pageKey: ''` it has no `key` property.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the file, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: the logic of a PDF's details: written for, the key on the page and in concert`.

### Task 2: The tags and the two store methods (Web). Tier: Sonnet; close review

**Files:**
- Modify: `frontend/src/storage/driveTypes.ts`, `driveFileLogic.ts` (+ `driveFileLogic.test.ts`), `chartStore.ts` (+ `chartStore.test.ts`), `driveChartStore.ts` (+ `driveChartStore.test.ts`), `frontend/src/utils/bundleManifest.ts` (+ `bundleManifest.test.ts`), `frontend/src/utils/bundleExport.ts`

**Interfaces:**
- Consumes: `WrittenFor`, `isWrittenFor` (Task 1); `slugify`, `isCanonicalChartId` (`bundleManifest.ts`).
- Produces:

```ts
// driveTypes.ts
export interface PdfDetails { composer?: string; /** concert, API form */ key?: string; writtenFor?: WrittenFor }
// StoredChart gains (an uploaded PDF's; read by metaToChart from any file):
composer?: string;        // mfComposer
writtenFor?: WrittenFor;  // mfWrittenFor, only a WrittenFor value
pages?: number;           // mfPages, only a positive integer
// (the key is the existing defaultKey, from mfDefaultKey: Decision 1)

// driveFileLogic.ts
/** `value` cut to fit 124 bytes with `key`, on a code-point boundary. fitTitleProperty becomes fitAppPropertyValue('mfTitle', title). */
export function fitAppPropertyValue(key: string, value: string): string;
/** The three detail tags for an update: a value, or null to delete it. Composer trimmed and fitted; '' is null. */
export function pdfDetailsProperties(d: PdfDetails): { mfComposer: string | null; mfDefaultKey: string | null; mfWrittenFor: string | null };
/** A new upload's tags: chartAppProperties(title, 'pdf-upload', { chartId, sha256, defaultKey: key }) plus the
 *  non-null detail tags and mfPages when `pages` is a positive integer. */
export function pdfUploadAppProperties(title: string, input: PdfDetails & { sha256?: string; pages?: number }, chartId?: string): Record<string, string>;

// chartStore.ts
export interface PdfUploadInput extends PdfDetails {
  sha256?: string;                       // of the file's bytes (services/pdfFacts)
  pages?: number;
  publisherSlug?: string;                // a chart id is minted when present and valid
  takenChartIds?: ReadonlySet<string>;   // ids the shelf shows; the store adds its own listing's
}
// ChartStore:
uploadPdf(title: string, file: Blob, input?: PdfUploadInput): Promise<StoredChart>;
/** Rename and relabel an uploaded PDF, metadata only: the title (file name and mfTitle) and the three detail tags,
 *  absent ones cleared. Never the bytes, mfSha256, mfChartId or mfPages. Today's duplicate-title rule. */
updatePdfDetails(id: string, details: PdfDetails & { title: string }): Promise<StoredChart>;

// bundleManifest.ts
/** `id`, or `<publisher>/<song cut to fit>-N` for the first N from 2 not in `taken` (moved from bundleExport's unusedId). */
export function unusedChartId(id: string, taken: ReadonlySet<string>): string;
export function mintChartId(publisherSlug: string, title: string, taken: ReadonlySet<string>): string; // unusedChartId(`${slug}/${slugify(title, 'chart')}`, taken)
```

**Rules:**
- `metaToChart` reads the three new fields for any format, each only when valid (`mfPages` matching `/^[1-9]\d*$/`).
- Drive `uploadPdf`: list once (as today, for the duplicate check); mint `chartId` only when `input.publisherSlug` passes `isCanonicalChartId(`${slug}/x`)`, with `taken` = every listed chart's `chartId` plus `input.takenChartIds`; `createFile` with `pdfUploadAppProperties`. No hash computed here.
- Drive `updatePdfDetails`: list; unknown id rejects `Error('not found')`; a chart whose format is not `pdf-upload` rejects `Error('not a PDF')`; duplicate rejects `DuplicateTitleError`; then one `client.updateMeta(id, { name: chartFileName(title, 'pdf-upload'), appProperties: { mfTitle: fitTitleProperty(title), ...pdfDetailsProperties(details) } })` and returns `metaToChart` of the answer.
- `InMemoryChartStore` mirrors both: `uploadPdf` records `composer`, `defaultKey` (from `key`), `writtenFor`, `pages`, `sha256` and a minted `chartId` (same rule, `taken` from its own charts plus `takenChartIds`); `updatePdfDetails` sets `title`, replaces the three details (absent deletes the field), leaves `sha256`, `chartId`, `pages` and the blob alone.
- `bundleExport.ts` drops its private `unusedId` and `MAX_SONG` and calls `unusedChartId` / `mintChartId`; behaviour unchanged.
- If `tsc` names other object literals typed as `ChartStore`, add `updatePdfDetails` there as a rejecting stub.

- [ ] **Step 1: Failing tests.**
  - `driveFileLogic.test.ts`: a `pdf-upload` meta with `mfComposer: 'Jobim'`, `mfWrittenFor: 'Bb'`, `mfPages: '3'`, `mfDefaultKey: 'f'`, `mfSha256: S`, `mfChartId: 'nico/wave'` maps to those six fields; `mfWrittenFor: 'F'`, `mfPages: '0'` and `mfPages: 'x'` are dropped. `pdfUploadAppProperties('Wave', { composer: 'Jobim', key: 'd', writtenFor: 'C', sha256: S, pages: 2 }, 'nico/wave')` equals `{ mfKind: 'chart', mfFormat: 'pdf-upload', mfTitle: 'Wave', mfChartId: 'nico/wave', mfSha256: S, mfDefaultKey: 'd', mfComposer: 'Jobim', mfWrittenFor: 'C', mfPages: '2' }`; with `{}` and no id it equals the three base tags. `pdfDetailsProperties({})` is all three `null`; a 300-character composer of `é` fits: every key plus value of the result is at most 124 UTF-8 bytes and no code point is split. The existing `mfTitle` truncation test still passes.
  - `bundleManifest.test.ts`: `mintChartId('nico', 'Blue Bossa', new Set())` is `'nico/blue-bossa'`; with `taken` `{'nico/blue-bossa'}` it is `'nico/blue-bossa-2'`; title `'!!!'` gives `'nico/chart'`; an 80-letter title gives an id that passes `isCanonicalChartId`, and so does its `-2`.
  - `driveChartStore.test.ts` (its fake client): `uploadPdf('Wave', blob, { publisherSlug: 'nico', takenChartIds: new Set(['nico/wave-2']) })` with a listed chart `'Wave (old)'` carrying `chartId: 'nico/wave'` creates the file with `mfChartId: 'nico/wave-3'`; slug `'Bad Slug!'` or none: no `mfChartId`; the create's appProperties equal `pdfUploadAppProperties`. `updatePdfDetails('f1', { title: 'New', key: 'f', writtenFor: 'Bb' })` calls `updateMeta` once with `{ name: 'New.pdf', appProperties: { mfTitle: 'New', mfComposer: null, mfDefaultKey: 'f', mfWrittenFor: 'Bb' } }` and no other key (no `mfSha256`, `mfChartId`, `mfPages`); another chart titled `' new '` rejects `DuplicateTitleError` and `updateMeta` is not called; renaming `'Wave'` to `'WAVE'` is allowed; a BarStock id rejects `'not a PDF'`; an unknown id rejects `'not found'`.
  - `chartStore.test.ts` (InMemory): the same upload minting; after `updatePdfDetails` the chart keeps `sha256`, `chartId`, `pages` and its blob, takes the new title and details, and a composer left out is gone.
  - Existing `bundleExport*.test.ts` pass unchanged.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the five test files and `bundleExport.test.ts`, `bundleExport.progress.test.ts`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: an uploaded PDF's Drive file carries its composer, key, written for, pages, hash and chart id; its details can be edited`.

### Task 3: The Browse row shows the real key, or none (Web). Tier: Sonnet

**Files:**
- Modify: `frontend/src/storage/catalogMergeLogic.ts` (+ `catalogMergeLogic.test.ts`), `frontend/src/components/SongListItem.tsx`
- Create: `frontend/src/components/songListItemLogic.ts`, `songListItemLogic.test.ts`, `SongListItem.test.tsx`

**Interfaces:**
- Consumes: `StoredChart.composer`, `.writtenFor`, `.defaultKey` (Task 2); `isUploadedPdfSong`, `formatKey`, `Instrument` (`types/catalog.ts`); `writtenKey`; `content/pdfDetails.json` (`rowLabel`, `fields.major`, `fields.minor`).
- Produces:

```ts
// songListItemLogic.ts
/** "E♭ Major" / "G Minor": the concert key in the reader's own pitch (moved out of SongListItem unchanged). */
export function displayKeyWithMode(concertKey: string, instrument: Instrument): string;
/** An uploaded PDF's key text for its row: the key (if any) then the written-for label (if not concert),
 *  joined by " · "; null when there is neither. Only for uploaded PDF rows. */
export function pdfRowKeyLabel(song: SongSummary, instrument: Instrument): string | null;
```

**Rules:**
- `storedChartToSummary` for `pdf-upload`: `default_key: chart.defaultKey ?? ''`, and `composer` / `written_for` when the chart has them. Other formats unchanged.
- `SongListItem`: for `isUploadedPdfSong(song)`, render `pdfRowKeyLabel` as plain text in a `<span>` (no button, no preferred-key badge), or nothing when it is null. Every other row is unchanged, byte for byte in its output.

- [ ] **Step 1: Failing tests.**
  - `catalogMergeLogic.test.ts`: the existing PDF expectation becomes `default_key: ''`; a PDF with `defaultKey: 'ef'`, `composer: 'Jobim'`, `writtenFor: 'Bb'` maps to `default_key: 'ef'`, `composer: 'Jobim'`, `written_for: 'Bb'`.
  - `songListItemLogic.test.ts` (rows built as `storedChartToSummary` makes them): no key, no written-for: null; `'ef'`, piano: `'E♭ Major'`; `'f'` + `'Bb'`, trumpet: `'G Major · B♭ part'`; `'f'` + `'Bb'`, piano: `'F Major · B♭ part'`; `''` + `'bass'`: `'Bass clef'`; `'gm'`, piano: `'G Minor'`; `'c'` + `'C'`, piano: `'C Major'`.
  - `SongListItem.test.tsx` (jsdom; mock `@/contexts/UserProfileContext` with `getPreferredKey: (_r, k) => k`): a PDF row with `default_key: ''` shows no text matching `/Major|Minor/` and no button but the card; a hosted row with `default_key: 'c'` still shows a `C Major` button that calls `onOpenSong(song, 'c')`.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the three files plus `SearchOverlay*.test.tsx` and `setlistRowLogic.test.ts`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: an uploaded PDF's row shows its own key, or none, and what it is written for`.

### Task 4: The upload dialog asks for the details (Web). Tier: Sonnet

**Files:**
- Create: `frontend/src/services/pdfFacts.ts`, `pdfFacts.test.ts`, `frontend/src/components/PdfDetailsFields.tsx`
- Modify: `frontend/src/components/AddChartDialog.tsx` (+ `AddChartDialog.test.tsx`), `frontend/src/App.tsx`

**Interfaces:**
- Consumes: Task 1's draft helpers and copy; Task 2's `PdfUploadInput`; `usePublisher()` (`hooks/usePublisher.ts`: `{ publisher, loading, error }`); `sha256HexOfBlob` (`utils/bundleHash.ts`).
- Produces:

```ts
// services/pdfFacts.ts
/** Pages by pdfjs (document only, no page drawn; measureCrop.ts's worker guard; destroy() after). Null on any failure. */
export function countPdfPages(file: Blob): Promise<number | null>;
/** Never rejects: a failed hash or count is null. */
export function readPdfFacts(file: Blob, deps?: { countPages?: (b: Blob) => Promise<number | null> }): Promise<{ sha256: string | null; pages: number | null }>;
// components/PdfDetailsFields.tsx
export function PdfDetailsFields(props: { value: PdfDetailsDraft; onChange: (next: PdfDetailsDraft) => void; disabled?: boolean }): JSX.Element;
// AddChartDialog props
{ onClose: () => void; onAdded: () => void; instrument: Instrument | null; takenChartIds: ReadonlySet<string> }
```

**Rules:**
- `PdfDetailsFields` renders, in order: a text input labelled exactly "Title"; a text input labelled `copy.fields.composer`; a `<fieldset>` with legend `copy.fields.writtenFor` holding four radios labelled from `copy.writtenFor` in `WRITTEN_FOR_VALUES` order; a `<select>` labelled `copy.fields.key` whose first option is `copy.fields.keyNotSet` (value `''`) followed by `PAGE_KEY_CHOICES`, each shown as `formatKey(root)` plus `copy.fields.major` or `copy.fields.minor`. Ids from `useId`.
- `AddChartDialog`: the file input stays above the fields; picking a file prefills Title as today (only when empty). The draft starts `{ title: '', composer: '', writtenFor: writtenForDefault(instrument), pageKey: '' }`. Add: `readPdfFacts(file)`, then `mutate((s) => s.uploadPdf(details.title, file, input))` where `input` holds `composer`, `key`, `writtenFor` from `detailsFromDraft`, `sha256` and `pages` when not null, `publisherSlug` only when `publisher` is set and `loading` is false, and `takenChartIds`. Add never waits on the publisher. Busy, errors and the duplicate line are as today.
- **Mount site, `App.tsx` line 1759:** `App` passes `instrument={instrument}` (its own, may be null) and `takenChartIds={shelfChartIds}`, where `shelfChartIds = useMemo(() => new Set(catalog.flatMap((s) => (s.chart_id ? [s.chart_id] : []))), [catalog])`. `onAdded` and `onClose` are unchanged.

- [ ] **Step 1: Failing tests.**
  - `pdfFacts.test.ts` (`// @vitest-environment node`; mock `pdfjs-dist`): `countPdfPages` gives `numPages` (4) and calls `destroy`; a rejecting `getDocument(...).promise` gives null. `readPdfFacts(new Blob([bytes]), { countPages: async () => 3 })` gives `{ sha256: <sha256Hex(bytes)>, pages: 3 }`; `countPages` rejecting gives `pages: null` and still resolves.
  - `AddChartDialog.test.tsx`: mock `@/hooks/usePublisher` (`{ publisher: { slug: 'nico' }, loading: false, error: null }` by default) and `@/services/pdfFacts` (`readPdfFacts` resolving `{ sha256: 'a'.repeat(64), pages: 2 }`); render with `instrument={getInstrumentById('trumpet')}` and `takenChartIds={T}` unless a case says otherwise. (a) "B♭ instruments" is checked, the key select shows "Not set", Composer is empty; Add calls `uploadPdf('Blue Bossa', expect.any(File), { writtenFor: 'Bb', sha256: 'a'.repeat(64), pages: 2, publisherSlug: 'nico', takenChartIds: T })` and nothing else in the input. (b) Composer `Jobim`, key `G Major`: the input has `composer: 'Jobim'`, `key: 'f'`. (c) `publisher: null`, and separately `loading: true`: no `publisherSlug` key, and the upload still happens. (d) `readPdfFacts` resolving `{ sha256: null, pages: null }`: no `sha256`, no `pages`. (e) `instrument={null}`: "Concert (C)" is checked. The existing duplicate, disabled-Add and Tab-trap cases still pass (the first case's `toHaveBeenCalledWith` gains the third argument).
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run both files, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: Upload a PDF asks what it is written for, and takes a composer and key; the file gets its hash, pages and chart id`.

### Task 5: Edit details from the viewer (Web). Tier: Opus

**Files:**
- Create: `frontend/src/components/EditPdfDetailsDialog.tsx`, `EditPdfDetailsDialog.test.tsx`, `frontend/src/App.editPdfDetails.test.tsx`
- Modify: `frontend/src/hooks/songViewerReducer.ts` (+ `songViewerReducer.test.ts`), `frontend/src/hooks/useSongViewer.ts`, `frontend/src/components/PDFViewer.tsx` (+ `PDFViewer.delete.test.tsx`, which already drives the overflow menu), `frontend/src/App.tsx`

**Interfaces:**
- Consumes: `PdfDetailsFields`, `draftFromRow`, `detailsFromDraft`, copy (Tasks 1, 4); `updatePdfDetails`, `DuplicateTitleError` (Task 2); `findRowForOpenSong` (`utils/chartHolding.ts`); `isUploadedPdfSong`.
- Produces:

```ts
// songViewerReducer.ts, SongViewerAction gains
| { type: 'PDF_DETAILS_EDITED'; songID: string; title: string; key: string }
// useSongViewer.ts, UseSongViewerReturn gains
/** After Edit details: the open uploaded PDF (matched by songID) takes its new title and key. */
applyPdfDetails: (songID: string, title: string, key: string) => void;
// EditPdfDetailsDialog.tsx
export function EditPdfDetailsDialog(props: {
  chart: SongSummary;                                                   // an uploaded PDF row
  onClose: () => void;
  onSaved: (saved: { songID: string; title: string; key: string }) => void;
}): JSX.Element;
// PDFViewer props gain
/** Chart import Phase 1: present only for an uploaded PDF App lets the person edit. Renders a ⋯ row. */
onEditDetails?: () => void;
```

**Rules:**
- Reducer: on a `pdf` viewer whose `metadata.uploaded` is true and `metadata.songID === action.songID`, set `metadata.songTitle`, `metadata.key`, `metadata.defaultKey` and `rendition.title`, `rendition.concertKey`; `pdfUrl` and everything else unchanged; no effects. Any other state is returned as the same object.
- Dialog: built on `Modal` like `AddChartDialog`, heading `copy.edit.heading`, `PdfDetailsFields` seeded by `draftFromRow(chart)`. Save (`copy.edit.save`, `copy.edit.saving` while busy; disabled with an empty title or while busy) runs `useStorage().mutate((s) => s.updatePdfDetails(chart.pdf_file_id!, detailsFromDraft(draft)))`, then `onSaved({ songID: chart.song_id!, title, key: details.key ?? '' })`, then `onClose()`. `DuplicateTitleError` shows `copy.edit.duplicate` with `{title}` replaced, in `role="alert"`; any other failure shows `copy.edit.failed`; both stay open.
- `PDFViewer`: when `onEditDetails` is given, the overflow menu shows a row `aria-label` and text `copy.edit.menuRow` directly above "Send feedback" (styled as that row), which closes the menu and calls `onEditDetails`. Not part of `pdfToolbarLayout`.
- **Mount site, `App.tsx`:** `const [editingDetails, setEditingDetails] = useState<SongSummary | null>(null);` and `const openEntry = useMemo(() => findRowForOpenSong(catalog, openSongID, openSongTitle), [catalog, openSongID, openSongTitle]);`. The PDF viewer mount (line ~1555) gets `onEditDetails={songViewer.viewer?.kind === 'pdf' && songViewer.viewer.metadata.uploaded && storage.store && !isFollowing && openEntry && isUploadedPdfSong(openEntry) ? () => setEditingDetails(openEntry) : undefined}` and `covered={viewerCovered || editingDetails !== null}`. Beside the `AddChartDialog` mount: `{editingDetails && <EditPdfDetailsDialog chart={editingDetails} onClose={() => setEditingDetails(null)} onSaved={({ songID, title, key }) => songViewer.applyPdfDetails(songID, title, key)} />}`. A viewer close while the dialog is up leaves the dialog to its own Cancel (no extra wiring).

- [ ] **Step 1: Failing tests.**
  - `songViewerReducer.test.ts`, `describe('PDF_DETAILS_EDITED')`: on an uploaded viewer `drv:f1` titled `Wave` at key `''`, `{ songID: 'drv:f1', title: 'Wave (Bb)', key: 'f' }` gives metadata title and key and defaultKey, rendition title and concertKey as given, the same `pdfUrl`, `effects: []`; another songID, a viewer with `uploaded` unset, a barstock viewer and no viewer each return the same state object.
  - `EditPdfDetailsDialog.test.tsx` (mock `@/contexts/StorageContext` as `AddChartDialog.test.tsx` does, with `updatePdfDetails`): a row `{ title: 'Wave', composer: 'Jobim', default_key: 'f', written_for: 'Bb', song_id: 'drv:f1', pdf_file_id: 'f1', format: 'pdf-upload' }` opens with Title `Wave`, Composer `Jobim`, "B♭ instruments" checked, key `G Major`; Save with the title changed to `Wave 2` calls `updatePdfDetails('f1', { title: 'Wave 2', composer: 'Jobim', key: 'f', writtenFor: 'Bb' })`, then `onSaved({ songID: 'drv:f1', title: 'Wave 2', key: 'f' })` and `onClose`; switching to "Concert (C)" with the key left at G saves `key: 'g'`; clearing Composer saves no `composer` property; a `DuplicateTitleError` shows `You already have a chart called Wave 2` and calls neither callback; another rejection shows the failed line; an empty title disables Save.
  - `PDFViewer.delete.test.tsx`, a new case: with `onEditDetails` and `metadata.uploaded`, "More options" then "Edit details" calls it once and the menu closes; without it there is no such row.
  - `App.editPdfDetails.test.tsx`, modelled on `App.chordsView.test.tsx` (same mocks; `PDFViewer` mocked to capture props; `useSongViewer` mocked with a `pdf` viewer `{ metadata: { songTitle: 'Wave', songID: 'drv:f1', uploaded: true } }` and `applyPdfDetails: vi.fn()`; `useCatalog` giving the PDF row; `StorageContext` with a non-null `store`): `h.pdfProps.onEditDetails` is a function; calling it renders a dialog with heading "Edit details" and the next `h.pdfProps.covered` is true; that dialog's `onSaved` (drive it through Save with `updatePdfDetails` resolving) calls `applyPdfDetails('drv:f1', 'Wave', 'f')` for a row with `default_key: 'f'`. With `store: null`, while following, and for a viewer without `uploaded`, `onEditDetails` is undefined.
  Run: FAIL.
- [ ] **Step 2: Implement.** `applyPdfDetails` dispatches the action through the hook's existing `dispatchAction`.
- [ ] **Step 3:** Run the four test files, `PDFViewer.covered.test.tsx`, `App.chordsView.test.tsx`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: Edit details in an uploaded PDF's menu renames it and changes its composer, key and written for`.

### Task 6: The kept copy: one reader for an uploaded PDF (Web). Tier: Opus; closest review

**Files:**
- Create: `frontend/src/services/uploadedPdfSource.ts`, `uploadedPdfSource.test.ts`
- Modify: `frontend/src/storage/scoreMirror.ts` (+ `scoreMirror.test.ts`), `frontend/src/hooks/useSongViewer.ts` (+ `useSongViewer.uploaded.test.ts`), `frontend/src/hooks/useViewerDelete.ts` (+ its test), `frontend/src/App.tsx`

**Interfaces:**
- Consumes: `ScoreMirror.getPdf`, `putPdf`, `MirroredPdf` (`storage/scoreMirror.ts`); `ChartStore.getPdfBlob`, `setChartIdentity`; `DriveError` (`storage/driveTypes.ts`); `sha256HexOfBlob`; `useScoreMirror()` (`contexts/MirrorContext.tsx`).
- Produces:

```ts
// scoreMirror.ts: ScoreMirror, InMemoryScoreMirror and createScoreMirror's object gain
deletePdf(fileId: string): Promise<void>;
// services/uploadedPdfSource.ts
export interface UploadedPdfReadDeps {
  store: Pick<ChartStore, 'getPdfBlob'> | null;
  mirror: Pick<ScoreMirror, 'getPdf' | 'putPdf' | 'deletePdf'> | null;
  /** Fire-and-forget: record the hash on a file that has none (Decision 7). */
  recordSha256?: (fileId: string, sha256: string) => void;
  hash?: (blob: Blob) => Promise<string>;   // default sha256HexOfBlob
  now?: () => number;                       // default Date.now
}
/** An uploaded PDF's bytes: Drive first, the kept copy when Drive cannot be reached (Decision 9).
 *  `version` is the row's chart_sha256. Rejects with Drive's error, or with
 *  Error('Connect your storage to open this chart.') when there is no store and no usable copy. */
export function readUploadedPdfBlob(ref: { fileId: string; version?: string }, deps: UploadedPdfReadDeps): Promise<Blob>;
// useViewerDelete args gain
mirror?: Pick<ScoreMirror, 'deletePdf'> | null;
```

**Rules:**
- `readUploadedPdfBlob`, in order:
  1. A store: `getPdfBlob(fileId)`. On success, return the blob, and start (not awaited, every rejection caught and warned with the file id only) the keep: `stored = mirror?.getPdf(fileId)`; the version is `ref.version`, else `await hash(blob)` (then `recordSha256?.(fileId, h)`); `putPdf({ fileId, version, blob, lastUsedAt: now() })` unless `stored?.version === version`. With no mirror, only the backfill runs, and only when `ref.version` is absent.
  2. A rejection that is an abort (`name === 'AbortError'`) rethrows. A `DriveError` of kind `not_found` calls `mirror?.deletePdf(fileId)` (caught) and rethrows. Any other rejection: if the copy is usable, return its blob; else rethrow the original error.
  3. No store: a usable copy's blob, else reject with `Error('Connect your storage to open this chart.')` (today's text).
  - Usable: `stored` exists and (`!ref.version` or `stored.version === ref.version`).
- `useSongViewer`: `const mirror = useScoreMirror();` held in a `mirrorRef` like `storeRef`. One `readPdfBlob = useCallback((fileId: string, version?: string) => readUploadedPdfBlob({ fileId, version }, { store: storeRef.current, mirror: mirrorRef.current, recordSha256 }), [])`, where `recordSha256` writes `storeRef.current?.setChartIdentity(fileId, { sha256 })` once per file per mount (a `Set` guard like `recordedKeysRef`), never through `mutate`. Each of the seven sites (disagreement 5) replaces `const s = storeRef.current; if (!s) …` with `if (!storeRef.current && !mirrorRef.current) …` (the same early exit as today) and reads through `(id) => readPdfBlob(id, song.chart_sha256 ?? undefined)` (the refresh site uses its `catalogEntry?.chart_sha256`). `readUploadedPdf` keeps its signature and its error report. `openUploadedPdfAction` is unchanged.
- `useViewerDelete`: after a successful drive delete (inside the same `try`, after `deleteChart`), `void args.mirror?.deletePdf(plan.fileId).catch(…)`. **Mount site, `App.tsx` line ~548:** `useViewerDelete({ …, mirror: scoreMirror })`.

- [ ] **Step 1: Failing tests.**
  - `scoreMirror.test.ts`: `deletePdf` removes a put PDF on `createScoreMirror('pdfs-' + Math.random())` and on `InMemoryScoreMirror`; with `indexedDB` stubbed undefined it resolves.
  - `uploadedPdfSource.test.ts` (`// @vitest-environment node`; `InMemoryScoreMirror`; a fake store; `hash` a `vi.fn` resolving `'h'.repeat(64)`; flush the keep with `await new Promise((r) => setTimeout(r, 0))`): (1) Drive answers, row `V`, mirror empty: returns Drive's blob; then `getPdf` holds `{ version: V }`; `hash` and `recordSha256` not called. (2) Mirror holds `V`: `putPdf` not called (spy). (3) Mirror holds `W`: overwritten with `V`. (4) Row with no version: `hash` once, stored under its result, `recordSha256('f1', 'h'.repeat(64))`. (5) Store rejects `new DriveError('network', 'x')`, mirror holds `V`, row `V`: returns the kept blob. (6) Same, mirror holds `W`: rejects with that DriveError. (7) Same, row with no version, mirror holds `W`: returns the kept blob. (8) Store rejects `DriveError('not_found')`: rejects, and `getPdf` is then undefined. (9) No store, mirror holds `V`: returns it; no store, empty mirror: rejects `Connect your storage to open this chart.` (10) No mirror, Drive answers, row `V`: no `hash`; row with no version: `recordSha256` still called. (11) `putPdf` rejecting: the read resolves, no unhandled rejection. (12) Store rejects a `DOMException` named `AbortError`: rejects, `getPdf` not called.
  - `useSongViewer.uploaded.test.ts` (wrap in `MirrorProvider` with an `InMemoryScoreMirror` holding `{ fileId, version: V }`; the PDF row `chart_sha256: V`): a store whose `getPdfBlob` rejects `DriveError('network')` still opens the viewer from Browse (`openBrowseSong` returns true, viewer `kind: 'pdf'`); `readUploadedPdf` with storage disconnected and the copy held resolves; with neither it rejects and `onOpenError` gets today's text.
  - `useViewerDelete` test: a successful drive delete calls `mirror.deletePdf('f1')` once; a failed delete does not; `mirror` absent is fine.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the four test files, `useSongViewer.integration.test.tsx`, `SetlistViewer.uploadedPdfGuard.test.tsx`, `GrooveSyncFollower.test.tsx`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: an uploaded PDF is kept on the device after it opens, and opens from there when Drive cannot be reached`.

### Task 7: A follower opens their own copy of the same PDF (Web). Tier: Opus; closest review

**Files:**
- Modify: `frontend/src/utils/grooveSyncHelpers.ts` (+ `grooveSyncHelpers.test.ts`), `frontend/src/utils/grooveSyncFollowerLogic.ts` (+ `grooveSyncFollowerLogic.test.ts`), `frontend/src/services/grooveSyncContract.test.ts`, `tests/fixtures/groove-sync-contracts.json`, `docs/GROOVE_SYNC.md`

**Interfaces:**
- Consumes: `isUploadedPdfSong`; `holdingOf` (`utils/chartHolding.ts`); `SharedSong` (`services/grooveSyncService.ts`).
- Produces:

```ts
// grooveSyncFollowerLogic.ts
/** The follower's uploaded PDF with the leader's bytes (Decision 10): a `source: 'pdf'` share with a `version`,
 *  matched against Drive PDF rows' chart_sha256 — the one with the leader's title first, else the first in shelf
 *  order. Null when the share is not a PDF, has no version, or nothing matches. */
export function pdfByHash(song: Pick<SharedSong, 'source' | 'version' | 'title'>, shelf: readonly SongSummary[]): FollowerChart | null;
```

**Rules:**
- `chartWireFields(kind, chartId, version)`: unchanged, except a `drive:pdf` with no `chartId` and a `version` also sends `version`.
- `resolveFollowerChart`: a user-held share with no `chartId`: `pdfByHash` if it matches; else, when the share has a `version` and `source: 'pdf'`, `pending` until the shelf is ready; else `not-held` (today). A share with a `chartId` that is not held and user-held: `pdfByHash` before the pending / not-held step. Every held-by-id and hosted path is unchanged.
- `pdfByHash` returns the `drive-pdf` outcome built as `fromHolding` builds it (`holdingKind` `drive:pdf`, `differs: false`).
- `docs/GROOVE_SYNC.md`, "Chart reference": the `version` bullet says it is also sent for an uploaded PDF with no id; the "Leader" paragraph's "A user-held chart with no id goes out as title only" gains "(an uploaded PDF also sends its hash)"; the resolution table's "not held" row adds "and no uploaded PDF with the leader's hash"; the "drive PDF" row reads "an uploaded PDF, by chart id, or by the hash of its bytes (`version`) when the id is absent or not held".

- [ ] **Step 1: Failing tests.**
  - `grooveSyncHelpers.test.ts`: `chartWireFields('drive:pdf', undefined, V)` is `{ version: V, userHeld: true }`; `('drive:barstock', undefined, V)` is `{ userHeld: true }`; `('drive:pdf', 'nico/x', V)` is `{ chartId: 'nico/x', version: V, userHeld: true }`.
  - `grooveSyncFollowerLogic.test.ts` (a PDF row `{ title: 'Wave (Pat)', song_id: 'drv:p1', format: 'pdf-upload', pdf_file_id: 'p1', chart_sha256: V, default_key: '' }`): `{ source: 'pdf', userHeld: true, title: 'Wave', version: V }` resolves to `drive-pdf` on that row with `differs: false`, shelf ready or not; with no matching row it is `pending` before the shelf is ready and `not-held` after; with no `version` it is `not-held`; with `chartId: 'nico/wave'` not on the shelf and `version: V` it is `drive-pdf`; with that id and no match it is `not-held` with `publisher: 'nico'`; `source: 'barstock'` with `version: V` never matches the PDF row; a Drive BarStock row with `chart_sha256: V` is never matched; two PDF rows with `V`, one titled `Wave`: that one is chosen; neither titled `Wave`: the first in shelf order. `followerLoadKey` of the hash outcome ends `|drive-pdf|drv:p1`; `followedViewRecording` of it has `telemetry: false`.
  - Fixture: `sharedSongs.userHeldPdfNoId` `{ "_description": "An uploaded PDF from a leader with no chart id (chart import Phase 1): its hash travels alone.", "title": "Wave", "concertKey": "", "source": "pdf", "userHeld": true, "version": "<64 b>" }`. `grooveSyncContract.test.ts`: `serializeSharedSong` of it carries `version` and no `chartId`; `parseSharedSong` of that map gives `version` back and no `chartId`.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the three test files, `GrooveSyncFollower.test.tsx`, `PDFViewer.grooveSyncUploaded.test.tsx`, `PDFViewer.grooveSyncLeader.test.tsx`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: a Groove Sync follower opens their own uploaded copy of the leader's PDF, matched by its hash`.

### Task 8: End to end (Web). Tier: Sonnet

**Files:**
- Modify: `frontend/e2e/drive-upload.spec.ts`

**Interfaces:**
- Consumes: the dialog labels (Task 4), the row (Task 3), the menu row and dialog (Task 5); the in-memory seam (`e2e-drive-seed`) and `e2e/fixtures/mock.pdf` as the file's existing tests use them. Read the copy with `readFileSync` of `src/content/pdfDetails.json`, as the file reads `nav.json`.

- [ ] **Step 1: Write the tests** in the `Drive storage slice 1 (in-memory seam)` describe:
  - `upload with details, see them on Browse`: upload `mock.pdf`, Title `Mock Wave`, Composer `Antonio Carlos Jobim`, "B♭ instruments", key `G Major`, Add. The card with heading `Mock Wave` contains `Antonio Carlos Jobim` and `B♭ part`.
  - `an upload with no key shows no key`: upload with Title `Mock Plain`, "Concert (C)", key left "Not set". The `Mock Plain` card's text matches neither `/Major/` nor `/Minor/`.
  - `Edit details renames the chart`: upload `Mock Wave` as above, open it, wait for the canvas, `More options` then `Edit details` (dispatch clicks, as the Delete test does), Title `Mock Wave Renamed`, Save; the dialog closes; close the viewer; Browse has a heading `Mock Wave Renamed` and none `Mock Wave` (exact); open it again, `More options` then `Edit details`: Composer still reads `Antonio Carlos Jobim`.
  - The existing tests pass unchanged.
- [ ] **Step 2: Run** `PLAYWRIGHT_PORT=5189 npm --prefix <tree>/frontend run test:e2e -- e2e/drive-upload.spec.ts --project=chromium` (headless, the config's default): PASS.
- [ ] **Step 3: Commit** `Web: e2e for a PDF's details at upload, on Browse and in Edit details`.

### Task 9: Ship to a draft PR (the controller)

- [ ] The full frontend gates; a whole-branch review (Opus) reading every mount site in `App.tsx` named above; one fix wave.
- [ ] `frontend/e2e/drive-upload.spec.ts` and `frontend/e2e/chords-view.spec.ts` headless on Edge with `PLAYWRIGHT_PORT=5189`: PASS.
- [ ] Draft PR `Web: details on an uploaded PDF: written for, composer, key, Edit details, a chart id, and a copy kept on the device`. Not merged. Its body carries "Decisions made in this plan", the disagreements list, and the By eye steps below.

## Not planned, and why

- **Details in a bundle.** A bundle carries a PDF's title, id and hash, not its composer, key or written for; a recipient's copy has none until edited. A manifest change is its own piece of work.
- **The Drive listing kept for an offline reload, and Save offline for uploaded PDFs.** Open questions 1 and 2.
- **A byte cap on kept PDFs.** The spec keeps the 40-entry limit; a quota failure is soft.
- **The viewer's "written for" gap label** (2026-10-26: "an uploaded PDF labelled with the gap"). Phase 1 labels the row and the dialogs only.
- **History and setlist row titles after a rename.** They keep the title they were written with and still open the file by its id.

## By eye, after merge

Each on https://www.musicforge.org, signed in with Google Drive connected, the instrument set to Piano unless the step says otherwise.

1. Upload with details. Go to https://www.musicforge.org/browse, tap Upload a PDF in the menu bar, pick any PDF, set Title "Test Wave", Composer "Jobim", Written for "B♭ instruments", Key "G Major", tap Add. Find Test Wave in the list. Pass: the row shows "Jobim" under the title and "F Major · B♭ part" on the right. Fail: "C Major", "G Major" for Piano, or no "B♭ part".
2. No key. At https://www.musicforge.org/browse, upload another PDF with Title "Test Plain", Written for "Concert (C)", Key left at "Not set". Pass: the Test Plain row shows no key at all. Fail: it shows "C Major".
3. Rename. At https://www.musicforge.org/browse, open Test Wave, tap ⋯ (More options), tap Edit details, change Title to "Test Wave Renamed", tap Save. Pass: the dialog closes; after closing the chart, Browse lists "Test Wave Renamed" and not "Test Wave". Fail: an error, or the old title still listed after a few seconds.
4. The Drive file. Open https://drive.google.com, then the MusicForge folder. Pass: a file named "Test Wave Renamed.pdf" and none named "Test Wave.pdf". Fail: the old name.
5. Offline after opening (iPad, Safari). At https://www.musicforge.org/browse open Test Wave Renamed, close it, turn on Airplane Mode without reloading, open it again from the list. Pass: the chart opens. Fail: an error message or an endless spinner.
6. Groove Sync. Two accounts in one band, each uploads the same PDF file (different titles are fine). The leader opens theirs at https://www.musicforge.org/browse and shares with the band; the follower joins. Pass: the follower sees their own copy. Fail: "You don't have this chart".
7. Delete. Open Test Wave Renamed, ⋯, Delete chart, confirm. Pass: the "Moved to your Google Drive Trash" notice, and the row is gone from https://www.musicforge.org/browse. Fail: an error, or the row stays.

## Open questions for Nico

1. **Keep the Drive listing on the device**, so uploaded PDFs list and open after the app is reopened with no connection (today the list is fetched on every load, so the kept copy only helps a session that loses its connection). Recommendation: yes, as a small follow-up PR right after this one: store the listed PDF rows' metadata in the mirror and use it only while Drive cannot list. This plan assumes it is not built.
2. **Save offline on a setlist keeps its uploaded PDFs** (the spec's "Offline" section; the gig path). Recommendation: in the same follow-up as question 1, since a kept copy needs a listed row to be reached. This plan assumes it is not built: Save offline still counts only the charts it counts today.
