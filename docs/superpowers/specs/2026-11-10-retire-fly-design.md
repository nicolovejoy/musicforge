# Retiring the Fly backend: inventory, and the design for slice 1 (catalog and release zip)

**DRAFT 3**, 2026-11-10 (DRAFT 3 changes only the release zip: Nico ruled a public bucket of ours and Eric approved it the same day; sections 4 and 10). Platform: **Both** (Web + Backend), plus two workflow changes in Eric's repo. Issue #913. Design only: nothing here is built.

Every statement about the code cites a file and line on main at `768501c0`. Eric's repo was read at `a795f40` (2026-11-09). Where a fact comes from a doc and was not checked against the running system, the sentence says so. No prod system was read.

DRAFT 2 takes in a fact check of DRAFT 1 against the same commit (about 120 citations read; the inventory and the central claim held). What changed: the catalog rows are sorted in the browser (DRAFT 1 wrongly left that to `mergeCatalog`), the edit time's form is pinned, the listener gets an error path, the sync writes only rows that changed, the emulator seed and a fifth tool are covered, and the read rule and the workflow's credential each get a stated position. The list is in section 10.

## Summary (stop here on a phone)

**What Fly does today.** 34 routes, not 27: 29 in `app.py` and 5 in `drive_oauth.py`. The prod app is named `musicforge` (`fly.toml:4`), not `musicforge-api`. Four of them are dead weight for web: three are never called, and one is fetched on every page load and never read. The full table is in section 1.

