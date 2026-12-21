# Contents editor: three UX mocks

2026-12-20. Web only. Mocks only: no production component, logic file or test is changed.

**Decided 2026-12-21 (Nico): Mock A, the songs table beside a page strip.** Mocks B and C are kept here as the record of what was not chosen. Mock A is not built yet. Its new copy (section 4) and the open questions (section 5) are not yet confirmed.

The contents editor is the screen where a person marks where each song starts in a PDF with many songs (`frontend/src/components/ContentsEditorDialog.tsx`, logic in `frontend/src/utils/contentsEditorLogic.ts`, copy in `frontend/src/content/manySongsPdf.json`). It is mounted by `ImportPdfsDialog.tsx` ("Use these songs") and `EditSongsDialog.tsx` ("Save songs").

Files here:

- `mock-a-table.html`, `mock-b-stepper.html`, `mock-c-summary.html`: one static, self-contained file per mock. Open one and pick a state; nothing in it works.
- `screenshots/`: every state of every mock at 390 px and 1280 px, taken headless at 2x.
- `build.mjs` writes the three files from the app's own `tailwind.config.js`, `src/index.css` (so the theme tokens, focus ring and type are the app's) and the app's font. `shots.cjs` takes the screenshots. Both need `npm ci` in `frontend/` first.

## 1. Problems found today

Found by running the editor headless (e2e mode, Chromium) on a nine-page PDF with four guessed songs, at 1280 x 800 and 390 x 844, and by reading the component.

1. **No view of the songs.** At 1280 x 800 the header takes 270 px and the buttons 70 px, leaving a 460 px window onto 5,143 px of list: about one page at a time. The songs are scattered between full-size thumbnails.
2. **A moved song looks deleted.** Changing a start from page 7 to 6 and then tapping another song moves the song to the page 6 row, which is off screen; the page 7 row now reads "A song starts here". Nothing says the song moved. This is the owner's "knocked off the list".
3. **The page box exists only on the open song, and tapping another song swaps which one is open without saying so,** putting the cursor in that song's title. The next number typed goes to a different song.
4. **Side effects are silent.** The move also shortened the song before it (pp. 3–6 became pp. 3–5) and dropped the guess count from 4 to 3. Neither is announced where the person is looking.
5. **A tap on a page picture makes a song.** Tapping the thumbnail of an unmarked page adds an untitled song at once. The done button then goes dead, and the only reason ("Give this song a title") is on that song, which may be off screen.
6. **An open song cannot be closed,** only swapped or removed. Remove acts at once with no undo and sits directly above "Another song starts on this page", the same size.
7. **A left-out song reads like any other while open:** the strike-through shows only when it is closed, and nothing says that giving it another title brings it back.
8. **The wide screen is wasted.** At 1280 px the page number sits in a box 1,130 px wide and the thumbnail is a 360 px column in the middle.
9. **Too many stops and too much repetition.** Each unmarked page has two buttons with the same name, and the guess sentence is repeated under every guessed song; a 400-page PDF is 800 tab stops.
10. **No way to reach a song by its title.** "Go to page" takes a page number and acts only on Enter; with 246 songs, finding one means scrolling past every thumbnail.

Today, 1280 px, after the page change in problem 2 (Lush Life is no longer in view), and 390 px with a song open:

<img src="screenshots/today-1280-after-page-change.png" width="600" alt="Today's editor at 1280 px after a start page was changed"> <img src="screenshots/today-390-open-song.png" width="240" alt="Today's editor at 390 px with a song open">

## 2. The three mocks

All three keep the full-screen dialog, the heading, the count, left-out and guess lines, "Clear the guesses", the left-out note and strike-through, and the Cancel and done buttons. All controls are real buttons and fields, at least 44 px in both directions (measured in every state at both widths). In none of them does a page picture act when tapped, and nothing opens or moves unless the person presses something.

### Mock A: a songs table beside a page strip

File: `mock-a-table.html`

**Five guessed songs**

<img src="screenshots/mock-a-table-five-guessed-390.png" width="240" alt="Five guessed songs, 390 px wide"> <img src="screenshots/mock-a-table-five-guessed-1280.png" width="600" alt="Five guessed songs, 1280 px wide">

**One song being edited**

<img src="screenshots/mock-a-table-editing-390.png" width="240" alt="One song being edited, 390 px wide"> <img src="screenshots/mock-a-table-editing-1280.png" width="600" alt="One song being edited, 1280 px wide">

**One song left out: the catalog has it**

<img src="screenshots/mock-a-table-left-out-390.png" width="240" alt="One song left out: the catalog has it, 390 px wide"> <img src="screenshots/mock-a-table-left-out-1280.png" width="600" alt="One song left out: the catalog has it, 1280 px wide">

**A 246-song PDF**

<img src="screenshots/mock-a-table-many-390.png" width="240" alt="A 246-song PDF, 390 px wide"> <img src="screenshots/mock-a-table-many-1280.png" width="600" alt="A 246-song PDF, 1280 px wide">

