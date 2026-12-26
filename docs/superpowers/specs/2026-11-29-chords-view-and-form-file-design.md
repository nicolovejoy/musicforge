# Chords view of a LilyPond chart, and the form file behind it

DRAFT 2, 2026-11-29. Platform: **Both** (Web and Backend), plus the catalog workflow in Eric's repo, which is ours to change. Answers #1087; the short form is #1090; melody playback (#1105, spike merged as #1126) reads the same file and is out of scope here except for what the file must carry. Nothing is built. All seven proposals were ruled on 2026-11-29 as recommended (section "Ruled 2026-11-29: the seven proposals").

## Intent

The bass player asked for Eric's charts without the melody. A chords view shows the chords and the words of a Core, four bars to a row, as large as they go, drawn by the BarStock viewer. It is a second view of the same chart, made for every Core with no hand work.

To draw it the device needs to know, per bar, which chords and which words fall there, and in which order the bars are played. One small file per Core holds that. Melody playback needs the same played order to unfold repeats, so the file is designed once for both.

## Ruled

**Nico, 2026-11-25** (#1087)
- Not engraved by LilyPond. The chords and words of a Core are projected into BarStock.
- Two views, both square: chords with lyrics, and chords alone.
- A second view of the same chart, not a separate catalog entry.
- Every Core, made on the fly, no per-song hand work.
- The first build writes every verse out with its chords. The short form is #1090.
- The Core is read at catalog build. The workflow writes a small data file per Core and the device turns it into the BarStock view.
- Four bars to a row, always, with a new row at each section name. A section whose length is not a multiple of four ends on a short row.
- A switch in Chart Options turns chords over later verses on or off.

**The bass player, reported 2026-11-27**
- Chords as large as they go, filling the screen.

**Nico, 2026-11-29**
1. The per-Core file carries the form as well as the chords and words: repeats, first and second endings, the coda jump. Melody playback reads the same file. His wish for the format: "ideally in a barstock format or barstock compatible format, but happy to discuss. music.xml?"
2. Melody playback will unfold repeats in our own player, by replaying bars of the flat MIDI in played order, using this file. No change to Eric's `midi.ily`.
3. The chords view writes repeats out in full on the first build.
4. Order: chords view first, playback second.
5. Playback lands inside the chords view first, with the current row highlighted.

6. The file is our own JSON with MusicXML 4.0's vocabulary, projected to BarStock text on the device ("unless there's an agreed upon format out there that we should be using"). A separate research pass the same day found none that fits as the file itself: section "Why not an existing format".
7. The seven proposals below are accepted as recommended ("i agree with your reco's"): the view is neither a rendition setting nor stored at first, with its sub-options under "Your view"; the switch stays in the viewer toolbar; a form that cannot be worked out is shown as written; a repeat with no second verse is chords alone on pass 2; the form step never blocks a catalog push; `afterText` stanzas wait for the short form. This places the 2026-11-25 switch for chords over later verses in Chart Options' "Your view" section.

Noted for playback, not designed here: Nico's by-ear verdict on the spike is that it needs a settable swing amount and better instrument sounds.

## What exists today (read in the code)

- **A chart switcher already exists** (#267, camp-era). `PDFViewer.tsx` shows a toolbar row with the accessible name "Chord chart" when it is handed `onOpenChordChart`; `BarstockViewer.tsx` shows "Sheet music" when handed `onBackToSheet`, and an "Auto-converted" tag when `derived` is set. `App.tsx` reads the chart with `useDerivedChart` and passes `songViewer.switchToDerivedChart(derivedChart)`. The reducer (`hooks/songViewerReducer.ts`) has `SWITCH_TO_DERIVED_CHART`, which swaps the sheet for a BarStock viewer that carries the sheet's rendition and keeps the sheet in `sheetReturn`, and `SWITCH_TO_SHEET`, which restores it and emits `REGENERATE_PDF` when the key moved meanwhile.
- **Its source is not a base.** The chart text comes from the Firestore collection `derivedCharts`, written by `tools/materialize_barstock_derived.py` from the text parser `tools/ly_to_barstock.py`. The issue says it is live on 45 songs and drops repeat marks (not counted here). The probe below found the text parser agrees with LilyPond's bar count on 71 percent of Cores.
- **Groove Sync already follows it.** A leader on a derived chart broadcasts `source: barstock` under the LilyPond song's title; a follower resolves `derived` in `resolveFollowerChartSource` (`utils/grooveSyncHelpers.ts`) and reads the same `derivedCharts` doc (`docs/GROOVE_SYNC.md`, "Follower chart resolution").
- **The BarStock viewer's one entry is chart text.** `BarstockViewer` takes `chartContent`, parses it with `parseChart` (`lib/chartParser.ts`; the WASM core through `lib/barstockCore.ts`, the TypeScript parser as fallback) and builds the page with `buildPrintChart` (`lib/printChartModel.ts`). Each bars line is one row. Transposition is `transposeChord` from the text's `Key:` header to the view key. The playhead (`lineRowStarts`, `components/barstockPagedPlayhead.ts`), print, numerals and written pitch all hang off that model.
- **The page fit only shrinks.** `SONGBOOK_SCALE_LADDER` in `lib/songbookFit.ts` is `[1, 0.85, 0.72]`; the reader's text step (`lib/songbookTextStep.ts`) runs from -1 to +3 at a factor of 1.15. Nothing enlarges a short chart to fill the screen. The fit code was not read beyond these constants.
- **Each Core is already in a public bucket by hash.** The workflow (`.github/workflows/update-catalog.yml`, copied to Eric's repo) runs `tools/stage_device_library.py` and copies `neonscribe/cores/<sha256>.ly` and `neonscribe/includes/<includeVersion>.zip` to `musicforge-bundles`, before `catalog.db` is uploaded. Every one of Eric's rows carries the hash (`chart_sha256`). The device keeps the Cores in IndexedDB `musicforge-mirror` (`storage/scoreMirror.ts`: stores `scores`, `includes`, `pdfs`, opened at version 1) and fetches them with `coreUrl` (`utils/deviceLibraryLogic.ts`).
- **The workflow has no LilyPond.** It sets up Python only. LilyPond 2.26.0 is installed in the `Dockerfile`, from the GitLab release tarball.

## What BarStock text can and cannot hold (checked)

Checked against `docs/song-formats.md` and the parser (`barstock-core/src/parser.rs`, `ast.rs`; `lib/chordLyricAlign.ts`).

- **Repeats, endings, coda jump: no.** The model is sections of bars lines, lyrics lines and breaks. There is no repeat, ending or jump token.
- **More than one verse over the same bars: partly.** One lyrics line pairs with the bars line above it. A later section with the same label, or a `[1.1]` under `[1]`, and no bars of its own inherits the chords (`apply_inheritance`). So verses can share chords as whole sections, written out one after another. Two verses under one row cannot be said.
- **A chord off the beat: no.** A bar is a list of slots; `/` repeats the chord for a beat. Nothing places a chord on beat 2.5. The push mark `>` ("anticipate the beat") is the nearest thing.
- **Which written bar a played bar came from: no.** A measure has slots and nothing else; `#` comment lines are dropped by the parser.
- **Words under an exact chord: yes.** A caret pins a fragment to a slot, a caret inside a word joins without a space, and text before the first caret is a pickup (`alignLyricToSlots`).

So BarStock text can hold the chords view once it is unfolded, and cannot hold the form. The claim that it cannot hold several verses at all needs the qualification above.

## Evidence: the probe (measured 2026-11-29)

A probe, not reviewed code. It was in `tools/spike/core-form-probe/` (`form-probe.ily`, `post.py`, five results in `out/`, a README) and was deleted when its engravers moved to `lilypond/core-form.ily`, with recorded logs in `tools/fixtures/core-form/`. `git checkout 06331069 -- tools/spike/core-form-probe/` brings it back.

- **Method.** Three engravers made with `make-engraver`, added by a top-level `\layout { \context { \Score \consists ... } }` placed before the Core include in the wrapper. No Include or Core is edited. The Score engraver listens for volta-repeat-start, volta-repeat-end, alternative and text-mark events and records a bar whenever `measurePosition` is 0. The ChordNames engraver listens for note events (exact pitches, bass and inversion flags). The Lyrics engraver listens for lyric, hyphen and extender events, one instance per verse. Each record carries the absolute moment.
- **Coverage and cost.** All 844 Cores compiled with the probe attached and each wrote a log: 55 s wall on 8 processes, PDFs included. No measurable extra time per Core (0.35 to 0.40 s with or without). The probe's JSON is 3.9 to 7.6 KB per Core.
- **Five Cores matched known figures.** Can't Help Lovin' Dat Man: 26 written bars, 32 played, endings at bars 7-8 and 9-10. I Got Rhythm: 35 written, 66 played; "To Coda Last Time" is a text mark at the end of bar 31, the coda starts at bar 33; order 1-32, 1-31, 33-35. How Long Has This Been Going On?: 32 written, 64 played. St. Louis Blues: a pickup of 3/8 as bar 0, 34 written, 40 played. All of Me: 32 bars, no form events.
- **Faults found.**
  - The flattened chord text loses accidentals ("E flat over B flat" reads `E♭/B`, `7(#5)` reads `7(5)`), so chord symbols must be built from the pitches.
  - The chord text does carry one thing the pitches lack: brackets round an optional turnaround. Bars 25 and 26 of Can't Help Lovin' Dat Man read `(CMI7` and `...7)` in `out/canthelp.json`.
  - Bar 6 of the same Core is written `cf2:7`, its pitches are C flat, and the page text reads `B7`. Whether the page respells is not investigated.
  - Volta events arrive twice and need de-duplication.
  - The played-order rule handles one repeat only.
  - The engravers record nothing in a `\midi`-only compile. The file must come from the printed compile at build time.
- **The corpus.** 63 Cores have more than one repeat; 21 have a repeat count other than 2; 54 produce several scores, each restarting at bar 1. 124 Cores have a To Coda text and 51 a D.S. or D.C. text; 85 distinct instruction strings in all. The coda text comes from `modern-codas.ily`. Not recoverable from text: what "last time" means in passes, "after solos", "repeat until cue". 91 Cores use a LeadingEighth variable, which adds an eighth of lead-in to the MIDI.
- **Words.** Later verses in the five are `\lyricmode` aligned to the melody (119 Cores have `refrainLyricsTwo`, 10 a third), so the words per bar are exact per verse. Verses are often partial. 112 Cores define `afterText` markup, some of it stanza text with no bar alignment. St. Louis Blues holds `_` placeholder lyrics (a single space in the probe's output), which must be filtered.
- **This changes one premise of 2026-11-25.** That ruling's third point spread "later verses, which exist only as stanza text" evenly over four-bar rows. For the 119 Cores with an aligned second verse no spreading is needed. It still applies to `afterText` stanzas (proposal 7).

## Design

### 1. Where the file is made and stored (Backend, workflow)

- A new tool, `tools/build_core_forms.py` (name proposed), runs in the catalog workflow after "Stage the device library" and before "Copy the device library to S3". For each staged Core it writes a wrapper at the catalog's default key (the standard wrapper's key) that includes the engravers and then the Core, compiles it, and turns the log into the form file. The engravers move from the spike folder to `lilypond/core-form.ily`, beside `lilypond/page-start-clef-key.ily`.
- The workflow gains one step that installs LilyPond 2.26.0 the way the `Dockerfile` does, and one `aws s3 cp --recursive` with `application/json` and the same immutable cache header as the Cores.
- **Path:** `neonscribe/forms/v1/<core sha256>.json` in `musicforge-bundles`. The Core's hash is already on every row, so no row field and no Firestore change is needed. `v1` is the builder's version: a fix to the builder that changes any file's bytes bumps it, because a file named by a hash is cached forever.
- **A limit of naming by Core hash:** the form also depends on the Include set (the coda text is made there). An Include change that alters a form without a Core change would leave a stale file under an unchanged name. The file stamps the `includeVersion` it was built with so this can be seen. Accepted for the first build; open question 6.
- **A failed Core does not stop the catalog.** The device library step refuses the whole push when a Core's bytes are wrong. The form step must not: a Core whose form cannot be built gets no file, the tool exits 0 and prints a report (built, not resolved by reason, failed). It refuses only when fewer than a floor of files were built, as `--min-cores` does.
- The role can put but not list, so every file is copied on each run (about 850 more small PUTs), as the Cores are.
- Rows published by a route other than Eric's workflow (the laptop sync, the staging sync) name hashes the bucket may lack, as the device library spec already notes. Preview shares the bucket with prod.

### 2. Chord symbols from pitches (Backend)

The names must match what BarStock charts show today, so the vocabulary is the display column of `QUALITY_TO_DISPLAY` in `tools/ly_to_barstock.py`, the table the existing derived charts were made with. The viewer's `prettyChord` then draws flats and sharps as it does for every BarStock chart.

- `QUALITY_TO_DISPLAY` is keyed by LilyPond chordmode suffix (`:m7.5-`), and the engraver sees pitches, not the suffix. So the builder holds a second table, interval set to display name, **generated from the first**: each suffix in `QUALITY_TO_DISPLAY` is compiled once on C through the same engraver and its interval set recorded. A test asserts the generated table is what is checked in. No hand-made interval table.
- Root and bass spelling come from the pitch names (`PITCH_TO_DISPLAY`, same file), as the page prints them. Eric's `chordRootNamer` respells the root through `no-double-accidental-pitch` (`Include/utilities.ily`): a double accidental moves one letter, and B sharp, E sharp, C flat and F flat move to the next letter unless the Core sets `keepWeirdAccidentals` (two Cores do). The builder ports that rule, so `cf2:7` gives root `B`. The bass is printed by LilyPond's own note namer, which does not respell (`c/+cf` prints C/C♭), so it stays as written, and so do `pitches`. The bass is the note flagged as bass or inversion.
- An interval set with no entry is not guessed. The chord gets `kind: null`, the Phase 1 report lists every such set with its count, and the table grows until the report is empty. How many sets the 844 Cores use is not measured.
- `chord_converter.py` is not the source: its `QUALITY_MAP` runs the other way (BarStock to LilyPond) and its docstring says only `parse_root` is live.
- `VALID_QUALITIES` in `lib/chartParser.ts` is narrower than `QUALITY_TO_DISPLAY` (it lacks `maj7#11`, for one). It only drives editor warnings, which a read-only view does not show. Not a blocker; noted.
- Brackets round optional chords are read from the chord text and stored as `optional: true`.

### 3. The file's schema (proposal 1 chooses the format)

JSON, UTF-8, one object. Positions and lengths are fractions of a whole note as strings (`"1/2"`), never beats, so 6/8 and 2/2 need no special case.

- `schema` (1), `builder` (`"core-form@1"`), `coreSha256`, `includeVersion`.
- `title`, `key` (the catalog's default key, which is the standard wrapper's key, in catalog form; for 22 Cores it differs from the key in the Core's file name), `time` (the catalog's time signature, null when it has none), `tempoBpm`.
- `pickup`: null, or the pickup's length. A pickup is measure 0.
- `midiLeadIn`: the length of silence the MIDI has before measure 1 or the pickup (`"1/8"` for a LeadingEighth Core, else `"0"`).
- `scores`: how many scores the Core printed. More than one sets `resolved: false` in v1.
- `measures`: one entry per written bar, in written order. Each has `n`, `len` (when it differs from the length of `time`, or from the first full bar when `time` is null), `harmony` and `lyrics`. Bars inside a multi-measure rest are measures of their own.
  - `harmony`: a list of `{ at, root, kind, text, degrees?, bass?, optional?, pitches, intervalSet }`. `at` is the offset in the bar. `kind` is a MusicXML 4.0 `kind-value` (`major-seventh`, `minor-seventh`, `dominant`); `text` is the symbol as BarStock shows it (`maj7`, `m7`, `7`), which is what the projection prints. `degrees` is a list of `{ value, alter, type }` with `type` one of `add`, `alter`, `subtract`, for what `kind` alone does not say (a sharp eleven, a flat nine). `root` and `bass` are spelled as the page prints them (section 2); `pitches` is the spelled list as written. `intervalSet` is the semitones above the root, sorted (`"0,4,7,11"`); when the table has no name for it, `kind` and `text` are null.
  - A rest in the chord line, which the page prints as N.C., is `{ at, root: null, kind: "none", text: "N.C." }` (`none` is MusicXML's kind-value), with no `pitches` and no `intervalSet`.
  - Only one ChordNames context is read: `StdChords` when the Core has it. A second one (`AltChords`) is left out.
  - `lyrics`: an object keyed by verse number (MusicXML's lyric `number`). Each value is a list of `{ at, text, syllabic }`, where `syllabic` is `single`, `begin`, `middle` or `end`. Placeholder and empty syllables are filtered at build.
- `verses`: `{ number, passes }` per verse: the passes of a repeat it is sung on (MusicXML's `time-only`). Verse N on pass N unless the Core says otherwise.
- `sections`: `{ measure, names }`. The rehearsal text is kept as printed. `names` is a list because Eric labels a repeated section once for both passes ("A1,A2").
- `form`: structural events, in MusicXML's terms. `{ type: "repeat", from, to, times, endings: [{ number, from, to }] }` (`times` is what MusicXML puts on the backward repeat; an ending's `number` is a string as in MusicXML, `"1"` or `"1,2"`), `{ type: "toCoda", afterMeasure, pass }`, `{ type: "coda", measure }`, `{ type: "segno", measure }`, `{ type: "dalSegno" | "daCapo", afterMeasure }`, `{ type: "fine", afterMeasure }`.
- `texts`: every instruction text as printed, verbatim: `{ measure, atEnd, text }`. Kept even when a form event was read from it.
- `afterText`: the stanza text below the music, as lines, when the Core has it. No bar alignment.
- `resolved`: true when the builder worked the played order out. `unresolved`: a list of reasons when it did not (`"multi-repeat"`, `"multi-score"`, `"repeat-count"`, `"ds-dc"`, `"instruction"`).
- `order`: the played order, as a list of written measure numbers. When `resolved` is false it is the written order, once. An order that would never play some written measure is not resolved (`"instruction"`).

`order` is our own addition: MusicXML has no played-to-written bar map. It is the field both readers use. The chords view writes its rows in that order. Playback plays bar `order[i]` of the flat MIDI as the i-th bar, offset by `midiLeadIn`. The device holds no form logic; `form` is there for a later reader and for checking `order`.

**Worked example**, Can't Help Lovin' Dat Man, abridged from the probe's `out/canthelp.json` (in `tools/spike/core-form-probe/`, recovered with `git checkout 06331069 -- tools/spike/core-form-probe/`) into this schema. The built file for this Core comes from `tools/fixtures/core-form/canthelp.form.tsv`. Five of the 26 measures are shown, `pitches` only on the first, and most syllables drop `at` and `syllabic` for width. Hashes, tempo and syllable offsets are placeholders; the probe did not keep them.

```json
{
  "schema": 1, "builder": "core-form@1",
  "coreSha256": "<64 hex>", "includeVersion": "<12 hex>",
  "title": "Can't Help Lovin' Dat Man", "key": "ef", "time": "4/4",
  "tempoBpm": null, "pickup": null, "midiLeadIn": "0", "scores": 1,
  "measures": [
    { "n": 1,
      "harmony": [
        { "at": "0", "root": "Eb", "kind": "major-seventh", "text": "maj7", "pitches": ["Eb","G","Bb","D"] },
        { "at": "1/2", "root": "C", "kind": "minor-seventh", "text": "m7", "pitches": ["C","Eb","G","Bb"] } ],
      "lyrics": {
        "1": [ {"at":"0","text":"Fish","syllabic":"single"}, {"text":"got"},
               {"text":"to"}, {"text":"swim"}, {"text":"and"} ],
        "2": [ {"at":"0","text":"Tell","syllabic":"single"}, {"text":"me"},
               {"text":"he's"}, {"text":"la","syllabic":"begin"},
               {"text":"zy,","syllabic":"end"} ] } },
    { "n": 7,
      "harmony": [ { "at": "0", "root": "Eb", "kind": "major-sixth", "text": "6" },
                   { "at": "1/2", "root": "C", "kind": "minor-seventh", "text": "m7" } ],
      "lyrics": { "1": [ {"at":"0","text":"mine.","syllabic":"single"} ] } },
    { "n": 9,
      "harmony": [ { "at": "0", "root": "Eb", "kind": "major-sixth", "text": "6" } ],
      "lyrics": { "2": [ {"at":"0","text":"mine.","syllabic":"single"} ] } },
    { "n": 13,
      "harmony": [ { "at": "0", "root": "Eb", "kind": "major", "text": "", "bass": "Bb" },
                   { "at": "1/2", "root": "C", "kind": "dominant", "text": "7" } ] },
    { "n": 25,
      "harmony": [ { "at": "0", "root": "Eb", "kind": "major-sixth", "text": "6" },
                   { "at": "1/2", "root": "C", "kind": "minor-seventh", "text": "m7", "optional": true } ] }
  ],
  "verses": [ { "number": 1, "passes": [1] }, { "number": 2, "passes": [2] } ],
  "sections": [ { "measure": 1, "names": ["A1","A2"] },
                { "measure": 11, "names": ["B"] },
                { "measure": 19, "names": ["A3"] } ],
  "form": [ { "type": "repeat", "from": 1, "to": 10, "times": 2,
              "endings": [ { "number": "1", "from": 7, "to": 8 },
                           { "number": "2", "from": 9, "to": 10 } ] } ],
  "texts": [], "afterText": [],
  "resolved": true, "unresolved": [],
  "order": [1,2,3,4,5,6,7,8, 1,2,3,4,5,6,9,10,
            11,12,13,14,15,16,17,18, 19,20,21,22,23,24,25,26]
}
```

26 measures written, 32 in `order`, as measured.

### 4. Fetch, offline and a missing file (Web)

- `formUrl(sha256)` beside `coreUrl` in `utils/deviceLibraryLogic.ts`.
- **Kept on the device** in a fourth store, `forms`, keyed by Core hash, in `musicforge-mirror`. The database is opened at version 1 today, so this is its first version bump.
- **Filled by the device library loop**, after the Cores, with the same concurrency and the same rules: it never blocks a chart, a miss is retried on the next pass, and a 403 means not there yet (the bucket answers 403 for a missing key). A form is fetched for each `rel:` score whose hash has none. It is deleted with its `rel:` score. The loop only runs with the device library on and past the consent gate, as today.
- **Fetched on demand** when a person asks for the chords view and the store has no file: one GET, then stored.
- **Size.** 844 files of 3.9 to 7.6 KB as the probe wrote them is 3 to 6 MB before the schema's extra fields. Not measured against the Cores already held, and not measured compressed.
- **Missing file.** The switch to the chords view is offered for every one of Eric's charts (a chart id starting `neonscribe/` with a hash). If the file cannot be had, the viewer stays on the notation and a toast says the chords view is not available for this chart yet. No fallback to `derivedCharts`: two sources for one view would disagree.
- **Charts with no build step** (a LilyPond chart held in Drive, an edited copy, a chart published from SongForge) have no file and are not offered the view in this spec. See open question 5.

### 5. The projection (Web)

One pure function, `formToBarstock(form, options)`, in a new `lib/formProjectionLogic.ts`, returns BarStock text. Text, not the parsed model, because text is the viewer's one entry: the existing switcher action, the Groove Sync follower, print, the playhead, numerals and written pitch all take it as it is, and the result can be read in a test.

- **Headers.** `Title`, `Key` (the Core's own key), `Tempo`, `Time`.
- **Key on view.** The text is always in the Core's key. `switchToDerivedChart` already opens a derived chart at the sheet's `rendition.concertKey` through `resolveBarstockKeys`, and the viewer transposes from the `Key:` header. A key picked in the chords view goes back to the sheet through `SWITCH_TO_SHEET`, as today. The octave has no meaning in this view.
- **Rows.** Walk `order`. Start a new section at every measure that begins a section (`[A1]`; on the second pass of a section named "A1,A2" the label is the second name). Within a section, four measures to a bars line; the last line of a section may be short. A pickup measure is not a row: its words become the text before the first caret of the first row.
- **A bar's slots.** One chord at offset 0: one slot. Chords on beats only: one slot per beat, `/` for a beat that holds the chord before it; two chords splitting a bar in half are written as two slots. A bar with no chord event is `%`, a bar of rest is `-`; a bar with no chord event after a bar that ends on a rest is `-` too (2026-12-26), and so is each one after it until a chord sounds. A chord off the beat is moved to the next beat and marked `>` when it falls in the half beat before it, else moved to the beat it sounds in. An optional chord keeps its brackets only if the parser and `prettyChord` draw them cleanly, which is not checked.
- **Words.** For the k-th time a written measure appears in `order`, use verse k. If verse k has no words in that measure but verse k exists elsewhere in the same repeat, the measure has no words. If the Core has no verse k at all, the pass is chords alone (stated fallback; proposal 5). Each slot gets one caret fragment: the syllables from that slot's offset up to the next slot's. Syllables of one word are joined; a word that spans two slots is split with a caret inside it.
- **Chords alone.** The same bars lines with no lyrics lines.
- **Not resolved.** `order` is the written order, so the view shows the chart as written, once. Every entry of `texts` is written as a plain line above its measure's row ("To Coda Last Time", "Play head twice after solos"). The viewer draws a text line that does not follow a bars line as a note row (`pairLinesFromLines`), so a `;` break goes before it: without one, in the chords-alone view it would pair as the words of the row above.
- **Repeats when resolved.** Written out in full (ruled). Endings need no mark, since each pass shows the bars it plays.

### 6. The mount site (Web)

The existing switcher is the mount. What changes is where the text comes from.

- **`App.tsx` owns the availability and the source.** Today: `derivedChart = useDerivedChart(title, songID, format)` and `onOpenChordChart={derivedChart ? () => songViewer.switchToDerivedChart(derivedChart) : undefined}`. Proposed: a hook `useChordsView(openChartId, openChartVersion)` that returns `{ available, open }`. `available` is true for one of Eric's charts with a hash. `open()` reads the form (store, then network), runs `formToBarstock` and calls `songViewer.switchToDerivedChart` with the text.
- **`PDFViewer` does nothing new with the callback.** It shows the row when handed `onOpenChordChart` and calls it on tap, closing the menu first (`case 'chordChart'`). The row must show a busy state while `open()` waits on the network; that is new.
- **`useSongViewer` / the reducer are unchanged.** `SWITCH_TO_DERIVED_CHART` takes chart text and metadata and does not care where they came from. `sheetReturn`, the rendition carry-over and the key round trip stay.
- **`BarstockViewer` gets two additions.** It already takes `derived` and `onBackToSheet`. It needs the with-lyrics / chords-alone choice and the later-verses switch in its Chart Options (`yourView` prop of `ChartOptionsModal`, drawn by `chartOptions/YourViewSection.tsx`), and a change of either re-runs the projection. So the projection options live with the viewer state: `App` passes a `chordsView` object (the form, the options, an `onOptionsChange`) and derives `chartContent` from it, instead of the reducer holding fixed text. The test is at `App`'s level: change the option, the text handed to `BarstockViewer` changes.
- **Groove Sync follower.** `GrooveSyncFollower.tsx` resolves `derived` to a `derivedCharts` read. It must use the same source as the leader, or leader and follower show different charts under one title. Phase 3 moves it; until then a follower of a leader on the new chords view falls back as it does today for a song with no `derivedCharts` doc (the PDF).
- **`derivedCharts` retires** when the follower has moved: the hook, the service, the materializer and the rule. Its own PR.
  - Done 2026-12-05 (branch `web/retire-derived-charts`): the hook, the service, the follower's read, the rule and the materializer are gone; `tools/delete_derived_charts.py` deletes the documents.
- **Naming.** The row keeps "Chord chart" and "Sheet music" unless Nico rules otherwise (proposal 3). Nothing takes the name "Chart Options" or "Chart Viewing Options". The "Auto-converted" tag stays.
- **Shared patterns.** Both viewers already carry the pair of rows in the same toolbar slot. The chords view is the BarStock viewer, so menus, gestures, auto-hide, print and the metronome are the BarStock viewer's own.

### 7. Chords as large as they go (Web)

The fit ladder tops out at 1, so a 32-bar chart with no lyrics does not grow to fill a tablet. For a chords view the fit needs steps above 1, tried from the largest down, until the chart fits its page. This touches `lib/songbookFit.ts`, which every BarStock chart uses, so it is scoped to charts opened as a chords view (`derived`) in the first build, and judged by eye on an iPad and a phone before anything else is tuned. Not designed further here: the fit code was not read.

## Why not an existing format (research, 2026-11-29)

A separate research pass read the primary specs. Its report is in the session record, not in the repo; what it found:

- **MusicXML 4.0** is the only candidate that holds every item (chord offsets, 33 chord kinds plus degrees, an implicit pickup bar, repeats with `times`, numbered endings, coda and segno jumps, numbered lyric lines). It is a poor file for the device: a lyric must hang on a note, so a chords-and-words file would need placeholder notes, and it has no played-to-written bar map. A synthetic 32-bar tune with two verses was 38.7 KB raw against 3.3 KB as plain JSON (invented data).
- **MNX** is a draft with no chord object yet. **iReal Pro** has no lyrics. **ChordPro** ties a chord to a lyric character, not a bar, and its grids hold no lyrics. **ABC**, **MEI**, **JAMS/Harte**, **OpenLyrics**, MuseScore's own format and Band-in-a-Box each miss required items or have no usable spec or app support.
- **So:** our own JSON, with MusicXML 4.0's terms where it has them (the schema above was brought in line: chord `kind` names with a display `text`, `degrees`, an ending `number` as a string, verses with their passes). MusicXML is the one format to support for import and export, import first.
- Not checked by that pass: whether Noteflight's export carries chord symbols and jumps.

## Ruled 2026-11-29: the seven proposals

Nico accepted every recommendation below ("i agree with your reco's"); proposal 1 after the research above. The text is kept as proposed, for the reasoning.

1. **The file format.** Recommendation: **a small JSON form file is the canonical file, and the device projects it into BarStock text.** The view is BarStock-compatible where it matters, at the viewer's boundary, and the file can hold what BarStock text cannot (section "What BarStock text can and cannot hold"): repeats, endings, the coda jump, two verses over one bar, exact offsets, and which written bar each played bar is, which playback needs to index the MIDI.
   - **MusicXML** holds all of it and is what NoteFlight and MuseScore export. Against it: writing correct MusicXML from LilyPond events is a much larger job than writing our own JSON, the files are far larger, and the device would need a parser. `docs/musicxml-import-feasibility.md` treats MusicXML as an import source, with `music21` on the server, not as a format the browser reads.
   - **The middle course, recommended:** the JSON's vocabulary mirrors MusicXML's concepts (measure; harmony with root, kind, bass and offset; lyric with verse number and syllabic; repeat; ending; coda). A later MusicXML import can then write the same file and get the chords view with no new viewer work.
   - **If BarStock text is to be the file itself,** the format needs: a repeat pair with a count; ending brackets; segno, coda, To Coda, D.S., D.C. and Fine tokens; a way to put more than one lyrics line under one bars line, tagged by verse; a sub-beat chord position; a pickup bar; and a bar identity that survives parsing. Each is a change to `barstock-core` (parser, AST, `SCHEMA_VERSION`), the TypeScript twin, the parity fixtures, the SongForge editor's validation and `docs/song-formats.md`. The viewer would then have to unfold repeats itself. It is a real extension of the format for SongForge authors and worth having for its own sake one day; it is the slow road to the bass player's view.
2. **Is the view a rendition setting or personal?** Today the switch is neither: it is viewer state, stored nowhere, and it travels only through a live Groove Sync share. Recommendation: **keep that for the first build** (nothing enters a `ChartRendition`, so the invariant in `CLAUDE.md` holds), and put the two sub-options (with lyrics or chords alone; chords over later verses) under **"Your view"**, stored per account like the barlines and text size. Then, for the bass player, add a personal preference in Chart Viewing Options, "Open Eric's charts as: Notation / Chords" (Phase 4). Not recommended now: storing the view on a setlist item. It would bind every reader of a shared setlist to chords, and the Layout work showed what a two-level setting costs.
3. **Where the switch sits.** It was assumed to sit in Chart Options. The code has it in the viewer toolbar, as "Chord chart" and "Sheet music". Recommendation: **leave it in the toolbar**: one tap, already built, already followed by Groove Sync. Chart Options holds the sub-options only.
4. **Form that cannot be worked out mechanically** ("after solos", "repeat until cue", "last time" with no count, and at first the multi-repeat, multi-score, D.S. and D.C. Cores). Recommendation: **the chords view shows the chart as written, once, with each instruction as a line of text; playback later plays it straight through once.** The file says so with `resolved: false`.
5. **A repeat with no second verse.** Ruling 3 says repeats are written out in full. For How Long Has This Been Going On?, verse 2 exists and pass 2 gets it. For a Core with a whole-form repeat and one verse, pass 2 has no words. Recommendation: **pass 2 is written as chords alone**, not with verse 1 repeated: it reads as "again", and it does not invent a sung repeat.
6. **The form step never blocks a catalog push.** Recommendation: **yes** (a failed Core gets no file and a report line), unlike the device library step, which gates the push.
7. **`afterText` stanzas.** Recommendation: **out of the first build.** They are printed below the chords view as plain stanzas, with no chords. The 2026-11-25 rule (one stanza line per four-bar row, words spread evenly) and its switch are built with the short form (#1090), where the evenly spread words can be judged against Eric's "Act Naturally Chords" page.

## Phases

1. **The file for every Core, and a report** (Backend). `lilypond/core-form.ily`, `tools/build_core_forms.py`, the generated interval table, the workflow steps. Nothing on the device. Tested: the log-to-form builder as pure functions on recorded logs (the five probe Cores as fixtures, with the measured written and played counts); de-duplication of volta events; the pickup; placeholder syllables; the interval table against `QUALITY_TO_DISPLAY`; the tool's exit codes. A workflow test beside `tools/test_update_catalog_workflow.py`. Delivered with a report: files built, resolved, not resolved by reason, chords with no name by interval set. Check: every one of Eric's rows on prod has a file at its hash, or is named in the report.
2. **The view on the preview host, for a handful of charts** (Web). `formUrl`, an on-demand fetch with no store yet, `formToBarstock`, the hook in `App`, the busy state on the row. Tested: `formToBarstock` on the five fixtures (row counts, section labels across passes, the short row, carets, chords alone, not resolved); the hook's availability rule; `App` handing the projected text to the viewer. By eye, on the preview host: Can't Help Lovin' Dat Man, I Got Rhythm, How Long Has This Been Going On?, St. Louis Blues and All of Me, with lyrics and chords alone, on an iPad and a phone: are the rows square, do the words sit under the right chords, is anything squeezed. Preview shares the bucket with prod, so Phase 1 must have run there first.
3. **Offline, options and Groove Sync** (Web). The `forms` store and the loop fill; the "Your view" rows; the fit above 1; the follower on the new source; then `derivedCharts` retired in its own PR. Tested: the pass plan (which forms to fetch and drop); the store's version bump from 1 with data present; the follower's resolution table (`tests/fixtures/groove-sync-contracts.json` has the cases today). By eye: chords filling the screen on an iPad and on a phone; the view opened in Airplane Mode after a fill; a follower landing on the leader's chords view.
4. **The preference** (Web). "Open Eric's charts as" in Chart Viewing Options, if ruled.
5. **More form** (Backend). Multi-repeat, repeat counts, D.S. and D.C., driven by the Phase 1 report, each raising the resolved count. Bumps the builder version.

The short form (#1090) and playback (#1105) are their own specs.

## Open questions and risks

1. **Multi-repeat forms (63 Cores) and counts other than 2 (21).** Probably mechanical: repeats do not nest in a lead sheet, so each can be unfolded in turn. Not proven; the probe's rule stops at one. Until Phase 5 they are not resolved.
2. **Multi-score Cores (54).** Each score restarts at bar 1, so a measure number is not an identity. The schema would need a score index on every measure and in `order`. Whether the MIDI concatenates the scores in print order is not checked, and playback depends on it.
3. **D.S. and D.C. (51 Cores), To Coda (124), 85 instruction strings.** The jump events come from text. A table of known strings is the only way, and it will lag Eric's wording. The verbatim `texts` list is the safety net.
4. **"Last time".** In I Got Rhythm it means pass 2 of 2. With solos in between it does not. The builder treats "last" as the final written pass; that is a musical guess and is flagged in the file (`pass: "last"`).
5. **Charts with no build step.** A Drive-held or user-authored LilyPond chart has no file. The engravers are plain Scheme and the device engine is LilyPond 2.26.0, so the device could build the form itself at open time. Not tried: whether the engine hands back a file the engravers write, and the cost of a second compile. Until then those charts keep the notation only.
6. **Include changes.** A form named by Core hash can go stale when only the Include set changes. Naming by Include version as well would refetch every form on each Include change. Left as built-in debt until one such change is seen.
7. **Enharmonic spelling.** Closed 2026-11-29. The page respells a root (bar 6 of Can't Help Lovin' Dat Man, written `cf2:7`, prints `B7`) and not a bass, so the form file does the same (section 2): `root` follows Eric's `no-double-accidental-pitch`, `bass` and `pitches` stay as written.
8. **Chords off the beat.** The move-and-push rule is a guess at what reads well. How many chords in the corpus sit off the beat is not measured.
9. **Long charts.** Written out in full, a 64-bar played form with words is sixteen rows; Jesusita en Chihuahua plays 144 bars. Pages go up, and "as large as they go" pulls the other way. The short form (#1090) is the answer for long songs, and proposal 5 trims the wordless passes.
10. **The offline store.** 3 to 6 MB more in IndexedDB, unmeasured against what the Cores and Include sets take, and old forms are left behind as old `rel:` versions are today.
11. **Two things in this spec were not opened:** `Include/midi.ily` and `Include/modern-codas.ily` are cited from PR #1126 and from the probe's findings. The claim that the old switch is live on 45 songs is the issue's.
