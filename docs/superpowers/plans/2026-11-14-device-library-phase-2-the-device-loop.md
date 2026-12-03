# Device library, Phase 2: the device loop, behind today's switch

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A signed-in person whose render switch is on holds Eric's charts on the device with no Drive: the app fetches each Core by its hash from the public bucket, keeps it current as the catalog changes, and draws from it only while it matches the catalog row.

**Architecture:** A release score lives in the existing score mirror under its own key, `rel:<chartId>`. One loop (pure plan, injected fetchers, a thin hook) compares the hosted rows with the mirror's `rel:` heads and fetches, restamps and drops to make them equal. The render lookup uses a `rel:` score only when its hash and Include version are the current ones; otherwise the server draws, as today. **Web only.** No backend, no rules, no Firestore writes.

**Tech Stack:** React, TypeScript, vitest, Playwright (headless Edge), fflate (already a dependency), IndexedDB through `ScoreMirror`.

**Spec:** `docs/superpowers/specs/2026-11-14-device-library-for-everyone-design.md`, sections 3, 4 and 5, and "For the Phase 2 plan".

## What recon found (2026-11-14)

- **Phase 1 is live.** The catalog run of 2026-11-15 00:12 UTC printed `staged 841 cores, Include 8ad2254e26f7; skipped 5 rows`. All 841 `neonscribe/` rows on prod answer 200 at `neonscribe/cores/<sha256>.ly` with the immutable cache header; `neonscribe/includes/8ad2254e26f7.zip` answers 200 (68,791 bytes).
- **A whole first fill by single files is cheap.** 841 GETs over six connections (what a browser opens to one HTTP/1.1 host) took 19.0 s on the laptop and moved 2.23 MB; every file hashed to its name.
- **`catalogMeta/current` is already listened to.** `subscribeFirestoreCatalog` opens an `onSnapshot` on it and the reducer replaces `metaProviders` when it changes, so `useCatalog().providers` is already live. The spec's "read once per load" is true only of the chart-options registry (`catalogMetaRead.ts`). Nothing to build for spec section 2.
- **The providers key for Eric's charts is `standard`** (`providers.standard.includeVersion`), in the meta doc and in the route's response.
- **`planMirrorSync` would drop every `rel:` head today**: it drops any head whose `fileId` is not in the Drive listing.
- **`listHeads()` already reads whole scores** (`getAll`), so a head can carry `includeVersion` at no cost.
- **A hosted row engraved on the device is not new.** `renderChart` already takes `findByChartId(chartId)[0]` for a hosted row, and the setlist prefetch (`SetlistViewer.runPrefetch`, the `generate` route) already releases an owned URL. Today that path is hit only in the gap before Drive rows merge; after this plan it is the main path for an account with no Drive.
- **A `rel:` score needs no base octave of its own**: `baseOctaveFor` falls back to the hosted row with the same chart id.
- **The mirror exists only while the switch is on** (`SwitchedMirrorProvider`), so everything here is inert off the switch.
- **The service worker has no runtime rule for the bucket** (`vite.config.ts` caches only `/engine/lilypond/`), so the files go through the browser's HTTP cache only.
- **e2e has no engine** (`frontend/public/engine` is not in a worktree, and no spec asserts an engrave), so the e2e spec proves the fill, not the drawing. The drawing is proved by unit tests on `renderChart` and by the prod smoke.

## Where this plan departs from the spec (for Nico to overturn)

1. **No zip bootstrap.** Spec section 4 step 3 downloads the weekly zip when more than 50 charts are missing. This plan fetches every missing Core by its own file, first fill included. Reasons: it measured 19 s in the background and never blocks a chart; the zip needs a tag from GitHub's API, which section 2 says this replaces; a weekly zip is up to a week old, so a second pass by file is needed anyway; and it removes the one unmeasured risk (the whole zip unpacked in one call on the oldest iPad). If the first fill proves slow on the old iPad, the bootstrap is one added task.
2. **The Include version is checked at draw time too.** The spec uses a `rel:` score only when its hash equals the row's. This plan also requires its `includeVersion` to equal the provider's current one, when that is known. Without it, an Include set the bucket never received (a catalog published from the laptop) would leave the device drawing with the old Include set for as long as the Core hashes match.
3. **The loop reads the hosted rows before the Drive merge**, so an account whose Drive holds the release keeps `rel:` copies too (about 2 MB). Reading the merged list would fetch 841 files and delete them a second later when Drive lists.
4. **The badge is a tappable toast**, eight seconds, in the place the other notices use, held back while a chart is open. The spec says "a brief badge" and not where.

## Global Constraints

