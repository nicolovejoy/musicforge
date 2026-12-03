# November Plan for retiring the back-end compiler

## Overview

- A user's library is stored in a folder in Google Drive. Every chart you hold is a file therein.
- Each authenticated device mirrors the Drive folder into IndexedDB and runs LilyPond (compiled to WebAssembly) against that mirror, online or offline. No compile server. See "Caching" below.
- A publisher keeps charts in a github repo. A workflow in that repo builds a numbered bundle (`bundle-1`, `bundle-2`, …: one zip with every chart, the shared include files, a manifest of chart ids and content hashes, and any setlists) and publishes it as a GitHub release, on Sunday mornings or on demand. Eric is the first publisher.
- Setlists, books, bands and profiles are records in the MusicForge database (Firestore). A setlist is a list of chart ids with a key, octave and voicings per item; a band is a list of members. A setlist in a release is imported as a setlist its publisher owns. Opening an item draws the chart from the reader's own Drive copy.

## Where everything is stored

Example: a user holds their own setlist and a book Eric published.

1. In the user's Google Drive: every chart, as a file. Eric's charts (written there by the import), the user's SongForge charts, uploaded PDFs and edited copies.
2. In the MusicForge database: the user's setlist (a record they own); Eric's book (a record Eric owns); the user's holding of that book, carrying their key or octave overrides per item; bands; the user's profile, including which release they hold.
3. On each device: caches of the above that can be rebuilt (see Caching).
4. At the publisher's end: the repo holds the source; each release is a zip on GitHub, with a copy on S3 for the one-tap download. Read only at release time.
5. On a MusicForge server: no chart text and no pages.

## User Experience

- **First sign-in.** Connect Google Drive, and the current bundle is pulled into your library during setup. No question asked; one line afterwards says what arrived.
- **A new release.** It is applied for you. The device you are on becomes current in seconds (it takes the charts straight from the release zip), and your Drive folder catches up in the background on whichever device has the time. A device may be ahead of Drive for a while, never behind it. A release counts as held only once Drive holds it. Afterwards one line says "Eric updated N charts."
- **Your other devices.** Nothing to do. The next time each one opens, it notices what changed and fills itself, include files first, then the changed charts.
- **A chart you edited yourself.** Yours is never overwritten. When the publisher revises a chart you edited, the new version is added beside yours and the two are shown as related. Google Drive keeps a revision history of every file, so an edit can be inspected or reverted long after (#917).
- **A setlist a publisher releases** is a book: the publisher issues it, you cannot edit it, revisions reach everyone who holds it, and your own key or octave changes on its items survive those revisions. Copy gives you an editable setlist of your own.

## Caching

Per device, in browser storage. Everything here can be rebuilt.

1. **Chart text (the mirror).** Every file in the Drive folder, in IndexedDB, keyed by Drive file id with a version tag (the SHA-256 of the text), plus the publisher's include files. Filled from the release zip in seconds, then kept current by comparing the Drive listing's tags with the mirror's on each open and fetching only what differs. A full copy, not an eviction cache; the library when offline.
2. **Engraved pages.** The PDF each engrave produces, in the browser Cache API, keyed by chart id, chart version, include version and rendition (key, octave, voicings). Hit: opens at once. Miss: about half a second. Today: 24 h expiry plus an entry cap, oldest first, with a no-expiry tier for Save offline. End state: one tier, oldest out under a cap.
3. **Database records.** Setlists, books, bands and profile, kept by the Firestore client in IndexedDB so they read offline; writes made offline queue and send on reconnect.
4. **The engine.** LilyPond as WebAssembly, about 30 MB, cached by the service worker on first use.

The release zip is fetched once per release per device and not kept.

## What goes away

- The hosted catalog, the catalog database, and the compile service on Fly. Nothing of a publisher's is served from a MusicForge machine.
- The S3 PDF cache: engraved pages are per device, not shared.
- "Save offline" for scores: everything is already on the device.
- The update notice after every chart push. Pushes to a publisher's repo and releases to people are separate; a release goes out on Sunday, or when the publisher triggers one.

## The November steps

In order; each is a separate PR.

1. A fresh device seeds its mirror from the release zip before its Drive sync, and the sync fetches with a concurrency of four (in progress).
2. Releases apply without asking; the offer becomes a one-line report. The Sunday cron replaces the per-push trigger in Eric's repo, with `workflow_dispatch` kept.
3. The profile records a release as held only when Drive holds it, so any device can finish the Drive write.
4. First sign-in pulls the current bundle as part of setup.
5. A released setlist imports as a book.
6. Everyone moves to in-browser engraving (the render switch goes on for all); the compile routes and the hosted catalog are retired (#913).

## Open, ours

- What a visitor with no account sees before signing in: nothing, or a small public-domain sample served as static files for browsing.
- More than one publisher: per-publisher release numbers on the profile, chart ids that cannot collide across publishers, and how a person chooses which publishers to follow.
