# Retire Fly, lane 5: the deletion plan

**DRAFT 1**, written 2026-11-21 for cloud brief B of 2026-11-20. Platform: **Both** (Web + Backend), plus two workflow changes in Eric's repo and one AWS clean-up. Issue #913. **A plan only: nothing here is executed until Nico approves it.**

**Spec:** `docs/superpowers/specs/2026-11-10-retire-fly-design.md`, section 7 ("What can be deleted once the slice is live") and section 5 (the rollout table). The spec cites main at `768501c0`; every line number in its section 7 has moved.

**How to read the citations.** Every file and line below was read on main at `9183585a` (2026-11-20). A claim that could not be checked says **unchecked** and why. Line numbers move: grep before relying on one.

**What was not readable from the cloud session** (all marked unchecked where used): any prod or staging system, `fly logs`, Vercel's environment variables, AWS, and the main branch of Eric's repo. Eric's `update-catalog.yml` was read only at the submodule pin `41fd25c5` (2026-09-27), which is old. His `publish-bundle.yml` is not in the pin at all; `tools/infra/publish-bundle.yml` in this repo is the copy that was read.

---

## 1. Summary (stop here on a phone)

1. **Section 7 is half done already.** Lane 1 moved the registry code and the sync out of `app.py` into `catalog_sync.py`; lane 2 removed `getSongsV2`, `previewChart`, `useSongsV2.ts` and the prefetch. What is left in `app.py` is four routes, two thin boot wrappers and some re-exports.
2. **Section 7 misses work that lane 2 created**: the route hook `useApiCatalogSource.ts`, the silent fallback in `useCatalog.ts`, the setting module and its test, the `vitest.config.ts` pin, and five unit-test files that feed `useCatalog` through a mock of `api.getCatalog`.
3. **Lane 3 is further away than "on hold" suggests.** PR #929 holds only the Google setup script and the sign-in check. The sync step itself is not written in either copy of `update-catalog.yml`. Two deletions wait on it: the boot sync, and (as recommended) the catalog route with the workflow's HTTP smoke.
4. **Five tasks do not wait on lane 3.** Task 3 (the tools stop fetching the catalog route) can start today with no log read, once question 12 says which mapper the tools use. Task 1's PR (Web, the release zip without the signed route) can be written today; its merge waits on the zip lines of the access log (P2).
5. **Thirteen questions for Nico** are in section 6. Tasks 1, 2, 3, 4 and 5 need answers first, and every backend merge needs question 11.

---

## 2. Preconditions, each with how to check it

