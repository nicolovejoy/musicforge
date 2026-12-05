# MusicForge Project Instructions

MusicForge is a web app: browse and play charts (PDF viewer), build setlists, write chord charts (SongForge), lead and follow with Groove Sync.

## Platform

- **Web** is the React app in `frontend/` (Vercel). **Backend** is the Python service (Fly). "Both" means Web + Backend. Say which in plans, summaries and commits.
- **iOS is retired** (2026-11-12). Never plan, test or list it; never file `ios-parity` issues.

## Deployment

- **Frontend:** auto-deploys on push to main.
- **Backend:** `fly deploy`; when the catalog matters, Eric's Update MusicForge Catalog workflow (STATE, Env).
- **Preview:** https://preview.musicforge.org, pinned to one branch, on the staging Firebase project and staging backend, both kept by hand. Per-PR `*.vercel.app` URLs cannot sign in. Commands and limits: `docs/preview-and-staging.md`.

## Commands and tests

- **No `cd` in Bash: absolute paths and `git -C`.** Subagent briefs say the same.
- **Edits inside `lilypond-data` are scratch:** discard without asking, never commit (`git -C lilypond-data checkout -- .`, then `clean -fd`). It is Eric's repo.
- **Tests:** `npm test` from `frontend/`. Pure logic goes in `*Logic.ts` / `*Helpers.ts`; components are thin shells (see `metronomeReducer.ts`).
- **Known failures:** `test_catalog_regression` (drift); `tests/test_chart_parser.py::TestMeasureNumbers` (3) and `test_bar_count_tracks_chords`; `tools/test_arial_metrics.py` (two width assertions, laptop fonts); `frontend/src/hooks/useIncludeStamp.import.test.tsx` (laptop only, passes on CI).

## Design decisions

- **Bytes live with the user, pointers live with us.** Charts stay in each holder's Drive and never touch our server; setlists and bands are in Firestore. A setlist has one owner and is shared read-only: others copy, or the owner transfers. No shared Drive folders. Sharing a user-held chart is a bundle file sent by hand. `docs/user-held-data.md`, `docs/decisions.md` 2026-09-17.
- **Song identity = title string** everywhere, under review; the code is mostly songID-first with title fallback.
- **SongForge flow: Edit -> Preview -> Publish.** Drafts in Firestore, PDF via WeasyPrint, published to `publishedSongs`.
- **Firestore `publishedSongs` is the runtime source of truth for all songs.** catalog.db is a build artifact synced to it.
- **Four song formats** (`format_registry.py`): `standard` (LilyPond, Eric's repo), `custom` (LilyPond, user-authored), `barstock`, `pdf-upload` (a PDF in the user's Drive).
- **Chart headers:** Title, Author, Key, Tempo, Time. Author is pre-filled from the profile.
- **The PDF viewer and the BarStock viewer share UX patterns.** A plan that touches one considers the other.
- **Chrome over a chart stays translucent.** Fix a contrast failure in the foreground (label, border, ring), never by deepening the backdrop. Exceptions: drop-down menus off a viewer toolbar are near-opaque (`VIEWER_MENU_SURFACE`); `bg-chrome` surfaces never sit over a chart.
- **Two chart surfaces, two names.** "Chart Options" is the per-song modal from the viewer's key chip (`ChartOptionsModal.tsx`): the shared rendition first, then "Your view" (personal). "Chart Viewing Options" is the Settings sheet (`ChartOptionsSheet.tsx`). Nothing in "Your view" or the Settings sheet enters a `ChartRendition` or leaves the account; for Layout and Hide lyrics only the explicit per-chart choice does. One exception: Groove Sync followers get the leader's layout, stored nowhere. Nothing else takes either accessible name exactly (e2e specs select by exact match).
- **Nouns.** Chart: the unit. Score (notation we can redraw) or PDF (fixed pages): what we hold of a chart. Setlist: the list. Book: a published setlist, never a file type. Bundle: the file that travels ("package" is retired). Book PDF: the print export. `docs/superpowers/specs/2026-09-27-book-bundle-nomenclature.md`.
- **History is a sequential log:** no dedupe by title at the data layer.
- **Setlist octave:** an item with no octave override is concert pitch (send 0), not auto-calculate (nil).
- **Chart rendering = Edition + Overlay.** Eric's authored chart is the read-only Edition, resolved live by songID; the owner's changes on an item are an Overlay of deltas. No reconcile on a book revision (ruled 2026-11-20); `frontend/src/utils/overlayReconcile.ts` is unused, leave it unwired. `ChartRendition` will rename to `ChartOverlay`. `docs/edition-overlay-model.md`.

## Active work

