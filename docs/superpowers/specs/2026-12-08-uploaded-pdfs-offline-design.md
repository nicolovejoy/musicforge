# Uploaded PDFs offline: the Drive listing and a setlist's PDFs kept on the device

Status: ruled 2026-12-08 (its seventeen calls, call 13 amended); plan
`docs/superpowers/plans/2026-12-08-uploaded-pdfs-offline.md`. Platform: **Web**. No Backend work.
Issue: https://github.com/nicolovejoy/musicforge/issues/89 (ruled 2026-12-07:
build it before the first product email). Builds on the "Offline" section of
`2026-11-30-chart-import-design.md`, which this spec replaces where they differ.

## Problem

An uploaded PDF opens offline only in the session that listed it. After a
reload with no network the person's own charts are gone from Browse, Home and
search, and a setlist line that points at one of their PDFs does nothing when
tapped and says nothing. Save offline on a setlist skips uploaded PDFs, and on
a setlist of only PDFs the button is greyed out, so a gig setlist that mixes
scores and PDFs is never fully held on the device.

What a reader sees today, offline after a reload (checked against the code):

- Browse, Home and search list the catalog's charts only. The Drive listing
  lives in React state (`driveCharts`, `driveCollections` in
  `frontend/src/hooks/useCatalog.ts`). Offline, the token request in
  `frontend/src/storage/driveConnection.ts` fails, the status becomes
  `'error'`, `StorageContext` gives no store, and both lists stay empty.
- A setlist line with a `drv:` song id routes to `refuse` with reason
  `unlisted` (`frontend/src/components/setlistRowLogic.ts`), because
  `driveListed` is false. The row shows no note and a tap is a no-op
  (`SetlistViewer.tsx`, "a tap is a no-op either way").
- If an uploaded PDF cannot be read, the reader rejects with "Connect your
  storage to open this chart." (`NO_STORAGE` in
  `frontend/src/services/uploadedPdfSource.ts`) or, when a store exists but
  Drive cannot be reached and no copy matches, the browser's raw fetch
  message ("Failed to fetch" in Chrome and Edge, "Load failed" in Safari).
  There is no error surface in the viewer for it (corrected 2026-12-08
  against the code): the message reaches the reader only from a setlist tap,
  as a 6-second toast (`showViewerError` in `App.tsx`, through
  `readUploadedPdf` in `hooks/useSongViewer.ts`). From Home, search, next and
  previous, and the versions swap the failure is logged and nothing is
  shown; a direct link lands on Home with no message.
- Save offline (`cacheAllForOffline` in `SetlistViewer.tsx`) fills the Cache
  API store `musicforge-pdf-v1` (`frontend/src/components/pdfCacheStorage.ts`)
  through the generate route only. `selectCacheableSongIndices`
  (`frontend/src/components/setlistPrefetch.ts`) leaves out every row that is
  not `generate` (or `render` engraved here); `runPrefetch` marks such a row
  `'error'` (`prefetchItem` is the in-flight coordinator around it). `setlistTitleActions` (`setlistTitleActionsLogic.ts`) disables
  the button when `cacheableCount === 0`, which is every setlist of only PDFs.

What exists to build on: the mirror (`frontend/src/storage/scoreMirror.ts`,
IndexedDB `musicforge-mirror-<uid>`, made in
`frontend/src/contexts/MirrorContext.tsx` only while render-on-device is on)
has a `pdfs` store keyed by Drive file id. `readUploadedPdfBlob` writes it
after every good Drive read (`keep()`), reads it when Drive cannot be reached,
and drops it when Drive says the file is gone. One PDF with many songs is one
record. `pdfsToEvict` (`scoreMirrorLogic.ts`) keeps at most
`MIRROR_PDF_MAX_ENTRIES = 40`, evicting the smallest `lastUsedAt` first; since
`keep()` sets `lastUsedAt` only when it writes, that is oldest stored first.

## Ruled 2026-12-08 (Nico), binding

Quoted from `docs/decisions.md`:

