# Overnight brief, 2026-12-31: five fixes and one plan

One cloud session runs this as controller. Nobody answers questions overnight: every pick is made below. Where a pick turns out to be impossible, make the smallest choice that keeps the stated outcome, and name it in the pull request body under "Picks to confirm".

This brief lives on the branch `docs/overnight-2026-12-31-brief`, which also carries `docs/superpowers/specs/2026-12-31-state-management-review.md` (the review that lanes 1, 2 and 6 come from). Neither file is on `main`. Read them with `git show origin/docs/overnight-2026-12-31-brief:<path>`.

## Controller

1. Run `git fetch --unshallow origin` (ignore the error if the clone is already complete), then `git fetch origin`.
2. Read the repo's `CLAUDE.md`. Its rules hold for every lane; the ones that bite most are restated under "Rules for every lane".
3. Dispatch lanes 1 to 6 as subagents at once, each in its own git worktree cut from `origin/main`, on the branch named in its section. Give each lane its section, the "Rules for every lane" section and the "Pull request body" section, word for word.
4. When a lane reports its branch finished and green, dispatch one read-only reviewer for that branch. Give the reviewer the diff and the lane's section, not the lane's own summary. A Blocking or Important finding goes back to the lane, which writes a failing test for it first.
5. Open one pull request per lane against `main`. **Never merge, never enable auto-merge.** A merge deploys to production.
6. Leave pull request 201 (the review draft) and every other open branch alone.
7. End with one report: per lane, the pull request URL, what a test now proves, what was not run, the picks to confirm, and anything seen and not fixed. A lane that stopped (see the stop rule) gets its findings in this report in place of a URL.

## Rules for every lane

- **No `cd` in any shell command.** Absolute paths, `git -C <worktree>`, `npm --prefix <worktree>/frontend`.
- Run a real `npm --prefix <worktree>/frontend ci` in the worktree. Do not symlink `node_modules` from another checkout.
- **Failing test first.** Write the test that shows the fault, watch it fail for the stated reason, then fix.
- **Stop rule.** Lanes 1, 2 and 6 come from a review that ran nothing: every finding was read from code. Lanes 3, 4 and 5 come from a headless browser run on production. If the failing test cannot reproduce the fault on `origin/main`, stop: build no fix, and report what you tried and what the code does.
- Pure logic goes in `*Logic.ts` or `*Helpers.ts` with unit tests; components stay thin shells.
- Reader-facing text goes in the copy files (for example `DRAFT_SAVE_COPY` in `frontend/src/components/lazyDraftLogic.ts`), never inline in a component.
- Chrome over a chart stays translucent. Fix a contrast or overlap fault in layout or in the foreground, never by deepening a backdrop.
- The PDF viewer and the chord chart (BarStock) viewer share patterns. A lane that changes one checks the other and says what it found.
- Do not touch `lilypond-data/`, `frontend/src/utils/overlayReconcile.ts`, `firestore.rules`, the backend, or `CLAUDE.md`.
- There is no iOS app. Do not label work "Web" or "Web only".
- Name no tester, no test account and no security gap in a commit, a pull request or a file.
- Gates, all from the lane's worktree, all green before the branch is called finished:
  - `npm --prefix <worktree>/frontend run lint`
  - `npm --prefix <worktree>/frontend test`
  - `node <worktree>/frontend/scripts/lilypond-engine/fetch-engine.mjs`, then `npm --prefix <worktree>/frontend run build`
  - For a lane with an e2e spec: `npx --prefix <worktree>/frontend playwright install chromium` once, then the lane's specs with `CI=1` and the lane's own `PLAYWRIGHT_PORT` (given per lane; two lanes on one port silently test the first worktree). Never headed, never `--debug`, never `--ui`.
- Known failure, not yours: `frontend/src/hooks/useIncludeStamp.import.test.tsx` may fail off CI. Known flakes: one test in `GrooveSyncFollower.test.tsx`; `e2e/setlists-row-overflow.spec.ts:112`. Rerun once before judging; report a second failure.
- Commit messages and pull request titles are one plain sentence that says what changed for the person using the app, like the recent commits on `main`.

## Pull request body

In this order:

1. **What changed**, in two or three sentences.
2. **Picks to confirm**: each choice made that this brief did not make, one line each. "None" if none.
3. **Not run**: always includes a real phone or tablet, WebKit, and a signed-in session on production, plus whatever else the lane skipped.
4. **Seen, not fixed**: anything found on the way.
5. **By-eye steps** for Nico to run after the merge. They stand alone: start with the full URL `https://www.musicforge.org`, name the chart or setlist and the window size, number the steps, and say what pass and what fail look like for each.

## Lane 1: Song Forge, Back stays in the editor when the save failed

Branch `web/songforge-back-after-failed-save`. No e2e port needed unless you add a spec; if you do, `PLAYWRIGHT_PORT=5181`.

