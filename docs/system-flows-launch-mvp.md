# How MusicForge works at launch

As built, 2026-09-21. Three people: **Eric** writes the charts, **a player** plays
from them on an iPad, **Nico** runs the system. Each flow below is one picture
and a few sentences. File references and step-by-step detail are in the
appendix, not here.

Status: **LIVE** is in production. **MERGE DAY** is built and waiting to merge.
**NOT BUILT** has logic but no screens.

## The whole system

Eric's charts are built into a catalog. The backend serves that catalog and
renders PDFs. The web app talks to the backend for charts, to Firestore for
setlists, groups and Groove Sync, and to the user's own Google Drive for the
user's own files.

```mermaid
flowchart LR
  Eric["Eric's chart repo"] --> Build["Catalog builder"]
  Build --> S3["S3 storage"]
  S3 --> Backend["Backend on Fly"]
  Backend --> DB["Firestore"]
  Web["Web app on Vercel"] --> Backend
  Web --> DB
  Web --> Drive["User's Google Drive"]
```

## 1. Eric publishes charts (LIVE)

The builder is our code (`build_catalog.py`, at the root of this repo). It runs
in GitHub Actions inside Eric's repo, every time he pushes. It turns his charts
into one catalog file, uploads it, and redeploys the backend, which loads the
catalog and copies it into Firestore for the web app to read. If the build
fails, nothing is uploaded and the app keeps the catalog it already had.

```mermaid
flowchart LR
  Eric["Eric pushes charts"] --> Build["Builder runs"]
  Build -->|"catalog file"| S3["S3 storage"]
  S3 -->|"on redeploy"| Backend["Backend"]
  Backend -->|"copies catalog"| DB["Firestore"]
  Web["Web app"] -->|"asks for catalog"| Backend
  Build -.->|"build fails"| Keep["Nothing ships. App keeps the old catalog"]
```

## 2. The player transposes one of Eric's charts (LIVE)

The server does the work. The web app asks for the song in the new key. The
backend hands back a PDF it already made, or compiles a new one with LilyPond
and saves it for next time. The player's viewer opens the PDF from a short-lived
link.

```mermaid
flowchart LR
  Player["The player picks a key"] --> Web["Web app"]
  Web -->|"song and key"| Backend["Backend"]
  Backend -->|"already made?"| S3["S3 storage"]
  Backend -->|"if not, compile"| Lily["LilyPond"]
  Lily -->|"save PDF"| S3
  Backend -->|"link to PDF"| Web
```

## 3. The player transposes a BarStock chord chart (LIVE)

The browser does the work. The chart text is already in the catalog, so the web
app re-keys every chord on the spot and redraws. No server call, and printing
is the browser's own print. One exception: a Groove Sync follower who does not
have the chart asks the backend for a PDF instead.

```mermaid
flowchart LR
  Player["The player picks a key"] --> Web["Web app re-keys the chords"]
  Web --> Screen["Chart redraws"]
  Web --> Print["Browser print"]
```

## 4. The player adds his own PDF (LIVE)

The PDF goes into the player's own Google Drive and nowhere else. We keep no copy
and no record of it. Each time the app loads, it lists his Drive charts and
shows them alongside the catalog.

```mermaid
flowchart LR
  Player["The player picks a PDF"] --> Web["Web app"]
  Web -->|"saves file"| Drive["The player's Google Drive"]
  Drive -->|"listed on each load"| Web
  Catalog["Catalog from backend"] --> Web
  Web --> List["One combined song list"]
```

## 5. Eric sends the player a bundle (NOT BUILT: logic merged in #577, screens in draft #574)

Eric exports a setlist and its charts as one file and sends it however he
likes. The player imports it: the app checks each chart against its fingerprint,
saves copies into the player's own Drive, and makes the player his own setlist pointing
at his copies. The file never passes through our servers, and nothing is shared
between their Drives.

```mermaid
flowchart LR
  Eric["Eric exports a setlist"] --> File["Bundle file"]
  File -->|"sent by hand"| Player["The player imports"]
  Player --> Check["App checks every chart"]
  Check -->|"copies of the charts"| Drive["The player's Google Drive"]
  Check -->|"his own setlist"| DB["Firestore"]
```

## 6. Sharing a setlist (MERGE DAY: #566 and #578)

