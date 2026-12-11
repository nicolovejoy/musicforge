# CLAUDE.md

Status: describes the Firestore-era model; superseded in direction by `docs/user-held-data.md` (2026-09-09).

## Project Overview

**MusicForge** - web music stand app. 750+ lead sheets with auto-transposition and real-time sync.

**Stack:**

- Web: `frontend/` (React + Vite) - the only client. The iOS app is retired (2026-11-12); its SwiftUI code was deleted from the repo on 2026-11-12 (git history, last commit `50ab5da7`).
- Backend: `app.py` (Flask on Fly.io) - PDF generation
- Firebase: Auth + Firestore

**URLs:**

- Web: https://musicforge.org
- API: https://musicforge.fly.dev

## Quick Start

```bash
python3 app.py              # Backend: localhost:5001
cd frontend && npm run dev  # Web: localhost:5180
```

The iOS app structure section was removed 2026-09-22 (the app was retired 2026-11-12); see docs/archive.md.

## Backend API

```
GET  /api/v2/catalog    # Song list with includeVersion, available_params per song
POST /api/v2/generate   # PDF {song, concert_key, transposition, clef, instrument_label, octave_offset, params?}
POST /api/v2/render/lilypond  # {ly_source, concert_key|null, clef, octave_offset, instrument, params?} -> application/pdf
                              # (bundle Core files, diskless). Signed-in uid must be in the RENDER_LILYPOND_UIDS env var
                              # (comma-separated; unset/empty -> DASHBOARD_UIDS), else 403. 400/401/403/422/504.

# Bands (2026-09-06, #427/#429). Authority = groups/{id}.ownerId, checked server-side
# with the Admin SDK; all but lookup require `Authorization: Bearer <Firebase ID token>`.
GET    /api/v2/bands/lookup?code=          # 200 {band} | 404; unauthenticated (code is an address); ownerId null unless signed in
POST   /api/v2/bands/join                  # {code} -> 200 {band, alreadyMember:false} | 409 already a member | 409 disbanding | 404
DELETE /api/v2/bands/<id>/members/<uid>    # owner only; 400 cannot evict the owner; 404 not a member
POST   /api/v2/bands/<id>/transfer         # {toUid} -> 200 {ownerId}; owner only; target must be a member
POST   /api/v2/bands                       # {name} -> 200 {band}; server-side create (B10, #602)
POST   /api/v2/bands/<id>/leave            # 200 {removed}; 400 lone owner (delete the band instead); 404 not a member
GET    /api/v2/bands/<id>/unshare-preview  # owner only, READ-ONLY: 200 {count, setlists:[{id,title,ownerId}]} | 401 | 403 | 404
DELETE /api/v2/bands/<id>                  # delete: owner only; resumable. NO CASCADE (#612): it strips the group's
                                           # share from every setlist and DELETES NONE — each setlist stays with its
                                           # owner. Members, session/ and the band doc are removed. Gated by the
                                           # BANDS_CUTOVER_FENCE env var (503 while the fence is up); unshare-preview
                                           # is deliberately NOT fenced, so the dialog still names what would change.
# band = {id, name, code, ownerId|null, createdAt|null, updatedAt|null} (ISO 8601 Z). Errors: {"error": "..."}.
# Logic in band_ops.py; tests use fake_firestore.py plus the emulator suites
# (tests/test_band_unshare_emulator.py, tests/test_band_ops_emulator.py).
# deletedSetlists/ and tools/restore_deleted_setlists.py are the pre-#612 cascade's restore path; kept for old snapshots.
```

PDFs cached in S3 with `includeVersion` metadata. Regenerates on cache miss or version mismatch.

**Wrapper params**: Optional `params` dict in generate request (e.g., `{"useSimpleChords": true}`). Validated against song's `available_params`. Cache key includes params hash.

## Key Concepts

