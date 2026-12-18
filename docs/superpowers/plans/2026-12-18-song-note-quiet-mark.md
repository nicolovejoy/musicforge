# Song Note Quiet Mark Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In both chart viewers (Web), the song note never opens by itself: a quiet mark sits top left whether the toolbar shows or not, a tap opens the full note under it, and the note stays until it is closed, the chart is tapped, or the song changes.

**Architecture:** `SongNoteBadge` keeps its place, its props (minus `ground`) and its mount sites in `PDFViewer.tsx` and `BarstockViewer.tsx`. Its three-stage reducer with an auto-collapse clock (`songNoteBadgeLogic.ts`) becomes a two-stage one (`mark`, `open`) with no clock. The component draws the mark always and the card under it when open, and closes the card on a pointer press outside itself.

**Tech Stack:** React, TypeScript, Tailwind, Vitest (happy-dom), Playwright on Edge (headless).

**Spec:** Nico's ruling of 2026-12-18 (option B of the mocks in `~/.claude/state/musicforge-note-mocks/`, outside the repo). There is no spec file; the ruling is restated in full under Global Constraints, and rulings made from it are provisional.

## Global Constraints

- Web only. iOS is retired: no parity notes, no Swift references added.
- The note never opens by itself: not on load, not on a song change, not when the note's text changes, not when the note editor closes.
- The mark shows whenever the song has a setlist note and the note editor is closed, whether the toolbar shows or not. It stays at `VIEWER_NOTE_BADGE_PLACE` (top left, 16 px below the safe area). The toolbar is unchanged.
- A tap on the mark opens the full note in a card directly under the mark. The card closes on: its own Close button, a second tap on the mark, a pointer press anywhere outside the badge, a song or setlist-item change, a change to the note's text, the note editor opening.
- The mark stays visible while the card is open.
- The badge is read-only. Editing stays in the note panel.
- Colours, the same on both viewers (no `ground` prop): the mark is 30 px round, `VIEWER_PILL_SURFACE` with a 1 px border in the pill's border colour and `VIEWER_PILL_INK`; the card is `VIEWER_MENU_SURFACE`, the same border, `VIEWER_PILL_INK`, `rounded-2xl`, a soft shadow. All three constants are in `frontend/src/utils/viewerToolbarLogic.ts`; use them, do not repeat their values.
- Card size: `width: min(300px, calc(100vw - 2rem))`; the note text scrolls inside it past `BADGE_EXPANDED_MAX_HEIGHT` (220 px). The card's top is 8 px under the mark.
- Accessible names: the mark keeps today's pill label (`badgePillLabel`, renamed `badgeMarkLabel`) and carries `aria-expanded`; the card's Close button is named exactly `Close the note`. No element is named "Chart Options" or "Chart Viewing Options".
- `data-testid="song-note-badge"` stays on the badge's root; `data-badge-stage` is `mark` or `open`.
- Reader-facing strings live in the logic file, not the component.
- No `cd` in Bash: absolute paths, `git -C <worktree>`, `npm --prefix <worktree>/frontend`. One literal command per Bash call, no shell variables, no loops. Never touch port 5173; e2e runs with `PLAYWRIGHT_PORT=5187`.
- Browser tests run headless on Edge. Never `--headed`, `--debug`, `--ui`.
- Gates before every commit: `npm --prefix <worktree>/frontend test`, `npm --prefix <worktree>/frontend run lint`, `npm --prefix <worktree>/frontend run build`. Known failure to ignore on this laptop: `src/hooks/useIncludeStamp.import.test.tsx`.
- Commit subjects start `Web: ` and say what changed for the reader. End every commit message with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. A note that changes while its card is open (the owner edits it): the card closes and the mark stays; it must not reopen by itself.
2. A long note (40 lines): the card scrolls inside 220 px and a drag inside it does not close it or page the chart.
3. A press on the toolbar or on the chart while the card is open closes the card; the press still does what it did before (the viewer's own handlers still see it).
4. A tap on the mark or inside the card does not reach the window (it must not bring the toolbar in).
5. Paging to the next setlist song with the card open: the next song shows its mark closed, with no frame of the previous note.

Each is pinned by a test in Task 1 (1 to 5 in happy-dom) and 3 and 5 again in Task 2 (browser).

---

### Task 1: The two-stage badge (logic, component, unit tests)

**Files:**
- Modify: `frontend/src/services/songNoteBadgeLogic.ts`
- Modify: `frontend/src/services/songNoteBadgeLogic.test.ts`
- Modify: `frontend/src/components/SongNoteBadge.tsx`
- Modify: `frontend/src/components/SongNoteBadge.viewers.test.tsx`
- Modify: `frontend/src/components/songNoteBadgeContrast.test.ts`
- Modify: `frontend/src/components/PDFViewer.tsx` (the badge mount near line 1228: drop `ground`, rewrite the comment)
- Modify: `frontend/src/components/BarstockViewer.tsx` (the badge mount near line 1203: same)
- Modify: `frontend/src/components/BarstockViewer.setlistNote.test.tsx`, `frontend/src/components/BarstockViewer.paged.test.tsx` (only where they assert the old stages or the opened text)
- Modify: `tests/fixtures/gig-notes-contract.json` (delete `badgeAutoCollapseMs` and `_badgeComment`; first grep the repo to confirm only `songNoteBadgeLogic.test.ts` reads them)
- Modify: `frontend/src/styles/rawColorAllowlist.json` only if the lint or its test demands it after the literal `#8A3D1E` classes leave `SongNoteBadge.tsx`

**Interfaces (produced, in `songNoteBadgeLogic.ts`):**

```ts
export type SongNoteBadgeStage = 'mark' | 'open';
export const BADGE_STAGES: readonly SongNoteBadgeStage[];
export type SongNoteBadgeEvent = 'markTapped' | 'closeTapped' | 'pressedOutside';
export const BADGE_EVENTS: readonly SongNoteBadgeEvent[];
export interface SongNoteBadgeState { stage: SongNoteBadgeStage }
export const INITIAL_BADGE_STATE: SongNoteBadgeState; // { stage: 'mark' }
export function reduceBadge(state: SongNoteBadgeState, event: SongNoteBadgeEvent): SongNoteBadgeState;
export function showsNoteCard(state: SongNoteBadgeState): boolean;
export function badgeMarkLabel(content: SongNoteBadgeContent, warned?: boolean): string; // today's badgePillLabel text, unchanged
export const BADGE_CLOSE_LABEL = 'Close the note';
export const BADGE_EXPANDED_MAX_HEIGHT = 220;
export const BADGE_CARD_WIDTH = 'min(300px, calc(100vw - 2rem))';
```

Kept unchanged: `badgeContent`, `EMPTY_BADGE_CONTENT`, `badgeSections`, `isBadgeContentEmpty`, `badgeIdentity`, `badgeTierPhrase`, `badgeSummary`, `badgeTierLabel`, `BadgeSection`, `SongNoteBadgeContent`.

Deleted, with every use: `BADGE_AUTO_COLLAPSE_MS`, `BADGE_CLAMPED_LINE_LIMIT`, `BADGE_STACKED_CLAMPED_LINE_LIMIT`, `shouldArmAutoCollapse`, `showsNoteText`, `showsTwiddle`, `showsZipControl`, `noteLineLimit`, `scrollsNoteText`, `twiddlePointsDown`, `badgeClockKey`, `badgePillLabel`, `hasInteracted`, the stages `clamped`, `expanded`, `pill`, the events `toggleTapped`, `zipTapped`, `autoCollapseElapsed`.

Transitions: `markTapped` toggles `mark` and `open`; `closeTapped` and `pressedOutside` give `mark` from either stage.

`SongNoteBadge` props: `band`, `mine`, `docId`, `gigTargetKey`, `suppressed`, `warned`. `ground` is removed.

- [ ] **Step 1: Rewrite `songNoteBadgeLogic.test.ts` for the new machine (failing).** Keep the describes `identity (what resets the badge)`, `both tiers on the badge (#290)` (minus the clamp-budget case), `identity across both tiers (#290)`, `spoken forms` (with `badgeMarkLabel`). Delete `auto-collapse`, `twiddle / note text`, `zip (collapse to pill)`, `the auto-collapse clock vs the open editor`, and the contract-fixture case. Add:

```ts
describe('opening', () => {
  it('a song opens with the mark alone', () => {
    expect(INITIAL_BADGE_STATE).toEqual({ stage: 'mark' });
    expect(showsNoteCard(INITIAL_BADGE_STATE)).toBe(false);
  });
});
describe('the mark and the card', () => {
  it('a tap on the mark opens the card and a second tap closes it', () => {
    const open = reduceBadge(INITIAL_BADGE_STATE, 'markTapped');
    expect(open.stage).toBe('open');
    expect(showsNoteCard(open)).toBe(true);
    expect(reduceBadge(open, 'markTapped').stage).toBe('mark');
  });
  it('Close and a press outside both close an open card', () => {
    const open = reduceBadge(INITIAL_BADGE_STATE, 'markTapped');
    expect(reduceBadge(open, 'closeTapped').stage).toBe('mark');
    expect(reduceBadge(open, 'pressedOutside').stage).toBe('mark');
  });
  it('nothing but a tap on the mark opens the card', () => {
    for (const event of BADGE_EVENTS) {
      if (event === 'markTapped') continue;
      expect(reduceBadge(INITIAL_BADGE_STATE, event).stage).toBe('mark');
    }
  });
  it('the Close button is named', () => {
    expect(BADGE_CLOSE_LABEL).toBe('Close the note');
  });
});
```

Keep a whole-machine case: every stage reachable, every event total over every stage.

- [ ] **Step 2: Run** `npm --prefix <worktree>/frontend test -- src/services/songNoteBadgeLogic.test.ts`. Expected: FAIL (missing exports).

- [ ] **Step 3: Rewrite `songNoteBadgeLogic.ts`** to the Interfaces block. Rewrite the header comment to describe today's rule in a few lines (the note never opens by itself; ruled 2026-12-18); drop the iOS and v1 to v3 history.

- [ ] **Step 4: Run Step 2's command.** Expected: PASS.

- [ ] **Step 5: Rewrite the badge cases in `SongNoteBadge.viewers.test.tsx` (failing).** The file runs each case in both viewers through its existing `renderViewer` harness; keep the harness, the "renders nothing" cases, the print case and the two "stands down while the note panel is open" cases. Replace the clamped, twiddle, zip and clock cases with:

  - `shows the mark and not the note when the song opens`: `data-badge-stage` is `mark`; the note text `skip the second chorus` is not in the document; the mark button has `aria-expanded="false"`.
  - `the note does not open by itself, however long the song stays up`: fake timers, advance 60 000 ms, stage still `mark`.
  - `a tap on the mark opens the whole note under it, and the mark stays`: click the button matching `/Tap to read it/`; stage `open`; the text is in the document; the mark button is still there with `aria-expanded="true"`.
  - `Close, a second tap on the mark, and a press outside each close the note`: three sub-flows; the outside press is `fireEvent.pointerDown(document.body)`.
  - `a press inside the open note does not close it`: `fireEvent.pointerDown` on the note text; stage stays `open`.
  - `a long note scrolls inside the card`: a 40-line note; the element holding the text has inline `max-height: 220px` and an `overflow-y-auto` class.
  - `a changed note closes the card and does not reopen it`: open, change the seeded band note, rerender; stage `mark`.
  - `paging to another setlist song shows that song's mark, closed`: open, rerender with the next item; stage `mark`, the previous text gone.
  - `a tap on the mark or in the card does not reach the window`: the existing window-listener case, for `click` on the mark and on the card's text.
  - `a press outside still reaches the viewer`: with the card open, a `pointerdown` listener on `window` sees `fireEvent.pointerDown(document.body)`.
  - `after the note panel closes the mark is back, closed`: open the card, open the note panel (badge gone), close the panel; stage `mark`.

- [ ] **Step 6: Run** `npm --prefix <worktree>/frontend test -- src/components/SongNoteBadge.viewers.test.tsx`. Expected: FAIL.

- [ ] **Step 7: Rewrite `SongNoteBadge.tsx`.**
  - Root: `<div data-testid="song-note-badge" data-badge-stage={state.stage} className="relative print:hidden">` with the existing `stopTap` handlers.
  - Mark: a 30 px round `<button type="button" aria-expanded aria-label={badgeMarkLabel(content, warned)}>` with `PiNoteFill` and `NoteWarningMark` when warned; sends `markTapped`.
  - Card (only when `showsNoteCard`): absolutely placed under the mark (`top: calc(100% + 8px)`, `left: 0`), `style={{ width: BADGE_CARD_WIDTH }}`; inside, one scroll region (`overflow-y-auto`, `maxHeight: BADGE_EXPANDED_MAX_HEIGHT`, `aria-label={badgeSummary(content, warned)}`) holding one block per section (label when `showsLabel`, text `whitespace-pre-wrap break-words`, never clamped), the warning mark beside the text when warned, and a Close button (`aria-label={BADGE_CLOSE_LABEL}`, `PiXBold`, top right) sending `closeTapped`. The scroll region is not inside a button.
  - Reset: keep the render-phase identity reset to `INITIAL_BADGE_STATE`; make the same reset when `suppressed` turns true.
  - Outside press: while the card is open, a `pointerdown` listener on `document` in the capture phase sends `pressedOutside` when the event target is not inside the root; it does not stop or prevent the event. Removed when the card closes or the component unmounts.
  - Delete the clock effect and the `ground` prop. Rewrite the header comment to today's behaviour in a few lines.
  - Colours per Global Constraints. Read how `ViewerToolbar.tsx` applies `VIEWER_PILL_INK` and the pill border and do the same.

- [ ] **Step 8: Update both mounts** (`PDFViewer.tsx`, `BarstockViewer.tsx`): remove `ground`, and replace each mount's comment with a short one that is true now (the mark is always there; the card opens on a tap under it; the badge sits one layer under the toolbar, so while the toolbar shows on a phone the pill covers the card's top right corner; under 390 px the mark slips under the pill while the toolbar shows, awaiting a ruling). Do not change the layers (`z-[60]`, `z-20`) or `VIEWER_NOTE_BADGE_PLACE`.

