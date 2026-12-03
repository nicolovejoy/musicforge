# Render on Device Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A user on the render-on-device switch sees every LilyPond chart engraved in the browser from a mirror of their own Drive library, gets the same PDF the server would have made, and keeps the server as the fallback; a user not on the switch sees today's app exactly.

**Architecture:** Four layers (spec "End state"): a score mirror in IndexedDB fed by the Drive list call and by bundle import; an engraver (wrapper port, pass loop, crop) driving the already-hosted engine worker; a rendition cache in the Cache API keyed by (chart version, Include hash, rendition); and one `renderChart` behind the thirteen `generatePDF` call sites, which a pure resolver sends to the mirror or to the server. The bundle is the migration: on the switch the importer writes hosted charts to Drive too, and Drive wins for the same id. Phase 1 is invisible to users; the switch (Phase 2) turns it on per account.

**Tech Stack:** React 18, TypeScript, Vitest, Playwright (headless Edge, port 5180; soak/parity on 5182), vite-plugin-pwa/Workbox, pdfjs-dist 5.4.296, fflate, Firebase/Firestore, Flask backend on Fly, Python 3.10 (system), PyMuPDF for the parity compare, `@sightread/lilypond-wasm` 0.2.0 pinned as build `0.2.0-mf1`.

**Spec:** `docs/superpowers/specs/2026-11-03-render-on-device-design.md` (pieces 1 to 12, gates A to E). Engine protocol and hosting: `docs/superpowers/specs/2026-10-31-lilypond-engine-hosting.md`.

## Global Constraints

