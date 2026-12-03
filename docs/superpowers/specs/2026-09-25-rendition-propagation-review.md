# Rendition propagation review — executive summary

**Web.** 2026-09-25, branch `review/rendition-propagation` (into `codex/rethink-2b-screens`). Draft for Nico to edit and approve in place. Source: three read-only code investigations at `d503a776`; full notes in the lane workspace. Paths are under `frontend/src/`.

## 1. The pipeline as built

There is one canonical object, `ChartRendition` (`types/chartRendition.ts`), but nothing carries it whole. Each hop hand-picks fields.

- **Edit.** Chart Options builds a patch (`chartOptionsLogic.ts:36-68`) and the viewer hook applies it with one reducer action (`hooks/useSongViewer.ts:946`, `hooks/songViewerReducer.ts:1110`). The metronome edits tempo through the same action (`PDFViewer.tsx:275-277`). Barstock key changes use a different action (`songViewerReducer.ts:672`).
- **Viewer state.** The reducer merges the patch into `viewer.rendition`, then re-stamps some fields into older twins: key into `metadata.key`, options and lyrics into `metadata.initial*` (`songViewerReducer.ts:1233-1247`). Octave has a twin too, `viewer.octaveOffset`, which this action never updates. Seven such split homes exist (report B, section "split state").
- **Groove Sync.** App passes five loose props to the viewer (`App.tsx:1073-1080`); the share effect rebuilds a payload from them (`PDFViewer.tsx:826-837`), `buildSharePayload` (`utils/grooveSyncHelpers.ts:88-112`) and `serializeSharedSong` (`services/grooveSyncService.ts:575-592`) each re-pick fields, the follower's delivery gate and song key pick them again (`grooveSyncHelpers.ts:167-219`), and the follower decodes twice: raw fields for rendering (`GrooveSyncFollower.tsx:826-846`) and `decodeFromSharedSong` for history. The barstock viewer sends only title and key (`BarstockViewer.tsx:613-617`).
- **Setlist item.** One reducer effect per field (`songViewerReducer.ts:1150-1190`), executed in `useSongViewer.ts:268-287`, landing in `applyRenditionPatch` (`services/setlistItemsLogic.ts:111-148`), which merges options. Add to Setlist is a separate writer with its own field list (`AddToSetlistModal.tsx:88-100`).
- **History.** The only carrier that stores the whole rendition (`songViewerReducer.ts:1130-1139`). Reads back through the decoders. Works.
- **URL.** Key, octave, lyrics, tempo, time signature; not options (`routes/songRouteLogic.ts:113-145`).

## 2. Where it leaks

Each line: symptom; root cause; the red test on this branch (file, see section 4 of the lane ledger for status).

1. **Leader changes octave, followers keep the old one.** The share reads the stale twin `viewer.octaveOffset` (`App.tsx:1073`) that the rendition action never sets (`songViewerReducer.ts:1233`). The one action that did set it is unreachable: the octave callback is declared but never wired (`PDFViewer.tsx:78` vs `:96`). Test: reducer asserts the twin follows the rendition; hook test asserts the same through `handleUpdateRendition`; component test wires the hook into the viewer as App does and asserts the broadcast carries the new octave.
2. **Leader's own octave silently reverts.** Chart Options re-seeds from the same stale prop on reopen (`PDFViewer.tsx:1825`, `ChartOptionsModal.tsx:154`), and every later edit re-sends that old octave to the viewer, the setlist item and history. A PDF refresh regenerates at the stale octave (`useSongViewer.ts:896`). Test: hook test bumps octave, refreshes, asserts the regenerate call used the new octave.
3. **Turning a toggle off is not saved to the setlist item.** The modal sends only enabled toggles (`chartOptionsLogic.ts:41`); the setlist writer merges, so the old true survives (`setlistItemsLogic.ts:133-135`). The merge is deliberate (keeps barstock text prefs). Test: apply a no-toggles patch to an item with hide-lyrics on, assert it is gone.
4. **Add to Setlist drops octave, options and lyrics, and stores the catalog tempo.** The modal is handed only key and catalog tempo (`PDFViewer.tsx:1139-1146`, `AddToSetlistModal.tsx:95-99`). Test: render with octave +1 and an alternate chord set, add, assert the written item carries both.
5. **Tempo and time signature never reach followers.** The shared-song type has no slot (`grooveSyncService.ts:26-36`); the decoder reads legacy iOS param keys nobody on web writes (`chartRendition.ts:197-199`). Blocks the queued tempo-in-Chart-Options feature. Test after the placement decision in section 3.
6. **Metronome tempo edits never persist to the setlist item.** No tempo effect in the setlist branch (`songViewerReducer.ts:1148-1193`). This is the known P0 item in CLAUDE.md. Test: reducer, setlist-sourced PDF, tempo patch, assert an effect carries it.
7. **A setlist item's tempo override is lost when the song opens from the prefetch cache.** The prefetch fills catalog tempo only (`SetlistViewer.tsx:556-559`); cache hits replay it; the fetch signature ignores tempo (`utils/setlistPrefetch.ts:81`). Test: prefetch metadata for an item with tempo 180 over catalog 120 asserts 180.
8. **Reopening a barstock chart from history drops its tempo.** The barstock branch omits the tempo overrides the PDF branch applies (`useSongViewer.ts:495-498` vs `:537-540`). Test: integration, barstock history entry with tempo, assert the rendition has it.
9. **Metronome "reset to defaults" resets to the user's last tempo.** The rendition sync overwrites the catalog baseline (`metronomeReducer.ts:399-400`) and reset reads it (`:319`). Test: load 120, set 180, sync 180, reset, assert 120.
10. **Barstock leader broadcasts only title and key.** Latent: barstock has no octave or options UI today, but any addition repeats leak 1. No test; becomes an explicit carrier-table entry under section 3.
11. **Options are not in the URL.** A reload or shared link loses voicings. Product call; no test.

