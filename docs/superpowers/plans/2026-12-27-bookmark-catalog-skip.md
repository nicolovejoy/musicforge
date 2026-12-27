# Songs from a PDF's bookmarks get the catalog skip

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Importing a PDF that has bookmarks (the Country Book: 247 bookmarks, 343 pages) offers its songs with the songs the catalog already has left out, does not offer its "Table of Contents" bookmark as a song, and keeps two bookmarks of one song in two keys apart.

**Architecture:** Frontend only (`frontend/`). The import list's reducer (`reviewReducer`, case `READ`, in `frontend/src/utils/importReviewLogic.ts`) builds a PDF's songs from its bookmarks with `entriesFromOutline` (`frontend/src/utils/pdfOutlineLogic.ts`). The catalog skip (`frontend/src/utils/catalogSkipLogic.ts`) is today only asked by the contents editor (`MARK_SONGS`), which sets `inCatalog: true, included: false` on a `CollectionEntryDraft`; the import list (`frontend/src/components/ImportPdfsDialog.tsx`, the entry row near line 781) already draws that state. This plan makes READ set the same state for bookmark songs.

**Tech Stack:** TypeScript, React, Vitest, Testing Library.

**Spec:** none in the repo. Ruled by the owner 2026-12-27: "bookmark songs get the catalog skip and a 'Table of Contents' bookmark is not a song", and the same-title pairs are folded in. Evidence of the failure: the 12-26 prod smoke (247 songs offered, none skipped, "Table of Contents" pages 1 to 6 imported as a song, 72 titles shortened from "Title - E" to "Title", three pairs then sharing a title).

## Global Constraints

- Work only in the worktree `/Users/nico/src/musicforge-bookmark-catalog-skip` (branch `web/bookmark-catalog-skip`). Never check out a branch in `/Users/nico/src/musicforge`.
- No `cd` in any Bash call: absolute paths and `git -C /Users/nico/src/musicforge-bookmark-catalog-skip`. One literal command per call, no shell variables or loops.
- Tests: `npm --prefix /Users/nico/src/musicforge-bookmark-catalog-skip/frontend test -- <test file path relative to frontend>`. Run in the foreground; never background a test or a build. Never start a dev server; never touch port 5173.
- Test first: write the failing test, see it fail, then the code.
- Pure logic stays in `*Logic.ts` files; components are thin shells. Reader-facing text goes in `frontend/src/content/manySongsPdf.json`, never in a component or a logic file.
- No new behaviour beyond the tasks. Do not rename or reorder exports. Do not change `catalogSkipTitleKey` or `catalogLeftOut`.
- Each task ends with one commit on the branch. The message is one sentence saying what a person now sees, no "Web:" prefix, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Before reporting done, also run `npm --prefix /Users/nico/src/musicforge-bookmark-catalog-skip/frontend run lint` and report its result.

---

### Task 1: A contents bookmark is not a song

**Files:**
- Modify: `frontend/src/utils/pdfOutlineLogic.ts`
- Test: `frontend/src/utils/pdfOutlineLogic.test.ts` (extend the existing file; create it only if there is none)

**Requirement.** In `entriesFromOutline`, a leaf whose whole title, after the existing whitespace collapse and trim and compared without regard to case, is exactly `Table of Contents`, `Contents` or `Index` is a contents bookmark:

- It makes no entry.
- It still ends the song before it: the ranges are computed with its page as a start, and only then is it removed. So with leaves A at page 1, "Index" at page 5, and 6 pages in all, A is pages 1 to 4 and nothing owns pages 5 and 6.
- It is not counted in `dropped` (that count feeds the line "bookmarks that point at no page").
- A contents bookmark with an unresolvable page is simply left out and is not counted in `dropped` either.
- A title that merely contains one of the words is a song ("Index of Love", "Contents Under Pressure").
- `holdsManySongs` follows without a change of its own: a PDF whose only two leaves are "Table of Contents" and one song is not a collection.

Export a small predicate `isContentsBookmark(title: string): boolean` so the rule is tested directly.

- [ ] Write failing tests for every bullet above.
- [ ] Implement.
- [ ] Run the file's tests, then `frontend/src/utils/importReviewLogic.test.ts`; all pass.
- [ ] Commit.

### Task 2: Two bookmarks that shorten to one title keep their key in the title

**Files:**
- Modify: `frontend/src/utils/pdfOutlineLogic.ts`
- Test: `frontend/src/utils/pdfOutlineLogic.test.ts`