- Mirror key, exactly: `rel:<chartId>`. A release score has `fileId: ''`, `form: 'lilypond'`, `version` = the Core's sha256, `updatedAt: ''`, `includeVersion` = the provider's current one. No `baseOctave`, no `release`.
- Bucket paths, exactly: `https://musicforge-bundles.s3.amazonaws.com/neonscribe/cores/<sha256>.ly` (64 lowercase hex) and `…/neonscribe/includes/<includeVersion>.zip` (12 lowercase hex). The origin is `RELEASE_BUCKET_ORIGIN` in `frontend/src/services/releaseDownloadLogic.ts`.
- A library row is a hosted row whose `chart_id` starts with `neonscribe/` and whose `chart_sha256` is 64 lowercase hex. Filter on the chart id, never on the hash alone: the five custom rows carry a hash and have no file.
- A missing file answers 403, not 404. Both mean "not there yet". GET only; the bucket's CORS refuses HEAD.
- Hash the bytes (`arrayBuffer()`), never the decoded text.
- It never blocks a chart, and it never draws from a copy that is not current. A failure is one console line.
- No marker in localStorage. What the device holds is read from the mirror.
- Off the switch nothing changes: no mirror, no fetch, no new console line.
- Reader-facing text lives in a copy file, not in a component.
- Never `cd dir && cmd` in Bash. File tools only, absolute paths, `git -C`. Frontend commands: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/device-library-phase-1/frontend test -- <file>`, `… run lint`, `… run build`. All work happens in that worktree, on branch `web/device-library-phase-2`.
- Browser tests run headless, Edge, on port 5180. Never headed.
- Commits state **Web**. GitHub text is in Nico's voice.

## Review Focus

1. **A partial catalog deletes the library.** A row list that is empty, cached or still loading must never drop `rel:` scores. The hook runs a pass only on `status === 'live'` (the server's snapshot) with at least one library row. Test in Task 5.
2. **A storage read failure reads as "nothing held"** and refetches 841 files on every load. The pass lists heads through `mirror.strict` where the mirror has it, so a failure rejects. Test in Task 4.
3. **The Drive sync or the stamp touches a `rel:` score.** `planMirrorSync` neither fetches nor drops one; a full stamp pass leaves it as it is. Tests in Task 1.
4. **A stale `rel:` copy is drawn.** Hash differs, or Include version differs: the server draws. A `drv:` copy of the same chart is still used as it is. Tests in Task 2.
5. **A file whose bytes do not hash to its name** (a truncated download, a wrong object) is never written. Test in Task 4.
6. **An Include zip that is not the set its name claims** (extra file, changed file, a name outside `Include/<name>.ily`) is refused and nothing is stamped. Tests in Task 3.
7. **Sign-out during a pass** writes nothing further and logs nothing. Test in Task 4.

---

### Task 1: Release keys in the mirror

**Files:**
- Modify: `frontend/src/storage/scoreMirrorLogic.ts`, `frontend/src/storage/scoreMirror.ts`
- Test: `frontend/src/storage/scoreMirrorLogic.test.ts`, `frontend/src/storage/scoreMirror.test.ts`, `frontend/src/utils/includeFillLogic.test.ts`

**Interfaces:**
- Produces, from `scoreMirrorLogic.ts` and re-exported by `scoreMirror.ts`:
  - `export const RELEASE_KEY_PREFIX = 'rel:'`
  - `export function releaseKeyOf(chartId: string): string` → `rel:<chartId>`
  - `export function isReleaseKey(key: string): boolean`
  - `MirrorHead` gains `includeVersion?: string`; `headOf` in `scoreMirror.ts` copies it when the score has one.
  - `planMirrorSync` ignores every head for which `isReleaseKey(head.key)`: never in `drop`.

- [ ] **Step 1: Write the failing tests**

```ts
// scoreMirrorLogic.test.ts
it('names a release score by its chart id', () => {
  expect(releaseKeyOf('neonscribe/all-of-me')).toBe('rel:neonscribe/all-of-me');
  expect(isReleaseKey('rel:neonscribe/all-of-me')).toBe(true);
  expect(isReleaseKey('drv:abc')).toBe(false);
});
it('never drops a release head, with an empty Drive listing or a full one', () => {
  const rel = { key: 'rel:neonscribe/all-of-me', fileId: '', version: 'a'.repeat(64), updatedAt: '' };
  const drv = { key: 'drv:gone', fileId: 'gone', version: '', updatedAt: 't1' };
  expect(planMirrorSync([], [rel, drv])).toEqual({ fetch: [], drop: ['drv:gone'] });
});
// scoreMirror.test.ts, for InMemoryScoreMirror and (where the file already runs one) the IndexedDB mirror
it('a head carries the score\'s includeVersion', async () => { /* put a score with includeVersion 'v1'; listHeads()[0].includeVersion === 'v1'; a score without one has no such key */ });
// includeFillLogic.test.ts
it('a full stamp pass leaves a release score as it is', async () => { /* rel: score with includeVersion 'old'; stampMirror(mirror, 'new') resolves 0 and the score still says 'old' */ });
```

- [ ] **Step 2: Run them and see them fail.** `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/device-library-phase-1/frontend test -- src/storage/scoreMirrorLogic.test.ts src/storage/scoreMirror.test.ts src/utils/includeFillLogic.test.ts`. Expected: the first three fail (no export, `rel:` head dropped, no `includeVersion` on the head); the stamp test passes already and pins the behaviour.
- [ ] **Step 3: Implement.** Update the `key` comment on `MirroredScore` (`drv:<fileId>` for a Drive file, `rel:<chartId>` for a release score) and the doc comment on `planMirrorSync`.
- [ ] **Step 4: Run the same command.** Expected: all pass.
- [ ] **Step 5: Commit.** `git -C /Users/nico/src/musicforge/.claude/worktrees/device-library-phase-1 commit -am "Web: the score mirror names a release score rel:<chartId> and the Drive sync leaves it alone"`

---

### Task 2: The render lookup uses a release score only while it is current

**Files:**
- Modify: `frontend/src/services/renderChartLogic.ts`, `frontend/src/services/renderChart.ts`, `frontend/src/utils/renderCrumbLogic.ts`
- Test: `frontend/src/services/renderChartLogic.test.ts`, `frontend/src/services/renderChart.test.ts`, the crumb logic's existing test file

**Interfaces:**
- Consumes: `isReleaseKey` (Task 1).
- Produces:
  - `renderChartLogic.ts`: `export function usableChartScore(scores: readonly MirroredScore[], row: Pick<SongSummary, 'chart_sha256'> | undefined, includeVersion: string | undefined): { score: MirroredScore | undefined; behind: boolean }`. Walks `scores` in the order given. A score that is not a release score is returned at once. A release score is returned only when `row?.chart_sha256 === score.version` and (`includeVersion === undefined` or `score.includeVersion === includeVersion`); otherwise it is skipped and `behind` is true.
  - `renderChartLogic.ts`: `export function hostedRowByChartId(catalog: readonly SongSummary[], chartId: string): SongSummary | undefined`, never a Drive row (`isDriveSongId`).
  - `ChartRendererDeps` gains `libraryIncludeVersion?: () => string | undefined`; `createSessionChartRenderer`'s input gains the same optional field and passes it through.
  - `RenderOutcome` gains `{ kind: 'library-behind' }`; its console line is `[render] <title>: server (device copy not current yet)`.

In `renderChart`, only the chart-id branch changes (a Drive file's `getScore` is untouched):

```ts
const found = driveFileId || !chartId ? undefined
  : usableChartScore(await deps.mirror.findByChartId(chartId), hostedRowByChartId(deps.catalog(), chartId), deps.libraryIncludeVersion?.());