- **Concert Key**: What audience hears (stored, includes 'm' for minor)
- **Written Key**: What player sees (calculated from transposition)
- **Octave Offset**: ±2 adjustment when transposition lands too high/low. Priority: setlist item > Groove Sync leader > user preference > auto-calc > 0
- **Source**: 'standard', 'custom', or 'weasyprint'
- **Ambitus**: Note range stored as MIDI (lowNoteMidi, highNoteMidi). Displayed in transpose modal via `AmbitusView` (client-rendered staff).
- **Multi-part scores**: Songs with `score_id` and `part_name` belong to one multi-part score. The catalog list on Home does not group them (the fields are only typed in `frontend/src/types/catalog.ts`).
- **Tempo**: Extracted from LilyPond `\tempo` and `\time` commands. Fields: `tempo_style` ("Medium Swing"), `tempo_source` ("Billie Holiday 1937"), `tempo_bpm`, `tempo_note_value` (4=quarter), `time_signature` ("4/4").

## Firestore Schema

```
users/{uid}
  - instrument, displayName, preferredKeys, preferredOctaveOffsets, groups[], lastUsedGroupId
  - metronomeSettings: { "Song Title": { bpm, timeSignature, subdivisionFeel } }  // sparse, only non-defaults

groups/{groupId}
  - name, code (jazz slug)

groups/{groupId}/members/{userId}
  - role: "admin" | "member", joinedAt

groups/{groupId}/session/{leaderId}   # Groove Sync, one doc per leader (docs/GROOVE_SYNC.md)
  - leaderId, leaderName, startedAt, lastActivityAt
  - currentSong: { title, concertKey, source, octaveOffset?, currentPage, pageCount }

setlists/{id}
  - name, ownerId, groupId
  - items: [{ id, songTitle, concertKey, position, octaveOffset, notes, isSetBreak }]

publishedSongs/{id}   # format "barstock" only, the fields #965 added
  - songID: ISO 8601 UTC microseconds, minted at first publish, kept through
    overwrite and rename; the id split-recording stores on each take
```

BarStock songs reach split-recording through `s3://musicforge-pdfs/song-corpus-barstock.json`, beside the LilyPond `song-corpus.json` and in the same schema. The backend rewrites it from every BarStock doc after each BarStock publish, rename and unpublish, on a background thread after the response (`barstock_corpus.py`, log `EVENT barstock_corpus_written` / `EVENT barstock_corpus_failed`). Only a deploy that sets `BARSTOCK_CORPUS_BUCKET` writes it, and only prod's `fly.toml` does: staging shares `musicforge-pdfs` with prod. A BarStock chart published into the author's Google Drive never reaches the server, so it is not in the file. `tools/backfill_barstock_song_ids.py` gives older docs their `songID`.

## User storage (Google Drive)

A signed-in web user can connect their own Google Drive (Drive storage
slice 1, `docs/user-held-data.md`); from then on their BarStock charts,
SongForge drafts and uploaded PDFs live as files in a `MusicForge` folder
in their Drive instead of Firestore. The folder is found by name plus
`appProperties.mfRoot = '1'` and created if absent; the app never uses
subfolders, so an `appProperties` query is the only index it needs.
Files inside carry `mfKind` (`chart` | `draft`), `mfFormat` (`barstock` |
`pdf-upload`), `mfTitle`, and — on drafts only — `mfCatalogStatus`
(`draft` | `saved`) and, once a draft has been saved to the catalog,
`mfChartId` pointing at the chart file it produced. File names follow
`<title>.chart`, `<title>.pdf` and `<title>.draft.chart`.

Access uses the `https://www.googleapis.com/auth/drive.file` scope only
— the app can read and write files it created or the user opened through
its own picker, never the rest of the user's Drive. A Drive chart's
identity is `drv:<driveFileId>`; it is unique to that user's folder and
never collides with a catalog `songID`. OAuth uses the server-side authorization-code flow with offline access. The backend
stores an encrypted refresh credential per Firebase UID and provides short-lived
access tokens that the browser keeps only in memory. The browser still performs
file operations directly against Drive. See `docs/drive-server-oauth.md` for
configuration, credential handling and deployment order.

Playwright e2e covers the whole flow without a real Google account: under
`IS_E2E`, `StorageContext` seeds an in-memory store from
`localStorage['e2e-drive-seed']` and reports itself connected, so a spec
can upload, browse and open a chart with no network call to Google. The
storage layer lives under `frontend/src/storage/`:

- `driveTypes.ts` — `StoredChart`, `StoredDraft`, `DriveFileMeta`, `DriveError`
- `driveFileLogic.ts` — pure: Drive query strings, multipart bodies, `appProperties` <-> `StoredChart`/`StoredDraft`
- `driveClient.ts` — fetch wrapper over the Drive REST v3 API, token getter injected
- `driveConnectionLogic.ts` — pure: connection state machine, token expiry
- `driveConnection.ts` — server-backed OAuth connection and in-memory access-token cache
- `driveChartStore.ts` — `ChartStore` implementation over `driveClient`: charts, drafts, PDFs. Trashed ids are tombstoned for 15 min (`driveTombstoneLogic.ts`, persisted in localStorage) because Drive's listing index lags a trash and would otherwise resurrect the file on the next re-list or reload
- `chartStore.ts` — the `ChartStore` interface plus `InMemoryChartStore` (e2e/tests)
- `catalogMergeLogic.ts` — pure: `StoredChart[]` -> `SongSummary[]`, merge + sort against the catalog

## Bands

UI says "Band", Firestore uses `groups`. Every setlist belongs to a band.

**URL Schemes:**

- Web: `/join/{code}`, `/setlist/{id}`, `/song/{slug}?key=g&octave=1` (React Router)

## Groove Sync

Real-time chart sharing. Web can lead or follow.

**Files:**

- Web: `grooveSyncService.ts`, `GrooveSyncContext.tsx`, `GrooveSyncFollower.tsx`

See `docs/GROOVE_SYNC.md` for details.

## Infrastructure

- **Fly.io** - Flask backend (`musicforge` app)
- **AWS S3** - `musicforge-pdfs`, `musicforge-custom-pdfs`
- **Vercel** - Web frontend (auto-deploys from GitHub on push to main)
- **Firebase** - Auth + Firestore (shared across pianohouseproject.org apps)
- **Cloudflare** - DNS for musicforge.org

Never commit secrets.

**Adding a new domain:** Update Firebase Auth authorized domains + Google Cloud API key HTTP referrers.

## Shared Firebase

The Firebase project provides unified auth across pianohouseproject.org apps. Users sign in with the same Google account on any subdomain.

**Apps using this Firebase project:**

- MusicForge (this repo)

`firestore.rules` holds MusicForge's rules only. The photo-gallery app that once shared the project moved to its own on 2026-12-03.

Deploy rules: `firebase deploy --only firestore:rules`

Future: Extract Firebase config to a dedicated `pianohouseproject-firebase` repo.

## Web Design System

**Font:** Barlow (Google Fonts) - industrial sans-serif

**Colors:** Forge palette in `tailwind.config.js`:

- `forge-500` (#c45a2c): main accent (muted copper/ember)
- `forge-600` (#a34a24): hover states
- `forge-400` (#d4714a): subtle glow

**Borders:** Sharp corners (`rounded-none`), 2px thickness (`border-2`)

## Web Deploy & Test

Vercel auto-deploys when you push to main. After deploy, test:

1. Direct link: `/song/all-the-things-you-are` - should load song
2. Direct link with key: `/song/autumn-leaves?key=g` - should load in G
3. Home → tap a song in the catalog → URL updates to `/song/...`
4. Change key → URL adds `?key=...`
5. Browser back → closes the chart, returns to Home
6. `/browse` → replaces itself with `/`, the catalog in view (the Browse tab is gone, #1019)

SPA routing configured in `frontend/vercel.json` (rewrites all paths to index.html, except `/engine/` and `/assets/`, where a missing file is a real 404; otherwise a service worker installing across a deploy stores the app page as a stylesheet).

## Tools

`tools/musicxml_to_lilypond.py` - MusicXML → multi-part LilyPond. Chord symbols, repeat expansion, pickup detection.

`tools/sync_resend_contacts.py` - Mailing list (#398): mirrors Firebase Auth users and the profile toggle `mailingLists.productUpdates` into Resend contacts on the account-global topic `musicforge:product-updates`. Email is opt-in (default off, ruled 2026-11-16, #580): an account that has not answered the consent gate and stores no boolean choice is skipped. One direction, run by hand before a send, dry-run by default, `--apply` to write; re-subscribes a contact opted out in Resend only when the tool itself wrote that opt-out, recorded as a marker doc `resendSyncMarkers/{uid}` `{emailSha256, at}` (the hex sha256 of the lowercased address, never the address; no rules match the collection, so only the Admin SDK reads or writes it; the tool never writes `users/{uid}`) and honoured only while its `emailSha256` is the hash of the account's current address (#990; opt-outs written before 2026-11-18 carry no marker and stay skipped), never re-subscribes a contact unsubscribed from all mail, prints how many opted-in accounts were skipped as unverified (#991), never touches contacts that are not MusicForge accounts. Secrets via the root `.env.tpl` (`op://` references) and `op run --env-file=.env.tpl -- python3 tools/sync_resend_contacts.py`; Firebase via `GOOGLE_APPLICATION_CREDENTIALS`. Sending is a Resend dashboard Broadcast to the topic from `nico@mail.musicforge.org` with Reply-To `nico@musicforge.org` (`docs/decisions.md` 2026-11-17). Spec: `docs/archive.md`.

`tools/stamp_resend_opt_out_markers.py` - One-time, 2026-11-18 (#990): writes the sync's marker doc `resendSyncMarkers/{uid}` on every MusicForge account whose Resend contact is opted out of the topic (not unsubscribed from all mail) with no marker for its current address, whatever the profile's choice, so opt-outs written before the marker can be re-subscribed. Writes only those Firestore marker docs (never `users/{uid}`, never the address), never Resend; dry-run by default, and `--apply` is refused without `--no-broadcast-sent-yet`, because after the first Broadcast a topic opt-out may be a person's own unsubscribe, and is refused outright after `APPLY_NOT_AFTER` (2026-12-02, Pacific; the dry run still works). Each stamped marker doc carries `source: 'stamp-2026-11-18'` beside `emailSha256` and `at`, so it can be audited or reverted; the sync's own markers have no `source` and the sync ignores the key. Same environment and `--exclude-file` as the sync tool.

## Deployment

**Automatic (Eric's workflow):** When Eric pushes to `neonscribe/lilypond-lead-sheets`, a GitHub workflow:

1. Checks out both repos (needs `MUSICFORGE_REPO_TOKEN` secret for private repo access)
2. Copies lilypond-data into musicforge (not symlink - Docker needs real files)
3. Builds catalog.db and uploads to S3 (uses OIDC role `musicforge-catalog-updater`)
4. Deploys to Fly.io (uses `FLY_API_TOKEN` secret)

Workflow file: `.github/workflows/update-catalog.yml` (copy to Eric's repo)

**Cache invalidation:** Automatic via `includeVersion` hash (SHA256 of Include/\*.ily files). No manual clearing needed.

**Manual:**

```bash
python build_catalog.py --ranges-file lilypond-data/Wrappers/range-data.txt --custom-dir custom-charts
aws s3 cp catalog.db s3://musicforge-pdfs/catalog.db
fly deploy
```

**Verify:** `curl -s https://musicforge.fly.dev/api/v2/catalog | jq '.total'`

## Custom Charts

User-submitted charts in `custom-charts/` (separate from Eric's lilypond-lead-sheets).

**Structure:**

- `Core/` - LilyPond source (melody, chords)
- `Wrappers/` - Key/clef selectors
- `Generated/` - Runtime wrappers (gitignored)

**S3 buckets:** `musicforge-pdfs/generated/` (standard), `musicforge-custom-pdfs/generated/` (custom)

## Multi-Part Scores

MusicXML → LilyPond for arrangements with separate parts.

```bash
source venv/bin/activate
python tools/musicxml_to_lilypond.py path/to/file.xml
```

Generates Core + Wrapper in `custom-charts/`. Parts share a `score_id`.

**Features:** Chord extraction, repeat expansion, pickup detection, clef selection, rhythm slash filtering.

## Testing

Test web changes on an actual iPad in Safari, not only a desktop browser, for accurate performance.

## Docs

- `architecture.md` — Song data model, metadata architecture, format registry
- `VISION.md` — Identity and tenets
- `GROOVE_SYNC.md` — Real-time chart sharing spec
- `HISTORY.md` — History feature spec
- `INTERCHANGE_FORMAT.md` — Setlist interchange spec
- `song-formats.md` — BarStock and Lead Sheet format reference
- `issue-tracking-rubric.md` — Issue workflow and labels