**Requirement.** `splitBookmarkKey` turns "Devil in Disguise - E" into title "Devil in Disguise", pageKey E. When two or more kept leaves of one outline would get the same shortened title (compared with `looseTitleKey` from `frontend/src/utils/importGuessLogic.ts`), each leaf of that group whose key was split off keeps its full original title ("Devil in Disguise - E", "Devil in Disguise - G") and still carries its `pageKey`. Leaves outside such a group are shortened as today. A group member that had no key to split ("Devil in Disguise" beside "Devil in Disguise - G") keeps its title as it is; the other gets its full title back.

If importing `looseTitleKey` into `pdfOutlineLogic.ts` would create an import cycle, say so in the report and compare on the lower-cased, whitespace-collapsed title instead.

- [ ] Write failing tests: a pair in two keys; a triple; a pair where one has no key; an untouched single ("Autumn Leaves - Gm" alone still becomes "Autumn Leaves", pageKey as today); the pair's ranges and order are unchanged.
- [ ] Implement inside `entriesFromOutline` (do not change `splitBookmarkKey`'s own result for a single title).
- [ ] Run the file's tests and `frontend/src/utils/importReviewLogic.test.ts`; all pass.
- [ ] Commit.

### Task 3: READ leaves out the bookmark songs the catalog already has

**Files:**
- Modify: `frontend/src/utils/importReviewLogic.ts` (the `READ` action type and its reducer case; `songsCountLine` only if needed)
- Modify: `frontend/src/components/ImportPdfsDialog.tsx` (pass the catalog into the READ dispatch near line 180; show the left-out count line for a bookmark row)
- Modify: `frontend/src/content/manySongsPdf.json` (one new line, below)
- Test: `frontend/src/utils/importReviewLogic.test.ts` (or a new sibling `importReviewLogic.bookmarkSkip.test.ts`), and the existing `ImportPdfsDialog` test file that covers a PDF with bookmarks (find it by `outline` in `frontend/src/components/ImportPdfsDialog*.test.tsx`)

**Requirement.**

1. `READ` takes an optional `catalog?: CatalogTitleIndex`. When the read gives a collection, each entry whose `catalogSkipTitleKey(title)` is not `''` and is in `catalog` is built with `included: false, inCatalog: true`; every other entry is `included: true` as today. With no `catalog`, nothing changes. Use `catalogSkipTitleKey` on the entry's title as built (so "Act Naturally - E Chords" and "Devil in Disguise - E" match the catalog's "Act Naturally" and "Devil in Disguise").
2. The existing rules for an `inCatalog` entry hold for these entries with no new code paths where one exists already: `ENTRY_INCLUDE` and `ENTRY_EDIT` leave it alone, `importItemsOf` does not carry it, the book-order setlist leaves it out, and it is stored nowhere.
3. When every entry of the collection is `inCatalog`, the row is left out (`skipped: true`), cannot be included by `INCLUDE`, and shows the new line `bookmarks.allInCatalog`: "The catalog already has every song in this PDF, so there is nothing to add." `AS_ONE` still works on such a row (importing the PDF as one chart is the person's call) and includes it again by the rules AS_ONE has today. Model this the way the reducer already models a row that is out for a reason (see `outForTitle`, `outForBook`); pick the smallest fit and say which in the report.
4. `ImportPdfsDialog` passes its `catalog` (already computed near line 160) into the READ dispatch, read through a ref as `held` and `books` are, so the callback's identity does not change.
5. Under a bookmark row's "N songs found in this PDF" line, the dialog shows `leftOutLine(count)` (from `catalogSkipLogic.ts`) when one or more of its entries are `inCatalog`, the same line the contents editor shows. N stays the count of all songs found.
6. A mount-site test at `ImportPdfsDialog`: a PDF read with an outline of a "Table of Contents" bookmark, a song the catalog has, a song it does not have, and a pair in two keys. Assert what the person sees: no "Table of Contents" row; the catalog's song shows "Left out: the catalog already has this song." and has disabled fields; the left-out count line reads "1 song is left out: the catalog already has it."; the pair shows two different titles; Import takes the three songs that remain.

- [ ] Write the failing reducer tests for 1, 2 and 3.
- [ ] Implement the reducer change.
- [ ] Write the failing mount-site test (6), then wire 4 and 5.
- [ ] Run every `importReviewLogic*.test.ts`, every `ImportPdfsDialog*.test.tsx`, `catalogSkipLogic.test.ts`, then lint and `npx --prefix` is NOT to be used: run `npm --prefix /Users/nico/src/musicforge-bookmark-catalog-skip/frontend run build` for the type check; all pass.
- [ ] Commit.
