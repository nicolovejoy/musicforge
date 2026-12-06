# Importing charts: PDFs first, then scores

Ruled 2026-11-30 (Nico): all eight questions in the last section, as
recommended. Platform: **Web** throughout; no Backend work in Phases 1 to 4.
Phase 1's build plan: `docs/superpowers/plans/2026-11-30-chart-import-phase-1.md`.

## Why now

A tester on an iPad used MusicForge at a jam on 2026-11-29 and left it for about
half the tunes called, for his own collection in forScore. Eric's reply the
same day: put PDF import first, as the one route that works with every
authoring system; guess titles, composers, keys and clefs at import and show
the guesses as defaults; take many PDFs at once; read a PDF's table of
contents or bookmarks; guess the songs in a PDF that has none; export with
bookmarks; do something useful with several versions of one song. The tester's
own wish is MusicXML or MIDI in.

## The mental model

- **A song has charts.** All of Me is one song. Eric's score, a scanned lead
  sheet and a Bb tenor PDF are three charts of it.
- **A chart is a score or a PDF.** A score can change key and instrument. A
  PDF is fixed pages with labels saying what it is.
- **A file is not a chart.** One PDF holds one song or four hundred. A chart
  from a PDF with many songs points at a page range of that one file.
- **The files stay the person's.** They live in the person's Drive, are read
  on the device, and never reach our server.

## What exists today

Read from the code at `8f938a67`. Paths are under `frontend/src/`.

PDF upload:
- One file at a time, title only, prefilled from the file name
  (`components/AddChartDialog.tsx`, `components/addChartLogic.ts`). Limit
  20 MB, checked in the browser (`storage/driveTypes.ts:73`).
- It needs Drive. With no Drive, the button starts the Drive connect and
  opens the dialog after (`storage/uploadAfterConnectLogic.ts`).
- The browser sends the bytes straight to Drive in one request, not
  resumable (`storage/driveClient.ts`). Our backend has no upload route.
- The only record is the Drive file and three tags on it: kind, format,
  title (`storage/driveFileLogic.ts:105-114`). No composer, key, clef,
  instrument, page count, hash or chart id. No Firestore record, no local
  index: the list is a Drive query.
- It cannot be renamed. It can be deleted, to Drive Trash.
- The Browse row shows "C Major" for every uploaded PDF, because
  `default_key` is hard-coded to `c` (`storage/catalogMergeLogic.ts:78`).
- There is no offline copy. The mirror has a `pdfs` store with a 40-entry
  limit, and nothing writes to it (`storage/scoreMirror.ts`).
- In Groove Sync a fresh upload has no chart id, so every follower sees
  "You don't have this chart" (`utils/grooveSyncFollowerLogic.ts:161`). It
  gets an id only when a bundle export mints one.

Identity:
- Every chart has an id (`publisher/song-id` and a version hash, or
  `drv:<file id>`), one reference type (`types/chartRef.ts`) and one
  resolver (`utils/chartHolding.ts`).
- There is no song above the chart. Nothing links two charts of one tune.
- An upload with the title of a catalog chart is kept as a second,
  unrelated row. Browse then shows one row per title (`dedupeByTitle`, in
  five places), so the second can be held and not shown.
