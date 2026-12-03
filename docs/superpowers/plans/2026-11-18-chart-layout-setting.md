# Chart Layout Setting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A player picks how tightly a LilyPond chart is laid out (Spacious, Compact, Extra compact) and whether its lyrics show, once for all charts and again on one chart, with the one chart winning.

**Architecture:** The rendition keeps Eric's three variable names and `hideLyrics` as booleans in `options`, present only when the choice is explicit (design, approach A). The preference lives in the profile and rides the existing personal-render-params holder. One pure function merges preference under chart at the three places a render request is built. Groove Sync carries the leader's resolved layout in a field of its own on the live share, so a preference is never stored on anything.

**Tech Stack:** Python (Flask, `app.py`), React + TypeScript (`frontend/`), Vitest, pytest, Firestore.

**Spec:** `docs/superpowers/specs/2026-11-18-chart-layout-setting-design.md` (DRAFT 1). Its section "Ruled after DRAFT 1" is not folded into the sections above it; where the two disagree (goal 4, Carriers), the rulings win. This plan carries them.

## Phases

Four phases, one PR each, each shippable by itself. Stop after each for its smoke.

1. **Both (Backend first): the server knows the three names.** Nothing visible. Unblocks every later phase on the server render path.
2. **Web: Layout as a chart setting.** Three levels in Chart Options, absent means Spacious. This is the answer to #987: the bass player gets a one-page Besame Mucho. No preference, no "My default".
3. **Web: the preference, the "My default" state, and Groove Sync.** Layout and Hide lyrics in Chart Viewing Options; both chart controls gain "My default" and an explicit off; the leader's layout reaches followers. These ship together: a Layout preference without the Groove Sync part makes page turns miss by up to 16 bars.
4. **Web: the leader is told when pages will not turn together.** Not ruled; under discussion (see the end of this plan). Does not block phases 1 to 3.

Data written in phase 2 reads correctly in phase 3: a chart at Compact stays an explicit Compact, and a chart nobody touched becomes "My default".

## Global Constraints

- Level mapping, exact: Spacious sets none; Compact sets `noManualBreaks` and `noManualPageBreaks`; Extra compact sets those two and `noSectionBreaks`.
- The three variables never show as three separate toggles anywhere.
- Both rows show only for LilyPond scores (`standard`, `custom`). The Lyrics row shows only when the chart has lyrics, as the toggle does today. BarStock scores and PDFs get neither.
- A preference never enters a `ChartRendition`, a setlist item, a history entry or an interchange file. The one exception is ruled: the leader's resolved layout rides the live Groove Sync share and is stored nowhere else.
- A render request never fails because it names a layout variable. A client or server that does not know the names renders Spacious.
- Only names that resolve to `true` reach the renderer. A resolved `false` is sent as absent, so an explicit Spacious and an untouched chart share one cached PDF.
- No migration. No submodule pin bump (`41fd25c5` predates the variables; CI checks out the pin). Tests stay at string level: wrapper text and param sets.
- Reader-facing strings live in copy files, not in components.
- The accessible names "Chart Options" and "Chart Viewing Options" stay exactly as they are; nothing new takes either name.
- Work in a git worktree per phase, branched from fresh `origin/main`. File tools only, absolute paths, no `cd` in Bash, `git -C` for git.
- Web gates before every commit, with the worktree's absolute path: `npm --prefix WORKTREE/frontend test -- FILES`, `npm --prefix WORKTREE/frontend run lint`, `npx tsc -b WORKTREE/frontend/tsconfig.json`. Never `npm --prefix … exec --` (it keeps the shell's cwd: tsc prints help and exits 0, vitest loses the `@/` alias). e2e: `npm --prefix WORKTREE/frontend run test:e2e -- e2e/SPEC`, headless, port 5180, after `npm ci` in the worktree. Backend tests run on the Frameworks python3 (3.10), by file, not bare `pytest`.
- A choice made on a chart opened from Browse or Home lasts for that viewing only, as Hide lyrics does today (ruled 2026-11-18). Nothing here stores it.
- Commits state the platform and the issue: `Web: … (#987)`, `Backend: … (#987)`, `Both: … (#987)`.

## Review Focus