The current state lives in the private repo `nicolovejoy/musicforge-ops`, as `~/src/musicforge-ops/STATE.md`, loaded by a git-ignored `CLAUDE.local.md` holding the line `@~/src/musicforge-ops/STATE.md`. If it is not in context, say so at the start of the session. At `/handoff`, rewrite its changed lines, then commit and push ops. Nothing about a named tester, a test account or a security gap is written in this repo. There is no devlog: session history is the history DB.

## Docs

All under `docs/`: designs in `superpowers/specs/`, plans in `superpowers/plans/`, one line per deleted file in `archive.md`. Start with `roadmap.md`, `decisions.md` (one line per decision), `architecture.md` and `data-model.md`. Models: `user-held-data.md`, `chart-library-model.md`, `edition-overlay-model.md`, `octave-model.md`. Features: `GROOVE_SYNC.md`, `song-formats.md`, `INTERCHANGE_FORMAT.md`. Operations: `preview-and-staging.md`, `drive-server-oauth.md`, `testing/firestore-emulator-rules.md`.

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

- **UTC at rest, Pacific on display.** Timestamps are stored in UTC, always. A _calendar day_ shown to a human is `America/Los_Angeles` — Nico's day, and the clock the work actually happened on. The two rules that follow are the ones that get broken: never form a date bucket with `new Date(…).toISOString().slice(0,10)` (that is UTC, so every chart axis and "today" silently rolls over at 5pm Pacific — it put a phantom tomorrow bar on the Prompt Lab dashboard), and never bucket UTC-stamped rows with a bare `date(col)` in SQL. Use `Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' })` in JS and an explicit zone in SQL/Python. Storage in local time is also wrong — it can't be migrated across a DST boundary without loss.

- **No marker before a copy-paste command block.** Nico's terminal renders markdown bullets (`-`, `*`, `•`) as `●`, which breaks paste into zsh. The line directly above a fenced command block must be a plain-text label ending in a colon — never a bullet, dash, asterisk, or number. For loud copy targets, lead the label with `📋` + bold `COPY THE BELOW`, then a colon, then the block. Bracket anything Nico will paste elsewhere (a prompt for another agent, a multi-line command) with a ruler line of `================` above the label and below the closing fence. Rulers go outside the fence so they aren't copied, each with a blank line before it (a `===` line directly under text renders as a heading).

- **No bare backslash in a copy-paste command block.** A `\` is load-bearing shell syntax that renders invisibly and gets silently dropped somewhere between the markdown render, the clipboard, and zsh. `find … -exec test -e {} \; -delete` arrived in the terminal as `… {} ; -delete`, which zsh split into two commands and reported as `find: -exec: no terminating ";"` plus `command not found: -delete` (2026-09-20). Quote it instead — `';'` is exactly equivalent to `\;` and survives any copy path. For the same reason never break a command across lines with a trailing `\`: write one long line, however wide it wraps.

- **Reader-facing text lives in content or copy files, not inline in components.** Some repos ship French alongside English (selected-projects mirrors the site under `/fr`; ibuild4you has French public pages). There, every new string goes in the repo's strings/copy module or content folder, with its translation, and an English copy edit means updating the French twin too. Elsewhere, keeping text out of components is what makes `/localize` cheap later. Terms and register: `prompt-lab/workflow/localization/fr-glossary.md`.

- **A review another agent must act on goes on the PR.** A review that another agent must act on, or that must outlive the session, is posted as a PR comment (`gh pr comment`), where the next session or agent finds it. Live, in-session reviews between Nico and the agent stay in chat. There is no devlog.md: the history DB is the one session record.

- **Browser testing runs headless.** A headed browser takes focus on Nico's Mac. Run Playwright headless, with Edge (`channel: 'msedge'`) for desktop runs wherever a config picks a browser. Never use `headless: false`, `--headed`, `--debug`, `--ui` or `PWDEBUG` unless Nico asks for it in this session. For a visual check, take a screenshot or record a trace (`trace: 'on-first-retry'` or `'on'`) instead of opening a window. The Claude-in-Chrome extension is the one thing that drives Nico's real Chrome, on purpose.

- **WebKit test runs record no frames on a Mac.** While the display is asleep, macOS WindowServer keeps every captured window buffer until a display wakes, and at 65,536 it aborts and ends the login session (2026-11-09; https://github.com/microsoft/playwright/issues/43066). Playwright's WebKit trace screenshots and video capture 25 times a second. In any config with a WebKit project, set `screenshots: false` on the trace for local runs (`trace: { mode: 'retain-on-failure', screenshots: false }`, any mode) and leave video off; CI on Linux may keep them. With that set, `--trace on` stays safe. Plain `page.screenshot` is fine, and Edge and Chromium are unaffected. Do not use `caffeinate -d` for this: it cannot wake a sleeping display and has no time limit around a command. Healthy reading: `ioclasscount IOSurface` between 400 and 900.
<!-- SHARED-CONVENTIONS:END -->