**Slice 1 in one paragraph.** The browser already opens a live Firestore listener on every public `publishedSongs` doc, throws the documents away, and then asks Fly for the same documents as JSON (`frontend/src/hooks/useCatalog.ts:89-106`, `app.py:1314-1315`). Slice 1 keeps the documents instead. No catalog file is built or hosted. The two things the song documents do not carry (the Include version per provider and Eric's chart-options registry) go into one small Firestore doc, `catalogMeta/current`. The catalog workflow writes that doc and runs the `catalog.db` to `publishedSongs` sync itself, so Fly's boot no longer has to. The release zip is read from a public bucket of ours that holds nothing else, so nothing signs a URL (Nico's ruling 11-10, approved by Eric the same day; section 4).

**What it removes.** Three catalog routes, the zip route, the boot sync, and about two Firestore reads of the whole catalog per app start. A SongForge publish or an admin unpublish shows in open browsers within a few seconds, with no workflow run and no refetch.

**What it costs: five small lanes**, each about one SDD session.

1. Backend: move the sync and the registry into one module and one tool, make the sync write only rows that changed, add `catalogMeta/current` and its rule, turn on the access log. One `fly deploy`, one rules deploy.
2. Web: the Firestore catalog source behind a flag that defaults to today's route, the registry from the meta doc, three dead calls removed. Then a one-line flip.
3. Eric's repo plus GCP: keyless sign-in for the workflow and the sync step. Needs Nico at a laptop for about 30 minutes.
4. Web, AWS and Eric's repo: the zip from the public bucket `musicforge-bundles`, the signed route kept as the fallback until lane 5.
5. Both, a week after the flip: delete the routes, the boot sync, the S3 copy and the dead tests.

Lanes 1, 3 and 4 can run side by side. Lane 2 follows lane 1's deploy.

**Questions for Nico** (full text with consequences in section 9):

1. Catalog rows: read `publishedSongs` in the browser (recommended), or build a static JSON file in the workflow?
2. Release zip: **ruled 11-10, a public bucket of ours**, approved by Eric the same day (section 4.4). The other answers were a `bundles` branch in Eric's repo read through GitHub's raw host, or a function.
3. The workflow's Firestore credential: keyless federation (recommended), or a JSON key stored as a secret in Eric's repo?
4. For the routes that must stay on a server (Drive authorization, bands, SongForge save, admin, telemetry): **ruled 11-12, Cloud Run.** One scale-to-zero container of the remaining Flask app on Google Cloud Run behind the same `/api` proxy (recommended), or a new home per route under rules and functions as the issue lists?

---

## 1. Inventory: what Fly does today

### 1.1 Corrections to the issue body

1. **Route count.** `app.py` declares 29 routes (the `@app.route` lines from `app.py:529` to `app.py:4171`). `drive_oauth.py` adds 5 (`drive_oauth.py:214`, `:243`, `:279`, `:349`, `:393`), registered at `app.py:342`. Total 34. The issue says 27 plus "start, token, disconnect"; it misses `/api/v2/admin/unpublish` (`app.py:1052`), the Drive `health` and `callback` routes, and undercounts the rest.
2. **App name.** The prod Fly app is `musicforge` (`fly.toml:4`), reached as `musicforge.fly.dev` (`frontend/vercel.json:9`). The staging app is `musicforge-staging-api` (`fly.staging.toml:9`). `app.py:154` and `:163` say `musicforge-api` in comments only.
3. **SongForge preview is already in the browser on web.** `api.previewChart` (`frontend/src/services/api.ts:344`) has no caller; `SongwriterView.tsx` draws the preview with `ChartPreview` (`frontend/src/components/SongwriterView.tsx:11`). The route is unused by web.
4. **`/api/v2/songs` is fetched and never read.** `main.tsx` prefetches it on every page load (`frontend/src/main.tsx:89-92`); the only hook that would read it, `useSongsV2` (`frontend/src/hooks/useSongsV2.ts:10`), is imported nowhere.
5. **`PATCH /api/v2/songwriter/metadata` and `/api/v2/cached-keys` have no web caller** (no match for either path under `frontend/src`).

### 1.2 How a browser reaches Fly

Web calls are relative (`frontend/src/services/apiBase.ts:9-10`) and Vercel rewrites `/api/:path*` to `https://musicforge.fly.dev/api/:path*` (`frontend/vercel.json:9`). The dev server proxies the same way (`frontend/vite.config.ts:131-136`). Preview builds reach the staging backend (per `CLAUDE.md`, Deployment; the env var is set in Vercel, not in the repo).

**Stale clients.** The service worker precaches the app shell and never caches `/api` responses (`frontend/vite.config.ts:30-35`, `:84`). It updates itself and takes over at once, but an open tab is not reloaded (`frontend/vite.config.ts:37-40`, `:86-87`). So after a frontend change, a tab or installed app that was already open keeps calling the old URLs until it is reloaded, and a returning visitor runs the old shell for one more load. In the table below, "stale: yes" means exactly that and no more: no cached response keeps a dead route alive.

**The frozen iOS app** (said once): it calls Fly directly at `https://musicforge.fly.dev/api/v2` (`MusicForge/MusicForge/Services/APIClient.swift:12`), for catalog (`:56`), chart-options-registry (`:70`), `songs/<title>/cached` (`:85`), `cached-keys` (`:109`), generate (`:168`) and the band routes (`:247-276`), plus telemetry (`MusicForge/MusicForge/Services/TelemetryReporter.swift:104`). It bypasses the Vercel proxy, so it breaks when the Fly app goes, whatever replaces it. It is not a client to plan for; per `CLAUDE.md` every TestFlight build was expired on 11-03.

### 1.3 Route table

Auth key: **none** = no check; **optional** = `verify_firebase_token` (`app.py:284`), a valid token attaches a uid and a missing one passes; **required** = `require_firebase_auth` (`app.py:323`), 401 without a token; **admin** = required plus the uid must be in `DASHBOARD_UIDS` (`app.py:922`). `requires_auth` (`app.py:271`) is basic auth that is off unless `REQUIRE_AUTH=true` (`app.py:256`); routes carrying it are marked "optional".

| # | Route | Auth | Reads / writes | Web caller | Stale | Leaves in |
|---|---|---|---|---|---|---|
| 1 | `GET /` (`app.py:529`) | none | `catalog.db` count | none | no | shutdown |
| 2 | `GET /health` (`:551`) | none | `catalog.db` metadata | none; staging Fly check (`fly.staging.toml:36`) | no | shutdown |
| 3 | `GET /api/health` (`:572`) | none | none, or `catalog.db` with `?db=1` | none; prod Fly check (`fly.toml:35`) and the outside monitor (`app.py:574-578`) | no | shutdown |
| 4 | `POST /api/client-errors` (`:704`) | optional | writes `clientErrors` (`:724`); in-process rate limit (`:712`) | `services/errorCapture.ts:348` | yes | step 3 |
| 5 | `POST /api/v2/telemetry` (`:888`) | optional | writes `telemetry` (`:909`); rate limit (`:896`) | `services/usageBeacon.ts:93` | yes | step 3 |
| 6 | `POST /api/v2/dashboard/identities` (`:971`) | admin | Firebase Auth names, then `users` (`:986`) | `components/useDashboardStreams.ts:211` | yes | step 5 |
| 7 | `POST /api/v2/admin/render-on-device` (`:1007`) | admin | writes `renderFlags`, `auditLog` (`:1032-1042`) | none; `tools/set_render_switch.py:30` | no | step 5 |
| 8 | `POST /api/v2/admin/unpublish` (`:1052`) | admin | deletes a `publishedSongs` doc, writes `auditLog`, deletes S3 objects (`:3916-3952`) | none; `tools/admin_unpublish.py:37` | no | step 5 |
| 9 | `GET /api/v2/library/releases/<tag>/zip` (`:1259`) | required | S3 `head_object`, signs a 600 s URL (`:1268-1273`) | `services/api.ts:324`, used by `releaseDownload.ts:18` | yes | **slice 1** |
| 10 | `GET /api/v2/chart-options-registry` (`:1286`) | none | two JSON files baked into the image (`Dockerfile:87-88`) | `services/chartOptionsRegistry.ts:12`, `:68` | yes | **slice 1** |
| 11 | `GET /api/v2/catalog` (`:1303`) | optional | streams every public `publishedSongs` doc (`:1314-1315`); providers from `catalog.db` (`:1377`) | `services/api.ts:336`, used by `hooks/useCatalog.ts:47` | yes | **slice 1** |
| 12 | `GET /api/v2/songs` (`:1425`) | optional | `catalog.db` search plus the same Firestore stream (`:1448-1451`) | `main.tsx:89-92` only; result unused | yes | **slice 1** |
| 13 | `GET /api/v2/cached-keys` (`:1909`) | optional | lists S3 `generated/` | none (iOS only) | no | Task 4.4 |
| 14 | `GET /api/v2/songs/<title>/cached` (`:2000`) | optional | `catalog.db`, lists S3 | `services/api.ts:309`, used by `SetlistViewer.tsx:778`, `:1118` | yes | Task 4.4 |
| 15 | `POST /api/v2/generate` (`:3260`) | optional | `catalog.db`, `publishedSongs`, LilyPond or WeasyPrint, S3 PDF cache | `services/api.ts:199` | yes | Task 4.4 |
| 16 | `GET /generated/<file>` (`:3324`) | none | local files; dev only (`:3326`) | none | no | Task 4.4 |
| 17 | ~~`POST /api/v2/songwriter/preview`~~ | n/a | n/a | none | no | deleted 2026-12-02 (no web caller; gone from prod at the next backend deploy) |
| 18 | `POST /api/v2/render/lilypond` (`:3586`) | required, allowlisted (`:3610-3613`) | LilyPond, nothing stored | `services/api.ts:284` | yes | Task 4.4 |
| 19 | `POST /api/v2/songwriter/save` (`:3646`) | required in the body (`:3690`) | writes `publishedSongs` (`:3854-3856`), S3 source copy (`:3759-3766`), reads `publishers` | `services/api.ts:376`, used by `SongwriterView.tsx:588` | yes | step 4 |
| 20 | `POST /api/v2/songwriter/unpublish` (`:3882`) | owner check (`:3899`) | deletes the doc and S3 objects (`:3916-3952`) | `services/api.ts:401`, used by `SongwriterView.tsx:1107`, `:1129`, `App.tsx:452` | yes | step 4 |
| 21 | `PATCH /api/v2/songwriter/metadata` (`:3961`) | required in the body (`:3973`) | updates tempo and time on a doc (`:4018`) | none | no | step 4 |
| 22 | `GET /api/v2/bands/lookup` (`:4094`) | optional; rate limit (`:4101`) | `groups` by code | `services/bandApi.ts:80` | yes | step 3 |
| 23 | `POST /api/v2/bands` (`:4115`) | required | `groups`, `members`, `users` (`band_ops.py:355-383`) | `bandApi.ts:73` | yes | step 3 |
| 24 | `POST /api/v2/bands/join` (`:4125`) | required | same collections (`band_ops.py:385`) | `bandApi.ts:84` | yes | step 3 |
| 25 | `DELETE /api/v2/bands/<id>/members/<uid>` (`:4135`) | required; owner in `band_ops` | another user's membership and profile (`band_ops.py:117-131`, `:162`) | `bandApi.ts:88` | yes | step 3 |
| 26 | `POST /api/v2/bands/<id>/leave` (`:4141`) | required | `band_ops.py:138` | `bandApi.ts:77` | yes | step 3 |
| 27 | `POST /api/v2/bands/<id>/transfer` (`:4147`) | required | `band_ops.py:178` | `bandApi.ts:91` | yes | step 3 |
| 28 | `DELETE /api/v2/bands/<id>` (`:4159`) | required; cutover fence (`:4164`) | band, members, sessions, setlist shares (`band_ops.py:222-262`) | `bandApi.ts:101` | yes | step 3 |
| 29 | `GET /api/v2/bands/<id>/unshare-preview` (`:4171`) | required | `setlists` (`band_ops.py:102`) | `bandApi.ts:94` | yes | step 3 |
| 30 | `GET /api/v2/drive/oauth/health` (`drive_oauth.py:214`) | none | env only | none; the readiness gate (`backend-readiness-manifest.mjs:15`) | no | step 5 |
| 31 | `POST /api/v2/drive/oauth/start` (`:243`) | required | writes `driveOAuthStates`, `driveOAuthAttempts`; sets the state cookie (`:274-276`) | `storage/driveConnection.ts:47` | yes | step 5 |
| 32 | `GET /api/v2/drive/oauth/callback` (`:279`) | state cookie (`:286-287`) | Google token exchange; writes `driveOAuthCredentials` (`:318`) | none; Google redirects the browser here | n/a | step 5 |
| 33 | `POST /api/v2/drive/oauth/token` (`:349`) | required | reads and decrypts the grant, asks Google for an access token (`:355-391`) | `driveConnection.ts:48` | yes | step 5 |
| 34 | `DELETE /api/v2/drive/oauth` (`:393`) | required | revokes at Google, deletes the grant | `driveConnection.ts:49` | yes | step 5 |

"Leaves in" uses the issue's step numbers; section 8 says what this document recommends for each.

### 1.4 Work Fly does that is not a route

1. **Boot sync.** Every worker runs `validate_startup()` at import (`app.py:4545`): it downloads `catalog.db` from S3 when its ETag changed (`app.py:447-476`), then `sync_catalog_to_firestore()` (`app.py:4317-4465`, called at `:4537`) writes the rows into `publishedSongs`. The sync skips when the file's md5 equals `_metadata/catalogSync.catalogDbHash` (`:4332`, `:4354`), claims the run in a transaction because two workers boot at once (`:4349-4377`), updates by title, prunes duplicates, and deletes synced docs whose title left the catalog (`:4414-4453`).
2. **Core and Include download** for server compiles (`app.py:409-444`) and **custom source restore** (`app.py:4177-4233`). Both leave with Task 4.4.
3. **The Vercel readiness gate.** A production build probes eight Fly routes before it builds (`frontend/scripts/vercel-build.mjs:19-22`; `frontend/scripts/backend-readiness-manifest.mjs:12-19`). None of the eight is a slice 1 route.
4. **The catalog workflow** deploys Fly on every chart push (`.github/workflows/update-catalog.yml:141-147`) and then proves the deploy by fetching `/api/v2/catalog` (`:149-179`). The copy in Eric's repo is identical to ours, ignoring trailing spaces (diffed at his `a795f40`).
5. **Five tools read `/api/v2/catalog` over HTTP**: `tools/audit_orphaned_params.py:100`, `tools/ingest_chord_docx.py:82`, `tools/repair_setlist_item_titles.py:37`, `tools/strip_barstock_octave_offsets.py:50`, and the prod readability smoke, which waits on the browser's own request to that route to pick its two songs (`tools/smoke/readability-sweep.mjs:49-50`).

---

## 2. Slice 1, part A: the catalog without a server

### 2.1 What happens today

```mermaid
sequenceDiagram
    participant B as Browser
    participant F as Fly
    participant S as Firestore
    B->>S: listen: publishedSongs where audiences has "public"
    S-->>B: every doc (first snapshot, ignored)
    B->>F: GET /api/v2/catalog
    F->>S: stream the same query
    S-->>F: every doc
    F-->>B: the docs as snake_case JSON + providers
    Note over B,S: later: a doc changes
    S-->>B: snapshot (payload ignored)
    B->>F: GET /api/v2/catalog again, 2 s later
```

The listener is `useCatalog.ts:89-106`; it skips its first snapshot and uses later ones only as a signal to refetch (`:96-100`). It has no error callback (`:98`). The route streams the same query (`app.py:1314-1315`) and renames fields one for one (`app.py:1319-1358`). The only data in the answer that Firestore does not hold is `providers` (`app.py:1377`), read from the `metadata` table of `catalog.db` (`db.py:411`), which `build_catalog.py` writes with each provider's Include version (`build_catalog.py:1485-1500`).

Any signed-in user may already read every `publishedSongs` doc, public or not (`firestore.rules:342-345`); every writer sets `audiences: ['public']` today (`app.py:3823`, `:4306`), so no doc is non-public. And the catalog is only ever loaded for a signed-in user with a profile: `useCatalog` waits for an instrument (`useCatalog.ts:82-86`), which comes from the profile (`App.tsx:261`), and a signed-out visitor sees only the sign-in or join screen (`App.tsx:997-999`).

### 2.2 The design

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Firestore
    B->>S: listen: publishedSongs (same query)
    B->>S: listen: catalogMeta/current
    S-->>B: docs (from the device cache first, then the server)
    Note over B: map each doc to a catalog row, sort, show
    Note over B,S: later: SongForge publish or admin unpublish
    S-->>B: snapshot with the change, shown within 2 s
```

**Where the data lives.** Song rows stay in `publishedSongs`, the runtime source of truth by ruling (`CLAUDE.md`, Design Decisions). No file is built. One new doc holds what the song docs lack:

```
catalogMeta/current
  providers             as db.get_providers() returns it (db.py:411-427)
  chartOptionsRegistry  { options, choices }, labels already added
  catalogDbHash         md5 of the catalog.db the rows came from
  builtAt               catalog.db metadata built_at
  syncedAt              server timestamp
```

Rule: `allow read: if request.auth != null; allow write: if false`, the same shape as `publishedSongs` (`firestore.rules:342-345`). The doc is separate from `_metadata/catalogSync` (`app.py:4347`) because that one holds claim state and no rule matches it, so clients cannot read it.

**Who writes, and when.** `publishedSongs` rows: the sync (section 3), SongForge save (`app.py:3854-3856`) and the two unpublish routes (`app.py:3925-3932`), all unchanged. `catalogMeta/current`: the sync, each time it runs.

**How the browser finds and caches it.** `useCatalog` keeps the listener it has and stops ignoring the payload:

1. A pure function `publishedSongToSummary(data)` in a new `frontend/src/hooks/catalogRowLogic.ts` does what `app.py:1319-1358` does: the same field names, the same defaults (`format` "standard", `whatkey_octave` 0, `has_lyrics` true, `available_params` and `presets` empty lists), `chart_id`, `chart_sha256` and `first_published_at` only when present, `public` coerced to a boolean (`app.py:1343`), `chart_content` and `updated_at` only for BarStock. `default_key` goes through `normalizeKeyToApi` (`frontend/src/utils/keyConvert.ts:84`), which already mirrors the server's `normalize_lily_key` against a shared fixture (`keyConvert.ts:80-82`, `transpose_chart.py:86`).
   - **Sort.** The route sorts by title (`app.py:1359`); Firestore returns doc-id order. The browser must sort: `mergeCatalog` sorts only when the user has Drive charts and returns its input untouched otherwise (`frontend/src/storage/catalogMergeLogic.ts:141`, `:186`), Browse's Title mode returns its input as is (`frontend/src/components/browseSortLogic.ts:21`), and `App.tsx:864` and `:1465` index the array. So the function that turns a snapshot into rows sorts them with `titleSortKey`, the comparison `mergeCatalog` uses (`catalogMergeLogic.ts:186`). The contract fixture (6.1) pins the order against the route's `_sort_key_title` for titles with a leading article, punctuation and accents; where the two disagree, the browser's order is brought to the server's.
   - **`updated_at`.** The route sends Python's `isoformat()` of the doc's `updatedAt` (`app.py:1354-1357`); the listener delivers a Firestore Timestamp. The value is read at `App.tsx:1014` and `GrooveSyncFollower.tsx:359`. The mapper emits `toDate().toISOString()`. That string differs in form from Python's (`Z` and milliseconds against `+00:00` and microseconds), so lane 2 first reads how those two sites use the value. If either compares it with a string held from the route (a cached sheet key, a Groove Sync payload from a client still on the route), the mapper matches Python's form exactly instead; the fixture pins whichever form is chosen.
2. The listener is opened with `includeMetadataChanges: true`. Firestore's device cache is on for real builds (`frontend/src/firebase.ts:77-82`), so a returning device gets its rows from the cache at once, then the server's. Status (`frontend/src/hooks/catalogStatusLogic.ts:27-45`): a snapshot from the server is `live`; cache-only rows are shown at once with no banner, and become `cached` only if no server snapshot has arrived after 5 seconds or the browser reports offline; an empty cache-only snapshot or a listener error falls back to the existing Cache API copy (`getCachedCatalog`, `frontend/src/services/catalogCache.ts:51`), else `unavailable`. The listener gains the error callback it lacks today (`useCatalog.ts:98`): Firestore ends a listener on a permission error, which is what a sign-out or an expired session produces, so the callback sets the status as above and the effect re-subscribes when the user changes or Retry is tapped. Without an error the listener stays open and recovery needs no retry.
3. Each server snapshot is still written to the Cache API copy (`useCatalog.ts:51` today). That keeps the offline path and the way back unchanged.
4. The first snapshot applies at once. Later ones apply on the existing 2 second trailing debounce (`useCatalog.ts:22`, `:97`), because a sync commits in batches of 500 (`app.py:4408`).
5. `providers` comes from a listener on `catalogMeta/current`. It feeds the chart version used in cache keys (`frontend/src/components/setlistPrefetch.ts:80`), so a missing meta doc must never read as "no Include version": while the old route exists, a client that finds no meta doc uses the route for that session.
6. `getChartOptionsRegistry()` (`frontend/src/services/chartOptionsRegistry.ts:64-76`) reads `chartOptionsRegistry` from the same doc instead of fetching, and keeps its bundled `FALLBACK` (`:20`, `:72`) for a missing doc. Its three users are signed-in screens (`ChartOptionsModal.tsx:27`, `SetlistViewer.tsx:36`, `HistoryView.tsx:8`).

**The per-request read that lets a new chart show at once.** It becomes the listener itself. Today a publish reaches an open browser as: doc write, snapshot, 2 s debounce, HTTP refetch, server re-reads every doc. After: doc write, snapshot, 2 s debounce, done. SongForge publish, SongForge unpublish and `tools/admin_unpublish.py` all end in a write or delete of one `publishedSongs` doc, so all three appear with no workflow run. A brand-new browser gets them in its first snapshot.

**What changes for the reader.** Nothing visible, except that a returning device shows Browse from its cache before the network answers.

**What it costs in Firestore reads.** Less than today. The listener's read of every public doc already happens on each app start (`useCatalog.ts:91-98`). The route's second read of the same docs (`app.py:1314-1315`) and the unused `/api/v2/songs` call's third (`app.py:1399-1401`, reached from `main.tsx:89-92`) both stop. `CLAUDE.md` puts the catalog at 856 rows; not checked against prod. The query has no limit, so a cold listen reads every public doc, as it does today.

One cost would get worse without a change: the sync rewrites every synced row on every run, because each write carries `updatedAt` = now (`app.py:4308`, `:4427`). Today that costs each open client a re-read of about 847 docs per catalog change; under this design the client also re-maps and re-sorts them. Section 3.1 makes the sync write only rows that changed.

**What is given up.**

1. The route's fallback to `catalog.db` when Firestore is down (`app.py:1360-1375`). The device cache and the Cache API copy cover a returning device; a new device with Firestore down sees `unavailable`, as it would today with Fly down.
2. Unauthenticated reads. The route answers anyone; Firestore answers signed-in users only. No web screen needs it (2.1). The workflow's smoke and five tools do (1.4); section 3 and section 7 move them.
3. Field filtering. The route sends a chosen subset; the listener delivers whole docs, including `coreFiles`, `s3SourceKey` and `draftId`. Every signed-in client already downloads those through today's listener, so nothing new is exposed. Whole docs do now count toward what the app holds in memory (`coreFiles`, `chartContent`); the mapper keeps only the row's fields.
4. Nothing in the read rule. The rule lets a signed-in user read a non-public `publishedSongs` doc (`firestore.rules:342-345`) and none exists (2.1). This slice leaves the rule as it is: the listener's query already asks only for public docs, and narrowing the rule belongs to the first change that creates a non-public doc (the public-only catalog, #833), where it can be tested against a real case. Recorded here so that change does not miss it.

### 2.3 `/api/v2/songs`

Delete the prefetch (`main.tsx:89-92`), `useSongsV2.ts`, `api.getSongsV2` (`api.ts:126-141`) and the cache invalidation that targets it (`SongwriterView.tsx:593`). Nothing replaces it: Browse searches the in-memory catalog (`frontend/src/hooks/useSongBrowser.ts:9-11`). `api.previewChart` (`api.ts:344-362`) goes in the same PR, as dead code.

### 2.4 The alternative: a static file

The issue's idea: the workflow writes `catalog.json` beside `catalog.db`. It cannot carry SongForge charts without a workflow run, so the browser would merge two sources: the file for synced rows and the listener for the rest, with the route's "Firestore wins on a duplicate title" rule (`app.py:1453-1458`) moved into the client. It also needs a home the browser can read (a public object or a path on Vercel that updates without a frontend deploy), cache headers, and a build step. And `docs/library-end-state.md` ("What goes away") retires the hosted catalog at the end of the November plan, so the file pipeline would be built and then removed. The Firestore design builds nothing that outlives its use: when the synced rows go, the same listener serves what is left.

---

## 3. Slice 1, part B: the sync moves into the catalog workflow

### 3.1 One module, two callers during the overlap

A new root module `catalog_sync.py` (like `band_ops.py`, it takes the Firestore client as an argument) receives, unchanged in behaviour:

1. `firestore_song_from_catalog` (`app.py:4270-4309`) and `synced_first_published` (`app.py:4255-4267`).
2. `sync_catalog_to_firestore` (`app.py:4317-4465`), with the db path and client passed in.
3. The registry reader and its label code (`app.py:1117-1252`). `app.py` keeps importing `load_chart_options_registry` and `registry_toggle_params` from it, because the render allowlist is built from them at import (`app.py:1541-1548`) until Task 4.4.
4. Changed: the row sync writes a row only when it differs. It compares the fields it would write, leaving out `updatedAt`, with the stored doc and skips an equal one, so `updatedAt` moves only on a real change and a listener receives only the rows that changed. A run after a one-chart push then writes one doc, not about 847. The dry run prints the count it would write. `firstPublishedAt` keeps its only-ever-earlier rule (`app.py:4424-4426`).
5. New: `write_catalog_meta(db, providers, registry, db_hash, built_at)`. It compares a hash of its own content with the stored doc and writes only on a difference. It runs whether or not the row sync skipped: the first deploy of this module finds the rows already synced for the current `catalog.db`, and the meta doc must still be created.

`app.py`'s `validate_startup` calls the module where it calls its own function today (`app.py:4535-4540`). A new `tools/sync_catalog.py` calls the same module:

```
python tools/sync_catalog.py --project jazz-picker --db catalog.db --wrappers lilypond-data/Wrappers            (dry run: prints what would change)
python tools/sync_catalog.py --project jazz-picker --db catalog.db --wrappers lilypond-data/Wrappers --apply
```

Dry run by default, as the other tools are. After `--apply` it reads back and exits non-zero unless: the count of `syncedFrom == 'catalog.db'` docs equals the catalog's row count, that count is at least 100, no title appears twice among public docs, and `catalogMeta/current` carries the hash just written. Those are the checks the workflow's HTTP smoke makes today (`update-catalog.yml:149-179`), made at the source.

Both callers share the completion marker (`catalogDbHash`, `app.py:4460-4464`), so whichever runs second for the same `catalog.db` skips (`app.py:4354-4355`). The claim transaction (`app.py:4349-4377`) stays; in the workflow it is redundant, since runs queue (`update-catalog.yml:34-36`).

### 3.2 The workflow

In `update-catalog.yml`, both copies, after "Run catalog smoke tests" (`:133`) and before "Deploy to Fly" (`:141`):

1. Sign in to Google Cloud (3.3).
2. `pip install firebase-admin`.
3. `python tools/sync_catalog.py --project jazz-picker --db catalog.db --wrappers lilypond-data/Wrappers --apply`.

A failed sync fails the job before the deploy. The Fly deploy stays until Task 4.4, because server compiles still need the new Core and Include; its boot sync then finds the hash already written and skips. The HTTP smoke (`:149-179`) stays until lane 5, then goes, since the tool's read-back covers it.

```mermaid
flowchart LR
    P[Eric pushes charts] --> W[catalog workflow]
    W --> D[build catalog.db]
    D --> U[upload to S3]
    U --> Y[sync_catalog.py --apply]
    Y --> FS[(publishedSongs + catalogMeta)]
    Y --> R[read-back check]
    R --> FD[fly deploy, until Task 4.4]
    FS --> B[open browsers, via the listener]
```

### 3.3 Credentials

Today the workflow holds no Google credential. It reaches Firestore only by deploying Fly, whose machine holds the service account JSON (`app.py:218-229`), using `FLY_API_TOKEN` (`update-catalog.yml:143`). AWS is keyless through OIDC (`update-catalog.yml:64-68`).

Recommended: the same pattern for Google. In the `jazz-picker` project, a Workload Identity pool with a GitHub provider limited to `neonscribe/lilypond-lead-sheets` on `refs/heads/main`, and a service account `catalog-sync` holding `roles/datastore.user`. The workflow already has `id-token: write` (`update-catalog.yml:25-27`). No secret is stored in either repo.

Two things to know. First, the grant covers every collection in the project, `users`, `setlists` and `driveOAuthCredentials` included: Firestore's IAM has no per-collection grant, and security rules do not apply to a service account. A custom role can be narrower than `roles/datastore.user` only in kind of action (document read and write, with no index or database administration), not in which collections; lane 3 uses such a role and confirms the permission list against Google's current documentation, which this draft did not read. The Drive grants in `driveOAuthCredentials` are encrypted before they are written, with a key held only in the backend's environment (`drive_oauth.py:4`, `:54`), so a reader of that collection gets ciphertext. Second, this is not a wider trust than today: a workflow that can deploy any code to the machine that holds the admin credential can already write anywhere. After Fly is gone it is narrower.

The other option is a JSON key in a repo secret. It is five minutes of setup instead of thirty, and it puts a long-lived prod key in a repo Nico does not own (question 3).

This needs an explicit ruling, not a default, because of the standing rule that nobody has a special role beyond platform admin: the credential belongs to a workflow that is our code (it lives in Eric's repo, and we write and merge it), limited to that repo's `main`. Eric, as the repo's owner, could change the workflow to use it. Question 3 now asks that plainly.

**Staging.** The staging backend's boot does this sync today, when it runs; `CLAUDE.md` calls that backend stale. After the move, staging is synced by hand with the same tool and `--project musicforge-staging`, the way staging rules are deployed by hand. The workflow syncs prod only.

---

## 4. Slice 1, part C: the release zip without a signing route

### 4.1 Today

`publish-bundle.yml` in Eric's repo builds the zip, publishes it as a GitHub release (`publish-bundle.yml:91-97`), then copies it to `s3://musicforge-pdfs/bundles/<tag>.musicforge.zip` (`:99-110`). The app asks Fly for a signed URL, which any signed-in user gets (`app.py:1259-1283`), and fetches the bytes from S3 (`frontend/src/services/releaseDownload.ts:13-25`). Two callers: the import offer (`LibraryOfferFlow.tsx:85`) and the fresh-device fill (`useIncludeFill.ts:74`). The S3 copy exists only because the browser cannot fetch the release asset.

### 4.2 The access question, plainly

`docs/decisions.md` 2026-11-03 (line 119): the bundle is "open to every user (no request, no approval)", it is "a GitHub release on his public repo", and "the app only links to it, so MusicForge hosts no non-public chart."

So **anyone on the internet may already download the bundle**, signed in to MusicForge or not. Checked on 2026-11-10 with no credentials: `https://github.com/neonscribe/lilypond-lead-sheets/releases/download/bundle-2/neonscribe-bundle-2.musicforge.zip` answers 302 then 200 with 1,124,943 bytes. The sign-in check on our route does not restrict who can have the charts. What it protects is the second half of the ruling: no MusicForge address hands non-public charts to the public.

### 4.3 Options

| | Option | New parts | Who can fetch from it | Fits the 11-03 ruling |
|---|---|---|---|---|
| A | A public object of ours | A public bucket or prefix with CORS. The current bucket also holds private objects (`update-catalog.yml:116-121`), so this means a new bucket and an IAM grant | anyone | No: a MusicForge address serves the whole library publicly |
| B | A function that signs | A function runtime, an AWS key in it, a token check | signed-in users | Yes, as today |
| C | A function that relays the GitHub asset and adds the CORS header | A function runtime; no secret; no S3 copy | whoever the function allows | Yes; the bytes pass through our function in transit |
| D | GitHub serves it with CORS: the workflow also pushes the zip to a `bundles` branch of Eric's repo, and the app reads it from GitHub's raw host | One workflow step. No server, no AWS, no secret | anyone, as with the release itself | Yes, to the letter: GitHub hosts, we link |

**Ruled: A** (Nico, 2026-11-10). Eric approved it the same day ("a publicly visible but not advertised file URL", S3 or GitHub, `docs/decisions.md` 2026-11-10); his approval was needed because A changes the 11-03 line "the app only links to it, so MusicForge hosts no non-public chart". The reasons: we set the CORS and cache headers ourselves, so nothing rests on a GitHub header that is not promised; every release is kept, so no device gets a 404 for an old tag; and nothing new goes into Eric's repo. The hosting posture A gives up is mostly gone already: the zip sits in our bucket today and any signed-in user gets it, with sign-up open. Eric's condition is "not advertised": the bucket allows no listing and the app shows no link to the file.

Why D would work: the raw host sends the header the release host does not. Checked on 2026-11-10: `https://raw.githubusercontent.com/neonscribe/lilypond-lead-sheets/main/Wrappers/options.json` answers 200 with `access-control-allow-origin: *`; the release asset's final URL answers 200 with no such header (the reason for the picker, per `CLAUDE.md` 11-05).

### 4.4 Design for A (ruled)

1. **Bucket.** A new bucket, `musicforge-bundles`, in us-east-1, holding only release zips. `musicforge-pdfs` stays private; public access is a bucket-wide setting, which is why the zips do not stay under its `bundles/` prefix. The new bucket's policy allows `s3:GetObject` to anyone and nothing else (no listing). Its CORS allows GET from `https://www.musicforge.org`, `https://musicforge.org`, `https://preview.musicforge.org` and `http://localhost:5180`. CORS is not access control here: the file is public by design.
2. **Write access.** The role the workflow already assumes without a key, `musicforge-catalog-updater` (`publish-bundle.yml`, "Configure AWS credentials (OIDC)"), gets `s3:PutObject` on the new bucket. No new credential.
3. **Workflow.** The "Copy the zip to S3" step writes to `s3://musicforge-bundles/<tag>.musicforge.zip` with `--cache-control "public, max-age=31536000, immutable"` (a tag's bytes never change). During the overlap it also keeps the copy to `musicforge-pdfs/bundles/`, which the signed route reads.
4. **Backfill.** The zips already in `musicforge-pdfs/bundles/` are copied across once, so a device on an older release still finds its tag.
5. **App.** `downloadReleaseZip` fetches `https://musicforge-bundles.s3.amazonaws.com/<tag>.musicforge.zip` directly, with no token. During the overlap it tries that first and falls back to the signed route; the picker stays as the last fallback, as now. The client validates the tag against `bundle-<n>` before any request (the route's pattern is `app.py:1255`).
6. **Integrity.** Unchanged. The importer already refuses a wrong zip before any write (`CLAUDE.md` 11-05), and the manifest carries each chart's content hash (`docs/library-end-state.md:7`).
7. **Removed in lane 5.** The route (`app.py:1255-1283`), `test_library_release_route.py`, `api.getReleaseZipUrl` (`api.ts:318-333`), the workflow's second copy to `musicforge-pdfs/bundles/`, and the objects under that prefix.
8. **Records.** Done: `docs/decisions.md` 2026-11-10 amends 11-03: the release stays on GitHub, and MusicForge also serves the same zip from its own public bucket.

Nico runs the AWS steps (bucket, policy, CORS, role grant, backfill); lane 4 hands him the commands.

Risks. A MusicForge address serves Eric's whole library to anyone with the URL; the same bytes are already public on GitHub. Egress cost is negligible at 1.1 MB a zip. A failed copy still leaves the release up and the app on the picker, as today.

### 4.5 Design for D (not chosen; Eric would accept it too)

1. **Workflow.** After "Publish the release", `publish-bundle.yml` commits `<tag>.musicforge.zip` to a branch named `bundles` that has no shared history with `main`, as a single commit holding the latest eight zips, and force-pushes it. The job already has `contents: write` (`publish-bundle.yml:32`), and a push to `bundles` starts no workflow (both workflows trigger on `main` only: `publish-bundle.yml:22-23`, `update-catalog.yml:16-17`). The zip is about 1.1 MB, so the branch stays near 9 MB. Eight is two months of weekly releases. A device whose profile holds an older release than those kept gets a 404; its fill is skipped and its mirror fills from Drive instead, which is what a failed download does today (`docs/superpowers/plans/2026-11-06-library-onboarding.md`, Task 6: "A failure logs ... and retries on the next app load").
2. **App.** `downloadReleaseZip` fetches `https://raw.githubusercontent.com/neonscribe/lilypond-lead-sheets/bundles/<tag>.musicforge.zip` directly. During the overlap it tries that first and falls back to the signed route; the picker stays as the last fallback, as now. The tag is already validated against `bundle-<n>` before any request (the route's pattern is `app.py:1255`; the client gets the same check).
3. **Integrity.** Unchanged. The importer already refuses a wrong zip before any write (`CLAUDE.md` 11-05), and the manifest carries each chart's content hash (`docs/library-end-state.md:7`).
4. **Removed in lane 5.** The route (`app.py:1255-1283`), `test_library_release_route.py`, `api.getReleaseZipUrl` (`api.ts:318-333`), and from `publish-bundle.yml` the AWS sign-in and the S3 copy (`:99-110`) with `id-token: write` (`:31`).

Risks. GitHub does not promise the raw host's CORS header; it is long-standing and widely used, and if it went, the picker fallback is what users would see. The raw host caches for five minutes (`cache-control: max-age=300`, same check), which does not matter for a file whose name never changes content. And it puts a branch of zips in Eric's repo, which needs his nod.

Under B or C, the zip leaves slice 1 and moves with the Drive step, because both need the function runtime that step chooses.

---

## 5. Rollout: both paths side by side

The frontend chooses its catalog source with a build-time setting, `VITE_CATALOG_SOURCE`, `api` or `firestore`. Under `vite --mode e2e` the source is always the HTTP route, so the 38 specs that mock `**/api/v2/catalog**` keep working untouched; e2e never talks to Firestore (`frontend/src/firebase.ts:74-76`, `frontend/src/e2e/seam.ts:14`).

Order of merges and deploys:

| Step | What | Deploys | Reader sees |
|---|---|---|---|
| 1 | **Lane 1** (Backend): `catalog_sync.py` with changed-only writes, `tools/sync_catalog.py`, the `catalogMeta` rule and its test, gunicorn access log on | Rules to prod and staging by hand, then `fly deploy`. Boot writes `catalogMeta/current` | nothing |
| 2 | Check: https://console.firebase.google.com/project/jazz-picker/firestore/data/~2FcatalogMeta~2Fcurrent shows the doc with `providers` and `chartOptionsRegistry` | none | nothing |
| 3 | **Lane 2** (Web): Firestore source (mapped, sorted, with an error path), default `api`; registry from the meta doc under the same setting; the emulator seed writes catalog rows; dead calls removed | Vercel | nothing |
| 4 | Staging: sync by hand; set `VITE_CATALOG_SOURCE=firestore` for Preview builds; smoke on https://preview.musicforge.org | Vercel preview | nothing on prod |
| 5 | **The flip**: default becomes `firestore` (one line) | Vercel | Browse appears from the device cache |
| 6 | **Lane 3** (Eric's repo + GCP): keyless sign-in, the sync step. Any time after step 1; required before lane 5 | none of ours | nothing |
| 7 | **Lane 4**: the zip per question 2 | Vercel; Eric's repo | nothing |
| 8 | **Lane 5**, seven quiet days after steps 5 to 7: deletions (section 7) | `fly deploy`, Vercel | nothing |

**The way back.** Before lane 5, set `VITE_CATALOG_SOURCE=api` in Vercel and redeploy; a production build takes about twenty seconds (`docs/backend-readiness-gate.md:75-76`). The old routes answer throughout, and the Cache API copy is written by both sources, so offline behaviour is the same either way. After lane 5 the way back is a revert of that PR and a `fly deploy`.

**Lane 2 does not wait for lane 3.** Fly's boot keeps the rows and the meta doc current until the workflow takes over, so the web half can ship while the GCP setup waits for Nico to be at a laptop.

**The readiness gate.** It probes eight routes, all Drive, dashboard and band routes (`backend-readiness-manifest.mjs:12-19`). During slice 1 it checks exactly what it checks today, and after slice 1 the same: no slice 1 route was ever in the manifest, and the slice adds no backend route for the frontend to wait on. The gate cannot check the one new prerequisite, that `catalogMeta/current` exists, because its probes are unauthenticated (`docs/backend-readiness-gate.md:12-13`). That is covered by step 2 above and by the client's rule in 2.2 item 5. The gate itself shrinks only as later steps move its eight routes, and `vercel-build.mjs:19-22` loses the probe at shutdown.

**Why seven days before deleting.** A stale tab (1.2) that still calls `/api/v2/catalog` after the route is gone falls back to its cached catalog and shows the "cached" notice until reloaded (`useCatalog.ts:52-61`). That is mild, but it should be rare by then. gunicorn has no access log today (`gunicorn.conf.py` sets none; its hooks at `:45-61` log only failed writes), so lane 1 turns one on (`accesslog = '-'`). The same log is what step 6 of the issue needs to show that nothing calls Fly before it is destroyed.

---

## 6. Tests and the final smoke

### 6.1 Automated

1. **vitest.** `catalogRowLogic.test.ts`, driven by a new shared fixture `tests/fixtures/catalog-row-contract.json`: pairs of a `publishedSongs` doc and the row the route returns for it (a standard chart, a BarStock chart with content and an edit time, a custom chart, a doc missing every optional field, a key in chart form, a doc with `public` absent). The fixture also holds a list of titles in the order the route returns them (leading articles, punctuation, accents, two titles equal but for case) and one `updatedAt` with its expected string. A listener error and a sign-out, as status cases. Status rules for cache-only, server, empty and error snapshots, as pure functions beside `catalogStatusLogic.ts`. The registry read from a meta doc, and from a missing one. `releaseDownload` trying the public bucket first and the route second.
2. **pytest.** The same fixture against the route's mapping, with `app.py:1321-1358` pulled into one function so both sides test the same thing; this test is deleted with the route. `test_catalog_sync.py`: the sync cases that live in `test_first_published_at.py` today, plus the meta doc (written when missing, untouched when equal, written when the registry changes and the rows do not) and changed-only writes (a second run over the same `catalog.db` with the hash marker cleared writes no row; a one-row change writes one row and moves only that row's `updatedAt`).
3. **Rules.** `rules-tests/catalogMeta.rules.test.ts`: a signed-in read passes; a signed-out read and any client write fail. Same shape as `rules-tests/renderFlags.rules.test.ts`.
4. **Emulator.** One test in the existing job, which already installs `firebase-admin` (`.github/workflows/ci.yml:205`): run `tools/sync_catalog.py --apply` against the emulator with a three-song `catalog.db`, then assert the frontend's source function yields three rows, sorted, and the providers.
5. **The dev emulator.** `npm run dev:emulator` seeds with `frontend/scripts/seed-emulator.mjs` (`frontend/package.json:8`), which writes no `publishedSongs` doc; today the dev server's catalog comes through the `/api` proxy. Under the Firestore source the emulator would show an empty Browse, so lane 2 has the seed write the three e2e fixture charts and a `catalogMeta/current` doc.
6. **e2e.** Unchanged, by the rule in section 5.
7. **The workflow's own check.** The tool's read-back (3.1).

### 6.2 The smoke Nico runs after the flip (step 5)

Signed in on the owner's account in Edge, DevTools open on Network, filter `api/v2`.

1. Open https://www.musicforge.org/browse and reload once. **Pass:** the song list fills and, with Sort set to Title, runs in title order from the first row to the last (on an account with no Drive charts as well: repeat this step signed in on the device-path smoke account); the Network list shows no request to `/api/v2/catalog`, `/api/v2/songs` or `/api/v2/chart-options-registry`. **Fail:** any of the three appears, the list is empty, or the rows are out of order.
2. Open All of Me from that list, then open Chart Options from the key chip. **Pass:** the modal opens with the same options it showed before the flip. **Fail:** it is empty or errors. This step cannot tell the meta doc from the bundled fallback, which lists the same options; the proof that the doc exists is https://console.firebase.google.com/project/jazz-picker/firestore/data/~2FcatalogMeta~2Fcurrent showing `providers` and `chartOptionsRegistry`.
3. Open https://www.musicforge.org/browse in a second window. In the first, open https://www.musicforge.org/songforge, make a draft titled "Smoke 1110" with one bar, and publish it. **Pass:** the second window lists "Smoke 1110" within five seconds, with no reload. **Fail:** it appears only after a reload, or not at all.
4. In the first window, unpublish "Smoke 1110". **Pass:** it leaves the second window's list within five seconds, with no reload.
5. In DevTools, set Network to Offline and reload https://www.musicforge.org/browse. **Pass:** the list still fills, and within about five seconds the notice "Can't reach the server — showing songs saved on this device. Some may be out of date." appears (the copy at `frontend/src/hooks/catalogStatusLogic.ts:78`). Set Network back to No throttling. **Pass:** the notice clears by itself within a few seconds, with no reload.
6. Online, open https://www.musicforge.org/setlists, open "Nico tunes", and save it offline if it is not already. Set Network to Offline and open a chart from it. **Pass:** the chart opens. **Fail:** it reports that it cannot load. This is the check that the Include version still reaches the cache key (`frontend/src/components/setlistPrefetch.ts:80`).

After lane 4, on an account with the render switch on and a release it has not imported: open https://www.musicforge.org/settings, Library updates, Check now, Import. **Pass:** the import runs with no file picker, and the Network list shows one request to `musicforge-bundles.s3.amazonaws.com` and none to `/api/v2/library/releases`. **Fail:** the picker appears.

After lane 3: `gh workflow run update-catalog.yml -R neonscribe/lilypond-lead-sheets`, then read the run. **Pass:** the sync step prints its counts and "read-back passed", and the job is green.

---

## 7. What can be deleted once the slice is live (lane 5)

**`app.py`**

1. `chart_options_registry` (`:1286-1300`), and `_FALLBACK_CHART_OPTIONS_REGISTRY`, `_OPTION_LABELS`, `_CHOICE_LABELS`, `_SYNTHESIZED_CHOICES`, `_enrich_registry` (`:1117-1188`, `:1234-1252`), which now live in `catalog_sync.py`. `load_chart_options_registry` and `registry_toggle_params` stay imported until Task 4.4 (`:1541-1548`).
2. `get_catalog` (`:1303-1386`).
3. `search_firestore_songs` and `get_songs_v2` (`:1389-1482`), with `MAX_LIMIT` (`:113`).
4. `library_release_zip` and its two constants (`:1255-1283`), under options A or D.
5. The boot sync: the call (`:4535-4540`) and the functions (`:4255-4465`), once lane 3 has run green at least twice. `init_catalog_db` (`:447-491`) stays, because `/api/v2/generate` still reads `catalog.db`.
6. The `songs_v2` line in the index (`:543`).

`add_cache_headers` and `check_etag` (`:494-512`) stay; `/api/v2/cached-keys` uses them (`:1997`).

**`Dockerfile`:** nothing in this slice. The two registry files (`:87-88`) are still read at import for the render allowlist and go with Task 4.4. A `COPY catalog_sync.py .` line is added in lane 1, or the import guard fails the build (`Dockerfile:74`).

**Workflows**

1. `update-catalog.yml`, both copies: the post-deploy HTTP smoke (`:149-179`).
2. `publish-bundle.yml` in Eric's repo: the second copy, to `musicforge-pdfs/bundles/`, and the objects under that prefix. The AWS sign-in and the copy to `musicforge-bundles` stay (4.4).
3. Existing `bundles/*.zip` objects in S3 can be removed by hand; nothing reads them after the route goes.

**Frontend:** `api.getSongsV2`, `api.previewChart`, `api.getReleaseZipUrl` (`api.ts:126-141`, `:344-362`, `:318-333`); `useSongsV2.ts`; the prefetch (`main.tsx:89-92`); the `ENDPOINT` fetch (`chartOptionsRegistry.ts:11-12`, `:68`); the `VITE_CATALOG_SOURCE` setting and the `api` branch. `api.getCatalog` moves behind the e2e seam, since only the mocked e2e path still calls it.

**Tests:** `test_library_release_route.py`; the route cases in `test_catalog_chart_id_served.py`, `test_first_published_at.py`, `test_public_domain_flag.py`, `test_tricky_titles.py`, `test_event_logging.py`, `test_outbound_timeouts.py`, `test_chart_options_dispatch.py` and `test_registry_toggle_params.py` (the files that name these routes or functions today), kept where they test the moved module instead.

**Tools, before the catalog route is deleted:** the four Python tools that fetch it (1.4 item 5) read Firestore with admin credentials instead; `tools/smoke/readability-sweep.mjs:49-50` picks its two songs from the rendered Browse list, since no catalog request is left to wait on; `tools/seed_staging_barstock.py:323` loses its sentence about the route.

**Docs owed in the same PR:** `docs/system-flows-launch-mvp.md`, `docs/architecture.md` and `docs/technical-reference.md` describe the catalog route.

---

## 8. The other steps, one paragraph each

**Task 4.4 (render routes).** Already planned (`docs/superpowers/plans/2026-11-04-render-on-device.md:632-633`). Slice 1 does not wait for it and does not block it. One correction to that plan's wording: it says `app.py` "keeps the catalog listing"; after slice 1 it does not.

**Telemetry and client errors (2 routes).** Options: (a) the browser writes `telemetry` and `clientErrors` itself under create-only rules; (b) the routes stay server code. What the server adds today that rules can also enforce: a verified uid (`app.py:905-906`), a server timestamp (`:908`), the event and field allowlists with length caps (`:740-836`, `:863-885`). What rules cannot do: the per-IP rate limit (`:849`, `:896`), and reading the User-Agent from the request (`:902-904`). Both routes also accept signed-out beacons by design (`:608-610`), and the beacon module must stay free of Firebase for pages that never load it (`frontend/src/services/apiBase.ts:1-6`). Recommended: (b), inside the container of question 4, with no client change. If question 4 goes the other way: (a) for signed-in events only. To decide first: whether the dashboard needs signed-out rows (landing views, join taps, signed-out errors), and what replaces the rate limit as the fuse.

**Bands (8 routes).** These run on the server because they write other users' data: membership docs clients may never write (`firestore.rules:105`) and other users' profiles (`band_ops.py:119`, `:376`, `:393`; `firestore.rules:47` limits a profile to its owner). Options: (a) redesign membership so rules can express evict, transfer and disband, with emulator tests; (b) keep `band_ops.py` as it is and host it elsewhere. Anonymous lookup by code is a ruling (`app.py:851-859`) and `groups` is readable only when signed in (`firestore.rules:73`), so (a) also needs a public code-to-name doc. Recommended: (b). `band_ops.py` already has emulator tests against the real SDK (`.github/workflows/ci.yml:210`), and (a) reopens the security model of #427 to remove eight short handlers. To decide first: question 4.

**SongForge (4 routes).** Preview needs nothing: web already draws it in the browser and never calls the route (1.1 item 3), and `metadata` has no web caller. That leaves save and unpublish. Save enforces title uniqueness across owners (`app.py:3742-3753`), mints the chart id (`:3833-3841`) and writes an S3 copy of the source (`:3759-3766`) beside the copy already in the doc (`:3821`). Options: (a) client writes under rules, which cannot check a title against other docs unless the title becomes the doc id; (b) keep the two handlers on the server. Recommended: (b) for now, because song identity is under review (`CLAUDE.md`, "Song identity = title string") and (a) would bake today's answer into rules. To decide first: whether the S3 source copy is still wanted, and the identity ruling.

**Drive authorization (5 routes) and admin (3 routes).** Drive needs a confidential server for the client secret and the token key, and the same origin as the app so the state cookie is first-party in Safari (`docs/drive-server-oauth.md`, "Credential and state storage"; the client calls `/api` with `credentials: 'same-origin'` at `frontend/src/storage/driveConnection.ts:36-39`). Same origin is a property of the Vercel `/api` rewrite, not of Fly: anything the rewrite points at keeps it. Options: (a) Vercel Functions, which means a port of `drive_oauth.py` to that runtime and a second secrets store; (b) the existing Flask app, minus everything deleted by then, as one scale-to-zero container on Google Cloud Run in the same Google project as Firestore, with the rewrite at `frontend/vercel.json:9` pointed at it. Under (b) the paths do not change, so no client changes, the readiness gate works as it is, the Firestore credential becomes the service's own identity instead of a JSON secret (`app.py:218-229`), and bands, SongForge save, admin and telemetry move in the same step. Recommended: (b). To decide first: question 4. To check when designing it (none of this was tried): that the slimmed image runs there as it is, cold-start time with `firebase-admin` loaded, and the three places that read the `Fly-Client-IP` header (`app.py:711`, `:895`, `:4100`).

**Shutdown.** As the issue says: scale to zero, watch, destroy. Added by this inventory: the access log from lane 1 is the evidence; the outside monitor on `/api/health` (`app.py:574-578`) is repointed; `tools/set_render_switch.py:30` and `tools/admin_unpublish.py:37` change their default base; the dev proxy (`frontend/vite.config.ts:131-141`) changes target; the frozen iOS app stops working (1.2); and the staging app goes the same way, after preview's backend URL is repointed.

---

## 9. Questions for Nico

**1. Where do catalog rows come from once Fly stops answering?**
Recommended: the browser reads `publishedSongs` through the listener it already opens (section 2.2). Nothing new is hosted, and publishes show at once.
Under the other answer (a static `catalog.json` from the workflow): one more lane, a public or Vercel-served file with its own cache rules, and a two-source merge in the browser so SongForge charts still appear without a workflow run. That pipeline is then removed when the hosted catalog retires.

**2. Where does the app fetch the release zip?**
**Ruled 11-10: A, a public bucket of ours** (`musicforge-bundles`, design in 4.4), approved by Eric the same day. His approval was needed because a MusicForge address then serves the whole library to the public, which the 11-03 ruling avoided. Anyone can already download the bundle from GitHub, so no option changes who may have the charts.
Under D (a `bundles` branch in Eric's repo read through GitHub's raw host; DRAFT 2's recommendation): no server and no AWS, and it matches the 11-03 ruling as written, but it rests on a CORS header GitHub does not promise and keeps only eight releases. Eric would accept it too.
Under B or C (a function): the zip leaves slice 1 and moves with the Drive step; the signing route stays on Fly until then.

**3. How does the catalog workflow sign in to Firestore?**
Recommended: keyless federation limited to Eric's repo on `main`, as AWS is done today. About thirty minutes at a laptop, once.
Under the other answer (a JSON key as a secret in Eric's repo): five minutes, and a long-lived key that can write all of prod Firestore sits in a repo Nico does not own. Either way the grant covers every collection, user data included; Firestore has none narrower by collection, and the role is cut down to document read and write (3.3). The ruling asked for: is it acceptable that a workflow in Eric's repo holds that grant, given that the same workflow can already deploy any code to the machine holding the admin credential today?

**4. For the routes that must stay on a server, does "retire Fly" mean no server code of ours at all, or no always-on machine and nothing on Fly?**
**Ruled 11-12: the second** (Nico; `docs/decisions.md` 2026-11-12). After Task 4.4 the Flask app is Firestore and HTTP glue with no LilyPond. Run it as one scale-to-zero container on Google Cloud Run in the Firestore project, point the `/api` rewrite at it, and Drive, bands, SongForge save, admin and telemetry all move in one step with no client change. Steps 3, 4 and 5 of the issue become one lane plus the shutdown.
Under the other answer (a new home per route): telemetry and errors go under create-only rules and lose the rate limit and signed-out rows; bands need a membership redesign and new rules tests; SongForge save waits on the song-identity ruling; Drive is ported to Vercel Functions. That is three designs and about six lanes, and each changes the client.

Slice 1 is the same under either answer to question 4.

---

## 10. Changes from DRAFT 1

From the fact check posted on PR 926.

1. Sort: the browser sorts the rows; DRAFT 1 left it to `mergeCatalog`, which returns early for a user with no Drive charts (2.2 item 1).
2. `updated_at`: the string form is chosen after reading its two users and pinned in the fixture (2.2 item 1).
3. The route's `public` coercion is listed with the other defaults (2.2 item 1).
4. The sync writes only rows that changed (3.1 item 4; cost paragraph in 2.2).
5. The listener gets an error callback (2.2 item 2).
6. The emulator seed writes catalog rows (6.1 item 5).
7. A fifth tool reads the route: the readability smoke (1.4 item 5, section 7).
8. The read rule stays as it is in this slice, with the reason (2.2, given up item 4).
9. The workflow's credential: what it can reach, the narrowest role, and the ruling asked for (3.3, question 3).
10. `normalize_lily_key` is at `transpose_chart.py:86`.

DRAFT 3 (2026-11-10): the release zip moves from option D to option A on Nico's ruling, approved by Eric the same day (summary, 4.3 to 4.5, 6, 7 item 2, question 2). The bucket does not exist yet and no AWS setting was read for this draft. Questions 1, 3 and 4 are answered as recommended; their text is unchanged.

Not rechecked in DRAFT 2: Eric's repo, the raw host's CORS header, prod doc counts, the iOS citations, and sections 8 and 9 beyond the route lines.