**Every song left out**

<img src="screenshots/mock-a-table-all-left-out-390.png" width="240" alt="Every song left out, 390 px wide"> <img src="screenshots/mock-a-table-all-left-out-1280.png" width="600" alt="Every song left out, 1280 px wide">


**What it fixes, costs and breaks.** Every song is one row that always shows its own title, its own "From page" box and its "To page", so a page number can only go to the song it sits beside and there is no open song to swap (problems 1, 3, 9, 10). A start moved from 7 to 6 stays in the same row, and the row above shows its new last page next to it (2, 4); a row changes place only when its start passes another song's start. Page pictures are a strip on the right from 1024 px, and on a phone three pages around the start open under a row when its button is pressed; the pictures never act when tapped, and a new song is added from the bottom row or from "A song starts here" under an unmarked page (5). The done button says how many songs need a fix and "Show it" goes to the first (5). **Cost against the reducer:** small. `SET_TITLE`, `SET_PAGE`, `REMOVE` and `ADD_ON_PAGE` already work by key; `OPEN` and `CLOSE` become "whose pages are shown" (`CLOSE` exists and is never sent today); `TAP_PAGE` is no longer sent; the single page draft still works because only one box has focus. The add row needs either two dispatches or one new action that carries a title. The component is rewritten (rows, strip, filter); the thumbnail drawing and near-viewport code are reused. **Cost in tests:** `contentsEditorLogic.test.ts` stands; `ContentsEditorDialog.test.tsx`, the three `contents-editor-*.spec.ts` files and the `EditSongsDialog` tests that drive the real editor find songs by "A song starts on page N" and by the closed song's button name, and all of those locators change. **In the two parents:** nothing breaks; the props, `notice`, `busy` and `onDone` are unchanged. The hint line changes, and one e2e spec finds the dialog by the hint. **Weak points:** a long title scrolls inside its field on a phone (about 190 px); three tab stops per song; the phone header is still tall with today's status lines.

### Mock B: a stepper, one song at a time

File: `mock-b-stepper.html`

**Five guessed songs**

<img src="screenshots/mock-b-stepper-five-guessed-390.png" width="240" alt="Five guessed songs, 390 px wide"> <img src="screenshots/mock-b-stepper-five-guessed-1280.png" width="600" alt="Five guessed songs, 1280 px wide">

**One song being edited**

<img src="screenshots/mock-b-stepper-editing-390.png" width="240" alt="One song being edited, 390 px wide"> <img src="screenshots/mock-b-stepper-editing-1280.png" width="600" alt="One song being edited, 1280 px wide">

**One song left out: the catalog has it**

<img src="screenshots/mock-b-stepper-left-out-390.png" width="240" alt="One song left out: the catalog has it, 390 px wide"> <img src="screenshots/mock-b-stepper-left-out-1280.png" width="600" alt="One song left out: the catalog has it, 1280 px wide">

**A 246-song PDF**

<img src="screenshots/mock-b-stepper-many-390.png" width="240" alt="A 246-song PDF, 390 px wide"> <img src="screenshots/mock-b-stepper-many-1280.png" width="600" alt="A 246-song PDF, 1280 px wide">

**Every song left out**

<img src="screenshots/mock-b-stepper-all-left-out-390.png" width="240" alt="Every song left out, 390 px wide"> <img src="screenshots/mock-b-stepper-all-left-out-1280.png" width="600" alt="Every song left out, 1280 px wide">


**What it fixes, costs and breaks.** One song is on screen at a time, named "Song 3 of 5", with the page before it and its first page side by side, so it is plain which song a page number belongs to and where the song before it ends (2, 3, 4). Moving between songs is only by "Previous song", "Next song" or the list of all songs; on a phone the list and the song are separate screens, from 1024 px they sit side by side (1, 8). **Cost against the reducer:** medium. `openKey` becomes the current step and `CLOSE` goes back to the list, but previous and next come from the order of the marks, and `SET_PAGE` re-sorts them, so "Song 3 of 5" can change under the person unless the view pins it. A new song must ask for its page first. The component is two views plus larger page pictures; it is the most new code of the three, with the same test and e2e rewrites as A. **In the two parents:** the phone shows two rows of buttons at the bottom (previous and next, then Cancel and done), and it is not obvious which one finishes. In `EditSongsDialog` the save can be followed by the "Setlist lines that open this PDF as one chart" step, so a stepper leads into another step, and "Back to the songs" has to choose between the list and the last song. `ImportPdfsDialog` is unaffected. **Weak points:** it suits checking guesses and suits nothing else; a 246-song PDF is 245 presses of "Next song" unless the person works from the list, and then the list is doing the work that the table in A does with one screen fewer.

### Mock C: today's page list with a song summary

File: `mock-c-summary.html`

**Five guessed songs**

