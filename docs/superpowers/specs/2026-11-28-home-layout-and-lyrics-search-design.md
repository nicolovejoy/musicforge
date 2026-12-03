# Home's layout, and search by lyrics (#1019)

**Web.** Ruled by Nico 2026-11-28 on the mock at https://claude.ai/artifact/2BvaN1Eng1uS8rkxBydBkS ("looks great"; its widths are indicative, not binding). Two PRs: the layout (A to G, plan `docs/superpowers/plans/2026-11-28-home-layout.md`) and search by lyrics (H, plan `docs/superpowers/plans/2026-11-28-lyrics-search.md`). The layout does not wait on the lyrics.

## Where this sits in the merge

The plan of record is `docs/superpowers/specs/2026-11-27-home-browse-merge-design.md`. Its Phase 5 was "words and docs" (`features.json`, help text, the drafts that name Browse, `docs/architecture.md`, closing #1019). This layout comes first and takes the Phase 5 slot: it moves Spin, the search box and Upload a PDF, and the words Phase 5 would rewrite ("Upload a PDF" under the Browse bar, "Spin" in the section) move with it. The old Phase 5 becomes **Phase 6, words and docs**, unchanged in scope, run after this layout lands, and it also covers what this spec leaves in "Seen, not fixed". Search by lyrics is its own PR stacked on Phase 5; Phase 6 may land before or after it.

## What was ruled (Nico, 2026-11-28)

- **A.** Wide Home (1024 px and up): the catalog pane gets less room, the launcher more. The search box moves from the launcher to the top of the catalog pane (right). The catalog list drops from three columns to two; the freed width goes to the left pane.
- **B.** The left pane holds recents ("Pick up where you left off") as a grid, not a sideways scroller, about eight in view on wide, with no horizontal scrollbar; then setlists; then Bands as one small line (names plus a manage link), not cards and not the big "Start or join a band" button.
- **C.** Recent cards are compact: title, composer, key. The tempo and style line ("118 · Medium") is dropped.
- **D.** The search box's placeholder becomes "Search for a song" (was "Play something…"). Reader-facing text lives in content files.
- **E.** Spin is always beside the search box, at every width: not inside the folded Browse bar on narrow, not in a separate row on wide.
- **F.** Upload a PDF leaves the catalog controls and becomes a small icon button in the top menu bar, on every page, always there. Same behaviour as Phase 4: without Drive the tap connects Drive first; hidden only in an `'unconfigured'` build. Its accessible name stays "Upload a PDF".
- **G.** Under 1024 px: the search box stays at the top of the page, the catalog stays folded behind its "Browse all N songs A–Z" bar, and typing shows the filtered list under the box, as today. Recents: a grid of three across on iPad portrait, rows on a phone.
- **H.** New: search by lyrics. Typing matches titles first; songs whose lyrics match come second, in their own labelled group ("In the lyrics"), each with the matching snippet. Lyric matches show only when fewer than three titles match. Motive: Nico often forgets a title but remembers a line.

## The layout at each width

Numbers are what the code gives, checked against Tailwind's default `container` (no `container` config in `frontend/tailwind.config.js`: max width 640, 768, 1024, 1280, 1536 at `sm` to `2xl`), App's `<main className="relative container mx-auto px-4 …">` (`App.tsx:1327`) and the catalog list's grid, `repeat(auto-fill,minmax(16rem,1fr)) gap-2` (`SongList.tsx:77`) inside the pane's `pr-8` scroll box (`CatalogSection.tsx:250`). Two list columns need 2 × 256 + 8 = 520 px of list, so 552 px of pane; three need 816.

### Wide (1024 px and up)

- **Frame.** Two columns: the launcher `minmax(0,1fr)` on the left, the catalog a fixed **560 px** on the right, 24 px apart. Rows: the right column is the hero (eyebrow, box, Spin) over the catalog pane; the left column spans both rows and scrolls on its own, as today.
- **Width.** Wide Home's `<main>` lifts the container cap to `max-w-[1440px]`. Today the container caps the page at 1024 px from 1024 to 1279 px of screen, so an iPad in landscape (1180) gets the same 992 px of content as a 1024 window. With the cap lifted, content is `min(screen, 1440) − 32`.
- **What that gives** (launcher / catalog, in px):
  1. 1024 window: 408 / 560 (today 400 / 568).
  2. 1180, iPad landscape: 564 / 560 (today 400 / 568).
  3. 1280: 664 / 560 (today 400 / 824).
  4. 1440 and wider: 824 / 560 (today 400 / 824 at 1440).
- **The list** is two columns at every wide width (528 px of list in the pane). Today it is two at 1024 to 1279 and three from 1280; A's "three to two" is the 1280-and-up case. A fixed 560 is chosen over a share of the width because a share would cross 816 px (three columns) again on a 1920 screen.
- **Right column, top to bottom:** the eyebrow ("N songs in your catalog"), the box with Spin beside it, then the catalog's controls (Show, Sort, "New setlist from these N songs"), then the list and its A–Z rail, which scroll in the pane as today.
- **Left column:** the live Groove Sync rows (when any), recents, setlists, the Bands line, the what's-new line. Its first block has no top margin, so the recents heading sits level with the eyebrow on the right.
- **Recents:** two across, eight at most (four rows, about 280 px), no sideways scroll. At 408 px each card is 198 px wide; titles truncate to one line.
- **Setlists:** as many 12rem columns as fit (two at 408 and 564, three at 664, four at 824; Home shows four setlists at most, `RECENT_SETLIST_LIMIT`).

### Under 1024 px

- Unchanged order and fold: the eyebrow, the box with Spin beside it, recents, setlists, the Bands line, the what's-new line, then the Browse section's bar. Folded, the bar is all the section draws (Spin and Upload a PDF no longer sit under it). Unfolded, the pinned controls are Show, Sort and the New setlist offer, with the rail under them. Typing hides recents, setlists and bands and shows the list under the box; Spin stays beside the box while typing.
- **Recents:** 640 px and up (iPad portrait 820, iPad mini 744, a phone on its side), three across, nine at most. Under 640 px (phones), one card per row, five at most.
- **Spin:** the dice and the word from 640 px; under 640 px the dice alone, named "Spin" for a screen reader, so the box keeps room for its placeholder (at 390 the box is about 292 px wide and "Search for a song" needs about 190 px of it at 22 px type; with the word, about 258 px and the placeholder clips).

### The menu bar, every page

- Upload a PDF is an icon button after the tabs, outside `<nav>` (an action, not a place), before the Groove Sync Return pill. It has the tabs' 44 px tap height, an idle tab's colours and a 1 px border to set it apart from them. Its `title` is today's description (connected, or "Connect Google Drive, then…"). It shows wherever the menu bar shows: every route but the open viewers and the SongForge editor, which hide the bar (`App.tsx:1301`).
- At 375 px the five tabs left 34 px free when Browse went (one tab and its gap); the icon takes that back, so the row is as full as it was with six tabs, which `nav-phone-width.spec.ts` passed at 375 and 390 with Band QR and with the Return pill. The mock's two-row phone nav is not taken.
- A connect that fails before reaching Google (offline) shows its line as a dismissible alert at the top of the page, the same shape as the Drive connection banner, since a line under a menu-bar icon has nowhere to sit.

## What changes for the e2e specs

- `home-wide.spec.ts`: Spin and Upload are no longer in the Catalog region; Spin sits beside the box at the top of the right column, Upload in the header. New: the catalog column is 560 px and the list two columns; recents two across, eight at most, nothing to scroll sideways; the recents heading level with the eyebrow. The rotation test (820 to 1180 and back keeps the box's text and focus) must pass unedited: the box keeps one DOM node across the switch.
- `home-narrow.spec.ts`: the folded section is the bar alone; Spin beside the box at 390 (dice alone) and 820 (with the word), and still there while typing; Upload in the header. New: recents rows at 390 (five at most), three across at 820 (nine at most); the placeholder.
- `drive-upload.spec.ts`: Upload is found in the header. The 375 px test that pinned a visible text label (`:72-86`, "the regression is the text being hidden on touch screens") is reversed by F: it now pins the name, the 44 px target and the button inside the screen. New: Upload on Setlists connects and opens the dialog there; a return from Google on `/setlists` opens the dialog on Setlists; a connect that fails shows the alert and its dismiss.
- `nav-phone-width.spec.ts` and its harness (`frontend/src/e2e/TopNavHarness.tsx`): the harness passes `onUploadPdf` in every state, as production does, so every state is measured with the icon.
- `home-launcher.spec.ts`: the 390 px nav check also finds Upload inside the screen.
- Unchanged and expected to pass: `home-browse-address.spec.ts`, `drive-reconnect.spec.ts` (its `getByRole('button', { name: /Upload a PDF/ })` is page-wide), `nav-focus-ring.spec.ts` (Upload follows the tabs), `readability-sweep.spec.ts`, `studio-ground.spec.ts`, `setlist-row-layout.spec.ts` (a setlist's own Spin).

## What is deleted

- `CatalogSection`: Spin and Upload a PDF (the `actions` row), the upload alert, and the props `onSpin`, `onUploadPdf`, `uploadNeedsDrive`, `uploadFailed` and `folded` (Home no longer mounts the section's body while folded: the bar is all there is).
- `HomePage`: `tempoLine`, the sideways recents rail (`snap-x`, `overflow-x-auto`, the 246 px cards), the band cards, the footer's "Start or join a band" pill.
- `homeLogic.ts`: `formatRecentTime` and its tests (only the tempo line used it).
- `home.json`: the four `catalog.upload*` strings (moved to `content/nav.json`).
- e2e assertions that pinned Spin and Upload inside the Catalog region, and the word "Spin" at phone width.

## Search by lyrics

### What exists (measured 2026-11-28)

- **The corpus.** `tools/export_lyric_corpus.py` builds `song-corpus.json` from `catalog.db` and the Core files in Eric's catalog workflow (`update-catalog.yml:98`) and uploads it to `s3://musicforge-pdfs/song-corpus.json` (`:138`). Records: `songID`, `title`, `composer`, `defaultKey`, `tempo_bpm`, `hasLyrics`, `firstLines` (12 normalized words) and `fullLyrics` (readable lines). BarStock charts in Firestore get the same schema in `song-corpus-barstock.json`, written by the backend after each publish (`barstock_corpus.py`). Both exist for split-recording.
- **Run here** on the laptop's `catalog.db` (2026-11-15) and the submodule's Cores: 846 songs, 614 with lyric text (626 flagged `hasLyrics`; the 12 others hide their words in blocks the extractor does not read, such as the gendered `#(if …)` form). 571 KB as written, 159 KB gzipped; the lyrics alone, minified, 361 KB and 120 KB gzipped. Median 457 characters of lyrics a song, longest 2,123. Five rows have no `songID` and four share one.
- **Languages.** A Core with several lyric languages comes out joined: Água de Beber's text is the English, then the French, then the rest. LilyPond leftovers stay in the text (`~_` elision ties, verse numbers like "1 2."), fine for fuzzy matching, not for a snippet.
- **Can a browser reach it?** Not that file: `musicforge-pdfs` is private (`tools/infra/aws-bundles-bucket.sh:10`, "musicforge-pdfs itself is not changed and stays private"); the app reads its PDFs through signed URLs, and that route is on the Fly server being retired. But the browser already holds the words another way: the device library (on for every signed-in account, #1040) fetches every Core from the public bucket `musicforge-bundles` (`coreUrl`, `frontend/src/utils/deviceLibraryLogic.ts:51`) and keeps its text in the per-account score mirror in IndexedDB (`MirroredScore.text`, key `rel:<chartId>`; `frontend/src/storage/scoreMirrorLogic.ts:6-15`). Drive-held charts sit in the same mirror (`drv:<fileId>`, `form: 'lilypond' | 'barstock'`).

### The design

1. **Where the index lives: built on the device from the mirror, not fetched.** On the first keystroke that can show lyric matches, Home reads the mirror's release scores (`rel:`), pulls the words out of each Core with a TypeScript port of `extract_lyrics`, and holds a folded index in memory for the session, rebuilt when the mirror's release heads change (the library pass adds or replaces a Core). Nothing new is served or stored by us. It works offline from the first fill, since the mirror is IndexedDB. Rejected: fetching `song-corpus.json` (private bucket, and the signing route is leaving with Fly); a new public lyric file in `musicforge-bundles` from Eric's workflow (a new artifact in his workflow, one file of every lyric that is easy to lift, and freshness tied to a workflow run); lyric text on the catalog rows in Firestore (every account downloads 360 KB more on every catalog load). The cost: an account without the mirror (the render switch off, as on the server-path smoke account, or the remote off switch) gets titles only, quietly. For Nico 2.
2. **When the index is built:** lazily, on the first query long enough to search lyrics, so a Home that is never typed in costs nothing. The first task measures the build over all 846 Cores in headless Edge and WebKit; if it runs over 1.5 s on the laptop's WebKit, the words pulled from each Core are cached in IndexedDB by the Core's sha256, so each Core is read once per version.
3. **What counts as "fewer than three titles":** the rows the title list draws (the existing title-or-composer filter after `dedupeByTitle`), so the rule matches what the person sees.
4. **Minimum query:** four characters after folding. Shorter queries match nearly every lyric and almost always match three titles anyway.
5. **Matching:** the folded query must appear in the folded lyrics starting at a word, so "stree" finds "street" and "eet" does not. A phrase, in order; no fuzzy matching in this PR. Ranking: a match in the song's first lyric line first, then title order. Ten songs at most. A song already in the title list is not repeated in the lyrics group.
6. **Folding:** `normalizeForSearch` (quote look-alikes, diacritics, case; `frontend/src/utils/textNormalize.ts`), then apostrophes dropped ("ain't" and "aint" meet), every other character that is not a letter or digit to a space, spaces collapsed. The extractor also turns LilyPond's `~_`, `~` and `_` into spaces, so "que~_o" reads "que o".
7. **Language:** every language a Core carries is indexed; the snippet shows the line that matched, in its language. A person may remember the Portuguese line. No language filter.
8. **The snippet:** the matched words and a few around them, at most ten words in all, cut at word edges with an ellipsis, the match marked. One snippet a song.
9. **Enter:** opens the first song shown, as rule 4 of the merge spec says; with no title row, that is the first lyric match. For Nico 4.
10. **User-held charts:** Drive-held LilyPond and BarStock charts are in the mirror and could be indexed the same way, but a person's own LilyPond need not follow Eric's lyric variable names, and BarStock lyric lines need the BarStock parser; this PR indexes Eric's Cores only. Hosted BarStock charts (Firestore `publishedSongs`) are not on the device until opened: the catalog rows carry no chart text. Uploaded PDFs have no text: never. For Nico 5.
11. **Lyrics on screen.** In-copyright lyrics would now be searchable and shown as snippets. The words already reach the device (the Cores in the public bucket, the drawn charts), but search over them and fragments shown out of the chart are new. For Nico 1.

## Not in scope

- What a catalog row shows (unchanged since the merge spec).
- Phase 6's words: `features.json`, `disconnectConfirmLogic.ts:3` ("…nothing will disappear from Browse"), `manifest.json`'s description, `docs/architecture.md`, `docs/technical-reference.md`.
- Moving Home's other inline strings ("Pick up where you left off", "Setlists", "All setlists", "History", the eyebrow) into `home.json`: seen, left for Phase 6.

## For Nico

1. **Lyric text in search, for you and Eric.** The index is built on each signed-in device from the Cores the device library already downloads, so no new file holds the lyrics; what is new is searching them and showing a fragment out of the chart. Recommendation: snippets of at most ten words around the match, one a song, ten songs at most, signed-in only (the mirror exists only for a signed-in account), and Eric says yes before the lyrics PR merges.
2. **Accounts without the device library get titles only.** The index comes from the mirror, which exists only while the render switch is on. Recommendation: accept it; the switch is on for every account but the server-path smoke account, and the alternative is a new public file of every lyric.
3. **Spin as a bare dice under 640 px.** The approved mock draws it that way on the phone; Phase 3 had kept the word at every width ("a bare dice square says nothing on a phone"). Without the word the placeholder fits at 390. Recommendation: the dice alone, named "Spin" for a screen reader, with its tooltip.
4. **Enter with no title match opens the first lyric match.** Rule 4 of the merge spec says Enter opens the first song shown. Recommendation: yes; the snippet is on screen, so the person sees what Enter opens.
5. **Which charts lyrics search covers.** Recommendation: Eric's Cores in this PR; Drive-held LilyPond and BarStock charts as a follow-up once the Cores version is in use; uploaded PDFs never.

## By eye, on the preview host (Nico)

- iPad landscape in Safari: the box and Spin over the catalog, two columns of songs, eight recents in two columns, setlists, the Bands line.
- iPad portrait: recents three across; the folded bar alone under the Bands line.
- A phone: recents as rows; the dice beside the box; the upload icon in the menu bar, with Band QR or the Return pill too.
- A desktop window either side of 1024 px and at 1440.
