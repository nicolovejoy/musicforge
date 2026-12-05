# Groove Sync

Status: describes the Firestore-era model; superseded in direction by `docs/user-held-data.md` (2026-09-09).

Real-time chart sharing during gigs. On web, any member can lead or follow.

## How It Works

1. Leader starts sharing from setlist OR any PDF viewer (toolbar → "Share with Band")
2. Followers see modal prompt to join
3. As leader opens songs, followers see them auto-transposed for their instrument
4. A session whose leader has been silent for 15 minutes is no longer shown (see "Edges")

## Page 2 Mode

Follower option (off by default). When enabled, follower sees leader's page + 1. For page turners or second music stands.

- Toggle in Groove Sync join modal or Settings → Groove Sync
- Blank screen shown when: leader on last page OR single-page chart
- Stored in the browser's localStorage (`musicforge_page2_mode`; a local preference, not synced)

## Files

- `grooveSyncService.ts` - Firestore listener, timeout logic, SharedSong/Playhead types
- `grooveSyncPlayhead.ts` - pure playhead measure-derivation math (no Firestore, no timers)
- `GrooveSyncContext.tsx` - React context
- `GrooveSyncFollower.tsx` - full-screen chart view with Page 2 toggle and metronome. It opens the follower's own copy of the leader's chart, resolved on their own shelf by the chart's reference (`resolveFollowerChart`, `grooveSyncFollowerLogic.ts`; see "Chart reference" below). BarStock text renders natively as the paged sheet (`BarstockPagedBody`), so leader key changes apply instantly and the follower turns its own pages; a leader on the chords view of a LilyPond chart is followed from the same form file (`useCoreForm`), drawn as that paged sheet; otherwise a hosted LilyPond chart goes through the PDF pipeline (`api.generatePDF`), a Drive-held LilyPond chart through the render route, an uploaded PDF straight from the follower's Drive.
- `grooveSyncFollowerLogic.ts` - the follower resolver, its load key and its History/telemetry gate (pure); `grooveSyncFollowerCopy.ts` - the follower's reader-facing strings

