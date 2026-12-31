# State management and sync review

Date: 2026-12-31. Read-only review of `frontend/src` at main (`9bae016`). No application code was changed.

## How to read this

- CONFIRMED: the lines named were read and the steps of the scenario traced in code during this review. Nothing was run in a browser, on prod or against a real Drive.
- PLAUSIBLE: the mechanism is in the code, and the step named as "not traced" is the gap.
- Paths are under `frontend/src`. Line numbers are those of main on the date above.
- Pull request 196 (https://github.com/nicolovejoy/musicforge/pull/196) is open, not merged. Main still runs the held copy refresh once per Drive listing and again per mirror sync. Findings say where they assume it merged.
- The brief asked for three classes. A fourth was needed: faults that put the wrong thing on screen or break a live Groove Sync session while stored data stays intact. It sits second.

## Verdict

The approach is sound for this app: contexts for account-wide facts, hooks for one concern each, pure reducers for the three state machines, `useSyncExternalStore` for module-level facts. Nothing found here would be fixed by Redux, Zustand or any store library and not by a smaller change. Do not add one.

What is done well, checked in code:

1. Every Firestore map on the profile is written as a single field path, never a whole-map replace (`services/perSongPrefs.ts:62-72`).
2. Every online setlist item change is a transaction that takes the intent, not a client copy (`services/setlistFirestoreService.ts:374-395`).
3. Async results are tagged with the uid, store or mirror they were asked for; no write under a previous account's database was found.
4. The three reducers return effects as data and the hooks run them once per dispatch.
5. Blob URL ownership is in one place (`hooks/songViewerReducer.ts:503-518`).
6. A new deploy does not reload a page in use: `onNeedReload` is honoured by vite-plugin-pwa 1.3.0 (checked in the published package, `dist/client/build/register.js:39-47`).

The faults are local and of four recurring shapes:

1. An editor or list held in a component is written back whole, with no check that the stored copy moved (drafts, a PDF's contents file, history).
2. One event arrives as two state updates, and a downstream effect keyed on both runs twice (the pull request 196 shape; five more below).
3. A local copy of a fact is reset on song identity, and identity is the title or `songID|title`, so the same song under another rendition is not seen as a change.
4. "Absent from a partial list" is read as "ended" (Groove Sync, setlist slices).

One rule would prevent most of shapes 2 and 4: an async source hands over its result as one state value, complete, tagged with its owner. Not a flag in one `useState` and data in another, and not a list that is still filling.

## Map of state and sync

### Provider order

`main.tsx:89-112`, outermost first: Auth, Storage, RenderSwitch, Mirror, UserProfile, ReaderPublisher, Groups, Setlist, Songwriter, GrooveSync, SongAnnotations, QueryClient, App. `KeptPdfsProvider` is inside App.

### Where state lives

1. Contexts over Firestore listeners
   - Auth: `user`, `loading`, verification flags. One listener.
   - UserProfile: one `held {uid, profile}`; listener on `users/{uid}` with retry; snapshots with equal content keep the old reference.
   - Setlist: `setlists`, `loading`, `subscriptionError`; three queries merged (owned, by group, shared with me), no retry. `useSetlist(id)` holds its own copy per caller.
   - Songwriter: `fsDrafts` (listener, no error callback), `driveDrafts` (listed on every Storage `version` bump).
   - SongAnnotations: listener with retry.
   - RenderSwitch: `renderFlags/{uid}` and `catalogMeta/switches`, both with retry; five boolean contexts.
2. Contexts with no listener
   - Groups: `getDoc` per group, re-run when `profile.groups` changes identity.
   - Storage: Drive connection status through `useSyncExternalStore` over `storage/driveConnection.ts`; `store` (a new object per connect); `version`, one counter bumped by every Drive write.
   - Mirror: one IndexedDB mirror per uid while the render switch is on.
   - KeptPdfs: heads of the PDFs kept on the device.
3. Pure reducers
   - `songViewerReducer.ts`: the open viewer (URL, metadata, rendition, source, setlist position, catalog index). Effects: history, navigate, preferred key, setlist item write, URL revoke, regenerate.
   - `grooveSyncReducer.ts`: sessions list, following target, leading group and lead id, notices.
   - `metronomeReducer.ts`: bpm, time signature, beat levels, feel, play state, the catalog baseline. One instance per viewer.
4. Hooks with their own state
   - `useCatalog`: Drive charts, Drive collections, list error, listed store and uid, kept listing, mirror sync count. Derives `catalog`.
   - `useFirestoreCatalogSource` (a reducer) or `useApiCatalogSource` (a `useState` set): the hosted rows and providers.
   - `useDeviceLibrary`: refs for the running pass; `held` state.
   - `useSongViewer`: the reducer plus 22 refs.
   - `useHistory`: an array mirrored to localStorage per uid.
5. Module-level stores read through `useSyncExternalStore`: service worker status, new version ready, setlist export runs (keyed by uid), note failures (not keyed by uid), the dialog stack, online, viewport.
6. Component state: App about 27 `useState` and 20 `useRef` (modals, toasts, per-uid latches, ref mirrors for long closures; no viewer state). PDFViewer 19 and 26. BarstockViewer 19 and about 25, including its own `viewKey`.
7. React Query: a client is provided; nothing reads or writes through it (see finding D2).

### Sync paths and their triggers

1. Hosted catalog: listeners on `publishedSongs` and `catalogMeta/current`, started per uid. The first snapshot applies at once, later rows after a 2 s debounce; meta providers apply at once, separately.
2. Drive listing: `useCatalog.ts:132-191` lists charts on `[store, version, storageStatus, driveAttempt, mirror, seedMirror]`, then writes the kept listing, runs the release fill, then `syncMirror`, then sets the sync count. `useCatalog.ts:200-218` lists collections in its own effect.
3. Device library: `useDeviceLibrary` runs a Core pass per `hostedRows` identity and Include version, then a form pass, then the held copy refresh; a refresh that wrote calls `mutateDrive`, which bumps `version` (`App.tsx:394-396`, `contexts/StorageContext.tsx:138-143`).
4. Setlists: transaction per item change; whole-array write only as the offline fallback.
5. Profile: `updateDoc` per field.
6. Drafts: whole text, debounced 5 s, to Firestore (`updateDoc`) or Drive (`PATCH`, no precondition, `storage/driveClient.ts:175-181`).
7. Groove Sync leader: each viewer derives one `leaderSong` and calls `shareSong`; `useLeaderWriter` sends a song change at once and coalesces page turns in 100 ms; heartbeat every 60 s. Follower: one listener per group, combined in `subscribeToSessions`.
8. Offline copies: rendered PDFs in Cache Storage `musicforge-pdf-v1`, keyed by a signature that includes the catalog version; uploaded PDFs in the IndexedDB mirror; the Drive listing in the listing database.
9. Service worker: precaches the shell, one runtime rule for the engine. No API or PDF caching in the worker.
10. History: localStorage, written whole on each open.

## Findings

### A. Can lose or corrupt a user's data

**A1. Leaving the Song Forge editor after a failed save discards the unsaved text. CONFIRMED.**
`components/SongwriterView.tsx:545-566` catches the save failure ("Don't block navigation on save failure"); `:574-580` then closes the editor unless the draft was never persisted. The text lives only in the editor (`:415`). For a later failure no notice is shown (`:538-542`).
Scenario: a Drive-backed draft, already saved once. The network drops. Type a verse; autosave fails; the status reads "Unsaved changes". Press Back. The save fails again, the editor closes, the verse is gone, and only the console says so.
Not traced: a Firestore draft offline, where the SDK queues the write and the await may hang instead.

**A2. A draft open in two places: the second save replaces the first, whole. CONFIRMED.**
The editor seeds `content` once (`SongwriterView.tsx:415`) and never re-reads the store. Saves send the whole text: `contexts/SongwriterContext.tsx:144-157`, and for Drive `storage/driveClient.ts:175-181`, a `PATCH` with no revision check.
Scenario: the same draft open on a laptop and a tablet. The laptop adds a verse and autosaves. The tablet still shows the old text; one keystroke there, and five seconds later the verse is overwritten. Firestore drafts keep a version at most once a minute; Drive drafts rely on Drive's own revision history.

**A3. Editing the songs of a PDF with many songs rewrites the contents file from the editor's list. CONFIRMED.**
`services/contentsEditSave.ts:125` passes the editor's `songs`; `storage/driveChartStore.ts:294-301` re-lists the collection but `withEditedEntries` (`storage/chartStore.ts:232-256`) builds the new entries from `songs` alone, and `writeEntries` (`driveChartStore.ts:224-230`) replaces the file.
Scenario: the editor is open on a 10-song PDF in one tab. A second tab or device adds song 11 and saves. The first tab saves: song 11 is gone and any setlist line on its entry id opens nothing.
The single-entry edits re-list first, so their window is one request.

**A4. The offline fallback for a setlist item change is a whole-array write from the cache. CONFIRMED; a documented trade-off.**
`services/setlistFirestoreService.ts:402-409`.
Scenario: the owner's tablet is offline and changes one tempo. The transaction fails as unreachable, and the fallback queues the full cached `items`. Meanwhile the owner's phone adds two songs. On reconnect the queued array replaces them, silently.
Online, the path is transactional and sound.

**A5. Paging to the next song with the metronome panel open writes or deletes that song's stored metronome settings. CONFIRMED. Low impact today.**
`components/Metronome.tsx:931-961`: the save effect treats any change of `state.bpm` as a user edit and takes the song from the current props.
Scenario: setlist song A at 140, panel docked open. Arrow to song B (tempo 100). The viewer's sync sets bpm to 100; one second later the effect runs `setSongMetronomeSettings` for B: a delete if B is at its default, else a value the person never chose.
Second fact, CONFIRMED by grep: nothing reads these settings back into a viewer. `getSongMetronomeSettings` has no caller outside the context and `APPLY_PER_SONG_SETTINGS` has no dispatcher. Only the setlist export reads the field (`components/SetlistViewer.tsx:1789, 1835`). So a saved feel or accent pattern is not restored on reopen. Either wire the read or remove the write.

**A6. A metronome tempo change can land on the next song's setlist item. PLAUSIBLE.**
`components/Metronome.tsx:248-256`: the 250 ms debounce calls the latest `onBpmChange` when it fires, and a song change does not clear it.
Not traced: that a page turn can beat 250 ms in practice.

**A7. History across two tabs is last writer wins. CONFIRMED. Device-local.**
`hooks/useHistory.ts:29-51` loads once per uid; `:55-76` writes that tab's array; there is no `storage` listener in `src`.
Scenario: tab A opens three charts, then tab B opens one. B's write drops A's three rows.

**A8. The held copy refresh overwrites a Drive file with no precondition. CONFIRMED mechanism; narrow.**
`utils/heldCopyRefreshPass.ts:126-132` reads the file, then writes. An edit saved from elsewhere between the two is replaced. The gap is one round trip, longer when the client is retrying a throttled request. It only writes copies that still match the listing, and Drive keeps revisions.

**A9. Removing a PDF with many songs reads the setlist list without checking it is complete. PLAUSIBLE.**
`App.tsx:725, 741` (reported by a review pass; not re-read). With finding B5 in play, the owned setlists can be missing from the list, so no lines are found and they stay as rows that cannot open.

### B. Wrong on screen or a broken live session; stored data intact

**B1. A change to the account's band list during a Groove Sync session ends leading or following. CONFIRMED.**
`contexts/GrooveSyncContext.tsx:340-345, 363-405`: a new set of group ids resubscribes, and the cleanup clears `lastSessionsRef`. `services/grooveSyncService.ts:549-552`: `subscribeToSessions` calls back on each group's first snapshot with only the groups that have answered. `contexts/grooveSyncReducer.ts:281-290, 339-347`: a session absent from the list is ended.
Scenario: a leader in bands A and B is leading in B. They accept an invite to band C mid-rehearsal (or are removed from A). The listeners restart; A answers first with no sessions. `leadingGroupId` goes to null, the writer stops, the marker is cleared (`GrooveSyncContext.tsx:230-236`), and resume does not run again because it was settled when leading began (`:258-263`). The session doc stays; followers sit on the last page until the leader times out. A follower in the same position is put out of the follower view.
No test uses two groups with a real subscription.

**B2. A chart saved for offline is keyed by the catalog version, and the offline fallback only looks under the current version. CONFIRMED path; trigger PLAUSIBLE.**
`components/setlistPrefetch.ts:77-103, 159-178`: the signature includes `core_modified` and the provider's `includeVersion`. `components/SetlistViewer.tsx:1286-1320`: `openLastSaved` varies Layout and Hide lyrics, never the version.
Scenario: Save offline on Monday. An Include push changes `includeVersion`, which is in every standard chart's key. The device takes the new catalog on any online launch. At the gig, offline, every row misses; the fallback finds nothing under the new version; the chart does not open. The saved PDFs are still in the cache. The button does read "Save N missing", if anyone looks before the gig.
Not traced: how often `includeVersion` moves, and that the refreshed catalog is what an offline launch serves.

**B3. Two key changes in flight: the older render can land last, and a failed render is not rolled back. CONFIRMED.**
`hooks/useSongViewer.ts:1539-1591` has no request token; the reducer drops a late render only for another song (`hooks/songViewerReducer.ts:885-888`). The modal orders renders within one instance (`components/ChartOptionsModal.tsx:277-300`), but a floating key tap closes it first (`:338`).
Scenario: chart in F. Tap G (slow). Reopen the chip, tap F (cached). F lands, then G. The page shows G; the key chip, the address, the stored preferred key, the setlist item and the Groove Sync share say F.
Also: `UPDATE_RENDITION` commits the key, the preference and the setlist write before the render. Offline, the chip and followers show the new key over the old chart.

**B4. BarstockViewer keeps its own key and resets it only when `songID|title` changes. CONFIRMED.**
`components/BarstockViewer.tsx:221, 265-284`. No other effect syncs `viewKey` to `initialViewKey`.
Scenario: a setlist holds the same BarStock song twice in a row, in F then in B flat. Paging to the second leaves the chart in F, while a leader's share carries B flat.

**B5. Setlist listeners do not retry, and a failed slice is emptied. CONFIRMED in code; how often it fires is unknown.**
`services/setlistFirestoreService.ts:142-146` and `services/setlistSubscriptionLogic.ts:79-83`. Profile, annotations and the switches use `subscribeWithRetry`; setlists do not.
Scenario: one transient error on the owned query. The person's own setlists leave the list until a reload.
Reported, not re-read: `subscribeToSetlist`, `subscribeToDrafts` and `subscribeToDraftVersions` pass no error callback, so a drafts listener that dies before its first snapshot leaves the Song Forge spinner up.

**B6. A failed leader write recreates a session someone ended. PLAUSIBLE.**
`contexts/useLeaderWriter.ts:94-106`: a failed update clears `written` and queues a create while this device still believes it leads. `updateDoc` fails when the doc is gone, which is right after "End for everyone".
Not traced: whether the SDK delivers the removal before the write rejects. Same root as B1.

**B7. The viewer's position in Browse is an index into an array that is rebuilt. PLAUSIBLE.**
`hooks/songViewerReducer.ts:628`, `hooks/useSongViewer.ts:1642, 1752-1753` (reported; not re-read). Drive or mirror rows landing after the open can shift the index, so "next song" opens the wrong neighbour.

**B8. `listedUid` is never reset, while `driveCharts` is emptied at sign-out. CONFIRMED in code; narrow.**
`hooks/useCatalog.ts:87-88, 139-141` and `storage/keptListingLogic.ts:68-79`.
Scenario: sign out and in again as the same account in one tab, and the Drive token then fails. The source reads `'drive'` with an empty list, so the kept listing is never shown.

**B9. After a deploy, a page that stays open may lose lazily loaded chunks. PLAUSIBLE.**
The new worker takes over at once (`skipWaiting`, `clientsClaim`) and old precache entries are removed; `/assets` is outside the navigate fallback.
Not traced: the chunk split, Workbox's cleanup, whether Vercel still serves old hashes.

### C. Wasted work

The first five are the shape pull request 196 fixes: one event, two updates, a downstream effect run twice.

**C1. The pull request 196 case is still on main.** A Drive listing and the mirror sync that follows it are two updates (`useCatalog.ts:157, 175`), and `useDeviceLibrary.ts:167-170` compares listing and sync count separately. Merging it removes one pass per listing.

**C2. One Drive change is two listings in two effects. CONFIRMED.**
`hooks/useCatalog.ts:132-191` (charts) and `:200-218` (collections) each set state on their own. `catalog` (`:242-246`) is merged twice per `version` bump, and every memo keyed on `catalog` in App and Browse runs twice.

**C3. A held copy refresh that wrote re-lists everything, drafts included. CONFIRMED.**
`hooks/useDeviceLibrary.ts:197` to `App.tsx:394-396` to `contexts/StorageContext.tsx:141`. `version` is one counter for all Drive data, so `contexts/SongwriterContext.tsx:105` re-lists drafts, and `storage/driveChartStore.ts:495-499` downloads every draft's text again, uncached. The same follows any chart rename, save or delete. The new listing then runs another held-copy pass, each with its own telemetry beacon.

**C4. A catalog publish arrives as rows and as providers, separately. CONFIRMED structure; cost PLAUSIBLE.**
`hooks/useFirestoreCatalogSource.ts:87-91` and `:120-125` dispatch on their own, the rows up to 2 s later. `useDeviceLibrary.ts:213` keys a Core pass on `hostedRows` identity and the Include version, so one publish is two passes, each followed by a form pass and a held-copy pass.
Not traced: the claim that the first pass stamps new Cores with the old Include version.

**C5. Drive is listed twice at boot when the mirror arrives after the store. CONFIRMED by dependencies; ordering PLAUSIBLE.**
`mirror` is a dependency of both listing effects (`useCatalog.ts:191, 218`).

**C6. Every profile change reloads the bands. CONFIRMED.**
`contexts/GroupsContext.tsx:115-117` depends on `profile?.groups`, a fresh array on each snapshot with new content (`services/userProfileService.ts:49`).
Scenario: a person in three bands changes a preferred key. Four document reads, `fetching` true then false, a new `groups` array, and both viewers and App render twice more. `SetlistContext` already keys on the sorted ids; Groups does not. Sign-in runs it twice for the same reason.

**C7. The Save offline run lives in component refs but outlives the component. CONFIRMED refs; scenario PLAUSIBLE.**
`components/SetlistViewer.tsx:518, 522, 1655`.
Scenario: start Save offline on a long setlist, leave, return. The new instance shows a stale count while the first run continues; a tap starts a second run over the same charts; blob URLs made by the first run after its unmount are not revoked. Export runs were moved to a module store for this reason (`components/setlistExportRuns.ts`).
Related, CONFIRMED: the status effect (`:1659-1673`) resets to idle and probes the cache each time `expectedCacheEntries` changes identity, which the setlist snapshot, catalog, Drive listing and profile each cause on their own, so the button label can flash on open.

**C8. Smaller, reported by a review pass and not re-read (all PLAUSIBLE).**
- One Reset tap in the metronome sends the time signature at once and the tempo 250 ms later: two rendition updates, two history rows, two setlist writes.
- Every open from Browse writes the profile (`setPreferredKey`), even to clear an entry that is not there.
- The leader's own writes with a server timestamp arrive as two snapshots, so two context changes. Nothing writes in response.
- A token probe after an idle hour sets the Drive status to `'connecting'`, which drops the store and re-lists everything on reconnect.

**C9. The heartbeat interval restarts on every profile snapshot. CONFIRMED dependency; harmless at today's write rate.**
`contexts/GrooveSyncContext.tsx:440` depends on the `profile` object; the interval is 60 s. Key it on `profile.displayName`.

### D. Hard to maintain

**D1. Hooks and contexts that feed each other are not tested together. CONFIRMED by a review pass over the test files; not re-read.**
- `useCatalog` and `useDeviceLibrary`: the App tests mock both; the hook tests feed listing and sync count by hand; e2e turns the held copy refresh off. C1, C3 and C4 sit on this seam. Pull request 196 adds the first joint test.
- The providers: each context test mocks its neighbours. C6 sits on the Profile and Groups seam.
- Groove Sync leader to follower: the leader chain runs over a fake Firestore; every follower test mocks `useGrooveSync`. Nothing uses two groups (B1).
- `useSongViewer` with a real BarstockViewer (B4); the metronome's save effect across a song change (A5, A6); two overlapping rendition updates (B3).

**D2. React Query is provided and unused. CONFIRMED.**
Outside tests, the only uses are the client and provider (`main.tsx:75, 103`) and one `invalidateQueries` for a key nothing queries (`components/ChartOptionsModal.tsx:304`). There is no `useQuery`, `useMutation`, `fetchQuery` or `setQueryData`. So it is not inconsistent with the hand-rolled fetch state; it serves no data. Remove the dependency, the provider, that line and the test wrappers. Do not adopt it instead: the app's data comes from Firestore listeners, Drive listings and IndexedDB, none of which is request-and-cache shaped.

**D3. Tempo has four homes and key has three.**
Tempo: `rendition.tempoBpm`, the metadata baseline, the metronome reducer's `bpm`, and `profile.metronomeSettings`. Three are reconciled by effects (`components/PDFViewer.tsx:545-551`, `BarstockViewer.tsx:727-734`); the fourth is A5. Key: `rendition.concertKey`, `metadata.key`, and BarstockViewer's `viewKey` (B4).

**D4. Song identity in effect keys is the title.**
`PDFViewer.tsx:531, 551`, `BarstockViewer.tsx:723, 734`, `useMetronomePreviewOnOpen.ts:46`, and the tempo patch at `useSongViewer.ts:1863`, which matches by title only. Two charts with one title, or one song under two renditions, are not seen as a change. This is the existing "song identity = title, under review" item; B4 and A5 are its concrete costs.

**D5. Seven ways to open a song, with different guards. Reported; not re-read.**
`openFromCatalog`, `openFromHistory`, `openFromRoute`, `openFromSongwriter`, `openBrowseSong`, `navigateCatalog`, and App's Spin. Only one has a re-entry guard, one an epoch, one a generation counter.

**D6. "Which store or uid is this for" is a separate `useState` per fact in `useCatalog`.**
`listedStore`, `listedUid`, `collectionsSettledStore`, and the tags inside `keptState` and `mirrorSyncState`. B8 is one of them out of step. One state value per listing, `{store, uid, charts, collections, syncedAt}`, would remove C1, C2 and B8 together.

**D7. Two stores are not scoped to the account.** `musicforge-pdf-v1` is never cleared on sign-out, and `services/noteFailures.ts` keys by setlist and item with no uid. Reported; not re-read.

**D8. Provider values for Auth, Groups, Setlist and Songwriter are rebuilt on every provider render.** No cost a person would notice was found: each provider renders only on its own state or on a profile change. Not worth a change by itself; C6 is the part that costs.

## The dependency lint rule

28 suppressions outside tests. None hides a stale read that produces a wrong result today.

1. `components/SongwriterView.tsx:486, 497, 503, 505, 789, 798`: omit the `draft` object; only `draft.id` is read, and it is listed. Harmless.
2. `SongwriterView.tsx:734, 739`: omit `metronome`; the functions called are stable callbacks. Harmless.
3. `components/PDFViewer.tsx:531, 551` and `components/BarstockViewer.tsx:723, 734`: omit `metronome`. No stale read. The key is the title: see D4.
4. `PDFViewer.tsx:594, 629, 641`: read refs, or the value at the moment of rotation or split, by intent. Harmless.
5. `BarstockViewer.tsx:534, 708`: values read in the same render as the trigger. Harmless.
6. `components/chartRendering.tsx:501`: the caller passes its own dependency list; the body reads the DOM. Harmless.
7. `components/GrooveSyncFollower.tsx:265, 312, 1045`: omit the per-snapshot song object; every field read is listed. Harmless.
8. `contexts/GrooveSyncContext.tsx:344`: keyed on the sorted ids on purpose. Harmless; B1 is what happens when the key does change.
9. `hooks/useSongViewer.ts:1863`: not stale; matches by title (D4).
10. `hooks/useAutoHide.ts:116`, `hooks/useMetronomePreviewOnOpen.ts:46`, `hooks/useDialogChrome.ts:104`: mount-only or ref-backed. Harmless.
11. `components/JoinBandModal.tsx:64`: the stale read is real and handled. Opened from a join link before the bands load, the membership check misses, and the "already a member" answer is treated as success.

Items 1 to 10 were traced by review passes; the GrooveSyncContext line and the two PDFViewer metronome effects were re-read here.

## The three changes to make first

1. **Song Forge: Back stays in the editor when the save failed.** `handleBack` returns false whenever `flushSave` failed, as it already does for a draft never saved, with the existing notice. Fixes A1. Size: small, about half a day with a test. A2 is the follow-up and is larger: re-read the draft's modified time before a write and refuse on a mismatch.
2. **Groove Sync: `subscribeToSessions` holds its first callback until every group has answered once or failed.** Fixes B1 and shrinks B6. Size: small, about half a day, with a two-group test over `test/fakeSessionFirestore`.
3. **Merge pull request 196, then make one Drive listing one update.** Charts, collections and the sync result land as one state value tagged with store and uid; drafts get their own counter so a chart write does not download every draft's text. Fixes C1, C2, C3, C5 and B8, and carries the first joint test of `useCatalog` and `useDeviceLibrary`. Size: medium, one to two days.

Next after these, each small: the offline fallback across catalog versions (B2; needs a ruling, since it opens an older engraving), a request token on rendition updates (B3), reset BarstockViewer's key on the rendition as well as the song (B4), `subscribeWithRetry` on the setlist queries (B5), key the bands reload on the sorted ids (C6), remove React Query (D2).

## What was not looked at

1. Nothing was run: no tests, no browser, no prod data, no real Drive. Every scenario is read from code.
2. `firestore.rules`, the backend, and anything outside `frontend/src` except `vite.config.ts` and the published vite-plugin-pwa package.
3. The diff of pull request 196; only its description.
4. Firebase SDK internals: the order of a write rejection against a listener removal (B6), and whether an awaited write hangs offline (A1's Firestore case).
5. Bundle import and export, the print and Book PDF path, the usage dashboard and its listeners, the import dialog, `includeFillLogic`, `renderChart` and its cache, `usePdfPrint`, wake lock internals.
6. SetlistViewer and SetlistManager beyond their write, open and offline paths; GigNote's reseed logic.
7. Render cost was judged by reading, not measured. No profiler was used.
8. The e2e specs.
9. `musicforge-ops/STATE.md` was not in context, so nothing here is checked against work in flight.