Fragile but not leaking: the share effect re-fires only because every modal patch counts as an options change (`songViewerReducer.ts:1123`); every re-share resets followers to page 1 and re-stamps the song start (`PDFViewer.tsx:830`, `grooveSyncService.ts:708`); barstock text prefs share the options bag with chart options; the octave tests in `useSongViewer.integration.test.tsx:132-184` exercise only the dead path and give false confidence.

## 3. Proposed enforcement

**One rendition codec per carrier, driven by a per-carrier field table, with a round-trip contract test; and the viewer holds exactly one rendition object.** Chosen because leak 1 was not a missing dependency (the effect listed octave) but a stale copy: only passing the whole object, and deleting the twins, removes that class, while the table makes "this carrier does not carry tempo" a decision the compiler demands rather than an omission nobody sees.

Shape (`types/renditionCodec.ts`): a `Carrier` union (sharedSong, setlistItem, historyEntry, url, generateParams); a table typed over every key of `ChartRendition` whose value is carried or not-carried-with-reason, so adding a field fails to compile until every carrier answers; one encode and one decode per carrier, the existing decoders becoming the decode half; a contract test that pushes a fully populated rendition through each codec and asserts the table's projection comes back, extending `chartRendition.test.ts` and `grooveSyncContract.test.ts`. Encoders take a `ChartRendition`, never loose fields, so App passes `viewer.rendition` to the viewers and the share effects key on it (guarded by `chartRenditionsEqual`). The setlist branch emits one persist-rendition effect instead of four. The follower renders from the decoder, not raw fields.

Tempo placement for Groove Sync: top-level `tempoBpm` and `timeSignature` on the shared song (the decoder keeps reading the legacy param keys), because follower params are forwarded to the PDF API and reserved keys do not belong there.

## 4. Fix list, ordered (each a PR into 2b)

1. **Kill the octave twin.** Delete `viewer.octaveOffset`, read the rendition everywhere, remove the dead octave callback and its action, seed Chart Options from the rendition. Greens leaks 1 and 2. Smallest change, ships the live bug fix first.
2. **Codec + tables + contract test.** New module, migrate the two share effects and the follower to it, App passes the rendition object. Greens the round trip; leak 10 becomes a table entry.
3. **Options clear semantics.** The setlist writer replaces chart-option keys and keeps barstock text keys (or the modal emits explicit false). Greens leak 3.
4. **Add to Setlist takes the rendition.** Greens leak 4.
5. **Tempo through every carrier.** Shared-song fields, persist-rendition effect, prefetch signature and metadata, barstock history branch, metronome baseline. Greens leaks 5 to 9.
6. **Then the queued features:** tempo in Chart Options (rides fix 5), metronome preview on open.
