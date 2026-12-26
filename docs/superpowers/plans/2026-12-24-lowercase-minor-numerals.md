# Lowercase Minor Numerals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A personal switch in Chart Viewing Options draws minor, diminished and half-diminished chords with lower-case numerals wherever a BarStock chart shows numerals.

**Architecture:** `chordNumerals.ts` gains an options argument that lower-cases the root numeral by chord quality; `buildPrintChart` passes it through. A new boolean on the user profile feeds the two callers of `buildPrintChart` (the BarStock viewer and the Groove Sync follower) and is set from the Settings sheet.

**Tech Stack:** React 19, TypeScript, Vitest + Testing Library, Firestore profile document.

**Spec:** `docs/superpowers/specs/2026-12-24-lowercase-minor-numerals-design.md`

## Global Constraints

- Web only. Work in the worktree `/Users/nico/src/musicforge/.claude/worktrees/lowercase-minor-numerals`, branch `web/lowercase-minor-numerals`. Never `cd`: absolute paths, `git -C <worktree>`, `npm --prefix <worktree>/frontend`.
- One literal command per Bash call: no shell variables, no loops. Tests run in the foreground.
- Gates before every commit: the focused test files, `npm --prefix <worktree>/frontend run lint` (0 errors; 8 old warnings are known), `npx --prefix <worktree>/frontend tsc -b <worktree>/frontend`.
- Known laptop-only failure to ignore: `frontend/src/hooks/useIncludeStamp.import.test.tsx`.
- With the option absent or false every existing output is byte-identical: no existing test expectation changes.
- The profile field is exactly `barstockLowercaseMinorNumerals`; absent means off.
- The switch label is exactly `Lowercase numerals for minor chords`; the subline is exactly `When a chart shows chords as numerals, minor and diminished chords read iim7 and viidim. Major chords stay uppercase.` Both live in `chartViewingCopy.ts`, not in the component.
- Nothing here enters a `ChartRendition`, a setlist item or a Groove Sync message.
- Commit messages start with `Web:` and end with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. `Cmaj7`, `CM7`, `Cma7` must stay upper case while `Cm7`, `Cmi7`, `Cmin7`, `C-7`, `CmMaj7`, `Cmadd9` go lower case.
2. A lower-case root with an accidental (`♭vii`) must still be split by `splitNumeralRoot`, so the page draws the accidental at the small size.
3. A word that is not a chord (`Coda`, `Fine`, `N.C.`, `%`) is never lower-cased.
4. A signed-out reader or a profile still loading draws upper case.
5. Toggling the switch redraws an open chart without a reload (the memo dependencies include the new value).

---

### Task 1: Lower-case numerals in the numeral logic and the page model

**Files:**
- Modify: `frontend/src/lib/chordNumerals.ts`, `frontend/src/lib/chordNumerals.test.ts`
- Modify: `frontend/src/lib/printChartModel.ts`, `frontend/src/lib/printChartModel.test.ts`

**Interfaces (produces):**
- `export interface NumeralOptions { lowercaseMinor?: boolean }`
- `export function isLowercaseQuality(quality: string): boolean` — the spec's "Which qualities are lower case" rules, on the quality text `prettyChord` returns.
- `numeralChordDisplay(chord: string, key: NumeralKey, opts?: NumeralOptions): ChordParts`
- `chordToNumeral(chord: string, key: NumeralKey, opts?: NumeralOptions): string`
- `splitNumeralRoot(root: string): [string, string] | null` — also accepts an all-lower-case numeral; mixed case stays null.
- `BuildPrintChartOptions.lowercaseMinorNumerals?: boolean`, passed to `numeralChordDisplay` as `{ lowercaseMinor }`.

- [ ] **Step 1: Failing tests in `chordNumerals.test.ts`**

