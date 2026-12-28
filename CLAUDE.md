# MusicForge Project Instructions

MusicForge is a web app: browse and play charts (PDF viewer), build setlists, write chord charts (SongForge), lead and follow with Groove Sync.

## Platform

- MusicForge is a web app: the React frontend in `frontend/` (Vercel) and a Python backend (Fly). Do not label work "Web" or "Web only"; name the backend only when a change touches it.
- There is no iOS app (retired and deleted 2026-11-12). Never plan, test or list one; never file `ios-parity` issues.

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
- **Firestore `publishedSongs` is the runtime source of truth for all songs.** catalog.db is a build artifact synced to it. SongForge publishes there (Edit -> Publish; the first publish asks to confirm).
- **Four song formats** (`format_registry.py`): `standard` (LilyPond, Eric's repo), `custom` (LilyPond, user-authored), `barstock`, `pdf-upload` (a PDF in the user's Drive).
- **The PDF viewer and the BarStock viewer share UX patterns.** A plan that touches one considers the other.
- **Chrome over a chart stays translucent.** Fix a contrast failure in the foreground (label, border, ring), never by deepening the backdrop. Exceptions: drop-down menus off a viewer toolbar and the open song note card are near-opaque (`VIEWER_MENU_SURFACE`); the metronome's bottom sheet is opaque (`bg-panel`, 2026-12-27); `bg-chrome` surfaces never sit over a chart.
- **Two chart surfaces, two names.** "Chart Options" is the per-song modal from the viewer's key chip (`ChartOptionsModal.tsx`): the shared rendition first, then "Your view" (personal). "Chart Viewing Options" is the Settings sheet (`ChartOptionsSheet.tsx`). Nothing in "Your view" or the Settings sheet enters a `ChartRendition` or leaves the account; for Layout and Hide lyrics only the explicit per-chart choice does. Exception: Groove Sync followers get the leader's layout, stored nowhere. No other element takes either accessible name (e2e specs match exactly).
- **Nouns.** Chart: the unit. Score (notation we can redraw) or PDF (fixed pages): what we hold of a chart. Setlist: the list. Book: a published setlist, never a file type. Bundle: the file that travels ("package" is retired). Book PDF: the print export. `docs/superpowers/specs/2026-09-27-book-bundle-nomenclature.md`.
- **History is a sequential log:** no dedupe by title at the data layer.
- **Setlist octave:** an item with no octave override is concert pitch (send 0), not auto-calculate (nil).
- **Chart rendering = Edition + Overlay.** Eric's authored chart is the read-only Edition, resolved live by songID; the owner's changes on an item are an Overlay of deltas. No reconcile on a book revision (ruled 2026-11-20); `frontend/src/utils/overlayReconcile.ts` is unused, leave it unwired. `docs/edition-overlay-model.md`.

## Active work

The current state lives in the private repo `nicolovejoy/musicforge-ops`, as `~/src/musicforge-ops/STATE.md`, loaded by a git-ignored `CLAUDE.local.md` holding the line `@~/src/musicforge-ops/STATE.md`. If it is not in context, say so at the start of the session. At `/handoff`, rewrite its changed lines, then commit and push ops. Nothing about a named tester, a test account or a security gap is written in this repo.

## Docs

All under `docs/`: designs in `superpowers/specs/`, plans in `superpowers/plans/`, one line per deleted file in `archive.md`. Start with `roadmap.md`, `decisions.md` (one line per decision), `architecture.md` and `data-model.md`.

<!-- SHARED-CONVENTIONS:BEGIN v=ca40cc916ccf — auto-managed, do not edit here; source: prompt-lab/workflow/claude-md-shared.md (edit + re-sync) -->
## Shared conventions

<!-- These are Nico's cross-repo output rules. They're materialized into each repo's
CLAUDE.md so every agent (local, cloud, headless) sees them as plain text. Source of
truth: prompt-lab/workflow/claude-md-shared.md — edit there and re-sync, never here. -->

Reasons and incidents: `prompt-lab/docs/shared-conventions-detail.md`.

- **Bare URLs.** Print the full `https://…` or `http://localhost:…` URL. Never a page name alone, never a markdown `[label](url)` link.

- **Number multiple questions** (1., 2., 3.). A single question needs no number. Ask no more than 3 to 5 at a time when they are complicated.

- **Never ask Nico to recall a past event.** Look it up (history DB, git, logs), then propose something concrete. This overrides the brainstorming skill's "walk me through the last time" questions.

- **Recaps carry no issue numbers, PR numbers or commit hashes.** Lead with the change, then what is live, in flight and owed. If he needs one to act, give one full URL. Numbers belong in CLAUDE.md, PR bodies, handoff notes and the session record.

- **Smoke-test instructions stand alone.** Restate the full URL, the steps in order, and what pass and fail look like.

- **Store UTC; bucket and display days in `America/Los_Angeles`.** Implementation: `prompt-lab/web/day_helper.py`.

- **Above a command block, a plain-text label ending in a colon.** Never a bullet, dash, asterisk or number. For anything Nico pastes elsewhere, put a `================` ruler above the label and below the closing fence, outside the fence, each with a blank line before it. Loud copy targets lead the label with `📋` and bold `COPY THE BELOW`.

- **No backslash in a command block.** Write `';'` for `\;`, and one long line in place of a trailing `\`.

- **Reader-facing text lives in content or copy files, not components.** Where a repo ships French (selected-projects, ibuild4you), every string gets its translation and every English edit updates it. Glossary: `prompt-lab/workflow/localization/fr-glossary.md`.

- **A review another agent must act on is a PR comment** (`gh pr comment`). In-session reviews stay in chat. There is no devlog.md; the history DB is the session record.

- **Browser tests run headless, on Edge** (`channel: 'msedge'`). Never `headless: false`, `--headed`, `--debug`, `--ui` or `PWDEBUG` unless Nico asks in this session. For a visual check, take a screenshot or a trace. Only the Claude-in-Chrome extension drives his real Chrome.

- **WebKit on a Mac records no frames.** For local runs set `trace: { mode: 'retain-on-failure', screenshots: false }` (any mode) and leave video off. CI on Linux may keep them. `page.screenshot` is fine. Never `caffeinate -d` for this.
<!-- SHARED-CONVENTIONS:END -->
