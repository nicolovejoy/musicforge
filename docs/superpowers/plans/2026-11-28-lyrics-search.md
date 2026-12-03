# Search by lyrics on Home (#1019) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Builders: Sonnet, one task each. Review: Opus after Task 2 (the spike's numbers decide Task 3b), after Tasks 3 to 4, and after Tasks 5 to 6; then the whole branch.

**Goal:** Typing in Home's box still lists title matches first; when fewer than three titles match, songs whose lyrics hold the typed words follow in their own group, "In the lyrics", each with the words it matched.

**Architecture:** No new served file. The device library already keeps every Core's text in the account's score mirror (IndexedDB, `rel:<chartId>`). On the first query long enough to search lyrics, `useLyricIndex` reads those scores, pulls the words out of each Core (`coreLyricsLogic.ts`, a port of `tools/export_lyric_corpus.py`'s `extract_lyrics`) and builds a folded index in memory; `lyricsSearchLogic.ts` matches, ranks and cuts snippets; App passes the matches to `CatalogSection` through `catalogPane`, and Enter falls through to the first lyric match when no title row shows.

**Tech Stack:** React 19, TypeScript 5.9, IndexedDB through `ScoreMirror` (`frontend/src/storage/scoreMirror.ts`), Vitest 4, Playwright 1.65.

**Spec:** `docs/superpowers/specs/2026-11-28-home-layout-and-lyrics-search-design.md`, "Search by lyrics" and For Nico 1, 2, 4 and 5. Ruling H binds.

**Web.** Branch `web/1019-lyrics-search`, made from `web/1019-phase-5-home-layout` once that branch's code is in (the layout moves Spin and Upload out of `CatalogSection`, which this plan edits), in a new worktree `/Users/nico/src/musicforge/.claude/worktrees/1019-lyrics`. One PR, opened as a draft, and **not merged until Nico and Eric have answered For Nico 1** (lyric text shown in search).

## Decisions taken here (the controller will not be asked)

1. **The index is built on the device from the mirror's release scores** (`rel:` keys, `form: 'lilypond'`), never fetched. Reason: the spec's design 1; nothing new is served, and it works offline.
2. **The extractor is a TypeScript port of `extract_lyrics` and `clean_lyric_line`** (`tools/export_lyric_corpus.py:70-120`) with `LYRIC_ASSIGN_RE` and `_NEXT_TOPLEVEL_RE` from `build_catalog.py:637-642`. One deliberate difference: LilyPond's `~_`, `~` and a `_` inside a word become spaces ("que~_o" reads "que o"); Python keeps them. Parity is checked after folding, which removes that difference.
3. **Built lazily, kept for the session:** the first query of four or more folded characters starts the build; the index is rebuilt only when the mirror's release heads (key and version) differ from the ones it was built from, checked each time the box goes from empty to a lyric-length query. Reason: a Home that is never typed in costs nothing; a library pass that lands mid-session is picked up on the next search.
4. **"Fewer than three titles"** counts `dedupeByTitle(rows).length` of the title list's rows, the rows the person sees.
5. **A match:** the folded query (four characters or more) found in a song's folded lyrics starting at a word. **Rank:** a match in the first lyric line first, then title order. **At most ten songs.** A song already in the title list is left out of the lyrics group.
6. **Folding** is `normalizeForSearch` (`frontend/src/utils/textNormalize.ts`), then apostrophes removed, then every character that is not a letter or digit to a space, spaces collapsed. The same fold on the query and the lyrics.
7. **The snippet:** at most ten words in all around the match, from the matching line only, cut at word edges, with "…" where cut, the match in `<mark>` covering every whole word it touches (typing "str" marks "street"). Drawn from the readable (unfolded) line through a word-index map, so accents and capitals show as written.
8. **The public-domain filter applies:** lyric matches come from the same pool the title list is filtered from.
9. **Enter:** the first title row; with none, the first lyric match (spec, For Nico 4).
10. **Group labels** "Titles" and "In the lyrics" go in `home.json` (`search.titlesGroup`, `search.lyricsGroup`); "Titles" shows only while the lyrics group shows (as the mock). With no title row and a lyrics group, "No songs found" does not show.
11. **The lyrics group** is not part of "New setlist from these N songs" and is not reached by the list's arrow keys in this PR (Seen, not fixed).
12. **No mirror, no lyrics, nothing said:** with the render switch off (`useScoreMirror()` null) the box searches titles as today.
13. **A score whose chart id no catalog row names is skipped;** a row is found by `SongSummary.chart_id`.

## What the code says that the spec does not

- **`song-corpus.json` takes `core_files[0]` only** (`export_lyric_corpus.py:138`); the mirror holds one score per chart id, so a title with several Cores (one row per Core) gets each Core's words, which is better, not a mismatch.
- **Twelve Cores flagged `has_lyrics` have no extractable words** (the 2026-11-15 `catalog.db`: 626 flagged, 614 with text), typically lyrics inside `#(if …)` Scheme. Python misses them too; parity keeps the miss.
- **The mirror's per-account database** is `musicforge-mirror-<uid>` and exists only while the render switch is on (`frontend/src/contexts/MirrorContext.tsx:15-25`).
- **`InMemoryScoreMirror`** (exported from `@/storage/scoreMirror`) stands in for the mirror in unit tests.

## Global Constraints

- Web only. Visible change: the "Titles" and "In the lyrics" groups under the box while typing, at every width.
- Pure logic in `*Logic.ts`; components thin. Strings in `home.json`.
- No raw palette colours; the `<mark>` uses `bg-accent-tint text-ink` (tokens).
- The PDF and BarStock viewers are not touched; the "Chart Options" and "Chart Viewing Options" names are not touched.
- File tools, absolute paths, no `cd` in Bash, one literal command per call.
- Commands: unit `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics/frontend test -- <args>`; lint `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics/frontend run lint`; types `/Users/nico/src/musicforge/.claude/worktrees/1019-lyrics/frontend/node_modules/.bin/tsc -b /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics/frontend`.
- e2e headless, Edge, port **5188** (`env PLAYWRIGHT_PORT=5188`); no `--headed`, `--ui`, `--debug`, `PWDEBUG`, video; never port 5173. WebKit with `env PW_WEBKIT=1`.
- The Cores for the parity and the spike are read from the main checkout's submodule, `/Users/nico/src/musicforge/lilypond-data/Core`, read only. Nothing is written inside `lilypond-data`; no Core text is committed (fixtures are written for the tests, not copied from Eric's Cores).
- Commits start "Web: ", end with the session's `Co-Authored-By:` trailer line (`<the session's trailer>`), stage by explicit path.
- Known failure on this laptop: `src/hooks/useIncludeStamp.import.test.tsx`.

## Mount sites

- **The matches.** App calls `useLyricIndex({ mirror: useScoreMirror(), query: shownQuery })` (App already reads `scoreMirror` at `App.tsx:349`) and `lyricMatchesFor(…)` for the shown query, and passes `lyricMatches` in the `/` route's `catalogPane`; `HomePage` spreads `catalogPane` into `CatalogSection` at both widths (`HomePage.tsx`, the `CatalogSection` call), which draws the group under the list. A row's tap goes through the same `onOpenSong` as a title row (`handleHomePaneOpenSong`, so the close lands where a title row's does). Tested at the parent by `home-lyrics.spec.ts` (the real App, a filled mirror).
- **Enter.** `useCatalogEnterHandlers` (`frontend/src/hooks/useCatalogEnterHandlers.ts`) gains `lyricRowsForTypedQuery: () => SongSummary[]`; App passes one built from the typed query (`App.tsx:772`). Tested in `useCatalogEnterHandlers.test.ts` and the e2e.

---

### Task 1: Setup

No commit.

- [ ] Run: `git -C /Users/nico/src/musicforge fetch origin`
- [ ] Run: `git -C /Users/nico/src/musicforge worktree add /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics -b web/1019-lyrics-search origin/web/1019-phase-5-home-layout`
- [ ] Check the layout's code is in: `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics grep -n "home-search-row" -- frontend/src/components/HomePage.tsx` prints a line. If not, stop and ask the controller.
- [ ] Run: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics/frontend ci`
- [ ] Run: `lsof -nP -iTCP:5188 -sTCP:LISTEN` (no output), then the unit suite and record failures.

