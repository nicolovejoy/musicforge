# MusicXML import: pickup, push across the bar line, held chord name, placeholder metadata

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A MusicXML lead sheet exported from MuseScore imports as a chord chart a musician reads correctly: no shifted rows from a pickup written as a full bar, an anticipation tied over the bar line shown as a push on the next downbeat, no `%` after a bar of several chords, and no placeholder title or composer.

**Architecture:** Web only. Two fixes sit in the MusicXML reader (`frontend/src/lib/musicXml/musicXmlRead.ts`) and so can never reach the catalog. Two sit in the shared projection (`frontend/src/lib/formProjectionLogic.ts`) behind two new options that only the import turns on; the catalog's chords view keeps today's output byte for byte.

**Tech Stack:** TypeScript, Vitest. No new dependency.

**Spec:** none in the repo. The rulings below were approved by the owner on 2026-12-24 and are the authority for this plan.

## Global Constraints

- Import only. `frontend/src/utils/chordsViewLogic.ts` is not edited, and `formToBarstock(form, { lyrics })` with neither new option returns exactly what it returns today. Measured on 788 catalog charts: turning the two projection rules on for the catalog would change 33 of them; that is a later ruling.
- This repo is public. No real tune, melody, lyric, file name or person's name goes in a test, a fixture, a comment or a commit. Fixtures are synthetic (`musicXmlFixture.ts` says so in its header).
- Pure logic stays in the `lib/` files named here; no component is edited.
- No `cd` in Bash: absolute paths, `git -C <worktree>`, `npm --prefix <worktree>/frontend`.
- Gates before every commit: the task's test files pass (`npm --prefix <worktree>/frontend test -- <file>`), and before the last commit of the plan the whole suite, `npm --prefix <worktree>/frontend run lint` and `npm --prefix <worktree>/frontend run build` (it runs `tsc -b`). Known failure on a laptop, not yours: `src/hooks/useIncludeStamp.import.test.tsx`.
- Commit messages: one sentence starting `Web: `, saying what a person sees, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- `at` and `len` in a form are exact fractions of a whole note as text (`"15/16"`); a fixture chord's `beat` is quarter notes from the bar's start.

## Rulings

1. **Placeholder metadata.** These strings are no title and no composer, compared trimmed and case aside: title `Untitled score`, `Title`; composer `Composer / arranger`, `Composer`. A placeholder in one source falls through to the next source (work-title, movement-title, title credit; composer creator, composer credit). With no title left the existing file-name fallback applies; with no composer left it is empty.
2. **Pickup written as a full bar.** The first bar is read as the pickup (bar 0) when all of these hold: it has no `implicit="yes"`; the part has at least two bars; it has no `<harmony>`; it has at least one sounding note; every sounding note starts at or after the bar's length less one beat (one beat = one `beat-type` unit of the time signature). Bar numbers in import notes then count from the bar after it.
3. **Push across the bar line** (option `pushAcrossBar`). Worked per played bar, in `form.order`, so two passes of one written bar can differ. For a bar `m` (not bar 0) with a next played bar `next` (skipping bar 0):
   - `late` = the chords of `m` with a root, at an offset greater than 0 and at or after `len − beat/2`. Exactly one, or nothing moves.
   - Nothing moves if `m`, as written today, has more slots than beats (its grid was split finer than the beat, so the chord sits on an exact slot).
   - If `next` has chords at offset 0 and any is a different chord, nothing moves (a passing chord stays on the last beat).
   - A late chord that restates the chord sounding just before it in its own bar does not move (`[C@0, C@15/16]`, `[]` stays `| C | % |`). Added during the build, 2026-12-24.
   - Otherwise the chord leaves `m` and is written on `next`'s downbeat as a push (`>Dm7`); a same chord already on that downbeat is dropped.
