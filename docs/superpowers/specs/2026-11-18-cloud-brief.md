# Cloud brief, 2026-11-18

One cloud session acts as controller and runs the lanes below as subagents. Nico is travelling and not available for questions, so every ruling is made here. Where a ruling turns out wrong against the code, the lane decides, carries on, and records the deviation under "Rulings made" in its PR body.

All lanes are **Web** (`frontend/`). Paths and line numbers below were read on main at `fbf45093`. Line numbers move: grep before relying on one. Issue prose is not a fact; where this brief and an issue disagree, this brief was checked against the code and the issue was not.

## Controller

1. `git fetch --unshallow` if the clone is shallow. Read `CLAUDE.md` in full.
2. Dispatch all lanes at once as general-purpose subagents (not forks: a fork cannot spawn a reviewer). Each lane gets its own git worktree and its own branch cut from `origin/main`, named as its section says.
3. When a lane reports done, dispatch one read-only reviewer on its branch. Give the reviewer the diff and the lane's section of this brief, not the lane's own summary. Ask the reviewer to read every mount site of any component whose props changed, and to say whether each new test would fail against the old code. Blocking and Important findings go back to the lane, with a failing test first.
4. Each lane ends in a PR. **No merges.**
5. Watch CI on each PR to green. A red check is the lane's to fix. Known red on laptops only, green on CI: `frontend/src/hooks/useIncludeStamp.import.test.tsx`.
6. Final report: one short paragraph per lane with the PR URL in full, what was built, deviations from this brief, and anything Nico must do.

Rules for every lane:

- Never `cd dir && cmd`. Absolute paths, `git -C`, and `npm --prefix <worktree>/frontend`. One plain command per Bash call inside a worktree.
- Run a real `npm ci` in the worktree's `frontend/` first; a symlinked `node_modules` breaks e2e.
- Gates before opening the PR, all from the worktree's `frontend/`: `npm test` (the whole unit suite), `npm run lint` (CI blocks on it), and the build (`tsc -b` and `vite build`, as `npm run build`). Run any e2e spec the lane adds or touches, headless only: never `--headed`, `--debug`, `--ui` or `PWDEBUG`.
- Each lane that runs Playwright uses its own port, set in its section. Never 5173, and never the port of another lane: a reused port silently tests the other worktree.
- Work test-first. Pure logic goes in a `*Logic.ts` or `*Helpers.ts` file with its test beside it; components stay thin shells (see `frontend/src/components/searchOverlayLogic.ts`).
- Nothing outside `frontend/`. No edit to `CLAUDE.md`, `firestore.rules` or anything under `docs/` except where a lane's section says so.
- Anything found changed inside `lilypond-data` is discarded, never committed.
- No secrets, no prod or staging reads or writes, no deploys. The cloud session has no Google credentials and cannot sign in to the app; do not try.
- Visible strings in these components are inline today. Keep new strings inline beside their neighbours, in the same register: plain, short, no exclamation marks.
- PR titles start with `Web: ` and say what a person now sees. PR bodies are written in Nico's voice (no assistant first person), carry a "Rulings made" section, and end with a "Smoke" section Nico can follow cold: the full URL, the steps in order, and what a pass and a fail look like.
- The iOS app is retired. Do not plan for it or mention it as a platform.

## Lane 1 — "Search the whole catalog" from a setlist carries the typed text (#940)

Branch `web/940-catalog-search-carries-filter`. Playwright port 5181 if an e2e spec is added (none is required).

**What a person sees today.** In a setlist they own, they type in the filter, nothing in the list matches, and they press "Search the whole catalog". The catalog search opens with an empty box, and they type the same text again.

**Wanted.** The catalog search opens with the setlist filter's text in its box, the matches listed at once, and the text still editable. Every other way of opening the search still opens it empty.

**The code as it is.**

