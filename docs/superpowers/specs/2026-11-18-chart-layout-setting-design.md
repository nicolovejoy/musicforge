# Chart layout setting and Hide lyrics, at two levels — design

DRAFT 2, 2026-11-19 (DRAFT 1 was 2026-11-18). Platform: **Both** (Web and
Backend). Answers #987. Rulings: `docs/decisions.md`, the two lines of
2026-11-18 and the line of 2026-11-19 for the calls made during the build.

## Intent

A player wants a chart on fewer pages. The bass player asked for a one-page Besame Mucho
(#987). Eric answered in his repo with three variables (bundle-10, `4534d983`)
that drop his hand-placed line breaks, page breaks and section breaks, and he
points out that hiding lyrics is a fourth way to shrink a chart. This is the
player's choice, not a second edition of the chart.

Eric also asked that the choice exist twice: once for all of a person's charts
and once on a single chart, with the single chart winning.

## What the person sees

**Chart Options** (the per-song modal), in the rendition section, where Hide
lyrics is today. Two rows, shown together:

```
Layout   [ My default (Spacious) ] [ Spacious ] [ Compact ] [ Extra compact ]
Lyrics   [ My default (Show)     ] [ Show ]     [ Hide ]
```

"My default" names the person's current preference in brackets. It is the
state of every chart nobody has touched.

**Chart Viewing Options** (the Settings sheet), with the other always-on
preferences:

```
Layout        ( Spacious )  ( Compact )  ( Extra compact )
Hide lyrics   [ off ]
```

Both rows show only for LilyPond scores (`standard`, `custom`). The Lyrics row
shows only when the chart has lyrics, as the toggle does today. BarStock scores
and PDFs get neither.

The scope note at the top of Chart Viewing Options ("These options apply to you
only. They don’t affect your bandmates, and they aren’t stored on setlists.")
stays two sentences. The one exception is a subline under the Layout row: "While
you share a chart with your band in Groove Sync, they get your Layout so pages
turn together." (Ruled by Nico 2026-11-19, after the build-time call put it at
the end of the scope note; `CHART_VIEWING_COPY.layoutGrooveSyncNote`, rendered
under the Layout radiogroup in `ChartOptionsSheet.tsx`.)

## Goals

1. One Layout setting with three levels, mapped to Eric's variables exactly as
   confirmed with him:
   - Spacious: none set. Today's layout, and the default.
   - Compact: `noManualBreaks` and `noManualPageBreaks`.
   - Extra compact: those two and `noSectionBreaks`.
2. Layout and Hide lyrics each exist as a preference and as a setting on one
   chart. The chart setting wins.
3. A chart setting has three states: no preference, or an explicit value. An
   explicit "Spacious" or "Show" on one chart must beat a "Compact" or "Hide"
   preference.
4. A rendition carries only an explicit choice. The preference stays in the
   profile and never leaves the account. The one exception is the leader's
   resolved layout, which rides the live Groove Sync share (see "Groove Sync")
   and is stored nowhere else.
5. No migration. A stored item with no value reads as no preference and renders
   as it does today until its holder sets a preference.

## Non-goals

- BarStock scores and PDFs.
- A default per setlist or per band.
- Restating clef and key at page tops. That already works; see Constraints.
- Refreshing the prewarmed S3 PDFs for the new variants. They compile on demand.

## Anti-goals

- The three variables shown as three separate toggles anywhere.
- A person's preference reaching a setlist reader, a history entry or an
  export. A follower gets the leader's layout during a live session and no
  more.
- A render request that fails because it names a layout variable. A client or
  server that does not know the variables renders Spacious.

## Constraints found in the code

- **Hide lyrics today** is a chart setting only. The modal holds toggles as a
  set of enabled names (`enabledToggles`), and `buildRenditionPatch`
  (`frontend/src/components/chartOptionsLogic.ts`) writes each as `true`. Off
  and never-touched are both "absent", so an explicit off cannot be stored.
  (As found before the build. The build adds `explicitOff` beside
  `enabledToggles`, and `buildRenditionPatch` writes its names as `false`.)
- **A preference that changes the engraving already has a path.**
  `printNoteNames` and `multiMeasureChords` live in the profile
  (`frontend/src/types/userProfile.ts`), are pushed into the api layer by
  `UserProfileContext.tsx` (`setPersonalRenderParams`), and are merged under
  the chart's params at each render call (`services/api.ts`,
  `services/renderChart.ts`). On the server they are `PERSONAL_BOOL_PARAMS` in
  `app.py`.
