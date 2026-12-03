# Chart import, Phase 3: song and versions. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Charts whose titles match after normalising are one song in Browse: one row, with "2 versions" under its title. A tap opens the preferred version: one written for the reader's instrument, then a score over a PDF, then the person's own over the catalog's, then the newest. The person can make any version their default for that song. A chooser, from the row and from the viewer's menu, lists every version with what it is (score or PDF), its key, its "written for" label and whose it is. A setlist row still names one chart; adding a song adds the version that is open. `/song/<title>` opens the preferred version, and a version picked by hand survives a reload. A PDF beside the person's own score of the same title is accepted, as two versions of one song. Part B, held for Nico's ruling, lets a Groove Sync follower and a shared setlist row open the reader's own chart of the song when the exact chart is not held.

**Architecture:** **Web.** No backend change. Part A needs no `firestore.rules` change; Part B needs none either (see "Compatibility"). One pure module, `utils/songVersionsLogic.ts`, groups rows into songs and ranks a song's versions; every list that used to collapse rows by title (`dedupeByTitle`, `listRowKey`) groups through it instead and keeps every version reachable. The pinned default is one more per-song preference aspect (`preferredVersions` on the profile, keyed by the song's group key), read through `hooks/usePreferredVersion.ts`. One dialog, `SongVersionsDialog`, serves Browse and both viewers. The route resolves a slug to a song, then to a version (`?v=` when a version was picked by hand).

**Tech Stack:** React, TypeScript, vitest (jsdom, node), Playwright on Edge.

**Spec:** `docs/superpowers/specs/2026-11-30-chart-import-design.md`, "The mental model", "Song and versions", "Phases" item 3, "Ruled" items 2 and 6. Phases 1 and 2 are merged (`b00ab8e7`, `390475cf`); this plan consumes Phase 1's `writtenForDefault`, `WrittenFor`, `rowLabel` copy and `pdfRowKeyLabel`, and Phase 2's `looseTitleKey`, `findPdfClash`, `searchRowKeyText`, `catalogIndexForOpen`, `heldChartsOfShelf`, `rowNotes` and the `otherCopyHeld` note. It takes over the three limits Phase 2 named ("Two charts with one title, until Phase 3") and its Open question 3.

## Global Constraints

- Platform: **Web** only. No backend change, no `firestore.rules` change, no new npm dependency.
- The controller creates `/Users/nico/src/musicforge/.claude/worktrees/chart-import-phase-3` on branch `web/chart-import-phase-3` from an up-to-date `origin/main` (written `<tree>` below). File tools and absolute paths only; never `cd dir && cmd` in Bash; `git -C <tree>`. Never read a `.env` file. Nothing under `lilypond-data/` is touched.
- Every commit subject starts `Web:`; the message ends with a `Co-Authored-By:` trailer naming the implementer's own model, as `Co-Authored-By: Claude <model and version> <noreply@anthropic.com>`.
- Gates, every task: `npm --prefix <tree>/frontend test -- <files>` for the task's tests, then the whole suite `npm --prefix <tree>/frontend test`, `npm --prefix <tree>/frontend run lint`, and `<tree>/frontend/node_modules/.bin/tsc -b <tree>/frontend`. All green except `src/hooks/useIncludeStamp.import.test.tsx`, which fails on the laptop only. One commit per task.
- Extract-and-test: pure logic in `*Logic.ts` files with a co-located test; hooks and components are thin shells.
- Reader-facing text for this feature goes in a new content file, `frontend/src/content/songVersions.json` (Task 1 writes it; Part B adds one block), imported as `import copy from '@/content/songVersions.json'`. `{name}` placeholders are filled with `.replace('{name}', value)`. Phase 2's `content/pdfDetails.json` changes only where Task 3 says.
- Words: a **chart** is the unit; a **version** is one chart of a song, as the person sees it in the chooser; **score** and **PDF** say what a version is. "Chart Options" and "Chart Viewing Options" are not taken by anything new.
- No new telemetry: no beacon, no `sendTelemetry`, no GA event for grouping, the chooser, a pin or a version switch. Console lines may name a song id, never a title.
- e2e runs headless on Edge (the `chromium` project, `channel: 'msedge'` locally) with `PLAYWRIGHT_PORT=5189`; never port 5173.
- Out of scope: a song record or song id; showing a band member's version to the rest of the band; changing which chart a setlist row names; books, page ranges and bookmarks (Phase 4); grouping inside the search overlay (Decision 9); bundle import's title rule (Decision 12). Part B is planned below but is not built until Nico rules on its eight decisions.

## Where the spec, the brief and the code disagree