1. **A stored layout that is not one of the three levels** (one key only, or `noSectionBreaks` true with the other two absent). Expected: it reads as a level by the tolerant rule and the chart's set wins whole over the preference. Tests in Tasks 2.1 and 3.1.
2. **A preference changed while setlists are saved offline.** The setlist PDF cache key changes with the preference. Expected: the rows read as not ready and refetch when online, the path an item's key change takes; they do not silently show the old layout as current. Test in Task 3.7.
3. **Mixed builds in one Groove Sync session.** A follower on an older build ignores the share's `layout`; an older leader sends none. Expected: no error, the follower renders on its own preference. Test in Task 3.8.
4. **A profile holding a layout value this build does not know** (a hand edit, a later build's value). Expected: Spacious, and the Settings control shows Spacious. Test in Task 3.2.
5. **A Hide lyrics preference on a chart with a "No Lyrics" preset.** Expected: the preference never stamps the preset's subtitle into a rendition or a shared item. Test in Task 3.6.

---

## Phase 1 — Both: the server knows the three names

### Task 1.1: The names join the server vocabulary and the shared contract

**Files:**
- Modify: `app.py:1435-1463` (the param sets)
- Modify: `tests/fixtures/chart-param-contracts.json` (`params` and `alwaysAllowed`)
- Modify: `frontend/src/utils/paramGate.ts:14-20` (`ALWAYS_ALLOWED_PARAMS`; `paramGate.test.ts` reads the fixture, so the twin must move in the same PR)
- Create: `tests/test_layout_params.py`
- Read, expect no edit: `tools/audit_orphaned_params.py`, `tests/test_chart_param_contracts.py`, `frontend/src/services/chartOptionsRegistry.contract.test.ts` (all read the fixture)

**Interfaces:**
- Produces: `app.LAYOUT_BOOL_PARAMS = {'noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks'}`, a subset of `KNOWN_BOOL_PARAMS` and `ALWAYS_ALLOWED_PARAMS`, disjoint from `UNIVERSAL_BOOL_PARAMS`, `NEW_BOOL_PARAMS` and `REGISTRY_TOGGLE_PARAMS`. Fixture entries of shape `{"type": "bool", "scope": "layout", "alwaysAllowed": true}`.

- [ ] **Step 1: Write the failing tests** in `tests/test_layout_params.py`, modelled on `tests/test_personal_params.py`:

```python
LAYOUT = {'noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks'}

def test_known_boolean_and_always_allowed():
    assert app.LAYOUT_BOOL_PARAMS == LAYOUT
    assert LAYOUT <= app.KNOWN_BOOL_PARAMS
    assert LAYOUT <= app.ALWAYS_ALLOWED_PARAMS
    assert not (LAYOUT & app.KNOWN_STRING_PARAMS)

def test_never_surfaced_as_toggles():
    assert not (LAYOUT & app.UNIVERSAL_BOOL_PARAMS)
    assert not (LAYOUT & app.NEW_BOOL_PARAMS)
    assert not (LAYOUT & app.REGISTRY_TOGGLE_PARAMS)

def test_kept_for_a_song_that_declares_nothing():
    # same call shape as test_personal_params.py::test_survives_per_song_validation
    kept, dropped, unknown = app.partition_song_params(
        {'noManualBreaks': True, 'noManualPageBreaks': True, 'noSectionBreaks': False},
        set(app.ALWAYS_ALLOWED_PARAMS))
    assert set(kept) == LAYOUT and not dropped and not unknown

def test_wrapper_writes_the_variables():
    content = app.generate_wrapper_content(
        'besame-mucho.ly', 'c', 'treble',
        params={'noManualBreaks': True, 'noManualPageBreaks': True})
    assert 'noManualBreaks = ##t\n' in content
    assert 'noManualPageBreaks = ##t\n' in content
    assert 'noSectionBreaks' not in content
```

Add one case to the existing render-route validator tests (the validator at `app.py:3371`): a body with `params: {'noSectionBreaks': True}` is accepted.

- [ ] **Step 2: Run them, expect FAIL** (`AttributeError: LAYOUT_BOOL_PARAMS`).
- [ ] **Step 3: Add `LAYOUT_BOOL_PARAMS` in `app.py`** after `PERSONAL_BOOL_PARAMS`, with a comment saying why it is its own class (accepted on every song, never a modal toggle, one setting in three names). Union it into `KNOWN_BOOL_PARAMS` and `ALWAYS_ALLOWED_PARAMS`. Subtract it from `NEW_BOOL_PARAMS` and `REGISTRY_TOGGLE_PARAMS` next to the existing `-= KNOWN_STRING_PARAMS` lines, so Eric adding the names to `Wrappers/options.json` cannot turn them into toggles.
- [ ] **Step 4: Add the three names to the fixture** (`params` and `alwaysAllowed`, keeping its sort order) and to the web `ALWAYS_ALLOWED_PARAMS`.
- [ ] **Step 5: Run** `tests/test_layout_params.py`, `tests/test_chart_param_contracts.py`, `tests/test_personal_params.py`, `tools/test_audit_orphaned_params.py`, and `npm --prefix frontend test -- src/utils/paramGate.test.ts src/services/chartOptionsRegistry.contract.test.ts`. Expected: all pass. If a contract test rejects the new `scope` value, extend that test's allowed set; do not relabel the params as personal.
- [ ] **Step 6: Commit** `Both: the server accepts the three layout variables (#987)`.

### Task 1.2: Deploy and probe (controller, not a subagent)

- [ ] Merge the PR. Deploy the backend through Eric's Update MusicForge Catalog workflow (a laptop `fly deploy` bakes the stale pin's registry).
- [ ] Probe prod: POST `/api/v2/generate` (base URL in `frontend/src/services/apiBase.ts`) for Besame Mucho with `params: {"noManualBreaks": true, "noManualPageBreaks": true}`. Pass: 200 and a one-page PDF. A 400 means the deploy did not land. A two-page PDF means prod's sources predate bundle-10: stop and say so before phase 2.

---

## Phase 2 — Web: Layout as a chart setting

### Task 2.1: The level mapping