- [ ] **Step 9: Rewrite `songNoteBadgeContrast.test.ts`.** Two cases, both viewers alike: `VIEWER_PILL_INK` against the card (white at 0.95 composited over black, the worst ground) clears `AA_NORMAL`; `VIEWER_PILL_INK` against the mark's surface (white at `VIEWER_PILL_SURFACE_ALPHA` over black) clears the 3:1 glyph floor. Use `contrastRatio` and `parseColor` from `@/utils/contrast`; read how `viewerPillInk.test.ts` composites and reuse its helper if it exports one. If the mark fails 3:1 over black, stop and report: do not change a surface constant.

- [ ] **Step 10: Fix the other unit tests** that assert old stages, labels or opened text (`BarstockViewer.setlistNote.test.tsx`, `BarstockViewer.paged.test.tsx`): where a case read the note's text straight off the badge, it taps the mark first. Delete `badgeAutoCollapseMs` and `_badgeComment` from the fixture.

- [ ] **Step 11: Run all three gates** (test, lint, build). Expected: green except the known laptop failure.

- [ ] **Step 12: Commit.** Subject: `Web: a song's note no longer opens by itself. A quiet mark stays top left in both viewers and a tap opens the full note under it.`

### Task 2: Browser specs, screenshots and the decision line

**Files:**
- Modify: `frontend/e2e/barstock-paged-setlist-note.spec.ts`
- Modify: `frontend/e2e/studio-ground.spec.ts`
- Create: `frontend/e2e/viewer-note-mark.spec.ts`
- Modify: `docs/decisions.md` (one line, appended)
- Modify: any doc under `docs/` that describes the badge opening by itself or collapsing after 3 s (grep `auto-collapse`, `collapses`, `note badge`; `docs/archive.md` lines are left alone)