const score = driveFileId ? await deps.mirror.getScore(mirrorKeyOf({ id: driveFileId })) : found?.score;
```

and in the `hosted` case, where there is no score and no Drive file, it says `library-behind` instead of `not-in-library` when `found?.behind`. No notice and no `engrave_fallback` event for it: catching up is not a fault.

- [ ] **Step 1: Write the failing tests**

```ts
// renderChartLogic.test.ts
const rel = (version: string, includeVersion = 'inc1'): MirroredScore =>
  ({ key: 'rel:neonscribe/x', chartId: 'neonscribe/x', fileId: '', form: 'lilypond', version, updatedAt: '', text: 't', includeVersion });
const drv: MirroredScore = { key: 'drv:f1', chartId: 'neonscribe/x', fileId: 'f1', form: 'lilypond', version: 'old', updatedAt: 'u', text: 'd', includeVersion: 'inc0' };
it('uses a release score whose hash and Include version are current', () =>
  expect(usableChartScore([rel('h1')], { chart_sha256: 'h1' }, 'inc1')).toEqual({ score: rel('h1'), behind: false }));
it('skips a release score whose hash is not the row\'s', () =>
  expect(usableChartScore([rel('h0')], { chart_sha256: 'h1' }, 'inc1')).toEqual({ score: undefined, behind: true }));
it('skips a release score stamped with another Include version', () =>
  expect(usableChartScore([rel('h1', 'inc0')], { chart_sha256: 'h1' }, 'inc1')).toEqual({ score: undefined, behind: true }));
it('uses it when the current Include version is not known (offline start)', () =>
  expect(usableChartScore([rel('h1')], { chart_sha256: 'h1' }, undefined).score).toEqual(rel('h1')));
it('skips it when there is no hosted row', () =>
  expect(usableChartScore([rel('h1')], undefined, 'inc1')).toEqual({ score: undefined, behind: true }));
it('a Drive copy is used as it is, whatever its hash', () =>
  expect(usableChartScore([drv, rel('h1')], { chart_sha256: 'h1' }, 'inc1').score).toBe(drv));
```

```ts
// renderChart.test.ts, on the file's existing harness (InMemoryScoreMirror, fake engine, fake api)
it('engraves a hosted row from its current release score, with the base octave of its row');           // engravedHere true, generatePDF not called
it('sends a hosted row to the server when its release score has an older hash', …);                     // generatePDF called once, notifyOnce not called, report.fallback not called, line 'server (device copy not current yet)'
it('sends it to the server when the release score names an Include version that is not current', …);
it('a title-only request (a key change in Chart Options) finds the release score by the row\'s chart id', …);
it('a Drive row still draws from its own drv: score when a release score of the same chart is held', …);
```

- [ ] **Step 2: Run them and see them fail.** `npm --prefix …/frontend test -- src/services/renderChartLogic.test.ts src/services/renderChart.test.ts`
- [ ] **Step 3: Implement** as above.
- [ ] **Step 4: Run the same command plus the crumb test file.** Expected: all pass, and every test that was in `renderChart.test.ts` before still passes unchanged.
- [ ] **Step 5: Commit.** `Web: a release score is drawn from only while its hash and Include version are the catalog's`

