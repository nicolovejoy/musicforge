# Key-form canonicalization

Status: **shipped.** Written 2026-07-30, completed 2026-09-08. Belongs to #240 (closed) and #397 (closed).
Repair applied 2026-09-08 — 3 fields across 3 documents (users 2, setlists 1; publishedSongs 0, derivedCharts 0).
The work was done while an iOS app existed; the iOS app was retired 2026-11-12, so each "iOS" leg below is history and only web and the backend carry the rule now.

## The problem

A musical key has two spellings in this codebase:

- **API form** (also called lily form) — `c`, `ef`, `fs`, `bf`, and minor as a trailing `m`: `efm`, `fsm`. This is what LilyPond songs use, what `/api/v2/catalog` serves, and what the PDF render path sends to the backend.
- **Chart form** (also called display form) — `C`, `Eb`, `F#`, `Bb`, `Ebm`. This is what a BarStock chart's `Key:` header carries and what the barstock viewer's key picker produces.

Both spellings are written to the **same fields**. `setPreferredKey()` receives API form when you transpose a LilyPond song and chart form when you transpose a BarStock chart. Same for the setlist item's `concertKey`.

This survived for years because the two song types never shared an identity: a title was either a LilyPond song or a BarStock chart, so whichever form went in was the form that came out.

