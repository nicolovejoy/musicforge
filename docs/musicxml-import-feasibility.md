# MusicXML/Sibelius import feasibility

**Status: research only, nothing built.** Written in response to a Sibelius user's email
("could there be a module to convert .sib or .musicxml files to something
compatible with MusicForge?"). Nico replied "we'll build whatever you need —
after camp" (camp = 2026-08-30). This memo is the starting point for that
session, not a design doc.

## TL;DR

- **.sib is a dead end as a direct target.** Don't parse it. Sibelius exports
  MusicXML natively — tell the Sibelius user to export and hand us `.musicxml`/`.mxl`.
- **MusicXML import is feasible and has real precedent in this repo already**:
  a spike converter (`tools/musicxml_to_lilypond.py`) exists, uses `music21`,
  and it once produced a five-part converted example (since removed from
  the repo). It is unfinished/unhardened, not production code.
- **Two target formats, two different sizes of job**:
  - **Import to BarStock** (chords + lyrics, no engraving) — **Small.** MusicXML
    gives structured chord/measure/lyric data, which is strictly easier than
    the DOCX converter's pixel-position problem that's already solved.
  - **Import to a `custom` LilyPond song** (full engraved notation) — **Medium.**
    `musicxml2ly` (ships with LilyPond, already installed, already produces
    correct output for chords+lyrics+melody in one command) does the hard
    part. The remaining work is reshaping its output to fit this app's
    Core+Wrapper convention (transposition, key/clef pickers, params), which
    is exactly what the existing spike is hand-rolling.
- **Recommended path: BarStock import first.** Most of the Sibelius user's "leadsheet
  content" from Sibelius is almost certainly melody + chords + lyrics — a
  BarStock chart captures the chords+lyrics half people actually read at a
  gig, ships faster, and reuses the DOCX converter's proven alignment/QA
  patterns. LilyPond import is a good phase 2 for people who want engraved
  notation, not phase 1.

---

## 1. What we're importing into

Read: `docs/architecture.md`, `docs/data-model.md`, `docs/song-formats.md`,
`format_registry.py`.

Four song formats, defined in `format_registry.py`:

| format | transposable | editable | userOwned | notes |
|---|---|---|---|---|
| `standard` | yes | no | no | LilyPond, Eric's repo, Core+Wrapper |
| `custom` | yes | no | yes | LilyPond, user-authored, **same wrapper system as standard** |
| `barstock` | yes | yes | yes | plain-text chord chart, editable in-app |
| `pdf-upload` | no | no | yes | static PDF, not yet implemented |

Two important structural facts:

1. **`custom` is not "any LilyPond file."** `docs/architecture.md` states it
   explicitly: "Same wrapper system as standard." A LilyPond song in this app
   compiles through a **Core** file (melody/chords/lyrics/tempo, keyed to a
   canonical pitch) plus a **Wrapper** file (`whatKey`, `whatClef`,
   `instrument`, includes the Core) that does transposition and rendering via
   Eric's shared `Include/lead-sheets.ily` / `refrain.ily` layer. A bare,
   self-contained `.ly` file from a generic converter (e.g. raw
   `musicxml2ly` output) is **not** drop-in compatible with this pipeline —
   it has no Wrapper, no `refrainChords`/`refrainMelody`/`refrainLyrics`
   variable names, no `\sect` marks. Getting transposition, key-picker, and
   the rest of the app's chart-options UI to work on an imported song means
   reshaping the converter's output into that Core/Wrapper shape, not just
   dropping in whatever `musicxml2ly` emits.

2. **BarStock is plain text**, described fully in `docs/song-formats.md`:
   headers (`Title:`/`Key:`/`Tempo:`/`Time:`), `[Section]` labels, bar lines
   (`| Cm7 F7 | Bb7 |`), lyric lines paired positionally with the bar line
   above, optional `^` caret alignment to place a lyric syllable directly
   under its chord. No melody. This is the target for chart content the Sibelius user
   probably actually wants to read from an iPad at a gig.

### Existing precedent: `backend/docx_to_barstock.py` (chord-docx corpus)

This solved almost the identical problem shape already: "someone else's
document format → BarStock," for Eric's ~340-file Word chord-chart corpus.
Its lessons carry over directly:

- **Glyph-width anchoring, not character counting.** The converter measures
  text in the source's actual font metrics (`arial_metrics.py`) to place
  chord carets over the correct lyric syllable, because Word documents give
  you pixel/column positions, not semantic offsets.
- **Syllable snapping** (`syllables.py`) — a hybrid syllabifier (pyphen +
  vowel-group heuristic) that snaps a caret left to the onset of the
  syllable it lands in, rather than leaving it mid-glyph.
- **A QA/alignment-agreement harness is the load-bearing tool, not a nice-to-
  have** (`docx_alignment_qa.py`). It independently re-derives a "reference"
  chord placement from the source geometry and scores the converter's output
  against it — corpus-wide, with a percentage-exact/near metric, not just
  "did it crash." The project's own history (CLAUDE.md) shows this caught
  real regressions (a bar-line-anchoring bug that biased every chord left)
  that unit tests alone didn't catch.
- **A `CONVERTER_VERSION` stamp** on every emitted chart + a manifest with
  sha256 hashes, so re-running the converter after a fix doesn't clobber
  hand-edits a user made to the output.

**MusicXML import to BarStock is a strictly easier version of this same
problem**: MusicXML gives you *structured* data — explicit `<measure>`
boundaries, explicit `<harmony>` (chord) elements with a beat-offset within
the measure, explicit `<lyric>` elements attached to specific notes — where
the DOCX converter had to reverse-engineer all of that from pixel positions
in a Word paragraph. The alignment problem barely exists for MusicXML: a
chord's syllable is the note it's attached to (or the next note at/after its
beat offset), not a caret-vs-glyph-width computation.

### Existing precedent: `tools/musicxml_to_lilypond.py` (already in the repo)

Not written for this feasibility task — it's an existing, uncommented-on
spike sitting in `tools/`, last touched at the repo's initial commit, with no
tests, no CI entry, and no docs referencing it. It:

- Uses `music21` (`from music21 import converter, key, meter, tempo`) to
  parse a MusicXML file — `analyze_xml()` pulls title/composer/key/tempo/
  time-signature/part list/pitch ranges.
- Hand-rolls its own note→LilyPond-relative-pitch converter, duration
  mapper, and repeat/ending (voltas) expander — it does **not** delegate
  melody conversion to `musicxml2ly`, because it needs the output shaped
  into this app's Core/Wrapper convention (`refrainKey`, `refrainMelody`,
  `refrainChords`, `\include "../../lilypond-data/Include/lead-sheets.ily"`)
  rather than a generic standalone score.
