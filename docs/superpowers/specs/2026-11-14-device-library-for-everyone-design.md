# The release on every device, with no Drive

DRAFT 3, 2026-11-14. Web, Backend (the catalog sync) and the two workflows in Eric's repo, which we own. Phases 1 to 3 are built and live (Phase 3 went live with the flip, #1071, merged 2026-11-23); Phase 4 is not planned. Eric answered the proposal on 2026-11-14: "fine by me". The sections below are the design as drafted; "Phase 3, as built" says where the build departs from them. The text of sections 6 and 7 is left as drafted.

## Goal

Every signed-in person draws Eric's charts on their own device, with no Google Drive, no import step and no per-person switch-on by Nico. A chart Eric changes reaches every device quickly and without anyone doing anything. Drive stays as it is, for people who want their own charts or an edited copy.

## Ruled (Nico, 2026-11-14)

- Editing a chart requires Drive. The device copy is read-only.
- The device copy is a cache, not a holding: clearing site data or a new device fetches it again.
- Accounts with Drive get the device fill too.
- The device fetches only the charts that changed, and the catalog is what tells it. We do the workflow work.
- Updates apply by themselves, then a brief badge says how many charts are new and changed. No setting and no "ask first" in this version.
- The notice shows to everyone once, including the accounts already switched on.
- The app updating itself is a later phase of this spec (Phase 4).

## What stops this today (checked in the code)

- The switch is off unless `renderFlags/<uid>` says `renderOnDevice === true` (`RenderSwitchProvider.tsx`). There is no default.
- The fill needs Drive connected and a profile that holds a release (`decideFill`, `utils/includeFillLogic.ts`), and it writes each score under its Drive file's key, `drv:<fileId>`.
- The Drive sync drops every mirrored score whose file is not in the Drive listing (`planMirrorSync`, `storage/scoreMirrorLogic.ts`).
- The only public copy of the charts is the weekly zip.

What already works:

- A hosted row is looked up in the mirror by chart id (`findByChartId`, `services/renderChart.ts`).
- The catalog rows reach every open device live (a Firestore listener, `useFirestoreCatalogSource.ts`).
- Every one of Eric's rows already carries its Core's hash, `chartSha256` in Firestore and `chart_sha256` in the browser (841 of 841 on prod, 2026-11-14). It is the same hash the weekly zip's manifest carries. This spec calls it `core_sha256` below; no new field is needed.
- `catalogMeta/current` already holds one entry per provider with its `includeVersion` (`catalog_sync.py`, `hooks/catalogMetaLogic.ts`). It is read once per load, not listened to.
- The public bucket `musicforge-bundles` exists and the release workflow can write to it.

## Design

### 1. Files by hash in the bucket (workflow)

- The catalog workflow (`.github/workflows/update-catalog.yml`) uploads, on every push and before it publishes the catalog:
  - each Core to `neonscribe/cores/<sha256>.ly`;
  - the Include set as one small zip to `neonscribe/includes/<includeVersion>.zip`. The zip holds exactly the files the version hashes (the top-level `Include/*.ily`), so the name fixes the bytes.
- A file named by its hash never changes, so it can be cached forever. The workflow's role can put but not list, so it copies every file on each run (about 850 small PUTs) rather than skipping the ones already there.
- `neonscribe` is the provider id. It is in the path so a second publisher needs no new layout. Nothing else is built for a second publisher.
- The weekly zip stays as it is. It is the first-load bootstrap and the Drive import's source.

### 2. The catalog says what is current (Backend)

- Nothing to add to the rows: `chartSha256` is already there (see above).
- `catalogMeta/current` already carries each provider's `includeVersion`. The app starts listening to it instead of reading it once.
- This replaces the GitHub "latest release" check for the device library. The Drive import offer keeps using it.

### 3. Release scores under their own key (Web)

