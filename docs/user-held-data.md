# User-held data: the simplest version

Status: DRAFT, 2026-09-09. Answers Eric's challenge from the same day: we
do not want to store any information we do not have to store, and that
includes almost everything now in Firestore. Bands, charts and setlists
should live in the data of the user who owns them. This doc identifies the
simplest version we could move to. Migration of existing users is
deliberately out of scope.

## Credential exception: Web Drive OAuth (#505)

The implemented Web auth flow retains Firebase identity and an encrypted Google
Drive refresh token in a backend-only Firestore collection, with its encryption
key in Fly secrets. This is a credential, not chart or setlist content. It lets
users reopen the app without repeated consent. Disconnect revokes the grant and
deletes the credential. A combined backend/key compromise could read, modify or
delete app-authorized Drive files; encryption only limits a storage-only breach.
See [design, configuration and migration](drive-server-oauth.md). The broader
no-accounts model below remains a future direction, not current behavior.

## The principle

MusicForge is a backpack. A user's charts, setlists, bands and settings
are files the user owns, in storage the user controls. MusicForge reads
them, renders them, and passes them around while people are playing. It
keeps nothing of its own except what is needed for the minutes a session
lasts.

Sharing is the user's storage sharing, not ours. Eric shares his book by
sharing a folder. A band is a folder its owner shares with its members. A
setlist Eric follows of Nico's is a file in Nico's folder that Eric's app
remembers how to find. When Nico changes it, Eric sees the change, because
there is one copy and Nico owns it.

## What we store today, and where it would go

Everything in `docs/technical-reference.md` "Firestore Schema", plus the
collections added since.