1. "Save offline keeps a PDF's bytes in the existing per-file device store
   (the mirror's `pdfs`), marked saved so the 40-file limit never evicts it;
   a PDF with many songs is one copy. Not the setlist's PDF cache."
2. "the Drive listing is kept on the device, replaced whole on each good
   listing and used only when Drive cannot list."
3. "\"Saved offline (N)\" counts each song, including each song of a PDF with
   many songs."
4. "no size limit; the total kept size is shown after saving."
5. "offline, a row whose PDF was not kept reads \"Not saved on this device\"
   and does not open."
6. "when the Drive file changed since the copy was kept, the copy opens with
   the existing \"Shown as last saved\" line."
7. "Settings' Offline charts panel lists and clears kept PDFs too."
8. "with render-on-device off there is no device store, so no offline PDFs;
   accepted."

## Behaviour after the change

"Drive cannot list" below means: the storage status is `'error'` (the token
request failed, which is what an offline reload gives), or the store's
`listCharts()` rejected in this session before any good listing. While the
status is `'connecting'` the app waits, as today. While the kept listing is in
use, this spec calls the app "on the kept listing".

### Browse, Home and search

- On the kept listing, the person's own rows come back: single PDFs, each song
  of a PDF with many songs, their BarStock scores and their Drive-held
  LilyPond scores, with the titles, keys and labels they had at the last good
  listing. The rows merge with the catalog through `mergeCatalog`, unchanged.
- An uploaded PDF row (a `pdf-upload` row, single or a song of a collection)
  whose file has a kept copy opens as it does online.
- An uploaded PDF row whose file has no kept copy shows "Not saved on this
  device" in the place the row's key label sits, in the muted ink the setlist
  uses for "Not in your library". A tap does nothing. The rows are `div`s
  with `onClick`, not buttons (`SongListItem.tsx`, `SearchOverlay.tsx`, the
  setlist row in `SetlistViewer.tsx`; corrected 2026-12-08 against the code):
  that clickable element is `aria-disabled` and holds the words. Only the
  versions chooser has a real button.
- The same rule holds in the versions chooser (`SongVersionsDialog.tsx`): a
  version not kept reads "Not saved on this device" and cannot be chosen.
- Online, nothing changes. The kept copy is not consulted to draw rows.

### A setlist's rows offline

- On the kept listing `driveListed` is true, so a `drv:` line routes as it
  does online: to `pdf` when the shelf holds it, `not-held` when it does not.
  A `pdf` line whose file has no kept copy reads "Not saved on this device"
  and does not open. `not-held` keeps "Not in your library".
- A stand-in line (the reader's own PDF of a song they do not hold the exact
  chart of) follows the stand-in's file: kept, it opens; not kept, it reads
  "Not saved on this device".

### Save offline on a setlist

- The rows it keeps are today's rows plus every row that routes to `pdf`
  (own PDF or stand-in), when the account has a mirror.
- For a PDF row the run reads the file from Drive and writes it to the
  mirror's `pdfs` store marked saved (`pinnedAt`, below). If a copy with the
  row's version is already held, it is marked saved with no download. Songs of
  one PDF with many songs share one download and one record, in the same run
  and across runs.
- Mixed setlist: one run does both kinds, in the existing batches of four.
  The counter "Caching {done}/{total}…" counts songs of both kinds.
- All-PDF setlist: the button is enabled, since `cacheableCount` now counts
  the PDF rows. With render-on-device off it stays disabled (ruling 8).
- "Saved offline (N)": N is the number of song rows kept, scores and PDFs
  together; two songs of one collection count two (ruling 3). The status is
  read from the stores, as now: a PDF row is present when the mirror holds a
  saved copy of its file whose version equals the row's `chart_sha256` (or
  any saved copy when the row has none). A row whose saved copy is of an
  older version counts as missing, so "Save {n} missing" fetches the new
  bytes.
- After a run, a line under the button gives the size kept for this setlist's
  PDFs: "PDFs kept for this setlist: about 48 MB". Each file is counted once.
  It shows whenever the status is `saved` or `partial` and the setlist has at
  least one PDF row, so it is also there on a later visit. Size labels come
  from `approxSizeLabel` (`settings/offlineChartsLogic.ts`).
- No size limit (ruling 4). `requestPersistentStorage()` is already asked for
  at the start of a run.

### The viewer opening a kept copy

- `readUploadedPdfBlob` tries Drive first, as now. When Drive cannot be
  reached it uses the kept copy:
  - same version as the row, or the row names none: opens as today, no line;
  - another version (the Drive file changed since the copy was kept, ruling
    6): opens, and the viewer shows "Shown as last saved. Open it again when
    you are online to update it." through `metadata.shownAsLastSaved`, the
    flag and line `PDFViewer.tsx` already draws for setlist charts.
