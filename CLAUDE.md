# MusicForge Project Instructions

## Overview

MusicForge is a web app for browsing/playing songs (PDF viewer), editing setlists, writing chord charts (SongForge), and Groove Sync lead/follow: a React frontend in `frontend/` and a Python backend. That is the whole product.

## Platform Scope

- **All work is Web and Backend. The iOS app is retired** (Nico, 2026-11-12: "we are only building a web app. iOS is dead and gone"). Do not plan, propose, estimate, test or release anything for iOS, do not list it as a platform, and never file `ios-parity` issues.
- Web = React frontend (`frontend/`); Backend = the Python service. "Both" means Web + Backend. State **Web**, **Backend**, or **Both** when proposing plans, summarizing changes, or writing commits.
- The SwiftUI code was deleted on 2026-11-12 (last commit with it: `50ab5da7`).

## Deployment

- **Frontend:** auto-deploys on push to main (Vercel).
- **Backend:** `fly deploy`; when the catalog matters, through Eric's Update MusicForge Catalog workflow (see Env).
- **Preview:** https://preview.musicforge.org is the one stable preview host, and Google sign-in works there. It is a Vercel custom domain pinned to a git branch (which one: Active work), so every push to that branch updates it. Repoint it with `vercel api -X PATCH "/v9/projects/prj_LcLE4ARpN3p8HRFtTb3iXzztfsYw/domains/preview.musicforge.org?teamId=team_7gdEQHM9IVq1laZKkNPOGOws" -f gitBranch=BRANCH` (Nico runs it; `-f`, not `-d`, which is debug).
- **Preview runs on staging.** Every Vercel Preview build uses the staging Firebase project (`musicforge-staging`, https://console.firebase.google.com/project/musicforge-staging/authentication/settings) and the staging backend (`musicforge-staging-api.fly.dev`). A preview sign-in is a new, empty staging user even with the same email. Per-PR `*.vercel.app` URLs cannot sign in (Firebase has no wildcard domains): smoke on the preview host.
- **Staging is kept by hand.** Rules: `npx firebase-tools deploy --only firestore:rules,firestore:indexes --project musicforge-staging`, from the branch under test. They are not deployed today, so preview shows the consent gate on every load. The staging backend is stale until someone runs `fly deploy -c fly.staging.toml`: chart viewing and Firestore features work on preview, newer backend routes and Drive connect (401) do not. Staging `publishedSongs` holds what the catalog sync writes (`tools/sync_catalog.py --project musicforge-staging --apply`) plus what `tools/seed_staging_barstock.py` copies from prod (dry run by default, `--apply` writes, `--fixtures` seeds the three e2e charts; #671).
- The PDF bucket `musicforge-pdfs` lists the preview host and `localhost:5180` in its CORS origins. A new preview host needs the same, or charts fail with "Failed to fetch".

## Command Execution

- Execute commands directly from the current directory.
- **Never `cd <dir> && <cmd>` in Bash.** Use absolute paths and `git -C <dir>`. Auto mode's classifier cannot resolve a relative path after `cd`, and with the `Read(**/.env)` deny rules it escalates every such compound to a manual prompt. Subagent briefs must say "file tools only, absolute paths, no cd in Bash".
- **Edits inside `lilypond-data` are scratch: always discard them** (Nico, 2026-09-29). The submodule is Eric's repo and his repo is the source of truth. Uncommitted edits or untracked files found there are discarded without asking (`git -C lilypond-data checkout -- .`, `git -C lilypond-data clean -fd`) and never committed.

## Testing

`npm test` (or `npm test:watch`, `npm test:coverage`), run from `frontend/`. Extract-and-test pattern: pure logic in `*Logic.ts`/`*Helpers.ts` files, components are thin shells. See `metronomeReducer.ts` and `grooveSyncReducer.ts`.

## Design Decisions

- **Bytes live with the user, pointers live with us** (ruled 2026-09-17, reviewed by Eric on #551). Charts stay in each holder's Drive and never touch our server; setlists and bands stay in Firestore. A setlist belongs to one person and is shared read-only: only the owner edits, others copy, or the owner transfers (shipped 2026-09-27, #578). No shared Drive folders. A book is a setlist. Setlist items point at a chart id plus content hash, resolved to each person's own copy. Sharing a user-held chart is a bundle file sent by hand (#555 holds the in-app route; `drive.file` blocks a recipient from reading a shared file). Bundles with LilyPond source and the chart registry are not built. `docs/superpowers/specs/2026-09-16-bands-setlists-problem-statement.md`, `docs/decisions.md` 2026-09-17.
- **Song identity = title string**, across catalog, setlists, interchange and Groove Sync. Under review since 2026-09-09; the code is already songID-first with title fallback in most places.
- **SongForge flow: Edit -> Preview -> Publish.** Drafts in Firestore, PDF via WeasyPrint, published to Firestore `publishedSongs`.
- **Firestore is the single runtime source of truth for all songs** (`publishedSongs`). catalog.db is a build artifact synced to Firestore.
- **Four song formats** (`format_registry.py`): `standard` (LilyPond, Eric's repo), `custom` (LilyPond, user-authored), `barstock` (BarStock chord charts), `pdf-upload` (a static PDF in the user's Google Drive; `docs/user-held-data.md`).
- **Chart format headers**: Title, Author, Key, Tempo, Time. Author is pre-filled from the user profile.
- **The PDF viewer and the BarStock viewer share UX patterns** (menus, modals, gestures, auto-hide). A plan that touches one considers the other.
- **Chrome over a chart stays translucent** (Nico, 2026-09-18). Any toolbar, menu or overlay floating over sheet music stays see-through enough that the music is somewhat readable through it. A contrast failure on chart chrome is fixed in the **foreground** (label, border, ring), never by deepening the backdrop (ruled on #568). Exception since 2026-10-30: drop-down menus off a viewer toolbar are near-opaque (`VIEWER_MENU_SURFACE`). Does not govern `bg-chrome` (`TopNav`, the `SetlistViewer` sticky header, `SpinOverlay`), which never sits over a chart.
- **Naming: two chart surfaces, two names** (revised 2026-09-29; the rule turns on data, not location).
  - **"Chart Options"** is the one per-song modal for every chart type, opened from the viewer's key chip (`ChartOptionsModal.tsx`; `PDFViewer.tsx` owns the button with that exact accessible name, and six e2e specs select it by exact match). Its first section holds the rendition (key, octave, voicings, lyrics language, tempo), which is shared: stored on setlist items, sent through Groove Sync. Its second section, **"Your view"**, holds personal settings judged by looking at the chart (BarStock barlines and text size, the note-names toggle).
  - **"Chart Viewing Options"** is the Settings sheet (`ChartOptionsSheet.tsx`): personal, always-on presentation prefs, plus Appearance.
  - The invariant: nothing in "Your view" or in the Settings sheet ever enters a `ChartRendition` or leaves the account. Layout and Hide lyrics exist on both surfaces (#987): the Settings sheet holds the preference, Chart Options holds the explicit choice on one chart, and only the explicit choice enters a rendition. One exception: while a chart is shared in Groove Sync, followers get the layout the leader's chart is drawn with, stored nowhere.
  - Nothing else may take either accessible name exactly. `ChartRendition` is the internal type name.
- **Naming: chart, score or PDF, setlist or book, bundle** (ruled 2026-09-27). **Chart** is the unit. **Score** (notation our renderer can redraw; say "LilyPond score" or "BarStock score" when it matters) or **PDF** (fixed pages) is what we hold of a chart. **Setlist** is the list; a **book** is a published setlist (the owner issues it as a whole, readers cannot edit) and never a file type, and is not defined by where its source lives. **Bundle** is the only word for the file that travels: one setlist plus, per chart, a score or a PDF. "Package" is retired. The single-file print export is a **book PDF**. `docs/superpowers/specs/2026-09-27-book-bundle-nomenclature.md`.
- **History is a sequential log**: no dedupe-by-title at the data layer.
- **Setlist octave semantic**: a setlist item with no octave override is concert pitch (send 0), not auto-calculate (nil).
- **Chart rendering = Edition + Overlay.** Eric's authored chart (key, octave, language, chords) is the read-only **Edition**, resolved live from the catalog by songID; the owner's per-aspect changes on an item are an **Overlay** of deltas stored on the carrier. No reconcile on a book revision exists or is wanted (ruled 2026-11-20): only the owner changes a setlist's items, and a reader's copy is its own setlist that a revision never reaches; `frontend/src/utils/overlayReconcile.ts` is unused. `ChartRendition` is slated to rename to **`ChartOverlay`**. `docs/edition-overlay-model.md`.

## Active work

The current state (what is next, what is owed, people, the test rig, the environment) is not in this repo. It lives in a private repo, `nicolovejoy/musicforge-ops`, as `~/src/musicforge-ops/STATE.md`, and a git-ignored `CLAUDE.local.md` here loads it into every session:

    @~/src/musicforge-ops/STATE.md

If that file is not in context, say so at the start of the session: clone the ops repo to `~/src/musicforge-ops` and create `CLAUDE.local.md` with the line above. At `/handoff`, rewrite the changed lines of `STATE.md` (its own header says how), then commit and push the ops repo. Nothing about a named tester, a test account or a known security gap is written in this repo; it goes in `STATE.md` or an ops issue. Session history lives in the history DB (`~/.claude/prompt-history.db`, written by `/handoff`); there is no devlog.

## Pre-existing test failures
- `test_catalog_regression` (drift)
- `tests/test_chart_parser.py::TestMeasureNumbers` (3 tests) + `test_bar_count_tracks_chords`
- `tools/test_arial_metrics.py`: two typographic-width assertions, macOS font-metric drift on the laptop
- `frontend/src/hooks/useIncludeStamp.import.test.tsx`: fails on the laptop only (`SubtleCrypto.digest` rejects the buffer); passes on CI

## Docs

All under `docs/`; designs in `superpowers/specs/`, plans with owed steps in `superpowers/plans/`. `archive.md` has one line for every file deleted, with the commit that recovers it.

- **Steering:** `roadmap.md` (DRAFT 8), `decisions.md` (one line per decision; Eric-call outcomes land here), `purpose.md`, `VISION.md`, `issue-tracking-rubric.md`
- **Models:** `user-held-data.md`, `user-held-data-flows.md`, `chart-library-model.md`, `edition-overlay-model.md`, `octave-model.md`, `key-octave-clef.md`, `key-form-canonicalization.md`
- **As built:** `architecture.md`, `data-model.md`, `technical-reference.md`, `system-flows-launch-mvp.md`, `song-formats.md`, `GROOVE_SYNC.md`, `INTERCHANGE_FORMAT.md`, `HISTORY.md`, `universal-search.md`
- **Operations:** `backend-readiness-gate.md`, `drive-server-oauth.md`, `testing/firestore-emulator-rules.md` (`npm run test:emulator`)
- **Research and plans:** `library-end-state.md` (awaiting review), `lilypond-on-device-feasibility.md`, `musicxml-import-feasibility.md`, `capo-charts.md`, `capo-chart-design.md`, `country-book-ingestion.md`, `why-not-chordpro.md`


<!-- SHARED-CONVENTIONS:BEGIN v=5450946fc053 — auto-managed, do not edit here; source: prompt-lab/workflow/claude-md-shared.md (edit + re-sync) -->
## Shared conventions

<!-- These are Nico's cross-repo output rules. They're materialized into each repo's
CLAUDE.md so every agent (local, cloud, headless) sees them as plain text. Source of
truth: prompt-lab/workflow/claude-md-shared.md — edit there and re-sync, never here. -->

- **Clickable URLs.** When pointing at any web destination (dashboard, repo, PR, deploy, settings, docs, localhost), print the full bare URL — `https://example.com` or `http://localhost:8080` — on its own, never just the page's name and never a markdown `[label](url)` link. Nico's terminal auto-linkifies raw `https://` text, so a bare URL is one-click and stays copyable.

- **Number your questions.** Any time you ask Nico more than one question, present them as a numbered list (1., 2., 3.) so he can answer by number with no ambiguity. A single standalone question needs no number.

- **Never ask Nico to recall a past moment.** No "think of the last time X happened", "walk me through the last time…", or any question he can only answer by remembering an event. Look the history up yourself (the prompt-history DB, git, logs, the data), then propose something concrete for him to react to, or ask directly what he wants. This overrides the brainstorming skill's "walk me through the last time" question style (Nico, 2026-11-03).

- **Recaps carry no issue or PR numbers.** Session summaries and recaps written for Nico are plain mental models: lead with the theme or the user-facing change, then what is live, what is in flight, what is owed. No GitHub issue or PR numbers and no commit hashes, unless he is working on that exact item right now; if he needs one to act, give one full URL. Numbers still belong in CLAUDE.md, PR bodies, handoff notes and the session record, where the next agent needs them (Nico, 2026-10-17, from musicforge).

- **Self-contained smoke-test instructions.** When you ask Nico to manually test or verify an app or website, assume zero carried-over context — he should never scroll back or recall a URL/path/credential from earlier. Always include: the exact URL (full `https://…` or `http://localhost:…`, restated even if mentioned above), the precise steps in order, and what a pass vs. fail looks like. Repetition here is a feature, not clutter.

- **UTC at rest, Pacific on display.** Timestamps are stored in UTC, always. A *calendar day* shown to a human is `America/Los_Angeles` — Nico's day, and the clock the work actually happened on. The two rules that follow are the ones that get broken: never form a date bucket with `new Date(…).toISOString().slice(0,10)` (that is UTC, so every chart axis and "today" silently rolls over at 5pm Pacific — it put a phantom tomorrow bar on the Prompt Lab dashboard), and never bucket UTC-stamped rows with a bare `date(col)` in SQL. Use `Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' })` in JS and an explicit zone in SQL/Python. Storage in local time is also wrong — it can't be migrated across a DST boundary without loss.

- **No marker before a copy-paste command block.** Nico's terminal renders markdown bullets (`-`, `*`, `•`) as `●`, which breaks paste into zsh. The line directly above a fenced command block must be a plain-text label ending in a colon — never a bullet, dash, asterisk, or number. For loud copy targets, lead the label with `📋` + bold `COPY THE BELOW`, then a colon, then the block. Bracket anything Nico will paste elsewhere (a prompt for another agent, a multi-line command) with a ruler line of `================` above the label and below the closing fence. Rulers go outside the fence so they aren't copied, each with a blank line before it (a `===` line directly under text renders as a heading).

- **No bare backslash in a copy-paste command block.** A `\` is load-bearing shell syntax that renders invisibly and gets silently dropped somewhere between the markdown render, the clipboard, and zsh. `find … -exec test -e {} \; -delete` arrived in the terminal as `… {} ; -delete`, which zsh split into two commands and reported as `find: -exec: no terminating ";"` plus `command not found: -delete` (2026-09-20). Quote it instead — `';'` is exactly equivalent to `\;` and survives any copy path. For the same reason never break a command across lines with a trailing `\`: write one long line, however wide it wraps.

- **Reader-facing text lives in content or copy files, not inline in components.** Some repos ship French alongside English (selected-projects mirrors the site under `/fr`; ibuild4you has French public pages). There, every new string goes in the repo's strings/copy module or content folder, with its translation, and an English copy edit means updating the French twin too. Elsewhere, keeping text out of components is what makes `/localize` cheap later. Terms and register: `prompt-lab/workflow/localization/fr-glossary.md`.

- **A review another agent must act on goes on the PR.** A review that another agent must act on, or that must outlive the session, is posted as a PR comment (`gh pr comment`), where the next session or agent finds it. Live, in-session reviews between Nico and the agent stay in chat. There is no devlog.md: the history DB is the one session record.

- **Browser testing runs headless.** A headed browser takes focus on Nico's Mac. Run Playwright headless, with Edge (`channel: 'msedge'`) for desktop runs wherever a config picks a browser. Never use `headless: false`, `--headed`, `--debug`, `--ui` or `PWDEBUG` unless Nico asks for it in this session. For a visual check, take a screenshot or record a trace (`trace: 'on-first-retry'` or `'on'`) instead of opening a window. The Claude-in-Chrome extension is the one thing that drives Nico's real Chrome, on purpose.

- **WebKit test runs record no frames on a Mac.** While the display is asleep, macOS WindowServer keeps every captured window buffer until a display wakes, and at 65,536 it aborts and ends the login session (2026-11-09; https://github.com/microsoft/playwright/issues/43066). Playwright's WebKit trace screenshots and video capture 25 times a second. In any config with a WebKit project, set `screenshots: false` on the trace for local runs (`trace: { mode: 'retain-on-failure', screenshots: false }`, any mode) and leave video off; CI on Linux may keep them. With that set, `--trace on` stays safe. Plain `page.screenshot` is fine, and Edge and Chromium are unaffected. Do not use `caffeinate -d` for this: it cannot wake a sleeping display and has no time limit around a command. Healthy reading: `ioclasscount IOSurface` between 400 and 900.
<!-- SHARED-CONVENTIONS:END -->
