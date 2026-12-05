# Import polish, MuseScore MusicXML check, `derivedCharts` retired: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three small, independent pieces of follow-up, each its own branch and pull request: (A) two copy defects in the import list and the missing `docs/decisions.md` lines, (B) proof that MusicXML written by MuseScore imports, with fixes for what does not, (C) the `derivedCharts` Firestore collection and everything that reads or writes it removed.

**Architecture:** No new subsystem. A is copy and one pure function. B is an investigation whose findings become fixture tests in `frontend/src/lib/musicXml/`. C is deletion: the follower's dead branch, a hook, a service, a tool, a rule.

**Tech Stack:** Web (React, TypeScript, vitest, Playwright headless on Edge), Firestore rules, Python tools.

**Specs:** A and B: `docs/superpowers/specs/2026-12-04-musicxml-import-design.md` (and `2026-11-30-chart-import-design.md` for the list). C: `docs/superpowers/specs/2026-11-29-chords-view-and-form-file-design.md`, section 6, "`derivedCharts` retires".

## Global Constraints

- Three lanes, three worktrees cut from `origin/main` after a fetch, three PRs. Branches: `web/import-list-copy`, `web/musicxml-musescore`, `web/retire-derived-charts`. Run `npm ci` in each worktree's `frontend/` before any test (a symlinked `node_modules` breaks e2e).
- No `cd` in Bash: absolute paths, `git -C`, `npm --prefix <worktree>/frontend test -- <args>`, `npm --prefix <worktree>/frontend run lint`, `tsc -b` through `npm --prefix ... run build`.
- Gates before a PR is opened, each run as CI runs it: `npm test`, `npm run lint`, `npm run build` in `frontend/`; for lane C also the rules tests (`docs/testing/firestore-emulator-rules.md`) and CI's Python file list from `.github/workflows/ci.yml`.
- Known failures that are not ours: see `CLAUDE.md`, "Known failures".
- Reader-facing text goes in `frontend/src/content/*.json`, never inline in a component.
- Never touch port 5173 or 5180. e2e ports: lane A 5181, lane B 5182, lane C 5183.
- Browser runs are headless, Edge. No headed flags.
- Commit titles and PR titles start with the platform: `Web:`, `Docs:`, or `Both:`. PR bodies and comments are in Nico's voice, no assistant first person. Each PR body ends with: rulings made without Nico (context and what was chosen), limits, by-eye steps written to stand alone (full URL, steps, pass and fail).
- Nothing about a named tester or a test account goes in the repo or a PR. Tester files (the Sibelius exports, any file fetched for lane B) stay outside the repo.
- iOS is retired: no iOS work, files under `MusicForge/` are not touched.

## Review Focus

1. **One file left in after others are left out** (lane A): the footer must use the count of included files, not of rows. Test in Task A1.
2. **A list of only scores, then a PDF added** (lane A): the column headers must follow the rows on screen at that moment. Test in Task A2.
3. **A MuseScore file with a `<harmony>` that has `<offset>` or sits after its note** (lane B): the chord must land on the right beat, not be dropped. Covered by the triage in B1 and a fixture test in B2 if it fails.
4. **A browser still running a build from before 2026-11-29** (lane C): its `derivedCharts` read is refused once the rule is gone; it must show the PDF, as for a song with no doc. The old client's catch returns null (`derivedChartService.ts`, `fetchDerivedChart`); Task C3 states this in the PR body and orders the rules deploy after the Web deploy.
5. **A Groove Sync leader on the chords view, follower on the new build** (lane C): the follower still gets the chords view from the form file after the `derived` branch is deleted. Existing tests in `GrooveSyncFollower.test.tsx` (the `ericLyRow` cases) must stay green untouched; Task C1.

---

## Lane A: import list copy (Web) and decisions (Docs)

### Task A1: the footer for one file

**Files:**
- Modify: `frontend/src/content/pdfDetails.json` (`import.summary*`)
- Modify: `frontend/src/utils/importReviewLogic.ts` (new pure function)
- Modify: `frontend/src/components/ImportPdfsDialog.tsx:223-225`
- Test: `frontend/src/utils/importReviewLogic.test.ts`

**Interfaces:**
- Produces: `importSummaryLine(included: number, pages: number): string`.

Today: `"1 file. They are saved to your Google Drive."`. Wanted copy, exact:

- 1 file, no pages: `1 file. It is saved to your Google Drive.`
- 1 file, 3 pages: `1 file, 3 pages. It is saved to your Google Drive.`
- 2 files, no pages: `2 files. They are saved to your Google Drive.`
- 2 files, 5 pages: `2 files, 5 pages. They are saved to your Google Drive.`

- [ ] **Step 1:** Write the failing test `importSummaryLine` with the four assertions above (exact strings).
- [ ] **Step 2:** Run `npm --prefix <wt>/frontend test -- importReviewLogic`; expect the four to fail (function missing).
- [ ] **Step 3:** Add copy keys `summaryOne` (`"{files}, {pages}. It is saved to your Google Drive."`) and `summaryOneNoPages` (`"{files}. It is saved to your Google Drive."`) beside the existing two. Implement `importSummaryLine` in `importReviewLogic.ts`; move or import the existing `filesLabel` / `pagesLabel` helpers so the dialog and the function share them. The dialog calls `importSummaryLine(summary.included, summary.pages)`.
- [ ] **Step 4:** Run the same test; expect pass. Run the dialog's tests (`npm --prefix <wt>/frontend test -- ImportPdfsDialog`); expect pass.
- [ ] **Step 5:** Commit: `Web: import list, the footer for one file reads "It is saved".`

### Task A2: column headers that fit a score row

**Files:**
- Modify: `frontend/src/content/pdfDetails.json`, `frontend/src/content/musicXmlImport.json`
- Modify: `frontend/src/utils/importReviewLogic.ts`
- Modify: `frontend/src/components/ImportPdfsDialog.tsx:253-260` (header row) and the score row's empty Written-for cell (`:409`)
- Test: `frontend/src/utils/importReviewLogic.test.ts`, `frontend/src/components/ImportPdfsDialog.test.tsx`