**Fault (review finding A1).** `frontend/src/components/SongwriterView.tsx`: `flushSave` (about line 545) catches a failed save and returns as if it had worked ("Don't block navigation on save failure"). `handleBack` (about line 574) then leaves the editor unless the draft was never persisted. For a draft that was saved once before, a later failed save on Back closes the editor and the unsaved text is gone, with no notice.

**Outcome.** Back stays in the editor whenever the flush on Back failed and there is unwritten text, exactly as it already does for a draft that was never saved.

**Picks.**
- `flushSave` tells its caller whether the write failed. `handleBack` resolves `false` when it failed and `touched()` is true.
- The notice on that Back is the existing sentence `DRAFT_SAVE_COPY.firstWriteFailed` ("Could not save the draft. Check your connection and try again."). Its doc comment is widened to cover both cases; no new sentence.
- A failed background autosave stays quiet, as today. Only Back (the button, Escape, browser Back: all go through `handleBack`) gets the new behaviour.
- A retry of Back after the connection returns saves and leaves, with the notice cleared.
- The two other callers of `flushSave` (the preview toggle near line 920 and "view song" near line 931) are not changed. Report what each does with unsaved text after a failed save.
- Report, and do not build: whether a person who stays offline has any way to leave the editor on purpose.

**Not in scope.** Finding A2 (two devices on one draft). The Firestore-draft offline case where the write may hang and never fail: trace it and report; fix nothing there.

**Tests.** Extend `frontend/src/components/SongwriterView.test.ts` or the logic file it covers: persisted draft, edit, save rejects, Back resolves false and the editor stays with the notice; then save resolves, Back resolves true. `frontend/e2e/songforge-browser-back.spec.ts` must still pass (port 5181).

## Lane 2: Groove Sync, the session list waits for every band's first answer

Branch `web/groove-sync-sessions-first-answer`. No e2e.

**Fault (review finding B1).** `subscribeToSessions` in `frontend/src/services/grooveSyncService.ts` (about line 534) calls back on each band's first snapshot with only the bands that have answered so far. `frontend/src/contexts/GrooveSyncContext.tsx` resubscribes when the set of band ids changes (about lines 350 to 405), and `frontend/src/contexts/grooveSyncReducer.ts` ends a session that is absent from the list. So a leader in two bands whose band list changes mid-session can be told "no sessions" by the band that answers first, and stops leading; a follower is put out of the follower view.

**Outcome.** The first callback after a subscribe carries every band's sessions. A change to the band list during a session does not end leading or following.

**Picks.**
- `subscribeToSessions` holds its first callback until every band has delivered one snapshot or failed. After that first callback it behaves as today.
- A band whose listener fails counts as answered with whatever `subscribeToGroupSessions` reports for a failure today. Read that path first and say in the body what it does. If a failed band today never calls back at all, count it as answered with no sessions.
- No timeout. If you find a path where a band neither answers nor fails, report it; add nothing.
- The reducer and the resume logic are not changed.

**Tests.** A two-band test over `frontend/src/test/fakeSessionFirestore.ts`: band A answers empty, band B holds a session; no callback until both have answered, then one callback with B's session. A test at the context level for the scenario: leading in B, the band list changes, A answers first and empty, and the account is still leading. A test that one band failing does not hold the list back for ever.

## Lane 3: chord chart, the ball finishes its bar when the time signature gets shorter

Branch `web/playhead-shorter-time-signature`. `PLAYWRIGHT_PORT=5183`.

**Fault (public issue 198).** In the chord chart viewer, with the metronome playing in 4/4 at 120, changing the time signature to 3/4 moves the ball forward at once (one row on, within 75 to 300 ms). Changing 4/4 to 6/4 does not move it. Likely cause, not checked: the position is kept in beats and divided again by the new bar length.

**Outcome.** On any time signature change while playing, the ball stays on the bar it is on and moves on when that bar ends.

**Where to look.** `frontend/src/utils/barstockPlayhead.ts`, `frontend/src/components/barstockPagedPlayhead.ts`, `frontend/src/components/metronomeReducer.ts` (`SET_TIME_SIGNATURE`), `frontend/src/components/BarstockViewer.tsx`. Pull request 170 treats a time signature change as a restart; read its body for the picks already made and keep them where they do not conflict with the outcome.

**Picks.**
- The rule holds for a shorter and a longer bar alike. Keep the 4/4 to 6/4 case passing.
- The bar in progress ends on the new signature's count if the ball has not yet passed that beat, and at once on the next beat if it has. The ball never moves back and never skips a bar.
- Fix it in the pure playhead logic with a unit test. Change the audio scheduling only if the outcome cannot be had without it, and say so.
- Not in scope, report what each does today: a Groove Sync follower's ball after the leader's change (`frontend/src/utils/grooveSyncLeaderPlayhead.ts`), and the PDF viewer's page follow.