```ts
const C = parseNumeralKey('C')!;
const Am = parseNumeralKey('Am')!;
const low = { lowercaseMinor: true };

it.each([
  ['', false], ['7', false], ['maj7', false], ['Maj7', false], ['M7', false], ['ma7', false], ['ma', false],
  ['sus4', false], ['aug', false], ['+', false], ['add9', false], ['alt', false], ['6', false],
  ['m', true], ['m7', true], ['mi7', true], ['min7', true], ['-7', true], ['mMaj7', true], ['m7♭5', true], ['madd9', true],
  ['dim', true], ['dim7', true], ['o', true], ['o7', true], ['°7', true], ['ø7', true],
])('isLowercaseQuality(%j) is %s', (q, want) => expect(isLowercaseQuality(q)).toBe(want));

it('lower-cases the root of a minor chord and keeps the suffix', () => {
  expect(numeralChordDisplay('Dm7', C, low)).toEqual({ root: 'ii', quality: 'm7', bass: undefined });
  expect(numeralChordDisplay('Bdim', C, low).root).toBe('vii');
  expect(numeralChordDisplay('Bm7b5', C, low)).toEqual({ root: 'vii', quality: 'm7♭5', bass: undefined });
  expect(numeralChordDisplay('Bbm', C, low).root).toBe('♭vii');
  expect(numeralChordDisplay('Am7', Am, low).root).toBe('i');
});
it('keeps other chords upper case', () => {
  expect(numeralChordDisplay('G7', C, low).root).toBe('V');
  expect(numeralChordDisplay('Cmaj7', C, low).root).toBe('I');
  expect(numeralChordDisplay('C7', Am, low).root).toBe('III');
});
it('keeps a slash bass upper case', () => {
  expect(numeralChordDisplay('Dm7/G', C, low)).toEqual({ root: 'ii', quality: 'm7', bass: 'V' });
});
it('is unchanged without the option', () => {
  expect(numeralChordDisplay('Dm7', C).root).toBe('II');
  expect(numeralChordDisplay('Dm7', C, { lowercaseMinor: false }).root).toBe('II');
});
it('never lower-cases a word that is not a chord', () => {
  for (const w of ['Coda', 'Fine', 'N.C.', '%', '/']) expect(numeralChordDisplay(w, C, low)).toEqual(numeralChordDisplay(w, C));
});
it('chordToNumeral follows the option', () => {
  expect(chordToNumeral('Dm7', C, low)).toBe('iim7');
  expect(chordToNumeral('Bbm', C, low)).toBe('bviim');
  expect(chordToNumeral('Dm7/G', C, low)).toBe('iim7/V');
  expect(chordToNumeral('Dm7', C)).toBe('IIm7');
});
it('splitNumeralRoot accepts a lower-case numeral', () => {
  expect(splitNumeralRoot('♭vii')).toEqual(['♭', 'vii']);
  expect(splitNumeralRoot('ii')).toEqual(['', 'ii']);
  expect(splitNumeralRoot('iv')).toEqual(['', 'iv']);
  expect(splitNumeralRoot('Ii')).toBeNull();
  expect(splitNumeralRoot('♭VII')).toEqual(['♭', 'VII']);
});
```

If an expectation here disagrees with what `prettyChord` returns for the same chord without the option (for example how it writes the quality), keep `prettyChord`'s form and say so in the report; the root's case is the only thing this task changes.

- [ ] **Step 2: Run and see them fail** — `npm --prefix <worktree>/frontend test -- src/lib/chordNumerals.test.ts`.
- [ ] **Step 3: Implement in `chordNumerals.ts`.** Amend the file's header comment: the 2026-11-26 line "minor stays a suffix (VIm), never lower case" gains "by default; 2026-12-24: a reader's personal setting draws minor, diminished and half-diminished roots in lower case, suffix kept".
- [ ] **Step 4: Failing test in `printChartModel.test.ts`**: a chart in C with a bar `Dm7 G7`, built with `chordNames: 'numerals', lowercaseMinorNumerals: true`, has cell roots `ii` and `V`; built without `lowercaseMinorNumerals` has `II` and `V`; built with `chordNames: 'letters', lowercaseMinorNumerals: true` has `D` and `G`. Follow the existing numerals tests in that file for how a chart and its cells are read.
- [ ] **Step 5: Implement the pass-through in `printChartModel.ts`.**
- [ ] **Step 6: Gates.** Both test files, lint, tsc.
- [ ] **Step 7: Commit** — `Web: The numeral logic can draw minor and diminished chords in lower case.`