Today a setlist belongs to a band and any member can edit it. After merge day a
setlist belongs to one person. Everyone it is shared with can read it and copy
it, and the owner can hand it to someone else.

```mermaid
flowchart LR
  subgraph Today
    M["Any band member"] -->|"reads and edits"| S1["Band's setlist"]
  end
  subgraph After["After merge day"]
    O["Owner"] -->|"edits"| S2["Owner's setlist"]
    R["People it is shared with"] -->|"read only"| S2
    R -->|"copy"| C["Their own setlist"]
    O -->|"transfer"| N["New owner"]
  end
```

## 7. Groove Sync (LIVE)

The leader's device writes a small note to Firestore: which song, which key,
which page. Each follower's device sees the note and gets the chart for itself,
the same way it would if the follower had opened it. The chart itself never
travels through the session.

```mermaid
flowchart LR
  Leader["Leader turns to a song"] -->|"song, key, page"| DB["Firestore session"]
  DB --> Follower["Follower's device"]
  Follower -->|"gets the chart itself"| Source["Catalog, backend or Drive"]
```

## What never touches our servers

- A PDF the user uploads. It lives in their Drive; we keep neither the file nor a pointer to it.
- A bundle in transit between two people.
- Chart content during Groove Sync. Only the song, key and page are sent.

---

# Appendix: detail and file references

Everything below is the verified detail behind the pictures above: routes,
function names, cache keys and `file:line` references, checked against code and
workflow YAML on `main` on 2026-09-21. Eric's live copy of the catalog workflow
could not be read from here; see A1.

### A0. System map — SHIPPED

The boxes in play at launch, and the durable edges between them. Eric's repo
is a separate GitHub repository (`neonscribe/lilypond-lead-sheets`), checked
into this repo as the `lilypond-data` git submodule (`.gitmodules:1-3`). The
catalog-build-and-deploy workflow's SOURCE lives in this repo
(`.github/workflows/update-catalog.yml`) but it EXECUTES as GitHub Actions in
Eric's repo, on his push — see section 1. Fly hosts `app.py`; it reads two S3
buckets (`musicforge-pdfs` for the catalog + LilyPond PDFs, `musicforge-custom-pdfs`
for BarStock/custom PDFs and sources — `app.py:101-102`) and Firestore.
Vercel hosts the React frontend (`frontend/`). The player's own Google Drive holds
any PDF he uploads. Groove Sync is a thin Firestore pointer channel, not a
separate box.

```mermaid
flowchart TD
  Eric["Eric's repo\nneonscribe/lilypond-lead-sheets"]
  GHA["GitHub Actions\nupdate-catalog.yml (source: this repo, runs: Eric's repo)"]
  S3cat["S3: musicforge-pdfs\ncatalog.db + song-corpus.json + Core/Include + generated PDFs"]
  S3custom["S3: musicforge-custom-pdfs\nBarStock PDFs + sources"]
  Fly["Fly backend\napp.py"]
  FS["Firestore\npublishedSongs, setlists, groups, session"]
  Web["Vercel web app\nfrontend/"]
  Drive["The player's Google Drive"]
  Eric -- "push to Wrappers/Core/Include" --> GHA
  GHA -- "checkout musicforge, build_catalog.py" --> GHA
  GHA -- "upload catalog.db + song-corpus.json" --> S3cat
  GHA -- "upload lilypond-sources.tar.gz" --> S3cat
  GHA -- "flyctl deploy" --> Fly
  Fly -- "download catalog.db, Core/Include on startup" --> S3cat
  Fly -- "sync_catalog_to_firestore()" --> FS
  Fly -- "read/write generated PDFs" --> S3cat
  Fly -- "read/write BarStock PDFs + sources" --> S3custom
  Web -- "GET /api/v2/catalog" --> Fly
  Web -- "POST /api/v2/generate" --> Fly
  Web -- "Drive API, the player's own OAuth grant" --> Drive
  Web -- "setlists, groups, Groove Sync session" --> FS
```

Verified in: `.gitmodules:1-3` (submodule → `github.com/neonscribe/lilypond-lead-sheets.git`); `.github/workflows/update-catalog.yml` (this repo — the source of truth, see section 1); `app.py:101-102` (bucket names), `:387-422`/`:349-384` (S3 downloads on startup), `:3188` (`sync_catalog_to_firestore`); `frontend/src/services/api.ts:283-284` (`getCatalog`), `:210` (`generatePDF`).