**Interfaces:**
- Produces: `importColumns(rows: readonly { kind: 'pdf' | 'score' }[]): { key: 'page' | 'plain'; writtenFor: boolean }` (use the real row type's `kind`).

Decided here (a ruling for the PR body): "Key on the page" is a PDF idea, a score has a key. So:

- only PDF rows: headers as today (`Key on the page`, `Written for`).
- any score row: the key header reads `Key` (`copy.import.labels.key`).
- only score rows: no `Written for` header.
- PDFs and scores together: the `Written for` header stays, and a score row shows the plain text `Concert` in that column at `md` and up (muted, not a control; new key `musicXmlImport.json` `"writtenForScore": "Concert"`). Below `md` the row is unchanged.

- [ ] **Step 1:** Failing tests for `importColumns`: `[pdf]` gives `{ key: 'page', writtenFor: true }`; `[score]` gives `{ key: 'plain', writtenFor: false }`; `[pdf, score]` gives `{ key: 'plain', writtenFor: true }`; `[]` gives `{ key: 'page', writtenFor: true }`.
- [ ] **Step 2:** Run; expect fail.
- [ ] **Step 3:** Implement `importColumns`; the header row reads it. In the component test add: a list of one score row has no element with the text `Written for` and none with `Key on the page`; a mixed list has `Written for` and the score row contains `Concert`. Check the six-column grid still lines up: the score row must fill the Written-for column (the `Concert` cell), not shift the Leave-out button left.
- [ ] **Step 4:** Run `npm --prefix <wt>/frontend test -- importReviewLogic ImportPdfsDialog`; expect pass. Grep `frontend/e2e` for `Key on the page` and `Written for`; update a spec only if it now selects a header that is gone.
- [ ] **Step 5:** Screenshot three states headless at 1280 px and 390 px (only PDFs, only scores, mixed) to the worktree's git-ignored `frontend/e2e/_tmp/`, and name the folder in the PR body. Use files the implementer makes (a one-page PDF, a fixture MusicXML from `musicXmlFixture.ts`), never a tester's file.
- [ ] **Step 6:** Commit: `Web: import list, the column headers fit a MusicXML row.`

### Task A3: the 12-04 rulings in `docs/decisions.md`

**Files:**
- Modify: `docs/decisions.md` (append; one line per decision, in the file's form `- YYYY-MM-DD (who, how): text`)

- [ ] **Step 1:** Append one line each, dated 2026-12-04, "(Nico, in session)", for these five rulings, in the repo's nouns:
  1. A later verse written under only part of a repeat leaves the rest of that pass blank.
  2. A Drive-held LilyPond copy of a catalog tune blocks a MusicXML score of the same title.
  3. Jumps (D.S., D.C., coda) and a repeat inside a repeat are noted on the import row, not unfolded.
  4. A second pass of a repeat may start in the middle of a row.
  5. The picked MusicXML file stays linked to its score as the source after the score is edited.
- [ ] **Step 2:** Read the body of https://github.com/nicolovejoy/musicforge/pull/74 with `gh pr view 74 --json body`. Append one line dated 2026-12-04, "(the build session, on Nico's behalf, in the pull request; not Nico's own rulings)", that lists its nine build rulings in one sentence each, lettered (a) to (i), as the 2026-11-19 entry does.
- [ ] **Step 3:** Check each of the six lines against the code or the spec before it is written (`frontend/src/lib/musicXml/`, `frontend/src/content/musicXmlImport.json`). A line the code contradicts is not written; it is reported instead.
- [ ] **Step 4:** Commit: `Docs: decisions, the MusicXML import rulings of 12-04.`

Lane A ends with one PR, `Web: import list copy for one file and for MusicXML rows; the 12-04 rulings recorded.`

---

## Lane B: MusicXML written by MuseScore (Web)

Only Sibelius exports were seen when the reader was built (spec, "Other writers"). MuseScore is not installed on the laptop and is not to be installed for this. The source of real MuseScore output is MuseScore's own exporter test data, public at `https://github.com/musescore/MuseScore/tree/master/src/importexport/musicxml/tests/data`. Those files are GPL: they are fetched to a scratch folder outside the repo, read, and never committed or pasted into a test. Every fixture that lands in the repo is hand-written with `musicXmlFixture.ts`, holding only the element shape that mattered.

### Task B1: triage (no commit)

**Files:**
- Create, outside the repo: `<scratchpad>/musescore-xml/` (fetched files) and `<scratchpad>/musescore-triage.md` (the report)
- Create, uncommitted and deleted at the end: `frontend/src/lib/musicXml/zzMuseScoreTriage.test.ts`

**Interfaces:**
- Consumes: the reader's public entry points as `ImportPdfsDialog` uses them (`musicXmlOpen.ts` to open a file's bytes, `musicXmlRead.ts`, `musicXmlToBarstock.ts`).
- Produces: `musescore-triage.md`, one row per file: file, opened (yes or the error), bars, chords read, read notes raised, and a verdict of `ok`, `wrong` (what is wrong, with the bar) or `refused` (which note). Then a list of defect classes, each with the smallest XML shape that shows it.

- [ ] **Step 1:** List the directory through the GitHub API (`gh api repos/musescore/MuseScore/contents/src/importexport/musicxml/tests/data --paginate --jq '.[].name'`). If the path has moved, find it with `gh api search/code` for `testHarmony1.xml` in that repo.
- [ ] **Step 2:** Pick 20 to 30 files that bear on a lead sheet: names matching harmony, chord, volta, repeat, coda, segno, lyric, pickup or anacrusis, key, time, transpos, plus any `.mxl`. Fetch them raw into `<scratchpad>/musescore-xml/`.
- [ ] **Step 3:** Write the throwaway vitest file: for each fetched file, run the full path a picked file takes and print the row described above. It reads the folder from an env var and never fails a file on its own: it reports.
- [ ] **Step 4:** For each `wrong` or `refused`, open the XML and name the shape: where MuseScore differs from what `musicXmlRead.ts` expects (examples to look for: `<harmony>` with `<offset>`; `<harmony>` after its `<note>`; `<kind text="...">` with `use-symbols`; `<degree>` lists; `<root-alter>` as a decimal; `<bass>`; `<function>` or `<numeral>` in place of `<root>`; `<ending number="1, 2">`; `<repeat times="...">`; an implicit pickup measure numbered 0; multiple voices or staves; `<part-group>`; `<transpose>` with `<octave-change>`; a `.mxl` whose rootfile path has a folder).
- [ ] **Step 5:** Write `musescore-triage.md`. Delete the throwaway test file. Report the defect classes to the controller, most common first. The controller decides which are fixed in B2 and which are filed.

### Task B2: one fix per defect class (repeat per class the controller approves)

**Files:**
- Modify: the one file under `frontend/src/lib/musicXml/` that owns the shape
- Test: that file's `*.test.ts`, with a fixture built by `musicXmlFixture.ts` (extend the builder if it cannot express the shape)

- [ ] **Step 1:** Write the failing test: the hand-written fixture with the shape, asserting the bar's chords (names and beats) or the read note the spec calls for.
- [ ] **Step 2:** Run `npm --prefix <wt>/frontend test -- musicXml`; expect the new test to fail for the reason found in triage.
- [ ] **Step 3:** Fix in the owning file. A shape the spec rules out of scope gets a read note from `musicXmlImport.json` `readNotes` (a new key if none fits), not a silent guess.
- [ ] **Step 4:** Run the whole `musicXml` suite; expect pass. Re-run the triage file from B1 (recreated, uncommitted) and confirm the class is gone and no `ok` file changed its counts.
- [ ] **Step 5:** Commit: `Web: MusicXML import, <the shape in plain words>.`

### Task B3: Craig's three stay green, and the PR

- [ ] **Step 1:** Run the bar-for-bar comparison used in PR 74 on the three Sibelius exports in the folder named in the ops STATE file (the files stay where they are; print counts only). Expect the same bar and chord counts as before the lane. If the comparison script is not in the repo, compare `musicXmlToBarstock` output before and after the lane by text diff, in the scratchpad.
- [ ] **Step 2:** Open the PR `Web: MusicXML import reads what MuseScore writes.` Its body carries the triage table (file names and verdicts only, no file content), what was fixed, what was filed and where, and that no real MuseScore lead sheet made by a person has been tried.

If triage finds nothing wrong, lane B ends with no PR and a one-line report.

---

## Lane C: `derivedCharts` retired (Both: Web, rules, tools)

No resolver has returned `derived` since the chords view moved to form files; a follower of a chords-view leader reads the form file. What is left is dead code, a tool, a rule and the documents. `DerivedChart` the TypeScript type is still the shape the chords view builds (`chordsViewLogic.ts`, `useChordsView.ts`, `switchToDerivedChart`): it stays, and is not renamed here. The `derived` flag on `publishedSongs` rows in `app.py` and `song_types.py` is a different thing and is not touched.

### Task C1: the follower's dead branch

**Files:**
- Modify: `frontend/src/utils/grooveSyncFollowerLogic.ts` (the `{ kind: 'derived' ... }` member of the follower chart union, `:37-39`, and its handling near `:170`)
- Modify: `frontend/src/components/GrooveSyncFollower.tsx` (`useDerivedChartLookup`, `derivedLookup`, `derivedChart`, `derivedPending`, lines `:61-65`, `:233`, `:277-290`, `:782`)
- Test: `frontend/src/utils/grooveSyncFollowerLogic.test.ts`, `frontend/src/components/GrooveSyncFollower.test.tsx`

**Interfaces:**
- Produces: the follower chart union without `derived`; `GrooveSyncFollower` with no import from `@/hooks/useDerivedChart`.

- [ ] **Step 1:** Run `npm --prefix <wt>/frontend test -- grooveSyncFollowerLogic GrooveSyncFollower grooveSyncHelpers` and save the pass list (the baseline).
- [ ] **Step 2:** Delete the `derived` member and every branch on it; the pending state keeps only the chords-form read. Delete tests that exercise only the `derived` kind; change none of the chords-view follower tests.
- [ ] **Step 3:** Run the same three suites and `npm --prefix <wt>/frontend run build` (the type check finds every remaining use). Expect every baseline test that was not deleted to pass.
- [ ] **Step 4:** Commit: `Web: Groove Sync follower, the unused derivedCharts branch is removed.`

### Task C2: the hook, the service and the lookup helpers

**Files:**
- Delete: `frontend/src/hooks/useDerivedChart.ts`, `frontend/src/hooks/useDerivedChart.test.tsx`, `frontend/src/services/derivedChartService.ts`
- Modify: `frontend/src/utils/derivedChart.ts` and `derivedChart.test.ts` (keep the `DerivedChart` type and whatever `chordsViewLogic.ts`, `useChordsView.ts`, `useSongViewer.ts` and `grooveSyncHelpers.ts` import; delete the lookup types and functions, the doc parser and the collection name if nothing else imports them)
- Modify: comments that describe a `derivedCharts` read as current (`songViewerReducer.ts:45`, `useCoreForm.ts:8`, `grooveSyncHelpers.ts:499,531`, `grooveSyncFollowerLogic.ts`)
- Check: `tests/fixtures/groove-sync-contracts.json` and `frontend/src/utils/grooveSyncHelpers.test.ts`. The fixture is a contract file: change it only where a case names a `derivedCharts` read that no code performs any more, and say so in the PR body.

- [ ] **Step 1:** `git -C <wt> grep -n "useDerivedChart\|derivedChartService\|DerivedChartLookup\|resolveDerivedChartLookup\|derivedChartLookupKey\|parseDerivedChartDoc\|DERIVED_CHARTS_COLLECTION" -- frontend/src` and list every hit.
- [ ] **Step 2:** Delete and trim as above until the grep returns nothing outside `derivedChart.ts` exports that are still imported.
- [ ] **Step 3:** Run `npm --prefix <wt>/frontend test`, `run lint`, `run build`. Expect pass apart from the known failure in `CLAUDE.md`.
- [ ] **Step 4:** Commit: `Web: the derivedCharts hook and service are removed; the chords view never read them.`

### Task C3: the rule, the tool, the docs

**Files:**
- Modify: `firestore.rules:450-456` (delete the `derivedCharts` match and its comment), and the rules tests that name it
- Delete: `tools/materialize_barstock_derived.py`, `tools/test_materialize_barstock_derived.py`
- Modify: `.github/workflows/ci.yml` if it lists the deleted test; `song_types.py` and `tools/repair_key_forms.py` / `tests/test_repair_key_forms.py` only where they name the collection or the deleted tool (read first; `repair_key_forms.py` may repair `derivedCharts` docs, in which case that branch goes with its test)
- Keep: `tools/ly_to_barstock.py` (the form-file tools use its chord table)
- Modify: `docs/GROOVE_SYNC.md`, `docs/data-model.md`, `docs/architecture.md` where they describe `derivedCharts` as live; in the 2026-11-29 spec, one line under "`derivedCharts` retires" saying it was done and when. Older plans are history and are left alone.
- Create: `tools/delete_derived_charts.py`

**Interfaces:**
- Produces: `tools/delete_derived_charts.py`: with no flag it is a dry run that prints the project id and the count of `derivedCharts` docs and deletes nothing; `--apply` deletes them in batches of 400 and prints the count deleted and the count left. `--project` is required (no default). Modelled on the Showcase delete tool used 2026-12-03 if it is in the repo; otherwise plain `firebase_admin`.

- [ ] **Step 1:** Rules: delete the match; in the rules tests, replace any "signed-in read of derivedCharts is allowed" case with "is refused". Run the rules tests per `docs/testing/firestore-emulator-rules.md`; expect pass.
- [ ] **Step 2:** Delete the tool and its test; fix the CI list. Run CI's Python file list from `ci.yml` on the Frameworks python3 3.10; expect pass apart from the known failures.
- [ ] **Step 3:** Write `tools/test_delete_derived_charts.py` first: no flag deletes nothing and prints the count; `--apply` deletes all and reports 0 left; a missing `--project` exits non-zero. Then the tool. Run the test; expect pass. Run the dry run against prod (a read) and put the count in the PR body.
- [ ] **Step 4:** Docs edits. `git -C <wt> grep -n derivedCharts -- . ':!docs/superpowers/plans'` should show only history lines that say it is retired.
- [ ] **Step 5:** Commit: `Both: derivedCharts retired: the rule, the materializer and the docs; a tool to delete the documents.`

Lane C ends with one PR, `Both: derivedCharts retired.` Its body gives the order after merge:

1. The Web deploy is live (the new build reads nothing from the collection).
2. Rules deployed to prod and to staging (`docs/preview-and-staging.md`; a merged rules file is not live until deployed). From then a build older than 2026-11-29 gets a refused read and shows the PDF.
3. The delete command for Nico to paste, dry run first, with the expected count.

## After the lanes

- A whole-branch review per PR by a fresh reviewer (most capable model), dispatched by the controller, findings fixed in one wave.
- The ops STATE file's lines for these three items are rewritten at `/handoff`, not before.
