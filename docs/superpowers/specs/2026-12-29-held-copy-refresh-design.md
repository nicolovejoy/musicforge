# A held copy of a catalog chart follows the catalog

Date: 2026-12-29. Status: the four picks at the end were confirmed by Nico on 2026-12-29. Issue: https://github.com/nicolovejoy/musicforge/issues/180. Findings this builds on: the first comment on that issue (code read at `e28db19`); the claims marked "checked" below were read again in the code on 2026-12-29.

## The problem

With render on device on, importing one of Eric's bundles writes a copy of every catalog chart into the holder's Drive (`MusicForge` folder). From then on that copy is what the account sees and draws:

- The shelf drops the catalog row in favour of the Drive row, matched on chart id alone (`storage/catalogMergeLogic.ts`, `driveWins`; checked).
- `usableChartScore` returns the person's own copy first and never compares its hash with the catalog's (`services/renderChartLogic.ts`; checked). A release score that is behind is passed over; an own copy that is behind is drawn.
- The only thing that rewrites a held copy is the next bundle import, started by hand from Settings, Library updates, Check now (`utils/bundle.ts`, the `revise` step; checked).

So a correction Eric publishes never reaches an account that imported once and did not import again. Seen: Don't Think Twice (the verses fix of 2026-12-05) on Eric's and Nico's accounts, both of which last imported bundle 12 on 2026-11-21 (prod profiles, read 2026-12-29) while the latest is bundle 19. Wave is one of the ten charts changed between bundles 14 and 18 and is very likely the same.

This breaks a rule already made: Eric's chart is the read-only Edition, resolved live. A held copy nobody edited is the Edition's bytes and nothing else; the holder's changes (key, octave, options, notes) live on the setlist item and the profile, not in the file.

## The design

**After each device library pass, an unchanged held copy that differs from the catalog is rewritten in place with the catalog's current Core. Nothing is shown.**

The device library pass already downloads every library chart's current Core to the device and checks it against the catalog's hash. The new step copies those bytes from the device over the Drive file. Bytes go from the public bucket to the device to the holder's own Drive; nothing touches our server.

### Which copies are refreshed

A held Drive chart is refreshed when all of these hold:

1. It is a LilyPond chart with a chart id that a catalog row carries.
2. It has a version tag (`mfSha256`), and the text held on the device hashes to that tag. This is the test for "nobody edited it". The tag alone is not enough: a file edited in Drive itself keeps its tag.
3. Its tag differs from the catalog row's `chart_sha256`.
4. The device holds the release score for that chart at the catalog's current hash.
5. It is not the chart open on screen. That one waits for a later pass.

Everything else is left alone: an edited copy, a copy with no tag, a chord chart, an uploaded PDF, anything with no catalog twin.

"Differs" is read as "behind". Hashes carry no order, but `publishedSongs` is the runtime source of truth, so the catalog's current Core is by definition the one an unedited copy should be. This also heals a copy rolled back by importing someone's older export.

### The write

- Drive: `updateImportedChart(fileId, { bytes, identity })`, the call the bundle import's `revise` step uses. Same file id, same title, new bytes, new `mfSha256`. Drive keeps the earlier revision.
- Device: the `drv:<fileId>` score is written in the same step, so the next open draws the new text without waiting for the Drive sync.
- Throttled as the import's writes are (`IMPORT_WRITE_CONCURRENCY`). One failed write is logged and tried again on the next pass.
- Just before each write the file itself is read by id (`readChartNow`, Drive `files.get`), because the listing can be days old in a tab left open and the "nobody edited it" test compares the device's copy with that same listing. The write happens only if the file is not in the trash and its modified time, tag, chart id and title are what the listing showed; otherwise the copy is left and counted as `changed`. A file that is gone is left the same way. The write takes its title from that read.
- A rate limit that outlasts the Drive client's own retries (a 429, or a 403 whose reason is a rate limit) stops the rest of that pass (`stopped: throttled`). Nothing is latched: the next pass tries again. A 401 or any other 403 still stops writes for the page load.

### What keeps working (from the findings, section 5)

A refresh in place keeps the file id, so setlist items, notes, per-song preferences, renditions and version pins are untouched. Engraved PDFs kept on the device are keyed on the version, so they miss and are drawn again; a setlist saved offline needs its changed charts drawn again before the next offline use. The chords view finds the form for the current hash and stops needing the "Your copy is older" stand-in. A Groove Sync leader stops sharing one version while reading another.

### When it runs

Only with: Drive connected and writable, render on device on, the device library on, online. It rides the device library pass, so it runs in the background on load and whenever that pass runs, with no offer and nothing over an open chart.

Off switch: a new key `heldCopyRefresh` in Firestore `catalogMeta/switches`. In the doc as the server sends it, only the literal `false` is off, as for the two existing keys. Unlike them it fails closed: the refresh is on only once the server has answered for this account in this page load, so it is off before the doc arrives, after a failed or silent read, offline, and on a value that came only from the device's Firestore cache. The reason: it writes to a person's Drive with no prompt, a cached value may predate a flip to off, and a copy left alone is refreshed on a later pass at no cost.

### Code shape

- `frontend/src/utils/heldCopyRefreshLogic.ts`: a pure planner. In: the held Drive charts, the device's score heads, the catalog's hosted rows, the open chart's id. Out: the list of `{ fileId, chartId, fromHash, toHash }` and, counted separately, the copies skipped as edited and as untagged.
- `frontend/src/utils/heldCopyRefreshPass.ts`: runs the plan against the store and the mirror.
- Mounted in `frontend/src/hooks/useDeviceLibrary.ts`, after `runLibraryPass` settles.
- No change to `usableChartScore`, `mergeCatalog` or the chords fallback.

### Tests and proof

- Unit tests on the planner for each of the five conditions, two held copies of one chart id, and the open chart.
- A pass test with a fake store and mirror: the Drive write and the device write both happen; a failed write leaves the copy for the next pass; a file that changed, was trashed or is gone since the listing is not written; a rate limit stops the pass and the next pass runs.
- Rig: the gmail account holds bundle 3 from 2026-11-07, so it carries old copies today. Branch build on the prod origin: load, wait for the pass, then Don't Think Twice and Wave open with the current text, the Drive file's id is unchanged and its revision count went up by one. Control on a build of main: both stay old.

## Not in this change

1. Telling the holder about an edited copy that is behind. The planner already counts them; a line in Settings, Library updates ("3 charts you edited are older than the catalog's") is the natural second step.
2. Check now reading "Your library is up to date." from the release number alone. Once the refresh runs it is true for unedited copies; the wording for the rest goes with item 1.
3. A copy with no tag, and the duplicate row a later import adds beside it.
4. Whether an import of a non-release bundle may replace a current copy with an older one. After this change the next pass puts it right.
5. Not writing catalog charts to Drive at all. It would remove the problem at the root, and it undoes the render-on-device import design; a separate question.

## Picks, confirmed 2026-12-29

1. The refresh is silent and writes to the holder's Drive without asking. It follows the device library, which already updates its own copies this way, and the rulings that nothing is offered on load and nothing opens over a chart.
2. An edited copy is never touched and, for now, nothing says it is behind.
3. A copy with no tag is never touched.
4. The Updated Charts list does not name a chart refreshed this way (it cannot see Drive rows today).