- `frontend/src/components/SetlistViewer.tsx`: the prop is `onOpenCatalogSearch?: () => void` (line 185). The filter text is `filterQuery` (line 455), untrimmed. "Add songs" (line 1721) and "Search the whole catalog" (lines 1773 to 1779) both pass the callback straight to `onClick`, so today each call receives a MouseEvent as its first argument.
- `frontend/src/App.tsx`: `searchOpen` state at line 491. `SetlistDetail` is mounted at line 1362 with `onOpenCatalogSearch={() => setSearchOpen(true)}` (line 1377) and hands it to `SetlistViewer` (line 230). The only other opener is the `f` shortcut, `onFind: () => setSearchOpen(true)` (line 950). `SearchOverlay` is mounted once, always, at lines 1580 to 1590.
- `frontend/src/components/SearchOverlay.tsx`: the query is internal state, `useState('')` (line 33). There is no initial-query prop. `handleClose` (lines 36 to 39) clears the query and every exit goes through it. Results come from `filterSongs(catalog, deferredQuery)` and the panel renders whenever `query` is non-empty (line 166), so a query present on open shows its matches without more work. The input is found by its placeholder `Search songs...` (line 137).
- The other mount of `SetlistViewer` is the e2e harness `frontend/src/e2e/SetlistRowLayoutHarness.tsx`, which passes no callback.
- The inline row `Search the catalog for “…”` (`SetlistCatalogResults`, rendered while filtering) is a different control and is not changed.

**Rulings.**

1. The callback's type becomes `(query?: string) => void`. "Search the whole catalog" calls it with `filterQuery.trim()`. "Add songs" calls it with no argument. Both become arrow functions, so a MouseEvent can never arrive as the query.
2. `App.tsx` holds the text to open with beside `searchOpen` and passes it to `SearchOverlay` as a new optional prop. The overlay takes that text as its query when it opens. The `f` shortcut and "Add songs" open it empty, including straight after an opening that carried text.
3. The overlay still clears its query on close. Opening it a second time by `f` after a carried opening shows an empty box.
4. The focus behaviour is unchanged: the input is focused on open and the text is not selected, so typing appends. The caret goes to the end of the text.
5. If the decision of "what query does an opening start with" is more than one line, it goes in `searchOverlayLogic.ts` with a test.

**Tests required.**

