# Scores and PDFs — problem statement

**Status: DRAFT, conversation capture.** Written 2026-09-20 at the end of
session 730 so the thread survives a reboot. Nico wants to resume this
discussion. Nomenclature is settled (see below); the data-flow design and the
transition plan are **not** designed yet. Nothing here is built.

Related: `docs/purpose.md` (problem 3 and opportunity 3 name this),
`docs/musicxml-import-feasibility.md` (the import research, open questions
addressed to a Sibelius user), `docs/user-held-data.md`, `docs/song-formats.md`,
`format_registry.py`, issue #591, roadmap L9 and L11.

---

## Nomenclature — SETTLED 2026-09-20 (Nico)

A bundle carries a setlist plus, for each chart, one of two payloads:

- a **score** — notation our renderer can redraw in any key
- a **PDF** — fixed pages

Rejected on the way: *edition* (already means the catalog-resolved authored
chart in `docs/edition-overlay-model.md`), *plate/print*, *negative/print*,
*movable/fixed*, *engraving/impression*, *master/pressing*, *source/print*,
*autograph/facsimile*. Anything built on *flat* is out — in a music app "flat
chart" reads as E♭. Also unavailable, because each is already taken inside
MusicForge: *session* (Groove Sync), *setting* (the Chart Viewing Options
sheet), *copy* (the setlist Copy action), *edition* and *projection*.

**Why score/PDF won.** Every notation program phrases it this way — Sibelius
files are scores, MuseScore's native `.mscz` is a score, and the operation is
universally "export as PDF," which means the thing that isn't a PDF is the
score. Familiarity beat the tighter metaphors.

**The cost, accepted knowingly.** The two words split on different axes: score
describes what the thing depicts, PDF describes how it is encoded, so they do
not exclude each other ("a PDF of a score" is a sensible phrase). The price is
a permanent discipline: **never use "score" loosely to mean "the music."**
"Chart" remains the general unit. "Score" means specifically the transposable
payload.

**"PDF" is a payload kind, not the `pdf-upload` format.** Today a PDF payload
would only ever come from a `pdf-upload` chart, so the two nearly coincide. But
if Eric is ever allowed to hand out fixed pages instead of his notation — see
the open question below — then a `standard` chart travels as a PDF, and anyone
who assumed `pdf payload == pdf-upload chart` will have built on sand.

---

## The model — one spine, not three axes

An earlier cut of this used three axes. Nico's reframing collapsed them, and the
collapsed version is better because the single axis is derivable rather than
arbitrary.

**The spine is how much musical information we hold.** Three rungs today; more
will appear.

1. **Pixels** — an image of the page. Nothing is known about the music.
   (`pdf-upload`)
2. **Chords and lyrics** — symbols, no melody. (`barstock`)
3. **Full notation** — melody on a staff, with chords and lyrics.
   (LilyPond: `standard`, `custom`)

**Every capability is a consequence of the rung, not an independent fact.**

- Transpose requires rung ≥ 2. You can move symbols; you cannot move pixels.
- Re-clef, re-octave and instrument parts require rung 3. You need real
  pitches, not chord names.
- Showing it as a chord chart requires rung ≥ 2; rung 3 can always do it by
  dropping the staff.
- Handing someone fixed pages works from any rung.

So `format_registry.py`'s flags are not independent: `transposable` is
"rung ≥ 2" and `hasParams` is "rung 3." Two names for one fact.

**Views flow downhill only.** A higher rung can be shown as any lower rung.
Never the reverse — you can always discard information, never invent it.

**Recognition is the only uphill move, and it moves by guessing.** This is the
distinction that matters for the Sibelius user and the one most easily conflated:

- He still has the **Sibelius file** → export MusicXML → we import. This is
  *lateral*: a Sibelius file is already rung 3, so it is a translation between
  two rung-3 encodings, and it is faithful. Researched, feasible, spike exists
  (`tools/musicxml_to_lilypond.py`), close precedent
  (`backend/docx_to_barstock.py`).
