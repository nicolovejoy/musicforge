# Chart import: the text guesser that pre-fills the contents editor (Web)

Plan for `docs/superpowers/plans/2026-12-13-chart-import-text-guesser.md`. Platform: **Web** only (`frontend/`). No Backend change.

Spec: `docs/superpowers/specs/2026-11-30-chart-import-design.md`, "Where the contents come from" item 3 and Phases item 4. It builds on the contents editor merged in `71db18f` (plan `docs/superpowers/plans/2026-12-11-chart-import-contents-editor.md`).

## Goal

When the contents editor opens on a PDF that has no songs yet, it reads the PDF's text on the device and pre-fills "a song starts here" marks with titles.

- Guessed marks are labelled as guesses.
- One control, "Clear the guesses", removes them all.
- A guess the person edits becomes an ordinary mark.
- A scan has no text, so the editor opens empty, as today.
- A PDF that already has songs is never guessed.

## What recon found (corrections to the expected shape)

1. **The Phase 2 first-page guesser** is `frontend/src/utils/pageTextGuessLogic.ts` (`PageTextItem`, `FirstPageText`, `pageLines`, private `guessTitle` and `isJunkTitle`). Its reader is `frontend/src/services/pdfImportReading.ts` (private `textItemsOf` and `readPage`, pdf.js loaded lazily). The guesser reuses both through a few added `export`s; neither file is in the parallel lane.
2. **The editor already holds an open pdf.js document**: `loadThumbDoc` in `frontend/src/services/pdfPageThumb.ts` returns a `ThumbDoc`. The reader takes text from that document, so a 400-page PDF is not parsed twice. `ThumbDoc` gains one **optional** member, `pageText`, so every existing fake `ThumbDoc` in tests stays valid and simply gives no guesses.
3. **No change is needed in `ImportPdfsDialog.tsx`, `EditSongsDialog.tsx` or `importReviewLogic.ts`.** Both mount sites already pass `seeds`, and "no contents yet" is exactly `seeds.length === 0`. `EditorSong` (what `onDone` hands back) is unchanged, so `MARK_SONGS` and `saveContentsEdit` see ordinary songs.
4. **The marks live in `frontend/src/utils/contentsEditorLogic.ts`** (reducer, not in the parallel lane). The guess flag and the two new actions go there.
5. **`ContentsEditorDialog.tsx` is in the parallel lane.** This plan makes four small edits there, anchored by code text, not line numbers. Everything else is in new files.
6. **Fixtures are generated at test time, not stored** (`frontend/src/test/importPdfFixtures.ts`, "no binary files in the repo"). `fixturePdf` writes text on page 1 only, so it gains a per-page option. `IMPORT_FIXTURES.gigBook` is six blank pages, so the existing `e2e/contents-editor.spec.ts` gets no guesses and is unaffected. `IMPORT_FIXTURES.scan` (three blank pages) is the scan fixture.
7. **Both parents stub the editor in their tests** (`ImportPdfsDialog.markSongs.test.tsx`, `EditSongsDialog.test.tsx`). Testing at the parent therefore needs two new test files that mount the real editor over a fake `ThumbDoc`.
8. **Memory bound.** Keeping every text run of 400 dense pages could reach tens of MB. The reader reduces each page to a small summary as it is read (top-quarter lines plus a size histogram), and the guesser works over summaries.
9. **BarStock viewer** (CLAUDE.md: a plan touching one viewer considers the other): no viewer chrome changes. The editor is a full-screen dialog over the PDF viewer, and BarStock has no PDF pages, so there is nothing to mirror.

## Architecture

```
pdf.js page ──pageTextOf──▶ FirstPageText ──summarizePage──▶ PageTitleSummary   (one per page, small)
ThumbDoc.pageText(n)          (pdfImportReading.ts)            (songStartGuessLogic.ts)
        │
readPageSummaries(doc)  sequential, cancellable, time-boxed     (services/pdfSongStartsReading.ts)
        │
guessSongStarts(summaries) ─▶ SongStartGuess[] {page,title}     (utils/songStartGuessLogic.ts, pure)
        │
useSongStartGuesses(doc, enabled, onGuesses)                    (hooks/useSongStartGuesses.ts)
        │ dispatch FILL_GUESSES
contentsEditorReducer: SongMark.guessed, FILL_GUESSES, CLEAR_GUESSES   (utils/contentsEditorLogic.ts)
        │
ContentsEditorDialog: <ContentsEditorGuessBar> in the header, a "guess" line under a guessed song
   mounted by ImportPdfsDialog ("Mark the songs in this PDF") and EditSongsDialog (viewer ⋯ menu, "Edit songs in this PDF")
```

## Files

| File | New or edit | In the parallel lane |
|---|---|---|
| `frontend/src/utils/songStartGuessLogic.ts` and `.test.ts` | new | no |
| `frontend/src/utils/pageTextGuessLogic.ts` | edit: add `export` to five names | no |
| `frontend/src/utils/contentsEditorLogic.ts` and `contentsEditorLogic.test.ts` | edit | no |
| `frontend/src/services/pdfImportReading.ts` | edit: extract and export `pageTextOf` | no |
| `frontend/src/services/pdfPageThumb.ts` | edit: optional `pageText` on `ThumbDoc` | no |
| `frontend/src/services/pdfSongStartsReading.ts` and `.test.ts` | new | no |
| `frontend/src/test/importPdfFixtures.ts` | edit: `pageLines` option on `fixturePdf` | no |
| `frontend/src/test/songbookPdfFixtures.ts`, `frontend/src/test/pageTextFakes.ts` | new | no |
| `frontend/src/services/pdfSongStartsReading.fixtures.test.ts` | new | no |
| `frontend/src/hooks/useSongStartGuesses.ts` | new | no |
| `frontend/src/components/ContentsEditorGuessBar.tsx` | new | no |
| `frontend/src/content/manySongsPdf.json` | edit: one new block `editor.guess` | possibly; additive |
| `frontend/src/components/ContentsEditorDialog.tsx` | edit: four small anchored edits | **yes** |
| `frontend/src/components/ContentsEditorDialog.test.tsx` | edit: one new `describe` at the end | possibly |
| `frontend/src/components/ImportPdfsDialog.guesses.test.tsx`, `EditSongsDialog.guesses.test.tsx` | new | no |
| `frontend/e2e/contents-editor-guesses.spec.ts` | new | no |
| `frontend/src/components/ImportPdfsDialog.tsx`, `frontend/src/utils/importReviewLogic.ts` | **not touched** | yes |

## Conventions for every task