**Files:**
- Create: `frontend/src/utils/chartLayout.ts`, `frontend/src/utils/chartLayout.test.ts`

**Interfaces:**
- Produces:

```ts
export type ChartLayout = 'spacious' | 'compact' | 'extraCompact';
export const LAYOUT_PARAM_NAMES = ['noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks'] as const;
export type LayoutParamName = (typeof LAYOUT_PARAM_NAMES)[number];
export type RenderParams = Record<string, string | boolean>;
/** All three keys, each true or false. */
export function layoutToOptions(level: ChartLayout): Record<LayoutParamName, boolean>;
/** undefined when none of the three keys is present (no explicit choice). */
export function layoutFromOptions(options: RenderParams | undefined): ChartLayout | undefined;
```

- [ ] **Step 1: Write the failing tests.**

```ts
expect(layoutToOptions('spacious')).toEqual({ noManualBreaks: false, noManualPageBreaks: false, noSectionBreaks: false });
expect(layoutToOptions('compact')).toEqual({ noManualBreaks: true, noManualPageBreaks: true, noSectionBreaks: false });
expect(layoutToOptions('extraCompact')).toEqual({ noManualBreaks: true, noManualPageBreaks: true, noSectionBreaks: true });
for (const l of ['spacious', 'compact', 'extraCompact'] as const) expect(layoutFromOptions(layoutToOptions(l))).toBe(l);
expect(layoutFromOptions(undefined)).toBeUndefined();
expect(layoutFromOptions({ hideLyrics: true })).toBeUndefined();
// tolerant read (Review Focus 1)
expect(layoutFromOptions({ noSectionBreaks: true })).toBe('extraCompact');
expect(layoutFromOptions({ noManualPageBreaks: true })).toBe('compact');
expect(layoutFromOptions({ noManualBreaks: false })).toBe('spacious');
expect(layoutFromOptions({ noManualBreaks: 'yes' })).toBe('spacious'); // a string is not true
```

- [ ] **Step 2: Run, expect FAIL.** `npm --prefix frontend test -- src/utils/chartLayout.test.ts`
- [ ] **Step 3: Implement.** Read rule from the spec: `noSectionBreaks` true is Extra compact; else either of the other two true is Compact; else Spacious.
- [ ] **Step 4: Run, expect PASS. Step 5: Commit** `Web: the chart layout level mapping (#987)`.

### Task 2.2: The Layout row in Chart Options

**Files:**
- Create: `frontend/src/components/chartLayoutCopy.ts`
- Modify: `frontend/src/components/ChartOptionsModal.tsx` (`togglesByCategory` near 398; a new row directly under the Hide lyrics block near 569)
- Test: `frontend/src/components/ChartOptionsModal.test.tsx`, `frontend/src/hooks/songViewerReducer.test.ts`

**Interfaces:**
- Consumes: `layoutToOptions`, `layoutFromOptions`, `LAYOUT_PARAM_NAMES` (Task 2.1).
- Produces: `CHART_LAYOUT_COPY = { rowLabel: 'Layout', levels: { spacious: 'Spacious', compact: 'Compact', extraCompact: 'Extra compact' } }`. A radiogroup with accessible name `Layout` holding three radios named by `levels`.

**Mount site:** the modal is mounted at `PDFViewer.tsx:1883` with `initialEnabledToggles` from the viewer metadata. Phase 2 stores a level as `true` values only, so the existing hydration (`deriveModalHydration`, `songViewerReducer.ts:383`) already carries it; no prop changes.

- [ ] **Step 1: Write the failing tests.**
  - Modal: clicking the `Compact` radio calls `onUpdateRendition` with `options` containing `noManualBreaks: true` and `noManualPageBreaks: true` and no `noSectionBreaks` key. Clicking `Spacious` after it sends `options` with none of the three keys.
  - Modal: opened with `initialEnabledToggles = new Set(['noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks'])`, the `Extra compact` radio is checked.
  - Modal: with `barstock` set, or `isBarstock`, no `Layout` radiogroup renders.
  - Modal: with `availableOptions.toggles` listing the three names, no switch named after any of them renders.
  - Reducer: `UPDATE_RENDITION` with `options: { noManualBreaks: true, noManualPageBreaks: true }` leaves `metadata.initialEnabledToggles` holding both names (the modal reopens at Compact).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** The row shows when `!isBarstock && !barstock` (the Hide lyrics condition without `hasLyrics`). The current level is `layoutFromOptions` over the enabled names, defaulting to Spacious. A pick removes the three names from `enabledToggles`, adds the ones `layoutToOptions` marks true, and calls `applyForm`. Filter `LAYOUT_PARAM_NAMES` out of `songToggles` where `hideLyrics` is filtered. Use the existing radio pattern (`choiceClasses`, as the choices block does).
- [ ] **Step 4: Run, expect PASS; lint; `tsc -b`. Step 5: Commit** `Web: Layout in Chart Options, three levels (#987)`.

### Task 2.3: One chip for a layout, never three names

**Files:**
- Modify: `frontend/src/hooks/historyCardLabels.ts` (`renditionTags`, the options loop near 163)
- Test: `frontend/src/hooks/historyCardLabels.test.ts`