- **Both wrapper writers are generic.** `generate_wrapper_content` (server) and
  `generateWrapperContent` (`frontend/src/engine/lilypond/wrapperLogic.ts`)
  write any boolean param as `name = ##t` or `##f`. Eric's variables are
  universal: they are read in `Include/utilities.ily` and reset in
  `Include/reset-song-variables.ily`, so no per-song declaration is needed.
- **The server rejects a name it does not know.** `/api/v2/generate` answers
  400 for the whole request (`partition_song_params`, `app.py`). The web param
  gate (`frontend/src/utils/paramGate.ts`) filters to the song's vocabulary
  plus `ALWAYS_ALLOWED_PARAMS`, and fails open when the vocabulary is unknown.
- **Clef and key at page tops are already handled.** Since 2026-09-26 every
  multi-page compile runs the page-start passes
  (`lilypond/page-start-clef-key.ily`, `page_start_passes.py`,
  `frontend/src/engine/lilypond/pageStartPasses.ts`), which restate clef and
  key at each page start wherever LilyPond put it. Checked 2026-11-18 with
  LilyPond 2.26.0 against bundle-10: Spring Can Really Hang You Up the Most at
  Compact, in C, breaks page 2 at bar 29 by itself; pass one has no clef there,
  pass two has it. Besame Mucho at Compact is one page.
- **Automatic page breaks move.** The same chart at Compact in A flat starts
  page 2 at bar 25 on pass one; with clef and key forced there the break moves
  to bar 24, and it took a third compile (the union of both) to put clef and
  key at the page top. The passes are built for this, but Compact will reach
  three compiles more often than Spacious, where Eric's breaks are pinned. And
  the page starts differ by key: bars 29 and 50 in C, 24 and 44 in A flat.
- **Groove Sync follows by page index.** A follower shows the leader's page
  number on their own engraving, clamped to their own page count
  (`GrooveSyncFollower.tsx`, `utils/grooveSyncHelpers.ts`), and can swipe away
  by hand. With Eric's pinned breaks, pages start at the same bars in every
  key. At Compact they do not, whoever chose it.
- **An option chosen outside a setlist is not kept.** Opened from Browse or
  Home, only the key is stored per song (`preferredKeys`); options live in the
  viewer state and the history entry (`useSongViewer.ts`,
  `handleUpdateRendition`). Hide lyrics behaves this way today.
- **Sources older than bundle-10** use `\break` where bundle-10 uses `\xBreak`.
  Setting the variables against them changes nothing and breaks nothing.

## Approaches

**A. The rendition stores Eric's variable names (chosen).** `options` holds
`noManualBreaks`, `noManualPageBreaks`, `noSectionBreaks` and `hideLyrics` as
booleans, written `true` or `false` when the choice is explicit and absent when
it is not. One pure function turns a level into the three values and back, and
one resolves chart over preference. Both wrapper writers already emit these
names with no change. It follows the existing rule that `options` is keyed by
LilyPond-side names. The cost: one setting occupies three keys, so a reader
must treat them as a set and tolerate a combination that is not one of the
three levels.

**B. The rendition stores one `layout` value.** Cleaner data, but `layout` is
not a LilyPond name, so the server and the device engine each need a mapping
before the wrapper is written, and the server must also learn `layout` as a
known string or an older client that fails open gets a 400. Two mappings to
keep in step, for the same result.

**C. The preference only, no chart setting.** Smallest, but it is not what was
ruled, and it cannot give the bass player one compact chart among spacious ones.

