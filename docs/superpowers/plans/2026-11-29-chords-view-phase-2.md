# Chords view, Phase 2: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The "Chord chart" row of the PDF viewer opens a chords view of any of Eric's charts, projected on the device from the chart's form file, with lyrics or chords alone.

**Architecture:** Web, plus one Backend test that pins the fixtures. The device fetches `neonscribe/forms/v1/<core sha256>.json` on demand (no store yet), a pure function `formToBarstock` turns it into BarStock text, and the existing switcher (`switchToDerivedChart`, `SWITCH_TO_DERIVED_CHART`) opens the BarStock viewer on that text. `App` owns the form and the one option, and derives the viewer's `chartContent` from them. The reducer is not changed.

**Tech Stack:** React, TypeScript, vitest (happy-dom); Python 3.10 for the fixture test.

**Spec:** `docs/superpowers/specs/2026-11-29-chords-view-and-form-file-design.md` (sections 3 to 6, and Phase 2 under "Phases"). Phase 1 (`tools/core_form_builder.py`) is merged and defines the file.

## Global Constraints

- Platform: **Web** (Task 1 is **Both**). Commit subjects start `Web:` or `Both:` and end with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- File tools and absolute paths only; never `cd dir && cmd` in Bash; `git -C <worktree>`. Frontend commands run with `npm --prefix <worktree>/frontend test -- <file>`, `npm --prefix <worktree>/frontend run lint`, and `<worktree>/frontend/node_modules/.bin/tsc -b <worktree>/frontend`. Run `npm --prefix <worktree>/frontend ci` once if `node_modules` is missing or a symlink.
- Python is `/Library/Frameworks/Python.framework/Versions/3.10/bin/python3`.
- Pure logic lives in `*Logic.ts` or `lib/` files with a co-located `<name>.test.ts`; components and hooks are thin shells.
- The form file's path is `neonscribe/forms/v1/<core sha256>.json` on `RELEASE_BUCKET_ORIGIN`. The bucket answers 403 for a missing key.
- The projected text is always in the form's own key; the viewer transposes from the `Key:` header. The reducer (`hooks/songViewerReducer.ts`) and `useSongViewer` are not edited.
- Nothing about the chords view enters a `ChartRendition`, is stored, or leaves the account. The Lyrics choice is session state in `App`.
- No fallback to `derivedCharts` for the switcher. `useDerivedChart` and the Groove Sync follower's `derivedCharts` read stay as they are (Phase 3 moves them).
- Accessible names "Chord chart", "Sheet music", "Chart Options" and "Your view" keep their exact text. Nothing new takes the name "Chart Options" or "Chart Viewing Options".
- New reader-facing strings go in `frontend/src/content/chordsView.json`, never inline in a component.
- Not in this plan: the `forms` IndexedDB store and the loop fill, per-account options, the later-verses switch, the fit above 1, the Groove Sync follower, retiring `derivedCharts`, `afterText`, the short form.

## Review Focus

1. The chart is closed, or another chart is opened, while the form is still being fetched: the late result opens nothing and changes nothing. (Task 4)
2. Offline, a 403, a 500, a body that is not a form, or `schema` other than 1: the viewer stays on the notation and one toast says the view is not available. (Task 4)
3. A Groove Sync follower's derived chart (no `sheetReturn`), opened after a chords view was used: it shows its own text, never a held form's. (Task 5)
4. A form with `time: null`, `tempoBpm: null`, an N.C. entry (`root: null`), or a chord with `text: null`: valid BarStock text that the parser reads with no error. (Tasks 2 and 3)
5. A multi-score form (`unresolved` contains `"multi-score"`) holds an intro alone: the view is refused with the same toast. (Task 4)

---

## File Structure