**Tests.** Unit tests for 4/4 to 3/4 in bar two and in bar three, and 4/4 to 6/4. `frontend/e2e/barstock-paged-metronome.spec.ts` and `frontend/e2e/metronome-redesign.spec.ts` still pass.

## Lane 4: a phone in landscape shows the top of a sheet-music page

Branch `web/pdf-viewer-landscape-phone-top`. `PLAYWRIGHT_PORT=5184`.

**Fault (public issue 199).** At 844 x 390 a sheet-music chart (Blue Monk on production) is drawn 410 x 580 with its top at y = -95: the title and first system are off the screen and the page does not scroll. Related, same run: at 1366 x 1024 with the metronome column open the page starts at y = -20 and the toolbar sits over the title.

**Outcome.** At 844 x 390 the top edge of the page is on screen when the chart opens and after a rotation into landscape, and every part of the page can be reached.

**Where to look.** `frontend/src/components/PDFViewer.tsx` and its layout logic files; `frontend/e2e/landscape-split-view.spec.ts` shows how the specs open a chart at a given size.

**Picks.**
- Find why the page is centred or offset above the viewport and fix that. Do not change the page's scale at any size where the top is already on screen.
- If the page is taller than the screen, it is top-aligned and the rest is reached by vertical scroll or drag, whichever the viewer already uses where a page is taller than its area. Page turns by key, pedal and swipe keep working.
- The 1366 x 1024 case is fixed only if it has the same cause. If not, report its cause and leave it.
- Check the chord chart viewer at 844 x 390 and report; fix it only if the cause is the same code.

**Tests.** An e2e spec at 844 x 390: the page's top is at or below y = 0 and its first system is visible; a swipe or key still turns the page. The existing viewer specs still pass; run every spec under `frontend/e2e` whose name holds `pdf`, `viewer`, `landscape` or `page`.

## Lane 5: on a phone the setlist filter bar pins directly under the menu bar

Branch `web/setlist-filter-bar-pin`. `PLAYWRIGHT_PORT=5185`.

**Fault (public issue 200).** At 390 x 844 the menu bar ends at y = 57, and the open setlist's filter bar pins at y = 80 when the list scrolls, so a row shows through the 23 px between them. `STICKY_UNDER_NAV_TOP_CLASS` in `frontend/src/components/topNavLayoutLogic.ts` is a fixed `5rem` plus the safe area; `frontend/src/components/SetlistViewer.tsx` (about line 293) is its only user.

**Outcome.** At every width the pinned filter bar's top edge meets the menu bar's bottom edge: no gap and no overlap.

**Picks.**
- The offset follows the menu bar's real height at each width from one shared source (a per-breakpoint class or a CSS variable defined beside the nav's own height). No measuring in JavaScript unless the nav's height is not fixed per breakpoint; if so, say why.
- The safe-area inset stays in the sum.
- No change to the bar's look, its backdrop or its z-order.

**Tests.** A unit test if the offset gains logic. An e2e spec at 390 x 844, 768 x 1024 and 1280 x 800 with a setlist long enough to scroll: after scrolling, the filter bar's top equals the menu bar's bottom within 1 px. `frontend/e2e/setlists-header.spec.ts`, `setlist-row-layout.spec.ts` and `setlists-row-overflow.spec.ts` still pass.

## Lane 6: a plan, no code: one Drive listing becomes one update

Branch `docs/one-drive-listing-one-update-plan`. Docs only: the pull request changes nothing under `frontend/` or the backend.

**Source.** The review's third recommended change, findings C1, C2, C3, C5 and B8. The review was written before pull request 196 merged; 196 is on `main` now, so C1 is expected to be gone. Check each finding against `origin/main` and mark it CONFIRMED, GONE or CHANGED with file and line.

**Write** `docs/superpowers/plans/2026-12-31-one-drive-listing-one-update.md`:
1. What is true on `main` today, finding by finding.
2. The target shape: charts, collections and the sync result land as one state value tagged with store and uid; drafts get their own counter so a chart write does not download every draft's text again.
3. Steps small enough to be one pull request each, in order, each with its failing test named. The first step carries the first joint test of `useCatalog` and `useDeviceLibrary`.
4. What each step does to the held copy refresh (`frontend/src/utils/heldCopyRefreshPass.ts`, `frontend/src/hooks/useDeviceLibrary.ts`). That refresh is on for every account in production, and a Firestore switch turns it off; the plan says at which step a fault would show and what the person would see.
5. What each step does to the count of `held_copy_refresh` beacons per page load (public issue 193: two or three rows are stored per load today). The issue's open question is one row per load or one per pass; give both and recommend one.
6. Decisions for Nico, numbered, each with a recommendation.
7. Not looked at.

Add one line for the plan to `docs/roadmap.md` only if that file already lists plans; otherwise leave it.