- Web + Backend. iOS is frozen; nothing here touches `MusicForge/`.
- The server render route, the S3 PDF cache and the prewarm are untouched until L12 (spec "Non-goals").
- Compile timeout: the engine client's, 60 s per compile (5 min for the load); up to three passes (`MAX_PASSES = 3`).
- Parity: crop box within 1 pt; the hosting spec's 2% size rule is the floor; the raster threshold is the builder's to set from the first run and record in the harness.
- The oracle is never prod's render route: prewarmed S3 PDFs for default keys, a backend run on the mini (`ssh nico@mini.local`, rsync'd repo) for transpositions and params.
- Bundle format bumps to `musicforge-bundle/3`; the importer reads 2 and 3. First import is 845 files, sequential Drive writes, progress shown. The Include tree is 556 KB, 106 files on disk; `includeVersion` is the 12-char sha256 over `Include/*.ily` (`build_catalog.py:149-163`).
- Drive wins over hosted for the same id, always, while on the switch. The mirror holds the whole library of text scores (about 4 MB for 845 Cores).
- The switch is a rules-guarded per-user flag set by an admin route, never a Settings toggle. Order: Nico, Eric, two testers, everyone at L12.
- Engine delivery (Workbox `CacheFirst`, `vercel.json` entries, source mirror) lands before Nico's switch goes on in prod.
- Gate C: a Safari tab on the oldest iPad in use, 300 compiles in one session.
- Tests and tsc run from `frontend/` (`npm test -- <file>`, `npx tsc -b`); CI blocks on `npm run lint`. Backend tests on system python3 (CI's file list, `.github/workflows/ci.yml:262`). Browser work headless, Edge (`channel: 'msedge'`). Reader-facing strings live in copy modules, never inline in components.
- Worktree: `/Users/nico/src/musicforge-wt/render-on-device`, branch `web/render-on-device-p1` (later phases branch per PR). File tools only, absolute paths, no `cd` in Bash. Edits inside `lilypond-data` are scratch and are discarded.
- Commits are "Web:" / "Backend:" / "Both:" prefixed and end with `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.

## Review Focus

1. The wrapper the browser writes is byte-identical to the server's for the same inputs, octave marks included (Task 1.2 test `matches the server wrapper for ef treble +1 with params`, Task 1.6 parity run).
2. A later pass that fails never costs the user the PDF pass one made, and a pass-one failure with the include is retried once without it (Task 1.5 tests `ships pass 1 when pass 2 throws` and `retries pass 1 without the include`).
3. With the switch off, every one of the thirteen call sites sends exactly the request it sends today (Task 2.7 test `switch off: generatePDF receives the same arguments`).
4. A chart hosted under an id the user also holds in Drive shows one shelf row, and the mirror copy wins only on the switch (Task 2.6 tests `drive wins on the switch`, `both rows kept off the switch`).
5. The base octave reaches the browser wrapper from the manifest first and the catalog row second, so the twelve `whatkey_octave` songs render at the same octave on both paths (Task 2.3 test `baseOctave from the wrapper`, Task 2.7 test `renderOctave prefers the manifest`).

## Phases

- **Phase 1, "Engrave here"** (pieces 2, 3, 4, 12). No user-visible change. The wrapper and key arithmetic port, the page-start pass loop and crop, the parity harness and its oracle, and engine delivery (Workbox rule, deploy step with `vercel.json` entries, source mirror). Merges as one PR; the only prod smoke is "nothing changed".
- **Phase 2, "The mirror and the bundle"** (pieces 5, 6, 7, 8, 1, 10, 11). Score mirror in IndexedDB, Drive sync, bundle format 3 with Include and `baseOctave`, the importer flag, the rendition cache key, the resolver and `renderChart` behind the thirteen call sites, the switch, the fallback. Tasks are at file/interface/test level; each gets its steps expanded when the phase starts.
- **Phase 3, "Nico on the path"** (piece 9, gate B). Update check against Eric's GitHub releases, the profile field, "Check now" in Settings, the admin flips Nico's switch, the week of use.
- **Phase 4, "Gates C to E and L12 deletions."** Tasks with done-tests only.

---

## Phase 1: Engrave here

### Task 1.1: Key arithmetic port

**Files:**
- Create: `frontend/src/engine/lilypond/keyArithmetic.ts`
- Test: `frontend/src/engine/lilypond/keyArithmetic.test.ts`
- Reference (read only): `app.py:1437-1461` (`KEYS_CHROMATIC`, `TRANSPOSITION_INTERVALS`, `INSTRUMENTS`), `app.py:1464-1489` (`get_key_offset`), `app.py:1492-1548` (`calculate_optimal_octave`), `app.py:1551-1590` (`concert_to_written`), `transpose_chart.py:108-116` (`normalize_concert_key`, which mirrors `frontend/src/utils/normalizeKey.ts`).

**Interfaces:**
- Consumes: `normalizeKey` from `@/utils/normalizeKey` (the client twin of `normalize_concert_key`); `Transposition` from `@/types/catalog`.
- Produces:
  ```ts
  export const KEYS_CHROMATIC: readonly string[]            // same twelve, same order as app.py:1438
  export const TRANSPOSITION_INTERVALS: Readonly<Record<Transposition, number>>  // C 0, Bb 2, Eb 9
  export interface InstrumentRange { transposition: Transposition; clef: 'treble' | 'bass'; range: readonly [number, number] | null }
  export const INSTRUMENTS: Readonly<Record<string, InstrumentRange>>   // the eleven labels of app.py:1449-1461
  export function getKeyOffset(fromKey: string, toKey: string): number
  export function concertToWritten(concertKey: string, transposition: Transposition): string
  export function calculateOptimalOctave(
    range: { low: number; high: number } | null, defaultKey: string, concertKey: string, instrumentLabel: string,
  ): number
  ```
  `calculateOptimalOctave` takes the song range as an argument (the server reads it from catalog.db at `app.py:1504`; the client has it on the row as `low_note_midi` / `high_note_midi`). Ported for parity only: the viewer keeps sending an explicit `octave_offset` (`api.ts:153-155`).

- [ ] **Step 1: Write the failing tests.**
  ```ts
  it('getKeyOffset: signed shortest interval', () => {
    expect(getKeyOffset('c', 'ef')).toBe(3); expect(getKeyOffset('c', 'g')).toBe(-5);
    expect(getKeyOffset('Eb', 'C')).toBe(-3); expect(getKeyOffset('df', 'cs')).toBe(0);
    expect(getKeyOffset('efm', 'f')).toBe(2); expect(getKeyOffset('x', 'c')).toBe(0);
  });
  it('concertToWritten: Bb/Eb intervals and the flat-spelling rule (#33)', () => {
    expect(concertToWritten('ef', 'Bb')).toBe('f'); expect(concertToWritten('c', 'Eb')).toBe('a');
    expect(concertToWritten('df', 'C')).toBe('df'); expect(concertToWritten('cs', 'C')).toBe('cs');
    expect(concertToWritten('e', 'Bb')).toBe('fs'); expect(concertToWritten('Db', 'Eb')).toBe('bf');
    expect(concertToWritten('zz', 'Bb')).toBe('zz');
  });
  it('calculateOptimalOctave: 0 for a rangeless instrument or song', () => {
    expect(calculateOptimalOctave({ low: 60, high: 72 }, 'c', 'c', 'Piano')).toBe(0);
    expect(calculateOptimalOctave(null, 'c', 'c', 'Trumpet')).toBe(0);
  });
  it('calculateOptimalOctave: stays at 0 unless a shift fits strictly better; prefers up on a tie', () => {
    expect(calculateOptimalOctave({ low: 60, high: 66 }, 'c', 'c', 'Trumpet')).toBe(0);   // fits at 0 and +1: stay
    expect(calculateOptimalOctave({ low: 48, high: 72 }, 'c', 'c', 'Trumpet')).toBe(1);   // 20/24 at 0, 22/24 at +1
  });
  ```
- [ ] **Step 2: Run** `npm test -- src/engine/lilypond/keyArithmetic.test.ts` from `frontend/`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the signatures above. Octave search order `[0, 1, -1, 2, -2]` with strict `>` (`app.py:1522-1546`). Enharmonic map `df→cs, gf→fs, ds→ef, as→bf, gs→af`; flat inputs `c df ef f gf af bf`; sharp-to-flat `cs→df, fs→gf` (`app.py:1570-1588`).
- [ ] **Step 4: Run** the test file. Expected: PASS.
- [ ] **Step 5: Commit** `Web: key arithmetic port for the browser engraver (get_key_offset, concert_to_written, optimal octave)`.

### Task 1.2: Wrapper port

**Files:**
- Create: `frontend/src/engine/lilypond/wrapperLogic.ts`
- Test: `frontend/src/engine/lilypond/wrapperLogic.test.ts`
- Reference (read only): `app.py:1315-1317` (`base_clef`), `app.py:1357-1400` (param vocabulary: `KNOWN_STRING_PARAMS = {lyricsLanguage, alternateChords, singerGender, whatClef, singerPreset}`), `app.py:1633-1637` (`_escape_ly_string`), `app.py:1640-1711` (`generate_wrapper_content`), `app.py:1976-1986` (`render_octave`: `whatkey_octave` added for treble + standard only), `tools/spike/lilypond-wasm/charts.mjs` (an earlier partial port, superseded by this file).

**Interfaces:**
- Produces:
  ```ts
  export interface WrapperInput {
    /** The `\include` target as the wrapper writes it, e.g. '../Core/all-of-me.ly'. */
    coreInclude: string
    /** The WRITTEN key, LilyPond name ('ef'); the caller has already applied concertToWritten. */
    writtenKey: string
    /** 'treble' | 'bass', optionally with _8/_15/^8/^15. */
    clef: string
    /** octaveOffset + baseOctave as renderOctave() computes it. */
    renderOctave: number
    params?: Readonly<Record<string, string | boolean>>
  }
  export const KNOWN_STRING_PARAMS: ReadonlySet<string>
  export function baseClef(clef: string): string
  export function escapeLyString(value: string): string
  export function renderOctave(octaveOffset: number, baseOctave: number, clef: string, source: 'standard' | 'custom'): number
  export function generateWrapperContent(input: WrapperInput): string
  ```
- `whatKey` rule (the algorithm the tests do not fully determine): start from `writtenKey`; when `baseClef(clef) === 'bass'` append one `,`; then append `'` × `renderOctave` when positive or `,` × |renderOctave| when negative. `bassKey` is `writtenKey` with trailing commas stripped. `whatClef` is `params.whatClef ?? clef`; `singerPreset` is popped and escaped into `subtitle`, else `subtitle = ""`. Param lines sorted by name, string params quoted, booleans `##t`/`##f`, `whatClef` and `singerPreset` skipped. Template, blank lines and trailing newline exactly as `app.py:1699-1711` (`\version "2.24.0"`, `\include "english.ly"`).

- [ ] **Step 1: Write the failing tests.** One fixture per case holds the exact server string (copy it from `app.py:1699-1711`, filled by hand):
  ```ts
  it('matches the server wrapper for ef treble +1 with params', () => {
    expect(generateWrapperContent({ coreInclude: '../Core/all-of-me.ly', writtenKey: 'ef', clef: 'treble', renderOctave: 1,
      params: { lyricsLanguage: 'fr', hideLyrics: true } })).toBe(SERVER_EF_TREBLE_UP1);   // whatKey = ef' ; hideLyrics before lyricsLanguage
  });
  it('bass clef starts one octave down and stacks the offset', () => {
    expect(generateWrapperContent({ coreInclude: '../Core/x.ly', writtenKey: 'f', clef: 'bass', renderOctave: -1 })).toContain("whatKey = f,,\nbassKey = f\n");
    expect(generateWrapperContent({ coreInclude: '../Core/x.ly', writtenKey: 'f', clef: 'bass_8', renderOctave: 0 })).toContain("whatKey = f,\n");
  });
  it('no params: one blank line between whatClef and the include', () => { /* `whatClef = "treble"\n\n\\include` */ });
  it('whatClef param overrides the clef line; singerPreset is escaped into subtitle and not emitted as a param', () => { /* params { whatClef: 'treble_8', singerPreset: 'Rosemary "Clooney" Key (F)' } */ });
  it('renderOctave adds the base octave for treble + standard only', () => {
    expect(renderOctave(1, 1, 'treble', 'standard')).toBe(2); expect(renderOctave(1, 1, 'bass', 'standard')).toBe(1);
    expect(renderOctave(0, 1, 'treble_8', 'custom')).toBe(0);
  });
  ```
- [ ] **Step 2: Run** `npm test -- src/engine/lilypond/wrapperLogic.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** per the interfaces and the rule above. No network, no engine import.
- [ ] **Step 4: Run** the test file and `npx tsc -b`. Expected: PASS.
- [ ] **Step 5: Commit** `Web: generate_wrapper_content ported to the browser engraver`.

### Task 1.3: Page-start pass decisions

**Files:**
- Create: `frontend/src/engine/lilypond/pageStartPasses.ts`
- Test: `frontend/src/engine/lilypond/pageStartPasses.test.ts`
- Reference (read only): `page_start_passes.py` (`MAX_PASSES = 3`, `parse_page_starts`, `render_settings`, `next_action`; the source of truth), `tools/spike/lilypond-wasm/passes.mjs` (a JS port of the same, tested by `passes.test.mjs`; port it to TS unchanged).

**Interfaces:**
- Produces:
  ```ts
  export const MAX_PASSES = 3
  export type Location = readonly [bar: number, num: number, den: number]
  export interface PageStarts { pages: number; starts: readonly Location[] }
  export type ActionKind = 'done' | 'recompile' | 'capped' | 'prune' | 'covered' | 'revert'
  export interface Action { kind: ActionKind; locations: readonly Location[] }
  export function parsePageStarts(text: string): PageStarts           // throws Error on a malformed sidecar
  export function renderSettings(reportFile: string, locations: readonly Location[], includePath: string): string
  export function nextAction(passNumber: number, inputLocations: readonly Location[], result: PageStarts, pruning?: boolean): Action
  ```

- [ ] **Step 1: Write the failing tests** by porting every case of `tools/spike/lilypond-wasm/passes.test.mjs` to Vitest, names kept, plus `it('sidecar without the final end line is rejected as truncated')`.
- [ ] **Step 2: Run** `npm test -- src/engine/lilypond/pageStartPasses.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** by porting `passes.mjs` with types; keep the Python's names and rules (file-head comment says so, as `passes.mjs:1` does).
- [ ] **Step 4: Run** the test file. Expected: PASS.
- [ ] **Step 5: Commit** `Web: page_start_passes ported to TypeScript for the browser pass loop`.

### Task 1.4: Crop measurement

**Files:**
- Create: `frontend/src/engine/lilypond/cropLogic.ts` (pure), `frontend/src/engine/lilypond/measureCrop.ts` (pdf.js shell)
- Test: `frontend/src/engine/lilypond/cropLogic.test.ts`
- Reference (read only): `crop_detector.py:107-199` (`detect_content_bounds_fast` is `detect_bounds`, `crop_detector.py:199`; the handler calls it at `app.py:2646`): first page only, raster at 36 dpi, white threshold 250, every 4th pixel sampled along the scan, trims scaled by 2 back to 72 dpi, padding 20 pt subtracted, floored at 0; `to_dict` rounds to one decimal (`crop_detector.py:19-25`). pdf.js worker setup as `PDFViewer.tsx:68`.

**Interfaces:**
- Produces:
  ```ts
  export interface CropRasterOptions { threshold: number; step: number; scale: number; padding: number }   // 250, 4, 2, 20
  export const SERVER_CROP_OPTIONS: CropRasterOptions
  /** RGBA samples of page 1 at 36 dpi; returns trims in PDF points as crop_detector does. */
  export function cropFromRaster(rgba: Uint8ClampedArray, width: number, height: number, opts?: CropRasterOptions): CropBounds
  export async function measureCrop(pdf: Uint8Array): Promise<CropBounds | null>   // null on any pdf.js failure (fail-soft, as app.py:2650-2652)
  ```
  `CropBounds` is `@/types/pdf` (`top/bottom/left/right`, points to trim). `measureCrop` renders page 1 with pdfjs-dist at scale 0.5 (72 dpi × 0.5 = 36 dpi) into an `OffscreenCanvas` when available, else a detached `<canvas>`, and calls `cropFromRaster`. The crop is in the PDF's own page units (Cairo 596×842), so the viewer's math does not change.

- [ ] **Step 1: Write the failing tests** for `cropFromRaster` on synthetic rasters (`Uint8ClampedArray` filled 255, then a rectangle set to 0):
  ```ts
  it('black rectangle at (10,10)-(20,20) in 100x100: trims scaled x2 minus 20 pt padding, floored at 0', () => {
    expect(cropFromRaster(raster, 100, 100)).toEqual({ top: 0, bottom: 138, left: 0, right: 138 });
  });
  it('all white: zero trims, not null (the fast detector returns bounds either way)', ...);
  it('a lone grey pixel at 249 counts as content; 250 does not', ...);
  it('content only in a column the 4-pixel stride skips is still found by the orthogonal scan', ...);
  ```
- [ ] **Step 2: Run** `npm test -- src/engine/lilypond/cropLogic.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** both files. Round each trim to one decimal as `to_dict` does.
- [ ] **Step 4: Run** the test file and `npx tsc -b`. Expected: PASS.
- [ ] **Step 5: Commit** `Web: crop measured in the browser with the crop_detector rule`.

### Task 1.5: The pass loop

**Files:**
- Create: `frontend/src/engine/lilypond/engraver.ts`
- Test: `frontend/src/engine/lilypond/engraver.test.ts` (a scripted fake `LilyPondEngine`, as `lilypondEngineClient.test.ts` fakes the worker)
- Reference (read only): `app.py:2213-2215` (60 s first pass, 90 s total budget for passes two and three, 5 s minimum), `app.py:2217-2226` (outcome names), `app.py:2304-2504` (`compile_lilypond_with_page_starts`), `tools/spike/lilypond-wasm/render.mjs` (a partial JS loop without the fallbacks; superseded), `frontend/src/engine/lilypond/lilypondEngineClient.ts:71-77` (`LilyPondEngine`), `lilypondEngineLogic.ts:19-38` (`CompileInput`, `CompileOutput`), `frontend/scripts/lilypond-engine/soak.mjs:44,89-94` (how the settings file and `includeSettings` are passed today).

**Interfaces:**
- Consumes: `LilyPondEngine.compile`, Task 1.3, Task 1.4.
- Produces:
  ```ts
  export const WRAPPER_NAME = 'Generated/score.ly'
  export const SETTINGS_NAME = 'Generated/pagestart-settings.ly'
  export const REPORT_FILE = '/output/score.pagestarts'
  export const PAGE_START_INCLUDE_NAME = 'lilypond/page-start-clef-key.ily'
  export type PageStartOutcome = 'converged' | 'converged-with-extras' | 'capped' | 'single-page' | 'fell-back' | 'without-include'
  export interface EngraveJob {
    wrapper: string
    /** Include/*, Core/<x>.ly and lilypond/page-start-clef-key.ily, as the engine's files map. */
    files: Readonly<Record<string, string | Uint8Array>>
  }
  export interface EngraveResult {
    pdf: Uint8Array; pages: number | null; pageStarts: readonly Location[]
    outcome: PageStartOutcome; passes: number; shippedPass: number; crop: CropBounds | null
    elapsedMs: number; detail: string; logs: readonly string[]
  }
  export interface EngraveOptions { totalBudgetMs?: number; minPassMs?: number; now?: () => number; measureCrop?: (pdf: Uint8Array) => Promise<CropBounds | null> }
  export async function engraveWithPageStarts(engine: Pick<LilyPondEngine, 'compile'>, job: EngraveJob, opts?: EngraveOptions): Promise<EngraveResult>
  ```
- Fallback rules (the algorithm; mirror `app.py:2386-2494`): pass one runs with the settings file; a `compile` error on pass one is retried once without `includeSettings` (outcome `without-include`); no PDF there either, the error propagates. A pass-one `timeout`/`crash`/`worker` error propagates. After pass one, the loop follows `nextAction`; any later-pass failure (error of any kind, missing or unparseable sidecar, budget under `minPassMs` left of `totalBudgetMs` = 90 000) ships the best earlier PDF: the covering pass when a prune was asked for (`converged-with-extras`), else the last pass with a PDF (`fell-back`). A pass that returns a PDF but an unusable sidecar is the best so far unless a covering pass exists. `single-page` when pass one reports one page. Crop is measured once on the shipped PDF.

- [ ] **Step 1: Write the failing tests** with a fake engine whose `compile` replies are scripted per pass (each reply: `pdf` bytes, `files['score.pagestarts']` text or absent, or a thrown `LilyPondEngineError` of a given kind):
  ```ts
  it('single page: one pass, outcome single-page, ships pass 1')
  it('two pages: pass 2 forces the reported start and converges; ships pass 2 with its locations')
  it('ships pass 1 when pass 2 throws a compile error (fell-back)')
  it('ships pass 1 when pass 2 times out (fell-back); the error does not propagate')
  it('retries pass 1 without the include when pass 1 wrote no PDF (without-include)')
  it('propagates when the retry without the include fails too')
  it('a prune pass with a bad sidecar ships the covering pass (converged-with-extras)')
  it('a third pass that still does not cover is capped')
  it('skips a later pass when less than minPassMs of the budget is left and ships the last PDF')
  it('passes the settings file as includeSettings and the sidecar report path as REPORT_FILE')
  it('measures crop once, on the shipped PDF')
  ```
- [ ] **Step 2: Run** `npm test -- src/engine/lilypond/engraver.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `engraver.ts`. The settings file content is `renderSettings(REPORT_FILE, locations, '/input/' + PAGE_START_INCLUDE_NAME)` (the spike's path convention, `render.mjs:9`); the compile input is `{ source: job.wrapper, files: { ...job.files, [SETTINGS_NAME]: settings }, filename: WRAPPER_NAME, includeSettings: SETTINGS_NAME }`.
- [ ] **Step 4: Run** the test file, `npx tsc -b`, `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `Web: the page-start pass loop runs in the browser with the server's fallbacks`.

### Task 1.6: Parity harness and oracle

**Files:**
- Create: `frontend/scripts/lilypond-engine/parity.mjs` (engraves through Tasks 1.2 to 1.5 in headless Edge, as `soak.mjs` does), `frontend/scripts/lilypond-engine/parity-cases.mjs` (case list: every Core at its default key; a sample of transpositions, clefs, octaves and params), `tools/parity_oracle.py` (produces oracle PDFs + sidecars on the mini or from S3), `tools/parity_compare.py` (PyMuPDF compare; grows from `tools/spike/lilypond-wasm/compare.py`), `frontend/scripts/lilypond-engine/parity-threshold.json` (the recorded thresholds)
- Test: `tools/test_parity_compare.py` (synthetic PDFs: identical, one shifted glyph, one page fewer)
- Reference (read only): `tools/prewarm_pdfs.py:1-40` (imports app.py's own `_compute_lilypond_cache_target`, `_handle_lilypond_generate`; the mini rig), `app.py:1990-1996` (S3 key `generated/<slug>-<key>-<transposition>-<clef>-<render_octave>[-<p_hash>].pdf`, metadata `crop`, `pageStarts`, `includeVersion`), `soak.mjs:52-76` (Vite on 5182, Edge, the engine origin page), `tools/spike/lilypond-wasm/sources-node.mjs` (reads Include recursively and the page-start include), `compare.py:15` (`MAX_PIXEL_FRACTION = 0.0011`, the spike's gate-1 value).

**Interfaces:**
- `tools/parity_oracle.py --cases CASES.json --out DIR [--from-s3 | --compile] [--apply]`: dry-run lists what it would fetch or compile. `--from-s3` HEADs/GETs `generated/<file_base>.pdf` (default keys, prewarmed) and writes `<file_base>.pdf` + `<file_base>.json` `{ pages, pageStarts: "<marker>", crop, includeVersion, coreModified }` from the object's metadata; `--compile` runs `generate_wrapper_content` + `compile_lilypond_with_page_starts` + `detect_bounds` from `app.py` (never the HTTP route, never on Fly) and writes the same pair. The case key is `file_base` as `app.py:1990-1996` forms it, so both sides name files the same way.
- `parity.mjs --oracle DIR [--cases FILE] [--port 5182] [--out DIR]`: for each case builds the wrapper with Task 1.2 (`concertToWritten`, `renderOctave` with the catalog row's `whatkey_octave` read from `catalog/` or an exported JSON), engraves with Task 1.5, writes `<file_base>.pdf` and `.json` `{ pages, pageStarts, crop, outcome, passes, ms }`.
- `tools/parity_compare.py --oracle DIR --ours DIR [--threshold parity-threshold.json]`: per case: page count equal; page-start locations equal; each crop edge within 1 pt; PDF size within 2% (floor); per-page raster difference fraction at 72 dpi ≤ `rasterFraction` (start at 0.0011; builder records the first run's value in `parity-threshold.json` with the date). Exit 1 on any failure; prints a table and writes `parity-report.json`.

- [ ] **Step 1: Write the failing compare test** (`tools/test_parity_compare.py`): identical PDFs pass; a one-page-fewer PDF fails on `pages`; a crop differing by 1.5 pt fails on `crop`; a raster difference above the threshold fails on `raster`.
- [ ] **Step 2: Run** `python3 -m pytest -q tools/test_parity_compare.py`. Expected: FAIL.
- [ ] **Step 3: Implement** the four scripts. `parity.mjs` reads Cores and Include from the lilypond-data checkout read-only (`MF_LILYPOND_DATA`, as `soak.mjs:12`). The Core file is placed in the engine's files map as `Core/<song-id>.ly` and the wrapper includes `../Core/<song-id>.ly`; the Include tree as `Include/<name>` (recursive, `.ily` and `.ly`, as `sources-node.mjs:11-13`).
- [ ] **Step 4: Run** the compare test (PASS), then the harness on the laptop: `node frontend/scripts/lilypond-engine/fetch-engine.mjs`, `python3 tools/parity_oracle.py --cases ... --out /tmp/oracle --from-s3 --apply` (reads only; the S3 read is Nico's call if the classifier stops it), `node frontend/scripts/lilypond-engine/parity.mjs --oracle /tmp/oracle`, `python3 tools/parity_compare.py ...`. Expected: a report; record the raster value, fix any wrapper or loop divergence found, re-run. Transpositions and params: `--compile` on the mini (`ssh nico@mini.local`, rsync'd repo), results rsync'd back.
- [ ] **Step 5: Commit** `Both: parity harness for the browser engraver (oracle from S3 and the mini, PyMuPDF compare)`.

### Task 1.7: Engine delivery: runtime cache, deploy step, page-start include

**Files:**
- Modify: `frontend/vite.config.ts:50-69` (Workbox block), `frontend/vercel.json` (headers + the catch-all rewrite), `frontend/scripts/vercel-build.mjs:14-29` (`runVercelBuild`), `frontend/scripts/vercel-build.test.mjs`, `frontend/engine/lilypond/engine-pin.json` (`ours` list), `frontend/scripts/lilypond-engine/fetch-engine.mjs:89-93` (copy step), `frontend/src/engine/lilypond/lilypondEngineLogic.ts:8-17` (add `pageStartIncludeUrl`)
- Create: `frontend/scripts/lilypond-engine/sw-rule.test.mjs` (reads `dist/sw.js`)
- Reference: hosting spec "Service worker" and "Vercel" sections; `vite.config.ts:59` (`globIgnores: ['engine/**']` already).

**Interfaces:**
- Workbox `runtimeCaching` entry: `urlPattern: ({ url }) => url.pathname.startsWith('/engine/lilypond/')`, `handler: 'CacheFirst'`, `options: { cacheName: 'musicforge-engine-v1', cacheableResponse: { statuses: [200] }, expiration: { maxEntries: 60, maxAgeSeconds: 365 * 24 * 3600 } }`. Covers the JavaScript too (`worker.mjs`, `runtime.mjs`, `lilypond.mjs`) and the page-start include.
- `vercel.json`: `"headers": [{ "source": "/engine/lilypond/(.*)", "headers": [{ "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }] }]`; the catch-all `{ "source": "/:path*", "destination": "/index.html" }` becomes `{ "source": "/((?!engine/).*)", "destination": "/index.html" }` so a missing engine file is a 404, not the shell. (`/api/` and `/__/auth/` rewrites stay above it as today.)
- `runVercelBuild({ ..., runFetchEngine })` runs `fetch-engine.mjs` before `npm run build` in every environment (the engine is now a caller's dependency); the npm cache dir `node_modules/.cache/lilypond-engine/` is what Vercel's build cache keeps; a fetch failure fails the build.
- `engine-pin.json` gains `"fromRepo": ["lilypond/page-start-clef-key.ily"]`, copied by `fetch-engine.mjs` from the repo root into the served dir as `page-start-clef-key.ily` and listed in `manifest.json`; `pageStartIncludeUrl(build = ENGINE_BUILD, basePath = ENGINE_BASE_PATH): string`. The engraver's caller (Phase 2) fetches it once per session.

- [ ] **Step 1: Write the failing tests.** `vercel-build.test.mjs`: `runFetchEngine` is awaited before `runBuild` in production and preview; a rejected fetch rejects the build. `sw-rule.test.mjs`: after `npm run build`, `dist/sw.js` contains `musicforge-engine-v1` and `/engine/lilypond/`. `fetch-engine` is exercised by running it: the served dir has `page-start-clef-key.ily` and `manifest.json` lists it.
- [ ] **Step 2: Run** `npm run test:backend-readiness` and `node --test scripts/lilypond-engine/sw-rule.test.mjs` from `frontend/`. Expected: FAIL.
- [ ] **Step 3: Implement** the five edits.
- [ ] **Step 4: Run** the tests, `npm run build`, `npx tsc -b`, `npm run lint`. Then a headless check: `vite preview` on 5182, Playwright opens `/`, waits for the SW to activate, loads the engine through the client (as `soak.mjs:81-85`), reloads, loads again, and asserts the second `lilypond.wasm` response has `fromServiceWorker() === true`. Expected: PASS.
- [ ] **Step 5: Commit** `Web: engine delivery: Workbox CacheFirst for /engine/lilypond/, immutable headers, 404 for a missing engine file, fetch-engine in the deploy step`.

### Task 1.8: Source mirror in a bucket we own

**Files:**
- Create: `frontend/scripts/lilypond-engine/mirror-sources.mjs`, `frontend/engine/lilypond/source-mirror.json`
- Modify: `frontend/engine/lilypond/source-offer.html` (links from `source-mirror.json` when present), `frontend/scripts/lilypond-engine/fetch-engine.mjs:95-114` (page fill)
- Test: `frontend/scripts/lilypond-engine/mirror-sources.test.mjs` (page fill from a fixture json; the manifest of files to mirror from `build/sources.json`)
- Reference: hosting spec "Licensing" (tarball, the 16 archives in `build/sources.json`, the PCRE2 archive GLib's build fetches); CLAUDE.md `musicforge-pdfs` bucket (the same AWS account).

**Interfaces:**
- `mirror-sources.mjs [--bucket musicforge-engine-sources] [--apply]`: downloads the npm tarball and each archive, verifies the sha256 from `build/sources.json` and `engine-pin.json`, uploads with `aws s3 cp` under `lilypond-wasm/<upstream version>/<name>`, writes `source-mirror.json` `{ bucketUrl, files: [{ name, sha256, url }] }`. The PCRE2 archive's URL and sha256 are taken from GLib's subproject wrap at upstream's pinned commit and recorded in the same json. Dry-run default; Nico runs `--apply` (the classifier blocks prod writes).
- The source-offer page lists the mirror URL first for each file and upstream's URL second.

- [ ] **Step 1: Write the failing test** (page fill with mirror links; the file list equals `sources.json` + tarball + PCRE2).
- [ ] **Step 2: Run** `node --test scripts/lilypond-engine/mirror-sources.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Hand Nico the `--apply` command and the bucket policy (public read on that prefix only).
- [ ] **Step 4: Run** the test (PASS); after Nico's upload, `curl -sI` each mirror URL is 200 and the tarball's sha256 equals `engine-pin.json`'s `tarballSha256`.
- [ ] **Step 5: Commit** `Web: engine source mirror in our own bucket; the source offer points there`.

---

## Phase 2: The mirror and the bundle

Each task below gets its steps expanded (TDD, exact assertions) when the phase starts; the Files / Interfaces / tests are the decisions.

### Task 2.1: Score mirror (piece 5)

**Files:**
- Create: `frontend/src/storage/scoreMirrorLogic.ts` (pure), `frontend/src/storage/scoreMirror.ts` (IndexedDB shell + `InMemoryScoreMirror`)
- Test: `scoreMirrorLogic.test.ts`; `scoreMirror.test.ts` round-trips through `fake-indexeddb` (new pinned devDependency; the frontend uses no IndexedDB today)
- Reference: `driveChartStore.ts:52-66` (per-instance text cache keyed by `(id, updatedAt)`; `updatedAt` can be `''`), `pdfCacheStorage.ts:53-55` (fail-soft when storage is unavailable).

**Interfaces:**
```ts
export interface MirroredScore { key: string /* drv:<fileId>, always: an edited copy and the pristine copy of one chart id are two scores */; chartId?: string; fileId: string; form: 'lilypond' | 'barstock'; version: string /* sha256 or '' */; updatedAt: string; text: string; baseOctave?: number; release?: number; includeVersion?: string }
export interface MirrorHead { key: string; fileId: string; version: string; updatedAt: string }
export interface MirroredInclude { includeVersion: string; release?: number; files: Readonly<Record<string, string>> }
export interface MirroredPdf { fileId: string; version?: string; blob: Blob; lastUsedAt: number }
export interface ScoreMirror {
  getScore(key: string): Promise<MirroredScore | undefined>
  findByChartId(chartId: string): Promise<readonly MirroredScore[]>   // index on chartId; pristine copies (non-empty version) first, then by key
  putScores(scores: readonly MirroredScore[]): Promise<void>
  deleteScores(keys: readonly string[]): Promise<void>
  listHeads(): Promise<readonly MirrorHead[]>
  getInclude(includeVersion: string): Promise<MirroredInclude | undefined>
  putInclude(set: MirroredInclude): Promise<void>
  getPdf(fileId: string): Promise<MirroredPdf | undefined>
  putPdf(pdf: MirroredPdf): Promise<void>          // LRU over MIRROR_PDF_MAX_ENTRIES (builder sets; 40 to start)
}
export function createScoreMirror(dbName?: string): ScoreMirror      // DB 'musicforge-mirror' v1, stores scores/includes/pdfs
export class InMemoryScoreMirror implements ScoreMirror
export function planMirrorSync(listed: readonly StoredChart[], heads: readonly MirrorHead[]): { fetch: StoredChart[]; drop: string[] }
export function mirrorKeyOf(chart: Pick<StoredChart, 'id'>): string   // `drv:${id}`
```
`planMirrorSync` rule: a text-format chart (`lilypond` or `barstock`) is fetched when it has no head, when its `updatedAt` differs from the head's, or when its `updatedAt` is `''` (an empty modifiedTime is never a hit, `driveChartStore.ts:60-62`); a head whose `fileId` is not listed, or is listed under a different key, is dropped; every listed file is its own key, so two copies of one chart id are both fetched and kept; `pdf-upload` is never planned here (mirrored on first open, Task 2.7).

**Tests must pass:** `planMirrorSync: new, changed, unchanged, empty modifiedTime, gone`; `mirrorKeyOf: drv:<id> always`; `findByChartId: pristine first, then by key`; `round-trip scores, include set and a PDF through fake-indexeddb`; `putPdf evicts the least recently used past the cap`; `createScoreMirror resolves to a no-op mirror when indexedDB is unavailable`.

Commit: `Web: score mirror in IndexedDB with the Drive sync plan`.

### Task 2.2: Mirror fed by the Drive list and by bundle import

**Files:**
- Create: `frontend/src/storage/mirrorSync.ts` (`syncMirror(store: Pick<ChartStore,'getChartText'>, mirror: ScoreMirror, listed: readonly StoredChart[]): Promise<{ fetched: number; dropped: number }>`, sequential fetches, errors per chart logged and skipped)
- Modify: `frontend/src/hooks/useCatalog.ts` (after the Drive list lands, `void syncMirror(...)`; the mirror is created once per uid in `App.tsx` or a `MirrorContext`), `frontend/src/utils/bundleImport.ts:26-31,67-91` (`BundleImportDeps.mirror?: ScoreMirror`; every `add`/`revise` step also `putScores` with `version = step.sha256`, `baseOctave`, `release`; the Include set, when the zip carries one, `putInclude`)
- Test: `mirrorSync.test.ts` (InMemoryChartStore + InMemoryScoreMirror), `bundleImport.test.ts` additions

**Tests must pass:** `syncMirror fetches only what planMirrorSync says and drops the rest`; `a getChartText failure skips that chart and the rest still sync`; `importBundleFile writes each added and revised chart to the mirror with its sha256 as version`; `importBundleFile stores the bundle's Include set under its includeVersion`; `no mirror dep: import behaves as today`.

Commit: `Web: the mirror fills from the Drive list call and from bundle import`.

### Task 2.3: Bundle format 3 (pieces 7 and 8)

**Files:**
- Modify: `frontend/src/utils/bundleManifest.ts:13,16-39,149-184` (`BUNDLE_FORMATS = ['musicforge-bundle/2', 'musicforge-bundle/3'] as const`, `BundleManifest.format: BundleFormat`; new optional `release?: { ordinal: number; tag: string; publishedAt: string }`; `ManifestChart.baseOctave?: number` (integer in -2..2, else `BundleFormatError`); `lilypond?: { includesCommit?: string; includeVersion?: string; includes?: { path: string; sha256: string }[] }` with paths `includes/Include/<name>`), `frontend/src/utils/bundleZip.ts:9,176-181` (`UnpackedBundle.includes: Record<string, Uint8Array>`; `includes/` is no longer dropped), `frontend/src/utils/bundle.ts:156-178` (`buildBundleManifest` writes format 3; a user export carries no `release`), `tools/build_eric_bundle.py:60,176-184,226-245` (`BUNDLE_FORMAT = 'musicforge-bundle/3'`; `--wrappers DIR` default `<repo>/Wrappers`; `--release-tag`, `--release-ordinal` (the workflow passes the GitHub run number) and `publishedAt = exported_at`; `baseOctave` per chart from `wrapper_presets.whatkey_octave` on the wrapper `build_catalog.py:830` reads for that Core (the builder cites the selection rule from `build_catalog.py:782-882`); the whole `Include/` tree in the zip under `includes/Include/`, hashed per file, and `lilypond.includeVersion = build_catalog.compute_include_version(repo / 'Include')`)
- Test: `bundleManifest.test.ts`, `bundleZip.test.ts`, `tools/test_build_eric_bundle.py`
- Note: the workflow in Eric's repo (`neonscribe/lilypond-lead-sheets`, decisions.md 2026-11-03) runs this script against its own checkout and has no catalog.db; `--wrappers` is why `baseOctave` is derived from `Wrappers/`, as `wrapper_presets.py:187-195` does.

**Tests must pass:** `parses a format 2 manifest unchanged`; `parses format 3 with release, baseOctave and includes`; `refuses baseOctave outside -2..2 or non-integer`; `refuses an include path outside includes/Include/`; `unpackBundle returns the include files the manifest lists and nothing else`; Python: `manifest is format 3 with release and includeVersion`; `baseOctave from the wrapper` (a fixture wrapper with `whatKey = c'` gives 1, bass wrappers ignored); `includeVersion equals build_catalog.compute_include_version`; `the zip carries every Include file`.

Commit: `Both: bundle format 3: release ordering, per-chart baseOctave, the Include tree and its includeVersion`.

### Task 2.4: Importer rule and progress (piece 6)

**Files:**
- Modify: `frontend/src/utils/bundle.ts:82-126` (`planBundleImport(manifest, held, present, opts?: { writeHosted?: boolean })`: with `writeHosted`, an id in `hostedIds` falls through to the skip/revise/add rules instead of `hosted`), `frontend/src/utils/bundleImport.ts:26-31,33-47` (`BundleImportDeps.writeHosted?: boolean`, `heldRelease?: number | null`, `onProgress?: (done: number, total: number) => void`; refuse the whole import with `BundleFormatError` when `manifest.release.ordinal < heldRelease` (#681); progress after each step), `frontend/src/components/SetlistManager.tsx` (passes `writeHosted` from the switch, shows progress), `frontend/src/utils/bundleCopy.ts` (new: the progress and refusal strings)
- Test: `bundle.test.ts`, `bundleImport.test.ts`

**Tests must pass:** `planBundleImport: hosted id is a hosted step off the switch`; `hosted id is an add on the switch`; `hosted id already in Drive with the same hash is a skip on the switch`; `an older release is refused before any write`; `a bundle without release (format 2, user export) is never refused for ordering`; `onProgress is called once per step with done/total`.

Commit: `Web: on the switch the importer writes hosted charts to Drive; older releases refused; import progress`.

### Task 2.5: Rendition cache key (piece 5, cache half)

**Files:**
- Modify: `frontend/src/components/setlistPrefetch.ts:83-102` (new `renditionCacheKey({ chartId, version, includeVersion, concertKey, octaveOffset, params, instrument })` beside `itemFetchSignature`; the latter is unchanged for the server path), `frontend/src/components/pdfCacheStorage.ts:109-149` (`putCachedPdf` accepts `{ pinned: false }` only for an engraved score; the pinned tier stays for the server path until L12)
- Test: `setlistPrefetch.test.ts`, `pdfCacheStorage.test.ts`

**Tests must pass:** `renditionCacheKey changes when the version, includeVersion, key, octave, params or instrument change`; `two renditions that differ only in a personal param have different keys`; `an engraved PDF is stored unpinned`.

Commit: `Web: rendition cache key for engraved PDFs (chart version, Include hash, rendition)`.

**Phase 2a notes** (from the 2.1-2.5 whole-branch review):
- The mirror DB is per uid: `musicforge-mirror-<uid>` (`MirrorContext.tsx`).
- `UserMirrorProvider`'s `enabled` gate is wired to `useRenderSwitch()` in Task 2.8; until then the mirror is off for everyone.
- `SetlistManager`'s stand-ins `writeHosted = mirror !== null` and `heldRelease = null` are replaced in 2.8 (the switch) and 3.2 (the held release).
- `baseOctave` is not persisted in Drive appProperties (deferred): an evicted mirror falls back to the catalog row until L12, and a bundle re-import restores it.
- Include sets accumulate per `includeVersion` (~556 KB each); cleanup of unreferenced sets is owed in 2.7 or 3.1.
- `listHeads` reads every score's text; a heads store or a cursor is owed when it shows in profiling.

### Task 2.6: Resolver and the shelf's one row (piece 1, first half)

**Files:**
- Create: `frontend/src/utils/renderResolver.ts`
- Modify: `frontend/src/storage/catalogMergeLogic.ts:92-96` (`mergeCatalog(apiSongs, driveCharts, uid, opts?: { driveWins?: boolean })`: with `driveWins`, a hosted row whose `chart_id` equals a Drive `lilypond` chart's `chartId` is dropped, so the shelf shows one row per id; off, both rows stay as today), `frontend/src/utils/chartHolding.ts:81-102` (unchanged: with one row left, `findShelfEntry` needs no new rule; add a comment), `frontend/src/hooks/useCatalog.ts` (passes the switch)
- Test: `renderResolver.test.ts`, `catalogMergeLogic.test.ts`

**Interfaces:**
```ts
export type RenderPath =
  | { path: 'mirror'; score: MirroredScore; include: MirroredInclude }
  | { path: 'hosted'; entry: SongSummary }
  | { path: 'drive-only'; score: MirroredScore }     // no hosted copy and the engine cannot run: the ly_source route (piece 11)
export function resolveRenderPath(input: {
  switchOn: boolean; engineOk: boolean
  entry?: SongSummary; score?: MirroredScore; include?: MirroredInclude
}): RenderPath | { path: 'unavailable'; reason: 'no-score' | 'no-include' | 'engine' }
```
The caller finds `score` with `mirror.getScore(mirrorKeyOf({ id: fileId }))` for a Drive row, or `(await mirror.findByChartId(chartId))[0]` for a hosted row or a setlist item that names only a chart id (the pristine copy wins). Rule: `switchOn && engineOk && score && include` → `mirror`; else a hosted `entry` → `hosted`; else `score` → `drive-only`; else `unavailable` with the first missing thing. Pure; no I/O.

**Tests must pass:** `drive wins on the switch`; `both rows kept off the switch`; `mirror when on the switch with score and include`; `hosted when off the switch even with a score`; `hosted when the engine is down and a hosted copy exists`; `drive-only when the engine is down and no hosted copy`; `unavailable names the missing include`.

Commit: `Web: render resolver; the shelf shows one row per id when Drive wins`.

### Task 2.7: `renderChart` behind the thirteen call sites (piece 1, second half; pieces 2 and 3 wired)

**Files:**
- Create: `frontend/src/services/renderChart.ts`, `frontend/src/services/renderChartLogic.ts` (pure: request → wrapper input, the base-octave preference, the cache key)
- Modify: `frontend/src/services/api.ts:79-85` (`GenerateResponse.includeVersion?: string | null`, which the server already sends, `app.py:2714-2715`), the thirteen call sites: `App.tsx:711`, `GrooveSyncFollower.tsx:687`, `SetlistViewer.tsx:573`, `SetlistViewer.tsx:907`, `useSongViewer.ts:521`, `:653`, `:750`, `:854`, `:905`, `:1074`, `:1153`, `:1206`, `:1340` (each `api.generatePDF(a, b, ...)` becomes `renderChart({...})` with the same values; nothing else at the site changes), `frontend/src/utils/lilypondRender.ts:61-69` (`catalogBaseOctave` stays the fallback), `frontend/src/components/setlistPrefetch.ts:197-203` (`selectCacheableSongIndices` counts a mirror chart as cacheable, since engraving fills the same cache)
- Test: `renderChart.test.ts` (fake api, `InMemoryScoreMirror`, fake engine), `renderChartLogic.test.ts`

**Interfaces:**
```ts
export interface RenderChartRequest {
  title: string; entry?: SongSummary; chartId?: string; concertKey: string; instrument: Instrument
  octaveOffset?: number; params?: Record<string, string | boolean>; availableParams?: string[] | null
  telemetry?: { source?: PdfLoadSource }
}
export interface RenderChartResult extends GenerateResponse { includeVersion?: string | null; engravedHere: boolean }
export interface ChartRendererDeps {
  api: Pick<typeof api, 'generatePDF' | 'renderLilypond'>
  engine: () => LilyPondEngine            // created lazily, one per session
  mirror: ScoreMirror
  switchOn: () => boolean
  catalog: () => readonly SongSummary[]
  pageStartInclude: () => Promise<string> // fetched once from pageStartIncludeUrl()
  notifyOnce: (message: string) => void   // the fallback notice, once per session
}
export function createChartRenderer(deps: ChartRendererDeps): { renderChart(req: RenderChartRequest): Promise<RenderChartResult> }
export function baseOctaveFor(score: MirroredScore | undefined, chartId: string | undefined, catalog: readonly SongSummary[]): number   // manifest first, catalog row second, else 0
```
On the `mirror` path the score comes from `getScore(mirrorKeyOf({ id: fileId }))` when the request names a Drive file, else `(await mirror.findByChartId(chartId))[0]`; the cache key is `renditionCacheKey` with `version: score.version`, or `sha256(text)` when the version is `''` (an edited copy; `renditionCacheKey` refuses an empty version). Written key = `concertToWritten(normalizeKey(concertKey), instrument.transposition)`; `renderOctave(octaveOffset, baseOctaveFor(...), instrument.clef, 'standard')`; personal params merged as `api.ts:159-162` does (`filterParamsForSong({ ...personalRenderParams, ...params }, availableParams)`); files = `include.files` + `Core/<song-id>.ly` + the page-start include; result `url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }))`, `cached` true on a Cache API hit, `crop` from the engraver, `octave_offset` = the request's, `includeVersion` = the include set's. `beginPdfLoadTiming(url, ...)` is called as `api.ts:192-199` does so the viewer's timing path is unchanged. The `hosted` path is `api.generatePDF` with today's arguments verbatim.

**Tests must pass:** `switch off: generatePDF receives the same arguments` (one test per distinct argument shape: tap, prefetch, follow, switch); `switch on with a mirrored score: no generatePDF call, blob url, crop present, engravedHere`; `renderOctave prefers the manifest` (score.baseOctave 1, catalog row 0 → whatKey gets one `'`); `falls back to the catalog row when the manifest has no baseOctave`; `a Cache API hit skips the engine and reports cached`; `the page-start include is fetched once across compiles`.

**Carried from the Phase 1 final review:**
- The service worker's engine cache (`musicforge-engine-v1`, CacheFirst, `maxEntries: 60`, one year, `frontend/vite.config.ts`) never purges an old build on a pin bump: the previous build's ~31 MB (22 files) stays until a year passes or the 60-entry cap pushes it out, about three builds later. The Phase 2 caller deletes every entry under `/engine/lilypond/<other build>/` from that cache once the current build loads, or the cache name carries the build id and the old cache is deleted whole.
- The `mirror` path mirrors `partition_song_params` (`app.py:1403`, used at `app.py:3106`): params the song does not offer are dropped before the params hash, or the browser's cache keys diverge from the server's for the same rendition.

Commit: `Web: one renderChart behind the thirteen call sites; the mirror path engraves, the hosted path is today's request`.

### Task 2.8: The switch (piece 10)

**Files:**
- Modify: `firestore.rules:45-47` region (new `match /renderFlags/{userId} { allow read: if request.auth != null && request.auth.uid == userId; allow write: if false; }`), `app.py` (new `POST /api/v2/admin/render-on-device` body `{ uid, on }`, gated on `DASHBOARD_UIDS` as `app.py:936-939`; writes `renderFlags/<uid>` `{ renderOnDevice: on, setBy, setAt }` through `firestore_db` (`app.py:243-245`) and an `auditLog` row), `frontend/src/contexts/RenderSwitchContext.tsx` (new: subscribes to `renderFlags/<uid>`; `useRenderSwitch(): boolean`, false while unknown or signed out), `App.tsx` (provider; `switchOn` into `createChartRenderer`, `mergeCatalog`, the importer)
- Create: `tools/set_render_switch.py --uid UID --on|--off [--apply]` (calls the route with Nico's token; dry-run prints the request)
- Test: backend `tests/test_admin_render_switch.py` (fake firestore, 403 for a non-dashboard uid, 400 on a bad body, the doc written); rules test in the emulator suite (`docs/testing/firestore-emulator-rules.md`: owner reads, owner cannot write, another uid cannot read); `RenderSwitchContext.test.tsx`

**Tests must pass:** the three above plus `useRenderSwitch is false before the snapshot arrives`.

Commit: `Both: the render-on-device switch: rules-guarded renderFlags doc, admin route, client read`.

### Task 2.9: Fallback (piece 11)

**Files:**
- Modify: `frontend/src/services/renderChart.ts` (engine health: a `load` or `worker` error, or two consecutive `crash`/`timeout` errors, marks the engine down for the session; a `compile` error for a chart with a hosted entry falls back to the server for that chart; every fallback calls `notifyOnce` with the copy string), `frontend/src/services/renderChartCopy.ts` (new: `RENDER_FALLBACK_NOTICE`, `CHART_UNAVAILABLE_HERE`), `frontend/src/hooks/useSongViewer.ts:370-396` (`rerenderLilypond` goes through `renderChart`; the `drive-only` path with the engine down calls `api.renderLilypond`, the `ly_source` route, `app.py:3302-3304`, one pass, no crop, and says so once)
- Test: `renderChart.test.ts` additions

**Tests must pass:** `engine load failure: hosted copy rendered by the server, notice once`; `two crashes in a row mark the engine down; one crash does not`; `compile error with a hosted copy: server for that chart, the engine stays up`; `drive-only with the engine down: renderLilypond with the Core text`; `drive-only with the engine down and no allowlist: the unavailable message`.

Commit: `Web: the engine falls back to the server per chart or per session, and says so once`.

### Task 2.10: The Drive chart's first open engraves here

**Built 2026-11-05** (branch `web/render-on-device-p2c`): all four first-open sites go through `renderChart` with `drive`; on the switch the Core text comes from the score mirror and Drive is read only when the mirror lacks it; the leader on the switch shares a Drive-won row as its hosted twin (`leaderShareIdentity`, version = the twin's sha) so an off-switch follower resolves it as today; the six bullets below are done. Deferred: a Drive re-render (`PDF_REFRESHED`) drops `engravedHere` (Phase 3 telemetry); the wasted Drive read for a pristine Drive-won row the mirror lacks; the songOptions block duplicated between the open and the re-render.

**Files:**
- Modify: `frontend/src/hooks/useSongViewer.ts` (`openLilypondChartAction`: the Browse, history and catalog-nav opens), `frontend/src/components/SetlistViewer.tsx` and `frontend/src/components/GrooveSyncFollower.tsx` (`renderLilypondChart`), `frontend/src/App.tsx` (the spin's Drive branch): every first open of a Drive-held LilyPond chart goes through `renderChart` with `drive` (as `rerenderLilypond` already does), not straight to `api.renderLilypond`. The `ownsObjectUrl` split for the ly_source route's blob URLs lands here (`releaseEngravedUrl` revokes only `engravedHere`; the ly_source blob URL is never revoked today).
- Test: `useSongViewer.lilypond.test.ts`, the setlist and follower specs that open a Drive chart

**Tests must pass:** `first open of a Drive chart on the switch engraves here (no renderLilypond call)`; `off the switch the first open sends today's ly_source request`.

**Note:** this **must land before ANY switch goes on, Nico's included.** Gate B's Airplane Mode step opens a chart not opened before on that device; today every first open of a Drive chart needs the server (the ly_source route: one pass, no crop), and only a re-render (key, octave) engraves here.

Commit: `Web: the first open of a Drive chart goes through renderChart and engraves here on the switch`.

**Also in 2.10** (parked at the Phase 2b final review, 2026-11-04; all on-switch only):
- `findShelfEntry`'s `catalog` case resolves a setlist item that names the hosted songID of a Drive-won chart by title only; match it through `hosted_twin.song_id`.
- `public` and `composer` are not carried onto the Drive row, so a Drive-won chart leaves the /browse Public domain filter; add them to `TWIN_FIELDS`.
- When two hosted rows share one chart id, the first in API order becomes the twin; prefer the row whose title matches the Drive title.
- The crashed-key set is keyed on the score key alone; a bundle revision that fixes a crashing chart stays on the server until reload; key on `key` + `version`.
- The Groove Sync follower resolves a `drv:` row's store as `drive`; a leader on the switch shares only the Drive row; `hosted_twin` could feed it.
- The fill/skip race is narrowed to one IndexedDB read-to-write gap (a fill `putScores` landing just after a bundle skip write drops `baseOctave`/`includeVersion`); the Phase 3 runbook says import after the fill finishes.

**Phase 2b notes** (from the 2.6-2.9 whole-branch review):
- `driveWins` merges the hosted twin's catalog fields (`whatkey_octave`, song options, lyrics flag, tempo and time, note range) onto the drv row and names it `hosted_twin`; the twin is the server fallback while the Drive copy is pristine (fix wave, 2026-11-04).
- A per-session set of crashed or timed-out score keys keeps one sick score (#878) from downing the engine: each counts once, then goes straight to the server (fix wave, 2026-11-04).
- `selectCacheableSongIndices(engravesHere)` is built but unwired. Wiring it into SetlistViewer's `runPrefetch`, the row open and the Save offline count is owed before Nico's switch (Gate B's setlist rehearsal); it is a named step in Task 3.2.
- `syncMirror` has no cancellation: a sign-out keeps fetching until the pass ends. Add an abort signal when convenient.
- `IS_E2E` forces the switch off, so the on-switch path has no browser coverage. A forced-on seam for one e2e spec is owed in Phase 3.
- Telemetry `engravedHere` (load timing plus the `app.py` allowlist) is wanted before Gate B, so the week of use can tell an engraved open from a server one.
- Include-set cleanup (unreferenced `includeVersion` sets, ~556 KB each) is owed to Task 3.1.
- **Switch-on gates** (not merge gates): Task 2.10, the prefetch wiring, the `renderFlags` rules deployed to prod and staging, and `fly deploy` of the admin route. No `set_render_switch.py --apply` before all four.

---

## Phase 3: Nico on the path

### Task 3.1: Release check (piece 9)

**Files:**
- Create: `frontend/src/utils/releaseCheckLogic.ts` (pure), `frontend/src/services/releaseCheck.ts` (fetches `https://api.github.com/repos/neonscribe/lilypond-lead-sheets/releases/latest`, no token; the asset named `*.musicforge.zip`; at most once per 24 h per device on sign-in, stamped in `localStorage`, plus on demand)
- Test: `releaseCheckLogic.test.ts`

**Interfaces:**
```ts
export interface LatestRelease { tag: string; ordinal: number; publishedAt: string; zipUrl: string; zipBytes: number }
export function parseLatestRelease(json: unknown): LatestRelease | null   // ordinal from the asset's manifest is unknown here: the tag carries it as `bundle-<ordinal>` (the workflow names tags so)
export type UpdateOffer = { kind: 'none' } | { kind: 'first'; release: LatestRelease } | { kind: 'update'; release: LatestRelease }
export function updateOffer(latest: LatestRelease | null, lastImported: { ordinal: number } | null): UpdateOffer
export function shouldCheckNow(lastCheckedAt: number | null, now: number): boolean   // 24 h
```
"Eric updated N charts" is known only after the zip is downloaded and planned (`planBundleImport` counts `revise` steps); the offer says the release, the confirmation after download says N.

**Tests must pass:** `parses a release with a bundle asset`; `null when no bundle asset`; `offer first when nothing imported`; `offer update when the ordinal is higher`; `none when equal or lower`; `shouldCheckNow after 24 h`.

Commit: `Web: release check against Eric's GitHub releases (public API)`.

### Task 3.2: Profile field, the offer, "Check now"

**Files:**
- Modify: `frontend/src/types/userProfile.ts:44-90` (`lastImportedRelease?: { ordinal: number; tag: string; importedAt: string }` in both interfaces), `frontend/src/services/userProfileService.ts` (`setLastImportedRelease(uid, release)`), `frontend/src/components/settings/SettingsPage.tsx:136-141` (a `LibraryUpdatesSection` block after `OfflineChartsSection`), `frontend/src/components/SetlistManager.tsx` (the file import moves into a hook shared with the offer; the hook records the release on success). GitHub release assets send no CORS header on their final hop (checked 2026-11-05), so the browser cannot fetch the zip: Accept opens the release's download link and the offer then takes the saved zip through a file picker into the same hook. A one-tap update needs a streaming proxy route, deferred (the 11-03 decision: the app only links to the bundle; MusicForge hosts no non-public chart)
- Create: `frontend/src/components/settings/LibraryUpdatesSection.tsx`, `frontend/src/components/settings/libraryUpdatesCopy.ts` (strings: "Check now", "Eric released {tag}. Update your library?", "Eric updated {n} charts.", "Your library is up to date.", "Importing {done} of {total}…"), `frontend/src/components/UpdateLibraryOffer.tsx` (the banner on sign-in)
- Modify (the prefetch wiring, a named step owed before Nico's switch, Phase 2b notes): `frontend/src/components/SetlistViewer.tsx` (`runPrefetch`, the row open and the Save offline count pass `selectCacheableSongIndices(items, catalog, engravesHere)` a predicate that is true for a chart the mirror holds with its Include set while the switch is on, and prefetch through `renderChart`)
- Test: `LibraryUpdatesSection.test.tsx`, `userProfileService.test.ts`, `SetlistViewer` prefetch spec (`on the switch a mirrored chart counts as cacheable and is prefetched by engraving`)

**Tests must pass:** `profile reader loads a doc without lastImportedRelease`; `Check now calls the release check and shows up to date or the offer`; `accepting the offer opens the download link, then the chosen zip plans, confirms with N, imports with writeHosted from the switch, records the release`; `a copy the user edited (no version) is not revised` (already `planBundleImport`'s rule, `bundle.ts:110-118`; re-asserted here through the UI path).

Commit: `Web: library updates: last imported release on the profile, the sign-in offer, Check now in Settings`.

### Task 3.3: Gate B

**Files:** none in the repo beyond `CLAUDE.md` and `docs/decisions.md` lines.

- [ ] Task 2.10 and the prefetch wiring are merged; rules and backend deployed.
- Two checks before the switch (from the 2.10 review, 2026-11-05):
  - [x] (a) a Core that the catalog hosts as two rows (We Three Kings, Stumbling (with harmony)) keeps both rows on the switch only if the bundle manifest writes one Drive file per hosted row; check the manifest, else the second row vanishes from /browse and its setlist items read not-held. Finding (Task 3.4): the four rows sit on four Core files with four distinct stamps, and `build_manifest` writes four entries whose ids (`neonscribe/stumbling`, `stumbling-harmony`, `we-three-kings-five-four`, `we-three-kings-waltz`) equal the `chart_id` the catalog build assigns each row, under the committed map and an empty one (`test_four_two_row_cores_get_four_distinct_bundle_ids_that_match_the_catalog`). Reopened 2026-11-06 (final review of the title branch): three Cores the catalog hosts as two rows on ONE Core file (Bernie's Tune / Bernie's Tune (Lyrics); Spring Is Here / Spring Is Here (Bill Evans); Well You Needn't / Well You Needn't (Lyrics)); the rows differ by wrapper (hideLyrics, alternateChords, tempo, clef) and share one chart_id, so under driveWins the second row vanishes from /browse and a setlist item on its hosted songID reads not held. Fixed by item (d). Closed again 2026-11-06: the second row of a one-Core song is a Drive-backed row with id `drv:<Drive file id>#<hosted title>` (`driveRenditionSongId`), so both hosted rows keep the same chart id and hosted song id, and the title tells them apart in `findRowForOpenSong` and `findShelfEntry`. A bundle round trip reopens the second row, not the first.
  - [x] (b) a viewer opened under a dropped hosted song id (a setlist ref resolved through `hosted_twin.song_id`) must still find its twin and chart id, which App looks up by `openSongID`. Finding (Task 3.4): the twin lookup and two of its three siblings (`rowPointerForOpenChart`, `chartVersionOfOpenChart`) matched `song_id` only and lost the Drive row under the hosted id; all three now go through `findRowForOpenSong` (`chartHolding.ts`), and `resolveCatalogEntry` already found it through `findShelfEntry`'s catalog case, which now uses the same helper.
  - [x] (c) **Ruling owed to Nico before `--apply`: which title a Drive-won row shows.** On the switch `driveWins` (`catalogMergeLogic.ts`, `withHostedTwin`) keeps the Drive row's own title, and the bundle titles every chart from its Core filename (`tools/build_eric_bundle.py`, `title_from_core_filename`), so every Drive-won row shows the filename title ("St Louis Blues" for "St. Louis Blues", "Always Waltz" for "Always (3/4)", "Stumbling Harmony" for "Stumbling (with harmony)", "How Long Has This Been Going On" without the "?"). That title flows into setlist rows written from the viewer, History and search. Candidate fixes: (1) carry the twin's `title` in `TWIN_FIELDS`, so the Drive-won row takes the catalog title on the app side; or (2) have the bundle write the catalog title into each chart it ships, so the Drive file itself carries it. Found in the Phase 3b whole-branch review, 2026-11-05; no code changed for it yet. Fixed 2026-11-06: the bundle writes the catalog title (`CatalogTitles` shared with the catalog build) and `title` joins `TWIN_FIELDS`; bundle-2 carries it.
  - [x] (d) a hosted row whose chart id a Drive row already covers, but whose song id is not the Drive row's twin, stays on the shelf as a Drive-backed row with its own wrapper presets carried (the second rendition of a one-Core two-row song), and a setlist item on its song id resolves to it. Ruled 2026-11-06; own lane after the title branch merges. Closed 2026-11-06 (`5ae80db4`, review fixes `4f61619d`): the extra row takes the id `drv:<Drive file id>#<hosted title>` and its wrapper's twin fields, and a setlist item on its hosted song id opens it. Known limit: the catalog carries no per-wrapper options and the server applies none, so the two rows engrave the same bytes today (title and tempo differ). Known limit: Delete on either row trashes the shared Core file, so both rows go.
- Order: merge the title branch, cut bundle-2 by a manual run of `publish-bundle.yml` in Eric's repo (it checks out musicforge at main), confirm latest is bundle-2, then `--apply`.
- [ ] Nico runs `python3 tools/set_render_switch.py --uid KzlTHsP7Q9YPiRPv7QkgT30S03X2 --on --apply` (prod; his paste).
- [ ] Smoke, in full:
  1. Open https://musicforge.org in Chrome on the Mac, signed in as Nico. Settings shows the Library updates block; tap "Check now". Pass: the latest release is offered. Fail: "up to date" with no import yet, or an error.
  2. Accept: the browser downloads the `.musicforge.zip`; choose it in the offer's file picker. Pass: progress counts up to the chart total (845 on the first import) and finishes with "Imported …"; Drive's MusicForge folder holds the Core files. Fail: an error before the end, or a count that stops.
  3. Open /browse, open All of Me. Pass: the chart appears within two seconds, the Network panel shows no `/api/v2/generate` request, and the PDF looks like yesterday's (title, key, first system). Fail: a generate request, or a different engraving.
  4. Transpose to Eb from the key chip. Pass: re-engraved locally (no generate request), key signature changes. Fail: otherwise.
  5. One rehearsal from a setlist during the week; every chart opens.
  6. Airplane Mode on the iPad (Home Screen app, signed in as Nico): open a chart not opened before on that device, transpose it. Pass: it opens and transposes with no network. Fail: a spinner or an error.
- [ ] A week of normal use; findings filed as issues. Gate B passes when 1 to 6 pass and the week shows no server fallback notice except on purpose.

### Task 3.4: The two pre-switch checks from the 2.10 review (Gate B gates a and b)

Added 2026-11-05 (evening). Gate B waits on Eric's release (his repo's PR 14); these two checks are code and run now.

**Files:**
- Modify: `tools/test_build_eric_bundle.py` (check a), `frontend/src/App.tsx:390-417` and `frontend/src/utils/chartHolding.ts` (check b), the plan's Task 3.3 checklist (tick a and b with the finding)
- Test: `tools/test_build_eric_bundle.py`, `frontend/src/utils/chartHolding.test.ts`, the App-level spec that covers the open chart's twin lookup if one exists (else a unit test on the extracted helper)

**Check a, two hosted rows per Core.** The catalog hosts "Stumbling" and "Stumbling (with harmony)", and "We Three Kings of Orient Are (Five Four)" and "(Waltz)", as separate rows. `lilypond-data/Core` holds four separate Core files for them (`Stumbling - Ly Core - G.ly`, `Stumbling Harmony - Ly Core - F.ly`, `We Three Kings Five Four - Ly Core - Em.ly`, `We Three Kings Waltz - Ly Core - Em.ly`), so the bundle should write one Drive file per hosted row. Prove it: a test over `build_manifest` with those four Core names (fixtures in the test, no real checkout needed) asserts four entries with four distinct `song_id`s, and that each id equals the catalog's `song_id` for that title (derive the expected ids the same way the catalog build does: `song_id_from_core_filename` plus the id map; if the catalog build and the bundle builder disagree for any of the four, that is the finding and the test documents it, red). Record the result as a sentence in Task 3.3's checklist item (a).

**Check b, a viewer opened under a dropped hosted song id.** On the switch, `driveWins` drops the hosted row and carries its fields on the Drive row as `hosted_twin`. A setlist item that names the hosted `songID` resolves through `hosted_twin.song_id` (2.10), so the viewer opens with `openSongID` = the hosted id. `App.tsx:416` then does `catalog.find((s) => s.song_id === openSongID)?.hosted_twin`, which cannot match the Drive row (its `song_id` is the Drive id), so the twin is lost exactly in the case it was built for. Extract a pure `findRowForOpenSong(catalog, openSongID)` (match `song_id`, else `hosted_twin.song_id`) into `chartHolding.ts`, use it at App.tsx:416, and audit the three sibling lookups at App.tsx:394, 402 and 409 (`resolveCatalogEntry`, `rowPointerForOpenChart`, `chartVersionOfOpenChart`): each must find the Drive row under the hosted id too. Fix every one that does not, through the one helper. The open-switch viewer must end with the Drive row's chart id and the twin's catalog fields.

**Tests must pass:** `four two-row Cores get four distinct bundle ids that match the catalog`; `findRowForOpenSong matches the drive row by its hosted twin's song id`; `the open chart's twin and chart id resolve under the dropped hosted song id` (one test per sibling lookup that needed the fix).

Commit: `Web: a viewer opened under a dropped hosted song id finds its Drive row; two-row Cores proven one bundle file each`.

### Task 3.5: engravedHere telemetry, the forced-on e2e seam, syncMirror cancellation

Added 2026-11-05 (evening). The three items the Phase 2b review owed before Gate B.

**Files:**
- Modify: `frontend/src/services/usageBeacon.ts` and the `pdf_load_ok` sender (find it: the place that sends `cached` and `generation_time_ms`), `app.py` `TELEMETRY_FIELD_LIMITS` / `sanitize_telemetry_event` (today only non-empty strings survive; add a boolean allowlist with `engravedHere` so the row stores `engravedHere: true`), the backend test file that covers `sanitize_telemetry_event`
- Modify: `frontend/src/e2e/seam.ts` (an `e2eForcedRenderSwitch()` reading `localStorage['e2e-force-render-switch'] === 'on'`, same shape as `e2e-force-signed-out`), `frontend/src/contexts/RenderSwitchProvider.tsx:28` (in e2e the switch is on when forced, else off as today)
- Create: `frontend/e2e/render-switch-on.spec.ts` (sets the flag, opens Settings, asserts the "Library updates" block is present; a second case without the flag asserts it is absent)
- Modify: `frontend/src/storage/mirrorSync.ts` (`syncMirror(store, mirror, listed, { signal })`: stop between charts when aborted, never throw, report what it did), `frontend/src/hooks/useCatalog.ts` (abort the running sync on sign-out / uid change)
- Test: `usageBeacon` or the sender's spec, the backend sanitize test, `mirrorSync.test.ts`, `RenderSwitchContext.test.tsx`

**Tests must pass:** `pdf_load_ok carries engravedHere only for an engraved open`; `sanitize keeps engravedHere true and drops a non-boolean`; `forced-on e2e seam turns the switch on only in e2e mode`; `an aborted sync stops before the next chart and resolves`; the new e2e spec, both cases, headless Edge.

Commit: `Both: engravedHere on pdf_load_ok, a forced-on render switch for e2e, syncMirror cancellation`.

### Task 3.6: Gate C soak page

Added 2026-11-05 (evening). Task 4.1 needs a page a Safari tab on the iPad can open; `soak.mjs` only runs under Node + Playwright on a Mac.

**Files:**
- Create: a static page served next to the engine (same origin as `/engine/lilypond/<build>/`; look at how `fetch-engine.mjs` lays the engine out under `frontend/public` and at the source-offer page it writes, and put the soak page beside that offer page so the deploy step carries it), plus its script and a job list. The page: a count field (default 300), a Start button (never auto-runs), a live table of compiles (index, chart, pass, ms, bytes, ok/fail with the error text), a summary line (done / failed / slowest), and a "Copy results" button that puts the table as JSON on the clipboard. It drives the engine through the typed client (`src/engine/lilypond/lilypondEngineClient.ts`), compiled for the page the same way the source-offer page or `soak.mjs` gets to it (if the client only loads through Vite, build the page as a Vite entry; the deploy must not need a second build step).
- Job list: only Cores the catalog marks public domain (`public` on the catalog row) may ship on a public page. Build the list at engine-fetch time from the lilypond-data checkout if the build has it, else check in a `soak-jobs.json` of at most 25 public-domain Cores (title, key, source text) generated by a small script under `frontend/scripts/lilypond-engine/` that reads the main checkout; the script documents how to regenerate. Rotate through the list; each compile is a first pass through the wrapper (`wrapperLogic.ts`) at the Core's own key.
- Pass rule on the page: the output starts with `%PDF-`; size within 2% of the first compile of the same job in this session (the page has no Cairo baseline).
- Test: the page's pure parts (`soakLogic.ts`: job rotation, the pass rule, the summary) under vitest; one Playwright run of the page for 5 compiles in headless Edge (`PW_WEBKIT=1` not required) as an e2e spec tagged so CI's `changes` job runs it only when the engine or the page changes, or skipped when the engine is absent.

**Tests must pass:** `rotates through the job list`; `fails a compile whose output is not a PDF`; `flags a size outside 2% of the session's first`; the 5-compile Playwright run.

Commit: `Web: Gate C soak page beside the engine (public-domain jobs, results on the page)`.

---

## Phase 4: Gates C to E and L12 deletions

### Task 4.1: Gate C, WebKit tab soak
Done-test: in a Safari tab (not the Home Screen app) on the oldest iPad in use, 300 compiles in one session through the parity cases rotated (a page under `/engine/lilypond/<build>/` that runs the soak with `soak.mjs`'s job list; results posted to the page). Pass: 0 failures. Fail: a ruling for Nico among main-thread compile, a rebuild with a smaller frame, or the server fallback for Safari tabs (hosting spec "Left for later" 3).

### Task 4.2: Gate D, Eric
Done-test: Eric's switch on (`tools/set_render_switch.py --uid g4BfZQppeWcV1rVyLvvDf5rXka52 --on --apply`, Nico's paste); Eric imports the release; his by-eye pass on his own charts reports nothing wrong, or what he finds is filed and fixed with a parity case added for it.

### Task 4.3: Gate E, super users
Done-test: two testers (one on iPad Safari) on the switch; one rehearsal each with no fallback notice; any report filed.

### Task 4.4: L12 deletions (after the public-only catalog ships)
Done-test, each a PR with its own prod smoke: (a) the `hosted` importer step and `writeHosted` flag retire (nothing left to skip); (b) the server render route, `compile_lilypond_with_page_starts`, the compile semaphore, the S3 PDF cache, `tools/prewarm_pdfs.py` and the dashboard-UID gate are deleted; `app.py` keeps the catalog listing and the public Cores as static files; (c) "Save offline" and the pinned tier in `pdfCacheStorage.ts` retire for scores and stay for uploaded PDFs; (d) `selectCacheableSongIndices` and the offline count follow; (e) `itemFetchSignature` retires in favour of `renditionCacheKey`. The spec's "What the server loses at the end" list is the checklist.

---

## Merge and smoke order

1. **Phase 1, one PR** (`web/render-on-device-p1`): Tasks 1.1 to 1.8. No user-visible change; the engraver has no caller. Prod smoke: open https://musicforge.org, open All of Me, transpose once; `curl -sI https://musicforge.org/engine/lilypond/0.2.0-mf1/nope.wasm` is 404 and `.../0.2.0-mf1/manifest.json` is 200 with `cache-control: public, max-age=31536000, immutable`. Gate A (the parity harness green over every Core at its default key and over the sample) is recorded on the PR before merge.
2. **Phase 2, three PRs**: (a) Tasks 2.1 to 2.5 (mirror, bundle 3, importer, cache key; the Python builder change is in Eric's repo's workflow only after this merges). Smoke: import a format 2 user bundle as today; the mirror fills (DevTools Application → IndexedDB shows `scores`). (b) Tasks 2.6 and 2.7. Smoke: switch off for everyone, so the smoke is "nothing changed": open, transpose, prefetch a setlist, follow a Groove Sync session, Spin. (c) Tasks 2.8 and 2.9. Backend deploy first (`fly deploy`), rules deploy by hand, then the frontend. Smoke: the route 403s for a non-dashboard account; `renderFlags/<Nico>` readable by Nico in the console and not writable.
3. **Phase 3, one PR**, then Gate B as Task 3.3 spells it.
4. **Phase 4** as listed, each gate recorded in `docs/decisions.md`.

## Spec notes

Where the spec and the code differ, the plan follows the code and records it here; none changes a ruling.

1. **Core count.** The spec says 845 Cores; the lilypond-data checkout at HEAD has 844 `Core/*.ly` files, all with the `Ly Core` separator (`ls lilypond-data/Core | grep -c "Ly Core"`). The plan keeps "845 files" as the spec's figure for the first import and the mirror size; the harness counts what the checkout has.
2. **Timeouts.** The spec says "timeouts are the engine client's (60 s per compile)". The server also caps passes two and three at a shared 90 s budget with a 5 s minimum (`app.py:2213-2215`). Task 1.5 keeps the 60 s per compile from the client and mirrors the 90 s budget, because the budget skip is part of the fallback algorithm being mirrored (`app.py:2425-2429`).
3. **`GenerateResponse` has no `includeVersion`.** The spec's `renderChart` shape lists `includeVersion`; the TS type (`api.ts:79-85`) lacks it although the server sends it (`app.py:2714-2715`). Task 2.7 adds the optional field.
4. **Line cites that point at comments.** `lilypondRender.ts:79` is the doc comment of `lilypondRenderInput`; the base-octave read is `catalogBaseOctave` at `lilypondRender.ts:61-69`. `catalogMergeLogic.ts:85-87` is the comment stating both rows are kept; the merge is `mergeCatalog` at `:92-96`.
5. **Which Include files the hash covers.** `includeVersion` hashes only the top-level `Include/*.ily` (`build_catalog.py:159`, a non-recursive glob: 102 of the 106 files on disk). The spike's loader reads `.ily` and `.ly` recursively (`sources-node.mjs:11-13`). Task 2.3 ships the whole tree and hashes exactly as `build_catalog.py` does, so the stamp matches the server's.
6. **Crop granularity versus the 1 pt tolerance.** The server's crop comes from a 36 dpi raster scaled by 2 (`crop_detector.py:120,183`), so each trim is quantized to 2 pt; the Cairo page is 0.72 pt larger than Ghostscript's. Task 1.4 measures at the same 36 dpi, so identical engravings give identical trims and the 1 pt rule holds; a one-pixel raster difference shows as a 2 pt crop difference and fails the case, which is the intended signal. The builder records how many cases hit that in the first run.
7. **Deploy step today.** The hosting spec says `scripts/vercel-build.mjs` runs `fetch-engine.mjs` before `vite build`; today it runs only the readiness gate and `npm run build` (`vercel-build.mjs:14-29`). Task 1.7 adds the fetch.
8. **Page-start include delivery.** The spec says the include "ships with the engine, not the bundle". Today it is a repo-root file (`lilypond/page-start-clef-key.ily`, `app.py:2211`) and the soak passes it inline from the checkout. Task 1.7 has `fetch-engine.mjs` copy it into the served engine directory (listed in `manifest.json`), where the Workbox rule caches it.
9. **Bundle format type.** `BUNDLE_FORMAT` is a single const used as a literal type (`bundleManifest.ts:13,33`); "reads 2 and 3" needs a union (`BundleFormat`), which Task 2.3 introduces. A user export (`buildBundleManifest`) writes format 3 with no `release`, so ordering never refuses it.
10. **The release ordinal's source.** The spec allows "a build time or release ordinal". The plan picks an integer ordinal carried in the manifest and in the release tag (`bundle-<ordinal>`), because the GitHub releases API gives the tag without downloading the zip (Task 3.1).
