# Chart library stage 3, part 1: Groove Sync on the chart reference (design and build brief)

2026-10-11. **Web only.** No backend diff, no `firestore.rules` diff, no iOS. Issue #683. Model: `docs/chart-library-model.md` (stage 3, "the other pointers"). Stage 1: `docs/superpowers/specs/2026-10-05-chart-ref-stage-1-design.md`. The rulings below are Nico's, 2026-10-11, in session.

Branch: `feat/groove-sync-chart-ref`. This file is its first commit. The work ends in one PR to `main`, not merged.

## Goal

A Groove Sync session says which chart the leader is on by its reference, not only by its title. Each follower opens their own copy of that chart, from the catalog or from their own Drive. A follower who does not hold it is told so and keeps following. This turns Groove Sync on for every user-held chart: Drive-held BarStock, Drive-held LilyPond and uploaded PDFs.

Done when, on prod: the primary account leads a bundle-imported BarStock chart and an uploaded PDF that the gmail account also holds; the gmail account follows and sees its own copy of each, with key changes and page turns following; an account with no Drive sees "You don't have this chart" and picks up again on the next catalog song.

## What the code does today (surveyed at `58000294`)

- `SharedSong` (`frontend/src/services/grooveSyncService.ts`) carries `title`, `concertKey`, `source`, the rendition fields and the page fields. It has no id.
- A follower resolves by title: `findCatalogSongByTitle` over the merged shelf, then `resolveFollowerChartSource` (`frontend/src/utils/grooveSyncHelpers.ts`) picks native BarStock, a derived chart, or the generate route by title (`frontend/src/components/GrooveSyncFollower.tsx`).
- The capability table (`frontend/src/types/songFormat.ts`) has `grooveSyncShare: false` for the three Drive kinds. Both viewers hide Share and skip the broadcast on that cell; the PDF viewer also gates its page sync on it (#715).
- A leader who steps onto a held-back chart writes nothing, so followers stay on the previous song with no sign that the band moved on.
- A Drive chart has a `chartId` only after it has been in a bundle: stamped at import, or written back to the exporter's file at export (`setChartIdentity`, `frontend/src/utils/bundleExport.ts`). `storedChartToSummary` (`frontend/src/storage/catalogMergeLogic.ts`) puts it on the shelf entry as `chart_id` / `chart_sha256`. Hosted standard songs carry `chart_id` since stage 2.
- The follower renders the leader's page number against its own PDF with no clamp.
- `groove_lead` telemetry sends the song title (`frontend/src/contexts/GrooveSyncContext.tsx`). The follower sends `song_open` and load-failure beacons with the title.
- The compat mirror at `session/current` copies `currentSong` for legacy clients, which resolve by title.
- The web app reloads open tabs on a new build (`skipWaiting` + `clientsClaim`, `frontend/vite.config.ts`), so a stale web follower is not a case to design for.

## Rulings (Nico, 2026-10-11)

1. **Id first, everywhere.** The session's song carries `chartId` and the leader's version (content hash) whenever the leader's chart has them, hosted charts included. A follower resolves an id through the stage 1 resolver on their own shelf, never by title. A song with no id keeps today's title path.
2. **A chart with no id is announced, not skipped.** Every chart the leader opens is broadcast. A user-held chart with no id goes out as title only, marked user-held, and every follower sees "You don't have this chart". Share shows on every chart. No id is minted at share time: nobody else can hold a chart that has never left the leader's Drive. This shows a user-held chart's title to the band, as a shared setlist row already does.
3. **A follower without the chart** keeps the follower view, with the title, the leader's name, "You don't have this chart", and "Get this chart from <publisher>" when there is an id (the setlist row's wording). The metronome still takes the leader's tempo. The next chart they hold opens by itself. There is no "request a copy" action.
4. **Same chart, different version.** The follower's copy opens anyway with a small standing note, "Your copy differs from the leader's". The leader's page is clamped to the follower's own page count. Stale-copy handling proper stays #681.
5. **The legacy mirror** at `session/current` carries no song while the leader is on a user-held chart, so a legacy follower sees no song instead of a wrong one.
6. **Boundary with person-to-person share.** This work matches on chart id only. A follower holding the same bytes with no id does not match. The version is on the wire, so match-by-content can be added later without a format change.
7. **Scope.** Groove Sync only. History, per-song prefs and gig notes moving to the reference are a later stage 3 piece. Telemetry never gets a user-held chart's title. A followed chart the follower holds still lands in their own History, as a tap would.

## Design

### The wire

`currentSong` gains three optional fields, and `source` gains one value:

```
currentSong: {
  ...today's fields,
  source: 'standard' | 'custom' | 'barstock' | 'pdf',  // 'pdf' is new: an uploaded PDF, nothing to transpose
  chartId?: string,   // canonical publisher/song-id of the leader's chart, when its holding has one
  version?: string,   // sha256 of the leader's copy, when its holding has one
  userHeld?: true,    // the leader's copy is in their own Drive: there is no hosted copy to fall back to
}
```

- Never on the wire: the leader's `drv:` song id or Drive file id. A reference says nothing about anyone's shelf.
- `parseSharedSong` reads the new fields tolerantly (non-empty strings, `userHeld === true`, anything else absent). `serializeSharedSong` omits them when absent. `sharedSongEqual` compares them. `SHARED_SONG_FIELD_OWNER` assigns all three to `'rendition'`.
- `encodeSharedSong` takes them through its context argument (`SharedSongCtx`), not through `ChartRendition`: they say which chart, not how it is rendered. `CARRIER_FIELDS` is unchanged.
- **Song identity in a session** is `chartId` + `title` + `userHeld`, from one pure helper. Two catalog rows can share a chart id and differ by title; two different charts can share a title. Every place that asks "is this the same song" uses the helper: the context's same-song merge (`lastSharedTitleRef`), `buildFollowerSongKey`, the follower's banner identity, `detectChanges`.
- `firestore.rules` validates no `currentSong` fields, so no rules change.

### Leader

- The capability table sets `grooveSyncShare: true` for `drive:lilypond`, `drive:barstock` and `drive:pdf`. The column stays, all true, with its comment rewritten. The viewers' gates stay as they are and now pass.
- Each viewer broadcasts its chart's identity with the rendition: `chartId` and `version` from the shelf entry the chart was opened from (`chart_id`, `chart_sha256`), and `userHeld: true` when the holding kind is a Drive kind. The PDF viewer reads them from `PdfMetadata`, which gains `chartId?` and `chartVersion?`, set by the three builders that already have the entry in hand: `buildMetadata` (`frontend/src/components/buildMetadata.ts`), `openUploadedPdfAction` and `openLilypondChartAction` (`frontend/src/hooks/useSongViewer.ts`). The BarStock viewer gets the same two values from the entry it was opened with. One pure helper turns (holding kind, chartId, version) into the three wire fields, so the two viewers cannot drift.
- `source` is `'pdf'` for an uploaded PDF, `'barstock'` for a BarStock chart, `'standard'` otherwise, as today.
- A user-held chart with no `chartId` is broadcast with `userHeld: true` and no id (ruling 2).
- The comments in `PDFViewer.tsx` and `BarstockViewer.tsx` that explain why Drive charts are held back are rewritten to say what happens now.

### Follower

One pure function decides what a follower does with the leader's song. It replaces the inline `findCatalogSongByTitle` + `resolveFollowerChartSource` pair in `GrooveSyncFollower.tsx` and goes through `resolveChart` (`frontend/src/utils/chartHolding.ts`) and the capability table's `opensWith`.

Input: the `SharedSong`, the shelf (the merged catalog), and whether the shelf is ready. Output, one of:

- **pending**: the song is user-held, it is not on the shelf, and the shelf is not ready. Shown as "Checking your library…".
- **not held**: the song is user-held and not on a ready shelf, or it is user-held with no id. Carries the title, and the publisher when there is an id.
- **native**: BarStock text on the shelf, hosted or Drive. Rendered with `ChartPreview` as today; the playhead dot works.
- **derived**: a hosted LilyPond row while the leader is on its derived BarStock chart. Unchanged.
- **generate**: a hosted LilyPond chart through the generate route. Unchanged.
- **render**: a Drive-held LilyPond chart: the follower's own Core text through the render route at the leader's key and octave, for the follower's instrument and clef.
- **drive PDF**: an uploaded PDF read from the follower's own Drive.

Rules:

1. A song with a `chartId` is resolved by chart id on the shelf, never matched by title against the shelf.
2. If the follower holds both a hosted and a Drive copy of the id, the copy in the leader's store wins (Drive when `userHeld`, hosted otherwise).
3. A song with a `chartId`, not user-held, that is not on the shelf (a degraded or empty catalog) still opens through the generate route. That route is keyed by title on the server and has always worked with an empty catalog; a follower must not lose hosted charts because their catalog failed to load.
4. A song with no `chartId` and not user-held takes today's title path, with one tightening: it looks only at hosted entries. A legacy or hosted leader's song must never resolve to the follower's same-titled Drive chart.
5. A held copy **differs** when the follower's copy is a Drive copy, both versions are known, and they are not equal. Unknown is not "differs".

The follower component:

- gets three new props from `App.tsx`: the shelf readiness signal, `renderLilypondChart` and `readUploadedPdf` (the functions `SetlistViewer` already receives from `useSongViewer`). The follower shows a failed read in its own error panel; it must not also raise the app-wide viewer error (`showViewerError`), so those two functions need a way to skip the report (`buildLilypondOpen` already has a `report` flag).
- loads through the existing song-key guard. The key includes the resolution (kind and entry), so a song that goes from pending to held when the Drive list arrives loads without a song change.
- owns and revokes every blob URL it is handed, as it does for the generate path.
- clamps the display page to its own page count (all PDF paths, hosted included).
- shows no key for a `'pdf'` source, in the follower's song box and anywhere else a followed song's key is shown.
- takes the metronome's tempo baseline from the resolved entry, and none when the chart is not held.
- shows the not-held panel and the differs note in the follower's existing chrome style. The differs note stays visible when the controls auto-hide, and stays translucent (CLAUDE.md, "Chrome over a chart stays translucent").
- Strings: "You don't have this chart", "Get this chart from <publisher>", "Your copy differs from the leader's", "Checking your library…". They go in the repo's copy module if one exists (search first), otherwise in a small copy file beside the logic, not inline in JSX.

### Legacy mirror

While the leader's current song is user-held:

- the mirror doc holds `currentSong: null` (on establish, and on a song change);
- a same-song rendition merge, a page sync and a non-null playhead are not mirrored. A dotted `currentSong.*` update must never land on a null `currentSong`, or the mirror gains a partial song;
- a null playhead, heartbeats and stop are mirrored as today.

When the leader moves to a hosted song the mirror gets the full song again. The rule is one pure function of the song, used by `buildMirrorDoc`, `updateSong`, `syncPage` and `updatePlayhead`.

### Telemetry and History

- `groove_lead` omits `songTitle` when the song is user-held. Check that the dashboard panels that read it tolerate a missing title.
- A followed user-held chart sends no `song_open` and no load-failure beacon. The gate is the holding kind's `telemetry` capability, as in `useSongViewer`.
- A followed chart the follower holds writes the History row a tap on that chart writes. If `buildSongViewRecord` cannot be handed the resolved entry without a wider change, record by title as today and list it under follow-ups: History on the reference is the next stage 3 piece.
- A chart the follower does not hold writes no History row.

### Docs in the same PR

- `docs/GROOVE_SYNC.md`: the new fields, the follower resolution, the mirror rule.
- `docs/chart-library-model.md`: stage 3, Groove Sync built.
- The comment on `grooveSyncShare` in `types/songFormat.ts`.
- Not `CLAUDE.md`: the laptop session syncs it at merge.

## Behaviour changes (everything else is identical)

- Share with Band shows on every chart, and a leader on any chart broadcasts it.
- A follower opens their own Drive copy of a BarStock chart, a LilyPond chart or a PDF the leader is on.
- A follower who does not hold the chart sees its title and "You don't have this chart" instead of staying on the previous song.
- A follower whose copy differs sees the standing note.
- A follower's page never runs past their own last page.
- A hosted song with an id is resolved by id, so a same-titled Drive chart on the follower's shelf can no longer be picked.
- A legacy follower on the mirror sees no song while the leader is on a user-held chart.
- Telemetry carries no title for a user-held chart.

## Not in this work

History, per-song prefs and gig notes on the reference. Match by content hash. Minting ids outside bundles. A route to a copy (#555). Stale-copy detection (#681). The older bugs listed in the #715 PR body. Backend, rules, iOS, `lilypond-data`. The shared fixture `tests/fixtures/groove-sync-contracts.json` keeps its existing sections unchanged (the frozen iOS suites read them); new cases live in web tests.

## Testing

Extract-and-test, as the repo does it: pure logic in `*Logic.ts` / `*Helpers.ts`, components thin.

- The follower resolver: table-driven over the reference shapes (id, title only), `userHeld`, shelf ready or not, and all five holding kinds, including both-copies-held and the degraded-catalog hosted fallback.
- The wire: round-trip of the new fields through `serializeSharedSong` / `parseSharedSong`, the merge serializer, `sharedSongEqual`, and tolerant reads of malformed values.
- The song-identity helper and each caller's use of it (same title different id is a song change; same id same title is a rendition edit).
- The mirror rule: every write kind, user-held and hosted.
- The capability table test, and the component tests that pin today's held-back behaviour, rewritten to the new behaviour: `PDFViewer.grooveSyncUploaded.test.tsx`, `BarstockViewer.grooveSyncDriveHeld.test.tsx`, `PDFViewer.grooveSyncShare.test.tsx`, `PDFViewer.driveLilypond.test.tsx`, `GrooveSyncFollower.test.tsx`, `GrooveSyncContext.telemetry.test.tsx`.
- Follower component tests for each new state: pending, not held with and without a publisher, Drive BarStock, render, Drive PDF, differs, page clamp.
- There is no e2e for Groove Sync (the session subscription is off under `IS_E2E`); the e2e suite must stay green.

## Build brief (cloud session)

1. **Plan first.** Write the implementation plan to `docs/superpowers/plans/2026-10-11-groove-sync-chart-ref.md` (use the writing-plans skill if it is available) and commit it before any code. Small tasks, test first, one commit per task.
2. **Build by SDD** if subagents are available: a fresh implementer per task, a reviewer after each. Either way, finish with a whole-branch review against this spec and fix what it finds before opening the PR.
3. **No design questions stall the build.** Every ruling is made above. Where the code forces a choice this file does not cover, take the option closest to the rulings and record it in the PR body under "Decisions made in build". If a premise in this file is wrong, say so in the PR body; do not work around it silently.
4. **Premises to verify before building on them:**
   - the readiness signal `App.tsx` gives the setlist page (`catalogStatus === 'live'`) covers the Drive list having loaded. If it does not, use the signal bundle Export waits on (#697);
   - where the BarStock viewer can read its entry's `chart_id` and `chart_sha256`;
   - what a Drive BarStock entry looks like before its text has loaded (`holdingOf` returns null for it): that case is pending, not "not held".
5. **Environment traps.** The clone is shallow: `git fetch --unshallow` before any history command. Run a real `npm ci` in `frontend/`. Run the gates with the shell's working directory in `frontend/` (`npm --prefix frontend exec` keeps the wrong directory and gives a false-green `tsc`). Before pushing, run vitest once with the `VITE_FIREBASE_*` variables blank: a new import that reaches `src/firebase.ts` un-mocked is green locally and red on CI with `auth/invalid-api-key`.
6. **Gates,** pasted as real numbers in the PR body, all from `frontend/`: `npm test`, `npx tsc -b`, `npm run lint`, `npm run build`, `npm run test:e2e`. Baseline from the #715 PR body: 347 unit files, 5,679 tests; 202 e2e.
7. **Limits.** No production access, no deploys, no backend, no `firestore.rules`, nothing under `MusicForge/`, nothing in `lilypond-data`, no edit to `CLAUDE.md`.
8. **One PR, not merged.** Title `Web: Groove Sync on the chart reference — followers open their own copy (#683)`. Body in the shape of #715: what changes for a user, how, behaviour changes, decisions made in build, gates, not in this PR, follow-ups noticed, smoke. `Closes #683`. PR text reads as Nico's: no assistant first person.

## Smoke (prod, after merge; copy into the PR body)

Three accounts in one band on https://www.musicforge.org: the primary account (Drive connected), the gmail account (second Drive), and the device-path smoke account (no Drive). Before starting, the primary account exports a bundle of one setlist holding a Drive BarStock chart and an uploaded PDF, and the gmail account imports it. Both then reload the app, so each shelf carries the chart ids the export and the import wrote.

1. Primary opens the BarStock chart and taps Share with Band. Gmail joins. **Pass:** gmail sees the chart from its own Drive. **Fail:** "You don't have this chart", an error, or the previous song.
2. Primary changes the key. **Pass:** gmail's chart changes key. **Fail:** it does not.
3. Primary opens the uploaded PDF from the setlist. **Pass:** gmail sees its own copy and no key in the song box. **Fail:** an error, or "Concert: C".
4. Primary turns the page. **Pass:** gmail's page follows. **Fail:** it does not, or it shows a blank page.
5. The device-path smoke account joins while primary is on the PDF. **Pass:** the title, "You don't have this chart" and "Get this chart from" with the publisher. **Fail:** an error, a spinner that never ends, or a different chart.
6. Primary opens a catalog song. **Pass:** gmail and the device-path smoke account both see it. **Fail:** either stays on the previous screen.
7. Primary opens an uploaded PDF that has never been in a bundle. **Pass:** gmail and the device-path smoke account both see its title and "You don't have this chart". **Fail:** they stay on the catalog song.
8. If both Drive accounts can open a Drive-held LilyPond chart: primary leads one. **Pass:** gmail sees its own render in the leader's key for its own instrument. **Fail:** an error or a different chart.
