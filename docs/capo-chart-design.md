# Capo charts → BarStock — what a converted capo chart stores

Design note for `tools/docx_to_barstock.py`. Written 2026-08-08, after Eric
regularized the chord-docx capo filenames (issue #252, 2026-08-07).

## The problem in one paragraph

A capo chart is written twice over. The chord symbols on the page are **shapes**
— what the left hand does — and the key everybody calls the song by is the
**sounding** key, a fixed number of frets higher. Eric's sources state both:
`Cold Cold World - Chords - C to E Capo 4.docx` holds C shapes, sounds in E,
capo on 4. BarStock has exactly one `Key:` header and no capo vocabulary, so a
conversion has to pick which of the two keys that header means, and the other
one has to survive somewhere else or be lost.

## What changed on 2026-08-07

Eric normalized the capo filenames to a single template:

```
<Song Name> - Chords - <shape key> to <sounding key> Capo <fret count>
```

and updated `TeX/Country Book.book` to match (`435698d` in lead-sheets-others,
`6ac8d08` in chord-docx). The old blocker — "the convention is loose and has
changed over the years", which parked capo parsing in
`docs/archive.md` §3.2 — is gone. The template now states shape
key, sounding key **and** fret count, which means the three facts are mutually
checkable: the fret must equal the interval between the two keys.

That redundancy is the useful part. Before the rename, a capo filename gave two
of the three facts and the third had to be derived; a file that disagreed with
the convention (`Pancho and Lefty - Capo 2 Chords - Am`, whose filename key is
the *shape* key) was indistinguishable from one that followed it. With all three
stated, a violation is detectable.

## Decision 1 — `Key:` stores the SOUNDING key

The chart declares the key the band calls the song by. The chord cells keep the
shapes exactly as Eric wrote them.

This flips the spike's behaviour, which emitted the shape key
(`docs/archive.md` §3.2 recorded that as a decision that "should
be made deliberately, not inherited from a spike" — open question 6). Nothing
consumes converter output yet, so this is the cheap moment to flip it.

Why sounding wins:

- **Song identity is the title string** (CLAUDE.md), and a song's key is how the
  catalog, setlists, Groove Sync and Eric's books all refer to it. Several of
  these titles already exist as LilyPond wrappers in the sounding key. Filing
  the BarStock chart under the shape key puts two rows for one song under two
  different keys, and the one nobody calls it by wins whenever the chord chart
  is the one on screen.
- **Transposition stays interval-correct.** `docs/song-formats.md`:
  transposition "shifts all chords and updates the Key header" — both move by
  the same interval. Sounding key E with C shapes, transposed +3, becomes
  sounding G with Eb shapes; with the capo still on 4, Eb shapes sound G. The
  header and the symbols stay in the same relationship they started in, which is
  the relationship the source has. Storing the shape key transposes just as
  correctly but re-labels the song each time.
- **The contradiction is the source's, not ours.** Eric's page already says
  "Capo 4" over C shapes for a song called in E. Reproducing that is fidelity.

What sounding key costs: read the chart's header and its chords together with no
capo instruction in sight and they disagree. That cost is real, and Decision 3
is the gate that keeps it from reaching a player.

`--capo-key shape` restores the spike behaviour for a single run. It exists
because this is Nico's call to reverse, not because the converter is undecided.

## Decision 2 — the capo facts are emitted as a structured comment

Every capo chart gets one machine-readable line near the top:

```
# capo: fret=4 shape-key=C sounding-key=E source=stated
```

`#` lines are ignored by the parser and never render (`docs/song-formats.md`
§Comments), so this is inert to every consumer that exists today and readable by
the ingest that doesn't exist yet. `source=` records how the facts were
obtained: `stated` (the regularized template gave both keys), `derived` (an
old-style name gave one key and a fret, and the shape was computed), or
`mismatch` (see Decision 4).

The human-readable `# WARNING: capo N: ...` line the spike already emitted stays
— it is what shows up in the QA harness output.

## Decision 3 — the capo instruction has no rendering home today, so capo charts are held out of ingest

This is the load-bearing constraint, stated plainly because it gates the whole
corpus:

**BarStock cannot render "Capo 4" today, and the pre-camp freeze
(`docs/archive.md`) says the renderer is not to be touched.** The header
set is closed — `chart_to_lilypond.py:31` matches `(title|author|key|tempo|time)`
and nothing else — so a `Capo:` line would not parse as a header, and adding one
means the parser, both viewers, SongForge and the print path.

Consequence: **do not publish a converted capo chart until the capo line has a
place to render.** A chart headed `Key: E` whose chords are C shapes, handed to
a player with no capo instruction, is worse than not having the chart. The
converter emits them and the sweep report flags them `HOLD`; the ingest run is
what must respect the gate.

Three candidate homes, ranked:

1. **Song `notes`** — shipped in PR #286 (`notes` on `publishedSongs`, renders
   under the chart header). Zero format change, zero renderer change: the ingest
   reads the `# capo:` line and writes `Capo 4 — shapes written in C, sounds in
   E` into `notes`. This is the recommended path and the cheapest way to lift
   the hold. It inherits the open decision in `docs/archive.md` §7
   (visible-to-everyone vs owner-private); a capo instruction is a performance
   fact about the chart, so it wants the visible variant.
2. **A `Capo:` header** — the right long-term home, and the only one that
   survives a re-render or an export. Post-camp: parser, both renderers,
   SongForge, and the format doc.
3. **A visible section label** (`[Capo 4 — shapes in C]`) — renders today with
   no code change at all, because section names containing letters render as
   labels. Rejected: it spends the form vocabulary on a performance note and
   puts a fake section in the middle of the chart's structure.

## Decision 4 — a fret that disagrees with the two keys is reported, never guessed

When the filename states shape key, sounding key and fret, the converter checks

```
(semitones(sounding) - semitones(shape)) mod 12 == fret mod 12
```

and also that the two keys share a mode (both major or both minor). On a
mismatch it does **not** pick a winner. All three stated values are kept
verbatim, `source=mismatch` is recorded, a `# WARNING:` names the discrepancy,
and the sweep report lists the file. Guessing here would launder a data error
into a chart that looks fine — and the one file already known to contradict the
old convention (`Pancho and Lefty - Capo 2 Chords - Am`) is exactly the case a
guess would silently mangle.

A fret of 0 with two different keys, or two keys with a fret absent, are the
same class and reported the same way.

Old-style names that state one key and a fret (`Photograph - Capo 2 Chords - A`)
are still parsed: the filename key is read as sounding and the shape is derived
by transposing down the fret count, as before, recorded `source=derived`. They
have nothing to validate against — which is the argument for the rename, and the
reason the sweep reports how many of them are left.

## Decision 5 — what is out of scope here

- **Modulating filenames** (`Am-Cm`, `Cm-Dm`) are not a capo problem. BarStock
  has one `Key:` header and no modulation vocabulary; unchanged behaviour, still
  warned.
- **`No Capo` / `Official Capo` kinds** are not capo positions and set no fret.
- **Re-shaping the chords.** The converter never transposes what Eric wrote.
  Turning shapes into sounding symbols would produce a chart no guitarist in
  this band plays from, and would throw away the only copy of the shapes.

## Open questions

1. **Ingest gate lift** — is `notes` (option 1 above) the accepted home for the
   capo instruction, and does that make the notes slice visible-to-everyone
   (`docs/archive.md` §7 is still undecided)?
2. **Sounding-key collision with the wrapper.** Where a capo chart and a
   LilyPond wrapper of the same title now agree on key, they are two charts of
   one song — the Edition + Overlay shape (`docs/edition-overlay-model.md`), and
   still unimplemented for BarStock. Filing under the shape key hid this
   collision; the sounding key surfaces it, which is the honest outcome but not
   a solved one.
