# Users, bands, setlists, charts: problem statement

Status: DRAFT 9, 2026-09-17. Eric reviewed the direction and the storage
split on #551 ("a fine plan"; "good" to the justification). The in-app chart
transfer route failed its live test and is open again; see decision 6.
Sequence: this doc, then data architecture, then migration plan. Background
and Eric's note: archived, see `docs/archive.md`.

## What we are doing

MusicForge is changing from a server that shares charts into a client that
lets you store and share your own. Along the way: fewer concepts for the
musician, then a simpler UX on top of them.

## The dividing line

**Bytes live with the user. Pointers live with us.**

- A **chart** is content and may carry rights. It lives in the Drive of each
  person who has a copy. (Public-domain charts will likely be served by us as
  today, later, not immediately.)
- A **setlist** is an ordered list of pointers to charts. A **band** is a set
  of people that changes over time. Both live on our server.

Revises the 2026-09-09 ruling that setlists and bands move to Drive. Needs a
`docs/decisions.md` line once Eric has seen it.

## Why split storage this way

The 2026-09-09 rule was "store nothing we do not have to". The split is that
rule applied honestly, with one test: **is this thing one person's, or is it a
relationship between people?**

Why charts go with the user:
- They are the only thing here that can carry someone's rights. If we host
  them we are the publisher. If the user holds them they are files in the
  user's Drive, shared the way any file is.
- They are the user's work or purchase. They should outlive MusicForge and be
  visible outside it.
- They are the bulk of the bytes, and a local copy is what a gig needs.

Why setlists and bands stay with us:
- They carry no rights. A setlist is chart ids, an order and some keys; a band
  is a roster. The reason to evict content does not apply.
- They are not one person's. One setlist is seen by seventeen people and must
  be the same for all of them at once. A file in one member's Drive is a
  single-owner object pretending to be shared.
- Drive does not give us what sharing needs: no groups of our own, no
  membership resolved at read time, no safe concurrent write, no live update,
  and under our `drive.file` scope not even a simple way to read another
  person's file. Each of those would be rebuilt by us on top of Drive, badly.
- A server is good at exactly this: enforce who may see what, show everyone
  the current version, and recover from mistakes.
- They are tiny. Kilobytes per user.
- Nobody is locked in. A setlist exports as the interchange file, and a bundle
  carries setlist plus charts, at any time.

