# MusicXML import: a Sibelius export becomes a chord chart that changes key

Status: approved by Nico 2026-12-04. Build plan:
`docs/superpowers/plans/2026-12-04-musicxml-import.md`. Platform: **Web**. No Backend work.
This is Phase 6 of `2026-11-30-chart-import-design.md`, moved up (Nico, 11-30:
the tester wants to export from Sibelius, "not just pdfs").

## Why now

Chart import takes PDFs. A PDF is fixed pages: it does not change key and a
horn player needs their own copy. A tester keeps his tunes in Sibelius and can
export MusicXML, which holds the chords, bars and words as data. From it we
can write a BarStock score, the one format of ours that a person holds in
Drive, edits in SongForge and reads in any key.

## Already ruled (2026-11-30), not reopened

- A MusicXML file becomes a BarStock score, parsed in the browser.
- It goes through the same review list as PDFs.
- Melody is dropped in this pass and the review row says so. A LilyPond score
  with melody is a later pass.
- Import needs Drive.
- MIDI is not planned.

## Ruled 2026-12-04 (Nico, each as recommended)

1. **A transposed part is converted to concert**, from the file's own
   `<transpose>`. The review row says what was read ("Read from a Bb part,
   stored in concert C") and the key stays editable there.
2. **Repeats and endings are unfolded** into linear bars. A 16-bar repeat is
   written twice; verse 2 sits under the second pass. BarStock gains no repeat
   syntax.
3. **The original file is kept** in the person's Drive beside the chart, so a
   later pass can derive again without a new export.
4. **A malformed file gets a best-effort read** and a note on its review row
   naming the bar to check. It is not refused.
5. **`.mxl` is in the first build.** It is the same document in a zip.

Defaults taken with those:

- A chord placed off the beat is written as a push onto the next beat
  (`>G7`), as the chords view writes it. (First drafted as "snaps to the
  nearest beat"; the projection already does better.)
- A chord BarStock does not name is written as the nearest name it has
  (augmented with an added seventh is `7#5`). One with no near name keeps its
  root and plain quality, and the row carries a note.
- "Swing" and the writer's text notes become `#` comment lines.
- The title is the first non-blank line of the work title. A second line
  ("aka Coffee Grinder") is dropped. The row stays editable.
- Section letters are read from rehearsal marks and from boxed text ("A" in a
  rectangle), both of which Sibelius writes.
- Test fixtures are synthetic files written for the tests. The tester's tunes
  and their lyrics stay out of the public repo.

## What the samples showed

Three tunes exported from Sibelius 25.12 ("Direct export, not from Dolet"),
MusicXML 3.0, `score-partwise`. Read on the laptop, 2026-12-04.

- One part, one staff, one voice, 4/4 throughout, no pickup, no key or time
  change, no segno, coda or jump.
- Chords are `<harmony>` elements. Kinds seen: major, minor, dominant,
  minor-seventh, major-sixth, minor-sixth, dominant-ninth, augmented. Degrees
  seen: an added seventh on augmented, a flat fifth. Six slash chords.
- **All three are the Bb clarinet part** (`<transpose>` chromatic -2). Key
  and chords are a tone above concert. The concert key appears only as text.
- Every tune repeats. One has a first and second ending whose markup is
  wrong: both endings start on the same barline, the first never stops, and
  the backward repeat has no forward repeat.
- Two have lyrics. One has a second verse under its second half only. Verse
  numbers are strings ("part1verse1"), not integers.
- Chords sit off the beat in three bars (beat 2.5 in one).
- A tempo mark in one tune; none in the others.
- Section letters as `<rehearsal>` in one tune, as boxed `<words>` in another.
- `.mxl` is a zip of `META-INF/container.xml` and one `.xml`.

## What the person does

1. Taps Import and picks files, or drops them: `.musicxml`, `.xml` and `.mxl`
   now pass beside PDFs, in one batch if they like.
2. Sees the review list. A score's row shows title, composer and key, read
   from the file, and three lines PDFs do not have:
   - "Chord chart, changes key" (what this row becomes);
   - "Melody is not kept";
   - any reading note ("Read from a Bb part, stored in concert C"; "The
     endings in this file were unclear: check bar 32").
3. Taps Import. The chart and its source file go to Drive.
4. Finds the chart in Browse as a BarStock score. It opens in the BarStock
   viewer, changes key in Chart Options, and opens in SongForge to edit.
   Beside a PDF of the same title it is a second version of the song, by the
   title grouping already built.

## How a file is read

All on the device. Pure functions over a parsed document, in
`frontend/src/lib/musicXml/`, by the extract-and-test pattern.

1. **Open.** `.mxl`: unzip with `fflate` (already a dependency), read
   `META-INF/container.xml`, take its root file. Then `DOMParser`. Only
   `score-partwise` is read; `score-timewise` gets the note "this kind of
   MusicXML is not read yet" and is not imported.
2. **Pick the part.** The first part that has `<harmony>` elements. A file
   with no chord symbols is not imported and its row says "No chord symbols
   in this file".
3. **Read bars.** Per measure: the harmonies with their beat (from the
   running `<duration>` total and `<divisions>`), lyric syllables per verse,
   barline repeats and endings, rehearsal marks and boxed text, time and key
   changes, the `implicit` flag of a pickup.
4. **Read the form.** Pair repeats. A backward repeat with no forward repeat
   runs from the start (or from the last double bar or section mark). Endings
   are attached to the repeat they sit in. Where the markup contradicts
   itself, take the reading a player would (ending 1, repeat, ending 2) and
   record a note with the bar number.
5. **To concert.** Shift every chord root and bass, and the key, by the
   part's `<transpose>` chromatic value. No `<transpose>`: the part is in
   concert.
6. **Write BarStock.** Build the same form shape the chords view uses
   (`CoreForm`, `frontend/src/lib/coreForm.ts`, whose kinds, degrees and
   repeat terms are MusicXML's own) and project it with `formToBarstock`
   (`frontend/src/lib/formProjectionLogic.ts`). That function walks the
   form's `order`, the list of bar numbers as played, and puts each verse
   under its pass. So unfolding is the importer's job: step 4 yields `order`
   (endings included) and the repeat spans. Sibelius's verse names
   ("part1verse2") are mapped to 1, 2, 3 in the order met. Add the `Author:`
   header and the comment lines after.
7. **Check.** The text is run through `parseChart`. A chord it rejects is
   rewritten by the nearest-name rule and noted.

What is read from where:

- Title: `work-title`, else `movement-title`, else the first title credit,
  else the file name.
- Composer: `identification/creator[@type=composer]`, else the first
  composer credit.
- Key: the first key signature and mode, moved to concert.
- Tempo: a metronome mark, else `<sound tempo>`, else none.
- Time: the first time signature. A change of time mid-tune is not in
  BarStock: the first is kept and the row carries a note.

## What is stored

- **The chart**: a BarStock text file in the person's charts folder, written
  by `saveBarstockChart` as SongForge does, with a chart id.
- **The source**: the file as picked (`.musicxml` or `.mxl`), in the same
  folder, tagged as the source of that chart id. It is not a chart: it is not
  listed in Browse, counted or opened. Deleting the chart deletes it.
  The plan settles the tag names and confirms how `listCharts` filters.
- Nothing in Firestore and nothing on our server.

## Duplicates

- The same source file picked twice in a batch, or already held as a source:
  the row is blocked, as for an identical PDF.
- A title already held as a BarStock score: blocked, by the duplicate-title
  rule every save has. The person renames the row or skips it.
- A title held only as a PDF, or in the catalog: allowed. It is another
  version of the song.

## Out of scope

- Melody, and a LilyPond score from MusicXML.
- More than one part or staff: the first part with chords is read.
- Repeat or ending syntax in BarStock.
- A form file stored for an imported chart, and the chords view on it.
- Accounts with no Drive.
- MuseScore `.mscz` files. MuseScore exports MusicXML, which this reads; a
  native reader is its own issue.
- MusicXML out.

## Build

One PR, by SDD, with a plan file. In order:

1. The reader: open, pick the part, bars, form, to concert. Synthetic
   fixtures, one per behaviour: a plain 32 bars; a Bb part; a repeat with two
   endings; the malformed endings; two verses; an off-beat chord; a chord
   with degrees; boxed section letters; a file with no chords; an `.mxl`.
2. The writer: form shape to BarStock, the nearest-name rule, the check.
3. The review list: the new file kinds, the row's lines and notes, the
   duplicate rules.
4. The stores: the chart and its source, and the delete.
5. A check by hand of the three real exports on the laptop, outside the repo:
   each imports, reads in concert, and matches its concert PDF bar for bar.

Reader-facing text goes in the copy file the import dialogs already use.

## Risks

- **Other writers.** Only Sibelius was seen. MuseScore, NoteFlight and iReal
  Pro place chords and repeats their own way. The reader notes what it
  cannot place and never fails silently; a second writer's export is asked
  for before the email goes out.
- **Unfolded length.** A tune with repeats is twice as long on the page. It
  is correct and readable; if testers object, repeat syntax in BarStock is
  the answer and it is a larger piece.
- **The form reading of a bad file** may be wrong. The note names the bar and
  SongForge is the repair.