- Run from the repo root, with no `cd`. Unit tests: `npm --prefix frontend test -- <path relative to frontend>`. Whole suite: `npm --prefix frontend test`.
- Known failure to ignore on a laptop: `frontend/src/hooks/useIncludeStamp.import.test.tsx`.
- TDD: write the test, run it and see it fail for the right reason, write the code, see it pass.
- One commit per task; the message starts `Web: `.
- No reader-facing string in a component: strings go in `frontend/src/content/manySongsPdf.json`.
- Before each commit that touches `ContentsEditorDialog.tsx`, run `git fetch origin` then `git rebase origin/main`. Resolve by keeping the other lane's lines and re-applying the anchored edits.

---

## Task 1: the pure guesser over page summaries

**Files:** `frontend/src/utils/pageTextGuessLogic.ts` (exports only), new `frontend/src/utils/songStartGuessLogic.ts`, new `frontend/src/utils/songStartGuessLogic.test.ts`, new `frontend/src/test/pageTextFakes.ts`.

### Step 1.1: exports in `pageTextGuessLogic.ts`

No behaviour change. Add `export` to `MUSIC_FONT_RE`, `THREE_LETTERS_RE`, `isJunkTitle`, `interface TitleFound` and `guessTitle`.

### Step 1.2: test fakes, `frontend/src/test/pageTextFakes.ts`

Relative imports only, no `@/`.

```ts
import type { FirstPageText, PageTextItem } from '../utils/pageTextGuessLogic';
/** One run: `top` is the baseline's distance from the page top, in points. */
export function run(str: string, top: number, size: number, x = 72, font = 'body'): PageTextItem
  // width = str.length * size * 0.5
/** A 612 x 792 page: the runs given, plus three 11 pt lyric lines at top 400, 420, 440 unless `bare`. */
export function pageOf(runs: readonly PageTextItem[], opts?: { bare?: boolean }): FirstPageText
/** A song's first page: `title` at 24 pt, top 60, centred (x = 306 - width / 2), and the lyric lines. */
export function titledPage(title: string, extra?: readonly PageTextItem[]): FirstPageText
/** A continuation page: lyric lines only, plus `extra`. */
export function untitledPage(extra?: readonly PageTextItem[]): FirstPageText
/** A page with no runs. */
export const BLANK_PAGE: FirstPageText
```

### Step 1.3: the failing tests, `songStartGuessLogic.test.ts`

Build inputs with `summarizePage(titledPage(...))` and the other fakes.

`summarizePage`:
1. `null` gives `{ hasText: false, width: 0, topLines: [], wordSizes: [] }`.
2. A titled page: `hasText` is true; `topLines` holds the title line and no line with `top >= height / 4`; `wordSizes` has `[24, n]` and `[11, m]` with character counts.
3. Sizes are rounded to 0.5 (a 10.98 pt run counts under 11).
4. A page with 40 top-quarter lines keeps `MAX_TOP_LINES` (24), the largest first. A 300-character line is cut to `MAX_LINE_CHARS` (120).
5. Music-font runs (`'œœ˙'`) and runs under three letters do not enter `wordSizes`.

`bodyTextSize`:
6. The character-weighted median: many 11 pt characters and few 24 pt give 11.
7. No word runs anywhere gives `null`.