---

### Task 3: The pass plan, the bucket paths and the Include zip (pure)

**Files:**
- Create: `frontend/src/utils/deviceLibraryLogic.ts`
- Test: `frontend/src/utils/deviceLibraryLogic.test.ts`

**Interfaces:**
- Consumes: `releaseKeyOf`, `isReleaseKey`, `MirrorHead`, `MirroredInclude` (Task 1); `RELEASE_BUCKET_ORIGIN`; `sha256Hex` from `@/utils/bundleHash`; `unzipSync` from `fflate`; `ChartProviders` from `@/components/setlistPrefetch`.
- Produces:

```ts
export const LIBRARY_ID_PREFIX = 'neonscribe/';
export const LIBRARY_PROVIDER_KEY = 'standard';
export interface LibraryRow { chartId: string; sha256: string }
/** Hosted rows that have a file in the bucket, one per chart id (the first wins). */
export function libraryRowsOf(rows: readonly SongSummary[]): LibraryRow[];
/** providers.standard.includeVersion when it is 12 lowercase hex, else undefined. */
export function libraryIncludeVersionOf(providers: ChartProviders | undefined): string | undefined;
export function coreUrl(sha256: string): string;          // throws unless /^[0-9a-f]{64}$/
export function includeZipUrl(includeVersion: string): string;  // throws unless /^[0-9a-f]{12}$/
export interface LibraryPlan {
  fetch: (LibraryRow & { replaces: boolean })[];   // no rel: head, or one with another version (replaces: true)
  restamp: { key: string; version: string }[];     // head current by hash, includeVersion differs
  drop: string[];                                  // rel: heads whose chart id no row names
  firstFill: boolean;                              // the mirror held no rel: head at all
}
export function planLibraryPass(rows: readonly LibraryRow[], heads: readonly MirrorHead[], includeVersion: string): LibraryPlan;
/** The bucket's Include zip as the mirror stores it. Throws when it is not the set `includeVersion` names. */
export async function includeSetFromZip(zip: Uint8Array, includeVersion: string): Promise<MirroredInclude>;
/** One line for a pass that did something, null for a pass that did nothing. */
export function libraryPassLine(result: LibraryPassResult, includeVersion: string, ms: number): string | null;
export interface LibraryPassResult { fetched: number; replaced: number; missing: number; restamped: number; dropped: number; includeFetched: boolean; firstFill: boolean }
```

`includeSetFromZip`, the one algorithm the signature does not fix: unzip with a filter that throws past 512 entries, past 2 MB for one entry or 16 MB in all; every entry name must match `/^Include\/[A-Za-z0-9._-]+\.ily$/` and there must be at least one; sort the names; the version is the first 12 hex of the sha256 of, for each name in order, the UTF-8 of the name without `Include/` followed by the file's bytes (this is `compute_include_version` in `build_catalog.py`); it must equal `includeVersion`. The result's `files` keys are the entry names unchanged (`Include/utilities.ily`), the names the bundle import stores.

`libraryPassLine`: null when `fetched`, `missing`, `restamped` and `dropped` are all 0 and `includeFetched` is false. Otherwise `[library] fill: …` when `firstFill`, else `[library] update: …`, then `<fetched> fetched (<replaced> changed), <restamped> restamped, <dropped> removed, <missing> missing, Include <version>, <seconds to one decimal> s`.

- [ ] **Step 1: Write the failing tests**

