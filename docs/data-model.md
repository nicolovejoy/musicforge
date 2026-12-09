# Data Model

Status: working draft; describes the Firestore-era model, superseded in direction by `docs/user-held-data.md` (2026-09-09). The conceptual layer beneath every list, search, and render surface in MusicForge. Intent-forward.

## Primitives

### Chart

The piece of music to be rendered. Often the same as a song, but a song may have several charts (e.g., waltz vs. 4/4, two separate charts with different details).

A chart has:

- Identity. Today: title (legacy). Forward: a stable `chartId` (#88).
- Format: `standard`, `custom`, `barstock`, `pdf-upload`. Determines the rendering pipeline. The list is extensible; new formats are governed additions.
- Defaults: chart-provided concert key, tempo, time signature, and the option values the chart was authored with.
- Content: the source representation. LilyPond `.ly`, barstock chart text, or an uploaded PDF.

The catalog is a chart catalog. The Firestore collection name `publishedSongs` is legacy; the rename is a future migration.

### Song

The abstract musical work — composition-and-lyrics, key-invariant under transposition. Identified by composer and work title regardless of which chart realizes it.

A song groups one or more charts. We do not currently model songs. Charts that are "for the same song" appear as unconnected records sharing some or all of a title. Code that names this concept "song" usually means "chart." There is no `Song` data object today; just charts.

### ChartRendition

A rendition is a particular reading of a chart: which key, which octave, what tempo, vocals or not (and which language if so), which chord-set choice, which verses to show. Informally we say "rendition." Formally, the type is `ChartRendition`.

A ChartRendition carries the rendition's chosen values; anything not specified falls back to the chart's defaults. Today it carries concert key, octave offset, tempo, time signature, lyrics language, and an options map (`name → chosen value`) for chart-format-specific toggles and choices like `hideLyrics` and `useAlternateChords`. The canonical field list lives in the type definition (`frontend/src/types/chartRendition.ts`); the doc deliberately doesn't restate it.

The same ChartRendition shape is what setlist items, history entries, Groove Sync broadcasts, and chart links all carry. Today each of these carriers has its own shape; unifying them on `ChartRendition` is the point of #66.

A setlist item's pointer to its chart sits beside its rendition, built only by `rowPointer` (`frontend/src/utils/chartRowPointer.ts`): `songTitle`, `songID` and `chartId`, plus two fields a row built from an uploaded PDF carries. `pdfSha256` is the file's hash, so a reader holding the same bytes opens them as an exact match. `pdfKey` is the PDF's own key at the time it was added, in API form (`normalizeKeyToApi`), absent when the PDF has none. A PDF row's rendition stores no key (there is nothing to transpose), so `pdfKey` is what a score standing in for that PDF opens in, for a reader who does not hold it (chart import Phase 3, Part B; `standInRowOpenKey`, `utils/standInLogic.ts`). Copy keeps both; JSON import, bundle import and the setlist file export never carry them. `firestore.rules` never reads `items`, so neither needed a rules change.

> Evolving (2026-06-18): under the **Edition + Overlay** model — see [`edition-overlay-model.md`](edition-overlay-model.md) — a rendition's "chosen values vs chart defaults" split becomes explicit. Eric's authored defaults are the read-only **Edition** (resolved from the catalog by songID); the chosen values become the user's **Overlay** of per-aspect overrides (stored as deltas, each with a *basis* for staleness). `ChartRendition` is slated to rename to **`ChartOverlay`** and narrow to that owned override layer; the Edition stops being stored on the carrier and is resolved live. Setlist items hold a live Overlay; history entries freeze the resolved chart so a book revision can't rewrite the past.

### PersonalPresentation

The reader's own layer, applied during rendering. For v1, this carries:

- Instrument. Drives transposition interval and the default clef the reader sees.
- Clef. The notation clef the reader prefers (treble, bass, alto, treble_8, etc.). Defaults from instrument; overridable per-reader.

Every viewer of a chart sees the same rendered output, except that a reader on a transposing instrument (Bb tenor, Eb alto, etc.) sees the chart written in their instrument's key. That transposition is required for the chart to be useful to that reader; it is not a preference.

The renderer composes:

```
render(chart source, ChartRendition, PersonalPresentation) → rendered chart
```

A leader playing a Bb instrument broadcasts in concert pitch; their own renderer applies their PersonalPresentation locally to produce what they see on their stand.

PersonalPresentation never travels with shared data. It lives on the user, not on any carrier. **ChartRendition does not carry clef** — clef lives in PersonalPresentation. A shared chart (setlist item, history entry, Groove Sync broadcast, song URL) carries the rendition's recipe; each reader's renderer composes that recipe with their own profile's clef. (Older code carried `whatClef` in chart-option params; that field is now stripped on read and never encoded.)

### Chart options

The set of available chart options for a chart is defined by the chart's authoring system, not by MusicForge. For LilyPond standard charts, the dictionary is Eric's wrapper files (`Wrappers/options.json`, `Wrappers/choices.json`) plus the Customizer block in each `.ly` source. The catalog surfaces per-chart `availableOptions` so the option-picker UI offers the right toggles and choices for the chart at hand.

A ChartRendition's options map carries the names and values chosen from that dictionary. Names unrecognized at read time are ignored, so newer charts adding new options still load on older clients.

Other formats (barstock, custom, future pdf-upload) define their own option dictionaries in whatever form makes sense for that format. The ChartRendition carries chosen values uniformly across formats.

The chart layout (#987) is one setting stored under three option names, `noManualBreaks`, `noManualPageBreaks` and `noSectionBreaks`, which Eric's LilyPond sources read. The three are written and cleared together and read as a set, never shown or edited as separate toggles. The levels are Spacious (the default), Compact (`noManualBreaks` and `noManualPageBreaks` true) and Extra compact (all three true). A rendition's `options` value may be an explicit `false`, which means "off on this chart whatever the person's preference"; an absent name means "follow the preference". A level chosen in Chart Options is written as all three names, each `true` or `false`: Compact is two `true` and `noSectionBreaks` `false`, and an explicit Spacious is three `false`. "My default" removes all three. Data written before 2026-11-19 holds the `true` names only (a Compact with no third key) and reads the same. A reader finding none of the keys has no choice recorded. Otherwise `noSectionBreaks` true reads as Extra compact, else `noManualBreaks` or `noManualPageBreaks` true reads as Compact, else Spacious, so a combination that is not one of the three levels still reads as a level. The mapping lives in `layoutToOptions` and `layoutFromOptions` (`frontend/src/utils/chartLayout.ts`). The server accepts the three names on every LilyPond song without a per-song declaration (`LAYOUT_BOOL_PARAMS` in `app.py`). They do nothing on BarStock scores or PDFs, and against LilyPond sources older than bundle-10 they change nothing and break nothing.

The two chart preferences (#987) are fields on `users/{uid}`, set in Chart Viewing Options. They are personal: they never enter a rendition, a setlist item, a history entry or an interchange file.

- `chartLayout`: `'compact'` or `'extraCompact'`. Absent means Spacious; `'spacious'` is never stored (choosing it deletes the field). An unknown value reads as Spacious.
- `hideLyrics`: a boolean.

## A PDF with many songs

Added with chart import, Phase 1 (plan `docs/superpowers/plans/2026-12-05-chart-import-books.md`; spec `docs/superpowers/specs/2026-11-30-chart-import-design.md`). A person imports one PDF that holds many songs and has an outline (bookmarks); each song becomes its own chart, a page range of that PDF. Everything lives in the person's own Google Drive; nothing reaches our server. In code the thing is a "collection" (`StoredCollection`), and in copy "a PDF with many songs"; "Book" stays the name of a published setlist.

- **Two Drive file kinds.** The PDF itself is tagged `mfKind: 'collection'`, with `mfFormat: 'pdf-upload'`, `mfTitle`, `mfSha256` and `mfPages` (`collectionAppProperties` in `frontend/src/storage/driveFileLogic.ts`). The contents file beside it is tagged `mfKind: 'collectionContents'` and `mfCollectionOf`, the Drive file id of its PDF (`contentsAppProperties`), and is named `<title>.contents.json`. Both kinds are listed beside `chart` and `draft` in `StoredKind` (`frontend/src/storage/driveTypes.ts`). Neither is a chart: `kindQuery(…, 'chart')` and `metaToChart` never return the PDF, so no chart listing, count or bundle counts it. The viewer opens the PDF's bytes under its own file id.
- **The contents JSON** (`frontend/src/storage/collectionLogic.ts`). One object: `format` `musicforge.pdfContents`, `version` 1, `pdfSha256` and `pages` (both optional), `nextEntry` (the number of the next `eN` id to hand out) and `entries`. An entry is `id`, `title`, `first` and `last` (1-based, inclusive, `first <= last`), and optionally `chartId`, `composer`, `key` (concert, API form) and `writtenFor`. The reader drops an entry that cannot be a song and keeps the rest; `nextEntry` is never at or below any `eN` already in the file, a dropped entry's included. Text of another format or version reads as nothing, and a PDF whose contents file cannot be read is hidden from Browse, with no other PDF affected. An entry's `chartId` is minted only for an account with a publisher name, as for an uploaded PDF; an account with none still finds its own lines by song id. The contents file is rewritten whole on every change.
- **The entry song id.** One song is `drv:<PDF file id>#p<first>-<last>.<entry id>`, for example `drv:abc#p5-5.e7`: the page range, a dot, the entry's id in the contents file (ruled 2026-12-07; `collectionEntrySongId`, `pageRangeOfSongId`, `entryIdOfSongId`, `plainEntrySongId`, `songIdNames`, `parsePageRange` in `frontend/src/types/chartRef.ts`). Two songs on the same pages are therefore two song ids. The range still travels in every row and history entry that stores only a song id. **The plain form `drv:<PDF file id>#p<first>-<last>`**, written from 2026-12-05 to 2026-12-07 into setlist items, history entries, pins and addresses, is still read and never rewritten: `pageRangeOfSongId` reads the range of both forms, and `entryIdOfSongId` is null for the plain form. Resolution is in `rowsNamedBy` and `findShelfEntry` (`frontend/src/utils/chartHolding.ts`): the row carrying exactly the stored id first; a stored plain form names the songs of that file on those pages, the one such song whatever its title, and of several the one with the reference's title, else the lowest entry id (`e9` before `e10`); a stored entry-id form whose entry is gone names nothing, never another song on its pages. There is no title fallback there: another range is another chart. A reference with a chart id finds its entry by chart id first, under either form. When nothing matches, `routeRow` (`frontend/src/components/setlistRowLogic.ts`) offers the reader's own chart of that title as a stand-in, as for any Drive line it cannot open; for a line that names an entry by its id, the other songs of that same file are left out of the match by bytes and pages, so a removed song is never replaced by its neighbour on the page. A pin (`preferredVersions`) and an address's `v` written under the plain form name the song on those pages within their song (`pinnedVersionIn` in `frontend/src/utils/songVersionsLogic.ts`). The viewer carries the open song's `collectionId` and `collectionEntryId` in `PdfMetadata`, and Edit details and Delete act on the row with that entry id only. The import list and Edit details still refuse a second song with the same title (as Browse groups titles) and the same pages as another song of the PDF: the two would be one Browse row with two versions that read the same, a plain id would name both, and another reader's copy is matched by bytes, pages and title. A rendition id (`drv:<file id>#<title>`) is not a range. A change of an entry's pages changes its song id; Edit details does not offer pages, so it keeps the id, the pages and the chart id of the entry. Per-song preferences and notes are keyed by song id with the title as a second key (`perSongPrefsLogic.ts`), so one written under the plain form is found again by title. A Browse row for an entry carries `pdf_pages`, `collection_id`, `collection_title` and `collection_entry_id` (`frontend/src/types/catalog.ts`); `pdf_file_id` is the PDF's file id, shared by every entry.
- **The setlist item field `pdfPages`.** A setlist item built from an entry stores `pdfPages` (`7-12`, `formatPageRange` form) beside `pdfSha256` and `pdfKey` (`frontend/src/types/setlist.ts`). A reader who holds the same bytes under another file id then opens the same song: the stand-in step matches the file hash first, then the page range (`frontend/src/utils/standInLogic.ts`). The field is written by every setlist writer that already writes `pdfSha256`; JSON and bundle import never set it. A line with a hash and no range opens the whole PDF.
- **The Groove Sync share field `pages`.** A leader's share of an entry carries `pages` in the same form, a top-level `SharedSong` field set through `SharedSongCtx` (`frontend/src/types/renditionCodec.ts`) from the leader's `PdfMetadata.pageRange` (`frontend/src/types/app.ts`). The follower uses it to find their own song of the PDF; the pages the follower draws come from their own entry's range, not from the share. It is session state, not part of the `ChartRendition`. The page numbers in a share count within the song (page 1 is the song's first page), so a leader and a follower agree whatever the rest of their PDFs hold. A follower who holds the same bytes opens that song; a build older than this field ignores it.
- **What is not stored.** Nothing about a PDF with many songs reaches Firestore except through a setlist item or a share, as above. A bundle carries no song of such a PDF as a chart, and a setlist row of one exports with its `drv:` id stripped.

## Consent record

Added with the sign-up consent gate (#580); built on a branch, not yet deployed. A person agrees to the one-page Terms and privacy once per terms version, answers "how did you hear about MusicForge", and chooses whether to get product email. Two places hold the result.

- **The record**: Firestore `consents/{uid}/acceptances/{version}`, one doc per accepted terms version, created once and never edited or deleted (`firestore.rules`). Fields: `termsVersion` (a string, equal to the doc id), `acceptedAt` (server time), and optionally `heardAbout` (`choice`, at most 40 characters, and `detail`, at most 200), `emailOptIn` (a boolean) and `build`. A renewal for a new terms version omits `heardAbout` and `emailOptIn`: the question is asked once. The owner and the two admin accounts can read it; only the owner can create it.
- **The profile field**: `acceptedTermsVersion` on `users/{uid}`, a string. The gate reads only this field, so it costs no extra read and works from the offline cache. A value that is absent or not a string means the person has never agreed. A stored version at or above the build's counts as accepted (compared as whole numbers), so a device still on an older cached build does not ask again. One batched write sets the record, this field and `mailingLists.productUpdates` together.

`consentVersion` in `frontend/src/content/terms.json` is the version people agree to. It is bumped by hand, only when the meaning of the terms changes.

Email is opt-in: a profile's `mailingLists.productUpdates` is on only when it stores the literal `true`, and unset means off. The one-time "Email updates" notice and its `mailingListsNoticeSeenAt` profile field are retired; an old stored value is ignored.

## Device rendering

Charts draw on the person's own device by default (device library, Phase 3; `docs/superpowers/specs/2026-11-14-device-library-for-everyone-design.md`). Three places hold the state.

- **`renderFlags/{uid}`**, field `renderOnDevice`: a person's own flag, read only by that person and the two dashboard accounts, written only by the admin route `POST /api/v2/admin/render-on-device`, which `tools/set_render_switch.py` calls, never by a client (`firestore.rules`). The flag is off only when the field stores the literal `false`; a missing doc, a missing field or any other value reads on (`ownSwitchFromDoc` and `OWN_SWITCH_DEFAULT` in `frontend/src/contexts/globalSwitchLogic.ts`). So the collection is an off list.
- **`catalogMeta/switches`**, fields `renderOnDevice` and `deviceLibrary`: the remote off switch for everyone, edited by hand in the Firebase console. Only the literal `false` is off, and a missing doc is on. A person is drawn on the device only when both their own flag and the global `renderOnDevice` are on.
- **The profile field `deviceRenderNoticeSeenAt`** on `users/{uid}`: an ISO string in UTC, set when the person closes the one-time notice "Charts now draw on your device", or when the profile is created (a new account never meets the notice). Absent (or not a string) means not yet seen; the notice shows only while render on device and the device library are both on, as the server confirms (#1050, #1061). Once per account, not per device.

## On the device

Added with uploaded PDFs offline, Phases 1 and 2 (spec `docs/superpowers/specs/2026-12-08-uploaded-pdfs-offline-design.md`; plan `docs/superpowers/plans/2026-12-08-uploaded-pdfs-offline.md`). Two IndexedDB databases per signed-in account hold what lets the Library list a person's own charts, and open an uploaded PDF, with no network. Nothing in either leaves the device or reaches our server, Firestore included. Both are opened only while the account's render-on-device switch is on, as the mirror is (`UserMirrorProvider` in `frontend/src/contexts/MirrorContext.tsx`); an account with the switch off reads neither, and reads as it did before. They stay on disk when the switch goes off and are read again when it comes back on.

- **The mirror database `musicforge-mirror-<uid>`** (`createScoreMirror` in `frontend/src/storage/scoreMirror.ts`). Its `pdfs` store, key path `fileId`, holds one record per uploaded PDF the device has opened: `fileId` (the Drive file id), `version` (the PDF's SHA-256, the row's `chart_sha256`), `blob` (the bytes) and `lastUsedAt` (milliseconds), and three optional fields: `pinnedAt` (milliseconds; the saved mark, set by Save offline), `title` (the chart's title when it was saved; for a song of a PDF with many songs, the PDF's own title) and `bytes` (the file's size; a record written before it was added has none, and the blob's size stands). A record with no `pinnedAt` is an unsaved copy: it holds at most 40 (`MIRROR_PDF_MAX_ENTRIES`), and each write keeps the 40 most recently stored unsaved records and deletes the oldest by `lastUsedAt` (`pdfsToEvict` in `frontend/src/storage/scoreMirrorLogic.ts`). A record with a `pinnedAt` is outside that count, is never returned by the eviction and is never evicted, so the store can hold more than 40 records when the person has saved charts. `lastUsedAt` is set only when a copy is written, never on a read. A record is written in two ways. When an uploaded PDF is read from Drive and the device holds no copy of that version, the bytes are written as an unsaved copy (`keep` in `frontend/src/services/uploadedPdfSource.ts`); if a record for that file was held and was saved, the new bytes keep its `pinnedAt` and `title`, so a new version of a saved PDF stays saved. When Save offline runs on a setlist, `saveUploadedPdf` in the same file marks the PDF saved: if the device already holds a copy that serves the row (the row's version matches the held one, or the row names none and the held copy is already saved), the copy is only marked (`pinPdf`) and nothing is downloaded; otherwise the file is read from Drive and written with `pinnedAt` set (`savePdf`). It answers `'saved'`, `'quota'` (the browser refused for space) or `'failed'`, and does nothing when the render-on-device switch is off. `pinPdf` answers false only when no copy is held, and rejects on a storage failure; `listPdfHeads` rejects on a storage failure too, so a caller can tell "none kept" from "could not read". A saved PDF is removed in three ways, and in no other:
  - Settings' Clear with the tick "Also remove saved-offline charts" ticked (`OfflineChartsSection.tsx`; `pdfClearPlan` in `frontend/src/components/settings/offlineChartsLogic.ts` returns every kept PDF then). A Clear without the tick removes only unsaved records: it passes `keepSaved` to `deletePdfs`, which reads each record's `pinnedAt` and deletes in the same transaction, so a copy saved after the list was read is left.
  - Deleting the chart in the app. `useViewerDelete` (`frontend/src/hooks/useViewerDelete.ts`) calls `deletePdf` on the PDF's file id once Drive has moved the file to Trash, and for a PDF with many songs when removing a song trashed the PDF (the last song). It deletes the record whether or not it is saved.
  - Drive answering "not found" on a read of the file: `readUploadedPdfBlob` deletes the record, saved or not.

  Nothing else removes a saved record: the 40-file eviction skips it, a write over it (`putPdf`, `savePdf`) replaces its bytes and keeps or renews the mark, and the clear of the kept listing (see "When it is cleared" below) touches only the listing database, never the mirror's `pdfs` store. A kept record's bytes and title never leave the device.
- **What `listPdfHeads` returns.** It reads the same store with a cursor and returns a `PdfHead` for each (`fileId`, `version`, `bytes`, `lastUsedAt`, and `pinnedAt` and `title` when set), never the blob. Settings lists these, with a mark on the saved ones. The kept-PDFs hook (`frontend/src/hooks/useKeptPdfs.ts`) reads the heads once per mirror, and again when the listing source changes, and shares them with every list. Its `kept` set is null until that read has finished, and no row is called "Not saved on this device" before then.
- **The listing database `musicforge-mirror-<uid>-listing`**, a database of its own beside the mirror's, with one store `listing` and key path `key`. It holds the last good Google Drive listing as two records, each tagged with the uid and a `listedAt` time in milliseconds (`keptListingLogic.ts` in `frontend/src/storage/`):
  - `KeptChartsRecord`: `key` `'charts'`, `uid`, `listedAt` and `charts`, the account's `StoredChart` list.
  - `KeptCollectionsRecord`: `key` `'collections'`, `uid`, `listedAt` and `collections`, the account's `StoredCollection` list (the PDFs with many songs, with their contents).
- **When the listing is written.** Each time Drive lists the charts, and each time it lists the collections, successfully, the matching record is replaced (`useCatalog` in `frontend/src/hooks/useCatalog.ts`). A failed listing writes nothing, so the record is always the last good one.
- **When it is read.** Once per mirror and uid, when the Library loads. A record whose `key` or `uid` does not match, or one with any element that is not a chart or collection, reads as absent whole (`parseKeptCharts`, `parseKeptCollections`), so a half listing never stands in.
- **When it is used.** `driveListingSource` picks the source of a person's own rows: this session's Drive listing when there is one (`'drive'`); otherwise the kept listing (`'kept'`) when one is kept and Drive cannot list, that is the connection status is `'error'`, or `'connected'` and the listing failed; otherwise none. A slow boot online, with the status `'connecting'`, is `'none'`, so old rows never flash. A kept row of an uploaded PDF reads "Not saved on this device" when the mirror holds no copy of it, and does not open. One the mirror holds opens from the device when no store is connected; with a store, Drive is tried first and the device's copy serves when Drive cannot be reached.
- **When it is cleared.** Only on a known disconnect (`shouldClearKeptListing`): the Drive status is `'unconfigured'`, or `'disconnected'` with `remembered` exactly `false`, meaning the person disconnected Drive or the server said there is no grant. The `'disconnected'` the app passes through at every boot and sign-out has `remembered` null or undefined, and clears nothing. A clear removes both records. The listing database is named by uid, and a record read back for another uid is ignored.

## Chart sets

A chart set is an ordered collection of charts. Each item in a set is a chart paired with an optional ChartRendition (overrides for this listing) and an optional context wrapper (the listing's own metadata). Setlists, history-lists, and search results are all chart sets. Browse is a multi-layer view that resolves to a chart set per layer; see `docs/archive.md` for the layer definitions.

- Browse and search results: empty ChartRendition, no wrapper.
- Setlist: ChartRendition carries the leader's overrides; wrapper carries position, notes, `isSetBreak`.
- History-list: ChartRendition is the resolved rendition at view time; wrapper carries timestamp, source, instrument-as-recorded.

The same search and filter UI should work the same way in any chart set. The fields available to filter on come from the chart, the ChartRendition, and the wrapper.

## Groove Sync session

A Groove Sync session is a time-bounded broadcast among participants: one leader and zero or more followers, with a defined start and end. The session carries session metadata — participant list, session id — and a current focus controlled by the leader: one chart, one ChartRendition, a current page.

The leader's focus is broadcast to followers. Each follower's renderer composes the broadcast ChartRendition with their own PersonalPresentation to produce what they see. A follower can locally diverge from the leader's rendition (transpose for themselves, change octave) without affecting the broadcast.

A Groove Sync session is not a chart set; it is its own kind of object — closer to a meeting than a list.

The broadcast carries the leader's `ChartRendition` whole: key, octave, lyrics language, chart options, and — since 2026-09-25 — tempo and time signature as top-level `SharedSong` fields. A LilyPond share also carries the leader's resolved chart layout as an optional top-level `layout`, which is not part of the rendition (see `docs/GROOVE_SYNC.md`). Page state (`currentPage`, `pageCount`, `visiblePages`) is session state, not part of the rendition. Which carrier holds which rendition field is declared in one place, `CARRIER_FIELDS` in `frontend/src/types/renditionCodec.ts`.
