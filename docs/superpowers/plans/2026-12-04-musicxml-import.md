# MusicXML import: build plan

**Goal:** a `.musicxml`, `.xml` or `.mxl` file picked in Import becomes a
BarStock score in the person's Drive, in concert pitch, with its repeats
unfolded and its words under the right pass. The source file is kept beside it.

**Platform:** **Web.** No Backend change, no `firestore.rules` change, no new
npm dependency (`fflate` is already there).

**Spec:** `docs/superpowers/specs/2026-12-04-musicxml-import-design.md` (ruled
2026-12-04). Parent: `docs/superpowers/specs/2026-11-30-chart-import-design.md`.

**Branch:** `web/musicxml-import`. One PR when Task 6 is done. Tasks 1 to 3
are pure modules nothing mounts yet, so the branch is safe to leave between
sessions.

## Constraints

- File tools and absolute paths; never `cd dir && cmd` in Bash. Never read a
  `.env` file. Nothing under `lilypond-data/`.
- Commit subjects start `Web:`. One commit per task.
- Gates per task: the task's tests, then `npm --prefix frontend test`,
  `npm --prefix frontend run lint`, `npm --prefix frontend run build`. All
  green except `src/hooks/useIncludeStamp.import.test.tsx` (laptop only).
- Extract-and-test. The reader and writer are pure functions over a parsed
  document. Tests that need `DOMParser` start with
  `// @vitest-environment jsdom` (the default environment is `node`).
- Fixtures are synthetic, built in the tests by a small helper
  (`musicXmlFixture.ts`). The tester's three exports stay outside the repo, at
  `~/Library/CloudStorage/Dropbox/Sib exports for MusicForge/`.
- Reader-facing text goes in `frontend/src/content/musicXmlImport.json`. The
  pure modules return typed notes (`{ kind, bar }`), never sentences.
- No new telemetry. Console lines never name a title.
- Words: the result is a **score** (a BarStock score); the picked file is the
  **source**.

## What the code already gives

- `formToBarstock` (`frontend/src/lib/formProjectionLogic.ts`) writes BarStock
  from a `CoreForm` (`frontend/src/lib/coreForm.ts`). It walks `form.order`
  (bar numbers as played), so **unfolding is whoever fills `order`**. It reads
  `form.form` only for repeat spans, to pick the verse of a pass.
- It already places an off-beat chord: one in the second half of a slot is
  written as a push (`>D7`) on the next slot. So the spec's "snaps to the
  nearest beat" is done better than the spec says, with no new code.
- A harmony in a form is `{ at, root, kind, text, bass?, degrees? }`: `at` is
  a fraction of a whole note from the bar's start ("0", "1/2", "3/8"), `root`
  and `bass` are display names ("Bb", "F#"), `text` is the BarStock quality
  ("m7", "7#5"). The Python table from quality to MusicXML kind and degrees is
  `tools/core_form_chords.py` `DISPLAY_TO_KIND`; the importer needs its
  inverse, in TypeScript.
- A pickup is measure `n: 0`; a bar of odd length carries `len`.
- `lilyToChartKey` passes a display key ("Bb", "F#m") through unchanged.

## Tasks

### Task 1. The reader (done 2026-12-04)

`frontend/src/lib/musicXml/musicXmlRead.ts`, test beside it.

`readMusicXml(doc: Document): ReadResult`: a `ReadScore` or
`{ ok: false, reason: 'notMusicXml' | 'timewise' | 'noChords' }`.

- Root must be `score-partwise`. The part is the first with a `<harmony>`.
- Title: `work-title`, else `movement-title`, else a `credit` of type title;
  first non-blank line. Composer: `creator[type=composer]`, else a composer
  credit.
- Per measure, with a running cursor in divisions (`<note>` without `<chord/>`
  or `<grace/>` advances, `<backup>` and `<forward>` move it, `<divisions>`
  may change):
  - harmonies: root step and alter, kind, degrees, bass, `at` from the cursor
    plus `<offset>`;
  - lyrics by verse name (`number`, else `name`), with syllabic and `at`;
  - barlines: forward and backward repeat (`times`), ending start numbers,
    ending stop or discontinue;
  - `<rehearsal>` text and boxed `<words>` (an enclosure, three characters or
    fewer) as section names; other `<words>` as texts;
  - key (`fifths`, `mode`), time, `<transpose>` (`chromatic`, `diatonic`),
    tempo (`<metronome>` per-minute, else `<sound tempo>`);
  - `implicit="yes"` on the first measure is the pickup;
  - a jump (`<sound>` with `dacapo`, `dalsegno`, `segno`, `coda`, `tocoda` or
    `fine`) is recorded as a note. It is not unfolded in this build.
- Bars are numbered 1, 2, 3 in file order (the pickup is 0), not by the
  `number` attribute, which a writer may repeat or skip.

### Task 2. The form (done 2026-12-04)

`frontend/src/lib/musicXml/musicXmlForm.ts`, test beside it.

`readForm(measures): { repeats, order, notes }`.

- Endings, in file order. A second ending that starts on the bar where
  another just started is malformed: it waits and starts on the bar after the
  first one closes. An ending closes on its stop, on a backward repeat, or on
  the bar before the next ending starts. Each repair adds
  `{ kind: 'endingsUnclear', bar }`.
- Repeats. A backward repeat runs from the nearest unmatched forward repeat,
  else from the bar after the last repeat, else from bar 1. Endings on or
  straight after its bar join it; `to` is the last ending's last bar.
  `times` is the greatest of 2, the barline's `times` and the highest ending
  number.
- Order. Per repeat and pass: the body up to the first ending, then the
  ending whose numbers hold the pass. Then on to the next repeat. Several
  repeats in a row are read; a repeat inside a repeat is not (a note).

