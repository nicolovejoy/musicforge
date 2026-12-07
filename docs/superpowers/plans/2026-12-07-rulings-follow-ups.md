# Follow-ups to the 12-07 rulings: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three small, independent Web changes ruled on 2026-12-07, each its own branch and pull request: (A) the menu bar's "Upload a PDF" becomes "Import", (B) the key-change toast names a concert key as concert over a transposing PDF, (C) Chart Options shows one "Lyrics" heading.

**Architecture:** No new subsystem. A is copy and selectors. B is one pure function in `standInLogic.ts` and one line at the follower's mount site. C is one label.

**Tech Stack:** Web (React, TypeScript, vitest, Playwright headless on Edge).

**Spec:** the eight lines dated 2026-12-07 in `docs/decisions.md`. There is no separate design doc; each task below quotes its ruling.

## The session's order of work

1. Merge state first: public PRs 87 and 88 are open and green. If Nico has merged them, pull main and remove their worktrees before starting; if not, leave them alone.
2. Tasks A, B and C below, in parallel lanes (they share no file), each in its own worktree cut from a fresh `origin/main`.
3. A design for uploaded PDFs offline (https://github.com/nicolovejoy/musicforge/issues/89): recon of how Save offline holds a score today, then numbered decision questions for Nico, then a spec in `docs/superpowers/specs/`. No build until the spec is agreed.
4. A design for the BarStock viewer's toolbar as the PDF viewer's pill, the same way. The PDF viewer and the BarStock viewer share UX patterns; the pill is `PDFViewer.tsx`'s.
5. Then the rest of chart import, in the order of `docs/superpowers/plans/2026-12-05-chart-import-books.md`: PDFs with no outline and a contents editor, the larger size limit.

Not in this session: the by-eye sitting (Nico's), "a PDF with bookmarks out" (parked with the Book PDF), importing in the background, telling a leader that a follower is transposing.

## Global Constraints

- Web only. No `cd` in Bash: absolute paths and `git -C`. Each lane works in a worktree, never the main checkout.
- Gates before a pull request, run from `frontend/`: `npm test`, `npm run lint`, `npx tsc -b`. Known failure on the laptop: `src/hooks/useIncludeStamp.import.test.tsx`.
- Browser tests run headless on Edge (`channel: 'msedge'`). Never port 5173; give each concurrent lane its own port, and run `npm ci` in the worktree before e2e.
- Reader-facing text lives in `frontend/src/content/*.json`, not in components.
- "Chart Options" and "Chart Viewing Options" are accessible names no other element may take; e2e specs match them exactly.
- Pull requests are opened, not merged. Each body lists the calls made without Nico, the known limits and numbered by-eye steps that stand alone (full URL, steps, pass and fail).
- Commit titles start "Web:" and end with a full stop.

## Review Focus

1. A second control named exactly "Import". The import list and the upload dialog may already hold a button whose accessible name is or starts with "Import"; a selector `getByRole('button', { name: 'Import', exact: true })` at page scope would then match two. Task A scopes the menu bar's selectors to `header` and pins this with a test.
2. The menu bar at 375 px. The button is an icon there, named by `aria-label`; the rename must not change its 44 px target or push a tab off screen (`e2e/nav-phone-width.spec.ts`, `e2e/home-launcher.spec.ts`).
3. A follower whose stand-in is a concert PDF, a bass-clef PDF or a score. The toast must stay "Key: Fm" there; only a B♭ or E♭ part gets "concert". Task B tests each.
4. A follower with no stand-in, or with the leader's exact chart (a hash match). The toast stays as it is. Task B tests both.
5. A chart with a lyric-language choice and no lyrics row (BarStock, or `hasLyrics` false). The language group must still have a heading. Task C tests it.

---

### Task A: "Upload a PDF" becomes "Import"

Ruling: "the menu bar's "Upload a PDF" button is renamed "Import", since it takes MusicXML as well as PDFs."

**Files:**
- Modify: `frontend/src/content/nav.json` (`upload.label`, `upload.title`, `upload.needsDriveTitle`; new `upload.dialogTitle`)
- Modify: `frontend/src/content/pdfDetails.json:92` (`dropNeedsDrive`)
- Modify: `frontend/src/components/AddChartDialog.tsx:214` (the `h3` literal reads from `nav.json`)
- Test: `frontend/src/components/TopNav.test.tsx`, `frontend/src/App.importPdfs.test.tsx:149`, `frontend/src/components/CatalogSection.test.tsx:41`
- e2e: `home-narrow`, `home-wide`, `home-launcher`, `nav-phone-width`, `drive-upload`, `drive-reconnect` specs under `frontend/e2e/`

**Interfaces:** none; the keys under `upload` keep their names, so `TopNav.tsx:102-103` is untouched.

- [ ] **Step 1: Change the tests first.** In `TopNav.test.tsx` the menu bar button is found by the name "Import" and its title; in `App.importPdfs.test.tsx` `NEEDS_DRIVE` becomes the new sentence; `CatalogSection.test.tsx:41` asserts no button named `/^Import$/` in the section. Add to `TopNav.test.tsx`: `expect(screen.getAllByRole('button', { name: 'Import' })).toHaveLength(1)`.

- [ ] **Step 2: Run `npm test` from `frontend/`.** Expected: those tests fail on the old copy.

- [ ] **Step 3: Set the copy.** Exact strings:

```json
"label": "Import",
"title": "Import a PDF or a MusicXML file from this device to your own charts",
"needsDriveTitle": "Connect Google Drive, then import a PDF or a MusicXML file from this device to your own charts",
"dialogTitle": "Import a chart"
```

`pdfDetails.json` `dropNeedsDrive`: `"Connect Google Drive first: tap Import in the menu bar."` The dialog's `h3` renders `navCopy.upload.dialogTitle`. `connectFailed` and `dismiss` keep their wording.

- [ ] **Step 4: Update the e2e selectors.** Every `getByRole('button', { name: 'Upload a PDF', exact: true })` becomes `page.locator('header').getByRole('button', { name: 'Import', exact: true })`; the `/Upload a PDF/` absence checks in the catalog section become `{ name: 'Import', exact: true }`. Rename the test titles and comments that say "Upload a PDF" in the files this task touches. Run `grep -rn "Upload a PDF" frontend/src frontend/e2e`: expected, no match outside comments in files this task did not otherwise touch.

- [ ] **Step 5: Gates, then the e2e specs named above.** Expected: all pass.

- [ ] **Step 6: Commit and open the pull request.** Title: `Web: the menu bar's Upload a PDF button is named Import.`

### Task B: the key-change toast over a transposing PDF

Ruling: "a Groove Sync follower whose own chart is a B♭ or E♭ PDF standing in reads the key-change toast as "Key: concert Fm", not "Key: Fm"."

**Files:**
- Modify: `frontend/src/utils/standInLogic.ts` (new export beside `standInLine`)
- Modify: the content file `standInLogic.ts` already imports as `copy` (new key `standIn.keyChangeConcert`: `"Key: concert {key}"`)
- Modify: `frontend/src/components/GrooveSyncFollower.tsx:1045`
- Test: `frontend/src/utils/standInLogic.test.ts`, and the existing follower component test that covers the stand-in line

**Interfaces:**
- Produces: `export function standInKeyChangeText(s: StandIn | null, leaderKey: string): string | null`. It returns the toast text when `s` is the reader's uploaded PDF written for a transposing part, and null otherwise. "Transposing part" is decided by the same test `theirKeyText` in this file uses for its "concert" marker; reuse it, do not write a second one. The key is formatted as `keyChangeNoticeText` formats it (`formatKey`).

- [ ] **Step 1: Write the failing tests in `standInLogic.test.ts`,** using that file's existing fixtures for a B♭ PDF, an E♭ PDF, a concert PDF, a bass-clef PDF and a score standing in:

```ts
expect(standInKeyChangeText(bbPdfStandIn, 'fm')).toBe('Key: concert Fm');
expect(standInKeyChangeText(ebPdfStandIn, 'ef')).toBe('Key: concert E♭');
expect(standInKeyChangeText(concertPdfStandIn, 'fm')).toBeNull();
expect(standInKeyChangeText(bassPdfStandIn, 'fm')).toBeNull();
expect(standInKeyChangeText(scoreStandIn, 'fm')).toBeNull();
expect(standInKeyChangeText(hashMatchStandIn, 'fm')).toBeNull();
expect(standInKeyChangeText(null, 'fm')).toBeNull();
```

- [ ] **Step 2: Run them.** Expected: fail, `standInKeyChangeText` is not exported.

- [ ] **Step 3: Implement it.**

- [ ] **Step 4: Mount it.** `GrooveSyncFollower.tsx:1045` today: `const changeNotification = keyChangeNotification || octaveChangeNotification;`. The stand-in is known at line 1060 (`standIn`, `currentSong`, `ownCopyShown`). When `keyChangeNotification` is set and `standIn && currentSong && ownCopyShown`, the toast is `standInKeyChangeText(standIn, currentSong.concertKey) ?? keyChangeNotification`. The reducer (`grooveSyncReducer.ts:273`) and `keyChangeNoticeText` are not changed.

- [ ] **Step 5: Test at the parent.** In the follower's component test, with a B♭ PDF standing in and a key-change notification of "Key: Fm" from the context, the toast reads "Key: concert Fm"; with the leader's own chart on screen it reads "Key: Fm".

- [ ] **Step 6: Gates.** Expected: all pass.

- [ ] **Step 7: Commit and open the pull request.** Title: `Web: a follower on a B♭ or E♭ PDF reads the leader's key change as a concert key.`

### Task C: one "Lyrics" heading in Chart Options

Ruling: "Chart Options shows one "Lyrics" heading, not two; the lyric-language group takes another heading. The Settings rows keep their wording."

**Files:**
- Modify: `frontend/src/components/ChartOptionsModal.tsx:128-133` (`CATEGORY_LABELS.language`)
- Test: the existing `ChartOptionsModal` component test

Today the three-state Lyrics row is headed `CHART_LAYOUT_COPY.lyricsRowLabel` ("Lyrics", `chartLayoutCopy.ts:8`) and the `language` option group is headed `CATEGORY_LABELS.language`, also "Lyrics" (rendered at line 752).

- [ ] **Step 1: Write the failing test.** Render Chart Options for a song with a lyric-language choice and lyrics: `expect(screen.getAllByText('Lyrics')).toHaveLength(1)` and `expect(screen.getByText('Lyric language')).toBeInTheDocument()`. A second case with `hasLyrics: false`: "Lyric language" is still shown and "Lyrics" is absent.

- [ ] **Step 2: Run it.** Expected: fail, two "Lyrics".

- [ ] **Step 3: Set `CATEGORY_LABELS.language` to `'Lyric language'`.** Before that, read the `language` options in `format_registry.py` and the registry the modal reads: if any option in that category is not a language choice, stop and report instead of renaming.

- [ ] **Step 4: Gates, then `grep -rn "'Lyrics'" frontend/e2e`** and fix any spec that counted on the second heading. Expected: all pass.

- [ ] **Step 5: Commit and open the pull request.** Title: `Web: Chart Options has one Lyrics heading; the language choices are headed Lyric language.`
