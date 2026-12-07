# Render on device: design

**Web + Backend.** 2026-11-03, revised 2026-11-04. **Approved by Nico 2026-11-04.** Plan: `docs/superpowers/plans/2026-11-04-render-on-device.md`. Follows #834, the
spike (#668, `docs/lilypond-on-device-feasibility.md`) and the engine hosting slice
(#850, `docs/superpowers/specs/2026-10-31-lilypond-engine-hosting.md`). Roadmap
DRAFT 7 makes this the next big project; launch does not wait on it.

## Problem

Today every LilyPond chart is engraved on the Fly server from a Core file the
server holds. In the new world the chart's Core file is in the user's own Drive,
put there by a bundle, and the browser engraves it. Chart ids stay as they are,
the same publisher and song id (`neonscribe/<song>`) whether the score is hosted
or in Drive, so setlists, Groove Sync and history see one chart either way. We
get there without taking the server path away: both run side by side, users
move one at a time (one, two, four, everyone), each move is our decision and
reversible, and a user on the new path sees the same charts and gets the same
PDF the server would have made. Anything the new path cannot do falls back to
the old. The server path is retired when nobody is on it.

Agreed with Nico 2026-11-03, in this wording.

### Vocabulary

**Score** is what we hold of a chart that the renderer can redraw (ruled
2026-09-27); a LilyPond score is a **Core file** (Eric's `<Title> - Ly Core -
<Key>.ly`) plus the shared **Include** tree the compile needs. **Source** is the
compile-time view, the bytes handed to LilyPond. **Engrave** is what LilyPond
does; **render** stays the name of the server route and the product feature. A
user "on the new path" has the render-on-device switch set on their account.

## End state

One sentence: **Drive is the source of truth, the browser holds a mirror of the
user's library, and everything the user sees is engraved from the mirror.**
Agreed with Nico 2026-11-03.

Four layers, one rule each:

1. **Score mirror.** A persistent local copy (IndexedDB) of every score the
   user holds: Core bytes keyed by chart id and version hash, BarStock text the
   same way, the Include set keyed by its content hash (`includeVersion`).
   Synced from Drive by the list call that already runs on every storage
   version bump (`driveChartStore.ts`: new or changed `modifiedTime`, fetch;
   gone, drop) and filled directly by a bundle import. It mirrors the whole
   library of text scores, not only what was opened (about 4 MB for 845
   Cores): that is the only way "offline means any chart" holds without a
   ritual. Uploaded PDFs are the one big thing: mirrored on first open, kept
   by use (LRU).
2. **Engraver.** Wrapper, pass loop and crop in the browser: (score, Include,
   rendition) → PDF, crop, page starts. The engine (31 MB) is fetched once per
   device and kept by the service worker.
3. **Rendition cache.** PDFs keyed by (chart version, Include hash, rendition).
   A pure cache: LRU, no pinning, no "Save offline". A miss is a one-second
   engrave from the mirror, online or not. Today's "Save offline" and its
   pinned tier (`pdfCacheStorage.ts`) exist only because a miss meant a server;
   they retire for scores and stay only for uploaded PDFs, where "save
   offline" means "mirror this one now".
4. **Public catalog.** After L12 the catalog is the public-domain set. A bundle
   holder has those in Drive anyway. A user without the bundle gets each
   public-domain Core from a static file (S3/CDN, no gate) into the same
   mirror on first open. One mirror, two feeds: Drive and the public set.

Offline is then: app shell (service worker) + mirror + engine + rendition
cache, plus Firestore's own cache for setlists. Airplane Mode means any chart,
any key, any option, for the whole library, plus the uploaded PDFs already
opened. Safari's seven-day eviction remains; the Home Screen install is the
answer, as today.

Updates: Eric pushes, the release appears, the user taps Update, the importer
revises the changed Cores in Drive, the mirror picks up the new hashes, the
rendition cache misses naturally. No invalidation code.

What the server loses at the end: the render route, the compile semaphore, the
S3 PDF cache, the prewarm, the dashboard-UID gate. What it keeps: the catalog
listing, the public Cores as static files, and the diskless `ly_source` route
only if kept for devices that cannot run the engine.

## Approach: the bundle is the migration, every step is end-state code

Chosen 2026-11-03 over a score route that would serve hosted Core files to the
browser during the interim (rejected: nobody reaches the Drive end state until
L12, and the route hands out Eric's non-public Cores to then be turned off),
and over a transitional offline mode (pinning engraved PDFs of Drive charts;
rejected 2026-11-03: least work to B, nothing built that B throws away).

Moving a user means importing Eric's bundle into their Drive. Today the
importer skips a chart the catalog still hosts under the same id
(`frontend/src/utils/bundle.ts:104`, step kind `hosted`). For a user on the new
path that rule changes: the Core file is written to Drive regardless, and the
mirror fills from it. The viewer resolves a chart by id: a score in the mirror,
the browser engraves it; none, the hosted copy is rendered by the server as
today. Nothing moves between stores, no id changes, no second id for the same
chart. A user not on the switch sees exactly today's app until L12.

Consequences:

- One chart may have two holdings under one id for the whole interim, hosted
  and Drive. **Drive wins.** The shelf shows one row per id. This is new work:
  today `mergeCatalog` keeps both rows (`catalogMergeLogic.ts:92-96`, the Drive
  copy under a `drv:` song id) and `findShelfEntry` takes whichever comes first
  (`chartHolding.ts:86-91`). Setlist rows, Groove
  Sync messages and history carry the id and resolve the same on both paths.
- "Everyone" is L12's import day, already planned (`docs/roadmap.md`, L12 step
  4). When the non-public charts leave the catalog the skip rule has nothing to
  skip and the special case retires itself. Public-domain charts stay hosted;
  a user on the new path holds them in Drive as well (they are in the bundle),
  so the browser engraves those too.
- The server render route is untouched. It remains the path for every user not
  on the switch, the fallback for a user on it, and the public prewarm.

## The pieces

Numbered for the plan. 1 to 4 are the engraving path; 5 to 9 are the mirror,
bundle and Drive side; 10 to 12 are rollout.

1. **Resolver.** Given a chart id, the mirror and the user's holdings, pick
   mirror (engrave here) or hosted (server). Lives beside `chartHolding.ts`. One function, pure,
   tested. Every viewer entry (browse, setlist, history, Groove Sync follower,
   spin, prefetch) goes through it; `generatePDF`'s thirteen call sites (`useSongViewer.ts` ×9,
   `SetlistViewer.tsx` ×2, `App.tsx`, `GrooveSyncFollower.tsx`) collapse behind one `renderChart` that returns the
   same shape either way (PDF bytes or URL, `crop`, `octave_offset`,
   `includeVersion`).
2. **Wrapper port.** `generate_wrapper_content` and its helpers (`app.py`
   1464-1711: `subtitle`, `whatKey` with the `,` for bass and `'`/`,` per
   octave, `bassKey`, `whatClef`, the param lines, `concert_to_written`,
   `get_key_offset`, `calculate_optimal_octave`) to TypeScript, pure, in
   `frontend/src/engine/lilypond/`. The client always sends `octave_offset`
   today (`api.ts:153-155`), so auto-octave is ported for parity but the viewer
   keeps sending an explicit offset. The base octave (`whatkey_octave`, twelve
   songs, #684): the client already reads it from the catalog row by chart id
   (`catalogBaseOctave`, `lilypondRender.ts:61-69`); on the new path it prefers the manifest's
   `baseOctave` (piece 7) and falls back to the catalog row, which is gone for a
   non-public chart after L12. The param vocabulary
   and `availableParams` filtering stay as they are.
3. **Pass loop and crop.** Mirror `compile_lilypond_with_page_starts`
   (`app.py` 2304-2504): up to three passes, the page-start sidecar between
   them, ship the last good PDF or the covering pass on a later failure, retry
   pass one without the include when it produced no PDF. Crop measured with
   pdf.js, the same rule as `crop_detector.py`. Cairo's page box is 596×842 pt
   against Ghostscript's 595.28×841.89; the crop is expressed in the PDF's own
   page units so the viewer's math does not change. Timeouts are the engine
   client's (60 s per compile).
4. **Parity harness.** A script (next to `soak.mjs`) that engraves every Core in
   a lilypond-data checkout through the port and compares it with the server's
   PDF for the same chart and key. The oracle is never prod's render route (the
   prewarm rule: bulk compiles eat prod capacity): the prewarmed S3 PDFs cover
   the default keys, and a backend run on the mini (the prewarm rig) covers
   transpositions and params. Compares: page count, page-start sidecar, crop box
   within 1 pt, raster difference per page under a threshold. Runs headless.
   This is the gate before anyone but Nico is on the switch, and the regression
   check after.
5. **Score mirror.** IndexedDB store as in the end state: Core, BarStock
   text and Include sets, keyed by chart id + version hash; synced by the
   Drive list call, filled by bundle import, mirroring the whole library of
   text scores; uploaded PDFs on first open, LRU. The rendition cache reuses
   the Cache API layer with the new key (chart version, Include hash,
   rendition) and loses its pinned tier for scores.
6. **Importer rule.** `planBundleImport` takes a flag: on the new path a chart
   hosted under the same id is an `add` (or `revise`) step, not `hosted`. The
   flag is the user's switch. Drive writes stay sequential; the first import is
   845 files and takes as long as it takes, with progress shown. Repeat imports
   plan only what changed.
7. **Bundle manifest gains two fields** in `tools/build_eric_bundle.py` and
   `bundleManifest.ts` (`lilypond.includesCommit` is already written,
   `build_eric_bundle.py:176`): a build time or release ordinal (ordering,
   #681: the importer refuses to revise a copy to an older release), and per
   chart `baseOctave` (so the twelve songs do not render an octave off from
   Drive). The workflow in Eric's repo has no catalog.db; it derives the value
   the way `wrapper_presets.py` does, from his `Wrappers/`. Bundle format bumps to
   `musicforge-bundle/3`; the importer reads 2 and 3.
8. **Include tree travels with the bundle**, versioned by the same release
   (556 KB, 106 files on disk; compresses well). Our own page-start include
   (`lilypond/page-start-clef-key.ily`, `app.py:2211`) is not Eric's and ships
   with the engine, not the bundle. The engine engraves a Drive Core against the
   current Include set (the provider's `includeVersion` in `catalogMeta/current`)
   when the device holds it, and against the Include of the release that Core
   came from when it does not (offline, or the device library has not fetched
   it); the Core's text, edited or not, is its own and no stamp is rewritten
   (ruled 2026-12-07, `docs/decisions.md`; `currentIncludeToTry` and
   `includeForEngrave` in `frontend/src/services/renderChartLogic.ts`). Before
   that ruling it was always the Include of the release the Core came from.
   Builder's call whether the importer stores one
   Include set per release in Drive or the engine fetches it from the release
   by commit; both must work offline once used. The `includeVersion` stamp the
   server puts on PDFs is a 12-char sha256 over `Include/*.ily` contents
   (`build_catalog.py:149-163`), not a commit; the bundle builder computes that
   same hash so caches key the same way on both paths.
9. **Updates.** Eric pushes; the workflow in his repo (ruled 2026-11-03,
   `docs/decisions.md`: his public repo `neonscribe/lilypond-lead-sheets`, the
   bundle open to every user, no request or approval) publishes a GitHub
   release. The app checks the latest release (public API, no token) against the release the user last imported
   (one field on their profile) and offers "Eric updated N charts. Update your
   library?" One tap downloads the zip and runs the importer; only changed
   charts are `revise` steps. A "Check now" in Settings. A copy the user edited
   (no version) is never overwritten (#472 stays post-launch). PDFs in the
   Cache API are keyed by version, so a revised chart re-engraves on next open.
   Starting point, per Nico; silent updates are a later ruling.
10. **The switch.** A per-user flag we set, in a rules-guarded location the
   user cannot write (`users/{uid}` is owner-writable, `firestore.rules:45-47`,
   so not there); set by an admin route, no self-service. Off: today's behaviour exactly. On: the resolver
   prefers Drive and the importer writes hosted charts. Turning it off leaves
   the Drive copies in place and the resolver stops preferring them; nothing
   is deleted. Order: Nico, then Eric, then two testers, then everyone
   at L12.
11. **Fallback.** On the switch, the engine fails to load (Lockdown Mode turns
    WebAssembly off; iPadOS under 16.4 has no `DecompressionStream`; a worker
    crash twice in a row) or a compile fails for a chart the server could do:
    the hosted copy is rendered by the server when one exists, and the user is
    told once per session. A Drive-only chart with no hosted copy (post-L12)
    uses the server's `ly_source` route (allowlist `RENDER_LILYPOND_UIDS`,
    `app.py:3302-3304`; one pass, no page-start loop, no crop, so not the same
    PDF, a readable one) or shows the chart as unavailable on this device.
12. **Engine delivery**, from the hosting spec's "left for later": the Workbox
    `CacheFirst` rule for `/engine/lilypond/`, the deploy step with the
    `vercel.json` entries, and the source mirror in a bucket we own. All three
    before Nico's switch goes on in prod, because that is "any user gets the
    engine" under the GPL note.

## Rollout and gates

- **Gate A, laptop.** Parity harness green over every Core at the catalog's
  default key, and over a sample of transpositions and params.
- **Gate B, Nico.** Switch on for Nico in prod; the bundle imported; a week of
  normal use including one rehearsal from a setlist, and one Airplane Mode
  session that opens a chart not opened before and transposes it.
- **Gate C, WebKit.** A Safari tab (not the Home Screen app) on the oldest iPad
  in use: 300 compiles in one session. Upstream issue #1 reports stack
  overflows in WebKit workers; the spike's iPad did not show them. If a Safari
  tab fails, the choices are main-thread compile, a rebuild with a smaller
  frame, or the server fallback for Safari tabs; a ruling for Nico then.
- **Gate D, Eric.** Switch on for Eric; his by-eye pass on his own charts.
- **Gate E, super users.** Two testers (one on iPad Safari).
- **L12.** The rest, with the public-only catalog and the public Cores as
  static files. Then the server render path, the prewarm, the S3 PDF cache and
  "Save offline" for scores are deleted.

## Non-goals

- Retiring the server render route, the S3 PDF cache or the prewarm before
  L12. They stay until the last user leaves the old path.
- Trimming the data pack (20 MB over the wire). Wanted, not required for any
  gate.
- Merging Eric's updates into a chart the user edited (#472).
- SongForge preview on device. It uses its own route today and is untouched.
- Rendering the hosted copy on device through a score route. Rejected above.
- Anything on iOS.

## Open for Eric

Nothing blocks on him. His bundle answer of 11-03 already puts his Core files
on holders' devices; this design changes who imports first, not what is shared.
He learns about his switch when it is his turn (gate D). The base octave and
the Include in the bundle are our workflow's output, not his.

## Builder's calls already made

- The mirror (Drive) wins over hosted for the same id, always, while on the
  switch.
- The mirror holds the whole library of text scores, always (Nico, 2026-11-03).
- "Save offline" retires for scores at L12; uploaded PDFs keep it (Nico,
  2026-11-03).
- Bundle format 3 with the two new manifest fields; importer reads 2 and 3.
- The switch is a rules-guarded per-user flag set by an admin route, not a
  Settings toggle.
- The update check is on sign-in plus "Check now"; one profile field records
  the last imported release.
- The parity threshold is the builder's to set from the first run and record in
  the harness; the hosting spec's 2% size rule is the floor.

## Left to the builder

- Whether Include sets reach the mirror from the bundle zip or are fetched
  from the release by commit.
- The `renderChart` shape and how the thirteen call sites fold into it.
- The mirror's IndexedDB schema and the Drive sync rule's edge cases (a
  `modifiedTime` of `''`, see `driveChartStore.ts:60`).
- Whether the Edition change on a revised chart reconciles setlist overrides as
  `docs/edition-overlay-model.md` describes; verify, and if the code does not,
  file it rather than build it here.
- The admin route's shape and where the switch is read on the client.
- Progress UI for the first import.