### A1. Catalog pipeline — where the builder lives — SHIPPED

`build_catalog.py` lives at the musicforge repo root (`build_catalog.py:1-20`)
— it is Nico's code, not Eric's. It never runs standalone in production;
three different things invoke it.

**Source of truth: `.github/workflows/update-catalog.yml`, committed in
*this* repo** (`.github/workflows/update-catalog.yml:1-147`). Its own header
says it is "meant to be COPIED to Eric's lilypond-lead-sheets repo" — it is
written here and deployed there by hand, not synced automatically. Its
`on: push` paths (`Wrappers/**`, `Core/**`, `Include/**`, `:16-18`) don't
exist at musicforge's root (they live under `lilypond-data/` here), so this
copy never fires on a musicforge push; it only fires on Eric's push once
copied into his repo, or via `workflow_dispatch` (`:19`) — the lever for
triggering a backend deploy by hand from Eric's copy. **This session could
not read Eric's live copy** — the `lilypond-data` submodule here is pinned
to `55a4c115` (2026-09-05), a known-stale snapshot — so whether his live copy
still matches this source is unverified.

Steps, from the musicforge copy: checkout `lilypond-lead-sheets` and a fresh
`musicforge` checkout, both full-history (`fetch-depth: 0`, `:38` for
`build_catalog.py`'s `coreModified` stamping, `:49`/#413 for `custom-charts/`
coreModified — a shallow clone restamps everything as "updated" on every
run); replace `musicforge/lilypond-data` with the fresh Eric checkout and run
`build_catalog.py` (`:56-64`); **export song corpus**
(`tools/export_lyric_corpus.py --min-songs 100`, `:66-74`, a derived artifact
for split-recording repertoire matching — `--min-songs` fails the job on a
broken build before anything uploads); upload `catalog.db` and
`song-corpus.json` to `s3://musicforge-pdfs/` (`:82-92`); upload
`Core`/`Include` as `lilypond-sources.tar.gz` (`:94-99`); **run catalog smoke
tests** (`test_catalog.py`, `:104-107`); `flyctl deploy` (`:109-115`); then a
**post-deploy smoke test** (`:117-147`) that curls the LIVE
`https://www.musicforge.org/api/v2/catalog`, fails if fewer than 100 songs
come back, and fails on any duplicate title (the #57 regression guard). This
last check runs AFTER the deploy — it can flag a bad release, not block it;
nothing in the workflow rolls a bad deploy back.

Step order still matters for a `build_catalog.py` parser failure: "Build
catalog" (`:56`) runs before every upload step, so a build failure stops the
job before anything reaches S3, and `flyctl deploy` never runs. The
currently-running Fly release keeps serving whatever `catalog.db` it
downloaded at its own last startup (`app.py:392-411`, S3 ETag comparison,
download only if changed) — a bad Eric push does not touch prod until a
build that succeeds finally lands. (A failure in a LATER step — smoke tests
or the deploy itself — is a different case: by then `catalog.db` has already
landed in S3, so a subsequent Fly restart for any other reason would pick up
the new catalog even though this run never redeployed.)

`musicforge/.github/workflows/ci.yml` (`backend` job) is a separate CI gate,
not a deploy — it builds `catalog.db` locally from the pinned `lilypond-data`
submodule commit so `app.py`'s import-time `validate_startup()` has a
catalog under `USE_S3=false` (`.github/workflows/ci.yml:107-115`), then runs
pytest. It never touches S3 or Fly.

Once a good `catalog.db` reaches S3 and Fly restarts, `init_catalog_db()`
(`app.py:387-422`) downloads it, and `validate_startup()` (`app.py:3339-3392`)
calls `sync_catalog_to_firestore()` (`app.py:3188`), which hashes
`catalog.db` to skip redundant syncs, then writes/updates `publishedSongs`
docs tagged `syncedFrom: 'catalog.db'` (`app.py:3178`) and deletes synced
docs no longer present. `GET /api/v2/catalog` (`app.py:975`) serves the web
app from Firestore (`publishedSongs` where `audiences` contains `public`),
falling back to `catalog.db` directly only if Firestore is unavailable
(`app.py:1024`).

```mermaid
sequenceDiagram
  participant Eric
  participant GHA as "GitHub Actions (Eric's repo, running this repo's workflow)"
  participant S3 as "S3 musicforge-pdfs"
  participant Fly as "Fly backend (app.py)"
  participant FS as Firestore
  participant Web as "Vercel web app"
  Eric->>GHA: push Wrappers/Core/Include (or workflow_dispatch)
  GHA->>GHA: checkout musicforge, run build_catalog.py
  alt build succeeds
    GHA->>S3: upload catalog.db + song-corpus.json + lilypond-sources.tar.gz
    GHA->>GHA: run catalog smoke tests (test_catalog.py)
    GHA->>Fly: flyctl deploy
    GHA->>Fly: post-deploy smoke test (curl prod, song count, #57 dupe guard)
    Fly->>S3: download catalog.db, Core/Include (on startup)
    Fly->>FS: sync_catalog_to_firestore()
  else build fails
    GHA-->>GHA: job stops before any upload, no deploy
    Note over Fly: prod keeps serving its last-downloaded catalog.db
  end
  Web->>Fly: GET /api/v2/catalog
  Fly->>FS: read publishedSongs (audiences contains public)
  Fly-->>Web: songs, providers
```

Verified in: `build_catalog.py:1-20` (repo-root location); `.github/workflows/update-catalog.yml:1-147` (this repo, full file — header, `on:` block `:12-19`, step order `Checkout lilypond-lead-sheets` → `Checkout musicforge` → `Build catalog` → `Export song corpus` → `Configure AWS` → `Upload catalog to S3` → `Upload song corpus to S3` → `Upload Core and Include to S3` → `Install Fly CLI` → `Run catalog smoke tests` → `Deploy to Fly` → `Post-deploy smoke test`); `.gitmodules` + worktree `git ls-tree HEAD lilypond-data` → submodule pinned at `55a4c115` (2026-09-05, stale); `.github/workflows/ci.yml:96-115` (CI-only backend job, `USE_S3: 'false'`); `app.py:387-422`/`:349-384` (S3 downloads), `:3188-3247` (`sync_catalog_to_firestore`, hash-gated), `:3178` (`syncedFrom`), `:975-1032` (`get_catalog`), `:3339-3392` (`validate_startup` call order).

### A2. The player opens a standard chart and transposes it — SHIPPED

The player taps a chart, the PDF viewer opens, he changes key via the Chart
Options modal's key chip. `ChartOptionsModal.tsx` drives the rendition form;
`useSongViewer.ts` owns the fetch, calling `api.generatePDF` on every
key/octave/clef/param change (`frontend/src/hooks/useSongViewer.ts:336,453,526,613,664`).
`api.generatePDF` (`frontend/src/services/api.ts:151-224`) POSTs to
`${API_BASE}/v2/generate` with `song`, `concert_key`, `transposition`, `clef`,
optional `octave_offset` and `params`, with one retry on network/timeout/5xx.

On the backend, `POST /api/v2/generate` (`app.py:2397`, `generate_pdf`)
validates the request and dispatches `standard`/`custom` songs to
`_handle_lilypond_generate` (`app.py:1867`). The cache key (`file_base`, from
`_compute_lilypond_cache_target`, `app.py:1748`) is deterministic from
song/key/transposition/clef/octave/params hash — this IS the S3 object key.
`s3_client.head_object` checks for that key; if present and not stale (a
metadata comparison against `includeVersion`/`coreModified`,
`_lilypond_cache_stale_reason`), it returns a 15-minute presigned S3 URL — a
cache hit (`app.py:1899-1936`). On a miss or staleness, it compiles with
LilyPond (`subprocess.run`, `app.py:1967-1972`), detects crop bounds, uploads
the PDF to S3 with `includeVersion`/`coreModified` metadata, and returns a
fresh presigned URL (`app.py:1997-2029`); a local-disk fallback exists if S3
is unavailable (`app.py:2043-2055`).

The PDF viewer (`PDFViewer.tsx`) loads the returned `url` directly — the
frontend never sees LilyPond source or compiled bytes.

```mermaid
sequenceDiagram
  participant Player
  participant Modal as "ChartOptionsModal / useSongViewer"
  participant API as "api.generatePDF"
  participant Fly as "Fly backend (app.py)"
  participant S3 as "S3 musicforge-pdfs"
  Player->>Modal: change key
  Modal->>API: generatePDF(song, concert_key, transposition, clef, ...)
  API->>Fly: POST /api/v2/generate
  Fly->>Fly: _compute_lilypond_cache_target -> file_base (cache key)
  Fly->>S3: head_object(file_base)
  alt cache hit, not stale
    S3-->>Fly: metadata
    Fly-->>API: presigned URL, cached=true
  else miss or stale
    Fly->>Fly: lilypond compile
    Fly->>S3: upload PDF + metadata
    Fly-->>API: presigned URL, cached=false
  end
  API-->>Modal: url
  Modal->>Player: PDF viewer loads url
```

Verified in: `frontend/src/components/ChartOptionsModal.tsx` (rendition form); `frontend/src/hooks/useSongViewer.ts:336,453,526,613,664` (generatePDF call sites); `frontend/src/services/api.ts:151-224` (`generatePDF`, retry/timeout wrapper); `app.py:2397-2456` (`generate_pdf` route dispatch); `app.py:1748-1866` (`_compute_lilypond_cache_target`, cache key = `file_base`); `app.py:1867-2066` (`_handle_lilypond_generate`, hit/miss/local-fallback).

### A3. The player transposes a BarStock chart — SHIPPED (client-side viewer; server path is a Groove Sync fallback only)

BarStock transposition in the viewer the player actually uses is **client-side**
— `BarstockViewer.tsx` never calls `api.generatePDF`. `frontend/src/lib/barstockCore.ts` (WASM) is a chart
*parser* only (`initBarstockCore()`/`parseChartCore()`, `barstockCore.ts:17,68`)
used by the SongForge editor — still not the transposition path.

`BarstockViewer.tsx` holds the current key in local state, `viewKey`
(`BarstockViewer.tsx:186`), set by the key-chip picker; it never fetches
anything when `viewKey` changes. It's passed straight into `ChartPreview`
(`BarstockViewer.tsx:1057`, `viewKey={viewKey}`), which computes
`shouldTranspose = !sameKey(activeKey, fromKey)` and, per chord, calls
`transposeChord(chord, fromKey, activeKey)` — pure in-browser music theory,
imported from `@/lib/chartParser` (`chartRendering.tsx:15,548-551`,
`transposeChord` defined at `frontend/src/lib/chartParser.ts:55`). Printing
is the same: `PrintPreview.tsx` calls `window.print()` on the already-
transposed DOM (`print/PrintPreview.tsx:111`) — no backend round trip.
`useSongViewer.ts`, the hook that DOES call `api.generatePDF` for standard
charts (section 2), explicitly branches barstock songs AWAY from it:
`if (catalogEntry && isBarstockSong(catalogEntry)) { … dispatchAction(buildBarstockAction(...)); return; }`
(`useSongViewer.ts:496-499`, mirrored at `:433,571,657,768,1033`).

The server-side WeasyPrint path (`_handle_barstock_generate`, `app.py:2068-2213`)
is real, shipped code — but in the running app its only reachable caller is
`GrooveSyncFollower.tsx:832`'s `api.generatePDF`, and only when a Groove Sync
follower can't render the leader's chart natively: `useNativeBarstock`
(catalog match found locally) short-circuits that fetch entirely
(`GrooveSyncFollower.tsx:795-797`, `"Rendered natively from the catalog — no
PDF fetch needed"`). That fallback case is drawn in section 7. `_validate_generate_request`/`generate_pdf`
(`app.py:2397-2456`) is the only route into `_handle_barstock_generate`, and
nothing in `BarstockViewer.tsx` calls it.

```mermaid
flowchart LR
  Player -- "tap key chip" --> Viewer["BarstockViewer.tsx\nviewKey (local state)"]
  Viewer -- "viewKey prop" --> Preview["ChartPreview (chartRendering.tsx)"]
  Preview -- "per chord" --> Transpose["transposeChord()\nlib/chartParser.ts:55 — pure, in-browser"]
  Viewer -- "Print" --> Print["PrintPreview.tsx\nwindow.print() of transposed DOM"]
  Follower["Groove Sync follower,\nno local catalog match (section 7)"] -- "api.generatePDF" --> Fly["Fly backend\n_handle_barstock_generate"]
  Fly -- "default key" --> Prebuilt["S3: generated/{title}.pdf"]
  Fly -- "transposed key" --> Transpose2["transpose_content() + WeasyPrint, cached in S3"]
```

Verified in: grep for `generate` in `BarstockViewer.tsx` finds no `api.generatePDF` call; `frontend/src/components/BarstockViewer.tsx:186` (`viewKey` state), `:1057` (passed to `ChartPreview`); `frontend/src/components/chartRendering.tsx:15,518-551` (`ChartPreview`, `transposeChord` call per chord); `frontend/src/lib/chartParser.ts:55` (`transposeChord`); `frontend/src/components/print/PrintPreview.tsx:111` (`window.print()`, no fetch); `frontend/src/hooks/useSongViewer.ts:433,496-499,571,657,768,1033` (barstock branches away from `generatePDF`); `frontend/src/lib/barstockCore.ts:17,68` (WASM = editor parser only); `frontend/src/components/GrooveSyncFollower.tsx:795-797,832` (`useNativeBarstock` guard, the one real `generatePDF` call for a barstock song); `app.py:2068-2213,2397-2456` (`_handle_barstock_generate`, reached only via that route).

### A4. The player uploads his own PDF — SHIPPED (Drive slice 1)

`AddChartDialog.tsx` collects a PDF (validated by `addChartLogic.ts`'s
`validatePdfFile`, 20 MB cap) and hands it to whatever `ChartStore` the
`StorageContext` provides — for a signed-in Drive user, `createDriveChartStore()`
(`frontend/src/storage/driveChartStore.ts`). The store writes the PDF bytes
as a file in the player's own MusicForge Drive folder, tagged with
`appProperties` (`driveFileLogic.ts:70-77`) so it can be re-found by a Drive
query. Nothing in `driveChartStore.ts` calls Firestore or the Fly backend —
the file never leaves the player's Drive.

The catalog entry the player sees is a **client-side, in-memory merge**, not a
stored pointer: `catalogMergeLogic.ts`'s `mergeCatalog()` merges the API's
`publishedSongs` list with a fresh listing of the player's Drive charts,
converting each `StoredChart` to a `SongSummary` with `pdf_file_id: chart.id`
set to the live Drive file id (`catalogMergeLogic.ts:27-48`) — recomputed on
every catalog load, never written anywhere durable. `isUploadedPdfSong()`
(`catalog.ts:134`) gates on `format === 'pdf-upload'` and a present
`pdf_file_id`. When the player opens it, `useSongViewer.ts` fetches the blob
straight from Drive (`getPdfBlob(song.pdf_file_id)`, `useSongViewer.ts:53`)
— the bytes never transit the Fly backend or S3 for this format.

```mermaid
flowchart LR
  Player -- "choose PDF file" --> Dialog["AddChartDialog.tsx"]
  Dialog -- "validatePdfFile" --> Store["createDriveChartStore()"]
  Store -- "write file + appProperties" --> Drive["The player's Google Drive\nMusicForge folder"]
  Drive -- "list charts on catalog load" --> Merge["catalogMergeLogic.mergeCatalog()\n(client-side, in-memory only)"]
  API["GET /api/v2/catalog"] --> Merge
  Merge -- "SongSummary with live pdf_file_id" --> Catalog["catalog UI"]
  Catalog -- "getPdfBlob(pdf_file_id)" --> Drive
```

Note: the bytes of a `pdf-upload` chart never reach Firestore or S3, and a
standalone uploaded PDF leaves no pointer on our side either. A setlist row is
where "bytes live with the user, pointers live with us" applies to one: when
its holder adds an uploaded PDF to a setlist (from its viewer since #708, or
through search inside the setlist), the row stores its title, `drv:<file id>`
and the chart id when it has one, and the holder opens it from the row
straight out of Drive. The bytes leave Drive only when the holder exports a
bundle, which copies them into the zip.

Verified in: `frontend/src/components/AddChartDialog.tsx` (`useStorage()`, `validatePdfFile`); `frontend/src/components/addChartLogic.ts:5-11` (20 MB cap); `frontend/src/storage/driveChartStore.ts:1-49` (no Firestore import); `frontend/src/storage/driveFileLogic.ts:70-77` (`chartAppProperties`); `frontend/src/storage/catalogMergeLogic.ts:27-65` (`storedChartToSummary`, `mergeCatalog`); `frontend/src/types/catalog.ts:110,134` (`pdf_file_id`, `isUploadedPdfSong`); `frontend/src/hooks/useSongViewer.ts:39-53` (`getPdfBlob`).

### A5. Eric sends the player a bundle — NOT SHIPPED (logic merged, UI draft)

**Status check:** PR #577 ("interchange v2 and the pure bundle logic") is
MERGED to main. PR #574 ("bundle export/import UI") is OPEN and DRAFT, titled
"HELD until wave 2." No shipped component imports `frontend/src/utils/bundle.ts`
today (grep across `frontend/src/components` for non-test imports of
`utils/bundle` returns nothing) — the logic exists and is unit-tested, but no
button in the app calls it yet.

The intended flow, per `bundle.ts`'s own header comment ("bytes live with the
user, pointers live with us … every function is pure, nothing touches the
network, Firestore, or our backend"): Eric would export a setlist —
`buildBundleManifest()` walks the setlist's `drv:`-prefixed chart ids (Drive
file ids his app already holds bytes for) and pairs each with its `sha256`
(`bundle.ts:33-48,95-120`) — and the (not-yet-built) UI would zip the
interchange v2 JSON (`setlist.musicforge.json`) plus one file per chart under
`charts/` into a file Eric sends the player by hand (email, Slack, AirDrop — any
channel, not our infra). On the player's side, `verifyBundleHashes()` checks the
zip's chart bytes against the manifest's `sha256`, `planBundleImport()`
decides per chart whether to save-as-new or match an existing chart
(`candidateChartIds()`), and `suffixedTitle()` disambiguates a title
collision. Import is a COPY: bytes land in the player's own Drive under new file
ids, and the setlist's `drv:` ids get rewritten to point at his copies — no
shared Drive folder, no shared file permissions.

