# Capo charts — what happens before camp

Product-side companion to `docs/capo-chart-design.md`, which stays the record for
what the **converter** does. This one is short on purpose: the real design work
is post-camp, and this says what we do in the meantime.

Written 2026-08-16.

## The problem in one paragraph

A capo chart is written twice over. The chord symbols are **shapes** — what the
left hand does. The key everyone calls the song by is the **sounding** key, some
frets higher. `Cold Cold World - Chords - C to E Capo 4` holds C shapes, sounds
in E, capo on 4. BarStock has one `Key:` header and no capo vocabulary, so such
a chart in the app today shows `Key: E` above C shapes with nothing explaining
why. **Handed to a player like that, it is worse than no chart.**

## Decision: hold capo charts until after camp

**We do not publish capo charts before camp, and we do not touch the format.**

Cost of the hold:

- **Zero camp songs.** None of the 16 capo charts is in the Happy Campers Book.
- **11 Country Book entries deferred** — but only **3 titles lose their song
  entirely** (`Me and Bobby McGee`, `The Best Of All Possible Worlds`). The other
  8 titles still land, because a non-capo sibling in the sounding key exists and
  publishes normally. What is deferred is the capo *variant*, not the song.

What the hold does **not** block:

- **Eric.** All 16 `.chart` files are already in his repo, each stating its capo
  facts at the top. He hand-fixes them like everything else. The hold governs our
  publishing, not his editing.
- **The rest of Country Book.** The hold is per-chart, not per-book — the other
  ~100 songs land as planned.

**Escape hatch** if a capo song turns out to be wanted at camp: put the
instruction in a band gig note on that setlist item (#290, shipped). No format
change, reaches the players who need it. Good for one or two songs; the note
does not travel with the chart to other setlists.

## The five facts behind that decision

1. **16 capo files.** 13 state shape key, sounding key and fret, all validating
   (`source=stated`). 3 state two keys and no fret — in all three the interval
   implies fret 2. *(The #304 comment to Eric said "thirteen"; that is the
   validated class, not the total. Correct it when replying.)*
2. **13 of the 16 have a non-capo sibling** in exactly the capo chart's sounding
   key. That is what makes the hold cheap.
3. **Eric ships both variants on purpose and names them** — Country Book carries
   `My Back Pages - D to E (Capo 2) Chords`, `- C to E (Capo 4) Chords` and
   `- E (No Capo) Chords` as three separate entries. So a capo chart is not a
   redundant duplicate; quietly publishing the sibling and dropping it would
   discard something he chose to make.
4. **Nothing in the app can render a capo instruction.** The header set is closed
   (`chart_to_lilypond.py:31` matches `title|author|key|tempo|time`). The cheap
   answer the old design doc recommended — song `notes` — was **reverted** in
   `f401415`, so it no longer exists. `capo-chart-design.md` Decision 3 is stale
   on that point.
5. **We currently delete the instruction at ingest.** `tools/book_def.py` parses
   the book's display line and discards the annotation by design, deriving the
   title from the wrapper filename instead. For most entries that annotation is a
   key/edition label we already model; for capo entries it is the only place the
   capo is stated.

## Also true, and deliberately not solved now

Eric's book gives `My Back Pages` three entries, three names, three documents.
Song identity is the title string, so projected into the app as-is they collapse
into one song and two documents have nowhere to go. **The capo question is an
identity question**, which is #303/#306 and already agreed post-camp. That is the
real reason to hold rather than improvise: any pre-camp fix pre-commits the
identity design for 11 entries and 0 camp songs.

## After camp, in one list

- Answer identity (#303/#306) for one title with several documents.
- Add a real `Capo:` header — `Key:` states the shapes, `Capo:` the fret,
  sounding key derived. Costs parser, both renderers, SongForge, print, format
  doc, and the ingest that reads the banked `# capo:` comment.
- Decide what transposing a capo chart means (question 2 below) before that
  header ships.
- Stop discarding the book's display annotation in `book_def.py`.
- Then lift the hold.

## Open questions for Eric — not urgent, ask when convenient

1. **Do capo variants really collapse under transposition?** On #252 you said
   transposability collapses multi-key and capo variants. Multi-*key* variants
   plainly do. A capo chart looks different to us — it is a fingering document,
   and transposing the E chart never yields C shapes with a capo on 4. Your book
   carries both on purpose and names them. Did you mean capo variants too?
   *This decides whether we ever publish them.*
2. **What should transposing a capo chart do?** Transpose the shapes and leave
   the capo alone (what the app does to everything else), keep the shapes and
   move the capo (what a guitarist actually does, and what preserves the
   open-string voicings — no field can express it today), or refuse?
3. **The three files with two keys and no fret** — is the fret simply omitted
   (the interval implies 2 in all three), or does `C to D` with no fret mean a
   transposition rather than a capo? The converter refuses to guess.

## Not doing

- Re-shaping chords into sounding symbols (`capo-chart-design.md` Decision 5) —
  produces a chart no guitarist here plays from and discards the only copy of the
  shapes.
- Publishing the sibling and dropping the capo version — fact 3 rules it out.
- Decorating song titles with `(Capo 2)` on our own initiative — it is Eric's
  convention, and he pushed back on decorated titles for #303. Needs his
  agreement, not our inference.
- Guessing a fret when the stated facts disagree (Decision 4, unchanged).