| Today (Firestore / S3)                      | Simplest version                                   |
| ------------------------------------------- | -------------------------------------------------- |
| `publishedSongs` (Eric's catalog)           | Eric's shared folder, published from his repo      |
| `publishedSongs` (SongForge charts)         | a chart file in the author's folder                |
| SongForge drafts                            | a draft file in the author's folder                |
| `setlists`                                  | a setlist file in the owner's folder (interchange JSON, already specified) |
| `groups`, `groups/members`                  | a band folder owned by the band owner; members = who the folder is shared with |
| `users/{uid}` profile and preferences       | a settings file in the user's folder               |
| history                                     | a history file in the user's folder, or device-local |
| `deletedSetlists` snapshots                 | the storage provider's trash and version history   |
| `groups/{id}/session` (Groove Sync)         | stays ephemeral on our side, see below             |
| PDF cache on S3                             | rendered PDFs in the user's folder beside the chart; see Rendering |
| Firebase Auth accounts                      | gone; the storage provider's OAuth grant is the identity, held on the device |
| telemetry, clientErrors                     | no content, keep or drop                           |

Nothing on the left survives on our side except the Groove Sync session,
which lives only as long as the session.

## What MusicForge still runs

1. **A render service with no disk.** Takes LilyPond or BarStock source
   plus key, octave and instrument, returns a PDF. Pure compute. The
   client sends the source; the render service already carries the
   generic LilyPond formatting engine itself (2026-09-12: split out as
   open-source `notation-engine`, not user data, so it never travels
   through anyone's Drive folder — see
   `docs/archive.md` §1-2). Nothing is written on
   our side.
2. **A Groove Sync relay.** A pointer service. A leader opens a session,
   followers join by code or QR. Each time the leader shows a chart, the
   leader's app makes sure the rendered PDF in the leader's Drive has an
   anyone-with-link share and sends the relay only that URL plus the
   current page. The relay forwards the URL to every follower, and each
   follower fetches the PDF straight from Drive into memory. The relay
   never sees the bytes, holds only URLs and page numbers in memory, and
   drops everything when the session ends. A follower never needs access
   to the leader's folder beyond the URLs it was handed, and a follower
   with no storage at all (jam mode) works unchanged. This is the #431
   jam design already.

There is no sign-in. The user grants MusicForge access to their storage
provider through that provider's OAuth, and the grant lives in the user's
browser or app. The provider is the identity; we keep no accounts and no
profiles. The only reason to know who anyone is would be abuse control on
the render service, which a per-device anonymous token or a stateless
check of the provider's token covers without storing anything.

That is the whole server.

## Rendering and the cache

A rendered PDF is a pure function of chart source plus key, octave and
instrument. Today those live in an S3 cache keyed by a content hash: no
user id, no title, wipeable at any time. Under this model they move into
the user's own folder, beside the chart (`renders/<chart-id>/<key>-<instrument>.pdf`),
so the user is offline-ready by construction and we hold nothing derived
from anyone's charts. Sharing a rendered chart with another person during
a session happens by link: the leader's app link-shares the render and the
Groove Sync relay passes the URL along and forgets it.

The prewarm sweep keeps its purpose: Eric's published folder carries
pre-rendered PDFs for the common keys beside the source, so a subscriber's
first open is a download, not a compile. That is what the S3 sweep does
today, moved into his folder.

## The user's folder

One folder, one schema, plain files. Almost every format already exists:

- `charts/<id>.ly` plus wrapper, or `charts/<id>.barstock` — chart source
- `charts/<id>.pdf` — an uploaded chart with no source (the `pdf-upload`
  format, finally with a home)
- `setlists/<id>.musicforge.json` — the interchange format
- `bands/<id>/` — a band: `band.json` (name, code) and the band's setlists;
  shared with the members
- `settings.json` — instrument, display name, preferred keys and octaves,
  metronome settings, toolbar preferences
- `subscriptions.json` — references to folders and files other people
  have shared with this user (Eric's book, a band, a friend's setlist)
- `history.json`

A chart's identity is its file id in the owner's storage, which settles
#303 and the per-owner title question for free.

## Sharing and subscribing

- **Share** = the provider's share. Share a folder with a person or a link.
  Read-only is the default; a band owner shares the band folder read-only
  to members and the setlists inside it are the owner's to edit.
  **[open]** whether a co-leader needs write, or just forks a copy.
- **Subscribe** = the app remembers a reference the user was given and
  reads it live. Eric subscribes to Nico's setlist; the app shows the
  current file each time. Offline it shows the last copy it cached.
- **Join a band** = receive the band folder share and subscribe to it. A
  band code is a convenience for that handshake; it can be a share link
  the owner hands out, and nothing on our side needs to know the code.
- **Eric's book** = a shared folder Eric publishes to from his repo, the
  same way his workflow publishes to S3 today. Anyone he shares it with
  subscribes. Public-domain charts are a second folder shared with a
  public link, or a public repo; same mechanism.

## How a share manifests

Every provider offers two kinds of share: per-person (the owner names the
recipient, who needs an account at that provider) and by link (anyone
holding the link can read, no account needed). Sharing for subscription
uses the link kind, because two people on different providers cannot name
each other inside either one. Per-person shares are an optional tightening
when both sides use the same provider.

The user never sees the raw provider URL. The app wraps it in a MusicForge
link or QR that lands in the app and adds the subscription; underneath it
is the provider's link and the provider serves the bytes. A band code is
the same wrapping around the band folder's link.

A forwarded link is forwarded access. The owner can revoke the link, which
cuts everyone off at once, but cannot cut off one person unless both are
on the same provider with per-person shares. That is how Drive and
iRealPro links already behave.

Groove Sync is the other sharing path and needs no lasting share: the
leader link-shares each render as it is shown and the relay passes the URL
for the session. "Share for the gig" and "share for keeps" are different
mechanisms.

## Packages: hand someone a set of charts and setlists

> **Naming, 2026-09-27:** "package" is retired. The built form of this idea is
> the **bundle** (`docs/INTERCHANGE_FORMAT.md`), and "bundle" is the only word
> for the file that travels. This section is kept as the original design.
> `docs/decisions.md` 2026-09-27.

The iRealPro move: export a playlist, send it, the other person loads it.
Under this model a **package** is a folder in the owner's storage (or a
zip of that folder for email, AirDrop and offline) with:

- `manifest.json` — name, author, date, list of contents, optional
  `derivedFrom` links back to the originals
- `charts/` — the chart sources (and uploaded PDFs)
- `setlists/` — interchange JSON referencing those charts by id
- `renders/` — optional pre-rendered PDFs for common keys

Eric's book, a band folder and a "here are my ten tunes for Saturday" are
all the same thing at different sizes.

The receiver gets two verbs on a package:

- **Subscribe** — keep the owner's copy live. A reference in
  `subscriptions.json`; the owner's edits show up; the receiver cannot
  edit. This is what a band member does with the band folder and what
  everyone does with Eric's book.
- **Import** — copy the package into the receiver's own folder. The
  receiver now owns the copies, can edit them, and gets no further updates
  unless they re-import. New ids are minted; `manifest.json`'s
  `derivedFrom` records where they came from. This is what someone
  leaving a band does to keep the charts, what the public-domain page
  offers, and the only option for a zip.

Both verbs read the same package layout, so the app has one loader.
Subscribe needs a share link; Import works from a link or a file.

## Which storage

**Google Drive is the launch provider** (ruled 2026-09-09, for
simplicity: one API from web and from the iOS app that existed then, anyone-with-link folder and file
shares, and account-less fetches for jam followers). The storage layer is
still an adapter so a second provider can follow, because our users split
between Apple and Google identities and each provider only serves its own.

- **Google Drive.** One API for the web app; folder sharing with
  permissions, anyone-with-link shares, version history, trash. The
  `drive.file` scope (only files the app created or the user opened) is
  enough and is not a restricted scope. The user sees their files in
  Drive.
- **iCloud via CloudKit.** Reachable from any browser through CloudKit JS
  and the REST API, so not Apple-device-only. Limits that matter here: it
  is an app container, not the user's iCloud Drive, so the user sees the
  data only through MusicForge and not in Files; auth is an Apple sign-in
  popup; record types must be defined from the native SDK first; ~50 MB
  per asset on the web path; the docs are archived and drift from the
  live service. Sharing is CKShare natively and the public database for
  link-style reads; accepting a private share from the web is the
  least-documented path.
- **Dropbox.** Works from both, needs an app review. Only if asked.
- **Device-local only** (the iRealPro model). Zero server, but browsers
  evict local data and nobody can subscribe to a setlist on your device.
  This is the cache layer, not the store.

**Cross-provider sharing is the real constraint.** If Eric's book is in
iCloud and Nico's setlist is in Drive, a subscription across that line
must be readable without an account at the owner's provider. Drive does
this with anyone-with-link. CloudKit does it with the public database.
Private, per-person shares only work within one provider. So the rule is:
things meant to be subscribed to are shared by link (unguessable URL),
and the provider's per-person permissions are an optional tightening
within one provider.

Drive ships first. When the second provider comes, the Firebase Auth
user list says how many people it unlocks.

## What gets simpler

- No rights posture. We hold no charts and no renders of them. What a
  user puts in their storage and who they share it with is between them
  and their provider, as with any file.
- No audience model. Public / Bands / Private collapses into "shared with
  whom", answered by the provider.
- No accounts. No Firebase Auth, no profiles, no ownership backfills, no
  `firestore.rules`, no band evict/transfer endpoints, no setlist delete
  gates, no deleted-setlist snapshots. The provider does identity,
  members, permissions, trash and history.
- No catalog ingest. Eric publishes to a folder; we read it.
- No migration tooling for our own schema, ever again, because the schema
  is files the user can see.

## What gets harder

- **Latency and offline.** Every read is a provider API call. The app needs
  a local cache of everything it has seen, and a "last synced" indicator.
  Offline is already a tenet, so this cache exists in part.
- **Onboarding is "connect your storage".** One step, but it is the
  provider's consent screen, and a user with the wrong kind of account for
  the backend we shipped first is stuck until the second backend exists.
- **Search across shared folders.** Browse today is one catalog. It
  becomes a merge of the user's folder plus every subscription, built
  client-side and cached.