- No kept copy and Drive cannot be reached (the device is offline, or the
  read failed on the network): the message reads "This PDF is not saved on
  this device. Open it again when you are online." It replaces the raw fetch
  message, and `NO_STORAGE` only while the device is offline. A reader who
  is online with no store (the status is `'error'` from an online cause,
  `'disconnected'` or `'unconfigured'`) keeps "Connect your storage to open
  this chart." (call 13 as amended 2026-12-08). Offline is
  `navigator.onLine === false` when the read fails. The surface is the
  existing toast (`showViewerError` in `App.tsx`), now reported from every
  open of an uploaded PDF, not only a setlist tap; nothing is added to
  `PDFViewer.tsx`.
- A song of a PDF with many songs opens its page range from the one kept
  copy, as online.

### Settings: Offline charts

`OfflineChartsSection.tsx` gains a second part, shown when the account has a
mirror:

- A summary line: "3 PDFs kept · 2 saved offline · about 61 MB", or "No PDFs
  are kept on this device."
- Below it, one line per kept PDF, newest first: its title, "about 12 MB",
  and "Saved offline" when pinned. A PDF with many songs is one line, under
  the PDF's title.
- Clear works as it does for charts (ruling 6 of #528): a plain Clear removes
  the kept PDFs that are not saved offline; with "Also remove saved-offline
  charts" ticked it removes saved ones too. One Clear acts on both parts.
- The `covers` line is reworded to name PDFs (strings below).

### An account with render-on-device off

No mirror, so no kept listing and no kept PDFs (ruling 8). Offline after a
reload the person's own rows are absent, as today. Save offline counts and
keeps only what it keeps today; a setlist of only PDFs keeps the disabled
button. Settings shows no PDF part. Nothing new is said to this account.

## Data

### `pdfs`: the saved mark

`MirroredPdf` in `frontend/src/storage/scoreMirrorLogic.ts` today is
`{ fileId, version?, blob, lastUsedAt }`. It gains three optional fields:

- `pinnedAt?: number`: set by Save offline. Present means saved.
- `title?: string`: the row's title at the time of the write (the PDF's title
  for a collection), for the Settings list.
- `bytes?: number`: `blob.size` at write, so a listing of heads never touches
  a blob.

Eviction: `pdfsToEvict` takes only records with no `pinnedAt` and keeps at
most 40 of those. Saved records are never evicted and do not count toward the
40.

`keep()` (a good Drive read) carries `pinnedAt` and `title` over when it
replaces a record with new bytes, so opening a saved PDF online after its
bytes changed keeps it saved.

New mirror methods (both the IndexedDB and the in-memory mirror):

- `listPdfHeads(): Promise<readonly PdfHead[]>`, where `PdfHead` is
  `{ fileId, version?, pinnedAt?, title?, bytes, lastUsedAt }`. It reads with
  a cursor and copies `bytes` (falling back to `blob.size` for a record
  written before this change).
- `savePdf(pdf: MirroredPdf): Promise<'saved' | 'quota' | 'failed'>`: the
  pinned write. Unlike `putPdf`, it reports a failure, and tells a full disk
  (`QuotaExceededError`) from anything else.
- `pinPdf(fileId: string, title: string): Promise<boolean>`: marks a held
  copy saved without rewriting its blob.
- `deletePdfs(fileIds: readonly string[]): Promise<void>`: for Settings'
  Clear.

What unpins or removes a saved PDF:

- Settings' Clear with "Also remove saved-offline charts" ticked: the record
  is deleted.
- The chart is deleted in the app: `useViewerDelete.ts` already calls
  `mirror.deletePdf` for a single PDF and for a collection whose last song
  was removed.
- Drive answers "not found" on a read: `readUploadedPdfBlob` already drops the
  record.

Nothing else unpins: removing a song from a setlist, deleting a setlist, or a
PDF absent from a later listing leaves the copy saved. This matches the
setlist PDF cache, whose pinned entries also leave only through Settings.

### The kept listing

A new store holds the last good Drive listing. Two records, each replaced
whole when its own listing succeeds, because `useCatalog` lists charts and
collections separately and a failed collections listing keeps the last list:

- `{ key: 'charts', uid, listedAt, charts: StoredChart[] }`
- `{ key: 'collections', uid, listedAt, collections: StoredCollection[] }`

