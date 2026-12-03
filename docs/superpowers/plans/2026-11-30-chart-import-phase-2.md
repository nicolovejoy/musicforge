# Chart import, Phase 2: many PDFs at once, details prefilled. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upload a PDF takes one file or many, by picking or by dropping them on the page. Each file's title, composer, key and "written for" are read on the device (its properties, its file name, the text on its first page, a match against the catalog) and filled in as marked guesses. One file opens today's dialog, prefilled; several open a review list where each row can be corrected or left out, with duplicates shown before anything uploads. The files then upload to Drive one after another with a progress count; a failure names its file, leaves the rest, and can be tried again. One title may now be held twice when the key or "written for" differs, and Browse shows every copy.

**Architecture:** **Web.** Pure guessers in `utils/importGuessLogic.ts` (file name, properties) and `utils/pageTextGuessLogic.ts` (first page). One pdfjs reader, `services/pdfImportReading.ts`, opens each file once and returns its page count, properties and first-page text; `services/importGuess.ts` joins reader and guessers. The review is a reducer in `utils/importReviewLogic.ts`; the upload queue is a reducer in `utils/importQueueLogic.ts` driven by `hooks/useImportQueue.ts`, which lists Drive once per batch and hands each upload that listing, so duplicate checks and chart ids see the batch's own files. The relaxed duplicate rule is one function, `findPdfClash` (`storage/chartStore.ts`), used by both stores, both Phase 1 dialogs and the review. A new `ImportPdfsDialog` shows the review and the saving views; `AddChartDialog` takes many files and hands them over. A window-level drop hook feeds both.