- Two uploads with one title are refused ("You already have a chart called
  X"). A bundle import renames the second to "X (2)".
- Older setlist rows, history and the `/song/<title>` route still resolve
  by title, and find a hosted row before a Drive row.

PDF tooling on hand:
- `pdfjs-dist` 5.4.296 reads outlines (`getOutline`) and text with
  positions (`getTextContent`). The app calls neither yet.
- Bookmarks are written by hand in `engine/lilypond/bookOutline.ts`, for
  PDFs our own engine wrote: PDF 1.4, plain xref, an existing outline. It
  cannot write into an arbitrary PDF. No `pdf-lib` in the project.

Other ways in:
- A bundle (`.musicforge.zip`) and a setlist file (`.json`), from the
  Setlists page (`utils/bundleImport.ts`).
- Word files to BarStock: tools on the laptop only
  (`tools/docx_to_barstock.py`), no route in the app.
- MusicXML: a spike on the laptop (`tools/musicxml_to_lilypond.py`) and
  `docs/musicxml-import-feasibility.md`, which recommends BarStock first.
  The 11-29 format survey found MusicXML the one format that carries
  everything and recommended it as the single import and export format.
- ChordPro and plain chord text: nothing built
  (`docs/why-not-chordpro.md` recommends an import that infers measures).
- SongForge has no paste or import entry.

## Decisions on record that this touches

1. `docs/decisions.md` 2026-09-17: bytes live with the user, pointers live
   with us. Kept. It is why the first pass reads PDFs on the device with no
   model.
2. 2026-09-05: song identity for imports needs its own discussion before
   any import work. This document is that discussion; see "Song and
   versions".
3. 2026-10-26: a holding carries "written for" (concert, Bb or Eb), asked
   once at upload. Ruled, not built. Phase 1 builds it.
4. 2026-11-19 (Nico and Eric): a property editor for raw PDFs is out of
   scope and its issue closed. **Reversed 2026-11-30 (Nico).** Editable
   title, composer, key and written-for on a PDF are what Eric's 11-29
   note asks for.
5. Song identity is the title string. Kept for now; grouping by title is
   built on it.
6. `drive.file` scope: the app sees only files it created. So import reads
   files from the device (the file picker, drag and drop, the iPad Files
   app), never from the person's existing Drive folders. No Google Picker
   is proposed.

## What the person does

1. Taps "Import" (today's "Upload a PDF" button) and picks files, or drops
   them on the page: one, or many, of any supported kind.
2. Sees a review list. One row per song found, with title, composer, key
   and written-for filled in where we found them, each guess marked. A PDF
   with bookmarks shows one row per bookmark and can be collapsed to a
   single chart; in those rows only title and pages are editable, and every
   entry is included by default (ruled 2026-12-05). A row whose title
   matches a song already there says so.
3. Corrects what is wrong, or nothing, and taps Import. Files upload to
   Drive one after another with a progress count; a failure names its file
   and leaves the rest.
4. Finds the charts in Browse. Each stays editable from the viewer's menu
   ("Edit details") and can be deleted as today.

## How a guess is made

In order of trust. Every source is read on the device.

1. **The PDF's outline.** Titles and start pages, as written. A chart's
   pages run to the next bookmark at the same level.
2. **The PDF's properties.** Title and Author, unless empty or junk
   ("Untitled", "Microsoft Word - ...", the file name repeated).
3. **The file name.** Split on " - ", "_", brackets. The longest part is
   the title. A short part that parses as a key ("Gm", "Bb", "F#m") or an
   instrument ("Bb", "Eb alto", "Bass") is taken as one. "Bb" alone is
   ambiguous and is offered as written-for, since a key in a file name
   usually comes with a mode or sits last.
4. **The first page's text**, where the PDF has text:
   - title: the largest text in the top quarter, nearest the centre;
   - composer: text after "Music by", "Words and music by", "By",
     "Composed by", else smaller text at the right under the title;
   - key: the first and last chord symbols; agreement is offered as the
     key, disagreement offers the last;
   - written-for: "Bb", "Eb", "Bass", "Tenor Sax" and the like in the top
     quarter.
5. **Our catalog.** A title match fills the composer and marks the row
   "also in the catalog".

What this cannot do:
- Clef and key signature are drawn shapes, not text. Clef is inferred from
  written-for ("Bass" gives bass) and is otherwise treble.
- A scan has no text. Only the file name and the catalog apply.
- A model would do better on both. It is out of the first four phases
  because it means sending the person's pages to a third party; see
  "Later".

The guessers are pure functions over (file name, PDF info, outline, first
page text items) and are tested against a fixture set of real file names
and PDFs. Eric and the tester are asked for twenty real file names each.

## What an imported PDF carries

New tags on the Drive file, beside the three today. Drive allows 124 bytes
per tag, key and value together.

- `mfComposer`
- `mfKey`: concert key in the catalog's form (`ef`, `gm`), or absent. The
  Browse row shows the key as it is on the page (the concert key moved into
  the PDF's written-for), the same for every reader whatever their
  instrument, and shows no key when absent (no more "C Major"). Ruled
  2026-12-05: a B♭ reader no longer sees a concert G minor PDF as "A
  Minor", and the search overlay shows the page key too. The Browse card of
  a song with several versions shows its preferred version's key, as
  designed (also ruled 2026-12-05).
- `mfWrittenFor`: `C`, `Bb`, `Eb` or `bass`. Absent means concert, treble.
- `mfPages`: page count.
- `mfSha256`: hash of the bytes, set at import.
- `mfChartId`: `<publisher>/<slug>`, minted at import where the account
  has a publisher name, as bundle export does today. This is what lets a
  Groove Sync follower with the same file resolve it.

A chart inside a PDF with many songs carries these in that PDF's contents
file instead; see "Books".

Key is a label on a PDF. It never transposes. The viewer keeps the key chip
hidden for a PDF, as today.

## Song and versions

The proposal: **group by title, no song record.**

- Charts whose titles match after the catalog's own normalising
  (`titleSortKey`: case, accents, leading article, quote marks) are one
  song in Browse: one row, with a count ("3 versions").
- Tapping the row opens the preferred version. The order of preference:
  a version written for the reader's instrument; then a score over a PDF;
  then the person's own over the catalog's; then newest. The person can
  pin one as their default for that song, stored with their per-song
  prefs.
- A chooser in the row and in the viewer's menu lists the versions: what
  each is (score or PDF), key, written-for, whose it is.
- A setlist row already points at one chart by id, so it names one
  version and does not change. Adding a song to a setlist adds the version
  that is open.
- Two uploads with one title are no longer refused, provided they differ
  in key or written-for; identical labels are still refused, since nothing
  would tell them apart in the chooser.
- `dedupeByTitle` is replaced in its five call sites by a grouping that
  keeps the others reachable.
- The `/song/<title>` route opens the preferred version.

Why not a song record with its own id: it needs a registry on our side or
a tag every holder agrees on, a migration of every title-keyed row, and an
answer for two tunes that share a name. Grouping gets the experience for
the cost of a list change. Where it fails (two different tunes called
"Blues in F"), the chooser still shows both and nothing is lost. A song id
is the next step if that failure turns out to be common.

Not in this plan: showing a band member's version to the rest of the band.
A chart is still each holder's own copy.

Ruled (Nico, 2026-11-30): a setlist line stays one specific rendition of
one specific chart, and so does a Groove Sync share. Two PDFs of one tune
are two charts and two lines. Grouping is for Browse only. A line or a
share that means the song, with each device opening the version written
for its instrument, was proposed and declined.

## Books

"Books" is this phase's working name only. In the app the imported thing
is "a PDF with many songs"; "Book" stays a published setlist (ruled
2026-12-05, `docs/superpowers/specs/2026-09-27-book-bundle-nomenclature.md`).

A PDF with many songs is uploaded once, as one PDF file in the person's
Drive. Its songs are not separate files. The PDF carries its contents as a
small JSON file beside it in the MusicForge folder
(`<PDF title>.contents.json`: per song, a chart id, title, composer, key,
written-for, first page, last page), since the list is too long for tags.

- Each entry shows in Browse as a chart. Its id is
  `drv:<PDF file id>#p<first>-<last>`. The `#` suffix is already parsed
  off a Drive id (`driveFileIdOf`), so older code resolves it to the file;
  that same suffix also carries the old `drv:<file>#<title>` rendition ids,
  so the resolver gets its own page-range branch.
- A setlist line or a Groove Sync share of an entry stores the entry's
  chart id, the PDF's hash and the entry's page range (ruled 2026-12-05).
  The hash alone is the same for every song in the PDF, so a match by bytes
  also matches the page range.
- The viewer opens the PDF's bytes and shows only that page range.
- Editing an entry's details or page range rewrites the contents file.
- Deleting the PDF deletes its entries. Deleting one entry removes it
  from the contents file only.

Where the contents come from (ruled 2026-12-05), in build order:
1. the PDF's outline (bookmarks), where it has one;
2. a contents editor filled in by hand, for a PDF with no outline;
3. a text guesser that pre-fills that editor. A scan has no text, so the
   guesser is never the only way in.

The import list for one of these may run to 400 rows: every entry is
included by default, only title and pages are editable there, and one
switch per file collapses it to a single chart (ruled 2026-12-05). Import
offers "Also make a setlist in the book's order".

Size (ruled 2026-12-05). The first phase stays inside the 20 MB limit of a
single upload. After a half-day spike of range reads from Drive, the limit
rises to near 100 MB (not 200 MB), with a resumable upload and a file hash
that does not hold the whole file twice in memory, and it rises further
only after a measurement on the oldest iPad. A scanned 400-page book is
often larger than 20 MB, and this is the case the tester has.

Build plan: `docs/superpowers/plans/2026-12-05-chart-import-books.md`.

## Offline

The mirror's unused `pdfs` store gets its writer: an uploaded PDF is kept
on the device on first open, and "Save offline" on a setlist keeps its
PDFs. The 40-entry limit is counted in files, so one PDF with many songs
is one entry. Such a PDF is large; "Save offline" on a chart inside one
keeps the whole PDF and says how big it is.

## Other formats

Each is an adapter into the same review list. What a source becomes:

- **MusicXML** (`.musicxml`, `.mxl`; Sibelius, MuseScore, NoteFlight,
  iReal Pro, Band-in-a-Box): a BarStock score from its chords, bars,
  repeats, endings, jumps and lyrics, parsed in the browser. This is the
  version that changes key. Melody is dropped in this pass and the review
  row says so. A LilyPond score with the melody is a later pass
  (`musicxml2ly` is Python and not in the browser engine).
- **Plain chord text and ChordPro**: a BarStock score, through an entry in
  SongForge ("Paste or open a chart"). Bars are inferred and the result
  opens in the editor for repair, never straight to the library.
- **Word**: the laptop converter's rules ported to the browser, into the
  same SongForge entry. Last of the three text sources: it is the largest
  port and nobody has asked since the Country Book.
- **MIDI**: not planned. A MIDI file has notes and no chords or lyrics
  worth trusting. The tester's files that have both come out of a program that
  also exports MusicXML.
- **LilyPond** files and **bundles**: as today.

## Going out

A setlist's Share gains "PDF with bookmarks": the setlist's charts joined
into one PDF, a bookmark per song. This is the book PDF already ruled
(`docs/decisions.md` 2026-11-19), and it reads back in through "Books".
Joining arbitrary PDFs and writing an outline into them needs a real PDF
writer; `pdf-lib` (MIT, about 1 MB unpacked) is the candidate, loaded only
on that action. The hand-written `bookOutline.ts` stays for engine output.

## Phases

Each is one PR, built by SDD, with its own plan file.

1. **Details on a PDF.** The new tags; "written for" asked at upload; key
   label fixed in Browse; "Edit details" (rename included) from the
   viewer; a chart id at upload so Groove Sync followers resolve; the
   offline copy. Small. No new library.
2. **Many at once, with guesses.** The review list; file name, properties
   and first-page guessers; catalog match; sequential upload with
   progress. The relaxed duplicate rule ships here (Nico, 11-30): a
   collection holds one tune in two pitches, and the old refusal would
   stop the import. Medium.
3. **Song and versions.** Grouping in Browse, the chooser, the preferred
   version. Medium; touches Browse, search,
   new-setlist and the route. Can swap with Phase 2 if versions matter
   more than bulk.
4. **Books** (PDFs with many songs). Outline reading, the contents file,
   page-range charts inside the 20 MB limit first; then the contents
   editor by hand; then songs guessed where the PDF has no outline (a page
   whose top quarter has title-sized text starts a song), pre-filling that
   editor; then the Drive range-read spike, the resumable upload and a
   limit near 100 MB. Large. Plan:
   `docs/superpowers/plans/2026-12-05-chart-import-books.md`.
5. **PDF with bookmarks out.** With the book PDF work. Medium.
6. **MusicXML to BarStock.** Medium. Entry: one real export from the tester or
   the bass player.
7. **Text and ChordPro into SongForge**, then Word. Medium each.

## Later

- **Reading scans and drawn key signatures.** Either OCR on the device
  (tesseract.js, about 15 MB with its English data, slow on an old iPad)
  or a model. A model means pages leave the device: it needs a ruling, the
  person's consent per import, and a cost per page. Not proposed until
  Phases 1 to 4 show how many of the tester's and Eric's files have no text.
- **A song id**, if grouping by title proves too loose.
- **MusicXML to a LilyPond score**, with melody.
- **MusicXML out.**

## Risks

- **Copyright.** People will import fake-book scans. The files sit in
  their own Drive and we never hold or serve them, which is the position
  already taken for uploads. A PDF with many songs makes the volume larger,
  not the kind different. A bundle can carry a PDF to someone else today;
  a PDF with many songs in a bundle is new and is left out until asked
  about.
- **Drive as the only store.** A person with no Google account cannot
  import. Unchanged from today; a device-only store is its own piece of
  work.
- **Title grouping joins two different tunes with one name.** The chooser
  shows both; nothing is hidden.
- **Guess quality on real files** is unknown until the fixture set exists.

## Ruled (Nico, 2026-11-30)

Each as recommended.

1. The 11-19 ruling that a property editor for PDFs is out of scope is
   reversed.
2. Song and versions by grouping on title; no song record.
3. Import still needs Drive, for now.
4. On-device reading only, no model, in Phases 1 to 4.
5. A PDF with many songs is one file with a contents file and page-range
   charts, not a file per song.
6. Phase order as listed: bulk import before versions.
7. MIDI is not planned, and the tester is told so.
8. `pdf-lib` may be added, for Phase 5 only.

## Ruled (Nico, 2026-12-05)

Each as recommended. Numbered on from the list above.

9. A PDF with many songs and no outline gets a contents editor filled in by
   hand, pre-filled by a text guesser; the outline is read where there is
   one. Built in that order: outline, editor, guesser.
10. The first size limit is near 100 MB, not 200 MB, with a hash that does
    not double memory and a measurement on the oldest iPad before it rises.
    A half-day spike of range reads from Drive comes first.
11. A setlist line or a Groove Sync share of a song in such a PDF stores a
    chart id per song (in the contents file), the file hash and the page
    range.
12. "Book" stays a published setlist. The UI says "a PDF with many songs",
    and import offers "Also make a setlist in the book's order". "Book
    file" is retired from this spec.
13. The import list of such a PDF includes every entry by default, edits
    only title and pages, and has one switch per file to collapse it to a
    single chart.
14. A PDF's key label is the key on the page, for every reader.
15. The Browse card of a song with several versions shows the preferred
    version's key, as designed.