- `frontend/src/lib/__fixtures__/coreForms/{allofme,canthelp,howlong,rhythm,stlouis}.json`: built form files, pinned by a Backend test.
- `frontend/src/lib/coreForm.ts`: the `CoreForm` types and `parseCoreForm`.
- `frontend/src/lib/formProjectionLogic.ts`: `formToBarstock` and its helpers. Test beside it.
- `frontend/src/utils/deviceLibraryLogic.ts`: gains `formUrl`. `frontend/src/services/deviceLibraryFetch.ts`: gains `fetchForm`.
- `frontend/src/utils/chordsViewLogic.ts`: availability, the `DerivedChart` built from a form, the content rule. Test beside it.
- `frontend/src/hooks/useChordsView.ts`: fetch, busy, open, the option. Test beside it.
- `frontend/src/content/chordsView.json`: copy.
- Modified: `App.tsx`, `components/PDFViewer.tsx`, `components/BarstockViewer.tsx`, `components/chartOptions/YourViewSection.tsx`, `components/chartSwitcher.test.tsx`. New: `App.chordsView.test.tsx`.

---

### Task 1: The five form fixtures and the types (Both)

**Files:**
- Modify: `tools/test_core_form_builder.py`
- Create: `frontend/src/lib/__fixtures__/coreForms/*.json` (five), `frontend/src/lib/coreForm.ts`, `frontend/src/lib/coreForm.test.ts`

**Interfaces:**
- Consumes: `build_form(tsv_text, meta)`, `dump_form(form)` from `tools/core_form_builder.py`; the five logs in `tools/fixtures/core-form/*.form.tsv`; the `CoreMeta` each existing fixture test in `tools/test_core_form_builder.py` already builds for its log.
- Produces: the five JSON files; and from `coreForm.ts`:

```ts
export interface FormHarmony { at: string; root: string | null; kind: string | null; text: string | null;
  bass?: string; optional?: boolean; degrees?: unknown[]; pitches?: string[]; intervalSet?: string }
export interface FormSyllable { at: string; text: string; syllabic: 'single' | 'begin' | 'middle' | 'end' }
export interface FormMeasure { n: number; len?: string; harmony: FormHarmony[]; lyrics: Record<string, FormSyllable[]> }
export interface CoreForm { schema: 1; builder: string; coreSha256: string; includeVersion: string;
  title: string; key: string; time: string | null; tempoBpm: number | null; pickup: string | null;
  midiLeadIn: string; scores: number; measures: FormMeasure[];
  verses: { number: number; passes: number[] }[]; sections: { measure: number; names: string[] }[];
  form: unknown[]; texts: { measure: number; atEnd: boolean; text: string }[]; afterText: string[];
  resolved: boolean; unresolved: string[]; order: number[] }
export function parseCoreForm(value: unknown): CoreForm | null
```

- [ ] **Step 1:** In `tools/test_core_form_builder.py` add `test_frontend_fixtures_are_what_the_builder_writes`: for each of the five names, `dump_form(build_form(log, meta))` equals the bytes of `frontend/src/lib/__fixtures__/coreForms/<name>.json`. When the environment variable `UPDATE_FORM_FIXTURES` is `1` the test writes the files instead of comparing. Run it: FAIL (no files).
- [ ] **Step 2:** Run it once with `UPDATE_FORM_FIXTURES=1`, then without: PASS. Read `canthelp.json` and confirm `order` has 32 entries and 26 measures.
- [ ] **Step 3:** `coreForm.test.ts`: `parseCoreForm` returns the object for each of the five fixtures; returns `null` for `null`, a string, `{}`, a fixture with `schema: 2`, a fixture with `measures` not an array, and a fixture with `order` holding a string. Run: FAIL.
- [ ] **Step 4:** Write `coreForm.ts`. `parseCoreForm` checks `schema === 1`, that `measures`, `order`, `sections`, `texts`, `unresolved` are arrays, that `order` holds only numbers, that every measure has a numeric `n`, an array `harmony` and an object `lyrics`, and that `title` and `key` are strings. It does not copy or reshape. Run: PASS.
- [ ] **Step 5:** Commit `Both: five built form files as frontend fixtures, pinned by the builder's test, and the CoreForm types`.

### Task 2: The projection, chords (Web)

**Files:**
- Create: `frontend/src/lib/formProjectionLogic.ts`, `frontend/src/lib/formProjectionLogic.test.ts`