**Tech Stack:** React, TypeScript, vitest (jsdom, happy-dom, node), pdfjs-dist 5.4.296 (already a dependency; its legacy build runs the reader's tests in node), Playwright on Edge.

**Spec:** `docs/superpowers/specs/2026-11-30-chart-import-design.md`, Phase 2 ("Phases" item 2, "What the person does", "How a guess is made", "What an imported PDF carries"). The relaxed duplicate rule moved into Phase 2 by Nico's ruling of 2026-11-30 (below). Phase 1 (`docs/superpowers/plans/2026-11-30-chart-import-phase-1.md`) is assumed merged exactly as its plan says; this plan consumes its `WrittenFor`, `PdfDetailsDraft`, `PdfDetailsFields`, `detailsFromDraft`, `pageKeyChoice`, `concertKeyOfPageKey`, `pageKeyOfConcertKey`, `PAGE_KEY_CHOICES`, `WRITTEN_FOR_VALUES`, `writtenForDefault`, `PdfUploadInput`, `uploadPdf`'s third argument, `updatePdfDetails`, `readPdfFacts`, `mintChartId`, `shelfChartIds` in `App.tsx`, `EditPdfDetailsDialog`, and `content/pdfDetails.json`.

**The ruling this plan carries (Nico, 2026-11-30):** the relaxed duplicate rule ships in Phase 2, not Phase 3. Two uploaded PDFs with one title are accepted when their key or "written for" differs; identical title, key and "written for" are still refused. A collection holds one tune in two pitches (a concert copy and a B♭ part), and today's refusal would stop a bulk import. It applies to single upload, bulk upload and Edit details' rename alike (Task 4). The rest of "Song and versions" (grouping rows in Browse, the chooser, the preferred version) stays in Phase 3.

## Global Constraints

- Platform: **Web** only. No backend change, no `firestore.rules` change, no new npm dependency.
- Starts after Phase 1 is merged: the controller creates `/Users/nico/src/musicforge/.claude/worktrees/chart-import-phase-2` on branch `web/chart-import-phase-2` from an up-to-date `origin/main` (written `<tree>` below). File tools and absolute paths only; never `cd dir && cmd` in Bash; `git -C <tree>`. Never read a `.env` file.
- Every commit subject starts `Web:`; the message ends with a `Co-Authored-By:` trailer naming the implementer's own model, as `Co-Authored-By: Claude <model and version> <noreply@anthropic.com>`.
- Gates, every task: `npm --prefix <tree>/frontend test -- <files>` for the task's tests, then the whole suite `npm --prefix <tree>/frontend test`, `npm --prefix <tree>/frontend run lint`, and `<tree>/frontend/node_modules/.bin/tsc -b <tree>/frontend`. All green except `src/hooks/useIncludeStamp.import.test.tsx`, which fails on the laptop only. One commit per task.
- Extract-and-test: pure logic in `*Logic.ts` files (or a `services/` module with no React) with a co-located test; hooks and components are thin shells.
- Reader-facing text for this feature goes in `frontend/src/content/pdfDetails.json` (Phase 1's file; Task 1 adds an `import` block), imported as `import copy from '@/content/pdfDetails.json'`. `{name}` placeholders are filled with `.replace('{name}', value)`. The upload dialog's Phase 1 inline strings ("Upload a PDF", "PDF file", "Title", "Add", "Cancel") stay where they are.
- Nothing about a user's chart or file leaves the device except to their own Drive. No new telemetry: no beacon, no `sendTelemetry`, no `reportHandledError`, no GA event for reading, guessing, the review, the queue or a drop. Console lines may name a Drive file id, never a title or a file name.
- pdfjs: the worker guard of `engine/lilypond/measureCrop.ts` (set `GlobalWorkerOptions.workerSrc` only when unset); `pdfjs-dist` is loaded with a dynamic `import('pdfjs-dist')` inside the reader, so component tests that never read a file do not load it. Every document opened is destroyed.
- Accessible names kept: the menu bar button "Upload a PDF"; in `AddChartDialog` the field "PDF file", the field "Title", the buttons "Add" and "Cancel" (`e2e/drive-upload.spec.ts` selects them). "Chart Options" and "Chart Viewing Options" are not taken.
- e2e runs headless on Edge (the `chromium` project, `channel: 'msedge'` locally) with `PLAYWRIGHT_PORT=5189`; never port 5173.
- Out of scope: bookmarks, book files, page ranges, many songs in one PDF, the resumable upload and a larger limit (Phase 4); grouping by title, the chooser, the preferred version, `/song/<title>` picking a version (Phase 3); bookmarks out (Phase 5); MusicXML and text (Phases 6, 7); OCR or a model; any transposition of a PDF.

## Where the spec, the mocks, the brief and the code disagree

1. **Order of trust for the title.** The spec ranks properties, then the file name, then the first page's text. The approved mocks show the title read from the page ("Body and Soul", "Read from the top of page 1"; "St. Louis Blues" from a file named `St Louis Blues - G.pdf`; "After You've Gone" from `after_youve_gone_Bb_tenor.pdf`). The file name cannot give the period or the apostrophe; the page can. This plan takes the page's title when it agrees with the file name loosely or the file name says nothing (Decision 3). For key and "written for" the spec's order holds.
2. **"Split on `_`".** Splitting `after_youve_gone_Bb_tenor` on `_` makes every word a part, and "the longest part" would be "after". Underscores are read as spaces, and key or instrument words at the end are peeled off (Decision 5).
3. **The key field.** The single-file mock labels it "Key (concert)". Phase 1 ruled (its Decision 2) that the dialog asks the key as written on the page and stores concert. This plan keeps Phase 1: every key a guesser finds is the page's key, and the review's column says "Key on the page" (Decision 2).
4. **Names.** The single-file mock says "Import a PDF" and "Import". Phase 1 keeps "Upload a PDF", "Title" and "Add", which e2e selects. This plan keeps them for one file; the many-file view, new here, uses the mock's "Import 8 PDFs" and "Import 8" (Decision 1).
5. **"You can keep using MusicForge".** The saving mock says so. This plan keeps the saving view open over the page until the batch ends (Decision 11); its line says "Saved charts are already in your library" and "Keep this open until it finishes".
6. **The catalog match.** The brief says it fills composer and key; the spec says composer only (and the "also in the catalog" note). The catalog's key is Eric's chart's key, not the person's file's, so this plan fills the composer only (Decision 6).
7. **Pointers.** `findDuplicateTitle`, `DuplicateTitleError` and `chartTitleKey` are in `storage/chartStore.ts`, not `driveFileLogic.ts`. `measureCrop.ts` is `engine/lilypond/measureCrop.ts`. `uploadPdf` lists Drive on every call (`driveChartStore.ts` `listChartMetas`), so a batch of fifty would list fifty times; this plan passes the batch's listing (Task 4, `ImportWriteOptions`, as bundle import already does for `saveImportedChart`).
8. **"`dedupeByTitle`, in five places".** The function has three callers (`SongList`, `BrowseNewSetlist`, `firstShownSong`); `letterJumpIndex` copies its rule, and `SearchOverlay` keys its rows by title. It keys a `Map` by exact title, last write wins; `mergeCatalog` puts hosted rows before Drive rows of the same title, so today an upload titled like a catalog chart hides the catalog's row in Browse, and of two uploads with one title only the last listed shows. Task 5 fixes both.
9. **Today's upload sends one file and asks for it after Drive connects.** Picking files happens after the connect (`useUploadPdf`), so a pick is never lost to the redirect. A drop can come before Drive is connected; it is answered with a line, not a connect (Decision 14).

## Two charts with one title, until Phase 3

What a person sees with "Wave" uploaded twice, once concert and once for B♭, and Eric's "Wave" in the catalog:

- **Browse** (Home's list, every width): three cards headed "Wave", next to one another in title order: the catalog's first, then the two uploads in Drive's listing order. Each upload's card shows its composer under the title and, on the right, Phase 1's label: "F Major" and "F Major · B♭ part" for a pianist; "G Major" and "G Major · B♭ part" for a trumpet. The catalog's card keeps its key button. Nothing collapses them; nothing says they are one song (that is Phase 3).
- **Search** (the overlay): three rows "Wave"; an upload's row shows its concert key and its label, "F" and "F · B♭ part" (Task 5).
- **Opening, setlists, History, Groove Sync** reach the right copy: Browse opens the card's own row; search opens by its index in the list; a setlist row and a History row hold `drv:<file id>`; a new setlist from the shown rows takes every row; the follower matches by chart id or by hash (Phase 1). Catalog navigation in the viewer (previous, next) finds the open chart by its song id (Task 5).
- **Limits that stay, named in the PR:**
  1. A reload of `/song/wave`, or a pasted link to it, opens the first row with that title in shelf order (the catalog's, if Eric has one). `findSongBySlug` and `openFromRoute` match by title. Phase 3's "the route opens the preferred version" owns it.
  2. Inside a setlist, the search overlay marks every row titled like a setlist item as "in this setlist" (`partitionSetlistResults` compares titles).
  3. Home's Enter opens the first row drawn with the typed text, as today.

## Decisions made in this plan (for Nico to overrule)

1. **One entry, two shapes.** Upload a PDF opens Phase 1's dialog, whose file input now takes several files. One file stays in that dialog, prefilled, with "Upload a PDF", "Title" and "Add" unchanged. Two or more close it and open the import list (heading "Import 8 PDFs", button "Import 8"). A drop of one file opens the dialog with it; a drop of two or more opens the list. Cost if wrong: the single-file wording differs from the mock. To overrule: a copy change in `AddChartDialog` and the e2e selectors.
2. **The key is the key on the page**, as Phase 1 ruled. Chords read on the page are the page's key; a key in a file name is the page's key too, except Decision 4. The list's column says "Key on the page"; its select and the dialog's offer Phase 1's 24 choices. Cost if wrong: none beyond Phase 1's.
3. **Order of trust per field.**
   - Title: the properties' Title when it is not junk; else the page's title when its loose form (`looseTitleKey`: case, accents, leading article, quote marks and every other non-letter folded) equals the file name's, or the file name looks untitled (`scan0042`, `IMG_1234`, `Document1`); then the page's spelling wins unless it is all capitals; else the file name's.
   - Composer: the properties' Author when not junk; else a credit line on page 1 ("Music by …"); else smaller text on the right under the title; else the catalog row's composer.
   - Key: the file name's; else the chords on page 1 (first and last agree: that key; disagree: the last, as the spec says).
   - Written for: the file name's; else an instrument line in the page's top quarter.
   Cost if wrong: a guess from a weaker source shows where a stronger one existed; every guess is marked and editable. To overrule: the order lives in one function, `combineGuesses` (Task 6).
4. **A key in a file name that also names a B♭ or E♭ part is read as concert** ("Body and Soul - Db - Bb tenor": the tune's key, then the part) and stored as such; the field shows its page key (E♭ for that file). Without a transposing part in the name, the file name's key is the page's key. Cost if wrong: such a file is labelled two or nine semitones off; the person sees "E♭ Major" in the Key field next to a page that says D♭ and fixes it. To overrule: drop the branch in `combineGuesses`.
5. **File names:** `.pdf` stripped (any case); `_` read as a space; split on " - ", "–", "—" and bracketed groups. A part that reads wholly as "written for" or as a key is taken as one; the longest remaining part is the title, a leading track number ("01 ", "07 ") removed. Then, up to three times, words at the end of the title are peeled: two or three words that read as "written for" ("Bb tenor", "bass clef"), one word that is B♭ or E♭ ("Wave Bb"), or one word that is a key with an accidental or a mode ("Ab", "Gm"). A bare letter ("Plan A") and a bare instrument word ("Walking Bass") are never peeled. "Bb" or "Eb" alone is "written for", as the spec says. A file whose only part is a key keeps it as its title ("Gm.pdf").
6. **The catalog fills the composer and the note "Also in the catalog", never the key.** Matched by `looseTitleKey` against the hosted rows (`useCatalog().hostedRows`), first row wins. To overrule: one line in `combineGuesses`.
7. **"Written for" not found defaults to the person's instrument** (`writtenForDefault`, as Phase 1's dialog does), drawn as not found (dashed). Cost if wrong: a concert player's collection imports as concert, a trumpet player's as B♭, unless the file says otherwise.
8. **A row that would be refused is left out when its guess lands:** the same title, key and "written for" as an uploaded PDF the person holds ("Already in your charts"), the title of a score they hold ("You have a score called Wave…"), or the same as an earlier row in the list ("Same as Wave.pdf"). The person can change a label and tap Include. Re-picking a folder of fifty that holds five new files therefore needs no taps. An included row that clashes, or has an empty title, blocks Import until changed or left out ("Some files need a change or to be left out."). Cost if wrong: a file the person meant to import is left out unnoticed; the row stays in the list, dimmed, with its reason.
9. **The relaxed rule, exactly.** An uploaded PDF clashes with another uploaded PDF only when the titles match (`chartTitleKey`: trimmed, case-insensitive), the keys match (`pageKeyChoice` on both, so C♯ and D♭ are one key; absent equals absent), and "written for" matches (absent is `'C'`). An uploaded PDF still clashes with any score of the person's (BarStock or LilyPond) on the title alone, and BarStock saves and bundle imports keep today's rule. A clash between PDFs throws `DuplicateTitleError` with `sameLabels: true` and its own line: "You already have Wave with this key and written for. Change one of them." Cost if wrong: two PDFs with one title and no way to tell them apart cannot happen (labels differ by construction); the cost is only the two rows in Browse until Phase 3. To overrule: revert Task 4.
10. **Every uploaded PDF keeps its own row in lists.** `dedupeByTitle` keys an uploaded PDF row by its song id and every other row by its title, so an upload no longer hides the catalog's chart of the same title, and a second upload no longer hides the first. Repeated hosted titles still collapse as today. Cost if wrong: a person who uploaded a PDF titled like Eric's chart now sees both rows (which is what the spec wants by Phase 3). To overrule: revert Task 5's `dedupeByTitle` and `letterJumpIndex` changes.
11. **The saving view stays open until the batch ends.** No queue in the background. Escape and the backdrop do nothing while a file is waiting or saving; leaving the page asks first (`beforeunload`). Saved charts appear in Browse behind the view as they save (each upload bumps the storage version). Cost if wrong: a fifty-file import holds the screen for a minute or two. See Open question 1.
12. **The queue:** one at a time, in list order. A failure marks its row "Not saved" with a reason and goes on. "Stop after this file" lets the current file finish and marks the rest "Not saved: Stopped before saving." Each failed row has "Try again"; with two or more failed after the batch, "Try the 3 again". Drive is listed once at the start and once per retry; each upload gets that listing plus what the batch saved. Cost if wrong: a chart saved from another tab during the batch is missed by the duplicate check (the store would accept a duplicate); nothing is lost.
13. **Reading:** files are read one at a time, in list order, as soon as the list opens; a row is editable at once (its file-name guess is filled immediately), and its other guesses land when its file is read, never over a field the person changed. One pdfjs document per file, destroyed after; 15 seconds per file, then the file counts as unreadable (file-name guesses only). Import waits until every file is read. No cap on the number of files.
14. **Drop:** anywhere on the window while the menu bar is up (no chart open or loading, no SongForge editor) and no dialog is open. The page always cancels the browser's own handling of a file drop, so a dropped PDF never replaces the app in the tab. With Drive not connected or in error, a drop shows "Connect Google Drive first: tap Upload a PDF in the menu bar." for four seconds. No drop overlay is drawn.
15. **Files that are not PDFs or are over 20 MB** are listed, left out, with "Not a PDF" or "Larger than 20 MB", and cannot be included. In the single-file dialog they keep Phase 1's errors.
16. **Fixture PDFs are written by a test helper** (`src/test/importPdfFixtures.ts`, hand-written PDF 1.4 with the standard fonts, as `engine/lilypond/bookPdfTestHelpers.ts` does), at test time, for unit tests and e2e. No binary fixtures and no dependency. Their names and layouts follow the mocks; real names from Eric and a tester are Open question 2.

## What a real collection changed (46 of a player's PDFs, read 2026-11-30)

The tester's folder was read after this plan was written: 46 PDFs, 41 of them from Sibelius, Finale or Dorico. 4 have a Title property and 3 an Author, all wrong for a chart (a file name with `.ptb`, the engraver's name). 45 have the title as text at the top of page 1; 29 print "Concert Key B♭" or similar there; 38 file names say "concert" or "C Instruments". Parts of a name are joined by full stops (`Waste No Tears.Bechet.nolaJambook.CONCERT.pdf`), and an apostrophe arrives as `_` (`I_ll Be A Friend With Pleasure (inC) .concert.pdf`). Two files are the same bytes. **Where this section and a task below disagree, this section wins**; each task's brief carries its part. It answers Open question 2. The files themselves never enter the repo; their names are used as test cases.

**A. Order of trust (replaces Decision 3's Title and Composer lines, and its Key line).**
- Title: the page's title when it agrees with the file name's title or with a properties Title that is not junk, or the file name looks untitled; else the properties Title when not junk; else the file name's. Two titles agree when their `looseTitleKey`s with spaces removed are equal, or one starts with the other and the shorter is at least 4 characters. The all-capitals rule stays.
- Composer: a credit line on page 1; else the smaller text on the right; else the catalog row's composer; else the properties Author when not junk (in a notation program's file it is the engraver).
- Key: a "Concert Key" line on page 1 (a concert key: shown as `pageKeyOfConcertKey(key, writtenFor)` with the row's guessed "written for"); else the file name's; else the chords.
- Written for: the file name's; else an instrument line on page 1; else `'C'` from a "Concert Key" line; else the person's instrument (Decision 7).

**B. File names (Task 1; adds to Decision 5).** In this order, after `.pdf` is stripped:
1. `_` directly after a letter and directly before `s`, `ll`, `t`, `m`, `re`, `ve` or `d` as a whole word becomes `'`; every other `_` becomes a space, as before.
2. A run of one or more `.` separates parts, except one `.` directly after `St`, `Mr`, `Mrs`, `Ms`, `Dr`, `Mt`, `Ft`, `Jr`, `Sr`, `No` or `vs` as a whole word (any case), after a single letter, or between two digits.
3. Parts that are digits only, or the word `pdf`, are dropped.
4. **The title is the first title part**, not the longest.
5. A part other than the first that contains `concert` (any case, also glued: `24concert`, `concertwbass`) gives "written for" `'C'` and is not a title part; what is left of it after `concert` is removed, trimmed of spaces and punctuation, is the key when `parseKeyWord` reads it.
6. A part other than the first matching `/^in\s*([A-G][b♭#♯]?m?)$/i` gives the key.
- `guessFromProperties` also treats a title ending `.ptb` as junk.
- Added tests for `guessFromFileName` (whole object): `'Hot Cha.Concert.pdf'` → `{ title: 'Hot Cha', writtenFor: 'C' }`; `'Waste No Tears.Bechet.nolaJambook.CONCERT.pdf'` → `{ title: 'Waste No Tears', writtenFor: 'C' }`; `'Moulin A Cafe .(in Bb).Bechet.CONCERT.pdf'` → `{ title: 'Moulin A Cafe', key: 'bf', writtenFor: 'C' }`; `"I_ll Be A Friend With Pleasure (inC) .concert.pdf"` → `{ title: "I'll Be A Friend With Pleasure", key: 'c', writtenFor: 'C' }`; `'This Magic Moment - Concert Bb.pdf'` → `{ title: 'This Magic Moment', key: 'bf', writtenFor: 'C' }`; `'Pierrine.concert A.pdf'` → `{ title: 'Pierrine', key: 'a', writtenFor: 'C' }`; `'Remember.Mobley.Berlin (F Concert).pdf'` → `{ title: 'Remember', key: 'f', writtenFor: 'C' }`; `'Blue Tango..Concert. pdf.pdf'` → `{ title: 'Blue Tango', writtenFor: 'C' }`; `'Paraquedista.24concert.pdf'` → `{ title: 'Paraquedista', writtenFor: 'C' }`; `'Idle Moments..concertwbass.pdf'` → `{ title: 'Idle Moments', writtenFor: 'C' }`; `'Rosa.melody & guitar, .pdf'` → `{ title: 'Rosa' }`; `'Georgia Cabin.ArntzenLyrics.concert(1).pdf'` → `{ title: 'Georgia Cabin', writtenFor: 'C' }`; `'Django_s Dream (Reverie).Concert.pdf'` → `{ title: "Django's Dream", writtenFor: 'C' }`; `'Episode 305 Tune of the Month On The Trail (C Instruments).pdf'` → `{ title: 'Episode 305 Tune of the Month On The Trail', writtenFor: 'C' }`; `'Concert for Cootie.pdf'` → `{ title: 'Concert for Cootie' }`; `'St. Louis Blues.concert.pdf'` → `{ title: 'St. Louis Blues', writtenFor: 'C' }`; `'Struttin_With_Some_Bar-B-Q .CONCERT.pdf'` → `{ title: 'Struttin With Some Bar-B-Q', writtenFor: 'C' }`. Every file-name test already in Task 1 still passes.
- `GuessSource` gains `'pageKeyLine'`; the copy block's `sources` gains `"pageKeyLine": "Read from \"Concert Key\" on page 1"` and its `notes` gains `"sameFile": "Same file as {file}"` (the copy test counts seven sources).

**C. The first page (Task 2).**
- `guessFromFirstPage` also returns `concertKey?: Guessed<string>`: the first line in the top quarter matching `/\bconcert\s+key\s*:?\s*([A-G][b♭#♯]?)\s*(m|min|minor)?(?![A-Za-z])/i` (not anchored: "Here Concert Key C (for Maria)", "Concert Key :Cm", "Concert Key Ab/Fm" gives A♭), as a `PAGE_KEY_CHOICES` entry, source `'pageKeyLine'`. With it, and with no instrument line found, `writtenFor` is `{ value: 'C', source: 'pageKeyLine' }`.
- Title junk, added: a line the key-line pattern matches; a line of three words or fewer containing the word `concert`; a line with any of `œ ˙ ™ ‰ ¨ ‹ › ° ¢` (a music font read as text); a line with no run of three or more letters `A-Z a-z À-ÿ`.
- Composer rule 2 reads "the first line at or below the title's baseline, other than the title" (the composer often shares the title's baseline, at the right), and neither composer rule takes a junk line. A trailing year or pair of years is removed from the name: `/[\s,–-]*\(?\d{4}(\s*[-–]\s*\d{4})?\)?\s*$/` ("Bigard/Ellington 1940", "Heywood/Cook - 1927", "Pixinguinha (1897-1973)").
- Added tests (612 x 792): `run('Concert Key Bb', 60, 50, 11)`, `run('Hot Cha', 270, 50, 22, 'F1')`, `run('Jr Walker', 480, 52, 11)` and five chord runs in `'F3'` from `F` to `C`: title `'Hot Cha'` `pageTop`, composer `'Jr Walker'` `pageCredit`, concertKey `{ value: 'bf', source: 'pageKeyLine' }`, writtenFor `{ value: 'C', source: 'pageKeyLine' }`, pageKey `'c'` `pageChords`. `'Concert Key :Cm'` → `'cm'`; `'Concert Key Ab/Fm'` → `'af'`; `'Here Concert Key C (for Maria)'` → `'c'`. A 26 pt run `'œ œ™ œ œ'` at top 80 above a 20 pt `'Rosa'` at top 60: title `'Rosa'`. `'Bigard/Ellington 1940'` at the right under a title: composer `'Bigard/Ellington'`. A page with `'Bb Tenor Sax'` and `'Concert Key Eb'`: writtenFor `'Bb'` `pageTop`, concertKey `'ef'`.

**D. The reader and the review (Tasks 3 and 6).**
- `PdfReading` gains `sha256: string | null`, the hex SHA-256 of the file's bytes by Phase 1's hashing helper (`services/pdfFacts.ts`); null when it cannot be computed. `ReadResult`, the `READ` action and `ReviewRow` carry it; `TitleClashCandidate`s from `heldChartsOfShelf` carry the held PDF's hash when its row has one.
- At `READ`, a row whose `sha256` equals a held PDF's is skipped with `alreadyHeld`; one whose `sha256` equals an earlier valid row's is skipped with the new note `{ kind: 'sameFile'; fileName }` ("Same file as Georgia Cabin.pdf"). Both are checked before the title rule, are blocking, and no label change clears them.
- `combineGuesses` takes the page guess with `concertKey` and follows A. Added tests: file `'Hot Cha.Concert.pdf'` with the page above gives title `'Hot Cha'` (`pageTop`), pageKey `'bf'` (`pageKeyLine`), writtenFor `'C'` (`fileName`); file `'Flying Home - Bb clarinet.pdf'` with a page concertKey `'ef'` gives writtenFor `'Bb'` and pageKey `'f'` (`pageKeyLine`); file `'NewOrleans(Hoagy).CONCERT.pdf'` with a page title `'New Orleans'` gives `'New Orleans'` (`pageTop`); file `'All My Love.concert.pdf'` with properties `{ title: 'all My Love', author: 'Bernice Maslan' }`, a page title `'All My Love'` and no page composer gives title `'All My Love'` (`pageTop`) and composer `'Bernice Maslan'` (`properties`), and with a catalog row of that title, the catalog's composer. Task 6's test "properties title wins" is rewritten to A.

**E. A check on the real files (the controller, after Task 6, outside the repo).** The controller runs the reader and `combineGuesses` over the 46 files from a script in its scratch folder and tallies, per field, how many rows were filled and how many read wrong by eye against the page's own words. Misses that share a cause go to one fix dispatch (the Task 2 or Task 6 implementer) with the file name and the first-page lines as a new unit test; the tally goes in the PR body.

## Review Focus

1. A guess never lands on a field the person changed: in the single-file dialog and in a row, including a guess that arrives after the person typed. (Tasks 6, 8, 9)
2. Nothing hides or mis-opens the second copy: Browse, the letter jump, Home's Enter, New setlist from these songs, the search overlay, previous and next in the viewer. Repeated hosted titles still collapse. (Task 5)
3. The relaxed rule is one function used by both stores (`uploadPdf`, `updatePdfDetails`), both Phase 1 dialogs' error lines and the review's checks; enharmonic keys and absent "written for" compare as equal; a score's title still refuses a PDF. (Tasks 4, 6)
4. A failed file never stops the rest; one Drive listing per batch; chart ids distinct within a batch; a running batch cannot be closed by Escape or the backdrop. (Task 7, 8)
5. A PDF pdfjs cannot open, a scan with no text, and a file that hangs pdfjs still import, with the file name's guesses. (Tasks 3, 6)

---

## File Structure

- `frontend/src/content/pdfDetails.json`: the `import` block.
- `frontend/src/utils/importGuessLogic.ts` (new): guess types, file-name and properties guessers, `looseTitleKey`.
- `frontend/src/utils/pageTextGuessLogic.ts` (new): lines, chords, the first-page guesser.
- `frontend/src/services/pdfImportReading.ts` (new), `frontend/src/test/importPdfFixtures.ts` (new): the reader and the fixture PDFs.
- `frontend/src/storage/chartStore.ts`, `driveChartStore.ts`, `frontend/src/components/AddChartDialog.tsx`, `EditPdfDetailsDialog.tsx`: the relaxed rule.
- `frontend/src/utils/browseSearchSubmitLogic.ts`, `frontend/src/components/catalogScrollLogic.ts`, `searchOverlayLogic.ts`, `SearchOverlay.tsx`, `frontend/src/hooks/useSongViewerHelpers.ts`, `useSongViewer.ts`: every copy stays visible.
- `frontend/src/utils/importReviewLogic.ts` (new), `frontend/src/services/importGuess.ts` (new): combining guesses, the review.
- `frontend/src/utils/importQueueLogic.ts` (new), `frontend/src/hooks/useImportQueue.ts` (new): the queue.
- `frontend/src/hooks/useImportReading.ts` (new), `frontend/src/components/ImportPdfsDialog.tsx` (new): the list and the saving view.
- `frontend/src/components/PdfDetailsFields.tsx`, `AddChartDialog.tsx`, `frontend/src/hooks/usePdfDrop.ts` (new), `frontend/src/storage/uploadAfterConnectLogic.ts`, `frontend/src/App.tsx`: one file prefilled, mounting, drop.
- `frontend/e2e/drive-upload.spec.ts`: end to end.

Order: 1; then 2, 4 and 5 (any order); 3 after 2; 6 after 3 and 4; 7 after 6; 8 after 7; 9 after 8; 10 after 9.

---

### Task 1: Guesses from the file name and the properties, and the copy (Web). Tier: Sonnet

**Files:**
- Create: `frontend/src/utils/importGuessLogic.ts`, `frontend/src/utils/importGuessLogic.test.ts`
- Modify: `frontend/src/content/pdfDetails.json`

**Interfaces:**
- Consumes: `WrittenFor` (`types/catalog.ts`); `pageKeyChoice` (`utils/pdfDetailsLogic.ts`); `normalizeKeyToApi` (`utils/keyConvert.ts`); `titleSortKey` (`storage/catalogMergeLogic.ts`).
- Produces:

```ts
// utils/importGuessLogic.ts
export type GuessSource = 'properties' | 'fileName' | 'pageTop' | 'pageCredit' | 'pageChords' | 'catalog';
export interface Guessed<T> {
  value: T;
  source: GuessSource;
  /** 'pageCredit' only: the words the name followed on the page, as written ("Music by"). */
  label?: string;
}
/** What the guessers found for one file. `pageKey` is a PAGE_KEY_CHOICES entry, the key as written on the page. */
export interface ImportGuess {
  title?: Guessed<string>;
  composer?: Guessed<string>;
  pageKey?: Guessed<string>;
  writtenFor?: Guessed<WrittenFor>;
}
export interface FileNameGuess { title: string; key?: string; writtenFor?: WrittenFor }
export interface PdfInfo { title?: string; author?: string }

/** A whole phrase that names what a part is written for ("Bb tenor", "Alto Sax", "bass clef", "Concert"), or null. */
export function parseWrittenForWords(text: string): WrittenFor | null;
/** A whole phrase that names a key ("G", "Gm", "F#m", "Eb major"), as a PAGE_KEY_CHOICES entry, or null. Root upper case. */
export function parseKeyWord(text: string): string | null;
export function guessFromFileName(fileName: string): FileNameGuess;
/** Title and Author unless empty or junk (Decision 3). */
export function guessFromProperties(info: PdfInfo, fileName: string): { title?: string; composer?: string };
/** titleSortKey, then apostrophes removed and every other run of non-letters and non-digits as one space, trimmed. */
export function looseTitleKey(title: string): string;
/** A name that says nothing: scan0042, IMG_1234, Document1, Untitled, page 3, or no letters. */
export function looksUntitled(title: string): boolean;
```

**Rules:**
- `parseWrittenForWords`: trim, lower case, `♭`→`b`, `♯`→`#`, "b-flat"→"bb", "e-flat"→"eb", spaces collapsed, one trailing word from {part, parts, edition, version, chart} or "lead sheet" removed; then exactly one of these sets, else null:
  - `'Bb'`: bb, bb inst, bb instrument, bb instruments, bb tenor, bb tenor sax, bb soprano, bb soprano sax, bb trumpet, bb clarinet, tenor, tenor sax, tenor saxophone, soprano sax, trumpet, clarinet, flugelhorn.
  - `'Eb'`: eb, eb inst, eb instrument, eb instruments, eb alto, eb alto sax, eb bari, eb baritone, alto, alto sax, alto saxophone, bari, bari sax, baritone sax.
  - `'bass'`: bass, bass clef, bass inst, trombone, cello, bassoon, tuba.
  - `'C'`: concert, concert pitch, c inst, c instrument, c instruments, c treble, piano, guitar, vocal, voice, flute, violin.
- `parseKeyWord`: `/^([A-G])([b♭#♯]?)(?:\s*(m|min|minor|-|maj|major))?$/` on the trimmed text; minor for m, min, minor, -; then `pageKeyChoice(normalizeKeyToApi(root + accidental + (minor ? 'm' : '')))`.
- `guessFromFileName`: Decision 5, in this order: strip `/\.pdf$/i`; `_`→space; bracketed groups `(…)` and `[…]` become parts of their own; split the rest on `/\s+[-–—]\s+/`; trim each part, drop empty ones. Each part: `parseWrittenForWords` first (first found kept), then `parseKeyWord` (first found kept); the others are title parts. No title parts: the title is the whole stripped, underscore-spaced name and nothing else is taken. Else the longest title part (first on a tie), with `/^\d{1,3}[\s.)-]+/` removed; then the peel (Decision 5), keeping at least one word.
- `guessFromProperties`: trim both. A title is junk when empty, `looksUntitled`, starting `Microsoft Word - ` (any case), ending in `.pdf`, `.doc`, `.docx`, `.sib`, `.mscz`, `.mus`, `.musx` or `.xml`, or equal (case-insensitive) to the file name with or without `.pdf`. An author is junk when empty, without letters, or one of administrator, admin, owner, user, unknown (any case).
- `looksUntitled`: `/^(scan|img|image|document|doc|untitled|page|file|pdf)[\s_-]*\d*(\s*\(\d+\))?$/i` or no letter.
- `content/pdfDetails.json` gains, beside Phase 1's keys, exactly this block (Tasks 4 to 9 read it):

```json
"import": {
  "headingMany": "Import {count} PDFs",
  "intro": "Details read from each file are filled in. Change anything, then import.",
  "pickHint": "Pick several PDFs to import them at once.",
  "legendRead": "Read from the file",
  "legendNotFound": "Not found",
  "columns": { "file": "File", "title": "Title", "composer": "Composer", "key": "Key on the page", "writtenFor": "Written for" },
  "labels": { "title": "Title", "composer": "Composer", "key": "Key", "writtenFor": "Written for" },
  "composerPlaceholder": "Add",
  "leaveOut": "Leave this file out",
  "include": "Include this file",
  "includeShort": "Include",
  "reading": "Reading…",
  "readingProgress": "Reading {done} of {total}…",
  "noText": "no text",
  "count": { "fileOne": "1 file", "files": "{count} files", "pageOne": "1 page", "pages": "{count} pages" },
  "fileFacts": "{file} · {facts}",
  "summary": "{files}, {pages}. They are saved to your Google Drive.",
  "summaryNoPages": "{files}. They are saved to your Google Drive.",
  "importCount": "Import {count}",
  "cancel": "Cancel",
  "needsChange": "Some files need a change or to be left out.",
  "notes": {
    "alreadyHeld": "Already in your charts",
    "titleTaken": "You have a score called {title}. Change the title or leave this file out.",
    "sameAsRow": "Same as {file}",
    "noTitle": "Give this file a title",
    "alsoInCatalog": "Also in the catalog",
    "otherCopyHeld": "You have another copy of this title",
    "notPdf": "Not a PDF",
    "tooBig": "Larger than 20 MB"
  },
  "sources": {
    "properties": "Read from the file's properties",
    "fileName": "Read from the file name",
    "pageTop": "Read from the top of page 1",
    "pageCredit": "Read from \"{label}\" on page 1",
    "pageChords": "Read from the chords on page 1",
    "catalog": "From the catalog"
  },
  "saving": {
    "heading": "Saving to your Google Drive",
    "progress": "{saved} of {total} saved. Saved charts are already in your library.",
    "keepOpen": "Keep this open until it finishes.",
    "finished": "{saved} of {total} saved.",
    "status": { "waiting": "Waiting", "saving": "Saving", "saved": "Saved", "failed": "Not saved" },
    "failure": {
      "network": "Couldn't reach Google Drive.",
      "quota": "Google Drive is full, or busy. Try again later.",
      "reconnect": "Google Drive needs connecting again, in Settings.",
      "duplicate": "Already in your charts.",
      "stopped": "Stopped before saving.",
      "other": "Google Drive didn't take this file."
    },
    "retry": "Try again",
    "retryAll": "Try the {count} again",
    "stop": "Stop after this file",
    "stopping": "Stopping after this file…",
    "done": "Done"
  },
  "duplicateSameLabels": "You already have {title} with this key and written for. Change one of them.",
  "dropNeedsDrive": "Connect Google Drive first: tap Upload a PDF in the menu bar."
}
```

- [ ] **Step 1: Failing tests** in `importGuessLogic.test.ts`:
  - `parseWrittenForWords`: `'Bb'`, `'B♭ part'`, `'bb tenor'`, `'Tenor Sax'`, `'Trumpet'`, `'B-flat'` give `'Bb'`; `'Eb alto'`, `'Alto Sax'`, `'E♭ edition'` give `'Eb'`; `'Bass'`, `'bass clef'`, `'Trombone'` give `'bass'`; `'Concert'`, `'C instruments'`, `'piano'` give `'C'`; `'C'`, `'G'`, `'tenor madness'`, `''` give null.
  - `parseKeyWord`: `'G'`→`'g'`, `'Gm'`→`'gm'`, `'F#m'`→`'fsm'`, `'Ab'`→`'af'`, `'Bb'`→`'bf'`, `'C#'`→`'df'`, `'Eb major'`→`'ef'`, `'D minor'`→`'dm'`, `'Bbm'`→`'bfm'`, `'A♭'`→`'af'`; `'g'`, `'H'`, `'Gmaj7'`, `'Am7'` give null.
  - `guessFromFileName` (whole object, `toEqual`): `'St Louis Blues - G.pdf'` → `{ title: 'St Louis Blues', key: 'g' }`; `'after_youve_gone_Bb_tenor.pdf'` → `{ title: 'after youve gone', writtenFor: 'Bb' }`; `'Avalon (Eb alto).pdf'` → `{ title: 'Avalon', writtenFor: 'Eb' }`; `'Careless Love.pdf'` → `{ title: 'Careless Love' }`; `'scan0042.pdf'` → `{ title: 'scan0042' }`; `'Indiana - bass.pdf'` → `{ title: 'Indiana', writtenFor: 'bass' }`; `'Limehouse Blues Ab.pdf'` → `{ title: 'Limehouse Blues', key: 'af' }`; `'Body and Soul - Db - Bb tenor.pdf'` → `{ title: 'Body and Soul', key: 'df', writtenFor: 'Bb' }`; `'Wave Bb.pdf'` → `{ title: 'Wave', writtenFor: 'Bb' }`; `'Autumn Leaves - Gm.PDF'` → `{ title: 'Autumn Leaves', key: 'gm' }`; `'Solar [Cm].pdf'` → `{ title: 'Solar', key: 'cm' }`; `'Plan A.pdf'` → `{ title: 'Plan A' }`; `'01 - Wave.pdf'` and `'07 Wave.pdf'` → `{ title: 'Wave' }`; `'Walking Bass.pdf'` → `{ title: 'Walking Bass' }`; `'All of Me - concert.pdf'` → `{ title: 'All of Me', writtenFor: 'C' }`; `'Stella (B♭ part).pdf'` → `{ title: 'Stella', writtenFor: 'Bb' }`; `'Gm.pdf'` → `{ title: 'Gm' }`; `'Careless_Love.pdf'` → `{ title: 'Careless Love' }`; `'Wave (1).pdf'` → `{ title: 'Wave' }`.
  - `guessFromProperties`: `({ title: ' Avalon ', author: 'Al Jolson, Vincent Rose' }, 'Avalon (Eb alto).pdf')` → `{ title: 'Avalon', composer: 'Al Jolson, Vincent Rose' }`; each of these titles gives no `title` key: `'Untitled'`, `'untitled-1'`, `'Microsoft Word - careless love.docx'`, `'Careless Love.pdf'`, `'careless love'` (file `'Careless Love.pdf'`), `'Document1'`, `'1234'`, `'  '`; each of these authors gives no `composer` key: `'Administrator'`, `'owner'`, `''`, `'1999'`.
  - `looseTitleKey`: `'St. Louis Blues'` and `'St Louis Blues'` both `'st louis blues'`; `"After You've Gone"` and `'after youve gone'` both `'after youve gone'`; `'The Sheik of Araby'` → `'sheik of araby'`; `'Café Society'` → `'cafe society'`.
  - `looksUntitled`: true for `'scan0042'`, `'IMG_1234'`, `'Document1'`, `'Untitled'`, `'page 3'`, `'scan (2)'`, `'1234'`; false for `'Wave'`, `'Scandal'`, `'Page One Rag'`.
  - Copy: `copy.import.saving.failure` has the six keys `network`, `quota`, `reconnect`, `duplicate`, `stopped`, `other`; `copy.import.sources` has the six `GuessSource` keys.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the file, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: guess a PDF's title, key and written for from its file name and properties`.

### Task 2: Guesses from the first page's text (Web). Tier: Sonnet; close review

**Files:**
- Create: `frontend/src/utils/pageTextGuessLogic.ts`, `frontend/src/utils/pageTextGuessLogic.test.ts`

**Interfaces:**
- Consumes: `ImportGuess`, `Guessed`, `parseWrittenForWords` (Task 1); `pageKeyChoice`; `normalizeKeyToApi`.
- Produces:

```ts
// utils/pageTextGuessLogic.ts
/** One text run of page 1, in points: `x` from the left edge, `top` from the top edge to the baseline. */
export interface PageTextItem { str: string; x: number; top: number; width: number; size: number; font: string }
export interface FirstPageText { width: number; height: number; items: readonly PageTextItem[] }
export interface PageLine { text: string; x: number; right: number; top: number; size: number }
/** Runs on one baseline (|top difference| <= 0.3 x the larger size) joined left to right into one line, until a gap of
 *  more than 2 x size starts a new line on the same baseline. Joined with '' when the gap is under 0.15 x size, else ' ';
 *  whitespace collapsed; empty lines dropped. Ordered by top, then x. */
export function pageLines(items: readonly PageTextItem[]): PageLine[];
/** The key a chord symbol names: its root (never the slash bass), minor for m, mi, min, - (not maj, ma); null for
 *  diminished, half-diminished (m7b5, ø), augmented, and anything that is not one chord. A PAGE_KEY_CHOICES entry. */
export function chordKey(chord: string): string | null;
/** True when the page has at least one run with a letter. */
export function pageHasText(page: FirstPageText | null): boolean;
export function guessFromFirstPage(page: FirstPageText): Pick<ImportGuess, 'title' | 'composer' | 'pageKey' | 'writtenFor'>;
```

**Rules:**
- The top quarter is `top < height / 4`. The median size is over runs with a letter.
- **Title** (source `pageTop`): among lines in the top quarter that are not junk, those whose size is at least 1.15 x the median; the largest (within 0.5 pt), then the one whose centre is nearest the page's centre. Junk: no letter; fewer than 2 characters; a credit line (below); `©` or "copyright"; `parseWrittenForWords(text)` not null; every word a chord (`chordKey` not null or the chord pattern below); `/=\s*\d|\bbpm\b/i`; digits only.
- **Composer**, first found:
  1. A line in the top quarter matching `/^(words and music by|music and lyrics by|music by|composed by|by)\s*:?\s+(.+)$/i` (source `pageCredit`, `label` the matched words as written). The name stops before `/\s+(\/|lyrics by|words by|arr\.?|arranged by)\b/i` and loses trailing punctuation.
  2. With a title found: the first line below it in the top quarter, smaller than it, whose centre is right of 0.6 x width, not junk, and not a style marking `/\b(swing|ballad|bossa|latin|medium|fast|slow|tempo|rock|funk|waltz|shuffle|groove|feel)\b/i` (source `pageCredit`, no label).
- **Key** (source `pageChords`): chord runs are runs whose whole trimmed text matches `/^([A-G])([b♭#♯]?)(maj|ma|M|mi|min|m|-|dim|°|ø|aug|\+)?((?:\d|sus|add|alt|[b#♭♯+-](?=\d)|[()])*)(?:\/[A-G][b♭#♯]?)?$/`. The chord font is the most common `font` among chord runs of two or more characters; only runs in that font count (a lyric "A" in another font is not a chord). Fewer than four counting runs: no key. In reading order (top, then x): the first run whose `chordKey` is not null and the last such; agree: that key; disagree: the last.
- **Written for** (source `pageTop`): the first item or line in the top quarter, in reading order, whose `parseWrittenForWords` is not null and whose text is not just "Bb", "B♭", "Eb" or "E♭" (a chord can sit there).

- [ ] **Step 1: Failing tests** in `pageTextGuessLogic.test.ts`. A helper `run(str, x, top, size, font = 'F2', width = str.length * size * 0.5)`; pages are 612 x 792.
  - `chordKey`: `'G7'`→`'g'`, `'Am7'`→`'am'`, `'Bbmaj7'`→`'bf'`, `'C/E'`→`'c'`, `'Ebm6'`→`'efm'`, `'Gsus4'`→`'g'`, `'F#m'`→`'fsm'`, `'C-7'`→`'cm'`; null for `'F#m7b5'`, `'Dø'`, `'Bdim'`, `'Caug'`, `'Wave'`, `'(Gm7)'`.
  - `pageLines`: runs `'Body and'` (x 200, top 60, size 24, width 100) and `'Soul'` (x 305, top 60.5, size 24) give one line `'Body and Soul'`; `'Medium Blues'` (x 72, top 100, size 12) and `'W. C. Handy'` (x 450, top 100, size 12) give two lines.
  - Page A (St. Louis Blues): `run('St. Louis Blues', 200, 60, 24, 'F1')`, `run('W. C. Handy', 450, 100, 12)`, `run('Medium Blues', 72, 100, 12)`, chords in `'F3'` size 14: `G` (80, 192), `C7` (200, 192), `G` (320, 192), `D7` (80, 392), `G` (300, 392), and a lyric `run('A', 100, 692, 11)`. Result `toEqual` `{ title: { value: 'St. Louis Blues', source: 'pageTop' }, composer: { value: 'W. C. Handy', source: 'pageCredit' }, pageKey: { value: 'g', source: 'pageChords' } }`.
  - Page B (After You've Gone): `run("After You've Gone", 180, 50, 22, 'F1')`, `run('Music by Turner Layton', 380, 90, 11)`, `run('Bb Tenor Sax', 72, 90, 12)`, chords `'F3'` 14: `C` (80, 192), `A7` (200, 192), `D7` (320, 192), `G7` (80, 392), `C` (300, 392). Result: title `"After You've Gone"` `pageTop`; composer `{ value: 'Turner Layton', source: 'pageCredit', label: 'Music by' }`; pageKey `'c'`; writtenFor `{ value: 'Bb', source: 'pageTop' }`.
  - Every run size 11: no `title`.
  - Chords first `Dm7`, last `F` (five chords): pageKey `'f'`. Three chords only: no `pageKey`. The lyric `A` of page A moved into font `'F3'` and to top 692: pageKey `'a'` (the last), which shows why the font rule matters.
  - `'Music by Turner Layton / Lyrics by Henry Creamer'` as the credit: composer `'Turner Layton'`. `'Words and Music by Cole Porter'`: `{ value: 'Cole Porter', label: 'Words and Music by' }`.
  - A 24 pt `'B♭ Edition'` at top 40, a 20 pt `'Wave'` at top 70, and five 11 pt runs of words lower on the page: title `'Wave'`; writtenFor `'Bb'`.
  - `pageHasText(null)`, and of a page with no runs or only `'  '`, is false; of page A, true. `guessFromFirstPage` of a page with no runs is `{}`.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the file, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: guess a PDF's title, composer, key and written for from the text on its first page`.

### Task 3: Reading a PDF for import, with fixture PDFs (Web). Tier: Sonnet

**Files:**
- Create: `frontend/src/services/pdfImportReading.ts`, `frontend/src/services/pdfImportReading.test.ts`, `frontend/src/test/importPdfFixtures.ts`

**Interfaces:**
- Consumes: `PdfInfo` (Task 1); `FirstPageText`, `PageTextItem`, `guessFromFirstPage` (Task 2); the worker guard of `engine/lilypond/measureCrop.ts`.
- Produces:

```ts
// services/pdfImportReading.ts
export interface PdfReading { pages: number | null; info: PdfInfo; firstPage: FirstPageText | null }
export interface ImportPdfPage { view: number[]; getTextContent(): Promise<{ items: unknown[] }> }
export interface ImportPdfDoc { numPages: number; getMetadata(): Promise<{ info: unknown }>; getPage(n: number): Promise<ImportPdfPage> }
export type ImportGetDocument = (src: { data: Uint8Array }) => { promise: Promise<ImportPdfDoc>; destroy(): Promise<void> };
/** Page count, Title and Author, and page 1's text runs. Never rejects: what cannot be read is null or empty. */
export function readPdfForImport(file: Blob, deps?: { getDocument?: ImportGetDocument; timeoutMs?: number }): Promise<PdfReading>;

// test/importPdfFixtures.ts (test helper; no '@/' imports, so e2e can import it)
export interface FixtureLine { text: string; x: number; y: number; size: number; font?: 'F1' | 'F2' | 'F3' }
/** A PDF 1.4 file, 612 x 792 points, `pages` pages (default 1), the lines on page 1 (y from the bottom), F1
 *  Helvetica-Bold, F2 Helvetica, F3 Times-Roman (standard fonts, not embedded), an /Info dictionary when given.
 *  ASCII text only; ( ) and \ escaped. Plain cross-reference table with correct offsets. */
export function fixturePdf(opts: { info?: { Title?: string; Author?: string }; pages?: number; lines?: readonly FixtureLine[] }): Uint8Array;
export const IMPORT_FIXTURES: Record<'stLouisBlues' | 'afterYouveGone' | 'avalon' | 'scan' | 'wordExport', { fileName: string; bytes: () => Uint8Array }>;
```

**Rules:**
- The reader: with no `deps.getDocument`, `const pdfjs = await import('pdfjs-dist')`, the worker guard, and `pdfjs.getDocument`. `data = new Uint8Array(await file.arrayBuffer())`. The document promise races `timeoutMs` (default 15000); on time-out or rejection: `destroy()`, then `{ pages: null, info: {}, firstPage: null }`. Then `numPages`; `getMetadata()` (a rejection gives `info: {}`), taking `info.Title` and `info.Author` only when they are non-empty strings; `getPage(1)` and `getTextContent()` (a rejection gives `firstPage: null`, `pages` kept). Each item with a string `str` maps to `{ str, x: t[4] - view[0], top: view[3] - t[5], size: Math.hypot(t[2], t[3]) || height, width, font: fontName }`, `t` its `transform`. `width` and `height` of the page are `view[2] - view[0]` and `view[3] - view[1]`. `destroy()` always runs, in a `finally`.
- The fixtures (page 612 x 792; `y` from the bottom):
  - `stLouisBlues`: `'St Louis Blues - G.pdf'`; lines `St. Louis Blues` (200, 732, 24, F1), `W. C. Handy` (450, 692, 12, F2), `Medium Blues` (72, 692, 12, F2); chords in F3 size 14: `G` (80, 600), `C7` (200, 600), `G` (320, 600), `D7` (80, 400), `G` (300, 400); `A` (100, 100, 11, F2).
  - `afterYouveGone`: `'after_youve_gone_Bb_tenor.pdf'`; `After You've Gone` (180, 742, 22, F1), `Music by Turner Layton` (380, 702, 11, F2), `Bb Tenor Sax` (72, 702, 12, F2); chords F3 14: `C` (80, 600), `A7` (200, 600), `D7` (320, 600), `G7` (80, 400), `C` (300, 400).
  - `avalon`: `'Avalon (Eb alto).pdf'`; Info Title `Avalon`, Author `Al Jolson, Vincent Rose`; no lines.
  - `scan`: `'scan0042.pdf'`; 3 pages, no lines.
  - `wordExport`: `'Careless Love.pdf'`; Info Title `Microsoft Word - careless love.docx`, Author `Administrator`; `CARELESS LOVE` (220, 732, 20, F1), `Traditional` (470, 700, 11, F2).
- If the legacy build in node asks for standard font data, pass it what `bookOutline.test.ts` passes (nothing today); do not add font files.

- [ ] **Step 1: Failing tests** in `pdfImportReading.test.ts` (`// @vitest-environment node`; `deps.getDocument` is the legacy build's, `(await import('pdfjs-dist/legacy/build/pdf.mjs')).getDocument`, as `bookOutline.test.ts` loads it):
  - `stLouisBlues`: `pages` 1; `info` `{}`; `firstPage.width` 612 and `height` 792; the run `'St. Louis Blues'` has `x` 200, `top` 60 and `size` 24 (each to 0.01); the runs `'C7'` and `'D7'` share a `font`, which differs from that of `'St. Louis Blues'`; and `guessFromFirstPage(firstPage)` equals page A's expected result in Task 2.
  - `afterYouveGone`: `guessFromFirstPage(firstPage)` equals page B's expected result in Task 2.
  - `avalon`: `info` `{ title: 'Avalon', author: 'Al Jolson, Vincent Rose' }`; `pageHasText(firstPage)` false.
  - `scan`: `pages` 3, `firstPage.items` `[]`.
  - `new Blob(['not a pdf'])`: `{ pages: null, info: {}, firstPage: null }`.
  - A `getDocument` whose promise never settles, with `timeoutMs: 20`: resolves `{ pages: null, info: {}, firstPage: null }`, and its `destroy` was called.
  - A fake document whose `getPage` rejects: `pages` kept, `firstPage` null, `destroy` called.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the file, `bookOutline.test.ts`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: read a PDF's pages, properties and first-page text on the device, for import`.

### Task 4: The relaxed duplicate rule (Web). Tier: Sonnet; close review

**Files:**
- Modify: `frontend/src/storage/chartStore.ts` (+ `chartStore.test.ts`), `frontend/src/storage/driveChartStore.ts` (+ `driveChartStore.test.ts`), `frontend/src/components/AddChartDialog.tsx` (+ `AddChartDialog.test.tsx`), `frontend/src/components/EditPdfDetailsDialog.tsx` (+ `EditPdfDetailsDialog.test.tsx`)

**Interfaces:**
- Consumes: `WrittenFor`, `pageKeyChoice` (Phase 1); `chartTitleKey`, `findDuplicateTitle`, `ImportWriteOptions` (`chartStore.ts`); copy `import.duplicateSameLabels` (Task 1).
- Produces:

```ts
// storage/chartStore.ts
export interface TitleClashCandidate { id: string; title: string; format: StoredFormat; defaultKey?: string; writtenFor?: WrittenFor }
/** The relaxed rule (Nico, 2026-11-30): another uploaded PDF clashes only when its title (chartTitleKey), key
 *  (pageKeyChoice; absent equals absent) and written for (absent is 'C') all match; any other chart clashes on the
 *  title alone. `exceptId` is skipped. */
export function findPdfClash(
  charts: readonly TitleClashCandidate[],
  pdf: { title: string; key?: string; writtenFor?: WrittenFor },
  exceptId?: string,
): { chart: TitleClashCandidate; sameLabels: boolean } | undefined;
export class DuplicateTitleError extends Error {
  readonly title: string;
  /** True when the clash is another uploaded PDF with the same key and written for. */
  readonly sameLabels: boolean;
  constructor(title: string, sameLabels?: boolean); // message unchanged when false
}
// ChartStore:
uploadPdf(title: string, file: Blob, input?: PdfUploadInput, opts?: ImportWriteOptions): Promise<StoredChart>;
```

**Rules:**
- Drive `uploadPdf`: `const charts = opts?.listed ?? await listChartMetas()`; the clash check is `findPdfClash(charts, { title, key: input?.key, writtenFor: input?.writtenFor })`, throwing `new DuplicateTitleError(title, clash.sameLabels)`; the taken chart ids are those of `charts` plus `input?.takenChartIds` (Phase 1's mint is otherwise unchanged). With `opts.listed` the store makes no listing request.
- Drive `updatePdfDetails`: the same check with the new title and details and the chart's own id excepted; on a clash nothing is written.
- `InMemoryChartStore` mirrors both, with `opts?.listed ?? this.charts`.
- `saveBarstockChart`, `saveImportedChart`, `updateImportedChart` and bundle import keep `findDuplicateTitle`, unchanged.
- `AddChartDialog` and `EditPdfDetailsDialog`: a `DuplicateTitleError` with `sameLabels` shows `copy.import.duplicateSameLabels` with `{title}` filled; without it each shows its Phase 1 line.

- [ ] **Step 1: Failing tests.**
  - `chartStore.test.ts`, `findPdfClash` with a held PDF `{ id: 'p1', title: 'Wave', format: 'pdf-upload', defaultKey: 'f', writtenFor: 'C' }`: `{ title: 'Wave', key: 'f', writtenFor: 'Bb' }` and `{ title: 'Wave', key: 'g', writtenFor: 'C' }` and `{ title: 'Wave', writtenFor: 'C' }` give undefined; `{ title: ' wave ', key: 'f', writtenFor: 'C' }` and `{ title: 'Wave', key: 'f' }` give `{ chart: p1, sameLabels: true }`; against a PDF with `defaultKey: 'fs'`, `{ key: 'gf' }` with the same title and written for clashes; against a PDF with neither key nor written for, `{ title: 'Wave', writtenFor: 'C' }` clashes; against a BarStock `'Wave'`, any labels give `{ sameLabels: false }`; with `exceptId: 'p1'` nothing clashes. `new DuplicateTitleError('Wave').message` is still `You already have a chart called Wave` and `sameLabels` false.
  - `chartStore.test.ts`, InMemory: holding PDF `'Wave'` (C, key `'f'`), `uploadPdf('Wave', blob, { key: 'f', writtenFor: 'Bb' })` resolves; `uploadPdf('Wave', blob, { key: 'f', writtenFor: 'C' })` rejects a `DuplicateTitleError` with `sameLabels: true`; holding a BarStock `'Wave'`, `uploadPdf('Wave', blob, { writtenFor: 'Bb' })` rejects with `sameLabels: false`; `updatePdfDetails` of the B♭ `'Wave'` to `{ title: 'Wave', key: 'f', writtenFor: 'C' }` rejects with `sameLabels: true` and leaves it B♭; with `opts.listed` holding a PDF `'Solar'` the store does not hold, `uploadPdf('Solar', blob, {}, { listed })` rejects; `saveBarstockChart('Wave', …)` while a PDF `'Wave'` is held still rejects.
  - `driveChartStore.test.ts` (its fake client): `uploadPdf('Wave', blob, { key: 'f', writtenFor: 'Bb' }, { listed: [cWave] })` calls `client.createFile` once and `client.list` not at all; with `listed` holding a chart `'Wave'` with `chartId: 'nico/wave'` and `publisherSlug: 'nico'`, the new file gets `mfChartId: 'nico/wave-2'`; same labels reject `sameLabels: true` and `createFile` is not called; `updatePdfDetails` into a same-labelled clash rejects and `updateMeta` is not called.
  - `AddChartDialog.test.tsx`: `uploadPdf` rejecting `new DuplicateTitleError('Wave', true)` shows `You already have Wave with this key and written for. Change one of them.` in the alert; `new DuplicateTitleError('Wave')` still shows `You already have a chart called Wave`.
  - `EditPdfDetailsDialog.test.tsx`: the same two lines for `updatePdfDetails` rejecting.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the four files, `bundleImport.test.ts`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: one title may be uploaded twice when the key or written for differs; the same labels are still refused`.

### Task 5: Every uploaded PDF keeps its own row (Web). Tier: Sonnet

**Files:**
- Modify: `frontend/src/utils/browseSearchSubmitLogic.ts` (+ `browseSearchSubmitLogic.test.ts`), `frontend/src/components/catalogScrollLogic.ts` (+ `catalogScrollLogic.test.ts`), `frontend/src/components/searchOverlayLogic.ts` (+ `searchOverlayLogic.test.ts`), `frontend/src/components/SearchOverlay.tsx`, `frontend/src/hooks/useSongViewerHelpers.ts` (+ `useSongViewerHelpers.test.ts`), `frontend/src/hooks/useSongViewer.ts`
- Create: `frontend/src/components/SearchOverlay.samePdfTitles.test.tsx`

**Interfaces:**
- Consumes: `isUploadedPdfSong`, `formatKey` (`types/catalog.ts`); copy `rowLabel` (Phase 1).
- Produces:

```ts
// browseSearchSubmitLogic.ts
/** What the list collapses on: an uploaded PDF row's song_id, every other row's title (chart import Phase 2). */
export function listRowKey(song: Pick<SongSummary, 'title' | 'song_id' | 'format' | 'pdf_file_id'>): string;
export function dedupeByTitle(songs: SongSummary[]): SongSummary[]; // keyed by listRowKey, otherwise unchanged
// catalogScrollLogic.ts: letterJumpIndex takes rows with the fields listRowKey reads, and skips repeats by listRowKey
export function letterJumpIndex(songs: readonly Pick<SongSummary, 'title' | 'song_id' | 'format' | 'pdf_file_id'>[], letter: string): number;
// searchOverlayLogic.ts
/** The key text of a search row: formatKey(default_key) when set, then an uploaded PDF's rowLabel, joined by " · ";
 *  null when there is neither. */
export function searchRowKeyText(song: SongSummary): string | null;
// useSongViewerHelpers.ts
/** The open chart's index in the list: by songID when the metadata has one, else the first exact title; -1 if neither. */
export function catalogIndexForOpen(catalog: readonly SongSummary[], metadata: { songID?: string | null; songTitle?: string }): number;
```

**Rules:**
- `listRowKey`: `isUploadedPdfSong(song) && song.song_id ? song.song_id : song.title`. A `drv:` id cannot equal a title a hosted row uses (the prefix), so the keys never collide.
- `SearchOverlay`: each row's React `key` is `result.song.song_id ?? result.song.title`; the key span shows `searchRowKeyText(result.song)` (rendered only when not null) in place of `formatKey(default_key)`. Nothing else moves.
- `useSongViewer.openPdfUrl`: the auto-detected catalog index uses `catalogIndexForOpen(cat, metadata)` in place of the title-only `findIndex`.

- [ ] **Step 1: Failing tests.**
  - `browseSearchSubmitLogic.test.ts`: `dedupeByTitle` of a hosted `'Wave'` (`song_id: 'wave-1'`, `format: 'standard'`) and two uploaded PDFs `'Wave'` (`song_id: 'drv:a'`, `pdf_file_id: 'a'`; `'drv:b'`, `'b'`) keeps all three in that order; of two hosted rows `'Wave'` keeps one (the second's value at the first's place, as today); of a Drive BarStock `'Wave'` (`song_id: 'drv:c'`, `format: 'barstock'`) and a hosted `'Wave'` keeps one, as today. `firstShownSong([pdfA, pdfB], 'wav')` is `pdfA`.
  - `catalogScrollLogic.test.ts`: rows `'Alpha'`, PDF `'Wave'` a, PDF `'Wave'` b, `'Xylo'`: `letterJumpIndex(rows, 'X')` is 3; rows `'Alpha'`, hosted `'Wave'`, hosted `'Wave'`, `'Xylo'`: 2, as today.
  - `searchOverlayLogic.test.ts`: `searchRowKeyText` of a PDF with `default_key: 'f'`, `written_for: 'Bb'` is `'F · B♭ part'`; `default_key: ''`, `written_for: 'bass'` is `'Bass clef'`; `default_key: ''` alone is null; a PDF with `default_key: 'f'`, `written_for: 'C'` is `'F'`; a hosted row `'ef'` is `'E♭'`.
  - `SearchOverlay.samePdfTitles.test.tsx` (props as `SearchOverlay.initialQuery.test.tsx` gives them): a catalog of PDF `'Wave'` (`'f'`, `'C'`, `drv:a`) and PDF `'Wave'` (`'f'`, `'Bb'`, `drv:b`), query `wave`: two result rows, one with text `F` and one with `F · B♭ part`; `console.error` was not called with a message about duplicate keys; clicking the second calls `onAction` with its own catalog index (1).
  - `useSongViewerHelpers.test.ts`: `catalogIndexForOpen([hostedWave, pdfA, pdfB], { songID: 'drv:b', songTitle: 'Wave' })` is 2; `{ songTitle: 'Wave' }` is 0; `{ songID: 'drv:zz', songTitle: 'Wave' }` is 0; `{ songTitle: 'Nope' }` is -1.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the five files, `SongList*.test.tsx`, `BrowseNewSetlist*.test.tsx`, `CatalogSection*.test.tsx`, `useSongViewer.integration.test.tsx`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: Browse and search show every uploaded PDF, so a second copy of a title, or one titled like a catalog chart, is never hidden`.

### Task 6: The review: guesses combined, the catalog match, the list's logic (Web). Tier: Opus

**Files:**
- Create: `frontend/src/utils/importReviewLogic.ts`, `importReviewLogic.test.ts`, `frontend/src/services/importGuess.ts`, `importGuess.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 4; `PdfDetailsDraft`, `detailsFromDraft`, `concertKeyOfPageKey`, `pageKeyOfConcertKey`, `WRITTEN_FOR_VALUES` (Phase 1); `validatePdfFile` (`components/addChartLogic.ts`); `PDF_UPLOAD_MAX_BYTES`; `isDriveSongId` (`types/chartRef.ts`); `isUploadedPdfSong`, `formatKey`.
- Produces:

```ts
// utils/importReviewLogic.ts
export type DraftField = 'title' | 'composer' | 'writtenFor' | 'pageKey';
export interface GuessMark { source: GuessSource; label?: string }
export type CatalogTitleIndex = ReadonlyMap<string, SongSummary>;
/** Hosted rows by looseTitleKey, the first row winning; Drive rows left out. */
export function catalogTitleIndex(hostedRows: readonly SongSummary[]): CatalogTitleIndex;
/** Decision 3, Decision 4 and Decision 6, in one place. */
export function combineGuesses(input: {
  fileName: string;
  info: PdfInfo;
  page: Pick<ImportGuess, 'title' | 'composer' | 'pageKey' | 'writtenFor'> | null;
  catalog: CatalogTitleIndex;
}): ImportGuess; // title always set
/** The person's own charts on the shelf (Drive rows), as the duplicate rule sees them. */
export function heldChartsOfShelf(shelf: readonly SongSummary[]): TitleClashCandidate[];

export interface ReviewRow {
  id: string;                               // `row-<index>`
  file: File;
  fileName: string;
  size: number;
  read: 'pending' | 'done';
  pages: number | null;
  hasText: boolean | null;
  draft: PdfDetailsDraft;
  marks: Partial<Record<DraftField, GuessMark>>;
  edited: readonly DraftField[];
  skipped: boolean;
  invalid: 'notPdf' | 'tooBig' | null;
}
export interface ReviewState { rows: readonly ReviewRow[] }
export type ReviewAction =
  | { type: 'READ'; id: string; pages: number | null; hasText: boolean; guess: ImportGuess; held: readonly TitleClashCandidate[] }
  | { type: 'EDIT'; id: string; field: DraftField; value: string }
  | { type: 'SKIP'; id: string }
  | { type: 'INCLUDE'; id: string };
/** Rows in file order, each filled at once from its file name (marked 'fileName'); invalid files left out and read. */
export function initialReview(files: readonly File[], defaultWrittenFor: WrittenFor, maxBytes?: number): ReviewState;
export function reviewReducer(state: ReviewState, action: ReviewAction): ReviewState;
export type RowNote =
  | { kind: 'notPdf' } | { kind: 'tooBig' }
  | { kind: 'alreadyHeld' } | { kind: 'titleTaken'; title: string }
  | { kind: 'sameAsRow'; fileName: string } | { kind: 'noTitle' }
  | { kind: 'alsoInCatalog' } | { kind: 'otherCopyHeld' };
export function isBlockingNote(note: RowNote): boolean; // alreadyHeld, titleTaken, sameAsRow, noTitle
export function rowNotes(state: ReviewState, held: readonly TitleClashCandidate[], catalog: CatalogTitleIndex): ReadonlyMap<string, readonly RowNote[]>;
export function reviewSummary(state: ReviewState, notes: ReadonlyMap<string, readonly RowNote[]>): {
  included: number; pages: number; reading: number; blocked: number; canImport: boolean;
};
export interface ImportItem {
  rowId: string; fileName: string; title: string; pageKey: string; pages: number | null;
  details: { composer?: string; key?: string; writtenFor: WrittenFor };
}
/** Included rows with no blocking note, in file order, as the queue takes them. */
export function importItemsOf(state: ReviewState, notes: ReadonlyMap<string, readonly RowNote[]>): ImportItem[];
export function importSourceLine(mark: GuessMark): string;   // copy.import.sources
export function noteLine(note: RowNote): string;             // copy.import.notes, placeholders filled
export function pagesLabel(pages: number | null): string;    // '' for null
export function filesLabel(count: number): string;
export function fileSizeLabel(bytes: number): string;
/** A PAGE_KEY_CHOICES entry as the selects show it ("G Major", "E♭ Minor"); '' for ''. */
export function pageKeyLabel(pageKey: string): string;

// services/importGuess.ts
export interface ReadResult { pages: number | null; hasText: boolean; guess: ImportGuess }
export function readAndGuess(file: File, ctx: { catalog: CatalogTitleIndex }, deps?: { read?: typeof readPdfForImport }): Promise<ReadResult>;
```

**Rules:**
- `combineGuesses` is Decision 3 field by field; `fileName` guesses come from `guessFromFileName(input.fileName)`, properties from `guessFromProperties`. Title: the page's title is taken when `looseTitleKey` equals the file name title's, or `looksUntitled(fileTitle)`; an all-capitals page title (letters and no lower case) with a file title that is not untitled gives the file title (source `fileName`). Key: a file-name key with a file-name "written for" of `'Bb'` or `'Eb'` is concert: `pageKeyOfConcertKey(key, writtenFor)`. Composer from the catalog: `catalog.get(looseTitleKey(title.value))?.composer` when non-empty (source `catalog`).
- `heldChartsOfShelf`: rows with `isDriveSongId(song_id)` only; `id` the song id; `format` `'pdf-upload'`, `'barstock'` or `'lilypond'` from the row; for a PDF, `defaultKey` its `default_key` when non-empty and `writtenFor` its `written_for` when set.
- `initialReview`: per file, `validatePdfFile(file, maxBytes)`; a type failure is `invalid: 'notPdf'`, a size failure `'tooBig'`; those rows are `skipped`, `read: 'done'`. Every other row: `read: 'pending'`, `draft` `{ title, composer: '', writtenFor, pageKey }` from `guessFromFileName` (the file name's key converted as in `combineGuesses` when it names a B♭ or E♭ part), `writtenFor` falling back to `defaultWrittenFor`; `marks` for each field the file name gave (`fileName`), and always `title`.
- `READ`: for each field of `guess` not in `edited`, set the draft value (written for and key as they are; key '' never written over a guessed key) and the mark; fields the guess lacks keep their value and mark. Then, if `findPdfClash(action.held, rowPdf)` finds a clash, or `findPdfClash(earlierIncludedRows, rowPdf)` does (rows before this one, not skipped, not invalid, as `{ id, title, format: 'pdf-upload', defaultKey: concertKeyOfPageKey(pageKey, writtenFor) || undefined, writtenFor }`), the row becomes `skipped`. `rowPdf` is `{ title, key: concertKeyOfPageKey(pageKey, writtenFor) || undefined, writtenFor }`.
- `EDIT`: sets the field (`writtenFor` only to a `WrittenFor`), drops its mark, adds it to `edited`. `SKIP` sets `skipped`; `INCLUDE` clears it unless `invalid`.
- `rowNotes`, per row, in this order: `notPdf` / `tooBig`; a held clash (`alreadyHeld` when `sameLabels`, else `titleTaken` with the held chart's title); for an included row, a clash with an earlier included row (`sameAsRow` with its file name); `noTitle` when the trimmed title is empty; `alsoInCatalog` when `catalog.has(looseTitleKey(title))`; `otherCopyHeld` when a held PDF has the same `chartTitleKey` and no clash. A skipped row keeps its notes (they say why).
- `reviewSummary`: `included` rows not skipped; `pages` the sum of their known pages; `reading` rows `pending`; `blocked` included rows with a blocking note; `canImport` when `reading === 0`, `included >= 1` and `blocked === 0`.
- `fileSizeLabel`: under 1 MiB, KiB rounded, at least 1 (`'184 KB'`); under 10 MiB, one decimal (`'1.2 MB'`); else whole (`'20 MB'`).
- `readAndGuess`: `read(file)` (default `readPdfForImport`), then `combineGuesses({ fileName: file.name, info, page: firstPage ? guessFromFirstPage(firstPage) : null, catalog })`; `hasText` is `pageHasText(firstPage)`.

- [ ] **Step 1: Failing tests.**
  - `importReviewLogic.test.ts`, `combineGuesses` (catalog index of a hosted `'St. Louis Blues'` with composer `'W.C. Handy'`): file `'St Louis Blues - G.pdf'` with page A's guess gives title `'St. Louis Blues'` (`pageTop`), composer `'W. C. Handy'` (`pageCredit`), pageKey `'g'` (`fileName`), no writtenFor; the same with no page gives title `'St Louis Blues'` (`fileName`) and composer `'W.C. Handy'` (`catalog`); `'Body and Soul - Db - Bb tenor.pdf'` with no page gives pageKey `'ef'` (`fileName`) and writtenFor `'Bb'` (`fileName`); `'Careless Love.pdf'` with properties `{ title: 'Microsoft Word - careless love.docx', author: 'Administrator' }` and a page title `'CARELESS LOVE'` gives title `'Careless Love'` (`fileName`); `'scan0042.pdf'` with a page title `'Wave'` gives `'Wave'` (`pageTop`); `'Wave.pdf'` with a page title `'Lead Sheet Edition'` gives `'Wave'` (`fileName`); properties `{ title: 'Avalon', author: 'Al Jolson, Vincent Rose' }` win over the page for both fields; a file key `'g'` and page chords `'f'` give `'g'`.
  - `heldChartsOfShelf`: a hosted row is left out; a PDF row `{ song_id: 'drv:p', default_key: '', written_for: 'Bb' }` gives `{ id: 'drv:p', format: 'pdf-upload', writtenFor: 'Bb' }` with no `defaultKey`; a Drive BarStock row gives `format: 'barstock'`.
  - `initialReview([stLouis, ayg, notes.txt (text/plain), big.pdf (21 MiB)], 'C')`: four rows `row-0` to `row-3`; `row-0` draft `{ title: 'St Louis Blues', composer: '', writtenFor: 'C', pageKey: 'g' }` with marks `title` and `pageKey` from `fileName`; `row-1` writtenFor `'Bb'` marked; `row-2` `invalid: 'notPdf'`, skipped; `row-3` `invalid: 'tooBig'`, skipped; `reviewSummary` `{ included: 2, pages: 0, reading: 2, blocked: 0, canImport: false }`.
  - `READ` `row-0` with page A's combined guess, pages 2, held `[]`: draft title `'St. Louis Blues'`, composer `'W. C. Handy'`, marks `title: pageTop`, `composer: pageCredit`, `pageKey: fileName`; `pages` 2.
  - `EDIT` `row-1` title `'AYG'` before its `READ`: after the `READ` the title is still `'AYG'` with no title mark, and the composer is `'Turner Layton'`.
  - Held `[{ id: 'drv:h', title: 'St. Louis Blues', format: 'pdf-upload', defaultKey: 'g' }]`: after `READ` `row-0` it is skipped and its notes are `[{ kind: 'alreadyHeld' }]`. Held a BarStock `'st. louis blues'`: skipped, notes `[{ kind: 'titleTaken', title: 'st. louis blues' }]`.
  - Files `'Wave.pdf'` and `'Wave (1).pdf'`, both read with no guess beyond the file name: `row-1` is skipped with `[{ kind: 'sameAsRow', fileName: 'Wave.pdf' }]`; `EDIT` `row-1` writtenFor `'Bb'` clears the note and it stays skipped; `INCLUDE` `row-1` includes it; summary `included: 2, blocked: 0`. `SKIP` `row-0` then `INCLUDE` `row-1` with the C labels back: no `sameAsRow` note (a skipped row clashes with nothing).
  - `INCLUDE` `row-2` (not a PDF) leaves it skipped.
  - `EDIT` title `'  '`: notes include `noTitle`; summary `blocked: 1`, `canImport: false`.
  - Notes: a row titled `'St. Louis Blues'` with the hosted row in the index carries `alsoInCatalog`; held PDF `'Wave'` B♭ and a row `'Wave'` C carries `otherCopyHeld` and is not skipped.
  - `importItemsOf`: only included unblocked rows, in order; `row-0` read as above, then `EDIT` writtenFor `'Bb'` (page key still `'g'`), gives `details` `{ composer: 'W. C. Handy', key: 'f', writtenFor: 'Bb' }`, `pageKey: 'g'`, `pages: 2`.
  - Labels: `pagesLabel(1)` `'1 page'`, `(3)` `'3 pages'`, `(null)` `''`; `filesLabel(1)` `'1 file'`, `(8)` `'8 files'`; `fileSizeLabel(1000)` `'1 KB'`, `(188416)` `'184 KB'`, `(1258291)` `'1.2 MB'`, `(20971520)` `'20 MB'`; `pageKeyLabel('g')` `'G Major'`, `('efm')` `'E♭ Minor'`, `('')` `''`; `importSourceLine({ source: 'pageCredit', label: 'Music by' })` `'Read from "Music by" on page 1'`, `({ source: 'pageCredit' })` `'Read from the top of page 1'`, `({ source: 'fileName' })` `'Read from the file name'`; `noteLine({ kind: 'sameAsRow', fileName: 'Wave.pdf' })` `'Same as Wave.pdf'`.
  - `importGuess.test.ts`: with `read` resolving `{ pages: 2, info: {}, firstPage: <page A> }` for a `File` named `'St Louis Blues - G.pdf'`, `readAndGuess` gives `{ pages: 2, hasText: true, guess: <combineGuesses of the same> }`; with `firstPage: null`, `hasText: false` and the file-name guess.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run both files, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: the import list's logic: guesses combined, the catalog match, duplicates found before upload`.

### Task 7: The upload queue (Web). Tier: Opus; closest review

**Files:**
- Create: `frontend/src/utils/importQueueLogic.ts`, `importQueueLogic.test.ts`, `frontend/src/hooks/useImportQueue.ts`, `useImportQueue.test.ts`

**Interfaces:**
- Consumes: `ImportItem` (Task 6); `PdfUploadInput` (Phase 1), `ImportWriteOptions`, `DuplicateTitleError` (Task 4); `DriveError`; `readPdfFacts` (Phase 1); `StoredChart`.
- Produces:

```ts
// utils/importQueueLogic.ts
export type ImportFailure = 'network' | 'quota' | 'reconnect' | 'duplicate' | 'stopped' | 'other';
export interface QueueItem extends ImportItem { status: 'waiting' | 'saving' | 'saved' | 'failed'; failure?: ImportFailure }
export interface QueueState { items: readonly QueueItem[]; stopping: boolean }
export type QueueAction =
  | { type: 'START'; items: readonly ImportItem[] }
  | { type: 'SAVING'; rowId: string } | { type: 'SAVED'; rowId: string }
  | { type: 'FAILED'; rowId: string; failure: ImportFailure }
  | { type: 'STOP' }       // stopping = true
  | { type: 'STOPPED' }    // every waiting item failed 'stopped'; stopping = false
  | { type: 'RETRY'; rowId: string } | { type: 'RETRY_ALL' };   // failed -> waiting
export const EMPTY_QUEUE: QueueState;
export function queueReducer(state: QueueState, action: QueueAction): QueueState;
/** The next waiting item, or null while stopping. */
export function nextWaiting(state: QueueState): QueueItem | null;
export function queueProgress(state: QueueState): { saved: number; failed: number; total: number; active: boolean };
export function importFailureOf(err: unknown): ImportFailure;

// hooks/useImportQueue.ts
export interface ImportQueueDeps {
  listCharts: () => Promise<StoredChart[]>;
  upload: (title: string, file: File, input: PdfUploadInput, opts: ImportWriteOptions) => Promise<StoredChart>;
  readFacts?: typeof readPdfFacts;
  publisherSlug?: string;
  takenChartIds: ReadonlySet<string>;
}
export function useImportQueue(files: ReadonlyMap<string, File>, deps: ImportQueueDeps): {
  state: QueueState;
  /** True from start or a retry until no item is waiting or saving. */
  running: boolean;
  start: (items: readonly ImportItem[]) => void;
  stop: () => void;
  retry: (rowId: string) => void;
  retryAll: () => void;
};
```

**Rules:**
- `importFailureOf`: `DuplicateTitleError` (by `name`) → `duplicate`; a `DriveError` of kind `network` → `network`, `quota` → `quota`, `unauthorized` → `reconnect`; an `Error` whose message is `Storage is not connected` → `reconnect`; a `TypeError` → `network`; anything else `other`.
- The hook holds the state in a ref updated synchronously by its own `apply(action)` (reducer into the ref, then `setState`), so the loop never reads a stale state. One loop at a time (a running ref). The loop: if no listing is held, `listed = [...await deps.listCharts()]` (a rejection fails every waiting item with `importFailureOf(err)` and ends the loop); then while `nextWaiting` gives an item: `SAVING`; `facts = await (deps.readFacts ?? readPdfFacts)(file, { countPages: async () => item.pages })`; `saved = await deps.upload(item.title, file, input, { listed })` where `input` is `{ ...item.details, takenChartIds }` plus `sha256` and `pages` when not null, plus `publisherSlug` when given; `listed.push(saved)`; `SAVED`; a rejection → `FAILED` with `importFailureOf`. After the loop, if `stopping`, `STOPPED`. `retry` and `retryAll` drop the held listing (the next loop lists again) and start the loop if it is not running.
- While `running`, a `beforeunload` listener calls `preventDefault()` and sets `returnValue = ''`; removed when not running and on unmount. After unmount the loop dispatches nothing more (a mounted ref); an upload in flight still completes in Drive.

- [ ] **Step 1: Failing tests.**
  - `importQueueLogic.test.ts`: `START` with two items makes both `waiting`; `nextWaiting` gives the first; after `STOP`, null; `STOPPED` turns the waiting one `failed` with `failure: 'stopped'` and `stopping` false; `RETRY_ALL` turns failed items `waiting` and leaves saved ones; `queueProgress` counts. `importFailureOf`: `new DuplicateTitleError('x')` `duplicate`; `new DriveError('network', 'x')` `network`; `DriveError('quota')` `quota`; `DriveError('unauthorized')` `reconnect`; `new Error('Storage is not connected')` `reconnect`; `new TypeError('Failed to fetch')` `network`; `new Error('boom')` and `'x'` `other`.
  - `useImportQueue.test.ts` (`renderHook`; fake `listCharts` resolving one held chart; fake `upload` returning a `StoredChart` per title; `readFacts` resolving `{ sha256: 'a'.repeat(64), pages: 2 }`):
    1. Three items: `upload` called three times, in order, titles as given; `listCharts` once; the fake `upload` records `opts.listed.length` when called (the array grows afterwards), and the records are 1, 2 and 3; every item `saved`; `running` false at the end; the second call's input is `{ composer: …, key: …, writtenFor: …, takenChartIds: T, sha256: 'a'.repeat(64), pages: 2, publisherSlug: 'nico' }` for `publisherSlug: 'nico'`.
    2. The second upload rejects `DriveError('network')`: it is `failed` `network`, the third is `saved`.
    3. Then `retry('row-1')`: `upload` once more, for it only; it is `saved`; `listCharts` called a second time.
    4. The first upload held pending; `stop()`; resolve it: it is `saved`, the other two `failed` `stopped`, `upload` called once; `retryAll()`: both `saved`.
    5. With the real `InMemoryChartStore` as `listCharts` and `upload` (`(t, f, i, o) => store.uploadPdf(t, f, i, o)`), two items titled `'Wave'`, concert and B♭, `publisherSlug: 'nico'`: the store holds two charts with `chartId` `'nico/wave'` and `'nico/wave-2'`.
    6. `readFacts` resolving `{ sha256: null, pages: null }`: the input has no `sha256` and no `pages` key; `readFacts` was called with `countPages` returning the item's `pages`.
    7. `listCharts` rejecting `DriveError('network')`: every item `failed` `network`; `upload` never called.
    8. While an upload is pending, `window.dispatchEvent(new Event('beforeunload', { cancelable: true }))` returns false (prevented); after it finishes, true.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run both files, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: imported PDFs upload one after another; a failure leaves the rest, and can be tried again`.

### Task 8: The import list and the saving view (Web). Tier: Opus

**Files:**
- Create: `frontend/src/hooks/useImportReading.ts`, `frontend/src/components/ImportPdfsDialog.tsx`, `ImportPdfsDialog.test.tsx`

**Interfaces:**
- Consumes: Tasks 6, 7; `Modal`; `useStorage()` (`store`, `mutate`); `usePublisher()`; `writtenForDefault`, `WRITTEN_FOR_VALUES`, `PAGE_KEY_CHOICES`, copy `writtenFor` (Phase 1).
- Produces:

```ts
// hooks/useImportReading.ts
/** Reads the pending rows one at a time, in order, each once; nothing is dispatched after unmount. */
export function useImportReading(
  rows: readonly Pick<ReviewRow, 'id' | 'file' | 'read'>[],
  catalog: CatalogTitleIndex,
  onRead: (id: string, result: ReadResult) => void,
): void;
// components/ImportPdfsDialog.tsx
export function ImportPdfsDialog(props: {
  files: readonly File[];
  instrument: Instrument | null;
  /** App's merged catalog: the person's Drive rows are the duplicate check's held charts. */
  shelf: readonly SongSummary[];
  hostedRows: readonly SongSummary[];
  takenChartIds: ReadonlySet<string>;
  onClose: () => void;
}): JSX.Element;
```

**Rules:**
- State: `useReducer(reviewReducer, initialReview(files, writtenForDefault(instrument)))`; `catalog = useMemo(catalogTitleIndex(hostedRows))`; `held` is `heldChartsOfShelf(shelf)` read through a ref at each `READ` (the shelf changes as files save). `useImportReading(rows, catalog, (id, r) => dispatch({ type: 'READ', id, ...r, held: heldRef.current }))`.
- Queue deps: `listCharts: () => store ? store.listCharts() : Promise.reject(new Error('Storage is not connected'))`; `upload: (t, f, i, o) => mutate((s) => s.uploadPdf(t, f, i, o))`; `publisherSlug` only when `publisher` is set and `loading` is false; `takenChartIds` from props.
- Built on `Modal`, `titleId` the heading; panel full width up to `max-w-6xl`, `max-h-[90vh]`, the list scrolling. `onClose` passed to `Modal` is a no-op while the queue is `running`; `closeOnBackdropClick={!running}`.
- **Review view** (mock `BulkReview`): heading `import.headingMany` (`{count}` the number of files); `import.intro`; a legend of two swatches (`aria-hidden`) with `import.legendRead` and `import.legendNotFound`; while any row reads, `import.readingProgress` in `role="status"` (`{done}` rows read, `{total}` rows). Column headers from `import.columns` at `md` and wider; below `md` each row stacks (file line; Title; Composer; Key and Written for side by side; the leave-out button top right). Each row is `role="group"` with `aria-label` its file name, holding: the file name and its meta (`pagesLabel`, plus `, ` and `import.noText` when `hasText` is false; `import.reading` while pending); an input `aria-label` `import.labels.title`; an input `aria-label` `import.labels.composer` with placeholder `import.composerPlaceholder`; a select `aria-label` `import.labels.key` with the option `fields.keyNotSet` (value `''`) then `PAGE_KEY_CHOICES` labelled by `pageKeyLabel`; a select `aria-label` `import.labels.writtenFor` with `WRITTEN_FOR_VALUES` labelled from Phase 1's `writtenFor` copy; and a button: `aria-label` `import.leaveOut` (an ✕ icon) when included, or `import.includeShort` text with `aria-label` `import.include` when skipped (none for an invalid row). A field with a mark has the classes `bg-accent-tint border-accent` and `aria-describedby` a visually hidden span holding `importSourceLine(mark)`; a field with no mark and no value (an empty composer, key `''`) and an unmarked "written for" have `border-dashed`. A skipped row is drawn at reduced opacity. Under the row, each note's `noteLine` (blocking ones in the danger colour). Footer: `import.summary` (`{files}` `filesLabel(included)`, `{pages}` `pagesLabel(pages)`; `import.summaryNoPages` when `pages` is 0); `import.needsChange` when `blocked > 0`; buttons `import.cancel` (calls `onClose`) and `import.importCount` (`{count}` `included`; disabled unless `canImport`).
- Import: `queue.start(importItemsOf(state, notes))`, and the view becomes the saving view. The files map is `rowId → File` from the rows.
- **Saving view** (mock `BulkSaving`): heading `import.saving.heading`; while `running`, `import.saving.progress` and `import.saving.keepOpen`, else `import.saving.finished`; a bar `role="progressbar"` with `aria-valuenow` saved, `aria-valuemin` 0, `aria-valuemax` total, `aria-label` the progress line. One row per item, `role="group"` with `aria-label` its file name: title, composer, `pageKeyLabel(pageKey)`, the "written for" label, and the status from `import.saving.status`; a failed row adds a line `<file name>: <import.saving.failure[failure]>` and a button `import.saving.retry` (calls `retry(rowId)`). Footer: while `running`, a button `import.saving.stop` (calls `stop()`; while stopping it is disabled and reads `import.saving.stopping`); when not running, `import.saving.retryAll` (`{count}` failed; only when two or more failed) and `import.saving.done` (calls `onClose`).
- No mount in this task (Task 9 mounts it).

- [ ] **Step 1: Failing tests** in `ImportPdfsDialog.test.tsx` (jsdom; mock `@/services/importGuess` with `readAndGuess` resolving per file name; mock `@/contexts/StorageContext` with an `InMemoryChartStore` as `store` and `mutate: (fn) => fn(store)` spied; mock `@/hooks/usePublisher` `{ publisher: { slug: 'nico' }, loading: false, error: null }`; mock `@/services/pdfFacts` `readPdfFacts` resolving `{ sha256: 'a'.repeat(64), pages: 2 }`). Files `'St Louis Blues - G.pdf'` (read: pages 2, title `'St. Louis Blues'` `pageTop`, composer `'W. C. Handy'` `pageCredit`, pageKey `'g'` `fileName`), `'after_youve_gone_Bb_tenor.pdf'` (pages 2; title `"After You've Gone"` `pageTop`, composer `'Turner Layton'` `pageCredit` label `'Music by'`, writtenFor `'Bb'` `fileName`, pageKey `'c'` `pageChords`), `'Careless Love.pdf'` (pages 1, `hasText` false, the file-name guess only); `instrument={null}`; empty shelf unless a case says otherwise.
  - (a) Heading `Import 3 PDFs`. While the reads are pending, `Reading 0 of 3…` and the `Import 3` button disabled. After them: in group `St Louis Blues - G.pdf`, Title `St. Louis Blues` with accessible description `Read from the top of page 1`, Composer `W. C. Handy`, Key `G Major` with description `Read from the file name`; in group `after_youve_gone_Bb_tenor.pdf`, Composer with description `Read from "Music by" on page 1`, Written for `B♭ instruments`; in group `Careless Love.pdf`, the meta `1 page, no text`, Composer empty with no description; the footer `3 files, 5 pages. They are saved to your Google Drive.`; `Import 3` enabled.
  - (b) "Leave this file out" in the second group: the button reads `Import 2`; that group shows a button named `Include this file`.
  - (c) Shelf holds a PDF row `{ title: 'Careless Love', song_id: 'drv:h', format: 'pdf-upload', pdf_file_id: 'h', default_key: '' }`: the `Careless Love.pdf` group shows `Already in your charts` and `Include this file`; the button reads `Import 2`.
  - (d) The first Title cleared: `Give this file a title` and `Some files need a change or to be left out.`; `Import 3` disabled.
  - (e) Import: heading `Saving to your Google Drive`; `uploadPdf` (spy on the store) called three times in file order with titles `St. Louis Blues`, `After You've Gone`, `Careless Love`, the second with input including `{ composer: 'Turner Layton', writtenFor: 'Bb', key: 'bf' }`; then `3 of 3 saved.`; `Done` calls `onClose`.
  - (f) The store's `uploadPdf` rejects `new DriveError('network', 'x')` once for `After You've Gone`: its group reads `Not saved` and `after_youve_gone_Bb_tenor.pdf: Couldn't reach Google Drive.`; the others `Saved`; its `Try again` makes it `Saved`.
  - (g) With the first upload held pending: `Escape` and a backdrop click do not call `onClose`; `Stop after this file`, then resolve: the first `Saved`, the others `Not saved` with `Stopped before saving.`; `Try the 2 again` saves both; then `Escape` calls `onClose`.
  - (h) `Cancel` in the review calls `onClose`; `uploadPdf` was never called.
  - (i) `instrument={getInstrumentById('trumpet')}`: the `Careless Love.pdf` group's Written for reads `B♭ instruments` with no accessible description.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the file, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: the import list for many PDFs, with every guess marked, and the saving view with progress`.

### Task 9: One file prefilled; the dialogs mounted; dropping PDFs on the page (Web). Tier: Opus

**Files:**
- Modify: `frontend/src/components/PdfDetailsFields.tsx`, `frontend/src/components/AddChartDialog.tsx` (+ `AddChartDialog.test.tsx`), `frontend/src/storage/uploadAfterConnectLogic.ts` (+ `uploadAfterConnectLogic.test.ts`), `frontend/src/App.tsx`
- Create: `frontend/src/components/PdfDetailsFields.test.tsx`, `frontend/src/hooks/usePdfDrop.ts`, `usePdfDrop.test.ts`, `frontend/src/App.importPdfs.test.tsx`

**Interfaces:**
- Consumes: Tasks 6 to 8; `uploadIntentLive`; `useAnyDialogOpen`; `TOAST_DOCK`, `Toast`.
- Produces:

```ts
// PdfDetailsFields props gain
marks?: Partial<Record<DraftField, GuessMark>>;
// AddChartDialog props (Phase 1's, plus)
hostedRows: readonly SongSummary[];
/** A file dropped on the page: the dialog starts with it, as if picked. */
initialFile?: File;
/** Two or more files picked: App closes this dialog and opens the import list with them. */
onPickedMany: (files: File[]) => void;
// storage/uploadAfterConnectLogic.ts
export type PdfDropAction = 'accept' | 'needs-drive' | 'ignore';
export function pdfDropAction(x: { live: boolean; status: ConnectionStatus; dialogOpen: boolean }): PdfDropAction;
// hooks/usePdfDrop.ts
export function usePdfDrop(input: { action: PdfDropAction; onFiles: (files: File[]) => void; onNeedsDrive: () => void }): void;
```

**Rules:**
- `PdfDetailsFields`: a field with a mark gets `bg-accent-tint border-accent` and, under it, `<p id>` with `importSourceLine(mark)` in the accent text colour, referenced by the control's `aria-describedby` (for "written for", the fieldset's). Without marks it renders exactly as Phase 1.
- `AddChartDialog`: the file input gains `multiple`; under it, `import.pickHint`. A change with two or more files calls `onPickedMany(files)` and nothing else. One file: Phase 1's validation; the title is set from `guessFromFileName(file.name).title` unless the person has typed a title; then `readAndGuess(file, { catalog: catalogTitleIndex(hostedRows) })`; when it resolves and the file is still the dialog's file, each guessed field the person has not changed takes the guess and its mark (as `READ` does; Task 6's merge is reused, not copied), and the line `import.fileFacts` (`{file}` the name, `{facts}` `pagesLabel(pages)` and `fileSizeLabel(size)` joined by `, `) shows under the input. A change to a field drops its mark and keeps it from later guesses. `initialFile` is taken on mount as if picked. Add does not wait for the read.
- `pdfDropAction`: `ignore` when not `live` or `dialogOpen`; `accept` when `status === 'connected'`; `needs-drive` when `'disconnected'` or `'error'`; else `ignore`.
- `usePdfDrop`: `dragover` and `drop` listeners on `window`. For an event whose `dataTransfer.types` includes `'Files'`, always `preventDefault()` (the tab never navigates to the file). On `drop`: `accept` calls `onFiles(Array.from(dataTransfer.files))`; `needs-drive` calls `onNeedsDrive()`; `ignore` does nothing. Latest `action` and callbacks through refs; listeners removed on unmount. Other drags untouched.
- **Mount sites, `App.tsx`:**
  - `const [importFiles, setImportFiles] = useState<File[] | null>(null);` and `const [addChartFile, setAddChartFile] = useState<File | null>(null);` beside `showAddChart`. `const closeAddChart = useCallback(() => { setShowAddChart(false); setAddChartFile(null); }, []);`
  - `const uploadLive = uploadIntentLive({ chartOpen, chartLoading: songViewer.isLoadingFromRoute || spinOverlay !== null, editorOpen: isSongwriterEditing });` replaces the inline call in `useUploadPdf`'s `live`, which now passes `uploadLive`.
  - The `AddChartDialog` mount (Phase 1's, near line 1759) becomes `{showAddChart && <AddChartDialog onClose={closeAddChart} onAdded={() => {}} instrument={instrument} takenChartIds={shelfChartIds} hostedRows={hostedRows} initialFile={addChartFile ?? undefined} onPickedMany={(files) => { closeAddChart(); setImportFiles(files); }} />}`. App does nothing else with `onAdded`, as today.
  - Beside it: `{importFiles && <ImportPdfsDialog files={importFiles} instrument={instrument} shelf={catalog} hostedRows={hostedRows} takenChartIds={shelfChartIds} onClose={() => setImportFiles(null)} />}`. `onClose` only unmounts it; Browse already holds what was saved.
  - The device-render notice's `otherDialogOpen` (line ~1277) gains `|| importFiles !== null`.
  - After `const anyDialogOpen = useAnyDialogOpen();` (line ~1059): `usePdfDrop({ action: pdfDropAction({ live: uploadLive, status: storage.status, dialogOpen: anyDialogOpen || showAddChart || importFiles !== null }), onFiles: (files) => { if (files.length === 1) { setAddChartFile(files[0]); setShowAddChart(true); } else if (files.length > 1) setImportFiles(files); }, onNeedsDrive: () => showDropToast() })`, where `showDropToast` sets `dropToast` to `copy.import.dropNeedsDrive` and clears it after 4000 ms (timer cleared on unmount and on a new toast).
  - `{dropToast && !searchToast && !viewerErrorToast && <div className={`${TOAST_DOCK} z-[90]`}><Toast>{dropToast}</Toast></div>}` beside the search toast.

- [ ] **Step 1: Failing tests.**
  - `PdfDetailsFields.test.tsx`: with `marks={{ title: { source: 'pageTop' }, writtenFor: { source: 'fileName' } }}` the Title input has accessible description `Read from the top of page 1` and the "Written for" group `Read from the file name`; Composer has none; with no `marks` no element carries `bg-accent-tint`.
  - `AddChartDialog.test.tsx` (mock `@/services/importGuess`; Phase 1's mocks): (a) picking `'St Louis Blues - G.pdf'` (size 1000) with the read resolving pages 2 and page A's guess: Title `St. Louis Blues` described `Read from the top of page 1`, Composer `W. C. Handy`, Key `G Major` described `Read from the file name`, the line `St Louis Blues - G.pdf · 2 pages, 1 KB`; (b) typing `My Blues` in Title before the read resolves: Title stays `My Blues` with no description, Composer still `W. C. Handy`; (c) changing Composer after the read removes its description; (d) picking two files calls `onPickedMany` with both and never `readAndGuess` or `uploadPdf`; (e) `initialFile` set: the same as (a) with no pick; (f) Add after (a) with `instrument` trumpet calls `uploadPdf('St. Louis Blues', file, expect.objectContaining({ composer: 'W. C. Handy', writtenFor: 'Bb', key: 'f' }))`. Phase 1's cases still pass.
  - `uploadAfterConnectLogic.test.ts`: `pdfDropAction` gives `accept` for live, connected, no dialog; `ignore` for not live, or a dialog open, or `'connecting'`, or `'unconfigured'`; `needs-drive` for `'disconnected'` and `'error'` when live and no dialog.
  - `usePdfDrop.test.ts` (`renderHook`; a `drop` event built with a `dataTransfer` stub `{ types: ['Files'], files: [f1, f2] }`): `accept` calls `onFiles([f1, f2])` and the event is `defaultPrevented`; `ignore` calls nothing and is `defaultPrevented`; `needs-drive` calls `onNeedsDrive`; a `dragover` with `types: ['Files']` is prevented; one with `types: ['text/plain']` is not.
  - `App.importPdfs.test.tsx`, modelled on `App.chordsView.test.tsx` (same mocks; `TopNav` mocked to capture `onUploadPdf`; `AddChartDialog` and `ImportPdfsDialog` mocked to capture props; `useCatalog` giving `catalog` and `hostedRows`; storage `'connected'`; no viewer): calling the captured `onUploadPdf` mounts `AddChartDialog` with `hostedRows` the hook's; its `onPickedMany([f1, f2])` unmounts it and mounts `ImportPdfsDialog` with `files` `[f1, f2]`, `shelf` the catalog, and `hostedRows`; its `onClose` unmounts it. A window `drop` of `[f1, f2]` mounts `ImportPdfsDialog`; of `[f1]` mounts `AddChartDialog` with `initialFile` `f1`. With storage `'disconnected'`, a drop shows `Connect Google Drive first: tap Upload a PDF in the menu bar.` and mounts neither dialog. With a `pdf` viewer open, a drop mounts nothing and shows nothing.
  Run: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Run the six files, `App.chordsView.test.tsx`, `useUploadPdf.test.ts`, then the full gates: PASS.
- [ ] **Step 4: Commit** `Web: Upload a PDF takes many files or a drop on the page, and fills in what it reads from one file`.

### Task 10: End to end (Web). Tier: Sonnet

**Files:**
- Modify: `frontend/e2e/drive-upload.spec.ts`

**Interfaces:**
- Consumes: `IMPORT_FIXTURES` (`../src/test/importPdfFixtures`, imported as `home-narrow.spec.ts` imports from `../src`); the copy, read with `readFileSync` of `src/content/pdfDetails.json` as the file reads `nav.json`; the in-memory seam and `mock.pdf` as the existing tests use them. Files go to `setInputFiles` as `{ name, mimeType: 'application/pdf', buffer: Buffer.from(f.bytes()) }`.

- [ ] **Step 1: Write the tests** in the `Drive storage slice 1 (in-memory seam)` describe:
  - `import two PDFs at once, with details read from the files`: at `/browse`, Upload a PDF, set `PDF file` to `stLouisBlues` and `afterYouveGone`. Heading `Import 2 PDFs`. In group `St Louis Blues - G.pdf`: Title (exact) has value `St. Louis Blues`, Composer `W. C. Handy`. In group `after_youve_gone_Bb_tenor.pdf`: Title `After You've Gone`, Composer `Turner Layton`, Written for has value `Bb`. Click `Import 2`; text `2 of 2 saved.`; click `Done`. Browse shows headings `St. Louis Blues` and `After You've Gone`; the card with the latter contains `Turner Layton` and `B♭ part`.
  - `picking files already held leaves them out`: import `stLouisBlues` and `afterYouveGone` as above; then Upload a PDF again with those two and `wordExport`. Heading `Import 3 PDFs`; group `St Louis Blues - G.pdf` contains `Already in your charts`; the button reads `Import 1`; click it; `1 of 1 saved.`; Done; a heading `Careless Love` is in Browse and there is exactly one heading `St. Louis Blues`.
  - `one title in two pitches, and not twice in one`: upload `mock.pdf` through the one-file dialog with Title `Mock Wave` and "Concert (C)", Add; again with Title `Mock Wave` and "B♭ instruments", Add; Browse has two headings `Mock Wave` (exact); a third with Title `Mock Wave` and "Concert (C)" shows the alert `You already have Mock Wave with this key and written for. Change one of them.` and the dialog stays.
  - The existing tests pass unchanged.
- [ ] **Step 2: Run** `PLAYWRIGHT_PORT=5189 npm --prefix <tree>/frontend run test:e2e -- e2e/drive-upload.spec.ts --project=chromium` (headless, the config's default): PASS.
- [ ] **Step 3: Commit** `Web: e2e for importing many PDFs, the duplicates left out, and one title in two pitches`.

### Task 11: Ship to a draft PR (the controller)

- [ ] The full frontend gates; a whole-branch review (Opus) that reads every mount site in `App.tsx` named in Task 9 and each caller of `dedupeByTitle`, `letterJumpIndex` and `uploadPdf`; one fix wave.
- [ ] Headless on Edge with `PLAYWRIGHT_PORT=5189`: `e2e/drive-upload.spec.ts`, `e2e/home-narrow.spec.ts`, `e2e/home-browse-address.spec.ts`: PASS.
- [ ] Draft PR `Web: import many PDFs at once, with title, composer, key and written for read from each file; one title in two pitches`. Not merged. Its body carries "Decisions made in this plan", "Where the spec, the mocks, the brief and the code disagree", "Two charts with one title, until Phase 3" (its three limits named), and the By eye steps below.

## Not planned, and why

- **Background import** (the mock's "You can keep using MusicForge"). Open question 1.
- **A drop overlay** ("Drop PDFs to import") while files are dragged over the page. The dialog opening is the answer; an overlay over Browse is small and can follow if the drop is not found.
- **Uploading two files at once.** Drive takes them fine, but one at a time keeps the order, the progress count and the failure handling simple, and a phone's upload link is the limit anyway.
- **The catalog's key as a guess** (Decision 6), **clef** beyond what "written for" says (the spec), **OCR and a model** (spec "Later").
- **A PDF beside the person's own score of the same title.** Open question 3.
- **Bookmarks and books** (Phase 4): a PDF with an outline imports as one chart in this phase.
- **Renaming Upload a PDF to Import.** Open question 4.

## By eye, after merge

Each on https://www.musicforge.org, signed in with Google Drive connected, the instrument set to Piano unless the step says otherwise. You need a few PDF charts on the device: lead sheets with the title printed at the top work best.

1. Import many (Mac or PC). Go to https://www.musicforge.org/browse, tap Upload a PDF (the upload icon in the menu bar), and pick three or more PDFs at once. Pass: a list headed "Import 3 PDFs" (or your count) with one row per file, titles filled in, and every filled field tinted with "Read from the file" in the legend. Fail: only one file taken, an empty list, or a row stuck at "Reading…".
2. Guesses on one file. At https://www.musicforge.org/browse, tap Upload a PDF and pick one PDF whose title is printed large at the top. Pass: Title shows the printed title with "Read from the top of page 1" under it. Fail: the file name's spelling with no line under it, or an error.
3. Import and progress. In the list from step 1, tap "Import 3". Pass: "Saving to your Google Drive", rows turning from Waiting to Saving to Saved, "3 of 3 saved.", then Done; the charts are in Browse at https://www.musicforge.org/browse. Fail: a row stuck at Saving, or charts missing from Browse.
4. Already held. At https://www.musicforge.org/browse, Upload a PDF and pick the same files as in step 1 again. Pass: each row says "Already in your charts", is dimmed, and the button reads "Import 0" (disabled). Fail: any row offered for import again.
5. One title in two pitches. At https://www.musicforge.org/browse, Upload a PDF, pick any PDF, Title "Test Two Pitches", Written for "Concert (C)", Add; then again with the same title and "B♭ instruments", Add. Pass: Browse shows two "Test Two Pitches" cards, one labelled "B♭ part". Fail: "You already have…" on the second, or only one card.
6. A catalog title. At https://www.musicforge.org/browse, upload a PDF titled "Autumn Leaves" (a title in the catalog). Pass: Browse shows two "Autumn Leaves" cards, the catalog's with its key button and yours. Fail: only one card.
7. Drag and drop (Mac). Open https://www.musicforge.org/browse in Safari or Chrome, drag two PDFs from Finder onto the page and let go. Pass: the import list opens with both. Fail: the browser shows the PDF in the tab, or nothing happens.
8. iPad. On the iPad in Safari, open https://www.musicforge.org/browse, tap Upload a PDF, tap Choose File, then Browse, tap Select, select two PDFs in Files, tap Open. Pass: the import list with both. Fail: only one file, or the picker does not allow selecting several.
9. A connection lost midway. At https://www.musicforge.org/browse, import five PDFs; right after the first shows Saved, turn Wi-Fi off. Pass: the later rows read "Not saved" with "Couldn't reach Google Drive."; turn Wi-Fi on and tap "Try the 4 again": all Saved. Fail: the import stops at the first failure, or Try again does nothing.
10. The Drive folder. Open https://drive.google.com, then the MusicForge folder. Pass: one PDF file per chart imported in the steps above. Fail: a file missing or saved twice.

## Open questions for Nico

1. **Import in the background**, so the person can browse while a long import saves (the saving mock's line). Recommendation: not in Phase 2; see how long the tester's first real import takes, and add it if it runs past two minutes. It needs a queue that lives above the dialog and a progress mark in the menu bar.
2. **Twenty real file names each from Eric and the tester** (the spec asks). Recommendation: ask now, in one short note each; the fixtures in this plan are invented from the mocks, and their names become added test cases in a small follow-up PR without changing the rules unless they show a pattern the rules miss.
3. **A PDF beside your own score of the same title** (your BarStock "Wave" and a PDF "Wave"): still refused in Phase 2, as the ruling covers two uploaded PDFs. Recommendation: accept it in Phase 3, when the chooser shows both as versions of one song; until then the review says "You have a score called Wave" and the person renames.
4. **Rename "Upload a PDF" to "Import"** (the spec's word and the mock's). Recommendation: at Phase 6, when MusicXML comes in through the same button; renaming now changes a name every e2e and several tests select, for a button that still takes only PDFs.