`guessSongStarts`:
8. Four titled pages give four starts, pages 1 to 4, titles as printed.
9. No title: `[titled A, untitled, titled B, untitled]` gives starts on 1 and 3.
10. Same title repeated: `[A, A, B]` gives 1 and 3. Case and punctuation do not matter (`'WAVE'` after `'Wave'` continues).
11. A trailing marker on a repeated title continues. For a song `'Wave'`, each of `'Wave 2'`, `'Wave - 2'`, `'Wave (page 2)'`, `'Wave, p. 2'`, `'Wave (cont.)'`, `'Wave continued'` on the next page is no start.
12. `'Opus 1'` then `'Opus 2'` are two starts (the stripped text is compared with the whole current title only).
13. A standalone word marker: a page with another title-sized line (`'Solos'`) and a small top line `'(continued)'` or `'cont.'` is no start.
14. A standalone numeric marker that matches the page's place in the current song: start on page 5, page 6 has title-sized `'Solos'` and a small `'2'` (or `'Page 2'`, `'2 of 3'`, `'- 2 -'`), so page 6 is no start. The document has other within-song numbers, so it is not book numbering.
15. Book numbering is not a marker: four titled pages with small top-right `'1'`, `'2'`, `'3'`, `'4'` give four starts. The same with `'57'` to `'60'`.
16. A numeric marker that does not match the place (`'7'` on the song's second page) does not suppress a new title.
17. Junk is never a title. With a larger junk line beside a real title the real one is taken; with only junk the page is no start. Table over: `'12'`, `'© 1950 Some Publisher'`, `'Copyright 1950'`, `'A'`, `'Cm7 F7 Bb'`, `'Bb Tenor Sax'`, `'q = 120'`, `'Page 3'`, `'(continued)'`, a 90-character sentence, a 13-word line.
18. Sub-headings below title size are dropped: titles at 24 pt on pages 1, 3, 5 and a 16 pt `'Chorus'` (body 11) on page 2 give starts 1, 3, 5.
19. Titles the same size as everything else (a chord-only book: every page has one 20 pt line and chords, no smaller words) are found by `guessTitle`'s 16 pt fallback: one start per page.
20. A wrapped two-line title joins into one (first line wider than 60% of the page, second at the same size within 1.6 x size).
21. Fewer than two starts gives `[]`: a single titled page plus untitled pages; a blank document; `[]`.
22. Pages with `hasText: false` in the middle of a text PDF are continuation pages.
23. A title is trimmed and its spaces collapsed.

Run: `npm --prefix frontend test -- src/utils/songStartGuessLogic.test.ts` (fails: module missing).

### Step 1.4: `songStartGuessLogic.ts`

```ts
import {
  guessTitle, isJunkTitle, pageLines, MUSIC_FONT_RE, THREE_LETTERS_RE,
  type FirstPageText, type PageLine,
} from './pageTextGuessLogic';

/** What one page keeps for the guesser: small whatever the page holds. Index i of a list is page i + 1. */
export interface PageTitleSummary {
  hasText: boolean;                       // a run with a letter
  width: number;                          // points
  topLines: readonly PageLine[];          // lines whose baseline is in the top quarter, at most MAX_TOP_LINES
  wordSizes: readonly (readonly [size: number, chars: number])[]; // word runs: size rounded to 0.5, characters
}
export interface SongStartGuess { page: number; title: string }

export const MAX_TOP_LINES = 24;
export const MAX_LINE_CHARS = 120;
const TITLE_SIZE_FLOOR = 0.75;   // of the document's usual title size
const MAX_TITLE_CHARS = 80;
const MAX_TITLE_WORDS = 12;
const BOOK_NUMBERING_MIN_PAGES = 3;
const BOOK_NUMBERING_SHARE = 0.6;

export function summarizePage(text: FirstPageText | null): PageTitleSummary
export function bodyTextSize(pages: readonly PageTitleSummary[]): number | null
export function guessSongStarts(pages: readonly PageTitleSummary[]): SongStartGuess[]
```

Rules for `guessSongStarts`, in order:

1. `body = bodyTextSize(pages)`. If `null`, return `[]`.
2. Per page, `candidateLines` are the `topLines` that pass `!isJunkTitle(text)` (which already rejects no letters, one character, ©/copyright, digits only, chord-only lines, written-for words, tempo, music font), are not a standalone marker (rule 6), and have `text.length <= 80` and at most 12 words.
3. Per page, `found = guessTitle(candidateLines, body, width)`. This reuses Phase 2's "largest, nearest the centre, wrapped title joined, 16 pt fallback".
4. The usual title size `T` is the most common `found.line.size` (rounded to 0.5) over pages; a tie takes the larger. A page whose `found.line.size < 0.75 * T` has no title.
5. Book numbering: per page, the first standalone numeric marker `N` among **all** `topLines`. If at least 3 pages have one and the most common `N - pageNumber` covers at least 60% of them, numeric markers are ignored for this document.
6. Standalone markers, tested on a whole line, case-insensitive:
   - word: `^\(?\s*cont(?:inued|'d|\.)?\s*\)?$`
   - numeric: `^[-–—(]?\s*(?:page|pg\.?|p\.?)?\s*(\d{1,3})(?:\s*(?:of|\/)\s*\d{1,3})?\s*[-–—).]?$` (capture `N`)
7. Walk the pages with `current: { page, norm } | null`. A page with a title starts a song **unless**:
   - a. its title's `norm` equals `current.norm`; or
   - b. its title with a trailing marker stripped, then normalised, equals `current.norm`. Trailing marker: `[\s,:;–—-]*\(?\s*(?:(?:page|pg\.?|p\.?)\s*\d{1,2}|\d{1,2}|cont(?:inued|'d|\.)?)\s*\)?\s*$`; or
   - c. the page has a standalone word marker; or
   - d. numeric markers are not ignored, `current` is set, and the page's `N >= 2` with `N === pageNumber - current.page + 1`.
   
   `norm` is lower case, with every run of non-letter, non-digit characters turned into one space, trimmed.
8. Fewer than two starts gives `[]`. Otherwise `{ page, title }` with the title's whitespace collapsed.

`summarizePage`:
- `topLines` are `pageLines(items)` filtered to `top < height / 4`. If more than 24, keep the 24 largest in their original order. Cut text to 120 characters.
- `wordSizes` come from runs that pass `!MUSIC_FONT_RE.test(str) && THREE_LETTERS_RE.test(str)`.
- `hasText` uses `/\p{L}/u`.

`bodyTextSize` merges the histograms and returns the size at which the cumulative character count passes half.

Run the test file until green, then `npm --prefix frontend test -- src/utils/pageTextGuessLogic` (still green).

**Commit:** `Web: a pure guesser finds where songs start from each page's top-quarter text.`

**If short on time in this task:** drop rules 5 and 7d (numeric standalone markers and the book-numbering guard) with their tests 14 to 16, and say so in the PR. Rules 7a to 7c stay.

---

## Task 2: guessed marks in the editor's reducer

**Files:** `frontend/src/utils/contentsEditorLogic.ts`, `frontend/src/utils/contentsEditorLogic.test.ts` (append a `describe('guesses')`).

### Tests first

1. `FILL_GUESSES` on an empty editor (`initialEditor(6)`) adds one mark per guess in page order, each `guessed: true`, with keys from `nextKey`. `openKey` stays `null`. `editorSongs` gives ranges 1–2, 3–4, 5–6.
2. `FILL_GUESSES` when `seeds.length > 0` returns the same state object, even if every seed's mark was removed.
3. `FILL_GUESSES` skips a guess on a page that already has a mark (the person tapped page 3 while the read ran), a page outside the PDF, and a blank title. Nothing to add returns the same state.
4. `FILL_GUESSES` twice: the second is a no-op (a guessed mark exists).
5. `SET_TITLE` on a guessed mark with a new title drops `guessed`; the same title keeps the same state and the flag.
6. `SET_PAGE` on a guessed mark drops `guessed`.
7. `OPEN` and `CLOSE` on a guessed mark keep the flag.
8. `CLEAR_GUESSES` removes every guessed mark, keeps hand marks and edited guesses, and sets `openKey` to `null` when the open mark was a guess. No guessed marks returns the same state.
9. `guessCount(state)` counts guessed marks.
10. `isEditorDirty` is false for an editor holding only untouched guesses and no seeds (Cancel must not ask "Discard the songs you marked?" when the person did nothing). It is true once one guess is edited, removed, or a hand mark is added.
11. `canSaveEditor` is true with only guesses (accepting them all is one tap).
12. `REMOVE` of a guessed mark works as for any mark.

Run: `npm --prefix frontend test -- src/utils/contentsEditorLogic.test.ts` (fails).

### Code

```ts
export interface SongMark { key: string; page: number; title: string; entryId?: string; guessed?: true }

export type ContentsEditorAction =
  | ...existing
  | { type: 'FILL_GUESSES'; guesses: readonly { page: number; title: string }[] } // the text guesser's starts, once, onto a PDF with no songs
  | { type: 'CLEAR_GUESSES' };

/** Marks still as the text guesser left them. */
export function guessCount(state: ContentsEditorState): number
```

- `FILL_GUESSES`: return `state` when `state.seeds.length > 0` or `state.marks.some((m) => m.guessed)`. Otherwise, for each guess in order with `pageInPdf`, a `tidyTitle` that is not empty, and no existing mark on that page, `insertMark` a `{ key: 'm' + nextKey, page, title, guessed: true }` and advance `nextKey`.
- `SET_TITLE` and `SET_PAGE`: build the changed mark without `guessed` (`const { guessed: _g, ...plain } = mark`).
- `CLEAR_GUESSES`: as tested.
- `isEditorDirty`: first line `if (state.seeds.length === 0 && state.marks.length > 0 && state.marks.every((m) => m.guessed)) return false;`.

`EditorSong` does not change.

**Commit:** `Web: the contents editor's reducer holds guessed marks, clears them in one action, and an edit makes one ordinary.`

---

## Task 3: the page-by-page reader

**Files:** `frontend/src/services/pdfImportReading.ts`, `frontend/src/services/pdfPageThumb.ts`, new `frontend/src/services/pdfSongStartsReading.ts`, new `frontend/src/services/pdfSongStartsReading.test.ts`.

### Tests first (`pdfSongStartsReading.test.ts`, fake sources only, no pdf.js)

A fake source: `{ numPages, pageText: vi.fn(async (n) => pages[n - 1]) }`, built with `pageTextFakes`.

1. Reads pages 1 to N in order, one at a time (a second `pageText` call never starts before the first settles; assert with a counter of in-flight calls). Returns `{ pages: summaries, complete: true }`.
2. A source with no `pageText` gives `null` and reads nothing.
3. A scan: every page blank gives `null`. With 400 blank pages, `pageText` is called exactly `SCAN_PROBE_PAGES` (12) times.
4. A text page within the first 12 (page 1 blank cover, page 2 text) reads the whole document.
5. Cancelled: `isCancelled` turning true after page 3 gives `null`, and page 5 is never read.
6. A page that rejects is an empty summary and the read goes on.
7. `maxPages`: a 10-page source with `maxPages: 4` gives 4 summaries and `complete: false`.
8. The budget: with `budgetMs: 30` and a page 3 that never resolves, the read resolves `{ pages: [2 summaries], complete: false }` and does not hang. No timer is left running (`vi.getTimerCount()` is 0 under fake timers, or assert via a spy on `clearTimeout`).
9. Never rejects: a `pageText` that throws synchronously still resolves.
10. `readSongStartGuesses` returns the guesser's result over the summaries, and `[]` for `null`.

Run: `npm --prefix frontend test -- src/services/pdfSongStartsReading.test.ts` (fails).

### Code

`pdfImportReading.ts`: extract the body of `readPage` into an exported function and call it from `readPage`. Behaviour is unchanged; the existing `pdfImportReading.test.ts` is the proof.

```ts
/** One page's text runs and size, as the guessers take them. Rejects when the page's text cannot be read. */
export async function pageTextOf(page: ImportPdfPage): Promise<FirstPageText>
```

`pdfPageThumb.ts`: one optional member, implemented in `loadThumbDoc`. Update the comment on `proxies` (the shape is no longer "three members").

```ts
export interface ThumbDoc {
  numPages: number;
  pageSize(n: number): Promise<{ widthPt: number; heightPt: number }>;
  /** Page n's text runs, for the song-start guesser. Absent on a document that cannot give text (test fakes). */
  pageText?(n: number): Promise<FirstPageText>;
  destroy(): Promise<void>;
}
// in loadThumbDoc:
async pageText(n) {
  const page = await proxy.getPage(n);
  try { return await pageTextOf(page as unknown as ImportPdfPage); } finally { page.cleanup(); }
},
```

`pdfSongStartsReading.ts`:

```ts
// Reads a PDF's text page by page for the song-start guesser, on the device. One page at a time, each reduced to a
// small summary before the next is read, so a 400-page PDF holds 400 summaries and never 400 pages of runs.
import type { FirstPageText } from '@/utils/pageTextGuessLogic';
import { guessSongStarts, summarizePage, type PageTitleSummary, type SongStartGuess } from '@/utils/songStartGuessLogic';

export interface PageTextSource { numPages: number; pageText?(n: number): Promise<FirstPageText> }
export interface SongStartsRead { pages: PageTitleSummary[]; complete: boolean }
export interface ReadOptions { isCancelled: () => boolean; maxPages?: number; budgetMs?: number }

/** A PDF whose first pages have no text at all is a scan: the read stops there. */
export const SCAN_PROBE_PAGES = 12;
export const DEFAULT_MAX_PAGES = 1000;
export const DEFAULT_BUDGET_MS = 20000;

/** Null: no text to read (no `pageText`, a scan) or cancelled. Never rejects. `complete` is false when the page cap
 *  or the time budget stopped it; the summaries read so far are still returned. */
export async function readPageSummaries(doc: PageTextSource, opts: ReadOptions): Promise<SongStartsRead | null>
export async function readSongStartGuesses(doc: PageTextSource, opts: ReadOptions): Promise<SongStartGuess[]>
```

Loop:
- One `setTimeout(budgetMs)` resolving a `'timedOut'` promise, as `readPdfForImport` does.
- For `n = 1 .. min(numPages, maxPages)`:
  - check `isCancelled()` and return `null` if true;
  - `Promise.race([Promise.resolve().then(() => doc.pageText!(n)).catch(() => null), timedOut])`;
  - on `'timedOut'`, stop with `complete: false`;
  - push `summarizePage(text)`;
  - after page `min(SCAN_PROBE_PAGES, numPages)`, if no summary has `hasText`, return `null`.
- Clear the timer in `finally`. Check `isCancelled()` once more before returning.

Closing the dialog destroys the document (existing `release`), which also ends any page read in flight.

Run the new test, then `npm --prefix frontend test -- src/services/pdfImportReading.test.ts src/components/ContentsEditorDialog.test.tsx` (still green).

**Commit:** `Web: a reader pulls each page's text from the editor's open PDF, one page at a time, cancellable and time-boxed.`

---

## Task 4: fixtures and one unit test per fixture, through real pdf.js

**Files:** `frontend/src/test/importPdfFixtures.ts`, new `frontend/src/test/songbookPdfFixtures.ts`, new `frontend/src/services/pdfSongStartsReading.fixtures.test.ts`.

### How the fixtures are generated

Deterministically, in code, at test time: `fixturePdf` writes a PDF 1.4 by hand with the three standard fonts. No binary enters the repo, and no script is run by hand.

### `fixturePdf` gains one option

```ts
/** Lines per page: index 0 is page 1. A page with no entry (or an empty one) is blank. Not with `lines`. */
pageLines?: readonly (readonly FixtureLine[])[];
```

Implementation:
- Page 1 keeps content object 6 (its lines are `opts.lines ?? opts.pageLines?.[0] ?? []`).
- Move the page-object loop to after `addOutlineObjects`.
- For each later page with lines, take `next = Math.max(...objects.keys()) + 1` as its content object number and give that page `/Contents <n> 0 R`.
- Existing calls must produce byte-identical output. Assert this first, in `pdfSongStartsReading.fixtures.test.ts`: `IMPORT_FIXTURES.gigBook.bytes()` still starts with `%PDF-1.4`, has length equal to the value recorded before the change, and `manySongs` still reads its outline (the existing `pdfImportReading.test.ts` covers that).

### `songbookPdfFixtures.ts`

Relative import of `fixturePdf`, no `@/`, so the e2e spec can import it.

```ts
export const SONGBOOK_FIXTURES: Record<'titledSongbook' | 'multiPageSongbook',
  { fileName: string; bytes: () => Uint8Array; starts: readonly { page: number; title: string }[] }>
```

Shared helper `lyrics(y0)`: three F2 11 pt lines at x 72, y `y0`, `y0 - 20`, `y0 - 40` (for example "The falling leaves drift by the window"), so the body size is 11.

**`titledSongbook`**, `Text Songbook.pdf`, 4 pages. Each page has:
- a title at F1 24 pt, x 200, y 732: "All of Me", "Blue Bossa", "Corcovado", "Wave";
- a composer at F2 11 pt, x 450, y 700;
- the book's page number ("1" to "4") at F2 10 pt, x 560, y 770;
- "Copyright 1950 Some Publisher" at F2 8 pt, x 72, y 40;
- `lyrics(500)`.

Expected `starts`: pages 1 to 4 with those titles. This exercises the book-numbering guard.

**`multiPageSongbook`**, `Gig Tunes.pdf`, 6 pages:
- p1: "Autumn Leaves" 24 pt, composer, lyrics.
- p2: no title; "2" at 10 pt, x 560, y 770; lyrics. (No title.)
- p3: "Wave" 24 pt, lyrics.
- p4: "Wave" 24 pt again and "Page 2" at 10 pt, x 540, y 770; lyrics. (Same title.)
- p5: "Desafinado" 24 pt, lyrics.
- p6: "Solos" F1 24 pt, x 250, y 732 and "2" at 10 pt, x 560, y 770; lyrics. (Numeric marker.)

Expected `starts`: `[{1,'Autumn Leaves'},{3,'Wave'},{5,'Desafinado'}]`.

**Scan:** the existing `IMPORT_FIXTURES.scan` (three pages, no text).

### `pdfSongStartsReading.fixtures.test.ts`

Uses the pdf.js legacy build, as `pdfImportReading.test.ts` does.

```ts
async function sourceOf(bytes: Uint8Array): Promise<{ source: PageTextSource; destroy: () => Promise<void> }> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: bytes });
  const doc = await task.promise;
  return {
    source: { numPages: doc.numPages, pageText: async (n) => pageTextOf((await doc.getPage(n)) as unknown as ImportPdfPage) },
    destroy: () => task.destroy(),
  };
}
```

Cases:
1. `titledSongbook`: `readSongStartGuesses` equals its `starts`.
2. `multiPageSongbook`: equals its `starts`.
3. `scan`: `readPageSummaries` is `null` and `readSongStartGuesses` is `[]`.
4. `gigBook` (six blank pages): `[]`. This is the guard for the existing e2e.
5. `IMPORT_FIXTURES.stLouisBlues` (one page): `[]` (fewer than two starts).
6. `fixturePdf` unchanged for existing options (above).

If a fixture fails on a threshold, adjust the fixture's coordinates or sizes, not the rules, unless a synthetic test in Task 1 also shows the rule is wrong.

Run: `npm --prefix frontend test -- src/services/pdfSongStartsReading.fixtures.test.ts src/services/pdfImportReading.test.ts`.

**Commit:** `Web: generated songbook PDFs (titles on every page, multi-page songs, a scan) pin the song-start guesser end to end.`

---

## Task 5: wiring into the editor, tested at both parents

This is the only task that changes what a person sees.

**Files:** `frontend/src/content/manySongsPdf.json`, new `frontend/src/hooks/useSongStartGuesses.ts`, new `frontend/src/components/ContentsEditorGuessBar.tsx`, `frontend/src/components/ContentsEditorDialog.tsx` (four edits), `frontend/src/components/ContentsEditorDialog.test.tsx` (one new `describe`), new `frontend/src/components/ImportPdfsDialog.guesses.test.tsx`, new `frontend/src/components/EditSongsDialog.guesses.test.tsx`.

### Mount sites of every UI change

- **`ContentsEditorGuessBar`** (the "Looking for song titles…" line, the "N songs are guesses" line, the "Clear the guesses" button) is mounted in `ContentsEditorDialog.tsx`, `EditorBody`, in the header block, directly after `<p role="status" ...>{count}</p>`.
- **The guess line under a guessed song** is in `ContentsEditorDialog.tsx`, `SongBlock`, in `noteLines` (shown closed and open).
- **`ContentsEditorDialog` itself** is mounted by:
  - `ImportPdfsDialog.tsx` (the `{marking && markingRow && (<ContentsEditorDialog …` block, reached by "Mark the songs in this PDF" in the import list and by `markSongsOnRead` from the one-file dialog);
  - `EditSongsDialog.tsx` (inside `<div hidden={step !== null}>`, reached from the PDF viewer's ⋯ menu, "Edit songs in this PDF"; `EditSongsDialog` is mounted by `App.tsx`).
  
  Neither parent file changes.

### Copy

In `manySongsPdf.json`, add as the last key of `editor`:

```json
"guess": {
  "looking": "Looking for song titles…",
  "label": "A guess from the page. Check the title and the page.",
  "found": { "one": "1 song is a guess from the page text.", "many": "{count} songs are guesses from the page text." },
  "clear": "Clear the guesses"
}
```

### Tests first

**A. `ContentsEditorDialog.test.tsx`, new `describe('guesses from the page text')` at the end of the file.**

Extend the local `fakeDoc` with an optional second argument (`fakeDoc(numPages, pageText?)`). Do not change its existing calls. Pages come from `pageTextFakes`: 6 pages, Autumn Leaves / untitled / Wave / Wave / Desafinado / untitled.

1. Opens with three songs: the count reads "3 songs"; three closed song buttons; "3 songs are guesses from the page text."; three guess lines; the done button is enabled.
2. While `pageText` is pending (a deferred promise on page 1), "Looking for song titles…" shows with `role="status"`, and a page can still be marked by hand. It goes when the read ends.
3. "Clear the guesses" removes all three; "No songs marked" shows; the bar is gone; `pageText` is not called again.
4. Editing a guess's title (open it, type): its guess line goes, the bar reads "2 songs are guesses…", and "Clear the guesses" then leaves the edited one.
5. Moving a guess (type a page, Enter) makes it ordinary.
6. `seeds` not empty: `pageText` is never called; no bar; no guess line.
7. A scan (every `pageText` gives `BLANK_PAGE`): no bar after the read; "No songs marked"; the editor works by hand (tap page 2, type, done button enabled).
8. A doc with no `pageText` (the existing `fakeDoc(n)`): no bar. Add no assertion to old tests; they must pass untouched.
9. A mark made by hand on page 3 before the read ends is kept; the guesses land on pages 1 and 5 only.
10. Cancel with only untouched guesses calls `onCancel` without `confirm` (spy on `window.confirm`). After one edit it asks.
11. Unmount during the read: no state update after unmount (resolve the deferred page afterwards; no act warning; `onDone` and `dispatch` untouched), and `doc.destroy` is called.
12. `onDone` receives the guessed songs as plain `EditorSong`s (`{ key, title, first, last }`, with no `guessed` field).
13. `busy` disables "Clear the guesses".

**B. `ImportPdfsDialog.guesses.test.tsx`: the import list with the real editor.**

Copy the mocks of `ImportPdfsDialog.markSongs.test.tsx` **except** the `./ContentsEditorDialog` stub. Add:

```ts
vi.mock('@/hooks/useNearViewport', () => ({ useNearViewport: () => false })); // no thumbnails drawn
const thumb = vi.hoisted(() => ({ doc: null as unknown }));
vi.mock('@/services/pdfPageThumb', () => ({ loadThumbDoc: vi.fn(async () => thumb.doc), drawPageThumb: vi.fn() }));
```

1. A six-page PDF with no bookmarks: "Mark the songs in this PDF" opens the editor pre-filled with Autumn Leaves, Wave, Desafinado, each with the guess line. "Use these songs" closes it and the row reads "3 songs marked in this PDF" (`songsMarked.many`).
2. Opening the editor again on that row: the three songs are there with **no** guess line and no "Clear the guesses", and `pageText` was not called a second time (the row now has songs).
3. A scan (`pageText` gives `BLANK_PAGE`): the editor opens with "No songs marked" and no guess bar.
4. Correct one and use: change "Wave" to "Wave (Vou Te Contar)", "Use these songs", then Import; the saved collection in the `InMemoryChartStore` has the three titles with ranges 1–2, 3–4, 5–6.

**C. `EditSongsDialog.guesses.test.tsx`: the viewer's "Edit songs in this PDF" with the real editor.**

Copy the mocks and the row helpers of `EditSongsDialog.test.tsx` (`heldCollection` and the one-chart row it uses for the split cases) **except** the editor stub. Add the two mocks above.

1. A one-chart PDF (no `collection_id`): the editor opens with the three guesses and their guess lines, under the split note.
2. A song of a PDF with many songs (seeds from the collection): the stored songs show, no guess line, no bar, and `pageText` is never called.

Run: `npm --prefix frontend test -- src/components/ContentsEditorDialog.test.tsx src/components/ImportPdfsDialog.guesses.test.tsx src/components/EditSongsDialog.guesses.test.tsx` (fails).

### Code

`useSongStartGuesses.ts`:

```ts
/** Reads `doc`'s text once when `enabled` (a PDF with no songs yet) and hands the guessed starts to `onGuesses`
 *  (not called for none). Returns true while the read runs. Unmounting cancels it. */
export function useSongStartGuesses(
  doc: PageTextSource, enabled: boolean, onGuesses: (guesses: readonly SongStartGuess[]) => void,
): boolean
```

- State: `useState(() => enabled && !!doc.pageText)`.
- One effect keyed on `[doc, enabled]`, with `onGuesses` held in a ref.
- Inside: `let cancelled = false; readSongStartGuesses(doc, { isCancelled: () => cancelled }).then((g) => { if (cancelled) return; if (g.length > 0) onGuessesRef.current(g); setReading(false); })`.
- Cleanup sets `cancelled = true`.

`ContentsEditorGuessBar.tsx`:

```ts
export function ContentsEditorGuessBar(props: { looking: boolean; count: number; busy: boolean; onClear: () => void }): ReactNode
```

- Returns `null` when `!looking && count === 0`.
- `looking`: `<p role="status" className="text-sm text-ink-muted">` with `guess.looking`.
- `count > 0`: a `role="status"` line (`found.one` or `found.many`) and a `type="button"` with `min-h-11 px-3 border-2 border-line text-ink-strong disabled:opacity-50` and text `guess.clear`.
- Strings come from `manySongsPdf.json`. Phone width: the line and the button stack (`space-y-2`), never side by side.

`ContentsEditorDialog.tsx`: four edits, each anchored by existing text.

1. **Imports.** Add `guessCount` to the `@/utils/contentsEditorLogic` import list, and two import lines for `useSongStartGuesses` and `ContentsEditorGuessBar`.
2. **`EditorBody`, directly after the `useReducer` line:**
   ```ts
   const fillGuesses = useCallback((guesses: readonly { page: number; title: string }[]) => dispatch({ type: 'FILL_GUESSES', guesses }), []);
   const lookingForTitles = useSongStartGuesses(doc, seeds.length === 0, fillGuesses);
   ```
   `dispatch`, not `send`: a fill must not move the focus or flush a page draft.
3. **`EditorBody` header, directly after `<p role="status" className="text-sm font-medium">{count}</p>`:**
   ```tsx
   <ContentsEditorGuessBar looking={lookingForTitles} count={guessCount(state)} busy={busy} onClear={() => send({ type: 'CLEAR_GUESSES' }, null)} />
   ```
4. **`SongBlock`.** `noteLines` becomes the guess line followed by the existing lines:
   ```tsx
   const noteLines = [
     ...(mark.guessed ? [<p key="guess" className="text-sm text-ink-muted">{text.guess.label}</p>] : []),
     ...block.notes.map(/* unchanged */),
   ];
   ```
   The closed song's button keeps its accessible name ("Wave pp. 3–4"), so `e2e/contents-editor.spec.ts`'s `closedSong` matcher and the `/pp\. \d/` count still hold.

`PageRow` is a `memo` and gets no new prop: a guessed mark reaches it through `blocks`, as any mark does.

Run the three test files until green, then the whole suite (`npm --prefix frontend test`), then `npm --prefix frontend run lint` and `npm --prefix frontend run build`.

**Commit:** `Web: the contents editor opens with the songs it could read from a PDF's text, marked as guesses, with one button to clear them.`

---

## Task 6: one e2e at phone width

**File:** new `frontend/e2e/contents-editor-guesses.spec.ts`. Copy the harness of `frontend/e2e/contents-editor.spec.ts`: `readJson`, `fill`, `LUSH_LIFE`, `upload`, the `beforeEach` with `e2e-drive-seed` and the three routes, `test.use({ viewport: { width: 390, height: 844 } })`.

Fixture: `SONGBOOK_FIXTURES.multiPageSongbook` from `../src/test/songbookPdfFixtures`.

Locate the editor by its hint, not its heading: the heading uses the row's title, which for a text PDF is page 1's guessed title, not the file name.

```ts
const editor = (page: Page) => page.getByRole('dialog').filter({ hasText: many.editor.hint });
```

Test `a text PDF opens with its songs pre-filled, one is corrected, and they are saved`:

1. `page.goto('/browse')`; upload; `setInputFiles` with the fixture; click `many.markSongs`.
2. The editor is visible. Expect the closed songs "Autumn Leaves pp. 1–2", "Wave pp. 3–4", "Desafinado pp. 5–6" (exact names, via `versionPages.many`), the status line `fill(many.editor.guess.found.many, { count: 3 })`, and three `many.editor.guess.label` lines.
3. Phone fit: `document.documentElement.scrollWidth <= 390`, and the "Clear the guesses" button's bounding box is at least 44 px high and inside the viewport width.
4. Correct one: click the closed "Desafinado" song, fill its title box (`titleName` with page 5) with "Desafinado (Off Key)". The status line now reads `found.many` with count 2, and two guess lines remain.
5. Click `many.editor.use`. The import list shows `fill(many.songsMarked.many, { count: 3 })`. Click Import (`importCount`, count 1), then `saving.done`.
6. Browse has headings "Autumn Leaves", "Wave", "Desafinado (Off Key)" and no heading "Desafinado".

Run, headless on Edge, chromium project only:

```
npm --prefix frontend run test:e2e -- e2e/contents-editor-guesses.spec.ts e2e/contents-editor.spec.ts --project=chromium
```

Both specs must pass. The old one proves a PDF with no text still opens empty.

**Commit:** `Web: an e2e at phone width imports a text PDF with its songs pre-filled, corrects one and saves.`

---

## Task 7: docs and the PR

1. `docs/decisions.md`: one line, dated 2026-12-13: "Chart import's text guesser pre-fills the contents editor only for a PDF with no songs; guesses are marks the person can clear in one tap; nothing is read off the device."
2. `docs/roadmap.md`: mark Phases item 4's guesser as built, if the roadmap lists it (grep "guess").
3. Run the whole suite, lint and build once more:
   - `npm --prefix frontend test`
   - `npm --prefix frontend run lint`
   - `npm --prefix frontend run build`
4. Commit: `Docs: the text guesser's decision line and roadmap state.` Open the PR with the body below.

### PR body draft

```
Web: the contents editor opens with songs guessed from the PDF's text

**What changes for a person.** "Mark the songs in this PDF" (import) and "Edit songs in this PDF" (the PDF viewer's ⋯ menu) open the contents editor as before. When the PDF has no songs yet and has text, the editor now fills in where each song starts and its title, read from the pages on the device. Each filled-in song says it is a guess. "Clear the guesses" removes them all. Changing a guess's title or page makes it an ordinary song. A scan has no text, so the editor opens empty, as before. A PDF that already has songs is never guessed.

**How a start is guessed.** A page starts a song when the top quarter has title-sized text (against the document's body text size). A page with no title, the same title, or a "page 2" style marker continues the song before it. Page numbers, copyright lines, chord symbols and the like are never titles. Fewer than two starts found means no guesses.

**Not changed.** `ImportPdfsDialog.tsx`, `EditSongsDialog.tsx`, `importReviewLogic.ts`, the store, the contents file, setlist lines. Nothing leaves the device.

**Limits.** Reads at most 1000 pages or 20 seconds, then guesses from what it read. A PDF whose first 12 pages have no text is treated as a scan.

**Tests.** Unit: the guesser on synthetic pages; the reducer; the reader; three generated PDFs through pdf.js (titles on every page, multi-page songs, a scan). Component: the editor, and both parents with the real editor. E2E at 390 px: `e2e/contents-editor-guesses.spec.ts`.

## By eye, on real files (after deploy)

Each step stands alone.

1. A songbook PDF with text and no bookmarks (10 or more pages, exported from a notation or word program).
   - Open https://www.musicforge.org/browse signed in with Drive connected.
   - Tap Upload, choose the PDF, tap "Mark the songs in this PDF".
   - Pass: within a few seconds the list shows songs with titles from the pages, each with the line "A guess from the page. Check the title and the page.", and the header says how many are guesses.
   - Fail: the editor stays empty, or a page number, a copyright line or a chord is offered as a title.

2. Clear the guesses.
   - Open https://www.musicforge.org/browse, Upload the same PDF, tap "Mark the songs in this PDF", wait for the guesses, tap "Clear the guesses".
   - Pass: every guessed song goes, the count reads "No songs marked", and tapping a page still starts a song by hand.
   - Fail: some guesses stay, or the hand editor no longer responds.

3. Correct one and import.
   - Open https://www.musicforge.org/browse, Upload the same PDF, tap "Mark the songs in this PDF", tap one guessed song, change its title, tap "Use these songs", then Import, then Done.
   - Pass: the changed song lost its guess line before you tapped "Use these songs"; Browse lists every song under the titles you saw, the corrected one under its new title; opening one shows only its pages.
   - Fail: the old title is in Browse, or a song opens on the wrong pages.

4. A scanned PDF (photos of pages, no selectable text).
   - Open https://www.musicforge.org/browse, Upload the scan, tap "Mark the songs in this PDF".
   - Pass: the editor opens empty with "No songs marked", no "Clear the guesses" button, and marking by hand works as before.
   - Fail: an error, a spinner that never ends, or guesses made of noise.

5. A PDF that already has songs.
   - Open https://www.musicforge.org/browse, open a song of a PDF imported with many songs, tap ⋯, tap "Edit songs in this PDF".
   - Pass: only the saved songs show, none marked as a guess, no "Clear the guesses".
   - Fail: extra guessed songs appear among the saved ones.

6. A long PDF on a phone (200 pages or more, with text).
   - On the phone, open https://www.musicforge.org/browse, Upload the PDF, tap "Mark the songs in this PDF".
   - Pass: the page list scrolls smoothly while "Looking for song titles…" shows; the guesses arrive; the browser does not reload.
   - Fail: the page freezes or reloads.

7. Cancel with nothing touched.
   - Open https://www.musicforge.org/browse, Upload a text songbook PDF, tap "Mark the songs in this PDF", wait for the guesses, tap Cancel.
   - Pass: the editor closes without asking "Discard the songs you marked?".
   - Fail: it asks.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01Qbg5FtN4ytT65ZBPBzTVaR
```

---

## Sequencing, time and what to drop

| Task | Minutes | Changes what a person sees | Depends on |
|---|---|---|---|
| 1 guesser logic | 25 | no | none |
| 2 reducer | 10 | no | none |
| 3 reader | 15 | no | 1 |
| 4 fixtures | 15 | no | 1, 3 |
| 5 wiring and parent tests | 20 | **yes** | 1, 2, 3 |
| 6 e2e | 10 | no | 4, 5 |
| 7 docs and PR | 5 | no | all |

Tasks 1 and 2 are independent and can run in parallel. Tasks 1 to 4 add code nothing calls, so the hand editor is untouched at those commits. Task 5 is additive: with no text, with seeds, or on any read failure the editor is exactly today's.

Drop order if time runs out (the hand editor keeps working in every case):
1. Task 5 test file C (`EditSongsDialog.guesses.test.tsx`). File B covers the same editor at the other parent. Say so in the PR.
2. Task 1's numeric standalone markers and book-numbering guard (rules 5 and 7d, tests 14 to 16), and with them page 6's "Solos" in the multi-page fixture (make page 6 untitled).
3. Task 6 (the e2e). The PR then says the phone-width path is covered by eye only.
4. Task 4's `titledSongbook` fixture (keep `multiPageSongbook` and the scan).

Never drop: Task 2's `seeds.length > 0` guard and its test, Task 3's cancel and budget tests, Task 5 test A cases 6, 7 and 8.

## Risks

- **Rebase conflicts in `ContentsEditorDialog.tsx`.** The four edits touch the import block, one spot after `useReducer`, one line in the header and `noteLines` in `SongBlock`. The other lane's "Save songs disabled rule" is near `canSave` and the done button; its `fill` change is near the top. Different hunks, but rebase before Task 5's commit.
- **pdf.js worker contention.** Text reads and thumbnail draws share one worker. The read is sequential, one message at a time, so thumbnails interleave. By-eye step 6 checks it on a phone.
- **`page.cleanup()` after `getTextContent` while the same page's thumbnail renders.** pdf.js skips cleanup while a render is pending; `pageSize` already does the same. If a thumbnail goes blank in the e2e, remove the `cleanup()` from `pageText` only.
- **Not verified in recon:** that the one-file dialog offers "Mark the songs in this PDF" for a text PDF exactly as it does for `gigBook` (the `markable` rule says any read PDF of two or more pages with no bookmarks, so it should). Task 6 will show it.

## Calls made writing this plan

| Call | Why | Cost if wrong |
|---|---|---|
| "No contents yet" is `seeds.length === 0`, decided inside the editor; no new prop, no parent change. It applies at both mount sites, including splitting a one-chart PDF from the viewer. | Keeps the three parallel-lane files nearly untouched. | If guesses are unwanted when splitting from the viewer, add a `guess?: boolean` prop and pass `false` from `EditSongsDialog`: about ten lines. |
| The guess flag lives on `SongMark` in the reducer; `EditorSong` is unchanged, so saved songs carry no trace of having been guessed. | No store or contents-file change. | If guesses should be remembered after save, the contents file needs a field: a separate change. |
| Guesses arrive once, when the whole read ends, not page by page. | The rules need the whole document (body size, usual title size, book numbering). | On a slow device a long PDF shows "Looking for song titles…" for up to 20 s before anything fills. Fix: fill in chunks, with rules that may revise earlier guesses. |
| Marks the person makes while the read runs are kept; guesses land only on pages without a mark. | Friendlier than discarding 20 s of reading. | A hand mark one page off from a guess gives two near-duplicate songs; "Clear the guesses" removes the guessed one. |
| Fewer than two starts found gives no guesses. | A PDF with one title is one chart; a lone pre-filled mark invites saving a one-song "PDF with many songs". | A PDF where only one title is readable gets no head start: one mark by hand. |
| A bare number or "page N" is a continuation marker only when N is the page's place in the current song and the document's numbers do not look like book page numbers (3 or more pages, 60% at one offset). | A book's printed page numbers must not chain every page into the first song. | Missed continuation (an extra wrong start, one tap to remove) or a missed start (one tap and a title to add). |
| Title-size floor at 0.75 of the document's most common title size. | Cuts sub-headings ("Chorus", "Solos"). | A compilation with very different title sizes loses its smaller-titled songs' guesses. One constant to tune. |
| No running-header rule (a book name printed title-sized on every page). | With the same-title rule such a book collapses to one start, hence no guesses: a safe failure. | Those books get no pre-fill until a header rule is added. |
| Titles are kept as printed (no title-casing of "CARELESS LOVE"), as Phase 2 does. | Consistency with the first-page guesser. | The person retypes capitals; a tidy step could be added in one place (`guessSongStarts`). |
| Scan detection: no text in the first 12 pages stops the read. | A scanned 400-page book should cost a dozen page reads, not 400. | A PDF with 12 or more image pages of front matter before text pages gets no guesses. One constant. |
| Limits: 1000 pages, 20 s, then guess from what was read. | Bounded on an old iPad. | The tail of a very long or slow PDF has no guesses; the person marks those by hand. |
| No confirm on "Clear the guesses"; no per-guess "accept" control. An untouched guess stays labelled until saved. | One control was asked for. | A mis-tap on Clear loses the pre-fill; reopening the editor reads again. |
| Cancel with only untouched guesses does not ask to discard. | The person marked nothing. | None foreseen. |
| The guess label is a line under the song, not text inside the closed song's button. | Keeps the button's accessible name, which the existing e2e matches exactly. | If the label should be on the button, the old e2e's matcher changes too. |
| Fixtures are generated in code at test time; the "scan" is the existing blank-page fixture, not an image PDF. | Repo convention (no binaries). To pdf.js both have zero text runs. | An image-only page that pdf.js handles differently is caught only by by-eye step 4. |
| New copy strings (wording). | Needed four strings. | Reword in `manySongsPdf.json`; tests read the JSON in the e2e, and literal strings in unit tests need updating. |

### Critical Files for Implementation
- /Users/nico/src/musicforge/.claude/worktrees/contents-editor/.claude/worktrees/turbo-a/frontend/src/utils/pageTextGuessLogic.ts
- /Users/nico/src/musicforge/.claude/worktrees/contents-editor/.claude/worktrees/turbo-a/frontend/src/utils/contentsEditorLogic.ts
- /Users/nico/src/musicforge/.claude/worktrees/contents-editor/.claude/worktrees/turbo-a/frontend/src/components/ContentsEditorDialog.tsx
- /Users/nico/src/musicforge/.claude/worktrees/contents-editor/.claude/worktrees/turbo-a/frontend/src/services/pdfPageThumb.ts
- /Users/nico/src/musicforge/.claude/worktrees/contents-editor/.claude/worktrees/turbo-a/frontend/src/test/importPdfFixtures.ts