- A device-library score is stored as `rel:<chartId>`, with `fileId: ''`, `version` = its sha256, `includeVersion` = the provider's current one. Only LilyPond charts.
- `planMirrorSync` never fetches or drops a `rel:` head.
- The render lookup keeps its order: `findByChartId` puts pristine copies first, then orders by key, and `drv:` sorts before `rel:`, so a person's own pristine Drive copy still wins.
- One change to it: a `rel:` score is used only when its `version` equals the row's `core_sha256`. Otherwise the server draws the chart. A `drv:` copy is the person's own and is used as it is, as today.

### 4. The device loop (Web)

One loop, run when the catalog loads and again whenever the rows or `catalogMeta/current` change:

1. Compare each hosted LilyPond row's `core_sha256` with the `rel:` score held for its chart id. Collect the ones missing or different.
2. If the Include set for the current `includeVersion` is not on the device, fetch it, then stamp every `rel:` score with that version.
3. **Bootstrap:** if more than a set number are missing (say 50), download the latest weekly zip and write every chart whose hash matches its row. Then go on with whatever is still missing.
4. **Delta:** fetch the rest one file each from `neonscribe/cores/<sha256>.ly`, a few at a time, verify each file's hash, write in chunks.
5. Delete `rel:` scores whose chart id is no longer in the catalog.

Rules:

- It never blocks a chart. A chart whose copy is missing or out of date is drawn by the server until the loop catches up, so nobody ever sees an old chart: the device draws only a copy whose hash matches the row.
- A chart that is open is not redrawn under the reader. It picks up the new copy on its next open.
- There is no marker in localStorage. What the device holds is read from the mirror itself, so a browser that cleared its storage starts over on its own.
- A failure is one console line and is retried on the next load or the next catalog change.

### 5. The badge (Web)

- When a loop pass that fetched something finishes, a brief badge reads "4 new, 6 changed charts" and opens the existing Updated Charts list, which already computes those two lists (`hooks/whatsNewLogic.ts`).
- No badge after the first-ever fill: everything would count as new.
- Updated Charts no longer opens by itself on load for someone on the device library; the badge replaces that.

### 6. The switch defaults on (Web)

- `renderOnDevice !== false` once the person's first snapshot is in. A missing doc means on.
- Off for one person: `python3 tools/set_render_switch.py --uid UID --off --apply`. No rules or backend change.
- Its own one-line PR, merged last, so the way back is reverting it.
- e2e keeps its seam: off unless a spec forces it.

### 7. The first-load notice (Web)

- One modal, once per account, on the model of `MailingListsNoticeModal`: gated on a new profile field `deviceRenderNoticeSeenAt`, held back while a chart or Updated Charts is open, closes before it writes.
- Two buttons: "Got it" and "Send feedback", which opens the existing `FeedbackModal`.
- Copy lives in a copy file. Draft:
  - Title: "Charts now draw on your device"
  - Body: "MusicForge now keeps Eric's charts on this device and draws them here, so key changes are faster and work with a weak connection. New and changed charts arrive by themselves. If a chart looks wrong or slow, tell us."
- Ships in the same PR as the default (section 6).

## Phases

1. **Files by hash.** Section 1. Plan: `docs/superpowers/plans/2026-11-14-device-library-phase-1-files-by-hash.md`. Check: every one of Eric's rows on prod has a file in the bucket at its hash.
2. **The device library, behind today's per-person switch.** Sections 3, 4 and 5. Smoke on the device-path smoke account (no Drive) with its switch turned on: reload https://www.musicforge.org, one fill line in the Console, then "engraved here" on All of Me after a key change. Then measure the bootstrap on the oldest iPad and on the Surface; the whole zip is unpacked in one call and this has never been measured on an old device.
3. **Everyone.** Sections 6 and 7 together. Built: see "Phase 3, as built". Plan: `docs/superpowers/plans/2026-11-21-device-library-phase-3.md`.
4. **The app updates itself.** See below.

## Phase 3, as built