- `frontend/src/components/SetlistViewer.filterBar.test.tsx`: the existing empty-state test asserts only that the callback was called once. Add: with `  spring ` typed and no match, pressing "Search the whole catalog" calls the callback with exactly `'spring'`.
- `frontend/src/components/SetlistViewer.addSongs.test.tsx`: pressing "Add songs" calls the callback with no argument (assert the call's arguments are empty, which fails today because a MouseEvent is passed).
- `SearchOverlay`: opened with initial text `spring`, the input holds `spring` and the matching rows show without typing; the input accepts more typing; after a close and a re-open with no initial text, the input is empty. `frontend/src/components/SearchOverlay.setlistFallthrough.test.tsx` shows how the overlay is rendered in a test.
- An App-level check that the `f` shortcut opens the overlay empty after a carried opening, at whatever level it can be tested without signing in. If it cannot be tested below e2e, say so in the PR body and cover the rule in the overlay's own tests.

**Smoke for the PR body** (derive nothing from this; write it for the build as merged). On https://www.musicforge.org, signed in, open a setlist you own, type `zzqx` in "Filter this setlist" (no song title holds it), then clear it and type a word that no song in that setlist has but the catalog does, such as `spring`. Press "Search the whole catalog". Pass: the search opens with `spring` in the box and songs listed under it. Fail: the box is empty. Then close it and press `f`. Pass: the box is empty.

## Lane 2 — Onboarding never replaces an existing profile (#999)

Branch `web/999-onboarding-keeps-profile`. Playwright port 5182 if an e2e spec is added (none is required).

**The defect.** Finishing onboarding writes the whole `users/{uid}` document. When a profile already exists, everything the form does not ask for is lost: the accepted terms version, the email choice, bands, per-song keys, metronome and viewer settings.

**The code as it is.**

- `frontend/src/services/userProfileService.ts`, `createProfile` (lines 71 to 82): `setDoc` with no merge, writing exactly `instrument`, `displayName`, `createdAt`, `updatedAt`. It is the only whole-document write in the file; every other writer is `updateDoc`. It has no direct test.
- One caller: the context wrapper in `frontend/src/contexts/UserProfileContext.tsx` (lines 157 to 160), called from `frontend/src/components/OnboardingModal.tsx` (line 48).
- `frontend/src/App.tsx` shows `OnboardingModal` when there is no profile (lines 1080 to 1082) and also when a profile exists but `instrument` is falsy (lines 1085 to 1087). `instrument` is `getInstrumentById(profile.instrument)` (line 267) against the fixed `INSTRUMENTS` list in `frontend/src/types/catalog.ts` (lines 202 to 218). Both returns come before the consent gate (line 1094).
- So the second case is real, not a load flicker (the spinner at line 1063 covers loading, and a read error keeps the held profile). It happens when the stored instrument id is absent, empty, or not in today's list. A profile with no instrument can exist: the backend's band create and join repair write `users/{uid}` with `set(..., merge=True)` (`band_ops.py`, about lines 123 and 376 to 379), which creates the document if it is missing.
- What a replace loses, beyond the consent fields: `mailingLists`, `groups`, `lastUsedGroupId`, `preferredKeys`, `preferredOctaveOffsets`, `preferredLyricsLanguages`, `metronomeSettings`, `barstockSongPrefs`, `barstockDefaults`, `metronomeAutoStart`, `printNoteNames`, `multiMeasureChords`, `barstockWrittenPitch`, `listenService`, `metronomePreview`, `lastImportedRelease`, `acceptedTermsVersion`.

**Rulings.**

1. Finishing onboarding changes only `instrument`, `displayName` and `updatedAt` on a document that exists. Every other field keeps its value. `createdAt` is set only when the document has none.
2. With no document, the result is what it is today: the four fields.
3. How it is done is the lane's choice (a merge write, or an update when the profile is known to exist), as long as no code path can replace the document and the function cannot be called in a way that does. `firestore.rules` is not edited.
4. When onboarding shows for a profile that exists, the display-name field starts with the profile's display name, if the modal can read it from the context it already uses. The person may change it.
5. The consent gate is not changed. Known and left out, to be stated in the PR body: an account whose profile has already lost `acceptedTermsVersion` meets the gate on every load, because the second accept is a batch with the create-only acceptance record and `firestore.rules` (lines 71 to 90) refuses it (`recordConsent` in `frontend/src/services/consentService.ts`, called at `App.tsx` lines 1099 to 1103). Do not fix it here; describe it.

**Tests required.**

- A direct test of `createProfile` in the style of `frontend/src/services/userProfileService.test.ts` (it mocks the Firestore functions): with a document present, the write cannot replace it and carries no `createdAt`; with none, the four fields are written. Write it first and watch it fail on the present `setDoc`.
- Move the "which screen" decision at `App.tsx` lines 1080 to 1087 into a pure function only if it makes the next test simpler; otherwise leave it.
- An App-level test beside `frontend/src/App.consentGate.test.tsx` (its line 191 covers "no profile: onboarding, not the gate"): a profile with an unknown instrument id shows onboarding, and finishing it calls the profile write for that uid with the chosen instrument. A profile that holds `acceptedTermsVersion` and an unknown instrument does not meet the consent gate after onboarding finishes.
- `frontend/src/components/OnboardingModal.test.tsx` never asserts the submit. Add one test that it does, and one for ruling 4.

**Smoke for the PR body.** This case cannot be reached on a healthy account, so the smoke is the plain path: on https://www.musicforge.org sign in with an account that has never signed in, finish onboarding, pass the consent gate, reload. Pass: the app opens with no onboarding and no gate. Fail: either shows again. Say in the PR body that the existing-profile case is covered by tests only.

## Lane 3 — The Include stamp reads only what it may stamp, and is quiet when it stamps nothing (#959)

Branch `web/959-include-stamp-quiet`. No Playwright.

**The defect.** On an account with the render switch on, a Drive connected and a release held, every page load prints `[import] stamp: full pass, 0 stamped` after reading every Drive-held score, one transaction each.

**The code as it is.** The issue names a file that does not exist: the hook `useIncludeStamp` is in `frontend/src/hooks/useIncludeFill.ts` (line 112).

- The effect (dependencies at line 160) runs a pass when `decideFill` (`frontend/src/utils/includeFillLogic.ts`, lines 69 to 76) returns `stamp`. `planStampPass` (lines 210 to 215) picks `full`, `keys` or `none` from `progress`, which is a `useRef` (line 115), so the first pass after every load is `full`.
- `stampMirror` (lines 146 to 152) with no keys goes through `stampMerges` (lines 129 to 132): `listHeads()`, filtered by `!skip.has(key) && !isReleaseKey(key)`, then `getScore(key)` for each. On IndexedDB that is one transaction and one full body per key (`frontend/src/storage/scoreMirror.ts`, lines 178 to 196).
- A score is stamped only when `scoreAfterStamp` (lines 78 to 80) says so: `form === 'lilypond' && !score.includeVersion`. A head carries `includeVersion` only when the score's is truthy (`headOf`, `scoreMirror.ts` lines 78 to 82; type `MirrorHead` at `frontend/src/storage/scoreMirrorLogic.ts` line 28). A head does not carry `form`.
- The line is printed at `useIncludeFill.ts` line 145 through `stampDoneLine` (`frontend/src/utils/importCrumbLogic.ts`, lines 55 to 58).

**Rulings.**

1. The full pass does not read a score whose head carries any truthy `includeVersion`. The test is "has one", never "equals the current one": the stamp never restamps a stale value, and `frontend/src/hooks/useIncludeFill.test.tsx` (about line 147, `drv:3` stays `'old'`) pins that. This is the same result as today for the same snapshot, since a truthy value on the head means `scoreAfterStamp` would have returned null.
2. Heads with no `includeVersion` are read as today. That includes every BarStock score, since a head cannot tell the form. Do not add `form` to the head in this lane.
3. A pass that stamps nothing prints nothing. A pass that stamps at least one score prints its line as today.
4. The `keys` pass and the release-key skip are unchanged.
5. Before changing the filter, trace this and state the answer in the PR body: a sync rewrites a score to new bytes between `listHeads()` and the read, which drops its `includeVersion` (`filledScore`, `scoreMirrorLogic.ts` lines 54 to 62). Today the read sees the new body and stamps it. After ruling 1 the head read earlier said "stamped", so the full pass skips it. Show from the code whether the later `keys` pass over the sync's fetched keys stamps that score. If it does not, keep ruling 3, drop ruling 1, and say so.

**Tests required.**

- `frontend/src/utils/includeFillLogic.test.ts` (its lines 112 to 122 already count reads with `vi.spyOn(mirror, 'getScore')` on the in-memory mirror): on a full pass, `getScore` is called for a head with no `includeVersion` (LilyPond and BarStock) and not for a head with the current value, nor for one with a stale value, nor for a release key. Write it first and watch it fail.
- `frontend/src/hooks/useIncludeFill.test.tsx` asserts exact `[import] stamp: full pass, 2 stamped` lines: those stay. `frontend/src/hooks/useIncludeStamp.import.test.tsx` asserts `'[import] stamp: full pass, 0 stamped'` at lines 69 and 85: those become assertions that no stamp line is printed. Update `stampDoneLine`'s own tests (`includeFillLogic.test.ts`, about line 243) only if its contract changes.

**Smoke for the PR body.** On https://www.musicforge.org, signed in with an account that has the render switch on, a Drive connected and a release imported, open the browser console and reload. Pass: no line starting `[import] stamp:` appears. Fail: `[import] stamp: full pass, 0 stamped` appears.

## Lane 4 — Browse: a new setlist from the songs shown (#943)

Branch `web/943-setlist-from-browse`. No e2e spec: under `vite --mode e2e` a setlist create would reach real Firestore, so this lane is covered by unit and component tests only.

**Wanted.** On Browse, when the list is narrowed, a button "New setlist from these N songs". It asks for a name, creates a setlist holding the shown songs in the shown order with no key or octave override, and opens it.

**The code as it is.**

- `/browse` is an inline route in `frontend/src/App.tsx` (line 1255): the search box at 1259, the filter and sort row at 1285 to 1306, `SongList` at 1322 to 1327.
- State is in `useSongBrowser` (`frontend/src/hooks/useSongBrowser.ts`): `searchQuery` (line 12), `publicDomainOnly` (line 14, the only filter besides search), `sortMode` (line 17). `allSongs` is the memo at lines 23 to 31, of type `SongSummary[]`.
- **What the screen shows is not `allSongs`.** `frontend/src/components/SongList.tsx` (line 23) renders `dedupeByTitle(songs)` (`frontend/src/utils/browseSearchSubmitLogic.ts`, lines 10 to 12), which collapses rows with the same title. `App.tsx` (lines 719 to 724) already uses it for the same reason.
- There is no helper for "the list is narrowed".
- `createSetlist(name, ownerId, groupId?, extra?)` in `frontend/src/services/setlistFirestoreService.ts` (lines 226 to 255) writes one document and takes `extra.items`. Only `copySetlist` uses that today. The context wrapper (`frontend/src/contexts/SetlistContext.tsx`, lines 120 to 123) does not expose `extra`. `importSetlist` (lines 533 to 571) creates and then updates: two writes.
- An item: `SetlistItem` (`frontend/src/types/setlist.ts`, lines 7 to 45). `buildItem` (`setlistFirestoreService.ts`, lines 49 to 67) builds one from a row pointer; `rowPointerForEntry` (`frontend/src/utils/chartRowPointer.ts`, lines 22 to 24) makes the pointer from a `SongSummary`. "No override" is not an absent rendition: `ChartRendition` (`frontend/src/types/chartRendition.ts`, lines 21 to 36) requires `title`, `concertKey` and `octaveOffset`, and the plain value is `concertKey: ''`, `octaveOffset: 0`, which is what `addItem` ends with through `decodeFromSetlistItem` (lines 89 to 121).
- After a create, `SetlistDetail` trusts a setlist passed in route state and skips the fetch (`App.tsx`, lines 166 to 168), so a stub with `items: []` would open an empty setlist.
- `firestore.rules` puts no limit on `items`. A Firestore document holds 1 MiB.

**Rulings.**

1. The button shows when the search text is not blank or the public-domain filter is on. Sort order alone is not narrowing. It does not show on the whole list.
2. N is the number of rows on screen: `dedupeByTitle(allSongs).length`. The items are built from those rows, in that order.
3. The button does not show when N is 0 or more than 200. For one song the label is "New setlist from this song".
4. It sits in the filter and sort row. Pressing it shows a small name form in place: a text field starting with the search text when there is one, Create (disabled while the name is blank) and Cancel. Escape cancels.
5. The setlist is created in **one write**, through `createSetlist` with `extra.items`, exposed by a new function on the setlist context. `importSetlist` is not used.
6. A pure function in a new `*Logic.ts` file turns `SongSummary[]` into `SetlistItem[]`: each through `rowPointerForEntry` and the same item shape `buildItem` gives, with the plain rendition of the row's title, positions numbered the way `addItem` numbers them (read it; do not guess the base). A row with no `song_id` gives a title-only item, which is valid.
7. After the create, the app goes to `/setlist/<id>` with no setlist in route state, so the setlist is fetched and cannot open empty.
8. A failed create leaves the form open with one plain line saying the setlist was not created, and does not navigate.
9. The new strings go in one small copy module beside `frontend/src/utils/bundleCopy.ts`, not inline.
10. Not built: saved filters, setlists that follow the catalog, any change to `firestore.rules`.

**Tests required.**

- The pure item builder: order kept; `songID` and `chartId` present when the row has them and absent when not; `concertKey` `''` and `octaveOffset` 0; unique item ids; positions as ruled.
- The "show the button" rule as a pure function: blank search and no filter hides it; search text shows it; the filter alone shows it; N of 0 and of 201 hide it; N of 1 gives the singular label.
- The context function calls `createSetlist` once with the items and never calls `updateSetlist` (`frontend/src/services/setlistFirestoreService.copy.test.ts` shows the mocking).
- A component test of the form: the name starts with the search text; Create is disabled on a blank name; a rejected create shows the line and does not navigate.

**Smoke for the PR body.** On https://www.musicforge.org/browse, signed in, type `moon` in "Search songs...". Count the songs shown. Pass: a button reads "New setlist from these N songs" with that count. Press it, keep the name `moon`, press Create. Pass: the setlist `moon` opens holding those songs in the same order, each at its own key. Fail: the count differs, the setlist opens empty, or the order differs. Then clear the search. Pass: the button is gone. Delete the `moon` setlist afterwards.

## What may collide

Lanes 1, 2 and 4 each edit `frontend/src/App.tsx`, in different places. Each PR is cut from `origin/main` and stands alone; the second and third to merge will need a rebase, which is Nico's to do or to ask for.