Chosen: A (Claude's call; Nico handed over the how). B's tidier data does not
pay for a second mapping on the server.

## Design

**Data.**
- Rendition (`ChartRendition.options`): the four names above, boolean, present
  only when explicit. The three layout names are written and cleared together.
- Profile: `chartLayout?: 'compact' | 'extraCompact'` (absent is Spacious;
  `'spacious'` is never stored, and an unknown value reads as Spacious) and
  `hideLyrics?: boolean`.
- A choice made from Browse or Home lasts for that viewing only, as Hide lyrics
  does today. Accepted (Nico, 2026-11-18).

**Reading a stored layout** (tolerant, one function): none of the three keys
present is no preference. Otherwise `noSectionBreaks` true is Extra compact;
else `noManualBreaks` or `noManualPageBreaks` true is Compact; else Spacious.

**Resolving what to engrave** (one pure function, used by every render path):
- Layout: the chart's explicit level if it has one, else the preference.
- Hide lyrics: the chart's explicit value if it has one, else the preference.
- Only the names that resolve to true are sent to the renderer. A resolved
  false is sent as absent, so an explicit Spacious and an untouched chart under
  a Spacious preference share one cached PDF.

**Server.** The three names join the known boolean params and
`ALWAYS_ALLOWED_PARAMS`, in a class of their own that the chart-options
registry and the catalog rows do not surface as toggles. `hideLyrics` keeps its
place. The web `ALWAYS_ALLOWED_PARAMS` twin gains the same three names.

**When a preference changes** (build-time call, 2026-11-19). An open chart is
not re-drawn; the preference applies from the next open. A setlist's cached
charts follow it: with no Layout or Hide lyrics preference set, a setlist's
saved-offline charts keep their existing cache keys, and a preference change
re-fetches every chart whose render request changes. That is more than the
charts whose drawing changes: a Hide lyrics preference changes the request of
an instrumental too, and a Layout preference that of a chart the level does not
alter. Each setlist fetch is signed with the preference it is drawn under, read
when the fetch starts; if the preference moves before the PDF is stored,
nothing is stored and the chart is fetched again, whether or not the setlist
page is still open.

Known limit: a Layout or Hide lyrics preference changed while offline leaves
saved-offline LilyPond charts unable to open until the device is online again
or the preference is put back, because they are looked up under the new
preference's key. The copies saved under the old preference are not deleted.

**Carriers.** Setlist items, history entries, the Groove Sync share and the
interchange file carry `options` as they do now; explicit `false` values must
survive each codec (`extractOptions` in `types/chartRendition.ts` already keeps
them). A setlist reader resolves against their own preference. An explicit
choice on a shared item binds everyone, as Hide lyrics does today. Groove Sync
differs for Layout; see "Groove Sync" below.

**Groove Sync** (ruled by Nico, 2026-11-18, with one build-time call).
- While following, a follower gets the leader's layout. The leader's resolved
  level rides in the live share as an optional top-level `layout`, for LilyPond
  scores only, and is stored nowhere else. The follower's own preference
  returns when they stop following, and the follower's history entry stores no
  layout. Why: with each on their own preference the page turns miss. On
  Spring Can Really Hang You Up the Most, Spacious starts page 2 at bar 13 and
  Compact at bar 29, so a Spacious leader sends a Compact follower 16 bars
  ahead, and a Compact leader turns 16 bars late for a Spacious follower. This
  narrows goal 4: the layout preference reaches followers during a live
  session.
- The leader shares the layout its on-screen chart was drawn with: the chart's
  explicit choice, else the leader's preference as of that drawing. A
  preference change alone does not re-share, because an open chart does not
  re-draw when the preference changes and a share of the live preference would
  move followers off the leader's pages (build-time call, 2026-11-19). The new
  layout goes out when the chart is next drawn.
- The lyrics preference stays personal while following. A singer following a
  horn player keeps their lyrics, and some page drift from that is accepted.
  A leader's explicit Hide or Show on a chart still binds everyone.
- At Compact and Extra compact the breaks differ by key (page 2 at bar 29 in C,
  bar 24 in A flat), so a transposing follower's turns can land a few bars off
  even on the leader's layout. A note that Spacious follows best, shown only
  when a follower is transposing, was ruled and is not built. The plan's Phase 4
  section holds the open question of how the leader is told
  (`docs/superpowers/plans/2026-11-18-chart-layout-setting.md`).
- Following by bar instead of by page number would fix the drift fully and is
  separate work; BarStock sheets already follow the metronome's measure.

**Presets** (Claude's call). A wrapper preset that sets `hideLyrics` writes an
explicit Hide when chosen. A preset that does not, but has a twin that does,
writes an explicit Show, so the two chips stay distinguishable. Any other
preset leaves the Lyrics row alone. Presets never set Layout: a preset's layout
names are skipped when it is applied and when its chip is matched. A
preference never selects a preset. The preset label
stored in the rendition (`options.singerPreset`, written by
`buildRenditionPatch`) is matched on the explicit state only, so a Hide
preference can never stamp a "No Lyrics" subtitle onto a shared item. The chip
highlight in the modal reads the explicit state only too (`isPresetCurrent`),
so under a Hide preference the with-lyrics chip of a pair can stay lit while
the chart is drawn without lyrics.

**Naming rule.** The "two chart surfaces, two names" rule in `CLAUDE.md` gains
one sentence: Layout and Hide lyrics are the two settings that appear on both
surfaces; the Settings sheet holds the preference, Chart Options holds the
explicit choice, and only the explicit choice enters a rendition. A clause adds
the one exception: while a chart is shared in Groove Sync, followers get the
layout the leader's chart is drawn with, and it is stored nowhere.

## Rollout

Backend first, then Web. Until the server knows the three names, a render that
goes through the server (switch off, or the server fallback) would 400 if the
web sent them. The device render path needs no server change. The staging
backend is stale, so the server path cannot be smoked on the preview host.

## Left to the builder, and what was built (2026-11-19)

- The modal's form state: an `explicitOff` set beside `enabledToggles`
  (`chartOptionsLogic.ts`); its names are written as `false`.
- The control: segmented radio buttons (`role="radio"`, the existing modal
  pattern) in both surfaces, with the copy in `chartLayoutCopy.ts` and
  `settings/chartViewingCopy.ts`.
- History card labels (`historyCardLabels.ts`): one chip, "compact" or "extra
  compact"; a `false` value prints none.
- Cache keys: the setlist PDF cache key now follows the preference
  (`itemFetchSignature`, signed with the preference each fetch is drawn under).
  The engraved key and the server's key were already built from the merged
  params, and no `useSongViewer` site keys a stored PDF, so no stale PDF is
  served after a preference change.
- Personal render params are built in two places, the provider in
  `UserProfileContext.tsx` and the note-names switch in
  `ChartOptionsModal.tsx`; both carry the new preferences. The provider writes
  the holder in a layout effect, so every passive effect sees the current one.
- Tests stay at string level (wrapper text, param sets). The submodule pin
  (`41fd25c5`) predates the variables and CI checks out the pin; this work
  does not bump it.
- Still to do before the smoke: confirm prod's sources and the device bundle
  are at bundle-10 or later. Against older sources the setting changes nothing.
- Tests by the repo's extract-and-test pattern: the level mapping, the
  tolerant read, the resolve function, the patch builder's three states, the
  codec round trip of an explicit `false`, the server's acceptance of the
  three names, and one wrapper test on each side.
- Docs: `docs/INTERCHANGE_FORMAT.md`, `docs/data-model.md`, the naming rule.

## Smoke (after deploy)

1. Open https://www.musicforge.org, sign in, open **Besame Mucho** from Browse
   (not from a setlist, whose PDF is cached).
2. Open Chart Options from the key chip. Set Layout to Compact. Pass: the chart
   is one page. Fail: still two pages, or an error.
3. Set Layout back to My default. Pass: two pages again.
4. In Settings, Chart Viewing Options, set Layout to Compact. Open **Spring Can
   Really Hang You Up the Most**. Pass: three pages, and pages 2 and 3 start
   with a clef. Fail: no clef at the top of page 2.
5. In that chart's Chart Options set Layout to Spacious. Pass: the page breaks
   move back to Eric's (page 2 starts at bar 13).