- He has **only a PDF** → the notes must be recovered from an image. This is
  *uphill*, by inference, and always needs a human to confirm. Not researched.

**MusicXML is not a rung and not a format we store.** It is a door a chart
comes in through — the same category as `.sib`, `.docx`, and "a PDF someone
scanned." Nothing in the app is ever stored as MusicXML today.

---

## The goal, as Nico stated it

**Accept a chart in whatever format a person has it. Keep it at the highest
rung that format actually carries. Offer every view that rung supports, and
never a view it doesn't.**

New import formats each slot onto a rung. New view formats each become
available to every rung carrying enough information to produce them. Neither
list has to be closed for the model to hold.

**The hard ceiling worth surfacing to users:** rung 2 can never become rung 3.
A chord chart cannot become a lead sheet, because the melody was never there.
So "use it as much as possible" has a per-chart ceiling fixed at import time by
what the person handed us — and they should be shown that ceiling rather than
discovering it when a transpose button isn't there.

---

## The problem, in three parts

Today's arrangement is backwards on both ends: **we host what we shouldn't
host, and the music people bring themselves arrives on the lowest rung.**

1. **Rights.** Every rung-3 chart in existence here is Eric's, and the catalog
   serves all ~830 of them to every signed-in user. `docs/purpose.md` problem 3
   already names this: "every chart has one audience: all signed-in users…
   fine among friends and untenable with strangers." Only public-domain
   material should be served to all comers. The 132 public-domain songs are
   identified (#591, merged `d132eb55`); the `public` flag is not built.
2. **Portability.** A score must be able to reach a person and still *be* a
   score. Nothing can leave the catalog as a score today. Every bundle designed
   so far (#561, #577, roadmap L11) carries Drive-held charts, which in
   practice means PDFs.
3. **Promotion.** A PDF should be able to become a score, **and the person
   should get to choose which rung they land on** — a chord chart is small and
   researched; a lead sheet is bigger and opens a real design question. Today a
   PDF is a dead end.

**2 and 3 are the same goal from opposite directions:** make a score exist in a
person's hands. 2 moves one that already exists; 3 creates one that doesn't.

---

## Open questions — none of these are answered

1. **Can the sender choose to send a score as a PDF?** Handing someone a score
   hands them the authored notation in a form they can edit. That is Eric's
   call about his own work, not ours. It decides whether payload kind is always
   "whatever the chart natively is" or is a sender's choice.
2. **What actually goes in the Standards Book bundle?** Nico's transition idea:
   keep the 132 public-domain songs catalog-served to everyone, stop serving the
   other ~698, and hand those to Eric/a tester/Nico as a bundle of scores. This is
   the transition that is not written down anywhere and is the reason the plan
   felt murky to him.
3. **Does the Sibelius user want a chord chart or a lead sheet?**
   `docs/musicxml-import-feasibility.md` §6 asks exactly this and says it
   "changes the whole answer." Also owed: one real Sibelius export to build
   against, rather than the hand-built fixture the research used.
4. **Should a score be MusicXML plus whatever LilyPond needs?** Nico raised and
   explicitly deferred this. Note it is an *encoding* question about the rung-3
   row, not a taxonomy question — the model above holds whichever way it lands,
   which is why deferring it is safe.
5. **Sequencing.** None of this is in `docs/launch-plan.md`. That plan keeps the
   catalog exactly as it is and only adds the `public` flag (step 16). This is a
   post-launch transition and does not touch merge day.

---

## What to tell the Sibelius user today

Upload your PDFs — they work, they're yours, and they live in your own Drive.
But they're fixed pages: no key change, no transposition, and lead is disabled
on Drive charts in Groove Sync (`docs/launch-plan.md`, known limitation at
launch).

The import is already promised — he asked by email and the answer was "we'll
build whatever you need, after camp" (camp ended 2026-09-04). If he still has
the Sibelius originals, he should **export MusicXML and not send `.sib`**;
`.sib` is a dead end and Sibelius exports MusicXML natively.
