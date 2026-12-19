# Contents editor filled from a printed table of contents (Web), PR 1 of 2

Ruled 2026-12-19. A PDF with many songs that prints its own table of contents (a name, dot leaders, a page number)
fills the contents editor from that table. Today only the text guesser fills it, and it needs a title-sized line on
each song's first page: a book of chord charts with body-sized titles gets a third of its songs. PR 2 (not in this
plan) leaves out songs the catalog already has.

There is no separate spec: this plan is the authority.

## Global Constraints

- Web only, all under `frontend/`. No backend change.
- Pure logic lives in `*Logic.ts` with a `*.test.ts` beside it; components and hooks are thin shells.
- Reader-facing text lives in `frontend/src/content/manySongsPdf.json`, never in a component.
- The table is all or nothing: when it is not accepted, the text guesser's result stands exactly as today. Every
  existing test of the guesser and of the editor keeps passing unchanged, except where a task says a signature changes.
- A table start is a guess like any other: the mark carries `guessed: true`, "Clear the guesses" removes it, and
  the title is the table's name as printed (whitespace collapsed), never rewritten.
- Test fixtures are small and synthetic, with invented song titles. No text of any real songbook enters the repo.
- No `cd` in Bash. Use absolute paths, `git -C <worktree>`, `npm --prefix <worktree>/frontend test -- <file>`,
  `npm --prefix <worktree>/frontend run lint`, `npm --prefix <worktree>/frontend run build` (it runs `tsc -b`).
- Use the Read, Grep, Glob and Edit tools for files; Bash only for npm and git.
- Never use port 5173. An e2e run sets `PLAYWRIGHT_PORT=5181`, headless (never `--headed`, `--debug`, `--ui`).
- Commit on the branch `web/contents-from-printed-toc` only. Never push, never touch `main`.

## Task 1: parse the printed table (pure)

Create `frontend/src/utils/printedTocLogic.ts` and `printedTocLogic.test.ts`.

Input is `PageLine[]` per page, as `pageLines()` of `pageTextGuessLogic.ts` returns them. `pageLines` starts a new
line at a wide gap on one baseline, so a table row arrives as two or three `PageLine`s (name, leaders, number): rows
are rebuilt first.

```ts
export interface TocEntry { name: string; printedPage: number }
export interface PrintedToc { entries: TocEntry[]; firstPage: number; lastPage: number } // 1-based pages of the table itself

export const TOC_SEARCH_PAGES = 12;   // the table starts on one of these pages
export const TOC_KEEP_PAGES = 24;     // pages whose full lines the reader keeps; the table ends within them
export const TOC_MIN_ROWS = 5;        // parsed rows for a page to count as a table page
export const TOC_ROW_SHARE = 0.5;     // of a page's rows holding three letters, the share that must parse

/** Lines on one baseline (|top difference| <= 0.3 x the larger size) joined left to right with one space; rows top down. */
export function tocRows(lines: readonly PageLine[]): string[];
/** "12. Name . . . . 45", "Name......45", "Name … 45": optional item number, name, three or more leader marks
 *  (. · …, spaces between allowed), a page number of 1 to 4 digits ending the row. Null for anything else. */
export function parseTocRow(row: string): TocEntry | null;
/** The entries of one page, and whether it is a table page (TOC_MIN_ROWS and TOC_ROW_SHARE). */
export function tocPage(lines: readonly PageLine[]): { entries: TocEntry[]; isToc: boolean };
/** `pages[i]` is page i + 1. The table is the first run of consecutive table pages that starts within
 *  TOC_SEARCH_PAGES; its entries in order. Null when there is none. An entry naming the table itself
 *  ("Table of Contents", "Contents", "Index", compared lower-cased and trimmed) is dropped. */
export function readPrintedToc(pages: readonly (readonly PageLine[])[]): PrintedToc | null;
```

Rules: the name has its whitespace collapsed and is non-empty with at least one letter; the item number ("12. ")
is not part of the name; a name may itself contain dots, digits, dashes and parentheses ("A-11 - D Chords",
"Song - G to A (Capo 2)"); a row with fewer than three leader marks is not an entry; a non-table page ends the run.

Tests cover: each row shape above; a row split across three `PageLine`s on one baseline; a page of lyrics is not a
table page; a table over three pages followed by a song page; a table that starts on page 3; no table; the dropped
"Table of Contents" entry; entries with and without item numbers mixed.

## Task 2: printed page numbers to PDF pages (pure)

Add to `printedTocLogic.ts` (tests in the same test file). Export `normTitle` from `songStartGuessLogic.ts` for it.