```mermaid
flowchart LR
  Eric["Eric"] -- "NOT SHIPPED: export UI (#574, draft)" --> Zip["bundle zip\nsetlist.musicforge.json + charts/"]
  Zip -- "sent by hand\n(email, Slack, AirDrop...)" --> Player["The player"]
  Player -- "NOT SHIPPED: import UI (#574, draft)" --> Verify["verifyBundleHashes()"]
  Verify --> Plan["planBundleImport()"]
  Plan -- "save bytes as the player's own copies" --> PlayerDrive["The player's Google Drive"]
  Plan -- "rewrite drv: ids" --> PlayerSetlist["The player's setlist (Firestore)"]
```

Verified in: `gh pr view 577` → `MERGED`; `gh pr view 574` → `OPEN`, `isDraft: true`, "HELD until wave 2"; `frontend/src/utils/bundle.ts:1-15` (header comment); `:33-48` (`BundleChart`), `:95-120` (`buildBundleManifest`), `:150-165` (`suffixedTitle`), `:165-219` (`candidateChartIds`, `planBundleImport`), `:242-267` (`verifyBundleHashes`); grep confirms no non-test import of `utils/bundle` under `frontend/src/components`.

### A6. Setlist sharing — today's model vs. the ruled model — MERGE DAY (ruled model built, unmerged)