4. **Held chord name** (option `nameHeldChord`). A bar with no chord, after a chord has sounded, is written `%` today. With the option on, when the bar played just before it was written with more than one chord (tokens other than `/`, `-`, `%`; a `>` is ignored), it is written as the name of that bar's last chord. After a one-chord bar it stays `%`. After a bar that ends on a no chord (`-`) it stays `%` too (added by the final review, 2026-12-24).

## Review Focus

- A late chord that is the only chord of its bar moves out and leaves a bar with no chord: that bar is then written by the existing no-chord rule (and by ruling 4 when on), never as an empty bar.
- The last bar of a first ending pushes onto the repeat's first bar on the second pass only: the first pass's writing of that bar is unchanged.
- A push onto a bar that opens a section: the label still precedes the row and the bar starts with the pushed chord.
- A first bar with notes from beat 1 and no chord (a real intro bar) is still bar 1.
- A file whose only title is a placeholder inside a credit, with no work-title: the title falls back to the file name.

---

### Task 1: Placeholder title and composer are ignored

**Files:**
- Modify: `frontend/src/lib/musicXml/musicXmlRead.ts` (`readTitle`, `readComposer`, `creditOfType`, near lines 146-168)
- Modify if needed: `frontend/src/lib/musicXml/musicXmlFixture.ts` (work-title, movement-title, composer creator and credits, if a test cannot write them today)
- Test: `frontend/src/lib/musicXml/musicXmlRead.test.ts`