1. **The grouping key.** The spec says titles match "after the catalog's own normalising (`titleSortKey`: case, accents, leading article, quote marks)". `titleSortKey` keeps punctuation, so "St. Louis Blues" (a page title, or Eric's) and "St Louis Blues" (a file name) would be two songs. Phase 2 already built `looseTitleKey` (`utils/importGuessLogic.ts:249`): `titleSortKey`, then apostrophes removed and every other run of non-letters folded to one space. This plan groups by `looseTitleKey` (Decision 2).
2. **"`dedupeByTitle` in five call sites".** Phase 2 changed it: it now keys an uploaded PDF by its song id (`listRowKey`, `utils/browseSearchSubmitLogic.ts:8`) and every other row by its exact title, last row winning at the first row's place. Its callers are `SongList`, `BrowseNewSetlist` and `firstShownSong` (used by `hooks/useCatalogEnterHandlers.ts`); `components/catalogScrollLogic.ts` copies the rule through `listRowKey`, not `dedupeByTitle`; `SearchOverlay` keys rows by song id. Today a person's own BarStock "Wave" hides Eric's "Wave" in Browse: `mergeCatalog` sorts hosted rows before Drive rows of an equal title (stable sort) and the Map keeps the last. Grouping fixes this; every caller is replaced (Tasks 5, 6).
3. **Two hosted rows with one title.** `dedupeByTitle` still collapses them, keeping the last. Such rows are another user's published chart beside Eric's (published charts are hosted rows with an `owner_id`). Grouping keeps both, as versions (Decision 3). Only rows that are the same chart collapse: the same song id, or the same chart id (a Drive copy of a hosted chart with the render switch off; the Drive row stands, as today).
4. **"The person's own over the catalog's."** A row carries no "whose" field. This plan reads it as: a Drive row (`drv:` song id), or a hosted row whose `owner_id` is the reader's uid (their own published chart), is theirs; every other hosted row is the catalog's (Decision 5).
5. **"Newest."** An uploaded PDF's or Drive LilyPond chart's summary carries no date (`storedChartToSummary`, `storage/catalogMergeLogic.ts:44`, sets `updated_at` on BarStock rows only), while `StoredChart` has `createdAt`. Task 1 adds `added_at` (from `createdAt`) to every Drive row; a hosted row uses `first_published_at`. Newest means most recently added, not most recently edited (Decision 6).
6. **The route takes a slug, not a title.** `/song/:slug` is matched by `toSongSlug(title)` (`utils/songSlug.ts`), which drops every non-ASCII letter, so two titles of one song can have different slugs ("Café Society" is `caf-society`, "Cafe Society" is `cafe-society`). The route finds a row by slug, then takes that row's song (Task 7).
7. **`openFromRoute` takes a title** (`hooks/useSongViewer.ts:991`) and opens `cat.find(s => s.title === title)`, so even a resolved row could not be opened by the route. Task 7 hands it the row.
8. **Per-song prefs already cross versions.** `storageKey` (`services/perSongPrefsLogic.ts:66`) ignores `chartKey`; every aspect is keyed by song id with the title as a compat key, and `resolveEntry` falls back to the title. Each version has its own song id, so its own entry wins; a version with no entry reads the title entry another version wrote. For song-scoped aspects (preferred key, metronome, lyrics language, chord names) that is the spec's meaning of "song". For the chart-scoped `barstockSongPrefs` it means a second BarStock version of a title inherits the first's layout until it gets its own. This plan does not change the keying (Decision 7).
9. **Song identity in Groove Sync lacks the PDF hash.** Confirmed: `sharedSongIdentity` (`utils/grooveSyncHelpers.ts:114`) is chart id, title and the user-held mark; the PDF's hash is already on the wire as `version` (`chartWireFields`). Two same-titled PDFs with no chart id are one song to the follower's banner and load key. Task 9 adds the hash, for that case only. No wire change.
10. **Rule 4 of `docs/GROOVE_SYNC.md`** ("a song with no id and not user-held takes the title path over hosted entries only") stays for hosted songs. Part B's title fallback applies only to a user-held song the follower does not hold.
11. **Two title finds in `App.tsx` pick the wrong version.** Line 992 (Spin) looks up `catalog.find(s => s.title === pick.title)` for metadata although it holds `pick`; line 1332 takes a BarStock chart's `updated_at` from the first row with the viewer's title, which is the hosted row when the person also holds a BarStock "Wave". Task 8 fixes both. Line 1732 (What's new opens a catalog change by title) stays: catalog changes are hosted rows, and the hosted row sorts first.

## What a person sees (Part A)

With Eric's "Autumn Leaves" (a score, G minor) in the catalog, and the person's own concert PDF and B♭ PDF of it:

- **Browse** (Home's list, every width): one card headed "Autumn Leaves", with "3 versions" under the title (or under the composer line, when there is one). The card's key text is the preferred version's: a pianist sees the concert PDF's label ("G Minor"); a trumpet player the B♭ PDF's ("A Minor · B♭ part"); a bassist Eric's score's key button. Tapping the card opens that version. Tapping "3 versions" opens the chooser.
- **The chooser** ("Versions of Autumn Leaves"): one line per version, the preferred first: "PDF · G Minor · Yours" marked "Opens first", "Score · G Minor · Catalog", "PDF · G Minor · B♭ part · Yours". Each line opens its version. Each has "Make default"; the pinned one says "Your default" and offers "Clear default".
- **The viewer's ⋯ menu** has "Versions" whenever the open chart's song has two or more versions and the chart was not opened from a setlist or a Groove Sync follow. It opens the same chooser, the open version marked "Open now". Picking another version swaps the chart in place; closing it goes where closing the first would have.
- **Search** (the overlay) keeps one row per version; when a song has two or more, each row says what it is and whose ("Score · G · Catalog", "PDF · G · B♭ part · Yours"). Inside a setlist, only the version the setlist names is marked "in this setlist".
- **Home's Enter** opens the preferred version of the first song drawn. **New setlist from these songs** takes one item per song, the preferred version.
- **A link** `/song/autumn-leaves` opens the preferred version; after the person picks another version by hand, the address carries `?v=<its song id>` and a reload keeps it.

## Decisions made in this plan (for Nico to overrule)

1. **"Written for the reader's instrument" is a PDF's label only.** A PDF whose `written_for` (absent is concert) equals `writtenForDefault(instrument)` counts; a score never counts, though it can draw for any instrument. So a pianist's own concert PDF opens before Eric's score, a trumpet player's B♭ part before Eric's score, and a trumpet player with only a concert PDF gets Eric's score (rule 2). The other reading, a score counting as written for everyone, would put Eric's score before every PDF the person imported, so a collection like a tester's would open Eric's charts first for every tune both hold. Cost if wrong: a person who would rather see the score taps the chooser once and makes it their default. To overrule: one line in `compareVersions` (Task 1). Open question 1.
2. **Group by `looseTitleKey`**, not `titleSortKey` (disagreement 1). An empty key (a title of punctuation only) falls back to the trimmed, lower-cased title. Cost if wrong: two tunes whose titles differ only in punctuation ("Blues for Alice" and "Blues for Alice!") join; the chooser shows both, nothing is hidden. To overrule: `songGroupKey` (Task 1).
3. **Every distinct chart is a version, hosted or not** (disagreement 3). Two rows are one chart when they share a non-empty song id or a non-empty chart id; the later row in the list stands, at the earlier row's place. Cost if wrong: a song with another user's published chart beside Eric's shows "2 versions" where today one row hid the other.
4. **The preferred version, in order:** the pinned version, when it is still on the shelf; else written for the reader's instrument (Decision 1); then a score over a PDF; then the person's own over the catalog's; then newest (Decision 6); then list order. A pin that names a chart no longer on the shelf is ignored, not deleted.
5. **"Yours"** is a Drive row or a hosted row whose `owner_id` is the reader's uid; everything else is "Catalog" (disagreement 4). *Superseded 2026-12-01 (`docs/decisions.md`): a Drive copy of another publisher's chart reads "Catalog".* The chooser does not name another publisher. Cost if wrong: another user's published chart reads "Catalog". To overrule: `isOwnVersion` and the `whose` copy.
6. **"Newest" is when it was added:** `added_at` (a Drive row's file creation, Task 1) else `first_published_at` (a hosted row); a version with neither comes after one with either. Cost if wrong: an edited older chart does not count as newer. To overrule: `versionStamp` in Task 1.
7. **The pin is a per-song preference** on the user doc, `preferredVersions: { <group key>: <song id> }`, written through the existing aspect registry (`preferredVersion`, scope `song`, a ref `{ title: groupKey }` with no song id, so no compat key). It is not in `SONG_KEYED_ASPECTS` (a per-chart reset does not clear it), it is cleared by "Reset everything", and Settings' reset list names it "default version". Per-song keying is otherwise unchanged (disagreement 8).
8. **Inside a setlist, and while following, the viewer offers no Versions row.** A setlist row names one chart; swapping it would change what the row opens for everyone, which is a separate feature. Cost if wrong: in a setlist the person closes the chart and opens the other version from Browse.
9. **The search overlay does not group.** It is where a person picks one exact chart to add to a setlist; it keeps one row per version and labels each when the song has two or more (Task 6). Cost if wrong: a long list of same-titled rows for a song with many versions. Open question 2.
10. **A version picked by hand is kept in the address.** When the open chart is not its song's preferred version and the song has two or more versions on this shelf, `/song/<slug>` gains `?v=<song id>`; the route opens that version when this shelf has it, else the preferred version. Without it, a reload (or the installed app resuming) would swap the chart the person was reading. A `drv:` id in a link sent to someone else names nothing on their shelf, so they get their preferred version. Cost if wrong: one more query parameter; an older build ignores it.
11. **A PDF never clashes with a score; a score save never clashes with a PDF.** `findPdfClash` compares uploaded PDFs only (same title, key and "written for" are still refused), and a BarStock save from SongForge (`saveBarstockChart`) ignores uploaded PDFs. Two scores with one title are still refused. Phase 2's "You have a score called {title}" note and the queue's `titleTaken` failure are removed; the review's "otherCopyHeld" note now covers a score too and reads "You have another version of this song" (Task 3).
12. **Bundle import keeps its rule.** A bundle chart whose title the person holds is still renamed "X (2)" (`utils/bundleImport.ts:337`), whatever the formats. Cost if wrong: a bundle's PDF of a tune the person holds as a score arrives as "Wave (2)", a separate song. To overrule: a follow-up that gives `importBundle` the relaxed rule.
13. **Legacy title-only rows keep their lookup.** A setlist or History row with no song id resolves to the first exact title on the shelf (`findShelfEntry`, `utils/chartHolding.ts:107`), not the preferred version. Such rows predate ids; changing what they open is not asked for. Open question 3.
14. **The preferred key keeps its song meaning.** Opening a version applies the person's preferred key the way a tap does today (by its song id, else the title), so a key chosen on Eric's score also opens the person's own BarStock version in that key. A PDF ignores it, as today.

---

## File Structure

- `frontend/src/content/songVersions.json` (new): every new string.
- `frontend/src/utils/songVersionsLogic.ts` (new): groups, ranks, labels. `frontend/src/storage/catalogMergeLogic.ts`, `frontend/src/types/catalog.ts`: `added_at`.
- `frontend/src/services/perSongPrefsLogic.ts`, `perSongPrefs.ts`, `userProfileService.ts`, `frontend/src/types/userProfile.ts`, `frontend/src/contexts/UserProfileContext.tsx`, `frontend/src/components/settings/resetChartsLogic.ts`, `frontend/src/hooks/usePreferredVersion.ts` (new): the pin.
- `frontend/src/storage/chartStore.ts`, `driveChartStore.ts`, `frontend/src/utils/importReviewLogic.ts`, `importQueueLogic.ts`, `frontend/src/content/pdfDetails.json`: a PDF beside a score.
- `frontend/src/components/SongVersionsDialog.tsx` (new): the chooser.
- `frontend/src/components/SongList.tsx`, `SongListItem.tsx`, `CatalogSection.tsx`, `BrowseNewSetlist.tsx`, `browseSetlistLogic.ts`, `catalogScrollLogic.ts`, `frontend/src/utils/browseSearchSubmitLogic.ts`, `frontend/src/hooks/useCatalogEnterHandlers.ts`: Browse groups.
- `frontend/src/components/searchOverlayLogic.ts`, `SearchOverlay.tsx`, `frontend/src/App.tsx`: search labels and the setlist mark.
- `frontend/src/routes/songRouteLogic.ts`, `RouteHandlers.tsx`, `frontend/src/hooks/useSongViewer.ts`, `songViewerReducer.ts`: the route and `?v=`.
- `frontend/src/utils/viewerToolbarLogic.ts`, `frontend/src/components/PDFViewer.tsx`, `BarstockViewer.tsx`, `frontend/src/App.tsx`: Versions in the viewer.
- `frontend/src/utils/grooveSyncHelpers.ts`, `docs/GROOVE_SYNC.md`: the PDF hash in song identity.
- `frontend/e2e/drive-upload.spec.ts`: end to end.

Order: 1; then 2, 3 and 9 (any order); 4 after 1 and 2; 5 after 4; 6 after 1; 7 after 1 and 2; 8 after 4 and 7; 10 after 5 to 9; 11 last.

---

### Task 1: Songs and versions, the pure logic, and the copy (Web). Tier: Sonnet; close review

**Files:**
- Create: `frontend/src/utils/songVersionsLogic.ts`, `frontend/src/utils/songVersionsLogic.test.ts`, `frontend/src/content/songVersions.json`
- Modify: `frontend/src/types/catalog.ts`, `frontend/src/storage/catalogMergeLogic.ts` (+ `catalogMergeLogic.test.ts`)

**Interfaces:**
- Consumes: `looseTitleKey` (`utils/importGuessLogic.ts`); `writtenForDefault` (`utils/pdfDetailsLogic.ts`); `isUploadedPdfSong`, `formatKey`, `Instrument`, `SongSummary` (`types/catalog.ts`); `isDriveSongId` (`types/chartRef.ts`); `displayKeyWithMode`, `pdfRowKeyLabel` (`components/songListItemLogic.ts`); `searchRowKeyText` (`components/searchOverlayLogic.ts`).
- Produces:

```ts
// types/catalog.ts, SongSummaryBase gains
/** When a Drive row's file was created (StoredChart.createdAt), ISO 8601. Drive rows only; the "newest" rule of a
 *  song's versions (chart import Phase 3). */
added_at?: string;

// utils/songVersionsLogic.ts
export interface SongGroup {
  /** songGroupKey of the song's titles. */
  key: string;
  /** The song's distinct charts, in the order the input listed them. Never empty. */
  versions: readonly SongSummary[];
}
export interface VersionContext {
  instrument: Pick<Instrument, 'transposition' | 'clef'> | null;
  uid: string | null;
  /** The song id the person pinned for this song, if any. */
  pinnedSongId?: string | null;
}
/** looseTitleKey(title); the trimmed, lower-cased title when that is empty. */
export function songGroupKey(title: string): string;
/** Rows grouped by songGroupKey, groups in order of first appearance. Two rows are one chart when they share a
 *  non-empty song_id or a non-empty chart_id: the later row stands, at the earlier row's place. */
export function groupSongs(rows: readonly SongSummary[]): SongGroup[];
/** The group, over all of `rows`, that `entry` belongs to; `{ key, versions: [entry] }` when `entry` is not in `rows`. */
export function groupOf(rows: readonly SongSummary[], entry: SongSummary): SongGroup;
export type VersionKind = 'score' | 'pdf';
export function versionKind(row: SongSummary): VersionKind;
/** A Drive row, or a hosted row whose owner_id is `uid`. */
export function isOwnVersion(row: SongSummary, uid: string | null): boolean;
/** An uploaded PDF whose written_for (absent is 'C') is writtenForDefault(instrument). Never a score (Decision 1). */
export function writtenForReader(row: SongSummary, instrument: VersionContext['instrument']): boolean;
/** added_at, else first_published_at, else null. */
export function versionStamp(row: SongSummary): string | null;
/** Decision 4 without the pin: negative when `a` is preferred. */
export function compareVersions(a: SongSummary, b: SongSummary, ctx: VersionContext): number;
/** The versions, preferred first: the pinned one (when present) first, then compareVersions, ties in list order. */
export function rankVersions(group: SongGroup, ctx: VersionContext): SongSummary[];
export function preferredVersion(group: SongGroup, ctx: VersionContext): SongSummary;
/** "Score · G Minor · Catalog", "PDF · A Minor · B♭ part · Yours", "PDF · Yours" (the chooser's line). */
export function versionLine(row: SongSummary, instrument: Instrument, uid: string | null): string;
/** The search overlay's text for a version of a song with two or more: "Score · G · Catalog", "PDF · F · B♭ part · Yours". */
export function searchVersionText(row: SongSummary, uid: string | null): string;
/** "1 version", "3 versions". */
export function versionsLabel(count: number): string;
```

**Rules:**
- `storedChartToSummary` sets `added_at: chart.createdAt` on every row it builds (BarStock, LilyPond, PDF) when `createdAt` is a non-empty string. `withHostedTwin` does not copy it (it is not a twin field).
- `versionKind`: `'pdf'` when `isUploadedPdfSong(row)`, else `'score'`.
- `compareVersions`, in order: `writtenForReader` true before false; `'score'` before `'pdf'`; own before catalog; a later `versionStamp` before an earlier one (ISO strings compare as strings), and any stamp before none; else 0. `rankVersions` sorts a copy with a stable sort and then moves the pinned version (by `song_id`) to the front when present.
- `versionLine`: parts joined by `" · "`: `copy.kind[versionKind(row)]`; for a score `displayKeyWithMode(row.default_key || 'c', instrument)`, for a PDF `pdfRowKeyLabel(row, instrument)` when not null; `copy.whose.own` or `copy.whose.catalog`.
- `searchVersionText`: `copy.kind[...]`, then `searchRowKeyText(row)` when not null, then the whose word, joined by `" · "`.
- `versionsLabel`: `copy.count.one` for 1, else `copy.count.many` with `{count}`.
- `content/songVersions.json`, exactly (Part B adds `standIn`):

```json
{
  "count": { "one": "1 version", "many": "{count} versions" },
  "rowButton": "{count} versions of {title}",
  "kind": { "score": "Score", "pdf": "PDF" },
  "whose": { "own": "Yours", "catalog": "Catalog" },
  "menuRow": "Versions",
  "dialog": {
    "heading": "Versions of {title}",
    "intro": "Tap a version to open it.",
    "firstMark": "Opens first",
    "defaultMark": "Your default",
    "openMark": "Open now",
    "makeDefault": "Make default",
    "makeDefaultLabel": "Make default: {line}",
    "clearDefault": "Clear default",
    "pinFailed": "Couldn't save your default. Check your connection and try again.",
    "close": "Close"
  }
}
```

- [ ] **Step 1: Failing tests** in `songVersionsLogic.test.ts`. Rows (all `title` as given):
  - `eric`: `{ title: 'Autumn Leaves', song_id: '2024-01-01T00:00:00.000000Z', format: 'standard', default_key: 'gm', first_published_at: '2025-01-01T00:00:00.000Z', owner_id: null }`
  - `pdfC`: `{ title: 'Autumn Leaves', song_id: 'drv:a', format: 'pdf-upload', pdf_file_id: 'a', default_key: 'gm', written_for: 'C', owner_id: 'u1', added_at: '2026-11-30T10:00:00.000Z' }`
  - `pdfBb`: as `pdfC` with `song_id: 'drv:b'`, `pdf_file_id: 'b'`, `written_for: 'Bb'`, `added_at: '2026-11-30T11:00:00.000Z'`
  - `own`: `{ title: 'Autumn leaves', song_id: 'drv:c', format: 'barstock', chart_content: 'Title: Autumn leaves\nKey: Gm\n| Gm |', default_key: 'gm', owner_id: 'u1', added_at: '2026-11-29T09:00:00.000Z' }`
  - `blue`: a hosted `'Blue Bossa'`, `song_id: 'bb-1'`.

  Cases:
  - `songGroupKey`: `'St. Louis Blues'` and `'St Louis Blues'` give one key; `'The Sheik of Araby'` and `'Sheik of Araby'` one key; `"After You've Gone"` and `'After Youve Gone'` one key; `'?!'` gives `'?!'`.
  - `groupSongs([eric, own, pdfC, blue])`: two groups, the first with key `songGroupKey('Autumn Leaves')` and versions `[eric, own, pdfC]`, the second `[blue]`. Hosted `{ title: 'Wave', song_id: 'h1', chart_id: 'eric/wave' }` then Drive `{ title: 'Wave', song_id: 'drv:l', format: 'lilypond', ly_file_id: 'l', chart_id: 'eric/wave' }`: one group, versions `[driveRow]`. Two hosted `'Wave'` rows with song ids `h1` and `h2`: one group, two versions. The same row twice: one version. Order of groups follows first appearance (`[blue, eric]` gives Blue Bossa first).
  - `groupOf([eric, own, pdfC, blue], pdfC).versions` equals `[eric, own, pdfC]`; `groupOf([blue], pdfC).versions` equals `[pdfC]`.
  - `isOwnVersion`: `pdfC` with uid `null` is true (Drive); `eric` with `'u1'` false; `{ ...eric, owner_id: 'u1' }` with `'u1'` true, with `null` false.
  - `writtenForReader`: piano (`{ transposition: 'C', clef: 'treble' }`) and `pdfC` true; piano and `{ ...pdfC, written_for: undefined }` true; trumpet and `pdfBb` true; bass (`{ transposition: 'C', clef: 'bass' }`) and `pdfC` false; any instrument and `eric` false; `null` and `pdfC` true.
  - `rankVersions({ key, versions: [eric, own, pdfC, pdfBb] }, ctx)`: piano, uid `'u1'`: `[pdfC, own, eric, pdfBb]`; trumpet: `[pdfBb, own, eric, pdfC]`; bass: `[own, eric, pdfBb, pdfC]`; piano with `pinnedSongId: eric.song_id`: `[eric, pdfC, own, pdfBb]`; piano with `pinnedSongId: 'drv:zz'`: as unpinned. `preferredVersion` is the first of each.
  - `versionLine` (piano, uid `'u1'`): `eric` gives `'Score · G Minor · Catalog'`; `pdfBb` gives `'PDF · G Minor · B♭ part · Yours'`; `{ ...pdfC, default_key: '' }` gives `'PDF · Yours'`. Trumpet: `pdfBb` gives `'PDF · A Minor · B♭ part · Yours'`.
  - `searchVersionText(pdfBb, 'u1')` is `'PDF · Gm · B♭ part · Yours'` (`searchRowKeyText` gives `'Gm · B♭ part'`); `searchVersionText(eric, 'u1')` is `'Score · Gm · Catalog'`.
  - `versionsLabel(1)` `'1 version'`, `versionsLabel(3)` `'3 versions'`.
  - `catalogMergeLogic.test.ts`: a PDF, a BarStock and a LilyPond `StoredChart` each give `added_at` equal to their `createdAt`; a Drive LilyPond row that wins over its hosted twin keeps its own `added_at` and the twin's `first_published_at`.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run both files, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: group charts into songs by title and rank a song's versions`.

### Task 2: The pinned default version (Web). Tier: Sonnet

**Files:**
- Modify: `frontend/src/services/perSongPrefsLogic.ts` (+ `perSongPrefsLogic.test.ts`), `frontend/src/services/perSongPrefs.ts` (+ `perSongPrefs.test.ts`), `frontend/src/services/userProfileService.ts` (+ its test), `frontend/src/types/userProfile.ts`, `frontend/src/contexts/UserProfileContext.tsx`, `frontend/src/components/settings/resetChartsLogic.ts` (+ `resetChartsLogic.test.ts`)
- Create: `frontend/src/hooks/usePreferredVersion.ts`, `frontend/src/hooks/usePreferredVersion.test.ts`

**Interfaces:**
- Consumes: `SongGroup`, `preferredVersion`, `rankVersions` (Task 1); `useAuth`; `useUserProfile`.
- Produces:

```ts
// perSongPrefsLogic.ts, ASPECTS gains
preferredVersion: { field: 'preferredVersions', scope: 'song', decodeEntry: decodePreferredVersionEntry },
export function decodePreferredVersionsMap(raw: unknown): Record<string, string> | undefined;
/** The pinned song id for a song's group key, or null. */
export function pinnedVersionFor(map: Record<string, string> | null | undefined, groupKey: string): string | null;

// perSongPrefs.ts
/** `songId` null clears the pin. The ref is { title: groupKey }: no song id, so no compat key. */
export async function setPreferredVersion(uid: string, groupKey: string, songId: string | null): Promise<void>;

// types/userProfile.ts (both profile shapes that carry barstockChordNames)
preferredVersions?: Record<string, string>; // song group key -> pinned song id (chart import Phase 3); sparse

// UserProfileContext value gains
setPreferredVersion: (groupKey: string, songId: string | null) => Promise<void>;

// hooks/usePreferredVersion.ts
export function usePreferredVersion(instrument: Instrument | null): {
  uid: string | null;
  /** The version a tap on the song opens. Identity changes only with the profile's pins, the uid or the instrument. */
  pick: (group: SongGroup) => SongSummary;
  rank: (group: SongGroup) => SongSummary[];
  pinnedFor: (groupKey: string) => string | null;
  setPinned: (groupKey: string, songId: string | null) => Promise<void>;
};
```

**Rules:**
- `decodePreferredVersionEntry`: a non-empty string, else undefined (skipped).
- `preferredVersion` is **not** added to `SONG_KEYED_ASPECTS` (comment why: keyed by the song's group key, which a per-chart reset never names).
- `resetEverything` also deletes `preferredVersions`.
- `userProfileService` decodes `preferredVersions` with `decodePreferredVersionsMap`, beside `barstockChordNames`. The implementer checks that no profile write in `userProfileService.ts` replaces the whole doc (every write must be `updateDoc` or a merge), so a field this build writes is never dropped by a later write of the same build.
- `UserProfileContext.setPreferredVersion` follows `setChordNames` (line 326): no-op without a user, a no-op under `IS_E2E`.
- `resetChartsLogic`: `SWEPT_MAPS` gains `['preferredVersions', 'default version']`, and `SweptProfile` gains the field. For this map the row is found by the stored **value** (a song id, through `resolveCatalogEntry` with `songID`), not the key; with no match, the key is the row's title.
- `usePreferredVersion`: `ctx` from `writtenForDefault`'s input (the instrument), `useAuth().user?.uid ?? null`, and `pinnedVersionFor(profile?.preferredVersions, group.key)`; `pick` and `rank` are `useCallback`s over those three.

- [ ] **Step 1: Failing tests.**
  - `perSongPrefsLogic.test.ts`: `ASPECTS.preferredVersion` matches `{ field: 'preferredVersions', scope: 'song' }`; `SONG_KEYED_ASPECTS` does not contain it; `decodeAspectMap('preferredVersion', { 'autumn leaves': 'drv:a', wave: '', x: 3 })` equals `{ 'autumn leaves': 'drv:a' }`; `fieldPathSegments('preferredVersion', { title: 'st louis blues' })` equals `['preferredVersions', 'st louis blues']`; `writeKeys({ title: 'st louis blues' })` has one key; `pinnedVersionFor({ 'autumn leaves': 'drv:a' }, 'autumn leaves')` is `'drv:a'`, for `'wave'` null, for an undefined map null. The contract fixture tests still pass.
  - `perSongPrefs.test.ts` (its existing `updateDoc` mock): `setPreferredVersion('u1', 'autumn leaves', 'drv:a')` writes the field path `preferredVersions` / `autumn leaves` with `'drv:a'` and `updatedAt`, nothing else; with `null` it writes `deleteField()`; `resetEverything` deletes `preferredVersions`.
  - `userProfileService` test: a doc with `preferredVersions: { 'autumn leaves': 'drv:a', bad: 7 }` decodes to `{ 'autumn leaves': 'drv:a' }`.
  - `resetChartsLogic.test.ts`: a profile `{ preferredVersions: { 'autumn leaves': '2024-01-01T00:00:00.000000Z' } }` and a catalog holding Task 1's `eric` give one row titled `'Autumn Leaves'` with aspects `['default version']`; a pin to an id not in the catalog gives a row titled `'autumn leaves'`.
  - `usePreferredVersion.test.ts` (`renderHook`; mock `useAuth` uid `'u1'` and `useUserProfile` with `profile.preferredVersions` and a spied `setPreferredVersion`): piano with no pins, `pick` of Task 1's Autumn Leaves group is `pdfC`; with `{ [group.key]: eric.song_id }` it is `eric`; `setPinned(group.key, eric.song_id)` calls `setPreferredVersion(group.key, eric.song_id)`; `pick` keeps its identity across a re-render with the same profile.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the six files, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: a person can pin one version of a song as their default`.

### Task 3: A PDF beside a score (Web). Tier: Sonnet; close review

**Files:**
- Modify: `frontend/src/storage/chartStore.ts` (+ `chartStore.test.ts`), `frontend/src/storage/driveChartStore.ts` (+ `driveChartStore.test.ts`), `frontend/src/utils/importReviewLogic.ts` (+ `importReviewLogic.test.ts`), `frontend/src/utils/importQueueLogic.ts` (+ `importQueueLogic.test.ts`), `frontend/src/content/pdfDetails.json`, `frontend/src/components/ImportPdfsDialog.tsx` (+ its test, only where a `titleTaken` case was asserted)

**Interfaces:**
- Consumes: `songGroupKey` (Task 1).
- Produces:

```ts
// chartStore.ts
/** Decision 11: another uploaded PDF clashes only when its title (chartTitleKey), key (pageKeyChoice; absent equals
 *  absent) and written for (absent is 'C') all match. A score never clashes with a PDF. `sameLabels` is always true. */
export function findPdfClash(...): { chart: TitleClashCandidate; sameLabels: true } | undefined; // same parameters
/** `scoresOnly`: uploaded PDFs are not counted (a score save beside a PDF of its title). */
export function findDuplicateTitle(charts: readonly StoredChart[], title: string, exceptId?: string, opts?: { scoresOnly?: boolean }): StoredChart | undefined;
```

**Rules:**
- `findPdfClash` skips every candidate whose `format` is not `'pdf-upload'`.
- `saveBarstockChart`, in both stores (`driveChartStore.ts:125`, `chartStore.ts:170`), calls `findDuplicateTitle(..., { scoresOnly: true })`. `saveImportedChart` and `updateImportedChart` (bundle import) are unchanged (Decision 12).
- `importReviewLogic`: the `titleTaken` note kind is removed (from `RowNote`, `BLOCKING`, `noteLine`); a held clash is always `alreadyHeld`. `otherCopyHeld` is added when the row's title is not empty, there is no held clash, and some held chart (any format) has `songGroupKey(c.title) === songGroupKey(title)`.
- `importQueueLogic.importFailureOf`: a `DuplicateTitleError` is always `'duplicate'`; the `'titleTaken'` failure kind is removed.
- `content/pdfDetails.json`: remove `import.notes.titleTaken` and `import.saving.failure.titleTaken`; `import.notes.otherCopyHeld` becomes `"You have another version of this song"`.

- [ ] **Step 1: Failing tests.**
  - `chartStore.test.ts`: `findPdfClash` with a held BarStock `'Wave'` and `{ title: 'Wave', writtenFor: 'C' }` is undefined; Phase 2's PDF-against-PDF cases still pass, now with `sameLabels: true` only. InMemory: holding a BarStock `'Wave'`, `uploadPdf('Wave', blob, { writtenFor: 'C' })` resolves; holding a PDF `'Wave'`, `saveBarstockChart('Wave', …)` resolves; holding a BarStock `'Wave'`, `saveBarstockChart('Wave', …)` still rejects `DuplicateTitleError`; `saveImportedChart` of a BarStock `'Wave'` while a PDF `'Wave'` is held still rejects.
  - `driveChartStore.test.ts`: the same two accepts with its fake client (`createFile` called once each).
  - `importReviewLogic.test.ts`: held `[{ id: 'drv:s', title: 'St. Louis Blues', format: 'barstock' }]`, a row `'St Louis Blues'` read: not skipped, notes `[{ kind: 'otherCopyHeld' }]` (plus `alsoInCatalog` when the catalog index has it); Phase 2's "titleTaken" test is rewritten to this; a held PDF with the same labels still gives `alreadyHeld` and skips the row.
  - `importQueueLogic.test.ts`: `new DuplicateTitleError('x')` and `new DuplicateTitleError('x', true)` both give `'duplicate'`.
  - `pdfDetails` copy test (Phase 2's count of keys): `notes` no longer has `titleTaken`; `saving.failure` has the six keys `network`, `quota`, `reconnect`, `duplicate`, `stopped`, `other`.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the changed files, `bundleImport.test.ts`, `SongwriterView*.test.tsx`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: a PDF is accepted beside your own score of the same title, as another version of the song`.

### Task 4: The versions chooser (Web). Tier: Sonnet

**Files:**
- Create: `frontend/src/components/SongVersionsDialog.tsx`, `frontend/src/components/SongVersionsDialog.test.tsx`

**Interfaces:**
- Consumes: `SongGroup`, `versionLine` (Task 1); `usePreferredVersion` (Task 2); `Modal`; copy `dialog.*`.
- Produces:

```ts
export function SongVersionsDialog(props: {
  group: SongGroup;
  instrument: Instrument;
  /** The version the viewer shows: marked "Open now" and not offered. Absent from Browse. */
  openSongId?: string | null;
  /** Called with the version tapped. The parent closes the dialog and opens it. */
  onOpen: (version: SongSummary) => void;
  onClose: () => void;
}): JSX.Element;
```

**Rules:**
- Built on `Modal`, as `EditPdfDetailsDialog` is (same panel classes and width), `titleId` its heading. Heading `dialog.heading` with `{title}` the first ranked version's title; under it `dialog.intro`.
- A list (`<ul>`) of `rank(group)`, one `<li>` each:
  - the open version (`song_id === openSongId`): its `versionLine` as text and `dialog.openMark`; no open button;
  - every other: a button whose accessible name and text is its `versionLine`, calling `onOpen(version)`;
  - beside it, when it is the pinned one: the text `dialog.defaultMark` and a button `dialog.clearDefault` (calls `setPinned(group.key, null)`); when nothing is pinned and it is the first ranked: the text `dialog.firstMark`; otherwise a button `dialog.makeDefault` with `aria-label` `dialog.makeDefaultLabel` (`{line}` its `versionLine`), calling `setPinned(group.key, version.song_id)`. A version with no `song_id` cannot be pinned (no button).
- A rejected `setPinned` shows `dialog.pinFailed` in `role="alert"` until the next pin attempt.
- Footer: a button `dialog.close` calling `onClose`. Escape and the backdrop close it (`Modal`'s defaults).
- No mount in this task (Tasks 5 and 8 mount it).

- [ ] **Step 1: Failing tests** in `SongVersionsDialog.test.tsx` (mock `@/hooks/usePreferredVersion` with Task 1's ranking for piano and a spied `setPinned`; Task 1's rows; instrument piano):
  - (a) The group is `{ key, versions: [eric, own, pdfC, pdfBb] }`. Heading `Versions of Autumn Leaves`; buttons named `PDF · G Minor · Yours` (`pdfC`), `Score · G Minor · Yours` (the BarStock `own`), `Score · G Minor · Catalog` (`eric`), `PDF · G Minor · B♭ part · Yours` (`pdfBb`), in that order; the first row shows `Opens first`.
  - (b) Clicking `Score · G Minor · Catalog` calls `onOpen(eric)`.
  - (c) `Make default: Score · G Minor · Catalog` calls `setPinned(group.key, eric.song_id)`.
  - (d) With `pinnedFor` returning `eric.song_id`: the Eric row is first and shows `Your default` and a `Clear default` button, which calls `setPinned(group.key, null)`; no row shows `Opens first`.
  - (e) `openSongId: 'drv:a'`: the `pdfC` row has no button named for its line and shows `Open now`.
  - (f) `setPinned` rejecting: `Couldn't save your default. Check your connection and try again.` in an alert.
  - (g) `Close` and Escape call `onClose`.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the file, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: a chooser that lists a song's versions and sets the default`.

### Task 5: Browse shows one row per song (Web). Tier: Opus

**Files:**
- Modify: `frontend/src/components/SongList.tsx`, `SongListItem.tsx`, `CatalogSection.tsx`, `BrowseNewSetlist.tsx`, `browseSetlistLogic.ts` (comment only), `catalogScrollLogic.ts` (+ `catalogScrollLogic.test.ts`), `frontend/src/utils/browseSearchSubmitLogic.ts` (+ `browseSearchSubmitLogic.test.ts`), `frontend/src/hooks/useCatalogEnterHandlers.ts` (+ `useCatalogEnterHandlers.test.ts`), `frontend/src/App.tsx`
- Create: `frontend/src/components/SongList.versions.test.tsx`, `frontend/src/components/BrowseNewSetlist.versions.test.tsx`

**Interfaces:**
- Consumes: Tasks 1, 2, 4.
- Produces:

```ts
// browseSearchSubmitLogic.ts: listRowKey and dedupeByTitle are deleted (no callers remain)
/** Home's Enter: the preferred version of the first song drawn. Null when the query is empty or spaces, or nothing is shown. */
export function firstShownSong(visibleSongs: SongSummary[], query: string, pick: (group: SongGroup) => SongSummary): SongSummary | null;
// catalogScrollLogic.ts
/** Index, among the songs SongList draws, of the first whose first version's sortLetter is `letter`; -1 if none. */
export function letterJumpIndex(songs: readonly SongSummary[], letter: string): number;
// SongListItem props gain
/** Two or more: the song's version count, drawn as a button under the title. */
versionCount?: number;
onShowVersions?: () => void;
// BrowseNewSetlist props gain
instrument: Instrument;
// useCatalogEnterHandlers Args gain
pickVersion: (group: SongGroup) => SongSummary;
```

**Rules and mount sites:**
- `SongList`: `const groups = useMemo(() => groupSongs(songs), [songs])`; `const { pick } = usePreferredVersion(instrument)`; each drawn card is `SongListItem` with `song={pick(group)}`, `versionCount={group.versions.length > 1 ? group.versions.length : undefined}`, `onShowVersions={() => setVersionsOf(group)}`; the React key is `group.key`; the nav handler's count is `groups.length`, and it returns at once while `versionsOf !== null` (arrow keys belong to the dialog). SongList owns `const [versionsOf, setVersionsOf] = useState<SongGroup | null>(null)` and mounts `{versionsOf && <SongVersionsDialog group={versionsOf} instrument={instrument} onOpen={(v) => { setVersionsOf(null); void onOpenSong(v); }} onClose={() => setVersionsOf(null)} />}` after the grid. `onOpenSong` is the parent's (`CatalogSection`'s, from Home: `handleHomePaneOpenSong` in `App.tsx:853`), unchanged: it opens any row it is handed.
- `SongListItem`: when `versionCount` is set, a `<button type="button">` under the title (under the composer line when there is one), text `versionsLabel(versionCount)`, `aria-label` `copy.rowButton` with `{count}` and `{title}`, classes `text-xs text-accent hover:underline`; its click calls `e.stopPropagation()` then `onShowVersions()`. Everything else in the card is unchanged and reads the `song` it is given.
- `CatalogSection`: "End of list ({n} songs)" counts `groupSongs(songs).length`; `<BrowseNewSetlist … instrument={instrument} />`.
- `BrowseNewSetlist`: `const { pick } = usePreferredVersion(instrument)`; `rows = groupSongs(songs).map(pick)`; the offer counts and creates from those rows (one item per song, the preferred version). Its doc comment says so.
- `useCatalogEnterHandlers`: `firstShownSong(rowsForTypedQuery(), searchQuery, pickVersion)`.
- `App.tsx`: `const { pick: pickVersion } = usePreferredVersion(instrument);` once, near `useCatalogEnterHandlers` (line ~840), passed as `pickVersion`. Tasks 7 and 8 reuse this one call.

- [ ] **Step 1: Failing tests.**
  - `SongList.versions.test.tsx` (mock `useUserProfile` as `SongList*.test.tsx` do, plus `preferredVersions`; mock `useAuth` uid `'u1'`; Task 1's rows; piano): songs `[eric, pdfC, blue]`: two cards; exactly one heading `Autumn Leaves`; a button named `2 versions of Autumn Leaves`; clicking the card calls `onOpenSong(pdfC)`; clicking the versions button does not call `onOpenSong` and opens a dialog headed `Versions of Autumn Leaves`; clicking `Score · G Minor · Catalog` there calls `onOpenSong(eric)` and the dialog is gone; `ArrowDown` while the dialog is open sets no highlighted card; the Blue Bossa card has no versions button. With `preferredVersions: { [songGroupKey('Autumn Leaves')]: eric.song_id }`, the card opens `eric`.
  - `catalogScrollLogic.test.ts`: `letterJumpIndex([alpha, hostedWave, pdfWave, xylo], 'X')` is 2; `[alpha, hostedWave, hostedWave2, xylo]` with distinct song ids, `'X'` is 2.
  - `browseSearchSubmitLogic.test.ts`: `firstShownSong([eric, pdfC], 'aut', (g) => g.versions[1])` is `pdfC`; `firstShownSong([], 'x', pick)` and `firstShownSong([eric], '  ', pick)` are null. The old `dedupeByTitle` tests are deleted.
  - `useCatalogEnterHandlers.test.ts`: Enter opens what `pickVersion` returns for the first group.
  - `BrowseNewSetlist.versions.test.tsx` (mock `useSetlists` with a spied `createSetlistFromItems`): songs `[eric, pdfC, blue]`, query `'a'`, piano: the offer names 2 songs; creating passes two items, the first with `songID: 'drv:a'`, the second `songID: 'bb-1'`.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the five files, `SongList*.test.tsx`, `BrowseNewSetlist*.test.tsx`, `CatalogSection*.test.tsx`, `HomePage*.test.tsx`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: Browse shows one row per song, opens the preferred version, and lists the rest`.

### Task 6: Search labels versions and marks setlist membership by chart (Web). Tier: Sonnet

**Files:**
- Modify: `frontend/src/components/searchOverlayLogic.ts` (+ `searchOverlayLogic.test.ts`), `frontend/src/components/SearchOverlay.tsx`, `frontend/src/App.tsx`
- Create: `frontend/src/components/SearchOverlay.versions.test.tsx`

**Interfaces:**
- Consumes: `groupSongs`, `songGroupKey`, `searchVersionText` (Task 1); `RowPointer`, `driveFileIdOf` (`types/chartRef.ts`); `normalizeForSearch`.
- Produces:

```ts
// searchOverlayLogic.ts
/** A setlist item names this row: the same song id (a suffixed drv: id by its file), the hosted id a Drive-won row
 *  stands in for, or the same chart id; an item with neither id by its normalised title. */
export function isSetlistMember(song: SongSummary, items: readonly RowPointer[]): boolean;
export function partitionSetlistResults(results: SearchResult[], setlistItems: readonly RowPointer[] | null | undefined): SetlistSearchGroups;
export function getSpinPool(filteredResults: SearchResult[], setlistItems: readonly RowPointer[] | null, catalog: SongSummary[]): SongSummary[];
// SetlistSearchLoad, LoadedSetlistSearchAccess and SetlistSearchAccess: `titles` becomes `items: RowPointer[]` (null in NO_SETLIST_SEARCH_ACCESS)
// SearchOverlay props: `setlistTitles` becomes `setlistItems?: readonly RowPointer[] | null`
```

**Rules and mount sites:**
- `SearchOverlay`: `const uid = useAuth().user?.uid ?? null`; `const multi = useMemo(() => new Set(groupSongs(catalog).filter((g) => g.versions.length > 1).map((g) => g.key)), [catalog])`; each row's key text is `multi.has(songGroupKey(song.title)) ? searchVersionText(song, uid) : searchRowKeyText(song)`. Rows, order, actions and Enter are otherwise unchanged.
- `App.tsx`: `SetlistDetail`'s effect (line ~220) sends `items: setlist.items.map(({ songTitle, songID, chartId }) => ({ songTitle, songID, chartId }))` in place of `titles`; `handleSetlistLoaded` stores them; `currentSetlistTitles` becomes `currentSetlistItems`; `<SearchOverlay setlistItems={currentSetlistItems} … />`. No other reader of the titles exists (checked: `App.tsx:599` and `:1751` only).

- [ ] **Step 1: Failing tests.**
  - `searchOverlayLogic.test.ts`, `isSetlistMember`: item `{ songTitle: 'Wave', songID: 'h1' }` is a member for the hosted `Wave` `h1`, not for PDF `drv:a`; item `{ songTitle: 'Wave', songID: 'drv:a' }` for PDF `drv:a` only; item `{ songTitle: 'Wave', songID: 'drv:a#Wave' }` for `drv:a`; item `{ songTitle: 'Wave', chartId: 'nico/wave' }` for a row with `chart_id: 'nico/wave'`; legacy `{ songTitle: 'wave' }` for both `Wave` rows; a Drive row with `hosted_twin: { song_id: 'h1', title: 'Wave' }` for item `h1`. `partitionSetlistResults` and `getSpinPool` follow it (existing tests move from titles to items).
  - `resolveSetlistSearchAccess` tests carry `items`.
  - `SearchOverlay.versions.test.tsx` (props as `SearchOverlay.initialQuery.test.tsx`; mock `useAuth` uid `'u1'`): catalog hosted `Wave` (`'f'`, `h1`) and PDF `Wave` (`'f'`, `'Bb'`, `drv:b`), query `wave`: rows read `Score · F · Catalog` and `PDF · F · B♭ part · Yours`; a catalog with one `Wave` reads `F` as today. Context `'setlist'` with `setlistItems=[{ songTitle: 'Wave', songID: 'h1' }]` and `canWriteSetlist`: the hosted row is above the divider with `Open`, the PDF row below "Elsewhere in the catalog" with `Add`.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the three files, `SearchOverlay*.test.tsx`, `App*.test.tsx` that mount `SetlistDetail`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: search tells a song's versions apart, and marks only the version a setlist names`.

### Task 7: The route opens the preferred version, and keeps a version picked by hand (Web). Tier: Opus

**Files:**
- Modify: `frontend/src/routes/songRouteLogic.ts` (+ `songRouteLogic.test.ts`), `frontend/src/routes/RouteHandlers.tsx`, `frontend/src/hooks/useSongViewer.ts`, `frontend/src/hooks/songViewerReducer.ts` (+ its test), `frontend/src/App.tsx`
- Create: `frontend/src/routes/SongRoute.versions.test.tsx`, `frontend/src/hooks/useSongViewer.versions.test.tsx`

**Interfaces:**
- Consumes: `groupOf`, `SongGroup` (Task 1); `pickVersion` (Task 5's App call); `findRowForOpenSong` (`utils/chartHolding.ts`).
- Produces:

```ts
// songRouteLogic.ts
// resolveSongRouteDecision args gain:
/** The `v` query parameter: a song id picked by hand (Decision 10). */
version?: string | null;
/** The preferred version of a song; identity when absent (the first slug match, as before). */
preferredOf?: (group: SongGroup) => SongSummary;
/** `v` for the open chart: its song id when its song has two or more versions on the shelf and it is not the
 *  preferred one, else null. */
export function versionParamFor(catalog: readonly SongSummary[], songID: string | null | undefined, preferredOf: (group: SongGroup) => SongSummary): string | null;
/** `search` (from encodeUrlSearch: '' or '?…') with `v=<encoded value>` appended, or unchanged for null. */
export function withVersionParam(search: string, value: string | null): string;
// SongRoute props: onOpenSong(song: SongSummary, key, octave, extras); new prop preferredOf
// useSongViewer: openFromRoute(entry: SongSummary, concertKey, octaveOffset, extras); SongViewerDeps gains
versionParam?: (songID: string | null | undefined) => string | null;
// songViewerReducer: the NAVIGATE_TO_SONG effect gains
songID?: string | null;
```

**Rules and mount sites:**
- `resolveSongRouteDecision`: after `findSongBySlug` finds `song`, `const group = groupOf(catalog, song)`; the decision's song is the version whose `song_id === version` when there is one in `group.versions`, else `(preferredOf ?? ((g) => song))(group)`. Every other branch (wait, skip, not-found) is unchanged.
- `SongRoute`: reads `searchParams.get('v')`; passes `version` and its `preferredOf` prop; calls `onOpenSong(decision.song, key, octave, extras)` (the row, not its title). `resolveRouteParams` is unchanged.
- `openFromRoute(entry, …)`: `const catalogEntry = cat.find((s) => !!entry.song_id && s.song_id === entry.song_id) ?? entry`; every branch reads it; the generic branch's `renderChart` title is `catalogEntry.title`; `catalogIndex` is `cat.indexOf(catalogEntry)`. Nothing else in it changes.
- `songViewerReducer`: `navigateToSongEffect` takes the open chart's song id (`action.metadata.songID` for `OPEN_PDF`; the BarStock open's song id for its open; the viewer's for the effects at lines ~812, ~895, ~938, ~1142) and puts it on the effect.
- `useSongViewer.executeSideEffects`, `NAVIGATE_TO_SONG`: `const path = \`/song/${effect.slug}${withVersionParam(effect.keyParam, deps.versionParam?.(effect.songID) ?? null)}\``.
- `App.tsx`: `useSongViewer({ …, versionParam: (songID) => versionParamFor(catalog, songID, pickVersion) })` (a `useCallback` over `catalog` and `pickVersion`); the `SongRoute` mount (line ~1609) gains `preferredOf={pickVersion}`.
- `shouldSkipSongRoute` is unchanged: a version switch keeps the slug, so a route already showing that title skips.

- [ ] **Step 1: Failing tests.**
  - `songRouteLogic.test.ts`: catalog `[eric, pdfC]`, slug `autumn-leaves`, `preferredOf` picking `pdfC`: `{ kind: 'open', song: pdfC }`; with `version: eric.song_id`: `eric`; with `version: 'drv:zz'`: `pdfC`; without `preferredOf`: `eric` (as before). `versionParamFor([eric, pdfC], 'drv:a', pickPdfC)` is null; `versionParamFor([eric, pdfC], eric.song_id, pickPdfC)` is `eric.song_id`; with one version, null; an unknown id, null. `withVersionParam('', 'drv:a')` is `'?v=drv%3Aa'`; `withVersionParam('?key=g', 'drv:a')` is `'?key=g&v=drv%3Aa'`; `withVersionParam('?key=g', null)` is `'?key=g'`.
  - `songViewerReducer` test: `OPEN_PDF` from a catalog source with `metadata.songID: 'drv:a'` gives a `NAVIGATE_TO_SONG` effect with `songID: 'drv:a'`.
  - `SongRoute.versions.test.tsx` (as `SongRoute.drivePending.test.tsx` mounts it): at `/song/autumn-leaves?v=2024-01-01T00%3A00%3A00.000000Z` with catalog `[eric, pdfC]` and `preferredOf` picking `pdfC`, `onOpenSong` is called once with `eric` (the object); at `/song/autumn-leaves`, with `pdfC`.
  - `useSongViewer.versions.test.tsx` (as `useSongViewer.integration.test.tsx` sets up the store and navigate spy): catalog hosted `Wave` and PDF `Wave` (`drv:b`); `openFromRoute(pdfWave, '', 0)` reads the PDF blob for `b` and the viewer's `metadata.songID` is `drv:b`; `openBrowseSong(pdfWave)` with `versionParam: () => 'drv:b'` navigates to `/song/wave?v=drv%3Ab`; with `versionParam` returning null, to `/song/wave`.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the five files, `SongRoute*.test.tsx`, `useSongViewer*.test.tsx`, `songViewerReducer*.test.ts`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: a song's link opens its preferred version, and a version picked by hand survives a reload`.

### Task 8: Versions in the viewer's menu (Web). Tier: Opus; closest review

**Files:**
- Modify: `frontend/src/utils/viewerToolbarLogic.ts` (+ its test), `frontend/src/components/PDFViewer.tsx`, `frontend/src/components/BarstockViewer.tsx`, `frontend/src/hooks/useSongViewer.ts`, `frontend/src/hooks/songViewerReducer.ts` (+ its test), `frontend/src/App.tsx`
- Create: `frontend/src/components/PDFViewer.versions.test.tsx`, `frontend/src/components/BarstockViewer.versions.test.tsx`, `frontend/src/App.versions.test.tsx`

**Interfaces:**
- Consumes: Tasks 1, 2, 4, 7; copy `menuRow`.
- Produces:

```ts
// viewerToolbarLogic.ts: PdfToolbarItem and BarstockToolbarItem gain 'versions' (menu-only); both `present` records
// gain `versions?: boolean`. PDF priority: after 'chordChart'. BarStock priority: after 'sheetMusic', before 'feedback'.
// PDFViewer and BarstockViewer props gain
/** The open chart's song has two or more versions here (App decides when). Adds "Versions" to ⋯. */
onShowVersions?: () => void;
// useSongViewer return gains
/** Opens `version` in place of the open chart: the same source (close goes where it would have), the address
 *  replaced, not pushed. */
switchVersion: (version: SongSummary) => Promise<boolean>;
// openBrowseSong gains a fourth parameter
opts?: { replaceUrl?: boolean };
// OPEN_PDF and OPEN_BARSTOCK actions gain
replaceUrl?: boolean;
```

**Rules and mount sites:**
- Each viewer renders the `'versions'` menu item as its other menu-only rows are rendered: a button `aria-label` `copy.menuRow`, an icon from `react-icons/pi` already in use for lists (`PiStackBold` if present in the installed version, else `PiListBold`), text `copy.menuRow`; it closes the menu, then calls `onShowVersions()`. In `PDFViewer` it sits with the other overflow rows (`row.overflow`), so it is never in the pill.
- The reducer: with `replaceUrl` and a source that is not `'setlist'`, an open pushes `NAVIGATE_TO_SONG` with `replace: true` whatever the source (a `'route'` or `'spin'` source included); without it, nothing changes.
- `switchVersion(version)`: `openBrowseSong(version, undefined, state.source ?? undefined, { replaceUrl: true })`, the source read through a ref as the other opens read theirs.
- **App.tsx:**
  - `const [versionsOpen, setVersionsOpen] = useState(false);` beside `editingDetails`.
  - `const openGroup = useMemo(() => (openEntry ? groupOf(catalog, openEntry) : null), [catalog, openEntry]);`
  - `const canShowVersions = !!openGroup && openGroup.versions.length > 1 && !isFollowing && !songViewer.navigation;` (Decision 8: `navigation` is set exactly when the chart came from a setlist).
  - `PDFViewer` (line ~1630): `onShowVersions={canShowVersions ? () => setVersionsOpen(true) : undefined}`; `covered={viewerCovered || editingDetails !== null || versionsOpen}`.
  - `BarstockViewer` (line ~1670): `onShowVersions={canShowVersions && !songViewer.viewer.derived ? () => setVersionsOpen(true) : undefined}` (not on the chords view, which has Sheet music); `covered={viewerCovered || versionsOpen}`.
  - Beside the `EditPdfDetailsDialog` mount: `{versionsOpen && openGroup && instrument && <SongVersionsDialog group={openGroup} instrument={instrument} openSongId={openEntry?.song_id ?? null} onOpen={(v) => { setVersionsOpen(false); void songViewer.switchVersion(v); }} onClose={() => setVersionsOpen(false)} />}`. App does nothing else with either callback.
  - `useEffect(() => { if (!songViewer.viewer) setVersionsOpen(false); }, [songViewer.viewer]);` so a closed chart never leaves the chooser up.
  - `appDialogOpen` (line ~1179) gains `|| versionsOpen`.
  - Line 992 (Spin): `buildMetadata(pick.title, pick.default_key, genResult, pick)`, the title find removed.
  - Line 1332: `barstockUpdatedAt` from `findRowForOpenSong(catalog, barstockViewer.songID, barstockViewer.songTitle)` when it is a BarStock row.

- [ ] **Step 1: Failing tests.**
  - `viewerToolbarLogic` test: with `versions: true` both layouts list `'versions'` in `overflow` and never in `inline`, at 390 and 1440 px; with it absent, nowhere.
  - `PDFViewer.versions.test.tsx` (as the viewer's existing tests mount it): with `onShowVersions`, opening ⋯ shows `Versions`; clicking it calls the spy once and closes the menu; without the prop there is no `Versions`.
  - `BarstockViewer.versions.test.tsx`: the same.
  - Reducer: `OPEN_PDF` with `replaceUrl: true` and source `{ from: 'route' }` gives `NAVIGATE_TO_SONG` with `replace: true`; with source `{ from: 'setlist', … }` no navigate; without `replaceUrl` and a route source, no navigate (as before).
  - `useSongViewer.versions.test.tsx` (Task 7's file, added case): open hosted `Wave` through `openBrowseSong` with source `{ from: 'search', returnPath: '/' }`, then `switchVersion(pdfWave)`: the viewer's `metadata.songID` is `drv:b`, the last `navigate` call has `{ replace: true }`, and `close()` navigates to `'/'`.
  - `App.versions.test.tsx` (modelled on `App.chordsView.test.tsx`: same mocks; `PDFViewer` and `SongVersionsDialog` mocked to capture props; a viewer open on hosted `Wave` with a PDF `Wave` on the shelf): `PDFViewer` gets `onShowVersions`; calling it mounts `SongVersionsDialog` with a group of two and `openSongId` the hosted id, and `PDFViewer` re-renders `covered`; its `onOpen(pdfWave)` unmounts the dialog and calls `switchVersion(pdfWave)`. With one `Wave` on the shelf, no `onShowVersions`. With the viewer opened from a setlist (`navigation` set), none. Following, none.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the six files, `App.chordsView.test.tsx`, `PDFViewer*.test.tsx`, `BarstockViewer*.test.tsx`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: the viewer's menu lists the song's versions and swaps the chart in place`.

### Task 9: Two PDFs of one title are two songs to Groove Sync (Web). Tier: Sonnet; close review

**Files:**
- Modify: `frontend/src/utils/grooveSyncHelpers.ts` (+ `grooveSyncHelpers.test.ts`), `docs/GROOVE_SYNC.md`

**Rules:**
- `sharedSongIdentity`: unchanged for every share except one with no `chartId`, `source: 'pdf'` and a `version`, which appends `'\u0000' + version`. Every other identity string, and so every other load key, stays exactly as it is.
- `docs/GROOVE_SYNC.md`, "Song identity": one sentence added: an uploaded PDF with no chart id adds the hash of its bytes, so two same-titled PDFs are two songs.

- [ ] **Step 1: Failing tests** in `grooveSyncHelpers.test.ts`: two shares `{ title: 'Wave', source: 'pdf', version: 'a' }` and `{ …, version: 'b' }` are not `isSameSharedSong`, and `detectChanges` reports `songChanged: 'Wave'`; the same version twice is the same song; `{ title: 'Wave', source: 'pdf', chartId: 'nico/wave', version: 'a' }` and the same with `version: 'b'` are still the same song; a hosted share's identity string equals its value before this task (pin it with a literal). `buildFollowerSongKey` of the two PDF shares differ.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the file, `grooveSyncLeaderWriterLogic.test.ts`, `grooveSyncFollowerLogic.test.ts`, `GrooveSyncFollower*.test.tsx`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: Groove Sync tells two uploaded PDFs of one title apart by their bytes`.

### Task 10: End to end (Web). Tier: Sonnet

**Files:**
- Modify: `frontend/e2e/drive-upload.spec.ts`

**Interfaces:**
- Consumes: the in-memory seam (`e2e-drive-seed`) and the profile overrides (`e2e-profile-overrides`, `src/e2e/seam.ts:89`); `mock.pdf`; copy read with `readFileSync` of `src/content/songVersions.json`, as the file reads `pdfDetails.json`. The e2e profile is piano.

- [ ] **Step 1: Write the tests** in the `Drive storage slice 1 (in-memory seam)` describe:
  - Rewrite `one title in two pitches, and not twice in one`: after the two uploads, exactly one heading `Mock Wave` and a button `2 versions of Mock Wave`; the third upload's alert is unchanged and still one heading.
  - `a PDF titled like a catalog song is one song with two versions`: at `/browse`, upload `mock.pdf` titled `Lush Life` with "Concert (C)". One heading `Lush Life`; a button `2 versions of Lush Life`; click it: a dialog headed `Versions of Lush Life` with buttons named `PDF · Yours` and `Score · A♭ Major · Catalog`, and the PDF's row shows `Opens first`; Close; click the `Lush Life` card: the PDF viewer opens with no key chip (`Chart Options` absent), as the existing upload test checks.
  - `the viewer lists the versions`: with the upload above open in the viewer, open ⋯ (`More options`), click `Versions`: the dialog shows `Open now` and a button `Score · A♭ Major · Catalog`; Escape closes it and the PDF is still shown.
  - `a trumpet player's song opens the score first`: `e2e-profile-overrides` `{ "instrument": "trumpet" }`; upload `Lush Life` "Concert (C)": the `Lush Life` card shows the score's key button (`B♭ Major`, the written key of A♭ for B♭), not the PDF's label.
  - `a PDF beside your score`: only if the seam's seed accepts a BarStock chart (`format: 'barstock'`, `content` with `Title: Mock Song`); seed one, upload `mock.pdf` titled `Mock Song`: no alert, one heading `Mock Song`, a button `2 versions of Mock Song`. If the seed does not accept it, skip this case and say so in the PR body.
  - The existing tests pass unchanged except the rewritten one.
- [ ] **Step 2: Run** `PLAYWRIGHT_PORT=5189 npm --prefix <tree>/frontend run test:e2e -- e2e/drive-upload.spec.ts --project=chromium` (headless, the config's default): PASS.
- [ ] **Step 3: Commit** `Web: e2e for a song's versions in Browse, the chooser and the viewer`.

### Task 11: Ship to a draft PR (the controller)

- [ ] The full frontend gates; a whole-branch review (Opus) that reads every caller of `groupSongs`, `firstShownSong`, `letterJumpIndex`, `openFromRoute`, `openBrowseSong` and `findPdfClash`, every mount of `SongVersionsDialog`, and both viewers' menus; one fix wave.
- [ ] Headless on Edge with `PLAYWRIGHT_PORT=5189`: `e2e/drive-upload.spec.ts`, `e2e/home-narrow.spec.ts`, `e2e/home-browse-address.spec.ts`: PASS.
- [ ] Draft PR `Web: song and versions: one row per song in Browse, a chooser, a default per song, and the preferred version from links`. Not merged. Its body carries "Decisions made in this plan", "Where the spec, the brief and the code disagree", "Compatibility" and the By eye steps below. Part B is not in it.

## Review Focus

1. No version is ever unreachable: Browse, the chooser, search, Home's Enter, New setlist, the letter jump, the route with and without `v`. (Tasks 5, 6, 7)
2. The preferred version is one function (`rankVersions`, through `usePreferredVersion`) at every call site: SongList, BrowseNewSetlist, Home's Enter, the route, `versionParamFor`. (Tasks 2, 5, 7)
3. A version switch in the viewer replaces the address, keeps the close destination, and is never offered inside a setlist or a follow. (Task 8)
4. A PDF and a score of one title are both accepted; two PDFs with the same labels and two scores of one title are still refused; bundle import is unchanged. (Task 3)
5. Groove Sync identity changes only for a PDF share with no chart id. (Task 9)

## Compatibility

- **`preferredVersions`** is a new map on `users/{uid}`, which only its owner writes (`firestore.rules:64`); no rule names profile fields, so no rules change. An older build ignores the map: it shows separate rows (Phase 2's Browse) and never reads or writes a pin. An older build's "Reset everything" leaves the map (it deletes named fields only); the next reset from this build clears it.
- **Grouping** is display only. Nothing stored changes shape; an older build on the same account shows today's rows.
- **`added_at`** is computed on the device from Drive's `createdAt`; nothing new is stored.
- **`?v=`**: an older build's route reads `key`, `octave`, `lyrics`, `tempo` and `ts` only, ignores `v`, and opens the first row with the title. A share link (`buildSongShareUrl`) never carries `v`.
- **A PDF beside a score**: both live in Drive as before. An older build refuses the same upload on its own device, and shows both rows (it keys PDF rows by song id).
- **Groove Sync** (Task 9): no wire field changes. Identity is computed on each device for its own decisions (banner, load key, the leader's writer); an older follower keeps treating two same-titled PDFs with no id as one song, as today.
- **Setlists**: no item field changes in Part A. Adding a song adds the open version's pointer, as today.

## By eye, after merge

Each on https://www.musicforge.org, signed in with Google Drive connected, the instrument set to Piano unless the step says otherwise. You need one PDF of a tune that is also in the catalog (Autumn Leaves is used below; any catalog title works).

1. One row, two versions. Go to https://www.musicforge.org/browse, tap Upload a PDF (the upload icon in the menu bar), pick your Autumn Leaves PDF, Title "Autumn Leaves", Written for "Concert (C)", tap Add. Pass: Browse shows one "Autumn Leaves" card with "2 versions" under the title. Fail: two "Autumn Leaves" cards, or no "2 versions".
2. The preferred version. At https://www.musicforge.org/browse, tap the Autumn Leaves card (not "2 versions"). Pass: your PDF opens (no key chip). Fail: Eric's score opens.
3. The chooser. Close the chart, tap "2 versions" on the Autumn Leaves card. Pass: "Versions of Autumn Leaves" lists "PDF · … · Yours" marked "Opens first" and "Score · … · Catalog"; tapping the Score line opens Eric's chart. Fail: one line, no marks, or the tap opens your PDF.
4. A default. At https://www.musicforge.org/browse, tap "2 versions", tap "Make default" on the Score line, close the chooser, tap the card. Pass: Eric's score opens; reload https://www.musicforge.org/browse and tap again: still Eric's. Fail: your PDF opens.
5. Another instrument. In Settings set the instrument to Trumpet, clear the default from step 4 (tap "2 versions", "Clear default"), then tap the Autumn Leaves card at https://www.musicforge.org/browse. Pass: Eric's score opens (a concert PDF is not written for B♭). Fail: your concert PDF opens. Set the instrument back to Piano.
6. Versions from the viewer. At https://www.musicforge.org/browse, open Autumn Leaves, tap ⋯, tap Versions. Pass: the chooser shows the open one marked "Open now"; tapping the other swaps the chart without closing the viewer, and closing returns to Browse. Fail: no Versions row, or the viewer closes.
7. A reload keeps a version picked by hand. After step 6 swapped to the version that does not open first, reload the page. Pass: the same version is still shown, and the address ends in "?v=…". Fail: the other version opens.
8. A link opens the preferred version. Open https://www.musicforge.org/song/autumn-leaves in a new tab. Pass: the version that opens first in Browse opens. Fail: "Song not found", or the other version.
9. A PDF beside your own score. In SongForge at https://www.musicforge.org/songforge, save a short BarStock chart titled "Test Versions"; then at https://www.musicforge.org/browse upload any PDF titled "Test Versions". Pass: no "You already have…" message; one "Test Versions" card with "2 versions". Fail: the upload is refused.
10. Search inside a setlist. Make a setlist with Eric's Autumn Leaves in it, open it at https://www.musicforge.org/setlists, press Cmd-K (or tap search) and type "autumn". Pass: Eric's version is listed first as in the setlist; your PDF is below "Elsewhere in the catalog", labelled "PDF · … · Yours", with Add. Fail: both are marked as in the setlist.
11. iPad. On the iPad in Safari, open https://www.musicforge.org/browse, tap "2 versions" on Autumn Leaves with a fingertip, five times, closing the chooser each time. Pass: every tap opens the chooser (the button's tap area is taller than its text), the chooser fits the screen, each line is easy to tap, and Make default works. Fail: a tap on "2 versions" opens the chart instead, lines cut off, or a tap in the chooser opens the card behind.

## Open questions for Nico

1. **Does a score count as "written for" every instrument?** This plan says no (Decision 1): your own PDF in your pitch opens before Eric's score, and Eric's score opens before a PDF in another pitch. Recommendation: keep it; a tester imported his collection to use it, and the chooser and the default cover the other case in one tap.
2. **Should the search overlay group versions too?** It now labels each version (Decision 9). Recommendation: no, until a song with more than three versions shows up; search is where a precise chart is picked for a setlist.
3. **Old title-only setlist and History rows** resolve to the first chart with the exact title, not the preferred version (Decision 13). Recommendation: leave them; they predate chart ids and are few.
4. **Part B** (below) needs a ruling on eight decisions before it is built. Recommendation: rule on them as a set; they answer the open item in CLAUDE.md ("what two or more charts of one song mean … whether a setlist row or a session should carry a song") without a song record.

---

## Part B (awaiting Nico's ruling on eight decisions)

**What it does.** When the reader's device does not hold the exact chart a Groove Sync leader shares, or a shared setlist row names, it resolves the song instead and opens the reader's own chart of it, saying so. There is no song record: rows and sessions keep naming one chart. Cut or change this part without touching Part A.

**Where it applies.** A Groove Sync follower whose resolution would be "You don't have this chart" (`not-held`, `utils/grooveSyncFollowerLogic.ts:211`, only once the shelf is ready). A setlist row whose route would be "Get this chart from {publisher}" (`missing`) or "Not in your library" (`refuse` / `not-held`) (`components/setlistRowLogic.ts:40`). Nothing else: History, links, title-only rows, hosted songs and the generate route keep their paths.

### The eight decisions

1. **Fallback order: chart id, then same bytes, then same song.** The exact chart by id; else an uploaded PDF with the same hash; else the reader's charts of the same song (`songGroupKey`). Recommendation: as proposed. Cost if wrong: a reader sees a different chart of the right tune where they would have seen "You don't have this chart". To overrule: drop the title step in `standInFor` (B1).
2. **Among several charts of the song, Part A's order** (the pin, written for the reader's instrument, a score over a PDF, own over catalog, newest). Recommendation: as proposed; one rule everywhere. Cost if wrong: a follower gets their default rather than the closest match to the leader's chart.
3. **A line says so**: "Your own chart of Wave" on the follower, "Your own chart" on the setlist row. Recommendation: as proposed. Cost if wrong: one translucent line over the chart (follower), in the chart chrome's own style.
4. **Both keys when they differ**: the line adds them ("Your own chart of Wave: yours in Gm, the leader's in Am"); the chart opens anyway. Only a PDF stand-in can differ: a score opens in the leader's key. Recommendation: as proposed.
5. **The hosted catalog joins the pool**: a leader's own PDF of Autumn Leaves resolves to Eric's chart for a follower without one of their own, in the PDF's key when it has one, else the chart's own key. The line then reads "The catalog's chart of Autumn Leaves". Recommendation: as proposed; it is the case at a jam.
6. **An exact match always wins**, over the reader's own version and over their pin; there is no "always use mine" for follows. Recommendation: as proposed.
7. **A setlist PDF row stores its file's hash** (`pdfSha256`, one optional item field), so a reader holding the same file opens it as an exact match, with no line. Recommendation: as proposed. Cost if wrong: one field on new items; nothing reads it but the row's route. The setlist file export (`.musicforge.json`) and bundles do not carry it. **Added after merge (2026-12-01):** the row also stores the PDF's own key (`pdfKey`, API form, absent when the PDF has none), written and copied wherever `pdfSha256` is. A score standing in for the PDF (the catalog's or the reader's own) then opens in that key when the row has no key of its own, as a follower's does, and a PDF standing in names both keys on its line. Rows written before it open the score in its own key, as before.
8. **(Added by this plan.) Only once the shelf is ready, and only for a chart the reader does not hold.** A follower stays on "Checking your library…" until the Drive list and the catalog have settled, so it never shows a stand-in and swaps to the exact chart a moment later; a row whose Drive list has not come back (`unlisted`) says nothing, as today. A stand-in counts as held for History (the follower's own copy's title, as a tap writes) and for Save offline (the row's stand-in is what is kept). Recommendation: as proposed. The brief listed seven decisions; this one is the plan's.

### Compatibility (Part B)

- **No `firestore.rules` change.** The `setlists` rules (`firestore.rules:332`) check ownership, `groupId` and `shares` (`mirrorOk`, line 291) and never read `items`, so a new optional item field passes; verified against the file at `390475cf`.
- **No Groove Sync wire change.** The follower already receives the title, `concertKey` (a PDF sends its concert key or `''`), `version` (a PDF's hash) and `chartId`. An older follower keeps "You don't have this chart"; an older leader needs nothing.
- **`pdfSha256` and `pdfKey` on items**: an older build ignores them. An older build that rebuilds an item from known fields (its Copy, which calls `buildItem` through `rowPointer`) drops them: that row falls back to the title step, and a score standing in opens in its own key. Harmless.

### Task B1: The stand-in, pure (Web). Tier: Sonnet

**Files:**
- Create: `frontend/src/utils/standInLogic.ts`, `frontend/src/utils/standInLogic.test.ts`
- Modify: `frontend/src/content/songVersions.json`

**Interfaces:**

```ts
export interface StandIn {
  entry: SongSummary;
  /** 'hash': the same bytes, an exact match (no line). 'song': another chart of the song. */
  via: 'hash' | 'song';
  whose: 'own' | 'catalog';
  /** Concert keys, API form, set only when the stand-in is a PDF with a key, `theirKey` is set, and they differ. */
  keys?: { own: string; theirs: string };
}
export function standInFor(
  wanted: { title: string; sha256?: string | null; theirKey?: string | null },
  shelf: readonly SongSummary[],
  ctx: { pick: (group: SongGroup) => SongSummary; uid: string | null },
): StandIn | null;
/** The follower's line, or null for a hash match. */
export function standInLine(s: StandIn, title: string): string | null;
/** The setlist row's text, or null for a hash match. `itemKey` is the row's effective key. */
export function standInRowLine(s: StandIn, itemKey: string | null): string | null;
```

**Rules:**
- Hash: with `sha256`, the uploaded PDF rows whose `chart_sha256` equals it; the one with `wanted.title` first, else the first; `via: 'hash'`.
- Song: the rows with `songGroupKey(row.title) === songGroupKey(wanted.title)` and `holdingOf(row) !== null`; none gives null; else `ctx.pick({ key, versions })`; `via: 'song'`; `whose` from `isOwnVersion`.
- `keys`: `normalizeKeyToApi` on both sides before comparing; keys are shown with `formatKey`.
- `content/songVersions.json` gains, exactly:

```json
"standIn": {
  "own": "Your own chart of {title}",
  "ownKeys": "Your own chart of {title}: yours in {own}, the leader's in {theirs}",
  "catalog": "The catalog's chart of {title}",
  "rowOwn": "Your own chart",
  "rowOwnKeys": "Your own chart, in {own}; the setlist has {theirs}",
  "rowCatalog": "The catalog's chart"
}
```

- [ ] **Step 1: Failing tests:** a hash match beats a same-titled own PDF; a song match picks by `ctx.pick` (pinned Eric over own PDF); `'St Louis Blues'` finds `'St. Louis Blues'`; a BarStock row with no text (not a holding) is skipped; nothing gives null; a PDF stand-in in `'am'` wanted in `'gm'` gives `keys: { own: 'am', theirs: 'gm' }`, in `'am'` gives none, with `theirKey: ''` none; a score stand-in never has `keys`. Lines: `'Your own chart of Wave'`, `'Your own chart of Wave: yours in Am, the leader's in Gm'`, `"The catalog's chart of Wave"`, `'Your own chart'`, `'Your own chart, in Am; the setlist has Gm'`; null for a hash match.
- [ ] **Step 2: Implement.** **Step 3:** the file, then the full gates. **Step 4: Commit** `Web: find the reader's own chart of a song when the exact chart is not held`.

### Task B2: The follower opens its own chart of the song (Web). Tier: Opus; closest review

**Files:**
- Modify: `frontend/src/utils/grooveSyncFollowerLogic.ts` (+ test), `frontend/src/components/GrooveSyncFollower.tsx` (+ a new `GrooveSyncFollower.standIn.test.tsx`), `docs/GROOVE_SYNC.md`

**Rules and mount sites:**
- `FollowerChart`'s `native`, `generate`, `render` and `drive-pdf` kinds gain `standIn?: StandIn`.
- `resolveFollowerChart(song, shelf, shelfReady, standIn?: { pick; uid })`: at every point that now returns `{ kind: 'not-held' … }` (never at `pending`), when `standIn` is given, `standInFor({ title: song.title, theirKey: song.concertKey || null }, shelf, standIn)` (the hash step is already `pdfByHash`); a result opens as its holding kind opens (the `fromHolding` mapping, `differs: false`, no chords outcome) with `standIn` set; null keeps `not-held`.
- The key a stand-in opens at: `song.concertKey` when not empty; else the entry's own (`null` for a Drive LilyPond chart, `default_key` otherwise). One pure helper, `standInOpenKey(song, entry)`, in `grooveSyncFollowerLogic.ts`, used by every load path in `GrooveSyncFollower` that reads `currentSong.concertKey` for the resolved chart.
- `GrooveSyncFollower`: `const { pick, uid } = usePreferredVersion(instrument)` (its `instrument`, line 328); the `resolvedChart` memo passes `{ pick, uid }` and adds both to its deps. A stand-in with a line shows it in a pill with `data-testid="follower-stand-in"`, in the same place, classes and `pointer-events-none` as `follower-differs` (line ~1170). `followerLoadKey` is unchanged (the entry's song id already differs).
- `docs/GROOVE_SYNC.md`: the follower resolution gains the stand-in outcome and rule 6 ("a user-held song the follower does not hold, once the shelf is ready, opens the follower's own chart of the same song, by Part A's order, with a line"); rule 4 is unchanged.

- [ ] **Step 1: Failing tests:** a PDF share `'Autumn Leaves'` with no id and version `'x'`, shelf with own PDF `'Autumn Leaves'` (`sha 'y'`): `drive-pdf` with `standIn.via 'song'`, `whose 'own'`; shelf PDF with `sha 'x'`: `drive-pdf` without `standIn`; shelf with only hosted `'Autumn Leaves'`: `generate` with that entry and `whose 'catalog'`; `shelfReady` false: `pending`; nothing: `not-held`; a chart id share not held and an own BarStock `'Autumn leaves'`: `native` with `standIn`; without the `standIn` argument every outcome is as before; a hosted share with no id (rule 4) is unchanged. `standInOpenKey`: `'gm'` share gives `'gm'`; `''` share and a hosted entry `'am'` gives `'am'`; `''` and a Drive LilyPond entry gives null. Component: the pill reads `Your own chart of Autumn Leaves`; with keys, `Your own chart of Autumn Leaves: yours in Am, the leader's in Gm`; no pill for a hash match.
- [ ] **Step 2: Implement.** **Step 3:** the files, `GrooveSyncFollower*.test.tsx`, then the full gates. **Step 4: Commit** `Web: a Groove Sync follower without the leader's chart opens their own chart of the song, and says so`.

### Task B3: A setlist row opens the reader's own chart of the song (Web). Tier: Opus

**Files:**
- Modify: `frontend/src/types/setlist.ts`, `frontend/src/types/chartRef.ts`, `frontend/src/utils/chartRowPointer.ts` (+ test), `frontend/src/services/setlistFirestoreService.ts` (+ test), `frontend/src/components/browseSetlistLogic.ts` (+ test), `frontend/src/components/searchOverlayLogic.ts` (`performSetlistSearchAdd` passes it through), `frontend/src/components/setlistRowLogic.ts` (+ test), `frontend/src/components/SetlistViewer.tsx`, `frontend/src/components/setlistPrefetch.ts`, `frontend/src/components/useMirrorCacheability.ts`
- Create: `frontend/src/components/SetlistViewer.standIn.test.tsx`

**Rules and mount sites:**
- `SetlistItem` and `RowPointer` gain `pdfSha256?: string`. `rowPointer` accepts it; `rowPointerForEntry` and `rowPointerForOpenChart` set it from the entry's `chart_sha256` only when `isUploadedPdfSong(entry)`; `buildItem` and `itemsFromBrowseRows` write it when present; `performSetlistSearchAdd` and the `addItem` path carry it. `refFromRow` ignores it. JSON import and bundle import do not set it.
- `RowRoute`'s `barstock`, `render`, `pdf` and `generate` routes gain `standIn?: StandIn`. `routeRow(row, shelf, can, ctx)` with `ctx.standIn: { pick, uid }`: where it returns `missing`, or `refuse` with `not-held`, it first tries `standInFor({ title: row.songTitle, sha256: row.pdfSha256 }, shelf, ctx.standIn)` and routes its entry as a held entry routes (the same switch, `standIn` set). `unlisted` is unchanged. Without `ctx.standIn` nothing changes.
- `SetlistViewer`: `const { pick, uid } = usePreferredVersion(instrument)`; every `routeRow` call (lines ~792, ~994, ~1086, ~1394, ~2068) passes `standIn: { pick, uid }`; `setlistPrefetch.ts:309` and `useMirrorCacheability.ts:60` take it from their callers and pass it, so Save offline keeps what the row opens. The row (line ~2096) shows `standInRowLine(route.standIn, effectiveKey)` where it showed "Get this chart from" or "Not in your library", in the same classes; `rowNotHere` is false for a stand-in, so the row opens.

- [ ] **Step 1: Failing tests:** `routeRow` of `{ songTitle: 'Wave', songID: 'drv:other' }` with an own PDF `'Wave'` gives `pdf` with `standIn.via 'song'`; with `pdfSha256: 'x'` and a shelf PDF `'Wave (Bb)'` of sha `'x'`, `pdf` with `via 'hash'`; `driveListed: false` gives `refuse unlisted`; no `ctx.standIn` gives `refuse not-held`; a missing chart id and a hosted `'Wave'` gives `generate` with `whose 'catalog'`; a title-only row is unchanged. `rowPointerForEntry` of a PDF with `chart_sha256: 'x'` has `pdfSha256: 'x'`, of a BarStock with a sha has none; `buildItem` and `copySetlist` keep it. Component: a reader's setlist row naming someone else's `drv:` PDF shows `Your own chart` and a tap calls `onOpenUploadedPdf` with the reader's entry.
- [ ] **Step 2: Implement.** **Step 3:** the files, `SetlistViewer*.test.tsx`, then the full gates. **Step 4: Commit** `Web: a shared setlist row opens the reader's own chart of the song when the owner's chart is not theirs`.

### Task B4: End to end (Web). Tier: Sonnet

- Modify: `frontend/e2e/drive-upload.spec.ts`, and the e2e setlist fixture (`frontend/src/e2e/setlistNoteFixture.ts`) only if it can take one more fixture setlist without changing the existing ones.
- [ ] `a setlist row naming someone else's PDF opens your own`: a fixture setlist with one row `{ songTitle: 'Mock Wave', songID: 'drv:someone-else' }`; upload `mock.pdf` titled `Mock Wave`; open the setlist: the row reads `Your own chart`; tapping it opens the PDF viewer. If the fixture cannot take it, the component test of B3 stands and the PR body says so.
- [ ] Run headless on Edge with `PLAYWRIGHT_PORT=5189`. Commit `Web: e2e for a setlist row that opens the reader's own chart`.

### Task B5: Ship (the controller)

- [ ] Gates, a whole-branch review (Opus) that reads every `resolveFollowerChart` and `routeRow` caller; e2e as Task 11; draft PR `Web: a follower or a setlist reader without the exact chart opens their own chart of the song`, not merged, its body carrying the eight decisions and the By eye steps below.

### By eye, after merge (Part B)

Two accounts in one band, each signed in with Google Drive connected: the leader on a Mac at https://www.musicforge.org, the follower on the iPad in Safari at https://www.musicforge.org.

1. A catalog stand-in. The leader uploads a PDF titled "Autumn Leaves" (written for Concert, key G minor) at https://www.musicforge.org/browse, opens it, taps Share with band. The follower, who has no PDF of it, joins. Pass: the follower sees Eric's Autumn Leaves and the line "The catalog's chart of Autumn Leaves". Fail: "You don't have this chart".
2. The follower's own chart. The follower uploads their own PDF titled "Autumn Leaves" at https://www.musicforge.org/browse; the leader moves to another song and back. Pass: the follower sees their own PDF and "Your own chart of Autumn Leaves"; if its key differs from the leader's, both keys are named. Fail: Eric's chart, or no line.
3. The same file. The follower uploads the exact file the leader uses. Pass: the follower's copy opens with no line. Fail: "Your own chart" shows.
4. A shared setlist. The leader makes a setlist with their Autumn Leaves PDF and shares it with the band; the follower opens it from https://www.musicforge.org/setlists. Pass: the row reads "Your own chart" (or nothing, for the same file) and opens on tap. Fail: "Not in your library", or the tap does nothing.