**Today, live on `main`:** `firestore.rules:147-168` (pre-PR #566) makes band
membership the unit of authority. Any member of the setlist's `groupId` can
read and write its content; only `ownerId` or the band owner can rename or
delete it — a band-owned model.

**Ruled model** (`docs/decisions.md` 2026-09-17, restated in CLAUDE.md's
Design Decisions): a setlist belongs to one person; sharing (group, named
user, eventually a link) grants read only; only the owner writes; others copy
or the owner transfers ownership. Ships as PR #566 (`firestore.rules`,
service/migration — draft, held) and PR #578 (2b screens: Mine/Shared, Copy,
Share/Transfer — open, CI green, not merged). Reading PR #566's
`firestore.rules` diff directly: a setlist gains a
`shares: [{kind: 'group'|'user'|'link', id}]` array; `groupId` mirrors
`shares[0]` for a migration window; `allow read` accepts the owner, a
mirrored-`groupId` member, or a named `user` share; `allow update`/`delete`
both become **owner-only**, explicitly removing the 2026-09-06 any-member
content edit. Transfer is a same-write `ownerId` change plus appending a
`user` share for the previous owner so they keep read access (B1: readers
see gig notes read-only too).

```mermaid
flowchart TD
  subgraph today["TODAY (on main)"]
    Member1["any band member"] -- "read + write content" --> Setlist1["setlist\n(groupId = band)"]
    Owner1["ownerId / band owner"] -- "rename / delete" --> Setlist1
  end
  subgraph mergeday["MERGE DAY (#566 + #578, unmerged)"]
    Owner2["owner"] -- "read + write (only writer)" --> Setlist2["setlist\n(shares: group/user/link)"]
    Reader2["group member / named user share"] -- "read only" --> Setlist2
    Reader2 -- "Copy" --> OwnCopy["reader's own new setlist"]
    Owner2 -- "Transfer (same write:\nownerId + append prior-owner share)" --> NewOwner["new owner"]
  end
```

