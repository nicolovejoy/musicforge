# MusicForge

Web music stand app with auto-transposition and real-time sync. It runs in the browser (desktop and iPad Safari). The old iOS app was retired 2026-11-12.

**Source charts:** [neonscribe/lilypond-lead-sheets](https://github.com/neonscribe/lilypond-lead-sheets)

## Live URLs

- **App:** https://musicforge.org
- **API:** https://musicforge.fly.dev

## Features

- 750+ songs with dynamic PDF generation in any key
- Support for transposition to any key and presentation in any clef
- Setlists with real-time sync across devices ("bands")
- Groove Sync: leader broadcasts current chart to followers
- Offline PDF caching for gigs
- Octave adjustment (±2) for range optimization
- Built-in metronome with subdivision feels (swing, triplets, 16ths) and per-song settings

## Deployment

**Frontend:** Auto-deploys to Firebase Hosting on push to `main` via GitHub Actions.

**Backend:** Fly.io (manual deploy)

## Quick Start

```bash
python3 app.py               # Backend: localhost:5001
cd frontend && npm install   # frontend: install dependencies
cd frontend && npm run dev   # frontend: localhost:5180
```

## Firebase Admin Credentials

For backend token verification and import scripts, set the `GOOGLE_APPLICATION_CREDENTIALS` env var to point to your Firebase service account key:

```bash
export GOOGLE_APPLICATION_CREDENTIALS=~/.secrets/jazz-picker-firebase-adminsdk.json
```

The key file is not checked into the repo. Download from Firebase Console > Project Settings > Service Accounts.

## Docs

- [CLAUDE.md](CLAUDE.md) — Development reference
- [VISION.md](docs/VISION.md) — Product vision and tenets
- [GROOVE_SYNC.md](docs/GROOVE_SYNC.md) — Real-time sync spec
- [song-data-model.md](docs/archive.md) — Catalog architecture (archived; superseded by `docs/data-model.md`)

## Copyright

© 2026 Nico Lovejoy. All rights reserved in the original MusicForge source code.