`StoredChart` and `StoredCollection` are the types in
`frontend/src/storage/driveTypes.ts`, stored as listed. A BarStock chart's
`content` is part of `StoredChart`, so it is kept with the listing. A
collection's `entries` come from its contents file, so the contents file needs
no separate copy. Pure parse and check of a record, with the uid check, lives
in `frontend/src/storage/keptListingLogic.ts`; a record that does not parse
reads as absent.

Written: in `useCatalog.ts`, in the `.then` of `store.listCharts()` and of
`store.listCollections()`, after the state is set. A failed write is logged
and costs only the offline rows.

Read: once per mirror, when `useCatalog` mounts with a mirror. Used when Drive
cannot list (definition above), and only until a good listing arrives, which
replaces the state and the record. On the kept listing, `driveListed` is true.
`useCatalog` returns a new `driveListingSource: 'drive' | 'kept' | 'none'` so
rows know when to apply "Not saved on this device".

Cleared: when the storage status is `'unconfigured'` (Drive is not set up),
or `'disconnected'` while `remembered` is `false` (the person disconnected
Drive, or the server said there is no grant), in the branch where
`useCatalog` already empties `driveCharts`. Not on `'disconnected'` alone
(corrected 2026-12-08 against the code; a plan correction, ruled by Nico
2026-12-09 as built): every boot and every sign-out passes through `'disconnected'` with
`remembered` null (`initialStatus()` and `reset()` in `driveConnection.ts`),
which would wipe the listing each time the app starts. Kept PDFs stay;
Settings lists and clears them. Sign-out clears nothing: the mirror is per
uid (`musicforge-mirror-<uid>`), another account on the same browser opens
its own database, and the scores already held there stay on sign-out too.

### IndexedDB version and migration

No version bump of `musicforge-mirror-<uid>`. The new `MirroredPdf` fields are
optional fields on records; a record without them reads as kept, not saved,
which is what it was. The listing goes in a separate database,
`musicforge-mirror-<uid>-listing` (one store, `listing`, key path `key`),
opened lazily through the mirror object, exactly as the forms database
`musicforge-mirror-<uid>-forms` is. The reason is the one written above
`openFormsDb` in `scoreMirror.ts`: the mirror's `openDb` sets no
`onversionchange`, so a tab still on the old build would block a version 2
upgrade, and `onblocked` resolves with no database, which would leave the new
tab with no mirror at all. The listing database sets `onversionchange` to
close itself, as the forms database does.

## Reader-facing strings

New strings go in a new file, `frontend/src/content/offlinePdfs.json`. The
strings this work reuses stay where they are: they are literals in `.ts`
files today, and moving them is not part of this change.

New, in `offlinePdfs.json`:

- `row.notSaved`: "Not saved on this device"
- `viewer.notSaved`: "This PDF is not saved on this device. Open it again
  when you are online."
- `setlist.keptSize`: "PDFs kept for this setlist: {size}"
- `setlist.outOfSpace`: "This device has no room left for offline charts.
  Clear some in Settings, then save the missing ones."
- `settings.heading`: "Kept PDFs"
- `settings.summary`: "{count} kept · {saved} saved offline · {size}", with
  `settings.pdfOne` "1 PDF" and `settings.pdfs` "{n} PDFs" for the count