Two sentences on what differs today: any band member can currently edit a
shared setlist's contents in place (concurrent-edit-friendly, band-owned);
once #566 + #578 land, only the owner writes, everyone else reads and copies,
and ownership can be explicitly transferred.

Verified in: `firestore.rules:147-168` (current `main`); `CLAUDE.md` Design Decisions first bullet; `docs/decisions.md` 2026-09-17 entry; `gh pr view 566` → `OPEN`/draft, `gh pr view 578` → `OPEN`/not-draft (both unmerged 2026-09-21); `gh pr diff 566` on `firestore.rules` (`shares` array, `hasUserShare()`, owner-only `update`/`delete`, transfer-write comment); `docs/decisions.md` 2026-09-19 B1 entry.

### A7. Groove Sync lead/follow — SHIPPED

Only pointers and rendition travel — never chart bytes. The session document
shape (`groups/{groupId}/session/{leaderId}` in Firestore, one doc per
concurrent leader) is described in `docs/GROOVE_SYNC.md` and matches the
`SharedSong` type in code exactly: `title`, `concertKey`, `source`, plus
optional `octaveOffset`, `currentPage`, `pageCount`, `visiblePages`,
`lyricsLanguage`, `params` (`grooveSyncService.ts:26-36`) — string, number,
or small-object fields only, no chart content, no PDF bytes, no LilyPond
source.