**Interfaces:**
- Consumes from Task 1: `data-testid="song-note-badge"`, `data-badge-stage` (`mark` | `open`), the mark's accessible name matching `/Tap to read (it|them)/`, the Close button named `Close the note`.

- [ ] **Step 1: Update the two existing specs** to the new behaviour. Wherever one expects the badge to contain the note's text on arrival, it first expects stage `mark`, clicks the mark, then expects the text. The case in `barstock-paged-setlist-note.spec.ts` that waits for the stage to become `pill` within 5 s becomes: the stage is `mark` on arrival and still `mark` after 4 s. The geometry case there (badge under the toolbar on a phone) keeps its meaning for the open card: with the toolbar showing, a point in the pill hits the toolbar and not the badge. `studio-ground.spec.ts` checks computed colours in the mark and in the open card, in place of expanded and collapsed.

- [ ] **Step 2: Write `viewer-note-mark.spec.ts`**, using the same fixture and routes as `barstock-paged-setlist-note.spec.ts` (`frontend/src/e2e/setlistNoteFixture.ts`), for the BarStock viewer and, if the fixture reaches one, the PDF viewer (if it cannot without new fixture work, say so in the report and cover BarStock only):
  - `the mark is there with the toolbar showing and with it gone`: at 820x1180 and 390x844; after the toolbar hides, the mark is still visible and the stage is `mark`.
  - `a tap opens the note under the mark and a tap on the chart closes it`: the card's top is below the mark's bottom, its left edge is the mark's left edge, its right edge is inside the viewport at 390; a click on the chart's centre closes it.
  - `the next setlist song shows its mark closed`: open the card, press ArrowRight, stage `mark`.
  - At 390x844 the mark's right edge is left of the pill's left edge while the toolbar shows.
  - Save four screenshots with `page.screenshot` to `test-results/note-mark/` (`tablet-mark.png`, `tablet-open.png`, `phone-mark.png`, `phone-open.png`).