- Extracts `<harmony>` elements directly from the raw XML (bypassing
  music21's own harmony model) into LilyPond chordmode via a `kind_map`
  dict — this is a chord-quality mapping table, directly comparable to the
  `QUALITY_MAP` in `chord_converter.py` (see §3 below).
- Generates a Core file + Wrapper file per part, writing into
  `custom-charts/Core/` and `custom-charts/Wrappers/` — **and one
  converted example was checked into the repo when this was written**: a
  five-part tune (Bass, Clean Electric Guitar, Lead, Violin, Violin 2) with
  matching Wrappers. It left the repo on 2026-12-02 because the tune is in
  copyright; `custom-charts/` now holds no charts. The example is evidence
  the tool ran successfully at least once against a real multi-part MusicXML
  file and produced output the app's Wrapper convention expects — **I did
  not verify those files actually compiled or rendered correctly in the
  app**; that's an open item (§6).
- Is unfinished/rough: no tests, `RelativePitchTracker`'s octave math is
  hand-derived and uncommented, repeat/ending expansion only handles a
  single first/second-ending pair (not nested or multi-ending forms), lyric
  syllable-to-note alignment doesn't do hyphenation/melisma handling the way
  `docs/archive.md`'s converter-hardening notes call for on the
  *other* direction (LilyPond→BarStock).

`music21` itself is **not** a declared project dependency — it's not in
`requirements.txt`, and it isn't installed in this sandbox by default (I
installed it into a scratch venv to test; see §3). Any real build needs to
add it to `requirements.txt`.

### `chart_to_lilypond.py` / `chord_converter.py` — the dormant BarStock→LilyPond direction

Read per the task brief. This is the *other* direction (BarStock chords →
LilyPond chordmode), built for issue #305/#267's derived-chart work
(`docs/archive.md`), and it's dormant — imported at `app.py:41`
with no live call site (per `CLAUDE.md`'s own note on `chord_converter.py`).
Its `QUALITY_MAP` (lines ~41-100) is directly relevant as a *chord-quality
vocabulary reference* for MusicXML import, since MusicXML's `<kind>` element
uses named chord-quality strings (`major-seventh`, `half-diminished`, etc. —
see §3) that need mapping onto BarStock's Brandt-Roemer-based quality syntax
the same way `musicxml_to_lilypond.py`'s `kind_map` maps them onto LilyPond
chordmode suffixes. Worth noting: this table had a real bug (#282, fixed
2026-08-05) where an ordered-prefix-match lookup silently degraded unknown
qualities to the wrong chord — a MusicXML `<kind>`→BarStock-quality table
should do exact-match-then-fallback the same corrected way, not blind prefix
matching.

---

## 2. .sib (Sibelius native format)

**Verdict: don't build a .sib parser.** Web research (not exhaustively
verifiable, standard industry knowledge, consistent across sources — see
citations):