```ts
const H = (c: string) => c.repeat(64);
const row = (id: string, sha: string) => ({ title: id, song_id: id, chart_id: `neonscribe/${id}`, chart_sha256: sha }) as SongSummary;
it('takes only rows under neonscribe/ with a 64-hex hash', () => {
  const custom = { ...row('c', H('c')), chart_id: 'musicforge/c' } as SongSummary;
  const noHash = { ...row('n', ''), chart_sha256: undefined } as SongSummary;
  expect(libraryRowsOf([row('a', H('a')), custom, noHash, row('a', H('b'))])).toEqual([{ chartId: 'neonscribe/a', sha256: H('a') }]);
});
it('reads the standard provider\'s Include version, or nothing', () => {
  expect(libraryIncludeVersionOf({ standard: { includeVersion: '8ad2254e26f7' } })).toBe('8ad2254e26f7');
  expect(libraryIncludeVersionOf({ standard: { includeVersion: 'unknown' } })).toBeUndefined();
  expect(libraryIncludeVersionOf(undefined)).toBeUndefined();
});
it('builds the two bucket paths and refuses anything that is not a hash', () => {
  expect(coreUrl(H('a'))).toBe(`https://musicforge-bundles.s3.amazonaws.com/neonscribe/cores/${H('a')}.ly`);
  expect(includeZipUrl('8ad2254e26f7')).toBe('https://musicforge-bundles.s3.amazonaws.com/neonscribe/includes/8ad2254e26f7.zip');
  expect(() => coreUrl('../x')).toThrow();
  expect(() => includeZipUrl('unknown')).toThrow();
});
it('plans a first fill', …);            // no rel: heads → fetch all with replaces false, firstFill true, drop []
it('plans nothing when every head is current', …);
it('fetches a row whose head has another hash, as a replacement', …);
it('restamps a head current by hash whose Include version differs', …);
it('a head with another hash is fetched, not restamped', …);
it('drops a release head no row names, and never a drv: head', …);
it('reads the bucket\'s Include zip', async () => { /* zipSync of two Include/*.ily entries; version computed in the test with node:crypto as name+bytes in name order; files keys are the entry names */ });
it('refuses a zip whose bytes are not the version\'s', …);     // one byte changed
it('refuses a zip with a file the version does not cover', …);  // Include/songbook.tex, Include/sub/x.ily, ../x.ily
it('refuses an empty zip and a file that is not a zip', …);
it('says nothing for a pass that did nothing', …);
it('names a first fill and an update', () => {
  expect(libraryPassLine({ fetched: 841, replaced: 0, missing: 0, restamped: 0, dropped: 0, includeFetched: true, firstFill: true }, '8ad2254e26f7', 19_040))
    .toBe('[library] fill: 841 fetched (0 changed), 0 restamped, 0 removed, 0 missing, Include 8ad2254e26f7, 19.0 s');
  expect(libraryPassLine({ fetched: 10, replaced: 6, missing: 1, restamped: 0, dropped: 2, includeFetched: false, firstFill: false }, '8ad2254e26f7', 2_100))
    .toBe('[library] update: 10 fetched (6 changed), 0 restamped, 2 removed, 1 missing, Include 8ad2254e26f7, 2.1 s');
});
```

- [ ] **Step 2: Run and see them fail.** `npm --prefix …/frontend test -- src/utils/deviceLibraryLogic.test.ts`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run again.** Expected: all pass.
- [ ] **Step 5: Commit.** `Web: the device library's pass plan, bucket paths and Include zip check`

---

### Task 4: One pass, against a mirror and two fetchers

**Files:**
- Create: `frontend/src/utils/deviceLibraryPass.ts`, `frontend/src/services/deviceLibraryFetch.ts`
- Test: `frontend/src/utils/deviceLibraryPass.test.ts`, `frontend/src/services/deviceLibraryFetch.test.ts`

**Interfaces:**
- Consumes: everything Task 3 produces; `ScoreMirror`, `InMemoryScoreMirror`; `DEVICE_FILL_CHUNK` from `@/utils/bundleImport`; `runPool` from `@/utils/runPool`; `sha256Hex`.
- Produces:

```ts
// deviceLibraryPass.ts
export const LIBRARY_FETCH_CONCURRENCY = 6;
export interface LibraryPassDeps {
  mirror: ScoreMirror;
  /** The file's bytes, or null when the bucket does not have it (403 or 404). Throws on anything else. */
  fetchCore: (sha256: string) => Promise<Uint8Array | null>;
  fetchIncludeZip: (includeVersion: string) => Promise<Uint8Array | null>;
  signal?: AbortSignal;
}
export class LibraryPassAborted extends Error {}
export async function runLibraryPass(rows: readonly LibraryRow[], includeVersion: string, deps: LibraryPassDeps): Promise<LibraryPassResult>;

// deviceLibraryFetch.ts
export const LIBRARY_FETCH_TIMEOUT_MS = 30_000;
/** GET; 403 and 404 answer null; another status throws `HTTP <status>`; the body as bytes. */
export async function fetchLibraryFile(url: string, signal?: AbortSignal): Promise<Uint8Array | null>;
export const fetchCore: (sha256: string, signal?: AbortSignal) => Promise<Uint8Array | null>;        // fetchLibraryFile(coreUrl(sha256))
export const fetchIncludeZip: (includeVersion: string, signal?: AbortSignal) => Promise<Uint8Array | null>;
```

The order inside `runLibraryPass`, which the tests pin:

1. Heads from `(deps.mirror.strict ?? deps.mirror).listHeads()`, then `planLibraryPass`.
2. If `mirror.getInclude(includeVersion)` is absent: fetch the zip (null throws `the Include set is not in the bucket yet`), `includeSetFromZip`, `putInclude`, read it back (absent throws `the Include set did not reach the device`). Nothing below runs without the set on the device.
3. Restamp: `mergeScoreFields` of `{ key, version, fields: { includeVersion } }` in chunks of `DEVICE_FILL_CHUNK`.
4. Fetch: `plan.fetch` in slices of `DEVICE_FILL_CHUNK`; within a slice `runPool` at `LIBRARY_FETCH_CONCURRENCY`. A Core that answers null, throws, or whose `sha256Hex(bytes)` is not its name counts as `missing` and is not written. The slice's good scores go in with one `putScores`, and the last one is read back (`the scores did not reach the device` when it is not there with that version).
5. Drop: `deleteScores(plan.drop)`.