---

### Task 2: Spike: the extractor, its parity with Python, and what the build costs

The first task is a measurement: the spec could not tell from the code how long reading 846 scores from IndexedDB and extracting their words takes in Safari.

**Files:**
- Create: `frontend/src/utils/coreLyricsLogic.ts`, `frontend/src/utils/coreLyricsLogic.test.ts`
- Create: `tools/dump_core_lyrics.py`
- Create: `frontend/src/utils/coreLyricsLogic.parity.test.ts` (skipped unless `LYRICS_PARITY_DUMP` is set)
- Create: `frontend/e2e/lyrics-index-spike.spec.ts` (skipped unless `LYRICS_SPIKE_CORES` is set)

**Interfaces:**

```ts
// utils/coreLyricsLogic.ts
/** One cleaned lyric phrase per source line, every section-prefixed lyric block of a Core in document order
 *  (refrain/verse/intro/outro/coda/bridge…Lyrics…, as build_catalog.py's LYRIC_ASSIGN_RE). Every language. */
export function extractCoreLyrics(coreText: string): string[];
/** export_lyric_corpus.py's clean_lyric_line, plus ~_, ~ and an in-word _ to spaces. */
export function cleanLyricLine(raw: string): string;
```

- [ ] **Step 1: Failing unit tests** (`coreLyricsLogic.test.ts`, node; fixtures written here, not Eric's):
  - `cleanLyricLine('beau -- ti -- ful __ friend -- ship _ \\bar #(bar) % comment')` is `'beautiful friendship'` (the Python test, `tests/test_export_lyric_corpus.py`).
  - `cleanLyricLine('que~_o ven -- to')` is `'que o vento'`.
  - `extractCoreLyrics` of a fixture with `refrainLyrics = \lyricmode { One two -- day }`, a `melody = { c4 }` between, and `verseLyricsTwo = \lyricmode { Three }`: `['One twoday', 'Three']`; a disabled `xrefrainLyrics = …` is ignored; an empty `refrainLyrics = {}` gives `[]`.
- [ ] **Step 2: Implement** the port; header comment: what it ports (file and lines), decision 2's difference, that the regexes must change with `build_catalog.py`'s.
- [ ] **Step 3: The Python dump** `tools/dump_core_lyrics.py --core-dir DIR --out FILE`: sets `export_lyric_corpus.CORE_DIR = Path(core_dir)`, writes `{filename: "\n".join(extract_lyrics(filename))}` for every `*.ly` in the dir, `ensure_ascii=False`. Run:
  `python3 -B /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics/tools/dump_core_lyrics.py --core-dir /Users/nico/src/musicforge/lilypond-data/Core --out /private/tmp/claude-501/lyrics-parity/core-lyrics.json`
  (Use the session's scratchpad directory in place of `/private/tmp/claude-501/lyrics-parity` if it names one.)
- [ ] **Step 4: Parity** `coreLyricsLogic.parity.test.ts`: `describe.skipIf(!process.env.LYRICS_PARITY_DUMP)`; for every file in the dump, `fold(extractCoreLyrics(read(LYRICS_PARITY_CORES/file)).join('\n')) === fold(dump[file])`, with `fold` the fold of decision 6 written inline here (Task 3 replaces it with `foldForLyrics`). Collect mismatches and `expect(mismatches).toEqual([])`. Run:
  `env LYRICS_PARITY_DUMP=/private/tmp/claude-501/lyrics-parity/core-lyrics.json LYRICS_PARITY_CORES=/Users/nico/src/musicforge/lilypond-data/Core npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics/frontend test -- src/utils/coreLyricsLogic.parity.test.ts`
  Expected: 0 mismatches. A mismatch is fixed in the port, never by loosening the fold; one that is Python's bug is listed for the controller with the file name.
- [ ] **Step 5: The cost in a browser** `lyrics-index-spike.spec.ts`: `test.skip(!process.env.LYRICS_SPIKE_CORES)`; read every `.ly` in that dir with `node:fs`; `page.goto('/')` with the catalog mocked empty; in `page.evaluate`, import `/src/storage/scoreMirror.ts` and `/src/utils/coreLyricsLogic.ts` (the Vite dev server serves them), `createScoreMirror('lyrics-spike')`, `putScores` every Core as `{ key: 'rel:spike/<file>', fileId: '<file>', form: 'lilypond', version: '<n>', updatedAt: '', text }`, then time (a) `listHeads()` plus `getScore` for every `rel:` key in `Promise.all`, (b) `extractCoreLyrics` over every text, (c) both together; delete the database; return the three times, the count and the total characters of lyrics. Attach them with `test.info().attach` and log one line. Run each twice:
  `env LYRICS_SPIKE_CORES=/Users/nico/src/musicforge/lilypond-data/Core PLAYWRIGHT_PORT=5188 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics/frontend run test:e2e -- e2e/lyrics-index-spike.spec.ts`
  `env PW_WEBKIT=1 LYRICS_SPIKE_CORES=/Users/nico/src/musicforge/lilypond-data/Core PLAYWRIGHT_PORT=5188 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics/frontend run test:e2e -- --project=webkit --workers=1 e2e/lyrics-index-spike.spec.ts`
- [ ] **Step 6: Record and decide.** Write the numbers into this plan under "Spike results" (below). The gate: if (c) is over **1500 ms** in WebKit on the laptop, Task 3b is built; else Task 3b is skipped. If (a) alone is over 750 ms, Task 4 adds a `listScores(prefix)` bulk read to `ScoreMirror` (one `getAll` over the key range) instead of per-key reads.
- [ ] **Step 7: Commit** the four files (the spike and parity stay, skipped by default, for the next measurement):
  `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics add frontend/src/utils/coreLyricsLogic.ts frontend/src/utils/coreLyricsLogic.test.ts frontend/src/utils/coreLyricsLogic.parity.test.ts frontend/e2e/lyrics-index-spike.spec.ts tools/dump_core_lyrics.py docs/superpowers/plans/2026-11-28-lyrics-search.md`
  `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics commit -m "Web: pull the lyrics out of a Core on the device, matching the corpus exporter, and measure what reading and extracting every Core costs in Edge and WebKit (#1019)" -m "<the session's trailer>"`

**Spike results** (filled by Task 2): Edge (a) _, (b) _, (c) _ ms; WebKit (a) _, (b) _, (c) _ ms; Cores _, lyric characters _. Task 3b: built / skipped. Bulk read: added / not.

**Review (Opus):** the parity result, the numbers and the gate's call.

---

### Task 3: The matching logic

**Files:** Create `frontend/src/components/lyricsSearchLogic.ts`, `frontend/src/components/lyricsSearchLogic.test.ts`; modify `coreLyricsLogic.parity.test.ts` (use the real fold).

**Interfaces:**

```ts
export const LYRIC_QUERY_MIN = 4;
export const LYRIC_MATCH_LIMIT = 10;
export const LYRIC_SNIPPET_WORDS = 10;
export const LYRICS_WHEN_TITLES_BELOW = 3;
/** Decision 6. */
export function foldForLyrics(text: string): string;
export interface LyricEntry { chartId: string; lines: string[] } // readable lines, from extractCoreLyrics
export interface LyricIndex { entries: { chartId: string; lines: string[]; folded: string[] }[] }
export function buildLyricIndex(entries: readonly LyricEntry[]): LyricIndex;
export interface LyricSnippet { before: string; match: string; after: string } // before/after carry the "…" where cut
export interface LyricMatch { song: SongSummary; snippet: LyricSnippet }
/** [] when the folded query is under LYRIC_QUERY_MIN or titleCount >= LYRICS_WHEN_TITLES_BELOW. `pool` is the
 *  filtered catalog (public-domain filter applied); songs whose title is in `titleRows` are left out. */
export function lyricMatchesFor(input: {
  index: LyricIndex | null; query: string; pool: readonly SongSummary[]; titleRows: readonly SongSummary[];
}): LyricMatch[];
```

- [ ] **Step 1: Failing tests** (node), fixtures written here:
  - `foldForLyrics("Ain’t She SWEET? Água!")` is `'aint she sweet agua'`.
  - word start: an index with "See her coming down the street": `'stree'` matches, `'treet'` does not; `'down the str'` matches; `'dow'` (3) gives `[]`.
  - titles rule: `titleRows` of length 2 gives matches; 3 gives `[]`; a song in `titleRows` is not among the matches.
  - ranking: a first-line match ranks above a later-line one; ties go by the `pool`'s order; eleven matching songs give ten.
  - snippet: a match mid-line in a 20-word line gives at most ten words in all, `before` starts with "…" when cut, `after` ends with "…" when cut, `match` is the line's own words ("Street", capitalised as written); a match at the line's start has no leading "…".
  - a chart id with no row in `pool` is skipped; a `pool` without the public-domain song gives no match for it.
  - `index: null` gives `[]`.
- [ ] **Step 2: Implement.** Map each folded word back to its readable word by index (split both on spaces after cleaning; the readable line split the same way the fold splits), so the snippet shows the written words.
- [ ] **Step 3:** The parity test imports `foldForLyrics`. Run the unit file and the parity command from Task 2 Step 4: PASS.
- [ ] **Step 4: Commit**
  `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics add frontend/src/components/lyricsSearchLogic.ts frontend/src/components/lyricsSearchLogic.test.ts frontend/src/utils/coreLyricsLogic.parity.test.ts`
  `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics commit -m "Web: match a typed phrase against song lyrics from the start of a word, rank first lines first, and cut a snippet of ten words around it (#1019)" -m "<the session's trailer>"`
  (Tasks 3b to 6 commit the same way: `add` with each file the task names, then `commit` with the message given.)

### Task 3b (only if Task 2's gate says so): keep each Core's words by its hash

**Files:** Create `frontend/src/storage/lyricCache.ts` (an IndexedDB store `musicforge-lyrics-<uid>`, key the Core's sha256, value its `lines`), its test with `fake-indexeddb` if the repo already uses it (check `package.json`), else an in-memory double behind the same interface. `useLyricIndex` (Task 4) reads the cache first and extracts only Cores it lacks; entries for hashes no head names are deleted after a build. Commit: "Web: keep the lyrics pulled from each Core by its hash, so a Core is read once per version (#1019)".

---

### Task 4: `useLyricIndex`

**Files:** Create `frontend/src/hooks/useLyricIndex.ts`, `frontend/src/hooks/useLyricIndex.test.tsx`.

**Interface:**

```ts
/** The lyric index for this account (#1019): null until a query reaches LYRIC_QUERY_MIN folded characters, then built
 *  from the mirror's release scores and kept; rebuilt when the release heads changed since (decision 3). Null with no mirror. */
export function useLyricIndex(input: { mirror: ScoreMirror | null; query: string }): LyricIndex | null;
```

- [ ] **Step 1: Failing tests** (happy-dom, `renderHook`, `InMemoryScoreMirror` holding two `rel:` scores whose texts carry lyric blocks and one `drv:` score):
  - a query of 3 characters: null, and the mirror was not read (spy on `listHeads`).
  - a query of 4: resolves to an index of the two `rel:` entries (the `drv:` one left out), each with its chart id.
  - typing on (another 4+ query) does not read the mirror again.
  - clear the query, put a third `rel:` score, type again: the index holds three.
  - `mirror: null`: null at any query.
  - a score whose `getScore` rejects is skipped; the rest index.
- [ ] **Step 2: Implement:** one effect keyed on "the query is lyric-length" (a boolean) and the mirror; on true, `listHeads()`, filter `isReleaseKey`, compare `(key, version)` with the last build's, and if different read the scores (bulk if Task 2 added it), `extractCoreLyrics` each (through Task 3b's cache if built), `buildLyricIndex`, set state. An unmounted or superseded build is ignored (a run counter). `// eslint-disable-next-line react-hooks/set-state-in-effect` with the reason: the index follows an external store (IndexedDB) read on demand.
- [ ] **Step 3:** Unit, lint, types. **Commit** "Web: build Home's lyric index from the Cores the device already holds, the first time a search is long enough, and again when the library changed (#1019)".

**Review (Opus):** Tasks 3 to 4. Focus: the snippet's word mapping on accented and punctuated lines; the rebuild check; no read of the mirror while typing short queries.

---

### Task 5: The "In the lyrics" group

**Files:**
- Modify: `frontend/src/components/SongListItem.tsx` (`detail?: ReactNode` replaces the composer line at `:66-67` when given), its test
- Create: `frontend/src/components/LyricMatchList.tsx`, `frontend/src/components/LyricMatchList.test.tsx`
- Modify: `frontend/src/components/CatalogSection.tsx` (the `body`), `frontend/src/components/CatalogSection.test.tsx`
- Modify: `frontend/src/components/SongList.tsx` (`hideEmpty?: boolean`: no "No songs found" block)
- Modify: `frontend/src/content/home.json` (`search.titlesGroup` "Titles", `search.lyricsGroup` "In the lyrics")

**Interface:**

```ts
// CatalogSectionProps gains
/** Songs whose lyrics match while fewer than three titles do (#1019); drawn under the list in their own group. */
lyricMatches?: LyricMatch[];
// LyricMatchList({ matches, instrument, onOpenSong }): an h3 group label, then a SongListItem per match with
// detail = <p className="truncate text-xs text-ink-muted">{before}<mark className="rounded-sm bg-accent-tint px-0.5 font-semibold text-ink">{match}</mark>{after}</p>
```

- [ ] **Step 1: Failing tests:** `LyricMatchList` draws the label and one row a match, the snippet with the match in a `mark`, and a tap calls `onOpenSong(song)`; `CatalogSection` with `lyricMatches` of one: the "Titles" label over the list and the "In the lyrics" group under it, in `layout: 'pane'` and in the section's results-only view; with no title rows and a lyric match, no "No songs found"; without `lyricMatches`, no group labels (today's list exactly); `SongListItem` with `detail` shows it in place of the composer.
- [ ] **Step 2: Implement.** In `body`, when `lyricMatches?.length`: `<h3 className={GROUP}>{titlesGroup}</h3>` before the title list (only if it has rows), the list with `hideEmpty` when it has none, then `<LyricMatchList …/>`. `GROUP` is the eyebrow style used on Home (`text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-dim`).
- [ ] **Step 3:** Unit, lint, types. **Commit** "Web: songs whose lyrics match show under the title matches in their own group, each with the words it matched (#1019)".

---

### Task 6: Wiring, Enter, and the e2e

**Files:**
- Modify: `frontend/src/App.tsx` (beside `useSongBrowser` `:412`; `useCatalogEnterHandlers` `:772`; `catalogPane` in the `/` route)
- Modify: `frontend/src/hooks/useCatalogEnterHandlers.ts`, `frontend/src/hooks/useCatalogEnterHandlers.test.ts`
- Modify: `frontend/src/hooks/useSongBrowser.ts` (export the filtered pool before the query: `poolForLyrics`, the same `applyPublicDomainFilter` and sort)
- Create: `frontend/e2e/home-lyrics.spec.ts`; modify `frontend/playwright.config.ts` (WebKit's `testMatch` gains `home-lyrics`)

- [ ] **Step 1: Failing tests:** `useCatalogEnterHandlers.test.ts`: no title row and `lyricRowsForTypedQuery` returning `[song]`: Enter opens `song` with `homeReturn`; a title row present: the title row, and `lyricRowsForTypedQuery` is not called.
- [ ] **Step 2: Implement.**
  - `useSongBrowser`: `poolForLyrics` (memoised) and `poolForLyrics` exported in the return.
  - App: `const lyricIndex = useLyricIndex({ mirror: scoreMirror, query: searchQuery });` the shown matches `useMemo(() => lyricMatchesFor({ index: lyricIndex, query: shownQuery, pool: poolForLyrics, titleRows: allSongs }), […])` into `catalogPane.lyricMatches`; `lyricRowsForTypedQuery = useCallback(() => lyricMatchesFor({ index: lyricIndex, query: searchQuery, pool: poolForLyrics, titleRows: rowsForTypedQuery() }).map((m) => m.song), […])` into `useCatalogEnterHandlers`.
  - `useCatalogEnterHandlers`: `firstShownSong(rows, query) ?? lyricRowsForTypedQuery()[0]`; its doc gains the fall-through and decision 9.
- [ ] **Step 3: The e2e** `home-lyrics.spec.ts`: copy `device-library.spec.ts`'s bucket and catalog mocks (Include zip, the Core route by hash, the fill's wait) with three written Cores: "Sweet Song" (`refrainLyrics = \lyricmode { See her com -- ing down the street }`), "Rain Song" (two languages: an English block and a `verseLyricsPortuguese` block with "Água de chu -- va"), "Plain Song" (no lyrics). At 390 and 1180:
  1. `'a remembered line finds its song in the lyrics group, with the words marked'`: fill `coming down the str`; the "In the lyrics" heading visible; a row "Sweet Song" whose `mark` has the text `coming down the street` (whole words, as written); no "No songs found".
  2. `'three title matches or more: no lyrics group'`: a catalog with "Song" in three titles; fill `song`: the heading has count 0.
  3. `'accents and apostrophes fold'`: fill `agua de chuva`: "Rain Song" in the group.
  4. `'Enter with no title match opens the first lyric match'`: fill `down the street`, Enter: `toHaveURL` the Sweet Song slug.
  5. `'offline after the fill, lyrics still match'`: after the fill, `page.context().setOffline(true)`, reload, fill `coming down`: the group shows.
- [ ] **Step 4: Run:**
  `env PLAYWRIGHT_PORT=5188 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics/frontend run test:e2e -- e2e/home-lyrics.spec.ts e2e/home-wide.spec.ts e2e/home-narrow.spec.ts e2e/home-browse-address.spec.ts e2e/device-library.spec.ts`
  `env PW_WEBKIT=1 PLAYWRIGHT_PORT=5188 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics/frontend run test:e2e -- --project=webkit --workers=2 e2e/home-lyrics.spec.ts`
  Expected: all pass. If the offline reload cannot run in the e2e seam (the service worker is off in dev), replace test 5 with the same check without the reload and say so in the PR body.
- [ ] **Step 5: Commit** "Web: Home's search finds songs by their lyrics when fewer than three titles match, and Enter opens the first of them when no title does (#1019)".

**Review (Opus):** Tasks 5 to 6. Then the whole branch.

---

### Task 7: Verification and the PR facts

- [ ] The full unit suite, lint, types; the full Edge e2e; WebKit's configured set. Compare with Task 1.
- [ ] `git -C /Users/nico/src/musicforge/.claude/worktrees/1019-lyrics status --short` prints nothing.
- [ ] The PR body (draft): the spike's numbers and the gate's call; the parity result; the thirteen decisions; "What the code says"; "Waits for Nico and Eric: lyric text in search (spec, For Nico 1)". By eye on the preview host (Nico), steps in full:
  1. On a phone in Safari, open https://preview.musicforge.org/ , signed in, and wait a minute on Home (the library fills). Type a line you remember from a song whose title you do not type, for example "coming down the street". Pass: a group "In the lyrics" under the box with Ain't She Sweet and the words marked. Fail: no group, or a group while three or more titles match.
  2. Type "love". Pass: no lyrics group (many titles match).
  3. On an iPad in landscape, the same line. Pass: the group in the right column under the titles.

## Review Focus

1. **The snippet shows the written words** (accents, capitals, apostrophes) while the match is folded. Pinned: Task 3's snippet tests.
2. **No mirror read for short queries, one build per change of the library.** Pinned: Task 4's spy tests.
3. **The three-titles rule counts what the list draws.** Pinned: Task 3's titles tests, the e2e test 2.
4. **Enter's fall-through never beats a title row.** Pinned: Task 6's hook tests.

## Seen, not fixed

- The lyrics group is outside the list's arrow-key navigation and the New setlist offer.
- Drive-held LilyPond and BarStock charts, and hosted BarStock charts, are not searched by lyrics (spec, For Nico 5).
- Lyrics inside `#(if …)` blocks (twelve Cores) are missed, as by the Python exporter.