- **Provider limits.** Drive API quotas per app, share-link semantics that
  differ between personal and Workspace accounts, and Google's OAuth app
  verification when the user count grows.
- **Rendering needs the source.** The render service must be handed
  LilyPond source it can compile on every call. (Revised 2026-09-12: it no
  longer needs Eric's `Include` files handed to it per call — those are
  the generic engine, not user data, and live with the service itself as
  open-source `notation-engine`. The shared book only carries
  `Core/`+`Wrappers/`, the actual song content.)
- **Link shares per render.** Every render the leader shows during a
  session gets an anyone-with-link share at that moment, one Drive
  permission write per chart. The leader's app can revoke them at session
  end or leave them; the URLs are unguessable and only left the room via
  the relay. **[open]** which.

## The simplest sequence from here

1. **Define the folder schema** and write it down. Most formats exist;
   `settings.json`, `band.json` and `subscriptions.json` are new.
2. **One storage backend behind an adapter, web first.** "Connect your
   storage" replaces sign-in; the app creates the folder. SongForge writes
   drafts and published charts there instead of Firestore. PDF upload
   lands there. Rendered PDFs land there too, and the S3 cache is no
   longer consulted for that user. Shipped for BarStock chord charts and
   PDF uploads on web in this PR (Drive storage slice 1, 2026-09-09);
   rendered-PDF storage and the rest of the list remain future slices.
3. ~~Setlists move.~~ **Revised 2026-09-17: setlists stay on our server**,
   owned by one person and shared read-only. They carry no rights and are a
   relationship between people. See `docs/decisions.md` 2026-09-17 and
   `docs/superpowers/specs/2026-09-16-bands-setlists-problem-statement.md`.
   The interchange file remains the export format.
4. ~~Bands become folders.~~ **Revised 2026-09-17: bands stay on our server**
   as rosters; no shared Drive folders. Groove Sync discovery still stops
   depending on band membership and uses the session code (#431).
5. **Packages.** Export a folder or zip from any selection of charts and
   setlists; load one by Subscribe or Import. Eric's book is the first
   package.
6. **Eric's book becomes a shared folder** published from his repo,
   source plus include files plus pre-rendered common keys. The render
   service takes source in the request instead of looking up the catalog.
7. **Second storage backend**, so the other half of our users can hold
   their own data.
8. **Turn off Firestore, Firebase Auth and the S3 cache.** Migration of
   existing data is its own session.

A user-held chart never reaches our telemetry: the `song_open` beacon is
skipped for `drv:`-prefixed song ids, and Groove Sync lead is disabled on
an uploaded PDF in this slice.

Each step leaves the app working. Step 2 alone already means no new user
content lands on our side.

## Open questions

1. Google Drive first is ruled. When does the second provider matter, and
   is it CloudKit or Dropbox?
2. Is a band a shared folder with the provider managing members, or do we
   want to keep band codes as an in-app handshake (which needs one small
   registry on our side: code → share link)?
3. Does a co-leader edit the owner's setlist, or fork a copy? Write access
   is the one place the provider's model gets complicated.
4. Shares meant for subscription are by unguessable link, readable
   without an account at the owner's provider. Acceptable, given that a
   forwarded link forwards access?
5. Does Eric publish pre-rendered PDFs into his shared folder (the
   prewarm sweep's new home), or does every subscriber compile on first
   open?
6. Link shares made during a Groove Sync session: revoke at session end,
   or leave them?

## Related decisions (2026-09-12)

See `docs/archive.md` for detail on each:

- **Open source**: the app and the generic rendering engine
  (`notation-engine`, today `Include/`) go open source. Eric's actual
  chart content (`Core/`+`Wrappers/`) does not.
- **iOS**: paused in favor of web-only in 2026-09, and retired 2026-11-12;
  MusicForge is a web app only.
- **Fly.io render cost**: currently free, communicated to users as
  free-for-now-not-free-forever; per-user usage tracking is being built
  ahead of any pricing decision.