`deps.signal` aborted is checked before step 2 and before each slice and throws `LibraryPassAborted`. The text of a score is `new TextDecoder().decode(bytes)`.

- [ ] **Step 1: Write the failing tests** (an `InMemoryScoreMirror`; fetchers that are maps from hash to bytes and count their calls)

```ts
it('fills an empty mirror: the Include set, then every Core under rel:<chartId>', …);   // score fields exactly as Global Constraints; result { fetched: 3, replaced: 0, missing: 0, restamped: 0, dropped: 0, includeFetched: true, firstFill: true }
it('a second pass over the same rows fetches nothing', …);                                // zero fetcher calls, all-zero result, firstFill false
it('replaces a Core whose row has a new hash and leaves the others', …);                  // one fetchCore call; replaced 1
it('restamps every release score when the Include version moves, and fetches only the zip', …);
it('does not fetch the Include set when the device already holds that version', …);       // e.g. from a Drive import
it('drops a release score whose chart left the catalog and leaves drv: scores alone', …);
it('counts a Core the bucket does not have as missing and writes the rest', …);           // fetchCore → null
it('counts a Core whose fetch throws as missing and writes the rest', …);
it('never writes bytes that do not hash to their name', …);                               // fetchCore returns other bytes → missing 1, no score
it('stops before any Core when the Include zip is missing', …);                           // rejects; zero fetchCore calls; no score written
it('stops before any Core when the Include zip is not the version it names', …);
it('rejects when the heads cannot be read', …);                                           // mirror.strict.listHeads rejects → the pass rejects, zero fetches
it('rejects when a write does not land', …);                                              // a mirror whose putScores is a no-op
it('an abort between slices stops it with LibraryPassAborted', …);                        // 120 rows, abort after the first slice: at most 50 scores, no drop
// deviceLibraryFetch.test.ts, with fetch stubbed
it('answers null for 403 and for 404', …);
it('throws for 500', …);
it('returns the body\'s bytes', …);
it('asks with GET', …);
```

- [ ] **Step 2: Run and see them fail.** `npm --prefix …/frontend test -- src/utils/deviceLibraryPass.test.ts src/services/deviceLibraryFetch.test.ts`
- [ ] **Step 3: Implement both files.** For the timeout, follow `frontend/src/services/releaseDownload.ts`.
- [ ] **Step 4: Run again.** Expected: all pass.
- [ ] **Step 5: Commit.** `Web: one device library pass (Include set, restamp, fetch by hash, drop) against the mirror`

---

### Task 5: The loop runs in the app

**Files:**
- Create: `frontend/src/hooks/useDeviceLibrary.ts`
- Modify: `frontend/src/hooks/useCatalog.ts` (also return `hostedRows`), `frontend/src/App.tsx`
- Test: `frontend/src/hooks/useDeviceLibrary.test.tsx` (on the model of `useIncludeFill.test.tsx`), `frontend/e2e/device-library.spec.ts`

**Interfaces:**
- Consumes: `runLibraryPass`, `LibraryPassAborted`, `libraryRowsOf`, `libraryIncludeVersionOf`, `libraryPassLine`, `fetchCore`, `fetchIncludeZip`; `useScoreMirror`, `useAuth`; `CatalogStatus`.
- Produces:

```ts
export interface DeviceLibraryState {
  /** The last pass that fetched at least one Core, with a number that goes up by one each time. Null before the first. */
  lastFetch: { seq: number; result: LibraryPassResult } | null;
}
export function useDeviceLibrary(input: {
  hostedRows: readonly SongSummary[];
  providers: ChartProviders | undefined;
  status: CatalogStatus;
}): DeviceLibraryState;
```

Rules the hook test pins:
- No mirror (the switch is off or nobody is signed in), `status !== 'live'`, no Include version, or zero library rows: no pass, no fetch.
- One pass at a time. Inputs that change during a pass start one more pass when it ends, from the latest values (the loop in `useIncludeStamp` is the pattern).
- One attempt per pair of `hostedRows` identity and Include version. A pass that failed is not run again until one of them changes or the page reloads.
- A new uid or mirror aborts the running pass (`AbortController`); `LibraryPassAborted` logs nothing.
- A finished pass logs `libraryPassLine(...)` through `console.info` when it is not null. A failed pass logs `[library] skipped: <message>` once. Both inside try/catch: a crumb never breaks the app.

In `App.tsx`: call `useDeviceLibrary({ hostedRows, providers, status: catalogStatus })` beside `useIncludeStamp`, and pass `libraryIncludeVersion: () => libraryIncludeVersionOf(providersRef.current)` to `createSessionChartRenderer` (a ref kept current each render, as `catalogRef` is). Mount site: `App` is the only caller; it keeps the returned state for Task 6.