- `settings.empty`: "No PDFs are kept on this device."
- `settings.savedMark`: "Saved offline"
- `settings.untitled`: "A PDF no longer in your library"
- `settings.confirmPdfs`: "and {count} kept PDFs", joined into the confirm's
  first sentence ("Remove 5 cached charts and 2 kept PDFs from this
  device?"), and `settings.confirmPdfOne`: "and 1 kept PDF"

Changed, in `frontend/src/components/settings/offlineChartsLogic.ts`
(`OFFLINE_CHARTS_COPY.covers`): "Charts you have opened in a setlist or saved
offline, and PDFs you have opened or saved, kept on this device. The song
list and the app itself are not counted here."

Reused, unchanged:

- "Saved offline ({n})", "Save {n} missing", "Caching {done}/{total}…" and
  the partial line "{done}/{total} cached — missing: …"
  (`offlineCacheLabel`, `offlineCacheDetail` in `setlistPrefetch.ts`).
- "Shown as last saved. Open it again when you are online to update it."
  (`SHOWN_AS_LAST_SAVED` in `frontend/src/components/offlineLastSavedCopy.ts`).
- "Also remove saved-offline charts", "Clear", "Clear offline charts?" and
  the size labels from `approxSizeLabel` (`offlineChartsLogic.ts`).
- "Not in your library" (a literal in `SetlistViewer.tsx`), for a line the
  shelf does not hold.

## Edge cases

- **The same PDF in two saved setlists.** One record, one saved mark. Nothing
  but Settings' Clear (with the tick), a delete, or Drive's "not found"
  removes it. The cost: a PDF taken off every saved setlist stays on the
  device until Settings clears it. The benefit: no record of which setlists
  hold which file, and no case where unsaving one setlist breaks another.
- **A collection whose contents are missing offline.** The contents travel
  inside the kept `collections` record. They are missing only if this device
  never had a good collections listing. Then the collection's songs have no
  rows; a setlist line of one of them routes to `not-held` and reads "Not in
  your library", as for any file this device has not listed. The page range in
  the song id (`drv:<file>#p5-5.e7`) would be enough to open the pages, but
  the row would have no title, key or label to show, so it is not used.
- **Storage full mid-save.** `savePdf` answers `'quota'`. The run stops
  starting new downloads, lets the batch in flight finish, and ends with the
  usual store check, so the status is `partial` and names the missing songs.
  The line `setlist.outOfSpace` shows under the button until the next run.
  Copies already saved stay saved.
- **A PDF deleted from Drive while a kept copy exists.** Deleted in the app:
  the copy goes at once (`useViewerDelete.ts`). Deleted in Drive itself or on
  another device: the next good listing drops the row, so online it is gone;
  the first Drive read of the file (a setlist line, a direct link) gets "not
  found" and drops the copy. Until then the copy sits in Settings, titled
  from its record.
- **The Groove Sync follower standing in with their own PDF.** The follower
  opens their PDF through `readUploadedPdfBlob`, so a kept copy serves when
  Drive cannot be reached and the line rules above apply. The match by bytes
  (`pdfByHash`) and the stand-in both read the shelf, which the kept listing
  fills. Groove Sync itself needs Firestore, so this matters when Drive fails
  and Firestore does not; no Groove Sync code changes.
- **A second device.** Each device keeps its own listing and its own PDFs.
  Saving a setlist on the iPad saves nothing on the phone; the phone's button
  reads from the phone's stores, so it shows "Save offline" or "Save {n}
  missing" there.
- **A PDF too large for the device.** No limit is set (ruling 4); the browser's
  quota is the limit, and the full-storage case above covers it.
- **Edit details or a rename while offline.** Not possible: they write to
  Drive and fail as they do today. The kept listing changes only on a good
  listing.

## The BarStock viewer and scores

The BarStock viewer's code does not change, and neither does the PDF
viewer's beyond the error text. Two consequences of the kept listing reach
scores, and the by-eye steps check them:

- A Drive-held BarStock score opens offline in the BarStock viewer, because
  its row carries `chart_content` from the kept `StoredChart.content`.
- A Drive-held LilyPond score's row is back offline; it engraves on the
  device when the mirror holds its score and Include set, as online.

The rule "Not saved on this device" applies to uploaded PDFs only. Scores keep
their own offline behaviour.

## Where the code goes

Pure logic, with tests:

- `frontend/src/storage/scoreMirrorLogic.ts` (existing): `MirroredPdf` fields,
  `PdfHead`, `pdfsToEvict` skipping saved records.
- `frontend/src/storage/keptListingLogic.ts` (new): the two record shapes,
  parse and uid check, and `driveListingSource(status, listedOk, kept)`.
- `frontend/src/utils/offlinePdfLogic.ts` (new): `pdfRowOfflineState(row,
  heads, source)` giving `'opens' | 'notSaved'`; `pdfSaveTargets(rows)`
  grouping song rows by file id; `pdfRowSaved(row, heads)`;
  `keptSizeBytes(rows, heads)` counting each file once.
- `frontend/src/components/setlistPrefetch.ts` (existing):
  `selectCacheableSongIndices` gains `keepsPdfs: boolean` and counts `pdf`
  routes when it is true; `summarizeOfflineCache` takes the PDF rows' presence
  beside the Cache API keys.
- `frontend/src/services/uploadedPdfSource.ts` (existing):
  `readUploadedPdfBlob` returns `{ blob, lastSaved: boolean }`; a new
  `saveUploadedPdf(ref, title, deps)` for Save offline; `keep()` carries the
  saved mark; the error for "not kept and not reachable" takes
  `viewer.notSaved`.
- `frontend/src/components/settings/offlineChartsLogic.ts` (existing): the
  PDF summary, the list's lines, `clearPlan` and `clearConfirmText` over both
  stores.

Thin shells:

- `frontend/src/storage/scoreMirror.ts`: the new methods and the listing
  database.
- `frontend/src/hooks/useCatalog.ts`: write, read and clear the kept listing;
  return `driveListingSource`.
- `frontend/src/hooks/useKeptPdfs.ts` (new): the mirror's PDF heads, re-read
  after a save, a clear or a delete.
- `SetlistViewer.tsx`: the PDF branch of `prefetchItem`, the size line, the
  row label. `SongListItem.tsx`, `SearchOverlay.tsx`,
  `SongVersionsDialog.tsx`: the row label and the disabled tap.
- `hooks/useSongViewer.ts`: `shownAsLastSaved` from `lastSaved`.
- `OfflineChartsSection.tsx`: the PDF part.
- `docs/data-model.md`: the mirror's `pdfs` fields and the listing database.

## Tests

Vitest pins:

1. `pdfsToEvict` never returns a saved record, and keeps 40 unsaved ones
   however many saved ones there are.
2. Both mirrors: `savePdf` answers `'quota'` on a `QuotaExceededError`,
   `pinPdf` marks without rewriting, `listPdfHeads` gives sizes, `keep()`
   carries the saved mark over a new version.
3. `keptListingLogic`: a record of another uid, or one that does not parse,
   reads as absent; `driveListingSource` is `kept` on `'error'` with a record
   and `'none'` while `'connecting'`.
4. `useCatalog`: a good listing writes both records; `'error'` with records
   gives rows and `driveListed` true; `'disconnected'` with `remembered`
   false clears the records and with `remembered` null does not; a good
   listing after the kept one replaces it.
5. `selectCacheableSongIndices`: an all-PDF setlist yields every row with a
   mirror and none without; two songs of one collection are two indices;
   `pdfSaveTargets` groups them into one file.
6. `summarizeOfflineCache`: "Saved offline (4)" for two scores and two songs
   of one saved collection; a saved copy of an older version is a miss.
7. `readUploadedPdfBlob`: Drive down and a copy of another version gives
   `lastSaved: true`; no copy gives the `viewer.notSaved` text on a network
   failure and with no store while offline, and "Connect your storage to
   open this chart." with no store while online.
8. `pdfRowOfflineState`: `notSaved` only for a `pdf-upload` row with no
   kept copy while the source is `kept`.
9. `offlineChartsLogic`: the PDF summary, the confirm sentence with both
   counts, and a Clear without the tick leaving saved PDFs.
10. `setlistTitleActions`: Save offline enabled on an all-PDF setlist when
    `cacheableCount` counts PDFs.

An e2e spec, `frontend/e2e/uploaded-pdfs-offline.spec.ts`, headless Edge on
port 5180: boot with the e2e storage seed set to `reconnectNeeded: true` (the
`'error'` status), seed the listing database and one kept PDF through
`page.evaluate` before load, and check: the kept row opens; the other PDF row
reads "Not saved on this device" and a tap opens nothing. The plan first
confirms the e2e build has the render switch on, so a mirror exists; if it
does not, the spec turns it on the way the engine soak does.

By eye, on https://www.musicforge.org, after the deploy. Each needs the gmail
rig account (render-on-device on, Drive connected) holding a setlist with two
catalog charts, one single uploaded PDF, and two songs of one PDF with many
songs, plus one more uploaded PDF that is not on the setlist.

1. Open https://www.musicforge.org signed in on the gmail account, open the
   setlist, tap Save offline. Pass: the button ends at "Saved offline (5)"
   and a line reads "PDFs kept for this setlist: about …". Fail: a count
   other than 5, or no size line.
2. Still online, open https://www.musicforge.org/settings and find Offline
   charts. Pass: a "Kept PDFs" part lists the single PDF and the PDF with many
   songs once, each marked "Saved offline". Fail: either missing, or the PDF
   with many songs listed twice.
3. Turn the network off (Wi-Fi off, or Airplane Mode), then reload
   https://www.musicforge.org. Pass: Home lists your own charts; the PDF not
   on the setlist reads "Not saved on this device" (unless you opened it in
   the last session) and a tap does nothing. Fail: your own charts are
   missing, or the row opens a blank viewer or an error.
4. With the network still off, open the setlist from Setlists and tap each of
   the five songs in turn. Pass: every one opens; the two songs of the PDF
   with many songs show their own pages. Fail: any line that does nothing or
   shows an error.
5. With the network still off, open one of your Drive BarStock charts from
   Home. Pass: it opens in the BarStock viewer with its chords. Fail: the row is missing or
   does not open.
6. Turn the network on, open https://www.musicforge.org/settings, tap Clear
   in Offline charts, tick "Also remove saved-offline charts", confirm. Pass:
   the Kept PDFs part reads "No PDFs are kept on this device." Fail: any PDF
   still listed.
7. Sign in on https://www.musicforge.org as `smoke-ipad@musicforge.org`
   (render-on-device off) and open a setlist that holds only uploaded PDFs.
   Pass: Save offline is greyed out and Settings shows no Kept PDFs part.
   Fail: the button can be tapped, or the part shows.

## Phases

Two PRs, each useful alone.

1. **The kept listing.** The listing database, its write, read and clear;
   `driveListed` on the kept listing; "Not saved on this device" on rows and
   in the viewer; "Shown as last saved" for a copy of another version.
   Useful alone: the PDFs a person opened recently (the 40 kept on open) and
   their Drive scores open offline after a reload, and every other PDF row
   says why it does not. By-eye steps 3 and 5.
2. **Save offline keeps PDFs.** The saved mark and eviction rule; the PDF
   branch of Save offline; the count, the size line and the full-storage
   line; the all-PDF button; Settings' Kept PDFs. By-eye steps 1, 2, 4, 6
   and 7.

## Calls made in this spec

**Ruled 2026-12-08 (Nico, in session): all seventeen as recommended, call 13
amended.** Each is a line in `docs/decisions.md`. Each was a choice the eight
rulings above did not settle. The clear rule in "The kept listing" was
corrected by the plan afterwards; Nico ruled it as built on 2026-12-09.

1. "Drive cannot list" is the `'error'` status or a rejected listing; during
   `'connecting'` the app waits, so a slow boot online never flashes old rows.
2. The kept listing is two records, charts and collections, each replaced on
   its own good listing, because the code lists them separately.
3. The kept listing holds the whole listing, BarStock text and LilyPond rows
   included, so Drive scores come back offline too; leaving them out would
   need a filter for no gain.
4. The listing lives in a separate database, `musicforge-mirror-<uid>-listing`,
   not a version 2 of the mirror, for the blocked-upgrade reason the forms
   database already gives; there is no schema bump.
5. A saved PDF is one `pinnedAt` mark, not a list of setlists; only Settings'
   Clear, a delete, or Drive's "not found" removes it.
6. Saved PDFs sit outside the 40-file count; the 40 is the budget of PDFs kept
   on open.
7. A saved copy of an older version than the row's counts as missing in
   "Saved offline (N)", so the next tap fetches the new bytes.
8. The size line counts this setlist's PDFs only, each file once, not its
   engraved charts, which are small; it shows whenever the setlist is saved or
   partly saved.
9. Drive disconnect clears the kept listing and keeps the kept PDFs; sign-out
   clears nothing, as the mirror's scores today.
10. A collection song with no kept contents reads "Not in your library" and
    does not open from its song id's page range.
11. A full disk stops the run after the batch in flight, with its own line;
    it does not try the remaining songs.
12. "Not saved on this device" applies to uploaded PDF rows only, on every
    list that shows them (Browse, Home, search, the versions chooser, a
    setlist), and only on the kept listing.
13. (Amended 2026-12-08.) The text for a PDF neither kept nor reachable is
    new ("This PDF is not saved on this device. Open it again when you are
    online.") and is used only when Drive cannot be reached: the device is
    offline, or the read failed on the network. It replaces the raw fetch
    message. A reader who is online and needs to connect or reconnect Drive
    (status `'error'` from an online cause, `'disconnected'`,
    `'unconfigured'`) keeps "Connect your storage to open this chart." As
    first written, the new text replaced that sentence in every case.
14. Settings shows kept PDFs as a second part of the same panel, each with
    title, size and a "Saved offline" mark, and one Clear acts on both parts.
15. A kept PDF stores its title at write time, so Settings can name a PDF
    that is no longer listed.
16. New strings go in `frontend/src/content/offlinePdfs.json`; the reused
    ones stay as `.ts` literals where they are now.
17. A PDF absent from a later listing is not dropped from the device; the
    first "not found" read or Settings removes it, since a collection whose
    contents file fails to parse is also absent from a listing.