The leader's client writes this doc via `setDoc`/`updateDoc`
(`grooveSyncService.ts:665,674,706,711`). A follower's client
(`GrooveSyncFollower.tsx`) resolves the actual chart from the pointer, not
the session doc: a native BarStock song is looked up by title in the
already-loaded catalog and rendered locally (`findBarstockChartSong`); a
LilyPond song, or a BarStock song not found locally, goes through the same
`api.generatePDF` pipeline as sections 2/3, regenerating/fetching the PDF
independently on the follower's own device. The relay never carries the PDF
— each device asks Fly (or Drive, for section 4) for the bytes itself.

```mermaid
sequenceDiagram
  participant Leader
  participant FS as "Firestore session doc"
  participant Follower
  participant Fly as "Fly backend (generatePDF)"
  Leader->>FS: setDoc/updateDoc currentSong {title, concertKey, source, page, ...}
  FS-->>Follower: onSnapshot (pointer + rendition only)
  alt native BarStock, already in catalog
    Follower->>Follower: render locally via ChartPreview
  else LilyPond or unresolved BarStock
    Follower->>Fly: api.generatePDF(title, concertKey, ...)
    Fly-->>Follower: PDF url
  end
```

Verified in: `docs/GROOVE_SYNC.md` "Firestore" section (session doc shape) and "Follower chart resolution (#272)" paragraph; `frontend/src/services/grooveSyncService.ts:26-36` (`SharedSong` interface), `:665,674,706,711` (`setDoc`/`updateDoc` writes); `frontend/src/components/GrooveSyncFollower.tsx` (native vs. PDF-pipeline resolution).

### A8. What never touches our server

- **Uploaded PDF bytes** (`pdf-upload` format) — stay in the player's Drive; not
  even a pointer reaches Firestore or S3 (section 4; `driveChartStore.ts` has
  no Firestore import).
- **Bundle chart bytes in transit between Eric and the player** — `bundle.ts`'s
  pack/unpack/verify functions are pure and synchronous; the file travels by
  a channel of Eric's choosing, not ours (section 5; NOT SHIPPED as UI yet).
- **Groove Sync chart content** — the session doc carries only
  `title`/`concertKey`/`source`/page/rendition fields; each follower device
  independently fetches the actual PDF (section 7).
- **A local chart a user hasn't uploaded or transposed** — only what a user
  explicitly uploads, or an authenticated request asks Fly to render, ever
  reaches our S3 buckets (sections 2, 3); a BarStock source is fetched from
  S3 into backend memory only on a transposition cache miss (`app.py:2158-2169`)
  and only ever sent back as a rendered PDF.
