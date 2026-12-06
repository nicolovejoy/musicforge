# MusicForge roadmap

Status: DRAFT 9, 2026-12-05. Written fresh from the state of main at
`a406b36`; it replaces DRAFT 8 of 2026-11-16, patched 2026-11-27
(`git show a406b36:docs/roadmap.md`). Earlier roadmaps are summarized in
`docs/archive.md`. The day-to-day state of the work is kept privately; this
file is the plan.

Issue numbers here are this repo's. The project moved to this public repo on
2026-12-03 and its issues were renumbered; the old repo is a private,
read-only archive. Archive items that were not carried over are named in
words.

**What changed since DRAFT 8.** The scripted walkthrough with three testers
gave way (2026-11-27) to the testers using the app on their own and saying
what got in their way. The first report (2026-11-29) was that half the tunes
called at a jam were not in the app. That started chart import, which has
been the main thread since and is now a launch item. The chords view and the
form file, Home and Browse as one page, and MusicXML import are on prod. The
melody playback spike is on prod. `derivedCharts` is retired, and the
showcase pages are gone from the project.

## What "launched" means

A new user who plays in a group with an existing user, or has heard about
this web app, can:

1. Sign in and land somewhere that makes sense with no charts of their own.
2. Join a group or create one.
3. Bring their charts (PDFs, one or many at once, MusicXML, BarStock or
   LilyPond, through their own Google Drive) and open them at a rehearsal
   on an iPad in Safari, offline once saved.
4. Build a setlist from those charts and share it with the group, read-only;
   a bandmate copies it to make it theirs.
5. Hand a bandmate a bundle (setlist plus charts) and have them open it.
6. Read, in plain words, what data we keep (`/terms`).

And we can:

7. See who showed up and where they stumbled.
8. Ask for feedback from users who consent to hear from us.

Items 2, 4, 5 and 6 are done. Item 1 is built (Eric's charts on every
device, the sign-in screen, bands on Home) and is what the testers meet
first. Item 3 is the chart import work below; PDFs
and MusicXML are in, books and chord text are not. Item 7 is met by the
dashboard. Item 8 has its consent gate, its list and its sender; the first
product email is not sent.

**Exit:** three outside users each open a chart they brought, from a
setlist, at a rehearsal, and "can see it, can't open it" reports are quiet
for a week. Two of the three are current testers; the third is not
identified, and should be someone who has not been part of these
conversations.

## Now: launch work

1. **Testers use the app on their own.** Ruled 2026-11-27 in place of the
   scripted walkthrough: three testers were pointed at the app and asked to
   report what got in their way. Their reports set the order of the work
   below. The first is the reason chart import exists.