### Task 3. Chords, concert pitch and the writer (done 2026-12-04)

`musicXmlChords.ts` and `musicXmlToBarstock.ts`, tests beside them.

- `chordText(kind, degrees)`: the BarStock quality. The table is
  `DISPLAY_TO_KIND` inverted, keyed on kind plus its degrees as
  `value:alter`, ignoring add or alter (writers disagree on it). Extra rows
  for what Sibelius writes: augmented with an added seventh is `7#5`;
  minor-seventh with a flat fifth is `m7b5`. No row: the kind alone, and a
  `{ kind: 'chordSimplified', bar, chord }` note. Kind `none` is N.C.
- `transposePitch(step, alter, chromatic, diatonic)`: a root or bass moved to
  concert, spelled by the diatonic step, respelled if it comes out a double
  flat or sharp. No `<diatonic>`: the step count nearest the chromatic.
- `keyName(fifths, mode)` and the concert key (fifths moved by the chromatic).
- `musicXmlToBarstock(score)`: builds the `CoreForm`, calls `formToBarstock`
  with lyrics on, adds `Author:` under `Title:` and the texts as `#` lines.
  Verse names map to 1, 2, 3 in the order met. Returns
  `{ title, composer, key, tempoBpm, time, barstock, notes, part }` where
  `part` is the written pitch of the part ("Bb") or null for concert.
- No `validateChord` pass: the projection already writes these same
  qualities for catalog charts, and some of them (`6/9`, `maj13#11`) are
  outside the editor's list. Only a chord written more simply is noted.

### Task 4. Opening a file

`frontend/src/lib/musicXml/musicXmlOpen.ts`.

- `openMusicXml(bytes, fileName)`: `.mxl` (or a zip signature) is unzipped
  with `fflate`'s `unzipSync`; `META-INF/container.xml` names the root file,
  else the first `.xml` or `.musicxml` not under `META-INF`. Refuse an
  archive whose root file is over 20 MB unpacked. Then `DOMParser`,
  `application/xml`; a `parsererror` document is `notMusicXml`.
- `importMusicXml(bytes, fileName)`: open, `readMusicXml`,
  `musicXmlToBarstock`. The one call the dialog makes.
- Test with a zip built in the test by `zipSync`.

### Task 5. The review list and the dialogs

Read first: `components/ImportPdfsDialog.tsx`, `components/AddChartDialog.tsx`
(`accept="application/pdf"`, line 181), `services/importGuess.ts`,
`utils/importReviewLogic.ts` (`ReviewRow`, `RowNote`, `BLOCKING`).

- The file inputs and the drop target take `.musicxml`, `.xml`, `.mxl`.
- A score row: title, composer and key from `importMusicXml`; "written for"
  is not asked (the score is concert). Lines under it from the content file:
  what it becomes, "Melody is not kept", and one per note.
- New `RowNote` kinds: `notMusicXml`, `noChords`, `timewise` (blocking);
  `scoreTitleHeld` (blocking: the duplicate-title rule of
  `saveBarstockChart`); `sourceHeld` (blocking: the same source already
  imported, by sha256).
- State what each mount site does with the row's result, and test at the
  parent (`App.tsx:1921` and `1932`).

### Task 6. The stores

Read first: `storage/chartStore.ts`, `storage/driveChartStore.ts`
(`saveBarstockChart` line 123, `chartAppProperties`, how `listCharts`
filters), the in-memory store the tests use.

- Save the score with `saveBarstockChart`, with a chart id as an upload gets.
- Save the source in the same folder with `mfKind` set so `listCharts` skips
  it, and `mfSourceOf` holding the chart id, `mfSha256` its hash.
- `deleteChart` of the score deletes its source.
- Settle here: whether a source counts toward any chart count or quota line,
  and that a bundle export leaves sources out.

### Task 7. The three real exports, by hand

On the laptop, outside the repo: import each of the tester's files on
`http://localhost:5180`, and compare the chart with its concert PDF bar for
bar. 26 Miles must read ending 1 at bar 32 and ending 2 at bar 33, in
concert C. Record what differs in the PR body. Then a second writer's export
(MuseScore) before the email goes out.

## Seen on the three real exports (2026-12-04, Tasks 1 to 3 only)

Converted on the laptop by a throwaway test, not kept. Not yet compared with
the concert PDFs bar for bar (Task 7).

- All three read as Bb parts and come out in concert: C, F and Bb, matching
  each file's own "Concert Key" text.
- 26 Miles: 64 bars, bars 1 to 32 then 1 to 31 and 33, with the note
  "endings unclear, bar 32". Verse 2 sits under the second pass from bar 16;
  bars 1 to 15 of that pass have no words (Open 1).
- I'll Be a Friend with Pleasure: `D+7` is written `C7#5` in concert; the
  plain augmented chord is written `Daug`. Sections A and B, played twice.
- Moulin à Café: title "Moulin a Cafe", the boxed A and B as sections, each
  played twice, Sibelius's four text notes as comments.
- Joined syllables read as one word ("Twentysix"), as the chords view does.

## Open, for Nico

1. **A later verse written under part of a repeat.** 26 Miles has verse 2
   under bars 16 to 31 only. As built, the second pass shows no words for
   bars 1 to 15. The other reading repeats verse 1 there.
2. **Jumps** (D.C., D.S., To Coda, Fine) are noted, not unfolded. The parent
   spec lists jumps as read. None of the three samples has one.
3. **A repeat inside a repeat** is noted and read as written order.
4. **A second pass can start in the middle of a row.** Bars run four to a
   row whatever the pass, as in the chords view, unless a section letter
   starts there. A row break at each pass would read better; it is a change
   to `formToBarstock`, so the chords view would change with it.