- [ ] **Step 3: Run** `PLAYWRIGHT_PORT=5187 npm --prefix <worktree>/frontend run test:e2e -- e2e/viewer-note-mark.spec.ts e2e/barstock-paged-setlist-note.spec.ts e2e/studio-ground.spec.ts` (the worktree needs its own `npm ci` first: a symlinked `node_modules` breaks e2e). Expected: PASS. Then grep `frontend/e2e` for `song-note-badge`, `Collapse the note`, `Show the whole note`, `data-badge-stage` and fix any other spec that used the old controls; run those too.

- [ ] **Step 4: Copy the four screenshots** to `/Users/nico/.claude/state/musicforge-note-mark-2026-12-18/` and name that folder in the report.

- [ ] **Step 5: Append to `docs/decisions.md`:**

`- 2026-12-18 (Nico, in session, option B of three mocks): a song's note never opens by itself. A quiet mark stays top left in both viewers whether the toolbar shows or not; a tap opens the full note in a card under it, which stays until it is closed, the chart is tapped or the song changes. The card is near-opaque like a toolbar menu (`VIEWER_MENU_SURFACE`), a second exception to "chrome over a chart stays translucent". Open: under 390 px wide the mark slips about 13 px under the pill while the toolbar shows.`

- [ ] **Step 6: Fix the docs** found by the grep in Files, each to one true sentence.

- [ ] **Step 7: Run the three gates, then commit.** Subject: `Web: browser checks for the song note's quiet mark, and the ruling in docs/decisions.md.`