Derived charts (#267) broke that assumption. A derived chart shares its **source LilyPond song's** songID and title. Its viewer is the barstock viewer, so it produces chart form — into fields the PDF viewer, setlist and URL all read as API form.

## What it has cost so far

1. **Derived-chart transpose was disabled until PR 4.** `App.tsx` withheld `onKeyChange` when `viewer.derived`, and the (now retired) iOS app did the equivalent, so transposing a derived chart was view-local and didn't persist — a deliberate gate: without it, transposing a derived chart silently corrupted the source song's stored key. PR 4 removed both gates once every write site normalized; a key picked on a derived chart now persists on the source song like any other, and the sheet follows it.
2. **#272's PDF fallback sends the wrong form.** A Groove Sync leader on a barstock or derived chart broadcasts chart form; the follower's PDF fallback hands that straight to `generatePDF`, which expects API form. Pre-existing since #186 A3, and it only fires when a follower's derived-chart read fails (offline), so it has never been reported.
3. **#264 was the same disease.** 128 minor-key songs served as major because a conversion dropped the mode, plus 3 BarStock docs stored word forms like `F min`. Fixed at those two sites (`a80fa8c`, `72df586`) with a data pass — but the underlying "any field may hold either form" was left standing.

Three symptoms, one cause. Patching each site means N places that must agree forever.

## The correct fix

**Pick one canonical form, make every read tolerant, repair the stored data, and pin it with a shared fixture.**

### 1. Canonical form: API form (`ef`, `efm`)

Not because it's prettier — because it's already the form the backend, the catalog, and the render path speak, and it's unambiguous to parse. Chart form has real ambiguity (`B` vs `Bb` vs a chart that writes `B♭`), and case carries meaning we'd otherwise have to preserve.

The **display layer keeps showing chart form.** This is a storage decision, not a UI one. A BarStock chart's `Key:` header stays chart form — it's authored text a human reads and edits, not a stored preference.

### 2. Tolerant reads, everywhere, first

Before any write changes, every reader must accept both forms. The backend already has the primitive: `normalize_lily_key()` in `transpose_chart.py` handles display (`Ebm`), already-API (`efm`), and word forms (`F min`), and is minor-aware — it was built for #264. Web has the halves in `frontend/src/utils/keyConvert.ts` (`asciiKeyToApi` / `apiKeyToAscii`). (The plan also audited the iOS app for an equivalent; iOS is retired.)

Tolerant reads must ship and be live on **web and the backend** before step 3. Half-shipped tolerance is the #223 lesson: an older client that can't read the new form silently loses the user's preference.

### 3. Normalize at every write site

One helper, called at the boundary. Not scattered `if (derived)` conversions — the write functions themselves (`setPreferredKey`, setlist item persistence, Groove Sync broadcast) normalize whatever they're handed. Then the derived-chart gate at `App.tsx:979` and its (retired) iOS twin simply come out, and #272's fallback needs no special case.

### 4. Repair the stored data

A script in the shape of `tools/repair_barstock_minor_keys.py` (#264's, which already proved the pattern): dry-run by default, `--apply` writes, read-back verified. Scope:

- `users/*/preferredKeys` — both the songID-keyed and title-keyed entries (dual-write from #223 means most songs have both; **both must be repaired or the read fallback resurrects the stale one** — see the #223 clears lesson).
- `setlists/*/items[].concertKey` (and whatever else on the item carries a key — audit `ChartRendition` at implementation time).
- `publishedSongs` BarStock docs and `derivedCharts` — Nico has explicitly OK'd correcting barstock data as part of this.

Snapshot first. `setlists-pre-r3c.json` has already proven its worth once.

### 5. Pin it

A fixture in `tests/fixtures/` read by the test suites (it was read by the iOS suite too, while that app existed), in the style of `placement-contracts.json` and `groove-sync-contracts.json`. It should assert: canonical form for each key including minors, that a chart-form input normalizes to it, that a word form does, and that reads accept all three. That fixture is what stops the next feature from reintroducing the split.

## Sequencing

Tolerant reads (all three surfaces, shipped and live) → write-site normalization → data repair → drop the gates → fixture guards it. Steps 1–2 are safe to ship independently; the repair is the only irreversible one, and it's the one that gets a snapshot and a dry run.

## Open questions

1. (Closed 2026-11-12: this asked whether iOS had a single conversion helper. iOS is retired, so it no longer matters.)
2. Does `ChartRendition` carry a key anywhere besides `concertKey`? The Edition/Overlay model (`docs/edition-overlay-model.md`) has per-aspect overrides that may hold one.
3. History entries (`docs/HISTORY.md`) store a rendition — repair scope or leave as an append-only log of what was true at the time? Leaning leave: history is a log (`feedback_history_is_a_log.md`), and a rendered-at-the-time key isn't wrong, just old.

## Why not just patch the two sites

~25 lines each, and both work. But they leave the store accepting either form, which means the next feature that shares an identity across song types rediscovers this the same way #267 did — by corrupting something. The gates cost us a disabled transpose and one offline-only bug; neither is urgent enough to justify locking in the split.

## What shipped (2026-09-08)

Phase 1 (tolerant reads, `2c26a86` / `c2481a1`) plus four PRs:

1. **One written-key spelling rule (#397).** `frontend/src/utils/writtenKey.ts` and
   `MusicForge/MusicForge/Utils/WrittenKey.swift` are `app.py:concert_to_written`
   ported verbatim, pinned by the `written` / `writtenMinor` arrays in
   `tests/fixtures/key-form-contracts.json` across all three suites. Three
   divergent implementations deleted (`concertToWritten`,
   `KeyChangeCapsuleLogic.writtenKey`, and the flat/sharp table each carried).
   Concert B on a B♭ horn now reads C♯; a D♭ song stays D♭ (#33).
2. **Write-site normalization.** The Groove Sync broadcast, the
   add-to-setlist producers, and (in the since-retired iOS app)
   `SetlistItem.encodeRendition` / `Edition.toFirestoreData`. The last three
   were not in the original audit — see the plan's PR 2 note.
3. **`tools/repair_key_forms.py`.** Dry-run default, snapshot-gated `--apply`,
   both dual-write halves of `preferredKeys` in one `FieldPath` update, whole-
   array rewrites for setlist items covering all four key fields
   (`rendition.concertKey`, `params.whatKey`, the legacy flat `concertKey`, and
   the book-projected `edition.concertKey`), and `defaultKey` on barstock
   `publishedSongs` and `derivedCharts` (that collection was retired 2026-12-05
   and the tool no longer reads it). History never touched; barstock `Key:`
   headers never touched. Modelled on `tools/repair_preferred_keys.py`.
4. **The derived-chart transpose gates are gone** (web, and the iOS app while it existed).

### #272 — no residual special case

The audit found nothing left to delete. Phase 1 already closed it by
normalizing on read at `grooveSyncService.ts:303` and `GrooveSyncService.swift:47`,
so the follower's `api.generatePDF(..., song.concertKey, ...)`
(`GrooveSyncFollower.tsx:831-833`) already receives API form; phase 2 closed the
hole at the source. This note is the deliverable — there was no code change to
make, and none was manufactured.

### Tolerant reads stay, permanently

Every tolerant read is the compatibility layer for any client that predates
the repair (the iOS builds that were on TestFlight devices are retired, but a
stale web tab is the same case). Deleting one
requires proving the field has no other writer at any shipped version; nothing
qualified. **Nothing was removed.** Do not revisit this without that proof.