- .sib is a proprietary, largely undocumented binary format. Files from
  modern Sibelius versions are encrypted with an unspecified algorithm.
- No reliable open-source or commercial library reads .sib directly outside
  Sibelius itself; reverse-engineering it would likely violate Sibelius's
  EULA.
- Sibelius **natively exports MusicXML** (File → Export → MusicXML, or
  File → Export → Selection) and MIDI. This is the documented, sanctioned
  interchange path — it's how every other notation tool (MuseScore, Finale,
  Dorico) interoperates with Sibelius content.

This makes the .sib half of the Sibelius user's question moot: the answer isn't "we
built a .sib reader," it's "export to MusicXML in Sibelius (a couple of
clicks), then send us that file." Worth stating to him plainly and kindly —
it's not a limitation of MusicForge, every tool works this way.

*Sources: [Sibelius Music Notation Format — Library of Congress](https://www.loc.gov/preservation/digital/formats/fdd/fdd000609.shtml), [Sibelius — Just Solve the File Format Problem](http://fileformats.archiveteam.org/wiki/Sibelius), [SIB File — fileinfo.com](https://fileinfo.com/extension/sib)*

---

## 3. MusicXML — what's actually there, verified live

I did not just cite documentation — I installed `music21` into a scratch venv
(`pip install music21` — clean install, no compile step, `music21==9.9.2`,
**BSD-3-Clause license**, confirmed from the installed package's own
`LICENSE`/`METADATA` files) and ran it against a hand-built MusicXML fixture
containing a `<harmony>` (Cmaj7 → Am7) and a `<lyric>` on each note. Verified
directly, not asserted from memory:

```python
from music21 import converter, harmony as h
s = converter.parse('test.musicxml')
for c in s.parts[0].flatten().getElementsByClass(h.ChordSymbol):
    print(c.figure, c.chordKind, c.pitches)
# -> Cmaj7 major-seventh (...)
#    Am7 minor-seventh (...)
```

This confirms music21's `harmony.ChordSymbol` cleanly exposes: the chord
figure (`Cmaj7`), the MusicXML `<kind>` string (`major-seventh` — this is
the exact vocabulary a quality-mapping table needs to key off), and the
resolved pitch set. Lyrics come back via `note.lyric` on each `Note` object
with no extra work. `analyze("key")`, `TimeSignature`, and
`MetronomeMark`/tempo are all standard music21 objects the existing spike
already uses successfully.

**I also tested `musicxml2ly` directly** — it's already installed locally
(`/usr/local/bin/musicxml2ly`, ships with the same LilyPond 2.26.0 that
prod runs). Ran it against the same fixture:

```
c2:maj7 a2:m7        % \chordmode block, correct
Hey there             % \lyricmode block, correct
```

It produced a fully correct, compilable `.ly` file in one command: melody
voice, a `ChordNames` context with correctly-mapped chordmode symbols, and a
`\lyricsto`-linked `Lyrics` context. This is strong evidence that **the hard
part of "MusicXML → engraved LilyPond" is already solved by a tool we
already have installed** — what's missing is reshaping that output (or the
`music21`-parsed data, as the existing spike does) into this app's
Core+Wrapper structure, not writing a MusicXML-to-notation converter from
scratch. `musicxml2ly --help` also documents `--transpose`,
`--relative`/`--absolute` pitch mode, and language options for pitch
spelling — all directly useful.

### Chord-quality mapping is close to solved, needs corpus-scale review

MusicXML's `<kind>` vocabulary (`major`, `minor`, `dominant`,
`major-seventh`, `half-diminished`, `suspended-fourth`, `power`, etc. — a
fixed, documented enum in the MusicXML 4.0 spec) maps fairly directly onto
both:
- LilyPond chordmode suffixes (`musicxml_to_lilypond.py`'s `kind_map`, ~25
  entries already written), and
- BarStock's chord-quality syntax (`docs/song-formats.md`'s "root, optional
  accidental, quality, optional slash bass... Brandt-Roemer standard"),
  which is the same vocabulary `QUALITY_MAP` in `chord_converter.py` maps
  onto LilyPond in the *other* direction.