- [ ] **Step 1: Failing tests.** `renditionTags({ …, options: { noManualBreaks: true, noManualPageBreaks: true } })` yields exactly one tag from these keys, text `compact`, kind `toggle`. All three true yields `extra compact`. Three falses yield no tag.
- [ ] **Step 2: Run, expect FAIL** (today: two chips, "no manual breaks" and "no manual page breaks").
- [ ] **Step 3: Implement.** Skip `LAYOUT_PARAM_NAMES` in the generic loop; emit one tag from `layoutFromOptions` when it is Compact or Extra compact, text from `CHART_LAYOUT_COPY.levels` lowercased like the other chips.
- [ ] **Step 4: Run, expect PASS. Step 5: Commit** `Web: a layout shows as one chip on history and setlist rows (#987)`.

### Task 2.4: Docs, PR, smoke

- [ ] Add the three names to `docs/data-model.md` and `docs/INTERCHANGE_FORMAT.md` where `options` is described: one setting in three keys, written and cleared together.
- [ ] Open the PR; merge deploys Web. Before the smoke, confirm the device bundle on the smoke account is bundle-10 or later (against older sources the setting changes nothing).
- [ ] Smoke on https://www.musicforge.org, signed in: open **Besame Mucho** from Browse (not from a setlist, whose PDF is cached). Open Chart Options from the key chip. Set Layout to Compact. Pass: the chart is one page. Fail: still two pages, or an error. Set Layout to Spacious. Pass: two pages again.

---

## Phase 3 — Web: the preference, "My default", and Groove Sync

### Task 3.1: One merge of preference under chart, at all three request builders

**Files:**
- Modify: `frontend/src/utils/chartLayout.ts` (+ test)
- Modify: `frontend/src/services/api.ts:154-157` and `:255`, `frontend/src/services/renderChartLogic.ts:105-111`
- Test: `frontend/src/services/api.personalParams.test.ts`, `frontend/src/services/renderChartLogic.test.ts`

**Interfaces:**
- Produces:

```ts
/** The names that exist at both levels: the three layout names and hideLyrics. */
export const TWO_LEVEL_PARAM_NAMES: readonly string[];
/** Personal under chart. A chart holding any layout key replaces the personal layout whole.
 *  After the merge, each two-level name whose value is not `true` is removed. */
export function mergeRenderParams(personal: RenderParams, chart: RenderParams | undefined): RenderParams;
```

- [ ] **Step 1: Failing tests** in `chartLayout.test.ts`:

```ts
const compact = { noManualBreaks: true, noManualPageBreaks: true };
const extra = { ...compact, noSectionBreaks: true };
expect(mergeRenderParams(compact, undefined)).toEqual(compact);
expect(mergeRenderParams(extra, layoutToOptions('compact'))).toEqual(compact);
expect(mergeRenderParams(compact, layoutToOptions('spacious'))).toEqual({});
expect(mergeRenderParams(extra, { noManualBreaks: true })).toEqual({ noManualBreaks: true }); // chart's set wins whole
expect(mergeRenderParams({ hideLyrics: true }, { hideLyrics: false })).toEqual({});
expect(mergeRenderParams({ hideLyrics: true }, { alternateChords: 'billevans' })).toEqual({ hideLyrics: true, alternateChords: 'billevans' });
// only the two-level names are stripped
expect(mergeRenderParams({ printNoteNames: true }, { noIntro: false })).toEqual({ printNoteNames: true, noIntro: false });
```

  And one case each in `api.personalParams.test.ts` (`generatePDF` with the holder at Compact and chart params `layoutToOptions('spacious')` sends a body with no layout key) and `renderChartLogic.test.ts` (`renderParamsFor` likewise).
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement** and replace the three `{ ...personal, ...(params ?? {}) }` spreads with `mergeRenderParams`. The gate (`filterParamsForSong`) stays outside it, as now.
- [ ] **Step 4: Run, expect PASS. Step 5: Commit** `Web: one merge of preference under chart for every render request (#987)`.

### Task 3.2: The two preferences in the profile, and one builder for the holder

**Files:**
- Create: `frontend/src/utils/personalRenderParams.ts` (+ test)
- Modify: `frontend/src/types/userProfile.ts` (both interfaces, near 63 and 88), `frontend/src/services/userProfileService.ts` (`toUserProfile`, two setters), `frontend/src/contexts/UserProfileContext.tsx` (fields near 183-195, the effect near 252, both value objects near 290 and 318), `frontend/src/components/ChartOptionsModal.tsx:434-437`
- Test: `frontend/src/services/userProfileService.*.test.ts` (the file that covers `toUserProfile`), `frontend/src/components/ChartOptionsModal.test.tsx`

**Interfaces:**
- Produces:

```ts
// userProfile.ts, on UserProfile and UserProfileData
chartLayout?: 'compact' | 'extraCompact';   // absent = Spacious
hideLyrics?: boolean;
// userProfileService.ts
export async function setChartLayout(uid: string, level: ChartLayout): Promise<void>;  // 'spacious' deletes the field
export async function setHideLyricsPreference(uid: string, enabled: boolean): Promise<void>;
// UserProfileContext value
chartLayout: ChartLayout;                    // 'spacious' when absent or unknown
setChartLayout: (level: ChartLayout) => Promise<void>;
hideLyricsPreference: boolean;
setHideLyricsPreference: (enabled: boolean) => Promise<void>;
// personalRenderParams.ts
export interface PersonalRenderPrefs { printNoteNames?: boolean; multiMeasureChords?: boolean; chartLayout?: ChartLayout; hideLyrics?: boolean }
export function personalRenderParamsFrom(prefs: PersonalRenderPrefs): RenderParams;  // true names only
```

- [ ] **Step 1: Failing tests.**
  - `personalRenderParamsFrom({})` is `{}`; with `{ printNoteNames: true, chartLayout: 'compact', hideLyrics: true }` it is `{ printNoteNames: true, noManualBreaks: true, noManualPageBreaks: true, hideLyrics: true }`; with `chartLayout: 'spacious'` no layout key.
  - `toUserProfile` with `chartLayout: 'tiny'` or `chartLayout: 7` gives `chartLayout === undefined` (Review Focus 4); `'extraCompact'` survives.
  - Modal: with the context at `chartLayout: 'compact'`, toggling the note-names switch calls `setPersonalRenderParams` with an object that still holds `noManualBreaks: true`.
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement.** Both build sites (the context effect and the modal's `handleNoteNamesToggle`) call `personalRenderParamsFrom`; the effect's dependency list gains the two profile fields. If PR #1006 (onboarding keeps the profile) has merged, add the two fields to the set it preserves.
- [ ] **Step 4: Run, expect PASS; lint; `tsc -b`. Step 5: Commit** `Web: Layout and Hide lyrics as profile preferences (#987)`.

### Task 3.3: The two rows in Chart Viewing Options

**Files:**
- Modify: `frontend/src/components/settings/chartViewingCopy.ts`, `frontend/src/components/settings/ChartOptionsSheet.tsx` (under Notation, after the chords row), `frontend/src/components/settings/settingsPageLogic.ts:56` (`chartOptionsSummary`), `frontend/src/components/settings/SettingsPage.tsx:93`
- Test: `ChartOptionsSheet.test.tsx`, `settingsPageLogic.test.ts`, `SettingsPage.test.tsx`

**Interfaces:**
- Consumes: the context fields of Task 3.2; `CHART_LAYOUT_COPY` (Task 2.2).
- Produces: `chartOptionsSummary(…existing params, extra?: { chartLayout?: ChartLayout; hideLyrics?: boolean })`. Segments `Compact layout` or `Extra compact layout`, and `Lyrics hidden`, appear only when set, before the Listen label.

**Mount site:** `SettingsPage.tsx:93` passes `{ chartLayout, hideLyrics: hideLyricsPreference }` from `useUserProfile()`.

- [ ] **Step 1: Failing tests.** The sheet renders a radiogroup named `Layout` with three radios and a switch named `Hide lyrics`; clicking `Compact` calls `setChartLayout('compact')`; the switch calls `setHideLyricsPreference(true)`. The summary gains `Compact layout` only when the layout is not Spacious, and is byte-identical to today's when neither is set.
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement** with the sheet's existing patterns (the "Listen with" radiogroup, `ToggleSwitch`). The sheet's "apply to you only" note already covers both rows.
- [ ] **Step 4: Run, expect PASS. Step 5: Commit** `Web: Layout and Hide lyrics in Chart Viewing Options (#987)`.

### Task 3.4: An explicit off survives the form, the viewer and every carrier

**Files:**
- Modify: `frontend/src/components/chartOptionsLogic.ts`, `frontend/src/types/app.ts:26` (metadata), `frontend/src/hooks/songViewerReducer.ts:383-400` and `:497-505`, `frontend/src/types/setlist.ts:115-131`, `frontend/src/components/SetlistViewer.tsx:839` and `:1168`, `frontend/src/components/PDFViewer.tsx:1883`, `frontend/src/components/ChartOptionsModal.tsx` (props, state, `currentForm`)
- Test: `chartOptionsLogic.test.ts`, `songViewerReducer.test.ts`, `types/setlist.test.ts`, `types/renditionCodec.contract.test.ts`, `utils/setlistInterchange` test, `services/setlistItemsLogic.test.ts`

**Interfaces:**
- Produces: `ChartOptionsFormState.explicitOff?: Set<string>` (names written as `false`; a name in `enabledToggles` wins). Metadata and both hydration functions gain `initialExplicitOff?: Set<string>`. Modal prop `initialExplicitOff?: Set<string>`.

- [ ] **Step 1: Failing tests.**
  - `buildRenditionPatch({ …, enabledToggles: new Set(['noManualBreaks']), explicitOff: new Set(['hideLyrics', 'noManualBreaks']) }, song).options` equals `{ noManualBreaks: true, hideLyrics: false }`.
  - `resolveItemModalHydration` on an item with `rendition.options = { hideLyrics: false, noIntro: true }` returns `initialExplicitOff` holding `hideLyrics`.
  - Reducer: `UPDATE_RENDITION` with `options: { hideLyrics: false }` stamps `metadata.initialExplicitOff`; an `OPEN_PDF` with no `params` and that metadata builds a rendition whose `options.hideLyrics === false`.
  - Codec: a rendition with `options: { hideLyrics: false, noSectionBreaks: false }` round-trips unchanged through `sharedSong`, `setlistItem`, `historyEntry` and `generateParams`.
  - Interchange: export then import of an item with `hideLyrics: false` keeps the `false`.
  - `encodeSetlistItemPatch` keeps the `false` in `options`.
- [ ] **Step 2: Run, expect FAIL** on the form, hydration and reducer cases; the codec cases may already pass (`extractOptions` keeps `false`), in which case they stay as pins.
- [ ] **Step 3: Implement.** Hydration treats any `false` generically, not only the four names. The modal seeds `explicitOff` from the prop and carries it in `currentForm()`.
- [ ] **Step 4: Run, expect PASS; lint; `tsc -b`. Step 5: Commit** `Web: a chart option set explicitly off is stored and restored (#987)`.

### Task 3.5: "My default" on both rows

**Files:**
- Modify: `frontend/src/components/chartOptionsLogic.ts`, `frontend/src/components/chartLayoutCopy.ts`, `frontend/src/components/ChartOptionsModal.tsx` (the Layout row of Task 2.2; the Hide lyrics block near 569 becomes a Lyrics row)
- Test: `chartOptionsLogic.test.ts`, `ChartOptionsModal.test.tsx`; update every e2e spec that taps "Hide lyrics" in the modal (`git grep -n "Hide lyrics" frontend/e2e`)

**Interfaces:**
- Consumes: `explicitOff` (Task 3.4), context `chartLayout` and `hideLyricsPreference` (Task 3.2).
- Produces:

```ts
export type LayoutChoice = ChartLayout | 'default';
export type LyricsChoice = 'default' | 'show' | 'hide';
type Sets = Pick<ChartOptionsFormState, 'enabledToggles' | 'explicitOff'>;
export function layoutChoiceOf(form: Sets): LayoutChoice;
export function lyricsChoiceOf(form: Sets): LyricsChoice;
export function withLayoutChoice(form: Sets, choice: LayoutChoice): Required<Sets>;
export function withLyricsChoice(form: Sets, choice: LyricsChoice): Required<Sets>;
```

  Copy: `rowLabel: 'Layout'`, `lyricsRowLabel: 'Lyrics'`, `myDefault: (current: string) => \`My default (${current})\``, `lyrics: { show: 'Show', hide: 'Hide' }`.

- [ ] **Step 1: Failing tests.**
  - `withLayoutChoice(empty, 'spacious')` puts all three names in `explicitOff`; `'compact'` puts two in `enabledToggles` and `noSectionBreaks` in `explicitOff`; `'default'` removes the three from both. `layoutChoiceOf` inverts each. Same shape for lyrics.
  - Modal, context at `chartLayout: 'compact'`: the first Layout radio reads `My default (Compact)` and is checked on an untouched chart; picking `Spacious` sends `options` with the three names `false`.
  - Modal, context at `hideLyricsPreference: true`: the Lyrics row reads `My default (Hide)`, `Show`, `Hide`; picking `Show` sends `options.hideLyrics === false`; picking `My default` sends `options` with no `hideLyrics` key.
  - The Lyrics row is absent when `hasLyrics === false`.
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement.** Layout gets a fourth, leading radio; the Hide lyrics `ToggleRow` is replaced by a radiogroup named `Lyrics`.
- [ ] **Step 4: Run, expect PASS; run the touched e2e specs headless on port 5180. Step 5: Commit** `Web: Layout and Lyrics in Chart Options follow "My default" until set (#987)`.

### Task 3.6: Presets set an explicit Show or Hide; a preference never names a preset

**Files:**
- Modify: `frontend/src/components/presetsLogic.ts` (`applyPreset`), `frontend/src/components/ChartOptionsModal.tsx:326-345` (`handlePresetClick`)
- Test: `presetsLogic.test.ts`, `chartOptionsLogic.test.ts`

**Interfaces:**
- Produces: `applyPreset(preset, current: { enabledToggles; choiceValues; explicitOff? }, presets?: WrapperPreset[])` returning the same fields plus `explicitOff: Set<string>`. Twin rule, as `presetChipLabels` defines a twin: another preset with the same `presetChipLabel` whose `options.hideLyrics === true`.

- [ ] **Step 1: Failing tests.**
  - A preset with `options.hideLyrics === true`: result has `hideLyrics` in `enabledToggles`, not in `explicitOff`.
  - A preset without `hideLyrics` that has a No Lyrics twin: result has `hideLyrics` in `explicitOff`.
  - A preset with no twin: `hideLyrics` is in neither set afterwards if it was in neither before.
  - No preset result contains a layout name it did not start with.
  - Review Focus 5: `buildRenditionPatch` for a form with `hideLyrics` in neither set, on a song whose presets include a No Lyrics twin at the form's key and octave, writes no `options.singerPreset` naming the No Lyrics preset, whatever the preference.
- [ ] **Step 2: Run, expect FAIL** on the twin case. **Step 3: Implement**; `handlePresetClick` passes `presets` and stores the returned `explicitOff`.
- [ ] **Step 4: Run, expect PASS. Step 5: Commit** `Web: a preset writes an explicit Show or Hide (#987)`.

### Task 3.7: The setlist PDF cache follows the preference

**Build note (2026-11-19).** The signature keeps the item's own params bytes when the merge has the same content, so a preference that changes nothing for an item leaves its cache key alone. The personal holder is now written in a layout effect, so every passive effect sees the current preference.

**Files:**
- Modify: `frontend/src/components/setlistPrefetch.ts:96-115` (`itemFetchSignature`) and its internal callers, `frontend/src/components/SetlistViewer.tsx:644`, `:741`, `:1089`, `:1348`
- Test: `frontend/src/components/setlistPrefetch.test.ts` (or the file that pins `itemFetchSignature` today), one `SetlistViewer` test

**Interfaces:**
- Consumes: `mergeRenderParams`, `TWO_LEVEL_PARAM_NAMES` (Task 3.1); `getPersonalRenderParams` (`services/api.ts`).
- Produces: `itemFetchSignature(item, instrument, chartVersion?, effectiveKey?, personal?: RenderParams)`. The params slot holds the item's params exactly as today when no two-level name appears in the item's params or in `personal`; otherwise `mergeRenderParams` of the two-level part of `personal` under the item's params, keys sorted, `undefined` when empty.

- [ ] **Step 1: Failing tests.**
  - With `personal` omitted or `{}`, the signature equals the literal string an existing test pins today (offline-pinned blobs keep hitting).
  - With `personal = { noManualBreaks: true, noManualPageBreaks: true }` it differs.
  - An item at explicit Spacious under that preference has the same signature as an untouched item under no preference.
  - `personal = { printNoteNames: true }` leaves the signature unchanged (out of scope here; a note-names change is the known gap in `CLAUDE.md`).
  - Review Focus 2, in `SetlistViewer`: after the context's `chartLayout` changes, a row cached under the old signature is fetched again, by the same path an item's key change takes. Name in the PR body the function that decides a saved-offline row's readiness and confirm it reads the new signature.
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement.** Callers pass `getPersonalRenderParams()`; the `SetlistViewer` fetch effects depend on `chartLayout` and `hideLyricsPreference`.
- [ ] **Step 4:** `git grep -n "renditionToGenerateParams" frontend/src/hooks/useSongViewer.ts` (lines 475, 682, 894, 906, 1314, 1370): for each result that keys a stored PDF without the personal holder, apply the same rule. List in the PR body which keyed something and which did not.
- [ ] **Step 5: Run, expect PASS. Step 6: Commit** `Web: a layout or lyrics preference refetches cached setlist charts (#987)`.

### Task 3.8: A follower gets the leader's layout

**Build note (2026-11-19).** The leader shares the layout its on-screen chart was drawn with and does not re-share on a preference change alone, because an open chart does not re-draw then. This replaces the test bullet "a change of the preference while leading re-shares".

**Files:**
- Modify: `frontend/src/utils/chartLayout.ts`, `frontend/src/services/grooveSyncService.ts` (`SharedSong` near 26, `parseSharedSong` 225, `serializeSharedSong` 522, `serializeSharedSongMerge` 575 and its field table), `frontend/src/types/renditionCodec.ts:102-143` (`SharedSongCtx`, `encodeSharedSong`), `frontend/src/components/PDFViewer.tsx:1003-1044` (both share calls and the `lastShareRef` comparison), `frontend/src/utils/grooveSyncHelpers.ts` (`buildFollowerSongKey` 292, the shared-song equality used by the delivery gate), `frontend/src/components/GrooveSyncFollower.tsx:685-693` and `:771-774`
- Modify: `tests/fixtures/groove-sync-contracts.json` (one case with `layout`)
- Test: `chartLayout.test.ts`, `types/renditionCodec.contract.test.ts`, `services/grooveSyncContract.test.ts`, the `grooveSyncHelpers` test, `PDFViewer.grooveSyncShare.test.tsx`

**Interfaces:**
- Produces:

```ts
// chartLayout.ts
export function resolveLayout(options: RenderParams | undefined, preference: ChartLayout): ChartLayout;  // explicit, else preference
// SharedSong and SharedSongCtx
layout?: ChartLayout;   // top-level like tempoBpm, never inside params; LilyPond sources only
// grooveSyncHelpers.ts
export function followerRenderParams(song: SharedSong): RenderParams | undefined;
```

  `followerRenderParams` is `encodeGenerateRequest(decodeFromSharedSong(song)).params` with, when `song.layout` is set, the three layout names replaced by `layoutToOptions(song.layout)`. The follower's own `mergeRenderParams` then sees an explicit layout and drops its own preference. `hideLyrics` is untouched: absent in the share, the follower's preference applies; `true` or `false` in the share binds.

- [ ] **Step 1: Failing tests.**
  - `resolveLayout(undefined, 'compact')` is `'compact'`; `resolveLayout(layoutToOptions('spacious'), 'compact')` is `'spacious'`.
  - `encodeSharedSong(r, { …, layout: 'compact' })` has `layout: 'compact'` at top level and no layout name added to `params`; `parseSharedSong` of its serialized form returns it; an unknown `layout` string parses as absent.
  - `serializeSharedSongMerge` of a song without `layout` deletes `currentSong.layout` (moving from a LilyPond chart to a BarStock one).
  - `followerRenderParams` for `{ layout: 'spacious', params: undefined }` is the three names `false`; then `mergeRenderParams(extraCompactPersonal, thatResult)` has no layout key. For a song with no `layout` field it returns the params unchanged (Review Focus 3).
  - `mergeRenderParams({ hideLyrics: true }, followerRenderParams(songWithNoHideLyrics))` keeps `hideLyrics: true` (lyrics stay personal).
  - `buildFollowerSongKey` differs between two songs that differ only in `layout`; the delivery-gate equality treats them as different.
  - `decodeFromSharedSong(song)` for a share with `layout: 'compact'` and no layout names in `params` has no layout name in `options` (the follower's history entry stores no layout).
  - `PDFViewer`: leading with the context at `chartLayout: 'compact'` and an untouched chart shares `layout: 'compact'`; a BarStock or PDF source shares none; a change of the preference while leading re-shares.
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement.** The leader passes `layout: resolveLayout(viewRendition.options, chartLayout)` for `standard` and `custom` sources only. `layout` is a rendition-class field in the merge table, so absence clears it. Both follower render calls use `followerRenderParams`.
- [ ] **Step 4: Run, expect PASS; lint; `tsc -b`. Step 5: Commit** `Web: while following, a follower gets the leader's layout (#987)`.

### Task 3.9: Docs, PR, smoke

- [ ] `CLAUDE.md`, the "two chart surfaces, two names" rule, gains the spec's sentence: Layout and Hide lyrics are the two settings on both surfaces; the Settings sheet holds the preference, Chart Options holds the explicit choice, only the explicit choice enters a rendition. Add the Groove Sync exception in one clause.
- [ ] `docs/data-model.md` (profile fields, explicit `false`), `docs/INTERCHANGE_FORMAT.md` (`false` values), `docs/GROOVE_SYNC.md` (`layout` on the share, lyrics personal), `docs/decisions.md` if PR #1003's lines are still unmerged. Mark the design DRAFT 2 with the rulings folded in.
- [ ] Smoke on https://www.musicforge.org, signed in, device bundle at bundle-10 or later:
  1. Settings, Chart Viewing Options, set Layout to Compact. Open **Spring Can Really Hang You Up the Most** from Browse. Pass: three pages, and pages 2 and 3 start with a clef. Fail: no clef at the top of page 2.
  2. In that chart's Chart Options, the Layout row's first choice reads "My default (Compact)". Set Layout to Spacious. Pass: page 2 starts at bar 13.
  3. Two accounts (the two-account rig): the leader at preference Compact opens the same chart from Browse and shares; the follower at preference Spacious follows. Pass: the follower's chart has the leader's page breaks (page 2 at bar 29 in C). The follower stops following and reopens the chart. Pass: Spacious again.
  4. The follower sets Hide lyrics in Settings and follows a chart with lyrics. Pass: no lyrics on the follower, lyrics on the leader.

---

## Phase 4 — Web: the leader is told when pages will not turn together

**Not ruled; under discussion (Nico, 2026-11-18). Do not build from this section yet.** It replaces the earlier draft of this phase (a note on the follower's screen, decided from the leader's transposition).

**Direction Nico proposed.** The leader sets the layout, so the leader is the one to tell. Do not reason about instruments. Each follower reports its own page count for the shared chart; when a follower's count differs from the leader's, flag it to the leader.

**What the code allows today (checked 2026-11-18).**
- The leader's page count is already on the share (`SharedSong.pageCount`).
- A follower may write its own entry under `participants` and nothing else (`firestore.rules`, `onlyOwnParticipantEntry`), and `heartbeat` already re-asserts that entry. A `pageCount` on the follower's own entry needs no rules change.
- The leader's viewer already reads the followers from `participants` (`PDFViewer.tsx:1018-1021`).
- The count must say which chart it is for (the follower's song key), or a count left over from the previous song reads as a mismatch for the seconds it takes the follower's chart to load.

**The one gap.** Equal page counts do not mean equal page breaks. The measured case: Spring Can Really Hang You Up the Most at Compact is three pages in C and three in A flat, with page 2 at bar 29 in C and bar 24 in A flat. A page-count flag stays silent there, and that five-bar drift is the case the note was first ruled for. Comparing where each page starts would catch it, but the page-start bars are computed inside the engraving passes on both sides and are not returned to the viewer today (the device pass keeps them to itself; the server stores a marker, not the bars).

**Also true of a page-count flag.** It fires for any cause, not only layout: a follower who hides lyrics, a bass-clef part that runs longer. That is honest (the turns will miss) and it is the drift the lyrics ruling accepted, so the leader's flag should say how many followers differ, not that something is wrong.

**To rule before this phase is planned.**
1. Flag on page count alone and accept the equal-count blind spot, or also carry page-start bars (more work: the engraver result, the PDF cache metadata and the server response).
2. What the leader sees and where (a count on the followers list, or a line of text), and whether it names Spacious as the fix.