### Task 2: The profile setting, the switch, and the two viewers

**Files:**
- Modify: `frontend/src/types/userProfile.ts` (both interfaces that list `barstockWrittenPitch`)
- Modify: `frontend/src/services/userProfileService.ts` (the read mapping and a new setter beside `setBarstockWrittenPitch`)
- Modify: `frontend/src/contexts/UserProfileContext.tsx`
- Modify: `frontend/src/components/settings/chartViewingCopy.ts`, `frontend/src/components/settings/ChartOptionsSheet.tsx`, `frontend/src/components/settings/ChartOptionsSheet.test.tsx`
- Modify: `frontend/src/components/BarstockViewer.tsx`, `frontend/src/components/GrooveSyncFollower.tsx`
- Modify: `docs/decisions.md` (one line, the file's existing form)
- Tests: wherever the existing `barstockWrittenPitch` service and context tests live; follow them.

**Interfaces:**
- Consumes: `BuildPrintChartOptions.lowercaseMinorNumerals` from Task 1.
- Produces: profile field `barstockLowercaseMinorNumerals?: boolean`; service `setBarstockLowercaseMinorNumerals(uid: string, enabled: boolean): Promise<void>`; context values `lowercaseMinorNumerals: boolean` (`profile?.barstockLowercaseMinorNumerals ?? false`) and `setLowercaseMinorNumerals: (enabled: boolean) => Promise<void>`; copy `CHART_VIEWING_COPY.lowercaseMinorNumerals = { label, subline }` with the exact strings from Global Constraints.

- [ ] **Step 1: Failing tests.**
  - `ChartOptionsSheet.test.tsx`: the sheet shows a switch whose accessible name is `Lowercase numerals for minor chords`, unchecked when the context value is false; clicking it calls `setLowercaseMinorNumerals(true)`; the subline text is on screen. The switch shows for every instrument (unlike the written-pitch row).
  - Service: `setBarstockLowercaseMinorNumerals('u1', true)` updates `users/u1` with `{ barstockLowercaseMinorNumerals: true, updatedAt: <server timestamp> }`, in the same style as the existing `setBarstockWrittenPitch` test if there is one; if there is none, test the read mapping only.
  - Read `BarstockViewer`'s existing tests for how `buildPrintChart` output or its options are observed; add one test that, with the context value true and a chart set to numerals, a `Dm7` in a C chart is drawn `ii`. If no existing test renders chords from `BarstockViewer`, state that in the report and rely on the Task 1 model test plus a tsc-checked pass-through.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** The row goes in the Notation group directly after the written-pitch row, with the same markup as that row (label, subline, `ToggleSwitch` with `ariaLabel` equal to the label), always rendered. In `BarstockViewer.tsx` and `GrooveSyncFollower.tsx` read `lowercaseMinorNumerals` from `useUserProfile()`, pass `lowercaseMinorNumerals` to `buildPrintChart`, and add it to that `useMemo`'s dependency list.
- [ ] **Step 4: `docs/decisions.md`** — one line: 2026-12-24, Nico: lowercase numerals for minor, diminished and half-diminished chords are a personal setting in Chart Viewing Options, default off, suffix kept (iim7); amends the 2026-11-26 uppercase ruling, which stays the default.
- [ ] **Step 5: Gates.** The touched test files, then the full `npm --prefix <worktree>/frontend test`, lint, tsc.
- [ ] **Step 6: Commit** — `Web: Chart Viewing Options has a switch for lowercase numerals on minor chords.`