<img src="screenshots/mock-c-summary-five-guessed-390.png" width="240" alt="Five guessed songs, 390 px wide"> <img src="screenshots/mock-c-summary-five-guessed-1280.png" width="600" alt="Five guessed songs, 1280 px wide">

**One song being edited**

<img src="screenshots/mock-c-summary-editing-390.png" width="240" alt="One song being edited, 390 px wide"> <img src="screenshots/mock-c-summary-editing-1280.png" width="600" alt="One song being edited, 1280 px wide">

**One song left out: the catalog has it**

<img src="screenshots/mock-c-summary-left-out-390.png" width="240" alt="One song left out: the catalog has it, 390 px wide"> <img src="screenshots/mock-c-summary-left-out-1280.png" width="600" alt="One song left out: the catalog has it, 1280 px wide">

**A 246-song PDF**

<img src="screenshots/mock-c-summary-many-390.png" width="240" alt="A 246-song PDF, 390 px wide"> <img src="screenshots/mock-c-summary-many-1280.png" width="600" alt="A 246-song PDF, 1280 px wide">

**Every song left out**

<img src="screenshots/mock-c-summary-all-left-out-390.png" width="240" alt="Every song left out, 390 px wide"> <img src="screenshots/mock-c-summary-all-left-out-1280.png" width="600" alt="Every song left out, 1280 px wide">


**What it fixes, costs and breaks.** Today's page-by-page list stays, with small pictures beside the page label (a nine-page PDF is about a third as long) and a summary of every song and its pages: a column on the left from 1024 px, and on a phone a panel behind "Show the songs" (1, 8, 10). A song row in the summary scrolls to the song; it does not open it. The open song gains "Close this song", page buttons, and a line that says what a move did ("Corcovado now starts on page 6. Blue Bossa is now pp. 3–5."), and the list follows the song when it moves (2, 4, 6). Page pictures no longer act when tapped (5). **Cost against the reducer:** none; every action exists, `CLOSE` included. The summary is a new small component over `editorSongs` and `editorNotes`; `thumbBox` and its test change for the smaller picture. Most unit and e2e locators survive, because the rows and the song blocks keep their names. **In the two parents:** nothing breaks. **Weak points:** it softens the owner's problem without removing its cause. The page box is still only on the open song, tapping another song still swaps which is open, and a moved song still changes rows. On a phone the summary is not always visible: it is one press away, and for a long PDF it covers the pages while open.

## 3. Recommendation: Mock A (chosen 2026-12-21)

The owner's task was about songs ("change this song's page, then tap that song") and today's screen is organised by pages; that mismatch is the cause of problems 1 to 4. A is the only mock that removes the cause: each song has a fixed row with its own page box, so there is no open song to swap and nothing jumps when a page changes. It also scales best to 246 songs (one filter, one list, about 60 px a row), and the reducer already supports it. C is the cheapest and worth taking only if a rewrite of the component is not wanted now; B costs the most and reads worst in `EditSongsDialog`.

## 4. New copy, for the owner to confirm

Every existing line is kept as written where it is used. New lines, by mock:

| Line | A | B | C |
| --- | --- | --- | --- |
| Hint: "Check each title and the page it starts on. A song runs to the page before the next one starts." | x | | |
| Hint: "Check the songs one at a time. A song runs to the page before the next one starts." | | x | |
| "Find a song" (filter field) | x | x | x |
| "Guess" (short tag on a song row; the full guess sentence stays on the open song) | x | x | x |
| "One page earlier" / "One page later" (in C the buttons show − and + and carry these names) | x | x | x |
| "Add a song" | x | x | |
| "1 song needs a fix before you can save." / "{count} songs need a fix before you can save." and "Show it" | x | x | x |
| "Pages" (row button), named "Show the pages of {title}" / "Hide the pages of {title}" | x | | |
| "Page where {title} starts" (name of a row's page box) | x | | |
| "Title of the new song", "Page" (the add row's field name and placeholder) | x | | |
| "Song {n} of {count}", "All songs", "Previous song", "Next song", "Go to the next guess" | | x | |
| "Show the songs" / "Hide the songs" | | | x |
| "Close this song" | | | x |
| "{title} now starts on page {page}. {before} is now {pages}." | | | x |

Existing lines reused in a new place: "Title", "From page", "To page" (`entryColumns`) as A's column heads and B's field label.

Existing lines a mock no longer shows: "Go to page" (A and B: the filter and the strip replace it); "Tap the page where a song starts…" (A and B: replaced by the hints above); "A song starts here" (B: replaced by "Add a song").

## 5. Open questions

1. In A, when a start passes another song's start the row must change place. The mock assumes it moves with the cursor and a status line says so; it is not drawn.
2. The status lines in the header (count, left out, guesses) take four lines on a phone for a large PDF in every mock, as today. Letting them scroll away with the list would give the list more room; not drawn.
3. No mock adds a way to end a song before the next one starts, or to bring back a left-out song other than by giving it another title. Both are outside "mocks of this screen" and would be new behaviour.