PRs #1047 (the default as one constant), #1049 (nothing about releases on load), #1050 (the notice and the consent-gate wait), #1061 (the notice waits for the server's switch values) and #1071 (the flip). The departures from sections 6 and 7 and from "What does not change". The first four bullets are the plan's departures, left for Nico to overturn and not overturned; the rest are his answers to the eight questions on PR #1040 (2026-11-21), then two rulings he made on the review of PR #1050 (2026-11-21), then what the later PRs added.

- **The flip is its own PR and the notice is not in it.** Section 7 said the notice ships in the same PR as the default; the notice shipped earlier (#1050), gated on the switch being on, so it reaches each account on the day that account is first on. Section 6's "its own one-line PR, merged last" holds: the line is `OWN_SWITCH_DEFAULT = true` in `frontend/src/contexts/globalSwitchLogic.ts`.
- **The default is one constant.** It decides both a missing doc and an own flag that gave no value within two seconds, so the two cannot drift. An own flag reads off only when its doc stores the literal `false`.
- **A silent own flag reads on after the flip.** The cost: an account turned off by hand, starting with nothing cached on a hanging connection, reads on until its doc arrives.
- **The notice's model is not `MailingListsNoticeModal`.** That component went with the consent gate (#580). The notice follows the consent gate's close-first, write-second order and the held-back rule of `MacDataAccessNotice`, and stores its "seen" on the profile as `deviceRenderNoticeSeenAt`, once per account.
- **A new account never sees the notice.** `createProfile` stamps the field when it creates a profile (question 1).
- **Library updates in Settings needs Drive.** Without Drive the block is hidden and the "connect" face of the offer is gone (question 2).
- **Nothing about Eric's releases is offered on load, to anyone.** The banner is deleted. A person fetches the latest release on purpose, from Settings, Library updates, "Check now". This goes further than the 2026-11-16 ruling and reverses "What does not change" on the library offer (question 3). The ruling also names fetching the latest "when a person opens a book"; nothing does that and it is not designed.
- **The fetch of Eric's charts waits for the consent gate.** The loop's `enabled` input is `deviceLibraryOn && libraryFetchAllowed`, from `deviceLibraryFetchAllowed` in `frontend/src/utils/consentGateLogic.ts` (question 7). Built stricter than the ruling (#1050): it needs a signed-in account, a loaded profile and a consent need of `none`, so nothing is fetched while the profile loads or during onboarding. The mirror and the renderer are not held back.
- **The rule for a failed device check:** the flip is held only by a result where the app itself breaks (a chart does not open, or the tab reloads). A device where charts still open through the server does not hold it; it gets an issue (question 4). The flip (#1071) merged on 2026-11-23, ahead of the walkthrough with real users and without waiting out the launch work on the seven accounts, by Nico's ruling that day (`docs/decisions.md` 2026-11-23). The checks had these results: the soak on Mac Safari 27.2 and iPad Safari 26.6.2 on engine mf2 (300 of 300 each); Chrome on iPad (300 of 300 on 2026-11-21, and in the app on mf2); the Android soak on mf1, and in the app by telemetry (0.3 s from the device's saved copy, 7 to 20 s for a fresh engrave, no fallback row in four days); the brake rehearsed on prod; and Eric's oldest iPad (Safari 17.14, #1072, 2026-11-23): the soak 300 of 300 on mf2, and with site data cleared the device library filled 842 charts with 0 missing in 30.2 s and All of Me changed key with no server line. Not run as designed: the no-Drive fill on that iPad. Eric's second account, with no Drive, was not on the switch when he opened it, so that open was the server path; after the flip its next open is the fresh-account smoke.
- **One account stays off:** the server-path smoke account, by a `renderFlags` doc that says `false` (question 5).
- **A catalog change that fetches nothing is not announced.** Nothing is built; Home's line "N charts added or updated" names such changes (question 6).
- **No server path changes.** What is left of #833 goes to Retire Fly lane 5 (question 8). The Drive allowlist is off (#1041).
- **Ruling A (Nico, 2026-11-21, on the review of #1050): the notice is owed only when what it says is true.** With the device library off for the account it is not owed and not stamped, and it becomes owed when the library comes back on.
- **Ruling B (same review): the notice is held back while any modal dialog is open**, not only the six App owns, built on the shared modal stack.
- **The notice waits for the server's switch values (#1061).** It shows only once Firestore reports a server answer for both switch docs, `renderFlags/{uid}` and `catalogMeta/switches`; nothing that draws or fetches waits on it. A cached "no such doc" that arrives after a value is held no longer replaces it, on either doc.
- **Not in the spec's draft:** the device library reports each fill, update and skip to telemetry (#1068).

## Phase 4: the app updates itself

What it shares with the chart loop, and what it does not:

- **Shared: the signal.** `catalogMeta/current` (or a sibling doc) carries the current app build, written by the deploy. The device is already listening to it after Phase 2, so it learns of a new build the same way it learns of a new chart.
- **Shared: the "not under the reader" rule.** A chart is not swapped while open; the app does not reload while a chart is open, a Groove Sync session is live or an editor has unsaved work. In those cases an "Update ready" chip shows and the reload happens at the next idle moment or the next launch.
- **Not shared: how it applies.** Charts are files fetched and written to the mirror. An app update is the service worker taking the new build and the page reloading. Different code.

This also covers the stale-build problem seen on 11-02 and 11-06, where a browser kept the old service worker until it was unregistered by hand.

## What does not change

- The server render route stays. It still draws: any chart the device has not caught up on, LilyPond charts published from SongForge (they are not Eric's and have no file in the bucket), and anything the engine fails on.
- The Drive import, the Drive fill, Drive wins, the allowlist and the library offer.
- Firestore rules.

## For the Phase 2 plan (from the Phase 1 review, 2026-11-14)

- **A missing file answers 403, not 404.** The bucket has no public list permission, so S3 does not say whether a key exists. The loop treats 403 and 404 the same: not there yet.
- **The bucket's CORS allows GET only.** A HEAD from the browser fails; fetch the file.
- **Hash the bytes** (`arrayBuffer()`), not the decoded text.
- **Filter on the chart id, not on the hash.** The five custom rows carry a `chartSha256` and have no file in the bucket; only ids starting `neonscribe/` do.
- **Two Include sets can share one `includeVersion`.** The weekly zip carries the whole Include tree (106 files today); the bucket's zip carries only the 102 `.ily` files the version hashes. No chart includes the other four. Verify the bucket's zip by recomputing the version from its entries (name then bytes, in entry order, which is the hash's order), not by a hash of the zip file: the compressed bytes can differ between runners.
- **Rows can name a hash the bucket never received** when they are published by a route other than Eric's workflow: `tools/sync_catalog.py` from the laptop, the staging sync, a laptop `fly deploy`. Preview shares the bucket with prod. The fallback to the server covers it; the Phase 2 smoke on preview should expect it.
- **The device library gates the catalog update** (ruled in the Phase 1 build, for Nico to overturn): the workflow stages and copies the files before it uploads anything, so a refusal or a failed copy stops that push from publishing. If that proves too strict, the steps move after the deploy and a miss falls back to the server.

## Later, not in this spec

- **Revert to a previous version** for a chart held in Drive: keep the latest four versions (current and three back) and let the person go back to one (Nico, 2026-11-14). Drive keeps file revisions itself, which may be the cheapest way to hold them; not investigated.

## Open

1. **Old Include sets, old `rel:` versions and old engraved PDFs** are left on the device after they are replaced. Size not measured; a cleanup can follow.
2. **A line in Settings** saying the device library is up to date, and when it last changed. Not in this draft.
3. **An Include change re-stales every chart at once.** A new `includeVersion` means every engraved PDF on the device is redrawn on its next open. That is the same as today on the server; noted so it is not a surprise.
4. **Old files in the bucket** are never deleted by the workflow. They are a few kilobytes each.
