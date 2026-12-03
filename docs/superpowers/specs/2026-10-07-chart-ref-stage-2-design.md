# Chart library stage 2 — catalog names (Backend + Web)

DRAFT, 2026-10-07. Written for Nico to rule on; nothing here is built. Model: `docs/chart-library-model.md` (stage 2: "every hosted chart gets its `publisher/song-id` name; old catalog ids stay valid as aliases"). Stage 1: `docs/superpowers/specs/2026-10-05-chart-ref-stage-1-design.md`.

## What the code says today (surveyed 2026-10-07, main at `949da9a4`)

The stage-2 sentence assumes hosted charts have an id to rename. They do not, in the sense the model means:

- **No hosted chart carries a `chart_id`.** `chart_id` / `chart_sha256` on `SongSummary` are set only by the web Drive merge from the file's `mfChartId` / `mfSha256` appProperties (`frontend/src/storage/catalogMergeLogic.ts:35`). The backend never emits them; `publishedSongs` docs do not have them. `neonscribe/<id>` exists only in the zip tool's output and on imported Drive copies.
- **A `standard` song's `song_id` is a timestamp**, the `songID = "2026-06-01T22:14:05.720278Z"` header Eric's `makesheet.py` stamps into each Core file, read by `build_catalog.py:317` and served as `song_id`. 836 rows, 832 distinct values, 25–27 characters (the "27-char" comment in `types/catalog.ts` is wrong). It is per Core file, not per catalog row: three Cores feed two rows each ("Bernie's Tune" and its "(Lyrics)" row, "Spring Is Here" / "(Bill Evans)", "Well You Needn't" / "(Lyrics)"), and two Cores share one stamp ("Jazz Blues", "Jazz Minor Blues"). `findShelfEntry`'s catalog case takes the first row with that id.
- **`custom` and `barstock` songs have no `song_id` at all.** Songwriter saves and `tools/ingest_chord_docx.py` write none; their identity is the title string; the Firestore doc id is never exposed. `ownerId` is null for ingested chord-docx charts and for the five `custom-charts/` files.
- **The catalog sync matches by title**, not id (`app.py:3887`): a title change deletes the doc and recreates it with the same `songID`. The only alias mechanism is title-level (`db.TITLE_RENAME_MAP`, three entries, plus `resolve_title` fallbacks).
- **Eric's zip tool mints ids from the Core *filename*** (`tools/build_eric_bundle.py:115`, slug of the filename title, `-chords` suffix for a non-key word, `-2` on collision), not from the header title or `songID`, and writes no map back. 160 of 836 rows have `title != filename_title`; the pin has 844 Cores for 836 rows. Rename a file and the id silently re-mints.
- **Three slug rules**: Python `build_eric_bundle.py` (drops ø, ß), web `bundleManifest.ts:73` (transliterates), backend `app.py:1570 slugify` (the S3 cache key). They disagree on non-ASCII titles.
- **Everything else is keyed by `songID` or title, on both clients**: setlist rows (`songID`, `chartId`, `songTitle`), history (`songID` + title, localStorage), per-song prefs (`songID || title`, dual-written to both keys, iOS writes the same), gig notes (`encodeAnnotationDocId(songID || title)`, iOS must match byte for byte), derived charts (`<songID>-derived`), Groove Sync (title only), `/api/v2/generate` and the PDF cache (title only), interchange JSON (`title`, `songID`, `chartId`), bundle manifest (`chartId` + sha256; import plans against Drive holdings only).

## What stage 2 therefore is

Not a rename. **Give every hosted chart a `chart_id`, persist the mapping, and make the web shelf and the bundle planner see hosted charts as holdings of those ids.** `songID` stays the storage key everywhere it is one today (prefs, gig notes, derived charts, history) because iOS writes the same keys and because the stage-3 work ("the other pointers") is where those move. The "alias" the model promises is simply that `songID` and title keep resolving, exactly as `findShelfEntry` does now.

### Design