- [ ] **Step 1: Write the failing hook tests**

```tsx
it('runs no pass without a mirror', …);                       // MirrorProvider mirror={null}: fetchers never called
it('runs no pass until the catalog is live', …);              // status 'loading' and 'cached': never called; then 'live': one pass
it('runs no pass on an empty row list', …);                   // status 'live', hostedRows []: nothing fetched, nothing deleted from a mirror that holds rel: scores
it('fills, logs one line, and reports the fetch', …);         // console.info called once with '[library] fill: …'; lastFetch.seq 1
it('logs nothing and reports nothing for a pass that changed nothing', …);
it('runs again when a row\'s hash changes', …);               // new hostedRows identity → one fetchCore; lastFetch.seq 2
it('runs again when the Include version changes', …);
it('does not retry a failed pass on a re-render with the same inputs', …);
it('a change during a pass is picked up when it ends', …);
it('a sign-out during a pass logs nothing', …);
```

- [ ] **Step 2: Run and see them fail.** `npm --prefix …/frontend test -- src/hooks/useDeviceLibrary.test.tsx`
- [ ] **Step 3: Implement the hook, the `hostedRows` return and the two lines in `App.tsx`.**
- [ ] **Step 4: Run the hook tests, then the whole suite and lint.** `npm --prefix …/frontend test`, `npm --prefix …/frontend run lint`, `npm --prefix …/frontend run build`. Expected: green, except `src/hooks/useIncludeStamp.import.test.tsx`, which fails on this laptop on unmodified main (`SubtleCrypto.digest` rejects the buffer) and passes on CI.
- [ ] **Step 5: Write `frontend/e2e/device-library.spec.ts`.** Read `frontend/e2e/render-switch-on.spec.ts` first: it shows the stubs every spec on the switch needs and the flag `localStorage['e2e-force-render-switch'] = 'on'`. The spec stubs `**/api/v2/catalog**` with three `standard` rows under `neonscribe/` whose `chart_sha256` are the sha256 of three fixture strings, and `providers: { standard: { includeVersion } }`, where the Include zip is built in the spec with `fflate`'s `zipSync` and its version computed with `node:crypto`. It routes `https://musicforge-bundles.s3.amazonaws.com/neonscribe/**` to those bytes and counts the requests. No Drive (`e2e-drive-seed` with no charts).

```ts
test('an account with no Drive fills the device library on load', …);
// expect one console message matching /^\[library\] fill: 3 fetched \(0 changed\)/; 4 bucket requests (3 Cores, 1 zip);
// page.evaluate reads IndexedDB 'musicforge-mirror-e2e-test-user': scores has rel:neonscribe/<id> for all three with version = the hash, includes has the version
test('a reload fetches nothing and says nothing', …);          // 0 bucket requests, no '[library]' message
test('a changed row is fetched alone', …);                      // the catalog stub now names a new hash for one row: 1 bucket request, '[library] update: 1 fetched (1 changed)'
test('a file the bucket does not have is left to the server', …); // one Core answers 403: '2 fetched', '1 missing', two rel: scores
test('off the switch nothing is fetched', …);                   // no flag: 0 bucket requests, no mirror database written
```

- [ ] **Step 6: Run it headless.** `npm --prefix …/frontend run test:e2e -- e2e/device-library.spec.ts --project=<the Edge project name in playwright.config.ts>`. Port 5180; if another lane holds it, set `PLAYWRIGHT_PORT` to a free port for this run. Expected: five pass.
- [ ] **Step 7: Commit.** `Web: the device library loop runs on the switch, from the hosted rows and the catalog's Include version`

---

### Task 6: The badge, and Updated Charts stops opening by itself

**Files:**
- Create: `frontend/src/components/libraryBadgeCopy.ts`, `frontend/src/components/LibraryBadge.tsx`
- Modify: `frontend/src/hooks/whatsNewLogic.ts`, `frontend/src/App.tsx`
- Test: `frontend/src/hooks/whatsNewLogic.test.ts`, `frontend/src/components/libraryBadgeCopy.test.ts`, `frontend/src/components/LibraryBadge.test.tsx`