**Interfaces:**
- Consumes: `CoreForm`, `FormMeasure` (Task 1); `lilyToChartKey` (the function `resolveBarstockKeys` in `hooks/useSongViewerHelpers.ts` calls; import it from where that file does); `parseChart` from `lib/chartParser.ts` in tests only.
- Produces:

```ts
export interface FormProjectionOptions { lyrics: boolean }
export function chordToken(h: FormHarmony): string
export function barSlots(measure: FormMeasure, time: string | null, chordBefore: boolean): string[]
export function formToBarstock(form: CoreForm, options: FormProjectionOptions): string
```

**Rules (the spec's section 5, made exact):**
- `chordToken`: `root + text`, plus `'/' + bass` when `bass` is set. `root: null` (N.C.) is `-`. `text: null` (a chord with no name) is `root + '?'`. `optional` adds nothing.
- A beat: for a time `n/d` with `d` 8 and `n` a multiple of 3 above 3, three eighths; otherwise `1/d`. `time: null` is `4/4`. A measure with `len` has as many beats as fit in `len`, at least 1.
- `barSlots`, in this order:
  1. No harmony: `['%']` if `chordBefore`, else `['-']`.
  2. Each chord is placed on a beat. On a beat: that beat. Off a beat: if it falls in the half beat before the next beat and that beat is inside the bar, the next beat, with `>` before the token; otherwise the beat it sounds in.
  3. Two chords on one beat: the later one takes the next beat if it is free and inside the bar; otherwise it is left out and the caller writes a comment line `# bar <n>: <token> is not shown` above that row.
  4. A beat with no chord is `/`, except beats before the bar's first chord, which are `/` if `chordBefore` and `-` if not.
  5. Shortening: if only the first beat holds a chord, one slot. If the bar has an even number of beats and exactly the first beat and the middle beat hold chords, two slots.
- `formToBarstock`:
  - Headers, in this order, then a blank line: `Title: <title>`, `Key: <lilyToChartKey(key)>`, `Tempo: <tempoBpm>` (left out when null), `Time: <time>` (`4/4` when null).
  - Walk `order`. Count each measure's occurrences as you go (the k-th time measure `n` is met).
  - Measure 0 (the pickup) is never a bar of a row. Task 3 uses its words.
  - A measure that begins a section (`sections[].measure`) closes the open row and starts a section: a blank line, then `[<name>]`, where the name is `names[k-1]`, or the last name when there are fewer.
  - Bars are written four to a bars line, `| a | b | c | d |`, slots of a bar joined by one space. A section's last line may be short.
  - With `options.lyrics` false no lyrics lines are written.
  - Not resolved (`resolved === false`): each entry of `texts` is written above the row that holds its measure, as two lines: `;` then the text. Several texts for one row keep their order, each with its own `;`. When resolved, `texts` are not written.

- [ ] **Step 1: Failing tests** in `formProjectionLogic.test.ts`, with a helper `form(partial)` that fills a minimal resolved `CoreForm` (title `T`, key `c`, time `4/4`, tempo 120) and `m(n, harmony, lyrics?)`, `h(at, root, text, extra?)`:
  - `chordToken`: `{root:'Eb',text:'maj7'}` is `Ebmaj7`; `{root:'Eb',text:'',bass:'Bb'}` is `Eb/Bb`; `{root:null,kind:'none',text:'N.C.'}` is `-`; `{root:'C',text:null}` is `C?`; `{root:'C',text:'m7',optional:true}` is `Cm7`.
  - `barSlots` in 4/4, `chordBefore` true unless said: `[C@0]` is `['C']`; `[C@0, F7@1/2]` is `['C','F7']`; `[C@0, F7@3/4]` is `['C','/','/','F7']`; `[C@0, D@1/4, E@1/2]` is `['C','D','E','/']`; `[]` is `['%']`, and `['-']` with `chordBefore` false; `[F7@1/4]` is `['/','F7','/','/']`, and `['-','F7','/','/']` with `chordBefore` false; `[C@0, F7@3/8]` is `['C','/','>F7','/']`; `[C@0, F7@5/16]` is `['C','F7','/','/']`; `[C@0, F7@7/8]` is `['C','/','/','F7']`; `[N.C.@0]` is `['-']`.
  - `barSlots` in 3/4: `[C@0, G@1/2]` is `['C','/','G']`. In 6/8: `[C@0, G@3/8]` is `['C','G']`. With `time` null: as 4/4.
  - `formToBarstock`, five one-chord bars `C, F7, C, C, C`, one section `A` at measure 1, lyrics off, equals exactly:

```
Title: T
Key: C
Tempo: 120
Time: 4/4

[A]
| C | F7 | C | C |
| C |
```

  - A section named `["A1","A2"]` at measure 1 with `order` `[1,2,1,2]`: the text holds `[A1]` then `[A2]`, each followed by `| C | C |`.
  - `tempoBpm: null` writes no `Tempo:` line; `time: null` writes `Time: 4/4`.
  - Not resolved, eight bars, `texts` `[{measure:6, atEnd:false, text:'D.S. al Coda'}]`, lyrics off: the lines after the first row are `;`, `D.S. al Coda`, then the second row. The same form with `resolved: true` holds no `D.S. al Coda`.
  - Two chords on one beat with no free beat after: the row is preceded by `# bar 1: G7 is not shown`.
  - For each of the five fixtures, lyrics off: `parseChart(text)` reports no errors; every bars line holds at most four bars; the bars in all bars lines number `order.filter(n => n !== 0).length`; and that number is 32 for `canthelp`, 64 for `howlong`, 32 for `allofme`. Every `[label]` in the text is one of the fixture's section names.
  Run: FAIL.
- [ ] **Step 2:** Implement. Fractions are parsed from the strings into exact numerator and denominator pairs; no floats.
- [ ] **Step 3:** Run the test file: PASS. If a fixture figure does not hold, stop and report the figure; do not change the expectation.
- [ ] **Step 4:** Commit `Web: a form file projects to BarStock text, chords and sections, four bars to a row`.

### Task 3: The projection, words (Web)

**Files:**
- Modify: `frontend/src/lib/formProjectionLogic.ts`, `frontend/src/lib/formProjectionLogic.test.ts`

**Interfaces:**
- Consumes: Task 2's functions; `alignLyricToSlots` from `lib/chordLyricAlign.ts` and `parseChart` in tests only.
- Produces: `formToBarstock` writes lyrics lines when `options.lyrics` is true. No new export is required.

**Rules:**
- The verse of a bar: for the k-th time a written measure is met in `order`, `lyrics[String(k)]`. No such list, or an empty one: the bar has no words on that pass.
- Each slot of a bar covers the offsets from its beat up to the next slot's beat (the last slot to the end of the bar). A shortened one-slot bar covers the whole bar; a two-slot bar covers each half. A syllable belongs to the slot that covers its `at`.
- A slot's fragment: its syllables joined, with no space after a `begin` or `middle` syllable and one space otherwise.
- A row's lyrics line: for each slot of the row in order, `^` then the fragment. Slots are joined by one space, except that no space is written before a caret when the slot before it ends on a `begin` or `middle` syllable (the word carries on: `la^zy,`). Empty slots at the end of the row are dropped. A row where no slot has words gets no lyrics line.
- The pickup: the words of measure 0 for its pass (same verse rule) are written before the first caret of the row that follows it, then a space.
- In a not-resolved form the `;` and text lines of Task 2 are unchanged.

- [ ] **Step 1: Failing tests:**
  - Bars `[C@0, F@1/2]` with verse 1 `Fish@0, got@1/4, to@1/2, swim@3/4` (all `single`) and `[G@0]` with `la@0 begin, zy,@1/2 end`: the lines are `| C F | G |` and `^Fish got ^to swim ^lazy,`.
  - A word across two slots: `[C@0, F@1/2]` with `la@0 begin, zy@1/2 end` gives `^la^zy`.
  - A pickup: measure 0 with `And@0`, then the bar above: the lyrics line starts `And ^Fish got`.
  - `order` `[1,2,1,2]`, verse 1 and verse 2 on both bars: the second row's words are verse 2's. With verse 2 on bar 1 only: the second row's line holds bar 1's words and nothing for bar 2. With no verse 2 at all: the second row has no lyrics line.
  - Round trip: for the first test's text, `parseChart` then `alignLyricToSlots` on the first pair gives the fragments `Fish got`, `to swim`, `lazy,` at slots 0, 1, 2.
  - Lyrics on and off give the same bars lines, for each of the five fixtures; with lyrics on `parseChart` reports no errors; `canthelp`'s text holds `Fish` in its first lyrics line and `Tell` in the first lyrics line after `[A2]`; `stlouis`'s first lyrics line does not start with `^` (its pickup has words) and no fragment anywhere is a lone space.
  - Review Focus 4: a form with an N.C. bar, a `text: null` chord, `time: null` and `tempoBpm: null`, lyrics on: `parseChart` reports no errors.
  Run: FAIL.
- [ ] **Step 2:** Implement.
- [ ] **Step 3:** Run the file: PASS. Then print `formToBarstock` of `canthelp` and `rhythm` with lyrics on and read them against the rules; put both texts in your report.
- [ ] **Step 4:** Commit `Web: the chords view carries each pass's words under its chords`.

### Task 4: Fetch, availability and the hook (Web)

**Files:**
- Modify: `frontend/src/utils/deviceLibraryLogic.ts` (+ its test), `frontend/src/services/deviceLibraryFetch.ts`
- Create: `frontend/src/utils/chordsViewLogic.ts`, `frontend/src/utils/chordsViewLogic.test.ts`, `frontend/src/hooks/useChordsView.ts`, `frontend/src/hooks/useChordsView.test.tsx`, `frontend/src/content/chordsView.json`

**Interfaces:**
- Consumes: `coreUrl`, `SHA256_RE`, `LIBRARY_ID_PREFIX`, `RELEASE_BUCKET_ORIGIN`, `fetchLibraryFile(url, signal?): Promise<Uint8Array | null>`; `parseCoreForm`, `CoreForm`; `formToBarstock`, `FormProjectionOptions`; `DerivedChart` from `utils/derivedChart.ts`; `lilyToChartKey`.
- Produces:

```ts
// deviceLibraryLogic.ts
export function formUrl(sha256: string): string   // `${RELEASE_BUCKET_ORIGIN}/neonscribe/forms/v1/${sha256}.json`; throws like coreUrl
// deviceLibraryFetch.ts
export function fetchForm(sha256: string, signal?: AbortSignal): Promise<CoreForm | null>  // null: 403, 404, not JSON, not a form
// chordsViewLogic.ts
export function isChordsViewAvailable(chartId: string | undefined, chartVersion: string | undefined): boolean
export function isChordsViewForm(form: CoreForm): boolean          // false when unresolved includes 'multi-score'
export function chordsViewChart(form: CoreForm, sheet: { songID?: string | null; composer?: string | null }, options: FormProjectionOptions): DerivedChart
export function chordsViewContent(held: CoreForm | null, viewer: { kind: string; derived?: boolean; sheetReturn?: unknown } | null, chartVersion: string | undefined, options: FormProjectionOptions): string | null
// useChordsView.ts
export interface ChordsView { available: boolean; busy: boolean; open: () => void;
  content: string | null; lyrics: boolean; setLyrics: (on: boolean) => void }
export function useChordsView(args: { chartId: string | undefined; chartVersion: string | undefined;
  viewer: { kind: string; derived?: boolean; sheetReturn?: unknown } | null;
  sheet: { songID?: string | null; composer?: string | null } | null;
  switchToDerivedChart: (chart: DerivedChart) => void; onUnavailable: (text: string) => void }): ChordsView
```

**Rules:**
- `chordsView.json`: `{ "notAvailable": "The chords view is not available for this chart yet.", "lyricsLabel": "Lyrics" }`.
- `isChordsViewAvailable`: the chart id starts with `neonscribe/` and the version is 64 lowercase hex.
- `chordsViewChart`: `docId` `form:<coreSha256>`, `title` the form's, `chartContent` `formToBarstock(form, options)`, `defaultKey` `lilyToChartKey(form.key)`, `composer` the sheet's or null, `tempoBpm` the form's, `timeSignature` `form.time`, `sourceSongId` the sheet's `songID` or null, `warnings` `[]`.
- `chordsViewContent`: the projected text only when a form is held, `held.coreSha256 === chartVersion`, and the viewer is `kind: 'barstock'` with `derived` true and a `sheetReturn`. Otherwise null.
- `open()`: does nothing when not available or already busy. Sets busy, fetches. On a form that passes `isChordsViewForm`: holds it and calls `switchToDerivedChart(chordsViewChart(...))`. On null, a throw, or a refused form: `onUnavailable(copy.notAvailable)`. Busy ends either way. If `chartVersion` changed, or the viewer stopped being the PDF viewer, while the fetch ran, the result is dropped silently: nothing is held, opened or toasted.
- `lyrics` starts true and is plain state in the hook. `content` is `chordsViewContent(held, viewer, chartVersion, { lyrics })`.

- [ ] **Step 1: Failing tests.** `deviceLibraryLogic.test.ts`: `formUrl(H('a'))` is `https://musicforge-bundles.s3.amazonaws.com/neonscribe/forms/v1/` + 64 `a` + `.json`; a bad hash throws. `chordsViewLogic.test.ts`: availability (a `neonscribe/` id with a hash is true; no hash, a short hash, another prefix, undefined are false); `isChordsViewForm` false for `unresolved: ['multi-score']`, true for `['instruction']` and `[]`; `chordsViewChart` on the `canthelp` fixture has `defaultKey` `Eb`, `docId` starting `form:`, and `chartContent` starting `Title: `; `chordsViewContent` is null with no form, with a version that differs, for a PDF viewer, for a barstock viewer with `derived` and no `sheetReturn` (Review Focus 3), and is text when all three hold; it changes when `lyrics` flips. `useChordsView.test.tsx` (mock `services/deviceLibraryFetch`): `open()` on a good form calls `switchToDerivedChart` once with `docId` `form:<sha>` and `busy` is true in between and false after; null, a rejected fetch and a multi-score form each call `onUnavailable` with the copy and never `switchToDerivedChart` (Review Focus 2 and 5); a second `open()` while busy fetches once; `chartVersion` changing before the fetch resolves calls neither callback (Review Focus 1). Run: FAIL.
- [ ] **Step 2:** Implement. `fetchForm` decodes the bytes as UTF-8, `JSON.parse` in a try, then `parseCoreForm`.
- [ ] **Step 3:** Run the three test files: PASS.
- [ ] **Step 4:** Commit `Web: the form file is fetched on demand and held for the open chart's chords view`.

### Task 5: The mount site (Web)

**Files:**
- Modify: `frontend/src/App.tsx`, `frontend/src/components/PDFViewer.tsx`, `frontend/src/components/BarstockViewer.tsx`, `frontend/src/components/chartOptions/YourViewSection.tsx`, `frontend/src/components/chartSwitcher.test.tsx`, every `App.*.test.tsx` that mocks `./hooks/useDerivedChart`
- Create: `frontend/src/App.chordsView.test.tsx`

**Interfaces:**
- Consumes: `useChordsView`, `ChordsView` (Task 4); `showViewerNotice({ text })`, `openChartId`, `openChartVersion`, `sheetMetadata`, `songViewer.viewer`, `songViewer.switchToDerivedChart` in `App.tsx`.
- Produces: `PDFViewer` prop `chordChartBusy?: boolean`; `BarstockViewer` prop `chordsViewLyrics?: { on: boolean; onChange: (on: boolean) => void }`; `YourViewSettings.lyrics?: { on: boolean; onChange: (on: boolean) => void }`.

**What each parent does:**
- `App.tsx` removes its `useDerivedChart` call and calls `useChordsView` with `chartId: openChartId`, `chartVersion: openChartVersion`, `viewer: songViewer.viewer`, `sheet: sheetMetadata` (its `songID`, and its composer if the metadata has one), `switchToDerivedChart: songViewer.switchToDerivedChart`, `onUnavailable: (text) => showViewerNotice({ text })`.
- It hands `PDFViewer` `onOpenChordChart={chordsView.available ? chordsView.open : undefined}` and `chordChartBusy={chordsView.busy}`.
- It hands `BarstockViewer` `chartContent={chordsView.content ?? v.chartContent}`, and `chordsViewLyrics={chordsView.content !== null ? { on: chordsView.lyrics, onChange: chordsView.setLyrics } : undefined}`. Every other prop stays.
- `PDFViewer`: the "Chord chart" menu row and its toolbar button get `disabled={chordChartBusy}`, `aria-busy={chordChartBusy || undefined}` and `disabled:opacity-50`, as the Print row does. While busy the overflow menu is not closed by the tap that started it being repeated; the first tap still closes the menu and calls `onOpenChordChart` once.
- `BarstockViewer`: passes `chordsViewLyrics` into the `yourView` object as `lyrics`. Nothing else.
- `YourViewSection`: when `yourView.lyrics` is set, a `ToggleRow` with the label from `chordsView.json` `lyricsLabel`, above the barlines row. It never calls `onUpdateRendition`.

- [ ] **Step 1: Failing tests.**
  - `App.chordsView.test.tsx`, built like `App.viewerNotice.test.tsx` (same hoisted state and mocks), with `./components/PDFViewer` and `./components/BarstockViewer` mocked to record their props, `./hooks/useChordsView` NOT mocked, and `./services/deviceLibraryFetch` mocked: (a) with a PDF viewer open on a catalog row whose `chart_id` is `neonscribe/x` and whose `chart_sha256` is 64 hex, `PDFViewer` receives a function as `onOpenChordChart`; with a row that has no hash it receives `undefined`. (b) Calling it with `fetchForm` resolving the `canthelp` fixture (its `coreSha256` set to the row's hash) calls the mocked `switchToDerivedChart` with `chartContent` starting `Title: `. (c) With the viewer then a barstock viewer (`derived: true`, a `sheetReturn`), `BarstockViewer` receives `chartContent` holding a `^`, and `chordsViewLyrics.on` true; calling `chordsViewLyrics.onChange(false)` re-renders it with `chartContent` holding no `^`. (d) A barstock viewer with `derived: true` and no `sheetReturn` receives its own `chartContent` and `chordsViewLyrics` undefined. (e) `fetchForm` resolving null: the notice toast shows the `notAvailable` text.
  - `chartSwitcher.test.tsx`: the "Chord chart" row is disabled and `aria-busy` when `chordChartBusy` is true and one tap calls `onOpenChordChart` once; a `BarstockViewer` given `chordsViewLyrics` shows a "Lyrics" toggle under "Your view" in Chart Options, and toggling it calls `onChange(false)` and never `onUpdateRendition`; one given none shows no such row.
  Run: FAIL.
- [ ] **Step 2:** Implement the four component edits and the `App` wiring. Replace the `useDerivedChart` mock in the other `App.*.test.tsx` files with nothing (the import is gone); `useChordsView` needs no mock there, since it fetches only on `open()`.
- [ ] **Step 3:** Run `npm --prefix <worktree>/frontend test`, `npm --prefix <worktree>/frontend run lint`, and `tsc -b`: all pass, except `useIncludeStamp.import.test.tsx`, which fails on the laptop only.
- [ ] **Step 4:** Commit `Web: the Chord chart row opens the chords view from the form file, with a Lyrics switch under Your view`.

### Task 6: Ship to a draft PR (the controller)

- [ ] The full frontend gates and the backend form tests; the whole-branch review; one fix wave.
- [ ] A headless Edge run on the local dev server (port 5180) against prod's bucket: open All of Me from Browse signed out if the viewer allows it, else with the device-path smoke account's profile; tap "Chord chart"; screenshot with lyrics and with chords alone.
- [ ] Draft PR `Web: the chords view of Eric's charts, from the form file (#1087, Phase 2)`. Not merged. Its body carries the by-eye steps for the preview host (Can't Help Lovin' Dat Man, I Got Rhythm, How Long Has This Been Going On?, St. Louis Blues, All of Me; with lyrics and chords alone; iPad and phone: are the rows square, do the words sit under the right chords, is anything squeezed), and every ruling made while building.