1. **A persisted map, owned by the backend.** A table `chart_ids(song_id TEXT PRIMARY KEY, chart_id TEXT UNIQUE NOT NULL, minted_at TEXT)` in `catalog.db`, built by `build_catalog.py` and carried into `publishedSongs.chartId` by `sync_catalog_to_firestore`, then served as `chart_id` by `/api/v2/catalog`. Minting is **append-only**: an existing `song_id` keeps its `chart_id` for ever; a new `song_id` gets a fresh one; a row whose Core is renamed keeps its id because the key is the stamp, not the filename. The map file is committed (`catalog/chart_ids.json` or the equivalent) so a rebuild from scratch does not re-mint.
2. **One minting rule, shared with Eric's zip tool.** Move `song_id_from_core_filename` into a module both `build_catalog.py` and `build_eric_bundle.py` import, and make the zip tool read the persisted map first and mint only for stamps the map does not know. The first run of the new map seeds from the zip tool's current output at Eric's pin, so the 845 ids he has already seen (ruled readable, 2026-10-05) do not change.
3. **Publisher per format**: `standard` → `neonscribe`. `custom` and `barstock` with an `ownerId` → that user's claimed publisher slug if they have one, else **unminted** (no `chart_id`; the row keeps working by `songID`/title as today). Ingested chord-docx and `custom-charts/` with null `ownerId` → see ruling 2 below.
4. **Web: hosted entries become holdings of their chart id.** `holdingOf` already returns `{ store: 'hosted', chartId, version }` when the entry carries them. Two consequences to handle on purpose: (a) `findShelfEntry`'s `chart` case will start matching hosted entries by `chart_id`, so a row written from an imported Drive copy of `neonscribe/all-of-me` resolves to the hosted copy when the user also has the catalog — this is the intended "one world"; the Drive copy wins only when the row's `songID` names it (the existing first-preference rule). (b) `planBundleImport` (`utils/bundle.ts:80`) must treat a hosted holding of the same `chart_id` as held, so importing Eric's zip adds no Drive duplicate of a chart the catalog already has. A test pins both.
5. **Version for a hosted chart** = sha256 of the Core file text at build time (`chart_sha256`), so stage 5's stale-copy check has something to compare against.
6. **Nothing is rewritten in Firestore setlists.** Rows keep `songID`; `rowPointerForEntry` already writes `chartId` when the entry has one, so new rows from the catalog start carrying it the day the catalog does.

### Not in stage 2

History, Groove Sync (#683), prefs and gig notes on the new reference (stage 3). Registry cards and stale-copy detection (#681, stage 5). Unifying the three slug rules beyond moving the minting rule into one module (the backend `slugify` is the S3 key and stays).

### Done when

On prod, `/api/v2/catalog` returns a `chart_id` of the form `neonscribe/<slug>` for every `standard` song and the same id Eric's zip tool prints for the same Core; the catalog rebuild from a renamed Core file keeps the id; importing a zip that holds a chart the catalog also hosts adds no Drive copy; a setlist row written today from the catalog carries `chartId`.

## Rulings needed (Nico)

1. **Minting from the filename vs the header title.** The zip tool slugs the Core filename; the catalog's display title is the header. Keep the filename rule (matches the 845 ids Eric has seen) or switch to the header title (matches what users see, re-mints up to 160 ids before anyone has a bundle)? Recommendation: filename, seeded from the zip tool's output, because the ids are already out in Eric's hands.
2. **Publisher for owner-less hosted charts** (ingested chord-docx barstock, `custom-charts/`). Options: the reserved `musicforge` slug; leave unminted until someone owns them; one of these per source. Recommendation: `musicforge` for `custom-charts/` (we host and maintain them), unminted for chord-docx until their provenance is settled (#306).
3. **Two rows, one Core.** "(Lyrics)" and "(Bill Evans)" rows share a `songID` with their parent. One `chart_id` per Core (two rows, one chart, the row's own title picks the rendering) or one per row (needs a stable per-row key, which does not exist)? Recommendation: one per Core; the lyrics row is a rendering of the same chart.
4. **Eric's duplicated stamp** ("Jazz Blues" / "Jazz Minor Blues"). Ask him to re-stamp one Core (one-line fix in his repo, his call), or key the map by `(songID, filename)` for ever. Recommendation: ask; a one-off with a known fix should not shape the key.
5. **Where the persisted map lives.** In our repo (`catalog/chart_ids.json`, rebuilt by `update-catalog.yml`), or in Eric's repo next to the Cores (he owns content, we own the workflow — `project_eric_owns_content_nico_owns_workflow`)? Recommendation: ours; the id is our registry's, not his content.
6. **Should `chart_id` reach iOS?** The frozen app reads `/api/v2/catalog`; an extra field is ignored. Nothing to decide unless the field name collides — confirm with one grep of `MusicForge/` for `chart_id`.