**Interfaces:**
- Produces: `readMusicXml` (the file's existing reader entry point; keep its name and result shape) returns `title: null` / `composer: null` where it returned a placeholder. No signature changes.

- [ ] **Step 1: Write the failing tests** in `musicXmlRead.test.ts`, one `describe('placeholder metadata')`:
  - work-title `Untitled score`, no other title source → `title` is `null`.
  - work-title ` untitled SCORE ` → `null` (trim, case aside).
  - work-title `Untitled score`, movement-title `Blue Fixture` → `Blue Fixture`.
  - work-title `Title` → `null`; work-title `Title Track` → `Title Track` (whole string only).
  - composer creator `Composer / arranger` → `composer` is `null`; `Composer` → `null`; `A. Composer` → `A. Composer`.
  - composer creator `Composer / arranger`, composer credit `Pat Fixture` → `Pat Fixture`.
  - title credit `Untitled score` and no work-title → `null` (Review Focus line 5).
- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/lib/musicXml/musicXmlRead.test.ts`; the new cases fail.
- [ ] **Step 3: Implement** two exported constants `PLACEHOLDER_TITLES` and `PLACEHOLDER_COMPOSERS` (lower-case string arrays with the four values of ruling 1) and apply them at each source so a placeholder falls through to the next.
- [ ] **Step 4: Run** the same command; all pass. Also run `src/lib/musicXml/musicXmlOpen.test.ts` and `src/lib/musicXml/musicXmlToBarstock.test.ts`; add one case there that a file titled `Untitled score` converts under the fallback title passed in.
- [ ] **Step 5: Commit.** `Web: A MusicXML file's placeholder title and composer are no longer imported.`

### Task 2: A pickup written as a full bar is read as the pickup

**Files:**
- Modify: `frontend/src/lib/musicXml/musicXmlFixture.ts`
- Modify: `frontend/src/lib/musicXml/musicXmlRead.ts` (the `hasPickup` line, near 283, and the note walk it needs)
- Test: `frontend/src/lib/musicXml/musicXmlRead.test.ts`, `frontend/src/lib/musicXml/musicXmlToBarstock.test.ts`

**Interfaces:**
- Produces, for Tasks 3 and 4, in `musicXmlFixture.ts`:
  - `FixtureChord.beat` accepts any multiple of 0.25. A bar is written in sixteenth notes when one of its chord beats or its `soundFrom` is not a multiple of 0.5, else in eighths exactly as today (existing fixtures must produce the same XML).
  - `FixtureBar.soundFrom?: number` — quarter notes from the bar's start; everything before it in the bar is written as rests (`<note><rest/>…`), everything from it on as notes.
- Produces: with ruling 2 met, the reader numbers the first bar 0 and the rest from 1, exactly as it does for `implicit="yes"`.

- [ ] **Step 1: Write the failing tests.**
  - `musicXmlRead.test.ts`, 4/4, five bars, bar 1 `{ soundFrom: 3.75 }` with no chords, bars 2-5 one chord each → `measures[0].n === 0`, `measures[1].n === 1`.
  - Same with bar 1 `{ soundFrom: 3 }` → bar 0 (exactly one beat before the end counts).
  - Same with bar 1 `{ soundFrom: 2.5 }` → `measures[0].n === 1`.
  - Bar 1 all notes from beat 1, no chords → `n === 1` (Review Focus line 4).
  - Bar 1 `{ soundFrom: 3.75, chords: [{ root: 'C' }] }` → `n === 1`.
  - Bar 1 all rests (`soundFrom: 4`) → `n === 1`.
  - A one-bar file with `soundFrom: 3.75` and no chord is refused with `noChords` before the pickup check (corrected during the build: the case as first written could not be reached).
  - `implicit: true` on bar 1 still gives bar 0 (existing behaviour; keep or add the case).
  - `musicXmlToBarstock.test.ts`: the first file above converts to a body whose first bar line is `| C | F | G | C |` (bars 2-5), with no `| - |` row before it.
- [ ] **Step 2: Run** the two test files; the new cases fail.
- [ ] **Step 3: Extend the fixture**, then implement the check in the reader. The reader already tracks divisions per quarter and the bar length; a `<chord/>` note starts where the note before it started, `<backup>` and `<forward>` move the position, and a grace note has no duration.
- [ ] **Step 4: Run** every file under `src/lib/musicXml/` (`npm --prefix <worktree>/frontend test -- src/lib/musicXml`); all pass, the existing fixtures unchanged.
- [ ] **Step 5: Commit.** `Web: A MusicXML pickup written as a full bar of rests no longer shifts every row of the imported chart.`

### Task 3: A chord tied over the bar line is written as a push on the next downbeat (option)

**Files:**
- Modify: `frontend/src/lib/formProjectionLogic.ts`
- Test: `frontend/src/lib/formProjectionLogic.test.ts`

**Interfaces:**
- Produces: `export interface FormProjectionOptions { lyrics: boolean; pushAcrossBar?: boolean; nameHeldChord?: boolean }`. This task implements `pushAcrossBar`; `nameHeldChord` is declared and ignored until Task 4. Both default to off.

- [ ] **Step 1: Write the failing tests** in a `describe('pushAcrossBar')`, forms built with the test file's existing helper, time 4/4, each asserted on the bar lines of `formToBarstock(form, { lyrics: false, pushAcrossBar: true })`:
  - Bars 1-2: `[C@0, Am7@7/16, Dm7@15/16]`, `[G@1/2]` → `| C / >Am7 / | >Dm7 / G / |`.
  - Same form with the option off → `| C / >Am7 Dm7 | / / G / |` (today's output; pins the default).
  - Same chord on the downbeat: `[C@0, G@7/16, C@15/16]`, `[C@0]` → `| C / >G / | >C |`.
  - Different chord on the downbeat: `[C@0, E@15/16]`, `[F@0]` → unchanged from the option-off output.
  - No chord in the next bar: `[C@0, E@7/8]`, `[]` → `| C | >E |`.
  - Two late chords `[C@0, D@7/8, E@15/16]`, `[]` → unchanged from option-off.
  - A bar split finer than the beat (five chords in 4/4 that today need eighth slots, the last at 7/8) → unchanged from option-off.
  - Only chord of its bar is late: `[C@0]`, `[E@15/16]`, `[]` → the second bar is `%`, the third `>E` (Review Focus line 1).
  - Repeat with endings, order `[1,2,3, 1,2,4]`, bar 3 `[G@0, C@15/16]`, bar 1 `[C@0, Am@1/2]`: the first writing of bar 1 is `C Am`; its second writing starts `>C` (Review Focus line 2).
  - A section label on the next bar: the `[B]` line precedes a row that starts `>Dm7` (Review Focus line 3).
  - The last played bar has a late chord and no next bar → unchanged.
  - A no-chord (`root: null`) at 15/16 never moves.
- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/lib/formProjectionLogic.test.ts`; the new cases fail, every existing case passes.
- [ ] **Step 3: Implement** ruling 3 in `formToBarstock` as a pass over the played bars before they are placed, working on per-occurrence copies so `form.measures` is never mutated. The pushed chord reaches `placeBar` as a `>`-led token on slot 0; the existing "restates the chord sounding before" check compares names with the `>` ignored. Do not widen `FormHarmony` in `coreForm.ts`.
- [ ] **Step 4: Run** the test file and `src/utils/chordsViewLogic.test.ts`; all pass.
- [ ] **Step 5: Commit.** `Web: The chart projection can write a chord tied over the bar line as a push on the next downbeat (off by default).`

### Task 4: The held chord is named after a bar of several chords, and the import turns both options on

**Files:**
- Modify: `frontend/src/lib/formProjectionLogic.ts`
- Modify: `frontend/src/lib/musicXml/musicXmlToBarstock.ts` (the `formToBarstock(coreForm, { lyrics: true })` call, near line 270)
- Modify: `docs/song-formats.md` (the `%` sentence under "Bar lines" and the `%` row of the syntax table)
- Test: `frontend/src/lib/formProjectionLogic.test.ts`, `frontend/src/lib/musicXml/musicXmlToBarstock.test.ts`

**Interfaces:**
- Consumes: `FormProjectionOptions.nameHeldChord` from Task 3; the fixture's sixteenth beats and `soundFrom` from Task 2.

- [ ] **Step 1: Write the failing tests.**
  - `formProjectionLogic.test.ts`, `describe('nameHeldChord')`, option on: `[C@0, Am@1/2]`, `[]` → `| C Am | Am |`; then a third empty bar → `| C Am | Am | % |`; `[C@0]`, `[]` → `| C | % |`; `[C@0, G@3/4]`, `[]` → `| C / / G | G |`; option off → `| C Am | % |`.
  - `musicXmlToBarstock.test.ts`, one end-to-end synthetic file, 4/4: bar 1 `{ soundFrom: 3.75 }`; a forward repeat on bar 2; bars 2-7 chords at beats 0 and 2: `C Am`, `Dm G`, `C Am`, `Dm G7`, `C7 C7#5` (kind as the fixture spells an augmented seventh), `F Fm6`; first ending bars 8-9: bar 8 `C@0, Am7@1.75, Dm7@3.75`, bar 9 `G@2`, backward repeat; second ending bars 10-11: bar 10 `C@0, G@1.75, C@3.75`, bar 11 no chord. The converted body's bar lines are exactly:

```
| C Am | Dm G | C Am | Dm G7 |
| C7 C7#5 | F Fm6 | C / >Am7 / | >Dm7 / G / |
| C Am | Dm G | C Am | Dm G7 |
| C7 C7#5 | F Fm6 | C / >G / | >C |
```

- [ ] **Step 2: Run** both test files; the new cases fail.
- [ ] **Step 3: Implement** ruling 4 in `placeBar`'s no-chord branch (it needs the slots of the bar played just before), pass `{ lyrics: true, pushAcrossBar: true, nameHeldChord: true }` from `musicXmlToBarstock.ts`, and reword the two `%` lines in `docs/song-formats.md` to: `%` repeats the chord sounding at the end of the bar before; an imported chart names that chord instead when the bar before has several chords.
- [ ] **Step 4: Run** the whole suite, lint and build (Global Constraints); all pass apart from the named known failure.
- [ ] **Step 5: Commit.** `Web: An imported MusicXML chart shows an anticipation as a push on the next bar and names a held chord after a bar of several chords.`