**Follower chart resolution (#272, #1087).** A leader on a LilyPond song's chords view (#1087) broadcasts `source: barstock` under that song's title, whose catalog row is `standard`/`custom` with no chart text. The follower opens that song's PDF (the generate route), as for any LilyPond chart, only when the leader sends no `view` (an older build) or the form cannot be had (below). It never opens an older conversion of the song, which would be another chart than the leader's (other bars, repeats dropped): the Firestore collection that held those, `derivedCharts`, was retired on 2026-12-05, its rule removed and its reads gone from the Web. Phase 3 (#1087) makes the follower read the same form file as the leader: a leader whose `view` is `chords` on a chart of Eric's (`chordsViewShareHash`: `source: barstock`, a `neonscribe/` chart id, a version that is a Core hash) resolves to the `chords` outcome, and the follower reads that Core's form file (`useCoreForm` over `readCoreForm`: the device's copy first, so it works offline, one GET second, written through) and draws the same chords view as the paged sheet with its own Lyrics choice (never the leader's: the session carries no such field). While the form is read the pane shows "Loading chart..."; when the form cannot be had (none, another hash, a Core with more than one score, a read that failed with no copy on the device) the outcome becomes its `fallback` (`followerChartAfterForm`), which opens exactly as a leader on the sheet would send it (generate or render), so the follower is never left waiting. The `derived` outcome below is never returned. So a follower resolves in three ways: native (local barstock chart text), the chords view (the form file), or PDF. The title-path resolver is `resolveFollowerChartSource` (`grooveSyncHelpers.ts`), pinned case for case in `tests/fixtures/groove-sync-contracts.json` (`followerChartResolution`). A leader on the chords view adds `view: 'chords'` to `currentSong` (optional; any other value reads as absent, and it is not part of song identity); a leader without it, an older build included, is followed as before. Since #683 this is the web resolver's title path for a hosted song with no chart id; a song with an id is resolved by id (see "Chart reference"), with the same rule.

**Follower load state (#1073, 2026-11-23, Web).** The follower's PDF view is one reducer, `followerLoadReducer` in `utils/followerLoadLogic.ts`: the one load in flight, the last document that loaded and the last failure. What is on screen is computed on every render from that state and the load key the leader is sharing now (`followerLoadView`), so a document or an error is shown only for the wanted key: the previous chart's document is not drawn under a new title, nor one chart's error under another. One load runs at a time and latest wins: while a load runs nothing else starts, and when it settles the next load is for whatever the leader is on then, skipping the charts passed on the way (`nextFollowerLoad`). The download and the Drive reads have no deadline of their own, so the follower sets two limits (`FOLLOWER_LOAD_CEILING_MS`, `FOLLOWER_SUPERSEDED_GRACE_MS`, `followerLoadGiveUpAt`): a load still wanted after 120 s fails with "Failed to load PDF", and a load the leader has moved away from gives up its slot after 30 s unwanted (the leader coming back to it cancels that), so the chart wanted now can start. A load that settles after the leader moved on, after it was given up on, or after the follower closed releases what it made and changes nothing on screen. While the chords form is in flight the pane shows "Loading chart...".
- `Metronome.tsx` - Web Audio API metronome with visual pulse

## Firestore

**Multi-leader (2026-08-31):** one session doc per leader.

```
groups/{groupId}/session/{leaderId}     // one doc per concurrent leader (doc ID = leader uid)
  - leaderId, leaderName, startedAt, lastActivityAt
  - leadId?    // #1081: made on the leading device at Share, written at create only; absent from an older build's doc. See "Edges"
  - currentSong: { title, concertKey, source, octaveOffset?, currentPage, pageCount?, visiblePages?,
                   lyricsLanguage?, params?, tempoBpm?, timeSignature?, layout?,
                   chartId?, version?, userHeld?, view?, songSeq? }   // layout: #987, see "Chart layout"; chartId, version, userHeld: #683, see "Chart reference"; view: #1087, see "Follower chart resolution"; songSeq: #1073, see "Leader writes"
                   // pageCount: absent for BarStock, and absent for a PDF while the leader's document loads
                   // source: 'standard' | 'custom' | 'barstock' | 'pdf' ('pdf' = an uploaded PDF, #683)
  - playhead?: { bpm, beatsPerMeasure, playing, originMeasure, originAt, songSeq? }   // songSeq: #1073, equal to currentSong.songSeq when written by this build
  - scrollAnchor?: { firstLine, lastLine }   // written only by stale clients (old web tabs, retired iOS builds); current web neither writes nor reads it — see "Scroll-follow"
  - scrollPos?: { row, atTop, atBottom }     // written only by stale clients (old web tabs, retired iOS builds); current web neither writes nor reads it — see "Scroll-follow"
```

**Who may write a session doc (#165, 2026-10-20).** `firestore.rules`, all for band members only:
1. The doc's leader (`resource.data.leaderId == auth.uid`) writes anything except handing `leaderId` to someone else.
2. Any member may create or replace a doc that names them leader, but only at their own uid (start leading) or at `current` (older builds only, see "The retired `current` doc"). Nobody can take over another leader's per-leader doc.
3. Anyone else may change only their own `participants.{uid}` entry (join, heartbeat, leave). A follower write that touches `currentSong`, `playhead` or `lastActivityAt` is denied.
4. Any member may delete a session doc (Stop Sharing, a follower ending it for everyone; builds before 2026-11-24 also deleted one after 15 minutes of silence, see "Edges").

Tests: `rules-tests/grooveSync.rules.test.ts` (write shapes) and `frontend/src/services/grooveSyncService.emulator.test.ts` (the service's own calls).

**Leader writes (#1073, 2026-11-24, Web).** There is one writer, `useLeaderWriter` (over `grooveSyncLeaderWriterLogic.ts`), and one service function, `writeLeaderSession`: the viewers say what they show (`shareSong`, `updatePlayhead`) and the writer alone decides what to write, comparing it with what it last wrote. The viewers' automatic share never starts a session; only a person's Share does. A create, a song change and any playhead change go out at once (on a microtask); a same-song change (a page turn, a key, octave, options or tempo change) waits in a 100 ms window from the first pending change, and the latest wanted state is what goes. A PDF leader shares a new song at once, on page 0 with no `pageCount`; the count follows when its own document reports one. Writes are issued in order and not awaited; a failed `song` or `update` write sets what was written to null and recreates the doc from the latest wanted state if this client still leads (which resets `participants`, as a new Share does), and a failed create is not retried by itself, so a denied write cannot loop. A failed create of a new session ends leading: Firestore rolls the doc back, it vanishes, and the leader presses Share again (nothing retries by itself). Stop Sharing, or the doc vanishing, stops the writer. `songSeq` is a positive integer that starts at 1 when leading starts, goes up on every song change and every recreate, and stays as it is for a same-song change; the playhead carries the `songSeq` of the song it was made for, and a song-change write sets or deletes the playhead in the same write. A follower on this build draws a playhead only when `songSeq` is equal on `playhead` and `currentSong` (both absent counts as equal), so an old leader's session reads as before and a mismatch yields no dot and no page turn by the dot (`followedPlayhead`, `grooveSyncHelpers.ts`).

**Rendition fields (2026-09-25).** Web leaders build `currentSong` from the viewer's whole `ChartRendition` through `encodeSharedSong` (`frontend/src/types/renditionCodec.ts`). `tempoBpm` and `timeSignature` are top-level; readers fall back to `params.tempoBpm` / `params.timeSignature`, which old leaders (the retired iOS app) wrote. Every leader write carries the whole `currentSong` map, page included (since #1073, 2026-11-24): there is no dotted-field merge and no separate page write (`syncPage` is gone). A change to the song already on the session (same song identity, chart id + title + user-held since #683: octave, options, lyrics language, tempo) writes the whole map and leaves `songStartedAt` and `songSeq` alone. A tempo-only change does not regenerate the leader's PDF, so followers stay on their page and their metronome takes the new tempo; a key/octave/options change re-engraves, the leader's viewer returns to page 1 and the next write carries followers there. A different song (a new title, or the same title under another chart id) replaces `currentSong`, re-stamps `songStartedAt` and raises `songSeq`. `firestore.rules` validates no `currentSong` fields, so the new fields needed no rules change.

A client runs a **collection listener** on `session/`, shows every per-leader
doc, and lets followers pick a leader. Every leader write goes to the leader's
own doc and no other; follower writes (join / leave / heartbeat / end) target
the doc they followed. Design record: `docs/archive.md`.

**The retired `current` doc (#1055, 2026-11-22).** Builds before #1055 kept
a copy of one leader's session at `session/current` for clients older than
multi-leader (the retired iOS app, web tabs from before 2026-08-31). No current
client reads it, so this build no longer writes it. A tab on an older build may
still lead and write it, and one that crashed may leave it behind, so the
listener reads past the doc id `current` before anything can act on it: it is
never shown, followed, counted, cleaned up or written, whatever fields it
holds. A real session there, from a client older than multi-leader, is not
shown either. A leftover stays until an older build's 15-minute cleanup or the
band's disband removes it. The `current` clause in `firestore.rules`
(`mayLeadHere`) stays for now, since older tabs still need it: without it their
extra write is denied. It can go once no such tab is left.

## Chart layout (#987, 2026-11-19, Web)

A person's Layout and Hide lyrics preferences are personal (`docs/data-model.md`). Page turns follow the leader's page number, so a follower on a different layout would miss them, and the share carries the layout for that reason. Design and rulings: `docs/superpowers/specs/2026-11-18-chart-layout-setting-design.md`.

**The wire.** `currentSong` gains an optional top-level field `layout`, `'spacious' | 'compact' | 'extraCompact'`, sent for LilyPond scores only (`standard`, `custom`) and never inside `params`. It is the layout the leader's on-screen chart was drawn with: the chart's explicit choice, else the leader's preference as of that drawing. A preference change alone does not re-share. The new layout goes out when the leader's chart is next drawn, because an open chart does not re-draw when the preference changes. `parseSharedSong` reads an unknown value as absent. Every leader write replaces `currentSong` whole (#1073), so moving to a song without a layout leaves the field off the session. `firestore.rules` validates no `currentSong` fields, so it needed no change.

**Follower.** While following, the follower renders with the share's `layout` (`followerRenderParams`, `grooveSyncHelpers.ts`), and its own preference applies again when it stops following. The follower's History entry stores no layout, and a change of the leader's layout alone writes no new History row. The layout is part of the follower's load key, so a changed layout redraws the chart. With no `layout` on the share (an older leader, a BarStock score or a PDF) the follower renders on its own preference; an older follower ignores the field.

**Lyrics stay personal.** A share with no `hideLyrics` in `params` leaves the follower's own Hide lyrics preference in force, so a singer following a horn player keeps their lyrics. An explicit `true` or `false` on the leader's chart binds everyone.

Known limits:
- A preference change that lands while the leader's chart is loading can share the wrong layout for that chart until it is next drawn.
- At Compact and Extra compact, page breaks differ by key (Spring Can Really Hang You Up the Most starts page 2 at bar 29 in C and bar 24 in A flat), so a transposing follower's turns can land a few bars off even on the leader's layout. A note about this, and a way for the leader to see it, are not built (plan Phase 4, open question).

## Chart reference (#683, 2026-10-11, Web)

A session names the leader's chart by its reference, not only its title, and each follower opens their own copy. Design and rulings: `docs/superpowers/specs/2026-10-11-groove-sync-chart-ref-design.md` (its plan was deleted 2026-11-16, see `docs/archive.md`).

**The wire.** `currentSong` gains three optional fields and one `source` value:

- `chartId`: the canonical `publisher/song-id` of the leader's chart, when its holding has one (hosted charts included, since stage 2).
- `version`: the sha256 of the leader's copy, sent only with a `chartId`, and also for an uploaded PDF with no id (the hash of its bytes; chart import Phase 1, Decision 10).
- `userHeld: true`: the leader's copy is in their own Drive, so there is no hosted copy to fall back to.
- `source: 'pdf'`: an uploaded PDF, nothing to transpose. A `'pdf'` source counts as user-held even without the mark (we host no PDFs).

The leader's `drv:` song id or Drive file id never goes on the wire. `parseSharedSong` reads the three tolerantly (a non-empty string, or exactly `true`; anything else is absent). They ride in through `encodeSharedSong`'s context (not `ChartRendition`: they say which chart, not how it renders), and `firestore.rules` needed no change.

**Song identity** is `chartId` + `title` + user-held (`sharedSongIdentity` / `isSameSharedSong`, `grooveSyncHelpers.ts`): two catalog rows can share a chart id and differ by title, two charts can share a title. The leader's writer, the follower's load key, its song-change banner and `detectChanges` all ask it. Moving onto a `'pdf'` song raises no key toast. An uploaded PDF with no chart id adds the hash of its bytes (its `version`) to the identity, so two same-titled PDFs are two songs.

**Leader.** Share with Band shows on every chart and every chart is broadcast (`grooveSyncShare` is true for every holding kind). Both viewers take the open chart's `chartId` and `version` from one App lookup of its shelf entry by songID, and `chartWireFields(kind, chartId, version)` turns them into the wire fields, so the two viewers cannot drift. A user-held chart with no id goes out as title only (an uploaded PDF also sends its hash), marked user-held: no id is minted at share time.

**Follower resolution** (`resolveFollowerChart(song, shelf, shelfReady, standIn?)`, `grooveSyncFollowerLogic.ts`; `standIn` is `usePreferredVersion`'s `{ pick, uid }`), one of:

| Outcome | When | Shown |
|---|---|---|
| pending | user-held, not on the shelf, shelf not ready (with no id: an uploaded PDF that sends its hash, or any user-held song when the follower passes `standIn`, since a chart of the song may still land; rule 6) | "Checking your library…" |
| not held | user-held and not on a ready shelf, or user-held with no id, and no uploaded PDF with the leader's hash, and (on a ready shelf) no chart of the same song (rule 6) | title, "Following <leader>", "You don't have this chart", and "Get this chart from <publisher>" when there is an id |
| stand-in | where the outcome would be not held on a ready shelf, the follower holds a chart of the same song (rule 6) | that chart, opened as its kind opens (native, generate, render or drive PDF, carrying `standIn`), never differing and never as the chords view, with one line in the differs note's place: "Your own chart of <title>" (with both keys when it is a PDF in another key than the leader's: "…: yours in Am, the leader's in Gm"), or "The catalog's chart of <title>" |
| native | BarStock text on the shelf, hosted or Drive | the paged sheet (`BarstockPagedBody`), with the playhead dot |
| derived | never returned since #1087 | (#272) |
| chords | a hosted or Drive LilyPond chart while the leader shares its chords view (`view: 'chords'`) | the chords view from the same form file, by the leader's Core hash, with the follower's own Lyrics choice; the PDF path (the outcome's `fallback`, generate or render) when the form cannot be had |
| generate | a hosted LilyPond chart, the leader on its sheet music or an older leader on its chords view | the generate route, as before |
| render | a Drive-held LilyPond chart | the follower's own Core through the render route, at the leader's key and octave, for the follower's instrument and clef |
| drive PDF | an uploaded PDF, by chart id, or by the hash of its bytes (`version`) when the id is absent or not held | read from the follower's own Drive |

1. A song with a `chartId` is resolved by id through the stage 1 resolver (`resolveChart`), never matched by title; the title only breaks a tie between entries that carry the id. An uploaded PDF the follower does not hold by id is matched by the hash of its bytes (`version`, `pdfByHash`).
2. If the follower holds both a hosted and a Drive copy of the id, the copy in the leader's store wins (Drive when user-held, hosted otherwise).
3. A hosted song with an id that is not on the shelf (a degraded or empty catalog) still opens through the generate route, which is keyed by title on the server.
4. A song with no id and not user-held takes the title path over hosted entries only, so it never opens the follower's same-titled Drive chart.
5. A held copy differs when it is a Drive copy, both versions are known, and they are not equal. The follower then sees a standing "Your copy differs from the leader's" note; unknown is not "differs".
6. A user-held song the follower does not hold, once the shelf is ready, opens the follower's own chart of the same song, by Part A's order, with a line (chart import Phase 3, Part B; `standInFor`, `standInLogic.ts`). The song is `songGroupKey` of the leader's title; the chart is the one a tap on the song opens (the follower's pin, then Part A's ranking). An exact match always wins (the id, then the same bytes), and a stand-in is never tried while the shelf is not ready: the follower stays on "Checking your library…" (Decision 8). It opens at the leader's key, or with none at its own (`standInOpenKey`: a Drive LilyPond chart's Core key, else its `default_key`). Rule 4 is unchanged: a hosted song with no id never takes a stand-in.

`shelfReady` is `followerShelfReady` (`grooveSyncFollowerLogic.ts`): the Drive list has come back, or the Drive cannot list (storage in `'error'`, a failed list), and the API catalog has settled. A Drive that cannot list counts as settled so the follower is never left on "Checking your library…"; if it comes back holding the chart, the chart opens by itself. Until the shelf is ready, the other store's copy is not used as a fallback (a hosted song opens by title, a user-held one is pending), so the follower never shows one copy and swaps to another a moment later. The generate route is asked for the follower's resolved copy by that copy's title. The load key includes the resolution's kind and entry (for the generate route, the title it asks for instead of the entry), so a chart that goes from pending to held when the Drive list lands opens without a song change. The follower owns and revokes every blob URL it is handed, shows a failed Drive read in its own error panel (the open functions run with `report: false`, so no app-wide toast), clamps the leader's page to its own page count on every PDF path, shows no key for a `'pdf'` song, and takes the metronome's tempo baseline from its resolved entry (none when it does not hold the chart; the leader's tempo still applies). A follower who does not hold the chart keeps the follower view, and the next chart they hold opens by itself. There is no "request a copy" action.

**Telemetry and History.** `groove_lead` carries no `songTitle` for a user-held song (the dashboard already reads a missing title as "started leading" and "—"). A followed user-held chart sends no `song_open` and no load-failure beacon. A followed chart the follower holds writes the History row a tap on their copy writes (titled with their copy's title, and naming it by its own song id, so a same-titled version is never recorded in its place); a chart they do not hold writes none. A stand-in (rule 6) counts as held: the row carries the stand-in's own title and song id and the key it opened at (`standInOpenKey`), and `song_open` goes only when its kind reports (a catalog chart does, a Drive chart does not).

## Playhead (#186 A1)

Optional block, sibling of `currentSong`, carrying the leader's live metronome
position so followers can extrapolate the current measure without a
per-tick write:

```
playhead: {
  bpm: number,             // > 0
  beatsPerMeasure: number, // integer > 0
  playing: boolean,
  originMeasure: number,   // song measure at originAt (0-based; supports mid-song jump rebase)
  originAt: Timestamp      // serverTimestamp when originMeasure's downbeat occurred
}
```

The leader writes this only on start/stop/jump/tempo change, never once per
tick. Followers derive the current measure locally while `playing`:

```
currentMeasure = originMeasure + (now - originAt) * bpm / 60 / beatsPerMeasure
```

`playing: false` freezes the derivation at `originMeasure`. Absent or null
`playhead` means no metronome is running for the shared song. Playhead is
cleared (deleted or replaced) on song change, in the song-change write itself
(#1073). Closing a BarStock chart while leading deletes the playhead; the
session goes on. Old clients that don't know about this field simply never read it. Codecs live in `grooveSyncService.ts`
(`parsePlayhead`/`serializePlayhead`); the derivation math is pure in
`grooveSyncPlayhead.ts`, pinned against fixture cases in
`tests/fixtures/groove-sync-contracts.json`. The leader's BarStock viewer writes
it (through the one writer, see "Leader writes") and the follower's BarStock
viewer reads it to draw the bar dot.

## Scroll-follow (pulled from web 2026-10-10, #705)

Scroll-follow mirrored a leader's hand-scrolled position on a BarStock chart onto followers (#271 / #280, rebuilt 2026-08-16). It was built for the scroll viewer, and pages are the default since #706: a leader on pages broadcast no position, so it still worked only from a leader on the scroll viewer (a phone-sized screen, or `?barstockPages=0`), at the cost of a convergence controller in the follower and of forcing a following user's own BarStock viewer into scroll mode. Nico ruled on 2026-10-10 to pull it rather than rethink it in page terms. Groove Sync on a BarStock chart now carries the song, the key and the metronome playhead. Web no longer writes `scrollPos` or `scrollAnchor` and ignores both on read, so a session doc from a stale web tab or from the retired iOS app (which still had the feature) is read without error; there was no migration and no rules change. The matching fixture sections were removed from `tests/fixtures/groove-sync-contracts.json` in #1073 (nothing read them), and the design record is summarized in `docs/archive.md`.

## Tempo from Chart Options (2026-09-25)

The Chart Options modal has a tempo row: a slider and a typeable BPM box showing one value, range 20–420 (the metronome's). A tempo is applied on commit (slider release, arrow key up, blur; Enter or blur in the box), not per pixel of a drag. It is a rendition edit like key and octave: a commit sends a raw `{ tempoBpm }` patch (form patches for key / octave / options never carry tempo, so a queued form patch cannot revert a later commit), `UPDATE_RENDITION` merges it into `viewer.rendition`, and from there it takes the carriers the fixes PR set up. It reaches the setlist item through `PERSIST_SETLIST_RENDITION` (owner only), followers through the shared song's top-level `tempoBpm` (`encodeSharedSong`; `decodeFromSharedSong` still reads legacy `params.tempoBpm`), and the leader's own metronome through `SYNC_FROM_RENDITION`. A tempo-only edit never regenerates the PDF (`isRenderAffectingPatch`, `hooks/useSongViewerHelpers.ts`).

The metronome preview on chart open (set in the metronome panel in the chart viewer) is personal, stored on the profile, and never runs while following a leader. Both viewers decide through one hook, `hooks/useMetronomePreviewOnOpen.ts`, which waits for the profile to load and previews once per song open. It is not a play session: it writes no playhead.

## Session end (#55, 2026-10-20, Web)

A session ends in one of three ways. All three delete the leader's session doc, which `firestore.rules` lets any band member do (#165).

1. **The leader stops sharing.** Unchanged.
2. **Leader timeout.** A follower's client checks the leader's liveness every 10 s: the later of `lastActivityAt` and the leader's own heartbeat (#229). Past 120 s the follower view reads "Leader offline" and offers End Session, as before. Past 5 minutes the follower asks `endSessionIfLeaderTimedOut`, which re-reads the doc from the server in a transaction. It deletes the doc only if the leader's last signal is more than 5 minutes older than this follower's own last heartbeat in the same doc. Both are server timestamps, so a follower that slept, went offline or has a wrong clock never ends a live session. Because follower heartbeats are a minute apart, the end lands 5 to 6 minutes after the leader's last signal. A tick that comes more than 75 s after the previous one (the device slept) concludes nothing and waits for fresh snapshots. Every follower then closes the follower view with the toast "Session ended: leader offline". That covers the one whose transaction ended the session, and any follower that sees the doc vanish while its own recent look (within 75 s) had the leader past 120 s. Without a recent look the session closes silently, as after Stop Sharing. Timing is in `utils/grooveSyncSessionEndLogic.ts`.
3. **A follower's End for everyone**, at any time while the leader is live (`EndForEveryoneControl.tsx`, beside Leave). A confirmation names everyone in the session, says it ends for all of them, leader included, and offers Cancel or End for everyone. It is the shared scrim `Modal`, so Escape, the focus trap and focus return go through `useDialogChrome` and `dialogStack`. The leader's client sees its doc gone and stops leading. Other followers close silently, as after Stop Sharing. The tapping follower leaves first and then deletes, so its own delete echoing back is not read as a timeout. Leave still leaves for you alone.

## Edges (#1073, 2026-11-24, Web)

- **A leader's reload resumes** (ruled 2026-11-24). Leading is memory only, so a reload used to drop it while the doc lived on. The device that leads keeps a marker in local storage (`mf.grooveSync.leading`: uid, band, when it last led, and its lead id), set at Share and cleared when leading ends on that device (Stop Sharing, the doc gone, sign-out). After a reload, once the session list shows the account's doc for the marked band, the doc is read from the server (`readSessionFromServer`, a `getDocFromServer`), and `confirmResume` (`grooveSyncLeaderResumeLogic.ts`) takes leading back up if the server's doc carries the marker's lead id and the leader's last signal is within the 5-minute leader timeout, by this device's clock. The list alone decides nothing (#1081): the app's Firestore keeps a persistent local cache, so after a reload the first list can come from it, minutes old, and show this device's doc where the server already holds another device's. A server read that fails (offline) is asked again every 2 s (`RESUME_RETRY_MS`), since a server list equal to the cached one is never delivered again. The resume waits up to 15 s in all, then gives up and drops the marker, on a timer, whatever the list or the server said, so a marker left pending is never matched to a session the account starts elsewhere later, and a device that only ever sees its cache writes nothing. If the first write of a resumed run fails, leading ends and the doc is not created again (the list may have come from the cache, and the session may have been ended meanwhile); the leader presses Share. The app says "You are leading again" in the session-end toast's slot, the writer adopts the doc's song and `songSeq` and writes only a playhead clear (the reload stopped the metronome), the heartbeat restarts, and the open viewer's automatic share sends what the leader shows now. Followers are not dropped. A doc with no `songSeq` (a build before the one writer) is resumed too, and created again on the next song. Known cost, accepted with the ruling: a leader who closed the tab to stop and comes back within 5 minutes is leading again; the line is what tells them.
- **The marker is per device, and it ages.** The same account on a second device has no marker, so it never takes the first device's session over. A device that led once may still hold one (its tab was closed while it led), so the marker carries when that device last led, set at Share and on each leader heartbeat; a marker older than the 5-minute leader timeout, or one from a build before this, is dropped. A second tab on the same device does share the marker; one account leading from two tabs is still not handled.
- **The lead id names the session (#1081, 2026-11-24, Web).** At Share the device makes a lead id (`newLeadId`, a `crypto.randomUUID()`), writes it into the doc as the top-level `leadId` in the create, and keeps it in the marker. Only a create writes it: the leader's later writes (`song`, `update`, the heartbeat, the participant sweep) are `updateDoc`s that leave it as it is, and a recreate after a failed write carries the run's same id. A reload resumes only a doc whose `leadId` on the server equals the marker's, so a device whose tab closed while leading, opened again within 5 minutes while another device on the account now leads the same band, does not take that session over, even when its cache still shows its own doc: the other device's Share wrote another id. A doc with no `leadId` (made by an older build still running on another device) is never resumed by a marker that has one. Either way the marker is dropped on the server's answer, never on the cached list's. The 5-minute age check on the marker stays. Known cost: a marker written by the build before this one has no lead id, so a leader whose tab was closed under that build and reopened under this one is not resumed; they press Share. `firestore.rules` restricts no top-level session fields for a leader's create or update, so the field needed no rules change; followers and older builds read the fields they know and ignore it.
- **A Share on another device ends leading here, with no write (#1081).** While a device leads, if the account's doc for that band turns up with another lead id (or with none, from an older build), the account pressed Share on another device and replaced the session. Once this device has seen its own id on the doc, it stops leading locally (`handleSessionsUpdate`, `grooveSyncReducer.ts`): no Stop Sharing, no delete, no write at all; the writer stops, the heartbeat stops, the marker is cleared, and the device is an ordinary one that is offered the session to follow. Before it has seen its own id (the moment between Share and its own create landing), a doc with another id is the one its create replaces, and is left be. A "You are leading again" still on screen is cleared, and a Stop Sharing tapped in the moment before the screen catches up deletes nothing (it reads leading from the ref, not the render). The participant sweep runs only on a doc carrying this device's lead id, and never on a snapshot from the local cache, so neither the snapshot that shows the other device's doc nor a minutes-old cached one sweeps entries. No notice says that leading moved. Known limit: writes this device issues before its listener has seen the other device's doc still land on that doc. Firestore applies them first. That is not only a device back from offline: an iPad tab back from the background, whose leader turns a page at once, is the likely case. Stopping it would need a rules check of the lead id on every leader write; not built.
- **Following yourself on a second device** (asked 2026-11-24). A device that leads nothing is offered its own account's session too (`joinableSessions`, `homeLogic.ts`), so a person can lead on one device and follow on another. That follower writes nothing to the doc: `participants` is keyed by uid, so its join, heartbeat or leave would write, refresh or delete the leader's own entry, and the sweep of stale participants runs only on the device that leads. It is not counted among the followers, and it never proposes the leader-timeout end; a dead session leaves its screen when the doc is ended by someone else or goes stale.
- **A listener error keeps the last list and listens again.** `subscribeToGroupSessions` used to deliver an empty list on an error, which read as "every session ended": following stopped and leading cleared until a reload. Now the last delivered list stands and the listener is attached again after 1 s, doubling after each failure in a row up to 30 s, and starting over after a snapshot. `permission-denied` is the exception (no longer in the band): it delivers an empty list once and does not retry.
- **A stale session is hidden, not deleted.** A doc whose leader has been silent for 15 minutes is left out of the list on the device that judges it so, by its own clock. Before, that device deleted the doc, so one member whose clock ran 15 minutes fast deleted every live session they could see. Nothing deletes by a device clock now: the doc is replaced by its leader's next Share, and a followed session ends on server time (see "Session end"). A doc nobody follows stays in Firestore, one per leader and band.
- **An uploaded PDF from before chart import Phase 1 has no hash until it is opened** (Web). Its hash is written to its Drive file on its first open with a newer build, and the shelf re-lists once so the row carries it. Until its holder has opened it once that way, it is not matched by hash: on the leader's side no `version` is sent, and on the follower's side their own copy cannot be found by the leader's hash.
- **Tested across two clients** on the emulator (`grooveSyncTwoClients.emulator.test.ts`): a leader's writes, decided by the writer logic, seen by a second client's real listener under the real rules.

## Not Yet Implemented

- Leader sees who's following
- Web Page 2 mode: toggle exists but needs testing with a live web leader on a multi-page chart