**Interfaces:**
- Consumes: `DeviceLibraryState` (Task 5); `CatalogChanges`; `useScoreMirror`.
- Produces:
  - `libraryBadgeCopy.ts`: `export function libraryBadgeText(newCount: number, changedCount: number): string | null` and `export const LIBRARY_BADGE_LABEL = 'Show the updated charts'` (the button's accessible name).
  - `whatsNewLogic.ts`: `shouldAutoOpenWhatsNew` takes one more field, `onDeviceLibrary: boolean`, and answers false when it is true. `export function shouldShowLibraryBadge(i: { lastFetch: { seq: number; result: LibraryPassResult } | null; shownSeq: number; text: string | null; chartOpen: boolean; whatsNewOpen: boolean }): boolean`: true when there is a `lastFetch` with `seq > shownSeq`, it was not a first fill, `text` is not null, and neither a chart nor Updated Charts is open.
  - `LibraryBadge.tsx`: `export function LibraryBadge({ text, onOpen, onDismiss }: { text: string; onOpen: () => void; onDismiss: () => void })`, a button that calls `onOpen`, and calls `onDismiss` after 8000 ms.

Mount site, `App.tsx`: `onDeviceLibrary` is `scoreMirror !== null`. The badge renders where `viewerNotice` renders, and not while `viewerNotice`, `viewerErrorToast` or `searchToast` shows. `onOpen` sets `showWhatsNew` to `'manual'` and records the seq as shown; `onDismiss` records the seq as shown. A fetch that finishes while a chart is open shows its badge when the chart closes. The text is `libraryBadgeText(catalogChanges.newSongs.length, catalogChanges.updatedSongs.length)`.

Copy, exactly: `4 new, 6 changed charts`; `4 new charts`; `6 changed charts`; `1 new chart`; `1 changed chart`; `1 new, 1 changed charts`; null for 0 and 0.

- [ ] **Step 1: Write the failing tests**

```ts
it.each([[4, 6, '4 new, 6 changed charts'], [4, 0, '4 new charts'], [0, 6, '6 changed charts'], [1, 0, '1 new chart'], [0, 1, '1 changed chart'], [1, 1, '1 new, 1 changed charts'], [0, 0, null]])('%i new and %i changed read %s', …);
it('Updated Charts does not open by itself for someone on the device library', () =>
  expect(shouldAutoOpenWhatsNew({ hasUpdates: true, shelfReady: true, alreadyShown: false, pathname: '/', onDeviceLibrary: true })).toBe(false));
it('and still does for everyone else', …);
it('no badge after a first fill', …);
it('no badge twice for one fetch', …);              // shownSeq === seq
it('no badge with nothing new or changed to name', …);
it('no badge over an open chart or over Updated Charts', …);
// LibraryBadge.test.tsx
it('is a button named "Show the updated charts" that opens the list', …);
it('dismisses itself after eight seconds', …);      // fake timers
```

- [ ] **Step 2: Run and see them fail.** `npm --prefix …/frontend test -- src/hooks/whatsNewLogic.test.ts src/components/libraryBadgeCopy.test.ts src/components/LibraryBadge.test.tsx`
- [ ] **Step 3: Implement.** The badge's surface follows the existing notice in `App.tsx` (same classes), since both sit in the same place.
- [ ] **Step 4: Run the whole suite, lint and build.** Expected: green (same laptop-only exception as Task 5).
- [ ] **Step 5: Commit.** `Web: a badge names the new and changed charts after a device library update; Updated Charts no longer opens by itself there`

---

### Task 7: Merge and prove it on prod

No code. Done by the controller, not a subagent.

- [ ] **Step 1:** Whole-branch review by a fresh reviewer, dispatched separately. It reads every mount site in `App.tsx` and challenges the four departures above. Fix what it finds.
- [ ] **Step 2:** Open the PR (title `Web: Eric's charts on the device with no Drive, behind the render switch`), wait for green CI, merge. The PR body carries the smoke below in full.
- [ ] **Step 3:** Nico turns the switch on for the device-path smoke account (a prod write; the uid is kept in the private ops notes): `python3 tools/set_render_switch.py --uid UID --on --apply`.
- [ ] **Step 4: Smoke, run by the controller first** in headless Edge on the device-path smoke account's profile (`tools/smoke`), no Drive connected:
  1. Open https://www.musicforge.org and wait for the catalog. Pass: one Console line starting `[library] fill: 841 fetched` (or however many standard rows prod has that day) with `0 missing`. Fail: no line, `[library] skipped`, or a missing count above 0.
  2. Open All of Me, change the key in Chart Options. Pass: the Console says `[render] All of Me: engraved here`. Fail: `server (…)`.
  3. Reload. Pass: no `[library]` line and no request to `musicforge-bundles.s3.amazonaws.com`.
  4. Open the setlist "Nico tunes", Save offline. Pass: every chart reaches "ready" and the Console shows `engraved here` for them.
- [ ] **Step 5: For Nico, by hand.** The same step 1 on the oldest iPad (Safari) and on the Surface (Edge): note the seconds at the end of the fill line. Then on the primary account (Drive holds the release): reload https://www.musicforge.org and confirm the fill line appears once, All of Me still opens, and a key change still says `engraved here`.
- [ ] **Step 6:** Update `CLAUDE.md` State and the spec (Phase 2 built; the departures as ruled).

## Not in this phase

- The switch defaulting on and the first-load notice (Phase 3).
- The library offer for an account on the switch with no Drive: it shows today and nothing here changes it. It needs a ruling before Phase 3, when everyone is on the switch.
- Cleaning up old Include sets, replaced engraved PDFs and old files in the bucket (spec, Open 1 and 4).
- A line in Settings saying the device library is up to date (spec, Open 2).
- The zip bootstrap, unless Step 5's measurement asks for it.
