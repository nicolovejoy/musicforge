# Core form files, Phase 1: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The catalog workflow writes one form file per Core (bars, chords, words, repeats, endings, coda, played order) to `musicforge-bundles`, and a report says how many resolved and why the rest did not. **Backend** only; nothing on the device.

**Architecture:** Three LilyPond engravers (`lilypond/core-form.ily`) log events to a TSV beside each compile. A pure Python builder turns one TSV plus the catalog row into the form file's JSON. A CLI compiles every Core in parallel, writes the files under hash names and prints the report. The workflow installs LilyPond, runs the CLI and copies the files, and none of those steps can fail the catalog push.

**Tech Stack:** LilyPond 2.26.0 (Guile 3 Scheme), Python 3.10+ standard library only (`fractions`, `sqlite3`, `subprocess`, `concurrent.futures`), pytest.

**Spec:** `docs/superpowers/specs/2026-11-29-chords-view-and-form-file-design.md` (sections "Design" 1 to 3, "Phases" 1, "Evidence"). The probe it grew from is `tools/spike/core-form-probe/`.

## Global Constraints

- Work in a git worktree on branch `backend/core-form-files`. File tools and absolute paths only; never `cd dir && cmd` in Bash; use `git -C`.
- Never edit, add or leave a file inside `lilypond-data/` (Eric's repo, a submodule). The build works in a temp folder that symlinks `Core` and `Include`.
- Python: the Frameworks `python3` (3.10), no `.venv`, standard library only in the new modules. Run tests as `python3 -m pytest -q <files>` from the repo root.
- LilyPond 2.26.0 is on the laptop at `/opt/homebrew/bin/lilypond`. CI has none: every test that needs it carries `@pytest.mark.skipif(shutil.which('lilypond') is None, reason='needs LilyPond')`; every other test runs from recorded logs.
- Path of a form file: `neonscribe/forms/v1/<core sha256>.json`. `schema` is `1`, `builder` is `"core-form@1"`.
- Positions and lengths in the file are fractions of a whole note as strings in lowest terms (`"0"`, `"1/2"`, `"3/8"`), never beats, never floats.
- The form step never blocks a catalog push (ruled 2026-11-29).
- New test files are added to the `Run backend unit tests` list in `.github/workflows/ci.yml`, or CI does not run them.
- Commits state the platform: `Backend: ...`, and end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. A Core that prints more than one score (54 of them): bar numbers restart, so the builder must not merge two scores' bars. Expected: `scores` is the count, `resolved` is false with `"multi-score"`, and measures come from the first score only. Pinned in Task 3.
2. A LilyPond that hangs or crashes on one Core. Expected: that Core is reported `failed`, the run goes on, exit 0. Pinned in Task 4 (timeout and non-zero exit).
3. A chord whose interval set is not in the table. Expected: `kind` and `text` are null, the file is still written, the set is counted in the report. Pinned in Tasks 2 and 4.
4. Placeholder lyrics (`_`, a lone space) and a hyphen event with no syllable before it. Expected: filtered, no crash. Pinned in Task 3.
5. LilyPond missing or broken on the runner. Expected: the form steps fail, the catalog upload and deploy still run. Pinned in Task 5 (`continue-on-error`).

## File Structure

- `lilypond/core-form.ily` (create): the three engravers; writes `<output name>.form.tsv`. Moved and tidied from `tools/spike/core-form-probe/form-probe.ily`.
- `tools/core_form_chords.py` (create): pitches to `{root, kind, text, degrees, bass}`. Loads the interval table.
- `tools/core_form_intervals.json` (create, generated): interval set to display name.
- `tools/gen_core_form_intervals.py` (create): regenerates that table with LilyPond from `QUALITY_TO_DISPLAY`.
- `tools/core_form_builder.py` (create): TSV text plus row metadata to the form dict. Pure.
- `tools/build_core_forms.py` (create): the CLI. Wrapper, compile, parallelism, files, report, exit codes.
- `tools/fixtures/core-form/*.form.tsv` (create): recorded logs of five Cores.
- Tests: `tools/test_core_form_chords.py`, `tools/test_core_form_builder.py`, `tools/test_build_core_forms.py`; `tools/test_update_catalog_workflow.py` (modify).
- `.github/workflows/update-catalog.yml`, `.github/workflows/ci.yml` (modify).
- `tools/spike/core-form-probe/` is deleted in Task 1 (its engravers move; `docs/archive.md` gets one line with the commit that recovers it).

---

### Task 1: The engravers and five recorded logs

**Files:**
- Create: `lilypond/core-form.ily`, `tools/fixtures/core-form/{allofme,canthelp,howlong,rhythm,stlouis}.form.tsv`, `tools/fixtures/core-form/README.md`
- Delete: `tools/spike/core-form-probe/` (add its line to `docs/archive.md`)

**Interfaces:**
- Produces: a TSV, one event per line, columns `score \t kind \t moment \t contextId \t field...`. `score` counts Score contexts from 1. `moment` is `num/den` from the start of the score. Kinds and their fields, which Task 3 parses:
  - `bar`: `barNumber`, `measurePosition`, `measureLength` (emitted at the first timestep and whenever `measurePosition` is 0; a pickup's first `bar` line has a negative `measurePosition`)
  - `repeat-start`: `repeatCount`
  - `repeat-end`: `alternativeNumber`, `returnCount`, `repeatCount`
  - `alternative`: `dir` (-1 start, 0 next, 1 end), `alternativeNumber`, `voltaNumbers` (as Scheme prints a list: `(1)`, `(1 2)`)
  - `text-mark`: `horizontalDirection` (`-1` means the mark sits at the end of the bar before), flattened text
  - `chord-text`: flattened text of the chord name as printed (used only for `(` and `)`)
  - `chord`: `length`, pitches as space-separated `octave.notename.alteration` (alteration as LilyPond prints a rational: `0`, `-1/2`, `1/2`), flags as space-separated `-` `b` `i` `ib` per note
  - `chord-rest`
  - `lyric`: `verse` (the Lyrics context's ordinal from 1), text; `hyphen`: `verse`; `extender`: `verse`
  - `end`
  - Also kept as the probe has them: `coda-mark`, `segno-mark`, `fine`, `dal-segno`, `section`, `rehearsal-mark`, `adhoc-mark`, `tempo`, `key`. Drop `repeatCommands` and `volta-span` (noise).

- [ ] **Step 1: Move the engravers.** Copy `tools/spike/core-form-probe/form-probe.ily` to `lilypond/core-form.ily`, rename the `form-` prefix to `core-form-`, drop the two noise kinds, add a header comment naming the TSV columns above and the three known behaviours: volta events arrive twice; nothing is recorded in a `\midi`-only compile; the lyric verse counter is global across scores.

- [ ] **Step 2: Record the five logs.** In a temp folder make symlinks `Core` and `Include` to `lilypond-data/Core` and `lilypond-data/Include`, and a folder `forms/` holding one wrapper per Core in this exact shape (key is the Core's own, minor keys without the `m`):

```
\version "2.26.0"
\include "english.ly"
subtitle = "Standard Key"
whatKey = ef
whatClef = "treble"
\include "/absolute/path/to/lilypond/core-form.ily"
\include "../Core/Can't Help Lovin' Dat Man - Ly Core - Eb.ly"
```

The five Cores and keys: `All of Me - Ly Core - C.ly` (c), `Can't Help Lovin' Dat Man - Ly Core - Eb.ly` (ef), `How Long Has This Been Going On - Ly Core - G.ly` (g), `I Got Rhythm - Ly Core - Bb.ly` (bf), `St Louis Blues - Ly Core - G.ly` (g). Run `lilypond -o <slug> <slug>.ly` with `forms/` as the working directory (`subprocess` `cwd`, not `cd`). Copy each `<slug>.form.tsv` to `tools/fixtures/core-form/`.

- [ ] **Step 3: Decide the compile flags.** Run one Core again with `-dno-print-pages` and compare the TSV byte for byte with Step 2's. Identical: Task 4 uses the flag (no PDFs). Different: Task 4 compiles without it. Write the outcome in the fixtures README, with the LilyPond version, the wrapper shape and the command, so the logs can be re-recorded.

- [ ] **Step 4: Check the logs against the spec's figures by hand.** `grep -c` the `bar` lines and read the `repeat-*`, `alternative` and `text-mark` lines. Expect: canthelp 26 bars, endings at 7-8 and 9-10; rhythm 35 bars, a `text-mark` with direction `-1` holding "To Coda Last Time" at the start of bar 32; howlong 32 bars, one repeat; stlouis a first `bar` line with a negative measure position (3/8) and 34 bars after it; allofme 32 bars, no repeat. A mismatch is a finding: stop and report it.

- [ ] **Step 5: Confirm `lilypond-data` is clean** (`git -C lilypond-data status --short` prints nothing), delete the spike folder, add the `docs/archive.md` line, commit: `Backend: the form engravers move to lilypond/core-form.ily, with recorded logs of five Cores`.

---

### Task 2: Chord symbols from pitches

**Files:**
- Create: `tools/core_form_chords.py`, `tools/gen_core_form_intervals.py`, `tools/core_form_intervals.json`, `tools/test_core_form_chords.py`
- Modify: `.github/workflows/ci.yml` (add the test file)

**Interfaces:**
- Consumes: `QUALITY_TO_DISPLAY`, `PITCH_TO_DISPLAY` from `tools/ly_to_barstock.py`; the `chord` line format from Task 1.
- Produces:
  - `parse_pitches(pitches_field: str, flags_field: str) -> list[Pitch]`, where `Pitch` is a NamedTuple `(octave: int, step: int, alter: Fraction, bass: bool, inversion: bool)` (`step` 0 to 6 is C to B).
  - `name_chord(pitches: list[Pitch]) -> dict` with keys `root` (`"Eb"`), `kind` (MusicXML 4.0 kind-value or `None`), `text` (BarStock display, `""` for a major triad, `None` when unknown), `degrees` (list of `{value, alter, type}`, omitted when empty), `bass` (omitted when none), `pitches` (spelled list, `["Eb","G","Bb","D"]`), and `intervalSet` (the table key, always present so the report can count unknowns).
  - `interval_key(pitches) -> str`: the sorted semitone offsets from the root, mod 12, of every note that is not an added bass, joined with `,` (`"0,4,7,11"`).
  - `tools/core_form_intervals.json`: `{"table": {"0,4,7,11": "maj7", ...}, "collisions": [{"key", "kept", "dropped": [...]}]}`.

- [ ] **Step 1: Write the generator** `tools/gen_core_form_intervals.py`. For `''` (the bare triad) and each suffix in `QUALITY_TO_DISPLAY`, in order, compile `\chordmode { c1<suffix> }` once through `lilypond/core-form.ily` (one LilyPond run for all of them, one chord per bar), read each `chord` line, and record `interval_key -> display`. Two suffixes with one key: the first in `QUALITY_TO_DISPLAY` order is kept and the pair goes in `collisions` (`7b9b5` and `7alt` are one set; `7b9b5` wins). `--check` exits 1 if the file on disk differs. Run it and commit the JSON.

- [ ] **Step 2: Write the failing tests** in `tools/test_core_form_chords.py`:

```python
def chord(tsv_pitches, flags=None): ...  # helper: parse_pitches then name_chord

def test_e_flat_major_seventh():
    c = chord('0.2.-1/2 0.4.0 0.6.-1/2 1.1.0')
    assert (c['root'], c['kind'], c['text']) == ('Eb', 'major-seventh', 'maj7')
    assert c['pitches'] == ['Eb', 'G', 'Bb', 'D']

def test_minor_seventh_and_dominant():
    assert chord('0.0.0 0.2.-1/2 0.4.0 0.6.-1/2')['text'] == 'm7'
    assert chord('0.6.-1/2 1.1.0 1.3.0 1.5.-1/2')['kind'] == 'dominant'

def test_c_flat_root_is_spelled_as_written():
    # bar 6 of Can't Help Lovin' Dat Man: written cf2:7
    assert chord('0.0.-1/2 0.2.-1/2 0.4.-1/2 0.6.-1')['root'] == 'Cb'

def test_unknown_interval_set_is_not_guessed():
    c = chord('0.0.0 0.1.0 0.2.0')
    assert c['kind'] is None and c['text'] is None and c['intervalSet'] == '0,2,4'

def test_every_display_name_has_a_kind():
    for _suffix, display in QUALITY_TO_DISPLAY:
        assert display in DISPLAY_TO_KIND

@pytest.mark.skipif(shutil.which('lilypond') is None, reason='needs LilyPond')
def test_the_checked_in_table_is_what_the_generator_writes():
    assert subprocess.run([sys.executable, GEN, '--check']).returncode == 0
```

Add two tests from the recorded logs, which pin what the signatures leave open: in `canthelp.form.tsv` the first chord of bar 13 is `Eb` with `bass == 'Bb'` and `text == ''`; in `rhythm.form.tsv` the chord written `bf2:7/d` has `root == 'Bb'`, `bass == 'D'`, `text == '7'`. Read the `i` and `b` flags in those two log lines to learn how LilyPond marks an inversion and an added bass, and make both pass.

- [ ] **Step 3: Run them; expect failures** (`ModuleNotFoundError: tools.core_form_chords`).

- [ ] **Step 4: Implement.** `DISPLAY_TO_KIND: dict[str, tuple[str, list[dict]]]` maps each display name to a kind and its degrees. Use the plain MusicXML kind where one exists (`''` major, `m` minor, `7` dominant, `maj7` major-seventh, `m7` minor-seventh, `6` major-sixth, `m6` minor-sixth, `dim` diminished, `dim7` diminished-seventh, `m7b5` half-diminished, `aug` augmented, `mM7` major-minor, `9` dominant-ninth, `maj9` major-ninth, `m9` minor-ninth, `11` dominant-11th, `maj11` major-11th, `m11` minor-11th, `13` dominant-13th, `maj13` major-13th, `m13` minor-13th, `sus4` suspended-fourth, `sus2` suspended-second). Every other name is the nearest of those plus degrees: `7b9` is dominant with `{value: 9, alter: -1, type: 'add'}`; `7#5` is dominant with `{value: 5, alter: 1, type: 'alter'}`; `7sus4` is suspended-fourth with `{value: 7, alter: -1, type: 'add'}`; `add9` is major with `{value: 9, alter: 0, type: 'add'}`; `6/9` is major-sixth with an added 9.

- [ ] **Step 5: Run the tests; expect all to pass.** Add `tools/test_core_form_chords.py` to the CI list. Commit: `Backend: chord names for the form file come from pitches, through a table generated from QUALITY_TO_DISPLAY`.

---

### Task 3: The builder, log to form

**Files:**
- Create: `tools/core_form_builder.py`, `tools/test_core_form_builder.py`
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: `parse_pitches`, `name_chord` (Task 2); the TSV format (Task 1).
- Produces:
  - `class CoreMeta(NamedTuple)`: `title: str, key: str, time: str | None, tempo_bpm: int | None, core_sha256: str, include_version: str, leading_eighth: bool`.
  - `build_form(tsv_text: str, meta: CoreMeta) -> dict`: the form file as a dict, with exactly the keys of the spec's section "The file's schema": `schema, builder, coreSha256, includeVersion, title, key, time, tempoBpm, pickup, midiLeadIn, scores, measures, verses, sections, form, texts, afterText, resolved, unresolved, order`.
  - `UNRESOLVED_REASONS = ('multi-repeat', 'multi-score', 'repeat-count', 'ds-dc', 'instruction')`.
  - `dump_form(form: dict) -> bytes`: UTF-8 JSON, `sort_keys=False`, `separators=(',', ':')`, `ensure_ascii=False`, so one input always gives the same bytes.

**Rules the tests do not fully determine:**
- Volta events (`repeat-start`, `repeat-end`, `alternative`) are de-duplicated on the whole line.
- Measures are numbered from 1; a pickup is measure 0 and sets `pickup` to its length. A measure's `len` is present only when it differs from the first full measure's.
- `time` is `meta.time`, or the first full measure's length as a fraction when that is None.
- `midiLeadIn` is `"1/8"` when `meta.leading_eighth`, else `"0"`.
- A chord belongs to the measure it starts in; `at` is its offset in that measure. `optional` is true for every chord from a `chord-text` that starts with `(` through the one that ends with `)`.
- Lyrics: a syllable's `syllabic` is `begin` or `middle` when a `hyphen` for that verse follows it, `end` when it follows one, else `single`. Text that is empty after `strip()` or is `_` is dropped. A `hyphen` with no syllable before it is ignored. Extenders are ignored.
- `verses`: `{number: n, passes: [n]}` for each verse that has at least one syllable.
- Text marks: glyph names (`scripts.\w+`) are removed and whitespace collapsed. A mark at a bar start whose text is letters with an optional digit, in a comma list (`A1`, `B`, `A1,A2`, `A1, A2`), or one of `Intro, Verse, Chorus, Bridge, Interlude, Outro, Tag, Vamp, Head, Refrain` with an optional digit, is a section: `{measure, names}` with the names split on the comma. A mark that was only the coda glyph plus the word `Coda` is `{type: 'coda', measure}`. A mark containing `To Coda` is `{type: 'toCoda', afterMeasure, pass: 'last'}`. Every non-section mark also goes in `texts` verbatim: `{measure, atEnd, text}`.
- A mark matching `D\.?S\.?|D\.?C\.?|Dal Segno|Da Capo` (case-insensitive), or a `dal-segno` event, adds `'ds-dc'`. Any other non-section text adds `'instruction'`.
- `form` repeats: `{type: 'repeat', from, to, times, endings}`; `to` is the last measure before the repeat ends, or the last measure of the last ending. An ending's `number` is the volta list joined with commas, as a string.
- `resolved` is true when `unresolved` is empty. `order` when resolved: no repeat, the written order; one repeat of 2 with two endings, `1..end of ending 1`, then `from..before ending 1`, then `ending 2..last`; one repeat of 2 with no endings, the repeat twice then the rest; with a `toCoda` and a `coda`, the last pass stops after `afterMeasure` and jumps to the coda's measure. A pickup measure 0 is played once, first. Not resolved: the written order, once.
- More than one repeat adds `'multi-repeat'`; `times` other than 2 adds `'repeat-count'`; a `score` column above 1 anywhere adds `'multi-score'`, sets `scores`, and only score 1's lines are read.
- `afterText` is `[]` in this phase (the stanza markup is not visible to the engravers; it waits for the short form, #1090).

- [ ] **Step 1: Write the failing tests** from the five recorded logs (helper `form(slug)` reads the fixture and calls `build_form` with a fixed `CoreMeta`):

```python
def test_cant_help_written_and_played():
    f = form('canthelp')
    assert len(f['measures']) == 26 and len(f['order']) == 32
    assert f['order'][:16] == [1,2,3,4,5,6,7,8, 1,2,3,4,5,6,9,10]
    assert f['form'] == [{'type': 'repeat', 'from': 1, 'to': 10, 'times': 2,
        'endings': [{'number': '1', 'from': 7, 'to': 8}, {'number': '2', 'from': 9, 'to': 10}]}]
    assert f['sections'][0] == {'measure': 1, 'names': ['A1', 'A2']}
    assert f['resolved'] is True and f['unresolved'] == []

def test_cant_help_first_measure():
    m = form('canthelp')['measures'][0]
    assert [(h['at'], h['root'], h['text']) for h in m['harmony']] == [('0', 'Eb', 'maj7'), ('1/2', 'C', 'm7')]
    assert [s['text'] for s in m['lyrics']['1']] == ['Fish', 'got', 'to', 'swim', 'and']
    assert [(s['text'], s['syllabic']) for s in m['lyrics']['2']][-2:] == [('la', 'begin'), ('zy,', 'end')]

def test_cant_help_optional_turnaround():
    f = form('canthelp')
    assert f['measures'][24]['harmony'][-1].get('optional') is True
    assert all(h.get('optional') for h in f['measures'][25]['harmony'])

def test_i_got_rhythm_coda():
    f = form('rhythm')
    assert len(f['measures']) == 35 and len(f['order']) == 66
    assert f['order'] == list(range(1, 33)) + list(range(1, 32)) + [33, 34, 35]
    assert {'type': 'toCoda', 'afterMeasure': 31, 'pass': 'last'} in f['form']
    assert {'type': 'coda', 'measure': 33} in f['form']
    assert f['texts'][0] == {'measure': 31, 'atEnd': True, 'text': 'To Coda Last Time'}

def test_how_long_plays_twice():
    f = form('howlong')
    assert len(f['measures']) == 32 and f['order'] == list(range(1, 33)) * 2

def test_st_louis_pickup():
    f = form('stlouis')
    assert f['pickup'] == '3/8' and f['measures'][0]['n'] == 0
    assert len(f['measures']) == 35 and len(f['order']) == 41 and f['order'][0] == 0
    assert all(s['text'].strip() not in ('', '_') for m in f['measures']
               for v in m.get('lyrics', {}).values() for s in v)

def test_all_of_me_has_no_form():
    f = form('allofme')
    assert f['form'] == [] and f['order'] == list(range(1, 33)) and f['pickup'] is None
```

St. Louis: the spec counts 34 written and 40 played without the pickup; with measure 0 in both lists the figures are 35 and 41.

Synthetic logs (short hand-written TSV strings) for what the five do not cover:

```python
def test_two_repeats_are_not_resolved():      # 'multi-repeat', order is written order once
def test_a_repeat_of_three_is_not_resolved(): # 'repeat-count'
def test_a_second_score_is_not_merged():      # scores == 2, 'multi-score', measures from score 1 only
def test_ds_al_coda_is_not_resolved():        # 'ds-dc', text kept in texts
def test_an_unknown_instruction_is_kept():    # "Play head twice after solos": 'instruction', in texts
def test_duplicate_volta_events_count_once():
def test_a_hyphen_with_no_syllable_is_ignored():
def test_a_leading_eighth_core():             # midiLeadIn == '1/8'
def test_dump_is_stable():                    # dump_form twice gives the same bytes; ends without a newline
def test_an_empty_or_truncated_log_raises():  # ValueError('no bars'), no 'end' line -> ValueError
```

- [ ] **Step 2: Run; expect failures.**
- [ ] **Step 3: Implement `build_form` and `dump_form`** by the rules above. Use `fractions.Fraction` throughout.
- [ ] **Step 4: Run; expect all to pass.** If a pinned figure from the five logs cannot be met without bending a rule, stop and report the log lines: the figures are measured, so the rule is what is wrong.
- [ ] **Step 5:** Add the test file to the CI list. Commit: `Backend: a pure builder turns an engraver log into a Core's form file`.

---

### Task 4: The CLI and the report

**Files:**
- Create: `tools/build_core_forms.py`, `tools/test_build_core_forms.py`
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: `build_form`, `dump_form`, `CoreMeta`, `UNRESOLVED_REASONS` (Task 3).
- Produces:
  - Command: `python tools/build_core_forms.py --db catalog.db --repo lilypond-data --out build/core-forms [--min-forms 600] [--jobs N] [--timeout 60] [--only <title substring>]`.
  - Files: `<out>/json/neonscribe/forms/v1/<sha256>.json` and `<out>/report.json`.
  - `report.json`: `{"cores": int, "built": int, "resolved": int, "unresolved": {reason: count}, "failed": [{"title", "core", "reason"}], "unnamedChords": {intervalSet: count}, "instructions": {text: count}, "includeVersion": str}`. `unresolved` counts a Core once per reason it carries. `instructions` counts every `texts` entry of an unresolved Core.
  - Exit codes: 0 done (whatever failed, as long as `built >= --min-forms`); 2 refused (bad arguments, unusable `catalog.db`, `--out` not empty, LilyPond not found, or fewer than `--min-forms` built, in which case nothing is left under `<out>/json`).
  - `compile_core(core_path, key, work_dir, *, timeout, run=subprocess.run) -> str` returns the TSV text or raises `CoreFailed(reason)`. The `run` parameter is the seam the tests use.

**Rules:**
- Rows: `SELECT title, chart_id, chart_sha256, core_files, default_key, time_signature, tempo_bpm FROM songs`, kept when `chart_id` starts with `neonscribe/`, there is a hash and a first `core_files` entry, exactly as `tools/stage_device_library.py` selects them. One compile per distinct hash. The include version is read the way `_read_catalog` there reads it (import it).
- A Core whose bytes do not hash to the row's `chart_sha256` is `failed` with reason `hash-mismatch`. A path outside `<repo>/Core` is `failed`.
- Wrapper: the shape in Task 1 Step 2, with `whatKey` set to `default_key` without a trailing `m`, written to a temp folder outside `--repo` with `Core` and `Include` symlinks. Flags as Task 1 Step 3 decided. The temp folder is removed at the end.
- `leading_eighth` is true when the Core's text matches `(?i)\b(refrain)?leadingEighth\s*=\s*##t`.
- Failure reasons: `timeout`, `lilypond-exit-<code>`, `no-log`, `builder: <message>` (any exception from `build_form`), `hash-mismatch`. One Core's failure never stops the others.
- Parallelism: `concurrent.futures.ThreadPoolExecutor`, `--jobs` defaults to `os.cpu_count()`.
- The summary is printed to stdout: one line of counts, then the unresolved reasons, the unnamed interval sets and the instruction strings by count, then each failed Core.

- [ ] **Step 1: Write the failing tests.** Each builds a small `catalog.db` and a fake repo in `tmp_path` and passes a fake `run` that writes a recorded TSV (or misbehaves):

```python
def test_writes_one_file_per_distinct_hash_under_the_v1_path():
def test_two_rows_on_one_core_compile_once():
def test_a_timeout_is_reported_and_the_rest_are_built():        # run raises TimeoutExpired for one
def test_a_lilypond_error_is_reported_and_the_rest_are_built(): # returncode 1
def test_a_builder_error_is_reported():                         # run writes an empty log
def test_a_hash_mismatch_is_reported_not_built():
def test_exit_2_below_the_floor_leaves_no_json():               # --min-forms 3 with 2 built
def test_exit_2_when_out_is_not_empty():
def test_exit_2_when_lilypond_is_not_found():                   # monkeypatch shutil.which
def test_the_report_counts_unresolved_by_reason_and_unnamed_chords():
def test_the_wrapper_names_the_key_without_the_minor_m():       # default_key 'am' -> 'whatKey = a'
def test_nothing_is_written_inside_the_repo():                  # the fake repo's file list is unchanged
def test_rows_that_are_not_erics_are_skipped():

@pytest.mark.skipif(shutil.which('lilypond') is None or not CORE.is_file(), reason='needs LilyPond and the submodule')
def test_all_of_me_end_to_end():  # real compile of one Core: 32 measures, resolved
```

- [ ] **Step 2: Run; expect failures.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect all to pass.** Add the file to the CI list.
- [ ] **Step 5: Run the whole corpus on the laptop:** `python3 tools/build_core_forms.py --db catalog.db --repo lilypond-data --out <scratch>/core-forms` (rebuild `catalog.db` first if it is older than the submodule). Then `git -C lilypond-data status --short` must print nothing.
- [ ] **Step 6: Grow the tables from the report, in bounded rounds.** For each unnamed interval set seen more than five times, find the suffix in a Core, add it to `QUALITY_TO_DISPLAY` only if the existing text converter would also want it (else to a short `EXTRA_QUALITIES` list in the generator), regenerate, rerun. Stop after three rounds. Do not tune the section or instruction rules beyond obvious section names. Save the final `report.json` text for the PR body.
- [ ] **Step 7: Commit:** `Backend: build_core_forms.py writes a form file per Core and a report`.

---

### Task 5: The workflow

**Files:**
- Modify: `.github/workflows/update-catalog.yml`, `tools/test_update_catalog_workflow.py`

**Interfaces:**
- Consumes: the command and output layout from Task 4.

Three steps go after "Copy the device library to S3" and before "Upload the chart id map":

```yaml
      - name: Install LilyPond for the form files
        id: lilypond
        continue-on-error: true
        run: |
          curl -fsSL https://gitlab.com/lilypond/lilypond/-/releases/v2.26.0/downloads/lilypond-2.26.0-linux-x86_64.tar.gz | tar xz -C "$RUNNER_TEMP"
          echo "$RUNNER_TEMP/lilypond-2.26.0/bin" >> "$GITHUB_PATH"

      - name: Build the form files (bars, chords, words and played order per Core)
        id: forms
        if: steps.lilypond.outcome == 'success'
        continue-on-error: true
        run: |
          cd musicforge
          python tools/build_core_forms.py --db catalog.db --repo lilypond-data --out build/core-forms

      - name: Copy the form files to S3
        if: steps.forms.outcome == 'success'
        continue-on-error: true
        run: |
          aws s3 cp --recursive musicforge/build/core-forms/json/ s3://musicforge-bundles/ --content-type application/json --cache-control "public, max-age=31536000, immutable" --only-show-errors
          echo "Form files copied"
```

Each step gets a comment saying why it cannot fail the run (ruled 2026-11-29: the form step never blocks a catalog push).

- [ ] **Step 1: Write the failing tests** in `tools/test_update_catalog_workflow.py`:

```python
FORMS = 'python tools/build_core_forms.py --db catalog.db --repo lilypond-data --out build/core-forms'
COPY_FORMS = ('aws s3 cp --recursive musicforge/build/core-forms/json/ s3://musicforge-bundles/ '
              '--content-type application/json --cache-control "public, max-age=31536000, immutable" --only-show-errors')

def test_the_form_step_and_its_copy_are_present_verbatim():
    assert FORMS in lines() and COPY_FORMS in lines()

def test_the_form_steps_sit_after_the_device_library_copy_and_before_the_catalog_upload():
    body = text()
    assert (body.index('device-library/zip/') < body.index('lilypond-2.26.0-linux-x86_64.tar.gz')
            < body.index(FORMS) < body.index(COPY_FORMS) < body.index('aws s3 cp musicforge/catalog.db s3://'))

def test_no_form_step_can_fail_the_run():
    # every step whose name mentions "form files" carries continue-on-error: true
    ...

def test_the_copy_runs_only_when_the_build_succeeded():
    assert "if: steps.forms.outcome == 'success'" in text()
```

Parse the steps for the third test by splitting the file on `\n      - name: ` (no YAML library).

- [ ] **Step 2: Run; expect failures. Step 3: Add the steps. Step 4: Run the whole file; expect all to pass, the five existing tests included.**
- [ ] **Step 5: Commit:** `Backend: the catalog workflow builds and copies the form files, and cannot fail on them`.

---

### Task 6: Ship (the controller, not a subagent)

- [ ] Run the full new test list and the existing CI backend list locally; whole-branch review; PR titled `Backend: a form file per Core from the catalog workflow, and a report (#1087, Phase 1)`, with the corpus report from Task 4 in the body: built, resolved, unresolved by reason, unnamed chords, the top instruction strings, failed Cores.
- [ ] Merge on green.
- [ ] Copy `.github/workflows/update-catalog.yml` to `neonscribe/lilypond-lead-sheets` by PR and merge it (the workflow there is ours).
- [ ] Trigger "Update MusicForge Catalog". This also uploads the catalog and deploys the backend, as every run does.
- [ ] Check prod: for every `neonscribe/` row of the new `catalog.db`, `HEAD https://musicforge-bundles.s3.amazonaws.com/neonscribe/forms/v1/<sha>.json` answers 200, or the Core is named in the run's report (a missing key answers 403). Take the bucket's public host from `coreUrl` in `frontend/src/utils/deviceLibraryLogic.ts`. Post the counts on #1087.

## Not in this plan

- Anything on the device (Phases 2 to 4), more form (Phase 5), `afterText`, the `forms` IndexedDB store.
- Multi-score Cores get a score index only in Phase 5.
- No change to `tools/ly_to_barstock.py`'s behaviour, to `derivedCharts`, or to any Include or Core.
