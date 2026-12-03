# Device library, Phase 3: the render switch defaults on, with a one-time notice

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status (2026-11-23):** Tasks 1 to 4 are merged (#1047 to #1050, #1061). Task 5 has run, with one gap: Eric's oldest iPad passed the soak and the fill with his own account (#1072), but his no-Drive account was off the switch at the time, so that fill ran as the server path; its next open is the fresh-account smoke. Task 6 is merged (#1071, 2026-11-23), ahead of the walkthrough and of the seven-account gate by Nico's ruling (`docs/decisions.md` 2026-11-23); its post-merge smokes are still owed. Task 7 is the records PR (#1075). Tasks 1 to 4 and 6 are **Web**. Task 5 is **Both** with no code: device checks on the Web app, one prod write through the Backend's admin route and two Firestore console steps, all run by Nico. Task 7 is Docs. There is no **Backend** task that builds anything: the section "Why there is no Backend task" says what was read to conclude that.

**Goal:** every signed-in person draws Eric's charts on their own device with no Google Drive and no per-person switch-on. The first time, one notice says so. A person with no Drive is not asked to connect it on load.

**Spec:** `docs/superpowers/specs/2026-11-14-device-library-for-everyone-design.md`, sections 6 and 7. Rulings: `docs/decisions.md` 2026-11-14 (two lines), 2026-11-15, 2026-11-16 (in `CLAUDE.md`, "Rulings in force") and 2026-11-21 (the allowlist line, part 2).

**Read at:** main `91f13e90`, 2026-11-21. Every path and line below was read in the code at that commit, except Task 1 and "The offer rule", which were rewritten against main `0a4f8388` (after the allowlist lane merged). Line numbers move: grep before relying on one.

**Ruled 2026-11-21 (Nico, on PR #1040):** all eight questions at the end of this file are answered, and the tasks are rewritten to the answers. Question 3 went further than its recommendation: nothing about Eric's releases is offered on load. Chrome on iPad passed a 300-chart soak the same day. The section "Rulings on the eight questions" holds each answer.

## Before this plan starts

1. **The Drive allowlist is off.** Done: merged 2026-11-21 (#1041). The sections "How the switch is decided today" to "The way back" still describe main as it was before that lane and say "after the allowlist lane" where it changed things; Task 1 and "The offer rule" describe main after it.
2. **The walkthrough with real users has happened** (`CLAUDE.md`, Next, item 4: "after the allowlist, a walkthrough with real users. Device library Phase 3 after").
3. `docs/roadmap.md` lines 98 to 101 name three more conditions: the seven accounts on the switch have run it for the length of the launch work, Chrome on iPad is settled (it is: 300 of 300 on 2026-11-21, Chrome 158, iPadOS 26.7.1), and Android has been seen working on a tester's tablet. Task 5 carries the last.

Tasks 1 to 4 change nothing for an account off the switch and can be built before these three are met. Task 6, the flip, waits for all of them and for Task 5.

## How the switch is decided today

### Per account

- The doc is `renderFlags/<uid>`, field `renderOnDevice`. `frontend/src/contexts/RenderSwitchProvider.tsx` line 94 listens to it and reads `snap.data()?.renderOnDevice === true`. A missing doc, a missing field or any value but the literal `true` is off.
- Only the backend writes it. `POST /api/v2/admin/render-on-device` (`app.py` lines 1006 to 1044) takes `{uid, on}`, refuses a caller outside `DASHBOARD_UIDS` (line 1013), refuses an `on` that is not a boolean (line 1020), and writes `{renderOnDevice: on, setBy, setAt}` with an `auditLog` row in one batch (lines 1031 to 1041). The caller is `tools/set_render_switch.py` (dry run by default; `--apply` needs the admin's ID token in `MF_ID_TOKEN`; its default backend is `https://musicforge.fly.dev`, line 30).
- The rules let the owner read the doc and nobody write it from a client (`firestore.rules` lines 64 to 67).
- If no value has arrived two seconds after the listener starts (`GLOBAL_SWITCH_WAIT_MS`, `frontend/src/contexts/globalSwitchLogic.ts` line 8), the flag gives up and settles as off, with one console line (`RenderSwitchProvider.tsx` lines 79 to 88; `ownFlagGiveUpLine`, `globalSwitchLogic.ts` lines 72 to 74). A value that arrives later takes over. Two comments already say this value flips when the default does (`RenderSwitchProvider.tsx` lines 68 to 70, `globalSwitchLogic.ts` lines 61 to 63).
- A first snapshot may come from the device's Firestore cache: the app runs with `persistentLocalCache` (`frontend/src/firebase.ts` lines 77 to 82).

### For everyone

- The doc is `catalogMeta/switches` (`GLOBAL_SWITCHES_PATH`, `globalSwitchLogic.ts` line 2), fields `renderOnDevice` and `deviceLibrary`. `globalSwitchesFromDoc` (lines 22 to 29) reads each as `!== false`: only the literal `false` is off, and a missing doc is on.
- `RenderSwitchProvider.tsx` lines 127 to 149 listen to it. A listener error before any value reads as on (lines 144 to 147), and so does two seconds of silence (lines 119 to 122).
- The rules let any signed-in person read `catalogMeta/*` and nobody write it from a client (`firestore.rules` lines 373 to 376). It is edited by hand in the Firebase console.

### How the two combine

`resolveSwitches` (`globalSwitchLogic.ts` lines 56 to 69):

- Signed out: render on device is off and settled (line 59).
- `known` is true once the own flag has a value or gave up, and the global doc has a value or failed (line 60).
- `renderOnDevice` is `known && own === true && effective.renderOnDevice` (line 65).
- `deviceLibrary` follows the global doc alone (line 66).

The provider hands the three values to three contexts (`RenderSwitchProvider.tsx` lines 177 to 181), read through `useRenderSwitch`, `useRenderSwitchKnown` and `useDeviceLibrarySwitch` (`frontend/src/contexts/RenderSwitchContext.tsx` lines 26, 40 and 52). It is mounted once, in `frontend/src/main.tsx` line 93, above the mirror provider (line 94) and the profile provider (line 95).

In e2e there is no Firestore: render on device is on only when a spec sets `localStorage['e2e-force-render-switch'] = 'on'` (`RenderSwitchProvider.tsx` lines 167 to 168; `frontend/src/e2e/seam.ts` lines 52 to 59). Four specs do: `device-library.spec.ts`, `direct-link-render-offline.spec.ts`, `readability-sweep.spec.ts` and `render-switch-on.spec.ts`.

### What reads the switch

Each of these changes for every signed-in person on the day of the flip.

| Reader | Where | With the switch on |
|---|---|---|
| The score mirror | `contexts/MirrorContext.tsx` lines 23 to 25 | An IndexedDB mirror `musicforge-mirror-<uid>` exists (line 18). Off, there is none. |
| The renderer | `App.tsx` lines 330 to 351; `services/renderChart.ts` line 345 | Charts are engraved from mirrored scores. Off, every chart is the server's request. |
| The device library loop | `App.tsx` line 288; `hooks/useDeviceLibrary.ts` line 90 | Eric's Cores are fetched into the mirror as `rel:` scores. It needs a mirror, so it runs only on the switch. |
| The catalog merge | `hooks/useCatalog.ts` lines 48 and 144 | A Drive score wins over the hosted row of the same chart id. |
| The bundle import | `hooks/useBundleImport.ts` lines 44 and 86 | An import writes Eric's hosted charts to the person's Drive (`writeHosted`), writes the device's fill marker (line 106) and records the release on the profile (line 110). Without Drive it refuses (lines 72 to 76). |
| The Drive fill and stamp | `hooks/useIncludeFill.ts` lines 34 and 68 | A device fills its mirror from the release the profile holds. Needs Drive and a held release. |
| The setlist prefetch | `components/useMirrorCacheability.ts` lines 49 to 51 | Drive-held LilyPond rows the mirror holds are engraved ahead. |
| The library offer on load | `App.tsx` lines 1221 to 1226 | `UpdateLibraryOffer` is enabled (`renderSwitch && !!user && catalogStatus === 'live'`). |
| Library updates in Settings | `components/settings/LibraryUpdatesSection.tsx` lines 42 and 55; `hooks/useLibrarySheetContents.ts` lines 18 to 21 | The block and its summary row show. |
| The offer's body | `components/LibraryOfferFlow.tsx` lines 59 and 129 | Renders. Off, it renders nothing. |
| A direct link | `App.tsx` line 1468; `routes/songRouteLogic.ts` lines 26 to 32 | `/song/:slug` waits for the switch to be known and, when on, for the renderer to be installed. |
| Updated Charts | `App.tsx` lines 663 to 674; `hooks/whatsNewLogic.ts` lines 80 to 100 | It no longer opens by itself (the condition is a mirror and the global `deviceLibrary` on, `App.tsx` line 665). A badge follows a pass that fetched (`whatsNewLogic.ts` lines 109 to 124). |

## What changes for the switch to default on

Three things in the code, all in Task 4 and Task 6:

1. The own flag reads `renderOnDevice !== false` in place of `=== true`. Today that reading is one expression in the provider (`RenderSwitchProvider.tsx` line 94). Task 4 moves it into a pure function in `globalSwitchLogic.ts` (`ownSwitchFromDoc`, with the default as a constant) and leaves line 94 a call to it; Task 6 changes the constant. A missing doc then means on. A doc that says `false` still means off, so `tools/set_render_switch.py --uid UID --off --apply` is the per-account off with no change to the tool, the route or the rules.
2. The give-up value flips with it: an own flag with no value after two seconds settles as on (`globalSwitchLogic.ts` line 65 and its comment at lines 61 to 63).
3. The console line says `reading on` (`ownFlagGiveUpLine`).

What does not change: the global doc and its reading; signed out stays off; the e2e seam stays off unless a spec forces it (spec section 6). The seven `renderFlags` docs that say `true` stay as they are and keep reading on.

What a person then gets that they did not have: a mirror on the device; the engine, about 31 MB on the first engrave (`frontend/src/engine/lilypond/soakCopy.ts` line 24), kept by the service worker in its own cache (`frontend/vite.config.ts` lines 66 to 71); and the first fill, which the Phase 2 plan measured at 841 files and 2.23 MB on the laptop (a figure from that plan, not re-measured here).

What a person gets when the engine cannot run on their device: the server draws the chart and one notice per signed-in session says "Rendering on the server for now." (`services/renderChartCopy.ts` line 4; `App.tsx` lines 338 to 342). A `load` or `worker` failure marks the engine down for the session at once, two crashes or timeouts in a row do the same (`services/renderChartLogic.ts` lines 230 and 238 to 254), and from then every chart goes to the server (`renderChart.ts` lines 473 to 476).

## Why there is no Backend task

- The per-account off needs the admin route as it is: it already stores the boolean it is given (`app.py` lines 1020 and 1032 to 1034).
- No rule changes. The notice's "seen" field is on the person's own profile, which the owner may write (`firestore.rules` lines 45 to 48). `renderFlags` and `catalogMeta` keep their rules.
- The server render route stays as the fallback (spec, "What does not change").
- `RENDER_LILYPOND_UIDS` (`app.py` lines 3382 and 3495 to 3496) is not touched. On the switch a person's own LilyPond file is engraved on the device, and when it has to fall back to the server's `ly_source` route a 403 there reads "This chart can't be shown on this device right now." (`renderChart.ts` line 392; `renderChartCopy.ts` line 7). The allowlist lane's new wording covers the same refusal off the switch.

One dependency to keep in view: the per-account off goes through a route on Fly. If Fly is retired before that route has a new home, the per-account off is gone and only the global off is left (`docs/superpowers/specs/2026-11-10-retire-fly-design.md`).

## The one-time notice

**Where it shows.** A dialog in the app's main tree, mounted in `App.tsx` beside the other dialogs App owns (the `FeedbackModal` mount is at line 1673). That tree is reached only after onboarding (lines 1082 to 1091) and the consent gate (line 1098), so the notice never sits on either.

**Who sees it.** A signed-in account whose render switch is on and known (`App.tsx` lines 317 to 318) and whose profile has no `deviceRenderNoticeSeenAt`. Ruled 2026-11-14: everyone once, including the accounts already switched on. So the seven accounts see it when Task 3 merges, and everyone else on the day of the flip. Ruled 2026-11-21: an account created after Task 2 ships never sees it, since `createProfile` stamps the field on a new profile.

**When it is held back.** Nothing opens by itself over an open chart (ruled 2026-11-16). The notice shows nothing while:

- a chart is open: `chartOpen`, which is a viewer or the Groove Sync follower view (`App.tsx` line 656);
- Updated Charts is open: `!!(showWhatsNew && catalogChanges)`, the condition the badge uses (`App.tsx` line 683);
- the path starts with `/song/`, so a direct link never shows the notice and then opens a chart under it;
- the path ends with `/print` (the rule `macDataAccessNoticeHeldBack` uses, `components/macDataAccessNoticeLogic.ts` lines 42 to 49);
- the path starts with `/songforge`, where a person may be mid-edit (`shouldAutoOpenWhatsNew` keeps Updated Charts off it too, `hooks/whatsNewLogic.ts` line 96);
- the path is `/settings`. A Settings sheet is state inside `SettingsPage` (`components/settings/SettingsPage.tsx` line 67) that App cannot see, and "Library and storage" reopens by itself on the return from Google's consent, so the whole route is held back;
- another dialog App owns is open: the join dialog, the instrument picker, feedback, Add chart, the band QR dialog, search.

These matter most when the switch turns on in the middle of a session (an account switched on by hand, or the global doc going back to on): the notice then becomes owed wherever the person is.

Held back is not seen. It shows when the way is clear, and a chart opened while it is up hides it until the chart closes.

**Its words** (spec section 7, unchanged). They go in a new copy file, `frontend/src/components/deviceRenderNoticeCopy.ts`:

- Title: "Charts now draw on your device"
- Body: "MusicForge now keeps Eric's charts on this device and draws them here, so key changes are faster and work with a weak connection. New and changed charts arrive by themselves. If a chart looks wrong or slow, tell us."
- Buttons: "Got it" and "Send feedback". The second closes the notice, records it as seen and opens the existing `FeedbackModal` (`setShowFeedback(true)`, `App.tsx` line 544).

**How "seen" is stored.** A new profile field on `users/<uid>`, `deviceRenderNoticeSeenAt`, an ISO string in UTC (the form `lastImportedRelease.importedAt` already uses, `frontend/src/types/userProfile.ts` lines 46 to 51). Once per account, not per device: a second device fills quietly. The dialog closes first and writes second, as the consent gate does (`App.tsx` lines 1103 to 1107): a uid held in App state closes it for this page load, and a failed write means it shows once more on the next load. The write is an `updateDoc` on the model of `setLastImportedRelease` (`frontend/src/services/userProfileService.ts` lines 268 to 274).

The field is a timestamp and says nothing a person would mind.

## The offer rule

**Ruled 2026-11-16:** the bundle offer shows nothing on load to a person who holds Eric's charts with no Drive. **Ruled 2026-11-21, twice over:** nothing about Eric's releases is offered on load to anyone (question 3), and in Settings the Library updates block shows only with Drive connected (question 2). A person fetches Eric's latest release on purpose, from Settings, Library updates, "Check now". Drive connect lives in the Storage block alone.

**The code as it is** (main `0a4f8388`). `libraryOfferGate` (`frontend/src/utils/libraryOfferGateLogic.ts` lines 23 to 34) has four faces (line 10):

- `import`: Drive is connected (line 26).
- `none`: signed out (line 25); a build with no Drive OAuth (line 27); or a remembered grant whose refresh failed, which the reconnect stripe speaks for (line 29).
- `wait`: a grant restore has not settled (lines 31 to 32).
- `connect`: everything else, which is a signed-in account with no grant (line 33).

`useLibraryOfferGate` (`frontend/src/hooks/useLibraryOfferGate.ts`) feeds it from the live Drive connection. Without Task 1, the flip would show "Eric released bundle-N. Connect Google Drive to add his charts to your library." (`components/settings/libraryUpdatesCopy.ts` line 46) on load to every person with no Drive, and "Eric released bundle-N. Update your library?" on load, about weekly, to every person with Drive.

**The gate's three mount sites, before and after Task 1:**

| Mount site | Today | After Task 1 |
|---|---|---|
| The banner on load: `components/UpdateLibraryOffer.tsx`, mounted at `App.tsx` line 1224 | Asks GitHub for the latest release on every face but `none`; shows the connect offer or the import offer above the page, held back while a chart is open | Gone: the component, its mount and its test file are deleted. Nothing asks GitHub on load. |
| Settings, Library updates: `components/settings/LibraryUpdatesSection.tsx`, shown by `libraryUpdatesShown` (line 55), mounted in `components/settings/LibraryStorageSheet.tsx` | The block shows on `import` and on `connect`; after "Check now" finds a release it shows `ConnectDriveOffer` on `connect` (lines 89 to 90) | The block shows on `import` only. With no Drive there is no block. |
| The Settings row's summary: `hooks/useLibrarySheetContents.ts`, which asks `libraryUpdatesShown` | Names the Library updates block on `import` and `connect` | No code change: it follows `libraryUpdatesShown`, so the row names the block only with Drive connected. |

Drive connect stays where it has always been: the Storage block's "Connect Google Drive" button (`components/settings/StorageSection.tsx`), which this plan does not touch.

**What goes with the banner.** `checkOnSignIn` (`frontend/src/services/releaseCheck.ts` line 57) and the "Not now" helpers `readDismissedTag`, `writeDismissedTag` and `isDismissedRelease` (`frontend/src/utils/releaseCheckLogic.ts` lines 105 to 121) are called by the banner alone (grep on main `0a4f8388`: their other hits are their own tests). `LibraryUpdatesSection` calls `recordCheck(latest)` so that the banner does not ask again; once the banner is gone, Task 1 greps for what still reads the stored check and deletes what nothing reads. The ruling of 2026-11-16 that the offer is held back while a chart is open (#977) has nothing left to hold back; the Updated Charts half of that ruling is untouched.

**What this does not build.** The 2026-11-21 ruling also says the latest is fetched "when a person opens a book". Nothing in the app does that today and it is not designed: see "Not in this phase".

The rule does not look at the global `deviceLibrary` switch. With the device library off for everyone, a person with no Drive is drawn by the server and still sees nothing on load.

## The way back

In the order to reach for them.

1. **For everyone, in seconds: the remote off switch.** Set `renderOnDevice` to `false` on the doc `catalogMeta/switches`:

   https://console.firebase.google.com/project/jazz-picker/firestore/data/~2FcatalogMeta~2Fswitches

   Every account then reads off whatever its own flag says (`globalSwitchLogic.ts` line 65), on open pages too, with no deploy. The mirror goes away with the switch (`MirrorContext.tsx` lines 23 to 25) and the server draws every chart. Set it to `true` or delete the field to resume; each account is back where it was. Only the literal `false` is off, and the console defaults a new boolean to `false`, so read the value back after any edit.
2. **For everyone, the device library alone:** `deviceLibrary: false` on the same doc. The loop stops (`useDeviceLibrary.ts` line 90), a `rel:` copy is never drawn from (`renderChart.ts` line 365), a person's own Drive copies are still engraved on the device, and Updated Charts opens by itself again from the next page load.
3. **For one account:** `python3 tools/set_render_switch.py --uid UID --off --apply`, with the admin's ID token in `MF_ID_TOKEN`. It writes `renderOnDevice: false`, which Task 4 keeps as off. It needs the backend on Fly to be up.
4. **Revert the flip.** Task 6 is one constant in its own PR, merged last, so reverting it restores opt-in. It is the slow way: a browser holding an old service worker keeps the flipped build for days (`docs/superpowers/specs/2026-11-15-remote-off-switch-design.md`, "Why"). Reach for the global switch first and revert second.

**What none of these recall:**

- **A PDF a setlist already holds.** A setlist opens a chart from its PDF cache before it asks the renderer: a tapped open reads the in-memory copy and then `getCachedPdf` before it reaches `renderChart` (`frontend/src/components/SetlistViewer.tsx` lines 1223 to 1248, with `renderChart` at line 1265), and the prefetch does the same (lines 811 to 841). A chart the device engraved earlier still opens from that copy: for up to 24 hours for a chart fetched ahead (`PDF_CACHE_TTL_MS`, `frontend/src/components/pdfCacheStorage.ts` line 40), with no expiry for a setlist saved offline (a pinned entry is exempt, line 79). Accepted as a limit (Nico, 2026-11-15).
- **A device that has not heard.** A first snapshot may come from the device's Firestore cache, so a device reads the earlier value until it reaches Firestore.
- **The copies on the device.** Off deletes nothing. With render on device off, the mirror provider hands out `null` and does not remove the database (`contexts/MirrorContext.tsx` line 18); with the device library off, the loop returns before it plans a pass, so it drops nothing (`hooks/useDeviceLibrary.ts` line 90, and its header at line 17). A grep of `frontend/src` outside the tests finds no `deleteDatabase` and no `caches.delete(`. Not traced: how long the service worker keeps the engine in its own cache.
- **The notice.** An account that saw it has `deviceRenderNoticeSeenAt` and will not see it again after an off and an on.
- **What an import wrote to a person's Drive.**
- **A missing server.** Off sends everyone to the server's render route at once. The switch is only a way back while that route is deployed and can take them.

## Unproven: to check on a device before the flip

Task 5 runs these. None of them can be run from a cloud session.

1. **Chrome on iPad: settled 2026-11-21.** The soak ran 300 of 300 with no failures in Chrome 158 on iPadOS 26.7.1. The first soak's failure there was never explained. Gate C passed on Eric's Mac Chrome, Nico's new iPad and Eric's oldest iPad in Safari.
2. **Android.** No soak has run. A tester's Android 10 tablet on Chrome is the one Android device, and his account is on the switch.
3. **The fresh-device fill on the oldest iPad.** Two fills are owed there (`CLAUDE.md`, "Smokes and checks not run"): the device library fill of Phase 2 (file by file, no Drive), which is the one every new person runs after the flip, and the Drive fill of #921 (`useReleaseSeed`, `hooks/useIncludeFill.ts` line 51), which unpacks the whole release zip and runs only for an account whose Drive holds a release.

Also not run and worth doing in the same sitting: the device library fill on the Surface; a Groove Sync follower with the switch off (after the flip that is a rare case, and it is the server's `ly_source` route).

## Where this plan departs from the spec, and where the docs and the code disagree

Departures, for Nico to overturn:

1. **The flip is its own PR and the notice is not in it.** The spec says both: section 6, "Its own one-line PR, merged last, so the way back is reverting it", and section 7, "Ships in the same PR as the default". This plan takes section 6. The notice is gated on the switch being on, so it can merge earlier and still reaches each account on the day that account is first on.
2. **The notice's model is gone.** Section 7 says "on the model of `MailingListsNoticeModal`". That component and its profile field were removed with the consent gate (#580): no such file is under `frontend/src`, and `docs/data-model.md` line 79 says the notice is retired. The living models are `MacDataAccessNotice.tsx` for the held-back rule (its "seen" is per machine in localStorage, lines 35 to 43, which is wrong for a once-per-account notice) and the consent gate for close first, write second.
3. **The default is one constant.** Task 4 puts it in `globalSwitchLogic.ts` so the flip is one line and the give-up value cannot drift from the doc-missing value.
4. **A silent own flag reads on after the flip**, as the two code comments say it should. The cost: an account turned off by hand, starting with nothing cached on a connection that hangs, reads on until its doc arrives. The other choice (give up as off) would send a default-on account to the server path on the same kind of start.

Disagreements found while reading:

- The spec's "What does not change" lists the allowlist and the library offer. Both have since been ruled to change (2026-11-21 and 2026-11-16).
- The spec's "What stops this today" describes the own flag only. The global doc and the own flag's two-second give-up came later and are in the code.
- `docs/superpowers/specs/2026-11-15-remote-off-switch-design.md` says in its header that the switch is built on a branch and not merged. It is on main (`RenderSwitchProvider.tsx` lines 127 to 149). It describes a two-second rule for the global doc only; the code has one for the own flag as well (lines 79 to 88). Its prod smoke names six accounts on the switch; `CLAUDE.md` lists seven.
- The Phase 2 plan says `onDeviceLibrary` is `scoreMirror !== null`. The code has `scoreMirror !== null && deviceLibraryOn` (`App.tsx` line 665), from the off switch.
- Comments in `UpdateLibraryOffer.tsx` (lines 8 to 12 and 44), `LibraryUpdatesSection.tsx` (line 5), `ConnectDriveOffer.tsx` (lines 3 to 4) and `libraryOfferGateLogic.ts` (lines 3 and 13) speak of an allowlisted account. The allowlist lane rewrites them; Task 1 starts from what that lane leaves.

## Global Constraints

- Tasks 1 to 4 change nothing for an account off the switch. Each task says how its tests prove that.
- Reader-facing text lives in a copy file, never in a component. Plain, short, no exclamation marks.
- Nothing takes the accessible names "Chart Options" or "Chart Viewing Options".
- Pure logic goes in a `*Logic.ts` file with its test beside it; components stay thin shells. Work test-first.
- Never `cd dir && cmd` in Bash. File tools only, absolute paths, `git -C`, `npm --prefix <worktree>/frontend`. One plain command per Bash call.
- A real `npm ci` in the worktree's `frontend/` first.
- Gates before each Web PR, from the worktree's `frontend/`: `npm test` (the whole unit suite), `npm run lint`, `npm run build`. Known red on a laptop only, green on CI: `src/hooks/useIncludeStamp.import.test.tsx`.
- Browser tests run headless, Edge, on a port of the lane's own (`PLAYWRIGHT_PORT`; never 5173). Never `--headed`, `--debug`, `--ui` or `PWDEBUG`.
- No lane edits `firestore.rules`, the backend or `lilypond-data`. No secrets, no prod or staging writes from a lane; Nico runs those.
- Commits and PR titles state **Web** or **Docs**. GitHub text is in Nico's voice.

## Review Focus

1. **The flip reaches an account that was turned off.** A doc that says `renderOnDevice: false` reads off before and after Task 6. Tests in Task 4.
2. **The give-up value and the doc-missing value differ.** Both come from one constant. Tests in Task 4 run both values of it.
3. **The notice opens over a chart.** It is held back for a viewer, the follower view, a `/song/` path and Updated Charts, and a chart opened while it is up hides it. Tests in Tasks 2 and 3.
4. **The notice shows twice.** It closes on a uid held in state before the write, and a second account in the same tab still meets it. Tests in Task 3.
5. **The notice shows to someone off the switch**, or before the switch is known. Tests in Task 2.
6. **Anything about a release shows on load**, GitHub is asked for a release on load, or Library updates shows in Settings with no Drive. Tests and the build in Task 1.
7. **An e2e spec that forces the switch meets the notice** and fails on a dialog it did not expect. The seam's profile carries the field. Task 2.
8. **Eric's charts are fetched for a person standing at the consent gate.** Test in Task 3.

---

### Task 1: Nothing about Eric's releases is offered on load; Library updates needs Drive (Web)

Rewritten 2026-11-21 to the rulings on questions 2 and 3. Starts from main at or after `0a4f8388`. A deletion for the most part: grep every name before removing it, and name in the PR body everything that went.

**Files:**
- Delete: `frontend/src/components/UpdateLibraryOffer.tsx`, `frontend/src/components/UpdateLibraryOffer.test.tsx`, `frontend/src/components/ConnectDriveOffer.tsx`
- Modify: `frontend/src/App.tsx` (the import at line 54 and the mount with its comment at lines 1218 to 1229), `frontend/src/utils/libraryOfferGateLogic.ts`, `frontend/src/components/settings/LibraryUpdatesSection.tsx`, `frontend/src/components/settings/libraryUpdatesCopy.ts`, `frontend/src/services/releaseCheck.ts`, `frontend/src/utils/releaseCheckLogic.ts`, and the header comments that describe the banner (`LibraryOfferFlow.tsx` line 2, `useLibraryOfferGate.ts`, `useLibrarySheetContents.ts`)
- Test: `frontend/src/utils/libraryOfferGateLogic.test.ts`, `frontend/src/components/settings/LibraryUpdatesSection.test.tsx`, `frontend/src/services/releaseCheck.test.ts`, `frontend/src/utils/releaseCheckLogic.test.ts`, and the three App tests that mock the banner (`App.consentGate.test.tsx` line 101, `App.onboardingExistingProfile.test.tsx` line 134, `App.viewerNotice.test.tsx` line 118)

**Interfaces:**
- `OfferGate` becomes `'none' | 'wait' | 'import'`. `libraryOfferGate` returns `none` where it returns `connect` today (line 33).
- `libraryUpdatesShown` is true on `import` alone.
- `LibraryUpdatesSection` loses its `ConnectDriveOffer` branch (lines 89 to 90) and import; an offer is always the `LibraryOfferFlow`.
- `connectDriveOffer` and `COPY.connectDrive` leave `libraryUpdatesCopy.ts` if nothing else reads them (the Storage block has its own button text; check by grep).
- `checkOnSignIn`, `readDismissedTag`, `writeDismissedTag`, `isDismissedRelease` and the dismissed-tag key go with the banner, with their tests. For `recordCheck`, the stored check and `storedResultIfFresh`: grep what still reads them once the banner is gone, delete what nothing reads, and remove the `recordCheck(latest)` call in `LibraryUpdatesSection` only if the stored check has no reader left. Say in the PR body which way it went.
- `App.tsx` no longer imports or mounts the banner. `chartOpen` has other readers and stays.

- [ ] **Step 1: Write the failing tests.**
  - `libraryOfferGateLogic.test.ts`: the four cases that expect `connect` today (lines 22, 33, 37 and 38) expect `none`; `libraryUpdatesShown` is true for `import` and false for `none` and `wait`.
  - `LibraryUpdatesSection.test.tsx`: the block "Drive not connected" (line 148) is rewritten, not deleted. With no Drive (`store: null`, `status: 'disconnected'`, `remembered: false`): the section is absent, so there is no "Check now" and no "Connect Google Drive" button. When the connection then becomes connected, the section is there and "Check now" shows the import offer. The case at line 199 ("an account that was never on the list") is folded into the first of these. The tests with Drive connected stay as they are.
  - A test that fails on main for the on-load half: the hook `useLibrarySheetContents` (add a test file beside it if it has none) answers `updates: false` for a signed-in account on the switch with no Drive.
- [ ] **Step 2: Run them and see them fail.** `npm --prefix <worktree>/frontend test -- src/utils/libraryOfferGateLogic.test.ts src/components/settings/LibraryUpdatesSection.test.tsx`
- [ ] **Step 3: Implement.** Delete the banner, its test file, its mount and the three `vi.mock('./components/UpdateLibraryOffer', ...)` lines. Then `git grep -n "UpdateLibraryOffer\|ConnectDriveOffer\|checkOnSignIn\|connectDriveOffer\|DismissedTag\|isDismissedRelease" -- frontend docs/data-model.md` must come back empty, apart from this plan. Grep `frontend/e2e` for the offer's sentences ("Update your library", "Connect Google Drive to add his charts") and fix any spec that waited for the banner. Rewrite the header comments that speak of a sign-in banner.
- [ ] **Step 4: Gates.** The whole suite, lint, build. `npm run build` is the proof that no import of a deleted file is left.
- [ ] **Step 5: Commit and PR.** `Web: nothing about Eric's releases is offered on load, and Library updates shows only with Google Drive connected`. The PR body says what each of the three mount sites does now, lists every export and file deleted, and carries this smoke.

**Smoke, headless Edge, two profiles.**

1. The device-path smoke account's profile (port 9333: on the switch, no Drive). Open https://www.musicforge.org and wait for the catalog. Pass: no box above the page that names a bundle, and no request to `api.github.com` in the Network log. Then open https://www.musicforge.org/settings and "Library and storage". Pass: a Storage block with a "Connect Google Drive" button, and no "Library updates" heading. Fail: a box on load, a request to `api.github.com`, a "Library updates" block, or no Connect button.
2. The gmail profile (port 9334: on the switch, Drive connected, its library behind Eric's latest release). Open https://www.musicforge.org and wait for the catalog. Pass: no box above the page, and no request to `api.github.com`. Then open https://www.musicforge.org/settings, "Library and storage", and press "Check now" under "Library updates". Pass: one request to `api.github.com` and the line "Eric released bundle-N. Update your library?" with its button. Do not press it. Fail: a box on load, or no "Library updates" block in Settings.

---

### Task 2: The notice's rule, its words and its stored "seen" (Web)

**Files:**
- Create: `frontend/src/components/deviceRenderNoticeLogic.ts`, `frontend/src/components/deviceRenderNoticeCopy.ts`
- Modify: `frontend/src/types/userProfile.ts`, `frontend/src/services/userProfileService.ts`, `frontend/src/contexts/UserProfileContext.tsx`, `frontend/src/e2e/seam.ts`
- Test: `frontend/src/components/deviceRenderNoticeLogic.test.ts`, the existing test files of the service and the context

**Interfaces:**

```ts
// deviceRenderNoticeLogic.ts
/** The account is owed the notice: on the switch, settled, a loaded profile with no seen stamp, not closed in this page load. */
export function deviceRenderNoticeOwed(i: {
  switchKnown: boolean;
  switchOn: boolean;
  /** null while the profile is loading or absent. */
  profile: { deviceRenderNoticeSeenAt?: string | null } | null;
  closedThisLoad: boolean;
}): boolean;

/** Nothing opens by itself over an open chart, a direct link, Updated Charts, the print route, SongForge, Settings or another dialog. */
export function deviceRenderNoticeHeldBack(i: {
  chartOpen: boolean;
  whatsNewOpen: boolean;
  otherDialogOpen: boolean;
  pathname: string;
}): boolean;

// deviceRenderNoticeCopy.ts
export const DEVICE_RENDER_NOTICE_COPY = { title, body, gotIt: 'Got it', feedback: 'Send feedback' } as const;
```

- `UserProfile` and `UserProfileData` gain `deviceRenderNoticeSeenAt?: string` (beside `acceptedTermsVersion`, lines 72 and 99). The decoder keeps a string and drops anything else, as it does for `acceptedTermsVersion` (`userProfileService.ts` lines 59 to 60).
- `userProfileService.ts` gains `setDeviceRenderNoticeSeen(uid: string): Promise<void>`: `updateDoc` with `deviceRenderNoticeSeenAt: new Date().toISOString()` and `updatedAt: serverTimestamp()`.
- The context gains `setDeviceRenderNoticeSeen(): Promise<void>`, a no-op in e2e as `recordConsent` is (`UserProfileContext.tsx` lines 268 to 272).
- `createProfile` (`userProfileService.ts`, the transaction that begins at line 96) stamps `deviceRenderNoticeSeenAt: new Date().toISOString()` in the `!snap.exists()` branch only (ruled 2026-11-21, question 1): a brand-new account never sees the notice. The `tx.update` branch below it, which runs for a doc that already exists (onboarding asking again for an instrument, #999, and a profile a band join made first), does not stamp: that account is owed the notice. Known and accepted: an account created between this task shipping and the flip is off the switch until the flip and then draws on the device with no notice.
- `e2eProfile` (`seam.ts` lines 107 to 118) gains `deviceRenderNoticeSeenAt: new Date(0).toISOString()`, so the four specs that force the switch never meet the notice. A spec that wants it seeds `e2e-profile-overrides` with `{ "deviceRenderNoticeSeenAt": null }`.

- [ ] **Step 1: Write the failing tests.**
  - Owed: true on the switch, known, a profile with no stamp, not closed. False for each of: switch off; switch not known; profile null; a stamp present; `null` stamp counts as absent (true); closed this load.
  - Held back: true for each of an open chart, Updated Charts open, another dialog open, `/song/all-of-me`, `/setlist/abc/print`, `/songforge`, `/songforge/abc`, `/settings`. False on `/`, `/browse`, `/setlists` and `/setlist/abc` with nothing open.
  - Copy: the title and body are the spec's, compared whole, and neither holds an exclamation mark.
  - Service: the write sends an ISO string that parses to a date and names no other field but `updatedAt`.
  - Decoder: a string is kept; a number, a Firestore timestamp or `null` reads as absent.
  - `createProfile`: for a doc that does not exist, the `set` carries an ISO `deviceRenderNoticeSeenAt`; for a doc that exists (with and without `createdAt`), the `update` carries no such field.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Gates.** The whole suite, lint, build. Nothing is mounted, so nothing a person sees changes.
- [ ] **Step 5: Commit.** `Web: the device-render notice's rule, words and seen stamp (not shown yet)`. One PR with Task 3.

---

### Task 3: The notice shows, once, never over a chart (Web)

**Files:**
- Create: `frontend/src/components/DeviceRenderNotice.tsx`
- Modify: `frontend/src/App.tsx`
- Test: `frontend/src/components/DeviceRenderNotice.test.tsx`, one App-level test on the model of `frontend/src/App.consentGate.test.tsx`, `frontend/e2e/device-render-notice.spec.ts`

**Interfaces:**
- `DeviceRenderNotice({ onGotIt, onFeedback }: { onGotIt: () => void; onFeedback: () => void })`: a dialog labelled by its title, two buttons, text from the copy file. Follow `WhatsNewModal.tsx` for the dialog shell and focus handling. It decides nothing.
- Mount site, `App.tsx`, the one caller:
  - state `deviceNoticeClosedUid: string | null`, a uid and not a flag, for the reason `consentPassedUid` is one (lines 547 to 551);
  - `owed = deviceRenderNoticeOwed({ switchKnown: renderSwitchKnown, switchOn: renderSwitch, profile, closedThisLoad: deviceNoticeClosedUid === user.uid })`;
  - `heldBack = deviceRenderNoticeHeldBack({ chartOpen, whatsNewOpen: !!(showWhatsNew && catalogChanges), otherDialogOpen, pathname: location.pathname })`, where `otherDialogOpen` is true for `pendingJoinCode`, `showInstrumentPicker`, `showFeedback`, `showAddChart`, `bandQRGroup` and `search.open`;
  - rendered when `owed && !heldBack`, beside the `FeedbackModal` mount (line 1673);
  - `onGotIt`: set the uid, then `setDeviceRenderNoticeSeen().catch(console.error)`. `onFeedback`: the same, then `setShowFeedback(true)`.
- **The fetch of Eric's charts waits for the consent gate** (ruled 2026-11-21, question 7). `useDeviceLibrary` is called at `App.tsx` line 288 with `enabled: deviceLibraryOn`; it becomes `enabled: deviceLibraryOn && consentGateNeed === 'none'`. `consentGateNeed` is declared lower (line 557, from `consentPassedUid` at line 554), so that state and the computation move above line 288; grep both names, since every later reader must still see them. Signed out, `consentGateNeed` is already `'none'` and the loop is off for other reasons, so nothing changes there. The mirror and the renderer are not held back: no chart can be opened from the gate.

- [ ] **Step 1: Write the failing tests.**
  - Component: a dialog named "Charts now draw on your device"; "Got it" calls `onGotIt`; "Send feedback" calls `onFeedback`.
  - App level: on the switch with no stamp, the dialog is there on `/`; "Got it" removes it at once and calls the write once; a write that rejects leaves it closed; with a viewer open it is absent, and it returns when the viewer closes; off the switch it is absent; a second uid in the same mounted App meets it.
  - App level, the consent gate (in or beside `App.consentGate.test.tsx`, with `useDeviceLibrary` mocked to record its `enabled` input): on the switch and standing at the gate, every call has `enabled: false`; after Agree, a call has `enabled: true`. This fails on main, where the gate is not consulted.
  - e2e (`device-render-notice.spec.ts`; read `e2e/render-switch-on.spec.ts` first for the stubs a spec on the switch needs): with `e2e-force-render-switch` on and the stamp overridden to `null`, the dialog shows on `/`; "Got it" closes it; opening a chart from Browse with the dialog not yet dismissed shows no dialog over the chart. With the seam's default profile, no dialog.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Gates.** The whole suite, lint, build, and the new spec headless: `npm --prefix <worktree>/frontend run test:e2e -- e2e/device-render-notice.spec.ts --project=chromium`, with `PLAYWRIGHT_PORT` set to the lane's port. Then the four specs that force the switch, to prove none meets the dialog.
- [ ] **Step 5: Commit and PR.** `Web: a one-time notice says charts now draw on your device`. The PR body says that the seven accounts on the switch see it on their next load, and carries this smoke.

**Smoke (headless Edge, the device-path smoke account's profile, port 9333).** Open https://www.musicforge.org. Pass: a dialog titled "Charts now draw on your device" with "Got it" and "Send feedback". Press "Got it", reload: pass is no dialog. Fail: no dialog on the first load, or the dialog again after the reload. Then with a second on-switch account that has not dismissed it, open a chart by its direct link (the `https://www.musicforge.org/song/...` address the bar shows with All of Me open; copy it from the first profile): pass is the chart with no dialog over it, and the dialog once the chart is closed.

---

### Task 4: The own flag's default is one constant, still off (Web)

No one sees a change. This makes Task 6 one line.

**Files:**
- Modify: `frontend/src/contexts/globalSwitchLogic.ts`, `frontend/src/contexts/RenderSwitchProvider.tsx`
- Test: `frontend/src/contexts/globalSwitchLogic.test.ts`, `frontend/src/contexts/RenderSwitchContext.test.tsx`

**Interfaces**, all in `globalSwitchLogic.ts`:

```ts
/** What an account's own flag reads when its doc is missing, says nothing usable, or never answered. */
export const OWN_SWITCH_DEFAULT: boolean = false;
/** The doc's `renderOnDevice` when it is a boolean, else the default. */
export function ownSwitchFromDoc(data: unknown, fallback: boolean = OWN_SWITCH_DEFAULT): boolean;
```

- `SwitchInputs` gains `ownDefault?: boolean` (defaulting to the constant). `resolveSwitches` reads the own value as `own ?? (ownFailed ? ownDefault : null)` and keeps line 65's shape with it.
- `ownFlagGiveUpLine(fallback = OWN_SWITCH_DEFAULT)` ends `reading on` or `reading off`.
- `RenderSwitchProvider.tsx` line 94 calls `ownSwitchFromDoc(snap.data())`. With the constant `false` this is today's `=== true` for every input: a boolean passes through, anything else is off.

- [ ] **Step 1: Write the failing tests** in `globalSwitchLogic.test.ts`:
  - `ownSwitchFromDoc`, default off: `true` is on; `false`, a missing doc, `'true'`, `1`, `null`, `{}` are off.
  - `ownSwitchFromDoc`, default on: `false` is off; `true`, a missing doc, `'true'`, `1`, `null`, `{}` are on.
  - `resolveSwitches` with `ownDefault: true`: an own flag that gave up reads on once the global doc is in; the global `renderOnDevice: false` still turns it off; an own value of `false` wins over the give-up; signed out is off.
  - `resolveSwitches` with `ownDefault: false`: every existing case, unchanged.
  - The give-up line for both values.
  - Three existing tests pin the default by leaving it out, and would go red at the flip: "an own flag that failed with no value is known and off, never on" (line 50), "both reads failed: known, off" (line 54) and the give-up line (line 84). Rewrite them here to pass `ownDefault: false` and `ownFlagGiveUpLine(false)`, so each says which default it is about and Task 6 does not touch them. Add one test that the constant itself is the shipped value (`OWN_SWITCH_DEFAULT` is `false`): that is the one test in this file Task 6 changes.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.** Update the comments that describe the rule (`RenderSwitchProvider.tsx` lines 7 to 14 and 65 to 70; `globalSwitchLogic.ts` lines 5 to 7 and 50 to 55).
- [ ] **Step 4: Gates.** The whole suite, lint, build. Every test in `RenderSwitchContext.test.tsx` passes unchanged: that is the proof nothing moved.
- [ ] **Step 5: Commit and PR.** `Web: the render switch's default is one constant (still off; nobody sees a change)`. No smoke: nothing a person sees changes.

---

### Task 5: The device checks and the pre-flight (Both, no code)

**Both**, with nothing built: Steps 1 to 5 exercise the Web app on devices; Step 6 is a prod write through the Backend's admin route (`tools/set_render_switch.py`, default backend at line 30); Steps 7 and 8 are writes to prod Firestore in the console. Nico runs every write. Done by Nico with the devices, and by the controller where a headless profile will do. The flip waits for it.

**The rule for a failure (ruled 2026-11-21, question 4):** the flip waits for a result on every check still owed, and is held only by a result where the app itself breaks, meaning a chart does not open or the tab reloads. A device where the soak fails but charts still open through the server, with "Rendering on the server for now.", does not hold the flip: it gets an issue, and that person is drawn by the server as today.

Steps 1 and 2 are done: Chrome on iPad passed the soak on 2026-11-21. They stay here as the wording for Step 3.

- [x] **Step 1: Chrome on iPad, the soak.** In Chrome on the iPad open https://www.musicforge.org/engine/soak.html (the engine client alone, no app; `frontend/vite.config.ts` lines 97 to 102). Leave the count as it is, press Start, keep the tab in front and the screen on. Pass: the line "Finished with no failures." Fail: "Finished with N failed.", "The soak could not start", or the tab reloading. Either way press "Copy results" and paste them on a new issue.
- [ ] **Step 2: Chrome on iPad, in the app.** In Chrome on the same iPad open https://www.musicforge.org signed in as an account on the switch. Open All of Me, then change its key from the key chip. Pass: the chart redraws in the new key and no line reads "Rendering on the server for now." Fail: that line, an error in place of the chart, or the tab reloading.
- [ ] **Step 3: Android.** Ask the tester with the Android tablet to do steps 1 and 2 in Chrome on his tablet (his account is on the switch) and send back what "Copy results" gives.
- [ ] **Step 4: The device library fill on the oldest iPad.** With the iPad on a cable to a Mac and Safari's Web Inspector open on it: clear the site's data for musicforge.org in the iPad's Settings, then open https://www.musicforge.org in Safari signed in as an account on the switch with no Drive. Pass: one Console line starting `[library] fill:` with `0 missing`; note the seconds at its end. Then open All of Me and change the key: pass is `[render] All of Me: engraved here`. Fail: no fill line, `[library] skipped`, a missing count above 0, or `server (` on the key change.
- [ ] **Step 5: The Drive fill of #921 on the oldest iPad.** The same, signed in as an account whose Drive holds a release. Pass: the app stays usable while it fills and All of Me then says `engraved here`. Fail: the tab reloads or freezes during the fill.
- [ ] **Step 6: The account that stays off.** Ruled 2026-11-21 (question 5): the server-path smoke account only; every other account, the seven included, is on. Nico runs the dry run and then the apply for it. The 2026-11-16 ruling keeps it as the account with the switch off, and today it is off only because it has no doc that says on. The Phase 2 plan says the test accounts' uids are in the memory file `user_test_accounts.md`.

Dry run, then apply:

```
python3 tools/set_render_switch.py --uid UID --off
read -s MF_ID_TOKEN; export MF_ID_TOKEN
python3 tools/set_render_switch.py --uid UID --off --apply
```

- [ ] **Step 7: The brake is in reach.** Nico opens https://console.firebase.google.com/project/jazz-picker/firestore/data/~2FcatalogMeta~2Fswitches and confirms the doc exists with `renderOnDevice: true` and `deviceLibrary: true`. If it does not exist, create it with both fields `true` and read the values back: the console defaults a new boolean to `false`.
- [ ] **Step 8: Rehearse the brake.** Nothing in the repo records that the off switch's prod smoke ran. Nico sets `renderOnDevice` to `false` on that doc for about two minutes while the controller, on the device-path smoke account's profile, opens All of Me. Pass: the Console says `[switch] off: render on device` and the chart is drawn by the server with no `[render]` line. Then back to `true`: pass is `[switch] all on` and the next open says `engraved here`. The seven accounts on the switch are drawn by the server for those two minutes.

---

### Task 6: The flip (Web)

Its own PR, merged last. Not opened until the three conditions under "Before this plan starts" and all of Task 5 are met, and Tasks 1, 3 and 4 are on main.

**Files:**
- Modify: `frontend/src/contexts/globalSwitchLogic.ts` (one line of code: `OWN_SWITCH_DEFAULT = true`), and every comment that states the old rule: `globalSwitchLogic.ts` lines 5 to 7 ("the account's own flag reads as off"), 50 to 55 and 61 to 63; `RenderSwitchProvider.tsx` lines 7 to 14 (the header: "on only when the account's own flag is `true`", "settling as off") and 65 to 70; `RenderSwitchContext.tsx` lines 4 to 8 and 19 to 23. Line numbers are today's; Task 4 rewrites some of these comments first, so grep the three files for "off" and "opt-in".
- Test: `frontend/src/contexts/RenderSwitchContext.test.tsx`, and in `frontend/src/contexts/globalSwitchLogic.test.ts` the one test of the constant's value that Task 4 adds (Task 4 makes the three older tests there explicit about their default, so they stay green)

- [ ] **Step 1: Change the tests that pin the shipped default, and see them fail.** In `RenderSwitchContext.test.tsx`: "outside e2e the forced flag is ignored: the doc decides" (line 100) and "is false when the doc is missing" (line 163) now read on for a missing doc; "is false for anything but renderOnDevice === true" (line 170) becomes "is off only for renderOnDevice === false"; "a silent own flag settles as off" (line 459), "both reads silent" (line 472) and "a console that throws on the give-up line" (line 540) settle as on; the give-up line (line 515) ends `reading on`. The e2e seam's three tests (lines 77 to 98) do not change: e2e stays off unless forced.
- [ ] **Step 2: Flip the constant and the test of its value in `globalSwitchLogic.test.ts`. Run the whole suite, lint and build.**
- [ ] **Step 3: Run the e2e specs that force the switch, and the whole e2e suite once**, headless, to prove the seam still holds every other spec off the switch.
- [ ] **Step 4: Commit and PR.** `Web: every signed-in person now draws Eric's charts on their own device`. The PR body carries the way back from this plan, in full, and the smoke below.

**Smoke, by the controller first, headless Edge.**

1. The server-path smoke account's profile (port 9336; turned off by hand in Task 5): open https://www.musicforge.org, open All of Me. Pass: no `[render]` line and no request to `musicforge-bundles.s3.amazonaws.com`. Fail: either one.
2. An account that has never had a `renderFlags` doc and has no Drive (a fresh test account; Nico names it): open https://www.musicforge.org. Pass, in order: the dialog "Charts now draw on your device"; no box asking to connect Google Drive; one Console line starting `[library] fill:` with `0 missing`. Press "Got it", open All of Me, change the key: pass is `[render] All of Me: engraved here`. Reload: pass is no dialog and no `[library]` line.
3. The device-path smoke account's profile (port 9333): open https://www.musicforge.org. Pass: nothing new, since it was already on.

**Smoke for Nico, by hand.** On the iPad in Safari, signed in as an account that was not on the switch: open https://www.musicforge.org. Pass: the dialog once, and after "Got it" a chart opens and changes key with no line "Rendering on the server for now." Fail: no dialog, the dialog on every load, or that line.

**Watch for a day:** the Render on device panel of the usage dashboard (`frontend/src/components/DashboardPanels.tsx` line 414) for `engrave_fallback` counts by reason.

---

### Task 7: The records (Docs)

- [ ] `CLAUDE.md`: "What is live" (Phase 3 is live; the per-account switch is now an off list), "Rulings in force" item 2 (built), "Smokes and checks not run" (what Task 5 closed), "Test rig and devices" (the server-path smoke account is off by a doc that says so).
- [ ] The spec: Phase 3 built, with the departures above as ruled.
- [ ] `docs/data-model.md`: the profile field `deviceRenderNoticeSeenAt`, and `renderFlags` read as "off only when `false`".
- [ ] `docs/decisions.md`: one line per answer to the questions below.
- [ ] `docs/roadmap.md`: item 5 done.
- [ ] `firestore.rules` lines 60 to 63, the comment on `renderFlags`, still reads true ("the owner reads it to switch over"); leave it.

## Not in this phase

- Phase 4, the app updating itself.
- Fetching Eric's latest release when a person opens a book. The 2026-11-21 ruling on question 3 names it beside Settings as the moment the latest is fetched. Nothing does that today, and what "the latest" means there for a person on the device library (whose Cores already arrive by themselves) against a person who imported into Drive is not designed. After this phase the one way to fetch a release is Settings, Library updates, "Check now", with Drive connected.
- An announcement for a catalog change that fetches nothing (ruled 2026-11-21, question 6: build nothing; Home's line "N charts added or updated" names them).
- Any change to a server path or to the `public` flag (ruled 2026-11-21, question 8: decided with Retire Fly lane 5).
- Cleaning up old Include sets, replaced `rel:` versions, old engraved PDFs and old files in the bucket (spec, Open 1 and 4).
- A line in Settings saying the device library is up to date (spec, Open 2).
- A per-device or per-browser off. The switch is per account and for everyone; nothing here turns one browser off.
- What preview does after the flip. Preview builds read the staging Firebase project and fetch Cores from the same bucket as prod (`RELEASE_BUCKET_ORIGIN`, `frontend/src/services/releaseDownloadLogic.ts` line 10). Not checked: whether the bucket's CORS allows the preview host, and what the stale staging backend does with the fallbacks. If preview misbehaves, `renderOnDevice: false` on staging's `catalogMeta/switches` puts it back on the server path.

## Rulings on the eight questions

All ruled by Nico on 2026-11-21 (PR #1040). The questions follow as they were asked, for the context each answer rests on.

1. No: `createProfile` stamps a new profile. In Task 2.
2. No: Library updates is hidden without Drive, and the `connect` face goes. In Task 1.
3. Further than the recommendation: nothing about Eric's releases is offered on load, to anyone. The banner is deleted. In Task 1.
4. As recommended. The rule is at the head of Task 5.
5. The server-path smoke account only. Task 5, Step 6.
6. Build nothing.
7. Yes: the fetch of his charts waits for the consent gate. In Task 3.
8. Phase 3 changes no server path; the rest goes to Retire Fly lane 5.

## The questions as asked

1. **Does a brand-new account see the notice?** The ruling of 2026-11-14 is "the notice shows to everyone once, including the accounts already switched on". A person who signs up after the flip has never had charts drawn any other way, and would meet onboarding, the consent gate and then a dialog announcing a change they never saw. Recommendation: no. `createProfile` (`frontend/src/services/userProfileService.ts` lines 96 to 115) stamps `deviceRenderNoticeSeenAt` when it creates a profile, as one more step of Task 2, so only accounts that exist on the day of the flip see the notice. The stamp goes in the `!snap.exists()` branch only (lines 108 to 111). The same function also runs for a doc that already exists (lines 112 to 113: onboarding asking again for an instrument, #999, and a profile a band join made first), and stamping there would take the notice from an existing account that is owed it.

2. **In Settings, does "Library updates" still show to a person with no Drive?** After the flip and the allowlist lane, every person with no Drive sees that block in "Library and storage", with "Check now", and after a check: "Eric released bundle-N. Connect Google Drive to add his charts to your library." Their device already holds his charts, current to the last catalog change, so the sentence is not true for them. The Storage block just above it has its own "Connect Google Drive" button (`StorageSection.tsx` lines 114 to 121). Recommendation: no, hide the block without Drive. Then the `connect` face goes entirely, Drive connect lives in the Storage block alone, and Task 1 takes the variant written at its end. As planned without an answer, Task 1 changes the banner only, which is the ruling read to the letter.

3. **On load, is the import offered to a person with Drive who has never imported?** `updateOffer` answers `first` for a profile with no `lastImportedRelease` (`frontend/src/utils/releaseCheckLogic.ts` lines 42 to 46). After the flip, anyone who connects Drive for their own PDFs sees "Eric released bundle-N. Update your library?" on load; "Not now" hides it for that release only (lines 118 to 121), so it returns with each of Eric's releases, about weekly. Saying yes writes all of his charts into their Drive (`useBundleImport.ts` line 86). The device library already gives them his charts; the import is for people who want copies to edit. Recommendation: on load, offer only an update to a library the person already imported (`update`, not `first`); the first import starts from Settings, Library updates. That is one more small task after Task 1: a pure function beside `offerFaceOnLoad`, with its test.

4. **What does a failed device check do to the flip?** The roadmap says Chrome on iPad must be "settled" and Android "seen working". Recommendation, as the rule for Task 5: the flip waits for a result on all three checks, and is held only by a result where the app itself breaks, meaning a chart does not open or the tab reloads. A device where the soak fails but charts still open through the server, with "Rendering on the server for now.", does not hold the flip: it gets an issue, and that person is drawn by the server as today. If Chrome on iPad breaks the app, the flip is held and one task is added first to keep that browser off the engine.

5. **Which accounts stay off at the flip?** After it, off needs a doc that says `false`. Recommendation: the server-path smoke account only, per the 2026-11-16 ruling that it is the switch-off account for smokes. Every other account, the seven included, is on.

6. **How is a catalog change that fetches nothing announced?** Left open by Phase 2 (`docs/decisions.md`, 2026-11-14). On the device library, Updated Charts never opens by itself (`whatsNewLogic.ts` lines 97 to 98), and the badge follows only a pass that fetched at least one Core (`useDeviceLibrary.ts` lines 111 to 114). A new or changed BarStock chart, or a LilyPond chart published from SongForge, is not one of Eric's rows (`libraryRowsOf`, `frontend/src/utils/deviceLibraryLogic.ts` lines 32 to 43), fetches nothing and so raises no badge. After the flip that is true for everyone. Home still names them: its line "N charts added or updated" opens Updated Charts on a tap (`HomePage.tsx` lines 421 to 428; `homeLogic.ts` lines 176 to 189). Recommendation: accept that for Phase 3 and build nothing; if people miss changes, the badge can be widened later.

7. **Does the device library wait for the consent gate?** The switch is decided above the profile (`main.tsx` lines 93 to 95) and the loop's hook runs above App's early returns (`App.tsx` line 288; the gate returns at line 1098). So after the flip, a person standing at the consent gate may already be fetching Eric's Cores to the device before they have agreed to the terms. Not traced: whether the catalog goes live while the gate is up; if it does not, the loop is already waiting. Recommendation: make it certain, for the fetch of his charts only. The loop's `enabled` input becomes `deviceLibraryOn && consentGateNeed === 'none'`. That is a small change but not one line: `useDeviceLibrary` is called at `App.tsx` line 288 and `consentGateNeed` is declared at lines 554 to 556, from `consentPassedUid` (line 551), so that state and the computation move above line 288, with one test at App level (on the switch, at the gate: no pass runs; after Agree: one does). It rides with Task 3. What it does not hold back: the mirror and the renderer. The mirror is decided above App (`main.tsx` line 94) and the renderer is installed by an effect above App's early returns (`App.tsx` lines 330 to 351), so both exist for a person at the gate as soon as the switch is on. No chart can be opened from the gate, so nothing is engraved there; not traced: whether anything loads the engine before the first engrave.

8. **What is left of #833?** `docs/roadmap.md` lines 104 to 109 say to decide, when Phase 3 is planned, which server paths may still hand out a non-public chart and whether the `public` flag keeps a job beyond the Browse filter. Phase 3 needs the server's render route to keep drawing every chart for every signed-in person: it is the fallback, and the remote off switch lands on it. Recommendation: Phase 3 changes no server path and the `public` flag keeps its one job; the rest is decided with Retire Fly lane 5, which already holds the questions about what the server keeps.
