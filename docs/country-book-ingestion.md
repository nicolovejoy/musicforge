# Country Book — categorized inventory for chord-docx→barstock ingestion

## Status (2026-09-11)

All 124 country-book spike barstock charts (tags `country-book-pilot-2026-08-12`
and `country-book-full-2026-08-18`) were removed from prod Firestore
`publishedSongs`, along with the "Country Book preview" setlist. Reason:
Eric's new LilyPond song "Amie" collided in title with the spike's "Amie"
barstock chart, tripping the post-deploy duplicate-title guard in his
`update-catalog.yml` and turning his workflow red.

What survives: the docx corpus and the converter code on main. The
Firestore-materialization tooling (`pilot_country_book.py`,
`expand_country_book.py`, `expand_repeated_sections.py`) lived on
`feat/country-book-ingest`, which was archived 2026-09-13 as the tag
`archive/country-book-ingest-2026-08-19` and deleted: that approach publishes
charts into `publishedSongs`, which `docs/user-held-data.md` retires.

To re-materialize the spike charts later (not recommended): check out the tag,
run `pilot_country_book.py --apply` then `expand_country_book.py --apply`, with the
band id updated (the old "Testing time" band no longer exists; the preview
setlist lived in band `CgTg0gye92jundPAV66U` "September is for Testing").

---

Generated 2026-08-12, empirically, against the current renamed corpus (not the
stale 201-file/159-ref numbers in `docs/archive.md`).

Sources read (read-only):
- `/Users/nico/src/lead-sheets-others/TeX/Country Book.book` (229 refs)
- `/Users/nico/src/chord-docx` (343 .docx files on disk; 340 real charts + README-adjacent)
- `/Users/nico/src/musicforge/lilypond-data` (wrapper resolution)
- `tools/book_def.py`, `tools/chord_ref_resolver.py`, `tools/chord_docx_pick_list.py`,
  `tools/docx_to_barstock.py`, `tools/docx_to_barstock_qa.py` (all run live, not read-only)

Reproduce:
```
python3 tools/chord_docx_pick_list.py /Users/nico/src/chord-docx --out /tmp/pl.json --table
python3 tools/chord_ref_resolver.py /Users/nico/src/lead-sheets-others/TeX /Users/nico/src/chord-docx \
    --pick-list /tmp/pl.json --verbose --json /tmp/resolver.json
```

---

## 1. Full inventory

Country Book has **229 refs, all 229 resolve. Zero missing.**

| resolution | count |
|---|---|
| LilyPond wrapper (`../Wrappers/*.ly`) | 75 |
| chord-docx, exact filename match | 151 |
| chord-docx, loose match (punctuation/case fold) | 2 |
| chord-docx, pick-list (best available, see caveat) | 1 |
| missing | **0** |

This is a real improvement over the historical record in
`docs/archive.md` §4, which reported 43 unresolved out of 159
chord refs (73%) as of 2026-08-06 evening, dropping to 4 "true misses" after
Eric's same-day fix (Sleepwalk, Thought I Was the One, Sally Sue Brown wrong-key,
one hand-mappable title). Since then Eric added a chart for **"Thought I Was
the One"** and the "Sleepwalk" line was **removed from the book itself** —
confirmed: `Country Book.book` no longer has a Sleepwalk reference at all, and
the once-missing "Thought I Was the One" now resolves exact. The one surviving
soft spot is **Sally Sue Brown**: the book asks for `Chords - Dm`, the corpus
only has `Sally Sue Brown - Chords - Gm.docx`, and the resolver's pick-list
fallback matches it anyway (title matches, key doesn't) — **this is a
resolved-but-wrong-key situation, not a true miss**, and it needs a human
(Eric) to confirm Gm is actually playable/correct or that a Dm source exists
elsewhere.

No blank misses remain to list by name — the task's expectation that "the miss
list should be shorter than the historical one" undersold it: it's now empty.

---

## 2. Categories by chart type (154 chord-docx-sourced refs)

| category | count | ingestable today? |
|---|---:|---|
| LilyPond wrapper (already in catalog) | 75 | N/A — no ingestion needed |
| Plain single-key chord chart | 142 | Yes |
| Modulating title (`Am-Cm`, one file, not a capo) | 1 | Converts, degrades (BarStock has one `Key:`) |
| Capo chart (shape key in body, sounding key in filename+fret) | 10 | Converts; **held from publish** pending a capo-note home |
| Capo-pattern mismatch (two keys stated, no fret) | 1 | Converts; flagged, needs Eric |
| Bass-line transcription | 0 (all 4 in-book are LilyPond wrappers) | N/A |
| Image-only docx | 0 | N/A |
| Roman-numeral (Nashville) chart | 0 | N/A |
| **Total chord-docx refs** | **154** | |

Zero bass-line, image-only, or Roman-numeral docx files are referenced by
Country Book — those categories exist in the wider 340-file chord-docx corpus
(documented in `docs/archive.md` §1.3) but this book doesn't draw
on them. Country Book's 4 "Bass Line" entries (Buckaroo, I'll Feel a Whole Lot
Better, I've Enjoyed as Much of This as I Can Stand, Starting A Rumor) are all
`../Wrappers/*.ly` — real LilyPond bass-line charts already in the catalog.

**Multi-key titles inside Country Book are almost entirely the capo pattern,
not the ambiguous corpus-wide pick-list problem.** 9 titles appear twice or
three times among the book's chord refs (My Back Pages ×3, then Cold Cold
World / Don't Fence Me In / Into the Mystic / Norwegian Wood / Pancho and Lefty
/ Photograph / Rag Mama Rag / You Finally Said Something Good ×2 each) — every
one of these pairs is a capo file + its no-capo counterpart at the sounding
key, deliberately included by the book as two views of one song. That's a
different (easier) problem than the corpus-wide "which of 3 unrelated-date
files wins" tie problem `chord_docx_pick_list.py` reports (42 multi-key titles
/ 96 files / 40 ties across the full 340-file corpus, mostly from other books):
**Country Book only leaned on the pick-list tiebreaker once** (Sally Sue Brown,
and that pick is wrong-key as noted above).