2. **Chart import** (spec `docs/superpowers/specs/2026-11-30-chart-import-design.md`,
   umbrella #10). Done and on prod:
   - Details on a PDF: title, composer, key, written for, Edit details from
     the viewer, a chart id at upload, a copy kept on the device.
   - Many PDFs at once, picked or dropped, with details read from each file;
     one title in two pitches is accepted.
   - One row per song in Browse, with a versions chooser and a default per
     song. "Yours" marks charts the reader uploaded or wrote; a Drive copy of
     a published chart reads "Catalog". A follower or setlist reader without
     the exact chart opens their own chart of the song, with a line saying so.
   - MusicXML in (#43; spec `docs/superpowers/specs/2026-12-04-musicxml-import-design.md`):
     a Sibelius or MuseScore export becomes a BarStock score in the person's
     Drive, in concert, repeats unfolded, the picked file kept beside it.
   Ruled 2026-11-30: a setlist line is one rendition of one chart; versions
   only group rows in Browse.
   Still to come: books (a PDF of many songs, read from its outline or
   guessed), then chord text and ChordPro into SongForge. Filed: a chord's
   inversion in MusicXML (#78), a native MuseScore reader (#70), a prompt a
   person runs on a scanned PDF in their own chat account (#62).
3. **The first product email.** Nico's to write; it goes to him first, as a
   Broadcast with a visible unsubscribe link.

**Order of work, set 2026-12-05:**

1. The chords view in landscape: four bars a row with smaller type (the bass
   player's choice, ruled to build next).
2. One sitting for the by-eye checks. Merged work owes many checks on a
   device that no headless run can make. They become one ordered checklist
   per device (iPad, iPhone, desktop), run in a single sitting, with
   findings filed as issues in pass/fail wording.
3. The rest of chart import: books, then chord text.

Standing throughout: every "can see it, can't open it" report is fixed
within a day.

## Next: the chords view and hearing the tune

- **Chords view and the form file (#53;** spec
  `docs/superpowers/specs/2026-11-29-chords-view-and-form-file-design.md`).
  On prod since 2026-11-29. A form file per LilyPond Core carries the chords,
  words and form; "Chord chart" in the PDF viewer's menu opens a BarStock
  projection, four bars to a row. It works offline from forms held on the
  device, and a Groove Sync follower can be on it. Next is landscape (above).
  Filed: the view in the address, so a reload keeps it and a link opens it
  (#68). The short form (archive item, not carried over) waits.
- **Hear the tune (#56).** The spike plays a chart's melody and chords in
  the browser: https://www.musicforge.org/engine/melody-spike.html. Ruled
  2026-11-29: our player unfolds repeats from the form file, and playback
  lands inside the chords view first, the current row highlighted. Nico's
  listen: it needs settable swing and better sounds. Starts after the
  chords view in landscape.

## Under way beside it

- **Retire Fly (#38;** spec `docs/superpowers/specs/2026-11-10-retire-fly-design.md`).
  Lanes 1, 2 and 4 are done. Lane 3 (the sync step in Eric's workflow) is
  on hold. Cloud Run is ruled for the routes that stay on a server; that
  work is not started. This is cost and upkeep, and nothing above waits on
  it.
- **Search by lyrics.** Built on a draft, not merged. It waits on Eric's
  agreement and Nico's rulings, and moves over from the archive by hand.

## Parked until the exit is met

- **Retire Fly lane 5**, deleting the old routes
  (`docs/superpowers/plans/2026-11-20-retire-fly-lane-5.md` holds its
  questions).
- **A book PDF from a setlist's Share (#51).** This is also chart import's
  "PDF with bookmarks out". The spike ports Eric's `book_to_ly.py`:
  https://www.musicforge.org/engine/book-spike.html. Ruled with Eric
  (2026-11-19): engrave each chart alone, join the PDFs on the device.

## Later arcs

Each starts when its entry condition is met and the launch work is quiet.

1. **The device library, Phase 4: the app updates itself.** Phases 1 to 3
   are live: Eric's charts on every device with no Drive, drawn on the
   device. Not designed.
2. **Ownership and collaboration legibility.** Entry: in-app chart transfer
   (#26) and registry cards for charts we do not host
   (`docs/chart-library-model.md` stage 5). #21, #8, #25.
3. **BarStock readability.** #41, #42, #33 items 1 to 3 (rulings owed:
   lyrics-only, spacing and zoom, auto-scroll), #12, #5. SongForge
   redesigned for a phone (#54) needs a design discussion.
4. **Observability.** Entry: the PostHog decision (#24). #11, #13.
5. **Performance mode and metronome.** Entry: a group asks. #16.
6. **UX overhaul phases 2 and 3.** #29 (Spin and Groove Sync on Home), #31
   (the ⋯ menu), #27 and #30 tails, #32 (the SongForge edit, preview,
   publish pass). Home and Browse became one page on 2026-11-28.
7. **Browse asks.** #40 (filter by lyric language, waits on Eric's tag).

## Someday

- Groove Sync: #2, #19.
- Rendering and books: #23 (alto clef, Viola), #45 (`.book` import and
  export), #52.
- Search, history, prefs: #4, #6, #7.
- Import and export ideas: #18.
- Admin tooling: #20.
- Undo after a delete: #60.
- One Rust chart engine: #1.
- Misc: #3, #9, #14, #15, #17, #28, #55 (a status message too fast to
  read), #57 (the feedback button says "Feedback" now and then).
- S3 to Cloudflare R2.

## Open questions

1. PostHog at launch or after (#24)? It is the entry condition for the
   observability arc, and item 7 of "launched" is met today only by the
   dashboard.
2. Who is the third outside user?
3. What is left of #34, the public-only hosted catalog? The device library
   replaced most of it. Open: which server paths may still hand out a
   non-public chart, and whether the `public` flag keeps any job beyond the
   Browse filter. It goes to Retire Fly lane 5.
4. Books in chart import and the book PDF out share an engine and a ruling.
   Does "PDF with bookmarks out" stay parked with the book PDF, or come
   back with books?