**P1. Seven days since the flip. Met by the calendar; "quiet" is unchecked.** The flip is `faa35d3d` (#946), merged 2026-11-13 09:24 Pacific (`git log --date=iso-strict -- frontend/src/services/catalogSourceSetting.ts`). Seven days ended 2026-11-20 09:24 Pacific. Lane 4 (the zip from the public bucket) is `0a2dc0cd` (#930), 2026-11-11. Whether the week was quiet is P2. The spec's table says "seven quiet days after steps 5 to 7", and step 6 is lane 3, which has not happened. This plan counts from the flip (step 5) and lane 4 (step 7) for everything that does not wait on lane 3 (P5), as `CLAUDE.md` does; under the other reading nothing in lane 5 starts until a week after lane 3. Which reading holds is Nico's to confirm (question 9).

**P2. Nothing still calls the four routes. Unchecked: the cloud session cannot read `fly logs`.** Lane 1 turned on the gunicorn access log (`gunicorn.conf.py:49-50`, in `6c189e65`, #931). Each request prints one line, `ACCESS <method> <path> <status> <bytes> <ms>ms "<user agent>"`, with no query string. The prod app is `musicforge` (`fly.toml:4`).

================

📋 **COPY THE BELOW** (prints the access lines for the four routes that Fly still holds; reads only):

```
fly logs -a musicforge --no-tail | grep -E 'ACCESS [A-Z]+ /api/v2/(catalog|songs|chart-options-registry|library/releases/[^ ]+/zip) '
```

================

The trailing space in the pattern matters: it keeps `/api/v2/songs/<title>/cached`, a live route, out of the result.

- **Clean:** no line at all, or only `/api/v2/catalog` lines whose user agent starts `curl/`. Those are the workflow's own smoke (`.github/workflows/update-catalog.yml:172`), one per catalog run.
- **Also expected, not a stale client:** lines from our own tools (section 3.6). Four fetch with `urllib`, one with `requests`, so their user agents would start `Python-urllib/` or `python-requests/`. **Unchecked** what user agent Fly's log shows for them. They mean someone ran a tool, and task 3 ends them. **This reading is an assumption.** A consumer outside this repo that fetches the route with Python would print the same user agent and would read as clean. The only code read for this plan is `nicolovejoy/musicforge` and the `lilypond-data` submodule at its pin `41fd25c5` (where the one match is his copy of the workflow smoke). **No other repo was checked**: not Eric's main, not split-recording, not songscribe, nor anything else that might read the catalog. So a `Python-urllib/` or `python-requests/` line counts as ours only when Nico or the session ran one of the six tools at that time; any other such line is not clean.
- **Not clean:** any line with a browser user agent. `/api/v2/catalog` or `/api/v2/chart-options-registry` from a browser means a tab on a build older than the flip, or a session in the silent fallback (question 1). **The log cannot tell the two apart**: it carries no build id and no uid, only the path and the user agent. A browser line dated more than a few days after the flip is therefore treated as a fallback session until shown otherwise, and it blocks task 2 (section 7). `/api/v2/library/releases/…/zip` means the public bucket failed for someone and the signed route served the zip: task 1 deletes that fallback, so its merge waits until this command shows no such line. `/api/v2/songs` means a build older than `1ebb0430` (2026-11-12).
- **Read once, 2026-11-21 09:10 Pacific: the log cannot answer P2 as written.** `fly logs -a musicforge --no-tail` returned 100 lines covering about ten minutes. They held 29 `GET /api/v2/catalog` and 18 `GET /api/v2/chart-options-registry` lines, all 200, all with the user agent `Mozilla/5.0 (Windows NT 10.0; Win64; x64) … Chrome/158.0.8127.18 Safari/537.36`. That is the user agent of Playwright's `Desktop Chrome` device (`frontend/playwright.config.ts:37`), the lines fall inside the e2e job of CI run 44927312431, and prod `telemetry` held no row from that browser in the same three hours. So they are read as the CI e2e suite reaching the prod routes, **not proven**: which specs let the request through, and with what setting, was not traced. Two consequences. A browser line is not by itself a stale client or a fallback session, so the "not clean" rule above gives false alarms whenever CI runs. And deleting the routes may change what those specs see, which task 4's test list does not cover. Before task 2 or task 4, either trace and stub those e2e requests, or count hits on the four routes with the build and uid (a short-lived log line or a Firestore counter) and read that, not `fly logs`.
- **Limits, unchecked:** how far back `fly logs` reaches (it is a recent buffer, not an archive), and that `--no-tail` is the flag on the installed flyctl. If the buffer is short, run the command on three different days before task 4.

**P3. No Vercel variable overrides the code default. Unchecked.** The lane 2 plan's two-step way back adds `VITE_CATALOG_SOURCE=api` to Production (line 1339 of that plan, listed in `docs/archive.md`) and warns that it silently overrides the default. Its step 5 removes a Preview variable scoped to `preview/retire-fly-lane-2` (same file, `:1355`). Check that neither exists: https://vercel.com/dashboard, the project, Settings, Environment Variables, search `VITE_CATALOG_SOURCE`. **Pass:** no row. A leftover row is harmless after task 2 (nothing reads it) but hides a problem before it.

**P4. Lane 3 has run green twice. Not met.** What was found:

1. PR #929 is open and unmerged (read through GitHub on 2026-11-21): https://github.com/nicolovejoy/musicforge/pull/929. Its branch `infra/gcp-catalog-sync` adds two files, `tools/infra/gcp-catalog-sync.sh` and `tools/infra/check-google-signin.yml`, and nothing else.
2. Neither copy of `update-catalog.yml` has a Google sign-in or a `tools/sync_catalog.py` step (ours: no match in the file; Eric's at the pin: no match). The spec's section 3.2 step is still to be written.
3. `check-google-signin.yml` names a provider under project number `1038351022908`, which suggests the setup script was applied. **Unchecked.**

How Nico checks it once lane 3 lands: `gh run list -R neonscribe/lilypond-lead-sheets --workflow update-catalog.yml --limit 5`, then open the two newest runs. **Pass:** both green, and each sync step prints its counts and `read-back passed`.

**P5. What waits on lane 3 and what does not.**

| Deletion | Waits on lane 3? | Why |
|---|---|---|
| The zip route, its web fallback, its test | No | Lane 4 replaced it; lane 3 is unrelated |
| The web `api` branch, the setting, the registry fetch | No | The browser reads Firestore whoever writes it |
| `/api/v2/songs` and `/api/v2/chart-options-registry` on the server | No | No web caller once task 2 is deployed |
| `/api/v2/catalog` on the server, with the workflow's HTTP smoke | **Yes, as recommended** (question 7) | The smoke curls the route after every deploy; the sync tool's read-back is what replaces it |
| The boot sync and the boot meta write | **Yes** | Spec section 7 item 5: until the workflow syncs, Fly's boot is the only writer of the rows and of `catalogMeta/current` |
| The second zip copy in `publish-bundle.yml`, the S3 objects | No | Waits only on task 4 being deployed |

So the first PRs (tasks 1 to 4, and 7) do not wait.

---

## 3. Every deletion in section 7, re-read against main

### 3.1 `app.py`

| Spec item | Today | Callers found | Verdict |
|---|---|---|---|
| 1. `chart_options_registry` (spec `:1286-1300`) | `app.py:1147-1161` | Web: `chartOptionsRegistry.ts:17`, `:68-76` (the fallback of question 1 and the e2e path). Tests: `tests/test_chart_options_dispatch.py:315-356`, `:359-385`, `:536-543`; `tests/test_event_logging.py:153-168` | Delete in task 4 |
| 1. `_FALLBACK_CHART_OPTIONS_REGISTRY`, `_OPTION_LABELS`, `_CHOICE_LABELS`, `_SYNTHESIZED_CHOICES`, `_enrich_registry` | **Already out of `app.py`.** They live in `catalog_sync.py` (`:41`, `:153`); `app.py:66-68` re-imports five names | `_enrich_registry`: `app.py:1158` (the route) and `:4208` (the boot meta write). `_FALLBACK_CHART_OPTIONS_REGISTRY`: no use in `app.py`; tests reach it as `_app.…` (`test_chart_options_dispatch.py:563`, `:577`) and `tests/test_catalog_sync.py:39-43` asserts the re-exports | Section 7 is wrong: nothing to delete but the re-imports, and `_enrich_registry` stays imported until task 6 |
| 1. `load_chart_options_registry`, `registry_toggle_params` stay | `app.py:1409`, `:1415` (the render allowlist, built at import) | as spec | Stay (Task 4.4) |
| 2. `get_catalog` (spec `:1303-1386`) | `app.py:1212-1254`, with `catalog_row_from_published_song` at `:1164-1209` (new since the spec; its docstring says "Deleted together with the route") | Web: `api.ts:315-322`. Workflow smoke: `update-catalog.yml:172`. Tools: section 3.5. Tests: section 3.4 | Delete in task 5 |
| 2. `_sort_key_title` (not in section 7) | `app.py:1671-1687` | Only `get_catalog` (`:1227`, `:1243`), `tests/test_sort_key_title.py`, `tests/test_catalog_row_contract.py:49`, `:67`; a comment at `pdf_filename.py:12` | Dead once the route goes: question 8 |
| 3. `search_firestore_songs`, `get_songs_v2` (spec `:1389-1482`) | `app.py:1257-1290`, `:1293-1350` | No web caller since `1ebb0430`. No pytest names `/api/v2/songs` or either function | Delete in task 4 |
| 3. `MAX_LIMIT` (spec `:113`) | `app.py:118` | Only `get_songs_v2` (`:1306-1307`) | Goes with it |
| 4. `library_release_zip` and two constants (spec `:1255-1283`) | `app.py:1116-1144` | Web: `api.ts:303-313`, called from `releaseDownload.ts:35`. Test: `tests/test_library_release_route.py`. A stale cite: `releaseDownloadLogic.ts:6` says `app.py:1255` | Delete in task 4 |
| 5. The boot sync call (spec `:4535-4540`) | `app.py:4280-4294`: two calls, each in its own `try` | | Delete in task 6 |
| 5. The sync functions (spec `:4255-4465`) | **Already out of `app.py`** (`catalog_sync.py:174-446`). What remains: two wrappers, `sync_catalog_to_firestore` (`app.py:4180-4185`) and `write_catalog_meta_at_boot` (`:4188-4210`), neither in the spec | `tests/test_catalog_sync.py:253-269`, `:351-447`; `tests/test_outbound_timeouts.py:145` names the wrapper in `STARTUP_ONLY` | Section 7 is wrong: delete the two wrappers; `catalog_sync.sync_catalog_to_firestore` stays for `tools/sync_catalog.py:154` |
| 5. `firestore_song_from_catalog`, `synced_first_published` | Imported at `app.py:68`, used nowhere in `app.py` | Tests only: `tests/test_catalog_chart_id_served.py:19`, `:27`; `tests/test_public_domain_flag.py:199`, `:203` | Drop the import in task 6; the four tests call `catalog_sync.` instead |
| 5. `init_catalog_db` stays (spec `:447-491`) | `app.py:446-490` | as spec | Stays |
| 6. The `songs_v2` line in the index (spec `:543`) | `app.py:542` | | Task 4 |
| "`add_cache_headers` and `check_etag` stay" | `app.py:493-502`, `:505-511` | `add_cache_headers`: `:1350` and `:1880` (`/api/v2/cached-keys`). `check_etag`: only `:1346`, inside `get_songs_v2` | **Section 7 is wrong for `check_etag`**: it has no caller once `get_songs_v2` goes. Delete it in task 4 |

Imports that stay in use after the deletions: `hashlib` (`app.py:1708`), `make_response` (`:1873`), `SOURCE_TO_FORMAT` (`:1980`), `normalize_lily_key` (not re-checked line by line: let the linter say).

**`CatalogApiSong` (`song_types.py:110-134`, the catalog row TypedDict) is a deletion, not a rewording.** `git grep CatalogApiSong` finds only its own definition: nothing imports or annotates with it, `get_catalog` included, so it is dead today and goes in task 5. The other two classes in the file stay (`catalog_sync.py:192` names `FirestorePublishedSong`).

References that only need rewording when `get_catalog` goes: `tools/count_dropped_title_refs.py:63` and `:67` (they cite `app.py` lines), and `tests/fixtures/key-form-contracts.json:632` (a `symbol` naming `get_catalog/search_firestore_songs`; none of the five test files that load the fixture reads a `symbol` key, so it is a label). More comments, each opened: `frontend/src/hooks/catalogRowLogic.ts:4-5`, `:49` and `:96` (they cite `app.py:1163-1208` and `:1655-1671`, both already stale: the functions are at `:1164-1209` and `:1671-1687`); `frontend/src/storage/catalogMergeLogic.ts:10` and `tools/backfill_setlist_keys.py:7` ("the backend's `_sort_key_title`"); `tests/fixtures/catalog-row-contract.json:2` and `:41` (the description names the route, `app.catalog_row_from_published_song` and `app._sort_key_title`). With the registry route (task 4): `app.py:1395` and `:1411-1412`, `catalog_sync.py:29`, and the header of `chartOptionsRegistry.ts:1-10`. With the setting (task 2): `useFirestoreCatalogSource.ts:42` and `:69`.

### 3.2 `Dockerfile`

Unchanged from the spec in substance. `COPY catalog_sync.py .` is at `Dockerfile:46-47` and stays (the tool and `app.py` import it). The two registry files are at `:90-91` (spec `:87-88`) and stay until Task 4.4. The comment at `:86-89` names the registry route and is reworded in task 4.

### 3.3 Workflows

1. **`update-catalog.yml`, ours:** the post-deploy smoke is `.github/workflows/update-catalog.yml:167-197` (spec `:149-179`). Our copy's header says it is "meant to be COPIED to Eric's" repo (`:1`). `tools/test_update_catalog_workflow.py` pins other steps of this file (`:22-44`) and does not name the smoke; it must stay green.
2. **`update-catalog.yml`, Eric's:** at the pin the smoke is lines 120-144. **Unchecked on his main.** At the pin his copy is not identical to ours: it lacks the chart id map steps, the device library steps and the `concurrency` block. The pin is two months old, so this says nothing about his main. Whoever executes task 5 reads his main first. How his copy is then changed is question 10.
3. **`publish-bundle.yml`:** the second copy is `tools/infra/publish-bundle.yml:112-113` (our reference copy; Eric's is **unchecked**). `tools/test_publish_bundle_workflow.py:6`, `:15` and `:24` assert that the old copy is present and comes first, so that test changes in the same PR. The header comment at `tools/infra/publish-bundle.yml:9-12` and the step comment at `:107-110` describe the two copies.
4. **The S3 objects** under `s3://musicforge-pdfs/bundles/`: by hand, by Nico, after task 4 is deployed, and only by the four steps of section 7 (list both, compare, dry run, then delete). **Unchecked** (no AWS access): how many there are.
5. **Not in section 7:** `.github/workflows/ci.yml:341-342` lists `tests/test_library_release_route.py` and `tests/test_catalog_row_contract.py` by name, and `:309` lists `tests/test_sort_key_title.py`. Deleting a test file means editing that list, or the backend job fails on a missing file.

### 3.4 Frontend

**Already gone, each confirmed absent on main** (`git grep` under `frontend/src` finds none of the names):

| Spec names it | Removed by |
|---|---|
| `api.getSongsV2` (spec `api.ts:126-141`) | `1ebb0430` (#942, 2026-11-12) |
| `api.previewChart` (spec `api.ts:344-362`) | `1ebb0430` |
| `useSongsV2.ts` | `1ebb0430` (`git log --diff-filter=D`) |
| The prefetch (spec `main.tsx:89-92`) | `1ebb0430`; `main.tsx` no longer imports `api` |

**Still to delete:**

| What | Where today | Callers |
|---|---|---|
| `api.getReleaseZipUrl` (spec `:318-333`) | `frontend/src/services/api.ts:298-313` | `releaseDownload.ts:33-40` (the fallback); mocked in `releaseDownload.test.ts:6-7`. `downloadReleaseZip` itself has two mount sites: `LibraryOfferFlow.tsx:100` (the import offer) and `useIncludeFill.ts:79` (the fresh-device fill; the spec says `:74`). Both of their test files mock it (`LibraryOfferFlow.test.tsx:18`, `useIncludeFill.test.tsx:19`) |
| The zip fallback and its two messages (not in section 7) | `releaseDownload.ts:30-40`; `releaseDownloadLogic.ts:27-35` | `releaseDownloadLogic.test.ts`. `deviceLibraryLogic.ts:10` imports only `RELEASE_BUCKET_ORIGIN` from the logic module and is not touched |
| The `ENDPOINT` fetch (spec `:11-12`, `:68`) | `chartOptionsRegistry.ts:16-17`, `fromRoute` at `:68-76`, the choice at `:90` | `chartOptionsRegistry.source.test.ts` (three of its five cases are about the route); four e2e specs mock the route (section 5) |
| `VITE_CATALOG_SOURCE` and the setting | `frontend/src/services/catalogSourceSetting.ts` (whole file) and its test; `frontend/vitest.config.ts:8` pins the unit suite to `api` | `useCatalog.ts:4`, `:37`; `chartOptionsRegistry.ts:14`, `:90`; mocked in `useCatalog.firestore.test.tsx:25` and `chartOptionsRegistry.source.test.ts:9` |
| The `api` branch (not itemised in section 7) | `frontend/src/hooks/useApiCatalogSource.ts` (whole file); `useCatalog.ts:32-41` | `useFirestoreCatalogSource.ts:24` imports its `CatalogSourceState` type, which must move |
| The silent fallback (not in section 7) | `useCatalog.ts:35-37` (`fellBackUid`); `useFirestoreCatalogSource.ts:72-76`, `:84`, `:96-101`, `:125-127`, `:129-132`; the `'route'` verdict in `catalogMetaLogic.ts:72-76` | `useCatalog.firestore.test.tsx:230-273`, `:382-398`; question 1 |
| `api.getCatalog` and `CatalogResponse` | `api.ts:315-322`, `:99-103` | Only `useApiCatalogSource.ts:46`. Five unit-test files mock it to feed rows to `useCatalog`: `useCatalog.test.ts`, `useCatalog.status.test.ts`, `useCatalog.drive.test.ts`, `useCatalog.mirror.test.tsx`, `useIncludeStamp.import.test.tsx` |
| Comments that describe two sources | `catalogCache.ts:3-7`; `firestoreCatalogSource.ts:2-3`, `:37`; `frontend/scripts/seed-emulator.mjs:12` (already stale: it says the rows show "only when" the variable is set) | |

The five unit-test files are the largest hidden cost. Today they run on the route source because of the `vitest.config.ts` pin. With the route source gone they must feed rows through a mock of `@/services/firestoreCatalogSource`, the way `useCatalog.firestore.test.tsx:26` does. `useCatalog.status.test.ts` tests the route's status rules, which `firestoreCatalogLogic` and `useCatalog.firestore.test.tsx` already cover for Firestore; it is deleted or moves with the e2e hook (question 6). `useCatalog.test.ts:149-166` holds two cases that call the mock directly and assert on the mock; they go.

**Unchecked:** that the test files which import the real registry module (26 by the lane 2 plan's count, `:121`; not recounted) stay green once the unit suite is no longer pinned to `api`. The registry would then try `import('./catalogMetaRead')`, which loads `src/firebase.ts`; the `try` at `chartOptionsRegistry.ts:79-86` catches a throw and returns `null`. Run the whole suite in a worktree with no `.env` to prove it.

### 3.5 Tests (Backend)

| Spec names it | What is there today | Verdict |
|---|---|---|
| `test_library_release_route.py` | `tests/test_library_release_route.py`, six cases, all the route | Delete the file (task 4); `ci.yml:341` |
| `test_catalog_chart_id_served.py` | `CatalogRoute` (`:39-96`, two cases through `/api/v2/catalog` at `:47`, `:84`); `FirestoreDocToCatalog` (`:17-36`) tests the sync's doc | Delete `CatalogRoute` (task 5); keep the other class, pointed at `catalog_sync` |
| `test_first_published_at.py` | `CatalogListing` (`:75-121`, the route at `:86`, `:108`) | Delete that class (task 5); `CatalogDbColumn` stays |
| `test_public_domain_flag.py` | `CatalogRoute` (`:214-273`): two cases through the route (`:226`, `:245`); the third (`:253-273`) reads `db.get_all_songs()` and no route | Delete the two route cases (task 5); the third stays, under another class |
| `test_tricky_titles.py` | The route is named only in a comment (`:125`) | **Section 7 is wrong:** no route case; reword the comment |
| `test_registry_toggle_params.py` | The route is named only in the docstring (`:5`) | **Section 7 is wrong:** no route case; the file stays |
| `test_event_logging.py` | `TestRegistryFallbackEvent` (`:153-168`) drives the registry route to see `registry_fallback` | Delete (task 4): the event is logged only by the route (`app.py:1157`) |
| `test_outbound_timeouts.py` | `TimeoutBecomesA504` (`:181-214`) uses `/api/v2/catalog` as the vehicle for the generic 504 handler; `_catalog_firestore` at `:171-178` | **Rewrite, do not delete** (task 5): the handler stays, so the four cases move onto another route that streams Firestore. `:196-203` (the catalog stream's own deadline) goes |
| `test_chart_options_dispatch.py` | `TestRegistryEndpoint` (`:315-356`), `TestRegistryFallbackNoBareCodes` (`:359-385`), one case of `TestRegistryDerivedToggles` (`:536-543`) | Task 4. The label and fallback assertions are worth keeping against `catalog_sync.catalog_registry()` (`catalog_sync.py:448-453`), which returns the enriched payload; `TestEnrichRegistry` (`:388-…`) stays, pointed at `catalog_sync` |
| Not in section 7 | `tests/test_catalog_row_contract.py` (the route at `:48`; the mapper at `:41`, `:77`), `tests/test_sort_key_title.py` | Question 8 |
| Not in section 7 | `tests/test_catalog_sync.py`: `ModuleSurface` (`:39-43`), `BootWrapper` (`:253-269`), `BootMeta` (`:351-421`), `ValidateStartupMeta` (`:424-447`) | Task 6. `ModuleSurface` shrinks in task 4 when `_FALLBACK_CHART_OPTIONS_REGISTRY` stops being re-exported; in the same task `tests/test_chart_options_dispatch.py:563` and `:577`, which read `_app._FALLBACK_CHART_OPTIONS_REGISTRY`, are repointed to `catalog_sync._FALLBACK_CHART_OPTIONS_REGISTRY` |

### 3.6 Tools that fetch the catalog route

The spec's five are where it says, and there is **a sixth the spec misses**. All six change in task 3, before task 5.

| Tool | Line | Its test |
|---|---|---|
| `tools/audit_orphaned_params.py` | `:100` (the URL), `:149` (the request) | `tools/test_audit_orphaned_params.py` |
| `tools/ingest_chord_docx.py` | `:82`, `:325`, `--catalog-url` at `:396` | `tools/test_ingest_chord_docx.py` |
| `tools/repair_setlist_item_titles.py` | `:37`, `:121`, `--catalog-url` at `:130` | `tests/test_repair_setlist_item_titles.py` |
| `tools/strip_barstock_octave_offsets.py` | `:50`, `:211`, `--catalog-url` at `:237` | `tests/test_strip_barstock_octave_offsets.py` |
| `tools/generate_alignment_gallery.py` (not in the spec) | `:56-63` imports `DEFAULT_CATALOG_URL` and `fetch_catalog_titles` by name from `tools/ingest_chord_docx.py`; the fetch at `:850`; `--catalog-url` at `:958` | none, and no `ci.yml` entry |
| `tools/smoke/readability-sweep.mjs` | `:50` waits on the browser's own request, then falls back to the Cache API copy (`:54-57`) | none |

The gallery tool breaks two ways if it is forgotten. If task 3 renames or removes the two names in `ingest_chord_docx.py`, it fails at import. If the names stay and still fetch, then after task 5 the fetch fails and the page it writes says "collision check skipped, results unverified" (`:852-855`). Its output is a local page, `frontend/public/review/country-book.html` (`:351` names the tool; git-ignored and no longer committed since 2026-12-02). Task 3 changes it together with `ingest_chord_docx.py`.

A grep of the whole repo outside `docs/` (tools, tests, `frontend/scripts`, shell scripts, workflows) for the four route paths, for `DEFAULT_CATALOG_URL`, `CATALOG_URL`, `fetch_catalog_titles`, `fetch_catalog` and `load_catalog`, and for imports of the four tool modules found no other fetch and no other importer: the importers are the gallery tool and three test files (`tests/test_strip_barstock_octave_offsets.py:17`, `tools/test_audit_orphaned_params.py:24`, `tools/test_ingest_chord_docx.py:22`). `tests/test_repair_setlist_item_titles.py` loads its tool by file path (`:20`). Two docs carry a `curl` of the route as a runbook step: `docs/technical-reference.md:240` and line 628 of the one row per Core plan (an executed plan, since deleted and listed in `docs/archive.md`).

`tools/seed_staging_barstock.py:323` and also `:46` describe the route. `tools/groove-sync-repro/` also served a stub of the route; it was deleted on 2026-11-24 (#1077, `docs/archive.md`), so nothing is left to do for it.

### 3.7 Docs owed

| File | Lines that describe what is deleted |
|---|---|
| `docs/system-flows-launch-mvp.md` | `:188`, `:191`, `:197`, `:231`, `:255-258`, `:279`, `:284`, `:289`, `:417` |
| `docs/architecture.md` | `:18` (the sync "on backend startup"), `:46` (the catalog route) |
| `docs/technical-reference.md` | `:32`, `:240` |
| `docs/key-form-canonicalization.md` | `:11` ("what `/api/v2/catalog` serves"); not in section 7 |
| `docs/superpowers/plans/2026-11-04-render-on-device.md` | `:633` says `app.py` "keeps the catalog listing" (spec section 8 already notes it) |

Each doc line changes in the PR that makes it false. `CLAUDE.md` ("Retire Fly", "Catalog from Firestore", the Deployment line on a backend deploy) is rewritten at `/handoff`, not in a task.

---

## 4. The parked items

From `CLAUDE.md`, "Parked for lane 5". Each is a question in section 6.

**4.1 What replaces the silent fallback (question 1).** Today, when the server says `catalogMeta/current` is missing or has no usable providers, or its listener errors, the session moves to the route for that uid until reload (`catalogMetaLogic.ts:72-76`, `useFirestoreCatalogSource.ts:96-101`, `useCatalog.ts:35-37`). The person sees nothing. What exists already without the route:

- The rows do not depend on the meta doc. Browse fills from `publishedSongs` and the status is `live` (`firestoreCatalogLogic.ts:70-73`); the status ignores providers (`:66`).
- Providers fall back to the Cache API copy's: once settled, `needsFallbackCopy` reads the copy when rows are held and the meta providers are unknown (`firestoreCatalogLogic.ts:91-96`), and `shownCatalog` uses them (`:110`).
- The copy is never written without the meta doc's providers (`:134-140`), so it cannot be poisoned.
- The two notices (`catalogStatusLogic.ts:73-89`) both say "Can't reach the server"; neither is true of a missing meta doc.

So with the route gone and nothing added, a missing meta doc means: Browse works; charts open; a device that has a copy keeps its Include version; a device with no copy builds every PDF signature with an empty Include version (`setlistPrefetch.ts`, `chartVersionToken`), so a chart saved offline under the real version is not found until the doc is back. The registry falls to its bundled list.

**4.2 A same-uid re-sign-in during a fallback stays on the route until reload (question 2).** The cause is `fellBackUid` (`useCatalog.ts:35-37`). It is deleted with the fallback.

**4.3 A failed registry read is cached (question 3).** `getChartOptionsRegistry` stores its promise for the life of the page (`chartOptionsRegistry.ts:66`, `:88-92`), whatever it resolved to. Today a failed doc read falls to the route; with the route gone it falls to `FALLBACK` (`:24-64`), and that answer is kept until reload even after the network returns.

**4.4 A mid-session fallback empties the list for one round trip (question 4).** The route hook starts with no rows and `loading` (`useApiCatalogSource.ts:33-37`) when `useCatalog` switches to it. Deleted with the fallback.

**4.5 `@tanstack/react-query` (question 5).** No `useQuery` exists anywhere under `frontend/src`. The one runtime use is `ChartOptionsModal.tsx:3`, `:174` and `:301`: it invalidates the key `['cachedKeys', songTitle]`, which no query registers, so the call does nothing. Dropping the package takes: those three lines; `main.tsx:4`, `:74-81`, `:101`, `:104`; `frontend/package.json:29` and the lockfile; the `QueryClientProvider` wrapper in eight test files (five `BarstockViewer.*.test.tsx`, `ChartOptionsModal.test.tsx`, `SetlistViewer.navReemission.test.tsx`, `useSongViewer.chartOptionsCurrentKey.test.tsx`); and four stale mocks in `SongwriterView.*.test.tsx` (`SongwriterView.tsx` stopped importing it in `1ebb0430`).

---

## 5. The e2e seam

**The facts.** 42 spec files and `frontend/e2e/fixtures/barstockSongs.ts` name `/api/v2/catalog` (the spec says 38; the lane 2 plan counted 39 files). There are 54 `page.route('**/api/v2/catalog**', …)` calls, 54 for `**/api/v2/songs?**` (unused since `1ebb0430`, harmless), and four for the registry: `setlist-row-layout.spec.ts:16`, `chart-options-key-row.spec.ts:41`, `readability-sweep.spec.ts:55`, `chart-options-selection.spec.ts:24`. e2e has no Firestore: `frontend/src/firebase.ts:26-35` gives it a dummy config and `:77-82` a memory cache. Today the mocked path works because `parseCatalogSource` returns `api` under `vite --mode e2e` (`catalogSourceSetting.ts:23`).

**The recommended shape (question 6, answer A): the route survives only inside `frontend/src/e2e/`, chosen by `IS_E2E`.** No spec file changes.

1. `frontend/src/hooks/useApiCatalogSource.ts` moves to `frontend/src/e2e/useE2eCatalogSource.ts`, without its `publishedSongs` listener (`:86-104`). Under e2e that listener points at the dummy project and should never deliver a change (**unchecked**: not run; the first run of the Playwright suite without it is the proof). Its `CatalogSourceState` type (`:16-22`) moves to `frontend/src/hooks/firestoreCatalogLogic.ts`.
2. `api.getCatalog` and `CatalogResponse` leave `frontend/src/services/api.ts` for a new `frontend/src/e2e/catalogRoute.ts`, a plain `fetch` of `/api/v2/catalog`. That is the spec's "`api.getCatalog` moves behind the e2e seam".
3. `frontend/src/hooks/useCatalog.ts:35-41` loses `fellBackUid` and `toRoute`. Both hooks are still called on every render (the hook-order rule at `:38`), with `enabled: IS_E2E` and `enabled: !IS_E2E`. `IS_E2E` (`frontend/src/e2e/seam.ts:15`) is the literal `false` in every real build, so the e2e hook never runs there.
4. `frontend/src/services/chartOptionsRegistry.ts` keeps `fromRoute` for `IS_E2E` only; a real build reads the meta doc, then `FALLBACK`. Under e2e it must never call `fromMetaDoc`: a `getDoc` against the dummy project may hang instead of failing (**unchecked**).
5. `frontend/src/services/catalogSourceSetting.ts`, its test and the `env` line at `frontend/vitest.config.ts:8` are deleted.
6. The five unit-test files of section 3.4 move to the subscriber mock.

**Preview after task 2. Unchecked.** `CLAUDE.md` says staging's rules are not deployed today. `catalogMeta` has its own rule (`firestore.rules:373-376`), so on https://preview.musicforge.org the meta listener may be refused today and every preview session may be living on the silent fallback to the staging route. If so, after task 2 the preview has no Include versions (the case of 4.1), and if the `publishedSongs` read is refused too it shows "unavailable". Before task 2 merges, Nico deploys the rules to staging (the command is in `CLAUDE.md`, Deployment) and runs the staging sync, or accepts a preview without a catalog. The smoke of task 2 says which was done.

**Gate for the seam:** the whole Playwright suite, headless, on a port that is not 5173, with zero spec edits; and `git grep -n CATALOG_SOURCE -- frontend` finds nothing.

---

## 6. Questions for Nico

1. **When the server says `catalogMeta/current` is missing or unusable, or its listener errors, what happens once there is no route to fall back to?** (4.1)
   Recommended: **nothing visible.** Keep the rows, use the Cache API copy's providers when there is one, log one `console.warn`, and send one report through `reportHandledError` (`frontend/src/services/errorCapture.ts:416`) so it shows in `clientErrors`. The `'route'` verdict is renamed and the session stays on Firestore. The cost is the device with no copy described in 4.1.
   The alternative: a third notice in `catalogOutageNotice`, shown while providers are unknown from both the doc and the copy, saying that charts saved on this device may not open until the catalog finishes loading. It is honest about the one bad case, and it is new reader-facing copy for a state that needs the doc deleted or the rules broken on prod.
2. **The same-uid re-sign-in that stays on the route (4.2): close it as gone with the fallback?**
   Recommended: yes. Under either answer to question 1 nothing remembers a uid.
   The alternative: keep it open until proven. Task 2 adds a test that signs out and back in as the same uid after a refused meta read and asserts a new subscription reads the doc again (the key bump at `useFirestoreCatalogSource.ts:60-65`), and the item closes when that test is green.
3. **Should a registry answer that came from the bundled list be kept for the life of the page?** (4.3)
   Recommended: no. Cache only an answer read from the doc; when the read fails, return `FALLBACK` for that call and read again on the next. It is about five lines and one test.
   The alternative: leave it. The bundled list matches Eric's registry today, so the two differ only after he adds an option, and a reload fixes it.
4. **The list that empties for one round trip on a mid-session fallback (4.4): close it as gone with the fallback?**
   Recommended: yes.
   The alternative: keep it open until proven. Task 2 adds a test that a meta listener error in mid-session leaves the shown rows the same array, and the item closes when that test is green.
5. **Does lane 5 drop `@tanstack/react-query`?** (4.5)
   Recommended: not in lane 5. It has nothing to do with Fly, it touches twelve test files, and the invalidation it removes is already a no-op. File it as its own small Web PR.
   The alternative: fold it into task 2, which makes that PR about a third larger.
6. **How does the mocked e2e path live on?** (section 5)
   Recommended: **A**, the route hook kept inside `frontend/src/e2e/` and chosen by `IS_E2E`. No spec changes, and the 42 specs behave exactly as today.
   The alternative: **B**, a seam at the subscriber. Under e2e, `subscribeFirestoreCatalog` (`frontend/src/services/firestoreCatalogSource.ts:36`) is replaced by a function that fetches the mocked route once and hands its rows and providers to the same handlers. `useApiCatalogSource` is deleted outright and e2e runs the real Firestore hook and its status rules. It is the cleaner end state and the riskier change: every spec that expects the catalog at once now passes through the snapshot timing and the five-second grace (`firestoreCatalogLogic.ts:46`), and a mock with no `providers` takes the path of question 1.
7. **Does `/api/v2/catalog` leave before lane 3 or with it?**
   Recommended: **with it** (task 5). The workflow's smoke curls the route after every deploy (`update-catalog.yml:167-197`); it is today the only check that the rows are there and that no title is doubled. The sync tool's read-back replaces it, and that arrives with lane 3.
   The alternative: delete the route in task 4 and, in the same change, shrink the smoke to a `curl` of `https://www.musicforge.org/api/health?db=1` in both copies. The route goes weeks sooner, and until lane 3 no run checks for doubled titles.
8. **When the route goes, do its Python mapper and sort key go too?**
   Recommended: yes. Delete `catalog_row_from_published_song`, `_sort_key_title`, `tests/test_sort_key_title.py` and the route cases of `tests/test_catalog_row_contract.py`. Keep `tests/fixtures/catalog-row-contract.json` (the web's `catalogRowLogic.test.ts` reads it) and move `FixtureCoversTheConverter` (`test_catalog_row_contract.py:54-61`), which checks the fixture against what the sync writes, into `tests/test_catalog_sync.py`. The browser's `routeTitleSortKey` is then the only implementation and the fixture's `titleOrder` its only pin. This assumes answer A to question 12; under its answer B the mapper moves to the tools and only the sort key goes.
   The alternative: keep `_sort_key_title` and its test file as the written reference for the order, with no runtime caller. That is dead code kept on purpose.
9. **Is the calendar enough for P1, counted from the flip, or does the access log have to be clean first?**
   Recommended: count from the flip and lane 4 for what does not wait on lane 3, and require a clean log (P2) before task 1 merges (the zip lines) and before task 4, because it costs one command. A tab older than the flip that loses the route shows the "cached" notice until reloaded (spec section 5).
   The alternative: go by the date alone, which `CLAUDE.md` already does ("Lane 5 may start from 11-20"); task 1 then merges unseen, and anyone the bucket fails for gets the file picker. Or read the spec's table strictly and start nothing until a week after lane 3.
10. **How is Eric's copy of `update-catalog.yml` changed in task 5?** (3.3)
   Recommended: replace his file with ours, after reading his main and confirming ours holds every step his has. Our header says ours is the file "meant to be COPIED" (`.github/workflows/update-catalog.yml:1`), and at the pin the two differ by whole steps, so a patch of line ranges cannot be trusted.
   The alternative: delete only the smoke step from his file as it stands on his main. It is the smallest change to a repo that is his, and it leaves the two copies as far apart as they are.
11. **A backend merge is a deploy at a time nobody picks. Who makes the deploy happen, and when?** The catalog workflow runs on every push to `Wrappers/`, `Core/` or `Include/` in Eric's repo (`update-catalog.yml:16-21`), checks out musicforge's default branch (`:48-53`, no `ref`) and runs `flyctl deploy` (`:159-165`). So whatever is on main goes live with Eric's next chart push, whichever answer is given here, and every "waits on" gate of tasks 4, 5 and 6 must hold **before the merge**. What is left to choose is how the deploy is made to happen at a known time.
   Recommended: Nico runs Eric's workflow by hand right after each backend merge, every time, so the deploy is watched and not left to the next chart push. The image bakes `lilypond-data/Wrappers/options.json` from the checkout (`Dockerfile:90-91`), the laptop's submodule pin is stale, and until task 6 each boot writes that registry into `catalogMeta/current` (`app.py:4207-4209`), which every browser now reads. `CLAUDE.md` (Env) already says so for a deploy where the catalog matters.
   The alternative: `fly deploy` from the laptop right after the merge, as the spec's rollout table says, after updating the submodule to Eric's main by hand. It needs no run in his repo, and one forgotten update publishes an old registry to everyone. Under either answer the gates hold before the merge.
12. **Which mapper do the tools use once the route is gone?** (task 3; it sets what question 8 can delete)
   The six tools read rows in the route's names: `title`, `song_id`, `available_params`, `format`, `chart_content` (`audit_orphaned_params.py:157-161`, `ingest_chord_docx.py:327`, `repair_setlist_item_titles.py:123`, `strip_barstock_octave_offsets.py:79-82`, `:96-101`). They build dictionaries and sets; none needs the route's order (**unchecked** beyond those lines: `strip_barstock_octave_offsets.py:101` keeps the first of two rows with one title, which no order rule protects today either). Whichever answer, the helper reads only docs whose `audiences` contains `public`, the route's filter (`app.py:1223-1224`), so a tool never sees a doc the catalog did not serve.
   Recommended: **A**, a new small reader in `tools/` that returns just those five fields under those names, with its own test, and no sort. `catalog_row_from_published_song`, `_sort_key_title` and the Python side of the contract test are then deleted as question 8 recommends.
   The alternative: **B**, move `catalog_row_from_published_song` out of `app.py` into the tools' helper and keep `RowMapping` (`tests/test_catalog_row_contract.py:37-41`) pointed at it. The tools then get exactly the rows the route served, defaults and all, and the Python mapper lives on with two implementations to keep in step.
13. **What does the fresh-device fill do when the public bucket fails, now that no signed route stands behind it and it has no picker?** (task 1)
   The fill runs only with the switch on, Drive connected and a release held on the profile (`frontend/src/utils/includeFillLogic.ts:70`). A failed download rejects at `includeFillLogic.ts:290` and is caught at `useIncludeFill.ts:83-89`: one `console.info` line, `[import] fill skipped: <reason>` (`frontend/src/utils/importCrumbLogic.ts:67-70`), no marker written, and no second try in that app load. The Drive sync then fetches the scores one by one (`includeFillLogic.ts:273-274`). **Unchecked:** whether a device whose fill never succeeds gets the Include set another way. The fill writes it at `includeFillLogic.ts:301`; the other two writers are the bundle import (`frontend/src/utils/bundleImport.ts:236`) and the device library pass (`frontend/src/utils/deviceLibraryPass.ts:55`), and when each runs for such a device was not traced.
   Recommended: what it does today on a failure, plus one report. Task 1 adds one `reportHandledError` (`frontend/src/services/errorCapture.ts:416`) beside the skipped line, so a bucket that fails for real people shows in `clientErrors`. No new reader-facing copy. The cost: a device that cannot reach the bucket fills slowly from Drive on every load until the bucket answers.
   The alternative: tell the person. After a failed fill, Settings offers the held release with its Download link and picker, so there is a way through that does not need the bucket. That is new copy and a new state for the offer. **Unchecked:** what the offer shows today for a release the profile already holds.

---

## 7. The order of work

One PR per task. **A backend merge is itself a deploy, at a time nobody picks**: Eric's next chart push builds and deploys musicforge main (question 11). So for tasks 4, 5 and 6 every entry under "Waits on" is a condition of the **merge**. The command that makes the deploy happen at once, for Nico, right after the merge:

================

📋 **COPY THE BELOW** (builds the catalog and deploys the backend from main, under the recommended answer to question 11):

```
gh workflow run "Update MusicForge Catalog" -R neonscribe/lilypond-lead-sheets
```

================

**Web before Backend, every time.** For each of the three live routes the deployed frontend is the caller, so the frontend stops calling first and the backend deletes after P2 reads clean. The reverse order would have a deployed frontend calling a route that is gone: the zip fallback would end at the file picker, and a session in the silent fallback would lose its catalog. `/api/v2/songs` has no caller in any build since 2026-11-12, so it has no pair.

| # | Task | Platform | Waits on | Test gate | Deploy |
|---|---|---|---|---|---|
| 1 | The release zip without the signed route: delete the fallback (`releaseDownload.ts:30-40`), `api.getReleaseZipUrl`, the two messages, the comment at `LibraryOfferFlow.tsx:102`. What a bucket failure then does, by mount site: **the import offer** (`LibraryOfferFlow.tsx:100-107`) shows "Couldn't download it here. Download it, then choose the file." (`libraryUpdatesCopy.ts:30`) and the file picker, as today when both sources fail; **the fresh-device fill** (`useIncludeFill.ts:76-89`) has no picker: it logs one skipped line (`:88`) and does not try again until the next app load (`:60-61`, `:73-74`), so that device's mirror fills from Drive or not at all. Whether that is enough is question 13. Today the signed route saves both from a bucket failure | **Web** | The PR can be written today. The merge waits on P2 showing no `/api/v2/library/releases/…/zip` line (question 9) and on question 13 | `npm test`, `npm run lint`, `npm run build` in `frontend/`; `releaseDownload.test.ts` rewritten first to expect no second request; and one case at each mount site with the download rejecting: `LibraryOfferFlow.test.tsx` (its case at `:81` already rejects; assert the picker and the copy) and `useIncludeFill.test.tsx` (the skipped line, no retry on a re-list, no marker written, and whatever question 13 adds) | Vercel on merge |
| 2 | The catalog and the registry without the route: sections 3.4 and 5 | **Web** | Questions 1, 2, 3, 4 and 6. **Before the merge:** P2 shows no browser line on `/api/v2/catalog` dated after the flip (such a line may be a session living on the fallback this task removes), and Nico has looked at https://console.firebase.google.com/project/jazz-picker/firestore/data/~2FcatalogMeta~2Fcurrent and seen `providers` (each with an `includeVersion`) and `chartOptionsRegistry` | The same three, plus the whole Playwright suite with no spec edits, plus `npm run test:emulator` | Vercel on merge |
| 3 | The four Python tools read `publishedSongs` with admin credentials, through one shared helper that keeps the route's `audiences` contains `public` filter and maps as question 12 rules; `tools/generate_alignment_gallery.py:56-63`, `:850` and `:958` follow whatever `ingest_chord_docx.py` now exports; `readability-sweep.mjs` picks its two songs from the Cache API copy it already reads (`:54-57`) or the rendered list; `seed_staging_barstock.py:46`, `:323` reworded | **Backend** (tools) | Question 12; no log read. **Can start today** once it is answered | The four tools' tests (section 3.6). Three are in `ci.yml` (`:321`, `:322`, `:333`); `tools/test_audit_orphaned_params.py` is not, so it is run by hand, as is one dry run of the gallery tool, which has no test | None |
| 4 | Delete the zip route, `/api/v2/songs`, the registry route, `MAX_LIMIT`, `check_etag`, the `songs_v2` index line, the `_FALLBACK_CHART_OPTIONS_REGISTRY` re-import (its two test uses repointed, 3.5); tests per 3.5; `ci.yml:341`; docs per 3.7 | **Backend** | **Before the merge:** tasks 1 and 2 deployed; P2 clean for those three routes; question 9 | The backend job in `ci.yml`. `git grep` for `library/releases` and for the bare `/api/v2/songs` route finds only docs and e2e mocks. For `chart-options-registry` it also finds, under answer A to question 6, the e2e-only `ENDPOINT` and `fromRoute` kept in `chartOptionsRegistry.ts` and the four spec mocks: that is expected, and the gate is that no path reachable when `IS_E2E` is false fetches it. Under answer B it finds docs and e2e mocks only | Eric's next chart push or Nico's manual run, whichever comes first (question 11) |
| 5 | Delete `get_catalog` and what question 8 rules; the smoke in both copies of `update-catalog.yml`; rewrite `TimeoutBecomesA504`; the route cases in three test files; docs | **Backend**, and Eric's repo | **Before the merge:** task 3 merged; lane 3 green twice (P4), unless question 7 is answered the other way; P2 clean for `/api/v2/catalog` apart from `curl/` | The backend job; `tools/test_update_catalog_workflow.py`; one manual run of the workflow, green | Eric's next chart push or Nico's manual run, whichever comes first (question 11). His copy changes first (question 10), or his next run deploys the merge and then fails on the smoke |
| 6 | Delete the boot sync: the two wrappers, the two calls in `validate_startup`, the `app.py:68` import, `_enrich_registry` from `:66`; the test classes of 3.5; `STARTUP_ONLY`; `docs/architecture.md:18` | **Backend** | **Before the merge:** lane 3 green twice (P4) | The backend job; then a catalog run whose sync step writes and whose Fly boot prints no sync line | Eric's next chart push or Nico's manual run, whichever comes first (question 11) |
| 7 | Drop the second zip copy from `publish-bundle.yml` (Eric's repo and `tools/infra/publish-bundle.yml`), with `tools/test_publish_bundle_workflow.py`; then Nico deletes the objects under `s3://musicforge-pdfs/bundles/` | **Backend** (workflow, AWS) | Task 4 deployed | That test; one bundle run, green, with one copy line in its log | None of ours. The S3 delete is the four steps below, in order, never the last one alone |

Tasks 1, 2 and 3 can be written side by side. Task 6 does not depend on task 5; either order works once lane 3 is green.

**Smokes, written out in each task's PR body** (full URL, steps, pass and fail). The shape of each: task 1, the lane 4 import smoke of spec 6.2 with one request to `musicforge-bundles.s3.amazonaws.com` and none to `/api/v2/library/releases`; task 2, spec 6.2 steps 1, 2 and 5 on https://www.musicforge.org/browse; tasks 4 and 5, the P2 command an hour after the deploy, expecting 404 lines only from stale tabs; task 6, a chart push by Eric that shows in an open Browse with no reload.

**Task 7's S3 delete has no safe default.** None of these commands was run (no AWS access), and whether Nico's credentials may list both buckets is **unchecked** (the workflow's role cannot list, `update-catalog.yml:111`). Step 1 lists the old copies. Step 2 lists the release zips in the public bucket. **Go on only if every tag in step 1 is in step 2.** Step 3 prints what would be deleted and deletes nothing. Step 4 deletes.

================

📋 **COPY THE BELOW** (step 1, reads only: the old copies):

```
aws s3 ls s3://musicforge-pdfs/bundles/
```

================

================

📋 **COPY THE BELOW** (step 2, reads only: the same tags in the public bucket):

```
aws s3 ls s3://musicforge-bundles/ | grep -E 'bundle-[0-9]+[.]musicforge[.]zip'
```

================

================

📋 **COPY THE BELOW** (step 3, a dry run: prints each object, deletes nothing):

```
aws s3 rm s3://musicforge-pdfs/bundles/ --recursive --dryrun
```

================

**Pass for step 3:** every printed line starts `(dryrun) delete: s3://musicforge-pdfs/bundles/` and ends `.musicforge.zip`, and the count equals step 1's. **Stop** on any other key.

================

📋 **COPY THE BELOW** (step 4, deletes the old copies; only after steps 1 to 3 pass):

```
aws s3 rm s3://musicforge-pdfs/bundles/ --recursive
```

================

---

## 8. The way back, after each task

| After | The way back |
|---|---|
| Task 1 | Revert its PR; Vercel deploys the revert. Works only while the route still exists (before task 4) |
| Task 2 | Revert its PR; Vercel deploys the revert. "The route answers" holds for the catalog only, until task 5. The registry route goes in task 4. A task 2 reverted after that still reads the registry from the meta doc first on the default `firestore` setting (`chartOptionsRegistry.ts:90`); only when that read fails, or on the `api` setting, does it ask the route, find none, and show the bundled `FALLBACK` list (`:24-64`, `:68-76`), not Eric's registry, unless task 4 is reverted and deployed as well. This replaces the lane 2 way back (the one-line flip, or the Vercel variable), which stops existing with this task: `CLAUDE.md` "The way back until lane 5 is reverting #946" becomes false here |
| Task 3 | Revert its PR. No deploy |
| Task 4 | Revert its PR, merge, deploy (question 11). To bring the zip fallback back as well, revert task 1 too; the old copies in `musicforge-pdfs/bundles/` must still be there, so task 7's S3 delete comes last |
| Task 5 | Revert its PR, merge, restore the smoke in Eric's copy, deploy (question 11). The web cannot use the route again without also reverting task 2 |
| Task 6 | Revert its PR, merge, deploy (question 11). The boot sync then finds the hash the workflow already wrote and skips (`catalog_sync.py`, the completion marker; spec 3.1) |
| Task 7 | Revert the workflow change. Deleted S3 objects are restored with `aws s3 cp` from the public bucket, which holds the same zips (spec 4.4 item 4, the backfill: **unchecked** that it ran for every tag) |

After task 5 there is no quick way back to a server catalog: it is two reverts and two deploys. That is the point at which slice 1 is final.

---

## 9. What is not in lane 5

1. **Task 4.4, the render routes**: `/api/v2/generate`, `/api/v2/cached-keys`, `/api/v2/songs/<title>/cached`, `/api/v2/render/lilypond`, `/generated/<file>`, and with them `init_catalog_db`, `add_cache_headers`, the Core and Include download, `restore_custom_sources`, the two registry files in the image, `load_chart_options_registry` and `registry_toggle_params` in `app.py`, and the "Deploy to Fly" step of the workflow (`update-catalog.yml:159-165`).
2. **The move to Cloud Run** and everything that rides with it (`docs/decisions.md` 2026-11-12): telemetry, client errors, bands, SongForge save and unpublish, Drive authorization, admin, the readiness gate, the `/api` rewrite (`frontend/vercel.json:9`), the dev proxy, the three `Fly-Client-IP` reads (`app.py:710`, `:894`, `:4025`), the two tools' default base.
3. **`catalog.db` itself**, its upload to S3, and `db.search_songs` and `db.get_all_songs` in `db.py`, which the sync and `test_catalog.py` still use.
4. **The `publishedSongs` read rule** (spec 2.2, given up item 4) and `mergeCatalog`'s sort (lane 2 plan, open question 1).
5. **Staging**: its backend stays stale and its catalog is synced by hand.
6. **`@tanstack/react-query`**, as recommended in question 5.
7. **Lane 3 itself**: adding `check-google-signin.yml` to Eric's repo, merging #929, and writing the sync step.
