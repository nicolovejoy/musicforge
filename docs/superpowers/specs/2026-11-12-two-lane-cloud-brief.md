# Two-lane cloud brief, 2026-11-12

One cloud session acts as controller and runs two lanes as subagents. Nico is not available for questions, so every ruling is made here. Where a ruling turns out wrong against the code, the lane decides, carries on, and records the deviation under "Rulings made" in its PR body.

Paths below were checked on main at `de8e9064`. Line numbers taken from `docs/superpowers/specs/2026-11-10-retire-fly-design.md` were read at `768501c0` and have moved: grep before relying on any of them.

Meanwhile, on the laptop, retire-Fly lane 2 (Web) is being built from `docs/superpowers/plans/2026-11-12-retire-fly-lane-2-web.md`. It owns `frontend/`. Neither lane here touches `frontend/`.

## Background both lanes need

The Fly backend is being retired (issue #913, spec `docs/superpowers/specs/2026-11-10-retire-fly-design.md`). Slice 1 moves the catalog and the release zip off the server. Ruled 2026-11-12 (`docs/decisions.md`, top entry): the routes that must stay on a server move in one step, as the remaining Flask app in one scale-to-zero container on Google Cloud Run in the Firestore project, behind the same `/api` rewrite, with no client change. Read the spec's Summary, section 1 (inventory), section 8 and question 4 before starting.

## Controller

1. `git fetch --unshallow` if the clone is shallow. Read `CLAUDE.md` in full.
2. Dispatch both lanes at once as general-purpose subagents (not forks: a fork cannot spawn a reviewer). Each lane gets its own git worktree and its own branch cut from `origin/main`.
3. When a lane reports done, dispatch one read-only reviewer on its branch. Give the reviewer the diff and the lane's section of this brief, not the lane's own summary. For lane 1 the reviewer's job is a fact check: every file:line citation in the document is opened and read, and the reviewer is asked to challenge the design itself. Blocking and Important findings go back to the lane.
4. Each lane ends in a PR. **No merges.**
5. Watch CI on each PR to green. A red check is the lane's to fix.
6. Final report: one short paragraph per lane with the PR URL in full, what was built, deviations from this brief, and anything Nico must do.

Rules for every lane:

- Never `cd dir && cmd`. Absolute paths and `git -C`. One plain command per Bash call inside a worktree.
- Nothing under `frontend/`, nothing under `MusicForge/`, no edit to `CLAUDE.md`, no edit to `firestore.rules`.
- Anything found changed inside `lilypond-data` is discarded, never committed.
- No secrets, no prod or staging reads or writes, no deploys, no `fly`, `gcloud` or `vercel` command that changes anything. The cloud session has no Google or AWS credentials; do not try to obtain any.
- PR bodies are written in Nico's voice (no assistant first person), carry a "Rulings made" section, and end with what Nico does next: full URLs, steps in order, pass and fail.
- The iOS app is retired. Do not plan for it or mention it as a platform.

## Lane 1 — Docs: the design for moving the remaining backend to Cloud Run

Branch `docs/cloud-run-design`. PR title starts with `Docs:`. Output is one file, `docs/superpowers/specs/2026-11-12-cloud-run-design.md`, marked DRAFT 1, plus one line for it in the Docs list convention (do not edit `CLAUDE.md`; put the proposed Docs line in the PR body for Nico to paste).

This is design only. Nothing is built, no image is run, no Google project is read. Every statement about the code cites file:line on the lane's base commit, named at the top of the document. A fact that could not be checked says so in the sentence. Write for a reader on a phone: a summary of under 300 words first that says what moves, what it costs, and the questions for Nico; detail after.

Files to read first (all exist on main): `app.py`, `drive_oauth.py`, `band_ops.py`, `catalog_sync.py`, `gunicorn.conf.py`, `Dockerfile`, `fly.toml`, `fly.staging.toml`, `requirements.txt`, `frontend/vercel.json` (read only; the `/api` rewrite is at line 9 and points at `https://musicforge.fly.dev`), `frontend/scripts/vercel-build.mjs` and `frontend/scripts/backend-readiness-manifest.mjs` (read only), `docs/backend-readiness-gate.md`, `docs/drive-server-oauth.md`, `.github/workflows/update-catalog.yml`, `.github/workflows/ci.yml`, `docs/superpowers/plans/2026-11-04-render-on-device.md` (Task 4.4).

The document answers, in this order:

1. **What is in the container.** The route list after slice 1's deletions (spec section 7) and after Task 4.4, taken from `app.py` and `drive_oauth.py` as they are today, each route marked stays / goes with slice 1 / goes with Task 4.4. Which Python dependencies and which Dockerfile layers (LilyPond, fonts, WeasyPrint and its system libraries, the `lilypond-data` submodule files) are still needed by what stays.
2. **Order against Task 4.4.** Two orderings, compared plainly with a recommendation: (a) move after Task 4.4, slim image; (b) move the whole app now, LilyPond included, so Fly is off before render on device reaches everyone. For (b), state what Cloud Run would need (memory, CPU, request timeout, concurrency, the compile semaphore, cold start with the large image, where the downloaded Core and Include files and the generated PDFs live on an instance with no persistent disk) from what the code does today, with citations. Do not guess numbers the code or `fly.toml` does not give; say "to measure".
3. **Configuration and secrets.** Every environment variable the app reads (grep `os.environ` and `os.getenv` across the root `*.py` files), by name only, each marked secret or plain, required or optional, and what replaces it on Cloud Run (Secret Manager, a plain variable, or the service's own identity). The Firestore credential: how the app builds it today and what changes when the service identity is used. AWS access from Google for S3 (what still reads or writes S3 once slice 1 and Task 4.4 are done; if nothing does, say so and name what is left to delete).
4. **What assumes Fly.** `Fly-Client-IP` is read at three places in `app.py` (lines 709, 893 and 3967 at `de8e9064`); say what header Cloud Run supplies behind the Vercel rewrite and whether the per-IP rate limit still sees the real client. Any in-memory state that breaks when instances scale to zero or to more than one (rate limiter, caches, the boot sync's claim, anything Groove Sync keeps in memory); cite each. `gunicorn.conf.py` settings that are Fly-specific (`TCP_USER_TIMEOUT`, worker and thread counts) and what they become. Health checks. The catalog workflow's deploy step and its smoke.
5. **Same origin.** Confirm from the code that the browser reaches the backend only through the `/api` rewrite, and list every place that names `musicforge.fly.dev` or `musicforge-staging-api.fly.dev` directly (grep the whole repo outside `MusicForge/`; `tools/set_render_switch.py:30` and `tools/admin_unpublish.py:37` are two). State what the Drive authorization flow requires of the host (cookie, redirect URI registered with Google, session key).
6. **Staging.** The same move for the staging app, and how `https://preview.musicforge.org` is pointed at it.
7. **Rollout and rollback.** Both backends side by side: deploy to Cloud Run, test it directly, flip the rewrite, watch, then scale Fly to zero for a week, then destroy. Rollback is one step and the document names it. How deploys happen afterwards (a workflow, or a command Nico runs) and what replaces `fly deploy` in `CLAUDE.md` and the catalog workflow.
8. **Cost.** What Fly's machine size is today (`fly.toml`), and what on Cloud Run is billed. No invented prices: cite a public pricing page by full URL if one was read, otherwise say the figure is owed.
9. **Lanes.** The build cut into lanes of about one SDD session each, with what Nico must do by hand in each (console steps, commands to paste) and what can be built and tested without him.
10. **Questions for Nico.** Numbered, each with a recommendation and the consequence of the other answer. Decision questions only; nothing he must recall.

Gates: none run code. The reviewer's fact check is the gate.

## Lane 2 — Backend: four tools read the catalog from Firestore, not from the HTTP route

Branch `backend/tools-read-firestore-catalog`. PR title starts with `Backend:`.

**Why.** Slice 1 deletes `/api/v2/catalog` a week after the web flip (spec section 7, "Tools, before the catalog route is deleted"). Four Python tools fetch that route today:

- `tools/audit_orphaned_params.py` (`CATALOG_URL`, line 100)
- `tools/ingest_chord_docx.py` (`DEFAULT_CATALOG_URL`, line 82)
- `tools/repair_setlist_item_titles.py` (`DEFAULT_CATALOG_URL`, line 37)
- `tools/strip_barstock_octave_offsets.py` (`DEFAULT_CATALOG_URL`, line 50)

`tools/smoke/readability-sweep.mjs` also waits on that route (line 50). It is **not** in this lane: its replacement depends on the web lane being built on the laptop.

**Rulings.**

1. One shared helper module under `tools/` (name is the lane's choice) reads the public catalog rows from Firestore `publishedSongs` with the Admin SDK and returns them in the shape each tool consumes today. Read `get_catalog` in `app.py` (the handler for `/api/v2/catalog`) to learn exactly which documents the route returns and how it maps a document to a row (filters, field renames, key spelling, sort). The helper reproduces that mapping for the fields the four tools actually use, and a test pins it against the route's mapping so the two cannot drift while both exist. If the mapping lives in a function that can be imported without importing `app.py` (importing `app.py` runs `validate_startup()`), import it; if not, do not refactor `app.py` in this lane, copy the minimum and say so in "Rulings made".
2. Credentials and project selection follow `tools/sync_catalog.py`, which already reads Firestore with Application Default Credentials and takes `--project`. Read it and match its flags, its default project and its error message when credentials are missing.
3. Each tool's existing URL flag: keep it working for one release as an explicit override (a tool given a URL fetches it as today), and make Firestore the default. Each tool's `--help` says so.
4. No tool's write behaviour changes. A tool that was a dry run by default stays one. No new write path is added.
5. Tests use the repo's Firestore double, `fake_firestore.py` at the repo root. It is lenient where the real SDK raises, so do not treat a pass there as proof of a query's validity: keep the read to a plain collection read with at most one equality filter, the same query `get_catalog` or `catalog_sync.py` already runs in production code, and cite that line in the PR body.
6. Existing tests for the four tools keep passing. Find them (`tools/test_*.py` and root `test_*.py` that import these modules) and run them before and after.

**Gates.** There is no `.venv`; use the system `python3`. Do not run bare `pytest` (several suites are known red on unmodified main and are listed in `CLAUDE.md` under "Pre-existing test failures"). Run the test files for the four tools and the new helper by name, plus every backend test file `ci.yml` runs in its "Run backend unit tests" step if the lane touched anything they import. If CI does not already run the new test file, add it to that step's list.

**PR body ends with** one dry-run command per tool for Nico to run on the laptop against prod (read-only, Application Default Credentials are set up there), each on one line with no backslash and no angle-bracket placeholder, with what a pass looks like. The lane cannot run these; say so, and say which parts were checked with `--help` and tests only.