So "have to" now has a definition: we store relationships between people and
nothing that belongs to one person alone. (Per-user settings and history are
one person's, and are not yet placed by this doc.)

## Tentative decisions (Nico, 2026-09-17)

1. **The registry.** Bands and setlists stay in Firestore. A setlist belongs
   to one person. People it is shared with (a band, a user, a link) see it,
   always current, and may make a copy that is independent and theirs.
2. **No shared Drive folders.** A good rule for now; open to discussion.
3. **A book is a setlist.** One noun, not two.
4. **A bundle** is a setlist plus the charts it points at, packaged to hand to
   someone. Receiving one always makes copies.
5. **Items point at a chart id, not a file.** The id is minted when the chart
   is created and travels with every copy. The version is the content hash
   (Eric's version stamp and his hash, as one field). Each person's app
   resolves the id in order: my Drive, then the catalog, else "missing, get it
   from the owner".
   - Our server stores the owner's current version hash for each chart id.
     "Update available" means my hash differs from the owner's current one.
     Hashes are never ordered. No version history on our server for now;
     Drive revisions hold old bytes if ever needed.
   - Our server keeps, per user, a map from chart id to that user's Drive file
     id. Resolution reads this map; it never scans Drive. A mapped file that
     turns out to be gone counts as missing and the entry is cleared.
6. **How chart bytes travel: a bundle file sent by hand. That is the launch
   criterion** (Nico, 2026-09-17). An in-app route follows later: the live
   test (2026-09-17) showed that under our `drive.file` scope the recipient's
   app cannot see a file the owner's app shared, whether to a named account
   or by public link. Candidates are under Open 1 and tracked as an issue.
7. **Versions and updates.** An old copy always keeps working. When the owner
   has a newer version the item says so, and "update" fetches it by the same
   route as the first share. Sharing the setlist is the owner's permission.
8. **Only the owner edits a setlist, to start.** A copy records the setlist
   and version it came from, so "propose changes, owner merges" (git-style:
   only the owner merges to main) can be added later without a migration.
   Accepted cost: today any member edits any band setlist; that ends.
   Until propose-and-merge exists, shared maintenance works by transfer: the
   owner can transfer a setlist to someone else (its shares go with it), and
   a member can copy, edit, and transfer the copy back.
9. **Drive is required to hold user-held charts** (other providers later).
   Without it a user gets catalog charts and whatever a session shows.
10. **How a chart is drawn is already settled** (`docs/data-model.md`):
    `render(chart, Chart Rendition, my setup)`.
    - The **Chart Rendition** (key, octave, voicings, lyrics language) sits on
      the setlist item, in concert pitch. It is the owner's.
    - **My setup** (instrument, clef, Chart Viewing Options) lives on my
      account and never travels. A B♭ trumpet sees every chart written for B♭
      because of this, not because of anything in the setlist.
    - On a setlist that is not mine I may keep **my own Rendition** for an
      item. This is not a new concept: it is the same Chart Rendition a Groove
      Sync follower already uses to diverge from the leader, here saved on our
      server against me. It wins for me only and never changes the owner's.
      Private notes ride with it.
11. **Admin is platform-only** (telemetry). No product role. Eric is an owner
    like anyone else.
12. **Session (jam) rules.** Join by code or QR; no band and no setlist
    needed. **At launch, following needs an account** (Nico, 2026-09-17). A
    follower's app resolves the leader's chart id like any other: the catalog,
    or the follower's own copy, else "missing". Following with no account
    comes later. Candidate for that (#431): our server shows the leader's
    chart as an ephemeral screen share, in memory, with no print or download,
    and can be switched off. That would be the one place chart bytes pass
    through us, so it needs its own ruling when the time comes. Open: how a
    session ends (#55) and how long it may idle.

```mermaid
flowchart TB
  subgraph SERVER["Our server: pointers"]
    U["User and my setup"]
    B["Band"]
    S["Setlist"]
    SH["Share"]
    I["Item<br/>chart id, version, Rendition"]
    MR["My own Rendition<br/>for someone else's item"]
  end
  subgraph BYTES["Where the chart itself lives"]
    direction LR
    CE["Eric's Drive<br/>his copy of chart X"]
    CN["Nico's Drive<br/>my copy of chart X"]
    EC["Catalog, served by us<br/>catalog chart"]
  end
  J["Session (jam)<br/>relay, in memory"]
  U -- "member of" --> B
  U -- "owns" --> S
  S -- "has" --> SH
  SH -- "to a band or a user" --> B
  S -- "ordered" --> I
  U -- "keeps" --> MR
  MR -. "wins for me on" .-> I
  I -. "Eric's app resolves to" .-> CE
  I -. "my app resolves to" .-> CN
  I -. "or resolves to" .-> EC
  CE -. "Drive read grant<br/>or bundle file" .-> CN
  U -- "leads" --> J
  J -. "link to leader's render" .-> CE
```

## How a chart gets from Eric to me (in-app route)

**Blocked as written (live test 2026-09-17).** Steps 1 and 2 work. Step 3
fails: Google answers "File not found" to my app. Kept here as the design
the candidates under Open 1 are trying to rescue.

1. Eric shares a setlist with me. Our server records the share.
2. Eric's app, using Eric's Google grant, gives my Google account read
   permission on each user-held chart file in that setlist, and tells our
   server which Drive file holds which chart id. A pointer, not bytes.
3. My app reads the pointers, downloads each file straight from Google using
   my own Google grant, and saves a copy into my Drive. Our server never sees
   the chart.
4. When Eric changes a chart, my app sees the new hash and can fetch the
   update the same way, with nothing for Eric to do.
5. Unshare revokes the permission. Copies I already made stay mine.

No public link exists at any point; only named accounts can read the file.
The copy is made by two users through Google, as if one had shared the file
from Drive by hand. (Not a legal opinion.) A session still uses a link to the
leader's render, because followers may have no account.

## For Eric: where this follows your note and where it does not

Follows it:
- Users, groups, and permissions granted to groups. That is the registry.
- An id minted without a central server, plus a version stamp and a content
  hash. We fold the last two into one field.

Differs:
- **A setlist is a playlist, not a directory.** It is ordered, a chart can
  appear twice, and each item carries a Rendition. It points at charts; it
  does not contain them.
- **Setlists and bands stay on our server.** This walks back part of your
  2026-09-09 challenge. The argument: they carry no rights, and sharing,
  always-current views and recovery are what a server is for. Charts still
  never touch us.
- **Permissions are narrower than read/edit, to start.** Shared means read.
  Only the owner edits; others copy.
- **No folders or graph yet.** Parked, not rejected.

## Open

1. **The in-app route for chart bytes.** Live test 2026-09-17, two real
   accounts, the production app's own `drive.file` tokens. The owner's app
   created two files, granted one to the recipient's Google account (the
   notification email can be switched off) and put an anyone-with-link
   permission on the other. The recipient's app got 404 "File not found" on
   metadata, download and copy, for both files. A browser with no Google
   credentials cannot fetch the public file either: the API wants a key, and
   Drive's download URLs are blocked cross-origin. `drive.file` access is per
   user per file, given only by creating the file, the Picker, or "Open with".
   Candidates, both untested and both needing a Google Cloud API key:
   - **Picker confirmation.** The owner grants my account as designed; my app
     opens Google's Picker pre-loaded with those file ids; one tap gives my
     app access, and steps 3 to 5 then work. No public link.
   - **Public link plus a Drive API key.** My app downloads the
     anyone-with-link file using our browser API key, not my grant, then
     saves it to my Drive. A public link exists until revoked.
   The same finding applies to Groove Sync followers fetching the leader's
   render by link (2026-09-09 ruling): that needs the API key too.
2. **Grants need the recipient's Drive account email.** Checked 2026-09-17:
   linking Drive does not give it to us today. The grant asks for `drive.file`
   only and the stored credential holds no email (`drive_oauth.py`). The
   sign-in email is no substitute: Apple sign-ins are relay addresses and the
   Drive account can differ from the sign-in account. Cheap fix: one Drive
   `about.get` call at connect time returns the address with no new consent
   (confirmed live 2026-09-17 under `drive.file`). It should sit in the backend-only credential record, not the
   profile, which any signed-in user can read.
3. **Who makes the grants.** A band share is one grant per member per chart.
   If the owner's app makes them, a member who joins later waits until that
   app is next open. Our backend already holds the owner's Drive refresh
   token, so it could make the grants itself: no waiting, and no member's
   email ever reaches another member's app. Cost: our server acts on users'
   Drive permissions (never on chart bytes).
4. **I edit my copy of someone else's chart.** Then my hash differs for a
   reason that is not "update available". Does the edit make a new chart id
   that records what it came from?
5. **A shared setlist gains a chart I lack.** Prompt me, or fetch it?
6. **The owner removes or reorders an item I have my own Rendition for.**
   Keep today's book reconcile behaviour?
7. **Titles on our server.** A setlist item shows a title, so titles of
   user-held charts sit with us. To flesh out later.
8. **Noun: band or group.**

## Parked

Folders and Library (Eric). Validity checking of files edited outside the app
(Eric). Undo and edit history on a setlist.