A MusicXML-`<kind>`→BarStock-quality table is realistically an afternoon of
work reusing/reversing the existing `kind_map`/`QUALITY_MAP` tables, plus the
same "exact match before prefix fallback" discipline #282 established. The
harder edge case, not yet investigated: MusicXML also allows a `<degree>`
element list for altered/added tones beyond the `<kind>` enum (e.g. a raw
"add a b9" on top of a dominant chord) — how common that is in real-world
exported charts (vs. Sibelius just picking the closest named `<kind>`) is
unknown without a real corpus to test against.

### Measures and lyrics map cleanly — this direction is easier than DOCX

This is the key structural finding: MusicXML's data model is already
measure-and-beat-offset structured (`_extract_harmonies_from_xml` in the
existing spike walks `<note>`/`<forward>`/`<backup>` elements to compute a
running beat offset per measure, and attaches each `<harmony>` to the
measure+offset it falls on). BarStock's model is bar lines with lyric lines
positionally paired below them, with `^` carets for sub-bar alignment. The
mapping from "MusicXML measure N, chord at beat 2.5" to "BarStock bar N,
caret before syllable X" is arithmetic, not inference — there's no
pixel-geometry reconstruction step at all. The DOCX converter's hardest
problems (glyph-width measurement, syllable snapping under whitespace runs,
Word's lack of any semantic column concept) simply don't exist here because
MusicXML already carries the semantic structure.

**What I could not verify**: how well this holds up against MusicXML
exported by *real-world Sibelius files* (as opposed to a hand-built XML
fixture) — repeat/volta structures, cross-staff chord placement, pickup
measures, multi-voice parts, and how much "developer sloppiness" (Sibelius's
own MusicXML export quirks) shows up in practice. The existing spike's
`_extract_repeat_structure` only handles a single repeat + first/second
ending pair; real charts often have more complex forms (D.S. al Coda,
multiple endings, nested repeats). Getting a real sample file from the Sibelius user
before building anything would surface these fast.

---

## 4. Two-path effort estimate

### Path A: MusicXML → BarStock chart (recommended first)

**Size: Small (roughly comparable to the DOCX→BarStock spike, likely
faster since the data is structured).**

Reusable directly:
- `music21` for parsing (or the existing spike's raw-XML harmony/measure
  walker, which is already written and doesn't even need music21 for the
  chord/lyric extraction — only for metadata/key/tempo convenience).
- The chord-quality mapping table pattern (`kind_map`/`QUALITY_MAP`), ~30
  min to build/verify a MusicXML-`<kind>`→BarStock table.
- The QA-harness pattern from `docx_alignment_qa.py`/`docx_to_barstock_qa.py`
  — round-trip a converted chart through the app's own BarStock parser and
  report failures, reusing the shape (not the content) of that harness.
- `format_registry.py`'s `barstock` format needs zero changes — imported
  charts are just barstock text, editable and user-owned like any
  Songwriter-authored chart.

Net-new:
- MusicXML measure/beat → BarStock bar-line + `^` caret converter (the
  "easier than DOCX" alignment logic from §3).
- Repeat/volta expansion into BarStock's linear bar-line model (BarStock has
  no repeat/volta vocabulary at all — same gap `docs/archive.md`
  already documents for the LilyPond→BarStock direction; this direction
  inherits the identical open problem).
- Section-label inference (MusicXML has no first-class "verse/chorus"
  concept the way LilyPond's `\sect` marks or barstock's `[Section]` do —
  rehearsal marks, if present, are the closest signal).
