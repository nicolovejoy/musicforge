# Issue Tracking Rubric

How we use GitHub Issues and labels on MusicForge.

## Stack Overview

| Layer | Tech | Deploys to | Directory |
|-------|------|-----------|-----------|
| Web frontend | React, TypeScript, Vite, Vitest | Vercel (auto on push to main) | `frontend/` |
| Backend API | Python, Flask, Gunicorn | Fly.io (`fly deploy`) | root (`app.py`, `db.py`) |
| Database | Firestore (runtime), SQLite catalog.db (build artifact) | Firebase `jazz-picker` project | — |
| Storage | AWS S3 (PDFs), Firestore `publishedSongs` (chart content) | — | — |
| Music notation | LilyPond (compilation), WeasyPrint (PDF from HTML) | Runs on Fly.io | `lilypond-data/` (submodule) |
| Testing (web) | Vitest, @testing-library/react, happy-dom | CI (GitHub Actions) | `frontend/src/**/*.test.{ts,tsx}` |
| Testing (backend) | Python unittest (test_catalog.py) | CI (GitHub Actions) | `test_catalog.py` |
| Testing (Firebase) | Firebase Emulator Suite (Firestore on port 8181) | Local only | `frontend/src/**/*.emulator.test.ts` |
| CI | GitHub Actions (frontend + backend jobs) | — | `.github/workflows/` |

## Labels

Every issue gets **one type label** and **at least one platform label** (a change that needs both web and backend work carries both labels). Feature area labels are optional. The iOS app is retired (2026-11-12), so there is no iOS label.

### Type (required — pick one)

- `bug` — something is broken or produces wrong output
- `enhancement` — new feature, UX improvement, or capability
- `documentation` — docs-only changes (rubrics, specs, README)

### Platform (required: pick the ones that apply)

- `web` — React frontend (`frontend/`)
- `backend` — Python/Flask API, catalog build, Fly.io
- `ci` — GitHub Actions, test infrastructure, build pipeline

### Feature area (optional — add when useful for filtering)

- `barstock` — BarStock chord chart format, rendering, parsing, transposition
- `lilypond` — LilyPond compilation, Core files, wrappers, parameters
- `groove-sync` — leader/follower real-time sync
- `songwriter` — SongForge authoring, preview, publish flow
- `metronome` — metronome engine, auto-start, tempo UI
- `firebase` — Firestore rules/queries, Firebase Auth, emulator tests
- `s3` — S3 storage, PDF uploads, catalog.db hosting

### Status (add/remove as state changes)

- `needs-smoke` — the code is merged (and deployed where relevant); the only thing keeping the issue open is a manual device/browser verification. `gh issue list --label needs-smoke` **is the smoke-test checklist** — before a device session, pull that list; after a pass, close the issue and the label goes with it. Every `needs-smoke` issue must carry a "Close gate:" comment or body line saying exactly what to test and what pass looks like.

### Labels to remove (GitHub defaults we don't need)

- `duplicate`, `invalid`, `wontfix`, `question`, `help wanted`, `good first issue`

These are designed for open-source triage. We can add them back if we open the project up.

## Issue Format

**Title**: short, specific, starts with the area if not obvious.
  - Good: "Barstock flat sign renders inconsistently between root and quality"
  - Bad: "Fix rendering bug"

**Body**: What's happening (or what should happen), how to reproduce (for bugs), and any context. Screenshots welcome. No need for a rigid template — just be clear.

**Close gate** (required once work ships): every issue that stays open after its code merges must state, in the body or a comment, a line starting with **"Close gate:"** — the specific observable condition that closes it (e.g. "Close gate: two-iPad Groove Sync smoke on the current web build — follower lands on line 1 when leader starts at the top"). If an issue has no close gate anyone can articulate, it should be closed now, not later. This is what keeps the backlog honest: an open issue means either work owed or a gate unmet, never "probably fine but nobody checked the wording".

## Workflow

1. **Create issue** with type + platform labels
2. **Create branch** from main: `git checkout -b 42-short-description` (issue number prefix)
3. **Do the work**, commit to branch
4. **Open PR** referencing the issue: "Fixes #42" in the PR body (auto-closes the issue on merge)
5. **Review** — self-review for now, will become peer review with a second dev
6. **Merge** to main (squash or regular merge, dealer's choice)
7. Issue closes automatically via the "Fixes #N" link

## Branch Naming

`<issue-number>-<short-kebab-description>`

Examples:
- `42-barstock-flat-sign`
- `15-lilypond-500-very-thought`
- `7-groove-sync-stale-leader`
