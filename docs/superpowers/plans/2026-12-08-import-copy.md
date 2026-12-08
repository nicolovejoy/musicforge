# Import copy follow-ups: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two small Web copy changes ruled on 2026-12-08, one branch (`web/import-copy`), one pull request.

**Spec:** the two lines dated 2026-12-08 in `docs/decisions.md`: the Setlists page's own button for setlist files is named "Import setlist"; the Import dialog's body text names MusicXML as well as PDF.

**Tech Stack:** Web (React, TypeScript, vitest, Playwright headless on Edge).

## Global Constraints

- Web only. No `cd` in Bash: absolute paths and `git -C`. Work in the worktree, never the main checkout.
- Gates before the pull request, run from `frontend/`: `npm test`, `npm run lint`, `npx tsc -b`. Known failure on the laptop: `src/hooks/useIncludeStamp.import.test.tsx`.
- Browser tests run headless on Edge (`channel: 'msedge'`). Never port 5173. Run `npm ci` in the worktree before e2e.
- Reader-facing text lives in `frontend/src/content/*.json`, not in components.
- The pull request is opened, not merged. Its body lists the calls made without Nico, the known limits and numbered by-eye steps that stand alone (full URL https://www.musicforge.org, steps, pass and fail). No assistant first person in the body.
- Commit titles start "Web:" and end with a full stop.

---

### Task 1: "Import setlist" and an Import dialog that names MusicXML

**Files (verify each):**
- `frontend/src/components/SetlistManager.tsx` (the header button, about line 250: `<span>Import</span>`, `title="Import .musicforge.zip or .json"`)
- `frontend/src/components/SetlistManager.header.test.tsx` (selects `{ name: 'Import' }`)
- `frontend/e2e/setlists-header.spec.ts` (selects `main` then `{ name: 'Import', exact: true }` at several widths, and its header comment)
- `frontend/src/components/AddChartDialog.tsx` and its copy in `frontend/src/content/pdfDetails.json`, `frontend/src/content/nav.json`, `frontend/src/content/musicXmlImport.json`

- [ ] **Step 1: the button.** Write the failing test first: the Setlists header button's accessible name is exactly "Import setlist". Then rename the visible label to "Import setlist". Move the label and the title into a content JSON file (a new `frontend/src/content/setlists.json` if no fitting file exists) since the constraint puts reader-facing text there. Keep the `title` as it is unless it reads wrongly beside the new label.
- [ ] **Step 2: every selector.** `grep -rn "Import" frontend/src frontend/e2e` for tests and specs that select the Setlists page's button by the name "Import"; update each. Leave the menu bar's "Import" selectors alone.
- [ ] **Step 3: the header still fits.** `e2e/setlists-header.spec.ts` asserts the title, New and Import share one line with no sideways scroll at each width. Run it. If the longer label breaks a width, the narrow width may show the icon alone with `aria-label="Import setlist"`, keeping a 44 px target; record that as a call made in the PR body.
- [ ] **Step 4: the dialog body.** Open the Import dialog's single-file state as rendered (heading "Import a chart"). Find every body string that tells the reader what may be picked. Where one names PDF only while the picker takes MusicXML too (`.musicxml`, `.xml`, `.mxl`), reword it to name both, in the content JSON. Pin the new wording with a test. Do not reword strings that are truly about a PDF (PDF details fields, "Not a PDF" for a refused file, the many-PDFs list headings). If no body string is PDF-only, change nothing for this step and say so in the report with the strings read.
- [ ] **Step 5: gates.** From `frontend/`: `npm test`, `npm run lint`, `npx tsc -b`, and `npx playwright test e2e/setlists-header.spec.ts` on a port other than 5173 and 5180 if 5180 is in use.
- [ ] **Step 6: commit.** One or two commits, titles as the constraints say.