- An upload/ingest entry point (file picker → parse → preview → publish,
  presumably slotting into the existing Songwriter Edit→Preview→Publish
  flow per CLAUDE.md's design decisions).

### Path B: MusicXML → `custom` LilyPond song (full notation)

**Size: Medium.**

Reusable directly:
- `musicxml2ly` does melody + chord + lyric extraction essentially for free,
  already verified working end-to-end above.
- The existing `tools/musicxml_to_lilypond.py` spike already does the
  reshaping-into-Core/Wrapper work by hand (not by calling `musicxml2ly`) —
  it's unfinished but it's most of the skeleton: title/composer/key/tempo
  header generation, per-part Core+Wrapper file emission, clef suggestion by
  pitch range, pickup-measure detection.

Net-new / hardening needed:
- Either (a) harden the existing spike's hand-rolled melody converter
  (fix the repeat/ending expansion, verify the relative-pitch octave math,
  add lyric hyphenation/melisma handling), or (b) reroute through
  `musicxml2ly`'s output and post-process it into the Core/Wrapper shape
  instead of duplicating melody-conversion logic — **this second approach
  wasn't evaluated in depth here but looks like it could be substantially
  less code**, since `musicxml2ly` already produces correct
  `\relative`-mode melody, chordmode, and lyricmode blocks; the remaining
  work would be extracting those blocks and re-templating them into
  `refrainMelody =`/`refrainChords =`/`refrainLyrics =` variable
  assignments plus a Wrapper file, rather than reimplementing pitch/duration
  conversion from scratch. Worth a spike of its own before committing to
  either approach.
- Testing against LilyPond 2.26.0 compilation (available locally and
  matches prod — verified `lilypond --version` here).
- No engine/format-registry changes needed — `custom` already exists and
  is described as user-owned, editable-false (i.e., not re-editable in
  Songwriter, matching "imported, not authored" semantics), transposable.
- `music21` needs to be added to `requirements.txt` for either path if
  used (or Path B could route entirely through `musicxml2ly` + raw XML
  parsing and skip the `music21` dependency — this trade-off is itself a
  small open decision).

---

## 5. Recommendation

**Build Path A (BarStock import) first, post-camp, as the initial answer to
the Sibelius user.** Reasoning:

1. Most "leadsheet content" gig musicians make in Sibelius is melody + chords
   + lyrics they read at a stand — the BarStock chart (chords+lyrics, no
   staff) is what they'll actually use on an iPad in performance, matching
   how the app already treats BarStock vs. Lead Sheet per `song-formats.md`.
2. It's the smaller, faster-to-ship path, and it reuses a QA/alignment
   pattern (`docx_alignment_qa.py`) this codebase has already proven catches
   real bugs before they reach users.
3. It doesn't require deciding how imported LilyPond songs fit the
   Core+Wrapper convention, which is a genuine design question (do imported
   songs get their own Wrapper variant system? Who owns key/clef pickers for
   them?) — that question can wait.
4. Path B (full notation) is still worth doing eventually — the Sibelius user or others
   may specifically want engraved output — but it's reasonable to treat as
   phase 2, gated on whether BarStock-only satisfies the actual ask.

---

## 6. Open questions for Eric/Nico

1. **Does the Sibelius user actually want engraved notation, or chords+lyrics?** His
   email says "leadsheet content" — worth just asking directly before
   picking a path; it changes the whole answer.
2. **Get a real sample MusicXML export from the Sibelius user (or Nico) before building
   anything.** Everything above about "measures map cleanly" is verified
   against a hand-built two-chord fixture and documentation, not a real
   Sibelius export. Real exports carry Sibelius-specific quirks (see §3)
   that a toy fixture can't surface.
3. **Does the spike's output actually compile and render correctly in the
   app?** The one example it produced was never run through `lilypond` or
   the app's rendering pipeline here, and it has since left the repo — run
   the spike on a fresh export and check that before trusting it as a
   working baseline.
4. **Where does an imported song's ownership/editability fit?** `custom`
   format is `editable: false` per `format_registry.py` — same as
   `standard`. Does an imported-from-MusicXML BarStock chart behave like any
   other Songwriter-authored chart (fully editable, per `barstock`'s
   `editable: true`), or does it need a "derived/imported, re-import
   overwrites" convention like the `derivedCharts` / DOCX-ingest work
   (`docs/archive.md`, `tools/ingest_chord_docx.py`'s
   hash-protected re-run safety)? Worth deciding before the Sibelius user re-uploads a
   revised export and something silently clobbers his in-app edits.
5. **Should `music21` become a real dependency**, or should the eventual
   build route entirely through raw XML parsing + `musicxml2ly` (already
   installed, zero new pip dependency) to avoid adding a fairly large
   (~9.9.2, non-trivial transitive deps like `chardet`) library for what
   might be a narrow extraction need? Not resolved here.

---

## What I could not verify

- Whether `music21` or `musicxml2ly` behave the same against a *real*
  Sibelius-exported MusicXML file (repeat structures, pickup measures,
  multi-voice, cross-staff chords, Sibelius-specific export quirks) — only
  tested against a minimal hand-built two-chord fixture.
- Whether the one converted example the spike produced (since removed
  from the repo) actually compiled/rendered correctly — not run through
  LilyPond or the app in this session.
- Real-world frequency of MusicXML `<degree>`-based altered chords (beyond
  the fixed `<kind>` enum) in exported leadsheet content, and how well any
  quality-mapping table would need to handle them.
- Whether `musicxml2ly`'s output can be cleanly re-templated into this
  app's Core/Wrapper convention with meaningfully less work than the
  existing hand-rolled spike — I verified `musicxml2ly`'s raw output is
  correct in isolation, but did not attempt the re-templating step itself.