```ts
export const TOC_MAX_OFFSET = 30;
export const TOC_MIN_CONFIRMED = 5;
export const TOC_CONFIRMED_SHARE = 0.6;

/** Whether one of the page's top lines is the entry's name or its first words: with both through normTitle, the
 *  line (3 characters or more) equals the name, or the name starts with the line plus a space, or the line starts
 *  with the name plus a space. */
export function pageNamesEntry(page: PageTitleSummary, name: string): boolean;
/** The song starts a printed table gives, or null when the table cannot be trusted. `pages[i]` is page i + 1 (the
 *  pages read; the PDF may have more). For each offset from -TOC_MAX_OFFSET to +TOC_MAX_OFFSET, count the entries
 *  whose page (printedPage + offset) was read and names the entry (pageNamesEntry). The best count wins, a tie going
 *  to the offset nearest zero, then the positive one. Within a run of adjacent offsets tied at the best count, the
 *  lowest wins, so a song whose second page repeats its title starts on its first. Accepted when the best count is at least TOC_MIN_CONFIRMED and
 *  at least TOC_CONFIRMED_SHARE of the entries whose page at that offset was read. */
export function startsFromPrintedToc(toc: PrintedToc, pages: readonly PageTitleSummary[], numPages: number): SongStartGuess[] | null;
```

Accepted, it returns every entry (confirmed or not) as `{ page: printedPage + offset, title: name }`, ascending by
page, leaving out: a page outside 1..numPages; a page inside the table's own pages (firstPage..lastPage); a second
entry on a page another entry already has (the one the page names stays, else the first in table order). Fewer than two starts left is null.

Tests cover: offset 0; a book with four unnumbered front pages (offset 4); a negative offset; a table whose names
match no pages (null); exactly at and just under each threshold; a page title that is the name's first words
("A-11" against "A-11 - D Chords"); curly against straight apostrophes; two entries on one page; an entry past the
last page; pages read short of the PDF's end (entries beyond are returned unconfirmed and not counted in the share).

## Task 3: the reader keeps the first pages' lines and prefers the table

Modify `frontend/src/services/pdfSongStartsReading.ts` and its test, and `frontend/src/hooks/useSongStartGuesses.ts`
and its test if it has one.

- `SongStartsRead` gains `firstLines: PageLine[][]`: `pageLines(text.items)` of pages 1..TOC_KEEP_PAGES, whole (not
  cut to the top quarter, not truncated); an unreadable page gives `[]`. Every later page keeps only its summary, as today.
- `readSongStartGuesses` returns `SongStartsFound`:

```ts
export type SongStartsSource = 'contents' | 'pageText';
export interface SongStartsFound { starts: SongStartGuess[]; from: SongStartsSource }
```

  It reads once, then: `readPrintedToc(firstLines)`; if there is a table and `startsFromPrintedToc` accepts it,
  `{ starts, from: 'contents' }`; otherwise `{ starts: guessSongStarts(pages), from: 'pageText' }`. A scan, no text
  or a cancelled read is `{ starts: [], from: 'pageText' }`. It still never rejects, and the budget and cancel
  behaviour are unchanged.
- `useSongStartGuesses` passes the whole `SongStartsFound` to `onGuesses` (still not called for no starts). Its one
  caller, `ContentsEditorDialog.tsx`, is updated only as far as needed to compile and behave as before (it passes
  `found.starts` on); the editor's use of `from` is Task 4.

Tests cover: a source with a table and matching pages gives `from: 'contents'` with every entry; the same pages
with the table page removed give the guesser's result; a table that is refused falls back; a read cut by the
budget before the table's songs still falls back or accepts by Task 2's rule; cancel returns no starts.

## Task 4: the editor says where the songs came from

Modify `frontend/src/utils/contentsEditorLogic.ts`, `frontend/src/components/ContentsEditorDialog.tsx`,
`frontend/src/components/ContentsEditorGuessBar.tsx`, `frontend/src/content/manySongsPdf.json`, and their tests.

- `FILL_GUESSES` takes an optional `from: SongStartsSource` (absent means 'pageText'); the state records it as
  `guessesFrom` when it fills. Nothing else about filling, clearing or dirtiness changes.
- New copy under `editor.guess` in `manySongsPdf.json`, existing keys untouched:
  - `"fromContents": { "one": "1 song is from the PDF's table of contents. Check its title and page.", "many": "{count} songs are from the PDF's table of contents. Check the titles and the pages." }`
  - `"labelFromContents": "From the table of contents. Check the title and the page."`
- `ContentsEditorGuessBar` takes `from` and shows `fromContents` in place of `found` when it is 'contents'. The
  button and the "looking" line are unchanged.
- A guessed row's label is `labelFromContents` when the state's `guessesFrom` is 'contents', else `label`.

Tests: the reducer records `guessesFrom`; the bar's line for each source, one and many; a component test at
`ContentsEditorDialog` (where the bar and the rows are mounted) that a source returning a table shows the table's
count line and row label, and that "Clear the guesses" still empties it.

## Task 5: end to end

Add one test to `frontend/e2e/contents-editor-guesses.spec.ts` (or a sibling spec on the same in-memory seam if the
file's setup does not fit), and a fixture beside the existing ones in `frontend/src/test/songbookPdfFixtures`:
a generated PDF with one table-of-contents page and at least six songs whose titles are set at the body size (so the
text guesser alone finds fewer than two). Opening "Mark the songs in this PDF" fills every song from the table, the
status line reads the `fromContents` copy with the right count, and saving makes that many songs. Follow the
existing spec's patterns for copy (read from the JSON) and for the fixture's generation.

Run with `PLAYWRIGHT_PORT=5181`, headless. The existing tests in the spec keep passing.