Quality flags inside the 143 non-capo, non-mismatch files (informational, not
blocking — every file still converts and passes all QA checks):
- **58 convert with zero warnings.**
- **26 songs** have at least one bar-less line (an intro/tag line with no
  barlines mixed into an otherwise-barred chart) — none of Country Book's 154
  files is *wholly* bar-less; the wholly-bar-less examples in the eval doc
  (Folsom Prison Blues style) don't apply here — Country Book's own Folsom
  Prison Blues source has 20 recovered bars.
- **36 songs** drop an instrument cue before bar 1 ("pedal steel", "fiddle",
  "guitar") — cosmetic loss.
- **10 songs** have an arrangement ruler line ("who solos where") that gets
  dropped — cosmetic loss, no chord/lyric content affected.
- **8 songs** have filename vs. in-document title mismatches (mostly authorship
  lines mistaken for titles, or punctuation) — the converter reports and files
  under the filename title, so nothing is silently wrong, but a human pass
  would tidy these.

---

## 3. Exemplars + transcription assessment (converter actually run)

### 3a. Plain single-key chord chart — clean

`Act Naturally - Chords - E.docx` → `docx_to_barstock.py` → full clean
BarStock chart, zero warnings. Sections numbered `[1]`–`[8]` (structural,
matching the "repeat by omission" pattern — later verses are lyrics-only with
no chord line, exactly as the source has it), 64 bars recovered, 12/12 lyric
lines caret-aligned. The shape of the output (the song is in copyright, so
the bars and words below are stand-ins, not the chart's own):

```
Title: Act Naturally
Author: Vonie Morrison/Johnny Russell
Key: E
Time: 4/4

[1]
| E | E | E | E |

[2]
| E | A | E | E |
^Somebody left the ^gate wide open
| A | A | E | B7 |
^Somebody let the old grey ^mare run free
```

This is representative of the 142-file bulk of the category: headers, bars,
caret alignment and section numbering all come through intact and playable.

### 3b. Plain single-key chord chart — with jazz-inflected chord vocabulary

`Route 66 - Chords - G.docx` converts clean apart from the arrangement-ruler
line and two stray tokens (`(bass`/`walk-up)` — an annotation split across a
line break). The chord parser (`chord_converter.parse_root`) handles the
extended jazz voicings the country-rock corpus actually uses without trouble —
`Am7`, `D9`, `G6`, `E7#9` all parse and render correctly:

```
[1]
| Am7 | D9 | G6 E7 | Am7 D7 |
| G6 | C9 | G6 | G7 |
If ^you ever ^plan to motor west
```

### 3c. Capo chart

Country Book references **both** the capo file and the no-capo (sounding-key)
file for the same song in 9 of its 10 capo cases — a direct A/B pair. Ran both
for `Cold Cold World`:

`Cold Cold World - Chords - C to E Capo 4.docx` →
```
# capo: fret=4 shape-key=C sounding-key=E source=stated
# WARNING: capo 4: written shapes are in C, sounding key is E
Title: Cold Cold World
Key: E
[1]
| C | C/G | C | C/G | C | C/G |
```

`Cold Cold World - Chords - E.docx` (same song, no-capo transcription) →
```
Title: Cold Cold World
Key: E
[1]
| E | E/B | E | E/B | E | E/B |
```

**Both files land on `Key: E` — same title, same key header, different chord
content (C-shapes vs. E-chords).** This is by design per
`docs/capo-chart-design.md` (sounding key wins so the header agrees with the
catalog/wrapper of the same song, transposition stays interval-correct), but
it means the two chord-docx files *for the same book entry pair* would
collide as duplicate (title, key) rows if both were ever published as separate
BarStock songs. Concretely for a camp player: the useful output is the
**no-capo transcription** (3c's second block) — it's directly playable with no
mental capo-shift required. The capo-shapes version is only useful to a
guitarist who wants Eric's exact voicing-under-capo, and needs the `# capo:
fret=4 shape-key=C sounding-key=E` fact surfaced somewhere a reader can see it
— today that fact only exists in a `#`-comment, which BarStock's parser
discards and no viewer renders. **Per `docs/capo-chart-design.md` decision 3,
capo charts are correctly held out of ingest until that note has a rendering
home** (recommended: song `notes` field from PR #286, once its
visible-vs-private question is settled). This assessment confirms that
recommendation is right: shipping the capo-shapes chart today, unlabeled,
would put a chart in front of a player that visually looks wrong (C chords
under a tune everyone calls "in E").

Also ran `Into the Mystic - Chords - C to Eb Capo 3.docx` and
`Norwegian Wood - Chords - D to E Capo 2.docx` / `- Chords - E.docx` (the
book's other explicit capo/no-capo pair) — identical pattern, same conclusion.

### 3d. The one mismatch case

`Me and Bobby McGee - Chords - C to D.docx` — filename states two keys but no
fret count, so it can't be checked against `docs/capo-chart-design.md`
decision 4's `(sounding - shape) mod 12 == fret` rule. Converter output:
```
# capo: fret=0 shape-key=C sounding-key=D source=mismatch
# WARNING: capo mismatch: filename states two keys (C to D) but no fret count
```
Correctly reported rather than guessed, per design. This one needs Eric to
either supply the fret or confirm there's no capo at all (i.e. it's actually a
mislabeled key, not a capo chart).

### 3e. Title mismatch

`Feeling Single Seeing Double - Chords - G.docx`: filename says "Feeling
Single Seeing Double", document body says "Feelin' Single, Seein' Double"
(smart quotes, contractions). Converter warns and files under the filename
title — visible, not silently wrong, but a human pass to pick a canonical
title would help before any of these 8 become permanent catalog rows.

### 3f. Bass-line transcription — verdict

**None of Country Book's bass-line-labeled entries are chord-docx files.**
All 4 (Buckaroo, I'll Feel a Whole Lot Better, I've Enjoyed as Much of This as
I Can Stand, Starting A Rumor) are LilyPond wrappers already in the catalog.
So the "does a bass transcription belong in BarStock" question doesn't arise
for this book — it's moot here. (It would arise for the wider corpus if other
books' `Chords and Bass` refs ever get ingested; recommendation for that
future case: skip/park — a walking bass line is a different instrument's part
from a chord chart and doesn't fit BarStock's chord-and-lyric model without
inventing new syntax.)

---

## 4. Bottom line

**Ingestable today with the existing converter, no further work:**
142 plain single-key chord charts (+ 1 modulation-titled file that converts
with a degraded single-key warning). 58 of these are already zero-warning
clean; the other ~85 have only cosmetic losses (dropped instrument cues,
dropped arrangement rulers, partial bar-less lines) that don't block
publication. Converter is proven on this exact set — QA harness ran all 154
chord-docx files referenced by Country Book, 154/154 pass every check
(runs, valid_barstock, headers, chords, chord_symbols, lyrics), 0 failures.

**Needs converter/format work before ingest (not a converter bug — a design
gate already identified and documented):**
10 capo charts, held per `docs/capo-chart-design.md` decision 3 until the
capo instruction (fret + shape-key) has somewhere to render — song `notes`
field is the recommended cheap home, already built in PR #286, just gated on
the visible-vs-private decision in `docs/archive.md` §7.

**Needs a human/Eric decision:**
- 1 file (`Me and Bobby McGee - C to D`) — capo/key ambiguity, no fret stated.
- 1 file (`Sally Sue Brown`) — resolved to a Gm source when the book asks Dm;
  confirm this is acceptable or find the Dm source.
- 8 files with filename-vs-document title mismatches — pick canonical titles.
- Song-identity collision risk: several of these 154 titles already exist as
  LilyPond wrappers in the catalog (75 of Country Book's 229 refs are
  wrappers of songs also appearing as chord charts) — ingesting the chord-docx
  side naively creates a second row for the same title in a different format.
  This is the pre-existing #274/Edition-Overlay-model question, not new to
  this book, but Country Book is a concrete corpus where it will bite
  immediately.

**No ingestion needed:**
75 refs are LilyPond wrappers already live in the catalog, including all 4 of
the book's bass-line entries.

**Not present in this book (present in the wider corpus, don't need a Country
Book decision):** image-only docx, Roman-numeral/Nashville charts, dedicated
"Bass"/"Chords and Bass" docx kind.

Net: of Country Book's 229 refs, **75 need nothing, 142-143 are ingestable
today, 10 are converter-ready but gated on a small format decision already
designed, and roughly 10 need a person to look at them** (2 data problems + 8
title-tidy items).

---

## 5. Corpus-wide status (2026-08-12 refresh, second agent pass)

Fresh runs against chord-docx `372bdf5` / lead-sheets-others `442167c`.

**QA harness: 331/340 pass.** Same aggregate as the stale baseline but different
composition underneath:
- 2 Roman-numeral charts (Eric: ignore) — unchanged.
- 6 chord-less "Lyrics"-kind companion files — not converter bugs; the harness
  only exempts the `chords` check for `Bass`-kind, not `Lyrics`-kind. One-line
  harness fix.
- 1 regression from the capo rename: `Arm's Length Away - Chords Only - C` (was
  `- Bass - C`, correctly exempted; `_KIND_RE` doesn't know "Chords Only" so it
  falls through to title parsing). Isolated; fix = add "Chords Only" as a
  Bass-kind synonym.
- The image-only failure (`Norwegian Wood - Official Capo Chords - E`) is GONE —
  Eric replaced it with a real text chart. The `A Song for You` title mystery is
  also resolved: he renamed it `Whiskey in My Whiskey.docx`.

**Multi-key pick list: 42 titles / 96 files / 40 newest-wins ties (numerically
unchanged), but cross-referencing the four books' refs collapses most of it:**
- 14 of 40: every book that references the title asks for the same file — settled.
- 9 of 40: capo/no-capo duplicates of the same sounding key — mechanical rule,
  not a judgment call.
- **9 of 40: genuine key conflicts needing a human pick** — Beg Steal Or Borrow
  (D/E), I Got Loaded (E/G), I'm Left You're Right She's Gone (E/G), I'm a
  Lonesome Fugitive (A/G), Pick Me Up on Your Way Down (A/C/D), Political
  Science (C/Eb), Rocky Top (C/G), Went to See the Gypsy (A/G/Bb), With A Gun
  (Am/Em).
- 8 of 40: referenced by no book — tie stands, no urgency.

None of this blocks Country Book: its refs pin exact filenames.

**Eric's new PDF scripts (`docx-to-pdf.sh` / `docx-dir-to-pdf.sh`)**: headless
LibreOffice batch-convert, docx→PDF one-for-one by basename into `../Chords/`.
Confirms the Chords PDFs are a regenerable build artifact — the docx is the
single source of truth. It also explains the other three books' unresolved
counts: the Aug 7 capo rename changed PDF filenames, only Country Book's .book
was repointed. All Chords 2024 (253/286), Five Way Stop (39/46), Extra Five Way
Stop (67/87) still reference pre-rename capo filenames — a mechanical fix on
Eric's side (re-run the script, repoint three .book files) recovers most of the
~60 combined misses. Genuinely absent sources remain: Hot Cha, Billy's Bird ×4,
part-charts (Sax Solo/Violin/Steel), Sleepwalk in FWS.

## 6. Proposed ingestion sequence (decision points marked ⚑)

1. Tool fixes (no decisions): QA harness Lyrics-kind exemption; "Chords Only"
   kind synonym in `_KIND_RE`.
2. ⚑ **Storage/identity decision before any prod write**: chord-docx charts
   whose titles do NOT exist in the catalog can land as new barstock songs in
   `publishedSongs`. Charts whose titles collide with existing LilyPond songs
   need the Edition/Overlay + song-identity-is-title-string question answered
   first (park them, or a derivedCharts-style separate home). This is the one
   real design gate.
3. ⚑ Ownership/audience for ingested rows (Eric-authored content; relates #274,
   parked post-camp — a pragmatic v1 is Eric's ownerId, Members audience as
   today's implicit default).
4. Dry-run materialization (report only), then `--apply` with explicit go.
5. Capo charts follow later, once the capo note has a rendering home (song
   `notes` field per `docs/capo-chart-design.md` decision 3).
6. Other three books after Eric repoints their .book files + the 9 key picks.
